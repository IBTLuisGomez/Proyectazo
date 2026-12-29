'use strict';
// Módulos opcionales (Fase 21): datos, sincronización, fichas de Repasar y lo que aportan a «Ahora».
// El registro y la mezcla entre dispositivos están en js/modulos-core.js; cada módulo, en js/app/modulos/.
// Los datos viven en this.state.modulos = { habits: [], people: [], expenses: [], energy: [] }.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ---------------- Datos ----------------
  modDocs(coleccion) {
    if (!this.state.modulos || typeof this.state.modulos !== 'object') this.state.modulos = {};
    if (!Array.isArray(this.state.modulos[coleccion])) this.state.modulos[coleccion] = [];
    return this.state.modulos[coleccion];
  },

  modVivos(coleccion) {
    return ModulosCore.vivos(this.modDocs(coleccion));
  },

  // Crea o sustituye el documento. Siempre con fecha de ahora: es la versión que gana al sincronizar.
  modGuardar(coleccion, doc) {
    if (!doc || !doc.id) return null;
    const docs = this.modDocs(coleccion);
    const guardado = { ...doc, updatedAt: new Date().toISOString() };
    const i = docs.findIndex(d => d && d.id === doc.id);
    if (i >= 0) docs[i] = guardado; else docs.push(guardado);
    this.saveState();
    return guardado;
  },

  // Borrar deja una marca (deleted) para que otro dispositivo no lo resucite
  modBorrar(coleccion, id) {
    const docs = this.modDocs(coleccion);
    const i = docs.findIndex(d => d && d.id === id);
    if (i < 0) return;
    const ahora = new Date().toISOString();
    docs[i] = { id, deleted: true, createdAt: docs[i].createdAt, updatedAt: ahora };
    this.saveState();
  },

  // «Cerrar el día» de otros equipos: el más reciente de cada día gana (js/app/features/acompanamiento.js)
  unirCierresRemotos() {
    const remotos = ModulosCore.vivos(this.modDocs('cierres'));
    if (!remotos.length) return;
    const porDia = new Map((this.state.cierres || []).filter(c => c && c.date).map(c => [c.date, c]));
    for (const r of remotos) {
      const local = porDia.get(r.id);
      if (!local || new Date(r.at || 0).getTime() > new Date(local.at || 0).getTime()) {
        porDia.set(r.id, { date: r.id, hecho: r.hecho || '', abierto: r.abierto || '', manana: r.manana || '', at: r.at });
      }
    }
    this.state.cierres = [...porDia.values()].sort((a, b) => (a.date < b.date ? -1 : 1)).slice(-400);
  },

  // ---------------- Sincronización (las llama js/app.js) ----------------
  mezclarModulosRemotos(data) {
    if (!data || !data.modulos || typeof data.modulos !== 'object') return;
    this.state.modulos = ModulosCore.mezclarEstado(this.state.modulos, data.modulos);
    this.unirCierresRemotos();
    if (typeof this.pintarSilencio === 'function') this.pintarSilencio(); // js/app/features/correo-push.js
    if (typeof this.vaciarAvisosPendientes === 'function') this.vaciarAvisosPendientes(); // avisos puestos sin red
    // Gastos fijos: si llegó uno nuevo de otro dispositivo, se apunta lo que toque (mismo id, sin duplicar)
    if (this.moduloActivo('finanzas') && this.aplicarGastosFijos) this.aplicarGastosFijos();
    if (typeof this.aplicarLienzoRemoto === 'function') this.aplicarLienzoRemoto(); // js/app/views/lienzo.js
    if (this.moduloActivo('habitos')) this.programarAvisosHabitos();
    if (this.moduloActivo('agenda')) this.programarAvisosAgenda();
    if (this.moduloActivo('personas') && this.programarAvisosPersonas) this.programarAvisosPersonas();
    if (this.moduloActivo('finanzas') && this.programarAvisosFinanzas) this.programarAvisosFinanzas();
    if (typeof this.programarAvisosNotas === 'function') this.programarAvisosNotas(); // js/app/views/notas.js
  },

  // ---------------- Widgets de Android «Hábitos de hoy» y «Lo próximo» (en el navegador no hace nada) ----------------
  // Se envía solo lo que cambió. Los hábitos van enteros: el widget calcula «hoy» y la racha por su cuenta
  // (al cambiar de día no hace falta abrir la app) y devuelve el documento con la marca al servidor.
  publicarModulosEnWidget() {
    const nativo = typeof window !== 'undefined' && window.NexusNative;
    if (!nativo) return;
    try {
      if (typeof nativo.publishHabitos === 'function') {
        const json = JSON.stringify({ activo: this.moduloActivo('habitos'), habits: this.modVivos('habits') });
        if (json !== this._habitosWidget) {
          this._habitosWidget = json;
          nativo.publishHabitos(json);
        }
      }
      if (typeof nativo.publishAgenda === 'function' && typeof AgendaCore !== 'undefined') {
        const events = AgendaCore.proximos(this.modDocs('events'), Date.now(), 7).slice(0, 40)
          .map(e => ({ id: e.id, title: e.title, start: e.start, end: e.end, allDay: e.allDay === true, free: e.free === true, place: e.place || '' }));
        const json = JSON.stringify({ activo: this.moduloActivo('agenda'), events });
        if (json !== this._agendaWidget) {
          this._agendaWidget = json;
          nativo.publishAgenda(json);
        }
      }
    } catch (e) {
      console.warn('No se pudieron actualizar los widgets de módulos:', e);
    }
  },

  // Marca hecha en el widget de hábitos (operación «habito» de la cola del widget). true si cambió algo.
  aplicarMarcaDelWidget(op) {
    const habito = this.modVivos('habits').find(h => h.id === op.habitId);
    if (!habito || !/^\d{4}-\d{2}-\d{2}$/.test(String(op.day || ''))) return false;
    if (op.hora) { // «Hecho» en el aviso de una toma (varias horas al día)
      const nuevo = HabitosCore.marcarToma(habito, op.day, op.hora, op.done !== false, String(op.at || new Date().toISOString()));
      if (nuevo === habito || HabitosCore.tomaHecha(habito, op.day, op.hora)) return false;
      this.modGuardar('habits', nuevo);
      return true;
    }
    const actual = habito.marks && habito.marks[op.day];
    const at = String(op.at || new Date().toISOString());
    // Gana la marca más reciente, como al mezclar entre dispositivos
    if (actual && (Date.parse(actual.at) || 0) > (Date.parse(at) || 0)) return false;
    this.modGuardar('habits', HabitosCore.marcar(habito, op.day, op.done !== false, at));
    return true;
  },

  cambiosDeModulos(desdeMs) {
    return ModulosCore.cambiados(this.state.modulos, desdeMs);
  },

  // ---------------- Encender y apagar ----------------
  moduloActivo(id) {
    return ModulosCore.activo(this.state.settings, id);
  },

  setModuloActivo(id, on) {
    const modulo = ModulosCore.porId(id);
    if (!modulo) return;
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.modulos = { ...(this.state.settings.modulos || {}), [id]: !!on };
    this.saveState();
    if (id === 'habitos') {
      if (!on) this._avisosFirma = this._avisosFirma || 'apagar';
      this.programarAvisosHabitos();
    }
    if (id === 'agenda') {
      if (!on) this._avisosAgenda = this._avisosAgenda || 'apagar';
      this.programarAvisosAgenda();
    }
    if (id === 'personas' && this.programarAvisosPersonas) {
      if (!on) this._avisosPersonas = this._avisosPersonas || 'apagar';
      this.programarAvisosPersonas();
    }
    if (id === 'finanzas' && this.programarAvisosFinanzas) {
      if (!on) this._avisosFinanzas = this._avisosFinanzas || 'apagar';
      this.programarAvisosFinanzas();
    }
    // Apagar un módulo no borra sus datos: solo deja de verse
    if (!on && this.currentView === modulo.vista) { this.navigate('mas'); return; }
    this.render();
    this.showToast(on ? `${modulo.icono} ${modulo.nombre} encendido: tiene su ficha en Repasar.` : `${modulo.nombre} apagado. Sus datos se conservan.`);
  },

  // Fichas de Repasar de los módulos encendidos (js/app/views/repasar.js)
  fichasDeModulos() {
    return ModulosCore.activos(this.state.settings).filter(m => m.render).map(m => ({ view: m.vista, icon: m.icono, label: m.nombre }));
  },

  tituloModulo(vista) {
    const m = ModulosCore.porVista(vista);
    return m ? `${m.icono} ${m.nombre}` : '';
  },

  // Pinta la ficha del módulo de la vista actual. Devuelve false si la vista no es de un módulo.
  renderVistaModulo(container) {
    const m = ModulosCore.porVista(this.currentView);
    if (!m || !container) return false;
    if (!this.moduloActivo(m.id) || typeof this[m.render] !== 'function') {
      container.innerHTML = html`
        <div class="max-w-md mx-auto p-6 text-center rounded-3xl theme-card border theme-border space-y-3 my-6">
          <p class="text-3xl" aria-hidden="true">${m.icono}</p>
          <h2 class="font-display font-bold text-lg">${m.nombre}</h2>
          <p class="text-xs theme-text-muted">${m.descripcion}</p>
          <button type="button" data-on-click="${accion('setModuloActivo', m.id, true)}" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Encender este módulo</button>
        </div>`;
      return true;
    }
    this[m.render](container);
    return true;
  },

  // Tarjeta de Ajustes: un interruptor por módulo (js/app/views/mas.js)
  renderModulosAjustes() {
    const modulos = ModulosCore.lista();
    if (!modulos.length) return '';
    return String(html`
      <section class="p-4 sm:p-5 rounded-3xl theme-card border theme-border space-y-3" aria-label="Módulos">
        <div>
          <h3 class="font-display font-bold text-base">🧩 Módulos</h3>
          <p class="text-xs theme-text-muted mt-1">Enciende solo lo que uses. Cada uno añade una ficha a Repasar, nunca una pantalla principal.</p>
        </div>
        ${modulos.map(m => html`
          <label class="flex items-center gap-3 p-3 rounded-2xl theme-card-subtle border theme-border cursor-pointer">
            <span class="text-2xl" aria-hidden="true">${m.icono}</span>
            <span class="min-w-0 flex-1">
              <span class="block text-sm font-semibold">${m.nombre}</span>
              <span class="block text-[11px] theme-text-muted">${m.descripcion}</span>
            </span>
            <input type="checkbox" ${this.moduloActivo(m.id) ? raw('checked') : ''} data-on-change="${accion('setModuloActivo', m.id, '$checked')}" class="w-5 h-5 shrink-0 accent-emerald-500" aria-label="${m.nombre}" />
          </label>`)}
      </section>`);
  },

  // ---------------- «Ahora»: una sola sugerencia de los módulos ----------------
  candidatoDeModulos() {
    return ModulosCore.candidatos(this.state.settings, this.state.modulos, Date.now())[0] || null;
  },

  renderCandidatoModulos() {
    const c = this.candidatoDeModulos();
    const hueco = this.renderHueco ? this.renderHueco() : '';
    if (!c) return hueco;
    return hueco + String(html`
      <div class="flex items-center justify-between gap-2 px-3 py-2 rounded-2xl theme-card-subtle border theme-border text-left">
        <p class="min-w-0 text-xs truncate"><span class="theme-text-muted">También hoy:</span> ${c.texto}</p>
        ${Array.isArray(c.accion) ? html`<button type="button" data-on-click="${accion(...c.accion)}" class="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0">${c.boton || 'Hecho'}</button>` : ''}
        ${c.secundaria && Array.isArray(c.secundaria.accion) ? html`<button type="button" data-on-click="${accion(...c.secundaria.accion)}" class="min-h-[44px] px-2 rounded-xl text-xs theme-text-muted hover:brightness-125 shrink-0">${c.secundaria.boton}</button>` : ''}
      </div>`);
  },

  // Líneas de los módulos para el resumen de la mañana (js/app/features/jarvis.js)
  resumenDeModulos() {
    return ModulosCore.resumenes(this.state.settings, this.state.modulos, Date.now());
  },
});
