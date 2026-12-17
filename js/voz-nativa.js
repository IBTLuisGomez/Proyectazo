'use strict';
// Voz en la app Android: dictado y lectura en voz alta con las piezas del propio Android.
//
// El WebView de Android no trae el reconocimiento de voz de Chrome: webkitSpeechRecognition existe pero no
// escucha, así que el orbe, el 🎙️ de Soltar, el 🎙️ de Nexus y «Decidir por voz» no hacían nada en el móvil.
// Si la app trae el puente (NexusNative.dictarEmpezar, APK 1.7.0+), aquí se pone en su lugar una clase con
// la misma forma que SpeechRecognition (lang, continuous, interimResults, onresult, onerror, onend,
// start, stop, abort), y el resto del código no cambia.
//
// NexusVoz.hablar/callar: leer en voz alta con el motor de Android si está, si no con speechSynthesis.

(function (global) {
  const nativo = global.NexusNative;
  const conDictadoNativo = !!(nativo && typeof nativo.dictarEmpezar === 'function');
  const MAX_REINICIOS = 30; // dictado continuo: Android corta tras cada silencio y se vuelve a escuchar

  let activo = null;

  class ReconocimientoNativo {
    constructor() {
      this.lang = '';
      this.continuous = false;
      this.interimResults = false;
      this.onresult = null;
      this.onerror = null;
      this.onend = null;
      this.onstart = null;
      this._reset();
    }

    _reset() {
      this._finales = [];
      this._parcial = '';
      this._parado = false;
      this._vivo = false;
      this._error = '';
      this._reinicios = 0;
    }

    _pedir() {
      nativo.dictarEmpezar(String(this.lang || ''), !!(this.interimResults || this.continuous));
    }

    start() {
      if (activo && activo !== this) activo.abort();
      this._reset();
      activo = this;
      this._vivo = true;
      try {
        this._pedir();
      } catch (e) {
        this._evento('error', 'service-not-allowed');
        this._evento('fin', '');
      }
    }

    stop() {
      this._parado = true;
      if (activo === this) {
        try { nativo.dictarParar(); } catch (e) { this._evento('fin', ''); }
      }
    }

    abort() {
      this._parado = true;
      this._parcial = '';
      if (activo === this) {
        try { nativo.dictarCancelar(); } catch (e) { this._evento('fin', ''); }
      }
    }

    _emitir() {
      if (typeof this.onresult !== 'function') return;
      const results = this._finales.map((texto, i) => ReconocimientoNativo._resultado(i ? ' ' + texto : texto, true));
      if (this._parcial && this.interimResults) {
        results.push(ReconocimientoNativo._resultado(results.length ? ' ' + this._parcial : this._parcial, false));
      }
      if (!results.length) return;
      this.onresult({ results, resultIndex: Math.max(0, results.length - 1) });
    }

    static _resultado(transcript, isFinal) {
      const r = [{ transcript, confidence: 1 }];
      r.isFinal = isFinal;
      return r;
    }

    _evento(tipo, texto) {
      if (!this._vivo) return;
      if (tipo === 'inicio') {
        if (typeof this.onstart === 'function') this.onstart({});
        return;
      }
      if (tipo === 'parcial') {
        this._parcial = texto;
        this._emitir();
        return;
      }
      if (tipo === 'final') {
        this._finales.push(texto);
        this._parcial = '';
        this._emitir();
        return;
      }
      if (tipo === 'error') {
        // Dictado continuo: un silencio no es un error, se sigue escuchando
        if (this.continuous && !this._parado && texto === 'no-speech') return;
        this._error = texto;
        if (typeof this.onerror === 'function') this.onerror({ error: texto });
        return;
      }
      if (tipo === 'fin') {
        if (this.continuous && !this._parado && !this._error && this._reinicios < MAX_REINICIOS) {
          this._reinicios++;
          // Lo que iba diciendo antes de la pausa se queda como frase cerrada
          if (this._parcial) { this._finales.push(this._parcial); this._parcial = ''; }
          try { this._pedir(); return; } catch (e) { /* no se pudo seguir: se termina */ }
        }
        this._vivo = false;
        if (activo === this) activo = null;
        if (typeof this.onend === 'function') this.onend({});
      }
    }
  }

  if (conDictadoNativo) {
    global.__nexusVoz = (tipo, texto) => { if (activo) activo._evento(String(tipo), String(texto || '')); };
    for (const nombre of ['SpeechRecognition', 'webkitSpeechRecognition']) {
      try {
        Object.defineProperty(global, nombre, { value: ReconocimientoNativo, configurable: true, writable: true });
      } catch (e) { /* propiedad fija: se queda la del navegador */ }
    }
  }

  // ¿Es el WebView de la app sin el puente de voz (APK antigua)? Ahí el dictado del navegador no funciona.
  const appSinVoz = !!(nativo && !conDictadoNativo);

  const NexusVoz = {
    nativo: conDictadoNativo,
    appSinVoz,
    ReconocimientoNativo,

    puedeLeer() {
      return !!(nativo && typeof nativo.hablar === 'function') || 'speechSynthesis' in global;
    },

    hablar(texto, idioma = 'es-ES') {
      const t = String(texto || '').trim();
      if (!t) return false;
      if (nativo && typeof nativo.hablar === 'function') {
        try { nativo.hablar(t.slice(0, 1200), String(idioma || '')); return true; } catch (e) { /* sigue con el navegador */ }
      }
      if (!('speechSynthesis' in global)) return false;
      try {
        global.speechSynthesis.cancel();
        const u = new global.SpeechSynthesisUtterance(t.slice(0, 600));
        u.lang = idioma || 'es-ES';
        global.speechSynthesis.speak(u);
        return true;
      } catch (e) {
        return false;
      }
    },

    callar() {
      try { if (nativo && typeof nativo.callar === 'function') nativo.callar(); } catch (e) {}
      try { global.speechSynthesis?.cancel(); } catch (e) {}
    },

    // Texto para el usuario según el error del dictado (mismos nombres en el navegador y en Android)
    mensajeError(error) {
      switch (String(error || '')) {
        case 'not-allowed':
        case 'service-not-allowed':
          return appSinVoz
            ? `🎙️ Esta versión de la app no puede dictar. Instala la nueva desde ${global.location ? global.location.origin : ''}/descargas/`
            : '🎙️ Nexus no tiene permiso para el micrófono. Dáselo en los ajustes del teléfono o del navegador.';
        case 'no-speech': return '🎙️ No te oí. Prueba otra vez o escríbelo.';
        case 'network': return '🎙️ El dictado necesita internet y no hay conexión.';
        case 'audio-capture': return '🎙️ No encuentro el micrófono.';
        case 'busy': return '🎙️ El micrófono lo está usando otra app.';
        case 'aborted': return '';
        default: return '🎙️ No se pudo dictar. Prueba otra vez o escríbelo.';
      }
    },
  };

  global.NexusVoz = NexusVoz;
  if (typeof module !== 'undefined' && module.exports) module.exports = NexusVoz;
})(typeof window !== 'undefined' ? window : globalThis);
