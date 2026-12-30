'use strict';
// Funciones con IA: desglose de metas, huecos en el calendario, reactivación, trabajo profundo y asistente Nexus.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // CAPACIDADES NUCLEARES: IA DECONSTRUCTION, GAP FILLING & REACTIVACIÓN
  // ==========================================
  openDeconstructModal(projectId = null, defaultGoal = '') {
    const p = projectId ? this.state.projects.find(x => x.id === projectId) : (this.state.projects.find(x => x.id === this.selectedKanbanProjectId) || this.state.projects.find(x => !x.inBaul));
    const targetGoal = defaultGoal || (p ? (p.objective || p.nextAction || p.name) : 'Meta general');
    this.deconstructWithGemini(targetGoal, p ? p.id : null);
  },

  async deconstructWithGemini(goalText, projectId) {
    const body = document.getElementById('ai-deconstruct-body');
    if (!body) return;

    const p = projectId ? this.state.projects.find(x => x.id === projectId) : null;
    const queryGoal = (goalText || (p ? (p.objective || p.name) : 'Meta')).trim();

    body.innerHTML = `
      <div class="py-10 flex flex-col items-center justify-center text-center space-y-3">
        <div class="w-10 h-10 border-3 border-amber-500 border-t-transparent rounded-full animate-spin"></div>
        <div>
          <p class="font-bold text-sm text-amber-300">Partiendo la meta en pasos pequeños…</p>
          <p class="text-[11px] theme-text-muted mt-1">Buscando un primer paso de menos de 5 minutos y los siguientes.</p>
        </div>
      </div>
    `;
    this.openModal('modal-ai-deconstruction');

    let data = null;
    try {
      const res = await fetch(`${this.NEXUS_API_BASE}/deconstruct`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ goal: queryGoal })
      });
      if (res.ok) {
        data = await res.json();
      }
    } catch (err) {
      console.warn("Nexus service not reached, using heuristic schema fallback", err);
    }

    if (!data || !data.kickstart_action) {
      data = {
        goal_title: queryGoal,
        kickstart_action: `Abrir el bloc de notas y titular "${queryGoal.slice(0, 35)}" (menos de 5 min)`,
        atomic_steps: [
          `Listar los 2 requisitos esenciales de ${queryGoal.slice(0, 25)}`,
          `Crear la estructura inicial sin buscar perfección`,
          `Hacer la primera parte concreta, sin buscar perfección`,
          `Revisar 10 min y apuntar lo logrado`
        ],
        estimated_total_minutes: 65,
        anti_optimism_notes: 'Incluye un 30% más de margen para descansos e imprevistos.'
      };
    }

    this.lastDeconstruction = { data, projectId: p ? p.id : null, goalText: queryGoal };
    this.renderAIDeconstructionResult(data, p);
  },

  renderAIDeconstructionResult(data, project) {
    const body = document.getElementById('ai-deconstruct-body');
    if (!body) return;

    const steps = data.atomic_steps || [];
    const firstTwo = steps.slice(0, 2);
    const remaining = steps.slice(2);
    const pId = project ? project.id : (this.selectedKanbanProjectId || ((this.state.projects.find(x => !x.inBaul) || {}).id || ''));
    const origen = data.ia ? 'Nexus' : 'Plantilla sin IA';

    // html``: el texto viene de la IA o de la meta escrita; se escapa siempre
    body.innerHTML = html`
      <div class="space-y-4">
        <!-- Header Meta -->
        <div class="p-3.5 rounded-2xl theme-card-subtle border theme-border flex items-center justify-between">
          <div>
            <span class="text-[10px] font-mono text-amber-400 font-bold uppercase tracking-wider block">Meta · ${origen}</span>
            <h4 class="font-display font-bold text-sm text-white">${data.goal_title || (project && project.name) || 'Tu meta'}</h4>
          </div>
          <div class="text-right">
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-amber-500/10 text-amber-300 border border-amber-500/30">
              ⏱️ ${data.estimated_total_minutes || 60}m reales (+30%)
            </span>
          </div>
        </div>

        <!-- 1. KICKSTART ACTION OBLIGATORIO (PRIMER PASO CLARO) -->
        <div class="p-4 rounded-2xl bg-gradient-to-r from-emerald-500/15 via-teal-500/10 to-cyan-500/15 border-2 border-emerald-500/50 shadow-lg shadow-emerald-500/10">
          <div class="flex items-center justify-between mb-1.5">
            <span class="text-xs font-mono font-extrabold uppercase tracking-wider text-emerald-400 flex items-center gap-1.5">
              <span>🚀</span> Primer paso (menos de 5 min)
            </span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-emerald-500/20 text-emerald-300 border border-emerald-500/30 font-bold">
              &lt; 5-10 min · Resistencia Cero
            </span>
          </div>
          <p class="text-sm font-bold text-white leading-snug mb-3">
            ${data.kickstart_action}
          </p>
          <button data-on-click="${accion('startKickstartInOneThing', pId, data.kickstart_action)}" class="w-full py-2.5 rounded-xl bg-emerald-500 hover:bg-emerald-400 text-slate-950 font-display font-extrabold text-xs shadow-md shadow-emerald-500/20 active:scale-95 transition flex items-center justify-center gap-2">
            <span>🎯</span> Arrancar YA en Modo Solo 1 Cosa
          </button>
        </div>

        <!-- 2. PASOS ATÓMICOS CON PROGRESSIVE DISCLOSURE (EVITA EL AGOBIO) -->
        <div class="space-y-2">
          <div class="flex items-center justify-between">
            <span class="text-xs font-bold text-slate-300 flex items-center gap-1.5">
              <span>🧩</span> Micro-pasos Inmediatos (15 a 20 min máx)
            </span>
            <span class="text-[10px] font-mono theme-text-muted">Desglose secuencial</span>
          </div>

          <div class="space-y-1.5">
            ${firstTwo.map((st, i) => html`
              <div class="p-2.5 rounded-xl theme-card-subtle border theme-border flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-lg bg-slate-800 text-amber-400 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                  ${i + 1}
                </span>
                <span class="text-xs text-slate-200 leading-snug flex-1">${st}</span>
                <span class="text-[10px] font-mono theme-text-muted shrink-0">15m</span>
              </div>
            `)}

            ${remaining.length > 0 ? html`
              <div id="ai-deconstruct-expanded-steps" class="hidden space-y-1.5 pt-1">
                ${remaining.map((st, i) => html`
                  <div class="p-2.5 rounded-xl theme-card-subtle border theme-border flex items-start gap-2.5">
                    <span class="w-5 h-5 rounded-lg bg-slate-800 text-slate-400 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      ${i + 3}
                    </span>
                    <span class="text-xs text-slate-200 leading-snug flex-1">${st}</span>
                    <span class="text-[10px] font-mono theme-text-muted shrink-0">15m</span>
                  </div>
                `)}
              </div>

              <button id="ai-deconstruct-toggle-btn" data-on-click="${accion('toggleExpandedDeconstructSteps')}" class="w-full py-1.5 text-center text-xs font-semibold theme-text-muted hover:text-white transition">
                👁️ Ver los ${remaining.length} pasos siguientes (ocultos para no saturarte) ↓
              </button>
            ` : ''}
          </div>
        </div>

        <!-- Nota Anti-Optimismo -->
        <div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/20 text-[11px] text-amber-300/90 flex items-center gap-2">
          <span>🛡️</span>
          <span><strong>Consejo Anti-Optimismo:</strong> ${data.anti_optimism_notes || 'Tiempos expandidos un +30% para proteger tu tranquilidad.'}</span>
        </div>

        <!-- Toolbar inferior -->
        <div class="flex items-center justify-end gap-2 pt-2 border-t theme-border">
          <button data-on-click="${accion('closeModal', 'modal-ai-deconstruction')}" class="px-4 py-2 rounded-xl theme-card-subtle border theme-border text-xs font-semibold hover:brightness-110">
            Cerrar
          </button>
          <button data-on-click="${accion('injectAtomicStepsToProject', pId)}" class="px-5 py-2 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold text-xs shadow-md transition flex items-center gap-1.5">
            <span>➕</span> Inyectar Micro-pasos al Kanban
          </button>
        </div>
      </div>
    `;
  },

  toggleExpandedDeconstructSteps() {
    const el = document.getElementById('ai-deconstruct-expanded-steps');
    const btn = document.getElementById('ai-deconstruct-toggle-btn');
    if (el && btn) {
      if (el.classList.contains('hidden')) {
        el.classList.remove('hidden');
        btn.textContent = 'Ocultar pasos profundos ↑';
      } else {
        el.classList.add('hidden');
        btn.textContent = '👁️ Ver pasos siguientes ↓';
      }
    }
  },

  startKickstartInOneThing(projectId, kickstartTitle) {
    let p = this.state.projects.find(x => x.id === projectId) || this.state.projects.find(x => !x.inBaul);
    if (!p) return;

    if (!p.tasks) p.tasks = [];
    const kickTask = {
      id: this.uid(),
      title: kickstartTitle,
      column: this.focoLleno && this.focoLleno() ? 'proximo' : 'enfoco', // el límite de 3 en foco vale también aquí
      effort: 'S',
      isKickstart: true,
      createdAt: new Date().toISOString()
    };
    p.tasks.unshift(kickTask);
    p.nextAction = kickstartTitle;
    p.lastActivity = new Date().toISOString();
    this.saveState();

    this.closeModal('modal-ai-deconstruction');
    this.openOneThingMode(p.id, kickTask.id);
  },

  injectAtomicStepsToProject(projectId) {
    const info = this.lastDeconstruction;
    if (!info || !info.data) return;

    let p = this.state.projects.find(x => x.id === projectId) || this.state.projects.find(x => !x.inBaul);
    if (!p) return;

    if (!p.tasks) p.tasks = [];

    // Inyectar pasos
    const steps = info.data.atomic_steps || [];
    steps.forEach((st, idx) => {
      p.tasks.push({
        id: this.uid(),
        title: st,
        column: idx === 0 ? 'proximo' : 'buzon',
        effort: 'S',
        createdAt: new Date().toISOString()
      });
    });

    this.saveState();
    this.triggerDopamineReward();
    this.closeModal('modal-ai-deconstruction');
    this.selectedKanbanProjectId = p.id;
    this.navigate('kanban');
    this.avisar(`✓ ${steps.length} micro-pasos añadidos al Kanban de "${p.name}"`);
  },

  // ==========================================
  // SINCRONIZACIÓN INTELIGENTE CON EL CALENDARIO (GAP FILLING & BUFFERS)
  // ==========================================
  // Agendar una tarea: duración realista (+30 %) con 15 min antes y después para cambiar de tarea.
  // Con la Agenda encendida propone el primer hueco libre y la guarda allí; Google Calendar queda como alternativa.
  openGapFillingModal(taskId, taskTitle, estimatedMinutes = 30, projectId = null) {
    const p = projectId ? this.state.projects.find(x => x.id === projectId) : (this.state.projects.find(x => x.id === this.selectedKanbanProjectId) || this.state.projects.find(x => !x.inBaul));
    const task = (p?.tasks || []).find(t => t.id === taskId) || { id: taskId, title: taskTitle || 'Micro-tarea' };
    const rawMinutes = parseInt(estimatedMinutes, 10) || 30;
    const sessionMinutes = Math.round(rawMinutes * 1.3 / 5) * 5;
    const total = sessionMinutes + 30;
    const conAgenda = typeof this.moduloActivo === 'function' && this.moduloActivo('agenda');

    let inicio = null;
    if (conAgenda) inicio = AgendaCore.primerHueco(this.modVivos('events'), Date.now(), total, this.opcionesHueco());
    if (inicio === null) {
      const manana = new Date();
      manana.setDate(manana.getDate() + 1);
      inicio = manana.setHours(10, 0, 0, 0);
    }
    const valor = typeof AgendaCore !== 'undefined' ? AgendaCore.paraInput(inicio) : '';

    const body = document.getElementById('gap-filling-body');
    if (!body) return;
    body.innerHTML = html`
      <div class="space-y-4">
        <div class="p-4 rounded-2xl theme-card-subtle border theme-border">
          ${p ? html`<p class="text-[11px] theme-text-muted">${p.emoji || '🎯'} ${p.name}</p>` : ''}
          <h4 class="font-display font-bold text-base">${task.title}</h4>
          <p class="text-xs theme-text-muted mt-1">${total} min: ${sessionMinutes} de trabajo (tu estimación de ${rawMinutes} + 30 %) y 15 min antes y después para cambiar de tarea.</p>
        </div>
        <label class="block text-xs font-semibold">${conAgenda ? 'Primer hueco libre en tu agenda' : 'Cuándo'}
          <input type="datetime-local" id="gap-filling-datetime" value="${valor}" class="mt-1 w-full min-h-[44px] px-3 rounded-xl theme-card border theme-border text-sm"></label>
        <div class="flex flex-wrap items-center justify-end gap-2 pt-1">
          <button type="button" data-on-click="${accion('closeModal', 'modal-gap-filling')}" class="min-h-[44px] px-4 rounded-xl theme-card-subtle border theme-border text-sm">Cancelar</button>
          ${conAgenda ? html`<button type="button" data-on-click="${accion('confirmGapFilling', p?.id || null, task.id, sessionMinutes, 'google')}" class="min-h-[44px] px-4 rounded-xl theme-card-subtle border theme-border text-sm">Google Calendar</button>` : ''}
          <button type="button" data-on-click="${accion('confirmGapFilling', p?.id || null, task.id, sessionMinutes, conAgenda ? 'agenda' : 'google')}" class="min-h-[44px] px-5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-sm">📅 ${conAgenda ? 'Guardar en mi agenda' : 'Abrir en Google Calendar'}</button>
        </div>
      </div>`;

    this.openModal('modal-gap-filling');
  },

  confirmGapFilling(projectId, taskId, sessionMinutes, destino = 'google') {
    const p = this.state.projects.find(x => x.id === projectId);
    const task = (p?.tasks || []).find(t => t.id === taskId);
    const inputDt = document.getElementById('gap-filling-datetime')?.value;
    const base = inputDt ? new Date(inputDt) : new Date();
    const baseMs = Number.isFinite(base.getTime()) ? base.getTime() : Date.now();
    const total = Number(sessionMinutes) + 30;
    const title = `⚡ ${task ? task.title : 'Micro-paso'}${p ? ` [${p.name}]` : ''}`;
    const details = `15 min para entrar, ${sessionMinutes} min de trabajo y 15 min para cerrar.${p?.objective ? `\n\nObjetivo: ${p.objective}` : ''}`;

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_azul');
      this.shaderEngine.pulseShockwave();
    }
    this.closeModal('modal-gap-filling');

    if (destino === 'agenda') {
      const evento = this.agendarBloque({ title, minutos: total, inicioMs: baseMs, nota: details });
      if (evento) { this.avisarBloqueAgendado(evento); return; }
    }
    this.abrirEnGoogle({ title, inicioMs: baseMs, finMs: baseMs + total * 60000, details });
    this.showNotification('📅 Bloque abierto en Google Calendar.', 'success');
  },

  // ==========================================
  // SISTEMA ANTI-ABANDONO: RESUMEN DE REACTIVACIÓN CON IA & PAUSA SIN CULPA
  // ==========================================
  async reactivateProjectWithGemini(projectId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;

    const body = document.getElementById('reactivation-briefing-body');
    if (!body) return;

    body.innerHTML = `
      <div class="py-10 flex flex-col items-center justify-center text-center space-y-3">
        <div class="w-10 h-10 border-3 border-purple-500 border-t-transparent rounded-full animate-spin"></div>
        <div>
          <p class="font-bold text-sm text-purple-300">Reconectando con tu motivación original sin culpa...</p>
          <p class="text-[11px] theme-text-muted mt-1">Recuperando dónde lo dejaste.</p>
        </div>
      </div>
    `;
    this.openModal('modal-reactivation-briefing');

    let data = null;
    const daysInactive = this.daysSince(p.lastActivity);
    try {
      const res = await fetch(`${this.NEXUS_API_BASE}/reactivate`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          projectName: p.name,
          context: p.objective || p.name,
          logs: (p.logs || []).slice(0, 3)
        })
      });
      if (res.ok) {
        data = await res.json();
      }
    } catch (err) {
      console.warn("Nexus reactivate service offline, using cognitive heuristic", err);
    }

    if (!data || !data.where_you_left_off) {
      const lastLog = (p.logs && p.logs.length > 0) ? p.logs[0].achievement : 'Fase inicial de definición';
      data = {
        project_name: p.name,
        where_you_left_off: lastLog,
        why_it_matters: p.objective || 'Este proyecto encarna una visión clave para simplificar tu trabajo.',
        exact_next_step: p.nextAction || `Mirar 5 minutos dónde lo dejaste, sin presión.`,
        encouraging_insight: `Llevas ${daysInactive} días en pausa. Tu cerebro necesitaba recargar energía. Cero culpa; estás exactamente a tiempo.`
      };
    }

    body.innerHTML = html`
      <div class="space-y-4">
        <div class="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/30">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-mono font-bold uppercase text-purple-300 flex items-center gap-1.5">
              <span>${p.emoji || '🎯'}</span> ${p.name}
            </span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-900 border theme-border theme-text-muted">
              ${daysInactive} días en pausa · ${data.ia ? 'Nexus' : 'Plantilla sin IA'}
            </span>
          </div>
          <p class="text-xs text-purple-200/90 italic">
            "${data.encouraging_insight}"
          </p>
        </div>

        <div class="space-y-3">
          <div class="p-3.5 rounded-2xl theme-card-subtle border theme-border">
            <span class="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold block mb-1">
              1. ¿En qué te quedaste?
            </span>
            <p class="text-xs leading-relaxed text-slate-200">
              ${data.where_you_left_off}
            </p>
          </div>

          <div class="p-3.5 rounded-2xl theme-card-subtle border theme-border">
            <span class="text-[10px] font-mono uppercase tracking-wider text-amber-400 font-bold block mb-1">
              2. ¿Por qué era importante?
            </span>
            <p class="text-xs leading-relaxed text-slate-200">
              ${data.why_it_matters}
            </p>
          </div>

          <div class="p-3.5 rounded-2xl bg-emerald-500/10 border border-emerald-500/30">
            <span class="text-[10px] font-mono uppercase tracking-wider text-emerald-400 font-bold block mb-1">
              3. Siguiente paso
            </span>
            <p class="text-sm font-bold text-white leading-snug">
              ${data.exact_next_step}
            </p>
          </div>
        </div>

        <div class="flex flex-wrap items-center justify-end gap-2 pt-2">
          <button data-on-click="${accion('closeModal', 'modal-reactivation-briefing')}" class="px-4 py-2.5 rounded-xl theme-card-subtle border theme-border text-xs font-semibold hover:brightness-110">
            Cerrar
          </button>
          <button data-on-click="${accion('confirmReactivateProject', p.id, data.exact_next_step)}" class="px-5 py-2.5 rounded-xl bg-gradient-to-r from-purple-500 to-emerald-500 hover:from-purple-400 hover:to-emerald-400 text-slate-950 font-bold text-xs shadow-lg shadow-purple-500/25 active:scale-95 transition flex items-center gap-2">
            <span>🚀</span> Retomar con este paso
          </button>
        </div>
      </div>
    `;
  },

  confirmReactivateProject(projectId, nextAction) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;

    // El límite de 3 es para «En foco» (en_ejecucion), como en el Radar; volver a «Activo» no lo toca

    p.status = 'activo';
    p.nextAction = nextAction;
    p.lastActivity = p.updatedAt = new Date().toISOString();
    this.saveState();
    this.closeModal('modal-reactivation-briefing');
    this.openOneThingMode(p.id);
    this.showNotification(`🌱 Proyecto "${p.name}" reactivado sin culpa.`, 'success');
  },

  hibernateProjectWithoutGuilt(projectId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    p.status = 'hibernado';
    p.lastActivity = p.updatedAt = new Date().toISOString();
    this.saveState();
    this.render();
    this.showNotification(`❄️ "${p.name}" puesto en Pausa sin Culpa (hibernación). Tu energía puede concentrarse libremente.`, 'info');
  },

  openNexusInContext(projectId) {
    this.openJarvis(projectId);
  },

  // ==========================================
  // MODO TRABAJO PROFUNDO (DEEP WORK DRAWER / MODAL)
  // ==========================================
  openDeepWork(projectId, taskId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    const task = (p.tasks || []).find(x => x.id === taskId);
    if (!task) return;

    this.currentDeepWork = { projectId, taskId };

    document.getElementById('deepwork-task-title').textContent = task.title;
    document.getElementById('deepwork-project-badge').textContent = `${p.emoji || '🎯'} ${p.name}`;
    document.getElementById('deepwork-notes').value = task.notes || '';
    document.getElementById('deepwork-code').value = task.codeSnippet || '';
    document.getElementById('deepwork-is-bureaucratic').checked = !!task.isBureaucratic;

    this.renderDeepworkSubsteps(task);
    this.openModal('deepwork-modal');
  },

  // Los micro-pasos de Trabajo Profundo son los mismos de la tarea (task.steps, ver js/app/features/pasos.js)
  _deepworkTask() {
    const { projectId, taskId } = this.currentDeepWork || {};
    const found = this._tareaPorId(projectId, taskId);
    return found ? found.task : null;
  },

  renderDeepworkSubsteps(task) {
    const list = document.getElementById('deepwork-substeps-list');
    if (!list) return;

    const steps = PasosCore.normalizar(task.steps);
    if (steps.length === 0) {
      list.innerHTML = `<div class="p-3 text-center text-slate-500 italic rounded-xl border border-dashed theme-border">Sin micro-pasos. Añade pasos de ≤5 min para evitar la parálisis.</div>`;
      return;
    }

    list.innerHTML = steps.map((s, idx) => `
      <div class="flex items-center gap-2 p-2 rounded-xl theme-card-subtle border theme-border">
        <input type="checkbox" ${s.done ? 'checked' : ''} data-on-change="${accion('toggleDeepworkSubstep', idx)}" class="rounded text-sky-500 focus:ring-0 cursor-pointer" />
        <span class="text-xs flex-1 ${s.done ? 'line-through text-slate-500' : 'font-medium'}">${this.escapeHtml(s.text)}</span>
        <button data-on-click="${accion('removeDeepworkSubstep', idx)}" class="text-xs text-rose-400 hover:text-rose-300 font-bold px-1">✕</button>
      </div>
    `).join('');
  },

  async addDeepworkSubstep() {
    const text = await this.pedirTexto({ titulo: 'Nuevo micro-paso', mensaje: 'Algo concreto de 5 minutos o menos.', aceptar: 'Añadir' });
    if (!text || !text.trim()) return;
    const t = this._deepworkTask();
    if (!t) return;
    t.steps = PasosCore.normalizar([...(t.steps || []), { text }]);
    this._guardarPasos(t);
    this.renderDeepworkSubsteps(t);
  },

  toggleDeepworkSubstep(idx) {
    const t = this._deepworkTask();
    const s = t && PasosCore.normalizar(t.steps)[idx];
    if (!s) return;
    t.steps = PasosCore.alternar(PasosCore.normalizar(t.steps), s.id);
    if (t.steps[idx].done) this.triggerDopamineReward();
    this._guardarPasos(t);
    this.renderDeepworkSubsteps(t);
  },

  removeDeepworkSubstep(idx) {
    const t = this._deepworkTask();
    if (!t) return;
    const steps = PasosCore.normalizar(t.steps);
    steps.splice(idx, 1);
    t.steps = steps;
    this._guardarPasos(t);
    this.renderDeepworkSubsteps(t);
  },

  saveDeepworkCard() {
    const { projectId, taskId } = this.currentDeepWork;
    const p = this.state.projects.find(x => x.id === projectId);
    const t = p ? (p.tasks || []).find(x => x.id === taskId) : null;
    if (!t) return;

    t.notes = document.getElementById('deepwork-notes').value.trim();
    t.codeSnippet = document.getElementById('deepwork-code').value.trim();
    t.isBureaucratic = document.getElementById('deepwork-is-bureaucratic').checked;

    this.saveState();
    this.closeModal('deepwork-modal');
    this.render();
  },

  // --- RECOMPENSA ESPECIAL POR TAREAS BUROCRÁTICAS / ABURRIDAS ---
  completeBureaucraticTask(projectId, taskId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    const t = (p.tasks || []).find(x => x.id === taskId);
    if (!t) return;

    t.column = 'victorias';
    this.saveState();
    this.render();

    this.triggerDopamineReward();
    setTimeout(() => this.triggerDopamineReward(), 200);

    this.avisar(`🎉 ¡Victoria épica! Terminaste "${t.title}". Tu yo del futuro te lo agradece.`);
  },

  // ==========================================
  // ALGORITMO GAP FILLING (TIMEBLOCKING AUTOMÁTICO)
  // ==========================================
  async generateTimeblockForNextAction() {
    const actionInput = document.getElementById('checkout-next-action');
    let taskTitle = actionInput ? actionInput.value.trim() : '';
    const pId = document.getElementById('checkout-project-id')?.value || this.selectedKanbanProjectId;
    const p = this.state.projects.find(x => x.id === pId);

    if (!taskTitle && p) {
      taskTitle = p.nextAction;
    }
    if (!taskTitle) {
      taskTitle = await this.pedirTexto({ titulo: '¿Qué quieres agendar?', mensaje: 'El micro-paso que irá a tu calendario.', valor: 'Próxima acción clave', aceptar: 'Agendar' });
      if (!taskTitle) return;
    }

    // Próximo día laborable (mañana o lunes) desde las 10:00
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 1);
    if (targetDate.getDay() === 6) targetDate.setDate(targetDate.getDate() + 2);
    else if (targetDate.getDay() === 0) targetDate.setDate(targetDate.getDate() + 1);
    targetDate.setHours(10, 0, 0, 0);

    const eventTitle = `⚡ ${taskTitle}${p ? ` [${p.name}]` : ''}`;
    const eventDetails = `Bloque de foco de 90 min para el siguiente paso.\n\n🎯 ${taskTitle}\n☕ Al terminar, 15 min de descanso.`;

    // Con la Agenda encendida: primer hueco libre desde ese día, con aviso como cualquier evento
    // false: no había hueco y ya se ofreció elegir la hora
    const evento = this.agendarBloque({ title: eventTitle, minutos: 90, desdeMs: targetDate.getTime(), nota: eventDetails });
    if (evento) { this.avisarBloqueAgendado(evento); return; }
    if (evento === false) return;

    const endDate = new Date(targetDate.getTime() + 90 * 60 * 1000);
    this.abrirEnGoogle({ title: eventTitle, inicioMs: targetDate.getTime(), finMs: endDate.getTime(), details: eventDetails });

    // Descargar .ics (texto escapado y líneas CRLF, como pide RFC 5545)
    const f = d => d.toISOString().replace(/-|:|\.\d\d\d/g, '');
    const esc = AgendaCore.escICS;
    const icsContent = ['BEGIN:VCALENDAR', 'VERSION:2.0', 'PRODID:-//Nexus//Nexus//ES', 'BEGIN:VEVENT',
      `UID:${Date.now().toString(36)}@nexus`, `DTSTAMP:${f(new Date())}`, `SUMMARY:${esc(eventTitle)}`, `DESCRIPTION:${esc(eventDetails)}`,
      `DTSTART:${f(targetDate)}`, `DTEND:${f(endDate)}`, 'END:VEVENT', 'END:VCALENDAR'].map(AgendaCore.lineaICS).join('\r\n');
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `bloque_${taskTitle.slice(0, 20).replace(/[^\p{L}\p{N}]+/gu, '_')}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    this.avisar(`✓ Bloque: ${targetDate.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}, 10:00 (90 min). Se abrió Google Calendar y se descargó el .ics.`);
  },

  dictateField(fieldId) {
    const input = document.getElementById(fieldId);
    if (!input) return;

    const SpeechRec = window.SpeechRecognition || window.webkitSpeechRecognition;
    if (!SpeechRec) {
      input.focus();
      const origPlaceholder = input.placeholder;
      input.placeholder = "Dictado de voz no soportado en este navegador. Escribe aquí...";
      input.classList.add('ring-2', 'ring-amber-500');
      setTimeout(() => {
        input.placeholder = origPlaceholder;
        input.classList.remove('ring-2', 'ring-amber-500');
      }, 3500);
      return;
    }

    const rec = new SpeechRec();
    rec.lang = typeof this.idiomaDictado === 'function' ? this.idiomaDictado() : 'es-ES';
    rec.continuous = false;
    rec.interimResults = false;

    const origPlaceholder = input.placeholder;
    input.placeholder = "🎙️ Escuchando... Habla ahora...";
    input.classList.add('ring-2', 'ring-purple-500');

    rec.onresult = (e) => {
      const transcript = e.results[0][0].transcript;
      // Se añade al final también en los campos de una línea: si escribiste la mitad, no se pierde
      input.value = input.value ? (input.value.replace(/\s+$/, '') + ' ' + transcript) : transcript;
      // Como si se hubiera escrito: el borrador se guarda y el botón de enviar lo ve
      input.dispatchEvent(new Event('input', { bubbles: true }));
      input.focus();
    };

    rec.onend = () => {
      input.placeholder = origPlaceholder;
      input.classList.remove('ring-2', 'ring-purple-500');
    };

    rec.onerror = (e) => {
      input.placeholder = origPlaceholder;
      input.classList.remove('ring-2', 'ring-purple-500');
      // Antes se quedaba en silencio: en el móvil parecía que el 🎙️ no hacía nada
      const aviso = typeof NexusVoz !== 'undefined' ? NexusVoz.mensajeError(e?.error) : '';
      if (aviso) this.showToast(aviso);
    };

    try {
      rec.start();
    } catch (e) {
      input.placeholder = origPlaceholder;
      input.classList.remove('ring-2', 'ring-purple-500');
      this.showToast('🎙️ No se pudo empezar a dictar. Prueba otra vez o escríbelo.');
    }
  },

  syncRedSmokeToGoogle(id, encodedText) {
    const text = decodeURIComponent(encodedText);
    const title = `🔴 ${text}`;
    const details = `Pendiente urgente de Soltar.\n\nCreado: ${new Date().toLocaleString('es-ES')}`;
    const desdeMs = Date.now() + 60 * 60 * 1000;

    const evento = this.agendarBloque({ title, minutos: 30, desdeMs, nota: details });
    if (evento) { this.avisarBloqueAgendado(evento); return; }
    if (evento === false) return;
    this.abrirEnGoogle({ title, inicioMs: desdeMs, finMs: desdeMs + 30 * 60000, details });
    this.avisar('✓ Se abrió Google Calendar para agendar este pendiente.');
  },

  releaseWhiteSmoke(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;

    if (this.state.settings?.sound) {
      try {
        const ctx = new (window.AudioContext || window.webkitAudioContext)();
        if (ctx.state === 'suspended') { ctx.resume(); }
        const osc = ctx.createOscillator();
        const gain = ctx.createGain();
        osc.type = 'triangle';
        osc.frequency.setValueAtTime(600, ctx.currentTime);
        osc.frequency.exponentialRampToValueAtTime(150, ctx.currentTime + 0.6);
        gain.gain.setValueAtTime(0.04, ctx.currentTime);
        gain.gain.exponentialRampToValueAtTime(0.001, ctx.currentTime + 0.6);
        osc.connect(gain);
        gain.connect(ctx.destination);
        osc.start();
        osc.stop(ctx.currentTime + 0.6);
      } catch(e) {}
    }

    this.deletePensaderoItem(item.id);
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_blanco');
      this.shaderEngine.pulseShockwave();
    }
    this.avisar('💨 Pensamiento soltado. Tu cabeza queda más libre, sin culpa.');
  },

  async chewGoldSmoke(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const step1 = await this.pedirTexto({ titulo: 'Micro-paso 1 de 3', mensaje: '15 min, inmediato y sin fricción.', valor: `Definir alcance básico de: ${item.content.slice(0, 30)}`, aceptar: 'Siguiente' });
    if (!step1) return;
    const step2 = await this.pedirTexto({ titulo: 'Micro-paso 2 de 3', mensaje: '15 min.', valor: 'Buscar 2 referencias o herramientas existentes', aceptar: 'Siguiente' });
    const step3 = await this.pedirTexto({ titulo: 'Micro-paso 3 de 3', mensaje: '15 min.', valor: 'Hacer prototipo mínimo viable', aceptar: 'Listo' });

    const steps = [step1, step2, step3].filter(Boolean);
    steps.forEach((s, i) => {
      this.state.pensadero.unshift({
        id: this.uid(),
        content: `[Paso ${i+1}/3 - 15m] ${s}`,
        category: 'humo_dorado',
        cognitiveWeight: 'ligero',
        module: 'Proyectos Oro',
        isPinned: false,
        isResolved: false,
        createdAt: new Date().toISOString()
      });
    });
    this.saveState();
    this.render();
    this.triggerDopamineReward();
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_dorado');
      this.shaderEngine.pulseShockwave();
    }
    this.avisar(`✓ Idea dividida en ${steps.length} micro-pasos de 15 min. Ahora es fácil empezar.`);
  },

  scheduleDeepWorkBlock(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const manana = new Date();
    manana.setDate(manana.getDate() + 1);
    const desdeMs = manana.setHours(10, 0, 0, 0);
    const title = `💻 Foco: ${item.content}`;
    const details = '15 min para entrar, 2 horas de foco y 15 min para cerrar.';

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_azul');
      this.shaderEngine.pulseShockwave();
    }

    const evento = this.agendarBloque({ title, minutos: 150, desdeMs, nota: details });
    if (evento) { this.avisarBloqueAgendado(evento); return; }
    if (evento === false) return;
    this.abrirEnGoogle({ title, inicioMs: desdeMs, finMs: desdeMs + 150 * 60000, details });
    this.avisar('✓ Bloque de 2 h abierto en Google Calendar, con 15 min de margen antes y después.');
  },

  // Sin el módulo Hábitos: cuenta una vez por día (antes sumaba cada toque y hablaba de «días seguidos»)
  registerHabitStreak(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    const hoy = new Date().toDateString();
    if (item.lastCompleted && new Date(item.lastCompleted).toDateString() === hoy) {
      this.avisar('🌱 Hoy ya está contado. Para rachas de verdad, enciende Hábitos en Repasar → Ajustes → Módulos.');
      return;
    }
    item.streakCount = (item.streakCount || 0) + 1;
    item.lastCompleted = new Date().toISOString();
    this.saveState();
    this.render();
    this.triggerDopamineReward();
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_verde');
      this.shaderEngine.pulseShockwave();
    }
    this.avisar(`🌱 +1 hoy. Llevas ${item.streakCount} ${item.streakCount === 1 ? 'vez' : 'veces'}.`);
  },

  openPersonalCRM(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    // Antes, sin datos de contacto, mostraba una persona y un contexto inventados como si fueran reales.
    // Ahora usa solo lo que escribiste; el módulo Personas (ver docs/ECOSISTEMA_HIVEBRAIN.md) traerá fichas completas.
    const name = item.contactName || item.content;
    const context = item.contactContext || 'Sin notas todavía. Añade detalles al pensamiento (temas, familia, ideas de regalo) para tenerlos a mano.';
    this.avisar(`💜 ${name}: ${context} 💡 Llama o manda un audio breve ahora.`);
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_purpura');
    }
  },

  // «💳 Gasto» de un pensamiento naranja: lo apunta en Finanzas rápidas (sin presupuestos ni moneda fija)
  // o lo congela 72 h para decidir con calma. Un solo sitio para el dinero: js/app/modulos/finanzas.js.
  async registerFinancialFriction(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    if (typeof this.apuntarGasto !== 'function' || typeof FinanzasCore === 'undefined') return;
    if (!this.moduloActivo('finanzas')) {
      const encender = await this.confirmar({
        titulo: 'Los gastos viven en Finanzas rápidas',
        mensaje: 'Enciende el módulo para apuntar este gasto y ver por dónde se va el dinero. Sin presupuestos ni números rojos.',
        aceptar: 'Encender', cancelar: 'Ahora no'
      });
      if (!encender) return;
      this.setModuloActivo('finanzas', true);
    }
    this.finanzasPreparar();
    const leido = FinanzasCore.interpretar(item.content) || {};
    const res = await this.pedirTexto({
      titulo: '¿Cuánto cuesta?',
      mensaje: `💳 ${String(item.content || '').slice(0, 80)} · importe en ${FinanzasCore.getMoneda()}.`,
      valor: leido.amount ? String(leido.amount) : '',
      placeholder: '65',
      aceptar: 'Seguir'
    });
    if (res === null) return;
    // Miles con punto o coma («1.200», «1,200») y calculadora («45+20»): la misma lectura que en Finanzas
    const amount = FinanzasCore.soloImporte(res) || 0;
    if (!amount) { this.avisar('No veo el importe. Escribe solo el número, p. ej. 65.'); return; }

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_naranja');
      this.shaderEngine.pulseShockwave();
    }

    const compra = await this.confirmar({
      titulo: '¿Ya lo compraste o lo congelas?',
      mensaje: `${FinanzasCore.dinero(amount)}. Si ya lo compraste, queda apuntado en Finanzas rápidas. Si lo congelas, vuelve en 72 h para que decidas con calma.`,
      aceptar: 'Apuntar gasto',
      cancelar: 'Congelar 72 h'
    });

    if (!compra) {
      item.category = 'humo_ceniza';
      item.hibernatedUntil = Date.now() + 3 * 86400000; // 72 h para enfriar la compra
      this.saveState();
      this.render();
      this.avisar('❄️ Gasto congelado 72 h. Luego decides si de verdad lo necesitas.');
      return;
    }
    const gasto = this.apuntarGasto({ amount, note: leido.note || String(item.content || '').slice(0, 80) });
    if (!gasto) { this.avisar('No pude apuntar ese importe.'); return; }
    this.deletePensaderoItem(item.id);
  },

  hibernateThought(target, days = 14) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    item.category = 'humo_ceniza';
    item.hibernatedUntil = Date.now() + days * 86400000;
    this.saveState();
    this.render();
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_ceniza');
    }
    this.avisar(`❄️ Pensamiento hibernado ${days} días. Ya no ocupa tu pantalla.`);
  },

  wakeThought(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    item.hibernatedUntil = null;
    item.category = 'humo_dorado';
    this.saveState();
    this.render();
    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_dorado');
      this.shaderEngine.pulseShockwave();
    }
    this.avisar('☀️ Pensamiento despertado y devuelto a Proyectos Oro.');
  },

  sendPensaderoToFreeform(target) {
    const item = this.getPensaderoItem(target);
    if (!item) return;
    this.navigate('freeform');
    setTimeout(() => {
      if (this.freeform && this.freeform.ctx) {
        this.freeform.ctx.font = 'bold 16px sans-serif';
        this.freeform.ctx.fillStyle = '#f8fafc';
        this.freeform.ctx.fillText(item.content.slice(0, 50), 60, 60);
        this.saveFreeformState();
      }
    }, 150);
  },

  changeKanbanProject(projectId) {
    this.selectedKanbanProjectId = projectId;
    this.render();
  },

  // Abre el tablero de ese proyecto, sin pantallas intermedias
  openKanbanProject(projectId) {
    this.selectedKanbanProjectId = projectId;
    this.hacerMode = 'tablero';
    this.navigate('hacer');
  },

  // Arrastrar y soltar del tablero. Llegan por delegación (data-on-drag*), así que la columna
  // se busca desde el elemento, no con currentTarget.
  handleDragStart(e, taskId) {
    e.dataTransfer.setData('text/plain', taskId);
    e.target.classList?.add('card-dragging');
  },

  handleDragEnd(e) {
    e.target.classList?.remove('card-dragging');
    document.querySelectorAll('.kanban-col').forEach(col => col.classList.remove('drag-over'));
  },

  handleDragOver(e) {
    e.preventDefault();
    e.target.closest?.('.kanban-col')?.classList.add('drag-over');
  },

  handleDragLeave(e) {
    e.target.closest?.('.kanban-col')?.classList.remove('drag-over');
  },

  handleDrop(e, targetColumn) {
    e.preventDefault();
    e.target.closest?.('.kanban-col')?.classList.remove('drag-over');
    const taskId = e.dataTransfer.getData('text/plain');
    this.moveTaskToColumn(this.selectedKanbanProjectId, taskId, targetColumn);
  },

  // Devuelve true si la tarea quedó en la columna pedida. El límite de foco cuenta toda la cuenta
  // (tareasEnFoco en js/app/views/hacer.js), igual que el servidor.
  // opciones.sinAviso: sin el aviso «Hecha · Deshacer» (quien llama ofrece su propio deshacer).
  // opciones.sinPreguntar: al pasar a Esperando no pregunta a quién.
  moveTaskToColumn(projectId, taskId, targetColumn, opciones = {}) {
    const project = this.state.projects.find(p => p.id === projectId);
    if (!project) return false;
    const task = (project.tasks || []).find(t => t.id === taskId);
    if (!task) return false;
    if (task.column === targetColumn) return true;

    if (targetColumn === 'enfoco' && this.focoLleno(taskId)) {
      this.openModal('modal-wip-warning');
      return false;
    }

    // «Hecho» siempre por el mismo sitio: recompensa, doneAt, repetir y Deshacer (js/app/views/hacer.js)
    if (targetColumn === 'victorias') return !!this.marcarHecha(projectId, taskId, opciones);

    const salia = task.column;
    task.column = targetColumn;
    task.updatedAt = new Date().toISOString();
    const campos = { column: targetColumn };
    if (salia === 'victorias' && task.doneAt) {
      delete task.doneAt;
      campos.doneAt = null;
    }
    if (salia === 'esperando' && targetColumn !== 'esperando' && (task.waitingFor || task.followUpAt)) {
      task.waitingFor = null;
      task.followUpAt = null;
      campos.waitingFor = null;
      campos.followUpAt = null;
    }
    this.enviarTarea(task, campos);

    this.saveState();
    this.render();
    if (targetColumn === 'esperando' && !opciones.sinPreguntar) this.abrirEsperandoA(projectId, taskId);
    return true;
  },

  moveTaskPrev(projectId, taskId) {
    const order = ['congelador', 'buzon', 'proximo', 'enfoco', 'esperando', 'victorias'];
    const project = this.state.projects.find(p => p.id === projectId);
    if (!project) return;
    const task = project.tasks.find(t => t.id === taskId);
    if (!task) return;
    const idx = order.indexOf(task.column);
    if (idx > 0) {
      this.moveTaskToColumn(projectId, taskId, order[idx - 1]);
    }
  },

  moveTaskNext(projectId, taskId) {
    const order = ['congelador', 'buzon', 'proximo', 'enfoco', 'esperando', 'victorias'];
    const project = this.state.projects.find(p => p.id === projectId);
    if (!project) return;
    const task = project.tasks.find(t => t.id === taskId);
    if (!task) return;
    const idx = order.indexOf(task.column);
    if (idx < order.length - 1) {
      this.moveTaskToColumn(projectId, taskId, order[idx + 1]);
    }
  },

  promptAddTask(projectId, columnKey) {
    this.openCreateTaskModal(projectId, columnKey);
  },

  // opciones.diferido: el servidor se entera pasados unos segundos, para que «Deshacer» funcione
  // también allí (un borrado en servidor deja una marca que impide recrear la tarea).
  deleteTask(projectId, taskId, opciones = {}) {
    const project = this.state.projects.find(p => p.id === projectId);
    if (!project) return;
    project.tasks = (project.tasks || []).filter(t => t.id !== taskId);
    this.saveState();
    this.render();

    if (opciones.diferido) this.borrarEnServidorDiferido('task', taskId);
    else this.deleteOnServer('task', taskId); // encola si no hay red
  },
});
