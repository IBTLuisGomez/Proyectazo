'use strict';
// Sección "Repasar": fichas que agrupan las vistas de consulta (tareas, proyectos, ideas,
// historial, baúl y ajustes). Cada ficha reutiliza su renderView* existente.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  repasarTabs() {
    const fichas = this.fichasDeModulos();
    const fav = fichas.filter(f => f.view === 'mod-favoritos');
    return [
      ...fav,
      { view: 'hacer', icon: '⚡', label: 'Tareas' },
      { view: 'notas', icon: '📝', label: 'Listas' },
      { view: 'hoy', icon: '💼', label: 'Proyectos' },
      { view: 'freeform', icon: '🎨', label: 'Lienzo' },
      { view: 'bitacora', icon: '📜', label: 'Historial' },
      // Favoritos va delante de todo (si está encendido)
      ...fichas.filter(f => f.view !== 'mod-favoritos'),
      { view: 'baul', icon: '🔒', label: 'Baúl' },
      { view: 'mas', icon: '⚙️', label: 'Ajustes' }
    ];
  },

  // Proyectos tiene dos modos: lo de hoy y toda la cartera (antes, la ficha Radar)
  renderProyectosModo(activo) {
    const boton = (view, label) => html`<button type="button" data-on-click="${accion('navigate', view)}" aria-pressed="${String(activo === view)}"
      class="min-h-[40px] px-4 rounded-xl text-xs font-semibold border transition ${activo === view ? 'bg-emerald-500/15 border-emerald-500/50 font-bold' : 'theme-border theme-text-muted'}">${label}</button>`;
    return String(html`<div class="flex gap-2 mb-4" role="group" aria-label="Qué proyectos ver">${boton('hoy', '💼 Hoy')}${boton('radar', '📡 Todos')}</div>`);
  },

  // Pinta la barra de fichas y devuelve el panel donde debe dibujarse la vista activa.
  renderRepasarShell(container, activeView) {
    const tabs = this.repasarTabs().map(t => {
      // El radar es la otra cara de Proyectos (renderProyectosModo)
      const active = t.view === (activeView === 'radar' ? 'hoy' : activeView);
      // El Baúl pasa siempre por el PIN
      const act = t.view === 'baul' ? accion('openBaul') : accion('navigate', t.view);
      return html`<button type="button" data-on-click="${act}" role="tab" aria-selected="${String(active)}" aria-controls="repasar-panel"
        class="shrink-0 min-h-[44px] px-3.5 rounded-full text-xs font-semibold flex items-center gap-1.5 border transition ${
          active ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'border-slate-800 text-slate-400 hover:text-slate-200 hover:border-slate-700'
        }"><span aria-hidden="true">${t.icon}</span>${t.label}</button>`;
    });

    container.innerHTML = html`
      <div class="space-y-4">
        <button type="button" data-on-click="${accion('abrirBuscador')}" class="w-full min-h-[44px] px-4 rounded-xl theme-card-subtle border theme-border text-sm text-left theme-text-muted">🔎 Buscar en todo</button>
        ${raw(typeof this.renderAccesosFavoritos === 'function' ? this.renderAccesosFavoritos() : '')}
        <div role="tablist" aria-label="Repasar" class="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1">${tabs}</div>
        <div id="repasar-panel" role="tabpanel" class="min-w-0"></div>
      </div>`;
    return document.getElementById('repasar-panel');
  },
});
