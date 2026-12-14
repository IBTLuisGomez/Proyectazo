'use strict';
// Captura universal: Ctrl+K, el botón flotante «Soltar» y el atajo de escritorio (Ctrl+Shift+Espacio).
// Una sola caja. Mientras escribes enseña qué va a guardar (una tarjeta por cosa) y, debajo, lo que ya
// tienes parecido. Enter guarda todo; el aviso deja deshacerlo todo de una vez.
// Reutiliza lo que ya hay: captureThought (Soltar), apuntarGasto (Finanzas), armarEvento (Agenda) y
// mandarATarea (Tareas). La interpretación está en js/captura-universal.js.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const CU_TIPOS = {
  pensamiento: { icono: '💭', nombre: 'Pensamiento' },
  aviso: { icono: '⏰', nombre: 'Aviso' },
  evento: { icono: '🗓️', nombre: 'Agenda' },
  gasto: { icono: '💸', nombre: 'Gasto' },
  tarea: { icono: '✅', nombre: 'Tarea' }
};
const CU_CUENTAS = { debito: 'débito', credito: 'crédito', tarjeta: 'tarjeta', efectivo: 'efectivo', transferencia: 'transferencia' };
const cuCuenta = c => CU_CUENTAS[c] || c;
const cuMayuscula = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

defineAppMethods({
  opcionesCapturaUniversal() {
    const finanzas = this.moduloActivo('finanzas');
    return {
      now: new Date(),
      finanzas,
      agenda: this.moduloActivo('agenda'),
      interpretarGasto: finanzas && typeof FinanzasCore !== 'undefined' ? t => FinanzasCore.interpretar(t, { estricto: true }) : null,
      proyecto: nombre => {
        const m = this.findProjectMatch(nombre);
        return m ? m.project.name : null;
      }
    };
  },

  openQuickCapture(textoInicial = '') {
    this._cu = { tarjetas: [], quitadas: new Set(), cambios: {} };
    this.abrirHoja('captura-universal', html`
      <div class="px-5 pt-5">
        <label for="captura-universal-texto" class="font-display font-bold text-lg">🔮 Soltar</label>
        <textarea id="captura-universal-texto" rows="2" maxlength="2000" autocomplete="off" data-borrador="captura"
          data-on-input="${accion('previsualizarCaptura', '$value')}" data-on-keydown="${accion('teclaCaptura', '$event')}"
          placeholder="${this.placeholderCaptura()}"
          class="mt-2 w-full px-3 py-2.5 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500 resize-none"></textarea>
        <p class="text-[11px] theme-text-muted mt-1">Varias cosas a la vez valen: te enseño cada una antes de guardar. Enter guarda · Mayús+Enter, otra línea.</p>
      </div>
      <div class="flex-1 overflow-y-auto px-5 py-3 space-y-2">
        <ul id="captura-universal-tarjetas" class="space-y-1.5" aria-live="polite"></ul>
        <div id="captura-universal-encontrado"></div>
      </div>
      <div class="px-5 pb-5 flex justify-end gap-2">
        <button type="button" data-on-click="${accion('cerrarHoja', 'captura-universal')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Cerrar</button>
        <button type="button" id="captura-universal-guardar" data-on-click="${accion('guardarCapturaUniversal')}" class="min-h-[44px] px-5 rounded-xl bg-cyan-600 hover:bg-cyan-500 text-white text-sm font-bold">Guardar</button>
      </div>`, 'Soltar');
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('captura-universal-texto'));
    if (campo && textoInicial) {
      campo.value = textoInicial;
      this.previsualizarCaptura(textoInicial);
    } else if (campo && typeof HBBorradores !== 'undefined') {
      // Lo que se quedó escrito sin guardar la última vez
      const borrador = HBBorradores.restaurar(campo);
      if (borrador) this.previsualizarCaptura(borrador);
    }
    setTimeout(() => campo?.focus(), 50);
  },

  placeholderCaptura() {
    const ejemplos = ['Lo que tengas en la cabeza…'];
    if (this.moduloActivo('finanzas')) ejemplos.push('Pagué 420 de gas y recordar comprar filtros mañana 10am');
    if (this.moduloActivo('agenda')) ejemplos.push('Dentista el lunes a las 10');
    ejemplos.push('Llamar a Ana mañana a las 5');
    return ejemplos[new Date().getDate() % ejemplos.length];
  },

  teclaCaptura(ev) {
    if (ev && ev.key === 'Enter' && !ev.shiftKey && !ev.isComposing) {
      ev.preventDefault();
      this.guardarCapturaUniversal();
    }
  },

  previsualizarCaptura(texto) {
    if (!this._cu) this._cu = { tarjetas: [], quitadas: new Set(), cambios: {} };
    const opts = this.opcionesCapturaUniversal();
    // Lo que la persona cambió a mano (tipo o quitar) se mantiene mientras el trozo no cambie
    const tarjetas = String(texto || '').trim() ? CapturaUniversal.interpretar(texto, opts) : [];
    this._cu.tarjetas = tarjetas.map(t => (this._cu.cambios[t.texto] ? { ...t, tipo: this._cu.cambios[t.texto] } : t));
    this.pintarTarjetasCaptura();
    this.pintarEncontradoCaptura(texto, tarjetas);
  },

  describirTarjeta(t) {
    const cuando = t.at ? this.textoAviso(t.at).replace(/^ · ⏰ /, '') : '';
    if (t.tipo === 'gasto') {
      const importe = typeof FinanzasCore !== 'undefined' ? FinanzasCore.dinero(t.amount) : String(t.amount);
      return [importe, t.cuenta ? `con ${cuCuenta(t.cuenta)}` : '', t.diasAtras === 1 ? 'ayer' : ''].filter(Boolean).join(' · ');
    }
    if (t.tipo === 'evento') return [cuando, `${t.minutos || 60} min`].filter(Boolean).join(' · ');
    if (t.tipo === 'tarea') return [`Buzón de ${t.proyecto}`, cuando].filter(Boolean).join(' · ');
    if (t.tipo === 'aviso') return cuando;
    return 'Lo clasifico al guardarlo';
  },

  pintarTarjetasCaptura() {
    const lista = document.getElementById('captura-universal-tarjetas');
    if (!lista || !this._cu) return;
    const opts = this.opcionesCapturaUniversal();
    const visibles = this._cu.tarjetas.filter(t => !this._cu.quitadas.has(t.texto));
    // Una sola cosa sin nada especial: no hace falta enseñar tarjeta (menos ruido)
    if (visibles.length === 1 && visibles[0].tipo === 'pensamiento' && this._cu.tarjetas.length === 1) {
      lista.innerHTML = '';
      return;
    }
    lista.innerHTML = html`${this._cu.tarjetas.map((t, i) => {
      if (this._cu.quitadas.has(t.texto)) return '';
      const meta = t.tipo === 'gasto' && t.ingreso ? { icono: '💰', nombre: 'Ingreso' } : (CU_TIPOS[t.tipo] || CU_TIPOS.pensamiento);
      const puedeCambiar = CapturaUniversal.tiposPosibles(t, opts).length > 1;
      const titulo = cuMayuscula(t.tipo === 'gasto' ? (t.note || 'Gasto') : t.titulo);
      return html`<li class="p-2.5 rounded-xl theme-card-subtle border theme-border flex items-center gap-2">
        <span class="text-lg shrink-0" aria-hidden="true">${meta.icono}</span>
        <span class="min-w-0 flex-1">
          <span class="block text-[11px] font-bold theme-text-muted">${meta.nombre}</span>
          <span class="block text-sm truncate">${titulo}</span>
          <span class="block text-[11px] theme-text-muted truncate">${this.describirTarjeta(t)}</span>
        </span>
        ${puedeCambiar ? html`<button type="button" data-on-click="${accion('cambiarTipoCaptura', i)}" class="min-h-[44px] px-2.5 rounded-lg border theme-border text-[11px] font-semibold shrink-0" aria-label="Cambiar a otro tipo">Cambiar</button>` : ''}
        <button type="button" data-on-click="${accion('quitarTarjetaCaptura', i)}" class="min-h-[44px] min-w-[44px] rounded-lg theme-text-muted shrink-0" aria-label="No guardar esta">✕</button>
      </li>`;
    })}`;
  },

  // «Ya tienes»: hasta 3 cosas parecidas de cualquier sitio (búsqueda cruzada), para no apuntarlo dos veces
  pintarEncontradoCaptura(texto, tarjetas) {
    const panel = document.getElementById('captura-universal-encontrado');
    if (!panel) return;
    const consulta = String(texto || '').trim();
    const soloUna = tarjetas.length <= 1;
    this._encontrados = consulta.length >= 3 && soloUna && typeof this.encontrar === 'function' ? this.encontrar(consulta, 3) : [];
    if (!this._encontrados.length) { panel.innerHTML = ''; return; }
    panel.innerHTML = html`<p class="text-[11px] font-bold theme-text-muted mt-1 mb-1">🔎 Ya tienes</p>
      ${this._encontrados.map((r, i) => html`<button type="button" data-on-click="${accion('abrirEncontradoCaptura', i)}" class="w-full min-h-[44px] px-3 py-1.5 rounded-xl border theme-border text-left flex items-center gap-2 mb-1">
        <span aria-hidden="true">${r.icono}</span><span class="min-w-0"><span class="block text-sm truncate">${r.texto}</span><span class="block text-[11px] theme-text-muted truncate">${r.extra}</span></span></button>`)}`;
  },

  abrirEncontradoCaptura(i) {
    this.cerrarHoja('captura-universal');
    this.abrirEncontrado(i);
  },

  cambiarTipoCaptura(i) {
    const t = this._cu && this._cu.tarjetas[i];
    if (!t) return;
    const tipos = CapturaUniversal.tiposPosibles(t, this.opcionesCapturaUniversal());
    const siguiente = tipos[(tipos.indexOf(t.tipo) + 1) % tipos.length];
    this._cu.cambios[t.texto] = siguiente;
    this._cu.tarjetas[i] = { ...t, tipo: siguiente, minutos: t.minutos || 60 };
    this.pintarTarjetasCaptura();
  },

  quitarTarjetaCaptura(i) {
    const t = this._cu && this._cu.tarjetas[i];
    if (!t) return;
    this._cu.quitadas.add(t.texto);
    this.pintarTarjetasCaptura();
  },

  /** Guarda una tarjeta en su módulo. Devuelve { resumen, deshacer } o null. */
  guardarTarjetaCaptura(t, { silent = true } = {}) {
    const fuente = { source: 'captura-universal', skipSplit: true, silent, noModulos: true };
    if (t.tipo === 'gasto' && this.moduloActivo('finanzas')) {
      // La cuenta («con débito») va en la nota hasta que Finanzas tenga cuentas
      const note = t.cuenta ? `${t.note} (${cuCuenta(t.cuenta)})` : t.note;
      const gasto = this.apuntarGasto({ amount: t.amount, note, diasAtras: t.diasAtras, ingreso: t.ingreso || undefined, account: t.cuenta || undefined }, { silent: true });
      if (!gasto) return null;
      return { resumen: `${t.ingreso ? '💰' : '💸'} ${FinanzasCore.dinero(gasto.amount)} ${gasto.note}`, deshacer: () => this.borrarGasto(gasto.id, true) };
    }
    if (t.tipo === 'evento' && this.moduloActivo('agenda') && t.at) {
      const evento = this.armarEvento({ title: t.titulo, start: new Date(t.at).toISOString(), minutos: t.minutos || 60 });
      if (!evento) return null;
      this.modGuardar('events', evento);
      this.programarAvisosAgenda();
      return {
        resumen: `🗓️ ${evento.title}${this.textoAviso(evento.start).replace(' · ⏰', '')}`,
        deshacer: () => { this.modBorrar('events', evento.id); this.programarAvisosAgenda(); }
      };
    }
    const texto = t.tipo === 'tarea' ? t.texto : (t.tipo === 'aviso' ? t.titulo : t.texto);
    const opts = t.tipo === 'aviso' && t.at ? { ...fuente, dueAt: t.at } : fuente;
    const antes = new Set((this.state.pensadero || []).map(p => p.id));
    const resultado = this.captureThought(texto, opts);
    if (!resultado.length) return null;
    // Solo lo nuevo: si ya lo tenías apuntado, Deshacer no lo borra
    const creados = resultado.filter(c => c && (c.kind === 'task' || (c.id && !antes.has(c.id))));
    const icono = (CU_TIPOS[t.tipo] || CU_TIPOS.pensamiento).icono;
    return {
      resumen: `${icono} ${t.titulo.slice(0, 40)}${t.tipo === 'aviso' ? this.textoAviso(t.at).replace(' · ⏰', '') : ''}`,
      deshacer: () => this.deshacerCreados(creados)
    };
  },

  // Quita lo que acaba de crear captureThought (pensamientos nuevos o tareas)
  deshacerCreados(creados) {
    for (const c of creados) {
      if (!c) continue;
      if (c.kind === 'task') {
        for (const p of this.state.projects || []) {
          const i = (p.tasks || []).findIndex(k => k.id === c.id);
          if (i >= 0) { p.tasks.splice(i, 1); this.deleteOnServer('task', c.id); }
        }
      } else if (c.id && (this.state.pensadero || []).some(p => p.id === c.id)) {
        this.state.pensadero = this.state.pensadero.filter(p => p.id !== c.id);
        this.deleteOnServer('pensadero', c.id);
      }
    }
  },

  guardarCapturaUniversal() {
    const campo = /** @type {HTMLTextAreaElement|null} */ (document.getElementById('captura-universal-texto'));
    const texto = String(campo?.value || '').trim();
    if (!texto) { campo?.focus(); return; }
    if (!this._cu || !this._cu.tarjetas.length) this.previsualizarCaptura(texto);
    const tarjetas = this._cu.tarjetas.filter(t => !this._cu.quitadas.has(t.texto));
    if (typeof HBBorradores !== 'undefined') HBBorradores.borrar('captura');
    this.cerrarHoja('captura-universal');
    this._cu = null;
    if (!tarjetas.length) return;

    // Una sola cosa sin cambiar: el camino de siempre de Soltar, con su aviso de «Lo puse en…»
    if (tarjetas.length === 1 && tarjetas[0].tipo === 'pensamiento') {
      this.captureThought(tarjetas[0].texto, { source: 'captura-universal', skipSplit: true });
      return;
    }
    const hechos = tarjetas.map(t => this.guardarTarjetaCaptura(t)).filter(Boolean);
    this.saveState();
    this.render();
    if (!hechos.length) return;
    const resumen = hechos.length === 1 ? hechos[0].resumen : `${hechos.length} cosas: ${hechos.map(h => h.resumen).join(' · ')}`;
    this.showToast(`✓ Guardado ${resumen}`, () => {
      hechos.forEach(h => h.deshacer());
      this.saveState();
      this.render();
      this.showToast('Deshecho. No se guardó nada.');
    }, 'Deshacer');
  }
});
