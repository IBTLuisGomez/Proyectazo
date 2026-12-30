'use strict';
// Ficha "Listas" de Repasar: listas de pendientes y notas al estilo de Google Keep
// (tarjetas de colores, casillas, fijar, archivar, buscar) y el enlace con los widgets de Android.
// El modelo y la mezcla entre dispositivos están en js/notas-core.js.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ---------------- Datos ----------------
  listaNotas() {
    if (!Array.isArray(this.state.notas)) this.state.notas = [];
    return this.state.notas;
  },

  // Las de la papelera no cuentan: no se abren ni se editan (para recuperarlas, notaPorId)
  buscarNota(id) {
    return this.listaNotas().find(n => n.id === id && !n.deleted && !n.trashedAt) || null;
  },

  notaPorId(id) {
    return this.listaNotas().find(n => n.id === id && !n.deleted) || null;
  },

  // Cambios que pueden hacer aparecer o desaparecer las fichas Archivo y Papelera: repinta la vista entera
  repintarVistaNotas() {
    if (this.currentView === 'notas') this.render();
    else this.refrescarNotas();
  },

  // Todo cambio pasa por aquí: fecha la nota, guarda (agrupando las pulsaciones al escribir),
  // avisa al widget y programa el envío al servidor.
  notaCambiada(nota, opciones = {}) {
    const now = new Date().toISOString();
    nota.updatedAt = now;
    if (opciones.meta) nota.metaAt = now;
    if (opciones.alEscribir) {
      clearTimeout(this._notasGuardarTimer);
      this._notasGuardarTimer = setTimeout(() => this.guardarNotas(), 500);
    } else {
      this.guardarNotas();
    }
  },

  guardarNotas() {
    clearTimeout(this._notasGuardarTimer);
    this._notasGuardarTimer = null;
    this.saveState();
    this.publicarNotasEnWidget();
    this.programarAvisosNotas();
    clearTimeout(this._notasSyncTimer);
    this._notasSyncTimer = setTimeout(() => {
      if (this.backendAvailable && !this._syncing) this.syncWithBackend(false);
    }, 3000);
  },

  refrescarNotas() {
    if (this.currentView === 'notas') this.renderNotasGrid();
    if (this.currentView === 'baul' && this.baulUnlocked && this.baulTab === 'notas' && !this.notaAbiertaId) this.render();
    // Repintar el editor (p. ej. tras sincronizar) sin quitar el foco al campo en el que se escribe
    if (this.notaAbiertaId) {
      if (typeof HBFoco !== 'undefined') HBFoco.preservar(() => this.renderNotaEditor());
      else this.renderNotaEditor();
    }
  },

  // Dentro de una tarjeta: que el clic en un botón o casilla no abra además la nota
  detenerClic(ev) {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
  },

  estiloNota(nota) {
    const rgb = NotasCore.rgbDe(nota.color);
    return rgb ? `--nota-rgb: ${rgb};` : '';
  },

  // assets/contraste.css fija el texto legible sobre cada color, en tema claro y oscuro
  claseNota(nota) {
    return NotasCore.rgbDe(nota.color) ? 'nota-color' : '';
  },

  nombreProyecto(id) {
    const p = id ? (this.state.projects || []).find(x => x.id === id && !x.inBaul) : null;
    return p ? `${p.emoji || '📁'} ${p.name}` : '';
  },

  // ---------------- Vista ----------------
  renderViewNotas(container) {
    // Lo que lleva más de 7 días en la papelera se borra de verdad (y la marca viaja al sincronizar)
    const caducadas = NotasCore.vaciarCaducadas(this.listaNotas());
    if (caducadas.length) this.guardarNotas();
    const papelera = NotasCore.papelera(this.listaNotas()).filter(n => !n.inBaul);
    if (this.notasVista === 'papelera' && !papelera.length && !this._notasPapeleraRecienVaciada) this.notasVista = 'activas';
    const vista = this.notasVista === 'archivo' || this.notasVista === 'papelera' ? this.notasVista : 'activas';
    const archivo = vista !== 'activas'; // en Archivo y Papelera no se crea nada
    const buscando = document.activeElement && document.activeElement.id === 'notas-buscar';
    const ficha = (valor, texto) => html`<button type="button" data-on-click="${accion('setNotasVista', valor)}" aria-pressed="${String(valor === vista)}"
      class="min-h-[40px] px-3.5 rounded-full text-xs font-semibold border transition ${valor === vista
        ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'border-slate-800 text-slate-400 hover:text-slate-200'}">${texto}</button>`;
    const hayArchivo = this.listaNotas().some(n => n && !n.deleted && !n.trashedAt && !n.inBaul && n.archived);
    // Las fichas solo salen si hay algo que ver en ellas (el usuario nuevo solo ve sus listas)
    const fichas = [
      hayArchivo || vista === 'archivo' ? ficha('archivo', '📦 Archivo') : '',
      papelera.length || vista === 'papelera' ? ficha('papelera', '🗑️ Papelera') : ''
    ].filter(Boolean);

    container.innerHTML = html`
      <div class="max-w-6xl mx-auto space-y-4 py-2">
        <div class="flex flex-wrap items-end justify-between gap-3">
          <div>
            <span class="text-xs font-mono font-bold uppercase text-slate-400 tracking-wider">Repasar</span>
            <h1 class="text-2xl sm:text-3xl font-display font-extrabold text-white mt-1">📝 Listas y notas</h1>
            <p class="text-xs text-slate-400 mt-1">Compras, recados y pendientes sueltos. Marca la casilla y listo.</p>
          </div>
          ${fichas.length ? html`<div class="flex gap-2">${ficha('activas', 'Activas')}${fichas}</div>` : ''}
        </div>

        <div class="flex flex-col sm:flex-row gap-2 ${archivo ? 'hidden' : ''}">
          <input id="notas-nueva-titulo" type="text" maxlength="300" autocomplete="off" placeholder="Nueva lista… (escribe el nombre y pulsa Enter)"
            data-on-enter="${accion('crearNotaDesdeBarra', 'lista')}"
            class="flex-1 min-h-[44px] px-4 rounded-2xl theme-card border text-sm outline-none focus:border-cyan-500">
          <button type="button" data-on-click="${accion('crearNotaDesdeBarra', 'lista')}"
            class="min-h-[44px] px-5 rounded-2xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold transition">＋ Nueva lista</button>
        </div>
        <p class="-mt-2 text-xs text-slate-400 ${archivo ? 'hidden' : ''}">o
          <button type="button" data-on-click="${accion('crearNotaDesdeBarra', 'nota')}"
            class="min-h-[32px] underline underline-offset-2 hover:text-slate-200">una nota de texto</button>
          · <label class="inline-flex items-center min-h-[32px] underline underline-offset-2 hover:text-slate-200 cursor-pointer" title="Con la descarga de Google Takeout (Keep): el .zip o los .json">traer de Keep
            <input type="file" multiple accept=".zip,.json,application/zip,application/json" data-on-change="${accion('traerDeKeep', '$event')}" class="sr-only"></label></p>

        ${vista === 'papelera' ? '' : html`<input id="notas-buscar" type="search" autocomplete="off" placeholder="Buscar en listas y notas" value="${this.notasBusqueda || ''}"
          data-on-input="${accion('setNotasBusqueda', '$value')}" aria-label="Buscar en listas y notas"
          class="w-full min-h-[40px] px-4 rounded-2xl theme-card border text-sm outline-none focus:border-cyan-500">`}

        <div id="notas-blocs"></div>
        <div id="notas-etiquetas"></div>
        <div id="notas-grid"></div>
      </div>`;
    this.renderNotasGrid();
    if (buscando) {
      // Un sincronizado repinta la vista: no sacar al usuario del buscador
      const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('notas-buscar'));
      if (campo) {
        campo.focus();
        campo.setSelectionRange(campo.value.length, campo.value.length);
      }
    }
  },

  renderNotasGrid() {
    const grid = document.getElementById('notas-grid');
    if (!grid) return;
    if (this.notasVista === 'papelera') return this.renderPapeleraNotas(grid);
    const archivo = this.notasVista === 'archivo';
    this.renderBarraBlocs(archivo);
    const bloc = this.notasBloc || '';
    const todas = NotasCore.todasEtiquetas(this.listaNotas(), archivo);
    if (!todas.includes(this.notasEtiqueta)) this.notasEtiqueta = ''; // ya no existe: no dejar la vista vacía
    const etiqueta = this.notasEtiqueta;
    const barra = document.getElementById('notas-etiquetas');
    if (barra) {
      const ficha = (valor, texto) => html`<button type="button" data-on-click="${accion('setNotasEtiqueta', valor)}" aria-pressed="${String(etiqueta === valor)}"
        class="min-h-[36px] px-3 rounded-full text-xs font-semibold border shrink-0 ${etiqueta === valor ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'border-slate-800 text-slate-400'}">${texto}</button>`;
      barra.innerHTML = todas.length ? html`<div class="flex gap-2 overflow-x-auto py-1" role="group" aria-label="Filtrar por etiqueta">${ficha('', 'Todas')}${todas.map(e => ficha(e, `#${e}`))}</div>` : '';
    }
    const notas = NotasCore.visibles(this.listaNotas(), { archivo, busqueda: this.notasBusqueda || '', etiqueta, bloc });
    if (bloc && this._notasTraer && !archivo) {
      grid.innerHTML = this.renderTraerAlBloc(bloc);
      return;
    }
    if (!notas.length && bloc && !this.notasBusqueda && !etiqueta) {
      grid.innerHTML = html`<div class="text-center py-10 space-y-3">
        <p class="text-sm text-slate-400">El bloc «${bloc}» está vacío. Crea una nota arriba o trae las que ya tienes. Para quitarlo, «✎ Renombrar» y déjalo en blanco.</p>
        ${archivo ? '' : html`<button type="button" data-on-click="${accion('alternarTraerAlBloc')}"
          class="min-h-[44px] px-4 rounded-2xl theme-card border text-sm font-semibold hover:border-cyan-500 transition">＋ Traer notas</button>`}</div>`;
      return;
    }
    if (!notas.length) {
      const mensaje = this.notasBusqueda ? 'Nada coincide con la búsqueda.'
        : archivo ? 'El archivo está vacío.' : 'Aún no hay listas. Empieza con una de estas o escribe el nombre arriba.';
      const atajo = (titulo, texto) => html`<button type="button" data-on-click="${accion('crearListaRapida', titulo)}"
        class="min-h-[44px] px-4 rounded-2xl theme-card border text-sm font-semibold hover:border-cyan-500 transition">${texto}</button>`;
      const vacio = !this.notasBusqueda && !archivo && !etiqueta;
      grid.innerHTML = html`<div class="text-center py-10 space-y-4">
        <p class="text-sm text-slate-400">${mensaje}</p>
        ${vacio ? html`<div class="flex justify-center gap-2">${atajo('Compra', '🛒 Compra')}${atajo('Recados', '📋 Recados')}</div>` : ''}
        ${vacio && window.NexusNative ? html`<p class="text-xs text-slate-400">Consejo: añade el widget «Lista de pendientes» a tu pantalla de inicio para marcar sin abrir la app.</p>` : ''}
      </div>`;
      return;
    }
    const columnas = lista => html`<div class="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-3" data-notas-columnas>${lista.map(n => this.renderNotaCard(n))}</div>`;
    const fijadas = notas.filter(n => n.pinned);
    const otras = notas.filter(n => !n.pinned);
    const titulo = texto => html`<h2 class="text-xs font-mono font-bold uppercase tracking-wider text-slate-400 mb-2">${texto}</h2>`;
    // «Ordenar»: con el dedo, arrastrar solo en este modo (fuera de él, deslizar desplaza la página).
    // Con ratón se puede arrastrar siempre y con teclado, Alt + ↑ ↓ en la tarjeta.
    const ordenando = this._notasOrdenando === true && notas.length > 1;
    const barraOrden = notas.length < 2 ? '' : ordenando
      ? html`<div class="sticky top-0 z-20 mb-3 flex items-center gap-2 p-2 pl-3 rounded-2xl theme-card border border-cyan-500/50">
          <p class="flex-1 text-xs font-semibold">↕ Arrastra las tarjetas para ordenarlas.</p>
          <button type="button" data-on-click="${accion('alternarOrdenarNotas')}" class="min-h-[40px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold">Listo</button></div>`
      : html`<div class="-mt-1 mb-2 flex justify-end"><button type="button" data-on-click="${accion('alternarOrdenarNotas')}"
          class="min-h-[32px] px-3 rounded-full text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-500/20 transition">↕ Ordenar</button></div>`;
    grid.innerHTML = html`
      ${barraOrden}
      ${fijadas.length ? html`<section class="mb-5">${titulo('📌 Fijadas')}${columnas(fijadas)}</section>` : ''}
      ${otras.length ? html`<section>${fijadas.length ? titulo('Otras') : ''}${columnas(otras)}</section>` : ''}`;
    // Reordenar las tarjetas: mantener pulsada (dedo) o arrastrar (ratón). Una vez por elemento.
    if (typeof grid.addEventListener === 'function' && !grid._arrastreNotas) {
      grid._arrastreNotas = true;
      grid.addEventListener('pointerdown', ev => this.empezarArrastreNota(ev));
    }
  },

  renderNotaCard(nota) {
    const MAX = 8;
    const ordenando = this._notasOrdenando === true;
    // Lo recién marcado se queda tachado en su sitio un momento (un toque sin querer se deshace con otro toque)
    const gracia = this._notasEnGracia instanceof Set ? this._notasEnGracia : new Set();
    const pendientes = NotasCore.itemsVivos(nota).filter(i => !i.done || gracia.has(i.id));
    const hechos = NotasCore.hechos(nota).filter(i => !gracia.has(i.id));
    const filas = pendientes.slice(0, MAX).map(item => html`
      <label class="relative z-10 flex items-start gap-2.5 py-1 cursor-pointer ${ordenando ? 'pointer-events-none' : ''}">
        <input type="checkbox" id="tc-${nota.id}-${item.id}" ${item.done ? raw('checked') : ''} class="mt-0.5 h-[18px] w-[18px] shrink-0 accent-cyan-500"
          data-on-change="${accion('marcarItemNota', nota.id, item.id, '$checked', 'tarjeta')}">
        <span class="text-sm leading-snug break-words min-w-0 ${item.done ? 'line-through opacity-60' : ''}">${this.textoConEnlaces(item.text)}${this.iconoRefItem(item)}</span>
      </label>`);
    const resto = pendientes.length - MAX;
    const titulo = nota.title || (nota.kind === 'lista' ? 'Lista sin título' : '');

    // Solo las casillas: fijar, archivar, borrar y el resto están en el editor (menos botones a la vista).
    // La tarjeta no es un botón (dentro hay casillas): el botón es el título, y su ::after la cubre entera
    // (assets/contraste.css, .nota-abrir); las casillas quedan por encima.
    return html`
      <article data-nota-tarjeta="${nota.id}" style="${this.estiloNota(nota)}"
        class="relative break-inside-avoid mb-3 p-4 rounded-2xl theme-card border hover:shadow-lg transition select-none ${ordenando ? 'touch-none cursor-grab border-dashed' : ''} ${this.claseNota(nota)}">
        <div class="flex items-start gap-2">
          <h3 class="flex-1 min-w-0 font-display font-bold text-base break-words">
            <button type="button" id="tarjeta-abrir-${nota.id}" data-on-click="${accion('abrirNota', nota.id)}"
              data-on-keydown="${accion('teclaTarjetaNota', nota.id, '$event')}" aria-keyshortcuts="Alt+ArrowUp Alt+ArrowDown"
              class="nota-abrir w-full text-left break-words">${titulo || html`<span class="sr-only">Abrir nota</span>`}</button>
          </h3>
          ${nota.pinned ? html`<span class="text-sm shrink-0" title="Fijada"><span aria-hidden="true">📌</span><span class="sr-only">Fijada</span></span>` : ''}
        </div>
        ${nota.text ? html`<p class="mt-1 text-sm whitespace-pre-wrap break-words max-h-48 overflow-hidden">${this.textoConEnlaces(nota.text)}</p>` : ''}
        ${filas.length ? html`<div class="mt-2">${filas}</div>` : ''}
        ${resto > 0 ? html`<button type="button" data-on-click="${accion('abrirNota', nota.id)}" class="relative z-10 mt-1 min-h-[32px] text-xs text-slate-400 underline underline-offset-2 hover:text-slate-200">y ${resto} más… ver todos</button>` : ''}
        ${hechos.length ? html`<p class="mt-2 text-xs text-slate-400">✓ ${hechos.length} ${hechos.length === 1 ? 'completado' : 'completados'}</p>` : ''}
        ${NotasCore.avisoVigente(nota) ? html`<p class="mt-2 text-xs font-semibold text-slate-400">⏰ ${this.textoFechaNota(nota.avisoAt)}</p>` : ''}
        ${this.nombreProyecto(nota.projectId) ? html`<p class="mt-2 text-xs font-semibold text-slate-400 break-words">${this.nombreProyecto(nota.projectId)}</p>` : ''}
        ${NotasCore.blocDe(nota) && !this.notasBloc ? html`<p class="mt-2 text-xs font-semibold text-slate-400 break-words">📒 ${NotasCore.blocDe(nota)}</p>` : ''}
        ${NotasCore.etiquetas(nota).length ? html`<p class="mt-2 text-xs text-slate-400 break-words">${NotasCore.etiquetas(nota).map(e => `#${e}`).join(' ')}</p>` : ''}
      </article>`;
  },

  // Los enlaces del texto se abren al tocarlos; quedan por encima del botón que cubre la tarjeta
  textoConEnlaces(texto) {
    if (this._notasOrdenando === true) return texto; // al ordenar, la tarjeta entera se arrastra
    return NotasCore.trozosConEnlaces(texto).map(x => (x.url
      ? html`<a href="${x.url}" target="_blank" rel="noopener noreferrer" class="relative z-10 underline underline-offset-2 text-cyan-400 break-all">${x.texto}</a>` : html`${x.texto}`));
  },

  // ---------------- Traer de Keep (Google Takeout) ----------------
  // Keep no tiene API para cuentas personales: se lee la descarga de Takeout. Traer una descarga más nueva
  // pone al día lo que cambió en Keep sin duplicar (KeepImport.plan).
  async traerDeKeep(ev) {
    const input = ev?.target;
    const archivos = input?.files;
    if (!archivos || !archivos.length) return;
    this.showToast('Leyendo tus notas de Keep…');
    let keep;
    try {
      keep = await KeepImport.leerArchivos(archivos);
    } catch (e) {
      this.showToast('No pude leer ese archivo. Elige el .zip de Takeout o los .json de la carpeta Keep.');
      return;
    } finally {
      if (input) input.value = ''; // poder elegir el mismo archivo otra vez
    }
    if (!keep.length) { this.showToast('No encontré notas de Keep. En Takeout marca solo «Keep» y elige el .zip.'); return; }
    const notas = this.listaNotas();
    const r = KeepImport.plan(keep, notas);
    if (!r.guardar.length) { this.showToast(`Keep: tus ${keep.length} notas ya estaban al día.`); return; }
    const copias = new Map();
    for (const nueva of r.guardar) {
      const i = notas.findIndex(n => n.id === nueva.id);
      if (i >= 0) { copias.set(nueva.id, JSON.parse(JSON.stringify(notas[i]))); notas[i] = nueva; } else notas.push(nueva);
    }
    this.guardarNotas();
    this.repintarVistaNotas();
    const partes = [r.nuevas && `${r.nuevas} nuevas`, r.actualizadas && `${r.actualizadas} actualizadas`].filter(Boolean).join(' y ');
    this.showToast(`📥 Keep: ${partes}.`, () => this.deshacerKeep(r.guardar.map(n => n.id), copias), 'Deshacer');
  },

  // Deshacer: lo nuevo se borra (con marca, para que no vuelva al sincronizar) y lo actualizado vuelve a como estaba
  deshacerKeep(ids, copias) {
    const notas = this.listaNotas();
    const now = new Date().toISOString();
    for (const id of ids) {
      const i = notas.findIndex(n => n.id === id);
      if (i < 0) continue;
      const antes = copias.get(id);
      notas[i] = antes ? { ...antes, updatedAt: now, metaAt: now, items: (antes.items || []).map(it => ({ ...it, updatedAt: now })) }
        : { ...notas[i], deleted: true, items: [], updatedAt: now, metaAt: now };
    }
    this.guardarNotas();
    this.repintarVistaNotas();
  },

  // ---------------- Papelera ----------------
  renderPapeleraNotas(grid) {
    const notas = NotasCore.papelera(this.listaNotas()).filter(n => !n.inBaul);
    if (!notas.length) {
      grid.innerHTML = html`<p class="text-center py-10 text-sm text-slate-400">La papelera está vacía.</p>`;
      return;
    }
    const tarjeta = nota => {
      const dias = NotasCore.diasEnPapelera(nota);
      const titulo = nota.title || (nota.kind === 'lista' ? 'Lista sin título' : 'Nota sin título');
      const lineas = nota.kind === 'lista' ? NotasCore.itemsVivos(nota).map(i => i.text).filter(Boolean) : [];
      return html`
        <article style="${this.estiloNota(nota)}" class="break-inside-avoid mb-3 p-4 rounded-2xl theme-card border ${this.claseNota(nota)}">
          <h3 class="font-display font-bold text-base break-words">${titulo}</h3>
          ${nota.text ? html`<p class="mt-1 text-sm whitespace-pre-wrap break-words max-h-24 overflow-hidden opacity-80">${nota.text}</p>` : ''}
          ${lineas.length ? html`<p class="mt-1 text-sm break-words opacity-80">${lineas.slice(0, 5).join(' · ')}${lineas.length > 5 ? ` · y ${lineas.length - 5} más` : ''}</p>` : ''}
          <p class="mt-2 text-xs text-slate-400">${dias <= 1 ? 'Se borra hoy o mañana' : `Se borra en ${dias} días`}</p>
          <div class="mt-2 flex flex-wrap gap-1">
            <button type="button" data-on-click="${accion('recuperarNota', nota.id)}"
              class="min-h-[40px] px-3 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition">↩ Recuperar</button>
            <button type="button" data-on-click="${accion('borrarYaNota', nota.id)}"
              class="min-h-[40px] px-3 rounded-xl text-xs font-semibold opacity-80 hover:opacity-100 hover:bg-slate-500/20 transition">Borrar ya</button>
          </div>
        </article>`;
    };
    grid.innerHTML = html`
      <div class="flex flex-wrap items-center justify-between gap-2 mb-3">
        <p class="text-xs text-slate-400">Lo que borras se queda aquí ${NotasCore.DIAS_PAPELERA} días y después se borra solo.</p>
        <button type="button" data-on-click="${accion('vaciarPapeleraNotas')}"
          class="min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-500/20 transition">Vaciar papelera</button>
      </div>
      <div class="columns-1 sm:columns-2 lg:columns-3 xl:columns-4 gap-3">${notas.map(tarjeta)}</div>`;
  },

  recuperarNota(id) {
    const nota = this.notaPorId(id);
    if (!nota || !nota.trashedAt) return;
    NotasCore.sacarDePapelera(nota);
    this.notaCambiada(nota, { meta: true });
    this.repintarVistaNotas();
    this.showToast('↩ Recuperada.');
  },

  async borrarYaNota(id) {
    const nota = this.notaPorId(id);
    if (!nota) return;
    const ok = await this.confirmar({ titulo: '¿Borrar para siempre?', mensaje: `«${NotasCore.resumen(nota).slice(0, 60)}» sale de la papelera y no se podrá recuperar.`, aceptar: 'Borrar', peligro: true });
    if (!ok || !this.notaPorId(id)) return;
    const copia = JSON.parse(JSON.stringify(nota));
    NotasCore.borrarDeVerdad(nota);
    this.notaCambiada(nota, { meta: true });
    this._notasPapeleraRecienVaciada = true; // quedarse en la papelera vacía y no saltar a Activas
    this.repintarVistaNotas();
    this._notasPapeleraRecienVaciada = false;
    this.showToast('Borrada para siempre.', () => this.restaurarNota(copia), 'Deshacer');
  },

  async vaciarPapeleraNotas() {
    if (!NotasCore.papelera(this.listaNotas()).some(n => !n.inBaul)) return;
    const cuantas = NotasCore.papelera(this.listaNotas()).filter(n => !n.inBaul).length;
    const ok = await this.confirmar({ titulo: '¿Vaciar la papelera?', mensaje: `${cuantas === 1 ? 'La nota' : `Las ${cuantas} notas`} de la papelera se borran para siempre.`, aceptar: 'Vaciar', peligro: true });
    if (!ok) return;
    const notas = NotasCore.papelera(this.listaNotas()).filter(n => !n.inBaul);
    if (!notas.length) return;
    const copias = notas.map(n => JSON.parse(JSON.stringify(n)));
    notas.forEach(n => {
      NotasCore.borrarDeVerdad(n);
      this.notaCambiada(n, { meta: true });
    });
    this._notasPapeleraRecienVaciada = true;
    this.repintarVistaNotas();
    this._notasPapeleraRecienVaciada = false;
    this.showToast(`Papelera vaciada (${notas.length}).`, () => copias.forEach(c => this.restaurarNota(c)), 'Deshacer');
  },

  // Atajos del estado vacío: «Compra», «Recados»
  crearListaRapida(titulo) {
    this._notasOrdenando = false;
    const nota = NotasCore.crear({ kind: 'lista', title: String(titulo || '').slice(0, 300) });
    if (this.notasBloc) nota.bloc = this.notasBloc;
    this.listaNotas().push(nota);
    this._notaRecienCreada = nota.id;
    this.notaCambiada(nota, { meta: true });
    this.renderNotasGrid();
    this.abrirNota(nota.id);
  },

  setNotasVista(vista) {
    this.notasVista = vista === 'archivo' || vista === 'papelera' ? vista : 'activas';
    this._notasOrdenando = false;
    this.render();
  },

  setNotasEtiqueta(etiqueta) {
    this.notasEtiqueta = String(etiqueta || '');
    this.renderNotasGrid();
  },

  // No repinta el editor: se dispara al salir del campo y repintar se tragaría el clic siguiente
  setNotaEtiquetas(id, texto) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.labels = NotasCore.limpiarEtiquetas(texto);
    this.notaCambiada(nota, { meta: true });
  },

  setNotasBusqueda(texto) {
    this.notasBusqueda = String(texto || '');
    this.renderNotasGrid();
  },

  // ---------------- Crear, abrir y cerrar ----------------
  crearNotaDesdeBarra(kind) {
    this._notasOrdenando = false;
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('notas-nueva-titulo'));
    const nota = NotasCore.crear({ kind, title: campo ? campo.value.trim() : '' });
    if (campo) campo.value = '';
    if (this.notasEtiqueta) nota.labels = [this.notasEtiqueta]; // creada dentro de una etiqueta: la lleva
    if (this.notasBloc) nota.bloc = this.notasBloc; // creada dentro de un bloc: va a ese bloc
    this.listaNotas().push(nota);
    this._notaRecienCreada = nota.id;
    this.notaCambiada(nota, { meta: true });
    this.renderNotasGrid();
    this.abrirNota(nota.id);
  },

  abrirNota(id) {
    if (!this.buscarNota(id) || (this._notasOrdenando && this.currentView === 'notas')) return;
    const yaAbierta = this.notaAbiertaId;
    this.notaAbiertaId = id;
    if (!yaAbierta && typeof history !== 'undefined' && history.pushState) {
      // Atrás (Android) cierra el editor y se queda en la misma pantalla
      history.pushState({ view: this.currentView, nota: id }, '', location.hash);
      this._notaEnHistorial = true;
    }
    this.renderNotaEditor();
    // Solo al crear: en el móvil, abrir una lista para marcar algo no debe sacar el teclado
    if (this._notaRecienCreada !== id) return;
    const nota = this.buscarNota(id);
    const foco = !nota.title ? 'nota-editor-titulo' : nota.kind === 'lista' ? 'nota-item-nuevo' : 'nota-editor-texto';
    setTimeout(() => document.getElementById(foco)?.focus(), 50);
  },

  cerrarNota(desdeAtras = false) {
    const id = this.notaAbiertaId;
    this.notaAbiertaId = null;
    this._notaPantallaCompleta = false;
    this._notaMasAbierto = false; // «Más opciones» no se queda abierto para las notas siguientes
    this._notaPanel = null;
    this._notaConTexto = null;
    this._notaConCasillas = null;
    const pasos = (this._notaEnHistorial ? 1 : 0) + (this._notaCompletaEnHistorial ? 1 : 0);
    this._notaCompletaEnHistorial = false;
    if (this._notaEnHistorial) {
      this._notaEnHistorial = false;
      // Con «Listo» se quitan las entradas que pusieron abrirNota (y la pantalla completa);
      // con Atrás ya las quitó el navegador
      if (desdeAtras !== true && history.state && history.state.nota) {
        this._notaIgnorarPop = true;
        history.go(-pasos);
      }
    }
    document.getElementById('nota-editor')?.remove();
    document.body.classList.remove('editor-abierto');
    const nota = id ? this.buscarNota(id) : null;
    // Como en Keep: una nota que se abre y se cierra vacía no se guarda
    // Los pendientes que se dejaron vacíos (Enter sin escribir) no se guardan
    const vacios = nota ? NotasCore.itemsVivos(nota).filter(i => !String(i.text || '').trim()) : [];
    if (vacios.length) {
      vacios.forEach(i => NotasCore.marcarBorrado(i));
      this.notaCambiada(nota);
    }
    if (nota && this._notaRecienCreada === id && NotasCore.estaVacia(nota)) {
      Object.assign(nota, { deleted: true, items: [] });
      this.notaCambiada(nota, { meta: true });
    } else if (this._notasGuardarTimer) {
      this.guardarNotas();
    }
    this._notaRecienCreada = null;
    if (this.currentView === 'notas') this.renderNotasGrid();
    if (this.currentView === 'baul' && this.baulUnlocked) this.render();
    // El foco vuelve a la tarjeta de la que se abrió (teclado y lector de pantalla). Con espera:
    // volver atrás en el historial repinta la vista justo después.
    if (id) setTimeout(() => document.getElementById(`tarjeta-abrir-${id}`)?.focus({ preventScroll: true }), 120);
  },

  abrirDesdeWidget(id) {
    this._notasOrdenando = false;
    this.navigate('notas');
    if (id && this.buscarNota(id)) this.abrirNota(id);
  },

  // ---------------- Editor ----------------
  renderNotaEditor() {
    const nota = this.notaAbiertaId ? this.buscarNota(this.notaAbiertaId) : null;
    if (!nota) {
      this.notaAbiertaId = null;
      document.getElementById('nota-editor')?.remove();
      document.body.classList.remove('editor-abierto');
      return;
    }
    let overlay = document.getElementById('nota-editor');
    if (!overlay) {
      overlay = document.createElement('div');
      overlay.id = 'nota-editor'; // sin el prefijo "modal-": closeAllModals() lo escondería sin guardar
      // Sin desenfoque de fondo: con las animaciones de detrás obligaba a recomponer la pantalla en cada
      // fotograma y el teclado iba con retraso en móviles modestos
      overlay.className = 'fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/70 sm:p-4';
      overlay.setAttribute('role', 'dialog');
      overlay.setAttribute('aria-modal', 'true');
      overlay.setAttribute('aria-label', 'Editar lista o nota');
      overlay.addEventListener('click', ev => { if (ev.target === overlay) this.cerrarNota(); });
      // Escape: primero sale de pantalla completa; si no, cierra
      overlay.addEventListener('keydown', ev => {
        if (ev.key !== 'Escape') return;
        if (this._notaPantallaCompleta) this.alternarNotaCompleta(false);
        else this.cerrarNota();
      });
      // Reordenar pendientes: mantener pulsada el asa ⋮⋮ y arrastrar (ratón o dedo)
      overlay.addEventListener('pointerdown', ev => this.empezarArrastreItem(ev));
      document.body.appendChild(overlay);
      document.body.classList.add('editor-abierto');
      if (!this._notaPopstate) {
        // Botón atrás de Android: cierra el editor
        this._notaPopstate = () => {
          if (this._notaIgnorarPop) { this._notaIgnorarPop = false; return; }
          // Atrás en pantalla completa: vuelve al tamaño normal sin cerrar
          if (this.notaAbiertaId && this._notaCompletaEnHistorial) {
            this._notaCompletaEnHistorial = false;
            this._notaPantallaCompleta = false;
            this.renderNotaEditor();
            return;
          }
          if (this.notaAbiertaId) this.cerrarNota(true);
        };
        window.addEventListener('popstate', this._notaPopstate);
      }
    }
    const id = nota.id;
    const completa = this._notaPantallaCompleta === true;
    overlay.classList.toggle('sm:p-4', !completa);
    const esLista = nota.kind === 'lista';
    const mas = this._notaMasAbierto === true;
    const pendientes = NotasCore.pendientes(nota);
    const hechos = NotasCore.hechos(nota);
    // Nota mixta: texto y casillas a la vez. Cada parte sale si tiene algo o si se pidió añadirla.
    const conTexto = !esLista || !!String(nota.text || '').trim() || this._notaConTexto === id;
    const conCasillas = esLista || NotasCore.itemsVivos(nota).length > 0 || this._notaConCasillas === id;
    const panel = this._notaPanel && this._notaPanel.notaId === id ? this._notaPanel : null;
    const panelItem = item => (panel && panel.itemId === item.id ? this.renderPanelNota(nota, item) : '');
    const fila = (item, asa = false) => html`
      <div data-item-bloque="${item.id}">
      <div class="flex items-center gap-2.5 py-0.5" data-item-fila="${item.id}">
        ${asa ? html`<button type="button" data-asa-item="${item.id}" aria-label="Mover: ${item.text || 'pendiente'}" title="Arrastra para mover (o Alt + ↑ ↓)" style="touch-action: none"
          class="h-9 w-5 -ml-1 shrink-0 cursor-grab select-none rounded text-sm leading-none opacity-70 hover:opacity-100 focus-visible:opacity-100">⋮⋮</button>` : ''}
        <input type="checkbox" id="nota-check-${item.id}" ${item.done ? raw('checked') : ''} aria-label="${item.done ? 'Desmarcar' : 'Completar'}: ${item.text || 'pendiente vacío'}" class="h-5 w-5 shrink-0 accent-cyan-500"
          data-on-change="${accion('marcarItemNota', id, item.id, '$checked')}">
        <input id="nota-item-${item.id}" type="text" value="${item.text}" maxlength="2000" aria-label="Texto del pendiente" enterkeyhint="next"
          data-on-input="${accion('escribirItemNota', id, item.id, '$value')}"
          data-on-change="${accion('setItemNotaTexto', id, item.id, '$value')}" data-on-keydown="${accion('teclaItemNota', id, item.id, '$event')}"
          class="flex-1 min-w-0 min-h-[40px] bg-transparent text-sm outline-none border-b border-transparent focus:border-cyan-500 ${item.done ? 'line-through opacity-60' : ''}">
        ${this.chipRefItem(id, item)}
        ${nota.inBaul ? '' : html`<button type="button" data-on-click="${accion('abrirPanelNota', id, item.id)}" aria-expanded="${String(!!(panel && panel.itemId === item.id))}"
          aria-label="Más para «${item.text || 'pendiente'}»: tarea, agenda, nota aparte, mover" title="Convertir en tarea, evento o nota, o mover a otra lista"
          class="h-9 w-8 shrink-0 rounded-full opacity-70 hover:opacity-100 hover:bg-slate-500/20 transition">⋯</button>`}
        <button type="button" data-on-click="${accion('borrarItemNota', id, item.id)}" aria-label="Quitar pendiente" title="Quitar"
          class="h-9 w-9 shrink-0 rounded-full opacity-80 hover:opacity-100 hover:bg-slate-500/20 transition">✕</button>
      </div>
      ${panelItem(item)}
      </div>`;
    const actual = NotasCore.colorValido(nota.color) ? nota.color : 'ninguno';
    const libre = !NotasCore.COLORES[actual];
    // Los del selector y, si la nota trae uno antiguo, también ese (para que se vea cuál tiene)
    const claves = libre || NotasCore.COLORES_SELECTOR.includes(actual) ? NotasCore.COLORES_SELECTOR : [...NotasCore.COLORES_SELECTOR, actual];
    const colores = [...claves.map(clave => [clave, NotasCore.COLORES[clave]]).map(([clave, color]) => html`
      <button type="button" data-on-click="${accion('setNotaColor', id, clave)}" title="${color.nombre}" aria-label="Color ${color.nombre}" aria-pressed="${String(actual === clave)}"
        style="${color.rgb ? `background-color: rgba(${color.rgb}, 0.85);` : ''}"
        class="nota-swatch ${color.rgb ? '' : 'nota-swatch-ninguno'} h-7 w-7 shrink-0 rounded-full border-2 text-xs ${actual === clave ? 'border-cyan-400 scale-110' : 'border-slate-500/40'}">${color.rgb ? '' : '⦸'}</button>`),
    // Cualquier otro color: selector del sistema. Se aplica al cerrarlo («change»), no a cada paso.
    html`<label title="Otro color" aria-label="Elegir cualquier color" style="${libre ? `background-color: rgba(${NotasCore.rgbDe(actual)}, 0.85);` : 'background: conic-gradient(#f43f5e, #eab308, #10b981, #06b6d4, #8b5cf6, #f43f5e);'}"
        class="nota-swatch relative h-7 w-7 shrink-0 rounded-full border-2 cursor-pointer overflow-hidden ${libre ? 'border-cyan-400 scale-110' : 'border-slate-500/40'}">
        <input type="color" value="${NotasCore.hexDe(actual)}" data-on-change="${accion('setNotaColor', id, '$value')}"
          class="absolute inset-0 h-full w-full cursor-pointer opacity-0">
      </label>`];
    const accionPie = (metodo, texto) => html`<button type="button" data-on-click="${accion(metodo, id)}"
      class="min-h-[40px] px-3 rounded-xl text-xs font-semibold opacity-80 hover:opacity-100 hover:bg-slate-500/20 transition">${texto}</button>`;

    // vh primero y dvh después: un WebView de Android antiguo sin dvh se queda con vh en vez de sin alto
    // (sin alto, la nota grande salía cortada por la mitad)
    const altoCompleto = ';height:100vh;height:100dvh;max-height:100vh;max-height:100dvh';
    const altoNormal = ';max-height:92vh;max-height:92dvh';
    overlay.innerHTML = html`
      <div style="${this.estiloNota(nota)}${completa ? altoCompleto : altoNormal}" class="${completa ? 'w-full rounded-none' : 'w-full sm:max-w-lg rounded-t-3xl sm:rounded-3xl'} flex flex-col theme-card border shadow-2xl ${this.claseNota(nota)}">
        <div class="flex items-center gap-2 px-4 pt-4">
          <input id="nota-editor-titulo" type="text" value="${nota.title || ''}" maxlength="300" placeholder="Título" autocomplete="off"
            data-on-input="${accion('setNotaTitulo', id, '$value')}" data-on-enter="${accion('enfocarNuevoItemNota')}"
            class="flex-1 min-w-0 min-h-[44px] bg-transparent font-display font-bold text-lg outline-none">
          <button type="button" data-on-click="${accion('alternarNotaCompleta')}" title="${completa ? 'Volver al tamaño normal' : 'Pantalla completa'}" aria-label="${completa ? 'Volver al tamaño normal' : 'Pantalla completa'}" aria-pressed="${String(completa)}"
            class="h-10 w-10 shrink-0 rounded-full hover:bg-slate-500/20 transition opacity-70 hover:opacity-100">${completa ? '🗗' : '⛶'}</button>
          ${nota.inBaul ? '' : html`<button type="button" data-on-click="${accion('abrirPanelNota', id, '')}" aria-expanded="${String(!!(panel && !panel.itemId))}"
            title="Recordármelo, o llevarla a Tareas o a la Agenda" aria-label="Recordármelo, o llevarla a Tareas o a la Agenda"
            class="h-10 w-10 shrink-0 rounded-full hover:bg-slate-500/20 transition ${NotasCore.avisoVigente(nota) ? '' : 'opacity-60'}">⏰</button>`}
          ${nota.inBaul || typeof this.botonFavorito !== 'function' ? '' : raw(this.botonFavorito('nota', id))}
          <button type="button" data-on-click="${accion('fijarNota', id)}" title="${nota.pinned ? 'Dejar de fijar' : 'Fijar arriba'}" aria-label="${nota.pinned ? 'Dejar de fijar' : 'Fijar arriba'}"
            class="h-10 w-10 shrink-0 rounded-full hover:bg-slate-500/20 transition ${nota.pinned ? '' : 'opacity-60'}">${nota.pinned ? '📌' : '📍'}</button>
        </div>

        <div class="flex-1 min-h-0 overflow-y-auto px-4 py-2 flex flex-col">
          ${panel && !panel.itemId ? this.renderPanelNota(nota, null) : ''}
          ${this.renderEnlacesNota(nota)}
          ${conTexto ? html`
            <textarea id="nota-editor-texto" rows="${conCasillas ? 3 : 8}" maxlength="${NotasCore.MAX_TEXTO}" placeholder="Escribe una nota…"
              data-on-input="${accion('setNotaTexto', id, '$value')}"
              ${conCasillas ? raw('data-autoalto="1"') : ''}
              class="nota-texto w-full ${conCasillas ? 'shrink-0 overflow-hidden' : 'flex-1 min-h-[13rem]'} bg-transparent text-sm leading-relaxed outline-none resize-none">${nota.text || ''}</textarea>` : ''}
          ${conCasillas ? html`
            <div id="nota-pendientes">${pendientes.map(item => fila(item, pendientes.length > 1))}</div>
            <div class="flex items-center gap-2.5 py-1">
              <span class="h-5 w-5 shrink-0 text-center leading-5 opacity-60" aria-hidden="true">＋</span>
              <input id="nota-item-nuevo" type="text" maxlength="2000" placeholder="Añadir pendiente" autocomplete="off" enterkeyhint="done"
                data-on-enter="${accion('agregarItemNota', id)}"
                class="flex-1 min-w-0 min-h-[44px] bg-transparent text-sm outline-none border-b border-slate-500/30 focus:border-cyan-500">
              <button type="button" data-on-click="${accion('agregarItemNota', id)}"
                class="min-h-[40px] px-3 shrink-0 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition">Añadir</button>
            </div>
            ${hechos.length ? html`
              <details class="mt-2" ${this._notaHechosAbiertos ? raw('open') : ''} data-on-click="${accion('recordarHechosNota', '$event')}">
                <summary class="cursor-pointer text-xs font-semibold text-slate-400 py-2">✓ ${hechos.length} ${hechos.length === 1 ? 'completado' : 'completados'}</summary>
                ${hechos.map(item => fila(item))}
                <div class="mt-1 flex flex-wrap gap-1">
                  <button type="button" data-on-click="${accion('desmarcarTodoNota', id)}"
                    class="min-h-[36px] px-3 rounded-xl text-xs font-semibold text-cyan-300 hover:bg-slate-500/20 transition">↺ Desmarcar todo</button>
                  <button type="button" data-on-click="${accion('borrarHechosNota', id)}"
                    class="min-h-[36px] px-3 rounded-xl text-xs font-semibold text-slate-400 hover:bg-slate-500/20 transition">Quitar los completados</button>
                </div>
              </details>` : ''}
          ` : ''}
          ${conTexto && conCasillas ? '' : html`<div class="flex flex-wrap gap-1 pt-1">
            ${conCasillas ? '' : html`<button type="button" data-on-click="${accion('anadirCasillasNota', id)}"
              class="min-h-[36px] px-2 rounded-xl text-xs font-semibold opacity-70 hover:opacity-100 hover:bg-slate-500/20 transition">☑ Añadir casillas</button>`}
            ${conTexto ? '' : html`<button type="button" data-on-click="${accion('anadirTextoNota', id)}"
              class="min-h-[36px] px-2 rounded-xl text-xs font-semibold opacity-70 hover:opacity-100 hover:bg-slate-500/20 transition">📝 Añadir texto</button>`}
          </div>`}
        </div>

        <div id="nota-editor-ajustes" class="px-4 pt-2 pb-4 border-t theme-border space-y-2">
          ${mas ? html`
          <input type="text" value="${NotasCore.etiquetas(nota).join(', ')}" maxlength="180" autocomplete="off" placeholder="# Etiquetas, separadas por comas"
            aria-label="Etiquetas" data-on-change="${accion('setNotaEtiquetas', id, '$value')}"
            class="w-full min-h-[40px] bg-transparent text-xs outline-none border-b border-slate-500/30 focus:border-cyan-500">
          <div class="flex items-center gap-2 overflow-x-auto py-1" role="group" aria-label="Color">${colores}</div>
          ${nota.inBaul ? '' : html`<label class="flex items-center gap-2 text-xs"><span class="shrink-0 opacity-80">📁 Proyecto</span>
            <select aria-label="Proyecto" data-on-change="${accion('setNotaProyecto', id, '$value')}"
              class="nota-select flex-1 min-w-0 min-h-[36px] rounded-lg theme-card border px-2 text-xs">
              <option value="">Ninguno</option>
              ${(this.state.projects || []).filter(p => !p.inBaul).map(p => html`<option value="${p.id}" ${nota.projectId === p.id ? raw('selected') : ''}>${p.emoji || '📁'} ${p.name}</option>`)}
            </select></label>`}
          <div class="flex flex-wrap items-center gap-1">
            ${accionPie('alternarTipoNota', esLista ? '📝 Pasar a texto' : '☑ Pasar a casillas')}
            ${nota.inBaul ? '' : accionPie('archivarNota', nota.archived ? '📤 Sacar del archivo' : '📦 Archivar')}
            ${nota.inBaul || !window.NexusNative ? '' : accionPie('alternarNotaEnWidget', nota.ocultoWidget ? '📱 Mostrar en el widget' : '🙈 No mostrar en el widget')}
            ${nota.inBaul ? '' : accionPie('duplicarNota', '📄 Hacer una copia')}
            ${accionPie('copiarTextoNota', '📋 Copiar el texto')}
            ${nota.inBaul ? '' : accionPie('abrirPanelBloc', NotasCore.blocDe(nota) ? `📒 Bloc: ${NotasCore.blocDe(nota)}` : '📒 A un bloc')}
            ${conTexto && !nota.inBaul && String(nota.text || '').trim().length > 1 ? accionPie('dividirNota', '✂ Dividir aquí') : ''}
            ${accionPie('notaAlBaul', nota.inBaul ? '📤 Sacar del Baúl' : '🔒 Al Baúl')}
            ${accionPie('borrarNota', '🗑️ Borrar')}
          </div>` : ''}
          <div class="flex items-center gap-1">
            <button type="button" data-on-click="${accion('alternarNotaMas')}" aria-expanded="${String(mas)}"
              class="min-h-[40px] px-3 rounded-xl text-xs font-semibold opacity-80 hover:opacity-100 hover:bg-slate-500/20 transition">${mas ? '▴ Menos opciones' : '▾ Más opciones'}</button>
            <span class="ml-auto text-[11px] opacity-60" title="Lo que escribes se guarda mientras escribes: no hace falta pulsar Listo">✓ Se guarda solo</span>
            <button type="button" data-on-click="${accion('cerrarNota')}"
              class="min-h-[40px] px-5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold transition">Listo</button>
          </div>
        </div>
      </div>`;
    this.ajustarAltoTextoNota();
  },

  // Nota mixta (texto y casillas): el texto crece con lo escrito y se desplaza toda la nota, en vez de
  // quedarse en 3 líneas con su propia barra (en pantalla completa se veía solo un trozo y el resto vacío)
  ajustarAltoTextoNota() {
    const ta = document.getElementById('nota-editor-texto');
    if (!(ta instanceof HTMLTextAreaElement) || ta.dataset.autoalto !== '1') return;
    const caja = ta.parentElement;
    const scroll = caja ? caja.scrollTop : 0;
    ta.style.height = 'auto';
    ta.style.height = `${Math.max(ta.scrollHeight, 72)}px`;
    if (caja) caja.scrollTop = scroll;
  },

  // Pantalla completa del editor y vuelta al tamaño normal (también con Atrás o Escape)
  alternarNotaCompleta(valor) {
    if (!this.notaAbiertaId) return;
    const completa = typeof valor === 'boolean' ? valor : !this._notaPantallaCompleta;
    if (completa === !!this._notaPantallaCompleta) return;
    this._notaPantallaCompleta = completa;
    if (completa && this._notaEnHistorial && history.pushState) {
      history.pushState({ view: this.currentView, nota: this.notaAbiertaId, completa: true }, '', location.hash);
      this._notaCompletaEnHistorial = true;
    } else if (!completa && this._notaCompletaEnHistorial) {
      this._notaCompletaEnHistorial = false;
      this._notaIgnorarPop = true;
      history.back();
    }
    this.renderNotaEditor();
  },

  alternarNotaMas() {
    this._notaMasAbierto = !this._notaMasAbierto;
    this.renderNotaEditor();
  },

  recordarHechosNota(ev) {
    // El editor se repinta al marcar: recordar si "completados" estaba desplegado
    if (ev && ev.target instanceof Element && ev.target.closest('summary')) {
      this._notaHechosAbiertos = !ev.target.closest('details').open;
    }
  },

  enfocarNuevoItemNota() {
    document.getElementById('nota-item-nuevo')?.focus();
  },

  // ---------------- Cambios ----------------
  setNotaTitulo(id, texto) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.title = String(texto || '').slice(0, 300);
    this.notaCambiada(nota, { meta: true, alEscribir: true });
  },

  setNotaTexto(id, texto) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.text = String(texto || '').slice(0, NotasCore.MAX_TEXTO);
    this.notaCambiada(nota, { meta: true, alEscribir: true });
    this.ajustarAltoTextoNota();
  },

  setNotaProyecto(id, projectId) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    const p = (this.state.projects || []).find(x => x.id === projectId && !x.inBaul);
    nota.projectId = p ? p.id : null;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
  },

  // El Baúl guarda notas y listas tras el PIN: no salen en Notas, la búsqueda, Nexus ni los widgets
  async notaAlBaul(id, ev) {
    this.detenerClic(ev);
    const nota = this.buscarNota(id);
    if (!nota) return;
    // Entrar o salir del Baúl exige la frase: dentro se guarda cifrada y para sacarla hay que descifrarla
    if (!this.baulAbierto() && !(await this.pedirFraseBaul())) return;
    if (BaulCore.estaSellado(nota)) return this.avisar('No se pudo descifrar esta nota.');
    nota.inBaul = !nota.inBaul;
    if (nota.inBaul) Object.assign(nota, { pinned: false, archived: false, projectId: null });
    this.notaCambiada(nota, { meta: true });
    if (this.notaAbiertaId === id) this.cerrarNota();
    this.refrescarNotas();
    if (this.currentView === 'baul') this.render();
    if (nota.inBaul) await this._guardarEnBaulYCerrar();
    this.showToast(nota.inBaul ? '🔒 Guardada cifrada en el Baúl.' : '📤 Fuera del Baúl, ya sin cifrar.', () => this.notaAlBaul(id), 'Deshacer');
  },

  setNotaColor(id, color) {
    const nota = this.buscarNota(id);
    color = String(color || '').toLowerCase();
    if (!nota || !NotasCore.colorValido(color)) return;
    nota.color = color;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
  },

  fijarNota(id, ev) {
    this.detenerClic(ev);
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.pinned = !nota.pinned;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
  },

  // Para listas privadas que no deben verse en la pantalla de inicio del móvil
  alternarNotaEnWidget(id, ev) {
    this.detenerClic(ev);
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.ocultoWidget = !nota.ocultoWidget;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    this.showToast(nota.ocultoWidget ? '🙈 Ya no sale en el widget.' : '📱 Vuelve a salir en el widget.', () => this.alternarNotaEnWidget(id), 'Deshacer');
  },

  archivarNota(id, ev) {
    this.detenerClic(ev);
    const nota = this.buscarNota(id);
    if (!nota) return;
    nota.archived = !nota.archived;
    if (nota.archived) nota.pinned = false;
    this.notaCambiada(nota, { meta: true });
    if (this.notaAbiertaId === id) this.cerrarNota();
    this.repintarVistaNotas();
    this.showToast(nota.archived ? '📦 Archivada.' : '📤 De vuelta en tus listas.', () => this.archivarNota(id), 'Deshacer');
  },

  // Borrar manda a la papelera 7 días (como Keep). Las del Baúl no: fuera del Baúl no deben quedar ni en la papelera.
  // Borrar pide confirmación (Luis, 2026-12-17); el Deshacer del aviso se queda como red extra
  async borrarNota(id, ev) {
    this.detenerClic(ev);
    const nota = this.buscarNota(id);
    if (!nota) return;
    const nombre = NotasCore.resumen(nota).slice(0, 60);
    const ok = await this.confirmar({
      titulo: '¿Borrar esta nota?',
      mensaje: nota.inBaul ? `«${nombre}» se borra del Baúl.` : `«${nombre}» va a la papelera y puedes recuperarla durante ${NotasCore.DIAS_PAPELERA} días.`,
      aceptar: 'Borrar', peligro: true
    });
    if (!ok || !this.buscarNota(id)) return;
    if (!nota.inBaul) {
      if (this.notaAbiertaId === id) {
        this._notaRecienCreada = null;
        this.cerrarNota();
      }
      NotasCore.aPapelera(nota);
      this.notaCambiada(nota, { meta: true });
      this.repintarVistaNotas();
      this.showToast(`🗑️ En la papelera ${NotasCore.DIAS_PAPELERA} días.`, () => this.recuperarNota(id), 'Deshacer');
      return;
    }
    const copia = JSON.parse(JSON.stringify(nota));
    if (this.notaAbiertaId === id) {
      this._notaRecienCreada = null;
      this.cerrarNota();
    }
    Object.assign(nota, { deleted: true, title: '', text: '', items: [] });
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    this.showToast('🗑️ Borrada.', () => this.restaurarNota(copia), 'Deshacer');
  },

  restaurarNota(copia) {
    const notas = this.listaNotas();
    const i = notas.findIndex(n => n.id === copia.id);
    copia.deleted = false;
    if (i >= 0) notas[i] = copia;
    else notas.push(copia);
    this.notaCambiada(copia, { meta: true });
    this.refrescarNotas();
  },

  // «Hacer una copia» (Keep): útil para listas plantilla (maleta, mudanza). Abre la copia.
  duplicarNota(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    const copia = NotasCore.duplicar(nota);
    this.listaNotas().push(copia);
    this.notaCambiada(copia, { meta: true });
    this.cerrarNota();
    this.abrirNota(copia.id);
    this.showToast('📄 Copia creada.');
  },

  avisarListaLlena() {
    this.showToast(`Esta lista está llena (${NotasCore.MAX_ITEMS} pendientes). Quita los completados o empieza otra.`);
  },

  alternarTipoNota(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    if (nota.kind === 'lista') NotasCore.aTexto(nota);
    else NotasCore.aLista(nota);
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
  },

  agregarItemNota(id) {
    const nota = this.buscarNota(id);
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('nota-item-nuevo'));
    if (!nota || !campo) return;
    // Pegar varias líneas crea un pendiente por línea
    const textos = campo.value.split(/\r?\n/).map(t => t.trim()).filter(Boolean);
    if (!textos.length) return;
    const caben = NotasCore.MAX_ITEMS - NotasCore.itemsVivos(nota).length;
    if (caben <= 0) return this.avisarListaLlena();
    if (textos.length > caben) this.avisarListaLlena();
    nota.items = [...(nota.items || []), ...textos.slice(0, caben).map(t => NotasCore.crearItem(t.slice(0, 2000)))];
    this.notaCambiada(nota);
    this.refrescarNotas();
    this.enfocarNuevoItemNota();
  },

  itemDeNota(id, itemId) {
    const nota = this.buscarNota(id);
    const item = nota ? (nota.items || []).find(i => i.id === itemId && !i.deleted) : null;
    return item ? { nota, item } : null;
  },

  // Desde la tarjeta, lo marcado se queda tachado en su sitio GRACIA_MS antes de bajar a completados:
  // un toque sin querer al desplazarse se deshace con otro toque. Desde el editor baja al momento.
  marcarItemNota(id, itemId, hecho, desde = 'editor') {
    const par = this.itemDeNota(id, itemId);
    if (!par) return;
    // Siguiente casilla sin marcar, para no perder el foco del teclado al repintar
    const vivos = NotasCore.pendientes(par.nota);
    const pos = vivos.findIndex(i => i.id === itemId);
    const siguiente = pos >= 0 ? (vivos[pos + 1] || vivos[pos - 1] || null) : null;
    par.item.done = hecho === true;
    par.item.updatedAt = new Date().toISOString();
    this.notaCambiada(par.nota);
    if (par.item.done && 'vibrate' in navigator && this.state?.settings?.vibration) {
      try { navigator.vibrate(15); } catch (e) {}
    }
    if (desde === 'tarjeta') {
      if (!(this._notasEnGracia instanceof Set)) this._notasEnGracia = new Set();
      if (par.item.done) this._notasEnGracia.add(itemId);
      const texto = document.getElementById(`tc-${id}-${itemId}`)?.nextElementSibling;
      if (texto) {
        texto.classList.toggle('line-through', par.item.done);
        texto.classList.toggle('opacity-60', par.item.done);
      }
      if (this.notaAbiertaId) this.refrescarNotas();
      // Varios toques seguidos bajan juntos cuando se deja de marcar
      clearTimeout(this._notasGraciaTimer);
      this._notasGraciaTimer = setTimeout(() => this.terminarGraciaNotas(), 2500);
      return;
    }
    const conFoco = document.activeElement && document.activeElement.id === `nota-check-${itemId}`;
    this.refrescarNotas();
    if (conFoco) {
      const destino = (siguiente && document.getElementById(`nota-check-${siguiente.id}`)) || document.getElementById(`nota-check-${itemId}`);
      destino?.focus({ preventScroll: true });
    }
  },

  // Baja a completados lo marcado en las tarjetas y deja el foco en la casilla que ocupa ahora su sitio
  terminarGraciaNotas() {
    this._notasGraciaTimer = null;
    this._notasEnGracia = new Set();
    const activo = document.activeElement;
    const tarjeta = activo && activo.id && activo.id.startsWith('tc-') ? activo.closest('[data-nota-tarjeta]') : null;
    const notaId = tarjeta ? tarjeta.getAttribute('data-nota-tarjeta') : null;
    const indice = tarjeta ? [...tarjeta.querySelectorAll('input[type="checkbox"]')].indexOf(activo) : -1;
    if (this.currentView === 'notas') this.renderNotasGrid();
    else if (this.currentView === 'baul' && this.baulUnlocked && !this.notaAbiertaId) this.render();
    if (!notaId) return;
    const nueva = [...document.querySelectorAll('[data-nota-tarjeta]')].find(el => el.getAttribute('data-nota-tarjeta') === notaId);
    if (!nueva) return;
    const casillas = nueva.querySelectorAll('input[type="checkbox"]');
    const destino = casillas[Math.min(indice, casillas.length - 1)] || document.getElementById(`tarjeta-abrir-${notaId}`);
    destino?.focus({ preventScroll: true });
  },

  setItemNotaTexto(id, itemId, texto) {
    const par = this.itemDeNota(id, itemId);
    if (!par) return;
    const limpio = String(texto || '').trim().slice(0, 2000);
    if (!limpio) return this.borrarItemNota(id, itemId);
    if (limpio === par.item.text) return;
    par.item.text = limpio;
    par.item.updatedAt = new Date().toISOString();
    this.notaCambiada(par.nota);
    if (this.currentView === 'notas') this.renderNotasGrid();
  },

  // Mientras se escribe: guarda sin repintar (si se cierra la app justo después, no se pierde).
  // Vaciarlo no lo quita aquí: eso lo decide setItemNotaTexto al salir del campo.
  escribirItemNota(id, itemId, texto) {
    const par = this.itemDeNota(id, itemId);
    const limpio = String(texto || '').trim().slice(0, 2000);
    if (!par || !limpio || limpio === par.item.text) return;
    par.item.text = limpio;
    par.item.updatedAt = new Date().toISOString();
    this.notaCambiada(par.nota, { alEscribir: true });
  },

  enfocarItemNota(itemId, alFinal = true) {
    setTimeout(() => {
      const campo = /** @type {HTMLInputElement|null} */ (document.getElementById(`nota-item-${itemId}`));
      if (!campo) return;
      campo.focus();
      if (alFinal) campo.setSelectionRange(campo.value.length, campo.value.length);
    }, 0);
  },

  // Enter crea un pendiente justo debajo; Retroceso en uno vacío lo quita y sube al anterior
  teclaItemNota(id, itemId, ev) {
    if (!ev || ev.isComposing) return;
    const campo = ev.target instanceof HTMLInputElement ? ev.target : null;
    if (ev.altKey && (ev.key === 'ArrowUp' || ev.key === 'ArrowDown')) {
      ev.preventDefault();
      const par = this.itemDeNota(id, itemId);
      if (!par) return;
      if (campo) this.escribirItemNota(id, itemId, campo.value);
      if (!NotasCore.moverItemUnPuesto(par.nota, itemId, ev.key === 'ArrowUp' ? -1 : 1)) return;
      this.notaCambiada(par.nota, { meta: true });
      this.refrescarNotas();
      this.enfocarItemNota(itemId);
      return;
    }
    if (ev.key === 'Enter') {
      ev.preventDefault();
      const par = this.itemDeNota(id, itemId);
      if (!par) return;
      if (campo) this.escribirItemNota(id, itemId, campo.value);
      if (NotasCore.estaLlena(par.nota)) return this.avisarListaLlena();
      // Nace vacío; si se deja vacío, se quita al cerrar el editor
      const nuevo = NotasCore.insertarItemDespues(par.nota, itemId, '');
      this.notaCambiada(par.nota);
      this.refrescarNotas();
      this.enfocarItemNota(nuevo.id);
      return;
    }
    if (ev.key === 'Backspace' && campo && campo.value === '' && campo.selectionStart === 0) {
      ev.preventDefault();
      const par = this.itemDeNota(id, itemId);
      if (!par) return;
      const vivos = NotasCore.pendientes(par.nota);
      const i = vivos.findIndex(x => x.id === itemId);
      const anterior = i > 0 ? vivos[i - 1] : null;
      NotasCore.marcarBorrado(par.item);
      this.notaCambiada(par.nota);
      this.refrescarNotas();
      if (anterior) this.enfocarItemNota(anterior.id);
      else this.enfocarNuevoItemNota();
    }
  },

  // Arrastre del asa ⋮⋮: mueve la fila en pantalla mientras se arrastra y guarda el orden al soltar
  empezarArrastreItem(ev) {
    const asa = ev.target instanceof Element ? ev.target.closest('[data-asa-item]') : null;
    if (!asa || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    const fila = asa.closest('[data-item-bloque]');
    const contenedor = fila ? fila.parentElement : null;
    const notaId = this.notaAbiertaId;
    if (!fila || !contenedor || !notaId) return;
    ev.preventDefault();
    const itemId = asa.getAttribute('data-asa-item');
    try { asa.setPointerCapture(ev.pointerId); } catch (e) {}
    fila.classList.add('opacity-60');
    this._notaArrastrando = true;
    const mover = e => {
      const filas = [...contenedor.querySelectorAll(':scope > [data-item-bloque]')].filter(f => f !== fila);
      const antes = filas.find(f => {
        const r = f.getBoundingClientRect();
        return e.clientY < r.top + r.height / 2;
      });
      if (antes) contenedor.insertBefore(fila, antes);
      else contenedor.appendChild(fila);
    };
    const soltar = () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', soltar);
      window.removeEventListener('pointercancel', soltar);
      fila.classList.remove('opacity-60');
      this._notaArrastrando = false;
      const nota = this.buscarNota(notaId);
      const siguiente = fila.nextElementSibling && fila.nextElementSibling.getAttribute('data-item-bloque');
      const anterior = fila.previousElementSibling && fila.previousElementSibling.getAttribute('data-item-bloque');
      const movido = nota && (siguiente ? NotasCore.moverItem(nota, itemId, siguiente, false)
        : anterior ? NotasCore.moverItem(nota, itemId, anterior, true) : false);
      if (movido) this.notaCambiada(nota, { meta: true });
      this.refrescarNotas();
    };
    // En window (no en el asa): la captura del puntero no siempre llega y el dedo sale del asa al arrastrar
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', soltar);
    window.addEventListener('pointercancel', soltar);
  },

  desmarcarTodoNota(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    const cambiados = NotasCore.desmarcarTodo(nota);
    if (!cambiados.length) return;
    this.notaCambiada(nota);
    this.refrescarNotas();
    this.showToast(`↺ ${cambiados.length} desmarcados.`, () => {
      const actual = this.buscarNota(id);
      if (!actual) return;
      const ids = new Set(cambiados.map(i => i.id));
      const cuando = new Date().toISOString();
      (actual.items || []).forEach(i => {
        if (ids.has(i.id) && !i.deleted) {
          i.done = true;
          i.updatedAt = cuando;
        }
      });
      this.notaCambiada(actual);
      this.refrescarNotas();
    }, 'Deshacer');
  },

  // Quita (con marca de borrado, sin el texto) y ofrece deshacer: el texto solo se guarda en memoria para el Deshacer
  quitarItemsNota(nota, items, mensaje) {
    const now = new Date().toISOString();
    const textos = new Map(items.map(item => [item.id, item.text]));
    items.forEach(item => NotasCore.marcarBorrado(item, now));
    this.notaCambiada(nota);
    this.refrescarNotas();
    this.showToast(mensaje, () => {
      const cuando = new Date().toISOString();
      items.forEach(item => {
        delete item.deleted;
        item.text = textos.get(item.id) || item.text;
        item.updatedAt = cuando;
      });
      const actual = this.buscarNota(nota.id);
      if (!actual) return;
      // Tras un sincronizado la nota es otro objeto: devolver los elementos a la versión actual
      const porId = new Map(items.map(item => [item.id, item]));
      actual.items = (actual.items || []).map(i => porId.get(i.id) || i);
      this.notaCambiada(actual);
      this.refrescarNotas();
    }, 'Deshacer');
  },

  borrarItemNota(id, itemId) {
    const par = this.itemDeNota(id, itemId);
    if (par) this.quitarItemsNota(par.nota, [par.item], 'Pendiente quitado.');
  },

  borrarHechosNota(id) {
    const nota = this.buscarNota(id);
    const hechos = nota ? NotasCore.hechos(nota) : [];
    if (hechos.length) this.quitarItemsNota(nota, hechos, `${hechos.length} completados quitados.`);
  },

  // ---------------- Notas mixtas: añadir la otra parte ----------------
  anadirCasillasNota(id) {
    this._notaConCasillas = id;
    this.renderNotaEditor();
    this.enfocarNuevoItemNota();
  },

  anadirTextoNota(id) {
    this._notaConTexto = id;
    this.renderNotaEditor();
    document.getElementById('nota-editor-texto')?.focus();
  },

  // Cierra esta nota y abre otra (una casilla convertida en nota, o la lista a la que se movió algo)
  abrirOtraNota(id) {
    if (this.notaAbiertaId) this.cerrarNota();
    setTimeout(() => this.abrirNota(id), 130);
  },

  // Desde otra pantalla (el chip «Nota» de una tarea): ir a Listas y abrirla
  abrirNotaDesdeFuera(id, ev) {
    this.detenerClic(ev);
    if (!this.buscarNota(id)) return this.showToast('Esa nota ya no está.');
    this.navigate('notas');
    this.abrirNota(id);
  },

  async copiarTextoNota(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    try {
      await navigator.clipboard.writeText(NotasCore.comoTexto(nota));
      this.showToast('📋 Copiado. Pégalo donde quieras.');
    } catch (e) {
      this.showToast('No se pudo copiar en este dispositivo.');
    }
  },

  textoFechaNota(iso) {
    const d = new Date(iso);
    if (!Number.isFinite(d.getTime())) return '';
    const dia = this.formatDue(iso);
    const hora = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    return /\d{1,2}:\d{2}/.test(dia) ? dia : `${dia}, ${hora}`;
  },

  // ---------------- Recordatorio de la nota (avisos push, prefijo «nota:») ----------------
  // Como los de Agenda y Hábitos: cada dispositivo deja en el servidor los avisos de los próximos días,
  // y solo envía si algo cambió. El servidor no avisa si la nota se borró, se archivó o cambió de hora.
  async programarAvisosNotas() {
    if (!this.backendAvailable) return;
    const reminders = NotasCore.avisos(this.listaNotas(), Date.now());
    const firma = JSON.stringify(reminders);
    if (firma === this._avisosNotas || (!reminders.length && this._avisosNotas === undefined && !this.listaNotas().some(n => n && n.avisoAt))) return;
    this._avisosNotas = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: 'nota:', reminders })
      });
      if (!res.ok) this._avisosNotas = undefined;
    } catch (e) { this._avisosNotas = undefined; }
  },

  guardarAvisoNota(id) {
    const nota = this.buscarNota(id);
    const cuando = this.dueFromInput(this._notaPanel && this._notaPanel.cuando);
    if (!nota) return;
    if (!cuando) return this.showToast('Elige el día y la hora.');
    if (new Date(cuando).getTime() <= Date.now()) return this.showToast('Esa hora ya pasó. Elige otra.');
    nota.avisoAt = cuando;
    this._notaPanel = null;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    const sinPermiso = typeof Notification !== 'undefined' && Notification.permission !== 'granted' && !window.NexusNative;
    this.showToast(`⏰ Te aviso ${this.textoFechaNota(cuando)}.${sinPermiso ? ' Activa los avisos en Ajustes para recibirlo.' : ''}`);
  },

  quitarAvisoNota(id) {
    const nota = this.buscarNota(id);
    if (!nota || !nota.avisoAt) return;
    const antes = nota.avisoAt;
    nota.avisoAt = null;
    this._notaPanel = null;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    this.showToast('Aviso quitado.', () => {
      const actual = this.buscarNota(id);
      if (!actual) return;
      actual.avisoAt = antes;
      this.notaCambiada(actual, { meta: true });
      this.refrescarNotas();
    }, 'Deshacer');
  },

  // ---------------- Panel «Más» de una casilla o de la nota ----------------
  // Un solo panel abierto a la vez, debajo de la casilla (o arriba si es la nota entera).
  // Lo escrito en él se guarda aquí para que un repintado (sincronizar) no lo borre.
  abrirPanelNota(id, itemId = '') {
    const p = this._notaPanel;
    if (p && p.notaId === id && p.itemId === (itemId || '') && p.modo !== 'bloc') this._notaPanel = null;
    else this._notaPanel = { notaId: id, itemId: itemId || '', modo: '', cuando: '', proyecto: '', dura: '60', destino: '' };
    this.renderNotaEditor();
  },

  cerrarPanelNota() {
    this._notaPanel = null;
    this.renderNotaEditor();
  },

  setModoPanelNota(modo) {
    const p = this._notaPanel;
    if (!p) return;
    p.modo = p.modo === modo ? '' : modo;
    const nota = this.buscarNota(p.notaId);
    if (!p.cuando && (p.modo === 'aviso' || p.modo === 'evento')) {
      const manana = new Date();
      manana.setDate(manana.getDate() + 1);
      manana.setHours(9, 0, 0, 0);
      p.cuando = this.dueToInput(p.modo === 'aviso' && nota && nota.avisoAt ? nota.avisoAt : manana.toISOString());
    }
    this.renderNotaEditor();
  },

  setCampoPanelNota(campo, valor) {
    if (this._notaPanel && ['cuando', 'proyecto', 'dura', 'destino', 'nombre'].includes(campo)) this._notaPanel[campo] = String(valor || '');
  },

  proyectosParaNota() {
    return (this.state.projects || []).filter(p => p && !p.inBaul && !p.deleted && !p.archived);
  },

  // Listas a las que se puede mover o copiar un pendiente (las activas, sin esta)
  listasDestino(nota) {
    return NotasCore.visibles(this.listaNotas()).filter(n => n.id !== nota.id && !NotasCore.estaLlena(n));
  },

  renderPanelNota(nota, item) {
    const p = this._notaPanel;
    if (!p) return '';
    if (p.modo === 'bloc' && !item) return this.renderPanelBloc(nota);
    const id = nota.id;
    const agenda = this.moduloActivo('agenda');
    const opcion = (modo, texto) => html`<button type="button" data-on-click="${accion('setModoPanelNota', modo)}" aria-pressed="${String(p.modo === modo)}"
      class="min-h-[40px] px-3 rounded-xl text-xs font-semibold border transition ${p.modo === modo ? 'bg-cyan-500/15 border-cyan-500/50' : 'border-slate-500/30 hover:bg-slate-500/20'}">${texto}</button>`;
    const principal = (metodo, texto, ...args) => html`<button type="button" data-on-click="${accion(metodo, id, ...args)}"
      class="min-h-[40px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold transition">${texto}</button>`;
    const secundario = (metodo, texto, ...args) => html`<button type="button" data-on-click="${accion(metodo, id, ...args)}"
      class="min-h-[40px] px-3 rounded-xl text-xs font-semibold border border-slate-500/30 hover:bg-slate-500/20 transition">${texto}</button>`;
    const fecha = etiqueta => html`<label class="flex flex-col gap-1 text-xs"><span class="opacity-80">${etiqueta}</span>
      <input type="datetime-local" id="nota-panel-cuando" value="${p.cuando}" data-on-input="${accion('setCampoPanelNota', 'cuando', '$value')}"
        class="nota-select min-h-[40px] px-2 rounded-xl theme-card border text-sm"></label>`;
    const destinos = item ? this.listasDestino(nota) : [];
    const opciones = item
      ? [opcion('tarea', '✅ Tarea'), agenda ? opcion('evento', '🗓️ Agenda') : '', opcion('nota', '📝 Nota aparte'), destinos.length ? opcion('mover', '↪ Mover o copiar') : '']
      : [opcion('aviso', NotasCore.avisoVigente(nota) ? `⏰ ${this.textoFechaNota(nota.avisoAt)}` : '⏰ Recordármelo'), opcion('tarea', '✅ Tarea'), agenda ? opcion('evento', '🗓️ Agenda') : ''];
    let detalle = '';
    if (p.modo === 'aviso') {
      detalle = html`${fecha('¿Cuándo te aviso?')}
        <div class="flex flex-wrap gap-1">${principal('guardarAvisoNota', 'Guardar aviso')}${nota.avisoAt ? secundario('quitarAvisoNota', 'Quitar aviso') : ''}</div>`;
    } else if (p.modo === 'tarea') {
      const proyectos = this.proyectosParaNota();
      const elegido = proyectos.some(x => x.id === p.proyecto) ? p.proyecto : (proyectos.find(x => x.id === nota.projectId) || proyectos[0] || {}).id || '';
      p.proyecto = elegido;
      detalle = proyectos.length ? html`
        <label class="flex flex-col gap-1 text-xs"><span class="opacity-80">Proyecto</span>
          <select data-on-change="${accion('setCampoPanelNota', 'proyecto', '$value')}" class="nota-select min-h-[40px] rounded-xl theme-card border px-2 text-sm">
            ${proyectos.map(x => html`<option value="${x.id}" ${x.id === elegido ? raw('selected') : ''}>${x.emoji || '📁'} ${x.name}</option>`)}
          </select></label>
        ${fecha('Para cuándo (si tiene fecha límite)')}
        <div>${principal('crearTareaDesdeNota', 'Crear tarea')}</div>`
        : html`<p class="text-xs opacity-80">Aún no tienes proyectos. Crea uno en Hacer y vuelve aquí.</p>`;
    } else if (p.modo === 'evento') {
      const dura = (valor, texto) => html`<option value="${valor}" ${p.dura === valor ? raw('selected') : ''}>${texto}</option>`;
      detalle = html`${fecha('Día y hora')}
        <label class="flex flex-col gap-1 text-xs"><span class="opacity-80">Duración</span>
          <select data-on-change="${accion('setCampoPanelNota', 'dura', '$value')}" class="nota-select min-h-[40px] rounded-xl theme-card border px-2 text-sm">
            ${dura('30', '30 min')}${dura('60', '1 hora')}${dura('120', '2 horas')}${dura('dia', 'Todo el día')}
          </select></label>
        <div class="flex flex-wrap gap-1">${principal('crearEventoDesdeNota', 'Apuntar en la Agenda')}${item ? secundario('crearBloqueDesdeItem', '⚡ Primer hueco libre') : ''}</div>
        ${item ? html`<p class="text-[11px] opacity-70">Al marcar la casilla se ve hecha en la Agenda, y al revés.</p>` : ''}`;
    } else if (p.modo === 'nota' && item) {
      detalle = html`<p class="text-xs opacity-80">Se crea aparte con este nombre y la casilla queda enlazada.</p>
        <div class="flex flex-wrap gap-1">${principal('notaApartirDeItem', '☑ Como lista', 'lista')}${secundario('notaApartirDeItem', '📝 Como nota de texto', 'nota')}</div>`;
    } else if (p.modo === 'mover' && item) {
      const elegido = destinos.some(n => n.id === p.destino) ? p.destino : destinos[0].id;
      p.destino = elegido;
      detalle = html`
        <label class="flex flex-col gap-1 text-xs"><span class="opacity-80">A la lista</span>
          <select data-on-change="${accion('setCampoPanelNota', 'destino', '$value')}" class="nota-select min-h-[40px] rounded-xl theme-card border px-2 text-sm">
            ${destinos.map(n => html`<option value="${n.id}" ${n.id === elegido ? raw('selected') : ''}>${NotasCore.resumen(n)}</option>`)}
          </select></label>
        <div class="flex flex-wrap gap-1">${principal('moverItemAOtraLista', 'Mover', false)}${secundario('moverItemAOtraLista', 'Copiar', true)}</div>`;
    }
    return html`
      <div class="my-2 p-3 rounded-2xl border border-slate-500/30 space-y-2" role="group" aria-label="${item ? `Opciones de «${item.text}»` : 'Recordar o llevar la nota'}">
        <div class="flex items-start gap-2">
          <p class="flex-1 min-w-0 text-xs font-semibold opacity-80 break-words">${item ? `«${item.text}» →` : 'Esta nota →'}</p>
          <button type="button" data-on-click="${accion('cerrarPanelNota')}" aria-label="Cerrar opciones" class="h-8 w-8 shrink-0 -mt-1 rounded-full opacity-70 hover:opacity-100 hover:bg-slate-500/20">✕</button>
        </div>
        <div class="flex flex-wrap gap-1">${opciones.filter(Boolean)}</div>
        ${detalle}
      </div>`;
  },

  // Título para lo que se crea desde la nota: la casilla o, si es la nota entera, su título o primera línea
  tituloDesdePanel(nota) {
    const p = this._notaPanel;
    const item = p && p.itemId ? (nota.items || []).find(i => i.id === p.itemId && !i.deleted) : null;
    return { item, titulo: (item ? item.text : NotasCore.resumen(nota)).slice(0, 120) };
  },

  crearTareaDesdeNota(id) {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    if (!nota || !p) return;
    const proyecto = this.proyectosParaNota().find(x => x.id === p.proyecto);
    if (!proyecto) return this.showToast('Elige un proyecto.');
    const { item, titulo } = this.tituloDesdePanel(nota);
    const dueAt = this.dueFromInput(p.cuando);
    const tarea = this.mandarATarea(proyecto, { title: titulo, dueAt, enlace: { tipo: 'nota', id }, alFinal: true });
    this.saveState();
    if (item) {
      NotasCore.enlazarItem(nota, item.id, { tipo: 'tarea', id: tarea.id, proyecto: proyecto.id });
      this.notaCambiada(nota);
    }
    this._notaPanel = null;
    this.refrescarNotas();
    this.showToast(`✅ Tarea en ${proyecto.emoji || '📁'} ${proyecto.name}${dueAt ? ` · ${this.textoFechaNota(dueAt)}` : ''}`, () => {
      this.cerrarNota();
      this.openKanbanProject(proyecto.id);
    }, 'Ver');
  },

  // Casilla → bloque en el primer hueco libre (con la duración elegida; 30 min si no) y enlazado a la casilla
  crearBloqueDesdeItem(id) {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    if (!nota || !p || !this.moduloActivo('agenda')) return;
    const { item, titulo } = this.tituloDesdePanel(nota);
    if (!item) return;
    const minutos = Number(p.dura) > 0 ? Number(p.dura) : 30;
    const evento = this.agendarBloque({ title: titulo, minutos, enlace: { tipo: 'nota', id } });
    if (!evento) return;
    NotasCore.enlazarItem(nota, item.id, { tipo: 'evento', id: evento.id });
    this.notaCambiada(nota);
    this._notaPanel = null;
    this.refrescarNotas();
    this.showToast(`🗓️ En la Agenda: ${evento.title} · ${this.textoFechaNota(evento.start)}`, () => {
      this.modBorrar('events', evento.id);
      this.programarAvisosAgenda();
      delete item.ref;
      item.updatedAt = new Date().toISOString();
      this.notaCambiada(nota);
      this.refrescarNotas();
    }, 'Deshacer');
  },

  crearEventoDesdeNota(id) {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    if (!nota || !p || !this.moduloActivo('agenda')) return;
    const start = this.dueFromInput(p.cuando);
    if (!start) return this.showToast('Elige el día y la hora.');
    const { item, titulo } = this.tituloDesdePanel(nota);
    const evento = this.armarEvento({ title: titulo, start, minutos: Number(p.dura) || 60, allDay: p.dura === 'dia', enlace: { tipo: 'nota', id } });
    if (!evento) return this.showToast('No pude apuntarlo: revisa la fecha.');
    this.modGuardar('events', evento);
    this.programarAvisosAgenda();
    if (item) {
      NotasCore.enlazarItem(nota, item.id, { tipo: 'evento', id: evento.id });
      this.notaCambiada(nota);
    }
    this._notaPanel = null;
    this.refrescarNotas();
    this.showToast(`🗓️ En la Agenda: ${evento.title} · ${this.textoFechaNota(evento.start)}`, () => {
      this.cerrarNota();
      this.abrirEventoAgenda(evento.id);
    }, 'Ver');
  },

  // Una casilla pasa a ser su propia lista o nota; la casilla se queda y la abre
  notaApartirDeItem(id, kind = 'lista') {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    const item = nota && p ? (nota.items || []).find(i => i.id === p.itemId && !i.deleted) : null;
    if (!item) return;
    const nueva = NotasCore.notaDesdeItem(item, kind);
    if (!nueva) return;
    nueva.color = nota.color || 'ninguno';
    if (nota.projectId) nueva.projectId = nota.projectId;
    if (NotasCore.etiquetas(nota).length) nueva.labels = NotasCore.etiquetas(nota);
    this.listaNotas().push(nueva);
    NotasCore.enlazarItem(nota, item.id, { tipo: 'nota', id: nueva.id });
    this.notaCambiada(nueva, { meta: true });
    this.notaCambiada(nota);
    this._notaPanel = null;
    this.refrescarNotas();
    this.showToast(`${kind === 'lista' ? '☑' : '📝'} Creada «${nueva.title.slice(0, 40)}».`, () => this.abrirOtraNota(nueva.id), 'Abrir');
  },

  moverItemAOtraLista(id, copiar = false) {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    const destino = p ? this.buscarNota(p.destino) : null;
    const item = nota && p ? (nota.items || []).find(i => i.id === p.itemId && !i.deleted) : null;
    if (!nota || !destino || !item) return;
    const texto = item.text;
    const nuevo = NotasCore.moverItemANota(nota, destino, item.id, { copiar });
    if (!nuevo) return this.avisarListaLlena();
    this._notaPanel = null;
    this.notaCambiada(destino, { meta: true });
    this.notaCambiada(nota);
    this.refrescarNotas();
    const nombre = NotasCore.resumen(destino).slice(0, 40);
    this.showToast(`${copiar ? '📄 Copiado' : '↪ Movido'} a «${nombre}».`, () => {
      const d = this.buscarNota(destino.id);
      const o = this.buscarNota(nota.id);
      const copia = d && (d.items || []).find(i => i.id === nuevo.id && !i.deleted);
      if (copia) { NotasCore.marcarBorrado(copia); this.notaCambiada(d); }
      const original = o && (o.items || []).find(i => i.id === item.id);
      if (!copiar && original && original.deleted) {
        delete original.deleted;
        original.text = texto;
        original.updatedAt = new Date().toISOString();
        this.notaCambiada(o);
      }
      this.refrescarNotas();
    }, 'Deshacer');
  },

  // ---------------- Enlaces: a qué se convirtió cada casilla y la nota ----------------
  iconoRefItem(item) {
    const ref = item && item.ref;
    const icono = ref ? { tarea: '✅', evento: '🗓️', nota: '📝' }[ref.tipo] : '';
    return icono ? html` <span class="text-xs opacity-80" title="Enlazada">${icono}</span>` : '';
  },

  chipRefItem(notaId, item) {
    const ref = item && item.ref;
    if (!ref || item.deleted) return '';
    const datos = { tarea: ['✅', 'Abrir la tarea'], evento: ['🗓️', 'Abrir en la Agenda'], nota: ['📝', 'Abrir su nota'] }[ref.tipo];
    if (!datos) return '';
    return html`<button type="button" data-on-click="${accion('abrirRefItem', notaId, item.id)}" title="${datos[1]}" aria-label="${datos[1]}: ${item.text}"
      class="h-9 px-1.5 shrink-0 rounded-full text-xs opacity-80 hover:opacity-100 hover:bg-slate-500/20 transition">${datos[0]}↗</button>`;
  },

  abrirRefItem(notaId, itemId) {
    const par = this.itemDeNota(notaId, itemId);
    const ref = par && par.item.ref;
    if (!ref) return;
    if (ref.tipo === 'nota') {
      if (!this.buscarNota(ref.id)) return this.showToast('Esa nota ya no está (mira en la papelera).');
      return this.abrirOtraNota(ref.id);
    }
    if (ref.tipo === 'evento') {
      if (!this.moduloActivo('agenda') || !AgendaCore.porId(this.modVivos('events'), ref.id)) return this.showToast('Ese evento ya no está en la Agenda.');
      this.cerrarNota();
      return this.abrirEventoAgenda(ref.id);
    }
    const proyecto = (this.state.projects || []).find(x => x.id === ref.proyecto && !x.inBaul);
    if (!proyecto || !(proyecto.tasks || []).some(t => t.id === ref.id)) return this.showToast('Esa tarea ya no está.');
    this.cerrarNota();
    this.openKanbanProject(proyecto.id);
  },

  // Arriba del editor: el aviso de la nota y lo que se creó a partir de la nota entera
  renderEnlacesNota(nota) {
    const deItems = new Set(NotasCore.itemsVivos(nota).map(i => i.ref && i.ref.id).filter(Boolean));
    const chips = [];
    const chip = (texto, metodo, ...args) => html`<button type="button" data-on-click="${accion(metodo, ...args)}"
      class="min-h-[32px] px-2.5 rounded-full text-xs font-semibold border border-slate-500/30 hover:bg-slate-500/20 transition break-words text-left">${texto}</button>`;
    if (NotasCore.avisoVigente(nota)) {
      const pasado = NotasCore.tiempo(nota.avisoAt) < Date.now();
      chips.push(chip(`⏰ ${pasado ? 'Avisado' : 'Aviso'} ${this.textoFechaNota(nota.avisoAt)}`, 'abrirPanelNota', nota.id, ''));
    }
    for (const proyecto of this.proyectosParaNota()) {
      for (const t of proyecto.tasks || []) {
        if (t && t.enlace && t.enlace.tipo === 'nota' && t.enlace.id === nota.id && !deItems.has(t.id)) {
          chips.push(chip(`${t.column === 'victorias' ? '✔️' : '✅'} ${String(t.title || '').slice(0, 40)}`, 'irATareaDesdeNota', proyecto.id));
        }
      }
    }
    if (this.moduloActivo('agenda')) {
      for (const ev of this.modVivos('events')) {
        if (ev && ev.enlace && ev.enlace.tipo === 'nota' && ev.enlace.id === nota.id && !deItems.has(ev.id)) {
          chips.push(chip(`🗓️ ${this.textoFechaNota(ev.start)}`, 'irAEventoDesdeNota', ev.id));
        }
      }
    }
    // En el editor el texto se escribe, no se toca: sus enlaces salen aquí arriba
    const urls = new Map([nota.text, ...NotasCore.itemsVivos(nota).map(i => i.text)]
      .flatMap(t => NotasCore.trozosConEnlaces(t)).filter(x => x.url).map(x => [x.url, new URL(x.url).hostname.replace(/^www\./, '')]));
    for (const [url, dominio] of [...urls].slice(0, 4)) {
      chips.push(html`<a href="${url}" target="_blank" rel="noopener noreferrer" title="${url}"
        class="min-h-[32px] px-2.5 inline-flex items-center rounded-full text-xs font-semibold border border-slate-500/30 hover:bg-slate-500/20 transition break-all">🔗 ${dominio}</a>`);
    }
    if (!chips.length) return '';
    return html`<div class="flex flex-wrap gap-1 pb-2" aria-label="Enlazado con esta nota">${chips.slice(0, 6)}</div>`;
  },

  irATareaDesdeNota(proyectoId) {
    this.cerrarNota();
    this.openKanbanProject(proyectoId);
  },

  irAEventoDesdeNota(eventoId) {
    this.cerrarNota();
    this.abrirEventoAgenda(eventoId);
  },

  // ---------------- Blocs (cuadernos de notas) ----------------
  // Una nota está en un bloc como mucho. «Todas» las enseña todas; tocar un bloc enseña solo las suyas
  // y lo que se crea ahí va a ese bloc. Un bloc existe mientras tenga notas (el recién creado, hasta salir).
  // Un bloc recién creado y aún vacío se recuerda en este equipo (ajustes) hasta que tenga notas;
  // así no desaparece al cambiar de pantalla o recargar. Con notas, viaja con ellas a los demás equipos.
  blocsDisponibles() {
    if (!(this._blocsNuevos instanceof Set)) {
      const guardados = Array.isArray(this.state.settings?.blocsVacios) ? this.state.settings.blocsVacios : [];
      this._blocsNuevos = new Set(guardados.map(b => NotasCore.limpiarBloc(b)).filter(Boolean));
    }
    const conNotas = new Set(NotasCore.blocs(this.listaNotas()));
    const vacios = [...this._blocsNuevos].filter(b => !conNotas.has(b)).slice(0, 50);
    const antes = Array.isArray(this.state.settings?.blocsVacios) ? this.state.settings.blocsVacios : [];
    if (this.state.settings && vacios.join('\n') !== antes.join('\n')) {
      this.state.settings.blocsVacios = vacios;
      this.saveState();
    }
    return [...new Set([...NotasCore.blocs(this.listaNotas()), ...this._blocsNuevos])].sort((a, b) => a.localeCompare(b));
  },

  renderBarraBlocs(archivo) {
    const barra = document.getElementById('notas-blocs');
    const blocs = this.blocsDisponibles();
    if (this.notasBloc && !blocs.includes(this.notasBloc)) this.notasBloc = '';
    if (!barra) return;
    const actual = this.notasBloc || '';
    const ficha = (valor, texto) => html`<button type="button" data-on-click="${accion('setNotasBloc', valor)}" aria-pressed="${String(actual === valor)}"
      class="min-h-[36px] px-3 rounded-full text-xs font-semibold border shrink-0 ${actual === valor ? 'bg-cyan-500/15 border-cyan-500/50 text-cyan-200' : 'border-slate-800 text-slate-400'}">${texto}</button>`;
    const nuevo = archivo ? '' : html`<button type="button" data-on-click="${accion('crearBloc')}"
      class="min-h-[36px] px-3 rounded-full text-xs font-semibold border border-dashed border-slate-500/40 text-slate-400 hover:text-slate-200 shrink-0">＋ Bloc</button>`;
    const acciones = actual ? html`<div class="flex flex-wrap items-center gap-1 pt-1">
        <h2 class="text-sm font-display font-bold mr-1">📒 ${actual}</h2>
        ${archivo ? '' : html`<button type="button" data-on-click="${accion('alternarTraerAlBloc')}" aria-pressed="${String(!!this._notasTraer)}"
          class="min-h-[32px] px-2.5 rounded-full text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-500/20">＋ Traer notas</button>`}
        <button type="button" data-on-click="${accion('renombrarBloc')}"
          class="min-h-[32px] px-2.5 rounded-full text-xs font-semibold text-slate-400 hover:text-slate-200 hover:bg-slate-500/20">✎ Renombrar</button></div>` : '';
    barra.innerHTML = html`<div class="flex gap-2 overflow-x-auto py-1" role="group" aria-label="Blocs">${blocs.length ? html`${ficha('', 'Todas')}${blocs.map(b => ficha(b, `📒 ${b}`))}` : ''}${nuevo}</div>${acciones}`;
  },

  setNotasBloc(bloc) {
    this.notasBloc = NotasCore.limpiarBloc(bloc);
    this._notasTraer = false;
    this._notasOrdenando = false;
    this.renderNotasGrid();
  },

  async crearBloc() {
    const nombre = NotasCore.limpiarBloc(await this.pedirTexto({ titulo: 'Nuevo bloc', mensaje: 'Un bloc agrupa notas y listas (un viaje, un curso, un proyecto).', placeholder: 'Viaje a Lisboa', aceptar: 'Crear', max: NotasCore.MAX_BLOC }));
    if (!nombre) return;
    this.blocsDisponibles();
    this._blocsNuevos.add(nombre);
    this.setNotasBloc(nombre);
  },

  // Renombrar cambia el bloc en todas sus notas; dejarlo vacío deshace el bloc (las notas se quedan, sueltas)
  async renombrarBloc() {
    const viejo = this.notasBloc;
    if (!viejo) return;
    const escrito = await this.pedirTexto({ titulo: 'Renombrar bloc', mensaje: 'Déjalo vacío para deshacer el bloc: sus notas se quedan, sin bloc.', valor: viejo, aceptar: 'Guardar', max: NotasCore.MAX_BLOC });
    if (escrito === null || escrito === undefined) return;
    const nuevo = NotasCore.limpiarBloc(escrito);
    if (nuevo === viejo) return;
    const notas = this.listaNotas().filter(n => n && !n.deleted && n.inBaul !== true && NotasCore.blocDe(n) === viejo);
    notas.forEach(n => {
      NotasCore.ponerBloc(n, nuevo);
      this.notaCambiada(n, { meta: true });
    });
    if (this._blocsNuevos instanceof Set) { this._blocsNuevos.delete(viejo); if (nuevo) this._blocsNuevos.add(nuevo); }
    this.notasBloc = nuevo;
    this.renderNotasGrid();
    this.showToast(nuevo ? `📒 Ahora se llama «${nuevo}».` : `Bloc deshecho: ${notas.length} ${notas.length === 1 ? 'nota suelta' : 'notas sueltas'}.`, () => {
      notas.forEach(n => { NotasCore.ponerBloc(n, viejo); this.notaCambiada(n, { meta: true }); });
      this.notasBloc = viejo;
      this.renderNotasGrid();
    }, 'Deshacer');
  },

  alternarTraerAlBloc() {
    this._notasTraer = !this._notasTraer;
    this.renderNotasGrid();
  },

  // Lista de las notas que no están en el bloc, para añadirlas con un toque
  renderTraerAlBloc(bloc) {
    const fuera = NotasCore.visibles(this.listaNotas(), { busqueda: this.notasBusqueda || '' }).filter(n => NotasCore.blocDe(n) !== bloc).slice(0, 60);
    const fila = n => html`<li class="flex items-center gap-2 py-1.5 border-b theme-border">
        <span class="flex-1 min-w-0 text-sm break-words">${NotasCore.resumen(n)}${NotasCore.blocDe(n) ? html` <span class="text-xs text-slate-400">· 📒 ${NotasCore.blocDe(n)}</span>` : ''}</span>
        <button type="button" data-on-click="${accion('traerNotaAlBloc', n.id)}" class="min-h-[40px] px-3 shrink-0 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold">＋ Añadir</button>
      </li>`;
    return html`<div class="max-w-xl space-y-2">
      <div class="flex items-center gap-2"><p class="flex-1 text-xs text-slate-400">Toca «Añadir» en las que quieras meter en «${bloc}». El buscador de arriba filtra esta lista.</p>
        <button type="button" data-on-click="${accion('alternarTraerAlBloc')}" class="min-h-[40px] px-4 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-xs font-bold">Listo</button></div>
      ${fuera.length ? html`<ul>${fuera.map(fila)}</ul>` : html`<p class="text-sm text-slate-400 py-6 text-center">No hay más notas para añadir.</p>`}
    </div>`;
  },

  traerNotaAlBloc(id) {
    const nota = this.buscarNota(id);
    const bloc = this.notasBloc;
    if (!nota || !bloc) return;
    const antes = NotasCore.blocDe(nota);
    if (!NotasCore.ponerBloc(nota, bloc)) return;
    this.notaCambiada(nota, { meta: true });
    this.renderNotasGrid();
    this.showToast(`📒 «${NotasCore.resumen(nota).slice(0, 40)}» en ${bloc}.`, () => {
      const n = this.buscarNota(id);
      if (n && NotasCore.ponerBloc(n, antes)) { this.notaCambiada(n, { meta: true }); this.renderNotasGrid(); }
    }, 'Deshacer');
  },

  abrirPanelBloc(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    const blocs = this.blocsDisponibles().filter(b => b !== NotasCore.blocDe(nota));
    this._notaPanel = { notaId: id, itemId: '', modo: 'bloc', cuando: '', proyecto: '', dura: '60', destino: blocs[0] || '__nuevo', nombre: NotasCore.resumen(nota).slice(0, NotasCore.MAX_BLOC) };
    this.renderNotaEditor();
    document.getElementById('nota-editor-ajustes')?.previousElementSibling?.scrollTo?.({ top: 0 });
  },

  setDestinoBlocPanel(valor) {
    if (!this._notaPanel) return;
    this._notaPanel.destino = String(valor || '');
    this.renderNotaEditor();
  },

  // Mover (o copiar) la nota a un bloc. «Nuevo bloc» con el nombre de la nota = abrir un bloc a partir de ella.
  renderPanelBloc(nota) {
    const p = this._notaPanel;
    const id = nota.id;
    const actual = NotasCore.blocDe(nota);
    const blocs = this.blocsDisponibles().filter(b => b !== actual);
    const nuevo = p.destino === '__nuevo' || !blocs.length;
    const boton = (metodo, texto, primario, ...args) => html`<button type="button" data-on-click="${accion(metodo, id, ...args)}"
      class="min-h-[40px] rounded-xl text-xs transition ${primario ? 'px-4 font-bold bg-cyan-500 hover:bg-cyan-400 text-slate-950' : 'px-3 font-semibold border border-slate-500/30 hover:bg-slate-500/20'}">${texto}</button>`;
    return html`
      <div class="my-2 p-3 rounded-2xl border border-slate-500/30 space-y-2" role="group" aria-label="Bloc de la nota">
        <div class="flex items-start gap-2">
          <p class="flex-1 min-w-0 text-xs font-semibold opacity-80">${actual ? `📒 Está en «${actual}»` : '📒 Esta nota no está en ningún bloc'}</p>
          <button type="button" data-on-click="${accion('cerrarPanelNota')}" aria-label="Cerrar" class="h-8 w-8 shrink-0 -mt-1 rounded-full opacity-70 hover:opacity-100 hover:bg-slate-500/20">✕</button>
        </div>
        ${blocs.length ? html`<label class="flex flex-col gap-1 text-xs"><span class="opacity-80">Bloc</span>
          <select data-on-change="${accion('setDestinoBlocPanel', '$value')}" class="nota-select min-h-[40px] rounded-xl theme-card border px-2 text-sm">
            ${blocs.map(b => html`<option value="${b}" ${p.destino === b ? raw('selected') : ''}>📒 ${b}</option>`)}
            <option value="__nuevo" ${nuevo ? raw('selected') : ''}>＋ Nuevo bloc…</option>
          </select></label>` : ''}
        ${nuevo ? html`<label class="flex flex-col gap-1 text-xs"><span class="opacity-80">Nombre del bloc nuevo</span>
          <input type="text" value="${p.nombre || ''}" maxlength="${NotasCore.MAX_BLOC}" autocomplete="off" data-on-input="${accion('setCampoPanelNota', 'nombre', '$value')}"
            class="min-h-[40px] px-2 rounded-xl theme-card border text-sm"></label>` : ''}
        <div class="flex flex-wrap gap-1">${boton('blocDesdePanel', 'Mover aquí', true, false)}${boton('blocDesdePanel', 'Copiar aquí', false, true)}${actual ? boton('sacarDelBloc', 'Sacar del bloc', false) : ''}</div>
      </div>`;
  },

  blocDesdePanel(id, copiar = false) {
    const nota = this.buscarNota(id);
    const p = this._notaPanel;
    if (!nota || !p) return;
    const destino = NotasCore.limpiarBloc(p.destino === '__nuevo' || !p.destino ? p.nombre : p.destino);
    if (!destino) return this.showToast('Escribe el nombre del bloc.');
    this._notaPanel = null;
    if (copiar) {
      const copia = NotasCore.duplicar(nota);
      copia.bloc = destino;
      this.listaNotas().push(copia);
      this.notaCambiada(copia, { meta: true });
      this.refrescarNotas();
      this.showToast(`📄 Copia en «${destino}».`, () => this.abrirOtraNota(copia.id), 'Abrir');
      return;
    }
    const antes = NotasCore.blocDe(nota);
    NotasCore.ponerBloc(nota, destino);
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    this.showToast(`📒 Ahora en «${destino}».`, () => {
      const n = this.buscarNota(id);
      if (n && NotasCore.ponerBloc(n, antes)) { this.notaCambiada(n, { meta: true }); this.refrescarNotas(); }
    }, 'Deshacer');
  },

  sacarDelBloc(id) {
    const nota = this.buscarNota(id);
    if (!nota) return;
    const antes = NotasCore.blocDe(nota);
    if (!NotasCore.ponerBloc(nota, '')) return;
    this._notaPanel = null;
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    this.showToast(`Fuera de «${antes}».`, () => {
      const n = this.buscarNota(id);
      if (n && NotasCore.ponerBloc(n, antes)) { this.notaCambiada(n, { meta: true }); this.refrescarNotas(); }
    }, 'Deshacer');
  },

  // ---------------- Dividir una nota larga ----------------
  // Corta donde está el cursor del texto: lo de después pasa a una nota nueva, justo detrás en el tablero
  dividirNota(id) {
    const nota = this.buscarNota(id);
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('nota-editor-texto'));
    if (!nota || !campo) return;
    if (campo.value !== nota.text) this.setNotaTexto(id, campo.value);
    const textoAntes = nota.text;
    const nueva = NotasCore.dividir(nota, campo.selectionStart);
    if (!nueva) return this.showToast('Pon el cursor del texto donde quieres cortar y vuelve a pulsar «✂ Dividir aquí».');
    this.listaNotas().push(nueva);
    this.notaCambiada(nueva, { meta: true });
    this.notaCambiada(nota, { meta: true });
    this.refrescarNotas();
    if (this.currentView === 'baul' && this.baulUnlocked) this.render();
    this.showToast(`✂ Dividida: lo de después está en «${NotasCore.resumen(nueva).slice(0, 40)}».`, () => {
      const n = this.buscarNota(id);
      const otra = this.notaPorId(nueva.id);
      if (n) { n.text = textoAntes; this.notaCambiada(n, { meta: true }); }
      if (otra) { NotasCore.borrarDeVerdad(otra); this.notaCambiada(otra, { meta: true }); }
      this.refrescarNotas();
    }, 'Deshacer');
  },

  // ---------------- Orden de las tarjetas ----------------
  notasEnPantalla() {
    return NotasCore.visibles(this.listaNotas(), { archivo: this.notasVista === 'archivo', busqueda: this.notasBusqueda || '', etiqueta: this.notasEtiqueta || '', bloc: this.notasBloc || '' });
  },

  // Alt+↑ / Alt+↓ con la tarjeta enfocada: sube o baja un puesto (teclado y lector de pantalla)
  teclaTarjetaNota(id, ev) {
    if (!ev || !ev.altKey || (ev.key !== 'ArrowUp' && ev.key !== 'ArrowDown')) return;
    ev.preventDefault();
    const nota = this.buscarNota(id);
    if (!nota || !NotasCore.moverNotaUnPuesto(this.notasEnPantalla(), id, ev.key === 'ArrowUp' ? -1 : 1)) return;
    this.notaCambiada(nota, { meta: true });
    this.renderNotasGrid();
    document.getElementById(`tarjeta-abrir-${id}`)?.focus({ preventScroll: false });
  },

  alternarOrdenarNotas() {
    this._notasOrdenando = !this._notasOrdenando;
    this.renderNotasGrid();
  },

  // Arrastrar una tarjeta para cambiarla de sitio: con ratón siempre; con el dedo, en el modo «Ordenar»
  // (las tarjetas llevan touch-action: none y la página no se desplaza al arrastrar).
  // Las casillas no arrastran. Se mueve dentro de su grupo (fijadas u otras).
  empezarArrastreNota(ev) {
    const ordenando = this._notasOrdenando === true;
    if (this.notasVista === 'papelera' || (ev.pointerType === 'mouse' && ev.button !== 0)) return;
    if (ev.pointerType !== 'mouse' && !ordenando) return;
    const objetivo = ev.target instanceof Element ? ev.target : null;
    const tarjeta = objetivo ? objetivo.closest('[data-nota-tarjeta]') : null;
    if (!tarjeta || !(tarjeta instanceof HTMLElement) || (!ordenando && objetivo.closest('input, label'))) return;
    const id = tarjeta.getAttribute('data-nota-tarjeta');
    const x0 = ev.clientX;
    const y0 = ev.clientY;
    let arrastrando = false;
    const mover = e => {
      if (!arrastrando) {
        if (Math.hypot(e.clientX - x0, e.clientY - y0) < 6) return;
        arrastrando = true;
        tarjeta.classList.add('opacity-60', 'ring-2', 'ring-cyan-400');
      }
      tarjeta.style.pointerEvents = 'none';
      const debajo = document.elementFromPoint(e.clientX, e.clientY);
      tarjeta.style.pointerEvents = '';
      const destino = debajo ? debajo.closest('[data-nota-tarjeta]') : null;
      if (!destino || destino === tarjeta || destino.parentElement !== tarjeta.parentElement) return;
      const r = destino.getBoundingClientRect();
      destino.parentElement.insertBefore(tarjeta, e.clientY > r.top + r.height / 2 ? destino.nextSibling : destino);
    };
    const terminar = () => {
      window.removeEventListener('pointermove', mover);
      window.removeEventListener('pointerup', terminar);
      window.removeEventListener('pointercancel', terminar);
      if (!arrastrando) return;
      tarjeta.classList.remove('opacity-60', 'ring-2', 'ring-cyan-400');
      // El clic que llega al soltar no debe abrir la nota
      const tragar = e => { e.stopPropagation(); e.preventDefault(); };
      window.addEventListener('click', tragar, { capture: true, once: true });
      setTimeout(() => window.removeEventListener('click', tragar, { capture: true }), 300);
      const vecino = el => (el && el.getAttribute ? this.buscarNota(el.getAttribute('data-nota-tarjeta') || '') : null);
      const nota = this.buscarNota(id || '');
      if (nota && NotasCore.colocarEntre(nota, vecino(tarjeta.previousElementSibling), vecino(tarjeta.nextElementSibling))) {
        this.notaCambiada(nota, { meta: true });
      }
      this.renderNotasGrid();
    };
    window.addEventListener('pointermove', mover);
    window.addEventListener('pointerup', terminar);
    window.addEventListener('pointercancel', terminar);
  },

  // ---------------- Widgets de Android (puente NexusNative; en el navegador no hace nada) ----------------
  // La app nativa guarda una copia de las listas para pintarlas con la app cerrada.
  publicarNotasEnWidget() {
    const nativo = window.NexusNative;
    if (!nativo || typeof nativo.publishNotas !== 'function') return;
    try {
      // «No mostrar en el widget»: ni se envía al teléfono
      const notas = NotasCore.visibles(this.listaNotas()).filter(n => n.ocultoWidget !== true).map(n => ({
        id: n.id, kind: n.kind, title: n.title, text: String(n.text || '').slice(0, 4000), color: n.color, pinned: n.pinned === true,
        createdAt: n.createdAt, updatedAt: n.updatedAt,
        items: NotasCore.itemsVivos(n).filter(i => String(i.text || '').trim()).map(i => ({ id: i.id, text: i.text, done: i.done === true, updatedAt: i.updatedAt }))
      }));
      nativo.publishNotas(JSON.stringify(notas));
    } catch (e) {
      console.warn('No se pudo actualizar el widget:', e);
    }
  },

  // Con sesión, el widget también habla con el servidor por su cuenta (marcar y añadir sin abrir la app)
  enlazarWidgetNativo() {
    const nativo = window.NexusNative;
    if (!nativo || typeof nativo.setSession !== 'function') return;
    try {
      const token = localStorage.getItem('nexus_session_token') || '';
      nativo.setSession(new URL(this.API_BASE, window.location.href).href, token);
    } catch (e) {}
  },

  // Lo marcado o añadido en el widget sin red: se aplica aquí y sale con el siguiente sincronizado
  recogerCambiosDelWidget() {
    const nativo = window.NexusNative;
    if (!nativo || typeof nativo.getWidgetOps !== 'function') return;
    let ops = [];
    try { ops = JSON.parse(nativo.getWidgetOps() || '[]'); } catch (e) {}
    let habitos = false;
    if (Array.isArray(ops) && ops.length) {
      let cambios = false;
      let cambiosTareas = false;
      for (const op of ops) {
        if (op && op.type === 'tarea_hecha') {
          // «✓ Hecho» del widget Ahora: a victorias, salvo que la tarea cambiara aquí después
          cambiosTareas = this.aplicarTareaHechaDelWidget(op) || cambiosTareas;
          continue;
        }
        if (op && op.type === 'pensamiento_hecho') {
          // «Hecho» en el aviso de un pensamiento con hora
          const x = (this.state.pensadero || []).find(n => n.id === op.id);
          if (x && !x.isResolved) {
            x.isResolved = true;
            x.updatedAt = new Date(Date.parse(op.at) || Date.now()).toISOString();
          }
          continue;
        }
        if (op && op.type === 'pensamiento') {
          // Widget «Soltar»: entra por el mismo embudo que cualquier captura (clasificación, repetidos)
          if (String(op.text || '').trim()) this.captureThought(String(op.text), { source: 'widget', silent: true });
          continue;
        }
        if (op && op.type === 'habito') {
          // Widget «Hábitos de hoy»: la marca entra como si se hubiera tocado en la ficha
          if (typeof this.aplicarMarcaDelWidget === 'function' && this.aplicarMarcaDelWidget(op)) {
            if (typeof this.programarAvisosHabitos === 'function') this.programarAvisosHabitos();
            habitos = true;
          }
          continue;
        }
        cambios = NotasCore.aplicarOperacion(this.listaNotas(), op) || cambios;
      }
      this.saveState();
      try { nativo.ackWidgetOps(JSON.stringify(ops.map(op => op.opId))); } catch (e) {}
      if (cambiosTareas) this.showToast('🎉 Victoria registrada fuera de la app.');
      if (habitos || (cambiosTareas && (this.currentView === 'ahora' || this.currentView === 'hacer'))) this.render();
      if (cambios) {
        this.guardarNotas();
        this.refrescarNotas();
        return;
      }
    }
    this.publicarNotasEnWidget();
  },

  aplicarTareaHechaDelWidget(op) {
    const proyecto = (this.state.projects || []).find(p => p.id === op.projectId);
    const tarea = proyecto && (proyecto.tasks || []).find(t => t.id === op.taskId);
    if (!tarea || tarea.column === 'victorias') return false;
    const cuando = Date.parse(op.at) || Date.now();
    if (tarea.updatedAt && Date.parse(tarea.updatedAt) > cuando) return false;
    tarea.column = 'victorias';
    tarea.updatedAt = new Date(cuando).toISOString();
    tarea.doneAt = tarea.updatedAt;
    // Repetir al terminar, como en marcarHecha
    const copia = tarea.repeat ? ProyectosCore.repetir(tarea, '', cuando) : null;
    if (copia) {
      copia.id = ProyectosCore.idRepetida(tarea.id, copia.dueAt);
      if (!proyecto.tasks.some(t => t.id === copia.id)) {
        proyecto.tasks.push(copia);
        if (typeof this.sincronizarAvisosTarea === 'function') this.sincronizarAvisosTarea(null, copia);
      }
    }
    proyecto.lastActivity = tarea.updatedAt;
    return true;
  },
});
