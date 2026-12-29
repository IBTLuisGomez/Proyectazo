'use strict';
// Temporizador de sprint, minutos de foco y recompensas (sonido, vibración).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // SPRINT FOCUS TIMER
  // ==========================================
  toggleTimerWidget() {
    const bar = document.getElementById('sprint-timer-bar');
    bar.classList.toggle('hidden');
  },

  // Cambiar la duración también vale con el temporizador en marcha: se reprograma el final (endAt).
  // Elegir una duración siempre es un bloque de foco, aunque viniera de un descanso.
  setTimerDuration(minutes) {
    const min = Math.max(1, Math.min(180, Number(minutes) || 25));
    this._duracionElegida = { taskId: this._ahoraTask ? this._ahoraTask.id : null };
    if (this.timer.modo === 'descanso') {
      this.timer.modo = 'foco';
      if (this.timer.isRunning) this.timer.segmentStart = Date.now();
    }
    this.timer.durationMinutes = min;
    this.timer.secondsLeft = min * 60;
    if (this.timer.isRunning) this.timer.endAt = Date.now() + min * 60000;
    this.guardarTemporizador();
    this.updateTimerDisplay();
    if (this.currentView === 'ahora' && !this.timer.isRunning) this.render();
  },

  // El bloque dura lo que la tarea: 5, 15 o, como mucho, 45 min (más largo, mejor en varios bloques)
  minutosDeTarea(tarea) {
    return Math.min(45, NexusAhora.EFFORT_MINUTES[tarea && tarea.effort] || 15);
  },

  // Lo que durará el bloque si se empieza ahora: lo que eligió la persona para esa tarea o el tiempo de la tarea
  minutosDelBloque(tarea) {
    const e = this._duracionElegida;
    return e && tarea && e.taskId === tarea.id ? this.timer.durationMinutes : this.minutosDeTarea(tarea);
  },

  // Antes de empezar, el reloj propone el tiempo de la tarea. No toca un bloque empezado, un descanso
  // ni la duración que la persona eligió para esa tarea.
  ajustarTiempoATarea(tarea) {
    const t = this.timer;
    if (t.isRunning || t.modo === 'descanso' || t.focusedMs > 0 || t.secondsLeft !== t.durationMinutes * 60) return;
    const id = tarea && tarea.id ? tarea.id : 'task-temp';
    if (this._duracionElegida) {
      if (!this._duracionElegida.taskId) this._duracionElegida.taskId = id;
      if (this._duracionElegida.taskId === id) return;
      this._duracionElegida = null;
    }
    const min = this.minutosDeTarea(tarea);
    if (t.durationMinutes === min) return;
    t.durationMinutes = min;
    t.secondsLeft = min * 60;
    this.updateTimerDisplay();
  },

  // Textos de los botones del temporizador fuera de «Ahora» (la barra de la cabecera)
  _rotularTemporizador(texto) {
    ['timer-toggle-btn', 'zen-view-toggle-label'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.textContent = texto;
    });
  },

  _arrancarIntervalo() {
    clearInterval(this.timer.intervalId);
    this.timer.intervalId = setInterval(() => {
      this.timer.secondsLeft = Math.max(0, Math.ceil((this.timer.endAt - Date.now()) / 1000));
      this.updateTimerDisplay();
      // Acompañamiento, aviso de hiperfoco y tiempo real por tarea; el descanso no cuenta como foco
      if (this.timer.modo !== 'descanso') this.focoTick();
      if (this.timer.secondsLeft <= 0) {
        clearInterval(this.timer.intervalId);
        this.timer.isRunning = false;
        this.accumulateFocusSegment();
        this.onTimerComplete();
      }
    }, 1000);
  },

  startPauseTimer() {
    if (this.timer.isRunning) {
      clearInterval(this.timer.intervalId);
      this.timer.isRunning = false;
      this.accumulateFocusSegment();
      this._rotularTemporizador('Continuar');
    } else {
      // El bloque nuevo se queda con su proyecto: así no cambia si luego abres otra pantalla o proyecto
      if (this.timer.modo !== 'descanso' && !(this.timer.focusedMs > 0)) this.timer.projectId = this.proyectoActualDeFoco();
      this.timer.isRunning = true;
      this.timer.endAt = Date.now() + this.timer.secondsLeft * 1000;
      this.timer.segmentStart = this.timer.modo === 'descanso' ? null : Date.now();
      this._rotularTemporizador('Pausar');
      this._arrancarIntervalo();
    }
    this.guardarTemporizador();
    // «Ahora» cambia de forma: antes de empezar, durante el foco
    if (this.currentView === 'ahora') this.render();
  },

  resetTimer() {
    clearInterval(this.timer.intervalId);
    if (this.timer.isRunning) this.accumulateFocusSegment();
    this.timer.isRunning = false;
    const partialMinutes = Math.floor((this.timer.focusedMs || 0) / 60000);
    if (partialMinutes >= 5) this.recordFocusSession(partialMinutes);
    this._volverAFoco();
    this._rotularTemporizador('Iniciar');
    this.guardarTemporizador();
    this.updateTimerDisplay();
    if (this.currentView === 'ahora') this.render();
  },

  // Deja el temporizador listo para un bloque de foco nuevo (sale del descanso si lo había)
  _volverAFoco() {
    if (this.timer.modo === 'descanso') this.timer.durationMinutes = this.timer.focoMinutes || 25;
    this.timer.modo = 'foco';
    this.timer.focusedMs = 0;
    this.timer.segmentStart = null;
    this.timer.secondsLeft = (this.timer.durationMinutes || 25) * 60;
  },

  // «Listo» en Ahora: para el reloj y guarda el foco que llevaba (desde un minuto)
  cerrarBloqueDeFoco() {
    clearInterval(this.timer.intervalId);
    if (this.timer.isRunning) this.accumulateFocusSegment();
    this.timer.isRunning = false;
    const minutos = this.timer.modo === 'descanso' ? 0 : Math.floor((this.timer.focusedMs || 0) / 60000);
    if (minutos >= 1) this.recordFocusSession(minutos);
    this._volverAFoco();
    this._rotularTemporizador('Iniciar');
    this.guardarTemporizador();
    this.updateTimerDisplay();
  },

  updateTimerDisplay() {
    const m = Math.floor(this.timer.secondsLeft / 60).toString().padStart(2, '0');
    const s = (this.timer.secondsLeft % 60).toString().padStart(2, '0');
    const timeStr = `${m}:${s}`;
    const headerEl = document.getElementById('header-timer-display');
    const barEl = document.getElementById('bar-timer-countdown');
    if (headerEl) headerEl.textContent = timeStr;
    if (barEl) barEl.textContent = timeStr;
    this.updateZenViewProgress();
  },

  onTimerComplete() {
    this.stopBrownNoise();
    if (this.timer.modo === 'descanso') {
      this._volverAFoco();
      this.guardarTemporizador();
      this.updateTimerDisplay();
      if (this.currentView === 'ahora') this.render();
      const msg = '☕ Descanso terminado. ¿Otro bloque?';
      this.sendSystemNotification('☕ Descanso terminado', { body: msg, tag: 'foco:bloque' }).catch(() => {});
      this.showToast(msg, () => this.startPauseTimer(), 'Empezar');
      return;
    }
    this.triggerDopamineReward();
    const minutes = Math.max(1, Math.round((this.timer.focusedMs || 0) / 60000));
    this.recordFocusSession(minutes);
    this._volverAFoco();
    this.guardarTemporizador();
    this.updateTimerDisplay();
    if (this.currentView === 'ahora') this.render();

    const msg = `🎉 Bloque completado: ${minutes} min de foco.`;
    // Notificación del sistema: avisa aunque la pestaña esté en segundo plano
    this.sendSystemNotification('⏱️ Bloque de foco completado', { body: msg, tag: 'foco:bloque' }).catch(() => {});
    this.abrirBloqueTerminado(msg);
  },

  // Al terminar un bloque: descansar, seguir o apuntar dónde te quedaste. Nada obliga.
  abrirBloqueTerminado(msg) {
    const projectId = this.getFocusProjectId();
    const boton = (act, texto, fuerte) => html`<button type="button" data-on-click="${act}"
      class="w-full min-h-[52px] px-4 rounded-xl text-sm font-semibold text-left ${fuerte ? 'bg-sky-600 hover:bg-sky-500 text-white' : 'theme-card-subtle border theme-border'}">${texto}</button>`;
    this.abrirHoja('bloque-terminado', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">${msg}</h2>
        <p class="text-xs theme-text-muted mt-1">Un descanso corto ayuda a que el siguiente bloque cueste menos.</p>
      </div>
      <div class="px-5 py-4 space-y-2">
        ${boton(accion('empezarDescanso', 5), '☕ Descanso de 5 min', true)}
        ${boton(accion('seguirOtroBloque'), '▶️ Otro bloque')}
        ${projectId ? boton(accion('cerrarBloqueConCheckout', projectId), '📝 Apuntar dónde me quedé') : ''}
      </div>
      <div class="px-5 pb-5 flex justify-end">
        <button type="button" data-on-click="${accion('cerrarHoja', 'bloque-terminado')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Ya está por ahora</button>
      </div>`, 'Bloque terminado');
  },

  empezarDescanso(minutos = 5) {
    this.cerrarHoja('bloque-terminado');
    if (this.timer.isRunning) return;
    this.timer.focoMinutes = this.timer.durationMinutes || 25;
    this.timer.modo = 'descanso';
    this.timer.durationMinutes = Math.max(1, Number(minutos) || 5);
    this.timer.secondsLeft = this.timer.durationMinutes * 60;
    this.startPauseTimer();
  },

  seguirOtroBloque() {
    this.cerrarHoja('bloque-terminado');
    if (!this.timer.isRunning) this.startPauseTimer();
  },

  cerrarBloqueConCheckout(projectId) {
    this.cerrarHoja('bloque-terminado');
    this.openCheckout(projectId);
  },

  // ---------------- El temporizador sobrevive a cerrar la app ----------------
  // Se guarda en este dispositivo en cada cambio de estado (no en cada tic).
  guardarTemporizador() {
    const t = this.timer;
    try {
      localStorage.setItem('nexus_temporizador', JSON.stringify({
        durationMinutes: t.durationMinutes, secondsLeft: t.secondsLeft, isRunning: !!t.isRunning, endAt: t.endAt || 0,
        segmentStart: t.segmentStart || 0, focusedMs: t.focusedMs || 0, modo: t.modo || 'foco', focoMinutes: t.focoMinutes || 0,
        projectId: t.projectId || null, at: Date.now()
      }));
    } catch (e) {}
    this.avisarFinDeBloque();
  },

  // El fin del bloque (o del descanso) también avisa con la app cerrada. En el navegador lo manda el servidor;
  // en la app de Android, el teléfono (calcularAvisosNativos). Pausar, «Listo» o cambiar la duración lo quita o lo mueve.
  finDeBloque(ahora = Date.now()) {
    const t = this.timer;
    if (!t || !t.isRunning || !(t.endAt > ahora)) return null;
    return t.modo === 'descanso'
      ? { taskId: 'foco:bloque', title: 'Descanso terminado', body: '¿Otro bloque? Si no, también está bien.', sendAt: t.endAt }
      : { taskId: 'foco:bloque', title: 'Bloque de foco terminado', body: 'Haz una pausa corta antes de seguir.', sendAt: t.endAt };
  },

  avisarFinDeBloque() {
    const aviso = this.finDeBloque();
    const firma = aviso ? `${aviso.sendAt}` : '';
    if (firma === (this._avisoBloque || '')) return;
    this._avisoBloque = firma;
    if (typeof this.avisosNativosDisponibles === 'function' && this.avisosNativosDisponibles()) {
      this.programarAvisosNativos(true);
      return;
    }
    if (!this.backendAvailable || localStorage.getItem('nexus_push_enabled') !== 'true') return;
    // De uno en uno y en orden: pausar justo después de empezar no puede llegar antes que el alta
    this._colaBloque = (this._colaBloque || Promise.resolve()).then(() => (aviso
      ? fetch(`${this.API_BASE}/push/reminders`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(aviso)
      })
      : fetch(`${this.API_BASE}/push/reminders/cancel`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskIds: ['foco:bloque'] })
      }))).catch(() => {});
  },

  // Al abrir la app: un bloque en marcha sigue donde iba; si terminó con la app cerrada, se guarda su foco.
  // Lo de hace más de 12 horas se descarta.
  restaurarTemporizador(ahora = Date.now()) {
    if (this._temporizadorRestaurado || this.timer.isRunning) return null;
    this._temporizadorRestaurado = true;
    let g = null;
    try { g = JSON.parse(localStorage.getItem('nexus_temporizador') || 'null'); } catch (e) { return null; }
    if (!g || typeof g !== 'object' || !(ahora - Number(g.at) < 12 * 3600000)) return null;
    const t = this.timer;
    t.durationMinutes = Math.max(1, Math.min(180, Number(g.durationMinutes) || 25));
    t.modo = g.modo === 'descanso' ? 'descanso' : 'foco';
    t.focoMinutes = Number(g.focoMinutes) || 0;
    t.focusedMs = Math.max(0, Number(g.focusedMs) || 0);
    t.projectId = typeof g.projectId === 'string' ? g.projectId : null;
    if (!g.isRunning) {
      t.secondsLeft = Math.max(0, Math.min(t.durationMinutes * 60, Number(g.secondsLeft) || t.durationMinutes * 60));
      this.updateTimerDisplay();
      return 'pausado';
    }
    const endAt = Number(g.endAt) || 0;
    if (endAt > ahora) {
      t.isRunning = true;
      t.endAt = endAt;
      t.segmentStart = t.modo === 'descanso' ? null : (Number(g.segmentStart) || ahora);
      t.secondsLeft = Math.ceil((endAt - ahora) / 1000);
      this._rotularTemporizador('Pausar');
      this._arrancarIntervalo();
      this.updateTimerDisplay();
      this._avisoBloque = String(endAt); // ya se programó al empezar
      return 'sigue';
    }
    // Terminó mientras la app estaba cerrada
    if (t.modo !== 'descanso') {
      const minutos = Math.round((t.focusedMs + Math.max(0, endAt - (Number(g.segmentStart) || endAt))) / 60000);
      if (minutos >= 1) {
        this.recordFocusSession(minutos);
        this.showToast(`⏱️ Tu bloque terminó con la app cerrada: ${minutos} min de foco guardados.`);
      }
    }
    this._volverAFoco();
    this.guardarTemporizador();
    this.updateTimerDisplay();
    return 'terminado';
  },

  // Al cerrar sesión: el bloque, el ruido y la tarea de esta persona no pasan a quien entre después.
  // Se para sin guardar minutos (ya no hay cuenta a la que apuntarlos).
  pararFocoAlCerrarSesion() {
    clearInterval(this.timer.intervalId);
    this.timer.isRunning = false;
    this.timer.projectId = null;
    this.timer.focusedMs = 0;
    this.timer.segmentStart = null;
    this.timer.endAt = 0;
    this._volverAFoco();
    if (typeof this.stopBrownNoise === 'function') this.stopBrownNoise();
    this._foco = null; this._ahoraTask = null; this._focoTarea = null;
    this._ahoraProjectId = null; this.ahoraOffset = 0; this._ahoraRecordar = null; this._duracionElegida = null;
    this.ahoraTareaElegida = null; this._ahoraSaltadas = null;
    try { localStorage.removeItem('nexus_temporizador'); } catch (e) {}
    this._rotularTemporizador('Iniciar');
    this.updateTimerDisplay();
  },

  // --- MINUTOS DE FOCO ---
  accumulateFocusSegment() {
    if (this.timer.segmentStart) {
      this.timer.focusedMs = (this.timer.focusedMs || 0) + (Date.now() - this.timer.segmentStart);
      this.timer.segmentStart = null;
    }
  },

  // Proyecto del bloque: el que se guardó al empezarlo. Sin bloque, el de la pantalla actual
  // (en «Ahora», el de la tarea propuesta, que puede no ser el último abierto).
  getFocusProjectId() {
    return this.timer.projectId || this.proyectoActualDeFoco();
  },

  proyectoActualDeFoco() {
    return (this.currentView === 'ahora' && this._ahoraProjectId) || this.selectedKanbanProjectId || null;
  },

  recordFocusSession(minutes) {
    if (!minutes || minutes < 1) return;
    if (!Array.isArray(this.state.focusSessions)) this.state.focusSessions = [];
    this.state.focusSessions.push({ projectId: this.getFocusProjectId(), minutes, at: new Date().toISOString() });
    // Basta con ~3 meses de historial para las métricas
    if (this.state.focusSessions.length > 500) this.state.focusSessions = this.state.focusSessions.slice(-500);
    this.saveState();
  },

  getFocusMinutes(days = 7) {
    const since = Date.now() - days * 86400000;
    return (this.state.focusSessions || [])
      .filter(s => new Date(s.at).getTime() >= since)
      .reduce((sum, s) => sum + (s.minutes || 0), 0);
  },

  // --- PROYECTOS ESTANCADOS: proponer reactivar o pausar sin culpa ---
  getStalledProjects(minDays = 14) {
    return (this.state.projects || [])
      .filter(p => (p.status === 'activo' || p.status === 'en_ejecucion') && p.nextActionType !== 'esperar')
      .filter(p => this.daysSince(p.lastActivity) >= minDays)
      .filter(p => !(this.state.settings?.stalledDismissed || {})[p.id] || this.daysSince(this.state.settings.stalledDismissed[p.id]) >= 7)
      .sort((a, b) => this.daysSince(b.lastActivity) - this.daysSince(a.lastActivity));
  },

  dismissStalledProject(projectId) {
    if (!this.state.settings) this.state.settings = {};
    if (!this.state.settings.stalledDismissed) this.state.settings.stalledDismissed = {};
    this.state.settings.stalledDismissed[projectId] = new Date().toISOString();
    this.saveState();
    this.render();
  },

  renderStalledProjectsCard() {
    const stalled = this.getStalledProjects().slice(0, 2);
    if (!stalled.length) return '';
    const rows = stalled.map(p => `
      <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-2 p-2.5 rounded-xl theme-card-subtle border theme-border">
        <div class="min-w-0">
          <p class="font-semibold text-sm truncate">${this.escapeHtml(p.emoji || '🎯')} ${this.escapeHtml(p.name)}</p>
          <p class="text-[11px] theme-text-muted">${this.daysSince(p.lastActivity)} días sin moverse. Pausarlo también es avanzar: libera espacio mental.</p>
        </div>
        <div class="flex gap-1.5 shrink-0">
          <button type="button" data-on-click="${accion('reactivateProjectWithGemini', p.id)}" class="px-2.5 py-1.5 rounded-lg bg-purple-600 hover:bg-purple-500 text-white text-xs font-semibold transition">Retomar</button>
          <button type="button" data-on-click="${accion('hibernateProjectWithoutGuilt', p.id)}" class="px-2.5 py-1.5 rounded-lg theme-card-subtle border theme-border text-xs font-semibold">Pausar sin culpa</button>
          <button type="button" data-on-click="${accion('dismissStalledProject', p.id)}" class="px-2 py-1.5 rounded-lg theme-text-muted hover:text-white text-xs" aria-label="Recordármelo en una semana" title="Recordármelo en una semana">✕</button>
        </div>
      </div>`).join('');
    return `
      <div class="mb-5 p-3.5 rounded-2xl border border-purple-500/30 bg-purple-500/5 space-y-2">
        <p class="text-xs font-mono font-bold uppercase tracking-wider text-purple-300">🧊 Proyectos quietos</p>
        ${rows}
      </div>`;
  },

  // ==========================================
  // DOPAMINE REWARD ENGINE (CONFETTI + CHIME + HAPTIC)
  // ==========================================
  triggerDopamineReward() {
    if (this.state.settings?.vibration && 'vibrate' in navigator) {
      try {
        navigator.vibrate([20, 40, 30]);
      } catch (e) {}
    }

    if (this.state.settings?.sound) {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') { ctx.resume(); }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'sine';
        osc.frequency.setValueAtTime(523.25, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(659.25, ctx.currentTime + 0.15);
        osc.frequency.exponentialRampToValueAtTime(783.99, ctx.currentTime + 0.3);
        gain.gain.setValueAtTime(0.08, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.45);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.45);
      } catch (e) {}
    }

    // Sin confeti con «Sin animaciones» (Ajustes → Lectura) o si el sistema pide menos movimiento
    const calma = document.documentElement?.classList?.contains('sin-animaciones')
      || (typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches);
    if (calma) return;
    const canvas = document.getElementById('confetti-canvas');
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    canvas.width = window.innerWidth;
    canvas.height = window.innerHeight;

    const particles = Array.from({ length: 45 }, () => ({
      x: canvas.width / 2,
      y: canvas.height / 3,
      vx: (Math.random() - 0.5) * 12,
      vy: (Math.random() - 0.7) * 12,
      size: Math.random() * 6 + 4,
      color: ['#10b981', '#38bdf8', '#fbbf24', '#f43f5e', '#a78bfa'][Math.floor(Math.random() * 5)],
      life: 1
    }));

    const animate = () => {
      ctx.clearRect(0, 0, canvas.width, canvas.height);
      let alive = false;
      particles.forEach(p => {
        p.x += p.vx;
        p.y += p.vy;
        p.vy += 0.3;
        p.life -= 0.02;
        if (p.life > 0) {
          alive = true;
          ctx.fillStyle = p.color;
          ctx.globalAlpha = p.life;
          ctx.beginPath();
          ctx.arc(p.x, p.y, p.size, 0, Math.PI * 2);
          ctx.fill();
        }
      });
      if (alive) requestAnimationFrame(animate);
      else ctx.clearRect(0, 0, canvas.width, canvas.height);
    };
    requestAnimationFrame(animate);
  },
});
