/* exported defineAppMethods, app */
// Aplicación principal. Expone `app` como global: lo usan las acciones data-on-* (js/app/ui/acciones.js).

/**
 * Hive Brain
 * Sistema Unificado de Gestión Multiproyecto para TDAH
 * Con El Pensadero, Ruido Marrón Sintetizado, Modo Zen y Soporte Spring Boot
 */
class NexusHiveBrainApp {
  constructor() {
    this.STORAGE_KEY = 'nexus_orb_v3';
    const isHttp = window.location.protocol.startsWith('http');
    const port = window.location.port || (window.location.protocol === 'https:' ? '443' : '80');
    const host = window.location.hostname || 'localhost';

    // Si se ejecuta en la web (cualquier dominio o proxy HTTP/HTTPS), usar rutas relativas /api y /nexus/api/nexus
    // Si se ejecuta en desarrollo directo sin proxy (puerto 3000/5173) o archivo local (file://), usar puertos directos
    const isDevDirect = port === '3000' || port === '5173' || (!isHttp);

    this.API_BASE = (isHttp && !isDevDirect) 
      ? '/api' 
      : `http://${host}:8081/api`;

    this.NEXUS_API_BASE = (isHttp && !isDevDirect)
      ? '/nexus/api/nexus'
      : `http://${host}:8081/api/nexus`; // backend único: API e IA en el mismo puerto
    this.installAuthFetch();
    this.currentView = 'soltar';
    this.hacerMode = 'lista'; // 'lista' | 'tablero'
    this.activeFilterEnergy = 'all'; // 'all' | 'baja' | 'media' | 'alta'
    this.selectedKanbanProjectId = null;
    this.backendAvailable = false;
    this.tareasFilter = 'all'; // 'all' | 'enfoco' | 'proximo' | 'buzon' | 'cooling' | 'victorias'
    this.tareasProjectFilter = 'all';
    this.tareasSearchQuery = '';

    // Brown noise audio generator state
    this.audioCtx = null;
    this.brownNoiseNode = null;
    this.isNoisePlaying = false;

    this.timer = {
      durationMinutes: 25,
      secondsLeft: 25 * 60,
      isRunning: false,
      intervalId: null
    };
    // Paleta rápida de proyectos (además hay selector libre en el formulario)
    this.colors = ['#10b981', '#22c55e', '#06b6d4', '#3b82f6', '#6366f1', '#8b5cf6', '#d946ef', '#ec4899', '#f43f5e', '#f97316', '#f59e0b', '#64748b'];

    // Freeform canvas state
    this.freeform = {
      tool: 'pen', // 'pen' | 'brush' | 'highlighter' | 'eraser'
      color: '#10b981',
      size: 4,
      isDrawing: false,
      history: [],
      historyStep: -1,
      canvas: null,
      ctx: null,
      lastX: 0,
      lastY: 0
    };
    this.deferredPrompt = null;
    this.showIcebox = false;
    this.currentOneThingTask = null;
    this.currentDeepWork = { projectId: null, taskId: null };
    this.speechRecognition = null;
    this.pendingNexusAction = null;
    this.pensaderoSmokeFilter = 'all';
    this.shaderEngine = new PensaderoShaderEngine();

    this.loadState();
    // Lo marcado en el widget de Android se recoge cuando el estado definitivo ya está cargado
    this.hydrateFromIndexedDB().then(() => this.recogerCambiosDelWidget());
    // Al cerrar o esconder la pestaña, no esperar al temporizador de escritura
    window.addEventListener('pagehide', () => this.flushIndexedDBWrite());
    document.addEventListener('visibilitychange', () => { if (document.hidden) this.flushIndexedDBWrite(); });
    this.captureEntitySignatures();
    this.ensureDeviceIdentity();
    this.initTheme();
    this.initEventListeners();
    this.renderColorPickers();
    this.navigate(this.currentView);
    this.checkBackendConnection();
    this.iniciarSyncPeriodico();
    this.initGoogleMailStatus();
    this.revisarEstadoPush();
    this.initNotifications();
    this.initDesktopInstallPrompt();
    this.initAhorroBateria();
  }

  // --- STATE & PERSISTENCE ---
  loadState() {
    const DEMO_PROJECT_IDS = new Set([
      'p-focusflow', 'p-cytohelix', 'p-cytocore', 
      'proj_focusflow', 'proj_cytohelix', 'proj_cytocore'
    ]);

    // Eliminar claves legacy de versiones anteriores que contenían datos mock/demo
    ['nexus_orb_v2', 'nexus_orb_v1', 'proyectazo_unified_v1', 'proyectazo_unified_v2', 'proyectazo_data'].forEach(k => {
      try { localStorage.removeItem(k); } catch (e) {}
    });

    try {
      const raw = localStorage.getItem(this.STORAGE_KEY);
      if (raw) {
        this.state = JSON.parse(raw);
      } else {
        this.state = this.getSeedData();
        // Sin copia rápida: los datos pueden estar solo en IndexedDB (no cabían en localStorage).
        // Hasta leerla no se guarda nada, para no pisarla con un estado vacío.
        if (typeof NexusIDB !== 'undefined' && NexusIDB.available()) this._persistBlocked = true;
      }
    } catch (e) {
      console.error("Error al cargar estado, cargando seed:", e);
      this.state = this.getSeedData();
    }
    this.normalizeState(DEMO_PROJECT_IDS);
    this.saveState();
  }

  normalizeState(DEMO_PROJECT_IDS = new Set(['p-focusflow', 'p-cytohelix', 'p-cytocore', 'proj_focusflow', 'proj_cytohelix', 'proj_cytocore'])) {
    // Filtro riguroso: Eliminar cualquier proyecto o pensamiento de demostración heredado
    if (this.state.projects && Array.isArray(this.state.projects)) {
      this.state.projects = this.state.projects.filter(p => 
        p && !DEMO_PROJECT_IDS.has(p.id)
      );
    } else {
      this.state.projects = [];
    }

    if (this.state.pensadero && Array.isArray(this.state.pensadero)) {
      this.state.pensadero = this.state.pensadero.filter(item => 
        item && (!item.id || (!item.id.startsWith('pens_init_') && !item.id.startsWith('demo_')))
      );
      this.cleanDuplicateThoughts();
    } else {
      this.state.pensadero = [];
    }

    if (!this.state.settings) {
      this.state.settings = { sound: true, vibration: true, theme: 'theme-dark-soft', userName: 'Usuario' };
    }
    this.migrateLegacyRoutingKeywords();
    this.migrateLegacyCategories();
    if (!this.state.inbox) {
      this.state.inbox = [];
    }
    if (!this.state.freeformNotes) {
      this.state.freeformNotes = [];
    }
    if (!Array.isArray(this.state.pendingDeletes)) {
      this.state.pendingDeletes = [];
    }
    if (!Array.isArray(this.state.notas)) {
      this.state.notas = [];
    }
    this.migrateSubstepsToSteps();
  }

  // Trabajo Profundo guardaba micro-pasos en task.substeps; ahora todo vive en task.steps (js/pasos-core.js).
  // Se mezclan sin repetir textos y substeps queda como [] (no null: el servidor ignora null y lo conservaría).
  migrateSubstepsToSteps() {
    if (typeof PasosCore === 'undefined') return;
    for (const p of this.state.projects || []) {
      for (const t of p.tasks || []) {
        if (!Array.isArray(t.substeps) || !t.substeps.length) continue;
        const vistos = new Set((t.steps || []).map(s => String(s.text || '').toLowerCase()));
        const nuevos = t.substeps.filter(s => s && s.text && !vistos.has(String(s.text).toLowerCase()));
        t.steps = PasosCore.normalizar([...(t.steps || []), ...nuevos]);
        t.substeps = [];
        t.updatedAt = new Date().toISOString();
      }
    }
  }

  // --- ALMACENAMIENTO DURADERO (IndexedDB) ---
  // localStorage es la copia rápida para arrancar al instante; IndexedDB guarda siempre y no tiene el
  // límite de ~5 MB (los dibujos del lienzo lo llenan). Si localStorage se llena, se usa solo IndexedDB.
  async hydrateFromIndexedDB() {
    if (typeof NexusIDB === 'undefined' || !NexusIDB.available()) {
      this._persistBlocked = false;
      return;
    }
    let stored = null;
    try {
      const raw = await NexusIDB.get(this.STORAGE_KEY);
      stored = raw ? JSON.parse(raw) : null;
    } catch (e) {
      console.warn('No se pudo leer IndexedDB:', e);
    }
    const blocked = this._persistBlocked;
    this._persistBlocked = false;
    if (stored && (blocked || this.isoTime(stored.savedAt) > this.isoTime(this.state.savedAt))) {
      // Lo capturado mientras se leía IndexedDB no se pierde
      const capturedMeanwhile = blocked ? (this.state.pensadero || []) : [];
      this.state = stored;
      this.normalizeState();
      for (const item of capturedMeanwhile) {
        if (!this.state.pensadero.some(p => p.id === item.id)) this.state.pensadero.unshift(item);
      }
      this.captureEntitySignatures();
      this.saveState();
      this.renderCuandoNoEscriba();
    } else {
      this.flushIndexedDBWrite(JSON.stringify(this.state, (k, v) => this.reemplazoBaul(k, v)));
    }
  }

  writeLocalCache(json) {
    try {
      localStorage.setItem(this.STORAGE_KEY, json);
    } catch (e) {
      // Lleno: se deja de usar la copia rápida; al arrancar se leerá IndexedDB
      try { localStorage.removeItem(this.STORAGE_KEY); } catch (err) {}
      const durable = typeof NexusIDB !== 'undefined' && NexusIDB.available();
      if (!this._quotaWarned) {
        this._quotaWarned = true;
        this.showToast(durable
          ? '💾 Tus datos ya no caben en el almacenamiento rápido; se guardan en IndexedDB.'
          : '⚠️ No queda espacio para guardar en este navegador. Exporta un respaldo en Ajustes.');
      }
    }
  }

  scheduleIndexedDBWrite(json) {
    if (typeof NexusIDB === 'undefined' || !NexusIDB.available()) return;
    this._idbPendingJson = json;
    if (this._idbTimer) return;
    this._idbTimer = setTimeout(() => {
      this._idbTimer = null;
      this.flushIndexedDBWrite();
    }, 300);
  }

  flushIndexedDBWrite(json = this._idbPendingJson) {
    if (!json || typeof NexusIDB === 'undefined' || !NexusIDB.available()) return Promise.resolve();
    this._idbPendingJson = null;
    if (this._idbTimer) {
      clearTimeout(this._idbTimer);
      this._idbTimer = null;
    }
    return NexusIDB.set(this.STORAGE_KEY, json).catch(e => console.warn('No se pudo guardar en IndexedDB:', e));
  }

  // --- COLA DE BORRADOS ---
  // Un borrado que no llega al servidor (sin red) se guarda y se repite al sincronizar; si no,
  // el siguiente sync volvería a traer lo borrado.
  deleteOnServer(kind, id) {
    const paths = { pensadero: `/pensadero/${id}`, task: `/tasks/${id}`, project: `/projects/${id}`, aviso: `/push/reminders/${id}` };
    if (!id || !paths[kind]) return;
    const enqueue = () => {
      if (!Array.isArray(this.state.pendingDeletes)) this.state.pendingDeletes = [];
      if (!this.isPendingDelete(kind, id)) this.state.pendingDeletes.push({ kind, id, at: new Date().toISOString() });
      this.saveState();
    };
    if (!this.backendAvailable) return enqueue();
    fetch(`${this.API_BASE}${paths[kind]}`, { method: 'DELETE' })
      .then(r => { if (!r.ok && r.status !== 404) enqueue(); })
      .catch(enqueue);
  }

  isPendingDelete(kind, id) {
    return (this.state.pendingDeletes || []).some(d => d.kind === kind && d.id === id);
  }

  cancelPendingDelete(id) {
    const before = (this.state.pendingDeletes || []).length;
    this.state.pendingDeletes = (this.state.pendingDeletes || []).filter(d => d.id !== id);
    if (this.state.pendingDeletes.length !== before) this.saveState();
  }

  async flushDeletionQueue() {
    const paths = { pensadero: 'pensadero', task: 'tasks', project: 'projects', aviso: 'push/reminders' };
    const ahora = Date.now();
    for (const d of [...(this.state.pendingDeletes || [])]) {
      // Un borrado con «Deshacer» aún abierto espera a su plazo (borrarEnServidorDiferido)
      if (d.notBefore && this.isoTime(d.notBefore) > ahora) continue;
      try {
        const r = await fetch(`${this.API_BASE}/${paths[d.kind]}/${d.id}`, { method: 'DELETE' });
        if (r.ok || r.status === 404) this.state.pendingDeletes = this.state.pendingDeletes.filter(x => x !== d);
      } catch (e) {
        break; // sin red: se reintenta en el próximo sync
      }
    }
    this.saveState();
  }

  // Sync incremental: solo lo creado o cambiado desde el último sync; completo cada 24 h
  changedSince(list, since) {
    if (!since) return list || [];
    return (list || []).filter(x => x && (!x.updatedAt || this.isoTime(x.updatedAt) > since || this.isoTime(x.createdAt) > since));
  }

  // Solo quita copias del mismo texto y color creadas con menos de 10 min de diferencia (dobles envíos
  // o sync). Antes borraba para siempre cualquier pensamiento repetido aunque fuera de otro día.
  cleanDuplicateThoughts() {
    if (!this.state.pensadero || !Array.isArray(this.state.pensadero)) return;
    const kept = new Map();
    this.state.pensadero = this.state.pensadero.filter(item => {
      if (!item || !item.content) return false;
      const key = `${(item.content || '').trim().toLowerCase()}__${item.category || ''}`;
      const t = new Date(item.createdAt || 0).getTime();
      const previous = kept.get(key);
      if (previous && previous.id !== item.id && Math.abs(previous.t - t) < 10 * 60 * 1000) return false;
      if (!previous) kept.set(key, { id: item.id, t });
      return true;
    });
  }

  // --- SEGURIDAD: SANITIZACIÓN DEFENSIVA CONTRA XSS ---
  // Texto dentro de un argumento '...' de un manejador inline: escapar para JS y para el atributo HTML
  jsStr(value) {
    return String(value ?? '')
      .replace(/\\/g, '\\\\')
      .replace(/'/g, "\\'")
      .replace(/\r\n|\r|\n/g, '\\n')
      .replace(/&/g, '&amp;')
      .replace(/"/g, '&quot;')
      .replace(/</g, '&lt;');
  }

  // encodeURIComponent no escapa el apóstrofo, que cerraría la cadena '...' de un manejador inline
  verHumoRojoEnPensadero() {
    this.navigate('pensadero');
    this.filterPensaderoSmoke('humo_rojo');
  }

  uriArg(value) {
    return encodeURIComponent(String(value ?? '')).replace(/'/g, '%27');
  }

  escapeHtml(text) {
    if (text === null || text === undefined) return '';
    const map = {
      '&': '&amp;',
      '<': '&lt;',
      '>': '&gt;',
      '"': '&quot;',
      "'": '&#039;'
    };
    return String(text).replace(/[&<>"']/g, m => map[m]);
  }

  // --- NOTIFICACIONES EN COMPUTADORA Y MÓVIL ---
  async initNotifications() {
    if (!('Notification' in window)) {
      console.warn('Este dispositivo/navegador no soporta Notification API.');
      return;
    }
    if (Notification.permission === 'granted') {
      if (!this.state.settings) this.state.settings = {};
      this.state.settings.notificationsEnabled = true;
    }
    // Iniciar centinela inteligente en segundo plano
    this.startNotificationSentinel();
    this.updateNotificationUI();
  }

  async requestNotificationPermission(userInitiated = false) {
    if (!('Notification' in window)) {
      this.avisar('Este navegador no admite notificaciones.');
      return false;
    }

    try {
      const permission = await Notification.requestPermission();
      this.updateNotificationUI();
      if (permission === 'granted') {
        if (!this.state.settings) this.state.settings = {};
        this.state.settings.notificationsEnabled = true;
        this.saveState();
        this.showToast('✓ Notificaciones activadas en computadora y celular');
        this.sendSystemNotification('🔔 Nexus OS — Notificaciones Activas', {
          body: 'Así se verán los avisos de Nexus en este dispositivo.',
          tag: 'nexus-welcome-notice'
        });
        return true;
      } else {
        if (userInitiated) {
          this.avisar('No diste permiso para notificaciones. Puedes activarlo desde el candado de la barra de direcciones.');
        }
        return false;
      }
    } catch (e) {
      console.error('Error solicitando permisos de notificación:', e);
      return false;
    }
  }

  async sendSystemNotification(title, options = {}) {
    if (!('Notification' in window) || Notification.permission !== 'granted') {
      return false;
    }

    const defaultOpts = {
      icon: './assets/logo_icon_sin_bk.png',
      badge: './favicon.svg',
      vibrate: [200, 100, 200],
      data: { url: './index.html#pensadero' }
    };
    const finalOpts = Object.assign(defaultOpts, options);

    // Prioridad 1: Notificaciones a través de Service Worker (PWA móvil y desktop con soporte en segundo plano)
    if ('serviceWorker' in navigator) {
      try {
        // Sin service worker (file://, http:// en la red de casa) «ready» no se resuelve nunca: se espera como mucho 1,5 s
        const reg = navigator.serviceWorker.controller
          ? await Promise.race([navigator.serviceWorker.ready, new Promise(r => setTimeout(() => r(null), 1500))])
          : null;
        if (reg && reg.showNotification) {
          await reg.showNotification(title, finalOpts);
          return true;
        }
      } catch (e) {
        console.warn('Fallback a Notification API estándar:', e);
      }
    }

    // Prioridad 2: API de Notificaciones estándar de navegador
    try {
      const n = new Notification(title, finalOpts);
      n.onclick = () => {
        window.focus();
        window.location.hash = 'pensadero';
      };
      return true;
    } catch (err) {
      console.warn('No se pudo desplegar notificación nativa:', err);
      return false;
    }
  }

  startNotificationSentinel() {
    if (this._sentinelTimer) clearInterval(this._sentinelTimer);
    // Centinela periódico cada 15 minutos
    this._sentinelTimer = setInterval(() => {
      this.checkThoughtsForNotifications();
    }, 15 * 60 * 1000);

    // Verificación inicial no intrusiva a los 8 segundos
    setTimeout(() => this.checkThoughtsForNotifications(true), 8000);
  }

  // «Los avisos se ofrecen una vez y no insisten» (docs/PRODUCTO.md): cada pensamiento Fuego avisa una sola vez
  // y lo de «sin clasificar» como mucho una vez al día. Sin el texto del pensamiento: se ve en la pantalla bloqueada.
  checkThoughtsForNotifications(initialCheck = false) {
    if (!('Notification' in window) || Notification.permission !== 'granted') return;

    const items = this.state.pensadero || [];
    let avisados = [];
    try { avisados = JSON.parse(localStorage.getItem('nexus_fuego_avisados') || '[]'); } catch (e) {}
    const abiertos = items.filter(p => p.category === 'humo_rojo' && !p.isResolved);
    const nuevos = abiertos.filter(p => !avisados.includes(p.id));
    const unclassified = items.filter(p => (!p.category || p.category === 'humo_general') && !p.isResolved);
    const hoy = new Date().toDateString();

    if (nuevos.length > 0) {
      // Solo se guardan los que siguen abiertos: la lista no crece sin fin
      localStorage.setItem('nexus_fuego_avisados', JSON.stringify(abiertos.map(p => p.id)));
      this.sendSystemNotification(nuevos.length === 1 ? '🔴 Tienes algo urgente' : `🔴 Tienes ${nuevos.length} cosas urgentes`, {
        body: 'Ábrelo cuando puedas. No te lo volveré a recordar.',
        tag: 'sentinel-rojo'
      });
    } else if (unclassified.length >= 3 && !initialCheck && localStorage.getItem('nexus_aviso_sin_clasificar') !== hoy) {
      localStorage.setItem('nexus_aviso_sin_clasificar', hoy);
      this.sendSystemNotification(`✨ ${unclassified.length} ideas por ordenar`, {
        body: 'Cuando tengas un rato, pásalas a sus proyectos.',
        tag: 'sentinel-unclassified'
      });
    }
  }

  updateNotificationUI() {
    const badge = document.getElementById('notification-permission-badge');
    const btn = document.getElementById('notification-toggle-btn');
    if (!badge) return;
    const granted = ('Notification' in window && Notification.permission === 'granted');
    if (granted) {
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30';
      badge.textContent = '✓ Activadas';
      if (btn) btn.innerHTML = '<span>🔔</span> <span>Enviar Notificación de Prueba</span>';
    } else {
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30';
      badge.textContent = 'Pendiente';
      if (btn) btn.innerHTML = '<span>🔔</span> <span>Activar Notificaciones</span>';
    }
  }

  testNotificationNow() {
    if (!('Notification' in window)) {
      this.avisar('Este navegador no admite notificaciones del sistema.');
      return;
    }
    if (Notification.permission !== 'granted') {
      this.requestNotificationPermission(true);
      return;
    }
    this.sendSystemNotification('🧪 Prueba de Notificación Exitosa', {
      body: 'Así se verán los avisos de Nexus en este dispositivo.',
      tag: 'nexus-test-notification'
    });
    this.showToast('🔔 Notificación de prueba enviada a tu sistema');
  }

  // --- INSTALACIÓN Y DESCARGA A ESCRITORIO Y MÓVIL ---
  initDesktopInstallPrompt() {
    window.addEventListener('beforeinstallprompt', (e) => {
      e.preventDefault();
      if (document.documentElement.dataset.installed === '1') return; // ya instalada: no ofrecer instalar
      this._deferredDesktopPrompt = e;
      this.deferredPrompt = e;
      const installBtns = document.querySelectorAll('.desktop-install-btn');
      installBtns.forEach(btn => btn.classList.remove('hidden'));
      const directBtn = document.getElementById('pwa-direct-install-btn');
      if (directBtn) directBtn.classList.remove('hidden');
    });

    window.addEventListener('appinstalled', () => {
      this._deferredDesktopPrompt = null;
      this.deferredPrompt = null;
      this.showToast('🎉 Nexus ya está instalado en este dispositivo');
      const lbl = document.getElementById('pwa-btn-label');
      if (lbl) lbl.textContent = '✓ App Instalada';
    });
  }

  downloadDesktopShortcut() {
    try {
      const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '';
      // Sin una dirección propia (p. ej. un archivo local) no hay a dónde apuntar: nunca a un dominio ajeno
      if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(origin)) {
        this.showToast('Ábrelo desde la dirección de tu servidor para crear el acceso directo.');
        return;
      }
      const content = `[InternetShortcut]\r\nURL=${origin}/\r\nIconFile=${origin}/favicon.svg\r\nIconIndex=0\r\nHotKey=0\r\n[{000214A0-0000-0000-C000-000000000046}]\r\nProp3=19,11\r\n`;
      const blob = new Blob([content], { type: 'application/internet-shortcut' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'Nexus.url';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      this.showToast('📥 Descargado Nexus.url: muévelo a tu escritorio');
    } catch (err) {
      console.error('Error al descargar acceso directo:', err);
      this.showToast('⚠️ No se pudo generar la descarga automática');
    }
  }

  downloadWindowsBat() {
    try {
      const origin = window.location.origin && window.location.origin !== 'null' ? window.location.origin : '';
      // Sin una dirección propia (p. ej. un archivo local) no hay a dónde apuntar: nunca a un dominio ajeno
      if (!origin || /^https?:\/\/(localhost|127\.0\.0\.1)(:|\/|$)/.test(origin)) {
        this.showToast('Ábrelo desde la dirección de tu servidor para crear el acceso directo.');
        return;
      }
      const content = `@echo off\r\nchcp 65001 >nul\r\ntitle Nexus\r\necho ========================================================\r\necho        Nexus - Lanzador de escritorio\r\necho ========================================================\r\necho Iniciando aplicacion en ventana independiente...\r\nwhere msedge >nul 2>nul && (start msedge --app="${origin}/" --enable-features=OverlayScrollbar && exit)\r\nwhere chrome >nul 2>nul && (start chrome --app="${origin}/" && exit)\r\nstart "" "${origin}/"\r\nexit\r\n`;
      const blob = new Blob([content], { type: 'application/x-bat' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = 'iniciar_nexus.bat';
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10000);
      this.showToast('📥 Descargando iniciar_nexus.bat para Windows');
    } catch (err) {
      console.error('Error al descargar lanzador .bat:', err);
      this.showToast('⚠️ No se pudo descargar el archivo .bat');
    }
  }

  async installPWA() {
    const promptEvent = this.deferredPrompt || this._deferredDesktopPrompt;
    if (promptEvent) {
      try {
        promptEvent.prompt();
        const { outcome } = await promptEvent.userChoice;
        if (outcome === 'accepted') {
          this.deferredPrompt = null;
          this._deferredDesktopPrompt = null;
          this.showToast('🎉 Nexus ya está instalado en este dispositivo');
          const lbl = document.getElementById('pwa-btn-label');
          if (lbl) lbl.textContent = '✓ App Instalada';
          this.closeModal('modal-mobile-app');
          this.closeModal('modal-desktop-download');
          return;
        }
      } catch (e) {
        console.warn('Error en prompt de instalación:', e);
      }
    }

    const isStandalone = window.matchMedia('(display-mode: standalone)').matches || window.navigator.standalone
      || document.documentElement.dataset.installed === '1';
    if (isStandalone) {
      this.showToast('✓ Nexus ya está instalado aquí');
      const lbl = document.getElementById('pwa-btn-label');
      if (lbl) lbl.textContent = '✓ App Instalada';
      return;
    }

    const ua = navigator.userAgent || '';
    const isIos = /iPhone|iPad|iPod/.test(ua) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
    const isAndroid = /Android/.test(ua);

    if (isIos) {
      this.showToast('📱 En Safari (iPhone/iPad): Toca Compartir (⎋) y luego "Agregar a inicio" (➕)');
      this.openModal('modal-mobile-app');
    } else if (isAndroid) {
      this.showToast('📱 En Chrome (Android): Toca Menú (⋮) y selecciona "Instalar aplicación"');
      this.openModal('modal-mobile-app');
    } else {
      this.showToast('💻 Para escritorio: acceso directo descargado. También puedes usar ⊕ en la barra del navegador');
      this.downloadDesktopShortcut();
    }
  }

  async triggerDesktopInstall() {
    if (this._deferredDesktopPrompt) {
      try {
        this._deferredDesktopPrompt.prompt();
        const { outcome } = await this._deferredDesktopPrompt.userChoice;
        if (outcome === 'accepted') {
          this._deferredDesktopPrompt = null;
          this.showToast('🎉 Nexus ya está instalado en este dispositivo');
          return;
        }
      } catch (e) {
        console.warn('Fallo al invocar prompt:', e);
      }
    }
    this.openModal('modal-desktop-download');
  }

  // Vacía la cuenta en el servidor y en todos los equipos: los demás lo ven en su próxima sincronización
  // (wipedAt) y se vacían en vez de volver a subir lo de antes.
  async clearAllUserData() {
    if (!(await this.confirmar({ titulo: '¿Borrar todos tus datos?', mensaje: 'Se borran proyectos, pensamientos, listas y módulos en tu cuenta y en todos tus equipos. Tu cuenta sigue. No se puede deshacer.', aceptar: 'Borrar todo', peligro: true }))) return;
    if (!this.backendAvailable) await this.checkBackendConnection();
    if (!this.backendAvailable) return this.avisar('Hace falta conexión con el servidor para vaciar tus datos. No se borró nada.');
    let respuesta = null;
    try {
      const r = await fetch(`${this.API_BASE}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Confirm-Wipe': 'BORRAR-TODO' },
        body: JSON.stringify({ wipe: true })
      });
      if (r.ok) respuesta = await r.json();
    } catch (e) {}
    if (!respuesta) return this.avisar('El servidor no confirmó el borrado. No se borró nada; prueba de nuevo.');
    this.vaciarEsteEquipo(respuesta.wipedAt);
    window.location.reload();
  }

  // Deja este equipo como recién estrenado, conservando los ajustes del dispositivo
  vaciarEsteEquipo(wipedAt) {
    const settings = this.state.settings;
    this.state = this.getSeedData();
    if (settings) { delete settings.blocsVacios; this.state.settings = settings; } // nombres de blocs = datos, no ajustes
    this.state.wipeSeen = wipedAt || null;
    this.state.lastSyncAt = Date.now();
    this.state.lastFullSyncAt = Date.now();
    this.saveState();
  }

  // ¿Se vaciaron los datos desde otro equipo? Entonces este también se vacía (lo de antes no se vuelve a subir)
  aplicarVaciadoRemoto(wipedAt) {
    if (!wipedAt || wipedAt === this.state.wipeSeen) return false;
    const sincronizadoAntes = this.state.lastSyncAt && this.state.lastSyncAt < this.isoTime(wipedAt);
    if (!sincronizadoAntes) { // equipo nuevo para la cuenta: nada que vaciar
      this.state.wipeSeen = wipedAt;
      this.saveState();
      return false;
    }
    this.vaciarEsteEquipo(wipedAt);
    this.render();
    this.avisar('Vaciaste tus datos desde otro equipo. Este también quedó vacío.');
    return true;
  }

  // Cambios de este equipo que aún no llegaron al servidor
  cambiosSinSubir() {
    const since = this.state.lastSyncAt || 0;
    const n = l => this.changedSince(l, since).length;
    const modulos = this.cambiosDeModulos ? Object.values(this.cambiosDeModulos(since) || {}).reduce((t, l) => t + (Array.isArray(l) ? l.length : 0), 0) : 0;
    return n(this.state.projects) + n(this.state.pensadero) + n(this.state.inbox) + n(this.state.notas) + modulos
      + (this.state.pendingDeletes || []).length;
  }

  // Estado listo para exportar: lo del Baúl va solo cifrado
  estadoSellado() {
    return JSON.parse(JSON.stringify(this.state, (k, v) => this.reemplazoBaul(k, v)));
  }

  saveState() {
    try {
      this.stampChangedEntities();
      this.captureEntitySignatures();
      if (!this._persistBlocked) {
        this.state.savedAt = new Date().toISOString();
        // El contenido abierto del Baúl nunca se escribe: solo su versión cifrada (js/app/features/baul-cifrado.js)
        const json = JSON.stringify(this.state, (k, v) => this.reemplazoBaul(k, v));
        this.writeLocalCache(json);
        this.scheduleIndexedDBWrite(json);
      }
      this.updateBadges();
      this.programarResellado();
      if (this.programarAvisosNativos) this.programarAvisosNativos(); // app de Android (avisos-nativos.js)
    } catch (e) {
      console.error("Error al guardar estado:", e);
    }
  }

  // Firma de lo que, si cambia, tiene que subir en la sincronización incremental. Una tarea nueva o
  // borrada cambia la firma del proyecto (cuenta de tareas): antes solo subía con la completa de 24 h.
  firmaProyecto(p) {
    return JSON.stringify([p.name, p.status, p.energy, p.nextAction, p.objective, p.context, p.ambito, (p.tasks || []).length]);
  }

  firmaTarea(t) {
    return JSON.stringify([t.title, t.column, t.effort, t.notes, t.isBureaucratic, t.dueAt, t.codeSnippet, t.steps,
      t.link, t.repeat, t.waitingFor, t.followUpAt, t.rank, t.doneAt]);
  }

  entitySignatureMap() {
    const map = {};
    (this.state?.projects || []).forEach(p => {
      if (!p || !p.id) return;
      map['p:' + p.id] = this.firmaProyecto(p);
      (p.tasks || []).forEach(t => {
        if (!t || !t.id) return;
        map['t:' + t.id] = this.firmaTarea(t);
      });
    });
    (this.state?.pensadero || []).forEach(item => {
      if (!item || !item.id) return;
      map['n:' + item.id] = this.firmaPensamiento(item);
    });
    return map;
  }

  captureEntitySignatures() {
    this._entitySig = this.entitySignatureMap();
  }

  stampChangedEntities() {
    if (!this._entitySig || !this.state) return;
    const now = new Date().toISOString();
    const prev = this._entitySig;
    (this.state.projects || []).forEach(p => {
      if (!p || !p.id) return;
      const sig = this.firmaProyecto(p);
      if (prev['p:' + p.id] && prev['p:' + p.id] !== sig) p.updatedAt = now;
      (p.tasks || []).forEach(t => {
        if (!t || !t.id) return;
        const ts = this.firmaTarea(t);
        if (prev['t:' + t.id] && prev['t:' + t.id] !== ts) {
          t.updatedAt = now;
          p.updatedAt = now;
        }
      });
    });
    let pensaderoCambio = false;
    const vivos = new Set();
    (this.state.pensadero || []).forEach(item => {
      if (!item || !item.id) return;
      vivos.add(item.id);
      const sig = this.firmaPensamiento(item);
      if (!prev['n:' + item.id]) {
        // Nuevo: con su hora desde el principio, para que el sync incremental lo suba y no dependa del alta
        if (!item.updatedAt) item.updatedAt = item.createdAt || now;
        pensaderoCambio = true;
      } else if (prev['n:' + item.id] !== sig) {
        item.updatedAt = now;
        pensaderoCambio = true;
      }
    });
    if (!pensaderoCambio) pensaderoCambio = Object.keys(prev).some(k => k.startsWith('n:') && !vivos.has(k.slice(2)));
    if (pensaderoCambio) this.programarSyncPronto();
  }

  firmaPensamiento(item) {
    return JSON.stringify([item.content, item.category, item.isResolved, item.isPinned, item.dueAt || null,
      item.hibernatedUntil || null, item.count || 1]);
  }

  // Un cambio en Soltar llega a los demás dispositivos en segundos, no al volver a abrir la app
  programarSyncPronto(ms = 4000) {
    if (!this.backendAvailable || typeof setTimeout !== 'function') return;
    clearTimeout(this._syncProntoTimer);
    this._syncProntoTimer = setTimeout(() => {
      this._syncProntoTimer = null;
      if (this._syncing) return this.programarSyncPronto(ms);
      this.syncWithBackend(false);
    }, ms);
  }

  // Con la app abierta y a la vista (el ordenador suele estarlo todo el día) se trae lo de los demás
  // cada 2 minutos; antes solo se sincronizaba al abrir la app o al volver a ella.
  iniciarSyncPeriodico() {
    if (this._syncPeriodico) return;
    this._syncPeriodico = setInterval(() => {
      if (document.hidden || !this.backendAvailable || this._syncing) return;
      this.syncWithBackend(false);
    }, 2 * 60 * 1000);
  }

  getDefaultPensadero() {
    return [];
  }

  getSeedData() {
    return {
      settings: { sound: true, vibration: true, theme: 'theme-dark-soft', userName: 'Usuario' },
      pensadero: [],
      inbox: [],
      projects: [],
      notas: [],
      freeformNotes: []
    };
  }

  uid() {
    return 'id-' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);
  }

  getPensaderoItem(target) {
    if (!this.state.pensadero || !target) return null;
    if (typeof target === 'object' && target.id) {
      return this.state.pensadero.find(x => x.id === target.id) || target;
    }
    if (typeof target === 'string') {
      return this.state.pensadero.find(x => x.id === target) || null;
    }
    if (typeof target === 'number') {
      return this.state.pensadero[target] || null;
    }
    return null;
  }

  getPensaderoIndex(target) {
    if (!this.state.pensadero) return -1;
    if (typeof target === 'string') {
      return this.state.pensadero.findIndex(x => x.id === target);
    }
    if (typeof target === 'number') {
      return target;
    }
    return -1;
  }

  daysSince(dateStr) {
    if (!dateStr) return 999;
    const diff = Date.now() - new Date(dateStr).getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  }

  getFreshness(project) {
    if (project.nextActionType === 'esperar') return { class: 'sem-gray', label: 'Esperando respuesta', color: 'text-slate-400', badge: 'bg-slate-500/10 text-slate-400 border-slate-500/20' };
    if (project.nextActionType === 'explorar') return { class: 'sem-blue', label: 'Explorando', color: 'text-sky-400', badge: 'bg-sky-500/10 text-sky-400 border-sky-500/20' };
    if (project.nextActionType === 'decidir') return { class: 'sem-yellow', label: 'Decisión pendiente', color: 'text-amber-400', badge: 'bg-amber-500/10 text-amber-400 border-amber-500/20' };

    const d = this.daysSince(project.lastActivity);
    if (d === 0) return { class: 'sem-green', label: 'Tocado hoy 🔥', color: 'text-emerald-400', badge: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' };
    if (d === 1) return { class: 'sem-green', label: 'Ayer', color: 'text-emerald-400', badge: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' };
    if (d < 4) return { class: 'sem-green', label: `Hace ${d} días`, color: 'text-emerald-400', badge: 'bg-emerald-500/10 text-emerald-400 border-emerald-500/20' };
    if (d < 8) return { class: 'sem-yellow', label: `Hace ${d} días`, color: 'text-amber-400', badge: 'bg-amber-500/10 text-amber-400 border-amber-500/20' };
    return { class: 'sem-red', label: `Hace ${d} días (fresco)`, color: 'text-rose-400', badge: 'bg-rose-500/10 text-rose-400 border-rose-500/20' };
  }

  // --- THEME SYSTEM: CLARO / OSCURO SUAVE / NOCHE ---
  initTheme() {
    const saved = this.state.settings?.theme || 'theme-dark-soft';
    this.setTheme(saved);
  }

  setTheme(themeName) {
    const html = document.documentElement;
    html.classList.remove('theme-light', 'theme-dark-soft', 'theme-dark-deep', 'dark');

    const icon = document.getElementById('theme-icon');
    const themeColorMeta = document.getElementById('theme-color-meta');

    const isLight = (themeName === 'theme-light');
    const activeLogo = isLight ? 'assets/logo_icon_sin_bk.png' : 'assets/logo_dark.png';
    document.querySelectorAll('.app-logo-dynamic').forEach(img => {
      img.src = activeLogo;
    });

    const themeBtn = document.getElementById('theme-btn');

    if (isLight) {
      html.classList.add('theme-light');
      if (icon) icon.textContent = '☀️';
      if (themeBtn) themeBtn.title = 'Tema: Versión Clara (Stitch)';
      if (themeColorMeta) themeColorMeta.setAttribute('content', '#f0f4f9');
    } else if (themeName === 'theme-dark-deep') {
      html.classList.add('theme-dark-deep', 'dark');
      if (icon) icon.textContent = '🌌';
      if (themeBtn) themeBtn.title = 'Tema: Noche Profunda (Void)';
      if (themeColorMeta) themeColorMeta.setAttribute('content', '#0a0e18');
    } else {
      html.classList.add('theme-dark-soft', 'dark');
      if (icon) icon.textContent = '🌙';
      if (themeBtn) themeBtn.title = 'Tema: Versión Media (Cyber-Slate)';
      if (themeColorMeta) themeColorMeta.setAttribute('content', '#171b26');
      themeName = 'theme-dark-soft';
    }

    if (this.state.settings) {
      this.state.settings.theme = themeName;
      this.saveState();
    }
    try { localStorage.setItem('nexus_theme', themeName); } catch (e) {} // lo lee js/arranque.js antes de pintar
    // Con movimiento reducido el orbe no tiene bucle: repintarlo para que adopte el tema
    if (this.shaderEngine && !this.shaderEngine.animId) this.shaderEngine.renderFrame();
  }

  cycleTheme() {
    const current = this.state.settings?.theme || 'theme-dark-soft';
    if (current === 'theme-light') {
      this.setTheme('theme-dark-soft');
    } else if (current === 'theme-dark-soft') {
      this.setTheme('theme-dark-deep');
    } else {
      this.setTheme('theme-light');
    }
  }

  initEventListeners() {
    window.addEventListener('keydown', (e) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        if (e.shiftKey) this.abrirBuscador(); else this.openQuickCapture();
      }
      if ((e.ctrlKey || e.metaKey) && e.shiftKey && e.key.toLowerCase() === 'l') {
        e.preventDefault();
        this.logout();
      }
      if (e.key === 'Escape') {
        this.closeZenMode();
        this.closeAllModals();
        document.querySelectorAll('details.thought-more[open]').forEach(d => d.removeAttribute('open'));
      }
    });

    // Menú "⋯" de las tarjetas: se cierra al elegir una opción o al tocar fuera, y solo uno abierto a la vez
    document.addEventListener('click', (e) => {
      document.querySelectorAll('details.thought-more[open]').forEach(d => {
        const inside = d.contains(e.target);
        const choseOption = inside && e.target.closest('button') && !e.target.closest('summary');
        if (!inside || choseOption) d.removeAttribute('open');
      });
    });

    window.addEventListener('resize', () => this.applyFormFactor());
    this.applyFormFactor();

    // Escritorio: el atajo global de Electron abre la misma captura universal que Ctrl+K
    if (window.electronAPI?.onQuickCapture) {
      window.electronAPI.onQuickCapture(() => this.openQuickCapture());
    }

    // Estado de conexión: reflejarlo al instante y sincronizar al volver la red
    window.addEventListener('online', () => {
      this.checkBackendConnection();
      this.showToast('🌐 Conexión recuperada. Sincronizando…');
    });
    window.addEventListener('offline', () => {
      this.checkBackendConnection();
      this.showToast('📴 Sin conexión. Todo se sigue guardando en este equipo.');
    });

    // Escribiendo en cualquier campo: el orbe baja el ritmo para que el teclado no vaya con retraso
    const alEscribir = () => {
      if (this.shaderEngine && typeof this.shaderEngine.setEscribiendo === 'function') {
        this.shaderEngine.setEscribiendo(typeof HBFoco !== 'undefined' && HBFoco.escribiendo());
      }
    };
    document.addEventListener('focusin', alEscribir);
    document.addEventListener('focusout', () => setTimeout(alEscribir, 0));

    // Al salir de la app (otra app, bloqueo, cerrar): guardar ya lo que se estaba escribiendo
    window.addEventListener('pagehide', () => this.guardarLoPendiente());

    // Pestaña oculta: pausar el orbe (GPU/batería). Al volver: reanudar y revisar el servidor.
    document.addEventListener('visibilitychange', () => {
      if (document.hidden) this.guardarLoPendiente();
      if (document.hidden) {
        // Solo reanudar después si estaba girando (en vistas sin orbe ya está parado a propósito)
        this._orbPausedByVisibility = !!(this.shaderEngine && this.shaderEngine.animId);
        if (this._orbPausedByVisibility) this.shaderEngine.stopLoop();
      } else {
        if (this._orbPausedByVisibility && this.shaderEngine) this.shaderEngine.startLoop();
        this._orbPausedByVisibility = false;
        this.recogerCambiosDelWidget();
        this.checkBackendConnection();
      }
    });

    if ('serviceWorker' in navigator) {
      navigator.serviceWorker.register('./sw.js').catch(err => {
        console.log('SW registration (normal en file://):', err);
      });
      // «Hecho» o «+15 min» en una notificación con la app abierta: traer el cambio ya
      navigator.serviceWorker.addEventListener('message', e => {
        if (e.data && e.data.tipo === 'aviso-resuelto') this.syncWithBackend(false);
      });
    }

    window.addEventListener('popstate', (e) => {
      // If any modal or zen mode is open, close it first
      const openModal = document.querySelector('.fixed.inset-0:not(.hidden)');
      if (openModal && openModal.id !== 'confetti-canvas') {
        this.closeZenMode();
        this.closeAllModals();
        return;
      }
      if (e.state && e.state.view) {
        this.navigate(e.state.view, false);
      } else {
        // Sin estado: un enlace con #vista (p. ej. al tocar un aviso) o, si no, la entrada (Soltar)
        const hashView = window.location.hash.replace('#', '');
        this.navigate(hashView ? this.normalizeView(hashView) : 'soltar', false);
      }
    });

    // Initialize history state on first landing
    // enlaces del correo: «elegir otra contraseña» o «confirma tu correo»
    const restableciendo = this.revisarEnlaceDeRestablecer() || this.revisarEnlaceDeVerificar();
    if (restableciendo || !window.location.hash) {
      window.history.replaceState({ view: this.currentView }, '', `#${this.currentView}`);
    } else {
      const hashView = window.location.hash.replace('#', '');
      // Atajos del manifest que no son vistas: abren su herramienta sobre el Orbe
      if (hashView === 'nexus-ai') setTimeout(() => this.openJarvis(), 300);
      if (hashView === 'dual-widget') setTimeout(() => this.openDualWidgetModal(), 300);
      this.currentView = this.normalizeView(hashView);
      window.history.replaceState({ view: this.currentView }, '', `#${this.currentView}`);
    }

    // Initialize Splash Intro on mobile if not seen yet
    setTimeout(() => this.initSplash(), 100);

    // Contraste del tema claro (no hace nada en los oscuros)
    setTimeout(() => this.initContrastGuard(), 400);
    this.instalarGuardiaBaul();
    this.instalarCierreBaul();

    // Texto compartido desde otra app o acceso directo de captura
    setTimeout(() => this.handleLaunchIntent(), 300);

    // Inicializar botón flotante Nexus IA arrastrable
    setTimeout(() => this.initDraggableNexusFab(), 120);
  }

  // --- DOCK FLOTANTE DUAL [ORBE + NEXUS IA] ARRASTRABLE (TOUCH & MOUSE CON PERSISTENCIA) ---
  // Dock flotante [ORBE | NEXUS IA]: se arrastra desde cualquier punto (manija o botones).
  // Pulsar y soltar sin moverse es un toque normal; si se arrastra, el clic siguiente se anula.
  // El dock va con position: fixed propio (su <aside> es solo el ancla inicial), sin transición
  // mientras se mueve para que no pierda el estilo ni vaya a saltos.
  initDraggableNexusFab() {
    const fab = document.getElementById('universal-nexus-fab');
    if (!fab || fab._hbArrastre) return;
    fab._hbArrastre = true;
    fab.style.touchAction = 'none';

    const MARGEN = 8;
    const colocar = (left, top) => {
      const maxLeft = Math.max(MARGEN, window.innerWidth - fab.offsetWidth - MARGEN);
      const maxTop = Math.max(MARGEN, window.innerHeight - fab.offsetHeight - MARGEN);
      const l = Math.max(MARGEN, Math.min(left, maxLeft));
      const t = Math.max(MARGEN, Math.min(top, maxTop));
      fab.style.position = 'fixed';
      fab.style.left = `${l}px`;
      fab.style.top = `${t}px`;
      fab.style.right = 'auto';
      fab.style.bottom = 'auto';
      return { left: l, top: t };
    };

    // Restaurar posición previa guardada si es válida
    try {
      const pos = JSON.parse(localStorage.getItem('nexus_fab_pos') || 'null');
      if (pos && typeof pos.left === 'number' && typeof pos.top === 'number') colocar(pos.left, pos.top);
    } catch (err) {}

    let activo = null; // { id, x, y, left, top, movido }
    let anularClic = false;

    fab.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      const rect = fab.getBoundingClientRect();
      activo = { id: e.pointerId, x: e.clientX, y: e.clientY, left: rect.left, top: rect.top, movido: false };
    });

    fab.addEventListener('pointermove', (e) => {
      if (!activo || e.pointerId !== activo.id) return;
      const dx = e.clientX - activo.x;
      const dy = e.clientY - activo.y;
      if (!activo.movido) {
        if (Math.hypot(dx, dy) < 6) return;
        activo.movido = true;
        // Capturar solo al empezar a arrastrar: así un toque sigue llegando al botón
        try { fab.setPointerCapture(e.pointerId); } catch (err) {}
        fab.style.transition = 'none';
        fab.classList.add('fab-arrastrando');
      }
      e.preventDefault();
      colocar(activo.left + dx, activo.top + dy);
    });

    const terminar = (e) => {
      if (!activo || e.pointerId !== activo.id) return;
      const movido = activo.movido;
      activo = null;
      try { fab.releasePointerCapture(e.pointerId); } catch (err) {}
      fab.style.transition = '';
      fab.classList.remove('fab-arrastrando');
      if (movido) {
        anularClic = true;
        setTimeout(() => { anularClic = false; }, 350);
        const rect = fab.getBoundingClientRect();
        try { localStorage.setItem('nexus_fab_pos', JSON.stringify({ left: rect.left, top: rect.top })); } catch (err) {}
      }
    };
    fab.addEventListener('pointerup', terminar);
    fab.addEventListener('pointercancel', terminar);

    // Tras arrastrar, el clic que dispara el navegador no debe abrir el Orbe ni Nexus
    fab.addEventListener('click', (e) => {
      if (!anularClic) return;
      anularClic = false;
      e.preventDefault();
      e.stopImmediatePropagation();
    }, true);

    // Auto-clamp en caso de rotación o redimensionamiento de pantalla
    window.addEventListener('resize', () => {
      if (fab.style.position !== 'fixed') return;
      const rect = fab.getBoundingClientRect();
      colocar(rect.left, rect.top);
    });
  }

  openDualWidgetModal() {
    const modal = document.getElementById('modal-dual-widget');
    if (modal) modal.classList.remove('hidden');
  }

  // --- EQUIPO, FORMA Y SESIÓN ---
  ensureDeviceIdentity() {
    let id = localStorage.getItem('nexus_device_id');
    if (!id) {
      const rand = (crypto.randomUUID && crypto.randomUUID()) || ('dev-' + Date.now().toString(36) + Math.random().toString(36).slice(2));
      id = rand.startsWith('dev-') ? rand : ('dev-' + rand);
      localStorage.setItem('nexus_device_id', id);
    }
    this.deviceId = id;
    return id;
  }

  detectFormFactor() {
    if (window.electronAPI && window.electronAPI.isElectron) return 'desktop';
    try {
      if (window.NexusNative && typeof window.NexusNative.isTablet === 'function' && window.NexusNative.isTablet()) {
        return 'tablet';
      }
      if (window.NexusNative && typeof window.NexusNative.getFormFactor === 'function') {
        const nativeForm = window.NexusNative.getFormFactor();
        if (nativeForm === 'tablet' || nativeForm === 'phone') return nativeForm;
      }
    } catch (e) {}
    const coarse = window.matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1;
    const shortSide = Math.min(window.innerWidth, window.innerHeight);
    if (coarse && shortSide >= 600) return 'tablet';
    if (coarse) return 'phone';
    if (window.innerWidth < 720) return 'phone';
    return 'desktop';
  }

  applyFormFactor() {
    const form = this.detectFormFactor();
    document.documentElement.dataset.form = form;
    const labels = { phone: 'Teléfono', tablet: 'Tablet', desktop: 'Escritorio' };
    const chip = document.getElementById('header-device-chip');
    if (chip) chip.textContent = labels[form] || form;
    if (window.electronAPI && window.electronAPI.isElectron) {
      document.documentElement.dataset.electron = '1';
      document.querySelectorAll('.desktop-install-btn').forEach(btn => btn.classList.add('hidden'));
    }
    const deviceLabel = document.getElementById('settings-device-label');
    if (deviceLabel) {
      const id = (this.deviceId || localStorage.getItem('nexus_device_id') || '').slice(0, 18);
      deviceLabel.textContent = `${labels[form] || form} · ${id}`;
    }
  }

  randomToken() {
    const bytes = new Uint8Array(32);
    crypto.getRandomValues(bytes);
    return Array.from(bytes, b => b.toString(16).padStart(2, '0')).join('');
  }

  pinRecord() {
    try { return JSON.parse(localStorage.getItem('nexus_pin_record') || 'null'); }
    catch (e) { return null; }
  }

  hasPin() {
    return !!(this.pinRecord() && this.pinRecord().hash);
  }

  bytesToB64(bytes) {
    let raw = '';
    for (let i = 0; i < bytes.length; i++) raw += String.fromCharCode(bytes[i]);
    return btoa(raw);
  }

  sha256Bytes(bytes) {
    const K = new Uint32Array([
      0x428a2f98,0x71374491,0xb5c0fbcf,0xe9b5dba5,0x3956c25b,0x59f111f1,0x923f82a4,0xab1c5ed5,
      0xd807aa98,0x12835b01,0x243185be,0x550c7dc3,0x72be5d74,0x80deb1fe,0x9bdc06a7,0xc19bf174,
      0xe49b69c1,0xefbe4786,0x0fc19dc6,0x240ca1cc,0x2de92c6f,0x4a7484aa,0x5cb0a9dc,0x76f988da,
      0x983e5152,0xa831c66d,0xb00327c8,0xbf597fc7,0xc6e00bf3,0xd5a79147,0x06ca6351,0x14292967,
      0x27b70a85,0x2e1b2138,0x4d2c6dfc,0x53380d13,0x650a7354,0x766a0abb,0x81c2c92e,0x92722c85,
      0xa2bfe8a1,0xa81a664b,0xc24b8b70,0xc76c51a3,0xd192e819,0xd6990624,0xf40e3585,0x106aa070,
      0x19a4c116,0x1e376c08,0x2748774c,0x34b0bcb5,0x391c0cb3,0x4ed8aa4a,0x5b9cca4f,0x682e6ff3,
      0x748f82ee,0x78a5636f,0x84c87814,0x8cc70208,0x90befffa,0xa4506ceb,0xbef9a3f7,0xc67178f2
    ]);
    const rotr = (x, n) => (x >>> n) | (x << (32 - n));
    const bitLen = bytes.length * 8;
    const padded = new Uint8Array(((bytes.length + 9 + 63) >> 6) << 6);
    padded.set(bytes);
    padded[bytes.length] = 0x80;
    const view = new DataView(padded.buffer);
    const hi = Math.floor(bitLen / 0x100000000);
    view.setUint32(padded.length - 8, hi, false);
    view.setUint32(padded.length - 4, bitLen >>> 0, false);
    let h0=0x6a09e667,h1=0xbb67ae85,h2=0x3c6ef372,h3=0xa54ff53a,h4=0x510e527f,h5=0x9b05688c,h6=0x1f83d9ab,h7=0x5be0cd19;
    const w = new Uint32Array(64);
    for (let i = 0; i < padded.length; i += 64) {
      for (let t = 0; t < 16; t++) w[t] = view.getUint32(i + t * 4, false);
      for (let t = 16; t < 64; t++) {
        const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
        const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
        w[t] = (w[t - 16] + s0 + w[t - 7] + s1) >>> 0;
      }
      let a=h0,b=h1,c=h2,d=h3,e=h4,f=h5,g=h6,h=h7;
      for (let t = 0; t < 64; t++) {
        const s1 = rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25);
        const ch = (e & f) ^ (~e & g);
        const temp1 = (h + s1 + ch + K[t] + w[t]) >>> 0;
        const s0 = rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22);
        const maj = (a & b) ^ (a & c) ^ (b & c);
        const temp2 = (s0 + maj) >>> 0;
        h=g; g=f; f=e; e=(d + temp1) >>> 0; d=c; c=b; b=a; a=(temp1 + temp2) >>> 0;
      }
      h0=(h0+a)>>>0; h1=(h1+b)>>>0; h2=(h2+c)>>>0; h3=(h3+d)>>>0;
      h4=(h4+e)>>>0; h5=(h5+f)>>>0; h6=(h6+g)>>>0; h7=(h7+h)>>>0;
    }
    const out = new Uint8Array(32);
    const outView = new DataView(out.buffer);
    [h0,h1,h2,h3,h4,h5,h6,h7].forEach((v, idx) => outView.setUint32(idx * 4, v, false));
    return out;
  }

  hmacSha256(keyBytes, message) {
    let key = keyBytes;
    if (key.length > 64) key = this.sha256Bytes(key);
    const ipad = new Uint8Array(64);
    const opad = new Uint8Array(64);
    ipad.set(key);
    opad.set(key);
    for (let i = 0; i < 64; i++) {
      ipad[i] ^= 0x36;
      opad[i] ^= 0x5c;
    }
    const innerMsg = new Uint8Array(64 + message.length);
    innerMsg.set(ipad);
    innerMsg.set(message, 64);
    const inner = this.sha256Bytes(innerMsg);
    const outerMsg = new Uint8Array(64 + inner.length);
    outerMsg.set(opad);
    outerMsg.set(inner, 64);
    return this.sha256Bytes(outerMsg);
  }

  async pbkdf2Bytes(password, salt, iterations) {
    const block = new Uint8Array(salt.length + 4);
    block.set(salt);
    block[salt.length + 3] = 1;
    let u = this.hmacSha256(password, block);
    const out = new Uint8Array(u);
    for (let i = 1; i < iterations; i++) {
      u = this.hmacSha256(password, u);
      for (let j = 0; j < out.length; j++) out[j] ^= u[j];
      if (i % 250 === 0) await new Promise(resolve => setTimeout(resolve, 0));
    }
    return out;
  }

  async hashPin(pin, saltB64, iterations) {
    const password = new TextEncoder().encode(String(pin));
    const salt = saltB64
      ? Uint8Array.from(atob(saltB64), c => c.charCodeAt(0))
      : crypto.getRandomValues(new Uint8Array(16));
    const rounds = iterations || (crypto.subtle ? 100000 : 8000);
    let digest = null;
    if (crypto.subtle && rounds >= 50000) {
      try {
        const key = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);
        const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: rounds, hash: 'SHA-256' }, key, 256);
        digest = new Uint8Array(bits);
      } catch (e) {
        digest = null;
      }
    }
    if (!digest) digest = await this.pbkdf2Bytes(password, salt, rounds);
    return { salt: this.bytesToB64(salt), hash: this.bytesToB64(digest), rounds };
  }

  async storePin(pin) {
    const record = await this.hashPin(pin);
    localStorage.setItem('nexus_pin_record', JSON.stringify(record));
  }

  async verifyPin(pin) {
    const record = this.pinRecord();
    if (!record) return true;
    const next = await this.hashPin(pin, record.salt, record.rounds);
    if (next.hash.length !== record.hash.length) return false;
    let diff = 0;
    for (let i = 0; i < next.hash.length; i++) diff |= next.hash.charCodeAt(i) ^ record.hash.charCodeAt(i);
    return diff === 0;
  }

  lockoutRemaining() {
    const until = parseInt(localStorage.getItem('nexus_pin_lock_until') || '0', 10);
    return Math.max(0, until - Date.now());
  }

  registerPinFailure() {
    const fails = parseInt(localStorage.getItem('nexus_pin_fails') || '0', 10) + 1;
    localStorage.setItem('nexus_pin_fails', String(fails));
    if (fails >= 5) {
      const wait = Math.min(300, 15 * Math.pow(2, fails - 5)) * 1000;
      localStorage.setItem('nexus_pin_lock_until', String(Date.now() + wait));
    }
    return fails;
  }

  clearPinFailures() {
    localStorage.removeItem('nexus_pin_fails');
    localStorage.removeItem('nexus_pin_lock_until');
  }

  setLoginError(message) {
    const el = document.getElementById('login-error');
    if (!el) return;
    if (!message) {
      el.classList.add('hidden');
      el.textContent = '';
      return;
    }
    el.textContent = message;
    el.classList.remove('hidden');
  }

  // --- SISTEMA DE AUTENTICACIÓN, CREDENCIALES & SEGURIDAD ESCRITORIO ---
  // El cliente ya no guarda contraseñas: el backend valida con bcrypt y emite un token de sesión.
  installAuthFetch() {
    if (window.__nexusAuthFetchInstalled) return;
    window.__nexusAuthFetchInstalled = true;
    const nativeFetch = window.fetch.bind(window);
    const ownHosts = new Set([window.location.hostname || 'localhost', 'localhost', '127.0.0.1']);
    const isOwnApi = (url) => {
      try {
        const u = new URL(url, window.location.href);
        return ownHosts.has(u.hostname) && (u.pathname.startsWith('/api/') || u.pathname.startsWith('/nexus/'));
      } catch (e) { return false; }
    };
    window.fetch = async (input, init = {}) => {
      const url = typeof input === 'string' ? input : (input && input.url) || '';
      const ours = isOwnApi(url);
      const isLogin = ours && url.includes('/api/auth/login');
      const token = localStorage.getItem('nexus_session_token');
      if (ours && !isLogin && token) {
        const headers = new Headers(init.headers || (input instanceof Request ? input.headers : undefined));
        if (!headers.has('Authorization')) headers.set('Authorization', `Bearer ${token}`);
        init = { ...init, headers };
      }
      const res = await nativeFetch(input, init);
      if (ours && !isLogin && res.status === 401) this.handleSessionExpired();
      return res;
    };
  }

  clearLocalSession() {
    localStorage.removeItem('nexus_session_token');
    localStorage.removeItem('nexus_session_expires');
    this.enlazarWidgetNativo(); // sin sesión: el widget de Android deja de pedir datos al servidor
  }

  handleSessionExpired() {
    if (this._sessionExpiredShown) return;
    this._sessionExpiredShown = true;
    this.clearLocalSession();
    this.baulUnlocked = false;
    this.bloquearBaulSeguro();
    this.showLogin();
    this.showToast('🔐 Tu sesión expiró o no es válida. Inicia sesión de nuevo.');
  }

  async migrateLegacySecrets() {
    // Versiones anteriores guardaban la contraseña y el PIN en claro.
    localStorage.removeItem('nexus_auth_pass');
    localStorage.removeItem('nexus_auth_user');
    localStorage.removeItem('nexus_baul_code'); // el Baúl ya no usa PIN: se abre con una frase
  }

  isDesktopApp() {
    const factor = this.detectFormFactor();
    return factor === 'desktop' || !!window.electronAPI?.isElectron || window.innerWidth >= 1024;
  }

  toggleLoginPasswordVisibility() {
    const input = document.getElementById('login-password-input');
    const text = document.getElementById('login-pwd-toggle-text');
    if (!input) return;
    if (input.type === 'password') {
      input.type = 'text';
      if (text) text.textContent = 'Ocultar';
    } else {
      input.type = 'password';
      if (text) text.textContent = 'Ver';
    }
  }

  // --- GESTIÓN DE SESIÓN PERSISTENTE (MULTIDÍA) & INTRO VIDEO ---
  initSplash() {
    this.migrateLegacySecrets().catch(() => {});
    const sessionToken = localStorage.getItem('nexus_session_token');
    const sessionExpires = parseInt(localStorage.getItem('nexus_session_expires') || '0', 10);
    const hasValidSession = sessionToken && sessionToken.length >= 20 && Date.now() < sessionExpires;
    const introSeen = localStorage.getItem('nexus_intro_seen_v1');

    if (hasValidSession) {
      this.applyUserSession();
      return;
    }

    if (!introSeen) {
      this.showSplash();
    } else {
      this.showLogin();
    }
  }

  showSplash() {
    const overlay = document.getElementById('nexus-splash-overlay');
    const video = document.getElementById('nexus-splash-video');
    if (!overlay) return;

    overlay.classList.remove('hidden');
    setTimeout(() => {
      overlay.classList.remove('opacity-0', 'pointer-events-none');
      overlay.classList.add('opacity-100');
    }, 20);

    if (video) {
      video.currentTime = 0;
      video.muted = true;
      video.play().catch(e => console.log('Video autoplay:', e));
      video.onended = () => {
        this.dismissSplash();
      };
    }
  }

  dismissSplash() {
    const overlay = document.getElementById('nexus-splash-overlay');
    const video = document.getElementById('nexus-splash-video');
    if (video) {
      video.pause();
    }
    if (overlay) {
      overlay.classList.add('opacity-0', 'pointer-events-none');
      overlay.classList.remove('opacity-100');
      setTimeout(() => {
        overlay.classList.add('hidden');
      }, 700);
    }
    localStorage.setItem('nexus_intro_seen_v1', 'true');

    // Si no hay sesión válida, pasar a la pantalla de login
    const sessionToken = localStorage.getItem('nexus_session_token');
    const sessionExpires = parseInt(localStorage.getItem('nexus_session_expires') || '0', 10);
    const sessionOk = sessionToken && sessionToken.length >= 20 && Date.now() < sessionExpires;
    if (!sessionOk) setTimeout(() => this.showLogin(), 250);
  }

  showLogin() {
    const overlay = document.getElementById('nexus-login-overlay');
    if (!overlay) return;
    const userInput = document.getElementById('login-username-input');
    const passInput = document.getElementById('login-password-input');
    if (userInput) {
      userInput.value = localStorage.getItem('nexus_session_user') || '';
    }
    if (passInput) passInput.value = '';
    this.setLoginError('');
    this.prepararOpcionesDeAcceso();
    overlay.classList.remove('hidden');
    setTimeout(() => {
      overlay.classList.remove('opacity-0', 'pointer-events-none');
      overlay.classList.add('opacity-100');
      if (passInput) passInput.focus();
    }, 20);
  }

  async handleLoginSubmit(e) {
    if (e) e.preventDefault();
    const userInput = document.getElementById('login-username-input');
    const passInput = document.getElementById('login-password-input');
    const remember = document.getElementById('login-remember-session')?.checked ?? true;
    const userName = (userInput && userInput.value.trim()) || '';
    const password = (passInput && passInput.value) || '';

    let session;
    try {
      const res = await fetch(`${this.API_BASE}/auth/login`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ username: userName, password, remember })
      });
      if (res.status === 401) {
        session = null;
      } else if (res.status === 403 || res.status === 429) {
        // Cuenta en pausa o demasiados intentos: el servidor explica qué pasa
        let datos = null;
        try { datos = await res.json(); } catch (err) {}
        this.setLoginError((datos && datos.error) || 'No se pudo entrar. Prueba en un minuto.');
        return;
      } else if (!res.ok) {
        throw new Error(`HTTP ${res.status}`);
      } else {
        session = await res.json();
      }
    } catch (err) {
      this.setLoginError('No se pudo contactar con el servidor. Revisa tu conexión e inténtalo de nuevo.');
      return;
    }

    if (!session || !session.token) {
      this.setLoginError('Usuario o contraseña incorrectos.');
      if (passInput) {
        passInput.value = '';
        passInput.focus();
      }
      if ('vibrate' in navigator && this.state?.settings?.vibration) {
        try { navigator.vibrate([40, 60, 40]); } catch(err) {}
      }
      return;
    }

    if (passInput) passInput.value = '';
    if (!(await this.guardarSesion(session))) return;
    this.triggerDopamineReward();
    if (this.shaderEngine) this.shaderEngine.pulseShockwave();
    this.showToast(`Bienvenido, ${session.username}. Sesión activa.`);
  }

  hideLogin() {
    const overlay = document.getElementById('nexus-login-overlay');
    if (!overlay) return;
    overlay.classList.add('opacity-0', 'pointer-events-none');
    overlay.classList.remove('opacity-100');
    setTimeout(() => overlay.classList.add('hidden'), 500);
  }

  // --- GUÍA DE BIENVENIDA ---
  maybeStartOnboarding() {
    if (localStorage.getItem('nexus_tour_done_v1')) return;
    setTimeout(() => this.startOnboarding(), 700);
  }

  startOnboarding() {
    // Se marca al abrir: aparece una sola vez y se puede repetir desde Ajustes
    localStorage.setItem('nexus_tour_done_v1', 'true');
    this._onboardingStep = 0;
    this.renderOnboardingStep();
    this.openModal('modal-onboarding');
  }

  getOnboardingSteps() {
    const legend = SMOKE_VISIBLE_KEYS.map(k => SMOKE_PALETTE[k]).map(c => `
      <li class="flex items-start gap-2">
        <span class="w-3 h-3 mt-0.5 rounded-full shrink-0 border border-white/20" style="background:${c.hex}"></span>
        <span><strong>${c.icon} ${c.name}</strong> <span class="theme-text-muted">— ${c.desc}</span></span>
      </li>`).join('');
    return [
      {
        title: '🫧 Vacía la mente',
        html: `<p>Mantén pulsado el orbe para <strong>hablar</strong>, o escribe abajo y pulsa <strong>Soltar</strong>.</p>
               <p class="theme-text-muted">No tienes que ordenar nada ahora. Primero sacarlo de la cabeza; clasificar viene después.</p>
               ${window.electronAPI?.quickCaptureShortcut ? `<p class="text-xs">⌨️ Desde cualquier aplicación: <kbd class="px-1.5 py-0.5 rounded bg-slate-800 font-mono">${window.electronAPI.quickCaptureShortcut}</kbd> abre la captura rápida.</p>` : ''}`
      },
      {
        title: '🎨 Cinco colores, los pone Nexus',
        html: `<p>Nexus colorea cada pensamiento solo. Si se equivoca, toca otro color y lo recordará.</p>
               <ul class="space-y-1.5 text-xs max-h-64 overflow-y-auto pr-1">${legend}</ul>`
      },
      {
        title: '🎯 Un paso, no una lista',
        html: `<p>En <strong>Ahora</strong> ves solo la siguiente acción. Pulsa <strong>Empezar</strong> y listo. Como máximo hay <strong>3 tareas en foco</strong> a la vez.</p>
               <p class="theme-text-muted">Tus tareas, proyectos, ideas e historial están en <strong>Repasar</strong>. Al terminar, haz <strong>Checkout</strong>: anota qué avanzaste y dónde retomar mañana.</p>`
      }
    ];
  }

  renderOnboardingStep() {
    const steps = this.getOnboardingSteps();
    const i = Math.max(0, Math.min(this._onboardingStep || 0, steps.length - 1));
    const body = document.getElementById('onboarding-body');
    if (body) body.innerHTML = `<h3 class="text-lg font-display font-bold">${steps[i].title}</h3>${steps[i].html}`;
    const progress = document.getElementById('onboarding-progress');
    if (progress) progress.textContent = `Paso ${i + 1} de ${steps.length}`;
    const prev = document.getElementById('onboarding-prev');
    if (prev) prev.classList.toggle('invisible', i === 0);
    const next = document.getElementById('onboarding-next');
    if (next) next.textContent = i === steps.length - 1 ? 'Empezar' : 'Siguiente';
  }

  nextOnboardingStep() {
    if ((this._onboardingStep || 0) >= this.getOnboardingSteps().length - 1) {
      this.finishOnboarding();
      return;
    }
    this._onboardingStep = (this._onboardingStep || 0) + 1;
    this.renderOnboardingStep();
  }

  prevOnboardingStep() {
    this._onboardingStep = Math.max(0, (this._onboardingStep || 0) - 1);
    this.renderOnboardingStep();
  }

  finishOnboarding() {
    localStorage.setItem('nexus_tour_done_v1', 'true');
    this.closeModal('modal-onboarding');
  }

  applyUserSession() {
    const userName = localStorage.getItem('nexus_session_user') || this.state.settings?.userName || '';
    const userBadge = document.getElementById('header-username-badge');
    if (userBadge) userBadge.textContent = userName;
    this.maybeStartOnboarding();
    this.refrescarSesion(); // js/app/features/cuentas.js: nueva caducidad (se alarga sola) y rol
    // Resumen del día (una vez al día); se espera a que carguen los datos
    setTimeout(() => { try { this.maybeShowBriefing(); } catch (e) {} }, 2500);
    // Un bloque de foco que seguía en marcha al cerrar la app (js/app/features/temporizador.js)
    try { this.restaurarTemporizador(); } catch (e) {}
    // Más tarde y de uno en uno: ofrecer cerrar el día o la revisión semanal (acompanamiento.js)
    setTimeout(() => { try { this.ofrecerRutinas(); } catch (e) {} }, 20000);
  }

  // Cerrar sesión y cambiar usuario o contraseña: js/app/features/cuentas.js

  // Cambiar la frase del Baúl: se abre con la actual y todo se vuelve a cifrar con la nueva
  async saveBaulCodeFromSettings() {
    if (!(await this.pedirFraseBaul())) return;
    await this.abrirBaulEnMemoria();
    if (this.baulNoAbiertos > 0) {
      this.avisar(`Hay ${this.baulNoAbiertos} elemento(s) cifrados con otra frase. Ábrelos con esa frase antes de cambiarla, o se perderían.`);
      return this._cerrarBaulSiFuera();
    }
    const nueva = await this.pedirTexto({ titulo: 'Nueva frase del Baúl', mensaje: `Al menos ${BaulCore.FRASE_MIN} caracteres. Si la olvidas, no se puede recuperar.`, tipo: 'password', aceptar: 'Siguiente', validar: v => BaulCore.validarFrase(v) });
    if (nueva === null) return this._cerrarBaulSiFuera();
    const repetida = await this.pedirTexto({ titulo: 'Repite la nueva frase', tipo: 'password', aceptar: 'Cambiar', validar: v => (v === nueva ? '' : 'No coincide con la nueva frase.') });
    if (repetida === null) return this._cerrarBaulSiFuera();
    if (!(await this.cambiarFraseBaul(nueva))) { this.avisar('No se pudo cambiar la frase.'); return this._cerrarBaulSiFuera(); }
    await this._cerrarBaulSiFuera();
    this.showToast('🔐 Frase del Baúl cambiada. Todo está cifrado con la nueva.');
  }

  setBaulCierre(minutos) {
    if (!this.state.settings) this.state.settings = {};
    this.state.settings.baulCierreMin = Number(minutos) || 5;
    this.saveState();
    this.showToast(`🔒 El Baúl se cerrará tras ${this.baulMinutosCierre()} min sin usarlo.`);
  }

  async _cerrarBaulSiFuera() {
    if (this.currentView !== 'baul') await this.bloquearBaulSeguro();
  }

  refreshSecuritySettings() {
    const userInp = /** @type {HTMLInputElement|null} */ (document.getElementById('settings-auth-user'));
    if (userInp) userInp.value = localStorage.getItem('nexus_session_user') || '';
    const cierre = /** @type {HTMLSelectElement|null} */ (document.getElementById('settings-baul-cierre'));
    if (cierre) cierre.value = String(this.baulMinutosCierre());
  }

  refreshPinSettings() {
    this.refreshSecuritySettings();
  }

  // --- SECCIÓN "BAÚL" (PENSAMIENTOS Y PROYECTOS CONFIDENCIALES) ---
  // Baúl cifrado: se abre con una frase (U1). Ver js/app/features/baul-cifrado.js
  openBaul() {
    if (this.baulUnlocked && this.baulAbierto()) {
      this.navigate('baul');
      return;
    }
    const primera = !this.baulTieneFrase();
    const inp = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-pin-input'));
    const rep = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-pin-repetir'));
    if (inp) inp.value = '';
    if (rep) { rep.value = ''; rep.classList.toggle('hidden', !primera); }
    const err = document.getElementById('baul-unlock-error');
    if (err) { err.textContent = ''; err.classList.add('hidden'); }
    const hint = document.getElementById('baul-unlock-hint');
    if (hint) {
      hint.textContent = primera
        ? `Crea una frase de al menos ${BaulCore.FRASE_MIN} caracteres. Todo lo del Baúl se cifra con ella. Si la olvidas, no se puede recuperar: apúntala en un lugar seguro.`
        : 'Escribe la frase de tu Baúl.';
    }
    const boton = document.getElementById('baul-unlock-boton');
    if (boton) boton.textContent = primera ? 'Crear y abrir' : 'Abrir';
    this.openModal('modal-baul-unlock');
    setTimeout(() => { if (inp) inp.focus(); }, 100);
  }

  async submitBaulUnlock() {
    const inp = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-pin-input'));
    const rep = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-pin-repetir'));
    const err = document.getElementById('baul-unlock-error');
    const frase = (inp && inp.value) || '';
    const fallo = texto => {
      if (err) { err.textContent = texto; err.classList.remove('hidden'); }
      if (inp) inp.focus();
    };
    const primera = !this.baulTieneFrase();
    if (primera) {
      const error = BaulCore.validarFrase(frase);
      if (error) return fallo(error);
      if (!rep || rep.value !== frase) return fallo('Las dos frases no coinciden.');
    }
    const espera = this.baulEsperaRestante();
    if (espera) return fallo(`Demasiados intentos. Espera ${espera} s y vuelve a probar.`);
    const boton = document.getElementById('baul-unlock-boton');
    if (boton) boton.textContent = 'Abriendo…';
    const ok = await this.intentarFraseBaul(frase);
    if (boton) boton.textContent = primera ? 'Crear y abrir' : 'Abrir';
    if (!ok) {
      if (inp) inp.value = '';
      if ('vibrate' in navigator && this.state?.settings?.vibration) {
        try { navigator.vibrate([40, 60, 40]); } catch (e) {}
      }
      const tras = this.baulEsperaRestante();
      return fallo(tras ? `Frase incorrecta. Espera ${tras} s antes de volver a probar.` : 'Frase incorrecta.');
    }
    this.baulUnlocked = true;
    this._baulUltimaActividad = Date.now();
    this.baulBusqueda = '';
    this.closeModal('modal-baul-unlock');
    this.showToast(primera ? '🔐 Baúl creado. Todo lo que guardes aquí se cifra con tu frase.' : '🔓 Baúl abierto.');
    this.navigate('baul');
  }

  async lockBaul({ automatico = false } = {}) {
    const estabaDentro = this.currentView === 'baul';
    this.baulUnlocked = false;
    // Una nota del Baúl abierta en el editor se cierra antes de cifrar
    const nota = this.notaAbiertaId && typeof this.buscarNota === 'function' ? this.buscarNota(this.notaAbiertaId) : null;
    if (nota && nota.inBaul) this.cerrarNota();
    await this.bloquearBaulSeguro();
    this.showToast(automatico ? '🔒 El Baúl se cerró solo para protegerlo.' : '🔒 Baúl cerrado.');
    if (estabaDentro) this.navigate('repasar');
  }

  buscarEnBaul(texto) {
    this.baulBusqueda = String(texto || '');
    const container = this.viewTarget();
    if (container) this.renderViewBaul(container);
    const inp = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-buscar'));
    if (inp) { inp.focus(); inp.setSelectionRange(inp.value.length, inp.value.length); }
  }

  setBaulTab(tab) {
    this.baulTab = tab;
    const container = this.viewTarget();
    if (container) this.renderViewBaul(container);
  }

  // Lo que se escribe en el campo del Baúl se guarda como nota privada (las notas tienen editor, listas y búsqueda)
  async saveBaulThought() {
    const inp = /** @type {HTMLInputElement|null} */ (document.getElementById('baul-thought-input'));
    if (!inp || !inp.value.trim()) return;
    if (!(await this.pedirFraseBaul())) return; // sin frase no se cifraría: no se guarda en claro
    const nota = NotasCore.crear({ kind: 'nota', text: inp.value.trim() });
    inp.value = '';
    nota.inBaul = true;
    this.state.notas = this.state.notas || [];
    this.state.notas.push(nota);
    this.notaCambiada(nota, { meta: true });
    this.showToast('🔒 Guardado en el Baúl.');
    this._refrescarBaul();
    setTimeout(() => document.getElementById('baul-thought-input')?.focus(), 30);
  }

  async sendThoughtToBaul(id) {
    const item = (this.state.pensadero || []).find(x => x.id === id);
    if (!item || !(await this.pedirFraseBaul())) return;
    item.inBaul = true;
    await this._guardarEnBaulYCerrar();
    this.render();
    this.showToast('🔒 Guardado cifrado en el Baúl.');
  }

  // Cifra lo recién movido al Baúl y, si no se está dentro del Baúl, lo vuelve a cerrar
  async _guardarEnBaulYCerrar() {
    this.saveState();
    await this.resellarBaul();
    await this._cerrarBaulSiFuera();
    if (this.backendAvailable && !this._syncing) this.syncWithBackend(false);
  }

  async createBaulProjectPrompt() {
    const name = await this.pedirTexto({ titulo: 'Nuevo proyecto privado', placeholder: 'Nombre', aceptar: 'Crear' });
    if (!name || !name.trim()) return;
    if (!(await this.pedirFraseBaul())) return;
    if (!this.state.projects) this.state.projects = [];
    this.state.projects.push({
      id: this.uid(),
      name: name.trim(),
      emoji: '🔒',
      color: '#d97706',
      status: 'activo',
      energy: 'alta',
      objective: '',
      inBaul: true,
      createdAt: new Date().toISOString(),
      tasks: []
    });
    this.baulTab = 'proyectos';
    this.saveState();
    this._refrescarBaul();
  }

  async sendProjectToBaul(id) {
    const p = (this.state.projects || []).find(x => x.id === id);
    if (!p || !(await this.pedirFraseBaul())) return;
    // Lo que estaba en foco sale del foco: en el Baúl no se ve y no debe ocupar el límite
    for (const t of p.tasks || []) {
      if (t.column === 'enfoco') { t.column = 'proximo'; t.updatedAt = new Date().toISOString(); }
    }
    p.inBaul = true;
    await this._guardarEnBaulYCerrar();
    this.render();
    this.showToast(`🔒 "${p.name}" guardado cifrado en el Baúl.`);
  }

  async addBaulProjectTaskPrompt(projectId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    if (!p) return;
    const title = await this.pedirTexto({ titulo: 'Nueva tarea', aceptar: 'Añadir' });
    if (!title || !title.trim()) return;
    if (!p.tasks) p.tasks = [];
    p.tasks.push({ id: this.uid(), title: title.trim(), column: 'buzon', createdAt: new Date().toISOString() });
    this.saveState();
    this._refrescarBaul();
  }

  toggleBaulTaskDone(projectId, taskId, isDone) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    const t = p && (p.tasks || []).find(x => x.id === taskId);
    if (!t) return;
    t.column = isDone ? 'victorias' : 'buzon';
    t.updatedAt = new Date().toISOString();
    this.saveState();
    if (isDone) this.triggerDopamineReward();
    this._refrescarBaul();
  }

  async crearNotaEnBaul(kind) {
    if (!(await this.pedirFraseBaul())) return;
    const nota = NotasCore.crear({ kind });
    nota.inBaul = true;
    this.state.notas = this.state.notas || [];
    this.state.notas.push(nota);
    this._notaRecienCreada = nota.id;
    this.notaCambiada(nota, { meta: true });
    this.abrirNota(nota.id);
  }

  // ¿Coincide un elemento del Baúl con lo buscado? (solo en memoria, con el Baúl abierto)
  _baulCoincide(textos) {
    const q = (this.baulBusqueda || '').trim().toLowerCase();
    if (!q) return true;
    return textos.some(t => String(t || '').toLowerCase().includes(q));
  }

  renderViewBaul(container) {
    if (!this.baulUnlocked || !this.baulAbierto()) {
      this.baulUnlocked = false;
      this.openBaul();
      return;
    }
    const esc = t => this.escapeHtml(String(t ?? ''));
    const todosPensamientos = (this.state.pensadero || []).filter(x => x && x.inBaul);
    const todosProyectos = (this.state.projects || []).filter(p => p && p.inBaul);
    const todasNotas = NotasCore.visibles(this.state.notas || [], { baul: true });
    const total = todosPensamientos.length + todosProyectos.length + todasNotas.length;

    const pensamientos = todosPensamientos.filter(x => this._baulCoincide([x.content]));
    const notas = todasNotas.filter(n => this._baulCoincide([n.title, n.text, ...(n.items || []).map(i => i && i.text)]));
    const proyectos = todosProyectos.filter(p => this._baulCoincide([p.name, p.objective, ...(p.tasks || []).map(t => t && t.title)]));

    if (this.baulTab !== 'proyectos' || !todosProyectos.length) this.baulTab = 'notas';
    const boton = 'min-h-[44px] px-3.5 rounded-xl text-xs font-semibold border theme-border theme-card-subtle hover:border-amber-400/60 transition';
    const icono = 'min-h-[44px] min-w-[44px] rounded-xl theme-card-subtle border theme-border text-sm transition';
    const pestaña = (tab, texto) => `<button data-on-click="${accion('setBaulTab', tab)}" class="min-h-[40px] px-4 rounded-xl text-xs font-bold transition ${this.baulTab === tab ? 'bg-amber-500/20 border border-amber-500/40' : 'theme-text-muted theme-card-subtle'}" role="tab" aria-selected="${this.baulTab === tab}">${texto}</button>`;

    const tarjetaPensamiento = item => `
      <div class="break-inside-avoid mb-3 p-3.5 rounded-2xl theme-card border theme-border space-y-2">
        <p class="text-sm leading-relaxed whitespace-pre-wrap break-words">${esc(item.content)}</p>
        <div class="flex items-center justify-between gap-2">
          <span class="text-[11px] theme-text-muted">${item.createdAt ? esc(new Date(item.createdAt).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })) : ''}</span>
          <div class="flex gap-1.5">
            <button data-on-click="${accion('unbaulThought', item.id)}" class="${boton}" title="Sacar del Baúl (queda sin cifrar, en Soltar)">📤 Sacar</button>
            <button data-on-click="${accion('deleteBaulThought', item.id)}" class="${icono} text-rose-400" title="Borrar" aria-label="Borrar">🗑️</button>
          </div>
        </div>
      </div>`;

    const vistaNotas = () => {
      const hay = notas.length + pensamientos.length;
      if (!hay) {
        return `<div class="p-8 text-center rounded-2xl border border-dashed theme-border theme-card-subtle theme-text-muted">
          <span class="text-3xl block mb-2">🔒</span>
          <p class="font-semibold text-sm">${this.baulBusqueda ? 'Nada coincide con la búsqueda.' : 'Aquí nada se ve sin tu frase.'}</p>
          ${this.baulBusqueda ? '' : '<p class="text-xs mt-1">Escribe arriba lo que quieras guardar. También puedes mandar notas, ideas y proyectos con «🔒 Al Baúl».</p>'}
        </div>`;
      }
      return `<div class="columns-1 sm:columns-2 gap-3">${notas.map(n => this.renderNotaCard(n)).join('')}${pensamientos.map(tarjetaPensamiento).join('')}</div>`;
    };

    const vistaProyectos = () => proyectos.length === 0
      ? `<p class="p-6 text-center text-sm theme-text-muted">Nada coincide con la búsqueda.</p>`
      : proyectos.map(p => `
        <div class="p-4 rounded-3xl theme-card border theme-border space-y-3">
          <div class="flex items-start justify-between gap-3">
            <div class="flex items-center gap-3 min-w-0">
              <span class="text-2xl">${esc(p.emoji || '💼')}</span>
              <div class="min-w-0">
                <h3 class="font-display font-bold text-base break-words">${esc(p.name)}</h3>
                ${p.objective ? `<p class="text-xs theme-text-muted mt-0.5">${esc(p.objective)}</p>` : ''}
              </div>
            </div>
            <div class="flex items-center gap-1.5 shrink-0">
              <button data-on-click="${accion('unbaulProject', p.id)}" class="${boton}" title="Sacar del Baúl (queda sin cifrar, en Proyectos)">📤 Sacar</button>
              <button data-on-click="${accion('deleteProject', p.id)}" class="${icono} text-rose-400" title="Borrar proyecto" aria-label="Borrar proyecto">🗑️</button>
            </div>
          </div>
          <div class="space-y-1.5">
            ${(p.tasks || []).map(t => `
              <div class="flex items-center justify-between gap-2 pl-2 rounded-xl theme-card-subtle border theme-border text-sm">
                <label class="flex items-center gap-2.5 py-2 flex-1 min-w-0 cursor-pointer">
                  <input type="checkbox" ${t.column === 'victorias' ? 'checked' : ''} data-on-change="${accion('toggleBaulTaskDone', p.id, t.id, '$checked')}" class="h-[18px] w-[18px] shrink-0 accent-amber-500" />
                  <span class="break-words ${t.column === 'victorias' ? 'line-through theme-text-muted' : ''}">${esc(t.title)}</span>
                </label>
                <button data-on-click="${accion('deleteTaskWithUndo', p.id, t.id)}" class="min-h-[40px] min-w-[40px] theme-text-muted hover:text-rose-400" title="Quitar tarea" aria-label="Quitar tarea">✕</button>
              </div>`).join('')}
            <button data-on-click="${accion('addBaulProjectTaskPrompt', p.id)}" class="${boton} w-full">+ Tarea</button>
          </div>
        </div>`).join('');

    container.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-4 py-2">
        <div class="flex items-center justify-between gap-3">
          <div class="min-w-0">
            <h1 class="text-xl sm:text-2xl font-display font-extrabold">🔒 Baúl</h1>
            <p class="text-xs theme-text-muted mt-0.5">Cifrado con tu frase. Se cierra solo tras ${this.baulMinutosCierre()} min sin usarlo.</p>
          </div>
          <button data-on-click="${accion('lockBaul')}" class="min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-sm shrink-0 transition active:scale-95">Cerrar</button>
        </div>

        ${this.baulNoAbiertos ? `<p class="text-xs rounded-xl px-3 py-2 border border-amber-500/40 bg-amber-500/10" role="alert">No se pudieron abrir ${this.baulNoAbiertos} elemento(s). Si cambiaste la frase en otro dispositivo, cierra el Baúl y ábrelo con la nueva.</p>` : ''}

        <div class="flex gap-2">
          <input type="text" id="baul-thought-input" placeholder="Escribe algo privado…" aria-label="Escribe algo privado"
            data-on-enter="${accion('saveBaulThought')}"
            class="flex-1 min-w-0 min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm focus:outline-none focus:border-amber-400" />
          <button data-on-click="${accion('saveBaulThought')}" class="min-h-[44px] px-4 rounded-xl bg-amber-600 hover:bg-amber-500 text-slate-950 font-bold text-sm shrink-0 transition">Guardar</button>
        </div>
        <div class="flex flex-wrap gap-2">
          <button data-on-click="${accion('crearNotaEnBaul', 'lista')}" class="${boton}">+ Lista</button>
          <button data-on-click="${accion('createBaulProjectPrompt')}" class="${boton}">+ Proyecto</button>
          ${total > 10 ? `<input type="search" id="baul-buscar" value="${esc(this.baulBusqueda || '')}" placeholder="Buscar en el Baúl" aria-label="Buscar en el Baúl"
            data-on-input="${accion('buscarEnBaul', '$value')}"
            class="flex-1 min-w-[10rem] min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm focus:outline-none focus:border-amber-400" />` : ''}
        </div>

        ${todosProyectos.length ? `<div class="flex gap-2" role="tablist">${pestaña('notas', `Notas y listas (${notas.length + pensamientos.length})`)}${pestaña('proyectos', `Proyectos (${proyectos.length})`)}</div>` : ''}

        ${this.baulTab === 'proyectos' ? `<div class="space-y-3">${vistaProyectos()}</div>` : vistaNotas()}
      </div>
    `;
  }

  // --- SÍNTESIS DE RUIDO MARRÓN FOCUS (WEB AUDIO API) ---
  toggleBrownNoise() {
    if (this.isNoisePlaying) {
      this.stopBrownNoise();
    } else {
      this.playBrownNoise();
    }
  }

  playBrownNoise() {
    try {
      if (!this.audioCtx) {
        this.audioCtx = new (window.AudioContext || window.webkitAudioContext)();
      }
      if (this.audioCtx.state === 'suspended') {
        this.audioCtx.resume();
      }

      // Optimizado: buffer de 3 segundos en loop (ahorra 70% de memoria y sample calculations)
      const bufferSize = 3 * this.audioCtx.sampleRate;
      const noiseBuffer = this.audioCtx.createBuffer(1, bufferSize, this.audioCtx.sampleRate);
      const output = noiseBuffer.getChannelData(0);

      let lastOut = 0.0;
      for (let i = 0; i < bufferSize; i++) {
        const white = Math.random() * 2 - 1;
        output[i] = (lastOut + (0.02 * white)) / 1.02;
        lastOut = output[i];
        output[i] *= 3.5; // Compensate volume
      }

      this.brownNoiseNode = this.audioCtx.createBufferSource();
      this.brownNoiseNode.buffer = noiseBuffer;
      this.brownNoiseNode.loop = true;

      const gainNode = this.audioCtx.createGain();
      // El deslizador de volumen de «Ahora» actúa sobre este nodo (setNoiseVolume)
      const volumen = Number.isFinite(this.noiseVolume) ? this.noiseVolume : 0.65;
      gainNode.gain.setValueAtTime(volumen * 0.12, this.audioCtx.currentTime);
      this.brownGainNode = gainNode;

      this.brownNoiseNode.connect(gainNode);
      gainNode.connect(this.audioCtx.destination);

      this.brownNoiseNode.start();
      this.isNoisePlaying = true;
      this.updateNoiseUI(true);
    } catch (e) {
      console.error("Error al iniciar audio:", e);
    }
  }

  stopBrownNoise() {
    if (this.brownNoiseNode) {
      try {
        this.brownNoiseNode.stop();
        this.brownNoiseNode.disconnect();
      } catch (e) {}
      this.brownNoiseNode = null;
    }
    this.isNoisePlaying = false;
    this.updateNoiseUI(false);
  }

  updateNoiseUI(playing) {
    const stateText = playing ? 'ON 🟢' : 'OFF';
    const barBtn = document.getElementById('bar-noise-state');
    const zenBtn = document.getElementById('zen-noise-state');
    if (barBtn) {
      barBtn.textContent = stateText;
      barBtn.className = playing ? 'font-bold text-emerald-400' : 'font-bold text-slate-400';
    }
    if (zenBtn) {
      zenBtn.textContent = stateText;
      zenBtn.className = playing ? 'font-bold text-emerald-400' : 'font-bold text-slate-400';
    }
    // Animated Frequency Wave bars in Stitch Zen view
    const waveBars = document.getElementById('zen-wave-bars');
    if (waveBars) {
      waveBars.querySelectorAll('span').forEach(sp => {
        if (playing) {
          sp.classList.add('animate-pulse');
          sp.classList.remove('opacity-30');
        } else {
          sp.classList.remove('animate-pulse');
          sp.classList.add('opacity-30');
        }
      });
    }
  }

  // --- MODO ZEN / HIPERFOCO ---
  openZenMode(project, taskTitle) {
    this.zenProjectId = project?.id || null;
    const overlay = document.getElementById('zen-overlay');
    document.getElementById('zen-project-tag').textContent = `${project.emoji || '🎯'} ${project.name}`;
    document.getElementById('zen-task-title').textContent = taskTitle || project.nextAction || 'Enfoque en tarea';
    overlay.classList.add('active');

    // Sincronizar temporizador
    this.updateTimerDisplay();
    if (!this.timer.isRunning) {
      this.startPauseTimer();
    }
  }

  closeZenMode() {
    const overlay = document.getElementById('zen-overlay');
    if (overlay) overlay.classList.remove('active');
    // Si no, todos los minutos de foco posteriores irían a este proyecto (el bloque ya guarda el suyo)
    this.zenProjectId = null;
    if (this.isNoisePlaying) {
      this.toggleBrownNoise();
    }
  }

  completeZenTask() {
    const projectId = this.zenProjectId || this.getFocusProjectId();
    this.closeZenMode();
    this.triggerDopamineReward();
    if (projectId) this.openCheckout(projectId);
  }

  // --- BACKEND SPRING BOOT SYNC ---
  async checkBackendConnection() {
    if (!navigator.onLine) {
      this.setOfflineStatus();
      return;
    }
    const badge = document.getElementById('backend-status-badge');
    const pill = document.getElementById('sync-status-pill');
    const text = document.getElementById('sync-status-text');

    try {
      const res = await fetch(`${this.API_BASE}/projects`, { method: 'GET', headers: { 'Accept': 'application/json' } });
      if (res.ok) {
        this.backendAvailable = true;
        this.enlazarWidgetNativo();
        if (badge) {
          badge.textContent = '🟢 Conectado';
          badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-emerald-500/20 text-emerald-400 border border-emerald-500/30';
        }
        if (text) text.textContent = 'Nube';
        if (pill) {
          pill.className = 'text-[9px] font-mono font-bold px-2 py-0.2 rounded-full border border-emerald-500/30 bg-emerald-500/10 text-emerald-400 flex items-center gap-1';
          pill.title = 'Conectado a la API: Los datos se sincronizan con la nube';
        }

        if (!this._syncing) this.syncWithBackend(false);
        return;
      }
    } catch (e) {}

    this.setOfflineStatus();
  }

  setOfflineStatus() {
    const badge = document.getElementById('backend-status-badge');
    const pill = document.getElementById('sync-status-pill');
    const text = document.getElementById('sync-status-text');
    this.backendAvailable = false;
    if (badge) {
      badge.textContent = '🟡 Local Offline';
      badge.className = 'px-2 py-0.5 rounded-full text-[10px] font-mono font-bold bg-amber-500/20 text-amber-400 border border-amber-500/30';
    }
    if (text) text.textContent = 'Local';
    if (pill) {
      pill.className = 'text-[9px] font-mono font-bold px-2 py-0.2 rounded-full border border-amber-500/30 bg-amber-500/10 text-amber-400 flex items-center gap-1';
      pill.title = 'Guardado de forma segura en este aparato (offline)';
    }
  }

  isoTime(value) {
    if (!value) return 0;
    const time = new Date(value).getTime();
    return Number.isFinite(time) ? time : 0;
  }

  // Unión por id, la más reciente primero. Las de antes tenían otro id en el servidor: misma frase y
  // siguiente paso a menos de una hora es la misma sesión (se queda la del servidor).
  mezclarLogsProyecto(locales, remotos) {
    const remotas = (Array.isArray(remotos) ? remotos : []).filter(l => l && l.id);
    const ids = new Set(remotas.map(l => l.id));
    const t = v => new Date(v).getTime() || 0;
    const igual = (a, b) => a.achievement === b.achievement && (a.nextStep || '') === (b.nextStep || '') && Math.abs(t(a.date) - t(b.date)) < 3600000;
    const soloAqui = (Array.isArray(locales) ? locales : []).filter(l => l && !ids.has(l.id) && !remotas.some(r => igual(r, l)));
    return [...remotas, ...soloAqui].sort((a, b) => t(b.date) - t(a.date));
  }

  // Lo que llega de otro dispositivo no es un cambio de este: antes, al guardar, stampChangedEntities lo
  // veía distinto y le ponía la hora de aquí. Así una copia vieja parecía la más nueva, pisaba lo editado
  // en otro equipo y los dispositivos se reenviaban lo mismo sin fin.
  mergeRemoteIntoLocal(data) {
    if (!data) return;
    this.stampChangedEntities(); // lo editado aquí y aún sin guardar conserva su hora
    this._mezclarRemoto(data);
    this.captureEntitySignatures();
  }

  _mezclarRemoto(data) {
    const demoIds = new Set(['p-focusflow', 'p-cytohelix', 'p-cytocore', 'proj_focusflow', 'proj_cytohelix', 'proj_cytocore']);
    if (!this.state.projects) this.state.projects = [];
    if (!this.state.pensadero) this.state.pensadero = [];
    if (!this.state.inbox) this.state.inbox = [];

    // Lo borrado en otro dispositivo (marcas del servidor) se quita aquí también; si no, se re-subiría
    const deleted = data.deleted || {};
    if (Array.isArray(deleted.projects) && deleted.projects.length) {
      const ids = new Set(deleted.projects);
      this.state.projects = this.state.projects.filter(p => !p || !ids.has(p.id));
    }
    if (Array.isArray(deleted.tasks) && deleted.tasks.length) {
      const ids = new Set(deleted.tasks);
      for (const p of this.state.projects) if (p && Array.isArray(p.tasks)) p.tasks = p.tasks.filter(t => !t || !ids.has(t.id));
    }
    const pensaderoBorrado = new Set(Array.isArray(deleted.pensadero) ? deleted.pensadero : []);
    if (pensaderoBorrado.size) {
      this.state.pensadero = this.state.pensadero.filter(item => !item || !pensaderoBorrado.has(item.id));
    }

    for (const remote of data.projects || []) {
      if (!remote || !remote.id) continue;
      if (demoIds.has(remote.id) || this.isPendingDelete('project', remote.id)) continue;
      let local = this.state.projects.find(p => p.id === remote.id);
      if (!local) {
        this.state.projects.push(remote);
        continue;
      }
      const remoteNewer = this.isoTime(remote.updatedAt || remote.lastActivity) > this.isoTime(local.updatedAt || local.lastActivity);
      // Las sesiones cerradas se unen por id: una hecha sin red en este equipo no desaparece
      const logs = this.mezclarLogsProyecto(local.logs, remote.logs);
      if (remoteNewer) {
        const tasks = local.tasks || [];
        Object.assign(local, remote, { tasks, logs });
      } else if (Array.isArray(remote.logs)) local.logs = logs;
      const byId = new Map((local.tasks || []).filter(t => t && t.id).map(t => [t.id, t]));
      for (const remoteTask of remote.tasks || []) {
        if (!remoteTask || !remoteTask.id || this.isPendingDelete('task', remoteTask.id)) continue;
        const localTask = byId.get(remoteTask.id);
        if (!localTask) {
          if (!local.tasks) local.tasks = [];
          local.tasks.push(remoteTask);
        } else if (this.isoTime(remoteTask.updatedAt) > this.isoTime(localTask.updatedAt)) {
          Object.assign(localTask, remoteTask);
        }
      }
    }

    for (const remote of data.pensadero || []) {
      if (!remote || !remote.id || remote.id.startsWith('pens_init_') || remote.id.startsWith('demo_')) continue;
      if (this.isPendingDelete('pensadero', remote.id) || pensaderoBorrado.has(remote.id)) continue;
      const content = (remote.content || '').trim();
      if (!content) continue;
      const local = this.state.pensadero.find(item => item.id === remote.id);
      if (!local) this.state.pensadero.push(remote);
      else if (this.isoTime(remote.updatedAt) > this.isoTime(local.updatedAt)) Object.assign(local, remote);
    }

    for (const remote of data.inbox || []) {
      if (!remote || !remote.id) continue;
      if (!this.state.inbox.some(item => item.id === remote.id)) this.state.inbox.push(remote);
    }
    if (Array.isArray(data.notas)) {
      this.state.notas = NotasCore.mezclarListas(this.state.notas, data.notas);
      this.publicarNotasEnWidget();
      // El editor abierto también recibe lo que cambió en otro dispositivo (sin quitar el foco al campo)
      if (this.notaAbiertaId && !this._notaArrastrando && typeof this.renderNotaEditor === 'function') {
        if (typeof HBFoco !== 'undefined') HBFoco.preservar(() => this.renderNotaEditor());
        else this.renderNotaEditor();
      }
    }
    this.mezclarModulosRemotos(data);
    if (typeof this.cleanDuplicateThoughts === 'function') this.cleanDuplicateThoughts();
  }

  async syncWithBackend(showNotification = true) {
    if (this._syncing) return;
    // Mientras se puede deshacer una importación, nada sube al servidor (el Deshacer sería solo de este equipo)
    if (this._syncPausaHasta && Date.now() < this._syncPausaHasta) {
      setTimeout(() => { if (!this._syncing) this.syncWithBackend(false); }, this._syncPausaHasta - Date.now() + 500);
      return;
    }
    this._syncing = true;
    if (!this.backendAvailable) {
      await this.checkBackendConnection();
      if (!this.backendAvailable) {
        this._syncing = false;
        if (showNotification) this.showToast('El servidor no está disponible. Todo sigue guardado en este equipo.');
        return;
      }
    }

    const pillText = document.getElementById('sync-status-text');
    if (pillText) pillText.textContent = 'Sincronizando';
    try {
      const syncStart = Date.now();
      await this.flushDeletionQueue();
      const pull = await fetch(`${this.API_BASE}/sync`, { headers: { 'Accept': 'application/json' } });
      let remoteEmpty = false;
      if (pull.ok) {
        const remote = await pull.json();
        this.aplicarVaciadoRemoto(remote.wipedAt);
        remoteEmpty = !(remote.projects || []).length && !(remote.pensadero || []).length;
        this.mergeRemoteIntoLocal(remote);
        if (this.baulAbierto()) await this.abrirBaulEnMemoria();
      }

      // Completo si nunca se hizo, cada 24 h o si el servidor viene vacío (BD nueva o restaurada)
      const localHasData = (this.state.projects || []).length || (this.state.pensadero || []).length;
      const full = !this.state.lastFullSyncAt || syncStart - this.state.lastFullSyncAt > 864e5 || (remoteEmpty && localHasData);
      const since = full ? 0 : (this.state.lastSyncAt || 0);
      if (this._baulClave) await this.resellarBaul(); // lo recién creado en el Baúl sale ya cifrado
      const payload = {
        deviceId: this.deviceId || localStorage.getItem('nexus_device_id'),
        wipeSeen: this.state.wipeSeen || null,
        deviceLabel: document.documentElement.dataset.form || 'unknown',
        projects: this.sinBaulEnClaro(this.changedSince(this.state.projects, since)),
        inbox: this.changedSince(this.state.inbox, since),
        pensadero: this.sinBaulEnClaro(this.changedSince(this.state.pensadero, since)),
        notas: this.sinBaulEnClaro(this.changedSince(this.state.notas, since)),
        modulos: this.cambiosDeModulos(since)
      };
      const res = await fetch(`${this.API_BASE}/sync`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload, (k, v) => this.reemplazoBaul(k, v))
      });
      if (!res.ok) throw new Error('sync ' + res.status);
      const data = await res.json();
      if (this.aplicarVaciadoRemoto(data.wipedAt)) return; // lo enviado era de antes del vaciado
      this.mergeRemoteIntoLocal(data);
      if (this.baulAbierto()) await this.abrirBaulEnMemoria();
      this.state.lastSyncAt = syncStart;
      if (full) this.state.lastFullSyncAt = syncStart;
      this.saveState();
      this.renderCuandoNoEscriba();
      if (pillText) pillText.textContent = 'En todos';
      if (showNotification) this.showToast('Listo. Este equipo quedó al día con los demás.');
      if (typeof this.refrescarSuscripcionAgenda === 'function') this.refrescarSuscripcionAgenda(); // calendario conectado, cada 15 min como mucho
    } catch (err) {
      console.warn('Fallo al sincronizar con backend:', err);
      if (pillText) pillText.textContent = 'Solo aquí';
      if (showNotification) this.showToast('Sigue guardado en este equipo. La red falló un momento.');
    } finally {
      this._syncing = false;
    }
  }

  renderColorPickers() {
    const container = document.getElementById('project-color-picker');
    if (!container) return;
    container.innerHTML = this.colors.map(c => `
      <button type="button" data-on-click="${accion('selectProjectColor', c)}" class="color-chip w-7 h-7 rounded-full transition-all" style="background-color: ${c};" data-color="${c}" aria-label="Color ${c}" title="${c}"></button>
    `).join('');
  }

  selectProjectColor(color) {
    // Acepta solo #rrggbb: el valor acaba en estilos en línea
    if (!/^#[0-9a-f]{6}$/i.test(String(color || ''))) return;
    color = color.toLowerCase();
    document.getElementById('project-form-color').value = color;
    const custom = document.getElementById('project-form-color-custom');
    if (custom && custom.value.toLowerCase() !== color) custom.value = color;
    const hex = document.getElementById('project-form-color-hex');
    if (hex) hex.textContent = color;
    document.querySelectorAll('.color-chip').forEach(btn => {
      const on = btn.getAttribute('data-color') === color;
      // Anillo con separación: se ve igual en tema claro y oscuro
      btn.style.boxShadow = on ? `0 0 0 2px var(--bg-card), 0 0 0 4px ${color}` : 'none';
      btn.style.transform = on ? 'scale(1.1)' : '';
      btn.setAttribute('aria-pressed', String(on));
    });
    this.updateProjectFormPreview();
  }

  // Vista previa del formulario de proyecto: refleja emoji, nombre, descripción y color al escribir
  updateProjectFormPreview() {
    const val = id => (document.getElementById(id)?.value || '').trim();
    const box = document.getElementById('project-form-preview');
    if (!box) return;
    const color = val('project-form-color') || '#10b981';
    box.style.borderLeft = `6px solid ${color}`;
    box.style.background = `color-mix(in srgb, ${color} 10%, var(--bg-card-subtle))`;
    const set = (id, text) => { const el = document.getElementById(id); if (el) el.textContent = text; };
    set('project-form-preview-emoji', val('project-form-emoji') || '⚡');
    set('project-form-preview-name', val('project-form-name') || 'Nuevo proyecto');
    set('project-form-preview-desc', val('project-form-description') || val('project-form-objective') || 'Sin descripción');
  }

  updateBadges() {
    // Modo calma: sin números acumulados. Solo un punto discreto si hay pensamientos sin clasificar.
    const unsorted = (this.state.pensadero || []).filter(x => !x.inBaul && (!x.category || x.category === 'humo_general')).length;
    ['pensadero-count-badge', 'pensadero-count-mobile'].forEach(id => {
      const el = document.getElementById(id);
      if (el) el.classList.toggle('hidden', unsorted <= 0);
    });
    this.renderStickyRedAlert();
  }

  renderStickyRedAlert() {
    const bar = document.getElementById('sticky-red-alert-bar');
    if (!bar) return;
    const redItems = (this.state.pensadero || []).filter(item => 
      !item.inBaul && (item.category === 'humo_rojo' || item.category === 'duda') && !item.isResolved
    );

    if (redItems.length === 0) {
      bar.className = 'hidden';
      bar.innerHTML = '';
      return;
    }

    const topRed = redItems[0];
    // Aviso tranquilo: sin rojo parpadeante ni contador de "fuegos" (principio Sin culpa).
    // Informa de lo que tiene fecha y ofrece hacerlo o verlo; nada más.
    const otros = redItems.length - 1;
    bar.className = 'aviso-urgente sticky top-16 z-40 px-4 py-2 text-xs flex flex-wrap items-center justify-between gap-2';
    bar.innerHTML = `
      <div class="flex items-center gap-2 min-w-0">
        <span class="text-base" aria-hidden="true">📌</span>
        <span class="font-semibold text-xs sm:text-sm line-clamp-1">${this.escapeHtml(topRed.content)}</span>
        ${otros > 0 ? `<span class="text-[11px] theme-text-muted shrink-0">y ${otros} más con fecha</span>` : ''}
      </div>
      <div class="flex items-center gap-1.5">
        <button data-on-click="${accion('resolveRedSmoke', topRed.id)}" class="px-3 py-1 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white font-bold text-xs transition flex items-center gap-1" title="Ya está" aria-label="Ya está">
          <span>✓</span> Hecho
        </button>
        <button data-on-click="${accion('syncRedSmokeToGoogle', topRed.id, encodeURIComponent(topRed.content))}" class="px-2.5 py-1 rounded-xl theme-card-subtle border theme-border text-xs font-semibold transition" title="Agendar" aria-label="Agendar">
          📅
        </button>
        <button data-on-click="${accion('verHumoRojoEnPensadero')}" class="px-2.5 py-1 rounded-xl theme-card-subtle border theme-border text-xs font-semibold transition">
          Ver
        </button>
      </div>
    `;
  }

  resolveRedSmoke(id) {
    const item = (this.state.pensadero || []).find(it => it.id === id);
    if (item) {
      item.isResolved = true;
      this.saveState();
      this.render();
      if (this.shaderEngine) {
        this.shaderEngine.setSmokeState('humo_blanco');
        this.shaderEngine.pulseShockwave();
      }
      this.showToast("✓ Fuego atendido y apagado.");
    }
  }

  // --- NAVIGATION (4 DESTINOS TDAH) ---
  // Alias y lista blanca de vistas. Secciones: soltar / ahora / repasar (repasar agrupa varias vistas en fichas).
  normalizeView(viewName) {
    const alias = { listas: 'notas', keep: 'notas', zen: 'ahora', pensadero: 'soltar', orbe: 'soltar', gadget: 'soltar', kanban: 'hacer', tareas: 'hacer', pendientes: 'hacer' };
    let v = alias[viewName] || viewName;
    if (v === 'repasar') v = this.lastRepasarTab();
    // El Baúl bloqueado nunca se pinta vacío: se pide el PIN y se queda en la última ficha
    if (v === 'baul' && !this.baulUnlocked) {
      setTimeout(() => this.openBaul(), 0);
      v = this.lastRepasarTab();
    }
    const known = ['soltar', 'ahora', ...NexusHiveBrainApp.REPASAR_VIEWS];
    return known.includes(v) ? v : 'soltar';
  }

  navigate(viewName, pushHistory = true) {
    viewName = this.normalizeView(viewName);
    if (NexusHiveBrainApp.REPASAR_VIEWS.includes(viewName) && viewName !== 'baul') this.rememberRepasarTab(viewName);
    const navKey = NexusHiveBrainApp.REPASAR_VIEWS.includes(viewName) ? 'repasar' : viewName;

    // Auto-bloqueo del Baúl al salir a cualquier otra pantalla
    if (viewName !== 'baul') {
      if (this.baulUnlocked) this.bloquearBaulSeguro(); // salir del Baúl lo deja cerrado y cifrado
      this.baulUnlocked = false;
    }

    if (this.currentView !== viewName && pushHistory) {
      window.history.pushState({ view: viewName }, '', `#${viewName}`);
    }
    this.currentView = viewName;

    // Salir del Lienzo deja de estar en pantalla completa (si no, la página se quedaría sin desplazarse)
    if (viewName !== 'freeform' && this.freeform && this.freeform.completo) {
      this.freeform.completo = false;
      this._lienzoCompletoEnHistorial = false;
      document.body.classList.remove('lienzo-completo');
    }

    // Si salimos de soltar, detener el loop del shader para ahorrar 85% de GPU y batería
    if (viewName !== 'soltar' && viewName !== 'pensadero' && viewName !== 'orbe' && this.shaderEngine) {
      this.shaderEngine.stopLoop();
    }

    // Subtítulo dinámico en el Header
    const sub = document.getElementById('header-view-subtitle');
    if (sub) {
      const titles = {
        soltar: '🔮 Soltar',
        ahora: '🎯 Ahora',
        hacer: '🗂️ Repasar · Tareas',
        mas: '🗂️ Repasar · Ajustes',
        notas: '📝 Listas y notas',
        baul: '🔒 Baúl',
        hoy: '💼 Proyectos',
        freeform: '🎨 Lienzo Freeform',
        bitacora: '📜 Bitácora',
        radar: '💼 Proyectos · Todos'
      };
      sub.textContent = titles[viewName] || this.tituloModulo(viewName) || 'Nexus';
    }

    // Destacar botones en Desktop Nav
    document.querySelectorAll('.nav-btn').forEach(btn => {
      const v = btn.getAttribute('data-view');
      if (v === navKey) {
        btn.classList.add('bg-slate-800', 'text-white', 'border-slate-700');
        btn.classList.remove('theme-text-muted');
      } else {
        btn.classList.remove('bg-slate-800', 'text-white', 'border-slate-700');
        btn.classList.add('theme-text-muted');
      }
    });

    // Destacar botones en Barra Inferior Móvil (4 destinos TDAH)
    document.querySelectorAll('.bnav-btn').forEach(btn => {
      const v = btn.getAttribute('data-view');
      if (v === navKey) {
        btn.classList.add('text-cyan-400', 'font-bold');
        btn.classList.remove('text-slate-400', 'opacity-70');
      } else {
        btn.classList.remove('text-cyan-400', 'font-bold');
        btn.classList.add('text-slate-400', 'opacity-70');
      }
    });

    // Vibración háptica en móvil
    if ('vibrate' in navigator && this.state?.settings?.vibration) {
      try { navigator.vibrate(12); } catch(e) {}
    }

    this.render();
    window.scrollTo({ top: 0, behavior: 'instant' });
  }

  // Repintar sin quitar el foco a quien escribe (js/app/ui/foco.js)
  render() {
    if (typeof HBFoco === 'undefined') return this._renderVista();
    return HBFoco.preservar(() => this._renderVista());
  }

  _renderVista() {
    const container = document.getElementById('app-view');
    if (!container) return;

    const mainContainer = document.querySelector('main');
    if (mainContainer) {
      if (this.currentView === 'soltar' || this.currentView === 'pensadero') {
        mainContainer.className = "flex-1 w-full max-w-full min-w-0 p-2 sm:p-4 pb-28 xl:pb-6 min-h-[calc(100dvh-4.25rem)] flex flex-col";
        container.className = "flex-1 flex flex-col h-full w-full max-w-full min-w-0 fade-enter";
      } else if (this.currentView === 'ahora' || this.currentView === 'zen') {
        mainContainer.className = "flex-1 max-w-2xl w-full mx-auto min-w-0 p-3 sm:p-6 pb-28 xl:pb-8";
        container.className = "w-full max-w-full min-w-0 fade-enter";
      } else {
        mainContainer.className = "flex-1 max-w-7xl w-full mx-auto min-w-0 p-3 sm:p-6 pb-28 xl:pb-8";
        container.className = "w-full max-w-full min-w-0 fade-enter";
      }
    }

    this.updateBadges();
    this.publicarAhoraEnWidget();
    if (typeof this.publicarModulosEnWidget === 'function') this.publicarModulosEnWidget();

    let target = container;
    if (NexusHiveBrainApp.REPASAR_VIEWS.includes(this.currentView)) {
      target = this.renderRepasarShell(container, this.currentView);
    }

    switch (this.currentView) {
      case 'ahora':
      case 'zen':
        this.renderViewAhora(target);
        break;
      case 'soltar':
      case 'pensadero':
        this.renderViewSoltar(target);
        break;
      case 'hacer':
      case 'kanban':
      case 'tareas':
      case 'pendientes':
        this.renderViewHacer(target);
        break;
      case 'mas':
        this.renderViewMas(target);
        break;
      case 'notas':
        this.renderViewNotas(target);
        break;
      case 'hoy':
        this.renderViewHoy(target);
        break;
      case 'freeform':
        this.renderViewFreeform(target);
        break;
      case 'bitacora':
        this.renderViewBitacora(target);
        break;
      case 'radar':
        this.renderViewRadar(target);
        break;
      case 'baul':
        this.renderViewBaul(target);
        break;
      default:
        // Fichas de los módulos opcionales (js/app/features/modulos.js)
        if (!this.renderVistaModulo(target)) this.renderViewAhora(target);
    }
  }

  // Vistas que viven como fichas dentro de "Repasar"
  static get REPASAR_VIEWS() {
    return ['hacer', 'notas', 'hoy', 'freeform', 'bitacora', 'radar', 'baul', 'mas', ...ModulosCore.vistas()];
  }

  // Contenedor donde pinta la vista actual (dentro de Repasar es el panel bajo las fichas)
  viewTarget() {
    return document.getElementById('repasar-panel') || document.getElementById('app-view');
  }

  lastRepasarTab() {
    try {
      const v = localStorage.getItem('nexus_repasar_tab');
      if (v && v !== 'baul' && NexusHiveBrainApp.REPASAR_VIEWS.includes(v)) return v;
    } catch (e) {}
    return 'hacer';
  }

  rememberRepasarTab(view) {
    try { localStorage.setItem('nexus_repasar_tab', view); } catch (e) {}
  }

  // --- AUTO-CLASIFICACIÓN NEXUS ---
  // Tipos que devuelve /thought (Gemini o heurístico) -> color del Pensadero
  static get NEXUS_TYPE_TO_SMOKE() {
    return {
      intrusivo: 'humo_blanco',
      urgente: 'humo_rojo',
      idea_proyecto: 'humo_dorado',
      deep_work: 'humo_azul',
      habito: 'humo_verde',
      contacto: 'humo_purpura',
      finanzas: 'humo_naranja',
      hibernacion: 'humo_ceniza',
      tarea: 'humo_tarea'
    };
  }
}

// Los módulos de js/app/ añaden sus métodos a la clase con esta función.
// Igual que un método de clase (no enumerable); falla si un nombre se repite,
// porque en una clase el segundo método taparía al primero sin avisar.
function defineAppMethods(methods) {
  for (const [name, descriptor] of Object.entries(Object.getOwnPropertyDescriptors(methods))) {
    if (Object.prototype.hasOwnProperty.call(NexusHiveBrainApp.prototype, name)) {
      throw new Error(`Método duplicado en NexusHiveBrainApp: ${name}`);
    }
    Object.defineProperty(NexusHiveBrainApp.prototype, name, { ...descriptor, enumerable: false });
  }
}

const ProyectazoApp = NexusHiveBrainApp;
if (typeof window !== 'undefined') {
  window.NexusHiveBrainApp = NexusHiveBrainApp;
  window.ProyectazoApp = ProyectazoApp;
}

let app;
window.addEventListener('DOMContentLoaded', () => {
  app = new NexusHiveBrainApp();
});
