'use strict';
// Diálogos propios en lugar de prompt(), confirm() y alert() del navegador (U1):
// se ven igual que la app (tema claro y oscuro), funcionan bien en el WebView de Android y no bloquean.
//
//   const nombre = await this.pedirTexto({ titulo: 'Nuevo proyecto', valor: '' });   // texto o null
//   if (!(await this.confirmar({ titulo: '¿Borrar?', mensaje: 'No se puede deshacer.', peligro: true }))) return;
//   this.avisar('Guardado.');                                                         // aviso breve (toast)
//
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({
  _abrirDialogo({ titulo = '', mensaje = '', campo = null, aceptar = 'Aceptar', cancelar = 'Cancelar', peligro = false, otra = '', otraPeligro = false }) {
    return new Promise(resolve => {
      document.getElementById('dialogo-app')?.remove();
      const previo = document.activeElement;
      const capa = document.createElement('div');
      capa.id = 'dialogo-app';
      capa.className = 'fixed inset-0 z-[130] flex items-end sm:items-center justify-center bg-black/60 backdrop-blur-sm sm:p-4';
      capa.setAttribute('role', 'dialog');
      capa.setAttribute('aria-modal', 'true');
      capa.setAttribute('aria-labelledby', 'dialogo-app-titulo');
      const tipo = campo && campo.tipo === 'password' ? 'password' : 'text';
      capa.innerHTML = html`
        <form class="w-full sm:max-w-md rounded-t-3xl sm:rounded-3xl theme-card border shadow-2xl p-5 space-y-4" novalidate>
          <h2 id="dialogo-app-titulo" class="font-display font-bold text-lg">${titulo}</h2>
          ${mensaje ? html`<p class="text-sm theme-text-muted whitespace-pre-line">${mensaje}</p>` : ''}
          ${campo ? (campo.multilinea
            ? html`<textarea id="dialogo-app-campo" rows="4" maxlength="${campo.max || 2000}" placeholder="${campo.placeholder || ''}" aria-label="${titulo}"
                class="w-full p-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500">${campo.valor || ''}</textarea>`
            : html`<input id="dialogo-app-campo" type="${tipo}" maxlength="${campo.max || 300}" value="${campo.valor || ''}" placeholder="${campo.placeholder || ''}" aria-label="${titulo}" autocomplete="${tipo === 'password' ? 'off' : 'on'}"
                class="w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500">`) : ''}
          <p id="dialogo-app-error" class="text-xs text-rose-400 hidden" role="alert"></p>
          <div class="flex flex-wrap justify-end gap-2">
            ${otra ? html`<button type="button" data-dialogo="otra" class="min-h-[44px] px-4 rounded-xl text-sm font-semibold transition ${otraPeligro ? 'text-rose-400 hover:bg-rose-500/10' : 'theme-text-muted hover:bg-slate-500/20'}">${otra}</button>` : ''}
            ${cancelar ? html`<button type="button" data-dialogo="no" class="min-h-[44px] px-4 rounded-xl text-sm font-semibold theme-text-muted hover:bg-slate-500/20 transition">${cancelar}</button>` : ''}
            <button type="submit" class="min-h-[44px] px-5 rounded-xl text-sm font-bold transition ${peligro ? 'bg-rose-600 hover:bg-rose-500 text-white' : 'bg-cyan-500 hover:bg-cyan-400 text-slate-950'}">${aceptar}</button>
          </div>
        </form>`;
      const cerrar = valor => {
        capa.remove();
        document.removeEventListener('keydown', tecla, true);
        if (previo && typeof previo.focus === 'function') previo.focus();
        resolve(valor);
      };
      const tecla = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); cerrar(null); } };
      document.addEventListener('keydown', tecla, true);
      const form = capa.querySelector('form');
      const input = /** @type {HTMLInputElement|null} */ (capa.querySelector('#dialogo-app-campo'));
      form.addEventListener('submit', ev => {
        ev.preventDefault();
        if (!input) return cerrar(true);
        const valor = input.value;
        const error = campo.validar ? campo.validar(valor) : '';
        if (error) {
          const p = capa.querySelector('#dialogo-app-error');
          p.textContent = error;
          p.classList.remove('hidden');
          input.focus();
          return;
        }
        cerrar(valor);
      });
      capa.querySelector('[data-dialogo="no"]')?.addEventListener('click', () => cerrar(null));
      capa.querySelector('[data-dialogo="otra"]')?.addEventListener('click', () => cerrar('otra'));
      capa.addEventListener('click', ev => { if (ev.target === capa) cerrar(null); });
      document.body.appendChild(capa);
      setTimeout(() => (input || capa.querySelector('button[type="submit"]'))?.focus(), 30);
    });
  },

  // Texto (o null si cancela). opciones: { titulo, mensaje, valor, placeholder, aceptar, multilinea, max, tipo: 'password', validar(v) → mensaje de error o '' }
  async pedirTexto(opciones = {}) {
    const { valor = '', placeholder = '', multilinea = false, max, tipo, validar, ...resto } = opciones;
    const r = await this._abrirDialogo({ ...resto, campo: { valor, placeholder, multilinea, max, tipo, validar } });
    return typeof r === 'string' ? r : null;
  },

  // true si acepta. opciones: { titulo, mensaje, aceptar, cancelar, peligro }
  async confirmar(opciones = {}) {
    return (await this._abrirDialogo(typeof opciones === 'string' ? { titulo: opciones } : opciones)) === true;
  },

  // Tres salidas: 'aceptar', 'otra' o null (cancelar). opciones: las de confirmar más { otra, otraPeligro }
  async elegir(opciones = {}) {
    const r = await this._abrirDialogo(opciones);
    return r === true ? 'aceptar' : r === 'otra' ? 'otra' : null;
  },

  // Aviso informativo: un toast, sin bloquear
  avisar(mensaje) {
    if (typeof this.showToast === 'function') this.showToast(String(mensaje));
  }
});
