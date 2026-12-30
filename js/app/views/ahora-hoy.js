'use strict';
// Vistas "Ahora" y "Hoy": dónde me quedé, proyecto sugerido, racha y proyectos quietos.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

// Minutos aproximados por tamaño de tarea (campo effort que ya guarda el backend)
const NexusAhora = { EFFORT_MINUTES: { XS: 5, S: 15, M: 45, L: 90 } };

defineAppMethods({

  // Tareas candidatas para "Ahora", en orden. Con energía baja primero las pequeñas; con alta, las grandes.
  ahoraCandidates(project, energy = 'media') {
    const colRank = { enfoco: 0, proximo: 1, buzon: 2 };
    const size = t => NexusAhora.EFFORT_MINUTES[t.effort] || 15;
    const energyRank = t => energy === 'baja' ? size(t) : energy === 'alta' ? -size(t) : 0;
    return (project.tasks || [])
      .filter(t => t.column in colRank)
      .map((t, i) => ({ t, i }))
      .sort((a, b) => (colRank[a.t.column] - colRank[b.t.column]) || (energyRank(a.t) - energyRank(b.t)) || (a.i - b.i))
      .map(x => x.t);
  },

  getEnergyToday() {
    // Primero la sincronizada (js/app/features/energia.js): gana lo último dicho en cualquier dispositivo
    const guardada = this.energiaGuardadaHoy();
    if (guardada) return guardada;
    try {
      const raw = JSON.parse(localStorage.getItem('nexus_energy') || 'null');
      if (raw && raw.date === new Date().toDateString() && EnergiaCore.NIVELES.includes(raw.level)) return raw.level;
    } catch (e) {}
    return 'media';
  },

  setEnergyToday(level) {
    try { localStorage.setItem('nexus_energy', JSON.stringify({ date: new Date().toDateString(), level })); } catch (e) {}
    this.guardarEnergiaDia(level);
    this.ahoraOffset = 0;
    this.render();
  },

  // Proyecto y tarea que propone «Ahora». La usan la pantalla y el widget de Android.
  // Las candidatas salen de todos los proyectos del contexto: primero lo que vence hoy, luego el proyecto
  // principal (ordenado por energía) y después lo que está En foco o en Próximo en los demás proyectos activos.
  propuestaAhora(projects = (this.state.projects || []).filter(p => !p.inBaul)) {
    if (!projects.length) return null;
    // Con un contexto elegido, lo demás desaparece (js/app/features/contexto.js)
    const delContexto = this.proyectosDeAhora(projects);
    const project = delContexto.find(p => p.id === this.selectedKanbanProjectId)
      || delContexto.find(p => p.status === 'en_ejecucion') || delContexto.find(p => p.status === 'activo') || delContexto[0];
    const energy = this.getEnergyToday();
    if (!project) return { project: null, task: null, energy, candidates: [], pares: [] };
    const pares = this.paresAhora(delContexto, project, energy);
    const offset = pares.length ? (this.ahoraOffset || 0) % pares.length : 0;
    const par = pares[offset] || { project, task: this.pasoSinTarea(project) };
    return { project: par.project, task: par.task, energy, candidates: pares.map(x => x.task), pares };
  },

  pasoSinTarea(project) {
    return { id: 'task-temp', title: project.nextAction || 'Avanzar en el micro-paso de 15 minutos', notes: '' };
  },

  // Lista ordenada de { project, task } para «Ahora», sin repetir tareas
  paresAhora(delContexto, principal, energy) {
    const finHoy = typeof this.endOfToday === 'function' ? this.endOfToday() : new Date().setHours(23, 59, 59, 999);
    const vistas = new Set();
    const pares = [];
    const meter = (p, t) => { if (t && t.id && !vistas.has(t.id)) { vistas.add(t.id); pares.push({ project: p, task: t }); } };
    const activo = p => p && p.status !== 'hibernado' && p.status !== 'completado';
    // 0. La tarea que se pulsó con «▶ Empezar» va primera, aunque sea de otro contexto (js/app/views/hacer.js)
    const elegida = this.ahoraTareaElegida;
    if (elegida) {
      const p = (this.state.projects || []).find(x => x.id === elegida.projectId && !x.inBaul);
      const t = (p?.tasks || []).find(x => x.id === elegida.taskId);
      // Proyecto elegido sin tareas pendientes: vale su siguiente paso anotado
      if (p && !elegida.taskId) meter(p, this.pasoSinTarea(p));
      else if (t && t.column !== 'victorias') meter(p, t);
      else this.ahoraTareaElegida = null;
    }
    // 1. Lo que vence hoy (o quedó de antes), de cualquier proyecto del contexto
    const conFecha = [];
    for (const p of delContexto.filter(activo)) {
      for (const t of p.tasks || []) {
        const at = t && t.dueAt ? new Date(t.dueAt).getTime() : NaN;
        if (Number.isFinite(at) && at <= finHoy && !['victorias', 'congelador'].includes(t.column)) conFecha.push({ p, t, at });
      }
    }
    conFecha.sort((a, b) => a.at - b.at).forEach(x => meter(x.p, x.t));
    // 2. El proyecto principal, como siempre: primero lo que cabe en la energía que queda (js/app/features/energia.js)
    this.ordenarPorEnergia(this.ahoraCandidates(principal, energy)).forEach(t => meter(principal, t));
    // 3. Lo que está En foco o en Próximo en los demás proyectos activos
    for (const p of delContexto.filter(x => activo(x) && x.id !== principal.id)) {
      const tareas = this.ahoraCandidates(p, energy).filter(t => t.column !== 'buzon');
      this.ordenarPorEnergia(tareas).forEach(t => meter(p, t));
    }
    return pares;
  },

  // Hoja «Cambiar tarea»: elegir entre las primeras candidatas sin salir de «Ahora»
  abrirElegirTareaAhora() {
    const p = this.propuestaAhora();
    const pares = (p && p.pares) || [];
    const actual = pares.length ? (this.ahoraOffset || 0) % pares.length : -1;
    const fila = (x, i) => html`
      <button type="button" data-on-click="${accion('elegirTareaAhora', i)}" aria-current="${String(i === actual)}"
        class="w-full min-h-[48px] p-3 rounded-xl border text-left text-sm ${i === actual ? 'border-cyan-500/60 bg-cyan-500/10' : 'theme-card-subtle theme-border'}">
        <span class="block font-semibold truncate">${x.task.title}</span>
        <span class="block text-xs theme-text-muted">${x.project.emoji || '🎯'} ${x.project.name} · ~${NexusAhora.EFFORT_MINUTES[x.task.effort] || 15} min${x.task.dueAt ? ` · 📅 ${this.etiquetaFechaAhora(x.task.dueAt)}` : ''}</span>
      </button>`;
    this.abrirHoja('elegir-tarea-ahora', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">¿Qué hacemos ahora?</h2>
        <p class="text-xs theme-text-muted mt-1">Primero lo que vence hoy y lo que cabe en tu energía.</p>
      </div>
      <div class="flex-1 overflow-y-auto px-5 py-3 space-y-2">
        ${pares.length ? pares.slice(0, 6).map(fila) : html`<p class="text-sm theme-text-muted">No hay tareas en foco ni para hoy.</p>`}
      </div>
      <div class="px-5 pb-5 pt-2 flex justify-between gap-2">
        <button type="button" data-on-click="${accion('verTodasLasTareas')}" class="min-h-[44px] px-3 text-xs underline theme-text-muted">Ver todas las tareas</button>
        <button type="button" data-on-click="${accion('cerrarHoja', 'elegir-tarea-ahora')}" class="min-h-[44px] px-5 rounded-xl text-sm font-semibold">Cerrar</button>
      </div>`, 'Elegir tarea');
  },

  elegirTareaAhora(i) {
    // La elegida en la hoja pasa a ser la primera (manda sobre la de «Empezar»)
    const par = ((this.propuestaAhora() || {}).pares || [])[Number(i) || 0];
    this.ahoraTareaElegida = par && par.task ? { projectId: par.project.id, taskId: par.task.id === 'task-temp' ? null : par.task.id } : null;
    this.ahoraOffset = this.ahoraTareaElegida ? 0 : Number(i) || 0;
    this.cerrarHoja('elegir-tarea-ahora');
    this.render();
  },

  verTodasLasTareas() {
    this.cerrarHoja('elegir-tarea-ahora');
    this.navigate('hacer');
  },

  // Widget «Ahora» de Android: solo se envía cuando cambia algo de lo que muestra
  publicarAhoraEnWidget() {
    const nativo = typeof window !== 'undefined' && window.NexusNative;
    if (!nativo || typeof nativo.publishAhora !== 'function') return;
    try {
      const p = this.propuestaAhora();
      // Con ids reales el widget muestra «✓ Hecho» (ver recogerCambiosDelWidget en notas.js)
      const real = p && p.project && p.task.id && p.task.id !== 'task-temp' && p.project.id !== 'focus-temp';
      const datos = p && p.project ? {
        title: String(p.task.title || ''), project: String(p.project.name || ''), emoji: String(p.project.emoji || '🎯'),
        energy: p.energy, minutes: NexusAhora.EFFORT_MINUTES[p.task.effort] || 15,
        taskId: real ? String(p.task.id) : '', projectId: real ? String(p.project.id) : ''
      } : { title: '', project: '', emoji: '🎯', energy: this.getEnergyToday(), minutes: 0 };
      const json = JSON.stringify(datos);
      if (json === this._ahoraWidget) return;
      this._ahoraWidget = json;
      nativo.publishAhora(json);
    } catch (e) {
      console.warn('No se pudo actualizar el widget «Ahora»:', e);
    }
  },

  // «📅 hoy», «vencida» o la fecha corta, como en Tareas
  etiquetaFechaAhora(iso) {
    const t = new Date(iso).getTime();
    if (!Number.isFinite(t)) return '';
    const hoy = new Date(); hoy.setHours(0, 0, 0, 0);
    if (t < hoy.getTime()) return 'vencida';
    if (t <= hoy.getTime() + 86400000 - 1) return 'hoy';
    return typeof this.formatDue === 'function' ? this.formatDue(iso) : new Date(iso).toLocaleDateString();
  },

  // «Otra»: la siguiente tarea pasa a ser la elegida (por id, no por posición), sin volver a las ya saltadas
  nextAhoraCandidate() {
    const p = this.propuestaAhora();
    const pares = ((p && p.pares) || []).filter(x => x.task && x.task.id !== 'task-temp');
    if (!pares.length) { this.ahoraOffset = (this.ahoraOffset || 0) + 1; this.render(); return; }
    if (!(this._ahoraSaltadas instanceof Set)) this._ahoraSaltadas = new Set();
    if (p.task && p.task.id) this._ahoraSaltadas.add(p.task.id);
    let siguiente = pares.find(x => !this._ahoraSaltadas.has(x.task.id));
    if (!siguiente) { this._ahoraSaltadas = new Set([p.task && p.task.id]); siguiente = pares.find(x => !this._ahoraSaltadas.has(x.task.id)) || pares[0]; }
    this.ahoraTareaElegida = { projectId: siguiente.project.id, taskId: siguiente.task.id };
    this.ahoraOffset = 0;
    this.render();
  },

  // Anti-parálisis: 2 minutos con la tarea propuesta. Empezar es lo difícil; seguir suele venir solo.
  startTinyStep() {
    this.setTimerDuration(2); // con el temporizador en marcha también reprograma el final
    this._duracionElegida = null; // son solo para arrancar: el bloque siguiente vuelve al tiempo de la tarea
    if (!this.timer.isRunning) this.startPauseTimer();
    if (this.currentView === 'ahora') this.render();
    this.showToast('🤏 Solo 2 minutos. Si al acabar quieres seguir, sigue; si no, ya has empezado.');
  },

  // ==========================================
  // VISTA 1: 🎯 AHORA (INICIO TDAH)
  // "¿Dónde me quedé y cuál es el paso de 15 minutos?"
  // Fusión de Zen, One Thing y Reingreso del Checkout
  // ==========================================
  renderViewAhora(container) {
    const projects = (this.state.projects || []).filter(p => !p.inBaul);

    if (projects.length === 0) {
      container.innerHTML = `
        <div class="max-w-md mx-auto p-8 text-center rounded-3xl bg-slate-900 border border-slate-800 space-y-4 my-8">
          <div class="w-14 h-14 mx-auto rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-3xl">
            🎯
          </div>
          <div>
            <h3 class="text-xl font-display font-extrabold text-white">¿En qué quieres avanzar hoy?</h3>
            <p class="text-xs text-slate-400 mt-1.5 leading-relaxed">Nexus arranca con una sola pregunta para no saturar tu memoria de trabajo: crea tu primer proyecto o suelta una idea al orbe.</p>
          </div>
          <div class="flex flex-col sm:flex-row items-center justify-center gap-2 pt-2">
            <button data-on-click="${accion('openProjectModal')}" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-md transition">
              + Crear Primer Proyecto
            </button>
            <button data-on-click="${accion('navigate', 'soltar')}" class="w-full sm:w-auto px-5 py-2.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-300 font-semibold text-xs border border-slate-700 transition">
              💡 Soltar una Idea
            </button>
          </div>
        </div>
      `;
      return;
    }

    const { project: activeProject, task: activeTask, energy, candidates } = this.propuestaAhora(projects);
    this._ahoraProjectId = activeProject.id;
    const corriendo = this.timer.isRunning;
    const esDescanso = this.timer.modo === 'descanso';
    // Durante el foco la tarea queda fija: una sincronización o un paso marcado no la cambia
    if (corriendo && !esDescanso && activeTask && activeTask.id && activeTask.id !== 'task-temp' && !this.ahoraTareaElegida) {
      this.ahoraTareaElegida = { projectId: activeProject.id, taskId: activeTask.id };
      this.ahoraOffset = 0;
    }
    this.ajustarTiempoATarea(activeTask);
    const energyBtn = (key, label) => `<button type="button" data-on-click="${accion('setEnergyToday', key)}" aria-pressed="${energy === key}"
      class="min-h-[44px] px-3 rounded-full text-xs font-semibold border transition ${energy === key ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'theme-border theme-text-muted hover:brightness-125'}">${label}</button>`;
    const duracionBtn = min => `<button type="button" data-on-click="${accion('setTimerDuration', min)}" aria-pressed="${this.timer.durationMinutes === min}"
      class="min-h-[40px] px-3.5 rounded-full border text-xs font-semibold transition ${this.timer.durationMinutes === min ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'theme-card-subtle theme-border theme-text-muted'}">${min} min</button>`;

    const m = Math.floor(this.timer.secondsLeft / 60).toString().padStart(2, '0');
    const s = (this.timer.secondsLeft % 60).toString().padStart(2, '0');
    const totalSecs = Math.max((this.timer.durationMinutes || 25) * 60, this.timer.secondsLeft);
    const progressFrac = Math.max(0, Math.min(1, this.timer.secondsLeft / totalSecs));
    const ringCircumference = 540.35; // 2 * Math.PI * 86
    const ringOffset = ringCircumference * (1 - progressFrac);
    const estadoTimer = esDescanso ? (corriendo ? 'Descanso' : 'Descanso en pausa') : (corriendo ? 'En foco' : 'En pausa');
    const volumen = Number.isFinite(this.noiseVolume) ? this.noiseVolume : 0.65;

    container.innerHTML = `
      <div class="max-w-xl mx-auto flex flex-col space-y-4 py-2 px-1 relative select-none">

        <!-- 1. LA TAREA: solo esto ahora -->
        <section class="flex flex-col items-center text-center space-y-2">
          <div class="inline-flex items-center gap-2 px-3 py-1 rounded-full theme-card-subtle border theme-border shadow-sm text-xs">
            <span class="text-base" aria-hidden="true">${this.escapeHtml(activeProject.emoji || '🎯')}</span>
            <span class="font-bold">${this.escapeHtml(activeProject.name)}</span>
            <span class="theme-text-muted" aria-hidden="true">•</span>
            <button type="button" data-on-click="${accion('abrirElegirTareaAhora')}" class="min-h-[32px] text-cyan-400 hover:text-cyan-300 font-medium text-xs underline">
              Cambiar tarea
            </button>
          </div>
          ${corriendo ? '' : this.renderAmbitos()}

          <div class="flex flex-col items-center px-2 max-w-lg">
            <span class="text-xs theme-text-muted font-semibold">Solo esto ahora</span>
            <h1 class="text-2xl sm:text-3xl font-display font-extrabold tracking-tight leading-snug mt-1">
              ${this.escapeHtml(activeTask.title)}
            </h1>
            ${this.renderEstimacion(activeTask)}
            ${corriendo ? '' : this.renderDondeQuede(activeProject)}
            ${corriendo ? '' : this.renderCabida(activeTask)}
            ${activeTask.id !== 'task-temp' && (activeTask.steps || []).length ? this.renderPasosResumen(activeProject.id, activeTask, 'hero') : ''}
            ${!corriendo && activeTask.id !== 'task-temp' && !(activeTask.steps || []).length ? `<button type="button" data-on-click="${accion('breakTaskIntoSteps', activeProject.id, activeTask.id)}" class="mt-2 min-h-[36px] text-xs theme-text-muted hover:text-cyan-300 underline">🪜 ¿Se ve grande? Pártela en pasos pequeños</button>` : ''}
            ${activeTask.notes ? `<p class="text-xs theme-text-muted mt-1 max-w-md italic truncate">"${this.escapeHtml(activeTask.notes)}"</p>` : ''}
          </div>

          ${corriendo ? '' : `
          <!-- Antes de empezar: energía en una línea; el detalle, plegado -->
          <details ${this.panelAbierto('energia') ? 'open' : ''} class="w-full">
          <summary data-on-click='["recordarPanel","energia"]' class="min-h-[44px] flex items-center justify-center text-xs theme-text-muted cursor-pointer list-none">Energía: ${({ baja: '🪫 Baja', media: '🔋 Media', alta: '⚡ Alta' })[energy]} <span aria-hidden="true">&nbsp;▾</span></summary>
          <div class="flex items-center justify-center gap-1.5 flex-wrap" role="group" aria-label="Tu energía ahora">
            ${energyBtn('baja', '🪫 Baja')}${energyBtn('media', '🔋 Media')}${energyBtn('alta', '⚡ Alta')}<button type="button" data-on-click='["abrirNoSeEnergia"]' class="min-h-[44px] px-3 rounded-full text-xs font-semibold border theme-border theme-text-muted hover:brightness-125">🤷 No sé</button>
          </div>
          </details>
          ${this.renderMedidorEnergia()}
          ${this.renderCandidatoModulos()}

          <div class="flex items-center justify-center gap-2 flex-wrap">
            <button type="button" data-on-click="${accion('startTinyStep')}" class="min-h-[44px] px-4 text-xs font-semibold text-cyan-300 underline">
              🤏 No sé por dónde empezar
            </button>
            ${candidates.length > 1 ? `<button type="button" data-on-click="${accion('nextAhoraCandidate')}" class="min-h-[44px] px-3 text-xs theme-text-muted underline">↻ Otra</button>` : ''}
            ${energy === 'baja' ? `<button type="button" data-on-click='["abrirDiaDificil"]' class="min-h-[44px] px-3 text-xs theme-text-muted underline">🫧 Hoy no puedo</button>` : ''}
          </div>`}
          ${this.renderHechoHoy()}
        </section>

        <!-- 2. TEMPORIZADOR -->
        <section class="flex flex-col items-center justify-center relative py-1">
          <div class="relative w-52 h-52 sm:w-60 sm:h-60 flex items-center justify-center" role="timer" aria-label="Tiempo restante: ${Math.ceil(this.timer.secondsLeft / 60)} minutos">
            <svg class="w-full h-full -rotate-90 transform" viewBox="0 0 200 200" aria-hidden="true">
              <circle class="text-slate-500/20 fill-none" cx="100" cy="100" r="86" stroke="currentColor" stroke-width="6"></circle>
              <circle class="${corriendo ? (esDescanso ? 'text-sky-400' : 'text-emerald-400') : 'text-slate-400'} fill-none transition-all duration-1000 motion-reduce:transition-none" cx="100" cy="100" id="zen-view-timer-ring"
                r="86" stroke="currentColor" stroke-dasharray="540.35" stroke-dashoffset="${ringOffset}"
                stroke-linecap="round" stroke-width="7"></circle>
            </svg>

            <div class="absolute inset-0 flex flex-col items-center justify-center pointer-events-none">
              <span class="text-4xl sm:text-5xl font-display font-black tracking-tighter tabular-nums" id="zen-view-timer-display">
                ${m}:${s}
              </span>
              <div class="flex items-center gap-1.5 mt-1">
                <span class="w-2 h-2 rounded-full ${corriendo ? 'bg-emerald-400 animate-pulse motion-reduce:animate-none' : 'bg-slate-500'}" aria-hidden="true"></span>
                <span class="text-xs font-semibold ${corriendo ? 'text-emerald-400' : 'theme-text-muted'}">${estadoTimer}</span>
              </div>
            </div>
          </div>

          <div class="flex flex-wrap items-center justify-center gap-2.5 mt-3 px-2">
            <button type="button" data-on-click="${accion('startPauseTimer')}" class="min-h-[48px] flex items-center gap-2 px-7 rounded-full ${corriendo ? 'bg-amber-500 hover:bg-amber-400 text-slate-950' : 'bg-emerald-600 hover:bg-emerald-500 text-white'} font-display font-bold text-sm shadow-md active:scale-95 transition" id="zen-view-toggle-btn">
              <span aria-hidden="true">${corriendo ? '⏸️' : '▶️'}</span>
              <span id="zen-view-toggle-label">${corriendo ? 'Pausar' : (this.timer.secondsLeft < (this.timer.durationMinutes || 25) * 60 ? 'Continuar' : `Empezar · ${this.timer.durationMinutes || 25} min`)}</span>
            </button>
            ${corriendo && !esDescanso ? `<button type="button" data-on-click="${accion('toggleThoughtDrain')}" class="min-h-[48px] px-4 rounded-full theme-card-subtle border theme-border text-xs font-semibold">💡 Soltar algo</button>` : ''}
          </div>

          <!-- Soltar una distracción sin salir del foco -->
          <div id="thought-drain-panel" class="hidden w-full mt-3 flex-col theme-card border theme-border rounded-2xl p-3 space-y-2 shadow-xl">
            <div class="flex items-center justify-between">
              <label for="zen-thought-input" class="text-xs font-semibold theme-text-muted">Suéltalo y vuelve: queda en el Pensadero</label>
              <button type="button" data-on-click="${accion('toggleThoughtDrain')}" class="min-h-[32px] px-2 theme-text-muted text-xs" aria-label="Cerrar">✕</button>
            </div>
            <div class="flex gap-1.5">
              <input type="text" id="zen-thought-input" maxlength="500" placeholder="Ej: Responder correo a las 4..."
                data-on-enter="${accion('saveIntrusiveThought')}"
                class="flex-1 min-h-[44px] px-3 rounded-xl bg-transparent border theme-border text-sm focus:outline-none focus:border-cyan-500" />
              <button type="button" data-on-click="${accion('saveIntrusiveThought')}" class="min-h-[44px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs">
                Soltar
              </button>
            </div>
          </div>
        </section>

        <!-- 3. LISTO: el paso o la tarea -->
        <section class="flex flex-col space-y-2 pt-1">
          <button type="button" data-on-click="${accion('pulsarListoAhora', activeProject.id, activeTask.id)}"
            class="w-full min-h-[48px] flex items-center justify-center gap-2 px-4 rounded-2xl font-display font-bold text-sm active:scale-95 transition ${corriendo ? 'bg-emerald-600 hover:bg-emerald-500 text-white shadow-md' : 'border border-emerald-500/50 text-emerald-300 hover:bg-emerald-500/10'}">
            <span aria-hidden="true">✓</span>
            <span>${activeTask.id !== 'task-temp' && PasosCore.siguiente(activeTask.steps) ? 'Listo este paso' : 'Listo'}</span>
          </button>
        </section>

        <details ${this.panelAbierto('ahora-mas') ? 'open' : ''} class="w-full">
          <summary data-on-click='["recordarPanel","ahora-mas"]' class="min-h-[44px] flex items-center justify-center text-xs theme-text-muted cursor-pointer list-none">⚙︎ Ajustar <span aria-hidden="true">&nbsp;▾</span></summary>
          <div class="space-y-4 pt-2">
            <div class="space-y-2">
              <p class="text-xs font-semibold theme-text-muted text-center">Duración del bloque</p>
              <div class="flex flex-wrap items-center justify-center gap-2" role="group" aria-label="Duración del bloque">
                ${[5, 15, 25, 45].map(duracionBtn).join('')}
                <button type="button" data-on-click="${accion('addTimerMinutes', 5)}" class="min-h-[40px] px-3.5 rounded-full theme-card-subtle border theme-border text-xs font-semibold" aria-label="Añadir 5 minutos al bloque">+5 min</button>
                <button type="button" data-on-click="${accion('resetTimer')}" class="min-h-[40px] px-3.5 rounded-full theme-card-subtle border theme-border text-xs font-semibold" aria-label="Reiniciar temporizador">🔄 Reiniciar</button>
              </div>
            </div>

            <!-- Ruido marrón (calma sensorial) -->
            <section class="theme-card border theme-border rounded-2xl p-3.5 flex flex-col space-y-2.5">
              <div class="flex items-center gap-3 min-w-0">
                <button type="button" data-on-click="${accion('toggleBrownNoise')}" aria-pressed="${!!this.isNoisePlaying}" class="w-11 h-11 rounded-xl ${this.isNoisePlaying ? 'bg-emerald-500 text-slate-950' : 'theme-card-subtle border theme-border'} flex items-center justify-center shrink-0 active:scale-90 transition" aria-label="${this.isNoisePlaying ? 'Parar el ruido marrón' : 'Poner ruido marrón'}">
                  <span aria-hidden="true">${this.isNoisePlaying ? '🔊' : '🔈'}</span>
                </button>
                <div>
                  <span class="font-display font-bold text-sm block">Ruido marrón</span>
                  <span class="text-xs theme-text-muted block">Tapa el ruido de fondo y el parloteo mental</span>
                </div>
              </div>
              <label class="flex items-center gap-3 pt-0.5 text-xs theme-text-muted">
                <span>Volumen</span>
                <input type="range" min="0" max="1" step="0.02" value="${volumen}" id="zen-volume-slider" data-on-input="${accion('setNoiseVolume', '$value')}"
                  class="w-full h-1.5 rounded-full accent-emerald-500 cursor-pointer" />
              </label>
            </section>

            <button type="button" data-on-click='["abrirDiaDificil"]' class="w-full min-h-[44px] rounded-xl border theme-border text-xs font-semibold theme-text-muted">🫧 Hoy no puedo</button>

            <!-- Acompañamiento y rutinas (js/app/features/acompanamiento.js) -->
            ${this.renderRutinasBar()}
          </div>
        </details>

      </div>
    `;
  },


  renderViewZen(container) {
    this.renderViewAhora(container);
  },

  // Con el temporizador en marcha, lo que manda es endAt: si no se mueve, el siguiente tic deshace el cambio
  addTimerMinutes(min) {
    this.timer.secondsLeft += min * 60;
    if (this.timer.isRunning && this.timer.endAt) this.timer.endAt += min * 60000;
    this.guardarTemporizador();
    this.updateTimerDisplay();
  },

  updateZenViewProgress() {
    const m = Math.floor(this.timer.secondsLeft / 60).toString().padStart(2, '0');
    const s = (this.timer.secondsLeft % 60).toString().padStart(2, '0');
    const disp = document.getElementById('zen-view-timer-display');
    if (disp) disp.textContent = `${m}:${s}`;
    const ring = document.getElementById('zen-view-timer-ring');
    if (ring) {
      const totalSecs = Math.max((this.timer.durationMinutes || 25) * 60, this.timer.secondsLeft);
      const progressFrac = Math.max(0, Math.min(1, this.timer.secondsLeft / totalSecs));
      const ringCircumference = 540.35;
      ring.style.strokeDashoffset = (ringCircumference * (1 - progressFrac)).toString();
    }
  },

  toggleThoughtDrain() {
    const p = document.getElementById('thought-drain-panel');
    if (p) {
      p.classList.toggle('hidden');
      p.classList.toggle('flex');
      if (!p.classList.contains('hidden')) {
        const inp = document.getElementById('zen-thought-input');
        if (inp) inp.focus();
      }
    }
  },

  saveIntrusiveThought() {
    const inp = document.getElementById('zen-thought-input');
    if (!inp || !inp.value.trim()) return;
    const text = inp.value.trim();
    inp.value = '';
    this.toggleThoughtDrain();

    const newItem = {
      id: this.uid(),
      content: text,
      category: 'humo_blanco',
      createdAt: new Date().toISOString(),
      isPinned: false
    };
    if (!this.state.pensadero) this.state.pensadero = [];
    this.state.pensadero.unshift(newItem);
    this.saveState();

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_blanco');
      this.shaderEngine.pulseShockwave();
    }

    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/pensadero`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        // Con el id local: sin él el servidor creaba otro y el sync subía el local, así que quedaban dos copias
        // y al borrar una en un dispositivo la otra «reaparecía» en todos
        body: JSON.stringify({ id: newItem.id, content: text, category: 'humo_blanco' })
      }).catch(() => {});
    }

    if ('vibrate' in navigator && this.state?.settings?.vibration) {
      try { navigator.vibrate([20, 30]); } catch(e) {}
    }
    this.showToast("✓ Apuntado. Vuelve a lo tuyo.");
  },

  // El volumen se recuerda mientras la app está abierta; el nodo de ganancia lo crea playBrownNoise (js/app.js)
  setNoiseVolume(val) {
    const v = Math.max(0, Math.min(1, parseFloat(val)));
    if (!Number.isFinite(v)) return;
    this.noiseVolume = v;
    if (this.audioCtx && this.brownGainNode) {
      this.brownGainNode.gain.setValueAtTime(v * 0.12, this.audioCtx.currentTime);
    }
  },

  completeSprintAndRegisterVictory(projectId, taskId, taskTitle) {
    this.stopBrownNoise();
    let decodedTitle = String(taskTitle || 'Tarea completada');
    try { decodedTitle = decodeURIComponent(decodedTitle); } catch (e) { /* título con «%» suelto */ }

    // Una sola «Hecha» para toda la app (js/app/views/hacer.js): doneAt, estimación, repetir y Deshacer.
    // Ya no abre el cierre del proyecto tras cada tarea: el cierre queda para «⏸️ Pausar».
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (t && t.column !== 'victorias') {
      this.marcarHecha(projectId, taskId);
      return;
    }
    // Sonido, vibración y confeti respetan los ajustes y el modo calma (js/app/features/temporizador.js)
    this.triggerDopamineReward();
    this.showToast(`🎉 Hecho: «${decodedTitle}»`);
  },

  // «Listo» en Ahora. Con micro-pasos pendientes marca el siguiente; sin ellos pregunta si la tarea
  // está terminada o solo hubo avance. Siempre para el temporizador y guarda los minutos de foco.
  pulsarListoAhora(projectId, taskId) {
    this.cerrarBloqueDeFoco();
    const found = taskId && taskId !== 'task-temp' ? this._tareaPorId(projectId, taskId) : null;
    if (!found) {
      this.ahoraTareaElegida = null;
      this.completeSprintAndRegisterVictory(projectId, taskId, '');
      return;
    }
    const sig = PasosCore.siguiente(found.task.steps);
    if (sig) {
      this.toggleTaskStep(projectId, taskId, sig.id); // js/app/features/pasos.js: aviso y, si era el último, «Marcar victoria»
      return;
    }
    this.abrirComoHaIdoAhora(projectId, taskId);
  },

  // Hoja «¿Cómo ha ido?»: también se abre al marcar el último paso en Ahora (antes, un aviso que se iba solo)
  abrirComoHaIdoAhora(projectId, taskId) {
    const found = this._tareaPorId(projectId, taskId);
    if (!found) return;
    this.abrirHoja('listo-ahora', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">¿Cómo ha ido?</h2>
        <p class="text-sm theme-text-muted mt-1 truncate">${found.task.title}</p>
      </div>
      <div class="px-5 py-4 space-y-2">
        <button type="button" data-on-click="${accion('terminarTareaAhora', projectId, taskId)}" class="w-full min-h-[52px] px-4 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold text-left">✓ Terminada</button>
        <button type="button" data-on-click="${accion('soloAvanceAhora', projectId, taskId)}" class="w-full min-h-[52px] px-4 rounded-xl theme-card-subtle border theme-border text-sm font-semibold text-left">🚶 Solo avancé: sigue en mis tareas</button>
      </div>
      <div class="px-5 pb-5 flex justify-end">
        <button type="button" data-on-click="${accion('cerrarHoja', 'listo-ahora')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Cancelar</button>
      </div>`, '¿Terminada o solo avance?');
  },

  terminarTareaAhora(projectId, taskId) {
    this.cerrarHoja('listo-ahora');
    const found = this._tareaPorId(projectId, taskId);
    this.ahoraOffset = 0;
    this.completeSprintAndRegisterVictory(projectId, taskId, this.uriArg(found ? found.task.title : ''));
  },

  // El avance cuenta: la tarea se queda donde estaba y el Checkout apunta dónde te quedaste
  soloAvanceAhora(projectId, taskId) {
    this.cerrarHoja('listo-ahora');
    const found = this._tareaPorId(projectId, taskId);
    if (!found) return;
    found.task.updatedAt = found.project.updatedAt = new Date().toISOString();
    this.saveState();
    this.render();
    this.showToast('🚶 Avance guardado. La tarea sigue en tus tareas.');
    setTimeout(() => this.openCheckout(projectId), 400);
  },

  // «Recordar dónde me quedé»: lo último que se logró y lo que se dejó anotado, sin salir de Ahora
  renderDondeQuede(project) {
    if (!project || this._ahoraRecordar !== project.id) return '';
    const ultimo = (project.logs || [])[0];
    const logro = ultimo && ultimo.achievement ? String(ultimo.achievement) : '';
    const nota = project.nextAction ? String(project.nextAction) : '';
    if (!logro && !nota) return String(html`<p class="text-xs theme-text-muted mt-2">🌱 Aún no hay nada anotado aquí. Empieza por este paso.</p>`);
    return String(html`
      <div class="mt-2 px-3 py-2 rounded-xl theme-card-subtle border theme-border text-xs text-left space-y-1 max-w-md">
        ${logro ? html`<p>🌱 <strong>Lo último que lograste:</strong> ${logro}</p>` : ''}
        ${nota ? html`<p>🧵 <strong>Dejaste anotado:</strong> ${nota}</p>` : ''}
      </div>`);
  },

  // Una línea en positivo bajo la tarea: lo hecho hoy. Si aún no hay nada, no se pinta.
  renderHechoHoy() {
    const h = this.hechoDeHoy();
    const partes = [
      h.hechas.length ? `${h.hechas.length} ${h.hechas.length === 1 ? 'tarea' : 'tareas'}` : '',
      h.minutos ? `${h.minutos} min de foco` : ''
    ].filter(Boolean);
    if (!partes.length) return '';
    return String(html`<p class="text-xs text-emerald-300">🌱 Hoy: ${partes.join(' · ')}</p>`);
  },

  // ==========================================
  // VISTA 1: HOY & FOCO (DÓNDE ME QUEDÉ)
  // ==========================================
  renderViewHoy(container) {
    const allProjects = (this.state.projects || []).filter(p => !p.inBaul);
    const enEjecucionProjects = allProjects.filter(p => p.status === 'en_ejecucion');
    const activeProjects = allProjects.filter(p => p.status === 'activo');

    // Una sola energía en toda la app: la que se elige en «Ahora» (getEnergyToday)
    const energiaHoy = this.getEnergyToday();
    const energiaBtn = (key, label) => `<button type="button" data-on-click="${accion('setEnergyToday', key)}" aria-pressed="${energiaHoy === key}"
      class="px-2.5 py-1 rounded-xl text-xs font-semibold transition ${energiaHoy === key ? 'bg-cyan-500/20 text-cyan-200 font-bold' : 'theme-text-muted hover:brightness-125'}">${label}</button>`;
    const filterFn = p => {
      if (energiaHoy === 'baja') return p.energy === 'baja' || p.nextActionType === 'hacer';
      if (this.activeFilterEnergy === 'all') return true;
      if (this.activeFilterEnergy === 'baja') return p.energy === 'baja';
      if (this.activeFilterEnergy === 'media') return p.energy === 'media';
      if (this.activeFilterEnergy === 'alta') return p.energy === 'alta';
      return true;
    };

    const filteredEjecucion = enEjecucionProjects.filter(filterFn);
    const filteredActivos = activeProjects.filter(filterFn);

    // La misma propuesta que Ahora: una sola respuesta a «¿por dónde empiezo?»
    const sugerencia = this.propuestaAhora(allProjects);
    const heroProject = sugerencia && sugerencia.project;
    const heroTask = sugerencia && sugerencia.task;

    // Lo hecho esta semana (últimos 7 días). Solo se cuenta lo hecho: nada de huecos ni rachas que romper.
    const avancesSemana = this.getMonthlyHeatmapHistory(7).reduce((sum, d) => sum + d.count, 0);
    const focoSemana = this.getFocusMinutes(7);

    container.innerHTML = `
      ${this.renderProyectosModo('hoy')}
      <!-- Header saludo y Medidor de Batería Mental -->
      <div class="mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div>
          <div class="flex items-center gap-2">
            <span class="text-xs font-mono font-bold uppercase text-emerald-400 tracking-wider">¿Dónde me quedé hoy?</span>
            <span class="w-1.5 h-1.5 rounded-full bg-emerald-400"></span>
            <span class="text-xs theme-text-muted font-medium">${new Date().toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'short' })}</span>
          </div>
          <h1 class="text-2xl sm:text-3xl font-display font-extrabold mt-0.5">
            ${enEjecucionProjects.length} en ejecución • ${activeProjects.length} en radar
          </h1>
        </div>

        <!-- Energía de hoy: la misma que en «Ahora» -->
        <div class="flex items-center gap-1.5 theme-card-subtle p-1.5 rounded-2xl border theme-border self-start lg:self-auto overflow-x-auto max-w-full" role="group" aria-label="Tu energía hoy">
          <span class="text-[11px] font-bold theme-text-muted px-2">Energía hoy:</span>
          ${energiaBtn('baja', '🪫 Baja')}${energiaBtn('media', '🔋 Media')}${energiaBtn('alta', '⚡ Alta')}<button type="button" data-on-click='["abrirNoSeEnergia"]' class="px-2.5 py-1 rounded-xl text-xs font-semibold theme-text-muted hover:brightness-125">🤷 No sé</button>
        </div>
      </div>

      ${energiaHoy === 'baja' ? `
        <div class="mb-6 p-4 rounded-2xl bg-amber-500/10 border border-amber-500/30 flex items-center justify-between gap-3 text-xs text-amber-300">
          <div class="flex items-center gap-2.5">
            <span class="text-xl" aria-hidden="true">🪫</span>
            <div>Con energía baja solo ves proyectos ligeros. Una micro-acción de 5 minutos ya cuenta.</div>
          </div>
          <button data-on-click="${accion('navigate', 'soltar')}" class="px-3 py-1.5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0">
            Soltar ideas →
          </button>
        </div>
      ` : ''}

      <!-- Lo hecho esta semana, en positivo -->
      ${avancesSemana || focoSemana ? `
        <div class="mb-6 p-4 rounded-2xl theme-card border theme-border flex items-center gap-3">
          <div class="w-10 h-10 rounded-2xl bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-xl shrink-0" aria-hidden="true">🌱</div>
          <p class="text-sm"><strong>Esta semana:</strong> ${[
            avancesSemana ? `${avancesSemana} ${avancesSemana === 1 ? 'avance' : 'avances'}` : '',
            focoSemana ? `${focoSemana} min de foco` : ''
          ].filter(Boolean).join(' · ')}</p>
        </div>
      ` : ''}

      ${this.renderDueTodayCard()}
      ${this.renderStalledProjectsCard()}
      <div class="mb-5">${this.renderQuickReviewPrompt()}</div>

      <!-- HERO CARD: Sugerencia del Día (Elimina la decisión de inicio) -->
      ${heroProject ? `
        <div class="relative overflow-hidden mb-8 p-6 rounded-3xl theme-card border theme-border shadow-xl">
          <div class="absolute -right-8 -top-8 w-40 h-40 bg-emerald-500/10 rounded-full blur-3xl pointer-events-none"></div>

          <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div class="flex items-center gap-2">
              <span class="text-xs font-mono font-bold uppercase tracking-wider text-emerald-400 bg-emerald-500/20 px-2.5 py-0.5 rounded-full border border-emerald-500/30">
                Sugerencia del día
              </span>
              <span class="text-xs theme-text-muted">La misma que en Ahora</span>
            </div>
            <div class="flex items-center gap-2 text-xs font-mono theme-text-muted">
              <span>${this.getFreshness(heroProject).label}</span>
            </div>
          </div>

          <div class="flex items-start gap-4 mb-4">
            <span class="text-3xl p-2.5 rounded-2xl theme-card-subtle border theme-border">${this.escapeHtml(heroProject.emoji || '🎯')}</span>
            <div class="flex-1">
              <h2 class="text-xl sm:text-2xl font-display font-extrabold tracking-tight">${this.escapeHtml(heroProject.name)}</h2>
              ${heroProject.objective ? `<p class="text-xs theme-text-muted mt-0.5">${this.escapeHtml(heroProject.objective)}</p>` : ''}
            </div>
          </div>

          <!-- Próximo paso destacado -->
          <div class="p-4 rounded-2xl theme-card-subtle border theme-border mb-5">
            <div class="flex items-center justify-between gap-2 mb-1.5">
              <span class="text-[11px] font-mono uppercase tracking-wider font-bold text-emerald-400 flex items-center gap-1.5">
                <span>🎯</span> Próxima micro-acción
              </span>
              <div class="flex items-center gap-1.5">
                <span class="text-[10px] uppercase font-mono px-2 py-0.5 rounded-full theme-card border theme-border">
                  ${this.escapeHtml(heroProject.nextActionType || 'hacer')}
                </span>
              </div>
            </div>
            <p class="text-base sm:text-lg font-semibold leading-relaxed">${this.escapeHtml(heroTask.title)}</p>

            ${heroProject.logs && heroProject.logs.length > 0 ? `
              <div class="mt-2.5 pt-2.5 border-t theme-border text-xs theme-text-muted flex items-center gap-2">
                <span class="text-emerald-400 font-bold">Último logro:</span>
                <span class="truncate">${this.escapeHtml(heroProject.logs[0].achievement)}</span>
              </div>
            ` : ''}
          </div>

          <!-- Botones de Acción Inmediata -->
          <div class="flex flex-wrap items-center gap-2.5">
            <button data-on-click="${accion('empezarSugerencia', heroProject.id, heroTask.id)}" class="px-5 py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-bold text-xs flex items-center gap-2 shadow-lg shadow-emerald-500/25 active:scale-95 transition">
              <span aria-hidden="true">▶</span> ${this.timer.isRunning ? 'Seguir en Ahora' : this.timer.focusedMs > 0 ? 'Continuar en Ahora' : `Empezar · ${this.minutosDelBloque(heroTask)} min`}
            </button>
            <button data-on-click="${accion('openCheckout', heroProject.id)}" class="px-4 py-2.5 rounded-xl theme-card-subtle border theme-border font-semibold text-xs hover:brightness-110 active:scale-95 transition">
              Registrar avance
            </button>
            <button data-on-click="${accion('openKanbanProject', heroProject.id)}" class="px-4 py-2.5 rounded-xl theme-card-subtle border theme-border theme-text-muted font-semibold text-xs hover:brightness-110 active:scale-95 transition">
              📋 Ver tablero
            </button>
            ${sugerencia.candidates.length > 1 && !this.timer.isRunning ? `<button data-on-click="${accion('nextAhoraCandidate')}" class="ml-auto min-h-[40px] px-3 rounded-xl theme-text-muted hover:brightness-125 text-xs underline">↻ Otra</button>` : ''}
          </div>
        </div>
      ` : ''}

      <!-- SECCIÓN 1: PROYECTOS EN EJECUCIÓN (MÁX 3 - FOCO INMEDIATO) -->
      <div class="mb-8">
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full bg-rose-500 shadow-[0_0_8px_rgba(244,63,94,0.8)] animate-pulse"></span>
            <h3 class="text-sm font-display font-bold uppercase tracking-wider text-rose-300">
              🔥 En Ejecución (Foco Inmediato — ${enEjecucionProjects.length} de 3 Máx.)
            </h3>
          </div>
          <button data-on-click="${accion('openProjectModal')}" class="text-xs font-semibold text-brand-500 hover:underline flex items-center gap-1">
            <span>+</span> Nuevo Proyecto
          </button>
        </div>

        ${filteredEjecucion.length === 0 ? `
          <div class="p-8 text-center theme-card rounded-2xl border border-dashed border-rose-500/30 bg-rose-950/10 space-y-2">
            <div class="text-3xl">🔥</div>
            <h4 class="text-sm font-bold text-white">Sin proyectos en Ejecución Inmediata</h4>
            <p class="text-xs theme-text-muted max-w-sm mx-auto">Nexus protege tu cerebro limitando la ejecución a 3 proyectos a la vez. Pulsa "🔥 Ejecutar" en cualquiera de tus proyectos activos en radar para enfocarlo aquí.</p>
          </div>
        ` : `
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${filteredEjecucion.map(p => this.renderProjectCard(p)).join('')}
          </div>
        `}
      </div>

      <!-- SECCIÓN 2: PROYECTOS ACTIVOS (EN RADAR - ILIMITADOS) -->
      <div class="mb-8">
        <div class="flex items-center justify-between mb-3">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full bg-cyan-400 shadow-[0_0_8px_rgba(6,182,212,0.8)]"></span>
            <h3 class="text-sm font-display font-bold uppercase tracking-wider text-cyan-300">
              ⚡ Proyectos Activos (En Radar — ${activeProjects.length})
            </h3>
          </div>
        </div>

        ${filteredActivos.length === 0 ? `
          <div class="p-8 text-center theme-card rounded-2xl border border-dashed theme-border space-y-2">
            <p class="text-xs theme-text-muted">No tienes proyectos adicionales en radar activo. Crea uno nuevo o despierta proyectos desde el Radar.</p>
            <button data-on-click="${accion('openProjectModal')}" class="px-4 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold text-xs shadow-md shadow-brand-500/20 active:scale-95 transition">
              + Crear Proyecto
            </button>
          </div>
        ` : `
          <div class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            ${filteredActivos.map(p => this.renderProjectCard(p)).join('')}
          </div>
        `}
      </div>

      <!-- Módulo de Vínculos & CRM Personal (Humo Púrpura 🟣 - Stitch Screen 4) -->
      <div class="mt-8 space-y-3">
        <div class="flex items-center justify-between">
          <div class="flex items-center gap-2">
            <span class="w-2.5 h-2.5 rounded-full bg-purple-400 shadow-[0_0_8px_rgba(208,188,255,0.8)]"></span>
            <h3 class="font-display font-bold text-base sm:text-lg text-white">Vínculos & CRM Personal</h3>
          </div>
          <span class="font-mono text-[10px] text-purple-300 font-bold uppercase tracking-wider px-2.5 py-0.5 rounded-full bg-purple-500/15 border border-purple-500/30">Humo Púrpura 🟣</span>
        </div>

        ${this.renderCrmPersonalSection()}
      </div>
    `;
  },

  renderCrmPersonalSection() {
    const crmItems = (this.state.pensadero || []).filter(item => item.category === 'humo_purpura');
    if (crmItems.length === 0) {
      return `
        <div class="p-5 rounded-3xl bg-slate-900/60 border border-purple-500/20 text-center space-y-2">
          <p class="text-xs text-slate-300">
            Tus relaciones y personas clave protegidas contra la amnesia del TDAH.
          </p>
          <p class="text-[11px] text-slate-500">
            Dicta al Orbe o añade una nota: <em>"Hablar con Elena para coordinar feedback"</em>.
          </p>
          <button data-on-click="${accion('quickAddCrmContact')}" class="px-3.5 py-1.5 rounded-xl bg-purple-600/30 hover:bg-purple-600/50 text-purple-300 border border-purple-500/30 font-semibold text-xs transition">
            + Añadir Contacto o Nota de Vínculo
          </button>
        </div>
      `;
    }

    return `
      <div class="grid grid-cols-1 md:grid-cols-2 gap-3">
        ${crmItems.map(item => `
          <div class="p-4 rounded-3xl bg-slate-900/90 border border-purple-500/30 shadow-md relative overflow-hidden flex flex-col justify-between">
            <div class="flex items-start gap-3">
              <div class="w-10 h-10 rounded-2xl bg-purple-500/20 text-purple-300 flex items-center justify-center font-bold text-base shrink-0">
                🟣
              </div>
              <div class="flex-1 min-w-0">
                <p class="text-xs font-semibold text-white leading-snug break-words">${this.escapeHtml(item.content)}</p>
                <span class="text-[10px] font-mono text-purple-400 mt-1 block">${new Date(item.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</span>
              </div>
            </div>
            <div class="mt-3 pt-2 border-t border-slate-800 flex items-center justify-end gap-2">
              <button data-on-click="${accion('openDispatchThoughtModal', item.id)}" class="px-2.5 py-1 rounded-xl bg-cyan-500/15 text-cyan-300 hover:bg-cyan-500/25 text-xs font-semibold transition" title="Mandar a Proyecto" aria-label="Mandar a Proyecto">
                🚀 Proyecto
              </button>
              <button data-on-click="${accion('deletePensaderoItemWithUndo', item.id)}" class="px-2 py-1 rounded-xl bg-slate-800 text-slate-400 hover:text-rose-400 text-xs transition" title="Archivar" aria-label="Archivar">
                ✕
              </button>
            </div>
          </div>
        `).join('')}
      </div>
    `;
  },

  async quickAddCrmContact() {
    const text = await this.pedirTexto({ titulo: 'Nuevo contacto', mensaje: 'Nombre o una nota de la persona o relación.', aceptar: 'Añadir' });
    if (!text || !text.trim()) return;
    const newItem = {
      id: this.uid(),
      content: text.trim(),
      category: 'humo_purpura',
      createdAt: new Date().toISOString(),
      isPinned: false
    };
    if (!this.state.pensadero) this.state.pensadero = [];
    this.state.pensadero.unshift(newItem);
    this.saveState();
    this.render();
  },

  getStreakHistory() {
    const days = [];
    const labels = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];

    let allLogs = [];
    (this.state.projects || []).forEach(p => {
      (p.logs || []).forEach(l => allLogs.push(new Date(l.date)));
    });

    for (let i = 6; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);

      const count = allLogs.filter(logDate => logDate.toISOString().slice(0, 10) === dateStr).length;
      days.push({
        dateStr: dateStr,
        label: labels[d.getDay()],
        count: count,
        hasActivity: count > 0
      });
    }
    return days;
  },

  getMonthlyHeatmapHistory(daysCount = 28) {
    const days = [];
    const labels = ['Dom', 'Lun', 'Mar', 'Mié', 'Jue', 'Vie', 'Sáb'];
    let allLogs = [];
    (this.state.projects || []).forEach(p => {
      (p.logs || []).forEach(l => {
        if (l.date) allLogs.push(new Date(l.date).toISOString().slice(0, 10));
      });
    });

    for (let i = daysCount - 1; i >= 0; i--) {
      const d = new Date();
      d.setDate(d.getDate() - i);
      const dateStr = d.toISOString().slice(0, 10);
      const count = allLogs.filter(logDate => logDate === dateStr).length;
      days.push({
        dateStr: dateStr,
        dayName: labels[d.getDay()],
        count: count,
        hasActivity: count > 0
      });
    }
    return days;
  },

  renderProjectCard(project) {
    const fresh = this.getFreshness(project);
    const latestLog = (project.logs && project.logs.length > 0) ? project.logs[0] : null;
    const d = this.daysSince(project.lastActivity);
    const healthPct = Math.max(15, Math.min(100, Math.round(100 - (d * 12))));

    return `
      <div class="p-4 sm:p-5 rounded-3xl bg-slate-900/90 border border-slate-800 shadow-md hover:shadow-xl transition-all flex flex-col justify-between relative overflow-hidden backdrop-blur-md"
           style="border-left: 5px solid ${this.colorSeguro(project.color, '#4cd7f6')};">
        <div>
          <div class="flex items-start justify-between gap-2 mb-2.5">
            <div class="flex items-center gap-2.5 min-w-0">
              <span class="text-2xl shrink-0">${this.escapeHtml(project.emoji || '🎯')}</span>
              <div class="min-w-0">
                <h4 class="font-display font-bold text-base sm:text-lg leading-tight text-white truncate">${this.escapeHtml(project.name)}</h4>
                <div class="flex items-center gap-1.5 mt-0.5 flex-wrap">
                  <span class="text-[10px] font-mono px-2 py-0.2 rounded-full border ${fresh.badge} inline-block">
                    ${fresh.label}
                  </span>
                  ${project.status === 'en_ejecucion' ? `
                    <span class="text-[10px] font-mono px-2 py-0.2 rounded-full bg-rose-500/20 text-rose-300 border border-rose-500/40 font-bold inline-block">
                      🔥 En Ejecución
                    </span>
                  ` : `
                    <span class="text-[10px] font-mono px-2 py-0.2 rounded-full bg-cyan-500/20 text-cyan-300 border border-cyan-500/30 inline-block">
                      ⚡ Radar
                    </span>
                  `}
                </div>
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              ${project.status === 'activo' ? `
                <button data-on-click="${accion('promoteToEjecucion', project.id)}" class="px-2 py-0.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 text-[10px] font-bold border border-rose-500/30 transition" title="Promover a Ejecución Inmediata (Foco)" aria-label="Promover a Ejecución Inmediata (Foco)">
                  🔥 Ejecutar
                </button>
              ` : (project.status === 'en_ejecucion' ? `
                <button data-on-click="${accion('demoteToActivo', project.id)}" class="px-2 py-0.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-cyan-300 text-[10px] font-semibold border border-slate-700 transition" title="Pasar a Radar Activo" aria-label="Pasar a Radar Activo">
                  ⚡ A Radar
                </button>
              ` : '')}
              <button data-on-click="${accion('openProjectModal', project.id)}" class="px-2 py-0.5 rounded-lg theme-card-subtle border theme-border text-[11px] font-semibold hover:brightness-110 transition shrink-0" title="Editar nombre, descripción, color y estado" aria-label="Editar nombre, descripción, color y estado">
                ✏️ Editar
              </button>
            </div>
          </div>
          ${project.description ? `<p class="text-xs text-slate-400 mb-1 line-clamp-2 whitespace-pre-line">${this.escapeHtml(project.description)}</p>` : ''}

          <!-- Medidor de Frescura / Salud (Stitch Screen 4) -->
          <div class="my-2.5">
            <div class="flex items-center justify-between text-[11px] font-mono mb-1 text-slate-400">
              <span>Frescura: <strong class="text-white">${healthPct}% Salud</strong></span>
              <span class="text-cyan-400 font-semibold">${d === 0 ? 'Tocado hoy 🔥' : (d <= 3 ? 'Listo para Ejecución' : 'Enfriándose')}</span>
            </div>
            <div class="w-full bg-slate-800/80 h-1.5 rounded-full overflow-hidden">
              <div class="h-full rounded-full transition-all duration-500" style="width: ${healthPct}%; background: ${this.colorSeguro(project.color, '#4cd7f6')};"></div>
            </div>
          </div>

          <!-- Próximo paso fijado (Stitch Style) -->
          <div class="my-2.5 p-2.5 rounded-2xl bg-cyan-500/10 border border-cyan-500/20 flex items-start gap-2">
            <span class="text-cyan-400 text-sm shrink-0 mt-0.5">🚩</span>
            <div class="flex flex-col min-w-0">
              <div class="flex items-center justify-between gap-2">
                <span class="text-[10px] font-mono text-cyan-300 uppercase tracking-wider font-semibold">Próximo paso:</span>
                <span class="text-[9px] uppercase font-mono px-1.5 py-0.2 rounded bg-slate-950 text-slate-400 border border-slate-800">${this.escapeHtml(project.nextActionType || 'hacer')}</span>
              </div>
              <p class="text-xs font-bold text-white mt-0.5 leading-snug">
                ${project.nextAction ? this.escapeHtml(project.nextAction) : '<span class="italic text-slate-500">No definido aún</span>'}
              </p>
            </div>
          </div>

          ${latestLog ? `
            <p class="text-[11px] text-slate-400 mb-2 line-clamp-1">
              <strong>Último avance:</strong> ${this.escapeHtml(latestLog.achievement)}
            </p>
          ` : ''}

          ${project.originThoughtContent ? `
            <div class="mb-2 text-[10px] text-amber-300/90 bg-amber-500/10 border border-amber-500/20 px-2.5 py-1 rounded-xl flex items-center gap-1.5 truncate" title="Pensamiento original en El Pensadero: ${this.escapeHtml(project.originThoughtContent)}">
              <span>🔮</span>
              <span class="truncate italic font-mono">"${this.escapeHtml(project.originThoughtContent)}"</span>
            </div>
          ` : ''}
        </div>

        <!-- Botones de Acción Táctiles (Stitch Mobile) -->
        <div class="pt-3 border-t border-slate-800/80 flex items-center justify-between gap-1.5 flex-wrap">
          <button data-on-click="${accion('openCheckout', project.id)}" class="flex-1 py-2 px-3 rounded-xl bg-gradient-to-r from-emerald-500 to-teal-400 hover:from-emerald-400 hover:to-teal-300 text-slate-950 font-display font-extrabold text-xs shadow-md shadow-emerald-500/20 active:scale-95 transition text-center" title="Registrar avance" aria-label="Registrar avance">
            ▶ Avancé
          </button>
          <button data-on-click="${accion('abrirEnAhora', project.id)}" class="py-2 px-2.5 rounded-xl bg-cyan-500/15 text-cyan-300 border border-cyan-500/30 hover:bg-cyan-500/25 font-semibold text-xs transition" title="Abrir en Ahora" aria-label="Abrir en Ahora">
            🎯 Ahora
          </button>
          <button data-on-click="${accion('openOneThingMode', project.id)}" class="py-2 px-2 rounded-xl bg-purple-500/20 text-purple-300 border border-purple-500/30 hover:bg-purple-500/30 font-semibold text-xs transition" title="Modo Solo 1 Cosa (Filtro de Ruido)" aria-label="Modo Solo 1 Cosa (Filtro de Ruido)">
            👁️
          </button>
          <button data-on-click="${accion('openKanbanProject', project.id)}" class="py-2 px-2.5 rounded-xl bg-slate-800 text-slate-300 hover:text-white font-semibold text-xs border border-slate-700 transition" title="Ver Kanban" aria-label="Ver Kanban">
            📋
          </button>
          <button data-on-click="${accion('skipProjectWithoutGuilt', project.id)}" class="py-2 px-2 rounded-xl bg-slate-800/60 hover:bg-slate-700 text-slate-400 hover:text-white text-xs border border-slate-700/60 transition" title="Saltar sin culpa (+3 días)" aria-label="Saltar sin culpa (+3 días)">
            ⏭
          </button>
        </div>
      </div>
    `;
  },

  skipProjectWithoutGuilt(projectId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    p.lastActivity = new Date().toISOString();
    this.saveState();
    this.render();
    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/projects/${projectId}/skip`, { method: 'POST' }).catch(() => {});
    }
  },
});
