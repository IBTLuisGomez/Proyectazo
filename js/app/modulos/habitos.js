/* exported HabitosCore */
// Módulo Hábitos (Fase 22). Arriba la lógica sin DOM (HabitosCore); abajo la ficha de Repasar.
// Principios: la racha es flexible (un día sin hacerlo no la rompe; dos seguidos sí), se cuenta
// lo hecho y nunca lo que falta, y un hábito pendiente es como mucho una sugerencia en «Ahora».
// Documento (colección «habits»): { id, name, emoji, days: [0-6] (vacío = todos los días),
//   time: 'HH:MM' | '' (avisar a esa hora), med: true si es medicación (el aviso se repite a los
//   30 min hasta confirmar), marks: { 'AAAA-MM-DD': { done, at } }, createdAt, updatedAt, deleted? }
// Dos tomas al día son dos hábitos: cada una se confirma por separado.
const HabitosCore = (() => {
  const DIA = 24 * 60 * 60000;
  const MAX_NOMBRE = 80;
  const DIAS_GUARDADOS = 400;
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

  const nuevoId = () => 'h' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function limpiarDias(days) {
    const set = new Set((Array.isArray(days) ? days : []).map(Number).filter(n => Number.isInteger(n) && n >= 0 && n <= 6));
    return set.size === 7 ? [] : [...set].sort((a, b) => a - b);
  }

  function limpiarHora(value) {
    const m = /^(\d{2}):(\d{2})(?::\d{2})?$/.exec(String(value || '').trim());
    return m && Number(m[1]) < 24 && Number(m[2]) < 60 ? `${m[1]}:${m[2]}` : '';
  }

  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const name = String(datos.name || '').trim().slice(0, MAX_NOMBRE);
    if (!name) return null;
    return { id: datos.id || nuevoId(), name, emoji: String(datos.emoji || '🌱').trim().slice(0, 8) || '🌱', days: limpiarDias(datos.days), time: limpiarHora(datos.time), med: datos.med === true && !!limpiarHora(datos.time), marks: {}, createdAt: ahoraIso, updatedAt: ahoraIso };
  }

  // Cambia los datos sin tocar lo ya marcado. null si el nombre queda vacío.
  function editar(habito, datos = {}, ahoraIso = new Date().toISOString()) {
    const nuevo = crear({ ...habito, ...datos }, ahoraIso);
    return nuevo && { ...habito, ...nuevo, marks: habito.marks || {}, createdAt: habito.createdAt };
  }

  function horaDelDia(ms, hora) {
    const [h, m] = hora.split(':').map(Number);
    const d = new Date(ms);
    d.setHours(h, m, 0, 0);
    return d.getTime();
  }

  // La medicación no se sugiere antes de su hora
  const aSuHora = (habito, ahoraMs) => !habito.med || !habito.time || ahoraMs >= horaDelDia(ahoraMs, habito.time);

  // Avisos futuros de los próximos `dias` días. El servidor no envía los de un día ya marcado.
  function avisos(habitos, ahoraMs, dias = 7) {
    const out = [];
    for (const h of habitos || []) {
      if (!h || h.deleted || !h.time) continue;
      for (let i = 0; i < dias; i++) {
        const ms = diaAtras(ahoraMs, -i);
        const clave = claveDia(ms);
        if (!toca(h, ms) || hecho(h, clave)) continue;
        const base = horaDelDia(ms, h.time);
        (h.med ? [0, 30] : [0]).forEach((min, n) => {
          const sendAt = base + min * 60000;
          if (sendAt > ahoraMs) out.push({ taskId: `habito:${h.id}:${clave}:${n}`, title: `${h.emoji} ${h.name}`, body: h.med ? 'Ábreme y confirma cuando la hayas tomado.' : 'Cuando puedas, sin prisa.', sendAt });
        });
      }
    }
    return out;
  }

  const toca = (habito, ms) => !habito.days || !habito.days.length || habito.days.includes(new Date(ms).getDay());
  const hecho = (habito, clave) => !!(habito.marks && habito.marks[clave] && habito.marks[clave].done);

  // Devuelve una copia con el día marcado (o desmarcado). Las marcas muy viejas se sueltan.
  function marcar(habito, clave, done = true, ahoraIso = new Date().toISOString()) {
    const limite = claveDia(new Date(ahoraIso).getTime() - DIAS_GUARDADOS * DIA);
    const marks = {};
    for (const [k, v] of Object.entries(habito.marks || {})) if (k >= limite) marks[k] = v;
    marks[clave] = { done: !!done, at: ahoraIso };
    return { ...habito, marks, updatedAt: ahoraIso };
  }

  // Días seguidos (de los que tocan) hechos hasta hoy. Hoy sin hacer todavía no cuenta en contra.
  function racha(habito, ahoraMs) {
    let n = 0;
    let fallos = 0;
    for (let i = 0; i < DIAS_GUARDADOS; i++) {
      const ms = diaAtras(ahoraMs, i);
      if (!toca(habito, ms)) continue;
      if (hecho(habito, claveDia(ms))) { n++; fallos = 0; continue; }
      if (i === 0) continue;
      if (++fallos >= 2) break;
    }
    return n;
  }

  // Fase 70: la racha más larga de los días guardados (con la misma tolerancia de un fallo)
  function mejorRacha(habito, ahoraMs) {
    let mejor = 0;
    let n = 0;
    let fallos = 0;
    for (let i = DIAS_GUARDADOS - 1; i >= 0; i--) {
      const ms = diaAtras(ahoraMs, i);
      if (!toca(habito, ms)) continue;
      if (hecho(habito, claveDia(ms))) { n++; fallos = 0; mejor = Math.max(mejor, n); continue; }
      if (i === 0) continue;
      if (++fallos >= 2) { n = 0; fallos = 0; }
    }
    return mejor;
  }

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
      out.push({ clave, done: hecho(habito, clave), toca: toca(habito, ms) });
    }
    return out;
  }

  const pendientesHoy = (habitos, ahoraMs) => (habitos || []).filter(h => h && !h.deleted && toca(h, ahoraMs) && !hecho(h, claveDia(ahoraMs)));

  // Para «Ahora»: lo que ya llegó a su hora, la medicación primero
  const sugeribles = (habitos, ahoraMs) => pendientesHoy(habitos, ahoraMs).filter(h => aSuHora(h, ahoraMs)).sort((a, b) => (b.med ? 1 : 0) - (a.med ? 1 : 0));

  function textoDias(habito) {
    if (!habito.days || !habito.days.length) return 'Todos los días';
    return [1, 2, 3, 4, 5, 6, 0].filter(d => habito.days.includes(d)).map(d => LETRAS[d]).join(' · ');
  }

  // Por nombre: exacto primero, luego por coincidencia parcial (lo usa Jarvis)
  function buscar(habitos, nombre) {
    const n = String(nombre || '').trim().toLowerCase();
    if (!n) return null;
    const vivos = (habitos || []).filter(h => h && !h.deleted);
    return vivos.find(h => h.name.toLowerCase() === n) || vivos.find(h => h.name.toLowerCase().includes(n) || n.includes(h.name.toLowerCase())) || null;
  }

  return { LETRAS, claveDia, crear, editar, limpiarDias, limpiarHora, avisos, sugeribles, toca, hecho, marcar, racha, mejorRacha, hechosEn, mapa, pendientesHoy, textoDias, buscar };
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
    return p.length ? `Hábitos de hoy: ${p.slice(0, 3).map(h => h.name).join(' · ')}${p.length > 3 ? '…' : ''}` : '';
  }
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  renderViewHabitos(container) {
    const ahora = Date.now();
    const hoy = HabitosCore.claveDia(ahora);
    const habitos = this.modVivos('habits');
    const editando = habitos.find(h => h.id === this._habitoEditando) || null;
    const dia = (d, letra) => html`<label class="inline-flex items-center justify-center w-9 h-9 rounded-full border theme-border text-xs font-semibold cursor-pointer has-[:checked]:bg-emerald-500/20 has-[:checked]:border-emerald-500/60">
      <input type="checkbox" name="habito-dia" value="${d}" ${editando && editando.days.includes(d) ? raw('checked') : ''} class="sr-only" />${letra}</label>`;
    const tarjeta = h => {
      const done = HabitosCore.hecho(h, hoy);
      const tocaHoy = HabitosCore.toca(h, ahora);
      const racha = HabitosCore.racha(h, ahora);
      const semana = HabitosCore.hechosEn(h, ahora, 7);
      return html`
        <article class="p-3.5 rounded-2xl theme-card border theme-border space-y-2.5">
          <div class="flex items-center gap-3">
            <button type="button" data-on-click="${accion('marcarHabito', h.id, !done)}" aria-pressed="${String(done)}"
              aria-label="${done ? 'Desmarcar' : 'Marcar hecho hoy'}: ${h.name}"
              class="w-11 h-11 shrink-0 rounded-full border-2 flex items-center justify-center text-lg font-bold transition active:scale-90 ${done ? 'bg-emerald-500 border-emerald-500 text-slate-950' : 'border-emerald-500/50 text-emerald-400'}">✓</button>
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-sm truncate">${h.emoji} ${h.name}</p>
              <p class="text-[11px] theme-text-muted">${HabitosCore.textoDias(h)}${h.time ? ` · ${h.med ? '💊' : '⏰'} ${h.time}` : ''}${tocaHoy ? '' : ' · hoy no toca'}</p>
            </div>
            <button type="button" data-on-click="${accion('editarHabito', h.id)}" class="w-9 h-9 shrink-0 rounded-xl theme-text-muted hover:brightness-125 text-xs" aria-label="Editar ${h.name}" title="Editar">✏️</button>
            <button type="button" data-on-click="${accion('borrarHabito', h.id)}" class="w-9 h-9 shrink-0 rounded-xl theme-text-muted hover:text-rose-400 text-xs" aria-label="Quitar ${h.name}" title="Quitar">✕</button>
          </div>
          <div class="flex items-center gap-1" aria-hidden="true">
            ${HabitosCore.mapa(h, ahora, 28).map(c => html`<span class="h-2.5 flex-1 rounded-sm ${c.done ? 'bg-emerald-500' : 'bg-slate-500/15'}" title="${c.clave}"></span>`)}
          </div>
          <p class="text-[11px] theme-text-muted">${racha > 0 ? html`🔥 Racha de ${racha} · ` : ''}Esta semana: ${semana} ${semana === 1 ? 'vez' : 'veces'}</p>
        </article>`;
    };
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">🌱 Hábitos</h1>
          <p class="text-xs theme-text-muted mt-1">Un día sin hacerlo no rompe la racha. Aquí se cuenta lo hecho.</p>
        </div>
        ${habitos.length ? html`<div class="space-y-2.5">${habitos.map(tarjeta)}</div>`
          : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Aún no hay hábitos. Empieza por uno pequeño: «vaso de agua al levantarme».</p>`}
        <form id="habito-form" data-on-submit="${accion('crearHabito', '$event')}" class="p-3.5 rounded-2xl theme-card-subtle border theme-border space-y-3">
          <div class="flex gap-2">
            <input id="habito-emoji" type="text" maxlength="4" value="${editando ? editando.emoji : '🌱'}" aria-label="Emoji" class="w-14 px-2 py-2 rounded-xl bg-transparent border theme-border text-center text-sm outline-none focus:border-emerald-500" />
            <input id="habito-nombre" type="text" maxlength="80" required value="${editando ? editando.name : ''}" placeholder="Nuevo hábito" aria-label="Nombre del hábito" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
          </div>
          <div class="flex items-center gap-1.5 flex-wrap" role="group" aria-label="Días (sin marcar ninguno: todos)">
            ${[1, 2, 3, 4, 5, 6, 0].map(d => dia(d, HabitosCore.LETRAS[d]))}
            <span class="text-[11px] theme-text-muted ml-1">Sin marcar: todos los días</span>
          </div>
          <div class="flex items-center gap-4 flex-wrap text-xs">
            <label class="flex items-center gap-2">Avisar a las
              <input id="habito-hora" type="time" value="${editando ? editando.time || '' : ''}" class="px-2 py-1.5 rounded-xl bg-transparent border theme-border text-sm" />
            </label>
            <label class="flex items-center gap-2 cursor-pointer">
              <input id="habito-med" type="checkbox" ${editando && editando.med ? raw('checked') : ''} class="w-5 h-5 accent-emerald-500" />
              💊 Es medicación (repite el aviso a los 30 min hasta confirmar)
            </label>
          </div>
          <p class="text-[11px] theme-text-muted">El aviso necesita el servidor y las notificaciones activadas en Ajustes. No sustituye una alarma médica.</p>
          <div class="flex gap-2">
            <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">${editando ? 'Guardar cambios' : 'Añadir hábito'}</button>
            ${editando ? html`<button type="button" data-on-click="${accion('editarHabito', null)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">Cancelar</button>` : ''}
          </div>
        </form>
      </div>`;
  },

  crearHabito(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const valor = id => String(/** @type {HTMLInputElement|null} */ (document.getElementById(id))?.value || '');
    const days = [...document.querySelectorAll('#habito-form input[name="habito-dia"]:checked')].map(el => Number(/** @type {HTMLInputElement} */ (el).value));
    const med = !!(/** @type {HTMLInputElement|null} */ (document.getElementById('habito-med'))?.checked);
    const time = valor('habito-hora');
    if (med && !HabitosCore.limpiarHora(time)) {
      this.showToast('💊 Para la medicación hace falta una hora.');
      return;
    }
    const datos = { name: valor('habito-nombre'), emoji: valor('habito-emoji'), days, time, med };
    const previo = this._habitoEditando ? this.modVivos('habits').find(h => h.id === this._habitoEditando) : null;
    const habito = previo ? HabitosCore.editar(previo, datos) : HabitosCore.crear(datos);
    if (!habito) return;
    this._habitoEditando = null;
    this.modGuardar('habits', habito);
    this.programarAvisosHabitos();
    this.render();
    this.showToast(previo ? `✓ Guardado: ${habito.name}` : `🌱 Hábito añadido: ${habito.name}`);
  },

  // Carga el hábito en el formulario (null = cancelar)
  editarHabito(id) {
    this._habitoEditando = id || null;
    this.render();
    if (id) document.getElementById('habito-nombre')?.focus();
  },

  // Deja en el servidor los avisos de los próximos 7 días (sustituye a los anteriores).
  // Se llama al cambiar un hábito y tras cada sincronización; solo envía si algo cambió.
  async programarAvisosHabitos() {
    if (!this.backendAvailable) return;
    const activo = this.moduloActivo('habitos');
    const reminders = activo ? HabitosCore.avisos(this.modVivos('habits'), Date.now()) : [];
    const firma = JSON.stringify(reminders);
    // Apagado y sin haber programado nada aquí: no se tocan los avisos de otro dispositivo
    if (firma === this._avisosFirma || (!activo && !this._avisosFirma)) return;
    this._avisosFirma = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'habito:', reminders })
      });
      if (!res.ok) this._avisosFirma = undefined;
    } catch (e) { this._avisosFirma = undefined; }
  },

  marcarHabito(id, done = true) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    const ahora = Date.now();
    const nuevo = HabitosCore.marcar(habito, HabitosCore.claveDia(ahora), done);
    this.modGuardar('habits', nuevo);
    this.programarAvisosHabitos();
    this.render();
    if (!done) return;
    if (this.state.settings?.vibration && 'vibrate' in navigator) { try { navigator.vibrate(18); } catch (e) {} }
    const racha = HabitosCore.racha(nuevo, ahora);
    this.showToast(`✓ ${nuevo.name}${racha > 1 ? ` · racha de ${racha}` : ''}`, () => this.marcarHabito(id, false), 'Deshacer');
  },

  borrarHabito(id) {
    const habito = this.modVivos('habits').find(h => h.id === id);
    if (!habito) return;
    this.modBorrar('habits', id);
    this.programarAvisosHabitos();
    this.render();
    this.showToast(`Hábito quitado: ${habito.name}`, () => { this.modGuardar('habits', { ...habito, deleted: false }); this.programarAvisosHabitos(); this.render(); }, 'Deshacer');
  },
});
