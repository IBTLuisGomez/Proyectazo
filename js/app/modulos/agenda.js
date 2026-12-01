/* exported AgendaCore */
// Módulo Agenda (Fases 43-45): eventos a mano o desde un archivo .ics (Google, Outlook, Apple), cuánto
// queda libre hasta el próximo y avisos de transición. No necesita cuenta de Google ni sale a internet.
// Arriba la lógica sin DOM (AgendaCore); abajo la ficha de Repasar.
// Documento (colección «events»): { id, title, start, end, allDay, free, place, origin, createdAt, updatedAt, deleted? }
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
    return {
      id: datos.id || nuevoId(), title, start: new Date(ini).toISOString(), end: new Date(fin).toISOString(),
      allDay: datos.allDay === true, free: datos.free === true, place: String(datos.place || '').trim().slice(0, 120),
      origin: String(datos.origin || '').slice(0, 120), createdAt: ahoraIso, updatedAt: ahoraIso
    };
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
    const raras = ['BYSETPOS', 'BYMONTHDAY', 'BYMONTH', 'BYYEARDAY', 'BYWEEKNO', 'BYHOUR', 'BYMINUTE'].filter(k => regla[k]);
    const conocidas = raras.every(k => (k === 'BYMONTHDAY' && regla.FREQ !== 'WEEKLY' && regla.FREQ !== 'DAILY' && Number(regla[k]) === d0.getUTCDate())
      || (k === 'BYMONTH' && regla.FREQ === 'YEARLY' && Number(regla[k]) === d0.getUTCMonth() + 1));
    const dias = regla.BYDAY ? regla.BYDAY.split(',') : null;
    if (!conocidas || (dias && (regla.FREQ !== 'WEEKLY' || dias.some(x => !DIAS_ICS.includes(x))))) return null;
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
    for (const e of leido.eventos) {
      const nuevo = crear({ ...e, origin: origen }, iso);
      const previo = actuales.get(e.id);
      if (nuevo && (!previo || previo.deleted || campos.some(c => previo[c] !== nuevo[c]))) guardar.push(nuevo);
    }
    const siguen = new Set(leido.eventos.map(e => e.id));
    const quitar = leido.eventos.length && !leido.recortados
      ? (docs || []).filter(d => d && !d.deleted && d.origin === origen && t(d.start) > ahoraMs && !siguen.has(d.id)).map(d => d.id) : [];
    return { guardar, quitar };
  }

  // ---------------- Huecos y avisos ----------------
  const vivos = docs => (docs || []).filter(d => d && !d.deleted && Number.isFinite(t(d.start))).sort((a, b) => t(a.start) - t(b.start));
  const conHora = docs => vivos(docs).filter(d => !d.allDay && !d.free);

  function proximos(docs, ahoraMs, dias = 7) {
    const fin = new Date(ahoraMs);
    fin.setHours(0, 0, 0, 0);
    fin.setDate(fin.getDate() + dias);
    return vivos(docs).filter(d => t(d.end) > ahoraMs && t(d.start) < fin.getTime());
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

  // Avisos de transición: 15 y 5 minutos antes, los próximos 7 días
  function avisos(docs, ahoraMs) {
    const out = [];
    for (const d of conHora(docs)) {
      [15, 5].forEach((min, n) => {
        const sendAt = t(d.start) - min * MIN;
        if (sendAt > ahoraMs && sendAt < ahoraMs + 7 * DIA) {
          out.push({ taskId: `evento:${d.id}:${n}`, title: `🗓️ ${d.title} en ${min} min`, body: n ? 'Hora de moverte.' : 'Ve cerrando lo que haces. Apunta dónde te quedas.', sendAt });
        }
      });
    }
    return out.sort((a, b) => a.sendAt - b.sendAt).slice(0, 200);
  }

  const hora = iso => new Date(iso).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  return { MARGEN, VENTANA, crear, leerICS, planImportar, proximos, hueco, avisos, hora };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = AgendaCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'agenda', nombre: 'Agenda', icono: '🗓️', coleccion: 'events', render: 'renderViewAgenda',
  descripcion: 'Tus eventos (a mano o desde un archivo .ics), cuánto te queda libre y un aviso antes de cada uno.',
  resumen: (docs, ahoraMs) => {
    const hoy = AgendaCore.proximos(docs, ahoraMs, 1);
    if (!hoy.length) return '';
    const e = hoy.find(x => !x.allDay) || hoy[0];
    return `Hoy: ${e.title}${e.allDay ? '' : ` a las ${AgendaCore.hora(e.start)}`}${hoy.length > 1 ? ` y ${hoy.length - 1} más` : ''}.`;
  }
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  // Una línea en «Ahora»: lo que queda hasta el próximo evento
  renderHueco() {
    if (!this.moduloActivo('agenda')) return '';
    const h = AgendaCore.hueco(this.modVivos('events'), Date.now());
    if (!h) return '';
    if (h.ahora) return String(html`<p class="text-xs theme-text-muted">🗓️ Ahora: ${h.ahora.title}, hasta las ${AgendaCore.hora(h.ahora.end)}.</p>`);
    const minutos = Math.min(25, Math.floor(h.util / 5) * 5);
    const libre = h.libre >= 60 ? `${Math.floor(h.libre / 60)} h${h.libre % 60 ? ` ${h.libre % 60} min` : ''}` : `${h.libre} min`;
    return String(html`
      <p class="text-xs theme-text-muted">🗓️ ${h.siguiente.title} a las ${AgendaCore.hora(h.siguiente.start)}: ${minutos >= 5 ? `te quedan ${libre}.` : 'mejor ve preparándote.'}
        ${minutos >= 5 && minutos < 25 ? html`<button type="button" data-on-click="${accion('ajustarAlHueco', minutos)}" class="underline">Usar ${minutos} min</button>` : ''}</p>`);
  },

  ajustarAlHueco(minutos) {
    if (this.timer.isRunning) { this.showToast('El temporizador ya está en marcha.'); return; }
    this.setTimerDuration(minutos);
    this.render();
  },

  renderViewAgenda(container) {
    const ahora = Date.now();
    const lista = AgendaCore.proximos(this.modVivos('events'), ahora, 14);
    let dia = '';
    const fila = e => {
      const suyo = new Date(Math.max(new Date(e.start).getTime(), ahora)).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
      const cabecera = suyo !== dia ? html`<h2 class="text-xs font-bold theme-text-muted pt-2">${suyo}</h2>` : '';
      dia = suyo;
      return html`${cabecera}
        <article class="p-3 rounded-2xl theme-card border theme-border flex items-center gap-3">
          <div class="min-w-0 flex-1">
            <p class="font-semibold text-sm truncate">${e.title}</p>
            <p class="text-[11px] theme-text-muted truncate">${e.allDay ? 'Todo el día' : `${AgendaCore.hora(e.start)}–${AgendaCore.hora(e.end)}`}${e.place ? ` · ${e.place}` : ''}${e.origin ? ` · ${e.origin}` : ''}</p>
          </div>
          <button type="button" data-on-click="${accion('borrarEvento', e.id)}" class="w-9 h-9 shrink-0 rounded-xl theme-text-muted" aria-label="Quitar ${e.title}">✕</button>
        </article>`;
    };
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">🗓️ Agenda</h1>
          <p class="text-xs theme-text-muted mt-1">Dos semanas. Aviso 15 y 5 minutos antes, con los avisos activados.</p>
        </div>
        ${lista.length ? html`<div class="space-y-2">${lista.map(fila)}</div>` : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Nada en dos semanas.</p>`}
        <form data-on-submit="${accion('crearEvento', '$event')}" class="p-3.5 rounded-2xl theme-card-subtle border theme-border space-y-3">
          <input id="evento-titulo" type="text" maxlength="120" required placeholder="Evento" aria-label="Evento" class="w-full min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm">
          <div class="grid grid-cols-2 gap-2">
            <label class="block text-[11px] theme-text-muted">Cuándo
              <input id="evento-inicio" type="datetime-local" required class="mt-1 w-full min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm"></label>
            <label class="block text-[11px] theme-text-muted">Dura
              <select id="evento-dura" class="mt-1 w-full min-h-[44px] px-2 rounded-xl theme-card-subtle border theme-border text-sm">${[15, 30, 60, 90, 120, 240].map(m => html`<option value="${m}" ${m === 60 ? raw('selected') : ''}>${m} min</option>`)}</select></label>
          </div>
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Añadir</button>
        </form>
        <label class="block p-3.5 rounded-2xl theme-card-subtle border theme-border text-sm">Importar un calendario (.ics)
          <span class="block text-[11px] theme-text-muted mt-1">Al volver a importar el mismo calendario se actualiza. Entran los próximos ${AgendaCore.VENTANA} días.</span>
          <input type="file" accept=".ics,text/calendar" data-on-change="${accion('importarICS', '$event')}" class="mt-2 block w-full text-xs"></label>
      </div>`;
  },

  crearEvento(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const valor = id => String(/** @type {HTMLInputElement|null} */ (document.getElementById(id))?.value || '');
    this.guardarEvento({ title: valor('evento-titulo'), start: valor('evento-inicio'), minutos: Number(valor('evento-dura')) });
  },

  guardarEvento({ title, start, minutos }) {
    const ini = new Date(start).getTime();
    const evento = AgendaCore.crear({ title, start, end: Number.isFinite(ini) ? new Date(ini + (minutos > 0 ? minutos : 60) * 60000).toISOString() : '' });
    if (!evento) { this.showToast('Faltan el nombre o la hora.'); return null; }
    const guardado = this.modGuardar('events', evento);
    this.programarAvisosAgenda();
    this.render();
    this.showToast(`🗓️ Apuntado: ${evento.title}`);
    return guardado;
  },

  borrarEvento(id) {
    const evento = this.modVivos('events').find(e => e.id === id);
    if (!evento) return;
    this.modBorrar('events', id);
    this.programarAvisosAgenda();
    this.render();
    this.showToast(`Quitado: ${evento.title}`, () => { this.modGuardar('events', { ...evento, deleted: false }); this.programarAvisosAgenda(); this.render(); }, 'Deshacer');
  },

  async importarICS(ev) {
    const archivo = ev?.target?.files?.[0];
    if (!archivo) return;
    if (archivo.size > 5 * 1024 * 1024) { this.showToast('El archivo pasa de 5 MB.'); return; }
    try {
      const contenido = await archivo.text();
      if (!/BEGIN:VCALENDAR/i.test(contenido)) { this.showToast('No parece un calendario .ics.'); return; }
      const leido = AgendaCore.leerICS(contenido);
      const origen = leido.nombre || archivo.name.replace(/\.ics$/i, '').slice(0, 100) || 'Calendario';
      const plan = AgendaCore.planImportar(this.modDocs('events'), leido, origen);
      const docs = new Map(this.modDocs('events').map(d => [d.id, d]));
      const ahora = new Date().toISOString();
      plan.guardar.forEach(d => docs.set(d.id, d));
      plan.quitar.forEach(id => docs.set(id, { id, deleted: true, createdAt: docs.get(id).createdAt, updatedAt: ahora }));
      this.state.modulos.events = [...docs.values()];
      this.saveState();
      this.programarAvisosAgenda();
      this.render();
      const notas = [plan.quitar.length && `${plan.quitar.length} ya no estaban`, leido.parciales && `${leido.parciales} series raras: solo su primera fecha`, leido.recortados && `${leido.recortados} no caben`].filter(Boolean);
      this.showToast(leido.eventos.length ? `🗓️ ${origen}: ${leido.eventos.length} eventos${notas.length ? ` (${notas.join('; ')})` : ''}.` : 'No hay eventos en los próximos días.');
    } catch (e) { this.showToast('No pude leer ese archivo.'); }
  },

  // Como programarAvisosHabitos: sustituye en el servidor los avisos de la agenda
  async programarAvisosAgenda() {
    if (!this.backendAvailable) return;
    const activo = this.moduloActivo('agenda');
    const reminders = activo ? AgendaCore.avisos(this.modVivos('events'), Date.now()) : [];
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
