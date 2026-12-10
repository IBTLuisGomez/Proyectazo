'use strict';
// Funciones con IA: desglose de metas, huecos en el calendario, reactivación, trabajo profundo y asistente Nexus.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // CAPACIDADES NUCLEARES: IA DECONSTRUCTION, GAP FILLING & REACTIVACIÓN
  // ==========================================
  openDeconstructModal(projectId = null, defaultGoal = '') {
    const p = projectId ? this.state.projects.find(x => x.id === projectId) : (this.state.projects.find(x => x.id === this.selectedKanbanProjectId) || this.state.projects[0]);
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
          <p class="font-bold text-sm text-amber-300">Desarmando la meta con Gemini...</p>
          <p class="text-[11px] theme-text-muted mt-1">Extrayendo Kickstart Action (&lt;10m) y micro-pasos de 15 a 20 minutos.</p>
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
          `Escribir la primera función o bloque concreto`,
          `Revisar 10 min y registrar logro en Bitácora`
        ],
        estimated_total_minutes: 65,
        anti_optimism_notes: 'Buffer +30% aplicado para contrarrestar la ceguera temporal habitual del TDAH.'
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
    const pId = project ? project.id : (this.selectedKanbanProjectId || (this.state.projects[0] ? this.state.projects[0].id : ''));

    body.innerHTML = `
      <div class="space-y-4">
        <!-- Header Meta -->
        <div class="p-3.5 rounded-2xl theme-card-subtle border theme-border flex items-center justify-between">
          <div>
            <span class="text-[10px] font-mono text-amber-400 font-bold uppercase tracking-wider block">Meta Analizada</span>
            <h4 class="font-display font-bold text-sm text-white">${data.goal_title || 'Meta TDAH'}</h4>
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
              <span>🚀</span> Primer Paso Claro (Kickstart Action)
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
            ${firstTwo.map((st, i) => `
              <div class="p-2.5 rounded-xl theme-card-subtle border theme-border flex items-start gap-2.5">
                <span class="w-5 h-5 rounded-lg bg-slate-800 text-amber-400 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                  ${i + 1}
                </span>
                <span class="text-xs text-slate-200 leading-snug flex-1">${st}</span>
                <span class="text-[10px] font-mono theme-text-muted shrink-0">15m</span>
              </div>
            `).join('')}

            ${remaining.length > 0 ? `
              <div id="ai-deconstruct-expanded-steps" class="hidden space-y-1.5 pt-1">
                ${remaining.map((st, i) => `
                  <div class="p-2.5 rounded-xl theme-card-subtle border theme-border flex items-start gap-2.5">
                    <span class="w-5 h-5 rounded-lg bg-slate-800 text-slate-400 font-mono text-[11px] font-bold flex items-center justify-center shrink-0 mt-0.5">
                      ${i + 3}
                    </span>
                    <span class="text-xs text-slate-200 leading-snug flex-1">${st}</span>
                    <span class="text-[10px] font-mono theme-text-muted shrink-0">15m</span>
                  </div>
                `).join('')}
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
    let p = this.state.projects.find(x => x.id === projectId) || this.state.projects[0];
    if (!p) return;

    if (!p.tasks) p.tasks = [];
    const kickTask = {
      id: this.uid(),
      title: kickstartTitle,
      column: 'enfoco',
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

    let p = this.state.projects.find(x => x.id === projectId) || this.state.projects[0];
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
  openGapFillingModal(taskId, taskTitle, estimatedMinutes = 30, projectId = null) {
    const p = projectId ? this.state.projects.find(x => x.id === projectId) : (this.state.projects.find(x => x.id === this.selectedKanbanProjectId) || this.state.projects[0]);
    const task = (p?.tasks || []).find(t => t.id === taskId) || { id: taskId, title: taskTitle || 'Micro-tarea' };

    const rawMinutes = parseInt(estimatedMinutes) || 30;
    const antiOptimismMinutes = Math.round(rawMinutes * 1.3); // +30% anti-optimism

    // Hueco mañana a las 10:00 AM
    const tomorrow = new Date();
    tomorrow.setDate(tomorrow.getDate() + 1);
    tomorrow.setHours(10, 0, 0, 0);
    const startIso = tomorrow.toISOString().slice(0, 16);

    const body = document.getElementById('gap-filling-body');
    if (!body) return;

    body.innerHTML = `
      <div class="space-y-4">
        <div class="p-4 rounded-2xl theme-card-subtle border theme-border">
          <div class="flex items-center gap-2 mb-1">
            <span class="text-xs font-mono font-bold uppercase text-blue-400">Tarea Seleccionada</span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-blue-500/20 text-blue-300">${p.emoji || '🎯'} ${this.escapeHtml(p.name)}</span>
          </div>
          <h4 class="font-display font-bold text-base text-white">${task.title}</h4>
        </div>

        <!-- Cálculo Anti-Ceguera Temporal -->
        <div class="grid grid-cols-3 gap-2.5 text-center">
          <div class="p-3 rounded-xl bg-slate-900/60 border border-slate-800">
            <span class="text-[10px] font-mono theme-text-muted uppercase block">Tu Estimación</span>
            <span class="text-sm font-bold text-slate-300">${rawMinutes} min</span>
          </div>
          <div class="p-3 rounded-xl bg-amber-500/10 border border-amber-500/30">
            <span class="text-[10px] font-mono text-amber-300 uppercase block">+30% IA Realista</span>
            <span class="text-sm font-bold text-amber-400">${antiOptimismMinutes} min</span>
          </div>
          <div class="p-3 rounded-xl bg-blue-500/10 border border-blue-500/30">
            <span class="text-[10px] font-mono text-blue-300 uppercase block">Buffers (15m + 15m)</span>
            <span class="text-sm font-bold text-blue-400">+30 min</span>
          </div>
        </div>

        <!-- Explicación de los Buffers TDAH -->
        <div class="p-3.5 rounded-2xl bg-blue-500/5 border border-blue-500/20 text-[11px] text-blue-200/90 space-y-1.5">
          <div class="flex items-center gap-2 font-bold text-blue-300">
            <span>🛡️</span> Colchón de Transición (Task Switching Protection)
          </div>
          <p>
            • <strong>15 min antes:</strong> Entrada suave, abrir archivos, poner café, sin prisa.<br>
            • <strong>${antiOptimismMinutes} min:</strong> Foco en la tarea con tolerancia anti-optimismo.<br>
            • <strong>15 min después:</strong> Descompresión y bitácora para no saltar quemado a la siguiente actividad.
          </p>
        </div>

        <!-- Configuración del Slot de Calendario (El Veto del Usuario) -->
        <div class="p-3.5 rounded-2xl theme-card-subtle border theme-border space-y-3">
          <div class="flex items-center justify-between">
            <label class="font-bold text-xs">Hueco sugerido en Google Calendar:</label>
            <span class="text-[10px] font-mono text-emerald-400">Algoritmo Gap Filling</span>
          </div>
          <input type="datetime-local" id="gap-filling-datetime" value="${startIso}" class="w-full px-3 py-2 rounded-xl theme-card border theme-border font-mono text-xs focus:ring-2 focus:ring-blue-500 outline-none" />
          <p class="text-[10px] theme-text-muted">
            El Veto del Usuario: Puedes modificar la fecha/hora libremente antes de sincronizar.
          </p>
        </div>

        <!-- Botones de Acción -->
        <div class="flex items-center justify-end gap-2.5 pt-2">
          <button data-on-click="${accion('closeModal', 'modal-gap-filling')}" class="px-4 py-2.5 rounded-xl theme-card-subtle border theme-border text-xs font-semibold hover:brightness-110">
            Cancelar
          </button>
          <button data-on-click="${accion('confirmGapFilling', p.id, task.id, antiOptimismMinutes)}" class="px-5 py-2.5 rounded-xl bg-blue-600 hover:bg-blue-500 text-white font-bold text-xs shadow-lg shadow-blue-500/25 active:scale-95 transition flex items-center gap-2">
            <span>📅</span> Añadir a Google Calendar
          </button>
        </div>
      </div>
    `;

    this.openModal('modal-gap-filling');
  },

  confirmGapFilling(projectId, taskId, sessionMinutes) {
    const p = this.state.projects.find(x => x.id === projectId);
    const task = (p?.tasks || []).find(t => t.id === taskId);
    const inputDt = document.getElementById('gap-filling-datetime')?.value;

    const baseTime = inputDt ? new Date(inputDt) : new Date();
    const bufferPrepMs = 15 * 60 * 1000;
    const sessionMs = sessionMinutes * 60 * 1000;
    const bufferDecompMs = 15 * 60 * 1000;

    const startTime = new Date(baseTime.getTime() + bufferPrepMs);
    const endTime = new Date(startTime.getTime() + sessionMs);

    const title = `⚡ [${p ? p.name : 'Hive Brain'}] ${task ? task.title : 'Micro-paso'}`;
    const details = `Bloque de Hiperfoco TDAH.\n• Buffer de entrada: 15 min antes (${baseTime.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})})\n• Sesión activa (+30% anti-optimismo): ${sessionMinutes} min\n• Buffer de descompresión: 15 min después (${endTime.toLocaleTimeString([], {hour: '2-digit', minute:'2-digit'})})\n\nObjetivo: ${p ? p.objective : ''}`;

    const formatGCal = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "");
    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${formatGCal(baseTime)}/${formatGCal(new Date(endTime.getTime() + bufferDecompMs))}&details=${encodeURIComponent(details)}`;

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_azul');
      this.shaderEngine.pulseShockwave();
    }

    window.open(gcalUrl, '_blank');
    this.closeModal('modal-gap-filling');
    this.showNotification('📅 Bloque con buffers de 15 min enviado a Google Calendar.', 'success');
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
          <p class="text-[11px] theme-text-muted mt-1">Consultando a Gemini para restaurar tu contexto en segundos.</p>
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
        exact_next_step: p.nextAction || `Abrir el repositorio y revisar el archivo principal 5 minutos sin presión.`,
        encouraging_insight: `Llevas ${daysInactive} días en pausa. Tu cerebro necesitaba recargar energía. Cero culpa; estás exactamente a tiempo.`
      };
    }

    body.innerHTML = `
      <div class="space-y-4">
        <div class="p-4 rounded-2xl bg-purple-500/10 border border-purple-500/30">
          <div class="flex items-center justify-between mb-2">
            <span class="text-xs font-mono font-bold uppercase text-purple-300 flex items-center gap-1.5">
              <span>${p.emoji || '🎯'}</span> ${this.escapeHtml(p.name)}
            </span>
            <span class="text-[10px] font-mono px-2 py-0.5 rounded-full bg-slate-900 border theme-border theme-text-muted">
              ${daysInactive} días en pausa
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
              3. Siguiente micro-paso exacto (Sin pensar)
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
            <span>🚀</span> Despertar y Lanzar Solo 1 Cosa
          </button>
        </div>
      </div>
    `;
  },

  confirmReactivateProject(projectId, nextAction) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;

    // Verificar WIP limit al reactivar
    const activeCount = this.state.projects.filter(x => x.status === 'activo' && x.id !== projectId).length;
    if (activeCount >= 3) {
      this.showToast('⚠️ Máximo 3 proyectos activos para no saturar tu mente. Pon uno en pausa antes de reactivar este.');
      return;
    }

    p.status = 'activo';
    p.nextAction = nextAction;
    p.lastActivity = new Date().toISOString();
    this.saveState();
    this.closeModal('modal-reactivation-briefing');
    this.openOneThingMode(p.id);
    this.showNotification(`🌱 Proyecto "${p.name}" reactivado sin culpa.`, 'success');
  },

  hibernateProjectWithoutGuilt(projectId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    p.status = 'hibernado';
    p.lastActivity = new Date().toISOString();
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

    // Buscar próximo día laborable (mañana o lunes) a las 10:00 AM
    const targetDate = new Date();
    targetDate.setDate(targetDate.getDate() + 1);
    if (targetDate.getDay() === 6) targetDate.setDate(targetDate.getDate() + 2);
    else if (targetDate.getDay() === 0) targetDate.setDate(targetDate.getDate() + 1);

    targetDate.setHours(10, 0, 0, 0);
    const endDate = new Date(targetDate.getTime() + 90 * 60 * 1000); // 90 min bloque

    const formatGCalDate = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "");
    const startStr = formatGCalDate(targetDate);
    const endStr = formatGCalDate(endDate);

    const eventTitle = `⚡ Hive Brain [${p ? p.name : 'Hive Brain'}]: ${taskTitle}`;
    const eventDetails = `Bloque de Trabajo Profundo protegido para TDAH.\n\n🎯 Tarea: ${taskTitle}\n🧵 Hilo de Ariadna: Micro-paso inmediato.\n☕ Buffer de 15 min al terminar para descansar la mente.\n\nGenerado por el algoritmo Gap-Filling de Hive Brain.`;

    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(eventTitle)}&dates=${startStr}/${endStr}&details=${encodeURIComponent(eventDetails)}`;

    // Abrir Google Calendar
    window.open(gcalUrl, '_blank');

    // Descargar .ics
    const icsContent = `BEGIN:VCALENDAR\nVERSION:2.0\nPRODID:-//Hive Brain//Hive Brain//ES\nBEGIN:VEVENT\nSUMMARY:${eventTitle}\nDESCRIPTION:${eventDetails.replace(/\n/g, '\\n')}\nDTSTART:${startStr}\nDTEND:${endStr}\nEND:VEVENT\nEND:VCALENDAR`;
    const blob = new Blob([icsContent], { type: 'text/calendar;charset=utf-8' });
    const link = document.createElement('a');
    link.href = URL.createObjectURL(blob);
    link.download = `timeblock_${taskTitle.slice(0, 20).replace(/\s+/g, '_')}.ics`;
    document.body.appendChild(link);
    link.click();
    link.remove();

    this.avisar(`✓ Bloque agendado: ${targetDate.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })}, 10:00 (90 min + 15 de margen). Se abrió Google Calendar y se descargó el .ics.`);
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
      if (input.tagName.toLowerCase() === 'textarea') {
        input.value = input.value ? (input.value + ' ' + transcript) : transcript;
      } else {
        input.value = transcript;
      }
    };

    rec.onend = () => {
      input.placeholder = origPlaceholder;
      input.classList.remove('ring-2', 'ring-purple-500');
    };

    rec.onerror = () => {
      input.placeholder = origPlaceholder;
      input.classList.remove('ring-2', 'ring-purple-500');
    };

    rec.start();
  },

  syncRedSmokeToGoogle(id, encodedText) {
    const text = decodeURIComponent(encodedText);
    const title = `🔴 URGENTE: ${text}`;
    const details = `Pendiente crítico de El Pensadero (Hive Brain / TDAH).\n\nCreado: ${new Date().toLocaleString('es-ES')}`;

    const now = new Date();
    const start = new Date(now.getTime() + 60 * 60 * 1000);
    const end = new Date(start.getTime() + 30 * 60 * 1000);
    const formatGCal = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "");
    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${formatGCal(start)}/${formatGCal(end)}&details=${encodeURIComponent(details)}`;

    window.open(gcalUrl, '_blank');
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
    const now = new Date();
    const slotDate = new Date(now.getTime() + 24 * 3600 * 1000);
    slotDate.setHours(10, 15, 0, 0); // 15 min buffer after 10:00
    const endDate = new Date(slotDate.getTime() + 2 * 3600 * 1000); // 2 hours

    const title = `💻 DEEP WORK: ${item.content}`;
    const details = `Bloque de Hiperfoco TDAH.\nBuffer de preparación: 15 min.\nSesión: 2 horas ininterrumpidas.\nBuffer de descompresión: 15 min.`;
    const formatGCal = (d) => d.toISOString().replace(/-|:|\.\d\d\d/g, "");
    const gcalUrl = `https://calendar.google.com/calendar/render?action=TEMPLATE&text=${encodeURIComponent(title)}&dates=${formatGCal(slotDate)}/${formatGCal(endDate)}&details=${encodeURIComponent(details)}`;

    if (this.shaderEngine) {
      this.shaderEngine.setSmokeState('humo_azul');
      this.shaderEngine.pulseShockwave();
    }

    window.open(gcalUrl, '_blank');
    this.avisar('✓ Bloque de 2 h abierto en Google Calendar, con 15 min de descanso antes y después.');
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
    const amount = Number(String(res).replace(/[^\d.,]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '').replace(',', '.'));
    if (!Number.isFinite(amount) || amount <= 0) { this.avisar('No veo el importe. Escribe solo el número, p. ej. 65.'); return; }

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

  openKanbanProject(projectId) {
    this.selectedKanbanProjectId = projectId;
    this.openDespegue(projectId);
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
  moveTaskToColumn(projectId, taskId, targetColumn) {
    const project = this.state.projects.find(p => p.id === projectId);
    if (!project) return false;
    const task = (project.tasks || []).find(t => t.id === taskId);
    if (!task) return false;
    if (task.column === targetColumn) return true;

    if (targetColumn === 'enfoco' && this.focoLleno(taskId)) {
      this.openModal('modal-wip-warning');
      return false;
    }

    task.column = targetColumn;
    task.updatedAt = new Date().toISOString();

    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/tasks/${taskId}/move`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ column: targetColumn })
      }).catch(() => {});
    }

    if (targetColumn === 'victorias') {
      if (task.isBureaucratic) {
        this.completeBureaucraticTask(projectId, taskId); // guarda y repinta
        return true;
      }
      this.triggerDopamineReward();
    }

    this.saveState();
    this.render();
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
