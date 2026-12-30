'use strict';
// Nexus (en el código, Jarvis): asistente conversacional con herramientas que actúan sobre los datos de la app.
// El servidor (/jarvis en Nexus) solo llama al modelo; las herramientas se ejecutan aquí,
// donde están los datos, y funcionan igual sin conexión con el backend.
// Sin proveedor de IA configurado, guarda lo dicho con el intérprete local (captureThought).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const JARVIS = {
  CHAT_KEY: 'nexus_jarvis_chat',
  MEMORY_KEY: 'nexus_jarvis_memoria',
  VOICE_KEY: 'nexus_jarvis_voz',
  BRIEFING_KEY: 'nexus_briefing_dia',
  MAX_TOOL_ROUNDS: 6,
  MAX_HISTORY: 60,   // al superarlo se empieza conversación nueva (la memoria se conserva)
  MAX_MEMORY: 50,
  CATEGORY: { urgente: 'humo_rojo', proyecto: 'humo_azul', vida: 'humo_verde', idea: 'humo_dorado', luego: 'humo_ceniza' },
  EFFORTS: ['XS', 'S', 'M', 'L']
};

// Finanzas rápidas: importes y conceptos solo salen hacia la IA si la persona lo permite (Ajustes de Finanzas)
const SIN_PERMISO_GASTOS = 'La persona no ha dado permiso para que veas sus gastos. Si quiere, lo activa en la ficha Finanzas rápidas → Ajustes → «Nexus puede ver mis gastos».';

function jarvisRead(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; } catch (e) { return fallback; }
}
function jarvisWrite(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch (e) {}
}

// La conversación y la memoria son de cada cuenta: otra persona que entre en este dispositivo no las ve.
// Las claves antiguas (sin usuario) pasan una vez a la primera cuenta que abre Nexus y se borran.
function jarvisClave(base) {
  let usuario = '';
  try { usuario = localStorage.getItem('nexus_session_user') || ''; } catch (e) {}
  const clave = `${base}:${usuario || 'local'}`;
  try {
    const antigua = localStorage.getItem(base);
    if (antigua !== null) {
      if (localStorage.getItem(clave) === null) localStorage.setItem(clave, antigua);
      localStorage.removeItem(base);
    }
  } catch (e) {}
  return clave;
}

defineAppMethods({

  // ---------- Panel ----------
  // projectId: abierto desde un proyecto («Capturar»); lo dicho va a ese proyecto
  openJarvis(projectId = null) {
    this._jarvisProyecto = projectId;
    // Al cerrar, el foco vuelve a lo que abrió el panel (teclado y lectores de pantalla)
    const previo = document.activeElement;
    if (previo && previo !== document.body && !previo.closest?.('#jarvis-panel')) this._jarvisFocoPrevio = previo;
    let panel = document.getElementById('jarvis-panel');
    if (!panel) {
      panel = document.createElement('div');
      panel.id = 'jarvis-panel';
      panel.setAttribute('role', 'dialog');
      panel.setAttribute('aria-label', 'Nexus');
      panel.setAttribute('aria-modal', 'true');
      panel.className = 'fixed inset-0 z-[70] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm';
      panel.innerHTML = `
        <div class="w-full sm:max-w-lg h-[85dvh] sm:h-[70vh] flex flex-col rounded-t-3xl sm:rounded-3xl bg-slate-950 border border-slate-800 shadow-2xl">
          <header class="flex items-center justify-between gap-2 px-4 py-3 border-b border-slate-800">
            <div class="min-w-0">
              <h2 class="font-display font-bold text-white text-sm">🤖 Nexus</h2>
              <p id="jarvis-mode" class="text-[11px] text-slate-400 truncate">Cuéntame qué tienes en la cabeza</p>
            </div>
            <div class="flex items-center gap-1">
              <button type="button" data-on-click="${accion('toggleJarvisVoice')}" id="jarvis-voice-btn" class="min-w-[44px] min-h-[44px] rounded-xl text-slate-300 hover:bg-slate-800" title="Leer respuestas en voz alta" aria-label="Leer respuestas en voz alta"></button>
              <button type="button" data-on-click="${accion('verMemoriaJarvis')}" class="min-w-[44px] min-h-[44px] rounded-xl text-slate-300 hover:bg-slate-800" title="Lo que sé de ti" aria-label="Lo que Nexus sabe de ti">🧠</button>
              <button type="button" data-on-click="${accion('newJarvisConversation')}" class="min-w-[44px] min-h-[44px] rounded-xl text-slate-300 hover:bg-slate-800 text-xs" title="Conversación nueva" aria-label="Conversación nueva">🧹</button>
              <button type="button" data-on-click="${accion('closeJarvis')}" class="min-w-[44px] min-h-[44px] rounded-xl text-slate-300 hover:bg-slate-800" aria-label="Cerrar">✕</button>
            </div>
          </header>
          <div id="jarvis-log" class="flex-1 overflow-y-auto px-4 py-3 space-y-3 text-sm" aria-live="polite"></div>
          <form data-on-submit="${accion('enviarJarvisFormulario', '$event')}" class="flex items-end gap-2 p-3 border-t border-slate-800">
            <button type="button" data-on-click="${accion('dictarJarvis')}" class="min-w-[44px] min-h-[44px] rounded-xl bg-slate-900 border border-slate-700 text-lg" aria-label="Dictar y enviar" title="Habla: se envía al terminar">🎙️</button>
            <textarea id="jarvis-input" rows="1" placeholder="Ej: mañana a las 10 llamar al banco"
              data-on-enter="${accion('jarvisTeclaEnter', '$event')}"
              class="flex-1 resize-none max-h-32 px-3 py-2.5 rounded-xl bg-slate-900 border border-slate-700 text-white placeholder-slate-500 focus:outline-none focus:border-cyan-500"></textarea>
            <button type="submit" id="jarvis-send" class="min-h-[44px] px-4 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-sm">Enviar</button>
          </form>
        </div>`;
      panel.addEventListener('click', e => { if (e.target === panel) this.closeJarvis(); });
      panel.addEventListener('keydown', e => { if (e.key === 'Escape') { e.preventDefault(); this.closeJarvis(); } });
      document.body.appendChild(panel);
    }
    panel.classList.remove('hidden');
    // El desplazamiento dentro del chat no debe arrastrar la página de fondo (sobre todo en el móvil)
    document.body.classList.add('hb-scroll-bloqueado');
    this._jarvisMode = undefined; // se vuelve a preguntar al servidor: puede haberse configurado la IA
    this.updateJarvisVoiceButton();
    this.renderJarvisLog();
    const proyecto = this.jarvisProyecto();
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('jarvis-input'));
    if (campo) campo.placeholder = proyecto ? `Para ${proyecto.name}: ¿qué apunto?` : 'Ej: mañana a las 10 llamar al banco';
    setTimeout(() => document.getElementById('jarvis-input')?.focus(), 50);
  },

  jarvisProyecto() {
    return (this.state.projects || []).find(p => p.id === this._jarvisProyecto) || null;
  },

  closeJarvis() {
    const panel = document.getElementById('jarvis-panel');
    const estabaAbierto = panel && !panel.classList.contains('hidden');
    panel?.classList.add('hidden');
    document.body.classList.remove('hb-scroll-bloqueado');
    this.callarJarvis();
    try { this._jarvisRec?.abort(); } catch (e) {}
    if (estabaAbierto && this._jarvisFocoPrevio?.isConnected) this._jarvisFocoPrevio.focus();
    this._jarvisFocoPrevio = null;
  },

  // Al cerrar sesión: el panel y lo que Nexus tiene en memoria se van con la sesión.
  // Lo guardado (claves nexus_jarvis_*:<usuario>) lo aparta o borra cuentas.js con el resto de la cuenta.
  borrarDatosNexus() {
    this._briefingHtml = null;
    this._jarvisDeshacer = [];
    this._jarvisNotaDeshacer = '';
    this.closeJarvis();
    document.getElementById('jarvis-panel')?.remove();
  },

  newJarvisConversation() {
    jarvisWrite(jarvisClave(JARVIS.CHAT_KEY), []);
    this.renderJarvisLog();
  },

  jarvisHistory() {
    const h = jarvisRead(jarvisClave(JARVIS.CHAT_KEY), []);
    return Array.isArray(h) ? h : [];
  },

  // Vista: texto del usuario (sin el bloque de contexto), texto de Jarvis y acciones realizadas.
  // extra: fragmento html`` opcional al final (estado, errores)
  renderJarvisLog(extra = null) {
    const log = document.getElementById('jarvis-log');
    if (!log) return;
    const rows = [];
    if (this._briefingHtml) rows.push(html`<div class="p-3 rounded-2xl bg-amber-500/10 border border-amber-500/30 text-amber-100 text-xs leading-relaxed">${this._briefingHtml}</div>`);
    // Las consultas (ver_*, buscar, que_hago_ahora…) son para la IA: a la persona solo se le enseña lo que cambió algo
    const nombres = new Map();
    const esConsulta = n => /^(ver_|buscar$|que_hago|cuanto_|listas_con|tiempo_libre|ultima_vez|gastos_de)/.test(String(n || ''));
    for (const m of this.jarvisHistory()) {
      const blocks = typeof m.content === 'string' ? [{ type: 'text', text: m.content }] : (m.content || []);
      blocks.filter(b => b && b.type === 'tool_use').forEach(b => nombres.set(b.id, b.name));
      if (m.role === 'user') {
        const said = blocks.find(b => b.type === 'text' && !b.text.startsWith('<contexto>'));
        if (said) rows.push(html`<div class="ml-10 p-3 rounded-2xl bg-cyan-600/20 border border-cyan-600/30 text-white">${said.text}</div>`);
        blocks.filter(b => b.type === 'tool_result' && (b.is_error || !esConsulta(nombres.get(b.tool_use_id)))).forEach(b => {
          rows.push(html`<div class="text-[11px] ${b.is_error ? 'text-rose-300' : 'text-emerald-300'}">${b.is_error ? '⚠️' : '✓'} ${String(b.content).slice(0, 160)}</div>`);
        });
      } else {
        blocks.filter(b => b.type === 'text' && b.text.trim()).forEach(b => {
          rows.push(html`<div class="mr-10 p-3 rounded-2xl bg-slate-900 border border-slate-800 text-slate-100 whitespace-pre-wrap">${b.text}</div>`);
        });
      }
    }
    if (!rows.length) rows.push(this.jarvisSugerencias());
    log.innerHTML = html`${rows}${extra}`;
    log.scrollTop = log.scrollHeight;
  },

  // Panel vacío: tres frases que se tocan en lugar de un párrafo. Cambian con la hora del día.
  jarvisSugerencias() {
    const hora = new Date().getHours();
    const frases = hora < 12
      ? [['¿Qué tengo hoy?', true], ['¿Qué hago ahora?', true], ['Apunta: ', false]]
      : hora < 19
        ? [['¿Qué hago ahora?', true], ['Apunta: ', false], ['Esta tarea se me hace grande: ', false]]
        : [['¿Cómo me fue la semana?', true], ['Mañana a las 9 recuérdame ', false], ['Apunta: ', false]];
    return html`<div class="py-6 text-center space-y-3">
      <p class="text-xs text-slate-400">Habla o escribe como te salga. Por ejemplo:</p>
      <div class="flex flex-wrap justify-center gap-2">
        ${frases.map(([texto, enviar]) => html`<button type="button" data-on-click="${accion('usarSugerenciaJarvis', texto, enviar)}" class="min-h-[40px] px-3 rounded-full bg-slate-900 border border-slate-700 text-slate-200 text-xs hover:border-cyan-500">${enviar ? texto : `${texto.trim()}…`}</button>`)}
      </div>
    </div>`;
  },

  usarSugerenciaJarvis(texto, enviar) {
    if (enviar) return this.sendJarvis(texto);
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('jarvis-input'));
    if (!campo) return;
    campo.value = texto;
    campo.focus();
    campo.setSelectionRange(texto.length, texto.length);
  },

  // ---------- Lo que Nexus sabe de ti (memoria de este dispositivo) ----------
  verMemoriaJarvis() {
    const log = document.getElementById('jarvis-log');
    if (!log) return;
    const memoria = jarvisRead(jarvisClave(JARVIS.MEMORY_KEY), []);
    log.innerHTML = html`<div class="space-y-3">
      <div class="flex items-center justify-between">
        <h3 class="text-sm font-bold text-white">🧠 Lo que sé de ti</h3>
        <button type="button" data-on-click="${accion('renderJarvisLog')}" class="min-h-[36px] px-3 rounded-xl text-xs text-slate-300 hover:bg-slate-800">← Volver</button>
      </div>
      <p class="text-[12px] text-slate-400">Solo en este dispositivo y en tu cuenta. Se envía a la IA al empezar cada conversación. Se borra si eliges «Cerrar y borrar de este equipo».</p>
      ${memoria.length ? html`<ul class="space-y-1.5">${memoria.map((dato, i) => html`<li class="flex items-start gap-2 p-2.5 rounded-xl bg-slate-900 border border-slate-800">
          <span class="flex-1 text-[13px] text-slate-100">${dato}</span>
          <button type="button" data-on-click="${accion('olvidarDatoJarvis', i)}" class="min-w-[36px] min-h-[36px] rounded-lg text-rose-300 hover:bg-rose-500/10" aria-label="Olvidar este dato">✕</button>
        </li>`)}</ul>` : html`<p class="text-[13px] text-slate-300">Todavía nada. Dime por ejemplo «recuerda que los lunes trabajo desde casa».</p>`}
    </div>`;
  },

  olvidarDatoJarvis(indice) {
    const memoria = jarvisRead(jarvisClave(JARVIS.MEMORY_KEY), []);
    if (!(indice >= 0 && indice < memoria.length)) return;
    memoria.splice(indice, 1);
    jarvisWrite(jarvisClave(JARVIS.MEMORY_KEY), memoria);
    this.verMemoriaJarvis();
  },

  // Dictado que envía solo al terminar de hablar: un toque menos con las manos ocupadas
  dictarJarvis() {
    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) return this.dictateField('jarvis-input'); // avisa en el campo de que no hay dictado
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('jarvis-input'));
    if (!campo || this._jarvisBusy) return;
    try { this._jarvisRec?.abort(); } catch (e) {}
    const rec = new SpeechRec();
    this._jarvisRec = rec;
    rec.lang = this.idiomaDictado?.() || 'es-ES';
    rec.continuous = false;
    rec.interimResults = false;
    this.callarJarvis(); // que no se oiga a sí mismo
    const original = campo.placeholder;
    campo.placeholder = '🎙️ Te escucho… se envía al terminar';
    campo.classList.add('ring-2', 'ring-purple-500');
    let dicho = '';
    rec.onresult = e => { dicho = String(e.results[0][0].transcript || '').trim(); };
    const fin = () => {
      campo.placeholder = original;
      campo.classList.remove('ring-2', 'ring-purple-500');
      if (this._jarvisRec === rec) this._jarvisRec = null;
    };
    rec.onerror = e => {
      fin();
      const aviso = typeof NexusVoz !== 'undefined' ? NexusVoz.mensajeError(e?.error) : '';
      if (aviso) this.showToast(aviso);
    };
    rec.onend = () => {
      fin();
      if (dicho) this.sendJarvis(campo.value.trim() ? `${campo.value.trim()} ${dicho}` : dicho);
    };
    try { rec.start(); } catch (e) { fin(); this.showToast('🎙️ No se pudo empezar a dictar. Prueba otra vez.'); }
  },

  // ---------- Conversación ----------
  enviarJarvisFormulario(ev) {
    ev.preventDefault();
    this.sendJarvis();
  },

  // Enter envía; Shift+Enter deja el salto de línea
  jarvisTeclaEnter(ev) {
    if (ev.shiftKey) return;
    ev.preventDefault();
    this.sendJarvis();
  },

  async sendJarvis(customText) {
    const input = document.getElementById('jarvis-input');
    const text = String(customText ?? input?.value ?? '').trim();
    if (!text || this._jarvisBusy) return;
    if (input) input.value = '';

    if (this._jarvisMode === 'local') return this.runJarvisLocal(text);
    // «¿Cuánto gasté esta semana?» sin permiso para que la IA vea los gastos: se responde aquí,
    // con los datos de Finanzas, y los importes no salen del dispositivo
    const dinero = this.jarvisConsultaDinero(text, { soloSinPermiso: true });
    if (dinero) {
      this.renderJarvisLog(this.jarvisRespuestaLocal(text, dinero, { vista: 'mod-finanzas' }));
      this.leerJarvis(dinero);
      return;
    }
    this._jarvisDeshacer = []; // lo que se puede deshacer es solo lo de este turno
    this._jarvisIr = null;

    let history = this.jarvisHistory();
    let restarted = false;
    if (history.length > JARVIS.MAX_HISTORY) { history = []; restarted = true; }
    // El contexto completo (memoria, proyectos) va al empezar; después solo lo que cambia cada turno
    history.push({ role: 'user', content: [{ type: 'text', text }, { type: 'text', text: this.jarvisContext(history.length === 0) }] });
    if (restarted) this.showToast('🧹 Empecé una conversación nueva para no ir lento. Lo que te pedí recordar sigue guardado.');
    jarvisWrite(jarvisClave(JARVIS.CHAT_KEY), history);

    this._jarvisBusy = true;
    const sendBtn = document.getElementById('jarvis-send');
    if (sendBtn) sendBtn.disabled = true;
    try {
      for (let round = 0; round < JARVIS.MAX_TOOL_ROUNDS; round++) {
        this.renderJarvisLog(html`<p class="text-xs text-slate-500 animate-pulse">Nexus está pensando…</p>`);
        const res = await fetch(`${this.NEXUS_API_BASE}/jarvis`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          // modulos: el servidor solo ofrece al modelo las herramientas de los módulos encendidos
          body: JSON.stringify({ messages: history, modulos: this.jarvisModulosActivos() })
        });
        const body = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(body.error || `Error ${res.status}`);

        if (body.provider === 'local') {
          // Sin IA configurada: deshacer el turno y usar el intérprete local
          history.pop();
          jarvisWrite(jarvisClave(JARVIS.CHAT_KEY), history);
          this.setJarvisMode('local');
          return this.runJarvisLocal(text);
        }
        this.setJarvisMode(body.provider, body.model);

        history.push({ role: 'assistant', content: body.content || [] });
        const calls = (body.content || []).filter(b => b.type === 'tool_use');
        const incomplete = body.stop_reason === 'refusal' || body.stop_reason === 'max_tokens';
        if (incomplete && calls.length) {
          // Cada tool_use necesita su tool_result o la API rechazará los siguientes turnos
          history.push({ role: 'user', content: calls.map(c => ({ type: 'tool_result', tool_use_id: c.id, content: 'No se ejecutó: la respuesta quedó incompleta.', is_error: true })) });
        }
        jarvisWrite(jarvisClave(JARVIS.CHAT_KEY), history);

        if (body.stop_reason === 'refusal') {
          this.renderJarvisLog(html`<p class="text-xs text-amber-300">No puedo ayudar con eso. Prueba a decirlo de otra forma.</p>`);
          return;
        }
        if (body.stop_reason === 'max_tokens') {
          this.renderJarvisLog(html`<p class="text-xs text-amber-300">La respuesta se cortó. Pídeme que siga.</p>`);
          return;
        }

        if (body.stop_reason !== 'tool_use' || !calls.length) {
          this.renderJarvisLog(this.jarvisPieTurno());
          this.speakJarvis(body.content);
          return;
        }
        // Todas las respuestas de herramientas en un único mensaje de usuario
        const results = calls.map(c => this.runJarvisTool(c));
        history.push({ role: 'user', content: results });
        jarvisWrite(jarvisClave(JARVIS.CHAT_KEY), history);
      }
      this.renderJarvisLog(html`<p class="text-xs text-amber-300">He hecho varias acciones seguidas y me paro aquí. ¿Sigo?</p>${this.jarvisPieTurno()}`);
    } catch (err) {
      this.renderJarvisLog(html`<p class="text-xs text-rose-300">⚠️ ${err.message || 'Sin conexión con Nexus'}. Lo que escribiste está arriba.</p>
        <button type="button" data-on-click="${accion('soltarLoDicho')}" class="min-h-[44px] px-4 rounded-xl bg-cyan-700/30 border border-cyan-600/40 text-white text-[12px] font-semibold hover:bg-cyan-700/50">💭 Guardarlo en Soltar</button>${this.jarvisPieTurno()}`);
      this._jarvisSinGuardar = text;
    } finally {
      this._jarvisBusy = false;
      if (sendBtn) sendBtn.disabled = false;
      this.saveState();
      if (this.currentView) this.render();
    }
  },

  // Nexus falló (sin red, límite): lo dicho se guarda en Soltar con un toque, sin volver a escribirlo
  soltarLoDicho() {
    const text = this._jarvisSinGuardar;
    if (!text) return;
    this._jarvisSinGuardar = null;
    const aviso = this.jarvisASoltar(text, 'jarvis');
    if (this.currentView) this.render();
    this.renderJarvisLog(html`<div class="text-[12px] text-emerald-300">✓ ${aviso}</div>${this.jarvisPieTurno()}`);
  },

  // Guarda un texto con el intérprete local y dice dónde quedó. Entiende "para <proyecto>: …", fechas y categorías
  jarvisASoltar(text, source) {
    const [r] = this.captureThought(text, { source, voiceRoute: true, silent: true }) || [];
    if (r && r.kind === 'gasto') this._jarvisIr = { vista: 'mod-finanzas' };
    return r && r.kind === 'task' ? `Tarea en ${r.projectName}: ${text}`
      : r && r.kind === 'gasto' ? `Apuntado en Finanzas: ${text}`
        : `Guardado en Soltar: ${text}`;
  },

  // Sin IA: el panel sigue abierto y dice dónde quedó lo dicho (antes se cerraba y parecía un fallo)
  runJarvisLocal(text) {
    this._jarvisDeshacer = [];
    this._jarvisIr = null;
    // Lo que se pide a otro módulo (gasto, hábito, pregunta de dinero, lista nueva) va antes que el proyecto
    const accionModulo = this.jarvisAccionLocal(text);
    if (accionModulo) {
      this.saveState?.();
      if (this.currentView) this.render();
      this.renderJarvisLog(this.jarvisRespuestaLocal(text, accionModulo));
      this.leerJarvis(accionModulo);
      return;
    }
    const proyecto = this.jarvisProyecto();
    let aviso;
    if (proyecto) {
      const ideas = CapturaParser.splitIdeas(text).map(t => CapturaParser.parseIdea(t)).filter(p => p.text);
      ideas.forEach(p => this.addTaskFromCapture(proyecto, p, { silent: true }));
      this.saveState();
      aviso = `${ideas.length === 1 ? 'Tarea añadida' : `${ideas.length} tareas añadidas`} a ${proyecto.name}: ${text}`;
    } else if ((aviso = this.jarvisDictadoLocal(text))) {
      this.saveState?.();
    } else {
      aviso = this.jarvisASoltar(text, 'jarvis-local');
    }
    if (this.currentView) this.render();
    this.renderJarvisLog(html`<div class="text-[12px] text-emerald-300">✓ ${aviso}</div>${this.jarvisPieTurno()}`);
    this.leerJarvis(aviso);
  },

  // Respuesta sin IA en el panel: lo que dijo la persona y lo que hizo Nexus, con «Ver en …» y Deshacer
  jarvisRespuestaLocal(dicho, respuesta, ir = null) {
    if (ir) this._jarvisIr = ir;
    return html`<div class="ml-10 p-3 rounded-2xl bg-cyan-600/20 border border-cyan-600/30 text-white">${dicho}</div>
      <div class="mr-10 p-3 rounded-2xl bg-slate-900 border border-slate-800 text-slate-100 whitespace-pre-wrap">${respuesta}</div>${this.jarvisPieTurno()}`;
  },

  // Órdenes a los módulos que se entienden sin IA. Devuelve el texto de la respuesta, o null.
  //   «apunta gasto 30 en gasolina», «gasté 120 en super», «cobré 500»       → Finanzas
  //   «¿cuánto gasté esta semana?», «¿cuánto llevo en comida este mes?»     → respuesta con datos de Finanzas
  //   «hice ejercicio», «marca el hábito meditar», «leer hecho ayer»          → Hábitos
  //   «haz una lista de viaje»                                               → lista nueva en Notas
  //   «haz una lista de compras con pan, leche y huevos»                     → lista con esas casillas
  jarvisAccionLocal(text) {
    const t = String(text || '').trim();
    if (!t) return null;
    const pregunta = this.jarvisConsultaDinero(t);
    if (pregunta) { this._jarvisIr = { vista: 'mod-finanzas' }; return pregunta; }
    const gasto = this.jarvisGastoLocal(t);
    if (gasto) return gasto;
    const habito = this.jarvisHabitoLocal(t);
    if (habito) return habito;
    // «haz una lista de compras con pan, leche y huevos» / «crea la lista viaje: cargador, pasaporte»
    const conCosas = t.replace(/[.。!]+$/, '').match(/^(?:haz(?:me)?|crea(?:r|me)?|cr[eé]ame|abre|empieza|nueva)\s+(?:una\s+|la\s+)?(?:nueva\s+)?lista\s+(?:(?:de\s+las|de\s+los|de\s+la|del|de|para)\s+)?([^:,]{1,60}?)(?:\s*:\s*|\s+con\s+)(.{1,400})$/iu);
    if (conCosas) {
      const nombre = conCosas[1].trim();
      const titulo = nombre.charAt(0).toUpperCase() + nombre.slice(1);
      const elementos = conCosas[2].split(/\s*,\s*|\s+y\s+|\s*;\s*/u).map(x => x.trim()).filter(Boolean).slice(0, 30);
      if (elementos.length) {
        const r = this.runJarvisTool({ id: 'local', name: 'anadir_a_lista', input: { lista: titulo, elementos } });
        if (!r.is_error) return `${r.content} Está en Notas.`;
      }
    }
    const lista = t.replace(/[.。!]+$/, '').match(/^(?:haz(?:me)?|crea(?:r|me)?|cr[eé]ame|abre|empieza|nueva)\s+(?:una\s+)?(?:nueva\s+)?lista\s+(?:(?:de\s+las|de\s+los|de\s+la|del|de|para)\s+)?([^:,]{1,80})$/iu);
    if (lista) {
      const nombre = lista[1].trim();
      const titulo = nombre.charAt(0).toUpperCase() + nombre.slice(1);
      const r = this.runJarvisTool({ id: 'local', name: 'crear_lista', input: { nombre: titulo } });
      return r.is_error ? null : `${r.content} Está en Notas; ábrela y añade lo que quieras, o dime «añade a la lista ${titulo.toLowerCase()}: …».`;
    }
    return null;
  },

  // Pregunta de dinero → frase con los datos de Finanzas (calculada en el dispositivo), o null.
  // soloSinPermiso: en modo IA solo se responde aquí si la IA no puede ver los gastos.
  jarvisConsultaDinero(text, { soloSinPermiso = false } = {}) {
    if (!this.moduloActivo?.('finanzas') || typeof FinanzasCore === 'undefined') return null;
    const pregunta = FinanzasCore.consulta(text);
    if (!pregunta) return null;
    if (soloSinPermiso && this._nexusVeGastos()) return null;
    if (this.finanzasPreparar) this.finanzasPreparar();
    return FinanzasCore.fraseResumen(FinanzasCore.resumenPeriodo(this.modVivos('expenses'), Date.now(), pregunta), pregunta);
  },

  // «apunta gasto 30 en gasolina», «gasto de 45 en comida», «anota 120 de luz», «gasté 30», «cobré 500 de sueldo»
  jarvisGastoLocal(text) {
    if (!this.moduloActivo?.('finanzas') || typeof FinanzasCore === 'undefined') return null;
    const t = String(text || '').trim().replace(/[.。!]+$/, '').replace(/\s+/g, ' ');
    const verbo = '(?:apunta|ap[uú]ntame|anota|an[oó]tame|registra|reg[ií]strame|pon|ponme|a[ñn]ade|agrega|mete|guarda)';
    let datos = null;
    const tipo = t.match(new RegExp(`^(?:${verbo}\\s+)?(?:un\\s+|el\\s+|mi\\s+|nuevo\\s+)?(gasto|ingreso|cobro)\\s+(?:de\\s+)?(.+)$`, 'iu'));
    if (tipo) datos = FinanzasCore.interpretar(`${/gasto/i.test(tipo[1]) ? 'gasté' : 'cobré'} ${tipo[2]}`);
    if (!datos) {
      // «anota 120 de luz»: verbo y número al principio
      const num = t.match(/^(?:apunta|ap[uú]ntame|anota|an[oó]tame|registra|reg[ií]strame)\s+(\$?\s*\d.*)$/iu);
      if (num) datos = FinanzasCore.interpretar(`gasté ${num[1]}`);
    }
    if (!datos) datos = FinanzasCore.interpretar(t, { estricto: true });
    if (!datos) return null;
    const gasto = this.apuntarGasto(datos, { silent: true });
    if (!gasto) return null;
    this.jarvisPoderDeshacer(`${gasto.ingreso ? 'Ingreso' : 'Gasto'} de ${FinanzasCore.dinero(gasto.amount)}`, () => this.borrarGasto(gasto.id, true));
    this._jarvisIr = { vista: 'mod-finanzas' };
    const cuando = datos.diasAtras === 1 ? ' (ayer)' : datos.diasAtras > 1 ? ` (hace ${datos.diasAtras} días)` : '';
    if (gasto.ingreso) return `💰 Ingreso apuntado en Finanzas${cuando}: ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}.`;
    const semana = FinanzasCore.totales(this.modVivos('expenses'), Date.now()).semana;
    return `💸 Gasto apuntado en Finanzas${cuando}: ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}. Esta semana llevas ${FinanzasCore.dinero(semana)}.`;
  },

  // «hice ejercicio», «marca el hábito meditar», «ya tomé la pastilla», «leer hecho ayer»
  jarvisHabitoLocal(text) {
    if (!this.moduloActivo?.('habitos') || typeof HabitosCore === 'undefined') return null;
    const orden = HabitosCore.interpretarHecho(text);
    if (!orden) return null;
    // Sin IA no se adivina: el nombre tiene que estar dentro del de un hábito («meditar» → «Meditar 10 min»)
    const n = orden.nombre.toLowerCase();
    const vivos = this.modVivos('habits');
    const habito = vivos.find(h => h.name.toLowerCase() === n)
      || (n.length >= 3 ? vivos.find(h => h.name.toLowerCase().includes(n)) : null)
      || (/medicaci|medicina|pastilla|pasti|f[aá]rmaco/.test(n) ? HabitosCore.buscar(vivos, n) : null);
    if (!habito) return null;
    const r = this.runJarvisTool({ id: 'local', name: 'marcar_habito', input: { habito: habito.name, hecho: orden.hecho, dia: orden.dia } });
    return r.is_error ? r.content : `🌱 ${r.content}`;
  },

  // Sin IA también se entienden las dos órdenes de dictado más comunes:
  //   «nota: …», «apunta en notas …», «añade a la nota <título>: …»
  //   «lista de la compra: pan, leche y huevos», «añade a la lista del viaje: pasaporte, cargador»
  // Devuelve el aviso para el chat, o null si no es ninguna de ellas (entonces va a Soltar como siempre).
  jarvisDictadoLocal(text) {
    const t = String(text || '').trim().replace(/[.。]+$/, '');
    const verbo = '(?:añade|añadir|agrega|agregar|apunta|apuntar|anota|anotar|pon|poner|mete|meter|guarda|guardar)';
    const lista = t.match(new RegExp(`^(?:${verbo}\\s+(?:a|en)\\s+(?:la\\s+)?|crea(?:r)?\\s+(?:una\\s+)?(?:la\\s+)?)?lista\\s+(?:(?:de\\s+las|de\\s+los|de\\s+la|del|de|para)\\s+)?(.{1,80}?)\\s*(?::|,|\\bcon\\b)\\s*(.+)$`, 'iu'));
    if (lista) {
      const nombre = lista[1].trim();
      const elementos = lista[2].split(/\s*(?:,|;|\by\b)\s*/iu).map(e => e.trim()).filter(Boolean);
      if (nombre && elementos.length) {
        const titulo = nombre.charAt(0).toUpperCase() + nombre.slice(1);
        const r = this.runJarvisTool({ id: 'local', name: 'anadir_a_lista', input: { lista: titulo, elementos } });
        return r.is_error ? null : r.content;
      }
    }
    const enNota = t.match(new RegExp(`^${verbo}\\s+(?:a|en)\\s+(?:la\\s+)?nota\\s+(?:(?:de\\s+las|de\\s+los|de\\s+la|del|de)\\s+)?(.{1,80}?)\\s*:\\s*(.+)$`, 'isu'));
    const suelta = enNota ? null : t.match(new RegExp(`^(?:nota|(?:${verbo})\\s+(?:una\\s+nota|en\\s+(?:las\\s+)?notas))\\s*[:,]?\\s*(.+)$`, 'isu'));
    if (enNota || suelta) {
      const input = enNota ? { nota: enNota[1].trim(), texto: enNota[2].trim() } : { nota: null, texto: suelta[1].trim() };
      const r = this.runJarvisTool({ id: 'local', name: 'apuntar_nota', input });
      return r.is_error ? null : r.content;
    }
    return null;
  },

  // Módulos opcionales encendidos: el servidor quita las herramientas de los apagados
  jarvisModulosActivos() {
    if (!this.moduloActivo) return [];
    return ['habitos', 'personas', 'finanzas', 'agenda'].filter(id => this.moduloActivo(id));
  },

  // ---------- Deshacer (lo que Nexus quita o cambia en bloque) ----------
  jarvisRestaurarItems(lista, items, campo, valor) {
    const ahora = new Date().toISOString();
    items.forEach(i => { i[campo] = valor; i.updatedAt = ahora; });
    this.notaCambiada(lista);
    this.refrescarNotas();
  },

  jarvisPoderDeshacer(texto, fn) {
    if (!Array.isArray(this._jarvisDeshacer)) this._jarvisDeshacer = [];
    this._jarvisDeshacer.push({ texto, fn });
  },

  // Debajo de la respuesta: «Ver en Notas / Finanzas / Hábitos» (si Nexus cambió algo allí) y Deshacer
  jarvisPieTurno() {
    const ir = this._jarvisIr;
    const nombres = { notas: '📝 Ver en Notas', 'mod-finanzas': '💸 Abrir Finanzas', 'mod-habitos': '🌱 Abrir Hábitos', 'mod-agenda': '📅 Abrir Agenda' };
    const boton = ir && nombres[ir.vista]
      ? html`<button type="button" data-on-click="${accion('irDesdeJarvis', ir.vista, ir.id || null)}" class="min-h-[36px] px-3 rounded-xl bg-cyan-700/30 border border-cyan-600/40 text-white text-[12px] font-semibold hover:bg-cyan-700/50">${nombres[ir.vista]}</button>`
      : null;
    const deshacer = this.jarvisBotonDeshacer();
    if (!boton) return deshacer;
    return html`<div class="flex flex-wrap items-center gap-2 mt-1">${boton}${deshacer}</div>`;
  },

  irDesdeJarvis(vista, id = null) {
    if (!['notas', 'mod-finanzas', 'mod-habitos', 'mod-agenda'].includes(vista)) return;
    this.closeJarvis();
    if (vista === 'notas' && id && this.abrirDesdeWidget) return this.abrirDesdeWidget(id);
    this.navigate(vista);
  },

  jarvisBotonDeshacer() {
    const lista = this._jarvisDeshacer || [];
    if (!lista.length) return null;
    return html`<div class="flex items-center gap-2 text-[12px] text-slate-300">
      <span>${lista.length === 1 ? lista[0].texto : `${lista.length} cambios`}.</span>
      <button type="button" data-on-click="${accion('deshacerJarvis')}" class="min-h-[36px] px-3 rounded-xl bg-slate-800 border border-slate-600 text-white font-semibold hover:bg-slate-700">↩️ Deshacer</button>
    </div>`;
  },

  deshacerJarvis() {
    const lista = this._jarvisDeshacer || [];
    if (!lista.length) return;
    this._jarvisDeshacer = [];
    const hechos = [];
    [...lista].reverse().forEach(d => {
      try { d.fn(); hechos.push(d.texto); } catch (e) { console.warn('[Nexus] No se pudo deshacer', e); }
    });
    // Nexus se entera en el próximo mensaje para no contar algo que ya no es así
    this._jarvisNotaDeshacer = hechos.join('; ');
    this.saveState();
    if (this.currentView) this.render();
    this.renderJarvisLog(html`<div class="text-[12px] text-emerald-300">↩️ Deshecho: ${hechos.join('; ')}</div>`);
  },

  setJarvisMode(provider, model) {
    this._jarvisMode = provider;
    const el = document.getElementById('jarvis-mode');
    if (!el) return;
    el.textContent = provider === 'local'
      ? 'Modo sin IA: guardo lo que digas en Soltar'
      : `Conectado (${model || provider})`;
  },

  // Contexto que acompaña a cada mensaje del usuario. Breve: Jarvis pide más con ver_tareas.
  // La agenda se le enseña a Nexus solo con el módulo encendido y «Compartir la agenda con Nexus» sin apagar
  jarvisAgendaCompartida() {
    return this.moduloActivo('agenda') && this.state?.settings?.agenda?.nexus !== false;
  },

  // Fecha y hora locales para Nexus (en ISO UTC un evento de todo el día del 12 salía como del 11)
  jarvisFechaEvento(e) {
    const dia = new Date(e.start).toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
    if (e.allDay) return `${dia} (todo el día)`;
    return `${dia}, ${AgendaCore.hora(e.start)} a ${AgendaCore.hora(e.end)}`;
  },

  // Evento futuro por título: exacto primero, después por coincidencia parcial. Incluye fechas de series.
  jarvisBuscarEvento(titulo) {
    const n = String(titulo || '').trim().toLowerCase();
    const futuros = AgendaCore.proximos(this.modVivos('events'), Date.now(), 90);
    return (n && (futuros.find(e => e.title.toLowerCase() === n) || futuros.find(e => e.title.toLowerCase().includes(n)))) || null;
  },

  // Aplica un plan de AgendaCore y deja «Deshacer» en el chat
  jarvisPlanAgenda(plan, texto) {
    plan.guardar.forEach(d => this.modGuardar('events', d));
    plan.borrar.forEach(id => this.modBorrar('events', id));
    if (this.programarAvisosAgenda) this.programarAvisosAgenda();
    this.jarvisPoderDeshacer(texto, () => {
      plan.previo.forEach(d => this.modGuardar('events', { ...d, deleted: false }));
      if (plan.creado) this.modBorrar('events', plan.creado.id);
      if (this.programarAvisosAgenda) this.programarAvisosAgenda();
    });
  },

  jarvisContext(full = true) {
    const now = new Date();
    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    const lines = [
      `Fecha y hora: ${now.toLocaleString('es-ES', { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric', hour: '2-digit', minute: '2-digit' })} (ISO ${now.toISOString()}, zona ${Intl.DateTimeFormat().resolvedOptions().timeZone})`,
      `Energía hoy: ${this.getEnergyToday ? this.getEnergyToday() : 'media'}`,
      `Proyectos: ${projects.map(p => `${p.name} (${(p.tasks || []).filter(t => t.column !== 'victorias').length} pendientes)`).join('; ') || 'ninguno'}`
    ];
    // Los proyectos del Baúl nunca salen del dispositivo
    const abierto = this.jarvisProyecto();
    const linea = abierto && !abierto.inBaul ? [`Habla desde el proyecto: ${abierto.name}. Si no dice otra cosa, va ahí`] : [];
    if (this._jarvisNotaDeshacer) {
      linea.push(`La persona deshizo con el botón: ${this._jarvisNotaDeshacer}. Ya no es así`);
      this._jarvisNotaDeshacer = '';
    }
    if (!full) return `<contexto>\n${[...lines.slice(0, 2), ...linea].join('\n')}\n</contexto>`;
    lines.push(...linea);
    const listas = this.listaNotas ? NotasCore.visibles(this.listaNotas()).filter(n => n.kind === 'lista' && n.title) : [];
    if (listas.length) lines.push(`Listas: ${listas.slice(0, 20).map(n => `${n.title} (${NotasCore.pendientes(n).length} pendientes)`).join('; ')}`);
    const due = this.dueItems ? this.dueItems() : [];
    if (due.length) lines.push(`Para hoy: ${due.slice(0, 5).map(d => d.title).join('; ')}`);
    // Módulos opcionales encendidos (js/app/features/modulos.js): solo nombres, nunca importes ni notas
    if (this.moduloActivo) {
      const nombres = col => this.modVivos(col).map(d => d.name).filter(Boolean).slice(0, 20).join(', ') || 'ninguno';
      // La medicación no va por nombre al contexto (puede ir a la IA en la nube); marcarla por nombre sigue funcionando
      if (this.moduloActivo('habitos')) {
        const meds = this.modVivos('habits').filter(h => h.med).length;
        const otros = this.modVivos('habits').filter(h => !h.med).map(h => h.name).filter(Boolean).slice(0, 20).join(', ');
        lines.push(`Hábitos: ${otros || (meds ? '' : 'ninguno')}${meds ? `${otros ? '; ' : ''}${meds} de medicación (nombre privado)` : ''}`);
      }
      if (this.moduloActivo('personas')) lines.push(`Personas: ${nombres('people')}`);
      if (this.moduloActivo('finanzas')) lines.push(`Finanzas rápidas: encendido${this.gastosVisiblesParaNexus && this.gastosVisiblesParaNexus() ? '' : ' (puedes apuntar gastos, pero no ver importes)'}`);
      if (this.jarvisAgendaCompartida()) {
        const hoy = AgendaCore.proximos(this.modVivos('events'), Date.now(), 1).slice(0, 5);
        lines.push(`Agenda de hoy: ${hoy.map(e => `${e.title}${e.allDay ? '' : ` ${AgendaCore.hora(e.start)}`}`).join('; ') || 'nada'}`);
      } else if (this.moduloActivo('agenda')) {
        // Apagar «Compartir con Nexus» quita la lectura, no la escritura: puede seguir apuntando citas
        lines.push('Agenda: encendida (la persona prefiere que no la veas; sí puedes apuntar citas con apuntar_evento)');
      }
    }
    const memory = jarvisRead(jarvisClave(JARVIS.MEMORY_KEY), []);
    if (memory.length) lines.push(`Sabes de la persona: ${memory.join('; ')}`);
    return `<contexto>\n${lines.join('\n')}\n</contexto>`;
  },

  // Lista por nombre: exacto primero, después por coincidencia parcial ("compra" encuentra "Compras")
  _nexusVeGastos() {
    if (typeof this.finanzasPreparar === 'function') this.finanzasPreparar();
    return typeof this.gastosVisiblesParaNexus === 'function' && this.gastosVisiblesParaNexus();
  },

  jarvisFindList(nombre) {
    const n = String(nombre || '').trim().toLowerCase();
    if (!n) return null;
    const listas = NotasCore.visibles(this.listaNotas()).filter(x => x.kind === 'lista');
    const titulo = x => String(x.title || '').trim().toLowerCase();
    // Solo «el título contiene lo dicho»: «compra para la fiesta» no cae en «Compra». Con varias, se pregunta.
    return listas.find(x => titulo(x) === n) || this._jarvisUnaSola(listas.filter(x => titulo(x).includes(n)), x => x.title);
  },

  // Una coincidencia: esa. Varias: ninguna, y el error de la herramienta dice cuáles (ver fail en runJarvisTool)
  _jarvisUnaSola(lista, nombre) {
    if (lista.length === 1) return lista[0];
    if (lista.length > 1) this._jarvisDudas = lista.slice(0, 5).map(nombre);
    return null;
  },

  // Nota de texto por título: exacto primero, después una nota cuyo título contiene lo dicho («ideas» → «Ideas de negocio»).
  // Solo en ese sentido: «ideas para la boda» no cae en «Ideas»; crea su propia nota.
  jarvisFindNota(nombre) {
    const n = String(nombre || '').trim().toLowerCase();
    if (!n) return null;
    const notas = NotasCore.visibles(this.listaNotas()).filter(x => x.kind === 'nota');
    const titulo = x => String(x.title || '').trim().toLowerCase();
    return notas.find(x => titulo(x) === n) || notas.find(x => titulo(x).includes(n)) || null;
  },

  // ---------- Destinos externos (punto de enganche) ----------
  // Lo que Nexus crea por dictado se guarda siempre en la app. Si algún día se conecta un servicio
  // externo (Google Keep, Google Tasks…), se registra aquí con registrarDestinoNexus(fn) y recibe
  // cada evento { tipo: 'nota'|'lista'|'tarea', accion: 'crear'|'anadir', id, titulo, texto, elementos, proyecto, para_cuando }.
  // Hoy no hay ninguno registrado. Un fallo del destino nunca rompe la acción en la app.
  registrarDestinoNexus(fn) {
    if (typeof fn !== 'function') return () => {};
    if (!Array.isArray(this._nexusDestinos)) this._nexusDestinos = [];
    this._nexusDestinos.push(fn);
    return () => { this._nexusDestinos = this._nexusDestinos.filter(f => f !== fn); };
  },

  jarvisAvisarDestinos(evento) {
    (this._nexusDestinos || []).forEach(fn => {
      try {
        const r = fn(evento);
        if (r && typeof r.catch === 'function') r.catch(e => console.warn('[Nexus] Destino externo', e));
      } catch (e) { console.warn('[Nexus] Destino externo', e); }
    });
  },

  // Tarea pendiente por título: exacto primero, después por coincidencia parcial; opcionalmente dentro de un proyecto
  jarvisFindTask(titulo, proyecto) {
    const n = String(titulo || '').trim().toLowerCase();
    if (!n) return null;
    const p = String(proyecto || '').trim().toLowerCase();
    const filas = [];
    (this.state.projects || []).filter(x => !x.inBaul && (!p || x.name.toLowerCase() === p || x.name.toLowerCase().includes(p))).forEach(project => {
      (project.tasks || []).filter(t => t.column !== 'victorias').forEach(task => filas.push({ project, task }));
    });
    const t = x => String(x.task.title || '').trim().toLowerCase();
    // Antes también al revés: «completa llamar al banco» marcaba «Llamar»
    return filas.find(x => t(x) === n) || this._jarvisUnaSola(filas.filter(x => t(x).includes(n)), x => `${x.task.title} (${x.project.name})`);
  },

  // ---------- Herramientas ----------
  runJarvisTool(call) {
    const ok = content => ({ type: 'tool_result', tool_use_id: call.id, content });
    this._jarvisDudas = null;
    const fail = content => {
      const dudas = this._jarvisDudas;
      this._jarvisDudas = null;
      return { type: 'tool_result', tool_use_id: call.id, content: dudas ? `Hay varias parecidas: ${dudas.join('; ')}. Pregunta cuál.` : content, is_error: true };
    };
    const input = call.input && typeof call.input === 'object' ? call.input : {};
    const str = (v, max = 500) => (typeof v === 'string' ? v.trim().slice(0, max) : '');
    const isoOrNull = v => {
      if (!v) return null;
      const d = new Date(v);
      return Number.isFinite(d.getTime()) ? d.toISOString() : undefined;
    };
    const findProject = name => {
      const all = (this.state.projects || []).filter(p => !p.inBaul);
      const n = str(name).toLowerCase();
      return all.find(p => p.name.toLowerCase() === n) || (this.findProjectMatch(name)?.project ?? null);
    };

    try {
      switch (call.name) {
        case 'soltar_pensamiento': {
          const texto = str(input.texto);
          if (!texto) return fail('Falta el texto.');
          const category = JARVIS.CATEGORY[input.categoria];
          const [r] = this.captureThought(texto, { source: 'jarvis', category, skipSplit: true, silent: true });
          if (!r) return fail('No se pudo guardar.');
          if (r.kind === 'task') return ok(`Lo puse como tarea en ${r.projectName}: "${texto}"`);
          return ok(r.count > 1 ? `Ya estaba apuntado (van ${r.count} veces): "${r.content}"` : `Guardado en Soltar: "${texto}"`);
        }
        case 'crear_tarea': {
          const titulo = str(input.titulo);
          const project = findProject(input.proyecto);
          if (!titulo) return fail('Falta el título.');
          if (!project) return fail(`No existe el proyecto "${str(input.proyecto)}". Proyectos: ${(this.state.projects || []).filter(p => !p.inBaul).map(p => p.name).join(', ')}`);
          const dueAt = isoOrNull(input.para_cuando);
          if (dueAt === undefined) return fail('Fecha no válida; usa ISO 8601.');
          const effort = JARVIS.EFFORTS.includes(input.tamano) ? input.tamano : 'S';
          this.addTaskFromCapture(project, { text: titulo, dueAt, effort }, { silent: true });
          this.jarvisAvisarDestinos({ tipo: 'tarea', accion: 'crear', titulo, proyecto: project.name, para_cuando: dueAt });
          return ok(`Tarea creada en ${project.name}: "${titulo}"${dueAt ? ` para ${this.formatDue(dueAt)}` : ''}`);
        }
        case 'programar_aviso': {
          const texto = str(input.texto);
          const cuando = isoOrNull(input.cuando);
          if (!texto || !cuando) return fail('Necesito texto y una fecha ISO 8601 válida.');
          if (new Date(cuando).getTime() < Date.now() - 60000) return fail('Esa hora ya pasó.');
          const [saved] = this.captureThought(texto, { source: 'jarvis', category: 'humo_rojo', dueAt: cuando, skipSplit: true, silent: true });
          if (!saved || !saved.dueAt) return fail('No se pudo programar el aviso.');
          if (saved.kind === 'task') return ok(`Aviso para ${this.formatDue(cuando)} como tarea de ${saved.projectName}: "${texto}"`);
          const push = this.backendAvailable ? '' : ' (sin servidor: el aviso solo sonará con la app abierta)';
          return ok(`Aviso para ${this.formatDue(cuando)}: "${texto}"${push}`);
        }
        case 'ver_tareas': {
          const projects = input.proyecto ? [findProject(input.proyecto)].filter(Boolean) : (this.state.projects || []).filter(p => !p.inBaul);
          if (input.proyecto && !projects.length) return fail(`No existe el proyecto "${str(input.proyecto)}".`);
          const rows = [];
          projects.forEach(p => (p.tasks || []).filter(t => t.column !== 'victorias').forEach(t => {
            const pasos = PasosCore.progreso(t.steps);
            rows.push(`${p.name} | ${t.title} | ${t.column} | ${t.effort || 'S'}${t.dueAt ? ' | ' + this.formatDue(t.dueAt) : ''}${pasos.total ? ` | pasos ${pasos.hechos}/${pasos.total}` : ''}`);
          }));
          return ok(rows.length ? rows.slice(0, 40).join('\n') : 'No hay tareas pendientes.');
        }
        case 'recordar_dato': {
          const dato = str(input.dato, 200);
          if (!dato) return fail('Falta el dato.');
          const memory = jarvisRead(jarvisClave(JARVIS.MEMORY_KEY), []).filter(m => m !== dato);
          memory.push(dato);
          jarvisWrite(jarvisClave(JARVIS.MEMORY_KEY), memory.slice(-JARVIS.MAX_MEMORY));
          return ok(`Lo recordaré: ${dato}`);
        }
        case 'empezar_foco': {
          const min = Math.round(Number(input.minutos));
          if (!(min >= 1 && min <= 90)) return fail('Minutos entre 1 y 90.');
          this.setTimerDuration(min);
          if (!this.timer.isRunning) this.startPauseTimer();
          this.closeJarvis();
          this.navigate('ahora');
          return ok(`Foco de ${min} min en marcha.`);
        }
        // Listas de pendientes tipo Keep (js/app/views/notas.js)
        case 'anadir_a_lista': {
          const nombre = str(input.lista, 300);
          const elementos = (Array.isArray(input.elementos) ? input.elementos : []).map(e => str(e, 2000)).filter(Boolean).slice(0, 50);
          if (!nombre || !elementos.length) return fail('Necesito el nombre de la lista y al menos un elemento.');
          let lista = this.jarvisFindList(nombre);
          const nueva = !lista;
          if (nueva) {
            lista = NotasCore.crear({ kind: 'lista', title: nombre });
            this.listaNotas().push(lista);
          }
          // Lo que ya está pendiente con el mismo texto no se duplica
          const ya = new Set(NotasCore.pendientes(lista).map(i => i.text.trim().toLowerCase()));
          const anadir = elementos.filter(e => !ya.has(e.toLowerCase()));
          const nuevos = anadir.map(e => NotasCore.crearItem(e));
          lista.items = [...(lista.items || []), ...nuevos];
          this.notaCambiada(lista, { meta: nueva });
          this.refrescarNotas();
          if (!anadir.length) return ok(`Ya estaba todo en ${lista.title}.`);
          // Por si el dictado entendió mal: Deshacer quita lo añadido (y la lista, si era nueva)
          const creada = lista;
          this.jarvisPoderDeshacer(`${nueva ? 'Lista nueva' : 'Añadido a'} ${lista.title}`, () => {
            if (nueva) { creada.deleted = true; creada.updatedAt = new Date().toISOString(); this.notaCambiada(creada, { meta: true }); this.refrescarNotas(); }
            else this.jarvisRestaurarItems(creada, nuevos, 'deleted', true);
          });
          this.jarvisAvisarDestinos({ tipo: 'lista', accion: nueva ? 'crear' : 'anadir', id: lista.id, titulo: lista.title, elementos: anadir });
          this._jarvisIr = { vista: 'notas', id: lista.id };
          return ok(`${nueva ? 'Lista nueva' : 'Añadido a'} ${lista.title}: ${anadir.join(', ')}`);
        }
        case 'apuntar_nota': {
          const texto = str(input.texto, 20000);
          const titulo = str(input.nota, 300);
          if (!texto) return fail('Falta el texto de la nota.');
          const existente = titulo ? this.jarvisFindNota(titulo) : null;
          if (existente) {
            const antes = existente.text || '';
            NotasCore.anadirTexto(existente, texto);
            this.notaCambiada(existente, { meta: true });
            this.refrescarNotas();
            this.jarvisPoderDeshacer(`Añadido a la nota ${existente.title}`, () => {
              existente.text = antes;
              existente.updatedAt = existente.metaAt = new Date().toISOString();
              this.notaCambiada(existente, { meta: true });
              this.refrescarNotas();
            });
            this.jarvisAvisarDestinos({ tipo: 'nota', accion: 'anadir', id: existente.id, titulo: existente.title, texto });
            this._jarvisIr = { vista: 'notas', id: existente.id };
            return ok(`Añadido a la nota ${existente.title}.`);
          }
          const nota = NotasCore.crear({ kind: 'nota', title: titulo, text: texto });
          this.listaNotas().push(nota);
          this.notaCambiada(nota, { meta: true });
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`Nota nueva${titulo ? ` ${titulo}` : ''}`, () => {
            nota.deleted = true;
            nota.updatedAt = new Date().toISOString();
            this.notaCambiada(nota, { meta: true });
            this.refrescarNotas();
          });
          this.jarvisAvisarDestinos({ tipo: 'nota', accion: 'crear', id: nota.id, titulo, texto });
          this._jarvisIr = { vista: 'notas', id: nota.id };
          return ok(titulo ? `Nota nueva en Notas: ${titulo}.` : 'Nota nueva en Notas.');
        }
        case 'ver_listas': {
          const listas = NotasCore.visibles(this.listaNotas()).filter(n => n.kind === 'lista');
          if (!input.lista) {
            return ok(listas.length ? listas.map(n => `${n.title || 'Lista sin título'} (${NotasCore.pendientes(n).length} pendientes)`).join('\n') : 'No hay listas.');
          }
          const lista = this.jarvisFindList(input.lista);
          if (!lista) return fail(`No existe la lista "${str(input.lista)}". Listas: ${listas.map(n => n.title).join(', ') || 'ninguna'}`);
          const pendientes = NotasCore.pendientes(lista).map(i => i.text);
          return ok(pendientes.length ? `${lista.title}: ${pendientes.slice(0, 60).join('; ')}` : `${lista.title}: nada pendiente.`);
        }
        case 'marcar_en_lista': {
          const lista = this.jarvisFindList(input.lista);
          const buscado = str(input.elemento, 2000).toLowerCase();
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          if (!buscado) return fail('Falta el elemento.');
          const hecho = input.hecho !== false;
          const candidatos = NotasCore.itemsVivos(lista).filter(i => i.done !== hecho);
          const item = candidatos.find(i => i.text.trim().toLowerCase() === buscado) || candidatos.find(i => i.text.toLowerCase().includes(buscado));
          if (!item) return fail(`No encuentro "${str(input.elemento)}" ${hecho ? 'pendiente' : 'completado'} en ${lista.title}.`);
          item.done = hecho;
          item.updatedAt = new Date().toISOString();
          this.notaCambiada(lista);
          this.refrescarNotas();
          return ok(`${hecho ? 'Hecho' : 'De vuelta a pendiente'} en ${lista.title}: ${item.text}`);
        }
        // Micro-pasos dentro de una tarea (js/pasos-core.js)
        case 'partir_en_pasos': {
          const found = this.jarvisFindTask(input.tarea, input.proyecto);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}". Usa ver_tareas para ver los títulos.`);
          const nuevos = (Array.isArray(input.pasos) ? input.pasos : []).map(p => str(p, 140)).filter(Boolean);
          if (!nuevos.length) return fail('Faltan los pasos.');
          const actuales = PasosCore.normalizar(found.task.steps);
          const ya = new Set(actuales.map(s => s.text.toLowerCase()));
          const todos = PasosCore.normalizar([...actuales, ...nuevos.filter(p => !ya.has(p.toLowerCase())).map(text => ({ text }))]);
          const anadidos = todos.length - actuales.length;
          if (!anadidos) return ok(actuales.length >= PasosCore.MAX_PASOS ? `"${found.task.title}" ya tiene el máximo de ${PasosCore.MAX_PASOS} pasos.` : 'Esos pasos ya estaban.');
          found.task.steps = todos;
          this._guardarPasos(found.task);
          const sig = PasosCore.siguiente(todos);
          return ok(`${anadidos} ${anadidos === 1 ? 'paso añadido' : 'pasos añadidos'} a "${found.task.title}".${sig ? ` El siguiente: ${sig.text}` : ''}`);
        }
        case 'marcar_paso': {
          const found = this.jarvisFindTask(input.tarea, null);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}".`);
          const hecho = input.hecho !== false;
          const pasos = PasosCore.normalizar(found.task.steps);
          const buscado = str(input.paso, 140).toLowerCase();
          const candidatos = pasos.filter(s => s.done !== hecho);
          // Sin texto: el siguiente paso pendiente
          const paso = buscado
            ? candidatos.find(s => s.text.toLowerCase() === buscado) || candidatos.find(s => s.text.toLowerCase().includes(buscado))
            : (hecho ? PasosCore.siguiente(pasos) : null);
          if (!paso) return fail(pasos.length ? `No encuentro ese paso ${hecho ? 'pendiente' : 'hecho'} en "${found.task.title}".` : `"${found.task.title}" no tiene pasos.`);
          found.task.steps = PasosCore.alternar(pasos, paso.id);
          this._guardarPasos(found.task);
          const prog = PasosCore.progreso(found.task.steps);
          const sig = PasosCore.siguiente(found.task.steps);
          return ok(`${hecho ? 'Paso hecho' : 'Paso de vuelta a pendiente'}: ${paso.text} (${prog.hechos}/${prog.total}).${prog.completo ? ' Todos los pasos hechos.' : sig ? ` Siguiente: ${sig.text}` : ''}`);
        }
        // Módulos opcionales (js/app/modulos/): solo si la persona los tiene encendidos
        case 'marcar_habito': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const habito = HabitosCore.buscar(this.modVivos('habits'), input.habito);
          if (!habito) return fail(`No existe el hábito "${str(input.habito)}". Hábitos: ${this.modVivos('habits').filter(h => !h.med).map(h => h.name).join(', ') || 'ninguno'}`);
          const hecho = input.hecho !== false;
          const ahora = Date.now();
          const clave = HabitosCore.diaDesdeTexto(input.dia, ahora);
          if (!HabitosCore.marcable(clave, ahora)) return fail(`Solo se puede marcar hoy y los ${HabitosCore.DIAS_ATRAS} días anteriores.`);
          const cuando = clave === HabitosCore.claveDia(ahora) ? 'hoy' : `el ${clave}`;
          const nuevo = HabitosCore.marcar(habito, clave, hecho);
          this.modGuardar('habits', nuevo);
          if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          this.jarvisPoderDeshacer(`${hecho ? 'Hecho' : 'Desmarcado'} ${cuando}: ${habito.med ? 'medicación' : habito.name}`, () => {
            this.modGuardar('habits', { ...habito, updatedAt: new Date().toISOString() });
            if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          });
          this._jarvisIr = { vista: 'mod-habitos' };
          const racha = HabitosCore.racha(nuevo, ahora);
          const nombreHabito = habito.med ? 'medicación' : habito.name; // el nombre de la medicación no va a la IA
          return ok(hecho ? `Hecho ${cuando}: ${nombreHabito}${racha > 1 ? ` (racha de ${racha} ${HabitosCore.unidadRacha(nuevo, racha)})` : ''}` : `Desmarcado ${cuando}: ${nombreHabito}`);
        }
        case 'apuntar_gasto': {
          if (!this.moduloActivo('finanzas')) return fail('El módulo Finanzas rápidas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const dia = String(input.dia || '').toLowerCase();
          const diasAtras = dia === 'ayer' ? 1 : (dia === 'anteayer' || dia === 'antier') ? 2 : 0;
          const ingreso = input.ingreso === true;
          const gasto = this.apuntarGasto({ amount: input.cantidad, note: str(input.concepto, 80), diasAtras, ingreso }, { silent: true });
          if (!gasto) return fail('Importe no válido.');
          this.jarvisPoderDeshacer(`${ingreso ? 'Ingreso' : 'Gasto'} de ${FinanzasCore.dinero(gasto.amount)}`, () => this.borrarGasto(gasto.id, true));
          this._jarvisIr = { vista: 'mod-finanzas' };
          const cuando = diasAtras === 1 ? ' (ayer)' : diasAtras === 2 ? ' (anteayer)' : '';
          // Sin permiso en Ajustes de Finanzas, ningún total sale del dispositivo
          if (!this._nexusVeGastos()) return ok(`${ingreso ? 'Ingreso' : 'Gasto'} apuntado${cuando}.`);
          if (ingreso) return ok(`Ingreso apuntado${cuando}: ${FinanzasCore.dinero(gasto.amount)} de ${gasto.note}.`);
          const t = FinanzasCore.totales(this.modVivos('expenses'), Date.now());
          return ok(`Gasto apuntado: ${FinanzasCore.dinero(gasto.amount)} en ${gasto.note}. Esta semana: ${FinanzasCore.dinero(t.semana)}.`);
        }
        case 'registrar_contacto': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const persona = PersonasCore.buscar(this.modVivos('people'), input.persona);
          if (!persona) return fail(PersonasCore.noEncontrada(this.modVivos('people'), input.persona));
          this.modGuardar('people', PersonasCore.registrarContacto(persona));
          // Deshacer en el chat (el aviso de abajo quedaba detrás del panel y Nexus no se enteraba)
          this.jarvisPoderDeshacer(`Charla con ${persona.name}`, () => this.modGuardar('people', { ...persona, updatedAt: new Date().toISOString() }));
          return ok(`Apuntado: hoy hablaste con ${persona.name}.`);
        }
        case 'anotar_persona': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const persona = PersonasCore.buscar(this.modVivos('people'), input.persona);
          if (!persona) return fail(PersonasCore.noEncontrada(this.modVivos('people'), input.persona));
          const nueva = PersonasCore.anotar(persona, str(input.nota, 300));
          if (!nueva) return fail('Falta la nota.');
          this.modGuardar('people', nueva);
          return ok(`Anotado sobre ${persona.name}.`);
        }
        case 'apuntar_evento': {
          if (!this.moduloActivo('agenda')) return fail('El módulo Agenda está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const repite = ['dia', 'laborables', 'semana', 'mes', 'mesdia', 'anio'].includes(input.repite) ? input.repite : '';
          const evento = this.guardarEvento({ title: str(input.titulo, 120), start: input.cuando, minutos: Number(input.minutos), repite });
          return evento ? ok(`En la agenda: ${evento.title}, ${this.formatDue(evento.start)}.`) : fail('Falta el título o la fecha no es válida.');
        }
        case 'ver_agenda': {
          if (!this.moduloActivo('agenda')) return fail('El módulo Agenda está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this.jarvisAgendaCompartida()) return fail('La persona pidió que Nexus no vea su agenda (se cambia en la ficha Agenda).');
          const dias = Math.min(30, Math.max(1, Math.round(Number(input.dias)) || 7));
          const lista = AgendaCore.proximos(this.modVivos('events'), Date.now(), dias).slice(0, 30);
          return ok(lista.map(e => `${e.title}: ${this.jarvisFechaEvento(e)}${e.place ? ` (${e.place})` : ''}${e.rrule ? `, ${AgendaCore.textoRepite(e.rrule).toLowerCase()}` : ''}`).join('\n') || `Nada en ${dias} ${dias === 1 ? 'día' : 'días'}.`);
        }
        // Fases 53 a 57: terminar tareas y consultar lo que ya hay, sin abrir la app
        case 'completar_tarea': {
          const found = this.jarvisFindTask(input.tarea, input.proyecto);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}" pendiente. Usa ver_tareas para ver los títulos.`);
          const hecha = this.marcarHecha(found.project.id, found.task.id, { sinAviso: true });
          if (hecha) this.jarvisPoderDeshacer(`Hecha: ${found.task.title}`, hecha.deshacer);
          return ok(`Hecha: ${found.task.title} (${found.project.name}).`);
        }
        // Fases 63 a 68: cambiar cosas, no solo consultarlas
        case 'mover_tarea': {
          const columna = ['enfoco', 'proximo', 'esperando', 'buzon'].includes(input.columna) ? input.columna : null;
          if (!columna) return fail('Columna no válida.');
          const found = this.jarvisFindTask(input.tarea, input.proyecto);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}" pendiente.`);
          // Con el foco lleno no se mueve: decirlo en vez de dar por hecho el cambio
          const columnaAntes = found.task.column;
          if (!this.moveTaskToColumn(found.project.id, found.task.id, columna)) return fail('Ya hay 3 tareas en foco. Termina o aparta una antes.');
          this.jarvisPoderDeshacer(`Movida ${found.task.title}`, () => this.moveTaskToColumn(found.project.id, found.task.id, columnaAntes));
          return ok(`"${found.task.title}" ahora está en ${{ enfoco: 'En foco', proximo: 'Siguiente', esperando: 'Esperando', buzon: 'Entrada' }[columna]}.`);
        }
        case 'resolver_pensamiento': {
          const n = str(input.texto, 200).toLowerCase();
          if (!n) return fail('Falta el texto.');
          const vivos = (this.state.pensadero || []).filter(x => x && !x.inBaul && !x.isResolved && !x.deleted);
          const c = x => String(x.content || '').trim().toLowerCase();
          const item = vivos.find(x => c(x) === n) || vivos.find(x => c(x).includes(n));
          if (!item) return fail(`No encuentro "${str(input.texto)}" en Soltar.`);
          item.isResolved = true;
          item.updatedAt = new Date().toISOString();
          this.saveState();
          this.jarvisPoderDeshacer('Pensamiento resuelto', () => { item.isResolved = false; item.updatedAt = new Date().toISOString(); this.saveState(); });
          return ok(`Resuelto: ${String(item.content).slice(0, 120)}`);
        }
        case 'poner_energia': {
          if (!['baja', 'media', 'alta'].includes(input.nivel)) return fail('Nivel no válido.');
          this.setEnergyToday(input.nivel);
          return ok(`Energía de hoy: ${input.nivel}. Ahora te propondré cosas a tu medida.`);
        }
        case 'crear_habito': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (HabitosCore.buscar(this.modVivos('habits'), input.nombre)?.name.toLowerCase() === str(input.nombre).toLowerCase()) return ok('Ese hábito ya existe.');
          const med = input.medicacion === true;
          const habito = HabitosCore.crear({ name: str(input.nombre, 60), time: input.hora || '', med, emoji: med ? '💊' : undefined });
          if (!habito) return fail('Falta el nombre.');
          if (med && !habito.time) return fail('Falta la hora de la medicación. Pregúntala.');
          this.modGuardar('habits', habito);
          if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          if (med) return ok(`Medicación añadida: ${habito.name}, aviso a las ${habito.time}. El aviso no muestra el nombre.`);
          return ok(`Hábito añadido: ${habito.name}${habito.time ? ` (aviso a las ${habito.time})` : ''}.`);
        }
        case 'anadir_persona': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const ya = PersonasCore.repetida(this.modVivos('people'), str(input.nombre, 80));
          if (ya) return ok(`${ya.name} ya está en Personas.`);
          const persona = PersonasCore.crear({ name: str(input.nombre, 80), everyDays: input.cada_dias || 0 });
          if (!persona) return fail('Falta el nombre.');
          this.modGuardar('people', persona);
          return ok(`Añadido a Personas: ${persona.name}${persona.everyDays ? `, cada ${persona.everyDays} días` : ''}.`);
        }
        case 'quitar_ultimo_gasto': {
          if (!this.moduloActivo('finanzas')) return fail('El módulo Finanzas rápidas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const [ultimo] = FinanzasCore.recientes(this.modVivos('expenses'), 1);
          if (!ultimo) return fail('No hay gastos.');
          const copiaGasto = { ...ultimo };
          this.borrarGasto(ultimo.id, true);
          this.jarvisPoderDeshacer('Último gasto quitado', () => this.modGuardar('expenses', { ...copiaGasto, deleted: false }));
          if (!this._nexusVeGastos()) return ok('Quitado el último gasto apuntado.');
          return ok(`Quitado: ${FinanzasCore.dinero(ultimo.amount)} en ${ultimo.note}.`);
        }
        // Fases 73 a 79: corregir tareas, listas y agenda; mirar lo logrado y la energía
        case 'renombrar_tarea': {
          const titulo = str(input.nuevo_titulo, 200);
          if (!titulo) return fail('Falta el título nuevo.');
          const found = this.jarvisFindTask(input.tarea, null);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}" pendiente.`);
          const antes = found.task.title;
          found.task.title = titulo;
          this._guardarTarea(found.task, { title: titulo });
          this.jarvisPoderDeshacer(`Renombrada ${titulo}`, () => { found.task.title = antes; this._guardarTarea(found.task, { title: antes }); });
          return ok(`"${antes}" ahora se llama "${titulo}".`);
        }
        case 'fecha_tarea': {
          const cuando = isoOrNull(input.cuando);
          if (!cuando) return fail('Fecha no válida.');
          const found = this.jarvisFindTask(input.tarea, null);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}" pendiente.`);
          const fechaAntes = found.task.dueAt || null;
          found.task.dueAt = cuando;
          this._guardarTarea(found.task, { dueAt: cuando });
          this.jarvisPoderDeshacer(`Fecha de ${found.task.title}`, () => { found.task.dueAt = fechaAntes; this._guardarTarea(found.task, { dueAt: fechaAntes }); });
          return ok(`"${found.task.title}" para ${this.formatDue(cuando)}.`);
        }
        case 'ver_victorias': {
          const filas = [];
          (this.state.projects || []).filter(p => !p.inBaul).forEach(p => (p.tasks || []).filter(t => t.column === 'victorias').forEach(t => filas.push({ p, t })));
          if (!filas.length) return ok('Todavía no hay victorias. La primera está a un paso.');
          filas.sort((a, b) => String(b.t.updatedAt || '').localeCompare(String(a.t.updatedAt || '')));
          return ok(`${filas.length} ${filas.length === 1 ? 'victoria' : 'victorias'}. Las últimas:\n${filas.slice(0, 15).map(x => `${x.t.title} (${x.p.name})`).join('\n')}`);
        }
        case 'crear_lista': {
          const nombre = str(input.nombre, 300);
          if (!nombre) return fail('Falta el nombre.');
          if (this.jarvisFindList(nombre)?.title?.toLowerCase() === nombre.toLowerCase()) return ok(`La lista ${nombre} ya existe.`);
          const lista = NotasCore.crear({ kind: 'lista', title: nombre });
          this.listaNotas().push(lista);
          this.notaCambiada(lista, { meta: true });
          this.refrescarNotas();
          this.jarvisAvisarDestinos({ tipo: 'lista', accion: 'crear', id: lista.id, titulo: nombre, elementos: [] });
          this.jarvisPoderDeshacer(`Lista nueva ${nombre}`, () => {
            lista.deleted = true;
            lista.updatedAt = new Date().toISOString();
            this.notaCambiada(lista, { meta: true });
            this.refrescarNotas();
          });
          this._jarvisIr = { vista: 'notas', id: lista.id };
          return ok(`Lista creada en Notas: ${nombre}.`);
        }
        case 'quitar_de_lista': {
          const lista = this.jarvisFindList(input.lista);
          const buscado = str(input.elemento, 2000).toLowerCase();
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          if (!buscado) return fail('Falta el elemento.');
          const vivos = NotasCore.itemsVivos(lista);
          const item = vivos.find(i => i.text.trim().toLowerCase() === buscado) || vivos.find(i => i.text.toLowerCase().includes(buscado));
          if (!item) return fail(`No encuentro "${str(input.elemento)}" en ${lista.title}.`);
          // Como quitarItemsNota: solo queda la marca, sin el texto; el texto vive en memoria para el Deshacer
          const texto = item.text;
          NotasCore.marcarBorrado(item);
          this.notaCambiada(lista);
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`Quitado de ${lista.title}: ${texto}`, () => {
            item.text = texto;
            this.jarvisRestaurarItems(lista, [item], 'deleted', false);
          });
          return ok(`Quitado de ${lista.title}: ${texto}`);
        }
        case 'quitar_evento': {
          if (!this.moduloActivo('agenda')) return fail('El módulo Agenda está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this.jarvisAgendaCompartida()) return fail('La persona pidió que Nexus no vea su agenda (se cambia en la ficha Agenda).');
          const evento = this.jarvisBuscarEvento(str(input.titulo, 120));
          if (!evento) return fail(`No encuentro "${str(input.titulo)}" en la agenda.`);
          // Sin el aviso de borrarEvento: quedaría detrás del panel. Se deshace desde el chat.
          // Lo importado se oculta (si no, vuelve al reimportar) y en una serie solo se quita esa fecha.
          const plan = AgendaCore.planQuitar(this.modVivos('events'), evento);
          if (!plan) return fail(`No encuentro "${str(input.titulo)}" en la agenda.`);
          this.jarvisPlanAgenda(plan, `Quitado de la agenda: ${evento.title}`);
          return ok(`Quitado de la agenda: ${evento.title} (${this.jarvisFechaEvento(evento)}${evento.serie ? ', solo ese día; el resto de la serie sigue' : ''}).`);
        }
        case 'mover_evento': {
          if (!this.moduloActivo('agenda')) return fail('El módulo Agenda está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this.jarvisAgendaCompartida()) return fail('La persona pidió que Nexus no vea su agenda (se cambia en la ficha Agenda).');
          const evento = this.jarvisBuscarEvento(str(input.titulo, 120));
          if (!evento) return fail(`No encuentro "${str(input.titulo)}" en la agenda.`);
          let ini = new Date(input.cuando).getTime();
          if (!Number.isFinite(ini)) return fail('La nueva fecha no es válida. Envíala en ISO 8601 con zona horaria.');
          const antes = new Date(evento.end).getTime() - new Date(evento.start).getTime();
          if (evento.allDay) ini = new Date(ini).setHours(0, 0, 0, 0);
          const dura = !evento.allDay && Number(input.minutos) > 0 ? Math.min(24 * 60, Number(input.minutos)) * 60000 : antes;
          const cambios = { start: new Date(ini).toISOString(), end: new Date(ini + dura).toISOString() };
          const docs = this.modVivos('events');
          let plan;
          if (evento.serie) plan = AgendaCore.planSoloEste(docs, evento, AgendaCore.crear({ ...evento, ...cambios, rrule: '' }));
          else {
            const previo = docs.find(d => d.id === evento.id);
            plan = previo && { guardar: [{ ...previo, ...cambios, ...(previo.origin ? { editado: true } : {}) }], borrar: [], previo: [previo] };
          }
          if (!plan) return fail(`No encuentro "${str(input.titulo)}" en la agenda.`);
          const movido = { ...evento, ...cambios };
          this.jarvisPlanAgenda(plan, `Movido: ${evento.title}`);
          return ok(`Movido: ${evento.title}, ahora ${this.jarvisFechaEvento(movido)}${evento.serie ? ' (solo esa fecha; el resto de la serie no cambia)' : ''}.`);
        }
        case 'ver_energia': {
          const porDia = new Map(this.modVivos('energy').map(d => [d.id, d.level]));
          const dias = [];
          for (let i = 6; i >= 0; i--) {
            const clave = FocoCore.claveDia(Date.now() - i * 864e5);
            dias.push(`${clave}: ${porDia.get(clave) || 'sin dato'}`);
          }
          return ok(dias.join('\n'));
        }
        // Fases 83 a 91: el día, los proyectos y ordenar listas y módulos
        case 'ver_para_hoy': {
          const fin = new Date();
          fin.setHours(23, 59, 59, 999);
          const filas = [];
          (this.state.projects || []).filter(p => !p.inBaul).forEach(p => (p.tasks || []).forEach(t => {
            const due = t.dueAt ? new Date(t.dueAt).getTime() : NaN;
            if (t.column !== 'victorias' && Number.isFinite(due) && due <= fin.getTime()) filas.push({ p, t, due });
          }));
          filas.sort((a, b) => a.due - b.due);
          const inicio = new Date(fin);
          inicio.setHours(0, 0, 0, 0);
          return ok(filas.map(x => `${x.due < inicio.getTime() ? 'Vencida' : 'Hoy'}: ${x.t.title} (${x.p.name})`).join('\n') || 'Nada con fecha para hoy.');
        }
        case 'aplazar_tarea': {
          const dias = Math.round(Number(input.dias));
          if (!(dias >= 1 && dias <= 60)) return fail('Días no válidos (1 a 60).');
          const found = this.jarvisFindTask(input.tarea, null);
          if (!found) return fail(`No encuentro la tarea "${str(input.tarea)}" pendiente.`);
          const antes = found.task.dueAt ? new Date(found.task.dueAt).getTime() : NaN;
          const base = Number.isFinite(antes) && antes > Date.now() ? antes : Date.now();
          const cuando = new Date(base + dias * 864e5).toISOString();
          const fechaAntes = found.task.dueAt || null;
          found.task.dueAt = cuando;
          this._guardarTarea(found.task, { dueAt: cuando });
          this.jarvisPoderDeshacer(`Aplazada ${found.task.title}`, () => { found.task.dueAt = fechaAntes; this._guardarTarea(found.task, { dueAt: fechaAntes }); });
          return ok(`"${found.task.title}" aplazada a ${this.formatDue(cuando)}. Sin culpa.`);
        }
        case 'ver_proyectos': {
          const projects = (this.state.projects || []).filter(p => !p.inBaul);
          if (!projects.length) return ok('No hay proyectos.');
          return ok(projects.map(p => {
            const pend = (p.tasks || []).filter(t => t.column !== 'victorias').length;
            const dias = this.daysSince ? this.daysSince(p.lastActivity) : null;
            return `${p.name} [${p.status || 'activo'}]: ${pend} pendientes${Number.isFinite(dias) ? `, ${dias} días sin tocar` : ''}`;
          }).join('\n'));
        }
        case 'que_hago_ahora': {
          const prop = this.propuestaAhora ? this.propuestaAhora() : null;
          if (!prop || !prop.task) return ok('No hay nada propuesto ahora. Puedes soltar una idea o elegir un proyecto.');
          const sig = PasosCore.siguiente(PasosCore.normalizar(prop.task.steps));
          return ok(`Con energía ${prop.energy}: ${prop.task.title} (${prop.project.name}).${sig ? ` Primer paso: ${sig.text}` : ' Empieza por 2 minutos.'}`);
        }
        case 'tiempo_libre': {
          if (!this.moduloActivo('agenda')) return fail('El módulo Agenda está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this.jarvisAgendaCompartida()) return fail('La persona pidió que Nexus no vea su agenda (se cambia en la ficha Agenda).');
          const h = AgendaCore.hueco(this.modVivos('events'), Date.now());
          if (!h) return ok('No hay más eventos con hora hoy: el resto del día está libre.');
          if (h.ahora) return ok(`Ahora mismo estás en: ${h.ahora.title}.`);
          return ok(`Quedan ${h.libre} minutos hasta ${h.siguiente.title}; ${h.util} útiles dejando margen.`);
        }
        case 'vaciar_hechos': {
          const lista = this.jarvisFindList(input.lista);
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          const hechos = NotasCore.itemsVivos(lista).filter(i => i.done);
          if (!hechos.length) return ok(`${lista.title} no tiene nada hecho.`);
          const ahora = new Date().toISOString();
          hechos.forEach(i => { i.deleted = true; i.updatedAt = ahora; });
          this.notaCambiada(lista);
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`${hechos.length} quitados de ${lista.title}`, () => this.jarvisRestaurarItems(lista, hechos, 'deleted', false));
          return ok(`${hechos.length} ${hechos.length === 1 ? 'elemento quitado' : 'elementos quitados'} de ${lista.title}.`);
        }
        case 'renombrar_lista': {
          const nombre = str(input.nuevo_nombre, 300);
          const lista = this.jarvisFindList(input.lista);
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          if (!nombre) return fail('Falta el nombre nuevo.');
          const antes = lista.title;
          lista.title = nombre;
          this.notaCambiada(lista, { meta: true });
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`Lista ${nombre}`, () => { lista.title = antes; this.notaCambiada(lista, { meta: true }); this.refrescarNotas(); });
          return ok(`La lista "${antes}" ahora se llama "${nombre}".`);
        }
        case 'quitar_habito': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const habito = HabitosCore.buscar(this.modVivos('habits'), input.habito);
          if (!habito) return fail(`No existe el hábito "${str(input.habito)}".`);
          const copiaHabito = { ...habito };
          this.modBorrar('habits', habito.id);
          if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          this.jarvisPoderDeshacer(`Hábito quitado: ${copiaHabito.name}`, () => {
            this.modGuardar('habits', { ...copiaHabito, deleted: false });
            if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          });
          return ok(`Hábito quitado: ${habito.name}.`);
        }
        case 'quitar_persona': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const persona = PersonasCore.buscar(this.modVivos('people'), input.persona);
          if (!persona) return fail(PersonasCore.noEncontrada(this.modVivos('people'), input.persona));
          // Quitar pide el nombre tal cual: «Ana» nunca quita a «Ana García» por error
          if (persona.name.trim().toLowerCase() !== str(input.persona).trim().toLowerCase()) return fail(`¿Te refieres a ${persona.name}? Para quitar a alguien dime su nombre completo.`);
          const copiaPersona = { ...persona };
          this.modBorrar('people', persona.id);
          if (this.programarAvisosPersonas) this.programarAvisosPersonas();
          // Deshacer desde el chat (un aviso quedaría detrás del panel)
          this.jarvisPoderDeshacer(`${copiaPersona.name} quitada de Personas`, () => {
            if (this.restaurarPersona) this.restaurarPersona(copiaPersona);
            else this.modGuardar('people', { ...copiaPersona, deleted: false });
          });
          return ok(`${persona.name} ya no está en Personas.`);
        }
        // Fases 93 a 101
        case 'deshacer_tarea': {
          const n = str(input.tarea, 200).toLowerCase();
          const filas = [];
          (this.state.projects || []).filter(p => !p.inBaul).forEach(p => (p.tasks || []).filter(t => t.column === 'victorias').forEach(t => filas.push({ p, t })));
          const tt = x => String(x.t.title || '').toLowerCase();
          const found = n && (filas.find(x => tt(x) === n) || filas.find(x => tt(x).includes(n)));
          if (!found) return fail(`No encuentro "${str(input.tarea)}" en Victorias.`);
          this.moveTaskToColumn(found.p.id, found.t.id, 'proximo');
          return ok(`"${found.t.title}" vuelve a Próximo paso.`);
        }
        case 'marcar_todo_lista': {
          const lista = this.jarvisFindList(input.lista);
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          const pend = NotasCore.pendientes(lista);
          if (!pend.length) return ok(`${lista.title} no tiene pendientes.`);
          const ahora = new Date().toISOString();
          pend.forEach(i => { i.done = true; i.updatedAt = ahora; });
          this.notaCambiada(lista);
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`${pend.length} marcados en ${lista.title}`, () => this.jarvisRestaurarItems(lista, pend, 'done', false));
          return ok(`${pend.length} hechos en ${lista.title}.`);
        }
        case 'ultima_vez_persona': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const persona = PersonasCore.buscar(this.modVivos('people'), input.persona);
          if (!persona) return fail(PersonasCore.noEncontrada(this.modVivos('people'), input.persona));
          const dias = PersonasCore.diasSinContacto(persona, Date.now());
          return ok(persona.lastContactAt ? (dias === 0 ? `Hoy hablaste con ${persona.name}.` : `Hace ${dias} ${dias === 1 ? 'día' : 'días'} que hablaste con ${persona.name}.`) : `No hay ningún contacto apuntado con ${persona.name} (está en la lista desde hace ${dias} días).`);
        }
        case 'ver_habito': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const habito = HabitosCore.buscar(this.modVivos('habits'), input.habito);
          if (!habito) return fail(`No existe el hábito "${str(input.habito)}".`);
          const dias = HabitosCore.mapa(habito, Date.now(), 14).map(d => `${d.clave}: ${d.done ? 'hecho' : d.toca ? 'no' : 'no tocaba'}`);
          return ok(`${habito.med ? 'Medicación' : habito.name}\n${dias.join('\n')}`);
        }
        case 'gastos_de': {
          if (!this.moduloActivo('finanzas')) return fail('El módulo Finanzas rápidas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this._nexusVeGastos()) return fail(SIN_PERMISO_GASTOS);
          const n = str(input.texto, 80).toLowerCase();
          if (!n) return fail('Falta qué buscar.');
          const desde = FinanzasCore.inicioMes(Date.now());
          const lista = this.modVivos('expenses').filter(g => !g.ingreso && new Date(g.createdAt).getTime() >= desde && (g.category === n || String(g.note).toLowerCase().includes(n)));
          if (!lista.length) return ok(`Nada de "${str(input.texto)}" este mes.`);
          const total = lista.reduce((s, g) => s + FinanzasCore.importe(g), 0);
          return ok(`${lista.length} ${lista.length === 1 ? 'gasto' : 'gastos'} este mes, ${FinanzasCore.dinero(total)} en total.`);
        }
        case 'pausar_foco': {
          if (!this.timer || !this.timer.isRunning) return ok('El foco no estaba en marcha.');
          this.startPauseTimer();
          return ok(`Foco en pausa; quedan ${Math.ceil(this.timer.secondsLeft / 60)} min.`);
        }
        case 'ver_semana': {
          const r = FocoCore.resumenSemana(this.state, Date.now());
          return ok(`Esta semana: ${r.minutosFoco || 0} min de foco, ${r.victorias.length} tareas cerradas, ${r.tachados || 0} pendientes tachados, ${r.cierres || 0} días cerrados.`);
        }
        case 'etiquetar_lista': {
          const lista = this.jarvisFindList(input.lista);
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          const etiquetasAntes = Array.isArray(lista.labels) ? lista.labels.slice() : [];
          lista.labels = NotasCore.limpiarEtiquetas(Array.isArray(input.etiquetas) ? input.etiquetas : []);
          this.notaCambiada(lista, { meta: true });
          this.refrescarNotas();
          this.jarvisPoderDeshacer(`Etiquetas de ${lista.title}`, () => { lista.labels = etiquetasAntes; this.notaCambiada(lista, { meta: true }); this.refrescarNotas(); });
          return ok(lista.labels.length ? `${lista.title}: ${lista.labels.join(', ')}.` : `${lista.title} sin etiquetas.`);
        }
        case 'listas_con_etiqueta': {
          const [e] = NotasCore.limpiarEtiquetas([str(input.etiqueta, 40)]);
          if (!e) return fail('Falta la etiqueta.');
          const listas = NotasCore.visibles(this.listaNotas()).filter(x => NotasCore.etiquetas(x).includes(e));
          return ok(listas.map(x => x.title || 'Sin título').join('\n') || `Ninguna lista con «${e}».`);
        }
        // Fases 103 a 111: ordenar listas, el plan del día, el foco y ajustes de personas y hábitos
        case 'archivar_lista':
        case 'fijar_lista': {
          const archivar = call.name === 'archivar_lista';
          const valor = (archivar ? input.archivar : input.fijar) !== false;
          const n = str(input.lista, 300).toLowerCase();
          const todas = (this.listaNotas() || []).filter(x => x && !x.deleted && !x.trashedAt && !x.inBaul && x.kind === 'lista');
          const lista = n && (todas.find(x => String(x.title || '').toLowerCase() === n) || todas.find(x => String(x.title || '').toLowerCase().includes(n)));
          if (!lista) return fail(`No existe la lista "${str(input.lista)}".`);
          const campo = archivar ? 'archived' : 'pinned';
          const antes = !!lista[campo];
          lista[campo] = valor;
          if (antes !== valor) {
            this.jarvisPoderDeshacer(`${lista.title}: ${archivar ? (valor ? 'archivada' : 'recuperada') : (valor ? 'fijada' : 'sin fijar')}`, () => {
              lista[campo] = antes;
              this.notaCambiada(lista, { meta: true });
              this.refrescarNotas();
            });
          }
          this.notaCambiada(lista, { meta: true });
          this.refrescarNotas();
          return ok(`${lista.title}: ${archivar ? (valor ? 'archivada' : 'recuperada') : (valor ? 'fijada arriba' : 'ya no está fijada')}.`);
        }
        case 'ver_plan_de_hoy': {
          const primero = this.primeroDeHoy ? this.primeroDeHoy() : '';
          const semana = this.semanaActual ? this.semanaActual() : null;
          const partes = [primero ? `Ayer dejaste dicho que lo primero es: ${primero}` : '', semana && semana.focos ? `Foco de la semana: ${semana.focos}` : ''].filter(Boolean);
          return ok(partes.join('\n') || 'No dejaste nada dicho. Puedes cerrar el día esta noche para tenerlo mañana.');
        }
        case 'reanudar_foco': {
          if (!this.timer) return fail('No hay temporizador.');
          if (this.timer.isRunning) return ok('El foco ya está en marcha.');
          if (!(this.timer.secondsLeft > 0) || this.timer.secondsLeft >= (this.timer.durationMinutes || 0) * 60) return ok('No hay un foco en pausa. Usa empezar_foco.');
          this.startPauseTimer();
          return ok(`Foco en marcha otra vez; quedan ${Math.ceil(this.timer.secondsLeft / 60)} min.`);
        }
        case 'reiniciar_foco': {
          if (!this.timer) return fail('No hay temporizador.');
          this.resetTimer();
          return ok('Temporizador reiniciado.');
        }
        case 'cumple_persona':
        case 'cada_cuanto_persona': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const persona = PersonasCore.buscar(this.modVivos('people'), input.persona);
          if (!persona) return fail(PersonasCore.noEncontrada(this.modVivos('people'), input.persona));
          if (call.name === 'cumple_persona') {
            const birthday = PersonasCore.limpiarCumple(input.fecha);
            if (!birthday) return fail('Fecha no válida: usa MM-DD.');
            this.modGuardar('people', PersonasCore.editar(persona, { birthday }));
            if (this.programarAvisosPersonas) this.programarAvisosPersonas();
            this.jarvisPoderDeshacer(`Cumpleaños de ${persona.name}`, () => {
              this.modGuardar('people', { ...persona, updatedAt: new Date().toISOString() });
              if (this.programarAvisosPersonas) this.programarAvisosPersonas();
            });
            // En palabras: «3 de abril» deja ver si se entendió al revés
            const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
            return ok(`Cumpleaños de ${persona.name}: ${Number(birthday.slice(3))} de ${MESES[Number(birthday.slice(0, 2)) - 1]}.`);
          }
          const dias = Number(input.dias);
          if (!PersonasCore.CADA.includes(dias)) return fail('Días no válidos: 7, 14, 30, 90, 180, 365 o 0.');
          this.modGuardar('people', PersonasCore.editar(persona, { everyDays: dias }));
          this.jarvisPoderDeshacer(`Cada cuánto con ${persona.name}`, () => this.modGuardar('people', { ...persona, updatedAt: new Date().toISOString() }));
          return ok(dias ? `Te recordaré hablar con ${persona.name} cada ${dias} días.` : `Sin recordatorio para ${persona.name}.`);
        }
        case 'hora_habito':
        case 'dias_habito': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const habito = HabitosCore.buscar(this.modVivos('habits'), input.habito);
          if (!habito) return fail(`No existe el hábito "${str(input.habito)}".`);
          let cambios;
          if (call.name === 'hora_habito') {
            const time = input.hora ? HabitosCore.limpiarHora(input.hora) : '';
            if (input.hora && !time) return fail('Hora no válida: usa HH:MM.');
            if (!time && habito.med) return fail('La medicación necesita una hora.');
            cambios = { time };
          } else {
            cambios = { days: HabitosCore.limpiarDias(input.dias) };
          }
          const nuevo = HabitosCore.editar(habito, cambios);
          this.modGuardar('habits', nuevo);
          if (this.programarAvisosHabitos) this.programarAvisosHabitos();
          return ok(call.name === 'hora_habito' ? (nuevo.time ? `${nuevo.name}: aviso a las ${nuevo.time}.` : `${nuevo.name}: sin aviso.`) : `${nuevo.name}: ${HabitosCore.textoDias(nuevo)}.`);
        }
        case 'ver_pensamientos': {
          const vivos = (this.state.pensadero || []).filter(x => x && !x.inBaul && !x.isResolved && !x.deleted);
          const orden = x => (x.category === 'humo_rojo' ? 0 : 1);
          const lista = [...vivos].sort((a, b) => orden(a) - orden(b)).slice(0, 25);
          return ok(lista.length ? `${vivos.length} sin repasar:\n${lista.map(x => `${x.category === 'humo_rojo' ? '🔴 ' : ''}${String(x.content || '').slice(0, 200)}`).join('\n')}` : 'Soltar está vacío.');
        }
        case 'ver_habitos': {
          if (!this.moduloActivo('habitos')) return fail('El módulo Hábitos está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const ahora = Date.now();
          const habitos = this.modVivos('habits');
          if (!habitos.length) return ok('No hay hábitos.');
          // La medicación no sale con su nombre (como en el contexto): «Medicación» y nada más
          const nombre = h => (h.med ? 'Medicación' : h.name);
          const faltan = HabitosCore.pendientesHoy(habitos, ahora);
          const rachas = habitos.map(h => `${nombre(h)}: racha ${HabitosCore.racha(h, ahora)} (mejor ${HabitosCore.mejorRacha(h, ahora)}), ${HabitosCore.hechosEn(h, ahora, 7)} de 7 días`);
          return ok(`${faltan.length ? `Faltan hoy: ${faltan.map(nombre).join(', ')}` : 'Hoy no falta ninguno.'}\n${rachas.join('\n')}`);
        }
        case 'ver_personas': {
          if (!this.moduloActivo('personas')) return fail('El módulo Personas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          const sug = PersonasCore.sugerencias(this.modVivos('people'), Date.now()).slice(0, 10);
          const cumples = PersonasCore.cumpleanos(this.modVivos('people'), Date.now(), 60).filter(c => c.dias > PersonasCore.AVISO_CUMPLE_DIAS).map(c => `${c.name} en ${c.dias} días`).join(', ');
          const texto = [sug.map(x => x.texto).join('\n'), cumples ? `Próximos cumpleaños: ${cumples}.` : ''].filter(Boolean).join('\n');
          return ok(texto || 'Nadie pendiente: ni cumpleaños cerca ni contactos atrasados.');
        }
        case 'ver_gastos': {
          if (!this.moduloActivo('finanzas')) return fail('El módulo Finanzas rápidas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this._nexusVeGastos()) return fail(SIN_PERMISO_GASTOS);
          if (this.finanzasPreparar) this.finanzasPreparar();
          const t = FinanzasCore.totales(this.modVivos('expenses'), Date.now());
          const mayores = FinanzasCore.mayores(this.modVivos('expenses'), Date.now(), 3).map(g => `${g.note} ${FinanzasCore.dinero(g.amount)}`).join(', ');
          const cats = t.porCategoria.slice(0, 5).map(c => `${c.categoria} ${FinanzasCore.dinero(c.total)} (${c.pct}%)`).join(', ');
          const tope = FinanzasCore.tope(t.mes, this.finanzasAjustes ? this.finanzasAjustes().tope : null);
          const lineaTope = tope ? `\nTope del mes ${FinanzasCore.dinero(tope.tope)}: ${tope.pasado ? `${FinanzasCore.dinero(tope.pasado)} por encima` : `quedan ${FinanzasCore.dinero(tope.queda)}`}.` : '';
          const lineaSaldo = t.ingresos ? `\nIngresos del mes: ${FinanzasCore.dinero(t.ingresos)}. Saldo: ${t.saldo < 0 ? '-' : ''}${FinanzasCore.dinero(Math.abs(t.saldo))}.` : '';
          return ok(`Semana: ${FinanzasCore.dinero(t.semana)}. Mes: ${FinanzasCore.dinero(t.mes)} (${FinanzasCore.dinero(t.mediaDia)} al día). ${FinanzasCore.comparacion(t)}${cats ? `\nPor categoría este mes: ${cats}.` : ''}${mayores ? `\nLos más altos: ${mayores}.` : ''}${lineaTope}${lineaSaldo}`.trim());
        }
        case 'cuanto_gaste': {
          if (!this.moduloActivo('finanzas')) return fail('El módulo Finanzas rápidas está apagado. Se enciende en Repasar → Ajustes → Módulos.');
          if (!this._nexusVeGastos()) return fail(SIN_PERMISO_GASTOS);
          if (this.finanzasPreparar) this.finanzasPreparar();
          const periodo = FinanzasCore.PERIODOS[input.periodo] ? input.periodo : 'mes';
          const filtro = str(input.que, 40).toLowerCase() || null;
          const pregunta = { periodo, filtro, ingresos: input.tipo === 'ingresos', saldo: input.tipo === 'saldo' };
          this._jarvisIr = { vista: 'mod-finanzas' };
          return ok(FinanzasCore.fraseResumen(FinanzasCore.resumenPeriodo(this.modVivos('expenses'), Date.now(), pregunta), pregunta));
        }
        case 'buscar': {
          // Los gastos y las notas sobre personas no salen del dispositivo
          const items = BuscarCore.indice(this.state, id => id === 'agenda' && this.jarvisAgendaCompartida());
          const r = BuscarCore.buscar(items, str(input.texto, 100), 8);
          return ok(r.map(x => `${x.icono} ${x.texto.slice(0, 200)} (${x.extra.slice(0, 120)})`).join('\n') || 'Nada con eso.');
        }
        case 'ir_a': {
          if (!['soltar', 'ahora', 'repasar'].includes(input.seccion)) return fail('Sección no válida.');
          this.closeJarvis();
          this.navigate(input.seccion);
          return ok(`Abierto ${input.seccion}.`);
        }
        default:
          return fail(`Herramienta desconocida: ${call.name}`);
      }
    } catch (e) {
      return fail(`Falló al ejecutar ${call.name}: ${e.message}`);
    }
  },

  // ---------- Voz de salida ----------
  toggleJarvisVoice() {
    const on = !jarvisRead(JARVIS.VOICE_KEY, false);
    jarvisWrite(JARVIS.VOICE_KEY, on);
    this.updateJarvisVoiceButton();
    // Que se note al tocarlo: antes solo cambiaba el icono y parecía que no hacía nada
    if (!on) { this.callarJarvis(); this.showToast('🔈 Ya no leo las respuestas en voz alta'); return; }
    const puede = typeof NexusVoz !== 'undefined' && NexusVoz.puedeLeer();
    this.showToast(puede ? '🔊 Leeré las respuestas en voz alta' : '🔈 Este dispositivo no puede leer en voz alta');
    if (puede) this.leerJarvis('Leeré las respuestas en voz alta.');
  },

  updateJarvisVoiceButton() {
    const btn = document.getElementById('jarvis-voice-btn');
    if (!btn) return;
    const on = jarvisRead(JARVIS.VOICE_KEY, false);
    btn.textContent = on ? '🔊' : '🔈';
    btn.setAttribute('aria-pressed', String(on));
    btn.title = on ? 'Leyendo respuestas en voz alta (toca para callar)' : 'Leer respuestas en voz alta';
  },

  speakJarvis(content) {
    this.leerJarvis((content || []).filter(b => b.type === 'text').map(b => b.text).join(' '));
  },

  // Lee en voz alta si 🔊 está encendido: con el motor de Android en la app, si no con el del navegador.
  // También las respuestas sin IA (antes solo leía las de la IA y en modo local parecía roto).
  leerJarvis(texto) {
    if (!jarvisRead(JARVIS.VOICE_KEY, false) || typeof NexusVoz === 'undefined') return;
    const limpio = String(texto || '').replace(/\p{Extended_Pictographic}|\uFE0F/gu, '').replace(/\s+/g, ' ').trim();
    if (limpio) NexusVoz.hablar(limpio, this.idiomaDictado?.() || 'es-ES');
  },

  callarJarvis() {
    if (typeof NexusVoz !== 'undefined') NexusVoz.callar();
    else try { window.speechSynthesis?.cancel(); } catch (e) {}
  },

  // ---------- Resumen de la mañana (local, sin IA, funciona offline) ----------
  buildBriefing() {
    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    const parts = [];
    const due = this.dueItems ? this.dueItems() : [];
    const urgent = (this.state.pensadero || []).filter(x => !x.inBaul && x.category === 'humo_rojo' && !x.isResolved);
    const hour = new Date().getHours();
    parts.push(html`<strong>${hour < 13 ? '☀️ Buenos días' : hour < 20 ? '🌤️ Buenas tardes' : '🌙 Buenas noches'}.</strong>`);
    // Lo que la persona dejó dicho al cerrar el día y en la revisión semanal (acompanamiento.js)
    const primero = this.primeroDeHoy ? this.primeroDeHoy() : '';
    if (primero) parts.push(html`🌅 Ayer dejaste dicho que lo primero es: <em>${primero}</em>.`);
    const semana = this.semanaActual ? this.semanaActual() : null;
    if (semana && semana.focos) parts.push(html`🧭 Tu foco de la semana: ${semana.focos}.`);
    if (due.length) parts.push(html`📅 Para hoy: ${due.slice(0, 3).map(d => d.title).join(' · ')}${due.length > 3 ? ` y ${due.length - 3} más` : ''}.`);
    if (urgent.length) parts.push(html`🔴 ${urgent.length === 1 ? 'Hay 1 cosa urgente' : `Hay ${urgent.length} cosas urgentes`} en Soltar.`);
    // La misma propuesta que Ahora
    const propuesta = this.propuestaAhora ? this.propuestaAhora(projects) : null;
    if (propuesta && propuesta.pares.length) parts.push(html`🎯 Lo primero podría ser: <em>${propuesta.task.title}</em> (${propuesta.project.name}).`);
    const stalled = projects.filter(p => (p.status === 'en_ejecucion' || p.status === 'activo') && this.daysSince(p.lastActivity) >= 7)
      .sort((a, b) => this.daysSince(b.lastActivity) - this.daysSince(a.lastActivity))[0];
    // Una línea por módulo encendido (hábitos de hoy, cumpleaños…)
    if (this.resumenDeModulos) this.resumenDeModulos().forEach(linea => parts.push(html`${linea}`));
    if (stalled) parts.push(html`💤 ${stalled.name} lleva ${this.daysSince(stalled.lastActivity)} días quieto. ¿Un paso pequeño o lo hibernamos sin culpa?`);
    if (parts.length === 1) parts.push(html`Nada urgente. Elige una cosa y empieza por 2 minutos.`);
    return html`${parts.map((p, i) => i ? html`<br>${p}` : p)}`;
  },

  // Se muestra una vez al día, a partir de las 6:00, al abrir la app.
  maybeShowBriefing() {
    const today = new Date().toDateString();
    if (new Date().getHours() < 6 || jarvisRead(JARVIS.BRIEFING_KEY, '') === today) return;
    if (!(this.state.projects || []).length && !(this.state.pensadero || []).length) return;
    jarvisWrite(JARVIS.BRIEFING_KEY, today);
    this._briefingHtml = this.buildBriefing();
    this.showToast('☀️ Tu resumen de hoy está listo', () => this.openJarvis(), 'Ver');
  },

  openBriefing() {
    this._briefingHtml = this.buildBriefing();
    this.openJarvis();
  },
});
