'use strict';
// El orbe según la carga mental (Fase 35) y ahorro de batería (Fase 36). El dibujo está en
// js/orb-shader-engine.js. Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // Pensamientos a la vista sin resolver: ni en el Baúl, ni hibernados, ni fijados a propósito
  pensamientosSinRepasar(ahoraMs = Date.now()) {
    return (this.state.pensadero || []).filter(x => x && !x.inBaul && !x.isResolved && !x.isPinned && !(x.hibernatedUntil && x.hibernatedUntil > ahoraMs)).length;
  },

  actualizarCargaOrbe() {
    if (this.shaderEngine) this.shaderEngine.setCarga(this.pensamientosSinRepasar());
  },

  // Al arrancar: escucha la batería donde el navegador lo permite (Chrome y Android)
  async initAhorroBateria() {
    this.aplicarAhorroBateria();
    try {
      const nav = /** @type {any} */ (navigator);
      if (typeof nav.getBattery !== 'function') return;
      this._bateria = await nav.getBattery();
      for (const evento of ['levelchange', 'chargingchange']) this._bateria.addEventListener(evento, () => this.aplicarAhorroBateria());
      this.aplicarAhorroBateria();
    } catch (e) { /* sin acceso a la batería: solo el ajuste manual */ }
  },

  aplicarAhorroBateria() {
    if (!this.shaderEngine) return;
    this.shaderEngine.setLowPower(PensaderoShaderEngine.ahorrar(this.state.settings?.ahorroBateria || 'auto', this._bateria));
  },

  setAhorroBateria(modo) {
    if (!['auto', 'si', 'no'].includes(modo)) return;
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.ahorroBateria = modo;
    this.saveState();
    this.aplicarAhorroBateria();
    this.showToast('🔋 Ahorro de batería guardado');
  },

  // Tarjeta de Ajustes (js/app/views/mas.js)
  renderAhorroAjustes() {
    const actual = this.state.settings?.ahorroBateria || 'auto';
    const idioma = this.state.settings?.idiomaDictado || '';
    return String(html`
      <label class="flex items-center gap-3 p-4 rounded-3xl theme-card border theme-border">
        <span class="text-2xl" aria-hidden="true">🔋</span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold">Ahorro de batería del orbe</span>
          <span class="block text-[11px] theme-text-muted">Menos fotogramas y menos detalle. Automático: con 20 % o menos y sin cargador.</span>
        </span>
        <select data-on-change="${accion('setAhorroBateria', '$value')}" class="px-2 py-2 rounded-xl theme-card-subtle border theme-border text-xs" aria-label="Ahorro de batería del orbe">
          ${[['auto', 'Automático'], ['si', 'Siempre'], ['no', 'Nunca']].map(([v, t]) => html`<option value="${v}" ${v === actual ? raw('selected') : ''}>${t}</option>`)}
        </select>
      </label>
      <label class="flex items-center gap-3 p-4 rounded-3xl theme-card border theme-border">
        <span class="text-2xl" aria-hidden="true">🎙️</span>
        <span class="min-w-0 flex-1">
          <span class="block text-sm font-semibold">Idioma del dictado</span>
          <span class="block text-[11px] theme-text-muted">Para que la voz te entienda mejor. Automático usa el de tu navegador.</span>
        </span>
        <select data-on-change="${accion('setIdiomaDictado', '$value')}" class="px-2 py-2 rounded-xl theme-card-subtle border theme-border text-xs" aria-label="Idioma del dictado">
          ${[['', 'Automático'], ['es-MX', 'Español (México)'], ['es-ES', 'Español (España)'], ['es-AR', 'Español (Argentina)'], ['es-CO', 'Español (Colombia)'], ['es-US', 'Español (EE. UU.)']].map(([v, t]) => html`<option value="${v}" ${v === idioma ? raw('selected') : ''}>${t}</option>`)}
        </select>
      </label>`);
  },
});
