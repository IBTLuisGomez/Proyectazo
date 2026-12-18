'use strict';
// Cuentas de usuario (M1): crear cuenta, recuperar la contraseña, sesiones por dispositivo y borrar la cuenta.
// El servidor decide si el registro está abierto (NEXUS_REGISTRO). Métodos de NexusHiveBrainApp.
//
// Datos de este equipo por cuenta: lo guardado en el navegador (estado, Nexus, Baúl, avisos ofrecidos…) es de
// la cuenta que entró. Si entra otra cuenta en el mismo navegador, lo de la anterior se aparta en IndexedDB
// (`cuenta:<usuario>`) y vuelve cuando esa cuenta entra de nuevo; nunca se mezcla ni se sube a la cuenta nueva.

const CUENTA_LOCAL = {
  DUENO_KEY: 'nexus_datos_de', // «#<id de la cuenta>» (antes, el usuario en minúsculas)
  DUENO_NOMBRE: 'nexus_datos_de_nombre',
  APARTADO: 'cuenta:',
  // Del dispositivo, no de la persona: se quedan al cambiar de cuenta
  DEL_EQUIPO: new Set(['nexus_device_id', 'nexus_theme', 'nexus_lectura', 'nexus_fab_pos', 'nexus_intro_seen_v1', 'nexus_tour_done_v1',
    'nexus_session_token', 'nexus_session_expires', 'nexus_session_user', 'nexus_datos_de', 'nexus_datos_de_nombre']),
  esDeLaCuenta(clave) {
    return /^(nexus|nexushivebrain|proyectazo)/.test(clave) && !this.DEL_EQUIPO.has(clave);
  },
  // Mismas reglas que el servidor (server/auth.py)
  USUARIO_RE: /^[A-Za-z0-9_.-]{3,40}$/,
  CLAVE_MIN: 10
};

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

  // Guarda la sesión que devuelve el servidor (entrar o crear cuenta). false si no se pudo preparar este equipo.
  async guardarSesion(session) {
    localStorage.setItem('nexus_session_token', session.token);
    localStorage.setItem('nexus_session_expires', String(session.expiresAt));
    localStorage.setItem('nexus_session_user', session.username);
    localStorage.setItem('nexus_intro_seen_v1', 'true');
    this._sessionExpiredShown = false;
    if (!(await this.prepararDatosParaCuenta(session.username, session.userId))) {
      this.clearLocalSession();
      localStorage.removeItem('nexus_session_user');
      this.setLoginError('No se entró: este equipo conserva los datos de la otra cuenta.');
      return false;
    }
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.userName = session.username;
    this.saveState();
    this.setLoginError('');
    this.hideLogin();
    this.applyUserSession();
    this.checkBackendConnection();
    return true;
  },

  // ---------------- Datos de este equipo, por cuenta ----------------
  duenoDatosLocales() {
    const marcado = localStorage.getItem(CUENTA_LOCAL.DUENO_KEY);
    if (marcado) return marcado;
    // Versiones anteriores no lo marcaban: el último usuario que entró está en los ajustes
    const previo = String(this.state?.settings?.userName || '').trim().toLowerCase();
    return previo && previo !== 'usuario' ? previo : '';
  },

  tieneDatosLocales() {
    const st = this.state || {};
    const hay = v => Array.isArray(v) && v.length > 0;
    return hay(st.projects) || hay(st.pensadero) || hay(st.inbox) || hay(st.notas)
      || Object.values(st.modulos || {}).some(hay);
  },

  // Los datos del equipo se atan al id de la cuenta: cambiar el nombre de usuario no los aparta, y «Luis» y «luis»
  // (cuentas distintas en bases antiguas) no se mezclan. Sin id (servidor antiguo), el nombre en minúsculas.
  claveCuentaLocal(usuario, id) {
    return id ? `#${id}` : String(usuario || '').trim().toLowerCase();
  },

  // ¿El dueño guardado es esta cuenta? Acepta la marca antigua por nombre y la pasa a id
  esDuenoLocal(dueno, usuario, id) {
    if (!dueno) return false;
    if (dueno === this.claveCuentaLocal(usuario, id)) return true;
    return !dueno.startsWith('#') && dueno === String(usuario || '').trim().toLowerCase();
  },

  marcarDuenoLocal(usuario, id) {
    localStorage.setItem(CUENTA_LOCAL.DUENO_KEY, this.claveCuentaLocal(usuario, id));
    localStorage.setItem(CUENTA_LOCAL.DUENO_NOMBRE, String(usuario || ''));
  },

  // Antes de entrar con `usuario`: aparta lo de otra cuenta y recupera lo de esta si lo había
  async prepararDatosParaCuenta(usuario, id) {
    const nuevo = this.claveCuentaLocal(usuario, id);
    const dueno = this.duenoDatosLocales();
    const mismaCuenta = this.esDuenoLocal(dueno, usuario, id);
    if (dueno && !mismaCuenta) {
      const nombreDueno = localStorage.getItem(CUENTA_LOCAL.DUENO_NOMBRE) || (dueno.startsWith('#') ? 'otra cuenta' : dueno);
      if (this.tieneDatosLocales() || Object.keys(localStorage).some(k => CUENTA_LOCAL.esDeLaCuenta(k) && k !== this.STORAGE_KEY)) {
        const apartado = await this.apartarDatosLocales(dueno);
        if (!apartado) {
          const seguir = await this.confirmar({
            titulo: `Este equipo tiene datos de «${nombreDueno}»`,
            mensaje: 'Este navegador no deja guardarlos aparte. Si sigues, se quitan de este equipo para no mezclarlos con tu cuenta. Lo que ya se sincronizó sigue en la cuenta de esa persona; lo que no, y su Baúl, se pierden.',
            aceptar: 'Quitarlos y entrar', cancelar: 'No entrar', peligro: true
          });
          if (!seguir) return false;
        }
      }
      await this.borrarDatosDeEsteEquipo();
    }
    // Equipo vacío (otra cuenta apartada o borrada antes): vuelve lo que esta cuenta dejó aquí
    if (!mismaCuenta && !this.tieneDatosLocales()) {
      // Lo apartado con la marca antigua (nombre) también vuelve
      if (!(await this.recuperarDatosApartados(nuevo)) && id) await this.recuperarDatosApartados(String(usuario || '').trim().toLowerCase());
    }
    this.marcarDuenoLocal(usuario, id);
    return true;
  },

  async apartarDatosLocales(usuario) {
    if (typeof NexusIDB === 'undefined' || !NexusIDB.available()) return false;
    try {
      const claves = {};
      for (const k of Object.keys(localStorage)) {
        if (CUENTA_LOCAL.esDeLaCuenta(k) && k !== this.STORAGE_KEY) claves[k] = localStorage.getItem(k);
      }
      const estado = JSON.stringify(this.state, (k, v) => this.reemplazoBaul(k, v));
      await NexusIDB.set(CUENTA_LOCAL.APARTADO + usuario, JSON.stringify({ estado, claves, at: new Date().toISOString() }));
      return true;
    } catch (e) {
      return false;
    }
  },

  async recuperarDatosApartados(usuario) {
    if (typeof NexusIDB === 'undefined' || !NexusIDB.available()) return false;
    try {
      const raw = await NexusIDB.get(CUENTA_LOCAL.APARTADO + usuario);
      if (!raw) return false;
      const { estado, claves } = JSON.parse(raw);
      for (const [k, v] of Object.entries(claves || {})) if (CUENTA_LOCAL.esDeLaCuenta(k)) localStorage.setItem(k, v);
      if (estado) {
        this.state = JSON.parse(estado);
        this.normalizeState();
        this.saveState();
        await this.flushIndexedDBWrite();
      }
      await NexusIDB.remove(CUENTA_LOCAL.APARTADO + usuario);
      return true;
    } catch (e) {
      return false;
    }
  },

  // Quita de este navegador todo lo de la cuenta (no toca el servidor ni lo apartado de otras cuentas)
  async borrarDatosDeEsteEquipo() {
    for (const k of Object.keys(localStorage)) {
      if (CUENTA_LOCAL.esDeLaCuenta(k)) localStorage.removeItem(k);
    }
    try { sessionStorage.clear(); } catch (e) {}
    this.baulUnlocked = false;
    if (typeof this.bloquearBaulSeguro === 'function') { try { await this.bloquearBaulSeguro(); } catch (e) {} }
    this.state = this.getSeedData();
    this.normalizeState();
    this.saveState();
    await this.flushIndexedDBWrite();
    localStorage.removeItem(CUENTA_LOCAL.DUENO_KEY);
    localStorage.removeItem(CUENTA_LOCAL.DUENO_NOMBRE);
  },

  // Los avisos con la app cerrada de esta cuenta dejan de llegar a este equipo
  async quitarAvisosDeEsteEquipo() {
    try {
      const reg = navigator.serviceWorker && await navigator.serviceWorker.getRegistration();
      const sub = reg && reg.pushManager && await reg.pushManager.getSubscription();
      if (sub) {
        await this._authFetch('/push/unsubscribe', { endpoint: sub.endpoint });
        await sub.unsubscribe();
      }
    } catch (e) {}
    localStorage.removeItem('nexus_push_enabled');
    // App de Android: fuera los avisos de esta cuenta guardados en el teléfono
    try { if (window.NexusNative && window.NexusNative.reemplazarAvisos) window.NexusNative.reemplazarAvisos('[]'); } catch (e) {}
    this._avisosNativosFirma = undefined;
  },

  async logout() {
    const eleccion = await this.elegir({
      titulo: '¿Cerrar sesión en este equipo?',
      mensaje: 'Tus datos siguen en tu cuenta. Si este equipo lo usa otra persona, bórralos también de aquí: vuelven al entrar de nuevo (el Baúl, solo si se sincronizó).',
      aceptar: 'Cerrar sesión', otra: 'Cerrar y borrar de este equipo', otraPeligro: true, cancelar: 'Cancelar'
    });
    if (!eleccion) return;
    let borrar = eleccion === 'otra';
    const usuario = this.duenoDatosLocales();
    if (localStorage.getItem('nexus_session_token')) {
      // Antes de soltar la sesión: subir lo pendiente y dejar de recibir sus avisos aquí
      this._syncPausaHasta = 0;
      if (this.backendAvailable) { try { await Promise.race([this.syncWithBackend(false), new Promise(r => setTimeout(r, 4000))]); } catch (e) {} }
      const pendientes = borrar && typeof this.cambiosSinSubir === 'function' ? this.cambiosSinSubir() : 0;
      if (pendientes > 0) {
        // Borrar ahora perdería lo que no llegó al servidor: se dice y se ofrece no borrar
        const decision = await this.elegir({
          titulo: pendientes === 1 ? 'Hay 1 cambio sin subir' : `Hay ${pendientes} cambios sin subir`,
          mensaje: 'No llegaron a tu cuenta (sin conexión o la red va lenta). Si borras los datos de este equipo, se pierden.',
          aceptar: 'Cerrar sin borrar', otra: 'Borrar igualmente', otraPeligro: true, cancelar: 'No cerrar sesión'
        });
        if (!decision) return;
        borrar = decision === 'otra';
      }
      await this.quitarAvisosDeEsteEquipo();
      try { await this._authFetch('/auth/logout', {}); } catch (e) {}
    }
    if (this.borrarDatosNexus) this.borrarDatosNexus(); // el chat abierto no debe verlo quien entre después
    if (typeof this.pararFocoAlCerrarSesion === 'function') this.pararFocoAlCerrarSesion();
    this.clearLocalSession();
    localStorage.removeItem('nexus_session_user');
    this.baulUnlocked = false;
    if (typeof this.bloquearBaulSeguro === 'function') { try { await this.bloquearBaulSeguro(); } catch (e) {} }
    if (borrar) {
      await this.borrarDatosDeEsteEquipo();
      if (usuario && typeof NexusIDB !== 'undefined' && NexusIDB.available()) { try { await NexusIDB.remove(CUENTA_LOCAL.APARTADO + usuario); } catch (e) {} }
      this.render();
    }
    this.closeModal('modal-settings');
    this.showLogin();
    if (borrar) this.avisar('Sesión cerrada. Este equipo quedó sin tus datos.');
  },

  // La sesión se alarga sola en el servidor si se usa; aquí se apunta la nueva fecha y el rol
  async refrescarSesion() {
    if (!localStorage.getItem('nexus_session_token')) return;
    try {
      const r = await this._authFetch('/auth/me', undefined, 'GET');
      if (!r.ok || !r.datos) return;
      if (r.datos.expiresAt) localStorage.setItem('nexus_session_expires', String(r.datos.expiresAt));
      this._rolCuenta = r.datos.role || 'user';
      // Equipos con la marca antigua (nombre en minúsculas): pasan a la del id de la cuenta
      const dueno = this.duenoDatosLocales();
      if (r.datos.id && dueno && !dueno.startsWith('#') && this.esDuenoLocal(dueno, r.datos.username, r.datos.id)) this.marcarDuenoLocal(r.datos.username, r.datos.id);
      document.documentElement.dataset.rol = this._rolCuenta;
      // El Gmail de los avisos es la cuenta del servidor: solo la configura el dueño
      document.getElementById('settings-gmail-card')?.classList.toggle('hidden', this._rolCuenta !== 'owner');
      if (this.currentView === 'mas' && this._rolCuenta === 'owner') this.render();
    } catch (e) {}
  },

  esDuenoServidor() {
    return this._rolCuenta === 'owner';
  },

  // ---------------- Usuario y contraseña (en cualquier dispositivo) ----------------
  async saveLoginCredentialsFromSettings(e) {
    if (e && typeof e.preventDefault === 'function') e.preventDefault();
    const userEl = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-auth-user'));
    const newPassEl = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-auth-new-pass'));
    const currentPassEl = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-auth-current-pass'));
    const newUser = (userEl && userEl.value.trim()) || '';
    const newPass = (newPassEl && newPassEl.value) || '';
    const currentPass = (currentPassEl && currentPassEl.value) || '';

    if (!CUENTA_LOCAL.USUARIO_RE.test(newUser)) {
      this.showToast('El usuario debe tener de 3 a 40 letras, números, «.», «-» o «_».');
      if (userEl) userEl.focus();
      return;
    }
    if (newPass && newPass.length < CUENTA_LOCAL.CLAVE_MIN) {
      this.showToast(`La nueva contraseña debe tener al menos ${CUENTA_LOCAL.CLAVE_MIN} caracteres.`);
      if (newPassEl) newPassEl.focus();
      return;
    }
    if (!currentPass) {
      this.showToast('Escribe tu contraseña actual para confirmar el cambio.');
      if (currentPassEl) currentPassEl.focus();
      return;
    }
    const r = await this._authFetch('/auth/credentials', { currentPassword: currentPass, newUsername: newUser, newPassword: newPass || null })
      .catch(() => null);
    if (!r) return this.showToast('⚠️ Sin conexión con el servidor. Inténtalo de nuevo.');
    if (!r.ok) return this.showToast(`⚠️ ${(r.datos && r.datos.error) || 'No se pudieron guardar los cambios.'}`);
    localStorage.setItem('nexus_session_token', r.datos.token);
    localStorage.setItem('nexus_session_expires', String(r.datos.expiresAt));
    localStorage.setItem('nexus_session_user', r.datos.username);
    this.marcarDuenoLocal(r.datos.username, r.datos.userId);
    if (this.state.settings) this.state.settings.userName = r.datos.username;
    this.saveState();
    this.applyUserSession();
    if (newPassEl) newPassEl.value = '';
    if (currentPassEl) currentPassEl.value = '';
    this.showToast('✓ Guardado. Las demás sesiones se cerraron.');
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
    if (!(await this.guardarSesion(r.datos))) return;
    this.showToast(`🎉 Cuenta creada. Te damos la bienvenida, ${r.datos.username}.`);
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
    caja.innerHTML = html`<p class="flex flex-wrap items-center justify-between gap-2 text-sm text-amber-300">
      <span>Correo sin confirmar</span>
      <span class="flex gap-1">
        <button type="button" data-on-click="${accion('reenviarVerificacionCorreo')}" class="min-h-[44px] px-3 rounded-xl hover:bg-amber-500/10 font-semibold">Reenviar</button>
        <button type="button" data-on-click="${accion('pedirCodigoVerificacion')}" class="min-h-[44px] px-3 rounded-xl hover:bg-amber-500/10">Tengo el código</button>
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
    const otras = r.datos.filter(s => !s.current).length;
    caja.innerHTML = html`<ul class="space-y-1.5">${r.datos.map(s => html`
      <li class="flex items-center justify-between gap-2 text-sm p-3 rounded-xl theme-card-subtle border theme-border">
        <span class="min-w-0"><span class="block font-semibold">${this.nombreDispositivo(s.device)}${s.current ? ' · este equipo' : ''}</span>
          <span class="block text-xs theme-text-muted">${s.current ? 'En uso ahora' : `Último uso: ${this.haceCuanto(s.lastUsedAt || s.createdAt)}`}</span></span>
        ${s.current ? '' : html`<button type="button" data-on-click="${accion('cerrarSesionRemota', s.id)}" class="min-h-[44px] px-3 rounded-xl text-rose-300 hover:bg-rose-500/10 shrink-0">Cerrar</button>`}
      </li>`)}</ul>
      ${otras > 1 ? html`<button type="button" data-on-click="${accion('cerrarOtrasSesiones')}" class="mt-2 w-full min-h-[44px] rounded-xl border theme-border text-sm font-semibold text-rose-300 hover:bg-rose-500/10">Cerrar las ${otras} sesiones de otros equipos</button>` : ''}`;
  },

  // «Android · Chrome», «App Android», «Windows · Edge»… a partir del user agent
  nombreDispositivo(ua) {
    const t = String(ua || '');
    if (/HiveBrain|; wv\)/i.test(t)) return '📱 App Android';
    const sistema = /Android/i.test(t) ? 'Android' : /iPhone|iPad/i.test(t) ? 'iPhone / iPad' : /Windows/i.test(t) ? 'Windows'
      : /Mac OS/i.test(t) ? 'Mac' : /Linux/i.test(t) ? 'Linux' : '';
    const navegador = /Edg\//.test(t) ? 'Edge' : /OPR\//.test(t) ? 'Opera' : /Firefox\//.test(t) ? 'Firefox'
      : /Chrome\//.test(t) ? 'Chrome' : /Safari\//.test(t) ? 'Safari' : /Electron\//.test(t) ? 'App de escritorio' : '';
    const icono = /Android|iPhone|iPad/i.test(t) ? '📱' : sistema ? '💻' : '❔';
    return `${icono} ${[sistema, navegador].filter(Boolean).join(' · ') || 'Dispositivo'}`;
  },

  haceCuanto(valor) {
    const ms = Date.now() - new Date(valor).getTime();
    if (!Number.isFinite(ms)) return '';
    const min = Math.round(ms / 60000);
    if (min < 60) return 'hace menos de una hora';
    const h = Math.round(min / 60);
    if (h < 24) return `hace ${h} h`;
    const d = Math.round(h / 24);
    return d === 1 ? 'ayer' : `hace ${d} días`;
  },

  async cerrarOtrasSesiones() {
    if (!(await this.confirmar({ titulo: '¿Cerrar las sesiones de otros equipos?', mensaje: 'Tendrás que volver a entrar en ellos. Este equipo sigue dentro.', aceptar: 'Cerrarlas' }))) return;
    const r = await this._authFetch('/auth/sesiones/cerrar-otras', {});
    this.avisar(r.ok ? '✓ Solo queda abierta la sesión de este equipo.' : 'No se pudieron cerrar.');
    this.verSesiones();
  },

  async cerrarSesionRemota(id) {
    const r = await this._authFetch(`/auth/sesiones/${encodeURIComponent(id)}`, undefined, 'DELETE');
    this.avisar(r.ok ? '✓ Sesión cerrada en ese dispositivo.' : 'No se pudo cerrar.');
    this.verSesiones();
  },

  async borrarMiCuenta() {
    const seguro = await this.confirmar({
      titulo: '¿Borrar tu cuenta?',
      mensaje: 'Se borran del servidor tu cuenta y todos tus datos: proyectos, pensamientos, listas, módulos y avisos. No se puede deshacer.\nSi quieres conservar algo, descarga antes una copia (Ajustes → Llevarte tus datos → Copia completa).',
      aceptar: 'Sí, borrar mi cuenta', peligro: true
    });
    if (!seguro) return;
    const password = await this.pedirTexto({ titulo: 'Escribe tu contraseña', mensaje: 'Último paso.', tipo: 'password', aceptar: 'Borrar para siempre', max: 200 });
    if (password === null) return;
    const r = await this._authFetch('/auth/cuenta/borrar', { password });
    if (!r.ok) return this.avisar((r.datos && r.datos.error) || 'No se pudo borrar la cuenta.');
    // También fuera de este equipo: nada de la cuenta se queda en el navegador
    this.clearLocalSession();
    localStorage.removeItem('nexus_session_user');
    await this.borrarDatosDeEsteEquipo();
    this.showToast('Tu cuenta y tus datos se borraron.');
    setTimeout(() => window.location.reload(), 1200);
  }
});

// ---------------- Ajustes → Servidor (solo el dueño) ----------------
// Cuentas e invitaciones. El dueño nunca ve el contenido de otra cuenta: solo usuario, correo y actividad.
defineAppMethods({
  renderServidorAjustes() {
    if (!this.esDuenoServidor()) return '';
    return String(html`<button type="button" data-on-click="${accion('abrirServidor')}" class="w-full min-h-[48px] p-4 rounded-3xl theme-card border theme-border text-left">
      <span class="block text-sm font-semibold">🖥️ Servidor: cuentas e invitaciones</span>
      <span class="block text-xs theme-text-muted mt-1">Solo lo ves tú, como dueño. No muestra el contenido de otras cuentas.</span>
    </button>`);
  },

  async abrirServidor() {
    const [c, i] = await Promise.all([this._authFetch('/admin/cuentas', undefined, 'GET'), this._authFetch('/admin/invitaciones', undefined, 'GET')]);
    if (!c.ok) return this.avisar((c.datos && c.datos.error) || 'No se pudo abrir la administración del servidor.');
    const { cuentas = [], registro = 'cerrado' } = c.datos || {};
    const pendientes = (i.ok && Array.isArray(i.datos) ? i.datos : []).filter(x => !x.usedAt && !x.expired);
    const modo = {
      cerrado: 'Cerrado: nadie puede crear cuenta desde la pantalla de acceso.',
      abierto: 'Abierto: cualquiera que llegue a la app puede crear cuenta.',
      invitacion: 'Con invitación: hace falta un código de un solo uso que creas aquí.'
    }[registro] || registro;
    const fila = u => html`
      <li class="p-3 rounded-xl theme-card-subtle border theme-border text-sm space-y-2">
        <div class="flex items-start justify-between gap-2">
          <span class="min-w-0"><span class="block font-semibold truncate">${u.username}${u.role === 'owner' ? ' · dueño' : ''}${u.disabled ? ' · desactivada' : ''}</span>
            <span class="block text-xs theme-text-muted truncate">${u.email ? `${u.email}${u.emailVerified ? '' : ' (sin confirmar)'}` : 'Sin correo'}
              · ${u.lastActiveAt ? `último uso ${this.haceCuanto(u.lastActiveAt)}` : 'sin sesiones'}</span></span>
        </div>
        ${u.role === 'owner' ? '' : html`<div class="flex flex-wrap gap-2">
          <button type="button" data-on-click="${accion('servidorCodigoClave', u.id, u.username)}" class="min-h-[44px] px-3 rounded-xl border theme-border text-xs font-semibold">🔑 Código para nueva contraseña</button>
          <button type="button" data-on-click="${accion('servidorDesactivar', u.id, u.username, !u.disabled)}" class="min-h-[44px] px-3 rounded-xl text-xs font-semibold ${u.disabled ? 'text-emerald-300 hover:bg-emerald-500/10' : 'text-rose-300 hover:bg-rose-500/10'}">${u.disabled ? 'Reactivar' : 'Desactivar'}</button>
        </div>`}
      </li>`;
    this.abrirHoja('servidor', html`
      <div class="px-5 pt-5"><h2 class="font-display font-bold text-lg">🖥️ Servidor</h2>
        <p class="text-xs theme-text-muted mt-1">${modo} Se cambia con NEXUS_REGISTRO en el archivo .env.</p></div>
      <div class="flex-1 overflow-y-auto px-5 py-3 space-y-4">
        <section class="space-y-2">
          <div class="flex items-center justify-between gap-2"><h3 class="font-semibold text-sm">Invitaciones</h3>
            <button type="button" data-on-click="${accion('servidorInvitar')}" class="min-h-[44px] px-4 rounded-xl bg-cyan-500 text-slate-950 text-xs font-bold">＋ Crear invitación</button></div>
          ${registro === 'invitacion' ? '' : html`<p class="text-[11px] text-amber-300">Los códigos solo sirven con NEXUS_REGISTRO=invitacion.</p>`}
          ${pendientes.length ? html`<ul class="space-y-1.5">${pendientes.map(x => html`
            <li class="flex items-center justify-between gap-2 text-xs p-2 rounded-xl theme-card-subtle border theme-border">
              <span>Sin usar · caduca ${new Date(x.expiresAt).toLocaleDateString()}</span>
              <button type="button" data-on-click="${accion('servidorAnularInvitacion', x.id)}" class="min-h-[44px] px-3 rounded-xl text-rose-300 hover:bg-rose-500/10">Anular</button></li>`)}</ul>`
            : html`<p class="text-xs theme-text-muted">No hay invitaciones pendientes.</p>`}
        </section>
        <section class="space-y-2"><h3 class="font-semibold text-sm">Cuentas (${cuentas.length})</h3>
          <ul class="space-y-2">${cuentas.map(fila)}</ul></section>
      </div>
      <div class="px-5 pb-5 flex justify-end"><button type="button" data-on-click="${accion('cerrarHoja', 'servidor')}" class="min-h-[44px] px-5 text-sm">Cerrar</button></div>`, 'Servidor');
  },

  // Los códigos se muestran una sola vez: se copian solos para no tener que seleccionarlos
  async copiarCodigo(codigo) {
    try {
      await navigator.clipboard.writeText(codigo);
      return true;
    } catch (e) {
      return false;
    }
  },

  async servidorInvitar() {
    const r = await this._authFetch('/admin/invitaciones', {});
    if (!r.ok) return this.avisar((r.datos && r.datos.error) || 'No se pudo crear la invitación.');
    const copiado = await this.copiarCodigo(r.datos.code);
    await this.pedirTexto({ titulo: 'Invitación creada', mensaje: `Pásale este código a la persona. Sirve una vez y caduca el ${new Date(r.datos.expiresAt).toLocaleDateString()}. No se vuelve a mostrar.${copiado ? ' Ya está copiado.' : ''}`, valor: r.datos.code, aceptar: 'Listo' });
    this.abrirServidor();
  },

  async servidorAnularInvitacion(id) {
    const r = await this._authFetch(`/admin/invitaciones/${encodeURIComponent(id)}`, undefined, 'DELETE');
    this.avisar(r.ok ? 'Invitación anulada.' : 'No se pudo anular.');
    this.abrirServidor();
  },

  async servidorCodigoClave(id, usuario) {
    if (!(await this.confirmar({ titulo: `¿Código para «${usuario}»?`, mensaje: 'Sirve para que elija una contraseña nueva desde «¿Olvidaste la contraseña?» → «Tengo un código». Sus sesiones se cerrarán al usarlo.\nCon este código se podría entrar en su cuenta, así que le llega un aviso por correo y al móvil. Su Baúl sigue cifrado con su frase.', aceptar: 'Crear código' }))) return;
    const r = await this._authFetch(`/admin/cuentas/${encodeURIComponent(id)}/restablecer`, {});
    if (!r.ok) return this.avisar((r.datos && r.datos.error) || 'No se pudo crear el código.');
    const copiado = await this.copiarCodigo(r.datos.code);
    await this.pedirTexto({ titulo: `Código para ${r.datos.username}`, mensaje: `Dáselo en persona o por un canal de confianza. Sirve una vez durante ${r.datos.hours} h.${copiado ? ' Ya está copiado.' : ''}`, valor: r.datos.code, aceptar: 'Listo' });
  },

  async servidorDesactivar(id, usuario, desactivar) {
    if (desactivar && !(await this.confirmar({ titulo: `¿Desactivar «${usuario}»?`, mensaje: 'No podrá entrar y se cierran sus sesiones. Sus datos no se borran; puedes reactivarla cuando quieras.', aceptar: 'Desactivar', peligro: true }))) return;
    const r = await this._authFetch(`/admin/cuentas/${encodeURIComponent(id)}/desactivar`, { disabled: !!desactivar });
    this.avisar(r.ok ? (desactivar ? 'Cuenta desactivada.' : 'Cuenta reactivada.') : (r.datos && r.datos.error) || 'No se pudo cambiar.');
    this.abrirServidor();
  }
});
