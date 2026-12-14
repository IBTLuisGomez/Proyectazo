/* exported NotasCore */
// Notas y listas de pendientes (tipo Keep): modelo y mezcla entre dispositivos, sin DOM.
// Lo usan la vista (js/app/views/notas.js) y los tests de Node. La misma regla de mezcla está en
// server/store.py (merge_nota) y en el widget de Android (NotasStore.kt): si cambias una, cambia las tres.
//
// Nota:  { id, kind: 'lista'|'nota', title, text, color, pinned, archived, deleted, trashedAt, items, createdAt, updatedAt, metaAt }
//   trashedAt = en la papelera desde esa fecha (se recupera durante DIAS_PAPELERA; después se borra de verdad)
// Item:  { id, text, done, updatedAt, deleted? }
//   updatedAt = último cambio de cualquier tipo (decide qué se envía al sincronizar)
//   metaAt    = último cambio de título, texto, color, fijada, archivada, borrada u orden
// Borrar deja una marca (deleted) en vez de quitar: así otro dispositivo no resucita lo borrado.
const NotasCore = (() => {
  const COLORES = {
    ninguno: { nombre: 'Sin color', rgb: null },
    coral: { nombre: 'Coral', rgb: '244, 63, 94' },
    naranja: { nombre: 'Naranja', rgb: '249, 115, 22' },
    arena: { nombre: 'Arena', rgb: '234, 179, 8' },
    menta: { nombre: 'Menta', rgb: '16, 185, 129' },
    cielo: { nombre: 'Cielo', rgb: '6, 182, 212' },
    azul: { nombre: 'Azul', rgb: '59, 130, 246' },
    lavanda: { nombre: 'Lavanda', rgb: '139, 92, 246' },
    rosa: { nombre: 'Rosa', rgb: '236, 72, 153' }
  };
  // Los que ofrece el selector. Los demás siguen pintándose en las notas que ya los tienen.
  const COLORES_SELECTOR = ['ninguno', 'coral', 'arena', 'menta', 'cielo', 'lavanda'];
  // Además de las claves de COLORES, una nota puede llevar un color libre «#rrggbb» (selector de color).
  // Misma regla en server/store.py (NOTA_COLOR_LIBRE).
  const COLOR_LIBRE = /^#[0-9a-f]{6}$/;

  function colorValido(color) {
    return typeof color === 'string' && (Object.prototype.hasOwnProperty.call(COLORES, color) || COLOR_LIBRE.test(color));
  }

  // «r, g, b» del color de la nota (o null si no tiene): sirve tanto para las claves como para «#rrggbb»
  function rgbDe(color) {
    if (typeof color !== 'string') return null;
    if (Object.prototype.hasOwnProperty.call(COLORES, color)) return COLORES[color].rgb;
    if (!COLOR_LIBRE.test(color)) return null;
    return [1, 3, 5].map(i => parseInt(color.slice(i, i + 2), 16)).join(', ');
  }

  // Valor para un <input type="color">: el hex del color de la nota, o uno por defecto
  function hexDe(color, porDefecto = '#06b6d4') {
    const rgb = rgbDe(color);
    if (!rgb) return porDefecto;
    return '#' + rgb.split(',').map(n => Number(n).toString(16).padStart(2, '0')).join('');
  }
  // Mismos valores en server/store.py (NOTA_ITEMS_MAX, NOTA_MARCA_DIAS, NOTA_PAPELERA_DIAS)
  const MAX_ITEMS = 500;      // pendientes vivos por lista (las marcas de borrado no cuentan)
  const DIAS_MARCA = 30;      // las marcas de borrado de un pendiente se limpian pasado este tiempo
  const DIAS_PAPELERA = 7;    // lo que está en la papelera se borra de verdad pasado este tiempo
  const DIA_MS = 24 * 3600 * 1000;

  function tiempo(value) {
    if (!value) return 0;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : 0;
  }

  function uid(prefix) {
    return `${prefix}-${Date.now().toString(36)}${Math.random().toString(36).slice(2, 8)}`;
  }

  function ahora() {
    return new Date().toISOString();
  }

  function crearItem(text, now = ahora()) {
    return { id: uid('i'), text: String(text || '').trim(), done: false, updatedAt: now };
  }

  function crear({ kind = 'lista', title = '', text = '', items = [] } = {}, now = ahora()) {
    return {
      id: uid('n'), kind: kind === 'nota' ? 'nota' : 'lista', title, text, color: 'ninguno',
      pinned: false, archived: false, deleted: false,
      items: items.map(t => crearItem(t, now)).filter(i => i.text),
      createdAt: now, updatedAt: now, metaAt: now
    };
  }

  const tiempoMeta = n => tiempo(n.metaAt || n.updatedAt);

  // Quita las marcas de borrado antiguas y, si hay más de MAX_ITEMS vivos, deja los primeros.
  // Sin esto una lista reutilizada (la compra de cada semana) llegaba al tope y dejaba de sincronizar.
  // «Antiguas» se cuenta desde el último cambio de la nota (`referencia`), no desde el reloj del equipo:
  // así da lo mismo en todos los dispositivos y en el servidor.
  function podarItems(items, referencia = ahora()) {
    const limite = tiempo(referencia) - DIAS_MARCA * DIA_MS;
    let vivos = 0;
    return (items || []).filter(i => {
      if (!i) return false;
      if (i.deleted) return tiempo(i.updatedAt) >= limite;
      vivos += 1;
      return vivos <= MAX_ITEMS;
    });
  }

  const estaLlena = n => itemsVivos(n).length >= MAX_ITEMS;

  // Mezcla dos versiones de la misma nota. Con fechas iguales gana `local`.
  function mezclar(local, remota) {
    const [gana, pierde] = tiempoMeta(remota) > tiempoMeta(local) ? [remota, local] : [local, remota];
    const out = { ...pierde, ...gana };
    for (const flag of ['pinned', 'archived', 'deleted']) out[flag] = gana[flag] === true;
    out.trashedAt = gana.trashedAt || null;
    const porId = new Map();
    for (const item of [...(gana.items || []), ...(pierde.items || [])]) {
      if (!item || !item.id) continue;
      const actual = porId.get(item.id);
      // Map conserva la posición de la primera vez: el orden lo pone la versión que gana
      if (!actual || tiempo(item.updatedAt) > tiempo(actual.updatedAt)) porId.set(item.id, item);
    }
    // Lo borrado no conserva su texto (también en notas guardadas antes de esta regla)
    out.id = local.id;
    const creadas = [local.createdAt, remota.createdAt].filter(Boolean);
    out.createdAt = creadas.sort((a, b) => tiempo(a) - tiempo(b))[0] || null;
    out.updatedAt = tiempo(remota.updatedAt) > tiempo(local.updatedAt) ? remota.updatedAt : local.updatedAt;
    out.items = out.deleted ? [] : podarItems([...porId.values()].map(i => (i.deleted && i.text ? { ...i, text: '' } : i)), out.updatedAt);
    out.metaAt = gana.metaAt || gana.updatedAt;
    return out;
  }

  // Mezcla la lista del servidor en la local (devuelve una lista nueva; las que solo están aquí se conservan)
  function mezclarListas(locales, remotas) {
    const out = (locales || []).filter(n => n && n.id).map(n => n);
    const indice = new Map(out.map((n, i) => [n.id, i]));
    for (const remota of remotas || []) {
      if (!remota || !remota.id) continue;
      if (indice.has(remota.id)) out[indice.get(remota.id)] = mezclar(out[indice.get(remota.id)], remota);
      else {
        indice.set(remota.id, out.length);
        out.push(remota);
      }
    }
    return out;
  }

  // Quitar un elemento deja solo la marca, sin su texto: lo borrado no se guarda ni viaja al sincronizar.
  // La misma regla está en server/store.py (clean_nota).
  function marcarBorrado(item, now = ahora()) {
    item.deleted = true;
    item.text = '';
    item.updatedAt = now;
    return item;
  }

  // Desmarca todos los completados (reutilizar la lista de la compra). Devuelve los que cambió.
  function desmarcarTodo(n, now = ahora()) {
    const cambiados = hechos(n);
    cambiados.forEach(i => {
      i.done = false;
      i.updatedAt = now;
    });
    return cambiados;
  }

  // Inserta un elemento justo después de otro (o al final si no está)
  function insertarItemDespues(n, despuesDeId, text, now = ahora()) {
    const item = crearItem(String(text || '').slice(0, 2000), now);
    const lista = [...(n.items || [])];
    const i = lista.findIndex(x => x.id === despuesDeId);
    lista.splice(i >= 0 ? i + 1 : lista.length, 0, item);
    n.items = lista;
    return item;
  }

  const itemsVivos = n => (n.items || []).filter(i => i && !i.deleted);
  const pendientes = n => itemsVivos(n).filter(i => !i.done);
  const hechos = n => itemsVivos(n).filter(i => i.done);

  function estaVacia(n) {
    return !String(n.title || '').trim() && !String(n.text || '').trim() && !itemsVivos(n).some(i => i.text.trim());
  }

  // Etiquetas (Fase 39): «casa, #súper» → ['casa', 'súper']. Sin repetir, máximo 5 de 30 caracteres.
  // La misma regla está en server/store.py (clean_labels).
  function limpiarEtiquetas(valor) {
    const out = [];
    for (const cruda of Array.isArray(valor) ? valor : String(valor || '').split(',')) {
      if (typeof cruda !== 'string') continue;
      const e = cruda.replace(/^[\s#]+/, '').replace(/\s+/g, ' ').trim().toLowerCase().slice(0, 30).trim();
      if (e && !out.includes(e)) out.push(e);
    }
    return out.slice(0, 5);
  }

  const etiquetas = n => limpiarEtiquetas(n && Array.isArray(n.labels) ? n.labels : []);

  // Todas las que hay en las notas de esa vista, por orden alfabético
  function todasEtiquetas(notas, archivo = false) {
    return [...new Set(visibles(notas, { archivo }).flatMap(etiquetas))].sort((a, b) => a.localeCompare(b));
  }

  // Fijadas primero; dentro de cada grupo, la más nueva arriba (editar no las cambia de sitio)
  function ordenar(notas) {
    return [...notas].sort((a, b) => (b.pinned === true) - (a.pinned === true) || tiempo(b.createdAt) - tiempo(a.createdAt));
  }

  // Las del Baúl solo se ven con baul: true (y entonces da igual si están archivadas)
  function visibles(notas, { archivo = false, busqueda = '', etiqueta = '', baul = false, proyecto = '' } = {}) {
    const q = busqueda.trim().toLowerCase();
    return ordenar((notas || []).filter(n => {
      if (!n || n.deleted || n.trashedAt || (n.inBaul === true) !== baul) return false;
      if (!baul && (n.archived === true) !== archivo) return false;
      if (proyecto && n.projectId !== proyecto) return false;
      if (etiqueta && !etiquetas(n).includes(etiqueta)) return false;
      if (!q) return true;
      return [n.title, n.text, ...etiquetas(n), ...itemsVivos(n).map(i => i.text)].some(t => String(t || '').toLowerCase().includes(q));
    }));
  }

  // ---------------- Papelera ----------------
  // Borrar una nota la deja aquí DIAS_PAPELERA días con todo su contenido; después se borra de verdad.
  function aPapelera(n, now = ahora()) {
    n.trashedAt = now;
    n.pinned = false;
    n.updatedAt = now;
    n.metaAt = now;
  }

  function sacarDePapelera(n, now = ahora()) {
    n.trashedAt = null;
    n.updatedAt = now;
    n.metaAt = now;
  }

  // Borrar de verdad: solo queda la marca, sin contenido (otro dispositivo no la resucita)
  function borrarDeVerdad(n, now = ahora()) {
    Object.assign(n, { deleted: true, trashedAt: null, title: '', text: '', items: [], labels: [], updatedAt: now, metaAt: now });
  }

  const enPapelera = n => !!(n && !n.deleted && n.trashedAt);

  // La más reciente arriba
  function papelera(notas) {
    return (notas || []).filter(enPapelera).sort((a, b) => tiempo(b.trashedAt) - tiempo(a.trashedAt));
  }

  // Días que le quedan antes de borrarse (mínimo 0)
  function diasEnPapelera(n, now = ahora()) {
    return Math.max(0, Math.ceil((tiempo(n.trashedAt) + DIAS_PAPELERA * DIA_MS - tiempo(now)) / DIA_MS));
  }

  // Borra de verdad lo que lleva más de DIAS_PAPELERA en la papelera. Devuelve las que cambió.
  function vaciarCaducadas(notas, now = ahora()) {
    const limite = tiempo(now) - DIAS_PAPELERA * DIA_MS;
    const caducadas = (notas || []).filter(n => enPapelera(n) && tiempo(n.trashedAt) < limite);
    caducadas.forEach(n => borrarDeVerdad(n, now));
    return caducadas;
  }

  // ---------------- Orden y copia ----------------
  // Mueve un pendiente delante (o detrás) de otro. Cambiar el orden es un cambio de la nota (metaAt):
  // la mezcla toma el orden de la versión más reciente.
  function moverItem(n, itemId, destinoId, despues = false, now = ahora()) {
    if (itemId === destinoId) return false;
    const lista = [...(n.items || [])];
    const desde = lista.findIndex(i => i && i.id === itemId);
    if (desde < 0 || !lista.some(i => i && i.id === destinoId)) return false;
    const [item] = lista.splice(desde, 1);
    const hasta = lista.findIndex(i => i && i.id === destinoId) + (despues ? 1 : 0);
    lista.splice(hasta, 0, item);
    n.items = lista;
    n.updatedAt = now;
    n.metaAt = now;
    return true;
  }

  // Sube o baja un pendiente un puesto entre los pendientes sin marcar (Alt+↑ / Alt+↓)
  function moverItemUnPuesto(n, itemId, delta, now = ahora()) {
    const vivos = pendientes(n);
    const i = vivos.findIndex(x => x.id === itemId);
    const destino = vivos[i + (delta < 0 ? -1 : 1)];
    if (i < 0 || !destino) return false;
    return moverItem(n, itemId, destino.id, delta > 0, now);
  }

  // «Hacer una copia» (Keep): la misma nota con ids nuevos, sin fijar ni archivar
  function duplicar(n, now = ahora()) {
    const copia = crear({ kind: n.kind, title: n.title || '', text: n.text || '' }, now);
    copia.color = n.color || 'ninguno';
    if (Array.isArray(n.labels)) copia.labels = limpiarEtiquetas(n.labels);
    if (n.projectId) copia.projectId = n.projectId;
    copia.items = itemsVivos(n).filter(i => String(i.text || '').trim())
      .map(i => ({ ...crearItem(i.text, now), done: i.done === true }));
    return copia;
  }

  // Lista ↔ nota de texto (el botón "casillas" de Keep): cada línea es un elemento y al revés
  function aLista(n, now = ahora()) {
    const lineas = String(n.text || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    n.items = [...(n.items || []), ...lineas.map(l => crearItem(l, now))];
    n.text = '';
    n.kind = 'lista';
  }

  function aTexto(n, now = ahora()) {
    const lineas = itemsVivos(n).map(i => i.text).filter(Boolean);
    n.text = [n.text, ...lineas].filter(Boolean).join('\n');
    (n.items || []).forEach(i => {
      if (!i.deleted) marcarBorrado(i, now);
    });
    n.kind = 'nota';
  }

  // Un pensamiento convertido en nota de texto o en lista (cada línea, un pendiente)
  function desdePensamiento(texto, kind = 'nota', now = ahora()) {
    const lineas = String(texto || '').split(/\r?\n/).map(l => l.trim()).filter(Boolean);
    if (!lineas.length) return null;
    if (kind === 'lista') return crear({ kind: 'lista', title: lineas.length > 1 ? lineas[0].slice(0, 300) : '', items: lineas.length > 1 ? lineas.slice(1) : lineas }, now);
    return crear({ kind: 'nota', title: lineas[0].length <= 60 && lineas.length > 1 ? lineas[0] : '', text: lineas.length > 1 && lineas[0].length <= 60 ? lineas.slice(1).join('\n') : lineas.join('\n') }, now);
  }

  // Añade un texto a una nota existente: en una lista, como pendiente; en una nota, como línea nueva
  function anadirTexto(n, texto, now = ahora()) {
    const t = String(texto || '').trim();
    if (!t || !n || n.deleted || (n.kind === 'lista' && estaLlena(n))) return false;
    if (n.kind === 'lista') n.items = [...(n.items || []), crearItem(t.slice(0, 2000), now)];
    else n.text = [n.text, t].filter(Boolean).join('\n').slice(0, 20000);
    n.updatedAt = now;
    n.metaAt = now;
    return true;
  }

  // Cambios hechos en el widget de Android mientras la app estaba cerrada.
  // Llevan valores explícitos (no "alternar"), así que aplicarlos dos veces no cambia nada.
  function aplicarOperacion(notas, op) {
    if (!op || !op.type) return false;
    const at = op.at || ahora();
    if (op.type === 'nota' && op.nota && op.nota.id) {
      if (notas.some(n => n.id === op.nota.id)) return false;
      notas.push(op.nota);
      return true;
    }
    const nota = notas.find(n => n.id === op.notaId && !n.deleted);
    if (!nota) return false;
    if (op.type === 'add') {
      if (!op.itemId || !String(op.text || '').trim() || (nota.items || []).some(i => i.id === op.itemId)) return false;
      nota.items = [...(nota.items || []), { id: op.itemId, text: String(op.text).trim(), done: false, updatedAt: at }];
      nota.kind = 'lista';
    } else if (op.type === 'done') {
      const item = (nota.items || []).find(i => i.id === op.itemId && !i.deleted);
      if (!item || tiempo(at) < tiempo(item.updatedAt)) return false;
      item.done = op.done === true;
      item.updatedAt = at;
    } else {
      return false;
    }
    nota.updatedAt = ahora(); // con la hora de este equipo: es la que decide qué se envía al sincronizar
    return true;
  }

  return {
    COLORES, COLORES_SELECTOR, colorValido, rgbDe, hexDe, MAX_ITEMS, DIAS_MARCA, DIAS_PAPELERA, podarItems, estaLlena,
    aPapelera, sacarDePapelera, borrarDeVerdad, enPapelera, papelera, diasEnPapelera, vaciarCaducadas,
    moverItem, moverItemUnPuesto, duplicar, marcarBorrado, desmarcarTodo, insertarItemDespues, tiempo, uid, crear, crearItem, mezclar, mezclarListas, itemsVivos, pendientes, hechos,
    limpiarEtiquetas, etiquetas, todasEtiquetas, estaVacia, ordenar, visibles, aLista, aTexto, aplicarOperacion,
    desdePensamiento, anadirTexto
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = NotasCore;
}
