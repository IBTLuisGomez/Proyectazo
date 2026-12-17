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

  // Tareas en foco en toda la cuenta (opcionalmente sin contar una). Lo del Baúl no se ve, así que no cuenta.
  tareasEnFoco(excluirId = null) {
    let n = 0;
    (this.state.projects || []).filter(p => !p.inBaul).forEach(p => (p.tasks || []).forEach(t => {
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

  // Última actividad real del proyecto: el cierre o el último cambio en cualquiera de sus tareas
  ultimaActividadProyecto(project) {
    let ms = new Date(project.lastActivity || project.createdAt || 0).getTime() || 0;
    for (const t of project.tasks || []) {
      const at = new Date(t.updatedAt || t.createdAt || 0).getTime();
      if (Number.isFinite(at) && at > ms) ms = at;
    }
    return ms ? new Date(ms).toISOString() : null;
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

  // Filtro rápido de la lista; tocar el activo lo quita
  setHacerRapido(id) {
    this.hacerRapido = this.hacerRapido === id ? null : id;
    this.render();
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
      tasks = tasks.filter(t => [t.title, t.notes, t.projectName, t.waitingFor, ...(t.steps || []).map(s => s.text)]
        .some(v => v && String(v).toLowerCase().includes(q)));
    }

    const enfocoTasks = tasks.filter(t => t.column === 'enfoco');
    const proximoTasks = ProyectosCore.ordenar(tasks.filter(t => t.column === 'proximo'));
    const finHoy = typeof this.endOfToday === 'function' ? this.endOfToday() : new Date().setHours(23, 59, 59, 999);
    // Esperando: primero a quien toca volver a preguntar hoy
    const esperandoTasks = tasks.filter(t => t.column === 'esperando')
      .sort((a, b) => Number(ProyectosCore.tocaPreguntar(b, finHoy)) - Number(ProyectosCore.tocaPreguntar(a, finHoy)));
    const toca = esperandoTasks.filter(t => ProyectosCore.tocaPreguntar(t, finHoy));
    const buzonTasks = tasks.filter(t => t.column === 'buzon');
    const masTardeTasks = tasks.filter(t => t.column === 'congelador');
    // Lo hecho esta semana: da impulso sin crecer sin fin
    // Cuenta desde que se marcó hecha (doneAt): editar una tarea vieja ya no la vuelve a contar
    const hechasSemana = tasks.filter(t => t.column === 'victorias' && this.daysSince(t.doneAt || t.updatedAt || t.createdAt) < 7).length;
    const totalFoco = this.tareasEnFoco();
    // Filtros rápidos (solo aparecen si hay algo que filtrar): lo que vence en 3 días y lo que espera a otros
    const pronto = ProyectosCore.filtroRapido(tasks, 'pronto');
    const rapidos = [['pronto', '⏰ Vence pronto', pronto.length], ['esperando', '⏳ Esperando', esperandoTasks.length]].filter(([, , n]) => n > 0);
    const rapido = rapidos.some(([id]) => id === this.hacerRapido) ? this.hacerRapido : null;
    const chipsRapidos = rapidos.length ? `
      <div class="flex gap-2 flex-wrap" role="group" aria-label="Filtros rápidos">
        ${rapidos.map(([id, texto, n]) => `<button type="button" data-on-click="${accion('setHacerRapido', id)}" aria-pressed="${rapido === id}" class="min-h-[40px] px-3 rounded-full border text-xs font-semibold ${rapido === id ? 'border-cyan-500 bg-cyan-500/10' : 'theme-border theme-card-subtle'}">${texto} (${n})</button>`).join('')}
      </div>` : '';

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

    const seccion = (titulo, lista, vacio, enFoco = false, ordenable = false) => `
      <section class="space-y-2 pt-1">
        <h2 class="text-sm font-bold flex items-center gap-2 font-display">${titulo}</h2>
        ${lista.length === 0
          ? (vacio ? `<div class="p-4 text-center rounded-2xl border border-dashed theme-border text-xs theme-text-muted">${vacio}</div>` : '')
          : `<div class="space-y-2">${lista.map((t, i) => this.renderHacerCard(t, enFoco, ordenable && lista.length > 1 ? { primero: i === 0, ultimo: i === lista.length - 1 } : null)).join('')}</div>`}
      </section>`;

    const plegable = (titulo, lista, abierto = false) => lista.length ? `
      <details class="rounded-2xl border theme-border theme-card-subtle p-3 text-xs" ${abierto ? 'open' : ''}>
        <summary class="desplegable font-bold theme-text-muted cursor-pointer select-none min-h-[40px] flex items-center">${titulo} (${lista.length})</summary>
        <div class="space-y-2 mt-3 pt-2 border-t theme-border">${lista.map(t => this.renderHacerCard(t, false)).join('')}</div>
      </details>` : '';

    // Seguimiento de lo que espera a otra persona: una línea, sin rojo
    const avisoPreguntar = toca.length ? `
      <div class="p-3.5 rounded-2xl theme-card border border-amber-500/40 text-xs flex items-center gap-2">
        <span class="text-base" aria-hidden="true">🔔</span>
        <span>Toca volver a preguntar${toca[0].waitingFor ? ` a <strong>${esc(toca[0].waitingFor)}</strong>` : ''} por «${esc(toca[0].title)}»${toca.length > 1 ? ` y ${toca.length - 1} más` : ''}.</span>
      </div>` : '';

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

        ${chipsRapidos}
        ${rapido ? `
        ${seccion(rapido === 'pronto' ? '<span aria-hidden="true">⏰</span> Vence en 3 días o ya venció' : '<span aria-hidden="true">⏳</span> Esperando a otra persona', rapido === 'pronto' ? pronto : esperandoTasks, '')}
        <button type="button" data-on-click="${accion('setHacerRapido', rapido)}" class="w-full min-h-[44px] rounded-xl border theme-border text-xs">Ver toda la lista</button>
        ` : `
        ${focusBanner}
        ${avisoPreguntar}

        ${seccion(`<span aria-hidden="true">⚡</span> En foco`, enfocoTasks, 'Nada en foco ahora.', true)}
        ${seccion(`<span aria-hidden="true">🎯</span> Siguiente (${proximoTasks.length})`, proximoTasks, q ? 'Nada coincide con la búsqueda.' : 'No hay siguientes pasos en este filtro.', false, !q)}
        ${plegable('⏳ Esperando', esperandoTasks, toca.length > 0)}
        ${plegable('📥 Entrada', buzonTasks)}
        ${plegable('❄️ Más tarde', masTardeTasks)}
        `}

        ${hechasSemana ? `<p class="text-center pt-2 text-xs theme-text-muted">🏆 ${hechasSemana} ${hechasSemana === 1 ? 'tarea hecha' : 'tareas hechas'} esta semana</p>` : ''}
      </div>
    `;
  },

  // Chips de la tarea: fecha, repetir, enlace y a quién se espera. Los comparten la lista y el tablero.
  renderChipsTarea(t) {
    const esc = s => this.escapeHtml(s);
    const finHoy = typeof this.endOfToday === 'function' ? this.endOfToday() : new Date().setHours(23, 59, 59, 999);
    const chips = [];
    if (t.dueAt) chips.push(`<span class="text-[11px] px-1.5 rounded-full ${this.isDueTodayOrBefore(t.dueAt) ? 'bg-amber-500/15 text-amber-300' : 'theme-card-subtle theme-text-muted'}">📅 ${esc(this.formatDue(t.dueAt))}</span>`);
    const limite = t.column !== 'victorias' ? ProyectosCore.textoLimite(t.deadline) : null;
    if (limite) {
      const color = limite.nivel === 'pasada' ? 'bg-rose-500/15 text-rose-300' : limite.nivel === 'normal' ? 'theme-card-subtle theme-text-muted' : 'bg-amber-500/15 text-amber-300';
      chips.push(`<span class="text-[11px] px-1.5 rounded-full ${color}" title="Fecha límite">⏳ ${esc(limite.texto)}</span>`);
    }
    if (t.repeat && ProyectosCore.REPETICIONES[t.repeat]) chips.push(`<span class="text-[11px] px-1.5 rounded-full theme-card-subtle theme-text-muted" title="Al terminarla se prepara la siguiente">🔁 ${esc(ProyectosCore.REPETICIONES[t.repeat])}</span>`);
    if (t.column === 'esperando' && (t.waitingFor || t.followUpAt)) {
      const toca = ProyectosCore.tocaPreguntar(t, finHoy);
      chips.push(`<span class="text-[11px] px-1.5 rounded-full ${toca ? 'bg-amber-500/15 text-amber-300' : 'theme-card-subtle theme-text-muted'}">⏳ ${t.waitingFor ? esc(t.waitingFor) : 'Esperando'}${t.followUpAt ? ` · ${toca ? 'toca preguntar' : 'preguntar ' + esc(this.formatDue(t.followUpAt))}` : ''}</span>`);
    }
    const link = ProyectosCore.enlaceSeguro(t.link);
    if (link) chips.push(`<a href="${esc(link)}" target="_blank" rel="noopener noreferrer" class="text-[11px] px-1.5 min-h-[24px] inline-flex items-center rounded-full theme-card-subtle text-cyan-300 hover:underline" title="${esc(link)}" data-on-click="${accion('detenerEvento', '$event')}">🔗 ${esc(ProyectosCore.dominio(link) || 'Enlace')}</a>`);
    // Salió de una nota de Listas (casilla o nota convertida en tarea): volver a ella
    if (t.enlace && t.enlace.tipo === 'nota' && typeof this.buscarNota === 'function' && this.buscarNota(t.enlace.id)) {
      chips.push(`<button type="button" class="text-[11px] px-1.5 min-h-[24px] inline-flex items-center rounded-full theme-card-subtle text-cyan-300 hover:underline" title="Abrir la nota de la que salió" data-on-click="${accion('abrirNotaDesdeFuera', t.enlace.id, '$event')}">📝 Nota</button>`);
    }
    return chips.join('');
  },

  // orden: { primero, ultimo } para mostrar ↑/↓ en «Siguiente»; null sin flechas
  renderHacerCard(t, isEnFoco = false, orden = null) {
    const esc = s => this.escapeHtml(s);
    const tienePasos = (t.steps || []).length > 0;
    const flechas = orden ? `
          <div class="flex sm:flex-col gap-1 shrink-0 order-last sm:order-first">
            <button data-on-click="${accion('moverTareaEnSiguiente', t.projectId, t.id, -1)}" ${orden.primero ? 'disabled' : ''} class="min-h-[40px] w-10 sm:min-h-[32px] rounded-lg theme-card-subtle border theme-border text-xs disabled:opacity-30" title="Subir" aria-label="Subir en Siguiente">↑</button>
            <button data-on-click="${accion('moverTareaEnSiguiente', t.projectId, t.id, 1)}" ${orden.ultimo ? 'disabled' : ''} class="min-h-[40px] w-10 sm:min-h-[32px] rounded-lg theme-card-subtle border theme-border text-xs disabled:opacity-30" title="Bajar" aria-label="Bajar en Siguiente">↓</button>
          </div>` : '';
    const esperando = t.column === 'esperando';
    return `
      <div class="p-3.5 rounded-2xl theme-card border ${isEnFoco ? 'border-cyan-500/40 shadow-md' : 'theme-border'} flex flex-col sm:flex-row sm:items-center justify-between gap-3 transition" style="border-left: 4px solid ${t.projectColor};">
        ${flechas}
        <div class="flex-1 min-w-0">
          <div class="flex items-center gap-2 mb-1 min-w-0 flex-wrap">
            <span class="text-xs" aria-hidden="true">${esc(t.projectEmoji)}</span>
            <span class="text-[11px] font-bold theme-text-muted truncate">${esc(t.projectName)}</span>
            ${this.renderChipsTarea(t)}
          </div>
          <h3 class="text-sm font-bold hover:text-cyan-300 transition cursor-pointer" data-on-click="${accion('openEditTaskModal', t.projectId, t.id)}">${esc(t.title)}</h3>
          ${t.notes ? `<p class="text-xs theme-text-muted mt-0.5 line-clamp-1">${esc(t.notes)}</p>` : ''}
          ${this.renderPasosResumen(t.projectId, t)}
        </div>

        <div class="flex items-center gap-1.5 shrink-0 flex-wrap justify-end">
          ${isEnFoco ? `
            <button data-on-click="${accion('setHeroTaskAndFocus', t.projectId, t.id)}" class="min-h-[40px] px-3 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white font-bold text-xs shadow-sm transition">▶ Empezar</button>
          ` : esperando ? `
            <button data-on-click="${accion('yaLlegoTarea', t.projectId, t.id)}" class="min-h-[40px] px-2.5 rounded-xl theme-card-subtle text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition" title="Ya no esperas: vuelve a Siguiente">📬 Ya llegó</button>
            <button data-on-click="${accion('abrirEsperandoA', t.projectId, t.id)}" class="min-h-[40px] w-10 rounded-xl theme-card-subtle border theme-border text-xs transition" title="Cambiar a quién esperas o cuándo preguntar" aria-label="Cambiar a quién esperas o cuándo preguntar">🔔</button>
          ` : t.column !== 'victorias' ? `
            <button data-on-click="${accion('promoteTaskToFoco', t.projectId, t.id)}" class="min-h-[40px] px-2.5 rounded-xl theme-card-subtle text-cyan-300 border border-cyan-500/30 text-xs font-semibold transition">⚡ Poner en foco</button>
          ` : ''}
          ${t.column !== 'victorias' ? `
            <button data-on-click="${accion('marcarHecha', t.projectId, t.id)}" class="min-h-[40px] px-2.5 rounded-xl bg-emerald-600/20 text-emerald-300 border border-emerald-500/40 hover:bg-emerald-600/30 text-xs font-bold transition" aria-label="Marcar como hecha">✓ Hecha</button>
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
    // Ahora abre esta tarea, no la que elegiría por su cuenta (js/app/views/ahora-hoy.js, paresAhora)
    this.ahoraTareaElegida = { projectId, taskId };
    this.ahoraOffset = 0;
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

  completeTaskAsVictory(projectId, taskId) {
    this.marcarHecha(projectId, taskId);
  },

  // ==========================================
  // «HECHA»: UNA SOLA FUNCIÓN PARA TODA LA APP
  // ==========================================
  // Lista, tablero, Editar tarea, Ahora, Jarvis y el modo Una Cosa pasan por aquí: misma recompensa,
  // fecha de terminado (doneAt), estimación, repetición y aviso con «Deshacer». No abre el cierre:
  // eso queda para «⏸️ Pausar». Devuelve { deshacer } o null.
  marcarHecha(projectId, taskId, opciones = {}) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (!p || !t) return null;
    if (t.column === 'victorias' && !opciones.yaMovida) return null;
    const antes = { column: opciones.columnaAntes || (t.column === 'victorias' ? 'proximo' : t.column) };
    const ahora = new Date().toISOString();
    t.column = 'victorias';
    t.doneAt = ahora;
    t.updatedAt = ahora;
    if (typeof this.registrarEstimacion === 'function') this.registrarEstimacion(t); // js/app/features/acompanamiento.js
    if (this.ahoraTareaElegida && this.ahoraTareaElegida.taskId === taskId) this.ahoraTareaElegida = null;

    // Repetir al terminar: queda preparada la siguiente, con la fecha movida
    let copia = null;
    if (t.repeat) {
      copia = ProyectosCore.repetir(t, this.uid(), Date.now());
      if (copia) {
        p.tasks.push(copia);
        if (copia.dueAt && this.backendAvailable && typeof this.scheduleBackgroundPush === 'function') {
          this.scheduleBackgroundPush(copia.id, copia.title, copia.dueAt).catch(() => {});
        }
      }
    }
    p.updatedAt = ahora;
    this.saveState();
    this.enviarTarea(t, { column: 'victorias', doneAt: ahora });
    if (copia) this.crearTareaEnServidor(p.id, copia);

    if (t.isBureaucratic) {
      this.triggerDopamineReward();
      setTimeout(() => this.triggerDopamineReward(), 200);
    } else {
      this.triggerDopamineReward();
    }
    this.render();

    const deshacer = () => {
      t.column = antes.column;
      delete t.doneAt;
      t.updatedAt = new Date().toISOString();
      if (copia) {
        p.tasks = (p.tasks || []).filter(x => x.id !== copia.id);
        if (typeof this.deleteOnServer === 'function') this.deleteOnServer('task', copia.id);
      }
      this.saveState();
      this.enviarTarea(t, { column: antes.column, doneAt: null });
      this.render();
    };
    if (!opciones.sinAviso) {
      const titulo = String(t.title || '');
      const corto = titulo.length > 28 ? titulo.slice(0, 28) + '…' : titulo;
      const extra = copia ? ' · la siguiente ya está en Siguiente' : t.isBureaucratic ? ' · trámite: cuenta doble' : '';
      this.showToast(`✓ Hecha: «${corto}»${extra}`, deshacer, 'Deshacer');
    }
    return { deshacer };
  },

  // Cambios de una tarea al servidor (PUT parcial). Un null quita el campo (server/store.py, TASK_CLEARABLE).
  enviarTarea(task, campos) {
    if (!this.backendAvailable || !task || !task.id) return;
    fetch(`${this.API_BASE}/tasks/${task.id}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(campos)
    }).catch(() => {});
  },

  crearTareaEnServidor(projectId, task) {
    if (!this.backendAvailable) return;
    fetch(`${this.API_BASE}/projects/${projectId}/tasks`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(task)
    }).catch(() => {});
  },

  // ↑/↓ en «Siguiente»: orden a mano que se sincroniza (rank en la tarea)
  moverTareaEnSiguiente(projectId, taskId, delta) {
    const filtro = this.hacerProjectFilter && this.hacerProjectFilter !== 'all' ? this.hacerProjectFilter : null;
    const visibles = [];
    (this.state.projects || []).filter(p => !p.inBaul && (!filtro || p.id === filtro))
      .forEach(p => (p.tasks || []).forEach(t => { if (t.column === 'proximo') visibles.push(t); }));
    const cambios = ProyectosCore.mover(visibles, taskId, Number(delta));
    const ahora = new Date().toISOString();
    for (const t of visibles) {
      if (cambios[t.id] === undefined) continue;
      t.rank = cambios[t.id];
      t.updatedAt = ahora;
      this.enviarTarea(t, { rank: t.rank });
    }
    if (Object.keys(cambios).length) {
      this.saveState();
      this.render();
    }
  },

  // ==========================================
  // «ESPERANDO A…»: A QUIÉN Y CUÁNDO VOLVER A PREGUNTAR
  // ==========================================
  abrirEsperandoA(projectId, taskId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    const opcion = (dias, texto) => html`<button type="button" data-on-click="${accion('guardarEsperandoA', projectId, taskId, dias)}"
        class="min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">${texto}</button>`;
    this.abrirHoja('hoja-esperando', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">¿A quién esperas?</h2>
        <p class="text-sm theme-text-muted mt-1 truncate">${t.title}</p>
      </div>
      <div class="px-5 py-4 space-y-3">
        <input id="esperando-quien" type="text" maxlength="120" value="${t.waitingFor || ''}" placeholder="Ej: Ana, el banco, Correos"
          aria-label="A quién esperas" class="w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm focus:outline-none focus:ring-2 focus:ring-cyan-500" />
        <p class="text-xs font-bold">¿Cuándo vuelvo a preguntar?</p>
        <div class="flex flex-wrap gap-2">
          ${opcion(1, 'Mañana')}${opcion(3, 'En 3 días')}${opcion(7, 'En una semana')}${opcion(0, 'Sin fecha')}
        </div>
      </div>
      <div class="px-5 pb-5 flex justify-end">
        <button type="button" data-on-click="${accion('cerrarHoja', 'hoja-esperando')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Ahora no</button>
      </div>`, 'A quién esperas');
    setTimeout(() => { if (typeof document !== 'undefined') document.getElementById('esperando-quien')?.focus(); }, 50);
  },

  guardarEsperandoA(projectId, taskId, dias) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    const quien = String(document.getElementById('esperando-quien')?.value || '').trim().slice(0, 120);
    this.cerrarHoja('hoja-esperando');
    if (!t) return;
    const antes = { ...t };
    t.waitingFor = quien || null;
    t.followUpAt = ProyectosCore.seguimientoEnDias(dias);
    if (t.column !== 'esperando') t.column = 'esperando';
    t.updatedAt = new Date().toISOString();
    this.saveState();
    this.enviarTarea(t, { column: 'esperando', waitingFor: t.waitingFor, followUpAt: t.followUpAt });
    // El aviso del día de seguimiento va con los demás avisos de la tarea (js/app/features/correo-push.js)
    if (typeof this.sincronizarAvisosTarea === 'function') this.sincronizarAvisosTarea(antes, t);
    this.render();
    if (t.followUpAt) this.showToast(`🔔 Te lo recuerdo ${this.formatDue(t.followUpAt)}`);
  },

  // Lo que esperabas llegó: vuelve a Siguiente y se olvida el seguimiento
  yaLlegoTarea(projectId, taskId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = (p?.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    t.column = 'proximo';
    t.waitingFor = null;
    t.followUpAt = null;
    t.updatedAt = new Date().toISOString();
    this.saveState();
    this.enviarTarea(t, { column: 'proximo', waitingFor: null, followUpAt: null });
    this.render();
    this.showToast('📬 De vuelta en Siguiente');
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
    const quieto = this.daysSince(this.ultimaActividadProyecto(project)) >= 7;

    container.innerHTML = `
      <div class="mb-6 flex flex-col lg:flex-row lg:items-center justify-between gap-4">
        <div class="min-w-0">
          <div class="flex items-center gap-2 mb-1">
            <span class="w-3 h-3 rounded-full shrink-0" style="background:${color}" aria-hidden="true"></span>
            <select data-on-change="${accion('changeKanbanProject', '$value')}" class="text-xl sm:text-2xl font-display font-extrabold bg-transparent border-b theme-border pb-0.5 focus:outline-none cursor-pointer max-w-full" aria-label="Cambiar de proyecto">
              ${projects.map(p => `<option value="${esc(p.id)}" ${p.id === project.id ? 'selected' : ''} class="theme-card text-sm">${esc(p.emoji || '🎯')} ${esc(p.name)}</option>`).join('')}
            </select>
            ${typeof this.botonFavorito === 'function' ? this.botonFavorito('proyecto', project.id) : ''}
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
            <button data-on-click="${accion('openEditTaskModal', projectId, task.id)}" class="w-10 h-10 rounded-lg theme-text-muted hover:text-cyan-400 text-xs" title="Editar tarea" aria-label="Editar tarea">✏️</button>
            <button data-on-click="${accion('deleteTaskWithUndo', projectId, task.id)}" class="w-10 h-10 rounded-lg theme-text-muted hover:text-rose-400 text-xs" title="Eliminar (se puede deshacer)" aria-label="Eliminar tarea">✕</button>
          </div>
        </div>

        <div class="flex items-center gap-1.5 flex-wrap mt-1.5">
          ${isCooling ? `<span class="text-[11px] px-1.5 rounded-full theme-card-subtle theme-text-muted" title="Sin tocar desde hace ${ageDays} días">❄️ ${ageDays} días sin tocar</span>` : ''}
          ${this.renderChipsTarea(task)}
          ${task.isBureaucratic ? `<span class="badge-bureaucracy text-[11px] font-bold px-1.5 rounded-md" title="Trámite: cuenta doble al terminarlo">📑 Trámite</span>` : ''}
        </div>

        <div class="flex items-center justify-between mt-2 pt-2 border-t theme-border gap-1">
          <div class="flex items-center gap-1 min-w-0">
            <span class="text-[11px] font-mono px-1.5 py-0.5 rounded theme-card-subtle theme-text-muted" title="Tamaño">${esc(task.effort || 'M')}</span>
            <button data-on-click="${accion('breakTaskIntoSteps', projectId, task.id)}" class="w-10 h-10 rounded-lg text-xs theme-text-muted hover:text-amber-300" title="${(task.steps || []).length ? 'Ver micro-pasos' : 'Partir en micro-pasos de 5–15 min'}" aria-label="Micro-pasos">🪄</button>
            <details class="task-tools" data-on-dragstart="${accion('detenerEvento', '$event')}">
              <summary class="w-10 h-10 flex items-center justify-center rounded-lg text-xs theme-text-muted" title="Más" aria-label="Más">⋯</summary>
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
            <button data-on-click="${accion('marcarHecha', projectId, task.id)}" class="min-h-[40px] px-3 rounded-lg bg-emerald-500/20 text-emerald-400 hover:bg-emerald-500 hover:text-slate-950 text-xs font-bold transition" title="Marcar como hecha" aria-label="Marcar como hecha">✓</button>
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
