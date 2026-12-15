'use strict';
// Volcado (Fase 40): escribir todo de golpe, revisar cómo se separa, guardarlo y elegir UN siguiente paso.
// Nada se guarda hasta confirmar; cerrar a medias conserva el borrador mientras la app siga abierta.
// La separación está en CapturaParser.separarVolcado (js/captura-parser.js).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  hojaVolcado(titulo, ayuda, cuerpo, pie) {
    this.abrirHoja('volcado', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">${titulo}</h2>
        <p class="text-xs theme-text-muted mt-1">${ayuda}</p>
      </div>
      <div class="flex-1 overflow-y-auto px-5 py-3 space-y-2">${cuerpo}</div>
      <div class="px-5 pb-5 pt-2 flex items-center justify-between gap-2">${pie}</div>`, 'Volcar varias cosas');
  },

  botonVolcado(metodo, texto, principal = false) {
    return html`<button type="button" data-on-click="${accion(metodo)}" class="min-h-[44px] px-5 rounded-xl text-sm font-bold ${principal
      ? 'bg-cyan-500 hover:bg-cyan-400 text-slate-950' : 'theme-text-muted'}">${texto}</button>`;
  },

  // Paso 1: escribir sin pensar
  abrirVolcado() {
    // Lo que se quedó a medias la última vez (se cerró la app o se pulsó «Cerrar»)
    if (!this._volcado && typeof HBBorradores !== 'undefined') this._volcado = HBBorradores.leer('volcado');
    this.hojaVolcado('🌪️ Vacía la cabeza', 'Todo junto y sin orden. Yo lo separo y tú lo revisas.', html`
      <textarea id="volcado-texto" rows="8" maxlength="10000" data-on-input="${accion('setVolcado', '$value')}" aria-label="Todo lo que tienes en la cabeza"
        placeholder="Llamar al banco. Comprar pan; la presentación del lunes…"
        class="w-full p-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500 resize-none">${this._volcado || ''}</textarea>`,
      html`${this.botonVolcado('cerrarVolcado', 'Cerrar (guardo el borrador)')}${this.botonVolcado('separarVolcado', 'Separar', true)}`);
    setTimeout(() => document.getElementById('volcado-texto')?.focus(), 50);
  },

  setVolcado(texto) {
    this._volcado = String(texto || '');
    if (typeof HBBorradores !== 'undefined') HBBorradores.guardar('volcado', this._volcado);
  },

  cerrarVolcado() {
    this.cerrarHoja('volcado');
  },

  // Paso 2: revisar
  separarVolcado() {
    this._ideas = CapturaParser.separarVolcado(this._volcado);
    if (!this._ideas.length) { this.showToast('Escribe al menos una cosa.'); return; }
    this.renderIdeasVolcado();
  },

  renderIdeasVolcado() {
    const ideas = this._ideas || [];
    if (!ideas.length) { this.abrirVolcado(); return; }
    this.hojaVolcado(`✂️ ${ideas.length} ${ideas.length === 1 ? 'cosa' : 'cosas'}`, 'Corrige o quita lo que no vaya. Aún no se ha guardado nada.',
      ideas.map((texto, i) => html`
        <div class="flex items-center gap-2">
          <input type="text" value="${texto}" aria-label="Idea ${i + 1}" data-on-input="${accion('setIdeaVolcado', i, '$value')}"
            class="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500">
          <button type="button" data-on-click="${accion('quitarIdeaVolcado', i)}" aria-label="Quitar idea ${i + 1}" class="h-10 w-10 shrink-0 rounded-full theme-text-muted">✕</button>
        </div>`),
      html`${this.botonVolcado('abrirVolcado', '← Volver')}${this.botonVolcado('guardarVolcado', 'Guardar', true)}`);
  },

  setIdeaVolcado(i, texto) {
    if (this._ideas && i in this._ideas) this._ideas[i] = String(texto || '');
  },

  quitarIdeaVolcado(i) {
    this._ideas = (this._ideas || []).filter((x, j) => j !== i);
    this.renderIdeasVolcado();
  },

  // Paso 3: guardar y elegir una sola cosa
  guardarVolcado() {
    const ideas = (this._ideas || []).map(t => t.trim()).filter(Boolean);
    if (!ideas.length) { this.abrirVolcado(); return; }
    // silent en cada una y sin volver a separar: ya las revisó la persona
    const guardadas = ideas.flatMap(t => this.captureThought(t, { source: 'volcado', skipSplit: true, silent: true }));
    this._volcado = '';
    this._ideas = [];
    if (typeof HBBorradores !== 'undefined') HBBorradores.borrar('volcado');
    const unicos = [...new Map(guardadas.filter(r => r && r.id && !r.kind).map(r => [r.id, r])).values()];
    if (this.currentView) this.render();
    if (!unicos.length) {
      this.cerrarVolcado();
      this.showToast('✓ Guardado.');
      return;
    }
    this.hojaVolcado('✓ Ya está fuera de tu cabeza', '¿Cuál es el siguiente paso? Solo uno; lo demás espera en Soltar.',
      unicos.map(p => html`
        <button type="button" data-on-click="${accion('elegirPasoVolcado', p.id)}"
          class="w-full min-h-[48px] px-4 rounded-xl theme-card-subtle border theme-border text-sm text-left">${p.content}</button>`),
      html`<span></span>${this.botonVolcado('cerrarVolcado', 'Ninguno por ahora')}`);
  },

  elegirPasoVolcado(id) {
    this.cerrarVolcado();
    this.quickDispatchThoughtToProject(id);
  }
});
