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

if (typeof window !== 'undefined') {
  window.HBFoco = HBFoco;
  HBFoco.vigilarTeclado();
}

if (typeof defineAppMethods === 'function') {
  defineAppMethods({
    // Repintado de fondo (sincronización, temporizadores): no quitar el campo a quien escribe
    renderCuandoNoEscriba() {
      HBFoco.cuandoNoEscriba(() => this.render());
    }
  });
}
