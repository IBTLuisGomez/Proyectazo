'use strict';
// Foco a salvo de los repintados: render() reemplaza el HTML de la vista y, si el usuario estaba
// escribiendo, el campo nuevo no tenía el foco (el teclado del móvil se cerraba y el texto quedaba
// a medias). Ayudante genérico que cualquier vista puede reutilizar:
//
//   const f = HBFoco.capturar();  ...repintar...  HBFoco.restaurar(f);
//   HBFoco.preservar(() => contenedor.innerHTML = ...);
//   if (HBFoco.escribiendo()) { ...aplazar el repintado de fondo... }
//   this.renderCuandoNoEscriba();   // repinta ya, o al salir del campo
//
// Además, cuando el teclado del móvil se abre (visualViewport cambia de alto), lleva el campo
// enfocado a la vista para que no quede tapado.

const HBFoco = {
  editable(el) {
    if (!el || el.nodeType !== 1) return false;
    if (el.isContentEditable) return true;
    if (el.tagName === 'TEXTAREA' || el.tagName === 'SELECT') return true;
    if (el.tagName !== 'INPUT') return false;
    return !/^(button|submit|reset|checkbox|radio|range|color|file|image|hidden)$/i.test(el.type || 'text');
  },

  escribiendo() {
    return HBFoco.editable(document.activeElement);
  },

  // Cómo volver a encontrar el campo en el HTML nuevo: id, name o la acción data-on-* que lleva
  _clave(el) {
    if (el.id) return '#' + CSS.escape(el.id);
    const tag = el.tagName.toLowerCase();
    for (const attr of ['name', 'data-on-input', 'data-on-change', 'data-on-enter', 'aria-label', 'placeholder']) {
      const v = el.getAttribute(attr);
      if (v) return `${tag}[${attr}="${CSS.escape(v)}"]`;
    }
    return null;
  },

  capturar() {
    const el = document.activeElement;
    if (!HBFoco.editable(el)) return null;
    const f = { el, clave: HBFoco._clave(el), inicio: null, fin: null, dir: 'none', scroll: el.scrollTop || 0 };
    try { f.inicio = el.selectionStart; f.fin = el.selectionEnd; f.dir = el.selectionDirection || 'none'; } catch (e) {}
    return f;
  },

  restaurar(f) {
    if (!f) return;
    // El mismo nodo sigue en la página y con el foco: nada que hacer
    if (f.el.isConnected && document.activeElement === f.el) return;
    let el = f.el.isConnected ? f.el : null;
    if (!el && f.clave) {
      try { el = document.querySelector(f.clave); } catch (e) { el = null; }
    }
    if (!el || !HBFoco.editable(el) || el.disabled) return;
    try { el.focus({ preventScroll: true }); } catch (e) { el.focus(); }
    if (f.inicio !== null && typeof el.setSelectionRange === 'function') {
      const n = (el.value || '').length;
      try { el.setSelectionRange(Math.min(f.inicio, n), Math.min(f.fin, n), f.dir); } catch (e) {}
    }
    if (f.scroll) el.scrollTop = f.scroll;
  },

  preservar(fn) {
    const f = HBFoco.capturar();
    try { return fn(); } finally { HBFoco.restaurar(f); }
  },

  // Ejecuta fn ahora si no se está escribiendo; si no, al salir del campo (una sola vez)
  cuandoNoEscriba(fn) {
    const el = document.activeElement;
    if (!HBFoco.editable(el)) return fn();
    if (el._hbPendiente) { el._hbPendiente = fn; return; }
    el._hbPendiente = fn;
    el.addEventListener('blur', () => {
      const pendiente = el._hbPendiente;
      el._hbPendiente = null;
      // Tras el blur el foco aún no ha llegado al siguiente elemento: esperar un instante
      setTimeout(() => { if (typeof pendiente === 'function') HBFoco.cuandoNoEscriba(pendiente); }, 0);
    }, { once: true });
  },

  // Teclado del móvil: al encoger la ventana visible, el campo enfocado vuelve a la vista
  vigilarTeclado() {
    if (HBFoco._vigilando || typeof window === 'undefined' || !window.visualViewport) return;
    HBFoco._vigilando = true;
    let alto = window.visualViewport.height;
    window.visualViewport.addEventListener('resize', () => {
      const nuevo = window.visualViewport.height;
      const encoge = nuevo < alto - 80;
      alto = nuevo;
      if (!encoge || !HBFoco.escribiendo()) return;
      const el = document.activeElement;
      setTimeout(() => {
        try { el.scrollIntoView({ block: 'center', behavior: 'smooth' }); } catch (e) { el.scrollIntoView(); }
      }, 60);
    });
    // Al enfocar con el teclado ya abierto (pasar de un campo a otro) también
    document.addEventListener('focusin', ev => {
      if (!HBFoco.editable(ev.target) || window.visualViewport.height > window.innerHeight * 0.85) return;
      setTimeout(() => { try { ev.target.scrollIntoView({ block: 'center' }); } catch (e) {} }, 60);
    });
  }
};

// Borradores: lo que se escribe en un campo con data-borrador="clave" se guarda en este equipo
// mientras se escribe, para no perderlo si se cierra la app o se sale sin pulsar Guardar/Soltar.
// Al guardar de verdad, quien guarda llama a HBBorradores.borrar(clave). Caducan a los 14 días.
// Las claves empiezan por «nexus_»: al cambiar de cuenta se apartan o se borran con el resto (cuentas.js).
const HBBorradores = {
  PREFIJO: 'nexus_borrador_',
  DIAS: 14,
  _pendientes: new Map(),
  _timer: null,

  guardar(clave, texto) {
    if (!clave) return;
    this._pendientes.set(clave, String(texto == null ? '' : texto));
    clearTimeout(this._timer);
    this._timer = setTimeout(() => this.volcar(), 400);
  },

  // Escribe ya lo pendiente (también al salir de la app)
  volcar() {
    clearTimeout(this._timer);
    this._timer = null;
    for (const [clave, texto] of this._pendientes) {
      try {
        if (texto.trim()) localStorage.setItem(this.PREFIJO + clave, JSON.stringify({ texto, at: Date.now() }));
        else localStorage.removeItem(this.PREFIJO + clave);
      } catch (e) {}
    }
    this._pendientes.clear();
  },

  leer(clave) {
    if (this._pendientes.has(clave)) return this._pendientes.get(clave);
    let dato = null;
    try { dato = JSON.parse(localStorage.getItem(this.PREFIJO + clave) || 'null'); } catch (e) { dato = null; }
    if (!dato || typeof dato.texto !== 'string') return '';
    if (Date.now() - (Number(dato.at) || 0) > this.DIAS * 86400000) {
      this.borrar(clave);
      return '';
    }
    return dato.texto;
  },

  borrar(clave) {
    this._pendientes.delete(clave);
    try { localStorage.removeItem(this.PREFIJO + clave); } catch (e) {}
  },

  // Pone el borrador en el campo si está vacío. Devuelve el texto puesto ('' si nada).
  restaurar(el) {
    const clave = el && el.getAttribute && el.getAttribute('data-borrador');
    if (!clave || el.value) return '';
    const texto = this.leer(clave);
    if (texto) el.value = texto;
    return texto;
  }
};

if (typeof window !== 'undefined') {
  window.HBFoco = HBFoco;
  window.HBBorradores = HBBorradores;
  HBFoco.vigilarTeclado();
  document.addEventListener('input', ev => {
    const el = ev.target;
    const clave = el && el.getAttribute && el.getAttribute('data-borrador');
    if (clave) HBBorradores.guardar(clave, el.value);
  });
}

if (typeof defineAppMethods === 'function') {
  defineAppMethods({
    // Repintado de fondo (sincronización, temporizadores): no quitar el campo a quien escribe
    renderCuandoNoEscriba() {
      HBFoco.cuandoNoEscriba(() => this.render());
    },

    // Al salir de la app o pasarla a segundo plano: guardar ya lo que esperaba a que se dejara de escribir
    guardarLoPendiente() {
      HBBorradores.volcar();
      if (this._notasGuardarTimer && typeof this.guardarNotas === 'function') this.guardarNotas();
      if (this._postitTimer) {
        clearTimeout(this._postitTimer);
        this._postitTimer = null;
        this.saveState();
      }
      if (this._idbPendingJson && typeof this.flushIndexedDBWrite === 'function') {
        try { this.flushIndexedDBWrite(); } catch (e) {}
      }
    }
  });
}

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { HBFoco, HBBorradores };
}
