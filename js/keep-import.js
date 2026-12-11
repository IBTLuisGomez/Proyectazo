/* exported KeepImport */
// «Traer de Keep»: lee las notas de Google Keep desde la descarga de Google Takeout (el .zip tal cual, o los
// .json de la carpeta Takeout/Keep) y dice qué notas de Nexus crear o poner al día. Sin red ni cuenta de
// Google: Keep no tiene API para cuentas personales. Sin DOM: lo usan js/app/views/notas.js y los tests.
//
// Cada nota de Keep tiene siempre el mismo id en Nexus (sale de su fecha de creación), así que traer otra
// descarga más nueva actualiza en vez de duplicar. Gana la versión más reciente: si la nota se cambió en
// Nexus después del último cambio en Keep, se deja como está.
const KeepImport = (() => {
  const MAX_NOTAS = 5000;
  const MAX_JSON = 1024 * 1024; // una nota de Keep en .json no llega ni de lejos
  const COLORES = {
    RED: 'coral', ORANGE: 'naranja', YELLOW: 'arena', BROWN: 'arena', GREEN: 'menta', TEAL: 'cielo',
    BLUE: 'azul', CERULEAN: 'azul', PURPLE: 'lavanda', PINK: 'rosa'
  };

  function huella(texto) {
    let a = 0x811c9dc5;
    let b = 5381;
    for (let i = 0; i < texto.length; i++) {
      a = Math.imul(a ^ texto.charCodeAt(i), 0x01000193) >>> 0;
      b = (Math.imul(b, 33) ^ texto.charCodeAt(i)) >>> 0;
    }
    return a.toString(36) + b.toString(36);
  }

  // Microsegundos de Keep → ISO (o '' si no vale)
  function fecha(usec) {
    const ms = Number(usec) / 1000;
    return Number.isFinite(ms) && ms > 0 ? new Date(ms).toISOString() : '';
  }

  // Un .json de Takeout → nota de Keep normalizada, o null si no es una nota de Keep
  function leerNota(json) {
    let k;
    try { k = typeof json === 'string' ? JSON.parse(json) : json; } catch (e) { return null; }
    if (!k || typeof k !== 'object' || !('createdTimestampUsec' in k || 'userEditedTimestampUsec' in k)) return null;
    if (!('textContent' in k) && !Array.isArray(k.listContent)) return null;
    const creada = fecha(k.createdTimestampUsec) || fecha(k.userEditedTimestampUsec);
    const editada = fecha(k.userEditedTimestampUsec) || creada;
    if (!creada) return null;
    const lista = Array.isArray(k.listContent);
    return {
      id: 'keep-' + huella(`${k.createdTimestampUsec}|${lista ? 'l' : 't'}`),
      kind: lista ? 'lista' : 'nota',
      title: String(k.title || '').trim().slice(0, 300),
      text: lista ? '' : String(k.textContent || '').slice(0, 20000),
      items: lista ? k.listContent.filter(i => i && String(i.text || '').trim()).slice(0, 500)
        .map(i => ({ text: String(i.text).trim().slice(0, 2000), done: i.isChecked === true })) : [],
      color: COLORES[String(k.color || '').toUpperCase()] || 'ninguno',
      pinned: k.isPinned === true, archived: k.isArchived === true, papelera: k.isTrashed === true,
      labels: (Array.isArray(k.labels) ? k.labels : []).map(l => l && l.name).filter(x => typeof x === 'string'),
      createdAt: creada, editadaEnKeep: editada
    };
  }

  // Los pendientes conservan el id si no cambian de texto (el n-ésimo con el mismo texto, el mismo id)
  function itemsConId(notaId, items, now) {
    const vistos = new Map();
    return items.map(i => {
      const n = (vistos.get(i.text) || 0) + 1;
      vistos.set(i.text, n);
      return { id: `${notaId}-${huella(`${i.text}|${n}`)}`, text: i.text, done: i.done, updatedAt: now };
    });
  }

  const tiempo = v => { const t = new Date(v || 0).getTime(); return Number.isFinite(t) ? t : 0; };

  // Notas de Keep + notas de Nexus → { guardar: [notas listas para guardar], nuevas, actualizadas, iguales }
  function plan(keep, actuales, now = new Date().toISOString()) {
    const porId = new Map((actuales || []).filter(n => n && n.id).map(n => [n.id, n]));
    const guardar = [];
    let nuevas = 0;
    let actualizadas = 0;
    let iguales = 0;
    for (const k of keep.slice(0, MAX_NOTAS)) {
      const previa = porId.get(k.id);
      if (!previa || previa.deleted) {
        if (k.papelera || previa) { iguales++; continue; } // lo que está en la papelera de Keep, o se borró del todo en Nexus, no se trae
        if (!k.title && !k.text && !k.items.length) continue;
        guardar.push({
          id: k.id, kind: k.kind, title: k.title, text: k.text, color: k.color, pinned: k.pinned, archived: k.archived,
          deleted: false, labels: NotasCoreRef().limpiarEtiquetas(k.labels), items: itemsConId(k.id, k.items, now),
          createdAt: k.createdAt, updatedAt: now, metaAt: now
        });
        nuevas++;
        continue;
      }
      // Ya está en Nexus: solo se toca si Keep cambió después del último cambio aquí
      const ultimaAqui = Math.max(tiempo(previa.metaAt), ...(previa.items || []).map(i => tiempo(i.updatedAt)));
      if (tiempo(k.editadaEnKeep) <= ultimaAqui || previa.inBaul) { iguales++; continue; }
      const nota = JSON.parse(JSON.stringify(previa));
      if (k.papelera) {
        if (!nota.trashedAt) { nota.trashedAt = now; nota.updatedAt = now; nota.metaAt = now; guardar.push(nota); actualizadas++; } else iguales++;
        continue;
      }
      Object.assign(nota, { kind: k.kind, title: k.title, text: k.text, color: k.color, pinned: k.pinned, archived: k.archived,
        labels: NotasCoreRef().limpiarEtiquetas(k.labels), updatedAt: now, metaAt: now });
      delete nota.trashedAt;
      const nuevos = itemsConId(k.id, k.items, now);
      const ids = new Set(nuevos.map(i => i.id));
      const antes = new Map((previa.items || []).map(i => [i.id, i]));
      nota.items = [
        ...nuevos.map(i => { const a = antes.get(i.id); return a && !a.deleted && a.done === i.done ? a : i; }),
        ...(previa.items || []).filter(i => !ids.has(i.id)).map(i => (i.deleted ? i : { id: i.id, text: '', done: false, deleted: true, updatedAt: now }))
      ];
      guardar.push(nota);
      actualizadas++;
    }
    return { guardar, nuevas, actualizadas, iguales };
  }

  // NotasCore se carga antes en la app; en Node lo pide el test
  function NotasCoreRef() {
    return typeof NotasCore !== 'undefined' ? NotasCore : require('./notas-core.js');
  }

  // ---------------- Lectura del .zip de Takeout ----------------
  // Lee solo el índice y los .json de Keep, a trozos: el .zip puede pesar gigas por las fotos.
  const u16 = (v, o) => v.getUint16(o, true);
  const u32 = (v, o) => v.getUint32(o, true);

  async function trozo(blob, desde, hasta) {
    return new DataView(await blob.slice(desde, hasta).arrayBuffer());
  }

  async function inflar(bytes) {
    const ds = new DecompressionStream('deflate-raw');
    const salida = new Blob([bytes]).stream().pipeThrough(ds);
    return new Uint8Array(await new Response(salida).arrayBuffer());
  }

  // Devuelve los textos de los .json de la carpeta Keep del .zip
  async function jsonDeZip(blob) {
    const tam = blob.size;
    const cola = Math.min(tam, 65557);
    const fin = await trozo(blob, tam - cola, tam);
    let eocd = -1;
    for (let i = cola - 22; i >= 0; i--) if (u32(fin, i) === 0x06054b50) { eocd = i; break; }
    if (eocd < 0) throw new Error('No parece un .zip.');
    let total = u16(fin, eocd + 10);
    let dirTam = u32(fin, eocd + 12);
    let dirIni = u32(fin, eocd + 16);
    if (dirIni === 0xffffffff || total === 0xffff) {
      // Zip64 (descargas de más de 4 GB): el registro está justo antes
      const loc = eocd - 20;
      if (loc < 0 || u32(fin, loc) !== 0x07064b50) throw new Error('Zip no compatible.');
      const off64 = Number(fin.getBigUint64(loc + 8, true));
      const z = await trozo(blob, off64, off64 + 56);
      total = Number(z.getBigUint64(32, true));
      dirTam = Number(z.getBigUint64(40, true));
      dirIni = Number(z.getBigUint64(48, true));
    }
    const dir = await trozo(blob, dirIni, dirIni + dirTam);
    const dec = new TextDecoder();
    const salida = [];
    let p = 0;
    for (let n = 0; n < total && p + 46 <= dir.byteLength; n++) {
      if (u32(dir, p) !== 0x02014b50) break;
      const metodo = u16(dir, p + 10);
      let comp = u32(dir, p + 20);
      const largoNombre = u16(dir, p + 28);
      const largoExtra = u16(dir, p + 30);
      const largoCom = u16(dir, p + 32);
      let local = u32(dir, p + 42);
      const nombre = dec.decode(new Uint8Array(dir.buffer, dir.byteOffset + p + 46, largoNombre));
      if (comp === 0xffffffff || local === 0xffffffff) {
        // Campo extra zip64: tamaño real, comprimido y posición, en ese orden y solo los que faltan
        let e = p + 46 + largoNombre;
        const finExtra = e + largoExtra;
        while (e + 4 <= finExtra) {
          const tipo = u16(dir, e);
          const largo = u16(dir, e + 2);
          if (tipo === 0x0001) {
            let q = e + 4;
            if (u32(dir, p + 24) === 0xffffffff) q += 8;
            if (comp === 0xffffffff) { comp = Number(dir.getBigUint64(q, true)); q += 8; }
            if (local === 0xffffffff) local = Number(dir.getBigUint64(q, true));
          }
          e += 4 + largo;
        }
      }
      p += 46 + largoNombre + largoExtra + largoCom;
      if (!/(^|\/)Keep\/[^/]+\.json$/i.test(nombre) || comp > MAX_JSON) continue;
      if (salida.length >= MAX_NOTAS) break;
      const cab = await trozo(blob, local, local + 30);
      if (u32(cab, 0) !== 0x04034b50) continue;
      const ini = local + 30 + u16(cab, 26) + u16(cab, 28);
      const datos = new Uint8Array(await blob.slice(ini, ini + comp).arrayBuffer());
      if (metodo === 0) salida.push(dec.decode(datos));
      else if (metodo === 8) salida.push(dec.decode(await inflar(datos)));
    }
    return salida;
  }

  // Archivos elegidos (un .zip o varios .json) → notas de Keep
  async function leerArchivos(archivos) {
    const textos = [];
    for (const a of Array.from(archivos || [])) {
      const nombre = String(a.name || '').toLowerCase();
      if (nombre.endsWith('.zip')) textos.push(...await jsonDeZip(a));
      else if (nombre.endsWith('.json') && a.size <= MAX_JSON) textos.push(await a.text());
    }
    return textos.map(leerNota).filter(Boolean);
  }

  return { leerNota, plan, jsonDeZip, leerArchivos, MAX_NOTAS };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = KeepImport;
}
