'use strict';
// Baúl cifrado (U1): la frase abre el Baúl y descifra su contenido solo en memoria.
// Guardar en el equipo y sincronizar siempre usan el cascarón cifrado (ver js/baul-core.js).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const BAUL_COLECCIONES = ['pensadero', 'projects', 'notas'];

defineAppMethods({
  baulAbierto() {
    return !!this._baulClave;
  },

  _elementosBaul() {
    const out = [];
    for (const col of BAUL_COLECCIONES) for (const item of this.state?.[col] || []) if (item && (item.inBaul || item._abierto || item.baulSellado)) out.push([col, item]);
    return out;
  },

  // Sal de la cuenta: la de cualquier elemento ya sellado (así otro dispositivo deriva la misma clave)
  _salBaul() {
    const sellado = this._elementosBaul().find(([, i]) => i.baulSal);
    if (sellado) return sellado[1].baulSal;
    let sal = null;
    try { sal = localStorage.getItem('nexus_baul_sal'); } catch (e) {}
    return sal || BaulCore.nuevaSal();
  },

  // ¿Hay ya una frase? (elementos sellados o una comprobación guardada en este equipo)
  baulTieneFrase() {
    if (this._elementosBaul().some(([, i]) => i.baulSellado)) return true;
    try { return !!localStorage.getItem('nexus_baul_check'); } catch (e) { return false; }
  },

  // Devuelve true si la frase es la buena (o si es la primera y se acaba de crear)
  async desbloquearBaul(frase) {
    const sal = this._salBaul();
    const clave = await BaulCore.derivarClave(frase, sal);
    const muestra = this._elementosBaul().find(([, i]) => BaulCore.estaSellado(i));
    let comprobacion = null;
    try { comprobacion = localStorage.getItem('nexus_baul_check'); } catch (e) {}
    try {
      if (muestra) await BaulCore.abrir(clave, muestra[1].baulSellado);
      else if (comprobacion) await BaulCore.abrir(clave, comprobacion);
    } catch (e) {
      return false;
    }
    this._baulClave = clave;
    this._baulSal = sal;
    try {
      localStorage.setItem('nexus_baul_sal', sal);
      localStorage.setItem('nexus_baul_check', await BaulCore.sellar(clave, { ok: true }));
      // El PIN antiguo ya no sirve para nada
      ['nexus_baul_hash', 'nexus_baul_salt', 'nexus_baul_code'].forEach(k => localStorage.removeItem(k));
    } catch (e) {}
    await this.abrirBaulEnMemoria();
    await this.resellarBaul(); // lo que estaba sin cifrar (de la época del PIN) se cifra ahora
    return true;
  },

  // Descifra en memoria lo sellado (también lo que llega nuevo de otro dispositivo)
  async abrirBaulEnMemoria() {
    if (!this._baulClave) return;
    if (!this._baulSellos) this._baulSellos = new Map();
    if (!this._baulFirmas) this._baulFirmas = new Map();
    let cambios = false;
    let fallidos = 0;
    for (const [, item] of this._elementosBaul()) {
      if (!item.inBaul || !item.baulSellado) continue;
      const conocido = this._baulSellos.get(item.id);
      if (item._abierto && conocido && conocido.baulSellado === item.baulSellado) continue;
      try {
        const claro = await BaulCore.abrir(this._baulClave, item.baulSellado);
        const cascaron = { ...item };
        delete cascaron._abierto;
        for (const k of Object.keys(item)) if (k !== 'id') delete item[k];
        Object.assign(item, claro, { inBaul: true, baulSellado: cascaron.baulSellado, baulSal: cascaron.baulSal, _abierto: true });
        this._baulSellos.set(item.id, cascaron);
        this._baulFirmas.set(item.id, JSON.stringify(BaulCore.contenido(item)));
        cambios = true;
      } catch (e) {
        fallidos++;
        console.warn('No se pudo abrir un elemento del Baúl:', item.id);
      }
    }
    this.baulNoAbiertos = fallidos;
    if ((cambios || fallidos) && this.currentView === 'baul') this.render();
  },

  // Vuelve a cifrar lo que cambió mientras el Baúl estaba abierto. Lo que salió del Baúl queda en claro.
  async resellarBaul() {
    if (!this._baulClave || this._baulResellando) return;
    this._baulResellando = true;
    try {
      if (!this._baulSellos) this._baulSellos = new Map();
      if (!this._baulFirmas) this._baulFirmas = new Map();
      let cambios = false;
      for (const [col, item] of this._elementosBaul()) {
        if (!item.inBaul) {
          // Sacado del Baúl: ya no es secreto
          delete item.baulSellado;
          delete item.baulSal;
          delete item._abierto;
          this._baulSellos.delete(item.id);
          this._baulFirmas.delete(item.id);
          cambios = true;
          continue;
        }
        if (!item._abierto && item.baulSellado) continue; // sellado y sin abrir: nada que hacer
        const firma = JSON.stringify(BaulCore.contenido(item));
        if (item._abierto && this._baulFirmas.get(item.id) === firma && this._baulSellos.has(item.id)) continue;
        const nuevo = !this._baulSellos.has(item.id) && !item.baulSellado;
        const sellado = await BaulCore.sellar(this._baulClave, BaulCore.contenido(item));
        const cascaron = BaulCore.cascaron(col, item, sellado, this._baulSal);
        this._baulSellos.set(item.id, cascaron);
        this._baulFirmas.set(item.id, firma);
        item.baulSellado = sellado;
        item.baulSal = this._baulSal;
        item._abierto = true;
        // Un proyecto que entra en el Baúl: sus tareas en claro se borran del servidor
        if (nuevo && col === 'projects') (item.tasks || []).forEach(t => t && t.id && this.deleteOnServer('task', t.id));
        cambios = true;
      }
      if (cambios) this.saveState();
    } finally {
      this._baulResellando = false;
    }
  },

  // Cierra: cifra lo pendiente y deja en memoria solo los cascarones
  async bloquearBaulSeguro() {
    if (!this._baulClave) return;
    await this.resellarBaul();
    for (const [, item] of this._elementosBaul()) {
      if (!item._abierto) continue;
      const cascaron = this._baulSellos && this._baulSellos.get(item.id);
      if (!cascaron) continue;
      for (const k of Object.keys(item)) if (k !== 'id') delete item[k];
      Object.assign(item, cascaron);
    }
    this._baulClave = null;
    this._baulSellos = new Map();
    this._baulFirmas = new Map();
  },

  // Cambia la frase: con el Baúl abierto, todo se vuelve a cifrar con una clave y una sal nuevas
  async cambiarFraseBaul(nueva) {
    if (!this._baulClave) return false;
    await this.abrirBaulEnMemoria();
    // Lo que no se abrió se quedaría con la frase vieja y ya no lo abriría ninguna
    if (this.baulNoAbiertos > 0) return false;
    const sal = BaulCore.nuevaSal();
    this._baulClave = await BaulCore.derivarClave(nueva, sal);
    this._baulSal = sal;
    this._baulFirmas = new Map(); // obliga a volver a sellar todo
    try {
      localStorage.setItem('nexus_baul_sal', sal);
      localStorage.setItem('nexus_baul_check', await BaulCore.sellar(this._baulClave, { ok: true }));
    } catch (e) {}
    await this.resellarBaul();
    return true;
  },

  // Para JSON.stringify: nunca deja salir el contenido de un elemento abierto del Baúl
  reemplazoBaul(clave, valor) {
    if (clave === '_abierto') return undefined;
    if (valor && typeof valor === 'object' && valor._abierto && valor.inBaul) {
      const cascaron = this._baulSellos && this._baulSellos.get(valor.id);
      return cascaron || { id: valor.id, inBaul: true };
    }
    return valor;
  },

  // Para /sync (H5): lo del Baúl que todavía no está cifrado no sube al servidor; sube en cuanto se cifre
  sinBaulEnClaro(lista) {
    return (lista || []).filter(i => !(i && i.inBaul && !i.baulSellado));
  },

  programarResellado() {
    if (!this._baulClave) return;
    clearTimeout(this._baulResellarTimer);
    this._baulResellarTimer = setTimeout(() => this.resellarBaul(), 150);
  },

  // Pide la frase con el diálogo propio y abre el Baúl (para mandar algo al Baúl desde fuera)
  async pedirFraseBaul() {
    if (this._baulClave) return true;
    const primera = !this.baulTieneFrase();
    const frase = await this.pedirTexto({
      titulo: primera ? 'Crea la frase de tu Baúl' : 'Frase del Baúl',
      mensaje: primera ? `Al menos ${BaulCore.FRASE_MIN} caracteres. Cifra todo lo que guardes en el Baúl. Si la olvidas, no se puede recuperar.` : '',
      tipo: 'password', aceptar: primera ? 'Crear' : 'Abrir',
      validar: v => BaulCore.validarFrase(v)
    });
    if (frase === null) return false;
    // La primera frase se escribe dos veces: con una errata, lo guardado no se recuperaría nunca
    if (primera) {
      const repetida = await this.pedirTexto({
        titulo: 'Repite la frase', tipo: 'password', aceptar: 'Crear',
        validar: v => (v === frase ? '' : 'No coincide con la frase que escribiste.')
      });
      if (repetida === null) return false;
    }
    const espera = this.baulEsperaRestante();
    if (espera) { this.avisar(`Demasiados intentos. Espera ${espera} s.`); return false; }
    if (await this.intentarFraseBaul(frase)) return true;
    this.avisar('Frase incorrecta.');
    return false;
  },

  // Segundos que faltan para poder volver a probar la frase (0 = ya se puede)
  baulEsperaRestante(ahora = Date.now()) {
    return Math.max(0, Math.ceil(((this._baulEsperaHasta || 0) - ahora) / 1000));
  },

  // Prueba la frase y lleva la cuenta de fallos: tras 5 seguidos, 5 s de espera; tras 8, 30 s. Nunca bloquea del todo.
  async intentarFraseBaul(frase) {
    const ok = await this.desbloquearBaul(frase);
    if (ok) {
      this._baulFallos = 0;
      this._baulEsperaHasta = 0;
      return true;
    }
    this._baulFallos = (this._baulFallos || 0) + 1;
    if (this._baulFallos >= 5) this._baulEsperaHasta = Date.now() + (this._baulFallos >= 8 ? 30000 : 5000);
    return false;
  },

  // --- Acciones sobre lo guardado (todas se pueden deshacer: principio 3) ---

  _refrescarBaul() {
    if (this.currentView === 'baul' && typeof this.viewTarget === 'function') {
      const container = this.viewTarget();
      if (container) this.renderViewBaul(container);
    }
  },

  // Borra un pensamiento del Baúl también en el servidor (si no, la siguiente sincronización lo traería de vuelta).
  // «Deshacer» lo vuelve a crear con un id nuevo (el viejo queda borrado en el servidor) y cifrado.
  deleteBaulThought(id) {
    const lista = this.state.pensadero || [];
    const item = lista.find(x => x && x.id === id);
    if (!item) return;
    const copia = BaulCore.contenido(item);
    this.state.pensadero = lista.filter(x => x.id !== id);
    if (this._baulSellos) this._baulSellos.delete(id);
    if (this._baulFirmas) this._baulFirmas.delete(id);
    this.saveState();
    this.deleteOnServer('pensadero', id);
    this._refrescarBaul();
    this.showToast('🗑️ Borrado del Baúl.', () => {
      if (!this.baulAbierto()) return this.avisar('Abre el Baúl para recuperarlo.');
      this.state.pensadero = this.state.pensadero || [];
      this.state.pensadero.unshift({ ...copia, id: this.uid(), inBaul: true });
      this.saveState();
      this._refrescarBaul();
    }, 'Deshacer');
  },

  // Sacar del Baúl lo deja sin cifrar: se avisa y se puede deshacer mientras el Baúl siga abierto
  sacarDelBaul(coleccion, id) {
    const item = (this.state?.[coleccion] || []).find(x => x && x.id === id);
    if (!item) return;
    item.inBaul = false;
    this.saveState();
    this._refrescarBaul();
    const destino = coleccion === 'projects' ? 'Proyectos' : 'Soltar';
    this.showToast(`📤 Fuera del Baúl, ya sin cifrar (en ${destino}).`, async () => {
      if (!this.baulAbierto()) return this.avisar('Abre el Baúl y vuelve a guardarlo.');
      item.inBaul = true;
      this.saveState();
      await this.resellarBaul();
      this._refrescarBaul();
    }, 'Deshacer');
  },

  unbaulThought(id) { this.sacarDelBaul('pensadero', id); },
  unbaulProject(id) { this.sacarDelBaul('projects', id); },

  // Cierre automático: tras N minutos sin tocar nada (ajuste baulCierreMin: 1, 5 o 15; 5 por defecto)
  // y 1 minuto después de ocultar la app o cambiar de pestaña.
  baulMinutosCierre() {
    const m = Number(this.state?.settings?.baulCierreMin);
    return [1, 5, 15].includes(m) ? m : 5;
  },

  instalarCierreBaul() {
    if (this._cierreBaulInstalado || typeof document === 'undefined') return;
    this._cierreBaulInstalado = true;
    const actividad = () => { this._baulUltimaActividad = Date.now(); };
    ['pointerdown', 'keydown', 'wheel', 'touchstart'].forEach(ev => document.addEventListener(ev, actividad, { passive: true, capture: true }));
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this._baulOcultoDesde = Date.now();
      else { this.revisarCierreBaul(); this._baulOcultoDesde = 0; }
    });
    actividad();
    setInterval(() => this.revisarCierreBaul(), 15000);
  },

  baulDebeCerrarse(ahora = Date.now()) {
    if (!this.baulAbierto()) return false;
    const inactivo = ahora - (this._baulUltimaActividad || ahora);
    if (inactivo >= this.baulMinutosCierre() * 60000) return true;
    return !!this._baulOcultoDesde && ahora - this._baulOcultoDesde >= 60000;
  },

  async revisarCierreBaul() {
    if (!this.baulDebeCerrarse()) return;
    await this.lockBaul({ automatico: true });
  },

  // Las escrituras directas al servidor de algo del Baúl se cancelan: viaja solo cifrado, con la sincronización
  instalarGuardiaBaul() {
    if (this._guardiaBaul || typeof window === 'undefined' || typeof window.fetch !== 'function') return;
    this._guardiaBaul = true;
    const original = window.fetch.bind(window);
    window.fetch = (recurso, opciones = {}) => {
      try {
        const url = typeof recurso === 'string' ? recurso : recurso && recurso.url;
        const metodo = String(opciones.method || 'GET').toUpperCase();
        if (url && metodo !== 'GET' && metodo !== 'DELETE' && this.API_BASE && url.startsWith(this.API_BASE) && this.escrituraDelBaul(url.slice(this.API_BASE.length), opciones.body)) {
          return Promise.resolve(new Response(null, { status: 204 }));
        }
      } catch (e) {}
      return original(recurso, opciones);
    };
  },

  escrituraDelBaul(ruta, cuerpo) {
    if (ruta.startsWith('/sync')) return false;
    const enBaul = (col, id) => (this.state?.[col] || []).some(x => x && x.id === id && x.inBaul);
    let m = /^\/projects\/([^/]+)/.exec(ruta);
    if (m) return enBaul('projects', decodeURIComponent(m[1]));
    m = /^\/tasks\/([^/]+)/.exec(ruta);
    if (m) {
      const id = decodeURIComponent(m[1]);
      return (this.state?.projects || []).some(p => p && p.inBaul && (p.tasks || []).some(t => t && t.id === id));
    }
    m = /^\/pensadero\/([^/]+)/.exec(ruta);
    if (m) return enBaul('pensadero', decodeURIComponent(m[1]));
    if (/^\/(projects|pensadero|notas)\/?$/.test(ruta) && typeof cuerpo === 'string') {
      try { return JSON.parse(cuerpo).inBaul === true; } catch (e) { return false; }
    }
    return false;
  }
});
