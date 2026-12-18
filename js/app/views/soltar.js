'use strict';
// Vista "Soltar" (orbe y Pensadero): captura, gestos, colores, auto-clasificación y enrutado a proyectos.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // VISTA 2: 💡 SOLTAR (VACIADO MENTAL & ORBE TDAH)
  // Un solo campo y el orbe. Guardar sale sin elegir color.
  // ==========================================
  renderViewSoltar(container) {
    const items = (this.state.pensadero || []).filter(x => !x.inBaul);
    const countOf = key => items.filter(x => categoriaVisible(x.category) === key && !(key === 'humo_rojo' && x.isResolved)).length;

    const activeFilter = this.pensaderoSmokeFilter || 'all';
    const filteredItems = this.pensamientosFiltrados(items, activeFilter);

    const activeMeta = SMOKE_PALETTE[activeFilter] || SMOKE_PALETTE.humo_general;
    // Color para la PRÓXIMA captura: opcional y de un solo uso. No tiene nada que ver con el filtro de la lista.
    const colorMeta = this.colorCaptura ? SMOKE_PALETTE[this.colorCaptura] : null;
    const orbeMeta = colorMeta || SMOKE_PALETTE.humo_general;
    const pistaVoz = items.length < 20;

    container.innerHTML = `
      <div class="flex flex-col flex-1 h-full w-full max-w-7xl mx-auto space-y-3.5">

        <!-- BARRA SUPERIOR DE SOLTAR: sin contadores (principio «sin culpa»). Nexus tiene su botón flotante global. -->
        <div class="flex items-center justify-between gap-3 px-3 py-2 rounded-2xl relative z-30 theme-card border theme-border shadow-sm">
          <h2 class="flex items-center gap-2 text-sm font-semibold"><span aria-hidden="true">💡</span> Soltar</h2>
          <details class="relative">
            <summary class="min-h-[44px] min-w-[44px] flex items-center justify-center px-3 rounded-xl theme-card-subtle border theme-border text-xs cursor-pointer list-none" title="Más opciones" aria-label="Más opciones de Soltar">⋯</summary>
            <div class="absolute right-0 z-30 mt-1 w-52 p-1.5 rounded-xl theme-card border theme-border shadow-2xl">
              <button type="button" data-on-click="${accion('clearPensaderoPrompts')}" class="w-full min-h-[44px] text-left px-3 py-2 rounded-lg text-xs font-medium hover:bg-slate-500/15" title="Quita de la lista todos los pensamientos que no tienen 📌. Los fijados y los del Baúl se quedan.">🧹 Vaciar lista (menos 📌 fijados)</button>
            </div>
          </details>
        </div>

        <!-- CUENCA CENTRAL DEL ORBE -->
        <div class="pensadero-basin relative flex-1 min-h-[calc(100dvh-7rem)] md:min-h-[580px] lg:min-h-[660px] rounded-3xl border border-slate-800 bg-[#070A10] text-center overflow-hidden shadow-2xl flex flex-col justify-between p-3 sm:p-5">

          <!-- NÚCLEO CENTRAL: ESFERA 3D PROCEDIMENTAL -->
          <div class="relative my-auto py-2 flex flex-col items-center justify-center flex-1">
            <div class="relative w-[68vw] h-[68vw] max-w-[340px] max-h-[340px] sm:w-[320px] sm:h-[320px] lg:w-[400px] lg:h-[400px] mx-auto flex items-center justify-center shrink-0">
              <div id="nexus-orb-glow" class="absolute inset-4 rounded-full blur-3xl opacity-60 transition-all duration-700 pointer-events-none" style="background: radial-gradient(circle, ${orbeMeta.hex} 0%, transparent 70%);"></div>

              <div class="orb-ring-outer relative w-full h-full rounded-full p-2 bg-slate-900/60 border border-slate-800 shadow-2xl flex items-center justify-center pointer-events-none">
                <div class="orb-ring-inner relative w-full h-full rounded-full p-1 bg-slate-950/90 flex items-center justify-center overflow-hidden">
                  <div id="nexus-core-wrapper" class="relative z-10 w-full h-full flex items-center justify-center select-none cursor-pointer rounded-full overflow-hidden pointer-events-auto" style="touch-action:none;-webkit-touch-callout:none;-webkit-user-select:none;" data-on-click="${accion('handleOrbClick', '$event')}" title="Mantén pulsado para hablar. Un toque suelta lo que hayas escrito." role="button" aria-label="Orbe: mantén pulsado para hablar">
                    <canvas id="pensadero-glsl-canvas" class="w-full h-full block rounded-full select-none"></canvas>
                  </div>
                </div>
              </div>
            </div>

            ${pistaVoz ? '<p class="mt-2 text-[11px] theme-text-muted">Mantén pulsado el orbe para hablar</p>' : ''}
            <!-- Color opcional para lo próximo que sueltes (un solo uso). Sin elegir nada, se clasifica solo. -->
            <div class="mt-2 flex flex-col items-center gap-2 z-20 w-full max-w-xl mx-auto px-2">
              <details ${this.panelAbierto('color-orbe') ? 'open' : ''}>
              <summary data-on-click='["recordarPanel","color-orbe"]' class="min-h-[44px] flex items-center justify-center cursor-pointer list-none" title="Elegir color para lo próximo que sueltes" aria-label="Elegir color para lo próximo que sueltes">
                <span id="orbe-status-label" class="text-xs font-semibold px-3.5 py-1.5 rounded-full theme-card border theme-border shadow flex items-center gap-2">${this.etiquetaColorCaptura()}</span>
              </summary>
              <div class="flex items-center justify-center gap-1.5 flex-wrap py-1">
                ${SMOKE_VISIBLE_KEYS.filter(key => key !== 'humo_general').map(key => {
                  const meta = SMOKE_PALETTE[key];
                  const isSel = this.colorCaptura === key;
                  return `
                    <button type="button" data-on-click="${accion('elegirColorCaptura', key)}" data-smoke="${key}" aria-pressed="${isSel}"
                            class="smoke-reactor-btn min-h-[44px] px-3 rounded-xl text-xs font-semibold transition-all flex items-center gap-1 active:scale-95 border ${isSel ? 'ring-2 ring-cyan-400 font-bold shadow-lg' : 'opacity-75 hover:opacity-100'}"
                            style="background: ${meta.hex}22; border-color: ${meta.hex}66; color: ${meta.hex};"
                            title="${meta.title}: ${meta.desc}">
                      <span>${meta.icon}</span><span>${meta.name}</span>
                    </button>`;
                }).join('')}
              </div>
              </details>
            </div>
          </div>

          <!-- CAPTURA ÚNICA: UN SOLO CAMPO Y EL ORBE (SIN ELEGIR COLOR ANTES) -->
          <div class="relative z-20 w-full max-w-xl mx-auto my-2 p-2 rounded-2xl bg-slate-900/95 border border-slate-700/80 shadow-2xl flex items-center gap-2">
            <input type="text" id="soltar-input" placeholder="${this.placeholderSoltar()}" aria-label="Lo que tienes en la cabeza" data-borrador="soltar"
              data-on-enter="${accion('quickSoltar')}" autocomplete="off" enterkeyhint="send"
              style="color:#f8fafc;caret-color:#22d3ee;-webkit-text-fill-color:#f8fafc;"
              class="flex-1 min-w-0 min-h-[44px] bg-transparent px-3 py-2 text-sm text-white placeholder-slate-400 focus:outline-none" />
            <button type="button" data-on-click="${accion('dictateField', 'soltar-input')}" class="min-h-[44px] min-w-[44px] text-slate-400 hover:text-cyan-400 transition" title="Dictar por voz" aria-label="Dictar por voz">
              🎙️
            </button>
            <button type="button" data-on-click="${accion('quickSoltar')}" class="min-h-[44px] px-5 py-2.5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-md active:scale-95 transition">
              Soltar
            </button>
          </div>
          <button type="button" data-on-click='["abrirVolcado"]' class="relative z-20 min-h-[44px] mx-auto text-xs text-slate-400 hover:text-cyan-300 underline">🌪️ ¿Muchas cosas a la vez? Vuélcalas todas</button>

        </div>

        <!-- FILTRO DE HUMOS & LISTA DE PENSAMIENTOS ABAJO -->
        <div class="flex flex-col space-y-3 pt-2" id="pensadero-deck">
          ${this.renderQuickReviewPrompt()}
          <div class="flex items-center justify-between gap-2">
            <details ${this.panelAbierto('filtro-soltar') ? 'open' : ''} class="min-w-0">
            <summary data-on-click='["recordarPanel","filtro-soltar"]' class="min-h-[40px] flex items-center text-xs theme-text-muted cursor-pointer list-none">Filtro: ${activeFilter === 'all' ? `Todos (${items.length})` : `${activeMeta.icon} ${activeMeta.name}`} ▾</summary>
            <div class="flex items-center gap-1.5 overflow-x-auto py-1 text-xs">
              <button data-on-click="${accion('filterPensaderoSmoke', 'all')}" class="px-3 py-1 rounded-xl font-semibold transition ${activeFilter === 'all' ? 'bg-slate-700 text-white shadow' : 'bg-slate-900 border border-slate-800 text-slate-400 hover:text-white'}">
                Todos (${items.length})
              </button>
              ${SMOKE_VISIBLE_KEYS.map(key => {
                const m = SMOKE_PALETTE[key];
                const on = categoriaVisible(activeFilter) === key && activeFilter !== 'all';
                return `<button data-on-click="${accion('filterPensaderoSmoke', key)}" class="px-2.5 py-1 rounded-xl font-semibold transition border ${on ? m.badgeClass : 'border-transparent bg-slate-900/60 text-slate-400 hover:text-white'}">
                  ${m.icon} ${m.name} (${countOf(key)})
                </button>`;
              }).join('')}
            </div>
            </details>

            <span class="text-[11px] font-mono text-slate-500 hidden sm:inline">
              ${filteredItems.length} mostrados
            </span>
          </div>

          <!-- Contenedor scrollable de Tarjetas -->
          <div class="space-y-3 pb-8" id="pensadero-list">
            ${this.htmlListaPensadero(filteredItems)}
          </div>
        </div>

      </div>
    `;

    setTimeout(() => {
      const inp = document.getElementById('soltar-input');
      // Lo que se quedó escrito sin soltar (se cerró la app, se fue a otra pantalla) vuelve al campo
      if (inp && typeof HBBorradores !== 'undefined') HBBorradores.restaurar(inp);
      if (inp) this.mantenerVisibleAlEscribir(inp);
      if (inp && !('ontouchstart' in window)) inp.focus();
      this.instalarMenusPensamiento();
    }, 100);

    setTimeout(() => {
      const vid = document.getElementById('nexus-orb-video');
      if (vid) vid.play().catch(() => {});
      const cvs = document.getElementById('pensadero-glsl-canvas');
      if (cvs && this.shaderEngine) {
        this.shaderEngine.init(cvs);
        this.shaderEngine.setSmokeState(this.colorCaptura || 'humo_general');
        this.actualizarCargaOrbe();
        this.initOrbLongPress();
      }
    }, 60);
  },

  renderViewPensadero(container) {
    this.renderViewSoltar(container);
  },

  quickSoltar() {
    const inp = document.getElementById('soltar-input') || document.getElementById('pensadero-direct-dump-input');
    if (!inp || !inp.value.trim()) return;
    const text = inp.value.trim();
    inp.value = '';
    if (typeof HBBorradores !== 'undefined') HBBorradores.borrar('soltar');
    this.captureThought(text, { source: 'soltar', category: this.tomarColorCaptura() });
    if (this.shaderEngine) this.shaderEngine.pulseShockwave();
    this.triggerDopamineReward();
    setTimeout(() => {
      const reInp = document.getElementById('soltar-input') || document.getElementById('pensadero-direct-dump-input');
      if (reInp) reInp.focus();
    }, 100);
  },

  handleOrbClick(e) {
    if (this._suppressOrbClick) {
      this._suppressOrbClick = false;
      return;
    }
    const inp = document.getElementById('soltar-input') || document.getElementById('pensadero-direct-dump-input');
    if (inp && inp.value.trim()) {
      this.quickSoltar();
      return;
    }
    // Sin texto: el toque lleva al campo (antes mostraba un «pulso» que no hacía nada)
    this.triggerShockwave();
    if (inp) inp.focus();
  },

  initOrbLongPress() {
    const wrapper = document.getElementById('nexus-core-wrapper');
    if (!wrapper || wrapper._gesturesAttached) return;
    wrapper._gesturesAttached = true;

    let pressTimer = null;
    let isHoldingVoice = false;
    let activeTranscript = '';
    let orbError = '';
    let terminarPendiente = null; // dictado anterior aún esperando sus últimas palabras

    const speechRec = window.SpeechRecognition || window.webkitSpeechRecognition;

    const onDown = (e) => {
      if (e.button !== undefined && e.button !== 0) return;
      if (terminarPendiente) terminarPendiente();
      isHoldingVoice = false;
      activeTranscript = '';
      orbError = '';
      this._suppressOrbClick = false;
      // El dedo puede salir del círculo sin cortar el dictado
      try { if (e.pointerId !== undefined) wrapper.setPointerCapture(e.pointerId); } catch (err) { /* sin captura */ }

      wrapper.style.transform = 'scale(1.05)';
      wrapper.style.transition = 'transform 0.3s cubic-bezier(0.34, 1.56, 0.64, 1)';
      const glow = document.getElementById('nexus-orb-glow');
      if (glow) glow.style.opacity = '1';

      // Timer de activación de grabación por voz Nexus IA (320ms hold)
      pressTimer = setTimeout(() => {
        isHoldingVoice = true;
        this._suppressOrbClick = true;

        // Feedback háptico
        if (navigator.vibrate) {
          try { navigator.vibrate(60); } catch(err){}
        }
        this.triggerShockwave();

        // Activar HUD de grabación en vivo sobre el orbe
        this.showOrbVoiceRecordingHUD(true);

        // Iniciar reconocimiento por voz en streaming
        if (speechRec) {
          try {
            this._orbHoldRecognition = new speechRec();
            this._orbHoldRecognition.lang = this.idiomaDictado();
            this._orbHoldRecognition.continuous = true;
            this._orbHoldRecognition.interimResults = true;

            this._orbHoldRecognition.onresult = (evt) => {
              let str = '';
              // Desde 0: tras una pausa Chrome cierra la primera frase y antes solo quedaba la última
              for (let i = 0; i < evt.results.length; ++i) {
                str += evt.results[i][0].transcript;
              }
              if (str) {
                activeTranscript = str;
                const hudText = document.getElementById('orb-recording-transcript');
                if (hudText) hudText.textContent = str;
              }
            };

            this._orbHoldRecognition.onerror = (err) => {
              console.warn('Orb speech hold error:', err);
              orbError = err?.error || 'error';
              const hudText = document.getElementById('orb-recording-transcript');
              const aviso = typeof NexusVoz !== 'undefined' ? NexusVoz.mensajeError(orbError) : '';
              if (hudText && aviso && orbError !== 'no-speech') hudText.textContent = aviso;
            };

            this._orbHoldRecognition.start();
          } catch(err) {
            console.warn('SpeechRec start failed:', err);
          }
        } else {
          const hudText = document.getElementById('orb-recording-transcript');
          if (hudText) hudText.textContent = 'Este navegador no permite dictar. Suelta y escríbelo en el campo.';
        }
      }, 320);
    };

    const onUp = (e) => {
      if (pressTimer) {
        clearTimeout(pressTimer);
        pressTimer = null;
      }

      wrapper.style.transform = 'scale(1)';
      const glow = document.getElementById('nexus-orb-glow');
      if (glow) glow.style.opacity = '0.65';

      if (isHoldingVoice) {
        isHoldingVoice = false;
        this.showOrbVoiceRecordingHUD(false);

        let terminado = false;
        const terminar = () => {
          if (terminado) return;
          terminado = true;
          terminarPendiente = null;
          if (activeTranscript && activeTranscript.trim()) {
            // Procesar el pensamiento o comando hablado con Nexus IA
            this.processOrbVoiceInput(activeTranscript.trim());
          } else {
            // Sin voz (o sin permiso de micrófono): de vuelta al campo de siempre, sin categorías escondidas
            const aviso = orbError && orbError !== 'no-speech' && typeof NexusVoz !== 'undefined' ? NexusVoz.mensajeError(orbError) : '';
            this.showToast(aviso || '🎙️ No te oí. ¿Lo escribes?');
            document.getElementById('soltar-input')?.focus();
          }
        };

        const rec = this._orbHoldRecognition;
        this._orbHoldRecognition = null;
        terminarPendiente = terminar;
        if (rec) {
          // Las últimas palabras llegan después de soltar: se espera al final del dictado (máx. 2 s)
          rec.onend = terminar;
          setTimeout(terminar, 2000);
          try { rec.stop(); } catch(err) { terminar(); }
        } else {
          terminar();
        }

        if (e.preventDefault) e.preventDefault();
        if (e.stopPropagation) e.stopPropagation();
      }
    };

    wrapper.addEventListener('pointerdown', onDown);
    wrapper.addEventListener('pointerup', onUp);
    wrapper.addEventListener('pointercancel', onUp);
    // Mantener pulsado en Android abría el menú de copiar/compartir y cortaba el dictado
    wrapper.addEventListener('contextmenu', e => e.preventDefault());
  },

  // HUD de grabación sobre el orbe
  showOrbVoiceRecordingHUD(show) {
    let hud = document.getElementById('orb-voice-recording-hud');
    if (!hud) {
      hud = document.createElement('div');
      hud.id = 'orb-voice-recording-hud';
      hud.className = 'fixed inset-0 z-50 bg-black/60 backdrop-blur-md flex flex-col items-center justify-center p-6 text-center transition-all duration-300 hidden';
      hud.innerHTML = `
        <div class="p-6 rounded-3xl bg-slate-900/95 border border-cyan-500/50 shadow-2xl max-w-sm w-full space-y-4">
          <div class="relative w-16 h-16 mx-auto rounded-full bg-cyan-500/20 border-2 border-cyan-400 flex items-center justify-center text-3xl animate-pulse">
            🎙️
          </div>
          <div>
            <h4 class="text-sm font-display font-bold text-white">Te escucho</h4>
            <p class="text-xs text-cyan-300 mt-1">Di lo que tienes en la cabeza</p>
          </div>
          <div id="orb-recording-transcript" class="p-3 rounded-2xl bg-slate-950/80 border border-slate-800 text-xs text-slate-200 min-h-[50px] flex items-center justify-center italic">
            (Escuchando en tiempo real...)
          </div>
          <p class="text-[11px] text-slate-400">Suelta el orbe cuando termines</p>
        </div>
      `;
      document.body.appendChild(hud);
    }

    if (show) {
      const transcriptEl = document.getElementById('orb-recording-transcript');
      if (transcriptEl) transcriptEl.textContent = '(Escuchando en tiempo real...)';
      hud.classList.remove('hidden');
    } else {
      hud.classList.add('hidden');
    }
  },

  // Procesar voz del orbe (indicación a proyecto o pensamiento libre)
  processOrbVoiceInput(text) {
    if (!text || !text.trim()) return;
    const clean = text.trim();

    // Feedback sonoro/háptico
    this.triggerDopamineReward();
    if (this.shaderEngine) {
      this.shaderEngine.pulseShockwave();
    }

    // Verificar si es comando directo a un proyecto existente (ej: "mandar a cytohelix...", "agregar a cytocore...")
    this.captureThought(clean, { source: 'voz', category: this.tomarColorCaptura(), voiceRoute: true });
  },

  // Solo pinta el orbe (resplandor y humo). No cambia el filtro de la lista ni el color de la próxima captura:
  // antes lo hacía y, tras clasificar algo como Urgente, lo siguiente que se escribía también caía en Urgente.
  setOrbeColor(category) {
    const meta = SMOKE_PALETTE[category] || SMOKE_PALETTE.humo_general;
    const orbGlow = document.getElementById('nexus-orb-glow');
    if (orbGlow) {
      orbGlow.style.background = `radial-gradient(circle, ${meta.hex} 0%, transparent 70%)`;
      orbGlow.style.opacity = '0.75';
    }
    if (this.shaderEngine) this.shaderEngine.setSmokeState(category);
  },

  // Color elegido a mano para lo próximo que se suelte. Tocar el mismo otra vez lo quita.
  elegirColorCaptura(category) {
    this.colorCaptura = (!category || category === 'humo_general' || this.colorCaptura === category) ? null : category;
    this.pintarColorCaptura();
    if (navigator.vibrate) {
      try { navigator.vibrate(20); } catch (e) { /* sin vibración */ }
    }
  },

  // Se usa una vez y se olvida
  tomarColorCaptura() {
    const color = this.colorCaptura || null;
    if (color) {
      this.colorCaptura = null;
      this.pintarColorCaptura();
    }
    return color;
  },

  etiquetaColorCaptura() {
    const meta = this.colorCaptura && SMOKE_PALETTE[this.colorCaptura];
    return meta
      ? `<span class="w-2.5 h-2.5 rounded-full inline-block" style="background: ${meta.hex}; box-shadow: 0 0 10px ${meta.hex};"></span><span>Lo próximo irá a ${meta.icon} ${meta.name}</span>`
      : '<span>🎨 Elegir color (opcional)</span>';
  },

  pintarColorCaptura() {
    const label = document.getElementById('orbe-status-label');
    if (label) label.innerHTML = this.etiquetaColorCaptura();
    document.querySelectorAll('.smoke-reactor-btn').forEach(btn => {
      const on = btn.getAttribute('data-smoke') === this.colorCaptura;
      btn.setAttribute('aria-pressed', String(on));
      ['ring-2', 'ring-cyan-400', 'font-bold', 'shadow-lg'].forEach(c => btn.classList.toggle(c, on));
      btn.classList.toggle('opacity-75', !on);
    });
    this.setOrbeColor(this.colorCaptura || 'humo_general');
  },

  // Ejemplos de lo que entiende el campo, uno distinto cada día
  placeholderSoltar() {
    const ejemplos = [
      'Escribe lo que tienes en la cabeza…',
      'Prueba: llamar a Ana mañana a las 10',
      'Prueba: urgente: pagar la luz',
      'Prueba: idea: app para el gimnasio',
      'Prueba: para Web: revisar el formulario'
    ];
    return ejemplos[new Date().getDate() % ejemplos.length];
  },

  triggerShockwave() {
    if (this.shaderEngine) {
      this.shaderEngine.pulseShockwave();
    }
  },

  // Filtro de la lista: solo cambia lo que se ve abajo, nunca la categoría de lo próximo que se suelte
  filterPensaderoSmoke(smokeType) {
    this.pensaderoSmokeFilter = smokeType;
    this.render();
  },

  selectPensaderoCat(cat) {
    const input = document.getElementById('pensadero-cat-val');
    if (input) input.value = cat;
    document.querySelectorAll('.pcat-chip').forEach(btn => {
      if (btn.getAttribute('data-cat') === cat) {
        btn.className = 'pcat-chip px-2.5 py-1 rounded-xl border border-purple-500 bg-purple-500/20 text-purple-300 font-semibold shadow';
      } else {
        btn.className = 'pcat-chip px-2.5 py-1 rounded-xl border border-slate-800 bg-slate-950/60 text-slate-400 hover:text-white font-semibold';
      }
    });
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState(cat);
    }
  },

  submitPensaderoJARVIS() {
    const input = document.getElementById('pensadero-jarvis-input');
    if (!input) return;
    const text = input.value.trim();
    if (!text) return;
    input.value = ''; // Limpiar de inmediato para prevenir re-envíos por doble evento Enter/Touch
    const chosen = document.getElementById('pensadero-cat-val')?.value || null;
    this.captureThought(text, { source: 'jarvis', category: chosen });
    if (this.shaderEngine) this.shaderEngine.pulseShockwave();
  },

  // Almacenamiento de bajo nivel de un pensamiento ya interpretado. Usar captureThought().
  quickDumpToOrbe(text, customCategory = null, extra = {}) {
    if (!text || !text.trim()) return null;
    // Sin bloqueo temporal: impedía guardar varias ideas seguidas. Los dobles envíos
    // los filtra captureThought (mismo texto en 10 min) y el control de 3 s de abajo.
    const cleanText = text.trim();

    // Limpiar inputs embebidos inmediatamente
    const directInput = document.getElementById('pensadero-direct-dump-input');
    if (directInput) directInput.value = '';
    const jarvisInput = document.getElementById('pensadero-jarvis-input');
    if (jarvisInput && jarvisInput.value.trim() === cleanText) jarvisInput.value = '';

    // Sin heredar el color del gadget: antes, tras usarlo, todo caía en "Soltar"
    let cat = customCategory || 'humo_general';

    // Prevención de duplicados en ventana corta (3 seg)
    const isDuplicate = (this.state.pensadero || []).some(p => 
      (p.content || '').trim().toLowerCase() === cleanText.toLowerCase() && 
      p.category === cat && 
      (Date.now() - new Date(p.createdAt).getTime() < 3000)
    );
    if (isDuplicate) return;

    const meta = SMOKE_PALETTE[cat] || SMOKE_PALETTE.humo_general;
    const newItem = {
      id: this.uid(),
      content: cleanText,
      category: cat,
      cognitiveWeight: meta.cognitiveWeight || 'libre',
      module: meta.module || 'El Pensadero',
      // Importe y persona salen del texto; antes se inventaban (50 y "Contacto")
      amount: extra.amount ?? null,
      contactName: extra.contactName ?? null,
      dueAt: extra.dueAt || null,
      source: extra.source || null,
      hibernatedUntil: (cat === 'humo_ceniza') ? Date.now() + 14 * 86400000 : null,
      isPinned: false,
      isResolved: false,
      createdAt: new Date().toISOString()
    };

    if (!this.state.pensadero) this.state.pensadero = [];
    this.state.pensadero.unshift(newItem);
    this.cleanDuplicateThoughts();
    this.saveState();

    // Feedback visual inmediato en el Shader 3D (humo + pulso)
    this.setOrbeColor(cat);
    this.triggerShockwave();

    // Feedback háptico
    if (navigator.vibrate) {
      try { navigator.vibrate([40, 30, 40]); } catch(e){}
    }

    // Asegurar que el filtro no oculte el pensamiento recién creado
    if (this.pensaderoSmokeFilter && this.pensaderoSmokeFilter !== 'all' && categoriaVisible(this.pensaderoSmokeFilter) !== categoriaVisible(cat)) {
      this.pensaderoSmokeFilter = 'all';
    }

    // En Soltar, actualizar solo las tarjetas sin destruir el canvas WebGL
    if (this.currentView === 'soltar' || this.currentView === 'pensadero') {
      this.renderPensaderoItemsOnly();
      const list = document.getElementById('pensadero-list');
      if (list && list.firstElementChild) {
        const firstCard = list.firstElementChild;
        firstCard.classList.add('ring-2', 'ring-cyan-400', 'shadow-lg');
        setTimeout(() => {
          firstCard.classList.remove('ring-2', 'ring-cyan-400', 'shadow-lg');
        }, 1200);
        firstCard.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
      }
    }

    // Sin notificación del sistema por captura: repetía en el móvil lo que se acababa de escribir
    // (y lo mostraba en la pantalla bloqueada). Solo avisa lo que tiene fecha (scheduleCaptureReminder).

    // Sincronizar en backend si está disponible
    const created = this.backendAvailable
      ? fetch(`${this.API_BASE}/pensadero`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
          id: newItem.id, content: cleanText, category: cat,
          amount: newItem.amount != null ? String(newItem.amount) : null,
          contactName: newItem.contactName,
          // Sin esto, los demás dispositivos no veían el ⏰ ni lo congelado en «Luego»
          dueAt: newItem.dueAt, hibernatedUntil: newItem.hibernatedUntil, source: newItem.source,
          cognitiveWeight: newItem.cognitiveWeight, module: newItem.module
        })
        }).then(async r => {
          if (r.ok) {
            const saved = await r.json();
            if (saved && saved.id && saved.id !== newItem.id) {
              newItem.id = saved.id;
              this.saveState();
            }
          }
        }).catch(() => {})
      : Promise.resolve();

    return { item: newItem, created };
  },


  // --- ENRUTADO A PROYECTOS POR PALABRAS CLAVE ---
  getProjectKeywords(project) {
    const extra = String(project.keywords || '').split(',');
    return [project.name, ...extra]
      .map(k => (k || '').toLowerCase().trim())
      .filter(k => k.length >= 3);
  },

  // Devuelve el proyecto cuyo nombre o palabra clave aparece en el texto (gana la coincidencia más larga)
  findProjectForText(text) {
    const match = this.findProjectMatch(text);
    return match ? match.project : null;
  },

  // { project, keyword, byName } · byNameOnly: solo cuenta el nombre del proyecto, no sus palabras clave
  findProjectMatch(text, { byNameOnly = false } = {}) {
    const lower = (text || '').toLowerCase();
    let best = null;
    for (const p of (this.state.projects || [])) {
      if (p.inBaul) continue;
      const name = (p.name || '').toLowerCase().trim();
      const candidates = byNameOnly ? [name] : this.getProjectKeywords(p);
      for (const kw of candidates) {
        if (kw.length >= 3 && (!best || kw.length > best.keyword.length) && lower.includes(kw)) {
          best = { project: p, keyword: kw, byName: kw === name };
        }
      }
    }
    return best;
  },

  // Antes estas reglas estaban fijas en el código. Se copian una vez a los proyectos
  // con esos nombres para conservar el comportamiento, y desde entonces se editan en el formulario.
  migrateLegacyRoutingKeywords() {
    const legacy = {
      cytohelix: 'landing, software, web corporativa, frontend, portafolio',
      cytocore: 'célula, celula, mesenquimal, cultivo, dosis, laboratorio, paciente',
      focusflow: 'kanban, ruido marrón, ruido marron, orbe, tdah, spring boot, focus'
    };
    let changed = false;
    for (const p of (this.state.projects || [])) {
      if (p.keywords !== undefined && p.keywords !== null) continue;
      const name = (p.name || '').toLowerCase();
      const key = Object.keys(legacy).find(k => name.includes(k));
      p.keywords = key ? legacy[key] : '';
      changed = true;
    }
    if (changed) this.saveState();
  },

  // --- AUTOCLASIFICACIÓN CON NEXUS IA (POR CÓDIGO & GEMINI) ---
  autoClassifyThought(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const text = item.content.trim();

    // 1. Detección de proyecto por nombre o palabras clave (configurables en cada proyecto)
    const targetProject = this.findProjectForText(text);

    if (targetProject) {
      let cleanTitle = text
        .replace(/^nexus,?\s*/i, '')
        .replace(/^agregar?\s+(al\s+proyecto\s+de\s+[a-záéíóúñ\s]+\s+que\s+)/i, '')
        .replace(/^agregar?\s+(a\s+[a-záéíóúñ\s]+\s+que\s+)/i, '')
        .trim();
      if (cleanTitle.length < 3) cleanTitle = text;
      cleanTitle = cleanTitle.charAt(0).toUpperCase() + cleanTitle.slice(1);

      this.mandarATarea(targetProject, { title: cleanTitle, dueAt: item.dueAt, origen: item, alFinal: true });

      this.deletePensaderoItem(item.id);
      this.saveState();
      this.render();
      this.triggerDopamineReward();
      this.triggerShockwave();

      this.showToast(`✨ Enviado a ${targetProject.name}: "${cleanTitle.slice(0, 40)}"`, () => this.openKanbanProject(targetProject.id), 'Ver');
      return;
    }

    // 2. Si no es un proyecto, clasificar en categoría/color de humo correspondiente
    const local = CapturaParser.classifyLocal(text, { memory: this.state.settings?.classifierMemory });
    if (!local.matched) {
      this.showToast('🤔 No encontré pistas claras. Elige el color en la tarjeta y lo recordaré.');
      return;
    }
    item.classifiedBy = { by: 'local', reasons: local.reasons, confidence: local.confidence };
    this.changeThoughtCategory(item.id, local.category, { source: 'auto' });
    this.triggerDopamineReward();
    const meta = SMOKE_PALETTE[local.category];
    this.showToast(`✨ ${meta.icon} ${meta.name} · por «${local.reasons.join('», «')}»`);
  },

  // --- CLASIFICACIÓN / TRASLADO POR COMANDO DE VOZ ---
  async dispatchThoughtByVoice(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      const choice = await this.pedirTexto({
        titulo: '¿A dónde lo mando?',
        mensaje: 'El dictado por voz no está disponible en este navegador. Escribe un proyecto o una categoría.',
        placeholder: 'Ej.: nombre de un proyecto, Urgente, Vida, Luego',
        aceptar: 'Mover'
      });
      if (choice) this.processVoiceThoughtDispatch(item.id, choice);
      return;
    }

    try {
      const rec = new SpeechRec();
      rec.lang = this.idiomaDictado();
      rec.continuous = false;
      rec.interimResults = false;

      this.avisar(`🎙️ Habla ahora: di a qué proyecto o categoría mover «${item.content.slice(0, 35)}…» (ej.: «a Vida», «urgente», o el nombre de un proyecto)`);

      rec.onresult = (e) => {
        const transcript = e.results[0][0].transcript;
        this.processVoiceThoughtDispatch(item.id, transcript);
      };

      rec.onerror = (e) => {
        console.warn("Speech dispatch error:", e);
        const aviso = typeof NexusVoz !== 'undefined' ? NexusVoz.mensajeError(e?.error) : '';
        if (aviso) this.showToast(aviso);
      };

      rec.start();
    } catch(err) {
      console.error("SpeechRec start error:", err);
    }
  },

  processVoiceThoughtDispatch(target, voiceText) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const lower = voiceText.toLowerCase();

    const targetProject = this.findProjectForText(voiceText);

    if (targetProject) {
      const isNext = lower.includes('próximo') || lower.includes('proximo') || lower.includes('hoy') || lower.includes('foco');
      const col = isNext ? 'proximo' : 'buzon';
      this.mandarATarea(targetProject, { title: item.content, column: col, dueAt: item.dueAt, origen: item, alFinal: true });

      this.deletePensaderoItem(item.id);
      this.saveState();
      this.render();
      this.triggerDopamineReward();
      this.avisar(`🎙️ «${voiceText}»: agregado a ${targetProject.emoji || '🎯'} ${targetProject.name} como ${col === 'proximo' ? 'Próximo paso' : 'Buzón'}.`);
      return;
    }

    const cat = this.categoriaDesdeVoz(lower);
    if (cat) {
      this.changeThoughtCategory(item.id, cat);
      const meta = SMOKE_PALETTE[cat];
      this.showToast(`🎙️ Por voz: ${meta.icon} ${meta.name}`);
    } else {
      this.autoClassifyThought(item.id);
    }
  },

  // Entiende los nombres que se ven (Urgente, Proyecto, Vida, Idea, Luego) y los colores antiguos
  categoriaDesdeVoz(texto) {
    const lower = CapturaParser.normalize(texto);
    const tiene = (...palabras) => palabras.some(p => (' ' + lower + ' ').includes(' ' + p + ' '));
    let cat = null;
    if (tiene('sin clasificar', 'general', 'libre')) cat = 'humo_general';
    else if (tiene('urgente', 'rojo', 'fuego')) cat = 'humo_rojo';
    else if (tiene('idea', 'oro', 'dorado')) cat = 'humo_dorado';
    else if (tiene('proyecto', 'deep work', 'codigo', 'azul', 'foco')) cat = 'humo_azul';
    else if (tiene('desahogo', 'soltar', 'blanco')) cat = 'humo_blanco';
    else if (tiene('luego', 'algun dia', 'congelar', 'ceniza')) cat = 'humo_ceniza';
    else if (tiene('salud', 'habito', 'verde')) cat = 'humo_verde';
    else if (tiene('persona', 'personas', 'llamar', 'morado', 'purpura')) cat = 'humo_purpura';
    else if (tiene('dinero', 'gasto', 'naranja')) cat = 'humo_naranja';
    else if (tiene('recado', 'tarea', 'pendiente')) cat = 'humo_tarea';
    else if (tiene('vida')) cat = 'humo_verde';
    return cat;
  },

  // opts.source 'auto' = lo decidió la app; cualquier otro cambio es una corrección del usuario y se aprende
  changeThoughtCategory(target, newCategory, opts = {}) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    if (opts.source !== 'auto' && newCategory !== 'humo_general' && item.content) {
      if (!this.state.settings) this.state.settings = {};
      this.state.settings.classifierMemory = CapturaParser.learn(this.state.settings.classifierMemory || {}, item.content, newCategory);
      item.classifiedBy = { by: 'usuario' };
    }

    const meta = SMOKE_PALETTE[newCategory] || SMOKE_PALETTE.humo_general;
    item.category = newCategory;
    item.cognitiveWeight = meta.cognitiveWeight || 'medio';
    item.module = meta.module || 'El Pensadero';
    item.updatedAt = new Date().toISOString();

    this.saveState();
    // Solo la lista: repintar toda la vista recreaba el orbe (un contexto WebGL nuevo cada vez)
    if (this.currentView === 'soltar' && typeof this.renderPensaderoItemsOnly === 'function') this.renderPensaderoItemsOnly();
    else this.render();
    this.setOrbeColor(newCategory);
    this.triggerShockwave();

    if (this.backendAvailable && item.id) {
      fetch(`${this.API_BASE}/pensadero/${item.id}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ category: newCategory, cognitiveWeight: item.cognitiveWeight })
      }).catch(() => {});
    }
  },

  isAutoClassifyEnabled() {
    return this.state.settings?.autoClassify !== false;
  },

  setAutoClassify(enabled) {
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.autoClassify = !!enabled;
    this.saveState();
    this.showToast(enabled ? '🧠 Nexus clasificará lo que sueltes sin color.' : 'Auto-clasificación desactivada.');
  },

  async nexusClassifyNewThought(itemId, text) {
    if (!this.isAutoClassifyEnabled()) return;
    let data;
    try {
      const res = await this.fetchNexus('/thought', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ text })
      });
      if (!res.ok) return;
      data = await res.json();
    } catch (e) {
      return; // Sin servicio Nexus: el pensamiento se queda "Sin clasificar", como siempre
    }
    if (!data || data.matched === false) return;
    const cat = NexusHiveBrainApp.NEXUS_TYPE_TO_SMOKE[data.thought_type];
    if (!cat || !SMOKE_PALETTE[cat]) return;

    // No pisar una decisión del usuario tomada mientras esperábamos la respuesta
    const item = (this.state.pensadero || []).find(p => p.id === itemId);
    if (!item || item.category !== 'humo_general') return;

    item.classifiedBy = { by: 'gemini' };
    this.changeThoughtCategory(itemId, cat, { source: 'auto' });
    const meta = SMOKE_PALETTE[cat];
    this.showToast(`🧠 Nexus lo clasificó como ${meta.icon} ${meta.name}`, () => {
      this.changeThoughtCategory(itemId, 'humo_general', { source: 'auto' });
    }, 'Deshacer');
  },

  async sendInputDirectToProject() {
    const jarvisInput = document.getElementById('pensadero-jarvis-input');
    const directInput = document.getElementById('pensadero-direct-dump-input');
    let text = (jarvisInput && jarvisInput.value.trim()) || (directInput && directInput.value.trim()) || '';

    if (!text) {
      text = await this.pedirTexto({
        titulo: 'Mandar a un proyecto',
        mensaje: 'Escribe el pensamiento, idea o tarea.',
        aceptar: 'Continuar',
        multilinea: true
      });
      if (!text || !text.trim()) return;
      text = text.trim();
    }

    const cat = document.getElementById('pensadero-cat-val')?.value || null;
    const [item] = this.captureThought(text, { source: 'directo', category: cat, skipSplit: true, silent: true });
    if (jarvisInput) jarvisInput.value = '';
    if (directInput) directInput.value = '';
    this.updateBadges();
    this.renderPensaderoDirectItems();
    if (item) this.quickDispatchThoughtToProject(item.id);
  },

  openDispatchThoughtModal(target) {
    this.quickDispatchThoughtToProject(target);
  },

  quickDispatchThoughtToProject(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const modal = document.getElementById('modal-dispatch-thought');
    const body = document.getElementById('dispatch-thought-body');
    if (!modal || !body) return;

    const projects = this.state.projects || [];
    const enEjecucionProjects = projects.filter(p => p.status === 'en_ejecucion');
    const activeProjects = projects.filter(p => p.status === 'activo');
    const otherProjects = projects.filter(p => p.status !== 'en_ejecucion' && p.status !== 'activo');

    body.innerHTML = `
      <div class="space-y-4">
        <div class="p-3.5 rounded-2xl bg-slate-950/80 border border-slate-800 text-xs text-slate-200">
          <span class="text-cyan-400 font-bold block mb-1">Pensamiento a direccionar:</span>
          <p class="font-medium text-sm leading-relaxed">${this.escapeHtml(item.content)}</p>
        </div>

        <!-- Opción: Crear Nuevo Proyecto Formal -->
        <div>
          <button data-on-click="${accion('convertirPensamientoEnProyectoYCerrar', item.id)}" 
            class="w-full p-3.5 rounded-2xl bg-gradient-to-r from-amber-600/30 to-amber-500/20 border border-amber-500/40 hover:bg-amber-500/30 text-amber-300 font-bold text-xs flex items-center justify-between transition active:scale-98 shadow-sm">
            <span class="flex items-center gap-2"><span>✨</span> Convertir en Proyecto Nuevo Completo</span>
            <span>→</span>
          </button>
        </div>

        <!-- Proyectos En Ejecución (Máx 3) -->
        ${enEjecucionProjects.length > 0 ? `
          <div>
            <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-rose-400 mb-2 flex items-center gap-1.5">
              <span>🔥</span> En Ejecución (Foco Inmediato)
            </h4>
            <div class="space-y-2">
              ${enEjecucionProjects.map(p => `
                <div class="p-3 rounded-2xl bg-slate-900 border border-rose-500/40 hover:border-rose-400 transition flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-base shrink-0">${this.escapeHtml(p.emoji || '📁')}</span>
                    <div class="text-left min-w-0">
                      <strong class="text-xs text-white block truncate">${this.escapeHtml(p.name)}</strong>
                      <span class="text-[10px] text-slate-400">${(p.tasks || []).length} tareas</span>
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button data-on-click="${accion('executeDispatchThought', item.id, p.id, 'buzon')}" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition active:scale-95" title="Enviar a Buzón de ideas" aria-label="Enviar a Buzón de ideas">
                      📥 Buzón
                    </button>
                    <button data-on-click="${accion('executeDispatchThought', item.id, p.id, 'proximo')}" class="px-2.5 py-1.5 rounded-xl bg-cyan-600/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-600/30 text-xs font-semibold transition active:scale-95" title="Enviar como Próximo Paso" aria-label="Enviar como Próximo Paso">
                      🎯 Próximo
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}

        <!-- Proyectos Activos (En Radar) -->
        <div>
          <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-cyan-400 mb-2 flex items-center gap-1.5">
            <span>⚡</span> Proyectos Activos (En Radar)
          </h4>
          ${activeProjects.length === 0 && enEjecucionProjects.length === 0 ? `
            <p class="text-xs text-slate-500 italic p-2">No hay proyectos activos en este momento.</p>
          ` : `
            <div class="space-y-2">
              ${activeProjects.map(p => `
                <div class="p-3 rounded-2xl bg-slate-900 border border-slate-800 hover:border-cyan-500/50 transition flex items-center justify-between gap-2">
                  <div class="flex items-center gap-2 min-w-0">
                    <span class="text-base shrink-0">${this.escapeHtml(p.emoji || '📁')}</span>
                    <div class="text-left min-w-0">
                      <strong class="text-xs text-white block truncate">${this.escapeHtml(p.name)}</strong>
                      <span class="text-[10px] text-slate-400">${(p.tasks || []).length} tareas</span>
                    </div>
                  </div>
                  <div class="flex items-center gap-1.5 shrink-0">
                    <button data-on-click="${accion('executeDispatchThought', item.id, p.id, 'buzon')}" class="px-2.5 py-1.5 rounded-xl bg-slate-800 hover:bg-slate-700 text-slate-200 text-xs font-semibold transition active:scale-95" title="Enviar a Buzón de ideas" aria-label="Enviar a Buzón de ideas">
                      📥 Buzón
                    </button>
                    <button data-on-click="${accion('executeDispatchThought', item.id, p.id, 'proximo')}" class="px-2.5 py-1.5 rounded-xl bg-cyan-600/20 text-cyan-300 border border-cyan-500/40 hover:bg-cyan-600/30 text-xs font-semibold transition active:scale-95" title="Enviar como Próximo Paso" aria-label="Enviar como Próximo Paso">
                      🎯 Próximo
                    </button>
                  </div>
                </div>
              `).join('')}
            </div>
          `}
        </div>

        <!-- Otros Proyectos (Hibernados / En Espera / Ideas) -->
        ${otherProjects.length > 0 ? `
          <div>
            <h4 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-500 mb-2">
              Otros Proyectos (Incubadora / Ideas)
            </h4>
            <div class="space-y-1.5 max-h-40 overflow-y-auto">
              ${otherProjects.map(p => `
                <div class="p-2.5 rounded-xl bg-slate-950/60 border border-slate-800 flex items-center justify-between gap-2">
                  <span class="text-xs text-slate-300 flex items-center gap-1.5 min-w-0 truncate">
                    <span class="shrink-0">${this.escapeHtml(p.emoji || '📁')}</span> <span class="truncate">${this.escapeHtml(p.name)}</span>
                  </span>
                  <button data-on-click="${accion('executeDispatchThought', item.id, p.id, 'buzon')}" class="px-2.5 py-1 rounded-lg bg-slate-800 hover:bg-slate-700 text-slate-300 text-xs font-semibold shrink-0 active:scale-95">
                    📥 Mandar a Buzón
                  </button>
                </div>
              `).join('')}
            </div>
          </div>
        ` : ''}
      </div>
    `;

    modal.classList.remove('hidden');
  },

  executeDispatchThought(target, projectId, column = 'buzon') {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const project = (this.state.projects || []).find(p => p.id === projectId);
    if (!project) return;

    this.mandarATarea(project, { title: item.content, column, dueAt: item.dueAt, origen: item, alFinal: true });

    // Eliminar del pensadero
    const idx = this.getPensaderoIndex(item.id);
    if (idx >= 0 && this.state.pensadero) {
      this.state.pensadero.splice(idx, 1);
    }

    this.deleteOnServer('pensadero', item.id); // encola si no hay red

    this.saveState();
    this.closeModal('modal-dispatch-thought');
    this.renderPensaderoItemsOnly();
    this.triggerDopamineReward();

    if (this.shaderEngine) {
      this.shaderEngine.pulseShockwave();
    }

    // Toast moderno no bloqueante con acción
    this.showToast(`🚀 Canalizado a ${project.name} (${column === 'proximo' ? 'Próximo Paso' : 'Buzón'})`, () => {
      this.openKanbanProject(project.id);
    }, 'Ver Tablero ➔');
  },

  // Puente Soltar → Agenda: el pensamiento pasa a un bloque de 30 min a su hora (si tiene una futura)
  // o en el primer hueco libre. Sale de Soltar como cuando se manda a un proyecto; Deshacer lo devuelve.
  // Desde «¿A la agenda?» llega la cita con su hora y duración («de 16 a 17:30»): es un evento, no un bloque.
  pensamientoAAgenda(target, { minutos = 0, inicioMs = null } = {}) {
    const item = this.getPensaderoItem(target);
    if (!item || !this.moduloActivo('agenda')) return;
    const due = item.dueAt ? new Date(item.dueAt).getTime() : NaN;
    let evento = null;
    if (minutos > 0 && Number(inicioMs) > Date.now()) {
      const titulo = typeof CapturaUniversal !== 'undefined' ? CapturaUniversal.clasificar(item.content, { agenda: true }).titulo : CapturaParser.quitarFecha(item.content);
      evento = this.armarEvento({ title: titulo || item.content, start: new Date(Number(inicioMs)).toISOString(), minutos });
      if (evento) { this.modGuardar('events', evento); this.programarAvisosAgenda(); }
    } else {
      evento = this.agendarBloque({ title: CapturaParser.quitarFecha(item.content), minutos: 30, inicioMs: Number.isFinite(due) && due > Date.now() ? due : null });
    }
    if (!evento) return;
    // El aviso del pensamiento sobra: ya avisa la Agenda
    if (item.dueAt && typeof this.quitarAvisos === 'function') this.quitarAvisos([item.id]).catch(() => {});
    const idx = this.getPensaderoIndex(item.id);
    this.deletePensaderoItem(item.id, { diferido: true });
    const cuando = this.textoAviso(evento.start).replace(' · ⏰ ', '');
    this.showToast(`🗓️ En tu agenda: ${cuando}`, () => this.undoableRestore(() => {
      this.modBorrar('events', evento.id);
      this.programarAvisosAgenda();
      this.cancelPendingDelete(item.id);
      this.state.pensadero.splice(Math.min(idx, this.state.pensadero.length), 0, { ...item, updatedAt: new Date().toISOString() });
      if (item.dueAt && new Date(item.dueAt).getTime() > Date.now() && this.backendAvailable) this.scheduleBackgroundPush(item.id, item.content, item.dueAt);
    }), 'Deshacer');
  },

  // Renderiza únicamente la lista de pensamientos sin reiniciar el canvas WebGL ni causar parpadeo blanco
  renderPensaderoItemsOnly() {
    this.actualizarCargaOrbe();
    const list = document.getElementById('pensadero-list');
    if (!list) {
      this.render();
      return;
    }

    // Mismo filtro que la vista completa (agrupa Vida y Luego); antes usaba las claves antiguas
    const items = (this.state.pensadero || []).filter(x => !x.inBaul);
    const filteredItems = this.pensamientosFiltrados(items, this.pensaderoSmokeFilter || 'all');

    list.innerHTML = this.htmlListaPensadero(filteredItems);
    this.updateBadges();
  },

  // Sistema de Toast flotante no-bloqueante
  showToast(message, actionCallback = null, actionText = 'Abrir') {
    let toast = document.getElementById('nexus-global-toast');
    if (!toast) {
      toast = document.createElement('div');
      toast.id = 'nexus-global-toast';
      toast.className = 'fixed bottom-20 md:bottom-8 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-2xl bg-slate-900/95 border border-cyan-500/40 text-white text-xs font-semibold shadow-2xl backdrop-blur-xl flex items-center gap-3 transition-all duration-300 opacity-0 translate-y-4 pointer-events-none';
      toast.setAttribute('role', 'status');
      toast.setAttribute('aria-live', 'polite');
      document.body.appendChild(toast);
    }

    // textContent: los mensajes incluyen texto del usuario (pensamientos, nombres de proyecto)
    toast.replaceChildren();
    const msgEl = document.createElement('span');
    msgEl.textContent = message;
    toast.appendChild(msgEl);

    if (actionCallback) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'px-2.5 py-1 rounded-xl bg-cyan-500 text-slate-950 font-bold hover:bg-cyan-400 transition';
      btn.textContent = actionText;
      btn.onclick = () => {
        toast.classList.add('opacity-0', 'translate-y-4', 'pointer-events-none');
        actionCallback();
      };
      toast.appendChild(btn);
    }

    toast.classList.remove('opacity-0', 'translate-y-4', 'pointer-events-none');
    toast.classList.add('opacity-100', 'translate-y-0');

    if (this._toastTimer) clearTimeout(this._toastTimer);
    this._toastTimer = setTimeout(() => {
      toast.classList.remove('opacity-100', 'translate-y-0');
      toast.classList.add('opacity-0', 'translate-y-4', 'pointer-events-none');
    }, actionCallback ? 6000 : 4000);
  },

  // Borrado con "Deshacer": el borrado en servidor es inmediato y deshacer lo recrea vía sync.
  undoableRestore(restoreFn) {
    restoreFn();
    this.saveState();
    this.render();
    if (this.backendAvailable) this.syncWithBackend(false);
  },

  deletePensaderoItemWithUndo(target) {
    const idx = this.getPensaderoIndex(target);
    const item = idx >= 0 ? this.state.pensadero[idx] : null;
    if (!item) return;
    this.deletePensaderoItem(target, { diferido: true });
    this.showToast('🧹 Pensamiento archivado', () => this.undoableRestore(() => {
      this.cancelPendingDelete(item.id);
      this.state.pensadero.splice(Math.min(idx, this.state.pensadero.length), 0, { ...item, updatedAt: new Date().toISOString() });
      if (item.dueAt && new Date(item.dueAt).getTime() > Date.now() && this.backendAvailable) this.scheduleBackgroundPush(item.id, item.content, item.dueAt);
    }), 'Deshacer');
  },

  deleteTaskWithUndo(projectId, taskId) {
    const project = this.state.projects.find(p => p.id === projectId);
    const tasks = project?.tasks || [];
    const idx = tasks.findIndex(t => t.id === taskId);
    if (idx < 0) return;
    const task = tasks[idx];
    this.deleteTask(projectId, taskId, { diferido: true });
    this.showToast(`🗑️ Tarea eliminada: "${(task.title || '').slice(0, 30)}"`, () => this.undoableRestore(() => {
      this.cancelPendingDelete(taskId);
      const p = this.state.projects.find(pr => pr.id === projectId);
      if (!p) return;
      if (!p.tasks) p.tasks = [];
      p.tasks.splice(Math.min(idx, p.tasks.length), 0, { ...task, updatedAt: new Date().toISOString() });
    }), 'Deshacer');
  },

  showNotification(message, type = 'info') {
    this.showToast(message);
  },

  // Tarjeta de pensamiento: una acción principal según el color, "Proyecto", borrar y el resto en "⋯".
  // Antes mostraba 8–10 botones y la fila "Mover a" con todos los proyectos: demasiadas decisiones a la vez.
  // Modal "Mandar a": convierte en proyecto y cierra el modal
  convertirPensamientoEnProyectoYCerrar(id) {
    this.convertPensaderoToProject(id);
    this.closeModal('modal-dispatch-thought');
  },

  // Select "Añadir a una lista o nota": ignora la opción vacía
  anadirPensamientoANotaElegida(id, notaId) {
    if (notaId) this.pensamientoANota(id, 'anadir', notaId);
  },

  renderPensaderoCard(item, idx) {
    const catMeta = SMOKE_PALETTE[item.category] || SMOKE_PALETTE.humo_general;
    const id = item.id;
    const btn = 'min-h-[44px] px-3 py-1.5 rounded-xl text-xs font-semibold flex items-center gap-1 shrink-0 transition active:scale-95';

    // Acción principal: la que corresponde a ese color
    const primaryByCategory = {
      humo_rojo: !item.isResolved ? { call: ['resolveRedSmoke', id], icon: '✓', label: 'Apagar', title: 'Apagar fuego' } : null,
      humo_blanco: { call: ['releaseWhiteSmoke', id], icon: '💨', label: 'Dejar ir', title: 'Dejar ir y olvidar sin culpa' },
      humo_dorado: { call: ['chewGoldSmoke', id], icon: '🍴', label: '15 min', title: 'Masticar en 3 micro-pasos de 15 min' },
      humo_tarea: { call: ['chewGoldSmoke', id], icon: '🍴', label: '15 min', title: 'Masticar en 3 micro-pasos de 15 min' },
      humo_azul: { call: ['scheduleDeepWorkBlock', id], icon: '💻', label: 'Bloque', title: 'Agendar bloque de Deep Work' },
      humo_verde: this.moduloActivo && this.moduloActivo('habitos')
        ? { call: ['convertirEnHabito', id], icon: '🌱', label: 'Hábito', title: 'Convertir en hábito (con racha flexible)' }
        : { call: ['registerHabitStreak', id], icon: '🌱', label: '+1 hoy', title: 'Contar que hoy lo hiciste' },
      humo_purpura: { call: ['openPersonalCRM', id], icon: '💜', label: 'Persona', title: 'Ver avatar de memoria antes de llamar' },
      humo_naranja: { call: ['registerFinancialFriction', id], icon: '💳', label: 'Gasto', title: 'Evaluar impacto y enfriar la compra' },
      humo_ceniza: item.hibernatedUntil
        ? { call: ['wakeThought', id], icon: '☀️', label: 'Despertar', title: 'Despertar pensamiento' }
        : { call: ['hibernateThought', id, 14], icon: '❄️', label: '14 días', title: 'Congelar 14 días' }
    };
    const primary = primaryByCategory[item.category]
      || { call: ['clasificarPensamiento', id], icon: '🎨', label: 'Clasificar', title: 'Clasificar: automático y, si no hay pistas, a mano' };

    // Proyecto: directo al sugerido si lo hay; si no, el selector
    const suggested = item.suggestedProjectId && (this.state.projects || []).find(p => p.id === item.suggestedProjectId);
    const projectBtn = suggested
      ? `<button data-on-click="${accion('executeDispatchThought', id, suggested.id, 'buzon')}" class="${btn} bg-cyan-600 hover:bg-cyan-500 text-white" title="Mandar al Buzón de ${this.escapeHtml(suggested.name)}">🚀 <span class="max-w-[110px] truncate">A ${this.escapeHtml(suggested.name)}</span></button>`
      : `<button data-on-click="${accion('quickDispatchThoughtToProject', id)}" class="${btn} bg-cyan-600 hover:bg-cyan-500 text-white" title="Mandar a un proyecto o convertir en proyecto" aria-label="Mandar a un proyecto o convertir en proyecto">🚀 Proyecto</button>`;


    return `
      <div class="p-4 rounded-2xl theme-card border ${item.category === 'humo_rojo' && !item.isResolved ? 'border-rose-500/60 bg-rose-950/10' : 'theme-border'} shadow-sm transition">
        <div class="flex items-center gap-2 mb-1.5 flex-wrap">
          <span class="text-xs px-2 py-0.5 rounded-full border ${catMeta.badgeClass}">${catMeta.icon} ${catMeta.name}</span>${etiquetaDe(item.category) ? `<span class="text-xs px-2 py-0.5 rounded-full border theme-border theme-text-muted">${etiquetaDe(item.category)}</span>` : ''}
          ${item.isPinned ? `<span class="text-xs text-amber-400 font-bold">📌 Fijado</span>` : ''}
          ${item.isResolved ? `<span class="text-xs text-emerald-400 font-bold">✓ Resuelto</span>` : ''}
          <span class="text-xs theme-text-muted">${new Date(item.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}</span>
        </div>
        <p class="text-base font-semibold leading-relaxed">${this.escapeHtml(item.content)}</p>
        ${this.captureChips(item)}
        ${this.etiquetasPensamiento(item).length ? `<p class="mt-1.5 text-[11px] theme-text-muted break-words">${this.etiquetasPensamiento(item).map(e => `#${this.escapeHtml(e)}`).join(' ')}</p>` : ''}
        ${item.amount ? `<p class="text-xs text-orange-400 mt-1">💳 Importe: $${this.escapeHtml(item.amount)}</p>` : ''}
        ${item.streakCount ? `<p class="text-xs text-emerald-400 mt-1">🔥 Racha: ${item.streakCount} días</p>` : ''}
        ${item.contactName ? `<p class="text-xs text-purple-300 mt-1">👤 ${this.escapeHtml(item.contactName)}</p>` : ''}
        ${item.hibernatedUntil ? `<p class="text-xs text-slate-400 mt-1">❄️ Hibernado hasta ${new Date(item.hibernatedUntil).toLocaleDateString('es-ES')}</p>` : ''}
        ${this.esImagenSegura(item.drawingData) ? `
          <div class="mt-2.5 rounded-2xl overflow-hidden border theme-border max-w-sm bg-slate-950/40 p-2 cursor-pointer hover:border-emerald-500/50 transition" data-on-click="${accion('loadDrawingIntoFreeform', id)}" title="Abrir en el Lienzo">
            <img src="${this.escapeHtml(item.drawingData)}" alt="Boceto del lienzo" class="w-full h-36 object-contain rounded-xl bg-slate-900/40" />
          </div>` : ''}

        <div class="mt-3 flex items-center gap-1.5 flex-wrap">
          <button data-on-click="${accion(...primary.call)}" class="${btn} theme-card-subtle border theme-border" title="${primary.title}">${primary.icon} ${primary.label}</button>
          ${projectBtn}
          <button data-on-click="${accion('deletePensaderoItemWithUndo', id)}" class="${btn} theme-card-subtle border theme-border theme-text-muted hover:text-rose-400" title="Archivar (se puede deshacer)" aria-label="Archivar">🗑️</button>

          <details class="relative ml-auto thought-more">
            <summary class="${btn} theme-card-subtle border theme-border cursor-pointer list-none" title="Más opciones" aria-label="Más opciones">⋯</summary>
            <div data-menu-pensamiento="${this.escapeHtml(id)}" class="thought-more-panel absolute right-0 z-30 mt-1 w-64 p-1.5 rounded-xl theme-card border theme-border shadow-2xl space-y-0.5" style="max-height:min(70vh,28rem);overflow-y:auto;overscroll-behavior:contain;-webkit-overflow-scrolling:touch;"></div>
          </details>
        </div>
      </div>
    `;
  },

  // Menú ⋯ de un pensamiento. Se pinta al abrirlo (no en cada tarjeta): lleva la lista de todas las notas y
  // de las tareas, y repetida en cada tarjeta hacía Soltar lentísimo (y el teclado con retraso) con muchos datos.
  htmlMenuPensamiento(item) {
    const id = item.id;
    const menuBtn = 'w-full min-h-[44px] text-left px-3 py-2 rounded-lg text-xs font-medium hover:bg-slate-500/15 flex items-center gap-2';
    // Extras del color que no son la acción principal
    const extras = [];
    if (item.category === 'humo_rojo') extras.push(`<button data-on-click="${accion('syncRedSmokeToGoogle', id, this.uriArg(item.content))}" class="${menuBtn}">📅 Agendar</button>`);
    if (item.category === 'humo_tarea') extras.push(`<button data-on-click="${accion('openScheduleEmailModal', id, item.content)}" class="${menuBtn}">⏰ Programar recordatorio</button>`);
    const notasVisibles = NotasCore.visibles(this.state.notas || []);
    return `
              <p class="px-3 pt-1.5 text-[11px] font-bold uppercase tracking-wide theme-text-muted">Convertir en</p>
              <button data-on-click="${accion('quickDispatchThoughtToProject', id)}" class="${menuBtn}">✅ Tarea de un proyecto…</button>
              ${this.moduloActivo('agenda') ? `<button data-on-click="${accion('pensamientoAAgenda', id)}" class="${menuBtn}">🗓️ Bloque en la Agenda</button>` : ''}
              <button data-on-click="${accion('pensamientoANota', id, 'nota')}" class="${menuBtn}">📝 Nota</button>
              <button data-on-click="${accion('pensamientoANota', id, 'lista')}" class="${menuBtn}">☑ Lista</button>
              ${notasVisibles.length ? `
                <label class="block px-3 pt-1 text-[11px] theme-text-muted">➕ Añadir a lista o nota</label>
                <select data-on-change="${accion('anadirPensamientoANotaElegida', id, '$value')}" class="w-full min-h-[40px] theme-card-subtle border theme-border text-xs rounded-lg px-2 py-1.5 mb-1 cursor-pointer" aria-label="Añadir a una lista o nota">
                  <option value="">Elegir…</option>
                  ${notasVisibles.map(n => `<option value="${this.escapeHtml(n.id)}">${n.kind === 'lista' ? '☑' : '📝'} ${this.escapeHtml(n.title || 'Sin título')}</option>`).join('')}
                </select>` : ''}

              <p class="px-3 pt-2 mt-1 border-t theme-border text-[11px] font-bold uppercase tracking-wide theme-text-muted">Organizar</p>
              <button data-on-click="${accion('openEditThoughtModal', id)}" class="${menuBtn}">✏️ Editar</button>
              <button data-on-click="${accion('clasificarAMano', id)}" class="${menuBtn}">🏷️ Proyecto, color y etiquetas…</button>
              <button data-on-click="${accion('togglePinPensadero', id)}" class="${menuBtn}">📌 ${item.isPinned ? 'Desfijar' : 'Fijar arriba'}</button>
              <label class="block px-3 pt-1 text-[11px] theme-text-muted">🎨 Color</label>
              <select data-on-change="${accion('changeThoughtCategory', id, '$value')}" class="w-full min-h-[40px] theme-card-subtle border theme-border text-xs rounded-lg px-2 py-1.5 mb-1 cursor-pointer" aria-label="Cambiar color del pensamiento">
                ${SMOKE_VISIBLE_KEYS.map(k => { const own = categoriaVisible(item.category) === k; return `<option value="${own ? item.category : k}" ${own ? 'selected' : ''}>${SMOKE_PALETTE[k].icon} ${SMOKE_PALETTE[k].name}</option>`; }).join('')}
              </select>
              ${this.renderSelectorPaso(item)}

              <details class="thought-more-sub mt-1 border-t theme-border pt-1">
                <summary class="${menuBtn} cursor-pointer list-none theme-text-muted">➕ Más ▾</summary>
                <div class="space-y-0.5 pt-0.5 pl-2 ml-2 border-l theme-border">
                  <button data-on-click="${accion('autoClassifyThought', id)}" class="${menuBtn}">✨ Sugerir color y proyecto</button>
                  <button data-on-click="${accion('dispatchThoughtByVoice', id)}" class="${menuBtn}">🎙️ Decidir por voz</button>
                  ${extras.join('')}
                  <button data-on-click="${accion('sendThoughtToBaul', id)}" class="${menuBtn}">🔒 Mover al Baúl</button>
                </div>
              </details>
    `;
  },

  // Rellena el menú ⋯ de una tarjeta al abrirlo
  rellenarMenuPensamiento(details) {
    const panel = details.querySelector(':scope > .thought-more-panel');
    if (!panel || panel.dataset.lleno) return;
    const item = this.getPensaderoItem(panel.getAttribute('data-menu-pensamiento'));
    if (!item) return;
    panel.innerHTML = this.htmlMenuPensamiento(item);
    panel.dataset.lleno = '1';
  },

  // Pensamiento -> nota o lista nueva, o añadido a una que ya existe. Sale del Pensadero (con Deshacer).
  pensamientoANota(target, modo, notaId) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    let nota;
    if (modo === 'anadir') {
      nota = this.buscarNota(notaId);
      if (!nota || !NotasCore.anadirTexto(nota, item.content)) return;
    } else {
      nota = NotasCore.desdePensamiento(item.content, modo === 'lista' ? 'lista' : 'nota');
      if (!nota) return;
      this.listaNotas().push(nota);
    }
    this.notaCambiada(nota, { meta: true });
    const idx = this.getPensaderoIndex(item.id);
    if (idx >= 0) this.state.pensadero.splice(idx, 1);
    this.deleteOnServer('pensadero', item.id);
    this.saveState();
    this.render();
    const texto = modo === 'anadir' ? `Añadido a ${nota.title || 'la nota'}.` : modo === 'lista' ? 'Ahora es una lista.' : 'Ahora es una nota.';
    this.showToast(`📝 ${texto}`, () => this.irANota(nota.id), 'Abrir');
  },

  togglePinPensadero(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    item.isPinned = !item.isPinned;
    item.updatedAt = new Date().toISOString(); // «Vaciar lista» respeta los 📌: los demás equipos tienen que saberlo
    this.state.pensadero.sort((a, b) => (b.isPinned ? 1 : 0) - (a.isPinned ? 1 : 0));
    this.saveState();
    if (this.currentView === 'soltar' && typeof this.renderPensaderoItemsOnly === 'function') this.renderPensaderoItemsOnly();
    else this.render();
    if (this.backendAvailable && item.id) {
      fetch(`${this.API_BASE}/pensadero/${encodeURIComponent(item.id)}`, {
        method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ isPinned: item.isPinned })
      }).catch(() => {}); // sin red lo sube el sync (updatedAt)
    }
  },

  // diferido: el borrado espera en la cola a que pase el plazo de «Deshacer» (ronda 2: si no, el
  // servidor deja una marca de borrado y el siguiente sync volvía a quitar lo restaurado).
  deletePensaderoItem(target, { diferido = false } = {}) {
    const idx = this.getPensaderoIndex(target);
    if (idx < 0 || !this.state.pensadero || idx >= this.state.pensadero.length) return;
    const item = this.state.pensadero[idx];
    this.state.pensadero.splice(idx, 1);
    this.saveState();
    this.render();

    if (diferido) this.borrarEnServidorDiferido('pensadero', item.id);
    else this.deleteOnServer('pensadero', item.id); // encola si no hay red
  },

  // "Vaciar lista": quita de Soltar todo lo que no está fijado (📌). Los fijados y los del Baúl se quedan.
  async clearPensaderoPrompts() {
    const antes = [...(this.state.pensadero || [])];
    const quitados = antes.filter(item => !item.isPinned && !item.inBaul).length;
    if (!quitados) { this.avisar('No hay pensamientos sin fijar que quitar.'); return; }
    const ok = await this.confirmar({
      titulo: `¿Vaciar ${quitados} pensamiento${quitados === 1 ? '' : 's'}?`,
      mensaje: 'Se quitan de la lista todos los pensamientos que no tienen 📌 Fijado. Los fijados y los del Baúl se quedan. Podrás deshacerlo unos segundos desde el aviso.',
      aceptar: 'Vaciar', peligro: true
    });
    if (!ok) return;
    const borrados = antes.filter(item => !item.isPinned && !item.inBaul);
    this.state.pensadero = antes.filter(item => item.isPinned || item.inBaul);
    this.saveState();
    this.render();
    // Borrado real en el servidor cuando ya pasó el plazo de «Deshacer». Va a la cola guardada
    // (pendingDeletes), así que sobrevive a cerrar la app y un sync en medio no lo adelanta.
    borrados.forEach(item => item.id && this.borrarEnServidorDiferido('pensadero', item.id, 8000));
    this.showToast(`🧹 ${quitados} pensamiento${quitados === 1 ? '' : 's'} sin fijar quitado${quitados === 1 ? '' : 's'}`, () => {
      borrados.forEach(item => this.cancelPendingDelete(item.id));
      this.state.pensadero = antes;
      this.saveState();
      this.render();
    }, 'Deshacer');
  },

  async convertPensaderoToProject(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    const activeCount = (this.state.projects || []).filter(p => p.status === 'activo').length;
    const initialStatus = activeCount >= 3 ? 'hibernado' : 'activo';

    const pName = await this.pedirTexto({ titulo: 'Nuevo proyecto', mensaje: 'Ponle un nombre corto.', valor: item.content.slice(0, 35), aceptar: 'Crear' });
    if (!pName || !pName.trim()) return;

    const newProject = {
      id: this.uid(),
      name: pName.trim(),
      emoji: item.category === 'humo_azul' ? '💻' : (item.category === 'humo_verde' ? '🌱' : (item.category === 'humo_purpura' ? '💜' : '✨')),
      color: item.category === 'humo_azul' ? '#3b82f6' : (item.category === 'humo_verde' ? '#10b981' : (item.category === 'humo_purpura' ? '#a855f7' : '#f59e0b')),
      objective: item.content,
      nextAction: `Primer micro-paso de: ${pName.trim()}`,
      nextActionType: 'hacer',
      status: initialStatus,
      energy: 'media',
      originThoughtId: item.id,
      originThoughtContent: item.content,
      lastActivity: new Date().toISOString(),
      logs: [],
      tasks: [
        {
          id: this.uid(),
          title: `Primer micro-paso de: ${pName.trim()}`,
          column: 'proximo',
          effort: 'S',
          isKickstart: true,
          originThoughtId: item.id,
          originThoughtContent: item.content,
          createdAt: new Date().toISOString()
        }
      ]
    };

    if (!this.state.projects) this.state.projects = [];
    this.state.projects.unshift(newProject);
    this.deletePensaderoItem(item.id);
    this.saveState();
    this.render();
    this.triggerDopamineReward();

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState(item.category);
      this.shaderEngine.pulseShockwave();
    }

    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/projects`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newProject)
      }).catch(() => {});
    }

    const askDeconstruct = await this.confirmar({
      titulo: '✨ Proyecto creado',
      mensaje: '¿Lo desglosamos ahora en micro-pasos de 15 minutos?',
      aceptar: 'Desglosar',
      cancelar: 'Ahora no'
    });
    if (askDeconstruct) {
      this.deconstructWithGemini(newProject.objective, newProject.id);
    } else {
      this.openKanbanProject(newProject.id);
    }
  },

  async assignPensaderoToProjectPrompt(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const projects = this.state.projects || [];
    if (projects.length === 0) {
      this.avisar('No hay proyectos creados.');
      return;
    }

    const options = projects.map((p, i) => `${i + 1}. ${p.emoji || '🎯'} ${p.name}`).join('\n');
    const res = await this.pedirTexto({
      titulo: '¿A qué proyecto?',
      mensaje: `${options}\n\nEscribe el número (1-${projects.length}).`,
      valor: '1',
      aceptar: 'Mandar'
    });
    if (!res) return;
    const pIndex = parseInt(res, 10) - 1;
    if (!isNaN(pIndex) && projects[pIndex]) {
      const p = projects[pIndex];
      this.mandarATarea(p, { title: item.content, dueAt: item.dueAt, origen: item, alFinal: true });
      this.deletePensaderoItem(item.id);
      this.saveState();
      this.render();
      this.triggerDopamineReward();
      this.avisar(`✓ Tarea en el Buzón de «${p.name}».`);
      this.openKanbanProject(p.id);
    }
  },
  // Pensamientos visibles con el filtro (color) activo. Los hibernados no salen en "Todos".
  pensamientosFiltrados(items, activeFilter) {
    const nowMs = Date.now();
    return items.filter(it => {
      if (activeFilter === 'all') {
        return !(it.category === 'humo_ceniza' && it.hibernatedUntil && it.hibernatedUntil > nowMs);
      }
      return categoriaVisible(it.category) === categoriaVisible(activeFilter);
    });
  },

  htmlListaPensadero(filteredItems) {
    return filteredItems.length === 0 ? `
              <div class="p-8 text-center rounded-3xl border border-dashed border-slate-800 bg-slate-950/40 text-slate-400">
                <span class="text-3xl block mb-2">💡</span>
                <p class="font-semibold text-sm">Tu espacio de Soltar está despejado en este filtro.</p>
                <p class="text-xs mt-1 text-slate-500">Escribe en el campo arriba para soltar pensamientos de inmediato.</p>
              </div>
            ` : filteredItems.map((item, idx) => this.renderPensaderoCard(item, idx)).join('');
  },

  // Al elegir color en el orbe, solo se repinta la lista de abajo (sin recargar la vista ni el orbe)
  refrescarListaPensadero() {
    const lista = document.getElementById('pensadero-list');
    if (!lista) return;
    const items = (this.state.pensadero || []).filter(x => !x.inBaul);
    lista.innerHTML = this.htmlListaPensadero(this.pensamientosFiltrados(items, this.pensaderoSmokeFilter || 'all'));
  },

  // Con el teclado del móvil abierto, el campo de Soltar queda a la vista
  mantenerVisibleAlEscribir(inp) {
    if (inp.dataset.visible) return;
    inp.dataset.visible = '1';
    const centrar = () => { if (document.activeElement === inp) inp.scrollIntoView({ block: 'center', behavior: 'smooth' }); };
    inp.addEventListener('focus', () => setTimeout(centrar, 300));
    if (window.visualViewport) {
      const alCambiar = () => { if (!inp.isConnected) return window.visualViewport.removeEventListener('resize', alCambiar); centrar(); };
      window.visualViewport.addEventListener('resize', alCambiar);
    }
  },

  // Menú "⋯" de las tarjetas: se coloca fijo dentro de la pantalla, hace scroll propio
  // (sin arrastrar la página) y se cierra si la página se desplaza.
  instalarMenusPensamiento() {
    if (this._menusPensamiento) return;
    this._menusPensamiento = true;
    const colocar = d => {
      const panel = d.querySelector(':scope > .thought-more-panel');
      const sum = d.querySelector(':scope > summary');
      if (!panel || !sum) return;
      const vv = window.visualViewport;
      const altoVista = vv ? vv.height : window.innerHeight;
      const anchoVista = window.innerWidth;
      const r = sum.getBoundingClientRect();
      const margen = 8;
      const ancho = Math.min(256, anchoVista - margen * 2);
      const abajo = altoVista - r.bottom - margen;
      const arriba = r.top - margen;
      const haciaArriba = abajo < 260 && arriba > abajo;
      Object.assign(panel.style, {
        position: 'fixed', zIndex: '60', marginTop: '0', width: `${ancho}px`,
        left: `${Math.max(margen, Math.min(r.right - ancho, anchoVista - ancho - margen))}px`, right: 'auto',
        top: haciaArriba ? 'auto' : `${r.bottom + 4}px`,
        bottom: haciaArriba ? `${window.innerHeight - r.top + 4}px` : 'auto',
        maxHeight: `${Math.max(160, (haciaArriba ? arriba : abajo) - 4)}px`
      });
    };
    document.addEventListener('toggle', e => {
      const d = e.target;
      if (!(d instanceof HTMLElement)) return;
      if (d.classList.contains('thought-more') && d.hasAttribute('open')) {
        this.rellenarMenuPensamiento(d);
        document.querySelectorAll('details.thought-more[open]').forEach(o => { if (o !== d) o.removeAttribute('open'); });
        colocar(d);
      } else if (d.classList.contains('thought-more-sub') && d.hasAttribute('open')) {
        // El submenú se abre dentro del mismo panel: se desplaza para que se vea entero
        d.querySelector(':scope > div')?.scrollIntoView({ block: 'nearest' });
      }
    }, true);
    document.addEventListener('scroll', e => {
      const t = e.target;
      if (t instanceof Element && t.closest('.thought-more-panel')) return;
      document.querySelectorAll('details.thought-more[open]').forEach(d => d.removeAttribute('open'));
    }, true);
    window.addEventListener('resize', () => document.querySelectorAll('details.thought-more[open]').forEach(colocar));
  },

  // Etiquetas propias del pensamiento (las pone el usuario; también pasan a la nota o lista al convertirlo)
  etiquetasPensamiento(item) {
    return NotasCore.limpiarEtiquetas(Array.isArray(item && item.labels) ? item.labels : []);
  },

  // Botón "Clasificar": primero lo automático (proyecto por palabras clave o color por pistas);
  // si no hay pistas, abre la clasificación a mano.
  clasificarPensamiento(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const text = (item.content || '').trim();
    const hayProyecto = !!this.findProjectForText(text);
    const local = CapturaParser.classifyLocal(text, { memory: this.state.settings?.classifierMemory });
    if (hayProyecto || local.matched) return this.autoClassifyThought(item.id);
    this.clasificarAMano(item.id);
  },

  // Clasificar o editar a mano (también después de crearlo): color, proyecto sugerido y etiquetas;
  // o convertirlo ya en tarea, nota o lista.
  clasificarAMano(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const proyectos = this.state.projects || [];
    const esc = v => this.escapeHtml(String(v == null ? '' : v));
    document.getElementById('dialogo-app')?.remove();
    const previo = document.activeElement;
    const capa = document.createElement('div');
    capa.id = 'dialogo-app';
    capa.className = 'fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4';
    capa.setAttribute('role', 'dialog');
    capa.setAttribute('aria-modal', 'true');
    capa.setAttribute('aria-labelledby', 'dialogo-app-titulo');
    const campo = 'w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500';
    const btnSec = 'min-h-[44px] px-3 rounded-xl text-sm font-semibold theme-card-subtle border theme-border hover:bg-slate-500/20 transition';
    capa.innerHTML = `
      <form class="w-full sm:max-w-md max-h-[90dvh] overflow-y-auto rounded-t-3xl sm:rounded-3xl theme-card border shadow-2xl p-5 space-y-4" style="overscroll-behavior:contain" novalidate>
        <h2 id="dialogo-app-titulo" class="font-display font-bold text-lg">🏷️ Clasificar pensamiento</h2>
        <p class="text-sm theme-text-muted break-words">${esc(item.content)}</p>
        <label class="block text-xs font-bold">🎨 Color
          <select name="color" class="${campo} mt-1">
            ${SMOKE_VISIBLE_KEYS.map(k => { const own = categoriaVisible(item.category) === k; return `<option value="${own ? esc(item.category) : k}" ${own ? 'selected' : ''}>${SMOKE_PALETTE[k].icon} ${SMOKE_PALETTE[k].name}</option>`; }).join('')}
          </select>
        </label>
        <label class="block text-xs font-bold">🚀 Proyecto
          <select name="proyecto" class="${campo} mt-1">
            <option value="">Sin proyecto (decidir luego)</option>
            ${proyectos.map(p => `<option value="${esc(p.id)}" ${p.id === item.suggestedProjectId ? 'selected' : ''}>${esc(p.emoji || '🎯')} ${esc(p.name)}</option>`).join('')}
          </select>
        </label>
        <label class="block text-xs font-bold"># Etiquetas
          <input name="etiquetas" type="text" maxlength="180" autocomplete="off" value="${esc(this.etiquetasPensamiento(item).join(', '))}" placeholder="Separadas por comas: casa, ideas" class="${campo} mt-1">
        </label>
        <div class="space-y-2">
          <p class="text-xs font-bold">Convertir ya en…</p>
          <div class="flex flex-wrap gap-2">
            <button type="button" data-dialogo="tarea" class="${btnSec}">✅ Tarea del proyecto</button>
            <button type="button" data-dialogo="nota" class="${btnSec}">📝 Nota</button>
            <button type="button" data-dialogo="lista" class="${btnSec}">☑ Lista</button>
          </div>
        </div>
        <div class="flex justify-end gap-2 pt-1">
          <button type="button" data-dialogo="no" class="min-h-[44px] px-4 rounded-xl text-sm font-semibold theme-text-muted hover:bg-slate-500/20 transition">Cancelar</button>
          <button type="submit" class="min-h-[44px] px-5 rounded-xl text-sm font-bold transition bg-cyan-500 hover:bg-cyan-400 text-slate-950">Guardar</button>
        </div>
      </form>`;
    const form = capa.querySelector('form');
    const cerrar = () => {
      capa.remove();
      document.removeEventListener('keydown', tecla, true);
      if (previo && typeof previo.focus === 'function' && previo.isConnected) previo.focus();
    };
    const tecla = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(); } };
    const aplicar = () => {
      const color = form.elements.color.value;
      const proyectoId = form.elements.proyecto.value;
      item.labels = NotasCore.limpiarEtiquetas(String(form.elements.etiquetas.value || '').split(','));
      item.suggestedProjectId = proyectoId || null;
      item.updatedAt = new Date().toISOString();
      if (color && color !== item.category) this.changeThoughtCategory(item.id, color);
      else { this.saveState(); this.render(); }
      if (this.backendAvailable && item.id) {
        fetch(`${this.API_BASE}/pensadero/${item.id}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ labels: item.labels, suggestedProjectId: item.suggestedProjectId })
        }).catch(() => {});
      }
      return proyectoId;
    };
    form.addEventListener('submit', ev => {
      ev.preventDefault();
      aplicar();
      cerrar();
      this.avisar('✓ Pensamiento clasificado');
    });
    capa.querySelectorAll('[data-dialogo]').forEach(b => b.addEventListener('click', () => {
      const que = b.getAttribute('data-dialogo');
      if (que === 'no') return cerrar();
      const proyectoId = aplicar();
      const etiquetas = this.etiquetasPensamiento(item);
      cerrar();
      if (que === 'tarea') {
        if (proyectoId) this.executeDispatchThought(item.id, proyectoId, 'buzon');
        else this.quickDispatchThoughtToProject(item.id);
      } else {
        const antes = new Set(this.listaNotas().map(n => n.id));
        this.pensamientoANota(item.id, que);
        const nota = this.listaNotas().find(n => !antes.has(n.id));
        if (nota && etiquetas.length) {
          nota.labels = NotasCore.limpiarEtiquetas([...(nota.labels || []), ...etiquetas]);
          this.notaCambiada(nota, { meta: true });
          this.saveState();
        }
      }
    }));
    capa.addEventListener('click', ev => { if (ev.target === capa) cerrar(); });
    document.addEventListener('keydown', tecla, true);
    document.body.appendChild(capa);
    setTimeout(() => form.elements.color.focus(), 30);
  },
});
