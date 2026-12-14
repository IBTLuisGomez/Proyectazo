'use strict';
// Instalar Nexus, abrirlo en otro dispositivo (QR, copiar, WhatsApp) y «Este dispositivo» en Ajustes.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // Dirección de la app para otro dispositivo: sin la vista (#…) ni parámetros
  direccionDeLaApp() {
    const { origin, pathname } = window.location;
    if (!origin || origin === 'null') return '';
    return origin + pathname.replace(/index\.html$/, '');
  },

  // 127.0.0.1 o localhost: solo vale en este equipo (p. ej. la app de escritorio con su servidor local)
  esDireccionLocal(url) {
    try {
      const host = new URL(url).hostname;
      return host === 'localhost' || host === '127.0.0.1' || host === '[::1]';
    } catch (e) {
      return true;
    }
  },

  // QR generado aquí mismo (assets/vendor/qrcode-generator.js): la dirección no sale a ningún servicio externo
  qrDataUrl(texto) {
    if (typeof qrcode !== 'function') return '';
    try {
      const qr = qrcode(0, 'M');
      qr.addData(texto);
      qr.make();
      return qr.createDataURL(5, 2);
    } catch (e) {
      return '';
    }
  },

  // ==========================================
  // INSTALAR Y ABRIR EN OTRO DISPOSITIVO
  // ==========================================
  openMobileAppModal() {
    const modal = document.getElementById('modal-mobile-app');
    if (!modal) return;

    const direccion = this.direccionDeLaApp();
    const local = !direccion || this.esDireccionLocal(direccion);
    const urlInput = /** @type {HTMLInputElement|null} */ (document.getElementById('mobile-app-url'));
    if (urlInput) urlInput.value = direccion;

    const qrContainer = document.getElementById('mobile-app-qr');
    if (qrContainer) {
      const qr = local ? '' : this.qrDataUrl(direccion);
      qrContainer.innerHTML = local
        ? html`<p class="p-1 text-[11px] theme-text-muted"><strong>En otro dispositivo:</strong> esta app usa el servidor de este ordenador, que solo se ve desde aquí. Para usar Nexus también en el móvil, conéctala a tu servidor de casa o de internet (Ajustes → Este dispositivo).</p>`
        : qr
          ? html`<img src="${qr}" alt="Código QR con la dirección de tu Nexus" class="w-36 h-36 rounded-xl bg-white p-1 mx-auto" style="image-rendering: pixelated" />`
          : html`<p class="w-36 p-3 text-[10px] font-mono theme-card border theme-border break-all">${direccion}</p>`;
    }

    document.getElementById('mobile-app-otro')?.classList.toggle('hidden', local);

    // App Android: el APK que sirve nginx en /descargas/ (solo tiene sentido con un servidor de verdad)
    const apk = document.getElementById('mobile-app-apk');
    const apkLink = /** @type {HTMLAnchorElement|null} */ (document.getElementById('mobile-app-apk-link'));
    const servidorWeb = !local && /^https?:/.test(direccion);
    if (apk) apk.classList.toggle('hidden', !servidorWeb || !!window.NexusNative);
    if (apkLink && servidorWeb) {
      apkLink.href = `${direccion}descargas/`;
      apkLink.textContent = `${direccion}descargas/`;
    }

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone
      || document.documentElement.dataset.installed === '1';
    const lbl = document.getElementById('pwa-btn-label');
    if (lbl) lbl.textContent = isStandalone ? '✓ Instalada' : 'Instalar aquí';

    modal.classList.remove('hidden');
  },

  shareWhatsApp(customPhone = '') {
    const direccion = this.direccionDeLaApp();
    const text = `Mi Nexus: ${direccion}`;

    const input = /** @type {HTMLInputElement|null} */ (document.getElementById('whatsapp-phone-input'));
    const phone = customPhone || (input ? input.value.trim() : '');
    const cleanPhone = phone.replace(/[^0-9]/g, '');

    const url = cleanPhone
      ? `https://api.whatsapp.com/send?phone=${cleanPhone}&text=${encodeURIComponent(text)}`
      : `https://api.whatsapp.com/send?text=${encodeURIComponent(text)}`;
    window.open(url, '_blank');
  },

  shareWhatsAppToNumber() {
    const phone = /** @type {HTMLInputElement|null} */ (document.getElementById('whatsapp-phone-input'))?.value.trim();
    if (!phone) {
      this.avisar('Escribe un teléfono con código de país (ej.: +52155...).');
      return;
    }
    this.shareWhatsApp(phone);
  },

  copyAppUrl() {
    const direccion = this.direccionDeLaApp();
    navigator.clipboard.writeText(direccion).then(() => {
      const btn = document.getElementById('copy-url-btn');
      if (btn) {
        const orig = btn.textContent;
        btn.textContent = '✓ Copiado';
        btn.classList.add('bg-emerald-500', 'text-slate-950');
        setTimeout(() => {
          btn.textContent = orig;
          btn.classList.remove('bg-emerald-500', 'text-slate-950');
        }, 2000);
      }
    }).catch(() => {
      this.pedirTexto({ titulo: 'Copia este enlace', mensaje: 'Ábrelo en tu móvil o tableta.', valor: direccion, aceptar: 'Cerrar' });
    });
  },

  // ==========================================
  // AJUSTES → ESTE DISPOSITIVO
  // ==========================================
  // La app Android (NexusNative) y la de escritorio (electronAPI) eligen su servidor; el navegador, no.
  puedeCambiarServidor() {
    return !!((window.NexusNative && typeof window.NexusNative.cambiarServidor === 'function')
      || (window.electronAPI && typeof window.electronAPI.cambiarServidor === 'function'));
  },

  pintarAjustesDispositivo() {
    const caja = document.getElementById('settings-servidor');
    if (!caja) return;
    const puede = this.puedeCambiarServidor();
    caja.classList.toggle('hidden', !puede);
    const actual = document.getElementById('settings-servidor-actual');
    if (actual) {
      const dir = this.direccionDeLaApp();
      actual.textContent = this.esDireccionLocal(dir) ? 'este ordenador' : dir.replace(/\/$/, '');
    }
  },

  cambiarServidorDispositivo() {
    if (window.NexusNative && typeof window.NexusNative.cambiarServidor === 'function') {
      window.NexusNative.cambiarServidor();
    } else if (window.electronAPI && typeof window.electronAPI.cambiarServidor === 'function') {
      window.electronAPI.cambiarServidor();
    }
  },
});
