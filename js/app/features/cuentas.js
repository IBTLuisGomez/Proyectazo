'use strict';
// Cuentas de usuario (M1): crear cuenta, recuperar la contraseña, sesiones por dispositivo y borrar la cuenta.
// El servidor decide si el registro está abierto (NEXUS_REGISTRO). Métodos de NexusHiveBrainApp.

defineAppMethods({
  async _authFetch(ruta, cuerpo, metodo = 'POST') {
    const token = localStorage.getItem('nexus_session_token');
    const res = await fetch(`${this.API_BASE}${ruta}`, {
      method: metodo,
      headers: { 'Content-Type': 'application/json', 'Accept': 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
      body: cuerpo === undefined ? undefined : JSON.stringify(cuerpo)
    });
    let datos = null;
    try { datos = res.status === 204 ? null : await res.json(); } catch (e) {}
    return { ok: res.ok, status: res.status, datos };
  },

  // Pantalla de acceso: muestra «Crear cuenta» y «¿Olvidaste la contraseña?» según el servidor
  async prepararOpcionesDeAcceso() {
    let config = { registro: 'cerrado', recuperar: false };
    try {
      const res = await fetch(`${this.API_BASE}/auth/config`, { headers: { Accept: 'application/json' } });
      if (res.ok) config = await res.json();
    } catch (e) {}
    this._authConfig = config;
    document.getElementById('login-crear-cuenta')?.classList.toggle('hidden', config.registro === 'cerrado');
    document.getElementById('login-olvide')?.classList.toggle('hidden', !config.recuperar);
  },

  // Guarda la sesión que devuelve el servidor (entrar o crear cuenta)
  guardarSesion(session) {
    localStorage.setItem('nexus_session_token', session.token);
    localStorage.setItem('nexus_session_expires', String(session.expiresAt));
    localStorage.setItem('nexus_session_user', session.username);
    localStorage.setItem('nexus_intro_seen_v1', 'true');
    this._sessionExpiredShown = false;
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.userName = session.username;
    this.saveState();
    this.setLoginError('');
    this.hideLogin();
    this.applyUserSession();
    this.checkBackendConnection();
  },

  async crearCuenta() {
    const invitacion = this._authConfig && this._authConfig.registro === 'invitacion'
      ? await this.pedirTexto({ titulo: 'Código de invitación', aceptar: 'Siguiente' }) : '';
    if (invitacion === null) return;
    const username = await this.pedirTexto({ titulo: 'Elige un nombre de usuario', mensaje: 'De 3 a 40 letras, números, «.», «-» o «_».', aceptar: 'Siguiente', max: 40,
      validar: v => (/^[A-Za-z0-9_.-]{3,40}$/.test(v.trim()) ? '' : 'Usa de 3 a 40 letras, números, «.», «-» o «_».') });
    if (username === null) return;
    const email = await this.pedirTexto({ titulo: 'Tu correo', mensaje: 'Sirve para recuperar la contraseña. No lo compartimos.', aceptar: 'Siguiente', max: 254,
      validar: v => (/^[^@\s]+@[^@\s]+\.[^@\s]{2,}$/.test(v.trim()) ? '' : 'Ese correo no parece válido.') });
    if (email === null) return;
    const password = await this.pedirTexto({ titulo: 'Elige una contraseña', mensaje: 'Al menos 10 caracteres.', tipo: 'password', aceptar: 'Siguiente', max: 200,
      validar: v => (v.length >= 10 ? '' : 'Al menos 10 caracteres.') });
    if (password === null) return;
    const repetida = await this.pedirTexto({ titulo: 'Repite la contraseña', tipo: 'password', aceptar: 'Siguiente', max: 200, validar: v => (v === password ? '' : 'No coincide.') });
    if (repetida === null) return;
    const acepta = await this.confirmar({
      titulo: 'Términos y privacidad',
      mensaje: 'Para crear la cuenta tienes que aceptar los Términos de uso (/terminos.html) y el Aviso de privacidad (/privacidad.html). Puedes leerlos desde la pantalla de acceso.',
      aceptar: 'Acepto y crear cuenta', cancelar: 'Ahora no'
    });
    if (!acepta) return;
    const r = await this._authFetch('/auth/register', { username: username.trim(), email: email.trim(), password, acceptTerms: true, invitacion: invitacion || '' });
    if (!r.ok) return this.setLoginError((r.datos && r.datos.error) || 'No se pudo crear la cuenta.');
    this.guardarSesion(r.datos);
    this.showToast(`🎉 Cuenta creada. Bienvenido, ${r.datos.username}.`);
  },

  async olvideContrasena() {
    const email = await this.pedirTexto({ titulo: '¿Olvidaste la contraseña?', mensaje: 'Escribe el correo de tu cuenta y te mandamos un enlace para elegir otra.', aceptar: 'Enviar enlace', max: 254 });
    if (email === null) return;
    const r = await this._authFetch('/auth/recuperar', { email: email.trim() });
    if (!r.ok) return this.setLoginError((r.datos && r.datos.error) || 'No se pudo enviar. Prueba más tarde.');
    const tengoCodigo = await this.confirmar({ titulo: 'Revisa tu correo', mensaje: (r.datos && r.datos.mensaje) || 'Te llegará un enlace.', aceptar: 'Tengo un código', cancelar: 'Cerrar' });
    if (tengoCodigo) {
      const codigo = await this.pedirTexto({ titulo: 'Pega el código del correo', aceptar: 'Siguiente', max: 200 });
      if (codigo) await this.restablecerConToken(codigo.trim());
    }
  },

  async restablecerConToken(token) {
    const password = await this.pedirTexto({ titulo: 'Elige otra contraseña', mensaje: 'Al menos 10 caracteres.', tipo: 'password', aceptar: 'Siguiente', max: 200,
      validar: v => (v.length >= 10 ? '' : 'Al menos 10 caracteres.') });
    if (password === null) return;
    const repetida = await this.pedirTexto({ titulo: 'Repite la contraseña', tipo: 'password', aceptar: 'Cambiar', max: 200, validar: v => (v === password ? '' : 'No coincide.') });
    if (repetida === null) return;
    const r = await this._authFetch('/auth/restablecer', { token, password });
    if (!r.ok) return this.avisar((r.datos && r.datos.error) || 'No se pudo cambiar la contraseña.');
    this.showLogin();
    this.avisar('✓ Contraseña cambiada. Entra con la nueva.');
  },

  // Enlace del correo: …/#restablecer=TOKEN
  revisarEnlaceDeRestablecer() {
    const m = /^#restablecer=([A-Za-z0-9_-]{20,200})$/.exec(window.location.hash || '');
    if (!m) return false;
    history.replaceState(null, '', window.location.pathname); // el token no se queda en la barra ni en el historial
    setTimeout(() => this.restablecerConToken(m[1]), 400);
    return true;
  },

  // Enlace del correo: …/#verificar=TOKEN
  revisarEnlaceDeVerificar() {
    const m = /^#verificar=([A-Za-z0-9_-]{20,200})$/.exec(window.location.hash || '');
    if (!m) return false;
    history.replaceState(null, '', window.location.pathname); // el token no se queda en la barra ni en el historial
    setTimeout(() => this.verificarCorreoConToken(m[1]), 400);
    return true;
  },

  async verificarCorreoConToken(token) {
    const r = await this._authFetch('/auth/verificar', { token });
    this.avisar(r.ok ? '✓ Correo confirmado. Ya puedes recuperar la contraseña con él.' : (r.datos && r.datos.error) || 'No se pudo confirmar el correo.');
    if (r.ok) this.mostrarEstadoCorreo();
  },

  // ---------------- Ajustes → Mi cuenta ----------------
  async mostrarEstadoCorreo() {
    const caja = document.getElementById('settings-correo-estado');
    if (!caja) return;
    const r = await this._authFetch('/auth/me', undefined, 'GET');
    if (!r.ok || !r.datos || !r.datos.email || r.datos.emailVerified) {
      caja.innerHTML = '';
      return;
    }
    caja.innerHTML = html`<p class="flex items-center justify-between gap-2 text-[11px] text-amber-300">
      <span>Correo sin confirmar</span>
      <span class="flex gap-1">
        <button type="button" data-on-click="${accion('reenviarVerificacionCorreo')}" class="min-h-[32px] px-2 rounded-lg hover:bg-amber-500/10 font-semibold">Reenviar</button>
        <button type="button" data-on-click="${accion('pedirCodigoVerificacion')}" class="min-h-[32px] px-2 rounded-lg hover:bg-amber-500/10">Tengo el código</button>
      </span>
    </p>`;
  },

  async reenviarVerificacionCorreo() {
    const r = await this._authFetch('/auth/verificar/reenviar', {});
    this.avisar(r.ok ? (r.datos && r.datos.mensaje) || '✓ Enviado.' : (r.datos && r.datos.error) || 'No se pudo reenviar.');
  },

  async pedirCodigoVerificacion() {
    const codigo = await this.pedirTexto({ titulo: 'Confirmar correo', mensaje: 'Pega el código que te llegó por correo.', aceptar: 'Confirmar', max: 200 });
    if (codigo) await this.verificarCorreoConToken(codigo.trim());
  },

  async cambiarCorreoCuenta() {
    const actual = await this._authFetch('/auth/me', undefined, 'GET');
    const email = await this.pedirTexto({ titulo: 'Correo de la cuenta', mensaje: 'Para recuperar la contraseña.', valor: (actual.datos && actual.datos.email) || '', aceptar: 'Siguiente', max: 254 });
    if (email === null) return;
    const password = await this.pedirTexto({ titulo: 'Tu contraseña', mensaje: 'Para confirmar que eres tú.', tipo: 'password', aceptar: 'Guardar', max: 200 });
    if (password === null) return;
    const r = await this._authFetch('/auth/email', { email: email.trim(), password }, 'PUT');
    this.avisar(r.ok ? (r.datos && r.datos.emailVerified ? '✓ Correo guardado.' : '✓ Correo guardado. Te mandamos un enlace para confirmarlo.') : (r.datos && r.datos.error) || 'No se pudo guardar.');
    if (r.ok) this.mostrarEstadoCorreo();
  },

  async verSesiones() {
    const caja = document.getElementById('settings-sesiones');
    if (!caja) return;
    const r = await this._authFetch('/auth/sesiones', undefined, 'GET');
    if (!r.ok) {
      caja.innerHTML = html`<p class="text-[11px] text-rose-300">No se pudieron cargar las sesiones.</p>`;
      return;
    }
    const dispositivo = d => {
      const t = String(d || '');
      if (/Android/i.test(t)) return /wv\)|HiveBrain/i.test(t) ? '📱 App Android' : '📱 Android';
      if (/iPhone|iPad/i.test(t)) return '📱 iPhone / iPad';
      if (/Windows/i.test(t)) return '💻 Windows';
      if (/Mac OS/i.test(t)) return '💻 Mac';
      if (/Linux/i.test(t)) return '💻 Linux';
      return '❔ Dispositivo';
    };
    const fecha = v => (v ? new Date(v).toLocaleDateString('es-MX', { day: 'numeric', month: 'short', year: 'numeric' }) : '');
    caja.innerHTML = html`<ul class="space-y-1.5">${r.datos.map(s => html`
      <li class="flex items-center justify-between gap-2 text-[11px] p-2 rounded-lg theme-card-subtle border theme-border">
        <span>${dispositivo(s.device)} · desde ${fecha(s.createdAt)}${s.current ? ' · este' : ''}</span>
        ${s.current ? '' : html`<button type="button" data-on-click="${accion('cerrarSesionRemota', s.id)}" class="min-h-[32px] px-2 rounded-lg text-rose-300 hover:bg-rose-500/10">Cerrar</button>`}
      </li>`)}</ul>`;
  },

  async cerrarSesionRemota(id) {
    const r = await this._authFetch(`/auth/sesiones/${encodeURIComponent(id)}`, undefined, 'DELETE');
    this.avisar(r.ok ? '✓ Sesión cerrada en ese dispositivo.' : 'No se pudo cerrar.');
    this.verSesiones();
  },

  async borrarMiCuenta() {
    const seguro = await this.confirmar({
      titulo: '¿Borrar tu cuenta?',
      mensaje: 'Se borran del servidor tu cuenta y todos tus datos: proyectos, pensamientos, listas, módulos y avisos. No se puede deshacer.\nSi quieres conservar algo, descarga antes una copia (Buscar → Copia completa).',
      aceptar: 'Sí, borrar mi cuenta', peligro: true
    });
    if (!seguro) return;
    const password = await this.pedirTexto({ titulo: 'Escribe tu contraseña', mensaje: 'Último paso.', tipo: 'password', aceptar: 'Borrar para siempre', max: 200 });
    if (password === null) return;
    const r = await this._authFetch('/auth/cuenta/borrar', { password });
    if (!r.ok) return this.avisar((r.datos && r.datos.error) || 'No se pudo borrar la cuenta.');
    // También fuera de este equipo: nada de la cuenta se queda en el navegador
    if (this.borrarDatosNexus) this.borrarDatosNexus();
    try {
      ['nexus_session_token', 'nexus_session_expires', 'nexus_session_user', 'nexus_baul_sal', 'nexus_baul_check'].forEach(k => localStorage.removeItem(k));
    } catch (e) {}
    this.state = this.getSeedData();
    this.saveState();
    this.showToast('Tu cuenta y tus datos se borraron.');
    setTimeout(() => window.location.reload(), 1200);
  }
});
