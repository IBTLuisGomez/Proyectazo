/* exported AgendaCore */
// Módulo Agenda (Fases 43-45): eventos a mano o desde un archivo .ics (Google, Outlook, Apple), cuánto
// queda libre hasta el próximo y avisos de transición. No necesita cuenta de Google ni sale a internet.
// Arriba la lógica sin DOM (AgendaCore); abajo la ficha de Repasar.
// Documento (colección «events»): { id, title, start, end, allDay, free, place, origin, nota?, tipo?, rrule?, exdates?,
// enlace?: { tipo, id }, oculto?, editado?, createdAt, updatedAt, deleted? }. `rrule` es una regla RFC 5545 sin «RRULE:» (la misma que usa
// Google Calendar en `recurrence`), `exdates` los inicios (ISO) que se quitaron de la serie y `tipo: 'bloque'` marca
// los bloques de foco que agenda la app (en Google serían `eventType: focusTime`). Ver docs/GUIA_GOOGLE.md.
const AgendaCore = (() => {
  const MIN = 60000;
  const DIA = 24 * 60 * MIN;
  const MARGEN = 10;          // minutos para prepararse antes de un evento
  const MAX_EVENTOS = 300;
  const VENTANA = 90;         // días hacia delante que se importan
  const DIAS_ICS = ['SU', 'MO', 'TU', 'WE', 'TH', 'FR', 'SA'];
  const t = iso => new Date(iso).getTime();

  const nuevoId = () => 'ev' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Dos huellas de 32 bits: el mismo evento da siempre el mismo id al volver a importar
  function huella(texto) {
    let a = 0x811c9dc5;
    let b = 5381;
    for (let i = 0; i < texto.length; i++) {
      a = Math.imul(a ^ texto.charCodeAt(i), 0x01000193) >>> 0;
      b = (Math.imul(b, 33) ^ texto.charCodeAt(i)) >>> 0;
    }
    return a.toString(36) + b.toString(36);
  }

  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const title = String(datos.title || '').trim().slice(0, 120);
    const ini = t(datos.start);
    if (!title || !datos.start || !Number.isFinite(ini)) return null;
    let fin = t(datos.end);
    if (!Number.isFinite(fin) || fin <= ini) fin = ini + 60 * MIN;
    const ev = {
      id: datos.id || nuevoId(), title, start: new Date(ini).toISOString(), end: new Date(fin).toISOString(),
      allDay: datos.allDay === true, free: datos.free === true, place: String(datos.place || '').trim().slice(0, 120),
      origin: String(datos.origin || '').slice(0, 120), createdAt: ahoraIso, updatedAt: ahoraIso
    };
    const nota = String(datos.nota || '').trim().slice(0, 500);
    if (nota) ev.nota = nota;
    if (datos.tipo === 'bloque') ev.tipo = 'bloque';
    // Enlace con lo que lo creó (un elemento de lista, una tarea, un gasto), para los puentes entre módulos
    const enlace = datos.enlace;
    if (enlace && typeof enlace === 'object' && enlace.tipo && enlace.id) ev.enlace = { tipo: String(enlace.tipo).slice(0, 20), id: String(enlace.id).slice(0, 80) };
    const regla = reglaValida(datos.rrule);
    if (regla) {
      ev.rrule = regla;
      const fuera = (Array.isArray(datos.exdates) ? datos.exdates : []).map(t).filter(Number.isFinite);
      if (fuera.length) ev.exdates = [...new Set(fuera)].sort((a, b) => a - b).slice(-200).map(ms => new Date(ms).toISOString());
    }
    return ev;
  }

  // ---------------- Repeticiones de los eventos propios ----------------
  // Lo que se elige en el formulario → regla RFC 5545. «mesdia» es «el segundo martes de cada mes» (o «el último»).
  const REPITE = [
    ['', 'No se repite'], ['dia', 'Cada día'], ['laborables', 'De lunes a viernes'], ['semana', 'Cada semana'],
    ['mes', 'Cada mes, el mismo día'], ['mesdia', 'Cada mes, el mismo día de la semana'], ['anio', 'Cada año']
  ];

  function reglaRepite(clave, inicioMs) {
    const d = new Date(inicioMs);
    if (clave === 'dia') return 'FREQ=DAILY';
    if (clave === 'laborables') return 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR';
    if (clave === 'semana') return 'FREQ=WEEKLY';
    if (clave === 'mes') return 'FREQ=MONTHLY';
    if (clave === 'anio') return 'FREQ=YEARLY';
    if (clave === 'mesdia' && Number.isFinite(d.getTime())) {
      const largo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
      const n = d.getDate() + 7 > largo ? -1 : Math.ceil(d.getDate() / 7);
      return `FREQ=MONTHLY;BYDAY=${n}${DIAS_ICS[d.getDay()]}`;
    }
    return '';
  }

  function claveRepite(rrule) {
    const r = String(rrule || '');
    if (!r) return '';
    if (r === 'FREQ=DAILY') return 'dia';
    if (r === 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR') return 'laborables';
    if (r === 'FREQ=WEEKLY') return 'semana';
    if (r === 'FREQ=MONTHLY') return 'mes';
    if (/^FREQ=MONTHLY;BYDAY=-?\d(SU|MO|TU|WE|TH|FR|SA)$/.test(r)) return 'mesdia';
    if (r === 'FREQ=YEARLY') return 'anio';
    return 'otra';
  }

  const ORDINAL = { 1: 'primer', 2: 'segundo', 3: 'tercer', 4: 'cuarto', '-1': 'último' };
  const DIA_ES = { SU: 'domingo', MO: 'lunes', TU: 'martes', WE: 'miércoles', TH: 'jueves', FR: 'viernes', SA: 'sábado' };

  // «Cada semana», «Cada mes, el segundo martes»... para la fila y Nexus
  function textoRepite(rrule) {
    const clave = claveRepite(rrule);
    if (clave === 'mesdia') {
      const m = /BYDAY=(-?\d)(\w\w)$/.exec(rrule);
      return `Cada mes, el ${ORDINAL[m[1]] || m[1]} ${DIA_ES[m[2]]}`;
    }
    const fila = REPITE.find(x => x[0] === clave);
    return fila && clave ? fila[1] : clave === 'otra' ? 'Se repite' : '';
  }

  // Solo reglas que este módulo sabe repetir; el resto no se guarda (mejor un evento suelto que fechas inventadas)
  function reglaValida(rrule) {
    const r = String(rrule || '').replace(/^RRULE:/i, '').trim().toUpperCase().slice(0, 200);
    if (!r || !/^FREQ=(DAILY|WEEKLY|MONTHLY|YEARLY)/.test(r)) return '';
    return repeticiones({ pared: Date.UTC(2026, 0, 1, 9), dia: false, zona: 'UTC' }, leerRegla(r), Date.UTC(2026, 1, 1)) ? r : '';
  }

  // Números del reloj de este equipo guardados como si fueran UTC (lo que usa `repeticiones`)
  const paredLocal = ms => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes(), d.getSeconds()); };

  // Las fechas de una serie que tocan [desdeMs, hastaMs]. Cada una lleva `serie` (id del original) e `inicio`
  // (su hora sin cambiar, para quitarla o cambiarla sola). Su id es estable: el aviso y la ficha la reconocen.
  function instancias(d, desdeMs, hastaMs) {
    const ini = t(d.start);
    const dura = Math.max(MIN, t(d.end) - ini);
    const r = repeticiones({ pared: paredLocal(ini), dia: !!d.allDay, zona: 'local' }, leerRegla(d.rrule), paredLocal(hastaMs) + DIA);
    if (!r) return ini + dura > desdeMs && ini <= hastaMs ? [d] : [];
    const fuera = new Set((d.exdates || []).map(t));
    const out = [];
    for (const p of r) {
      const s = instante(p, 'local');
      if (s > hastaMs) break;
      if (s + dura <= desdeMs || fuera.has(s)) continue;
      out.push({ ...d, id: `${d.id}~${s.toString(36)}`, start: new Date(s).toISOString(), end: new Date(s + dura).toISOString(), serie: d.id, inicio: new Date(s).toISOString() });
    }
    return out;
  }

  // ---------------- Lectura de .ics ----------------
  const limpio = v => String(v || '').replace(/\\n/gi, ' ').replace(/\\([,;\\])/g, '$1').trim();

  function leerLinea(linea) {
    const m = /^([A-Za-z-]+)((?:;[^=;:]+=(?:"[^"]*"|[^;:]*))*):(.*)$/.exec(linea);
    if (!m) return null;
    const params = {};
    for (const p of m[2].matchAll(/;([^=;:]+)=("[^"]*"|[^;:]*)/g)) params[p[1].toUpperCase()] = p[2].replace(/"/g, '');
    return { nombre: m[1].toUpperCase(), params, valor: m[3] };
  }

  // Hora de pared: los números del reloj guardados como si fueran UTC, más su zona
  function leerFecha(valor, params = {}) {
    const m = /^(\d{4})(\d{2})(\d{2})(?:T(\d{2})(\d{2})(\d{2})?(Z)?)?$/.exec(String(valor || '').trim());
    if (!m) return null;
    const pared = Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] || 0), +(m[5] || 0), +(m[6] || 0));
    return { pared, dia: m[4] === undefined, zona: m[7] ? 'UTC' : params.TZID || 'local' };
  }

  function desfase(ms, zona) {
    const p = {};
    const formato = new Intl.DateTimeFormat('en-US', { timeZone: zona, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric' });
    for (const x of formato.formatToParts(new Date(ms))) p[x.type] = Number(x.value);
    return Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute, p.second) - ms;
  }

  // Hora de pared → instante. Una zona desconocida se toma como la de este equipo.
  function instante(pared, zona) {
    if (zona === 'UTC') return pared;
    if (zona !== 'local') {
      try {
        return pared - desfase(pared - desfase(pared, zona), zona);
      } catch (e) { /* zona no IANA: sigue como local */ }
    }
    const d = new Date(pared);
    return new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes(), d.getUTCSeconds()).getTime();
  }

  function leerRegla(valor) {
    const r = {};
    for (const par of valor.split(';')) { const [k, v] = par.split('='); r[k.toUpperCase()] = v; }
    return r;
  }

  // BYDAY mensual → función que, dado el día 1 de un mes (hora de pared), da sus fechas en orden.
  // null si hay algo que no se sabe leer.
  function diasDelMes(dias, setpos) {
    const pos = setpos === undefined ? null : Number(setpos);
    if (pos !== null && (!Number.isInteger(pos) || pos === 0 || Math.abs(pos) > 5 || dias.length !== 1)) return null;
    const partes = dias.map(x => /^([+-]?[1-5])?(SU|MO|TU|WE|TH|FR|SA)$/.exec(x));
    if (partes.some(m => !m) || partes.some(m => (m[1] ? 1 : 0) + (pos !== null ? 1 : 0) !== 1)) return null;
    return primero => {
      const d = new Date(primero);
      const largo = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + 1, 0)).getUTCDate();
      const out = [];
      for (const m of partes) {
        const n = m[1] ? Number(m[1]) : pos;
        const dia = DIAS_ICS.indexOf(m[2]);
        const primerDia = 1 + ((dia - d.getUTCDay() + 7) % 7);
        const ultimoDia = primerDia + Math.floor((largo - primerDia) / 7) * 7;
        const fecha = n > 0 ? primerDia + (n - 1) * 7 : ultimoDia + (n + 1) * 7;
        if (fecha >= 1 && fecha <= largo) out.push(primero + (fecha - 1) * DIA);
      }
      return out.sort((a, b) => a - b);
    };
  }

  // Horas de pared de las repeticiones hasta `hasta`. null = regla que no se sabe repetir.
  function repeticiones(ini, regla, hasta) {
    const paso = Math.max(1, parseInt(regla.INTERVAL, 10) || 1);
    const cuenta = parseInt(regla.COUNT, 10) || Infinity;
    const until = leerFecha(regla.UNTIL);
    const pasada = p => {
      if (!until) return false;
      if (until.dia) return p > until.pared + DIA - 1;
      return until.zona === 'UTC' ? instante(p, ini.zona) > until.pared : p > until.pared;
    };
    const d0 = new Date(ini.pared);
    const dias = regla.BYDAY ? regla.BYDAY.toUpperCase().split(',') : null;
    // «El segundo martes de cada mes»: BYDAY=2TU (Google) o BYDAY=TU;BYSETPOS=2 (Outlook)
    const mensual = regla.FREQ === 'MONTHLY' && dias ? diasDelMes(dias, regla.BYSETPOS) : null;
    const raras = ['BYSETPOS', 'BYMONTHDAY', 'BYMONTH', 'BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE'].filter(k => regla[k]);
    const conocidas = raras.every(k => (k === 'BYSETPOS' && mensual)
      || (k === 'BYMONTHDAY' && regla.FREQ !== 'WEEKLY' && regla.FREQ !== 'DAILY' && Number(regla[k]) === d0.getUTCDate())
      || (k === 'BYMONTH' && regla.FREQ === 'YEARLY' && Number(regla[k]) === d0.getUTCMonth() + 1));
    if (!conocidas || (dias && !mensual && (regla.FREQ !== 'WEEKLY' || dias.some(x => !DIAS_ICS.includes(x))))) return null;
    const out = [];
    let n = 0;
    // false = la serie terminó
    const meter = p => {
      if (p < ini.pared) return true;
      if (p > hasta || pasada(p) || n >= cuenta) return false;
      n++;
      out.push(p);
      return true;
    };
    if (regla.FREQ === 'DAILY') {
      for (let p = ini.pared; meter(p);) p += paso * DIA;
    } else if (regla.FREQ === 'WEEKLY') {
      const inicio = regla.WKST === 'SU' ? 0 : 1;
      const orden = (dias || [DIAS_ICS[d0.getUTCDay()]]).map(x => (DIAS_ICS.indexOf(x) - inicio + 7) % 7).sort((a, b) => a - b);
      const semana = ini.pared - ((d0.getUTCDay() - inicio + 7) % 7) * DIA;
      for (let s = semana, sigue = true; sigue; s += 7 * paso * DIA) sigue = orden.every(k => meter(s + k * DIA));
    } else if (mensual) {
      for (let i = 0; i < 2400; i++) {
        const base = Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i * paso, 1, d0.getUTCHours(), d0.getUTCMinutes(), d0.getUTCSeconds());
        const fechas = mensual(base);
        if (!fechas.every(meter) || base > hasta) break;
      }
    } else if (regla.FREQ === 'MONTHLY' || regla.FREQ === 'YEARLY') {
      const meses = paso * (regla.FREQ === 'YEARLY' ? 12 : 1);
      for (let i = 0; i < 2400; i++) {
        const d = new Date(Date.UTC(d0.getUTCFullYear(), d0.getUTCMonth() + i * meses, 1, d0.getUTCHours(), d0.getUTCMinutes(), d0.getUTCSeconds()));
        const mes = d.getUTCMonth();
        d.setUTCDate(d0.getUTCDate());
        if (d.getUTCMonth() !== mes) { // el 31 no existe ese mes
          if (d.getTime() > hasta) break;
          continue;
        }
        if (!meter(d.getTime())) break;
      }
    } else return null;
    return out;
  }

  function duracion(e) {
    const ini = e.DTSTART;
    if (e.DTEND) return instante(e.DTEND.pared, e.DTEND.zona) - instante(ini.pared, ini.zona);
    const m = /^P(?:(\d+)W)?(?:(\d+)D)?(?:T(?:(\d+)H)?(?:(\d+)M)?(?:\d+S)?)?$/.exec(e.DURATION || '');
    if (m) return ((+(m[1] || 0) * 7 + +(m[2] || 0)) * 24 * 60 + +(m[3] || 0) * 60 + +(m[4] || 0)) * MIN;
    return ini.dia ? DIA : 0;
  }

  // Lo que cae entre hoy y `VENTANA` días. `parciales`: series cuya regla no se entiende (se importa
  // solo su primera fecha, nunca fechas inventadas).
  function leerICS(contenido, ahoraMs = Date.now()) {
    const lineas = String(contenido || '').replace(/\r\n?/g, '\n').replace(/\n[ \t]/g, '').split('\n');
    const crudos = [];
    let ev = null;
    let dentro = 0; // VALARM y otros bloques dentro de un evento
    let nombre = '';
    for (const l of lineas) {
      const x = leerLinea(l);
      if (!x) continue;
      if (x.nombre === 'X-WR-CALNAME' && !ev) nombre = limpio(x.valor);
      if (x.nombre === 'BEGIN') {
        if (ev) dentro++;
        else if (x.valor.trim().toUpperCase() === 'VEVENT') ev = { ex: [] };
      } else if (x.nombre === 'END') {
        if (ev && dentro) dentro--;
        else if (ev) { crudos.push(ev); ev = null; }
      } else if (ev && !dentro) {
        if (x.nombre === 'EXDATE') x.valor.split(',').forEach(v => { const f = leerFecha(v, x.params); if (f) ev.ex.push(f); });
        else if (['DTSTART', 'DTEND', 'RECURRENCE-ID'].includes(x.nombre)) ev[x.nombre] = leerFecha(x.valor, x.params);
        else if (['SUMMARY', 'LOCATION', 'UID', 'RRULE', 'STATUS', 'TRANSP', 'DURATION'].includes(x.nombre)) ev[x.nombre] = x.valor.trim();
      }
    }
    const hoy = new Date(ahoraMs);
    hoy.setHours(0, 0, 0, 0);
    const desde = hoy.getTime();
    const hasta = desde + VENTANA * DIA;
    const idCambio = e => (e['RECURRENCE-ID'] ? instante(e['RECURRENCE-ID'].pared, e['RECURRENCE-ID'].zona) : null);
    const cambiadas = new Set(crudos.filter(e => e['RECURRENCE-ID']).map(e => `${e.UID}|${idCambio(e)}`));
    const eventos = [];
    let parciales = 0;
    for (const e of crudos) {
      const ini = e.DTSTART;
      if (!ini || String(e.STATUS || '').toUpperCase() === 'CANCELLED') continue;
      const dura = duracion(e);
      const cambio = idCambio(e);
      const serie = !!e.RRULE && cambio === null;
      let fechas = [ini.pared];
      if (serie) {
        const r = repeticiones(ini, leerRegla(e.RRULE), hasta + DIA);
        if (r) fechas = r; else parciales++;
      }
      const fuera = new Set(e.ex.map(f => (f.dia ? `d${f.pared / DIA}` : instante(f.pared, f.zona))));
      const uid = limpio(e.UID) || `${e.SUMMARY || ''}|${ini.pared}`;
      for (const p of fechas) {
        const start = instante(p, ini.zona);
        if (start + Math.max(dura, MIN) <= desde || start > hasta) continue;
        if (serie && (fuera.has(start) || fuera.has(`d${Math.floor(p / DIA)}`) || cambiadas.has(`${e.UID}|${start}`))) continue;
        eventos.push({
          id: 'ics' + huella(`${uid}|${cambio !== null ? cambio : serie ? start : ''}`), title: limpio(e.SUMMARY) || '(sin título)', place: limpio(e.LOCATION),
          start: new Date(start).toISOString(), end: new Date(start + Math.max(dura, MIN)).toISOString(), allDay: ini.dia, free: String(e.TRANSP || '').toUpperCase() === 'TRANSPARENT'
        });
      }
    }
    eventos.sort((a, b) => t(a.start) - t(b.start));
    return { eventos: eventos.slice(0, MAX_EVENTOS), recortados: Math.max(0, eventos.length - MAX_EVENTOS), nombre: nombre.slice(0, 100), parciales };
  }

  // Qué guardar y qué quitar para que la agenda quede como el archivo. Lo pasado, lo de otros calendarios
  // y lo apuntado a mano no se tocan. Un archivo sin eventos no borra nada.
  function planImportar(docs, leido, origen, ahoraMs = Date.now()) {
    const campos = ['title', 'start', 'end', 'allDay', 'free', 'place', 'origin'];
    const actuales = new Map((docs || []).map(d => [d.id, d]));
    const iso = new Date(ahoraMs).toISOString();
    const guardar = [];
    // Lo que el usuario ocultó o cambió a mano se respeta: reimportar no lo devuelve ni lo pisa
    const suyo = d => d && !d.deleted && (d.oculto || d.editado);
    for (const e of leido.eventos) {
      const nuevo = crear({ ...e, origin: origen }, iso);
      const previo = actuales.get(e.id);
      if (suyo(previo)) continue;
      if (nuevo && (!previo || previo.deleted || campos.some(c => previo[c] !== nuevo[c]))) guardar.push(nuevo);
    }
    const siguen = new Set(leido.eventos.map(e => e.id));
    const quitar = leido.eventos.length && !leido.recortados
      ? (docs || []).filter(d => d && !d.deleted && !d.editado && d.origin === origen && t(d.start) > ahoraMs && !siguen.has(d.id)).map(d => d.id) : [];
    // Lo importado de este calendario que acabó hace más de 60 días ya no sirve y solo hace crecer la sincronización
    const viejo = ahoraMs - 60 * DIA;
    for (const d of docs || []) if (d && !d.deleted && !d.rrule && d.origin === origen && t(d.end) < viejo && !quitar.includes(d.id)) quitar.push(d.id);
    return { guardar, quitar };
  }

  // ---------------- Huecos y avisos ----------------
  // Lo que se ve, con las series convertidas en sus fechas entre `desdeMs` y `hastaMs`
  function vivos(docs, desdeMs = Date.now() - DIA, hastaMs = Date.now() + VENTANA * DIA) {
    return (docs || []).filter(d => d && !d.deleted && !d.oculto && Number.isFinite(t(d.start)))
      .flatMap(d => (d.rrule ? instancias(d, desdeMs, hastaMs) : [d]))
      .sort((a, b) => t(a.start) - t(b.start));
  }
  const conHora = (docs, desdeMs, hastaMs) => vivos(docs, desdeMs, hastaMs).filter(d => !d.allDay && !d.free);

  function proximos(docs, ahoraMs, dias = 7) {
    const fin = new Date(ahoraMs);
    fin.setHours(0, 0, 0, 0);
    fin.setDate(fin.getDate() + dias);
    return vivos(docs, ahoraMs - DIA, fin.getTime()).filter(d => t(d.end) > ahoraMs && t(d.start) < fin.getTime());
  }

  // Un evento por id, también una fecha de una serie («id~inicio»)
  function porId(docs, id) {
    const vivo = d => d && !d.deleted && !d.oculto;
    const directo = (docs || []).find(d => d.id === id);
    if (directo) return vivo(directo) ? directo : null;
    const [base, marca] = String(id || '').split('~');
    const serie = (docs || []).find(d => d.id === base && d.rrule);
    const ms = parseInt(marca, 36);
    if (!vivo(serie) || !Number.isFinite(ms)) return null;
    return instancias(serie, ms, ms).find(x => x.id === id) || null;
  }

  // Quitar: lo apuntado a mano se borra, lo importado se oculta (reimportar no lo devuelve) y una fecha de
  // una serie se añade a sus `exdates`. Devuelve { guardar, borrar, previo } para aplicar y deshacer.
  function planQuitar(docs, evento, ahoraIso = new Date().toISOString()) {
    if (evento.serie) {
      const serie = (docs || []).find(d => d.id === evento.serie);
      if (!serie) return null;
      const exdates = [...(serie.exdates || []), evento.inicio];
      return { guardar: [{ ...serie, exdates, updatedAt: ahoraIso }], borrar: [], previo: [serie] };
    }
    const previo = (docs || []).find(d => d.id === evento.id);
    if (!previo) return null;
    if (previo.origin) return { guardar: [{ ...previo, oculto: true, updatedAt: ahoraIso }], borrar: [], previo: [previo] };
    return { guardar: [], borrar: [previo.id], previo: [previo] };
  }

  // Cambiar solo una fecha de una serie: se quita de la serie y queda un evento suelto con los cambios
  function planSoloEste(docs, evento, nuevo, ahoraIso = new Date().toISOString()) {
    const q = planQuitar(docs, evento, ahoraIso);
    if (!q || !nuevo) return null;
    const suelto = { ...nuevo, id: nuevoId() };
    delete suelto.rrule;
    delete suelto.exdates;
    return { guardar: [...q.guardar, suelto], borrar: [], previo: q.previo, creado: suelto };
  }

  // Minutos ocupados (con hora y no libres, sin contar dos veces lo que se solapa) del día de `diaMs`
  function carga(docs, diaMs) {
    const ini = new Date(diaMs).setHours(0, 0, 0, 0);
    const fin = ini + DIA;
    let total = 0;
    let hasta = ini;
    for (const e of conHora(docs, ini, fin)) {
      const a = Math.max(t(e.start), hasta);
      const b = Math.min(t(e.end), fin);
      if (b > a) { total += b - a; hasta = b; }
    }
    return Math.round(total / MIN);
  }

  // Bloques de foco que agendó la app y que pisa `evento`: se ofrecen mover al siguiente hueco
  function choques(docs, evento, ahoraMs = Date.now()) {
    if (!evento || evento.tipo === 'bloque' || evento.allDay || evento.free) return [];
    const a = t(evento.start);
    const b = t(evento.end);
    return conHora(docs, a - DIA, b + DIA).filter(x => x.tipo === 'bloque' && x.id !== evento.id && !x.serie && t(x.start) > ahoraMs && t(x.start) < b && t(x.end) > a);
  }

  // «90 min» o «8 h» o «2 días»
  function duraTexto(min) {
    const m = Math.round(Number(min) || 0);
    if (m >= 1440 && m % 1440 === 0) return m === 1440 ? '1 día' : `${m / 1440} días`;
    if (m >= 120 && m % 60 === 0) return `${m / 60} h`;
    if (m > 90) return `${Math.floor(m / 60)} h ${m % 60} min`;
    return `${m} min`;
  }

  // Lo de hoy: { ahora } si estás en algo; { siguiente, libre, util } si algo viene; null si nada
  function hueco(docs, ahoraMs) {
    const hoy = proximos(docs, ahoraMs, 1).filter(d => !d.allDay && !d.free);
    const ahora = hoy.find(d => t(d.start) <= ahoraMs);
    if (ahora) return { ahora };
    const siguiente = hoy[0];
    if (!siguiente) return null;
    const libre = Math.floor((t(siguiente.start) - ahoraMs) / MIN);
    return { siguiente, libre, util: Math.max(0, libre - MARGEN) };
  }

  // Minutos de aviso elegibles; el primero se elige en la ficha y siempre hay otro a los 5
  const MARGENES = [5, 10, 15, 30];
  const margenValido = m => (MARGENES.includes(Number(m)) ? Number(m) : 15);

  // Avisos de transición: `margen` y 5 minutos antes, los próximos 30 días (el servidor acepta 31).
  // Un bloque de foco no es una cita: el último aviso invita a empezar, no a salir.
  const DIAS_AVISOS = 30;
  function avisos(docs, ahoraMs, margen = 15) {
    const out = [];
    const m = margenValido(margen);
    const minutos = m > 5 ? [m, 5] : [5];
    const hasta = ahoraMs + DIAS_AVISOS * DIA;
    for (const d of conHora(docs, ahoraMs, hasta + 60 * MIN)) {
      minutos.forEach((min, n) => {
        const sendAt = t(d.start) - min * MIN;
        if (sendAt > ahoraMs && sendAt < hasta) {
          const ultimo = n === minutos.length - 1;
          const lugar = d.place ? ` ${d.place}.` : '';
          const body = !ultimo ? 'Ve cerrando lo que haces. Apunta dónde te quedas.'
            : d.tipo === 'bloque' ? 'Empieza tu bloque de foco. Ten a mano lo que necesitas.' : `Hora de moverte.${lugar}`;
          out.push({ taskId: `evento:${d.id}:${n}`, title: `🗓️ ${d.title} en ${min} min`, body, sendAt });
        }
      });
    }
    return out.sort((a, b) => a.sendAt - b.sendAt).slice(0, 200);
  }

  // Primer hueco libre de `minutos` desde `desdeMs`, entre `inicio` y `fin` horas, en los próximos `dias`.
  // Respeta lo que ya está en la agenda con hora (no lo marcado como libre). Sábado y domingo no cuentan salvo
  // `finde`, y un día con un evento de todo el día ocupado (vacaciones, mudanza) tampoco. `excluir`: id que no
  // cuenta como ocupado (el bloque que se está moviendo). null si no hay.
  function primerHueco(docs, desdeMs, minutos, { inicio = 9, fin = 19, dias = 14, finde = false, excluir = null } = {}) {
    const dura = Math.max(5, Number(minutos) || 30) * MIN;
    const cuarto = ms => Math.ceil(ms / (15 * MIN)) * 15 * MIN;
    const todo = vivos(docs, desdeMs - DIA, desdeMs + (dias + 2) * DIA).filter(d => d.id !== excluir && !d.free);
    const ocupado = todo.filter(d => !d.allDay);
    const diasEnteros = todo.filter(d => d.allDay);
    let desde = cuarto(desdeMs);
    for (let i = 0; i <= dias; i++) {
      const dia = new Date(desdeMs);
      dia.setDate(dia.getDate() + i);
      const abre = new Date(dia).setHours(inicio, 0, 0, 0);
      const cierra = new Date(dia).setHours(fin, 0, 0, 0);
      const semana = dia.getDay();
      if ((!finde && (semana === 0 || semana === 6)) || diasEnteros.some(e => t(e.start) < cierra && t(e.end) > abre)) continue;
      let c = Math.max(desde, abre);
      for (const e of ocupado) {
        if (t(e.end) <= c) continue;
        if (t(e.start) >= c + dura) break;
        c = cuarto(t(e.end));
      }
      if (c + dura <= cierra) return c;
      desde = abre;
    }
    return null;
  }

  // Valor para <input type="datetime-local"> en la hora de este equipo (toISOString daría UTC)
  function paraInput(ms) {
    const d = new Date(ms);
    const dos = n => String(n).padStart(2, '0');
    return `${d.getFullYear()}-${dos(d.getMonth() + 1)}-${dos(d.getDate())}T${dos(d.getHours())}:${dos(d.getMinutes())}`;
  }

  const hora = iso => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  // Una línea de .ics: texto escapado (\\ ; , y saltos) y plegada a 75 octetos como pide RFC 5545
  const escICS = v => String(v).replace(/\\/g, '\\\\').replace(/;/g, '\\;').replace(/,/g, '\\,').replace(/\r?\n/g, '\\n');
  function lineaICS(linea) {
    const bytes = c => new TextEncoder().encode(c).length;
    const partes = [];
    let actual = '';
    let largo = 0;
    for (const c of String(linea)) {
      const n = bytes(c);
      if (largo + n > (partes.length ? 74 : 75)) { partes.push(actual); actual = ''; largo = 0; }
      actual += c;
      largo += n;
    }
    partes.push(actual);
    return partes.join('\r\n ');
  }

  // Capa de solo lectura en la lista (puente con Finanzas y Tareas): pagos fijos y fechas límite.
  // No son eventos: no se guardan, no cuentan en la carga del día ni en los huecos, y no avisan desde aquí
  // (sus avisos ya los manda su módulo). cobros: FinanzasCore.cobrosEntre(); proyectos: state.projects.
  // → [{ id, capa: 'pago'|'limite', start, end, allDay, title, detalle, hecho, ref }] ordenado por fecha
  function vencimientos({ cobros = [], proyectos = [] } = {}, desdeMs, hastaMs) {
    const out = [];
    for (const c of cobros || []) {
      if (!c || !c.fijo || !(c.cuando >= desdeMs && c.cuando <= hastaMs)) continue;
      const iso = new Date(c.cuando).toISOString();
      out.push({ id: `capa-${c.id}`, capa: 'pago', start: iso, end: iso, allDay: true, title: c.fijo.note, hecho: !!c.pagado,
        detalle: c.fijo.auto === false ? (c.pagado ? 'Pagado' : 'Toca pagarlo') : 'Se cobra solo', importe: c.fijo.amount, ref: c.fijo.id });
    }
    for (const p of proyectos || []) {
      if (!p || p.inBaul || p.deleted) continue;
      for (const tarea of p.tasks || []) {
        if (!tarea || tarea.deleted || tarea.column === 'victorias') continue;
        const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(tarea.deadline || ''));
        if (!m) continue;
        const dia = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime();
        if (dia + DIA <= desdeMs || dia > hastaMs) continue;
        const iso = new Date(dia).toISOString();
        out.push({ id: `capa-limite-${tarea.id}`, capa: 'limite', start: iso, end: new Date(dia + DIA).toISOString(), allDay: true,
          title: String(tarea.title || 'Tarea'), detalle: `Fecha límite · ${p.emoji || '🎯'} ${p.name || ''}`.trim(), hecho: false, ref: p.id });
      }
    }
    return out.sort((a, b) => t(a.start) - t(b.start));
  }

  return {
    vencimientos,
    MARGEN, VENTANA, MARGENES, REPITE, DIAS_AVISOS, margenValido, crear, leerICS, planImportar, vivos, proximos, porId, planQuitar, planSoloEste,
    hueco, avisos, primerHueco, carga, choques, duraTexto, reglaRepite, claveRepite, textoRepite, paraInput, hora, escICS, lineaICS
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AgendaCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'agenda', nombre: 'Agenda', icono: '🗓️', coleccion: 'events', render: 'renderViewAgenda',
  descripcion: 'Tus eventos (a mano, desde un archivo .ics o conectando Google Calendar), cuánto te queda libre y un aviso antes de cada uno.',
  resumen: (docs, ahoraMs) => {
    const hoy = AgendaCore.proximos(docs, ahoraMs, 1);
    if (!hoy.length) return '';
    const e = hoy.find(x => !x.allDay) || hoy[0];
    return `Hoy: ${e.title}${e.allDay ? '' : ` a las ${AgendaCore.hora(e.start)}`}${hoy.length > 1 ? ` y ${hoy.length - 1} más` : ''}.`;
  }
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  // Preferencias del módulo: minutos del primer aviso, si Nexus puede ver la agenda y el horario de los bloques
  ajustesAgenda() {
    const a = this.state?.settings?.agenda || {};
    const hora = (v, def, min, max) => (Number.isInteger(Number(v)) && Number(v) >= min && Number(v) <= max ? Number(v) : def);
    const inicio = hora(a.inicio, 9, 5, 14);
    const fin = Math.max(inicio + 2, hora(a.fin, 19, 10, 23));
    return { aviso: AgendaCore.margenValido(a.aviso), nexus: a.nexus !== false, inicio, fin, finde: a.finde === true, capa: a.capa !== false };
  },

  // Dónde buscar hueco para un bloque de foco
  opcionesHueco() {
    const { inicio, fin, finde } = this.ajustesAgenda();
    return { inicio, fin, finde };
  },

  setAjusteAgenda(clave, valor) {
    if (!this.state.settings) this.state.settings = {};
    const actual = this.ajustesAgenda();
    if (clave === 'aviso') actual.aviso = AgendaCore.margenValido(valor);
    if (clave === 'nexus') actual.nexus = valor === true || valor === 'true';
    if (clave === 'inicio' || clave === 'fin') actual[clave] = Number(valor);
    if (clave === 'finde') actual.finde = valor === true || valor === 'true';
    if (clave === 'capa') actual.capa = valor === true || valor === 'true';
    this.state.settings.agenda = actual;
    const limpio = this.ajustesAgenda();
    this.state.settings.agenda = limpio;
    this.saveState();
    if (clave === 'aviso') this.programarAvisosAgenda();
    this.render();
    const textos = {
      aviso: `Aviso ${limpio.aviso} min antes.`,
      nexus: limpio.nexus ? 'Nexus puede ver tu agenda.' : 'Nexus ya no ve tu agenda (sí puede apuntar citas).',
      finde: limpio.finde ? 'Los bloques también pueden caer en fin de semana.' : 'Sin bloques en fin de semana.',
      capa: limpio.capa ? 'Verás pagos y fechas límite en la lista.' : 'La lista solo enseña eventos.'
    };
    this.showToast(textos[clave] || `Bloques de foco de ${limpio.inicio} a ${limpio.fin} h.`);
  },

  // «¿A la agenda?» en Soltar: la frase pinta a cita con hora futura → { at, minutos, titulo } o null
  citaParaAgenda(texto) {
    if (!this.moduloActivo('agenda') || typeof CapturaUniversal === 'undefined') return null;
    const t = CapturaUniversal.clasificar(texto, { agenda: true });
    return t && t.tipo === 'evento' && t.at > Date.now() ? t : null;
  },

  // Nexus solo recibe la agenda si el módulo está encendido y el usuario no lo ha apagado
  agendaParaNexus() {
    return this.moduloActivo('agenda') && this.ajustesAgenda().nexus;
  },

  // Una línea en «Ahora»: lo que queda hasta el próximo evento
  renderHueco() {
    if (!this.moduloActivo('agenda')) return '';
    const h = AgendaCore.hueco(this.modVivos('events'), Date.now());
    if (!h) return '';
    if (h.ahora) return String(html`<p class="text-xs theme-text-muted">🗓️ Ahora: ${h.ahora.title}, hasta las ${AgendaCore.hora(h.ahora.end)}.</p>`);
    const minutos = Math.min(25, Math.floor(h.util / 5) * 5);
    const libre = h.libre >= 60 ? `${Math.floor(h.libre / 60)} h${h.libre % 60 ? ` ${h.libre % 60} min` : ''}` : `${h.libre} min`;
    const lugar = h.siguiente.place ? ` (${h.siguiente.place})` : '';
    return String(html`
      <p class="text-xs theme-text-muted">🗓️ ${h.siguiente.title} a las ${AgendaCore.hora(h.siguiente.start)}${lugar}: ${minutos >= 5 ? `te quedan ${libre}.` : 'mejor ve preparándote.'}
        ${minutos >= 5 && minutos < 25 ? html`<button type="button" data-on-click="${accion('ajustarAlHueco', minutos)}" class="underline">Usar ${minutos} min</button>` : ''}</p>`);
  },

  ajustarAlHueco(minutos) {
    if (this.timer.isRunning) { this.showToast('El temporizador ya está en marcha.'); return; }
    this.setTimerDuration(minutos);
    this.render();
  },

  // Formulario plegado: se abre con «+ Evento» o al tocar un evento para editarlo
  abrirFormEvento(id = null) {
    this._agendaForm = { id: id || null };
    this.render();
    setTimeout(() => document.getElementById('evento-titulo')?.focus?.(), 0);
  },

  // Desde el buscador o un aviso: ir a la Agenda con el evento abierto
  abrirEventoAgenda(id) {
    this._agendaForm = { id };
    this.navigate('mod-agenda');
  },

  // Formulario nuevo ya rellenado (cuando no hay hueco para un bloque y hay que elegir la hora a mano)
  abrirEventoNuevo({ title = '', minutos = 60, nota = '', tipo = '' } = {}) {
    this._agendaForm = { id: null, title, minutos, nota, tipo };
    this.navigate('mod-agenda');
    setTimeout(() => document.getElementById('evento-inicio')?.focus?.(), 0);
  },

  cerrarFormEvento() {
    this._agendaForm = null;
    this.render();
  },

  toggleAgendaMas() {
    this._agendaMas = !this._agendaMas;
    if (this._agendaMas && this._agendaSus === undefined) this.cargarSuscripcionAgenda();
    this.render();
  },

  renderViewAgenda(container) {
    const ahora = Date.now();
    const vivos = this.modVivos('events');
    const ajustes = this.ajustesAgenda();
    // Pagos fijos y fechas límite como capa de solo lectura (se apaga en los ajustes de abajo)
    const capa = ajustes.capa ? this.vencimientosAgenda(ahora, 14) : [];
    const lista = [...AgendaCore.proximos(vivos, ahora, 14), ...capa].sort((a, b) => new Date(a.start).getTime() - new Date(b.start).getTime());
    const siguiente = lista.length ? null : AgendaCore.proximos(vivos, ahora, AgendaCore.VENTANA)[0];
    const finanzas = this.moduloActivo('finanzas') && typeof FinanzasCore !== 'undefined';
    const gastos = finanzas ? this.modVivos('expenses') : [];
    const origenes = new Set(lista.map(e => e.origin).filter(Boolean));
    const hoy = new Date(ahora).toDateString();
    const form = this._agendaForm;
    const editando = form && form.id ? AgendaCore.porId(vivos, form.id) : null;
    const minutosDe = e => Math.round((new Date(e.end) - new Date(e.start)) / 60000);
    let dia = '';
    const fila = e => {
      const fecha = new Date(Math.max(new Date(e.start).getTime(), ahora));
      const esHoy = fecha.toDateString() === hoy;
      const suyo = fecha.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
      let cabecera = '';
      if (suyo !== dia) {
        // Carga del día (como Sunsama): horas ya ocupadas, sin alarmas, solo para no llenarlo más
        const ocupado = AgendaCore.carga(vivos, fecha.getTime());
        const carga = ocupado >= 60 ? ` · ${AgendaCore.duraTexto(Math.round(ocupado / 30) * 30).replace(/ 0 min$/, '')} ocupadas${ocupado >= 360 ? ', día cargado' : ''}` : '';
        cabecera = html`<h2 class="text-sm font-bold pt-3 ${esHoy ? 'text-emerald-400' : 'theme-text-muted'}">${esHoy ? `Hoy · ${suyo}` : suyo}<span class="font-normal">${carga}</span></h2>`;
      }
      dia = suyo;
      if (e.capa) {
        const icono = e.capa === 'pago' ? '💳' : '⏳';
        const importe = e.capa === 'pago' && finanzas ? ` · ${FinanzasCore.dinero(e.importe)}` : '';
        return html`${cabecera}
        <article class="p-1.5 rounded-2xl border border-dashed theme-border flex items-center gap-2 ${e.hecho ? 'opacity-60' : ''}">
          <button type="button" data-on-click="${accion('abrirCapaAgenda', e.capa, e.ref)}" class="min-w-0 flex-1 min-h-[44px] text-left px-1 rounded-xl" aria-label="${e.capa === 'pago' ? 'Ver en Finanzas' : 'Ver la tarea'}: ${e.title}">
            <span class="block text-sm truncate ${e.hecho ? 'line-through' : ''}"><span aria-hidden="true">${icono}</span> ${e.title}${importe}</span>
            <span class="block text-[11px] theme-text-muted truncate">${e.detalle}</span>
          </button>
        </article>`;
      }
      const enCurso = !e.allDay && new Date(e.start).getTime() <= ahora;
      const repite = e.rrule ? ` · 🔁 ${AgendaCore.textoRepite(e.rrule)}` : '';
      // Casilla de una lista que se pasó a la Agenda: se marca aquí o en la lista, y se ve igual en los dos
      const casilla = this.itemDeEvento(e);
      const gastado = finanzas ? FinanzasCore.delEvento(gastos, e.id) : null;
      return html`${cabecera}
        <article class="p-2 rounded-2xl theme-card border ${enCurso ? 'border-emerald-500/60' : 'theme-border'} flex items-center gap-2 ${casilla && casilla.item.done ? 'opacity-60' : ''}">
          ${casilla ? html`<button type="button" data-on-click="${accion('marcarItemDesdeAgenda', casilla.nota.id, casilla.item.id)}" aria-pressed="${String(!!casilla.item.done)}" class="w-11 h-11 shrink-0 rounded-xl text-lg" aria-label="${casilla.item.done ? 'Desmarcar' : 'Marcar hecho'}: ${e.title}" title="Casilla de «${NotasCore.resumen(casilla.nota)}»">${casilla.item.done ? '☑' : '☐'}</button>` : ''}
          <button type="button" data-on-click="${accion('abrirFormEvento', e.id)}" class="min-w-0 flex-1 text-left px-1 py-1 rounded-xl" aria-label="Editar ${e.title}">
            <span class="block font-semibold text-sm truncate ${casilla && casilla.item.done ? 'line-through' : ''}">${enCurso ? '● ' : ''}${e.title}</span>
            <span class="block text-[11px] theme-text-muted truncate">${e.allDay ? 'Todo el día' : `${AgendaCore.hora(e.start)}–${AgendaCore.hora(e.end)}`}${e.place ? ` · ${e.place}` : ''}${repite}${gastado && gastado.cuantos ? ` · 💸 ${FinanzasCore.dinero(gastado.total)}` : ''}${e.origin && origenes.size > 1 ? ` · ${e.origin}` : ''}</span>
          </button>
          <button type="button" data-on-click="${accion('borrarEvento', e.id)}" class="w-11 h-11 shrink-0 rounded-xl theme-text-muted" aria-label="Quitar ${e.title}${e.serie ? ' (solo este día)' : ''}">✕</button>
        </article>`;
    };
    const valorInicio = editando ? AgendaCore.paraInput(new Date(editando.start).getTime()) : '';
    const duraActual = editando
      ? (editando.allDay ? 'dia' : String(minutosDe(editando)))
      : String(form?.minutos > 0 ? form.minutos : 60);
    const opciones = [15, 30, 60, 90, 120, 240].map(String);
    if (!opciones.includes(duraActual) && duraActual !== 'dia') opciones.push(duraActual);
    opciones.sort((x, y) => Number(x) - Number(y));
    const repiteActual = editando ? AgendaCore.claveRepite(editando.rrule) : '';
    const opcionesRepite = [...AgendaCore.REPITE, ...(repiteActual === 'otra' ? [['otra', AgendaCore.textoRepite(editando.rrule)]] : [])];
    const deSerie = !!(editando && editando.serie);
    const titulo = editando ? editando.title : form?.title || '';
    const formulario = form ? html`
        <form data-on-submit="${accion('crearEvento', '$event')}" class="p-3.5 rounded-2xl theme-card-subtle border theme-border space-y-3">
          <input id="evento-titulo" type="text" maxlength="120" required placeholder="Evento" aria-label="Evento" value="${titulo}" class="w-full min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm">
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-[11px] theme-text-muted">Cuándo
              <input id="evento-inicio" type="datetime-local" required value="${valorInicio}" class="mt-1 w-full min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm"></label>
            <label class="block text-[11px] theme-text-muted">Dura
              <select id="evento-dura" class="mt-1 w-full min-h-[44px] px-2 rounded-xl theme-card-subtle border theme-border text-sm">${opciones.map(m => html`<option value="${m}" ${m === duraActual ? raw('selected') : ''}>${AgendaCore.duraTexto(m)}</option>`)}<option value="dia" ${duraActual === 'dia' ? raw('selected') : ''}>Todo el día</option></select></label>
          </div>
          <input id="evento-lugar" type="text" maxlength="120" placeholder="Dónde (opcional)" aria-label="Dónde" value="${editando ? editando.place : ''}" class="w-full min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm">
          <label class="block text-[11px] theme-text-muted">Se repite
            <select id="evento-repite" class="mt-1 w-full min-h-[44px] px-2 rounded-xl theme-card-subtle border theme-border text-sm">${opcionesRepite.map(([v, texto]) => html`<option value="${v}" ${v === repiteActual ? raw('selected') : ''}>${texto}</option>`)}</select></label>
          ${deSerie ? html`<p class="text-[11px] theme-text-muted">Es una fecha de una serie. Puedes cambiar solo esta o todas.</p>` : ''}
          <div class="flex flex-wrap gap-2">
            <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">${deSerie ? 'Guardar solo este' : editando ? 'Guardar' : 'Añadir'}</button>
            ${deSerie ? html`<button type="button" data-on-click="${accion('crearEvento', null, 'serie')}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm font-semibold">Guardar todos</button>` : ''}
            <button type="button" data-on-click="${accion('cerrarFormEvento')}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm">Cancelar</button>
          </div>
          ${editando ? html`
          <div class="flex flex-wrap gap-x-4 gap-y-1 text-xs">
            ${deSerie || editando.rrule ? html`<button type="button" data-on-click="${accion('quitarSerie', editando.serie || editando.id)}" class="min-h-[44px] underline theme-text-muted">Quitar toda la serie</button>` : ''}
            <button type="button" data-on-click="${accion('eventoEnGoogle', editando.id)}" class="min-h-[44px] underline theme-text-muted">Abrir en Google Calendar</button>
          </div>
          ${this.renderPuentesEvento(editando, finanzas ? FinanzasCore.delEvento(gastos, editando.id) : null)}` : ''}
        </form>`
      : html`<button type="button" data-on-click="${accion('abrirFormEvento')}" class="w-full min-h-[44px] rounded-2xl theme-card-subtle border theme-border text-sm font-semibold">+ Evento</button>`;
    const horas = (desde, hasta) => Array.from({ length: hasta - desde + 1 }, (_, i) => desde + i);
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">🗓️ Agenda</h1>
          <p class="text-xs theme-text-muted mt-1">Dos semanas. Aviso ${ajustes.aviso > 5 ? `${ajustes.aviso} y 5` : '5'} minutos antes, con los avisos activados. Toca un evento para cambiarlo.</p>
        </div>
        ${formulario}
        ${lista.length ? html`<div class="space-y-2">${lista.map(fila)}</div>` : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Nada en dos semanas.${siguiente ? ` Lo siguiente: ${new Date(siguiente.start).toLocaleDateString('es-ES', { day: 'numeric', month: 'long' })}, ${siguiente.title}.` : ''}</p>`}
        <section class="rounded-2xl theme-card-subtle border theme-border">
          <button type="button" data-on-click="${accion('toggleAgendaMas')}" aria-expanded="${this._agendaMas ? 'true' : 'false'}" class="w-full min-h-[44px] px-3.5 text-left text-sm font-semibold flex items-center justify-between">
            <span>Conectar calendario y ajustes</span><span aria-hidden="true">${this._agendaMas ? '▴' : '▾'}</span></button>
          ${this._agendaMas ? html`
          <div class="px-3.5 pb-3 space-y-3">
            ${this.renderSuscripcionAgenda()}
            <div class="text-sm">
              <p>Importar un archivo (.ics)</p>
              <p class="text-[11px] theme-text-muted mt-1">Google Calendar: Configuración → Importar y exportar → Exportar. Outlook y Apple: «Exportar» o «Compartir calendario». Al volver a importar el mismo calendario se actualiza; lo que quitaste o cambiaste aquí se respeta. Entran los próximos ${AgendaCore.VENTANA} días.</p>
              <label class="mt-2 inline-flex items-center min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm font-semibold cursor-pointer">Elegir archivo
                <input type="file" accept=".ics,text/calendar" data-on-change="${accion('importarICS', '$event')}" class="sr-only"></label>
            </div>
            <label class="flex items-center justify-between gap-3 text-sm">Primer aviso
              <select data-on-change="${accion('setAjusteAgenda', 'aviso', '$value')}" class="min-h-[44px] px-2 rounded-xl theme-card border theme-border text-sm">${AgendaCore.MARGENES.map(m => html`<option value="${m}" ${m === ajustes.aviso ? raw('selected') : ''}>${m} min antes</option>`)}</select></label>
            <div class="text-sm">
              <p>Horario para los bloques de foco
                <span class="block text-[11px] theme-text-muted">Donde «📅 Agendar» busca hueco libre. Los días con un evento de todo el día (vacaciones, viaje) se saltan.</span></p>
              <div class="mt-2 flex flex-wrap items-center gap-2">
                <select aria-label="Desde" data-on-change="${accion('setAjusteAgenda', 'inicio', '$value')}" class="min-h-[44px] px-2 rounded-xl theme-card border theme-border text-sm">${horas(5, 14).map(h => html`<option value="${h}" ${h === ajustes.inicio ? raw('selected') : ''}>desde las ${h}</option>`)}</select>
                <select aria-label="Hasta" data-on-change="${accion('setAjusteAgenda', 'fin', '$value')}" class="min-h-[44px] px-2 rounded-xl theme-card border theme-border text-sm">${horas(10, 23).map(h => html`<option value="${h}" ${h === ajustes.fin ? raw('selected') : ''}>hasta las ${h}</option>`)}</select>
                <label class="inline-flex items-center gap-2 min-h-[44px]"><input type="checkbox" ${ajustes.finde ? raw('checked') : ''} data-on-change="${accion('setAjusteAgenda', 'finde', '$checked')}" class="w-5 h-5 accent-emerald-500"> También sábado y domingo</label>
              </div>
            </div>
            <label class="flex items-center justify-between gap-3 text-sm">
              <span>Ver pagos y fechas límite en la lista
                <span class="block text-[11px] theme-text-muted">Los pagos fijos de Finanzas y las tareas con «Terminar antes de», con borde punteado. Solo se ven: no ocupan hueco ni avisan desde aquí.</span></span>
              <input type="checkbox" ${ajustes.capa ? raw('checked') : ''} data-on-change="${accion('setAjusteAgenda', 'capa', '$checked')}" class="w-5 h-5 shrink-0 accent-emerald-500" aria-label="Ver pagos y fechas límite en la lista"></label>
            <label class="flex items-center justify-between gap-3 text-sm">
              <span>Compartir la agenda con Nexus
                <span class="block text-[11px] theme-text-muted">Si usas IA en la nube, los títulos y horas se envían al proveedor. Apagado, Nexus no la ve, pero puede apuntar citas si se lo pides.</span></span>
              <input type="checkbox" ${ajustes.nexus ? raw('checked') : ''} data-on-change="${accion('setAjusteAgenda', 'nexus', '$checked')}" class="w-5 h-5 shrink-0 accent-emerald-500" aria-label="Compartir la agenda con Nexus"></label>
          </div>` : ''}
        </section>
      </div>`;
  },

  // Pagos fijos (si Finanzas está encendido) y fechas límite de tareas de los próximos `dias` días
  vencimientosAgenda(ahoraMs, dias = 14) {
    const desde = new Date(ahoraMs).setHours(0, 0, 0, 0);
    const hasta = desde + dias * 864e5;
    const cobros = this.moduloActivo('finanzas') && typeof FinanzasCore !== 'undefined'
      ? FinanzasCore.cobrosEntre(this.modVivos('finance'), this.modVivos('expenses'), desde, hasta) : [];
    return AgendaCore.vencimientos({ cobros, proyectos: this.state.projects || [] }, desde, hasta);
  },

  abrirCapaAgenda(capa, ref) {
    if (capa === 'pago') {
      this._finFijosAbierto = true;
      this.navigate('mod-finanzas');
      return;
    }
    if (capa === 'limite' && (this.state.projects || []).some(p => p.id === ref)) this.openKanbanProject(ref);
  },

  // { nota, item } si el evento salió de una casilla de lista (la casilla guarda ref { tipo: 'evento', id })
  itemDeEvento(ev) {
    if (!ev || !ev.enlace || ev.enlace.tipo !== 'nota' || typeof this.buscarNota !== 'function') return null;
    const nota = this.buscarNota(ev.enlace.id);
    if (!nota || nota.deleted) return null;
    const item = (nota.items || []).find(i => i && !i.deleted && i.ref && i.ref.tipo === 'evento' && (i.ref.id === ev.id || i.ref.id === ev.serie));
    return item ? { nota, item } : null;
  },

  marcarItemDesdeAgenda(notaId, itemId) {
    const par = typeof this.itemDeNota === 'function' ? this.itemDeNota(notaId, itemId) : null;
    if (!par) return;
    const hecho = !par.item.done;
    this.marcarItemNota(notaId, itemId, hecho, 'agenda');
    this.render();
    this.showToast(hecho ? `☑ Hecho: ${par.item.text}` : `☐ Pendiente otra vez: ${par.item.text}`, () => { this.marcarItemNota(notaId, itemId, !hecho, 'agenda'); this.render(); }, 'Deshacer');
  },

  // Dentro de la ficha de un evento: su nota y, con Finanzas, lo gastado en él
  renderPuentesEvento(ev, gastado) {
    const nota = ev.enlace && ev.enlace.tipo === 'nota' && typeof this.buscarNota === 'function' ? this.buscarNota(ev.enlace.id) : null;
    const boton = 'min-h-[44px] px-3 rounded-xl theme-card border theme-border text-xs font-semibold';
    return html`
      <div class="pt-2 border-t theme-border space-y-2">
        <button type="button" data-on-click="${accion('notaDeEvento', ev.id)}" class="${boton}">${nota && !nota.deleted ? `📝 Abrir nota «${NotasCore.resumen(nota).slice(0, 30)}»` : '📝 Nota para este evento'}</button>
        ${gastado ? html`
        <div class="text-xs space-y-1">
          <p class="font-semibold">💸 ${gastado.cuantos ? `Gastado: ${FinanzasCore.dinero(gastado.total)} en ${gastado.cuantos} gasto${gastado.cuantos === 1 ? '' : 's'}` : 'Gastos de este evento'}</p>
          ${gastado.gastos.slice(-5).map(g => html`<p class="theme-text-muted">${g.note} · <span class="font-mono">${FinanzasCore.dinero(g.amount)}</span></p>`)}
          <div class="flex gap-2">
            <input id="evento-gasto" type="text" maxlength="120" placeholder="taxi 120 · hotel 1.800" aria-label="Gasto de este evento: concepto e importe" data-on-keydown="${accion('teclaGastoEvento', ev.id, '$event')}" class="min-w-0 flex-1 min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm">
            <button type="button" data-on-click="${accion('apuntarGastoEvento', ev.id)}" class="${boton}">Apuntar</button>
          </div>
        </div>` : ''}
      </div>`;
  },

  teclaGastoEvento(id, ev) {
    if (ev && ev.key === 'Enter') {
      ev.preventDefault();
      this.apuntarGastoEvento(id);
    }
  },

  // Gasto ligado al evento («cuánto me costó el viaje»): el mismo apuntarGasto de Finanzas, con eventId
  apuntarGastoEvento(id) {
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('evento-gasto'));
    const texto = campo ? campo.value : '';
    const solo = FinanzasCore.soloImporte(texto);
    const ev = AgendaCore.porId(this.modDocs('events'), id);
    const datos = solo ? { amount: solo, note: ev ? ev.title : 'Gasto' } : FinanzasCore.interpretar(texto);
    if (!datos || datos.ingreso) { this.showToast('No veo el importe. Prueba «taxi 120» o solo «120».'); return; }
    // Fecha del evento si ya pasó (lo normal al apuntar después); si es futuro, hoy
    const inicio = ev ? new Date(ev.start).getTime() : NaN;
    const extra = Number.isFinite(inicio) && inicio < Date.now() && !datos.diasAtras ? { createdAt: new Date(inicio).toISOString() } : {};
    const gasto = this.apuntarGasto({ ...datos, ...extra, eventId: id });
    if (!gasto) return;
    this.render();
    setTimeout(() => document.getElementById('evento-gasto')?.focus(), 0);
  },

  // Abre la nota del evento o crea una (con el título y la fecha) y la deja enlazada
  notaDeEvento(id) {
    const ev = AgendaCore.porId(this.modDocs('events'), id);
    if (!ev || typeof NotasCore === 'undefined') return;
    const actual = ev.enlace && ev.enlace.tipo === 'nota' ? this.buscarNota(ev.enlace.id) : null;
    if (actual && !actual.deleted) { this.abrirNotaDesdeFuera(actual.id); return; }
    const base = this.modVivos('events').find(d => d.id === (ev.serie || ev.id));
    if (!base) return;
    const fecha = new Date(ev.start).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
    const nota = NotasCore.crear({ kind: 'nota', title: `${ev.title} · ${base.rrule ? 'notas' : fecha}`.slice(0, 300) });
    this.listaNotas().push(nota);
    this.notaCambiada(nota, { meta: true });
    this.modGuardar('events', { ...base, enlace: { tipo: 'nota', id: nota.id } });
    this._agendaForm = null;
    this._notaRecienCreada = nota.id;
    this.abrirNotaDesdeFuera(nota.id);
  },

  // Conectar Google Calendar (u Outlook, iCloud) por su dirección iCal: se actualiza solo, sin cuenta de Google
  renderSuscripcionAgenda() {
    const g = this._google;
    if (g && g.conectado) return html`
      <div class="text-sm">
        <p>✅ Google Calendar conectado</p>
        <p class="text-[11px] theme-text-muted mt-1">Aquí ves tu calendario de Google y se actualiza solo. Las tareas nuevas de Google Tasks (lo que le dictas a Gemini) llegan a Soltar. Nexus no cambia nada de eso en Google.</p>
        <label class="mt-2 flex items-center justify-between gap-3">
          <span>Poner mis eventos de Nexus en Google
            <span class="block text-[11px] theme-text-muted">En un calendario aparte llamado «Nexus», sin avisos de Google (ya avisa Nexus).</span></span>
          <input type="checkbox" ${g.espejo !== false ? raw('checked') : ''} data-on-change="${accion('setEspejoGoogle', '$checked')}" class="w-5 h-5 shrink-0 accent-emerald-500" aria-label="Poner mis eventos de Nexus en Google"></label>
        <div class="mt-2 flex gap-2">
          <button type="button" data-on-click="${accion('refrescarSuscripcionAgenda', true)}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm font-semibold">Actualizar ahora</button>
          <button type="button" data-on-click="${accion('desconectarGoogle')}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm">Desconectar</button>
        </div>
      </div>`;
    const boton = g && g.disponible ? html`
      <div class="text-sm">
        <button type="button" data-on-click="${accion('conectarGoogle')}" class="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Conectar con Google</button>
        <p class="text-[11px] theme-text-muted mt-1">Ves tu Google Calendar aquí, tus bloques de foco salen en un calendario «Nexus» de Google y lo que le dictes a Gemini como tarea llega a Soltar.${this.enAppNativa() ? ' Se abre el navegador para dar permiso.' : ''}</p>
      </div>` : '';
    return html`${boton}${this.renderICalAgenda(!!boton)}`;
  },

  // Conexión solo de lectura por la dirección iCal (sin Google Cloud)
  renderICalAgenda(hayGoogle = false) {
    const sus = this._agendaSus;
    if (sus === undefined) return html`<p class="text-[11px] theme-text-muted">Mirando si hay un calendario conectado…</p>`;
    if (sus && sus.activa) return html`
      <div class="text-sm">
        <p>✅ Conectado a ${sus.servicio || 'tu calendario'}</p>
        <p class="text-[11px] theme-text-muted mt-1">Se actualiza solo cada 15 minutos mientras usas Nexus. Google tarda a veces unas horas en publicar los cambios.</p>
        <div class="mt-2 flex gap-2">
          <button type="button" data-on-click="${accion('refrescarSuscripcionAgenda', true)}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm font-semibold">Actualizar ahora</button>
          <button type="button" data-on-click="${accion('quitarSuscripcionAgenda')}" class="min-h-[44px] px-4 rounded-xl theme-card border theme-border text-sm">Desconectar</button>
        </div>
      </div>`;
    const ocupado = this._agendaSusOcupado;
    return html`
      <form data-on-submit="${accion('conectarSuscripcionAgenda', '$event')}" class="text-sm">
        <p>${hayGoogle ? 'O solo leer, con la dirección iCal' : 'Conectar Google Calendar'}</p>
        <p class="text-[11px] theme-text-muted mt-1">En Google Calendar (web): Configuración → tu calendario → «Dirección secreta en formato iCal». Cópiala y pégala aquí. Nexus solo la lee, no cambia nada en Google, y la guarda cifrada. También sirve un enlace de Outlook o iCloud.</p>
        ${sus && sus.cifrado === false ? html`<p class="text-[11px] text-amber-400 mt-1">El servidor no tiene NEXUS_SECRET_KEY: hace falta para guardar la dirección.</p>` : ''}
        <div class="mt-2 flex gap-2">
          <input id="agenda-ical-url" type="url" inputmode="url" autocomplete="off" spellcheck="false" maxlength="2000" placeholder="https://calendar.google.com/calendar/ical/…" aria-label="Dirección iCal del calendario" class="min-w-0 flex-1 min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm">
          <button type="submit" ${ocupado ? raw('disabled') : ''} class="min-h-[44px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">${ocupado ? 'Conectando…' : 'Conectar'}</button>
        </div>
      </form>`;
  },

  // Guardar el formulario. `alcance`: 'este' (lo normal) o 'serie' para cambiar todas las fechas de una serie.
  crearEvento(ev, alcance = 'este') {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const valor = id => String(/** @type {HTMLInputElement|null} */ (document.getElementById(id))?.value || '');
    const dura = valor('evento-dura');
    const datos = {
      title: valor('evento-titulo'), start: valor('evento-inicio'), minutos: Number(dura), allDay: dura === 'dia', place: valor('evento-lugar'),
      repite: valor('evento-repite'), nota: this._agendaForm?.nota || '', tipo: this._agendaForm?.tipo || ''
    };
    const id = this._agendaForm?.id;
    const hecho = id ? this.editarEvento(id, datos, alcance) : this.guardarEvento(datos);
    if (hecho) { this._agendaForm = null; this.render(); }
  },

  // Fechas y duración → evento listo para guardar (o null). `dias`: duración de un evento de todo el día.
  armarEvento({ title, start, minutos, allDay = false, place = '', repite = undefined, rrule = undefined, nota = '', tipo = '', dias = 1, enlace = null }, base = {}) {
    let ini = new Date(start).getTime();
    if (allDay && Number.isFinite(ini)) ini = new Date(ini).setHours(0, 0, 0, 0);
    let fin = NaN;
    if (Number.isFinite(ini)) {
      if (allDay) { const f = new Date(ini); f.setDate(f.getDate() + Math.max(1, Math.round(dias) || 1)); fin = f.getTime(); } else fin = ini + (minutos > 0 ? minutos : 60) * 60000;
    }
    // Sin `repite` (Nexus, bloques) se conserva la regla que tuviera; «otra» es una regla que no está en el menú
    const regla = rrule !== undefined ? rrule : repite === undefined || repite === 'otra' ? base.rrule : AgendaCore.reglaRepite(repite, ini);
    return AgendaCore.crear({
      ...base, title, start: Number.isFinite(ini) ? new Date(ini).toISOString() : '', end: Number.isFinite(fin) ? new Date(fin).toISOString() : '',
      allDay: !!allDay, place, rrule: regla, nota: nota || base.nota, tipo: tipo || base.tipo, enlace: enlace || base.enlace
    });
  },

  // Aplica un plan de AgendaCore ({ guardar, borrar }) y devuelve cómo deshacerlo
  aplicarPlanAgenda(plan) {
    plan.guardar.forEach(d => this.modGuardar('events', d));
    plan.borrar.forEach(id => this.modBorrar('events', id));
    this.programarAvisosAgenda();
    return () => {
      plan.previo.forEach(d => this.modGuardar('events', { ...d, deleted: false }));
      if (plan.creado) this.modBorrar('events', plan.creado.id);
      this.programarAvisosAgenda();
      this.render();
    };
  },

  guardarEvento(datos) {
    const evento = this.armarEvento(datos);
    if (!evento) { this.showToast('Faltan el nombre o la hora.'); return null; }
    const guardado = this.modGuardar('events', evento);
    this.programarAvisosAgenda();
    this.render();
    if (!this.avisarChoque(evento)) this.showToast(`🗓️ Apuntado: ${evento.title}${evento.rrule ? ` (${AgendaCore.textoRepite(evento.rrule).toLowerCase()})` : ''}`);
    return guardado;
  },

  // Cambiar un evento. Si venía de un calendario importado, se marca como «editado» para que reimportar no lo pise.
  // Una fecha de una serie: 'este' la separa de la serie; 'serie' mueve todas lo mismo que se movió esta.
  editarEvento(id, datos, alcance = 'este') {
    const docs = this.modVivos('events');
    const previo = AgendaCore.porId(docs, id);
    if (!previo) return null;
    const dias = previo.allDay ? Math.max(1, Math.round((new Date(previo.end) - new Date(previo.start)) / 864e5)) : 1;
    let plan;
    let evento;
    if (previo.serie && alcance !== 'serie') {
      evento = this.armarEvento({ ...datos, dias, rrule: '' }, { origin: previo.origin, free: previo.free, nota: previo.nota, tipo: previo.tipo });
      plan = evento && AgendaCore.planSoloEste(docs, previo, evento);
      if (plan) evento = plan.creado;
    } else {
      const serie = previo.serie ? docs.find(d => d.id === previo.serie) : previo;
      // Lo que se movió esta fecha se aplica a toda la serie (y a las fechas quitadas, para que sigan fuera)
      const nuevoIni = new Date(datos.start).getTime();
      const delta = previo.serie && Number.isFinite(nuevoIni) ? nuevoIni - new Date(previo.start).getTime() : 0;
      const start = previo.serie ? new Date(new Date(serie.start).getTime() + delta).toISOString() : datos.start;
      evento = this.armarEvento({ ...datos, start, dias }, { id: serie.id, origin: serie.origin, free: serie.free, nota: serie.nota, tipo: serie.tipo, rrule: serie.rrule });
      if (evento && evento.rrule && serie.exdates && delta) evento.exdates = serie.exdates.map(x => new Date(new Date(x).getTime() + delta).toISOString());
      else if (evento && evento.rrule && serie.exdates) evento.exdates = serie.exdates;
      if (evento && serie.origin) evento.editado = true;
      if (evento) evento.createdAt = serie.createdAt || evento.createdAt;
      plan = evento && { guardar: [evento], borrar: [], previo: [serie] };
    }
    if (!plan) { this.showToast('Faltan el nombre o la hora.'); return null; }
    const deshacer = this.aplicarPlanAgenda(plan);
    this.render();
    if (!this.avisarChoque(evento)) this.showToast(`🗓️ Cambiado: ${evento.title}${previo.serie ? (alcance === 'serie' ? ' (todas las fechas)' : ' (solo esta fecha)') : ''}`, deshacer, 'Deshacer');
    return evento;
  },

  // Quitar. Lo importado se oculta (reimportar no lo devuelve) y en una serie solo se quita esa fecha.
  borrarEvento(id) {
    const evento = AgendaCore.porId(this.modVivos('events'), id);
    const plan = evento && AgendaCore.planQuitar(this.modVivos('events'), evento);
    if (!plan) return;
    const deshacer = this.aplicarPlanAgenda(plan);
    if (this._agendaForm?.id === id) this._agendaForm = null;
    this.render();
    this.showToast(`Quitado: ${evento.title}${evento.serie ? ' (solo este día)' : ''}`, deshacer, 'Deshacer');
  },

  quitarSerie(id) {
    const serie = this.modVivos('events').find(d => d.id === id);
    const plan = serie && AgendaCore.planQuitar(this.modVivos('events'), serie);
    if (!plan) return;
    const deshacer = this.aplicarPlanAgenda(plan);
    this._agendaForm = null;
    this.render();
    this.showToast(`Quitada la serie: ${serie.title}`, deshacer, 'Deshacer');
  },

  eventoEnGoogle(id) {
    const e = AgendaCore.porId(this.modVivos('events'), id);
    if (e) this.abrirEnGoogle({ title: e.title, inicioMs: new Date(e.start).getTime(), finMs: new Date(e.end).getTime(), details: e.nota || '', allDay: e.allDay, rrule: e.rrule && !e.serie ? e.rrule : '' });
  },

  // Si el evento nuevo pisa un bloque de foco que agendó la app, ofrece moverlo (como Motion o Reclaim, pero
  // preguntando). true si avisó.
  avisarChoque(evento) {
    const choque = AgendaCore.choques(this.modVivos('events'), evento)[0];
    if (!choque) return false;
    this.showToast(`🗓️ Apuntado. Choca con tu bloque «${choque.title}».`, () => this.moverBloque(choque.id), 'Moverlo');
    return true;
  },

  // Lleva un bloque de foco al siguiente hueco libre, con Deshacer
  moverBloque(id) {
    const docs = this.modVivos('events');
    const bloque = docs.find(d => d.id === id);
    if (!bloque) return;
    const minutos = Math.round((new Date(bloque.end) - new Date(bloque.start)) / 60000);
    const inicio = AgendaCore.primerHueco(docs, Date.now(), minutos, { ...this.opcionesHueco(), excluir: id });
    if (inicio === null) { this.showToast('No veo otro hueco en dos semanas. Muévelo tú desde la Agenda.', () => this.abrirEventoAgenda(id), 'Abrir'); return; }
    const movido = { ...bloque, start: new Date(inicio).toISOString(), end: new Date(inicio + minutos * 60000).toISOString() };
    const deshacer = this.aplicarPlanAgenda({ guardar: [movido], borrar: [], previo: [bloque] });
    this.render();
    this.showToast(`🗓️ Bloque movido: ${new Date(inicio).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })}.`, deshacer, 'Deshacer');
  },

  // Bloque de foco desde Tareas, Soltar o el cierre: con la Agenda encendida se guarda en el primer hueco libre
  // (desde `desdeMs`, en el horario de los ajustes) y avisa como cualquier evento.
  // Devuelve el evento, null si la Agenda está apagada o false si no hay hueco (ya avisó y ofrece elegir la hora).
  agendarBloque({ title, minutos, desdeMs = Date.now(), inicioMs = null, nota = '', enlace = null }) {
    if (!this.moduloActivo('agenda')) return null;
    const docs = this.modVivos('events');
    const opciones = this.opcionesHueco();
    const inicio = Number.isFinite(inicioMs) ? inicioMs : AgendaCore.primerHueco(docs, desdeMs, minutos, opciones);
    const titulo = String(title || '').slice(0, 120);
    if (inicio === null) {
      this.showToast(`No veo un hueco de ${AgendaCore.duraTexto(minutos)} en dos semanas (de ${opciones.inicio} a ${opciones.fin} h). Elige tú la hora.`,
        () => this.abrirEventoNuevo({ title: titulo, minutos, nota, tipo: 'bloque' }), 'Elegir hora');
      return false;
    }
    const evento = this.armarEvento({ title: titulo, start: new Date(inicio).toISOString(), minutos, nota, tipo: 'bloque', enlace });
    if (!evento) return null;
    const guardado = this.modGuardar('events', evento);
    this.programarAvisosAgenda();
    this.render();
    return guardado;
  },

  // Abre Google Calendar con el evento ya rellenado (opción secundaria)
  abrirEnGoogle({ title, inicioMs, finMs, details = '', allDay = false, rrule = '' }) {
    const dos = n => String(n).padStart(2, '0');
    const dia = ms => { const d = new Date(ms); return `${d.getFullYear()}${dos(d.getMonth() + 1)}${dos(d.getDate())}`; };
    const f = ms => (allDay ? dia(ms) : new Date(ms).toISOString().replace(/-|:|\.\d\d\d/g, ''));
    const url = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${f(inicioMs)}/${f(finMs)}&details=${encodeURIComponent(details)}${rrule ? `&recur=${encodeURIComponent(`RRULE:${rrule}`)}` : ''}`;
    window.open(url, '_blank', 'noopener');
  },

  // Aviso tras agendar un bloque con un toque: se puede deshacer ahí mismo. Google queda en la ficha del evento.
  avisarBloqueAgendado(evento) {
    const cuando = new Date(evento.start).toLocaleString('es-ES', { weekday: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' });
    this.showToast(`🗓️ En tu agenda: ${cuando}.`, () => {
      this.modBorrar('events', evento.id);
      this.programarAvisosAgenda();
      this.render();
      this.showToast('Quitado de la agenda.');
    }, 'Deshacer');
  },

  async importarICS(ev) {
    const archivo = ev?.target?.files?.[0];
    if (!archivo) return;
    if (archivo.size > 5 * 1024 * 1024) { this.showToast('El archivo pasa de 5 MB.'); return; }
    try {
      const contenido = await archivo.text();
      if (!/BEGIN:VCALENDAR/i.test(contenido)) { this.showToast('No parece un calendario .ics.'); return; }
      this.showToast(this.aplicarICS(contenido, archivo.name.replace(/\.ics$/i, '').slice(0, 100)).mensaje);
    } catch (e) { this.showToast('No pude leer ese archivo.'); }
  },

  // Deja la agenda como el calendario (archivo o suscripción). Devuelve el origen y un mensaje para el usuario.
  aplicarICS(contenido, nombre = '') {
    return this.aplicarLeido(AgendaCore.leerICS(contenido), nombre);
  },

  // Lo mismo con eventos ya leídos ({ eventos, recortados, nombre, parciales? }): .ics o Google Calendar
  aplicarLeido(leido, nombre = '') {
    const origen = leido.nombre || nombre || 'Calendario';
    const plan = AgendaCore.planImportar(this.modDocs('events'), leido, origen);
    const cambia = plan.guardar.length || plan.quitar.length;
    if (cambia) {
      const docs = new Map(this.modDocs('events').map(d => [d.id, d]));
      const ahora = new Date().toISOString();
      plan.guardar.forEach(d => docs.set(d.id, d));
      plan.quitar.forEach(id => docs.set(id, { id, deleted: true, createdAt: docs.get(id).createdAt, updatedAt: ahora }));
      this.state.modulos.events = [...docs.values()];
      this.saveState();
      this.programarAvisosAgenda();
      this.render();
    }
    const notas = [
      plan.quitar.length && `${plan.quitar.length} ya no estaban y se quitaron`,
      leido.parciales && `${leido.parciales} repetidos solo se añadieron una vez; revísalos en tu calendario`,
      leido.recortados && `${leido.recortados} no caben (máximo 300)`
    ].filter(Boolean);
    const mensaje = leido.eventos.length ? `🗓️ ${origen}: ${leido.eventos.length} eventos${notas.length ? ` (${notas.join('; ')})` : ''}.` : 'No hay eventos en los próximos días.';
    return { origen, cambia: !!cambia, mensaje };
  },

  // ---------------- Suscripción por dirección iCal (se actualiza sola) ----------------
  // La dirección la guarda el servidor cifrada; aquí solo se sabe si hay una y de qué servicio es.

  async cargarSuscripcionAgenda() {
    if (!this.backendAvailable) return;
    try {
      const g = await fetch(`${this.API_BASE}/google/estado`, { headers: { 'Accept': 'application/json' } });
      if (g.ok) this._google = await g.json();
    } catch (e) { /* sin red */ }
    try {
      const res = await fetch(`${this.API_BASE}/agenda/suscripcion`, { headers: { 'Accept': 'application/json' } });
      if (res.ok) { this._agendaSus = await res.json(); this.render(); }
    } catch (e) { /* sin red: se mira la próxima vez */ }
  },

  async conectarSuscripcionAgenda(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('agenda-ical-url'));
    const url = String(campo?.value || '').trim();
    if (!url) { this.showToast('Pega la dirección del calendario.'); return; }
    if (!this.backendAvailable) { this.showToast('Hace falta conexión con el servidor para conectar el calendario.'); return; }
    this._agendaSusOcupado = true;
    this.render();
    try {
      const res = await fetch(`${this.API_BASE}/agenda/suscripcion`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ url })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { this.showToast(data.error || 'No pude conectar ese calendario.'); return; }
      const hecho = this.aplicarICS(data.ics, data.servicio);
      this._agendaSus = { activa: true, servicio: data.servicio, cifrado: true };
      this._agendaSusAt = Date.now();
      this.guardarOrigenSuscripcion(hecho.origen);
      this.showToast(`${hecho.mensaje} Se actualizará solo.`);
    } catch (e) {
      this.showToast('La red falló. Prueba otra vez.');
    } finally {
      this._agendaSusOcupado = false;
      this.render();
    }
  },

  guardarOrigenSuscripcion(origen) {
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.agendaSusOrigen = String(origen || '').slice(0, 100);
    this.saveState();
  },

  // Trae los cambios del calendario suscrito. Sin `forzar`, como mucho cada 15 min y en silencio.
  async refrescarSuscripcionAgenda(forzar = false) {
    if (!this.backendAvailable || !this.moduloActivo('agenda')) return;
    this.revisarVueltaGoogle();
    if (!forzar && this._agendaSusAt && Date.now() - this._agendaSusAt < 15 * 60000) return;
    if ((forzar || this._google?.conectado !== false) && await this.refrescarGoogle(forzar)) return;
    if (this._agendaSus && !this._agendaSus.activa && !forzar) return;
    this._agendaSusAt = Date.now();
    try {
      const res = await fetch(`${this.API_BASE}/agenda/suscripcion/leer`, { method: 'POST' });
      if (res.status === 204) { this._agendaSus = { ...(this._agendaSus || {}), activa: false }; return; }
      const data = await res.json().catch(() => ({}));
      if (!res.ok) { if (forzar) this.showToast(data.error || 'No pude actualizar el calendario.'); return; }
      if (!this._agendaSus?.activa) this._agendaSus = { ...(this._agendaSus || {}), activa: true };
      const hecho = this.aplicarICS(data.ics, this._agendaSus.servicio);
      this.guardarOrigenSuscripcion(hecho.origen);
      if (forzar) this.showToast(hecho.cambia ? hecho.mensaje : '🗓️ Tu calendario ya estaba al día.');
    } catch (e) {
      if (forzar) this.showToast('La red falló. Se intentará más tarde.');
    }
  },

  // Quita la suscripción y los eventos que trajo (lo pasado y lo que cambiaste a mano se quedan)
  async quitarSuscripcionAgenda() {
    if (!this.backendAvailable) { this.showToast('Hace falta conexión con el servidor.'); return; }
    try {
      const res = await fetch(`${this.API_BASE}/agenda/suscripcion/quitar`, { method: 'POST' });
      if (!res.ok) { this.showToast('No pude desconectar el calendario.'); return; }
    } catch (e) { this.showToast('La red falló. Prueba otra vez.'); return; }
    const origen = this.state.settings?.agendaSusOrigen;
    let quitados = 0;
    if (origen) {
      const ahora = Date.now();
      const iso = new Date(ahora).toISOString();
      this.state.modulos.events = this.modDocs('events').map(d => {
        if (!d || d.deleted || d.editado || d.origin !== origen || new Date(d.start).getTime() <= ahora) return d;
        quitados++;
        return { id: d.id, deleted: true, createdAt: d.createdAt, updatedAt: iso };
      });
      this.saveState();
      this.programarAvisosAgenda();
    }
    this._agendaSus = { activa: false, cifrado: this._agendaSus?.cifrado };
    this.render();
    this.showToast(`Calendario desconectado${quitados ? `: se quitaron ${quitados} eventos próximos` : ''}.`);
  },

  // ---------------- Google Calendar conectado por OAuth ----------------
  // El servidor guarda el permiso: aquí solo se pide «leer» (tu calendario principal) y «espejo»
  // (tus eventos de Nexus en el calendario «Nexus» de Google).

  async conectarGoogle() {
    if (!this.backendAvailable) { this.showToast('Hace falta conexión con el servidor.'); return; }
    try {
      const res = await fetch(`${this.API_BASE}/google/conectar`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.url) { this.showToast(data.error || 'No pude empezar la conexión con Google.'); return; }
      // En la app de Android o de escritorio esto abre el navegador (Google no deja entrar desde la app):
      // al volver, la siguiente sincronización ya trae el calendario
      this._google = undefined;
      this._agendaSusAt = 0;
      if (this.enAppNativa()) this.showToast('Termina en el navegador y vuelve a Nexus.');
      window.location.assign(data.url);
    } catch (e) { this.showToast('La red falló. Prueba otra vez.'); }
  },

  enAppNativa() {
    return !!(typeof window !== 'undefined' && (window.NexusNative || window.electronAPI?.isElectron));
  },

  // Vuelta desde Google (…/index.html#google=ok|error): avisar una vez y limpiar la dirección
  revisarVueltaGoogle() {
    if (typeof window === 'undefined' || !/google=(ok|error)/.test(window.location?.hash || '')) return;
    const ok = window.location.hash.includes('google=ok');
    try { window.history.replaceState(null, '', window.location.pathname + window.location.search); } catch (e) { /* da igual */ }
    this._google = ok ? { disponible: true, conectado: true, espejo: true } : undefined;
    this._agendaSusAt = 0;
    this.showToast(ok ? '🗓️ Google Calendar conectado. Trayendo tu calendario…' : 'No se pudo conectar Google. Prueba otra vez desde la Agenda.');
  },

  // true si Google está conectado (y se intentó leer); false si no lo está
  async refrescarGoogle(forzar = false) {
    let res;
    try {
      res = await fetch(`${this.API_BASE}/google/leer`, { method: 'POST' });
    } catch (e) {
      if (forzar) this.showToast('La red falló. Se intentará más tarde.');
      return !!this._google?.conectado;
    }
    if (res.status === 204) { this._google = { ...(this._google || {}), conectado: false }; return false; }
    this._agendaSusAt = Date.now();
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
      if (data.reconectar) { this._google = { ...(this._google || {}), conectado: false }; this.render(); }
      if (forzar || data.reconectar) this.showToast(data.error || 'No pude leer tu Google Calendar.');
      return true;
    }
    this._google = { disponible: true, espejo: true, ...(this._google || {}), conectado: true };
    const hecho = this.aplicarLeido(data, 'Google Calendar');
    if (data.tareas > 0) {
      // Lo dictado a Gemini («agrega a mis tareas…») ya está en Soltar en el servidor: traerlo
      this.showToast(`📥 ${data.tareas === 1 ? 'Una tarea' : `${data.tareas} tareas`} de Google en Soltar.`);
      if (!this._syncing && typeof this.syncWithBackend === 'function') setTimeout(() => this.syncWithBackend(false), 0);
    } else if (forzar) this.showToast(hecho.cambia ? hecho.mensaje : '🗓️ Tu Google Calendar ya estaba al día.');
    this._espejoFirma = undefined;
    this.programarEspejoGoogle(0);
    return true;
  },

  // Tus eventos de Nexus (no los importados) de los próximos 30 días, para el calendario «Nexus» de Google
  eventosParaGoogle(ahoraMs = Date.now()) {
    return AgendaCore.vivos(this.modVivos('events'), ahoraMs - 864e5, ahoraMs + 30 * 864e5)
      .filter(e => !e.origin && new Date(e.end).getTime() > ahoraMs)
      .slice(0, 300)
      .map(e => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: !!e.allDay, free: !!e.free, place: e.place || '' }));
  },

  // Se agrupa: varios cambios seguidos mandan un solo espejo
  programarEspejoGoogle(ms = 5000) {
    if (!this._google?.conectado || this._google.espejo === false || !this.moduloActivo('agenda')) return;
    clearTimeout(this._espejoTimer);
    this._espejoTimer = setTimeout(() => this.enviarEspejoGoogle(), ms);
  },

  async enviarEspejoGoogle() {
    if (!this.backendAvailable) return;
    const eventos = this.eventosParaGoogle();
    const firma = JSON.stringify(eventos);
    if (firma === this._espejoFirma) return;
    try {
      const res = await fetch(`${this.API_BASE}/google/espejo`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ eventos })
      });
      if (res.ok) this._espejoFirma = firma;
    } catch (e) { /* sin red: va en la próxima */ }
  },

  async setEspejoGoogle(activo) {
    const valor = activo === true || activo === 'true';
    try {
      const res = await fetch(`${this.API_BASE}/google/ajustes`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ espejo: valor })
      });
      if (res.ok) this._google = await res.json();
    } catch (e) { this.showToast('La red falló. Prueba otra vez.'); return; }
    this._espejoFirma = undefined;
    if (valor) this.programarEspejoGoogle(0);
    this.render();
    this.showToast(valor ? 'Tus eventos de Nexus saldrán en el calendario «Nexus» de Google.' : 'Nexus ya no escribe en tu Google Calendar.');
  },

  async desconectarGoogle() {
    try {
      const res = await fetch(`${this.API_BASE}/google/desconectar`, { method: 'POST' });
      if (!res.ok) { this.showToast('No pude desconectar Google.'); return; }
    } catch (e) { this.showToast('La red falló. Prueba otra vez.'); return; }
    const ahora = Date.now();
    const iso = new Date(ahora).toISOString();
    let quitados = 0;
    this.state.modulos.events = this.modDocs('events').map(d => {
      if (!d || d.deleted || d.editado || d.origin !== 'Google Calendar' || new Date(d.start).getTime() <= ahora) return d;
      quitados++;
      return { id: d.id, deleted: true, createdAt: d.createdAt, updatedAt: iso };
    });
    this.saveState();
    this._google = { ...(this._google || {}), conectado: false };
    this.programarAvisosAgenda();
    this.render();
    this.showToast(`Google desconectado${quitados ? `: se quitaron ${quitados} eventos próximos` : ''}. El calendario «Nexus» sigue en tu Google por si lo quieres.`);
  },

  // Como programarAvisosHabitos: sustituye en el servidor los avisos de la agenda
  async programarAvisosAgenda() {
    if (!this.backendAvailable) return;
    this.programarEspejoGoogle();
    const activo = this.moduloActivo('agenda');
    const reminders = activo ? AgendaCore.avisos(this.modVivos('events'), Date.now(), this.ajustesAgenda().aviso) : [];
    const firma = JSON.stringify(reminders);
    if (firma === this._avisosAgenda || (!activo && !this._avisosAgenda)) return;
    this._avisosAgenda = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'evento:', reminders })
      });
      if (!res.ok) this._avisosAgenda = undefined;
    } catch (e) { this._avisosAgenda = undefined; }
  }
});
