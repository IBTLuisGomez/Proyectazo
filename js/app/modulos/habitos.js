/* exported HabitosCore */
// Módulo Hábitos (Fase 22). Arriba la lógica sin DOM (HabitosCore); abajo la ficha de Repasar.
// Principios: la racha es flexible (un día sin hacerlo no la rompe; dos seguidos sí), se cuenta
// lo hecho y nunca lo que falta, y un hábito pendiente es como mucho una sugerencia en «Ahora».
// Documento (colección «habits»): { id, name, emoji, days: [0-6] (vacío = todos los días),
//   perWeek: 0-6 (0 = días fijos; N = N veces por semana, cualquier día; entonces days = []),
//   times: ['HH:MM', …] horas de aviso del día (vacío = sin aviso; varias = varias tomas),
//   time: la primera de `times` (la leen el widget Android y los clientes anteriores),
//   med: true si es medicación (cada aviso se repite a los 30 min hasta confirmar),
//   discreet: true si el aviso no lleva el nombre (por defecto en medicación),
//   pause: { from, to } 'AAAA-MM-DD' (en pausa: no se sugiere, no avisa y no rompe la racha),
//   marks: { 'AAAA-MM-DD': { done, at }, 'AAAA-MM-DD@HH:MM': { done, at } }, createdAt, updatedAt, deleted? }
// Con varias horas, cada toma se marca aparte (clave «día@hora») y el día queda hecho al completarlas
// todas. Van como claves propias de `marks` para que la mezcla entre dispositivos (una a una) no pierda
// ninguna. La marca del día, si es más reciente que las tomas, manda (así funciona «marcar el día entero»).
const HabitosCore = (() => {
  const DIA = 24 * 60 * 60000;
  const MAX_NOMBRE = 80;
  const DIAS_GUARDADOS = 400;
  const DIAS_ATRAS = 2;          // se puede marcar hoy, ayer y anteayer («se me olvidó apuntarlo»)
  const MAX_AVISOS = 480;        // el servidor acepta 500 por lote
  const MAX_HORAS = 8;           // tomas por día
  const LETRAS = ['D', 'L', 'M', 'X', 'J', 'V', 'S']; // getDay(): 0 = domingo

  function claveDia(ms) {
    const d = new Date(ms);
    const p = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())}`;
  }

  // Mediodía del día `n` días antes de `ms`: evita saltos por cambios de hora
  function diaAtras(ms, n) {
    const d = new Date(ms);
    d.setHours(12, 0, 0, 0);
    d.setDate(d.getDate() - n);
    return d.getTime();
  }

  // Días desde el lunes (0 = lunes … 6 = domingo)
  const desdeLunes = ms => (new Date(ms).getDay() + 6) % 7;

  const nuevoId = () => 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function limpiarDias(days) {
    const set = new Set((Array.isArray(days) ? days : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6));
    return set.size === 7 ? [] : [...set].sort((a, b) => a - b);
  }

  function limpiarHora(value) {
    const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(String(value || '').trim());
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]}:${m[2]}` : '';
  }

  function limpiarVeces(value) {
    const n = Number(value);
    return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 0;
  }

  const esClave = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

  // Horas del día sin repetir y en orden (como mucho MAX_HORAS)
  function limpiarHoras(values) {
    const lista = Array.isArray(values) ? values : [values];
    return [...new Set(lista.map(limpiarHora).filter(Boolean))].sort().slice(0, MAX_HORAS);
  }

  // Horas de un hábito (documentos viejos solo tienen `time`)
  const horas = habito => limpiarHoras(habito && Array.isArray(habito.times) && habito.times.length ? habito.times : habito && habito.time);
  const claveToma = (clave, hora) => `${clave}@${hora}`;

  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const name = String(datos.name || '').trim().slice(0, MAX_NOMBRE);
    if (!name) return null;
    const times = limpiarHoras(Array.isArray(datos.times) ? datos.times : datos.time);
    const time = times[0] || '';
    const med = datos.med === true && !!time;
    const perWeek = limpiarVeces(datos.perWeek);
    const out = {
      id: datos.id || nuevoId(), name, emoji: String(datos.emoji || '🌱').trim().slice(0, 8) || '🌱',
      days: perWeek ? [] : limpiarDias(datos.days), times, time, med, marks: {}, createdAt: ahoraIso, updatedAt: ahoraIso
    };
    if (perWeek) out.perWeek = perWeek;
    // La medicación es discreta salvo que se diga lo contrario; el resto, solo si se pide
    if (time && (typeof datos.discreet === 'boolean' ? datos.discreet : med)) out.discreet = true;
    return out;
  }

  // Cambia los datos sin tocar lo ya marcado ni la pausa. null si el nombre queda vacío.
  function editar(habito, datos = {}, ahoraIso = new Date().toISOString()) {
    // Cambiar solo `time` (Nexus, clientes viejos) sustituye todas las horas
    const soloTime = Object.prototype.hasOwnProperty.call(datos, 'time') && !Object.prototype.hasOwnProperty.call(datos, 'times');
    const nuevo = crear({ ...habito, ...datos, ...(soloTime ? { times: datos.time ? [datos.time] : [] } : {}) }, ahoraIso);
    if (!nuevo) return null;
    const out = { ...habito, ...nuevo, marks: habito.marks || {}, createdAt: habito.createdAt };
    if (!nuevo.perWeek) delete out.perWeek;
    if (!nuevo.discreet) delete out.discreet;
    return out;
  }

  // ---------------- Pausa ----------------
  // En pausa desde hoy hasta `hasta` (incluido). Sin fecha válida, una semana.
  function pausar(habito, hasta, ahoraMs = Date.now(), ahoraIso = new Date(ahoraMs).toISOString()) {
    const from = claveDia(ahoraMs);
    const to = esClave(hasta) && hasta >= from ? hasta : claveDia(diaAtras(ahoraMs, -6));
    return { ...habito, pause: { from, to }, updatedAt: ahoraIso };
  }

  // Termina la pausa ayer: lo pausado sigue sin contar como fallo
  function reanudar(habito, ahoraMs = Date.now(), ahoraIso = new Date(ahoraMs).toISOString()) {
    if (!habito.pause) return habito;
    const ayer = claveDia(diaAtras(ahoraMs, 1));
    const out = { ...habito, updatedAt: ahoraIso };
    if (habito.pause.from > ayer) delete out.pause;
    else out.pause = { from: habito.pause.from, to: ayer };
    return out;
  }

  const enPausa = (habito, clave) => !!(habito.pause && esClave(habito.pause.from) && esClave(habito.pause.to) && clave >= habito.pause.from && clave <= habito.pause.to);
  const pausadoHoy = (habito, ahoraMs) => enPausa(habito, claveDia(ahoraMs));

  function horaDelDia(ms, hora) {
    const [h, m] = hora.split(':').map(Number);
    const d = new Date(ms);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  }

  const marca = (habito, k) => (habito.marks && habito.marks[k] && typeof habito.marks[k] === 'object' ? habito.marks[k] : null);
  const sello = m => (m && m.at ? Date.parse(m.at) || 0 : 0);

  // ¿Esa toma de ese día está hecha? Una marca del día entero más reciente manda sobre la toma.
  function tomaHecha(habito, clave, hora) {
    const dia = marca(habito, clave);
    const toma = marca(habito, claveToma(clave, hora));
    if (dia && (!toma || sello(dia) >= sello(toma))) return dia.done === true;
    return !!(toma && toma.done === true);
  }

  // Tomas del día: [{ hora, hecha }] (vacío si el hábito tiene una hora o ninguna)
  function tomas(habito, clave) {
    const hs = horas(habito);
    return hs.length > 1 ? hs.map(hora => ({ hora, hecha: tomaHecha(habito, clave, hora) })) : [];
  }

  // La primera toma sin hacer (o '' si no hay varias o ya están todas)
  const siguienteToma = (habito, clave) => (tomas(habito, clave).find(t => !t.hecha) || { hora: '' }).hora;

  // La medicación no se sugiere antes de su hora (con varias tomas, la de la siguiente sin hacer)
  function aSuHora(habito, ahoraMs) {
    if (!habito.med) return true;
    const hora = siguienteToma(habito, claveDia(ahoraMs)) || horas(habito)[0];
    return !hora || ahoraMs >= horaDelDia(ahoraMs, hora);
  }

  // Un día «toca» si no está en pausa y es uno de sus días (con N veces por semana, cualquiera)
  const toca = (habito, ms) => !enPausa(habito, claveDia(ms)) && (!!habito.perWeek || !habito.days || !habito.days.length || habito.days.includes(new Date(ms).getDay()));
  // Un día está hecho con su marca o, con varias horas, con todas sus tomas
  function hecho(habito, clave) {
    const ts = tomas(habito, clave);
    if (!ts.length) return !!(marca(habito, clave) && marca(habito, clave).done === true);
    return ts.every(t => t.hecha);
  }

  // Veces hecho en la semana (lunes a domingo) que contiene `ms`, hasta ese día incluido
  function hechosSemana(habito, ms) {
    let n = 0;
    for (let i = 0; i <= desdeLunes(ms); i++) if (hecho(habito, claveDia(diaAtras(ms, i)))) n++;
    return n;
  }

  // ¿Le falta algo hoy? Con N veces por semana, hasta llegar a N
  const faltaHoy = (habito, ahoraMs) => toca(habito, ahoraMs) && !hecho(habito, claveDia(ahoraMs)) &&
    (!habito.perWeek || hechosSemana(habito, ahoraMs) < habito.perWeek);

  // Avisos futuros de los próximos `dias` días. El servidor no envía los de un día ya marcado.
  function avisos(habitos, ahoraMs, dias = 7) {
    const out = [];
    for (const h of habitos || []) {
      const hs = h && !h.deleted ? horas(h) : [];
      if (!hs.length) continue;
      for (let i = 0; i < dias; i++) {
        const ms = diaAtras(ahoraMs, -i);
        const clave = claveDia(ms);
        if (!toca(h, ms) || hecho(h, clave)) continue;
        // N veces por semana: si esta semana ya llegó, no se avisa más
        if (h.perWeek && i <= 6 - desdeLunes(ahoraMs) && hechosSemana(h, ahoraMs) >= h.perWeek) continue;
        // Discreto: nada en la pantalla de bloqueo dice que es medicación
        const titulo = h.discreet ? '🔔 Recordatorio' : `${h.emoji} ${h.name}`;
        for (const hora of hs) {
          // Con varias horas, cada toma lleva su hora en el id («0900-1») para que el servidor sepa cuál es
          if (hs.length > 1 && tomaHecha(h, clave, hora)) continue;
          const base = horaDelDia(ms, hora);
          const sufijo = hs.length > 1 ? `${hora.replace(':', '')}-` : '';
          const cuerpo = h.discreet ? 'Toca para confirmar.' : h.med ? 'Ábreme y confirma cuando la hayas tomado.' : 'Cuando puedas, sin prisa.';
          (h.med ? [0, 30] : [0]).forEach((min, n) => {
            const sendAt = base + min * 60000;
            if (sendAt > ahoraMs) out.push({ taskId: `habito:${h.id}:${clave}:${sufijo}${n}`, title: hs.length > 1 && !h.discreet ? `${titulo} · ${hora}` : titulo, body: cuerpo, sendAt });
          });
        }
      }
    }
    return out;
  }

  // Lo que la app deja en el servidor: tantos días como quepan (7 a 28) y, dos días antes del
  // final, un aviso para abrir la app y renovarlos. Así la medicación no se queda sin avisos en silencio.
  function programa(habitos, ahoraMs) {
    const conHora = (habitos || []).filter(h => h && !h.deleted && horas(h).length);
    if (!conHora.length) return { reminders: [], dias: 0, hasta: '' };
    const porDia = conHora.reduce((n, h) => n + horas(h).length * (h.med ? 2 : 1), 0);
    const dias = Math.max(7, Math.min(28, Math.floor((MAX_AVISOS - 1) / porDia)));
    const reminders = avisos(conHora, ahoraMs, dias).slice(0, MAX_AVISOS - 1);
    const finMs = diaAtras(ahoraMs, -(dias - 2));
    reminders.push({
      taskId: `habito:renovar:${claveDia(finMs)}:0`, title: '🌱 Hábitos',
      body: 'Abre Nexus para seguir recibiendo los avisos de tus hábitos.', sendAt: horaDelDia(finMs, '12:00')
    });
    return { reminders, dias, hasta: claveDia(diaAtras(ahoraMs, -(dias - 1))) };
  }

  // ¿Se puede marcar ese día? Hoy y los DIAS_ATRAS anteriores
  function marcable(clave, ahoraMs) {
    return esClave(clave) && clave <= claveDia(ahoraMs) && clave >= claveDia(diaAtras(ahoraMs, DIAS_ATRAS));
  }

  // Devuelve una copia con el día marcado (o desmarcado). Las marcas muy viejas se sueltan.
  function marcar(habito, clave, done = true, ahoraIso = new Date().toISOString()) {
    const limite = claveDia(new Date(ahoraIso).getTime() - DIAS_GUARDADOS * DIA);
    const marks = {};
    for (const [k, v] of Object.entries(habito.marks || {})) if (k >= limite) marks[k] = v;
    marks[clave] = { done: !!done, at: ahoraIso };
    // Desmarcar el día entero también desmarca sus tomas (si no, volverían a contar)
    if (!done) for (const hora of horas(habito)) if (marks[claveToma(clave, hora)]) marks[claveToma(clave, hora)] = { done: false, at: ahoraIso };
    return { ...habito, marks, updatedAt: ahoraIso };
  }

  // Marca (o desmarca) una toma de un hábito con varias horas
  function marcarToma(habito, clave, hora, done = true, ahoraIso = new Date().toISOString()) {
    const h = limpiarHora(hora);
    if (!h || !horas(habito).includes(h)) return habito;
    const out = marcar(habito, claveToma(clave, h), done, ahoraIso);
    // La marca del día ya no manda: si estaba puesta, se deja igual a lo que dicen las tomas
    const dia = marca(habito, clave);
    if (dia) {
      const todas = horas(habito).every(x => (x === h ? !!done : tomaHecha(habito, clave, x)));
      for (const x of horas(habito)) {
        const propia = marca(habito, claveToma(clave, x));
        // Si la marca del día mandaba sobre esta toma, la toma pasa a llevar su propio valor
        if (x !== h && (!propia || sello(dia) >= sello(propia))) out.marks[claveToma(clave, x)] = { done: tomaHecha(habito, clave, x), at: ahoraIso };
      }
      out.marks[clave] = { done: todas, at: dia.at };
    }
    return out;
  }

  // ---------------- Rachas ----------------
  // Periodos del más reciente al más antiguo: 'hecho', 'fallo' o 'neutro' (no tocaba, en pausa o
  // el periodo actual aún abierto). Días fijos: un periodo por día. N veces por semana: por semana.
  function periodos(habito, ahoraMs) {
    const out = [];
    if (!habito.perWeek) {
      for (let i = 0; i < DIAS_GUARDADOS; i++) {
        const ms = diaAtras(ahoraMs, i);
        if (!toca(habito, ms)) out.push('neutro');
        else if (hecho(habito, claveDia(ms))) out.push('hecho');
        else out.push(i === 0 ? 'neutro' : 'fallo');
      }
      return out;
    }
    const lunes = diaAtras(ahoraMs, desdeLunes(ahoraMs));
    for (let w = 0; w * 7 < DIAS_GUARDADOS; w++) {
      const domingo = diaAtras(lunes, 7 * w - 6);
      const fin = w === 0 ? ahoraMs : domingo;
      let pausados = 0;
      for (let i = 0; i < 7; i++) if (enPausa(habito, claveDia(diaAtras(lunes, 7 * w - i)))) pausados++;
      if (hechosSemana(habito, fin) >= habito.perWeek) out.push('hecho');
      else out.push(w === 0 || pausados > 0 ? 'neutro' : 'fallo');
    }
    return out;
  }

  // Periodos seguidos hechos hasta hoy. El actual sin hacer todavía no cuenta en contra.
  function racha(habito, ahoraMs) {
    let n = 0;
    let fallos = 0;
    for (const p of periodos(habito, ahoraMs)) {
      if (p === 'hecho') { n++; fallos = 0; } else if (p === 'fallo' && ++fallos >= 2) break;
    }
    return n;
  }

  // Fase 70: la racha más larga de los días guardados (con la misma tolerancia de un fallo)
  function mejorRacha(habito, ahoraMs) {
    let mejor = 0;
    let n = 0;
    let fallos = 0;
    for (const p of periodos(habito, ahoraMs).reverse()) {
      if (p === 'hecho') { n++; fallos = 0; mejor = Math.max(mejor, n); } else if (p === 'fallo' && ++fallos >= 2) { n = 0; fallos = 0; }
    }
    return mejor;
  }

  const unidadRacha = (habito, n) => (habito.perWeek ? (n === 1 ? 'semana' : 'semanas') : (n === 1 ? 'día' : 'días'));

  // Veces hecho en los últimos `dias` días (hoy incluido)
  function hechosEn(habito, ahoraMs, dias = 7) {
    let n = 0;
    for (let i = 0; i < dias; i++) if (hecho(habito, claveDia(diaAtras(ahoraMs, i)))) n++;
    return n;
  }

  // Últimos `dias` días, del más antiguo al de hoy
  function mapa(habito, ahoraMs, dias = 28) {
    const out = [];
    for (let i = dias - 1; i >= 0; i--) {
      const ms = diaAtras(ahoraMs, i);
      const clave = claveDia(ms);
      out.push({ clave, done: hecho(habito, clave), toca: toca(habito, ms), pausa: enPausa(habito, clave), hoy: i === 0, marcable: i <= DIAS_ATRAS });
    }
    return out;
  }

  const pendientesHoy = (habitos, ahoraMs) => (habitos || []).filter(h => h && !h.deleted && faltaHoy(h, ahoraMs));

  // Para «Ahora»: lo que ya llegó a su hora, la medicación primero
  const sugeribles = (habitos, ahoraMs) => pendientesHoy(habitos, ahoraMs).filter(h => aSuHora(h, ahoraMs)).sort((a, b) => (b.med ? 1 : 0) - (a.med ? 1 : 0));

  // Orden de la ficha: lo que falta hoy (medicación primero), lo ya hecho hoy y, aparte, lo que hoy no toca
  function ordenFicha(habitos, ahoraMs) {
    const hoy = claveDia(ahoraMs);
    const vivos = (habitos || []).filter(h => h && !h.deleted);
    const faltan = vivos.filter(h => faltaHoy(h, ahoraMs)).sort((a, b) => (b.med ? 1 : 0) - (a.med ? 1 : 0));
    const hechos = vivos.filter(h => !faltan.includes(h) && hecho(h, hoy));
    const otros = vivos.filter(h => !faltan.includes(h) && !hechos.includes(h));
    return { hoy: [...faltan, ...hechos], otros };
  }

  function textoDias(habito) {
    if (habito.perWeek) return `${habito.perWeek} ${habito.perWeek === 1 ? 'vez' : 'veces'} por semana`;
    if (!habito.days || !habito.days.length) return 'Todos los días';
    return [1, 2, 3, 4, 5, 6, 0].filter(d => habito.days.includes(d)).map(d => LETRAS[d]).join(' · ');
  }

  // «ayer», «anteayer» o una clave AAAA-MM-DD → clave del día; hoy por defecto
  function diaDesdeTexto(texto, ahoraMs) {
    const t = String(texto || '').trim().toLowerCase();
    if (esClave(t)) return t;
    if (t === 'ayer') return claveDia(diaAtras(ahoraMs, 1));
    if (t === 'anteayer' || t === 'antier') return claveDia(diaAtras(ahoraMs, 2));
    return claveDia(ahoraMs);
  }

  // «hice ejercicio», «marca el hábito meditar», «ya tomé la pastilla», «leer hecho ayer», «desmarca meditar»
  // → { nombre, dia, hecho } o null. Quien llama comprueba con buscar() que el hábito existe.
  const VERBO_HECHO = '(?:marca(?:r|me)?|completa(?:r)?|apunta(?:r)?|registra(?:r)?|ya\\s+(?:hice|he\\s+hecho|tom[eé]|me\\s+tom[eé])|hice|he\\s+hecho|complet[eé]|termin[eé]|tom[eé]|me\\s+tom[eé])';
  function interpretarHecho(texto) {
    let t = String(texto || '').trim().replace(/[.!¡]+$/g, '').replace(/\s+/g, ' ');
    if (!t || t.length > 100) return null;
    let dia = null;
    const d = /\s+(hoy|ayer|anteayer|antier)$/i.exec(t);
    if (d) { dia = d[1].toLowerCase() === 'hoy' ? null : d[1].toLowerCase(); t = t.slice(0, d.index).trim(); }
    let hecho = true;
    let m = /^(?:desmarca(?:r)?|quita(?:r)?\s+(?:el\s+)?hecho\s+(?:de|del|a)|no\s+hice)\s+(?:el\s+h[aá]bito\s+(?:de\s+)?)?(.+)$/i.exec(t);
    if (m) hecho = false;
    else m = new RegExp(`^${VERBO_HECHO}\\s+(?:como\\s+hecho\\s+)?(?:el\\s+h[aá]bito\\s+(?:de\\s+)?|h[aá]bito\\s+(?:de\\s+)?)?(.+?)(?:\\s+(?:como\\s+)?(?:hecho|hecha|completado|completada))?$`, 'i').exec(t)
      || /^(?:h[aá]bito\s+(?:de\s+)?)?(.+?)\s+(?:hecho|hecha|completado|completada|listo|lista)$/i.exec(t);
    if (!m) return null;
    if (!dia) {
      const d2 = /\s+(ayer|anteayer|antier)$/i.exec(m[1]);
      if (d2) { dia = d2[1].toLowerCase(); m[1] = m[1].slice(0, d2.index); }
    }
    const nombre = m[1].trim().replace(/^(?:el|la|los|las|mi|mis)\s+/i, '');
    return nombre ? { nombre, dia, hecho } : null;
  }

  // Por nombre: exacto primero, luego por coincidencia parcial (lo usa Jarvis)
  function buscar(habitos, nombre) {
    const n = String(nombre || '').trim().toLowerCase();
    if (!n) return null;
    const vivos = (habitos || []).filter(h => h && !h.deleted);
    const porNombre = vivos.find(h => h.name.toLowerCase() === n) || vivos.find(h => h.name.toLowerCase().includes(n) || n.includes(h.name.toLowerCase()));
    if (porNombre) return porNombre;
    // «Ya me tomé la pastilla»: la medicación no va por nombre a la IA; si solo hay una, es esa
    const meds = vivos.filter(h => h.med);
    return /medicaci|medicina|pastilla|pasti|f[aá]rmaco/.test(n) && meds.length === 1 ? meds[0] : null;
  }

  return {
    LETRAS, DIAS_ATRAS, MAX_HORAS, claveDia, crear, editar, limpiarDias, limpiarHora, limpiarHoras, limpiarVeces, avisos, programa,
    sugeribles, toca, hecho, horas, tomas, tomaHecha, siguienteToma, marcar, marcarToma, marcable, racha, mejorRacha, unidadRacha, hechosEn, hechosSemana, mapa, pendientesHoy, ordenFicha, textoDias,
    diaDesdeTexto, buscar, interpretarHecho, pausar, reanudar, enPausa, pausadoHoy
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = HabitosCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'habitos', nombre: 'Hábitos', icono: '🌱', coleccion: 'habits', render: 'renderViewHabitos',
  descripcion: 'Rutinas con racha flexible: un día sin hacerlo no la rompe.',
  candidatosAhora: (docs, ahoraMs) => HabitosCore.sugeribles(docs, ahoraMs).slice(0, 1).map(h => ({
    texto: `${h.emoji} ${h.name}`, boton: h.med ? 'Ya la tomé' : 'Hecho', accion: ['marcarHabito', h.id, true]
  })),
  resumen: (docs, ahoraMs) => {
    const p = HabitosCore.pendientesHoy(docs, ahoraMs);
    return p.length ? `Hábitos de hoy: ${p.slice(0, 3).map(h => (h.med || h.discreet ? '💊 medicación' : h.name)).join(' · ')}${p.length > 3 ? '…' : ''}` : '';
  }
});

// Primeros pasos: un toque rellena el formulario
const HABITOS_SUGERIDOS = [
  { emoji: '💧', name: 'Vaso de agua al levantarme' },
  { emoji: '💊', name: 'Medicación', med: true, time: '09:00' },
  { emoji: '🚶', name: 'Caminar 10 minutos', perWeek: 3 }
];

const fechaCorta = clave => {
  const [y, m, d] = clave.split('-').map(Number);
  return new Date(y, m - 1, d).toLocaleDateString('es', { weekday: 'short', day: 'numeric', month: 'short' });
};

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  renderViewHabitos(container) {
    const ahora = Date.now();
    const hoy = HabitosCore.claveDia(ahora);
    const habitos = this.modVivos('habits');
    const editando = habitos.find(h => h.id === this._habitoEditando) || null;
    const borrador = editando || this._habitoBorrador || null;
    const { hoy: deHoy, otros } = HabitosCore.ordenFicha(habitos, ahora);
    const btnChico = 'w-11 h-11 shrink-0 rounded-xl theme-text-muted hover:brightness-125 text-sm';

    const dia = (d, letra) => html`<label class="inline-flex items-center justify-center w-10 h-10 rounded-full border theme-border text-xs font-semibold cursor-pointer has-[:checked]:bg-emerald-500/20 has-[:checked]:border-emerald-500/60">
      <input type="checkbox" name="habito-dia" value="${d}" ${borrador && (borrador.days || []).includes(d) ? raw('checked') : ''} class="sr-only" />${letra}</label>`;

    const formulario = () => {
      const veces = (borrador && borrador.perWeek) || 0;
      const horasForm = borrador ? HabitosCore.horas(borrador) : [];
      const conOpciones = !!(borrador && (veces || (borrador.days || []).length || borrador.med));
      return html`
        <form id="habito-form" data-on-submit="${accion('crearHabito', '$event')}" class="p-3.5 rounded-2xl theme-card-subtle border theme-border space-y-3">
          <div class="flex gap-2">
            <input id="habito-emoji" type="text" value="${borrador ? borrador.emoji : '🌱'}" aria-label="Emoji" class="w-14 px-2 py-2 rounded-xl bg-transparent border theme-border text-center text-sm outline-none focus:border-emerald-500" />
            <input id="habito-nombre" type="text" maxlength="80" required value="${borrador ? borrador.name : ''}" placeholder="Nuevo hábito" aria-label="Nombre del hábito" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
          </div>
            <fieldset class="space-y-1.5 text-xs">
              <legend class="mb-1 font-semibold">🔔 Avisarme a las <span class="font-normal theme-text-muted">(con «+ Otra hora», varias veces al día)</span></legend>
              <div id="habito-horas" class="flex flex-wrap gap-2">
                ${(horasForm.length ? horasForm : ['']).map(hora => this.filaHoraHabito(hora))}
              </div>
              <button type="button" id="habito-mas-hora" data-on-click="${accion('agregarHoraHabito')}" class="min-h-[40px] px-3 rounded-xl border border-dashed theme-border text-xs hover:border-emerald-500/60" ${horasForm.length >= HabitosCore.MAX_HORAS ? raw('hidden') : ''}>+ Otra hora</button>
            </fieldset>
          <details class="space-y-3" ${conOpciones ? raw('open') : ''}>
            <summary class="desplegable text-xs theme-text-muted cursor-pointer select-none min-h-[40px] flex items-center gap-1.5 hover:text-emerald-400">Días, veces por semana, medicación</summary>
            <label class="flex items-center gap-2 text-xs mt-2">¿Cuándo?
              <select id="habito-veces" data-on-change="${accion('vecesHabitoCambiadas', '$value')}" class="px-2 py-1.5 rounded-xl bg-transparent border theme-border text-sm">
                <option value="0" ${veces ? '' : raw('selected')}>Días fijos</option>
                ${[1, 2, 3, 4, 5, 6].map(n => html`<option value="${n}" ${veces === n ? raw('selected') : ''}>${n} ${n === 1 ? 'vez' : 'veces'} por semana</option>`)}
              </select>
            </label>
            <div id="habito-dias" class="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Días (sin marcar ninguno: todos)" ${veces ? raw('hidden') : ''}>
              ${[1, 2, 3, 4, 5, 6, 0].map(d => dia(d, HabitosCore.LETRAS[d]))}
              <span class="text-[11px] theme-text-muted ml-1">Días fijos sin marcar: todos</span>
            </div>
            <div class="flex flex-col gap-1 text-xs">
              <label class="flex items-center gap-2 cursor-pointer min-h-[32px]">
                <input id="habito-med" type="checkbox" data-on-change="${accion('medicacionMarcada', '$checked')}" ${borrador && borrador.med ? raw('checked') : ''} class="w-5 h-5 accent-emerald-500" /> 💊 Es medicación
              </label>
              <label class="flex items-center gap-2 cursor-pointer min-h-[32px]">
                <input id="habito-discreto" type="checkbox" ${borrador && (borrador.discreet || (borrador.med && borrador.discreet === undefined)) ? raw('checked') : ''} class="w-5 h-5 accent-emerald-500" /> 🔒 Aviso discreto
              </label>
            </div>
            <p class="text-[11px] theme-text-muted">Con varias horas, cada toma se marca aparte y el día cuenta como hecho al completarlas todas. La medicación avisa otra vez a los 30 min si no confirmas. «Aviso discreto» no muestra el nombre en la pantalla de bloqueo. Los avisos necesitan el servidor y las notificaciones activadas; no sustituyen una alarma médica.</p>
          </details>
          <div class="flex gap-2 flex-wrap">
            <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">${editando ? 'Guardar cambios' : 'Añadir hábito'}</button>
            <button type="button" data-on-click="${accion('editarHabito', null)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">Cancelar</button>
            ${editando ? html`
              ${HabitosCore.pausadoHoy(editando, ahora)
                ? html`<button type="button" data-on-click="${accion('reanudarHabito', editando.id)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">▶️ Reanudar</button>`
                : html`<button type="button" data-on-click="${accion('elegirPausaHabito', editando.id)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm" title="No se sugiere, no avisa y no rompe la racha">⏸️ Pausar</button>`}
              <button type="button" data-on-click="${accion('borrarHabito', editando.id)}" class="min-h-[44px] px-4 rounded-xl text-sm text-rose-400 hover:bg-rose-500/10 ml-auto">Quitar hábito</button>` : ''}
          </div>
        </form>`;
    };

    const tarjeta = h => {
      if (editando && editando.id === h.id) return formulario();
      const done = HabitosCore.hecho(h, hoy);
      const pausado = HabitosCore.pausadoHoy(h, ahora);
      const racha = HabitosCore.racha(h, ahora);
      const mejor = racha ? 0 : HabitosCore.mejorRacha(h, ahora);
      const semana = HabitosCore.hechosSemana(h, ahora);
      const celdas = HabitosCore.mapa(h, ahora, 28);
      const hechos28 = celdas.filter(c => c.done).length;
      // Marcar ayer con un toque de verdad (los cuadritos del mapa miden unos 7 px en el móvil)
      const ayer = celdas.length > 1 ? celdas[celdas.length - 2] : null;
      const hs = HabitosCore.horas(h);
      const tomasHoy = HabitosCore.tomas(h, hoy);
      const detalle = [HabitosCore.textoDias(h), hs.length ? `${h.med ? '💊' : '🔔'} ${hs.join(' · ')}` : '', pausado ? `⏸️ en pausa hasta ${fechaCorta(h.pause.to)}` : ''].filter(Boolean).join(' · ');
      const celda = c => {
        const color = c.done ? 'bg-emerald-500' : c.pausa ? 'bg-sky-500/20' : c.toca ? 'bg-slate-500/25' : 'bg-transparent border border-slate-500/20';
        const hoyCls = c.hoy ? ' ring-1 ring-emerald-400/70' : '';
        const titulo = `${fechaCorta(c.clave)}: ${c.done ? 'hecho' : c.pausa ? 'en pausa' : c.toca ? 'sin marcar' : 'no tocaba'}`;
        return c.marcable && !c.hoy
          ? html`<button type="button" data-on-click="${accion('marcarHabitoDia', h.id, c.clave, !c.done)}" class="h-5 flex-1 rounded-sm ${color}${hoyCls} hover:brightness-125" title="${titulo} (toca para ${c.done ? 'desmarcar' : 'marcar'})" aria-label="${c.done ? 'Desmarcar' : 'Marcar hecho'} el ${fechaCorta(c.clave)}: ${h.name}"></button>`
          : html`<span class="h-2.5 flex-1 rounded-sm ${color}${hoyCls}" title="${titulo}" aria-hidden="true"></span>`;
      };
      return html`
        <article class="p-3.5 rounded-2xl theme-card border theme-border space-y-2.5 ${pausado ? 'opacity-70' : ''}">
          <div class="flex items-center gap-3">
            <button type="button" data-on-click="${accion('marcarHabito', h.id, !done)}" aria-pressed="${String(done)}"
              aria-label="${done ? 'Desmarcar' : HabitosCore.siguienteToma(h, hoy) ? `Marcar la toma de las ${HabitosCore.siguienteToma(h, hoy)}` : 'Marcar hecho hoy'}: ${h.name}"
              class="w-11 h-11 shrink-0 rounded-full border-2 flex items-center justify-center text-lg font-bold transition active:scale-90 ${done ? 'bg-emerald-500 border-emerald-500 text-slate-950' : 'border-emerald-500/50 text-emerald-400'}">✓</button>
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-sm truncate">${h.emoji} ${h.name}</p>
              <p class="text-[11px] theme-text-muted">${detalle}</p>
            </div>
            ${raw(this.botonFavorito ? this.botonFavorito('habito', h.id, 'w-11 h-11') : '')}
            <button type="button" data-on-click="${accion('editarHabito', h.id)}" class="${btnChico}" aria-label="Editar ${h.name}" title="Editar, pausar o quitar">✏️</button>
          </div>
          ${tomasHoy.length && HabitosCore.toca(h, ahora) ? html`
            <div class="flex flex-wrap gap-1.5" role="group" aria-label="Tomas de hoy: ${h.name}">
              ${tomasHoy.map(t => html`<button type="button" data-on-click="${accion('marcarTomaHabito', h.id, t.hora, !t.hecha)}" aria-pressed="${String(t.hecha)}"
                aria-label="${t.hecha ? 'Desmarcar' : 'Marcar hecha'} la toma de las ${t.hora}: ${h.name}"
                class="min-h-[40px] px-3 rounded-xl border text-xs font-semibold ${t.hecha ? 'bg-emerald-500/20 border-emerald-500/60 text-emerald-300' : 'theme-border theme-text-muted'}">${t.hecha ? '✓' : '○'} ${t.hora}</button>`)}
            </div>` : ''}
          ${ayer && ayer.marcable && ayer.toca && !ayer.done && !ayer.pausa ? html`
            <button type="button" data-on-click="${accion('marcarHabitoDia', h.id, ayer.clave, true)}" class="min-h-[40px] px-3 rounded-xl border border-emerald-500/40 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/10">¿Ayer también? ✓</button>` : ''}
          <div class="flex items-end gap-1">
            ${celdas.map(celda)}
            <span class="sr-only">Hecho ${hechos28} de los últimos 28 días.</span>
          </div>
          <p class="text-[11px] theme-text-muted">${racha > 0 ? html`🔥 Racha de ${racha} ${HabitosCore.unidadRacha(h, racha)} · ` : mejor > 1 ? html`Mejor racha: ${mejor} ${HabitosCore.unidadRacha(h, mejor)} · ` : ''}${h.perWeek ? `Esta semana: ${semana} de ${h.perWeek}` : `Esta semana: ${semana} ${semana === 1 ? 'vez' : 'veces'}`} · Últimos 28 días: ${hechos28}</p>
        </article>`;
    };

    const programa = this._habitosHasta;
    const nuevo = !editando && (this._habitoFormAbierto || !habitos.length);
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">🌱 Hábitos</h1>
          <p class="text-xs theme-text-muted mt-1">Un día sin hacerlo no rompe la racha. Aquí se cuenta lo hecho.</p>
        </div>
        ${habitos.length ? '' : html`
          <div class="p-4 rounded-2xl theme-card-subtle border theme-border space-y-2">
            <p class="text-sm theme-text-muted">Aún no hay hábitos. Empieza por uno pequeño:</p>
            <div class="flex gap-2 flex-wrap">${HABITOS_SUGERIDOS.map((s, i) => html`<button type="button" data-on-click="${accion('sugerirHabito', i)}" class="min-h-[40px] px-3 rounded-xl border theme-border text-sm hover:border-emerald-500/60">${s.emoji} ${s.name}</button>`)}</div>
          </div>`}
        ${deHoy.length ? html`<div class="space-y-2.5">${deHoy.map(tarjeta)}</div>` : ''}
        ${otros.length ? html`
          <details class="space-y-2.5" ${editando && otros.some(h => h.id === editando.id) ? raw('open') : ''}>
            <summary class="desplegable text-xs theme-text-muted cursor-pointer select-none min-h-[32px] flex items-center">Hoy no toca o en pausa (${otros.length})</summary>
            <div class="space-y-2.5 mt-2">${otros.map(tarjeta)}</div>
          </details>` : ''}
        ${nuevo ? formulario() : editando ? '' : html`
          <button type="button" data-on-click="${accion('abrirFormHabito')}" class="w-full min-h-[44px] rounded-2xl border border-dashed theme-border text-sm theme-text-muted hover:border-emerald-500/60">+ Nuevo hábito</button>`}
        ${programa && this.avisosPushActivos() ? html`<p class="text-xs theme-text-muted text-center">⏰ Avisos programados hasta el ${fechaCorta(programa)}. Se renuevan cada vez que abres Nexus.</p>`
          : programa ? html`<p class="text-xs text-amber-300 text-center">⚠️ Este dispositivo no recibe avisos. <button type="button" data-on-click="${accion('abrirAjustesAvisos')}" class="underline min-h-[32px]">Activar</button></p>` : ''}
      </div>`;
  },

  // «Avisos programados» solo si este dispositivo los recibe de verdad (permiso + suscripción hecha aquí)
  avisosPushActivos() {
    const nativo = this.estadoAvisosNativos ? this.estadoAvisosNativos() : null;
    if (nativo) return !!nativo.permiso;
    try {
      const permiso = typeof Notification === 'undefined' || Notification.permission === 'granted';
      return permiso && localStorage.getItem('nexus_push_enabled') === 'true';
    } catch (e) { return false; }
  },

  abrirAjustesAvisos() {
    if (typeof this.openModal === 'function') this.openModal('modal-settings');
  },

  // Con «N veces por semana» los días fijos no cuentan: se ocultan en vez de ignorarlos sin avisar
  vecesHabitoCambiadas(valor) {
    document.getElementById('habito-dias')?.toggleAttribute('hidden', Number(valor) > 0);
  },

  abrirFormHabito() {
    this._habitoEditando = null;
    this._habitoBorrador = null;
    this._habitoFormAbierto = true;
    this.render();
    document.getElementById('habito-nombre')?.focus();
  },

  // Rellena el formulario con una sugerencia de primeros pasos
  sugerirHabito(i) {
    const s = HABITOS_SUGERIDOS[i];
    if (!s) return;
    this._habitoEditando = null;
    this._habitoBorrador = { days: [], times: s.time ? [s.time] : [], ...s };
    this._habitoFormAbierto = true;
    this.render();
    document.getElementById('habito-nombre')?.focus();
  },

  crearHabito(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const el = id => /** @type {HTMLInputElement|null} */ (document.getElementById(id));
    const valor = id => String(el(id)?.value || '');
    const perWeek = HabitosCore.limpiarVeces(valor('habito-veces'));
    const days = perWeek ? [] : [...document.querySelectorAll('#habito-form input[name="habito-dia"]:checked')].map(e => Number(/** @type {HTMLInputElement} */ (e).value));
    const med = !!el('habito-med')?.checked;
    const discretoEl = el('habito-discreto');
    const times = HabitosCore.limpiarHoras([...document.querySelectorAll('#habito-form input[name="habito-hora"]')].map(e => /** @type {HTMLInputElement} */ (e).value));
    if (med && !times.length) {
      this.showToast('💊 Para la medicación hace falta una hora.');
      return;
    }
    const datos = { name: valor('habito-nombre'), emoji: valor('habito-emoji'), days, perWeek, times, med, discreet: discretoEl ? !!discretoEl.checked : med };
    const previo = this._habitoEditando ? this.modVivos('habits').find(h => h.id === this._habitoEditando) : null;
    const habito = previo ? HabitosCore.editar(previo, datos) : HabitosCore.crear(datos);
    if (!habito) return;
    this._habitoEditando = null;
    this._habitoBorrador = null;
    this._habitoFormAbierto = false;
    this.modGuardar('habits', habito);
    this.programarAvisosHabitos();
    this.render();
    this.showToast(previo ? `✓ Guardado: ${habito.name}` : `🌱 Hábito añadido: ${habito.name}`);
  },

  // Abre la edición en la propia tarjeta (null = cancelar y cerrar el formulario)
  editarHabito(id) {
    this._habitoEditando = id || null;
    this._habitoBorrador = null;
    this._habitoFormAbierto = false;
    this.render();
    if (id) document.getElementById('habito-nombre')?.focus();
  },

  // Deja en el servidor los avisos de los próximos días (sustituye a los anteriores).
  // Se llama al cambiar un hábito y tras cada sincronización; solo envía si algo cambió.
  async programarAvisosHabitos() {
    if (!this.backendAvailable) return;
    const activo = this.moduloActivo('habitos');
    const plan = activo ? HabitosCore.programa(this.modVivos('habits'), Date.now()) : { reminders: [], hasta: '' };
    const reminders = plan.reminders;
    const firma = JSON.stringify(reminders);
    // Apagado y sin haber programado nada aquí: no se tocan los avisos de otro dispositivo
    if (firma === this._avisosFirma || (!activo && !this._avisosFirma)) return;
    this._avisosFirma = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'habito:', reminders })
      });
      if (!res.ok) this._avisosFirma = undefined;
      else this._habitosHasta = plan.hasta;
    } catch (e) { this._avisosFirma = undefined; }
  },

  // Una fila «hora + quitar» del formulario
  filaHoraHabito(hora = '') {
    return html`<span data-hora-fila class="inline-flex items-center gap-1">
      <input name="habito-hora" type="time" value="${hora}" aria-label="Hora del aviso" class="px-2 py-1.5 rounded-xl bg-transparent border theme-border text-sm" />
      <button type="button" data-on-click="${accion('quitarHoraHabito', '$event')}" class="w-9 h-9 rounded-xl theme-text-muted hover:text-rose-400" aria-label="Quitar esta hora" title="Quitar esta hora">✕</button>
    </span>`;
  },

  // «+ Otra hora»: añade una fila sin repintar (no se pierde lo ya escrito en el formulario)
  agregarHoraHabito() {
    const cont = document.getElementById('habito-horas');
    if (!cont) return;
    const filas = cont.querySelectorAll('[data-hora-fila]').length;
    if (filas >= HabitosCore.MAX_HORAS) return;
    cont.insertAdjacentHTML('beforeend', String(this.filaHoraHabito('')));
    if (filas + 1 >= HabitosCore.MAX_HORAS) document.getElementById('habito-mas-hora')?.setAttribute('hidden', '');
    /** @type {HTMLInputElement|null} */ (cont.querySelector('[data-hora-fila]:last-child input'))?.focus();
  },

  // ✕ de una hora: con una sola fila la deja vacía (sin aviso)
  quitarHoraHabito(ev) {
    const fila = ev && ev.target && typeof ev.target.closest === 'function' ? ev.target.closest('[data-hora-fila]') : null;
    const cont = document.getElementById('habito-horas');
    if (!fila || !cont) return;
    if (cont.querySelectorAll('[data-hora-fila]').length > 1) fila.remove();
    else { const input = fila.querySelector('input'); if (input) input.value = ''; }
    document.getElementById('habito-mas-hora')?.removeAttribute('hidden');
  },

  // Al marcar «Es medicación», el aviso pasa a discreto (se puede desmarcar después)
  medicacionMarcada(checked) {
    const discreto = /** @type {HTMLInputElement|null} */ (document.getElementById('habito-discreto'));
    if (checked && discreto) discreto.checked = true;
  },

  // El ✓ grande: con varias horas marca la siguiente toma; desmarcar quita el día entero
  marcarHabito(id, done = true) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    const clave = HabitosCore.claveDia(Date.now());
    const siguiente = habito && done ? HabitosCore.siguienteToma(habito, clave) : '';
    if (siguiente) return this.marcarTomaHabito(id, siguiente, true);
    this.marcarHabitoDia(id, clave, done);
  },

  // Una toma de hoy (hábitos con varias horas)
  marcarTomaHabito(id, hora, done = true) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    const ahora = Date.now();
    const clave = HabitosCore.claveDia(ahora);
    const nuevo = HabitosCore.marcarToma(habito, clave, hora, done);
    if (nuevo === habito) return;
    this.modGuardar('habits', nuevo);
    this.programarAvisosHabitos();
    this.render();
    if (!done) return;
    if (this.state.settings?.vibration && 'vibrate' in navigator) { try { navigator.vibrate(18); } catch (e) {} }
    const ts = HabitosCore.tomas(nuevo, clave);
    const hechas = ts.filter(t => t.hecha).length;
    const texto = hechas === ts.length ? `✓ ${nuevo.name}: todas las tomas de hoy` : `✓ ${nuevo.name}: ${hora} (${hechas} de ${ts.length})`;
    this.showToast(texto, () => this.marcarTomaHabito(id, hora, false), 'Deshacer');
  },

  // Hoy, ayer o anteayer («se me olvidó apuntarlo»)
  marcarHabitoDia(id, clave, done = true) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    const ahora = Date.now();
    if (!habito || !HabitosCore.marcable(clave, ahora)) return;
    const nuevo = HabitosCore.marcar(habito, clave, done);
    this.modGuardar('habits', nuevo);
    this.programarAvisosHabitos();
    this.render();
    if (!done) return;
    if (this.state.settings?.vibration && 'vibrate' in navigator) { try { navigator.vibrate(18); } catch (e) {} }
    const racha = HabitosCore.racha(nuevo, ahora);
    const cuando = clave === HabitosCore.claveDia(ahora) ? '' : ` (${fechaCorta(clave)})`;
    this.showToast(`✓ ${nuevo.name}${cuando}${racha > 1 ? ` · racha de ${racha} ${HabitosCore.unidadRacha(nuevo, racha)}` : ''}`, () => this.marcarHabitoDia(id, clave, false), 'Deshacer');
  },

  // Hoja «¿Hasta cuándo?»: un toque para lo habitual o una fecha
  elegirPausaHabito(id) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    const hasta = dias => { const d = new Date(); d.setDate(d.getDate() + dias - 1); return HabitosCore.claveDia(d.getTime()); };
    const opcion = (dias, texto) => html`<button type="button" data-on-click="${accion('pausarHabito', id, hasta(dias))}"
      class="w-full min-h-[48px] px-4 rounded-xl theme-card-subtle border theme-border text-sm font-semibold text-left">${texto} <span class="font-normal theme-text-muted">· hasta el ${fechaCorta(hasta(dias))}</span></button>`;
    this.abrirHoja('pausar-habito', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">¿Cuánto tiempo?</h2>
        <p class="text-xs theme-text-muted mt-1 break-words">«${habito.name}» no se sugiere ni avisa, y la racha te espera.</p>
      </div>
      <div class="px-5 py-4 space-y-2">
        ${opcion(3, '3 días')}${opcion(7, '1 semana')}${opcion(14, '2 semanas')}
        <label class="block text-xs font-semibold theme-text-muted pt-1">Hasta otra fecha (incluida)
          <input type="date" min="${hasta(1)}" data-on-change="${accion('pausarHabito', id, '$value')}"
            class="mt-1 w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm" />
        </label>
      </div>
      <div class="px-5 pb-5 flex justify-end">
        <button type="button" data-on-click="${accion('cerrarHoja', 'pausar-habito')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Cancelar</button>
      </div>`, 'Pausar hábito');
  },

  // `hasta`: 'AAAA-MM-DD', último día en pausa. Sin fecha, una semana.
  pausarHabito(id, hasta) {
    // Una fecha a medio escribir o vacía no pausa nada
    if (hasta !== undefined && !(String(hasta) >= HabitosCore.claveDia(Date.now()))) return;
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    const nuevo = HabitosCore.pausar(habito, hasta);
    this.cerrarHoja?.('pausar-habito');
    this._habitoEditando = null;
    this.modGuardar('habits', nuevo);
    this.programarAvisosHabitos();
    this.render();
    this.showToast(`⏸️ ${habito.name} en pausa hasta el ${fechaCorta(nuevo.pause.to)}. La racha te espera.`, () => this.reanudarHabito(id, habito), 'Deshacer');
  },

  // `previo`: para Deshacer una pausa recién puesta
  reanudarHabito(id, previo = null) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    const nuevo = previo ? { ...previo } : HabitosCore.reanudar(habito);
    this._habitoEditando = null;
    this.modGuardar('habits', nuevo);
    this.programarAvisosHabitos();
    this.render();
    if (!previo) this.showToast(`▶️ ${habito.name} de vuelta.`);
  },

  borrarHabito(id) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    this._habitoEditando = null;
    this.modBorrar('habits', id);
    this.programarAvisosHabitos();
    this.render();
    this.showToast(`Hábito quitado: ${habito.name}`, () => { this.modGuardar('habits', { ...habito, deleted: false }); this.programarAvisosHabitos(); this.render(); }, 'Deshacer');
  },

  // Desde un pensamiento verde de Soltar (🌱): lo convierte en hábito (deshacer lo devuelve)
  convertirEnHabito(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const habito = HabitosCore.crear({ name: String(item.content || '').split('\n')[0] });
    if (!habito) return;
    this.modGuardar('habits', habito);
    const idx = this.getPensaderoIndex(item.id);
    this.deletePensaderoItem(item.id);
    this.showToast(`🌱 Ahora es un hábito: ${habito.name}`, () => this.undoableRestore(() => {
      this.cancelPendingDelete(item.id);
      this.state.pensadero.splice(Math.min(idx, this.state.pensadero.length), 0, item);
      this.modBorrar('habits', habito.id);
    }), 'Deshacer');
  },
});
