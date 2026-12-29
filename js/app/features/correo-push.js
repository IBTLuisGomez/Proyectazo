'use strict';
// Recordatorios: Gmail (microservicio Nexus) y Web Push con la app cerrada.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // INTEGRACIÓN GOOGLE MAIL (GMAIL SMTP & RECORDATORIOS)
  // ==========================================
  // Todo va por el servidor único: ya no se prueba el antiguo puerto 8081 por HTTP
  fetchNexus(endpoint, options = {}) {
    const cleanEndpoint = endpoint.startsWith('/') ? endpoint : `/${endpoint}`;
    return fetch(`${this.NEXUS_API_BASE}${cleanEndpoint}`, options);
  },

  // El correo sale de la cuenta de Gmail del servidor: solo el dueño lo usa. La tarjeta de Ajustes
  // la muestra refrescarSesion (cuentas.js) según el rol; aquí solo el campo de correo del modal.
  mostrarCorreo(disponible) {
    this.correoDisponible = !!disponible;
    document.getElementById('schedule-email-correo')?.classList.toggle('hidden', !(disponible && this.googleMailStatus?.configured));
  },

  async initGoogleMailStatus() {
    const badge = document.getElementById('google-mail-status-badge');
    const userInp = document.getElementById('setting-gmail-user');
    const recipInp = document.getElementById('setting-gmail-recipient');

    try {
      const res = await this.fetchNexus('/mail/status', { method: 'GET' });
      if (res.status === 403 || res.status === 401) {
        this.mostrarCorreo(false);
        return;
      }
      if (res.ok) {
        const data = await res.json();
        this.googleMailStatus = data;
        if (badge) {
          if (data.configured) {
            badge.textContent = `🟢 Conectado (${data.gmail_user_masked})`;
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-300 border border-emerald-500/40';
          } else {
            badge.textContent = '⚪ Sin Configurar';
            badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-800 text-slate-400 border border-slate-700';
          }
        }
        if (userInp && !userInp.value && data.gmail_user) userInp.value = data.gmail_user;
        if (recipInp && !recipInp.value && data.default_recipient) recipInp.value = data.default_recipient;
        this.mostrarCorreo(true);
        return;
      }
    } catch (e) {
      console.warn('No se pudo verificar estado de Google Mail:', e);
    }
    this.mostrarCorreo(false);

    if (badge) {
      badge.textContent = '⚪ Desconectado';
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-slate-800 text-slate-400 border border-slate-700';
    }
  },

  async saveGoogleMailConfig() {
    const userInp = document.getElementById('setting-gmail-user');
    const pwdInp = document.getElementById('setting-gmail-app-password');
    const recipInp = document.getElementById('setting-gmail-recipient');
    const fb = document.getElementById('google-mail-feedback');

    const user = userInp ? userInp.value.trim() : '';
    const pwd = pwdInp ? pwdInp.value.trim().replace(/\s+/g, '') : '';
    const recip = recipInp ? recipInp.value.trim() : '';

    if (!user || !pwd) {
      if (fb) {
        fb.textContent = '❌ El correo Gmail y la Contraseña de Aplicación de 16 caracteres son obligatorios.';
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
      return;
    }

    if (fb) {
      fb.textContent = '⏳ Guardando credenciales en Nexus...';
      fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 block';
    }

    try {
      const res = await this.fetchNexus('/mail/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          gmail_user: user,
          gmail_app_password: pwd,
          default_recipient: recip || user
        })
      });

      if (res.ok) {
        const data = await res.json();
        this.googleMailStatus = data;
        if (fb) {
          fb.textContent = '✓ Credenciales guardadas exitosamente en Nexus.';
          fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 block';
        }
        this.initGoogleMailStatus();
        this.showToast('📬 Configuración de Google Mail guardada con éxito.');
      } else {
        throw new Error(`HTTP ${res.status}`);
      }
    } catch (err) {
      if (fb) {
        fb.textContent = `❌ Error guardando configuración: ${err.message}`;
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
    }
  },

  async testGoogleMailConnection() {
    const userInp = document.getElementById('setting-gmail-user');
    const pwdInp = document.getElementById('setting-gmail-app-password');
    const recipInp = document.getElementById('setting-gmail-recipient');
    const fb = document.getElementById('google-mail-feedback');

    const user = userInp ? userInp.value.trim() : '';
    const pwd = pwdInp ? pwdInp.value.trim().replace(/\s+/g, '') : '';
    const recip = recipInp ? recipInp.value.trim() : '';

    if (!user || !pwd) {
      if (fb) {
        fb.textContent = '❌ Ingresa tu correo Gmail y contraseña de aplicación de 16 caracteres para probar la conexión.';
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
      return;
    }

    if (fb) {
      fb.textContent = '⏳ Probando conexión con Google Mail (smtp.gmail.com)...';
      fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 block';
    }

    let data = null;
    try {
      const res = await this.fetchNexus('/mail/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          user: user,
          app_password: pwd,
          to_email: recip || user
        })
      });
      data = await res.json();
    } catch (netErr) {
      if (fb) {
        fb.textContent = `❌ Error de red con microservicio Nexus: ${netErr.message}`;
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
      return;
    }

    if (data && data.success) {
      if (fb) {
        fb.textContent = `🟢 ${data.message}`;
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-emerald-500/15 text-emerald-300 border border-emerald-500/30 block';
      }
      this.initGoogleMailStatus();
      this.showToast('✨ Conexión con Google Mail exitosa. Correo de prueba enviado.');
    } else {
      if (fb) {
        fb.textContent = `❌ ${data?.error || 'No se pudo conectar a Google Mail'}`;
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
    }
  },

  openScheduleEmailModal(taskId, taskTitle = '', projectId = null) {
    let cleanTitle = taskTitle;
    if (!cleanTitle) {
      const item = this.getPensaderoItem(taskId);
      if (item) cleanTitle = item.content;
      else {
        const p = projectId ? this.state.projects.find(x => x.id === projectId) : null;
        const t = p?.tasks?.find(x => x.id === taskId);
        if (t) cleanTitle = t.title;
      }
    }
    if (!cleanTitle) cleanTitle = 'Tarea Pendiente';

    const titleEl = document.getElementById('schedule-email-task-title');
    const idEl = document.getElementById('schedule-email-task-id');
    const projEl = document.getElementById('schedule-email-project-id');
    const dtEl = document.getElementById('schedule-email-dt');
    const recipEl = document.getElementById('schedule-email-recipient');
    const fb = document.getElementById('schedule-email-feedback');

    // El título llega en claro (antes se decodificaba y «Pagar 100% luz» rompía el modal)
    if (titleEl) titleEl.textContent = cleanTitle;
    if (idEl) idEl.value = taskId;
    if (projEl) projEl.value = projectId || '';
    if (fb) {
      fb.textContent = '';
      fb.classList.add('hidden');
    }

    const d = new Date(Date.now() + 60 * 60 * 1000);
    d.setMinutes(Math.ceil(d.getMinutes() / 5) * 5, 0, 0);
    const pad = n => String(n).padStart(2, '0');
    const iso = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    if (dtEl) dtEl.value = iso;

    // El correo es un extra: vacío por defecto y solo para el dueño con Gmail configurado
    if (recipEl) recipEl.value = '';
    this.mostrarCorreo(this.correoDisponible);
    this.actualizarResumenAviso();

    this.openModal('modal-schedule-email');
  },

  setScheduleEmailPreset(preset) {
    const dtEl = document.getElementById('schedule-email-dt');
    if (!dtEl) return;
    const now = new Date();
    const pad = n => String(n).padStart(2, '0');

    if (typeof preset === 'number') {
      const d = new Date(now.getTime() + preset * 60 * 1000);
      dtEl.value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } else if (preset === 'tonight') {
      const d = new Date();
      d.setHours(20, 0, 0, 0);
      if (d <= now) d.setDate(d.getDate() + 1);
      dtEl.value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    } else if (preset === 'tomorrow_9am') {
      const d = new Date();
      d.setDate(d.getDate() + 1);
      d.setHours(9, 0, 0, 0);
      dtEl.value = `${d.getFullYear()}-${pad(d.getMonth()+1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
    }
    this.actualizarResumenAviso();
  },

  // «Mañana jueves a las 9:00»: la hora elegida en palabras, no en formato de máquina
  textoCuandoAviso(ms) {
    const d = new Date(ms);
    if (isNaN(d)) return '';
    const hoy = new Date();
    const dias = Math.round((new Date(d).setHours(0, 0, 0, 0) - new Date(hoy).setHours(0, 0, 0, 0)) / 86400000);
    const hora = d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
    if (dias === 0) return `hoy a las ${hora}`;
    if (dias === 1) return `mañana ${d.toLocaleDateString('es-ES', { weekday: 'long' })} a las ${hora}`;
    return `${d.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' })} a las ${hora}`;
  },

  actualizarResumenAviso() {
    const dtEl = document.getElementById('schedule-email-dt');
    const out = document.getElementById('schedule-email-resumen');
    if (!out) return;
    const ms = dtEl && dtEl.value ? new Date(dtEl.value).getTime() : NaN;
    out.textContent = isNaN(ms) ? '' : `🔔 Te aviso ${this.textoCuandoAviso(ms)}.`;
  },

  // --- WEB PUSH: AVISOS CON LA APP CERRADA ---
  urlBase64ToUint8Array(base64) {
    const padded = (base64 + '='.repeat((4 - base64.length % 4) % 4)).replace(/-/g, '+').replace(/_/g, '/');
    const raw = atob(padded);
    return Uint8Array.from(raw, c => c.charCodeAt(0));
  },

  setPushStatus(text) {
    const el = document.getElementById('push-status');
    if (el) el.textContent = text;
  },

  marcarBotonPush(activo) {
    const btn = document.getElementById('push-enable-btn');
    if (btn) btn.textContent = activo ? '✓ Avisos activados en este dispositivo' : '📲 Avisarme en este dispositivo';
  },

  // Al arrancar: el botón dice la verdad sobre este dispositivo
  async revisarEstadoPush() {
    this.pintarSilencio();
    // App de Android: los avisos los da el propio teléfono (js/app/features/avisos-nativos.js)
    if (this.pintarEstadoAvisosNativos && this.pintarEstadoAvisosNativos()) {
      this.programarAvisosNativos(true);
      return;
    }
    try {
      const registration = 'serviceWorker' in navigator ? await navigator.serviceWorker.getRegistration() : null;
      const subscription = registration && registration.pushManager ? await registration.pushManager.getSubscription() : null;
      this.marcarBotonPush(!!subscription && localStorage.getItem('nexus_push_enabled') === 'true');
    } catch (e) { /* sin service worker: el botón queda como «Avisarme» */ }
  },

  // ---------------- Silencio nocturno ----------------
  // Un documento de la cuenta (colección «avisos»): vale para todos los dispositivos. Apagado mientras no se elija.
  ajustesAvisos() {
    const d = this.modVivos('avisos').find(x => x.id === 'ajustes') || {};
    const hora = (v, defecto) => (/^([01]\d|2[0-3]):[0-5]\d$/.test(String(v || '')) ? v : defecto);
    return { silencio: d.silencio === true, desde: hora(d.desde, '22:00'), hasta: hora(d.hasta, '08:00'), tz: d.tz || null };
  },

  setSilencio(clave, valor) {
    const a = this.ajustesAvisos();
    if (clave === 'silencio') a.silencio = valor === true || valor === 'true';
    else if ((clave === 'desde' || clave === 'hasta') && /^\d{2}:\d{2}$/.test(String(valor || ''))) a[clave] = valor;
    // El servidor necesita saber qué hora es para la persona
    a.tz = Intl.DateTimeFormat().resolvedOptions().timeZone || a.tz;
    this.modGuardar('avisos', { id: 'ajustes', ...a });
    this.pintarSilencio();
    if (this.backendAvailable) this.syncWithBackend(false);
  },

  pintarSilencio() {
    const casilla = document.getElementById('silencio-on');
    if (!casilla) return;
    const a = this.ajustesAvisos();
    casilla.checked = a.silencio;
    document.getElementById('silencio-horas')?.classList.toggle('hidden', !a.silencio);
    for (const k of ['desde', 'hasta']) {
      const el = document.getElementById(`silencio-${k}`);
      if (el && document.activeElement !== el) el.value = a[k];
    }
  },

  // Lista «Próximos avisos» en Ajustes: qué va a sonar y quitarlo con un toque
  async cargarProximosAvisos() {
    const ul = document.getElementById('push-proximos');
    if (!ul) return;
    ul.textContent = 'Cargando…';
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders`, { headers: { 'Accept': 'application/json' } });
      if (!res.ok) throw new Error(String(res.status));
      const avisos = await res.json();
      // Los de hábitos y agenda se recalculan solos: aquí solo los que pusiste a mano o con fecha
      const propios = avisos.filter(a => !/^(habito|evento|persona|foco):/.test(a.taskId || ''));
      if (!propios.length) {
        ul.innerHTML = '<li class="theme-text-muted">No tienes avisos programados.</li>';
        return;
      }
      ul.innerHTML = propios.map(a => `
        <li data-aviso-id="${Number(a.id)}" class="flex items-center justify-between gap-2">
          <span class="min-w-0"><span class="block truncate">${this.escapeHtml(a.title)}</span>
            <span class="text-[11px] theme-text-muted">${this.escapeHtml(this.textoCuandoAviso(a.sendAt))}</span></span>
          <button type="button" data-on-click='["quitarAviso", ${Number(a.id)}]' class="min-h-[32px] px-2 rounded-lg text-rose-300 hover:bg-rose-500/10" aria-label="Quitar el aviso">Quitar</button>
        </li>`).join('');
    } catch (e) {
      ul.innerHTML = '<li class="theme-text-muted">No pude cargar los avisos. Inténtalo con conexión.</li>';
    }
  },

  // Por la cola de borrados: sin red se quita igual y el servidor se entera al sincronizar
  quitarAviso(id) {
    this.deleteOnServer('aviso', Number(id));
    this.showToast('Aviso quitado.');
    document.querySelector(`#push-proximos [data-aviso-id="${Number(id)}"]`)?.remove();
    const ul = document.getElementById('push-proximos');
    if (ul && !ul.children.length) ul.innerHTML = '<li class="theme-text-muted">No tienes avisos programados.</li>';
  },

  async enableBackgroundPush() {
    if (this.avisosNativosDisponibles && this.avisosNativosDisponibles()) {
      const estado = this.estadoAvisosNativos();
      if (estado && !estado.permiso) this.pedirPermisoAvisosNativos();
      else if (estado && !estado.exactas) this.abrirAjustesAlarmasNativas();
      this.pintarEstadoAvisosNativos();
      return;
    }
    if (!('serviceWorker' in navigator) || !('PushManager' in window)) {
      this.setPushStatus('Este navegador no puede avisar con la app cerrada. Prueba instalando la app.');
      return;
    }
    if (!window.isSecureContext) {
      this.setPushStatus('Los avisos con la app cerrada necesitan una conexión segura (https).');
      return;
    }
    try {
      const permission = await Notification.requestPermission();
      if (permission !== 'granted') {
        this.setPushStatus('No diste permiso para avisos. Puedes darlo desde el candado de la barra de direcciones.');
        return;
      }
      const keyRes = await fetch(`${this.API_BASE}/push/public-key`, { headers: { 'Accept': 'application/json' } });
      if (!keyRes.ok) {
        this.setPushStatus('El servidor no tiene los avisos con la app cerrada disponibles.');
        return;
      }
      const { publicKey } = await keyRes.json();
      const registration = await navigator.serviceWorker.ready;
      let subscription = await registration.pushManager.getSubscription();
      if (!subscription) {
        subscription = await registration.pushManager.subscribe({
          userVisibleOnly: true,
          applicationServerKey: this.urlBase64ToUint8Array(publicKey)
        });
      }
      const res = await fetch(`${this.API_BASE}/push/subscribe`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(subscription.toJSON())
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.setPushStatus('No pude activar los avisos en este dispositivo. Inténtalo de nuevo en un rato.');
        return;
      }
      localStorage.setItem('nexus_push_enabled', 'true');
      this.marcarBotonPush(true);
      this.setPushStatus(data.devices > 1 ? `Te avisaré en ${data.devices} dispositivos.` : 'Te avisaré en este dispositivo.');
      this.showToast('📲 Listo: te aviso aunque la app esté cerrada.');
    } catch (err) {
      console.warn('enableBackgroundPush', err);
      this.setPushStatus('No pude activar los avisos en este dispositivo. Inténtalo de nuevo en un rato.');
    }
  },

  async testBackgroundPush() {
    if (this.avisosNativosDisponibles && this.avisosNativosDisponibles()) {
      const estado = this.estadoAvisosNativos();
      if (estado && !estado.permiso) { this.pedirPermisoAvisosNativos(); return; }
      try { window.NexusNative.probarAviso(); } catch (e) {}
      this.setPushStatus('Aviso de prueba enviado a este teléfono.');
      return;
    }
    try {
      const res = await fetch(`${this.API_BASE}/push/test`, { method: 'POST' });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        this.setPushStatus('El servidor no pudo enviar la prueba.');
      } else if (!data.delivered) {
        this.setPushStatus('No llegó a ningún dispositivo. Pulsa «Avisarme en este dispositivo» primero.');
      } else {
        this.setPushStatus(data.delivered > 1 ? `Prueba enviada a ${data.delivered} dispositivos.` : 'Prueba enviada. Debería aparecer en unos segundos.');
      }
    } catch (err) {
      this.setPushStatus('Sin conexión con el servidor.');
    }
  },

  // ---------------- Avisos de una tarea (una sola pieza para tareas, pensamientos y notas) ----------------
  // ProyectosCore.cambiosAvisos dice qué programar y qué quitar al pasar de `antes` a `despues`
  // (una copia de la tarea antes del cambio y la tarea ya cambiada; null si se crea o se borra).
  // Cada aviso tiene su id: <id> «Para cuándo», <id>:limite:<n> «Terminar antes de», <id>:seguir
  // «Volver a preguntar», <id>:aviso «Recordar». Sin servidor no se hace nada (el siguiente cambio lo pone).
  // Sin red se guardan en una cola (en este equipo) y se mandan tras el siguiente sync: antes, una
  // tarea con fecha creada sin conexión no avisaba nunca.
  sincronizarAvisosTarea(antes, despues) {
    const { programar, quitar } = ProyectosCore.cambiosAvisos(antes, despues, Date.now());
    if (!programar.length && !quitar.length) return;
    if (!this.backendAvailable) { this.encolarAvisos(programar, quitar); return; }
    const sinRed = e => e instanceof TypeError; // fetch sin conexión; un 400 (hora pasada) no se reintenta
    if (quitar.length) this.quitarAvisos(quitar).catch(e => { if (sinRed(e)) this.encolarAvisos([], quitar); });
    programar.forEach(a => this.scheduleBackgroundPush(a.taskId, a.title, a.sendAt).catch(e => { if (sinRed(e)) this.encolarAvisos([a], []); }));
  },

  encolarAvisos(programar, quitar) {
    const cola = this.state.avisosPendientes && typeof this.state.avisosPendientes === 'object' ? this.state.avisosPendientes : { programar: {}, quitar: [] };
    for (const id of quitar) { delete cola.programar[id]; if (!cola.quitar.includes(id)) cola.quitar.push(id); }
    for (const a of programar) { cola.quitar = cola.quitar.filter(id => id !== a.taskId); cola.programar[a.taskId] = { title: a.title, sendAt: a.sendAt }; }
    cola.quitar = cola.quitar.slice(-300);
    this.state.avisosPendientes = cola;
    this.saveState();
  },

  // Lo llama la sincronización cuando el servidor contesta (js/app/features/modulos.js)
  async vaciarAvisosPendientes() {
    const cola = this.state.avisosPendientes;
    if (!cola || !this.backendAvailable || this._vaciandoAvisos) return;
    this._vaciandoAvisos = true;
    this.state.avisosPendientes = null;
    const quedan = { programar: {}, quitar: [] };
    try {
      if (cola.quitar && cola.quitar.length) await this.quitarAvisos(cola.quitar).catch(() => { quedan.quitar = cola.quitar; });
      for (const [taskId, a] of Object.entries(cola.programar || {})) {
        if (!(Number(a.sendAt) > Date.now())) continue; // ya pasó: no se avisa tarde
        await this.scheduleBackgroundPush(taskId, a.title, a.sendAt).catch(e => { if (e instanceof TypeError) quedan.programar[taskId] = a; });
      }
    } finally {
      this._vaciandoAvisos = false;
      if (quedan.quitar.length || Object.keys(quedan.programar).length) this.encolarAvisos(Object.entries(quedan.programar).map(([taskId, a]) => ({ taskId, ...a })), quedan.quitar);
      else this.saveState();
    }
  },

  async quitarAvisos(taskIds) {
    if (this.quitarAvisosNativos) this.quitarAvisosNativos(taskIds);
    const res = await fetch(`${this.API_BASE}/push/reminders/cancel`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ taskIds })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
  },

  async scheduleBackgroundPush(taskId, title, scheduledTime) {
    if (this.anotarAvisoNativo) this.anotarAvisoNativo(taskId, title, new Date(scheduledTime).getTime());
    const res = await fetch(`${this.API_BASE}/push/reminders`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ title, taskId, sendAt: new Date(scheduledTime).getTime() })
    });
    if (!res.ok) {
      const data = await res.json().catch(() => ({}));
      throw new Error(data.error || `HTTP ${res.status}`);
    }
  },

  async confirmScheduleEmail() {
    const idEl = document.getElementById('schedule-email-task-id');
    const titleEl = document.getElementById('schedule-email-task-title');
    const dtEl = document.getElementById('schedule-email-dt');
    const recipEl = document.getElementById('schedule-email-recipient');
    const fb = document.getElementById('schedule-email-feedback');

    const taskId = idEl ? idEl.value : '';
    const title = titleEl ? titleEl.textContent : 'Tarea Pendiente';
    const scheduledTime = dtEl ? dtEl.value : '';
    const recipient = this.correoDisponible && recipEl ? recipEl.value.trim() : '';
    const wantsPush = !!document.getElementById('schedule-push-toggle')?.checked;
    const sendAt = scheduledTime ? new Date(scheduledTime).getTime() : NaN;

    if (!scheduledTime || isNaN(sendAt)) {
      if (fb) {
        fb.textContent = 'Elige cuándo quieres el aviso.';
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
      return;
    }

    if (!wantsPush && !recipient) {
      if (fb) {
        fb.textContent = 'Elige al menos una forma de avisarte.';
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
      return;
    }

    // Notificación push (independiente del correo: no necesita Gmail configurado)
    if (wantsPush) {
      try {
        // «Recordar» es un aviso suelto: no pisa el de «Para cuándo» ni el de la fecha límite
        await this.scheduleBackgroundPush(`${taskId}:aviso`, title, sendAt);
      } catch (err) {
        if (fb) {
          fb.textContent = 'No pude programar el aviso. Revisa la conexión e inténtalo de nuevo.';
          fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
        }
        return;
      }
      if (!recipient) {
        this.closeModal('modal-schedule-email');
        const hint = localStorage.getItem('nexus_push_enabled') ? '' : ' Para recibirlo con la app cerrada, activa los avisos en Ajustes.';
        this.showToast(`🔔 Te aviso ${this.textoCuandoAviso(sendAt)}.${hint}`);
        return;
      }
    }

    if (fb) {
      fb.textContent = 'Programando el correo…';
      fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-indigo-500/15 text-indigo-300 border border-indigo-500/30 block';
    }

    try {
      const res = await this.fetchNexus('/mail/schedule', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          taskId: taskId,
          taskTitle: title,
          scheduledTime: sendAt, // milisegundos: el servidor ya no confunde la hora local con UTC
          recipient: recipient
        })
      });

      const data = await res.json();
      if (data.success) {
        this.closeModal('modal-schedule-email');
        this.showToast(`🔔 Te aviso ${this.textoCuandoAviso(sendAt)}, también por correo.`);
        if (this.shaderEngine) {
          this.shaderEngine.setSmokeState('humo_tarea');
          this.shaderEngine.pulseShockwave();
        }
      } else {
        if (fb) {
          fb.textContent = 'El aviso quedó programado, pero el correo no. Revisa la conexión de Gmail en Ajustes.';
          fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
        }
      }
    } catch (err) {
      if (fb) {
        fb.textContent = 'El aviso quedó programado, pero el correo no. Inténtalo de nuevo en un rato.';
        fb.className = 'p-2 rounded-xl text-[11px] font-mono bg-rose-500/15 text-rose-300 border border-rose-500/30 block';
      }
    }
  },
});
