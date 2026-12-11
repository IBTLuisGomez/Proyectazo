'use strict';
// Ficha "Tareas" de Repasar: lista (por defecto) y tablero por proyecto.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).
//
// Reglas de esta vista:
// - Un solo límite de foco para toda la cuenta: LIMITE_FOCO tareas en «En foco», sumando todos
//   los proyectos (el servidor aplica la misma regla en server/store.py).
// - Dos vistas: Lista (todos) y Tablero (quien lleva varios proyectos). Nada más.
// - Un solo botón para ponerse con una tarea: «Empezar» (lleva a Ahora).
// - Todo texto del usuario pasa por escapeHtml y todo color por colorSeguro.

const LIMITE_FOCO = 3;

// Columnas en el orden del flujo. Las etiquetas son las que ve el usuario en toda la ficha.
const COLUMNAS_TAREA = [
  { key: 'congelador', label: 'Más tarde', icon: '❄️', desc: 'Fuera de la vista, sin culpa' },
  { key: 'buzon', label: 'Entrada', icon: '📥', desc: 'Lo que llega sin ordenar' },
  { key: 'proximo', label: 'Siguiente', icon: '🎯', desc: 'Listo para arrancar' },
  { key: 'enfoco', label: 'En foco', icon: '⚡', desc: `Máximo ${LIMITE_FOCO} en total` },
  { key: 'esperando', label: 'Esperando', icon: '⏳', desc: 'Depende de otra persona' },
  { key: 'victorias', label: 'Hecho', icon: '🏆', desc: 'Lo que ya cuenta' }
];

defineAppMethods({
  // Modo Zen del proyecto (lo usan otras vistas)
  openZenModeForProject(projectId, taskTitle) {
    this.openZenMode(this.state.projects.find(p => p.id === projectId), taskTitle);
  },

  // Color de proyecto válido para meterlo en un atributo style (evita inyectar CSS/HTML)
  colorSeguro(color, porDefecto = '#10b981') {
    return typeof color === 'string' && /^#[0-9a-fA-F]{3,8}$/.test(color.trim()) ? color.trim() : porDefecto;
  },

  // Tareas en foco en toda la cuenta (opcionalmente sin contar una)
  tareasEnFoco(excluirId = null) {
    let n = 0;
    (this.state.projects || []).forEach(p => (p.tasks || []).forEach(t => {
      if (t.column === 'enfoco' && t.id !== excluirId) n++;
    }));
    return n;
  },

  focoLleno(excluirId = null) {
    return this.tareasEnFoco(excluirId) >= LIMITE_FOCO;
  },

  // Días sin tocar una tarea: cuenta la última actividad, no la fecha de creación
  diasSinTocar(task) {
    return this.daysSince(task.updatedAt || task.createdAt);
  },

  estaEnfriandose(task) {
    return (task.column === 'enfoco' || task.column === 'proximo') && this.diasSinTocar(task) >= 7;
  },

  // ==========================================
  // FICHA TAREAS
  // ==========================================
  renderViewHacer(container) {
    if (!this.hacerMode) this.hacerMode = 'lista';
    if (!this.hacerProjectFilter) this.hacerProjectFilter = 'all';

    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    if (projects.length === 0) {
      container.innerHTML = `
        <div class="max-w-md mx-auto p-10 text-center rounded-3xl theme-card border theme-border space-y-4 my-8">
          <div class="w-16 h-16 mx-auto rounded-3xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-3xl" aria-hidden="true">⚡</div>
          <div>
            <h3 class="text-xl font-display font-extrabold">Sin proyectos aún</h3>
            <p class="text-xs theme-text-muted mt-1 max-w-xs mx-auto">Crea tu primer proyecto con un nombre y su primer paso. Lo demás puede esperar.</p>
          </div>
          <button data-on-click="${accion('openProjectModal')}" class="min-h-[44px] px-5 py-2.5 rounded-2xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-md transition flex items-center gap-2 mx-auto">
            <span>+</span> Crear proyecto
          </button>
        </div>
      `;
      return;
    }

    if (this.hacerMode === 'tablero') {
      this.renderViewKanbanTablero(container);
      return;
    }
    this.renderHacerListaEnfoque(container);
  },

  setHacerMode(mode) {
    this.hacerMode = mode === 'tablero' ? 'tablero' : 'lista';
    this.render();
  },

  // Botón 🔍 de la lista: abre o cierra la búsqueda (la búsqueda vacía no filtra)
  toggleHacerBusqueda() {
    this.hacerBuscarAbierto = !this.hacerBuscarAbierto;
    if (!this.hacerBuscarAbierto) this.hacerSearch = '';
    this.render();
    if (this.hacerBuscarAbierto) setTimeout(() => document.getElementById('hacer-buscar')?.focus(), 30);
  },

  setHacerSearch(q) {
    this.hacerSearch = String(q || '');
    this.render();
    // Mantener el cursor al final tras repintar
    const input = document.getElementById('hacer-buscar');
    if (input) { input.focus(); input.setSelectionRange(input.value.length, input.value.length); }
  },

  renderHacerListaEnfoque(container) {
    const esc = s => this.escapeHtml(s);
    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    let tasks = [];
    projects.forEach(p => (p.tasks || []).forEach(t => tasks.push({
      ...t,
      projectId: p.id,
      projectName: p.name,
      projectEmoji: p.emoji || '📁',
      projectColor: this.colorSeguro(p.color, '#3b82f6')
    })));

    if (this.hacerProjectFilter !== 'all') tasks = tasks.filter(t => t.projectId === this.hacerProjectFilter);
    const q = (this.hacerSearch || '').trim().toLowerCase();
    if (q) {
      tasks = tasks.filter(t => [t.title, t.notes, t.projectName].some(v => v && String(v).toLowerCase().includes(q)));
    }

    const enfocoTasks = tasks.filter(t => t.column === 'enfoco');
    const proximoTasks = tasks.filter(t => t.column === 'proximo');
    const esperandoTasks = tasks.filter(t => t.column === 'esperando');
    const buzonTasks = tasks.filter(t => t.column === 'buzon');
    const masTardeTasks = tasks.filter(t => t.column === 'congelador');
    // Lo hecho esta semana: da impulso sin crecer sin fin
    const hechasSemana = tasks.filter(t => t.column === 'victorias' && this.daysSince(t.updatedAt || t.createdAt) < 7).length;
    const totalFoco = this.tareasEnFoco();

    // Frase del límite, siempre con el número real (cuenta todos los proyectos)
    let focusBanner;
    if (totalFoco === 0) {
      focusBanner = `<div class="p-3.5 rounded-2xl theme-card border theme-border text-xs flex items-center gap-2">
          <span class="text-base" aria-hidden="true">💡</span>
          <span>Nada en foco. Elige una tarea de <strong>Siguiente</strong> y pulsa «Poner en foco».</span>
        </div>`;
    } else if (totalFoco < LIMITE_FOCO) {
      focusBanner = `<div class="p-3.5 rounded-2xl theme-card border border-cyan-500/30 text-xs flex items-center justify-between gap-3">
          <span><strong>${totalFoco} de ${LIMITE_FOCO} en foco.</strong> Una cosa a la vez es suficiente.</span>
          <button data-on-click="${accion('navigate', 'ahora')}" class="min-h-[40px] px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shrink-0 transition">Ir a Ahora</button>
        </div>`;
    } else {
      focusBanner = `<div class="p-3.5 rounded-2xl bg-amber-500/10 border border-amber-500/40 text-xs flex items-center justify-between gap-3">
          <span><strong>Foco completo (${totalFoco} de ${LIMITE_FOCO}).</strong> Termina una o déjala para más tarde antes de meter otra.</span>
          <button data-on-click="${accion('navigate', 'ahora')}" class="min-h-[40px] px-3 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 font-bold text-xs shrink-0 transition">Ir a Ahora</button>
        </div>`;
    }

    const seccion = (titulo, lista, vacio, enFoco = false) => `
      <section class="space-y-2 pt-1">
        <h2 class="text-sm font-bold flex items-center gap-2 font-display">${titulo}</h2>
        ${lista.length === 0
          ? (vacio ? `<div class="p-4 text-center rounded-2xl border border-dashed theme-border text-xs theme-text-muted">${vacio}</div>` : '')
          : `<div class="space-y-2">${lista.map(t => this.renderHacerCard(t, enFoco)).join('')}</div>`}
      </section>`;

    const plegable = (titulo, lista) => lista.length ? `
      <details class="rounded-2xl border theme-border theme-card-subtle p-3 text-xs">
        <summary class="font-bold theme-text-muted cursor-pointer select-none min-h-[32px] flex items-center">${titulo} (${lista.length})</summary>
        <div class="space-y-2 mt-3 pt-2 border-t theme-border">${lista.map(t => this.renderHacerCard(t, false)).join('')}</div>
      </details>` : '';

    // El tablero solo se ofrece a quien lo necesita: varios proyectos o muchas tareas
    const totalTareas = projects.reduce((n, p) => n + (p.tasks || []).length, 0);
    const ofrecerTablero = projects.length >= 2 || totalTareas > 10;

    container.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-4 py-2">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <h1 class="text-2xl font-display font-extrabold flex items-center gap-2"><span aria-hidden="true">⚡</span> Tareas</h1>
          <div class="flex items-center gap-2 flex-wrap">
            <select data-on-change="${accion('setHacerProjectFilter', '$value')}" aria-label="Filtrar por proyecto" class="min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold focus:outline-none">
              <option value="all" ${this.hacerProjectFilter === 'all' ? 'selected' : ''}>Todos los proyectos</option>
              ${projects.map(p => `<option value="${esc(p.id)}" ${p.id === this.hacerProjectFilter ? 'selected' : ''}>${esc(p.emoji || '🎯')} ${esc(p.name)}</option>`).join('')}
            </select>
            <button data-on-click="${accion('toggleHacerBusqueda')}" aria-pressed="${!!this.hacerBuscarAbierto}" class="min-h-[40px] w-10 px-2.5 rounded-xl theme-card-subtle border theme-border text-xs" title="Buscar en tareas" aria-label="Buscar en tareas">🔍</button>
            ${ofrecerTablero ? `
              <button data-on-click="${accion('setHacerMode', 'tablero')}" class="min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border font-semibold text-xs transition flex items-center gap-1.5">
                <span aria-hidden="true">📋</span> Tablero
              </button>` : ''}
            <button data-on-click="${accion('openCreateTaskModal')}" class="min-h-[40px] px-3.5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs shadow transition flex items-center gap-1">
              <span>+</span> Nueva tarea
            </button>
          </div>
        </div>

        ${this.hacerBuscarAbierto ? `
          <input id="hacer-buscar" type="search" value="${esc(this.hacerSearch || '')}" data-on-input="${accion('setHacerSearch', '$value')}"
            placeholder="Buscar por título, nota o proyecto" aria-label="Buscar en tareas"
            class="w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500" />
        ` : ''}

        ${focusBanner}

        ${seccion(`<span aria-hidden="true">⚡</span> En foco`, enfocoTasks, 'Nada en foco ahora.', true)}
        ${seccion(`<span aria-hidden="true">🎯</span> Siguiente (${proximoTasks.length})`, proximoTasks, q ? 'Nada coincide con la búsqueda.' : 'No hay siguientes pasos en este filtro.')}
        ${plegable('⏳ Esperando', esperandoTasks)}
        ${plegable('📥 Entrada', buzonTasks)}
        ${plegable('❄️ Más tarde', masTardeTasks)}

        ${hechasSemana ? `<p class="text-center pt-2 text-xs theme-text-muted">🏆 ${hechasSemana} ${hechasSemana === 1 ? 'tarea hecha' : 'tareas hechas'} esta semana</p>` : ''}
      </div>
    `;
  },

  renderHacerCard(t, isEnFoco = false) {
    const esc = s => this.escapeHtml(s);
    const tienePasos = (t.steps || []).length > 0;
    return `
      <div class="p-3.5 rounded-2xl theme-card border ${isEnFoco ? 'border-cyan-500/40 shadow-md' : 'theme-border'} flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition" style="border-left: 4px solid ${t.projectColor};">
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1 min-w-0">
            <span class="text-xs" aria-hidden="true">${esc(t.projectEmoji)}</span>
            <span class="text-[11px] font-bold theme-text-muted truncate">${esc(t.projectName)}</span>
            ${t.dueAt ? `<span class="text-[11px] px-1.5 rounded-full ${this.isDueTodayOrBefore(t.dueAt) ? 'bg-amber-500/15 text-amber-300' : 'theme-card-subtle theme-text-muted'}">📅 ${esc(this.formatDue(t.dueAt))}</span>` : ''}
          </div>
          <h3 class="text-sm font-bold hover:text-cyan-300 transition cursor-pointer" data-on-click="${accion('openEditTaskModal', t.projectId, t.id)}">${esc(t.title)}</h3>
          ${t.notes ? `<p class="text-xs theme-text-muted mt-0.5 line-clamp-1">${esc(t.notes)}</p>` : ''}
          ${this.renderPasosResumen(t.projectId, t)}
        </div>

        <div class="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          ${isEnFoco ? `
            <button data-on-click="${accion('setHeroTaskAndFocus', t.projectId, t.id)}" class="min-h-[40px] px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-sm transition">▶ Empezar</button>
          ` : t.column !== 'victorias' ? `
            <button data-on-click="${accion('promoteTaskToFoco', t.projectId, t.id)}" class="min-h-[40px] px-2.5 rounded-xl theme-card-subtle text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition">⚡ Poner en foco</button>
          ` : ''}
          ${t.column !== 'victorias' ? `
            <button data-on-click="${accion('completeTaskAsVictory', t.projectId, t.id, this.uriArg(t.title))}" class="min-h-[40px] px-2.5 rounded-xl bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs font-bold transition" aria-label="Marcar como hecha">✓ Hecha</button>
          ` : ''}
          <button data-on-click="${accion('breakTaskIntoSteps', t.projectId, t.id)}" class="min-h-[40px] w-10 rounded-xl theme-card-subtle border theme-border text-amber-300 text-xs transition" title="${tienePasos ? 'Ver micro-pasos' : 'Partir en micro-pasos de 5–15 min'}" aria-label="${tienePasos ? 'Ver micro-pasos' : 'Partir en micro-pasos'}">🪄</button>
          <button data-on-click="${accion('openEditTaskModal', t.projectId, t.id)}" class="min-h-[40px] w-10 rounded-xl theme-card-subtle border theme-border text-xs transition" title="Editar tarea" aria-label="Editar tarea">✏️</button>
          ${t.column !== 'congelador' && t.column !== 'victorias' ? `
            <button data-on-click="${accion('moveTaskToColumn', t.projectId, t.id, 'congelador')}" class="min-h-[40px] w-10 rounded-xl theme-card-subtle border theme-border theme-text-muted hover:text-sky-300 text-xs transition" title="Dejar para más tarde" aria-label="Dejar para más tarde">❄️</button>
          ` : ''}
        </div>
      </div>
    `;
  },

  setHacerProjectFilter(projId) {
    this.hacerProjectFilter = projId;
    this.render();
  },

  // «Empezar»: la pone en foco (si cabe) y abre Ahora con ella
  setHeroTaskAndFocus(projectId, taskId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    if (t.column !== 'enfoco' && !this.moveTaskToColumn(projectId, taskId, 'enfoco')) return;
    this.selectedKanbanProjectId = projectId;
    this.navigate('ahora');
  },

  promoteTaskToFoco(projectId, taskId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    if (this.moveTaskToColumn(projectId, taskId, 'enfoco')) {
      const titulo = String(t.title || '');
      this.showToast(`⚡ «${titulo.length > 28 ? titulo.slice(0, 28) + '…' : titulo}» en foco`);
    }
  },

  completeTaskAsVictory(projectId, taskId, taskTitle) {
    const decoded = decodeURIComponent(taskTitle || 'Tarea');
    this.completeSprintAndRegisterVictory(projectId, taskId, decoded);
  },

  renderViewKanban() {
    this.setHacerMode('tablero');
  },

  // ==========================================
  // TABLERO DE UN PROYECTO
  // ==========================================
  renderViewKanbanTablero(container) {
    const esc = s => this.escapeHtml(s);
    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    if (!this.selectedKanbanProjectId || !projects.find(p => p.id === this.selectedKanbanProjectId)) {
      this.selectedKanbanProjectId = projects[0].id;
    }
    const project = projects.find(p => p.id === this.selectedKanbanProjectId);
    const tasks = project.tasks || [];
    const color = this.colorSeguro(project.color);
    const iceboxCount = tasks.filter(t => t.column === 'congelador').length;
    const columns = COLUMNAS_TAREA.filter(c => c.key !== 'congelador' || this.showIcebox);
    const totalFoco = this.tareasEnFoco();
    // «Retomar» solo tiene sentido si el proyecto lleva una semana quieto
    const quieto = this.daysSince(project.lastActivity) >= 7;

    container.innerHTML = `
      <div class="mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div class="min-w-0">
          <div class="flex items-center gap-2 mb-1">
            <span class="w-3 h-3 rounded-full shrink-0" style="background:${color}" aria-hidden="true"></span>
            <select data-on-change="${accion('changeKanbanProject', '$value')}" class="text-xl sm:text-2xl font-display font-extrabold bg-transparent border-b theme-border pb-0.5 focus:outline-none cursor-pointer max-w-full" aria-label="Cambiar de proyecto">
              ${projects.map(p => `<option value="${esc(p.id)}" ${p.id === project.id ? 'selected' : ''} class="theme-card text-sm">${esc(p.emoji || '🎯')} ${esc(p.name)}</option>`).join('')}
            </select>
            ${totalFoco >= LIMITE_FOCO ? `<span class="text-[11px] px-2 py-0.5 rounded-full bg-amber-500/20 text-amber-300 border border-amber-500/30 font-bold">Foco completo (${totalFoco}/${LIMITE_FOCO})</span>` : ''}
          </div>
          ${project.objective ? `<p class="text-xs font-semibold mt-1">🎯 ${esc(project.objective)}</p>` : ''}
          ${project.description ? `<p class="text-xs theme-text-muted mt-1 max-w-2xl line-clamp-2 whitespace-pre-line" title="${esc(project.description)}">${esc(project.description)}</p>` : ''}
        </div>

        <div class="flex flex-wrap items-center gap-2">
          <button data-on-click="${accion('setHacerMode', 'lista')}" class="min-h-[40px] px-3.5 rounded-xl theme-card-subtle border theme-border font-bold text-xs transition">← Lista</button>
          ${quieto ? `
            <button data-on-click="${accion('reactivateProjectWithGemini', project.id)}" class="min-h-[40px] px-3.5 rounded-xl bg-emerald-500/10 hover:bg-emerald-500/20 text-emerald-400 border border-emerald-500/30 font-bold text-xs transition" title="Recordar en qué te quedaste y el siguiente paso">🌱 Retomar</button>
          ` : ''}
          <button data-on-click="${accion('openProjectModal', project.id)}" class="min-h-[40px] px-3.5 rounded-xl theme-card-subtle border theme-border font-bold text-xs transition" title="Editar nombre, objetivo, color y estado">✏️ Editar</button>
          <button data-on-click="${accion('openCheckout', project.id)}" class="min-h-[40px] px-3.5 rounded-xl theme-card-subtle border border-amber-500/40 text-amber-300 font-bold text-xs transition" title="Anotar qué lograste y cuál es el siguiente paso antes de dejarlo">⏸️ Pausar</button>
          <details class="task-tools relative">
            <summary class="min-h-[40px] px-3 flex items-center rounded-xl theme-card-subtle border theme-border font-semibold text-xs select-none" title="Más herramientas">⋯ Más</summary>
            <div class="absolute right-0 z-30 mt-2 p-2 w-64 rounded-2xl theme-card border theme-border shadow-xl flex flex-col gap-1.5">
              <button data-on-click="${accion('openDeconstructModal', project.id)}" class="w-full text-left min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold" title="Partir una meta en micro-pasos de 15 minutos">🪄 Partir una meta en pasos</button>
              ${!quieto ? `<button data-on-click="${accion('openDespegue', project.id)}" class="w-full text-left min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">🌱 Recordar dónde me quedé</button>` : ''}
              <button data-on-click="${accion('toggleIcebox')}" aria-pressed="${!!this.showIcebox}" class="w-full text-left min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">❄️ ${this.showIcebox ? 'Ocultar' : 'Ver'} «Más tarde» (${iceboxCount})</button>
              <button data-on-click="${accion('openNexusInContext', project.id)}" class="w-full text-left min-h-[40px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">🎙️ Capturar para este proyecto</button>
            </div>
          </details>
        </div>
      </div>

      <div class="kanban-board" style="--kb-cols:${columns.length}">
        ${columns.map(col => {
          const colTasks = tasks.filter(t => t.column === col.key);
          const lleno = col.key === 'enfoco' && totalFoco >= LIMITE_FOCO;
          return `
            <div class="theme-card-subtle rounded-2xl p-3 border theme-border flex flex-col min-h-[440px] transition-all kanban-col ${col.key === 'congelador' ? 'border-dashed' : ''}"
                 data-on-dragover="${accion('handleDragOver', '$event')}"
                 data-on-dragleave="${accion('handleDragLeave', '$event')}"
                 data-on-drop="${accion('handleDrop', '$event', col.key)}"
                 data-col="${col.key}">
              <div class="flex items-center justify-between pb-2 mb-2 border-b theme-border">
                <div>
                  <h4 class="text-xs font-bold"><span aria-hidden="true">${col.icon}</span> ${col.label}</h4>
                  <p class="text-[11px] theme-text-muted">${col.desc}</p>
                </div>
                <span class="text-xs font-mono px-2 py-0.5 rounded-full ${lleno ? 'bg-amber-500 text-slate-950 font-bold' : 'theme-card border theme-border theme-text-muted'}">${colTasks.length}</span>
              </div>
              <div class="flex-1 space-y-2">
                ${colTasks.map(t => this.renderTaskCard(project, t, col.key)).join('')}
                ${colTasks.length === 0 ? `<div class="p-6 text-center rounded-xl border border-dashed theme-border text-[11px] theme-text-muted">${col.key === 'congelador' ? 'Lo que no toca ahora, aquí no molesta' : 'Vacío'}</div>` : ''}
              </div>
              <div class="pt-2 mt-2 border-t theme-border">
                <button data-on-click="${accion('promptAddTask', project.id, col.key)}" class="w-full min-h-[40px] rounded-lg text-xs font-semibold theme-text-muted hover:brightness-125 transition">+ Añadir tarea</button>
              </div>
            </div>`;
        }).join('')}
      </div>
    `;
  },

  toggleIcebox() {
    this.showIcebox = !this.showIcebox;
    this.render();
  },

  // Lo usan Ahora y otras vistas: abre el modo Zen con una tarea
  launchZenForTask(projectId, taskId, taskTitle) {
    this.selectedKanbanProjectId = projectId;
    const decoded = decodeURIComponent(taskTitle || '');
    this.currentOneThingTask = { projectId, taskId, title: decoded };
    this.navigate('zen');
  },

  // Tarjeta del tablero. Las acciones se ven siempre en pantallas táctiles (ver .kanban-acciones en tema-claro.css)
  renderTaskCard(project, task, currentColumn) {
    const esc = s => this.escapeHtml(s);
    const projectId = typeof project === 'object' ? project.id : project;
    const projObj = typeof project === 'object' ? project : this.state.projects.find(p => p.id === projectId);
    const masterColor = this.colorSeguro(projObj && projObj.color);
    const ageDays = this.diasSinTocar(task);
    const isCooling = this.estaEnfriandose(task);

    return `
      <div class="relative p-3 rounded-xl theme-card border theme-border shadow-sm hover:border-brand-500/50 cursor-grab active:cursor-grabbing transition-all select-none group ${isCooling ? 'task-cooling' : ''}"
           style="border-left: 4px solid ${masterColor};"
           draggable="true"
           data-on-dragstart="${accion('handleDragStart', '$event', task.id)}"
           data-on-dragend="${accion('handleDragEnd', '$event')}">
        <div class="flex items-start justify-between gap-2">
          <div class="flex-1 min-w-0 cursor-pointer" data-on-click="${accion('openEditTaskModal', projectId, task.id)}">
            <p class="text-xs font-semibold leading-snug hover:text-emerald-400 transition">${esc(task.title)}</p>
            ${task.notes ? `<p class="text-[11px] theme-text-muted truncate mt-0.5">${esc(task.notes)}</p>` : ''}
            ${this.renderPasosResumen(projectId, task)}
          </div>
          <div class="kanban-acciones flex items-center gap-1 transition shrink-0">
            <button data-on-click="${accion('openEditTaskModal', projectId, task.id)}" class="w-8 h-8 rounded-lg theme-text-muted hover:text-cyan-400 text-xs" title="Editar tarea" aria-label="Editar tarea">✏️</button>
            <button data-on-click="${accion('deleteTaskWithUndo', projectId, task.id)}" class="w-8 h-8 rounded-lg theme-text-muted hover:text-rose-400 text-xs" title="Eliminar (se puede deshacer)" aria-label="Eliminar tarea">✕</button>
          </div>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap mt-1.5">
          ${isCooling ? `<span class="text-[11px] px-1.5 rounded-full theme-card-subtle theme-text-muted" title="Sin tocar desde hace ${ageDays} días">❄️ ${ageDays} días sin tocar</span>` : ''}
          ${task.dueAt ? `<span class="text-[11px] px-1.5 py-0.5 rounded-full ${this.isDueTodayOrBefore(task.dueAt) ? 'bg-amber-500/15 text-amber-300 border border-amber-500/30' : 'theme-card-subtle theme-text-muted'}">📅 ${esc(this.formatDue(task.dueAt))}</span>` : ''}
          ${task.isBureaucratic ? `<span class="badge-bureaucracy text-[11px] font-bold px-1.5 rounded-md" title="Trámite: cuenta doble al terminarlo">📑 Trámite</span>` : ''}
        </div>

        <div class="flex items-center justify-between mt-2 pt-2 border-t theme-border gap-1">
          <div class="flex items-center gap-1 min-w-0">
            <span class="text-[11px] font-mono px-1.5 py-0.5 rounded theme-card-subtle theme-text-muted" title="Tamaño">${esc(task.effort || 'M')}</span>
            <button data-on-click="${accion('breakTaskIntoSteps', projectId, task.id)}" class="w-8 h-8 rounded-lg text-xs theme-text-muted hover:text-amber-300" title="${(task.steps || []).length ? 'Ver micro-pasos' : 'Partir en micro-pasos de 5–15 min'}" aria-label="Micro-pasos">🪄</button>
            <details class="task-tools" data-on-dragstart="${accion('detenerEvento', '$event')}">
              <summary class="w-8 h-8 flex items-center justify-center rounded-lg text-xs theme-text-muted" title="Más">⋯</summary>
              <div class="absolute left-2 right-2 z-20 mt-1 p-2 rounded-xl theme-card border theme-border shadow-xl flex flex-col gap-1.5">
                <select data-on-change="${accion('moverTareaDesdeMenu', projectId, task.id, '$value')}" aria-label="Mover a" class="w-full min-h-[40px] px-2 rounded-lg theme-card-subtle border theme-border text-xs">
                  <option value="">Mover a…</option>
                  ${COLUMNAS_TAREA.filter(c => c.key !== currentColumn).map(c => `<option value="${c.key}">${c.icon} ${c.label}</option>`).join('')}
                </select>
                <div class="flex flex-wrap gap-1">
                  <button data-on-click="${accion('openGapFillingModal', task.id, task.title, ({ XS: 5, S: 15, M: 45, L: 90 })[task.effort] || 30, projectId)}" class="text-[11px] min-h-[44px] px-2 rounded-lg theme-card-subtle">📅 Agendar</button>
                  <button data-on-click="${accion('openScheduleEmailModal', task.id, task.title, projectId)}" class="text-[11px] min-h-[36px] px-2 rounded-lg theme-card-subtle">🔔 Recordar</button>
                  <button data-on-click="${accion('openDeepWork', projectId, task.id)}" class="text-[11px] min-h-[36px] px-2 rounded-lg theme-card-subtle">📝 Notas</button>
                </div>
              </div>
            </details>
          </div>
          ${currentColumn !== 'victorias' ? `
            <button data-on-click="${accion('moveTaskToColumn', projectId, task.id, 'victorias')}" class="min-h-[32px] px-2 rounded-lg bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500 hover:text-slate-950 text-xs font-bold transition" title="Marcar como hecha" aria-label="Marcar como hecha">✓</button>
          ` : ''}
        </div>
      </div>
    `;
  },

  moverTareaDesdeMenu(projectId, taskId, columna) {
    if (!columna) return;
    this.moveTaskToColumn(projectId, taskId, columna);
  },

  detenerEvento(e) {
    if (e && typeof e.stopPropagation === 'function') e.stopPropagation();
  },
});

if (typeof module !== 'undefined' && module.exports) module.exports = { LIMITE_FOCO, COLUMNAS_TAREA };
