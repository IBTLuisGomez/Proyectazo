const { app, BrowserWindow, Menu, Tray, Notification, nativeImage, screen, globalShortcut, shell, dialog, clipboard, ipcMain } = require('electron');
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');
const servidorLocal = require('./servidor-local');

const APP_NAME = 'Nexus';

// Backend local (python -m server) y servidor de la web en este equipo. Los dos solo en 127.0.0.1.
// El puerto de la web es fijo a propósito: lo guardado en el navegador va ligado al origen (http://127.0.0.1:<puerto>).
const BACKEND_PUERTO = 8081;
const WEB_PUERTO = 47321;

let mainWindow = null;
let servidorWindow = null;
let tray = null;
let pythonProcess = null;
let webLocal = null;
let quitting = false;
// Mientras arranca se abren y cierran ventanas ocultas (datos de file://): eso no debe cerrar la app
let iniciando = true;
// Dirección que carga la ventana: la web local (http://127.0.0.1:47321/) o el servidor que eligió el usuario
let baseUrl = '';

// Atajo global: abre la captura universal (la misma que Ctrl+K) desde cualquier aplicación
const QUICK_CAPTURE_SHORTCUT = 'CommandOrControl+Shift+Space';
// Arranque con el sistema: Windows compara también los argumentos al consultar el estado
const LOGIN_ITEM = { args: ['--oculto'] };

// ---------------- Rutas ----------------
// En desarrollo la web y el servidor están en la carpeta de arriba; en el instalador, en resources/nexus
// (ver "extraResources" en package.json).
function appRoot() {
  return app.isPackaged ? path.join(process.resourcesPath, 'nexus') : path.join(__dirname, '..');
}

function iconFile() {
  return path.join(appRoot(), 'assets', 'logo_icon_sin_bk.png');
}

// El producto se llamó antes «FocusFlow OS»: se sigue usando su carpeta de datos (ventana, datos
// locales de la web) para que nadie pierda nada al actualizar.
function keepUserDataFolder() {
  const appData = app.getPath('appData');
  const previous = ['FocusFlow OS', 'focusflow-os-desktop'].map(name => path.join(appData, name));
  const existing = previous.find(dir => fs.existsSync(dir));
  app.setPath('userData', existing || path.join(appData, APP_NAME));
}

// ---------------- Preferencias ----------------
function prefsFile() {
  return path.join(app.getPath('userData'), 'desktop-prefs.json');
}

function readPrefs() {
  try {
    return JSON.parse(fs.readFileSync(prefsFile(), 'utf8')) || {};
  } catch (err) {
    return {};
  }
}

function writePrefs(prefs) {
  try {
    fs.writeFileSync(prefsFile(), JSON.stringify(prefs));
  } catch (err) {}
}

function updatePrefs(cambios) {
  writePrefs({ ...readPrefs(), ...cambios });
}

/** '' = servidor en este equipo; si no, la dirección del servidor elegido. */
function servidorElegido() {
  return typeof readPrefs().servidor === 'string' ? readPrefs().servidor : '';
}

// ---------------- Captura rápida ----------------
function showQuickCapture() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    mainWindow.webContents.once('did-finish-load', () => mainWindow.webContents.send('nexus:quick-capture'));
    return;
  }
  showWindow();
  mainWindow.webContents.send('nexus:quick-capture');
}

function registerQuickCaptureShortcut() {
  const ok = globalShortcut.register(QUICK_CAPTURE_SHORTCUT, showQuickCapture);
  if (!ok) console.warn(`El atajo ${QUICK_CAPTURE_SHORTCUT} ya lo usa otra aplicación.`);
}

// ---------------- Ventana ----------------
function boundsFile() {
  return path.join(app.getPath('userData'), 'window-bounds.json');
}

function loadBounds() {
  try {
    const raw = JSON.parse(fs.readFileSync(boundsFile(), 'utf8'));
    if (!raw || typeof raw.width !== 'number' || typeof raw.height !== 'number') return null;
    const displays = screen.getAllDisplays();
    const visible = displays.some(display => {
      const area = display.workArea;
      return raw.x >= area.x - 20 && raw.x < area.x + area.width &&
        raw.y >= area.y - 20 && raw.y < area.y + area.height;
    });
    return visible || raw.x === undefined ? raw : null;
  } catch (err) {
    return null;
  }
}

function saveBounds() {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try {
    const bounds = mainWindow.getBounds();
    bounds.isMaximized = mainWindow.isMaximized();
    fs.writeFileSync(boundsFile(), JSON.stringify(bounds));
  } catch (err) {
    console.warn('No se pudo guardar el tamaño de la ventana:', err);
  }
}

function showWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

// Solo la propia app (mismo origen que baseUrl) se abre dentro de la ventana; lo demás va al navegador
function isAppUrl(url) {
  try {
    return !!baseUrl && new URL(url).origin === new URL(baseUrl).origin;
  } catch (err) {
    return false;
  }
}

function openExternal(url) {
  try {
    const target = new URL(url);
    if (['http:', 'https:', 'mailto:'].includes(target.protocol)) shell.openExternal(url);
  } catch (err) {}
}

function createWindow({ hidden = false } = {}) {
  const saved = loadBounds();
  mainWindow = new BrowserWindow({
    width: saved?.width || 1380,
    height: saved?.height || 920,
    x: saved?.x,
    y: saved?.y,
    // Estrecha a propósito: Nexus en media pantalla, al lado del trabajo (la web tiene diseño de móvil)
    minWidth: 380,
    minHeight: 560,
    title: APP_NAME,
    icon: iconFile(),
    backgroundColor: '#0f131d',
    show: false,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      backgroundThrottling: false,
      preload: path.join(__dirname, 'preload.js')
    }
  });

  Menu.setApplicationMenu(null);

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    openExternal(url);
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (isAppUrl(url)) return;
    event.preventDefault();
    openExternal(url);
  });
  // El servidor elegido no responde: ofrecer cambiarlo en vez de dejar una ventana en blanco
  mainWindow.webContents.on('did-fail-load', (event, code, descripcion, url, esPrincipal) => {
    if (!esPrincipal || code === -3) return; // -3: navegación cancelada (normal)
    avisarSinConexion(url);
  });

  mainWindow.loadURL(baseUrl);
  mainWindow.once('ready-to-show', () => {
    if (hidden) return;
    if (saved && saved.isMaximized) mainWindow.maximize();
    mainWindow.show();
  });

  mainWindow.on('resize', saveBounds);
  mainWindow.on('move', saveBounds);
  // Cerrar la ventana la esconde en la bandeja: el atajo global y los avisos siguen vivos.
  // Para salir del todo: icono de la bandeja → «Salir».
  mainWindow.on('close', event => {
    saveBounds();
    if (quitting || !tray) return;
    event.preventDefault();
    mainWindow.hide();
    avisarBandejaUnaVez();
  });
  mainWindow.on('closed', () => {
    mainWindow = null;
  });
}

let avisoSinConexionAbierto = false;
async function avisarSinConexion(url) {
  if (avisoSinConexionAbierto || quitting) return;
  avisoSinConexionAbierto = true;
  const { response } = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
    type: 'warning',
    title: APP_NAME,
    message: 'No encuentro tu Nexus',
    detail: `No responde ${url || baseUrl}.\n\nComprueba que tienes conexión (y que estás en la misma red, si el servidor está en casa).`,
    buttons: ['Reintentar', 'Cambiar servidor…', 'Cerrar'],
    defaultId: 0,
    cancelId: 2,
    noLink: true
  });
  avisoSinConexionAbierto = false;
  if (response === 0 && mainWindow && !mainWindow.isDestroyed()) mainWindow.loadURL(baseUrl);
  if (response === 1) abrirVentanaServidor();
}

// ---------------- «¿Dónde está tu Nexus?» ----------------
function abrirVentanaServidor() {
  if (servidorWindow && !servidorWindow.isDestroyed()) {
    servidorWindow.focus();
    return;
  }
  servidorWindow = new BrowserWindow({
    width: 500,
    height: 400,
    resizable: false,
    minimizable: false,
    maximizable: false,
    title: '¿Dónde está tu Nexus?',
    icon: iconFile(),
    backgroundColor: '#0f131d',
    autoHideMenuBar: true,
    parent: mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() ? mainWindow : undefined,
    modal: !!(mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible()),
    webPreferences: {
      nodeIntegration: false,
      contextIsolation: true,
      sandbox: true,
      preload: path.join(__dirname, 'servidor-preload.js')
    }
  });
  servidorWindow.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  servidorWindow.webContents.on('will-navigate', event => event.preventDefault());
  servidorWindow.loadFile(path.join(__dirname, 'servidor.html'));
  servidorWindow.on('closed', () => {
    servidorWindow = null;
  });
}

function esVentanaServidor(event) {
  return !!(servidorWindow && !servidorWindow.isDestroyed() && event.sender === servidorWindow.webContents);
}

ipcMain.handle('nexus:servidor-actual', event => (esVentanaServidor(event) ? servidorElegido() : ''));

ipcMain.handle('nexus:servidor-guardar', (event, direccion) => {
  if (!esVentanaServidor(event)) return { error: 'No permitido.' };
  let nuevo = '';
  if (String(direccion || '').trim()) {
    nuevo = servidorLocal.normalizarServidor(direccion);
    if (!nuevo) return { error: 'Esa dirección no parece válida. Prueba algo como 192.168.1.20:8000' };
  }
  const antes = servidorElegido();
  updatePrefs({ servidor: nuevo, servidorElegido: true });
  servidorWindow.close();
  if (nuevo !== antes) {
    // El backend local y la web arrancan al iniciar: lo más fiable es volver a abrir la app
    app.relaunch({ args: process.argv.slice(1).filter(a => a !== '--oculto') });
    quitting = true;
    app.quit();
  }
  return { ok: true };
});

// Desde la web (Ajustes → Este dispositivo), solo la ventana principal
ipcMain.on('nexus:abrir-servidor', event => {
  if (mainWindow && !mainWindow.isDestroyed() && event.sender === mainWindow.webContents) abrirVentanaServidor();
});

ipcMain.on('nexus:servidor-cerrar', event => {
  if (esVentanaServidor(event)) servidorWindow.close();
});

// ---------------- Bandeja del sistema ----------------
function avisarBandejaUnaVez() {
  const prefs = readPrefs();
  if (prefs.trayHintShown) return;
  updatePrefs({ trayHintShown: true });
  if (!Notification.isSupported()) return;
  new Notification({
    title: `${APP_NAME} sigue abierto`,
    body: 'Está en la bandeja del sistema, junto al reloj. Ctrl+Shift+Espacio abre la captura rápida.',
    icon: iconFile()
  }).show();
}

function startsWithSystem() {
  return app.getLoginItemSettings(LOGIN_ITEM).openAtLogin;
}

function buildTrayMenu() {
  const items = [
    { label: `Abrir ${APP_NAME}`, click: showWindow },
    { label: 'Captura rápida (Ctrl+Shift+Espacio)', click: showQuickCapture },
    { type: 'separator' },
    { label: 'Cambiar servidor…', click: abrirVentanaServidor }
  ];
  // Arrancar con el sistema: Windows y macOS (en Linux depende del escritorio)
  if (process.platform === 'win32' || process.platform === 'darwin') {
    items.push({
      label: 'Abrir al iniciar sesión',
      type: 'checkbox',
      checked: startsWithSystem(),
      click: item => {
        app.setLoginItemSettings({ openAtLogin: item.checked, ...LOGIN_ITEM });
      }
    });
  }
  items.push({ type: 'separator' });
  items.push({
    label: 'Salir',
    click: () => {
      quitting = true;
      app.quit();
    }
  });
  return Menu.buildFromTemplate(items);
}

function createTray() {
  try {
    const image = nativeImage.createFromPath(iconFile()).resize({ width: 16, height: 16 });
    tray = new Tray(image);
    tray.setToolTip(APP_NAME);
    tray.setContextMenu(buildTrayMenu());
    tray.on('click', showWindow);
  } catch (err) {
    // Sin bandeja (algunos escritorios Linux): cerrar la ventana vuelve a cerrar la app
    tray = null;
  }
}

// ---------------- Backend local ----------------
function backendResponde() {
  return new Promise(resolve => {
    const req = http.get({ host: '127.0.0.1', port: BACKEND_PUERTO, path: '/api/health', timeout: 1500 }, res => {
      res.resume();
      resolve(res.statusCode === 200);
    });
    req.on('timeout', () => req.destroy());
    req.on('error', () => resolve(false));
  });
}

async function esperarBackend(ms) {
  const fin = Date.now() + ms;
  while (Date.now() < fin) {
    if (await backendResponde()) return true;
    if (!pythonProcess) return false; // ya sabemos que no arrancó
    await new Promise(r => setTimeout(r, 500));
  }
  return false;
}

// Python en Windows suele ser «python» o el lanzador «py -3»; en macOS y Linux, «python3»
function candidatosPython() {
  return process.platform === 'win32'
    ? [['python', []], ['py', ['-3']], ['python3', []]]
    : [['python3', []], ['python', []]];
}

function lanzarPython(candidatos, cwd, env) {
  const [orden, previos] = candidatos[0] || [];
  if (!orden) {
    pythonProcess = null;
    return;
  }
  let proceso;
  try {
    proceso = spawn(orden, [...previos, '-m', 'server'], { cwd, env, stdio: ['ignore', 'pipe', 'pipe'], windowsHide: true });
  } catch (err) {
    lanzarPython(candidatos.slice(1), cwd, env);
    return;
  }
  pythonProcess = proceso;
  let resto = '';
  const leer = chunk => {
    resto += chunk.toString('utf8');
    const lineas = resto.split(/\r?\n/);
    resto = lineas.pop() || '';
    for (const linea of lineas) {
      const inicial = servidorLocal.leerUsuarioInicial(linea);
      if (inicial) mostrarUsuarioInicial(inicial);
    }
  };
  proceso.stdout.on('data', leer);
  proceso.stderr.on('data', leer);
  proceso.on('error', err => {
    if (pythonProcess === proceso) pythonProcess = null;
    if (err && err.code === 'ENOENT') lanzarPython(candidatos.slice(1), cwd, env);
  });
  proceso.on('exit', () => {
    if (pythonProcess === proceso) pythonProcess = null;
  });
}

function startBackendService() {
  // Backend único (API + IA): python -m server, solo accesible desde este equipo
  const root = appRoot();
  if (!fs.existsSync(path.join(root, 'server'))) return;
  // Instalado, la carpeta del programa no admite escritura: los datos van a la carpeta del usuario
  const cwd = app.isPackaged ? app.getPath('userData') : root;
  const env = {
    ...process.env,
    NEXUS_HOST: '127.0.0.1',
    PORT: String(BACKEND_PUERTO),
    PYTHONUNBUFFERED: '1', // para leer al momento la contraseña del primer usuario
    PYTHONIOENCODING: 'utf-8'
  };
  if (app.isPackaged) env.PYTHONPATH = [root, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  lanzarPython(candidatosPython(), cwd, env);
}

function stopBackendService() {
  if (pythonProcess && !pythonProcess.killed) {
    try { pythonProcess.kill(); } catch (err) {}
  }
}

// Primera vez: el backend crea el usuario inicial con una contraseña temporal que antes se perdía en la consola
async function mostrarUsuarioInicial({ usuario, clave }) {
  const { response } = await dialog.showMessageBox({
    type: 'info',
    title: APP_NAME,
    message: 'Tu cuenta de Nexus está lista',
    detail: `Usuario: ${usuario}\nContraseña temporal: ${clave}\n\nApúntala o cópiala ahora: no se vuelve a mostrar. Después cámbiala en Ajustes → Cuenta.`,
    buttons: ['Copiar contraseña', 'Ya la apunté'],
    defaultId: 0,
    noLink: true
  });
  if (response === 0) clipboard.writeText(clave);
}

async function avisarBackendCaido() {
  if (quitting) return;
  const { response } = await dialog.showMessageBox(mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined, {
    type: 'warning',
    title: APP_NAME,
    message: 'No pude arrancar Nexus en este equipo',
    detail: 'Para tener el servidor aquí hace falta Python 3 con los paquetes de server/requirements.txt.\n\n' +
      'Puedes seguir igual: lo que apuntes se guarda en este equipo. O conecta con tu servidor de casa o de internet.',
    buttons: ['Seguir en este equipo', 'Conectar a otro servidor…'],
    defaultId: 0,
    cancelId: 0,
    noLink: true
  });
  if (response === 1) abrirVentanaServidor();
}

async function iniciarModoLocal() {
  const yaCorria = await backendResponde();
  if (!yaCorria) startBackendService();
  try {
    webLocal = await servidorLocal.iniciar({ raiz: appRoot(), puerto: WEB_PUERTO, backendPuerto: BACKEND_PUERTO });
  } catch (err) {
    // Puerto ocupado por otra aplicación: se usa otro, pero lo guardado aquí no se verá hasta liberar el 47321
    webLocal = await servidorLocal.iniciar({ raiz: appRoot(), puerto: 0, backendPuerto: BACKEND_PUERTO });
    dialog.showMessageBox({
      type: 'warning',
      title: APP_NAME,
      message: `Otra aplicación usa el puerto ${WEB_PUERTO}`,
      detail: 'Nexus abre igualmente, pero sin lo que guardaste en este equipo. Cierra esa aplicación y vuelve a abrir Nexus para recuperarlo.',
      noLink: true
    });
  }
  baseUrl = `http://127.0.0.1:${webLocal.puerto}/`;
  if (!yaCorria) {
    esperarBackend(20000).then(ok => {
      if (!ok) avisarBackendCaido();
    });
  }
}

// ---------------- Datos de versiones anteriores (file://) ----------------
// Antes la web se abría desde file:// y lo guardado en el navegador quedó en ese origen. La primera vez
// en el origen nuevo se copia (sin la sesión). No se copia IndexedDB: en file:// nunca llegó a usarse
// el servidor, así que el Baúl sincronizado no existía.
function ejecutarEnPaginaOculta(cargar, codigo) {
  return new Promise(resolve => {
    const ventana = new BrowserWindow({ show: false, webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false } });
    const terminar = valor => {
      if (!ventana.isDestroyed()) ventana.destroy();
      resolve(valor);
    };
    ventana.webContents.once('did-finish-load', () => {
      ventana.webContents.executeJavaScript(codigo).then(terminar, () => terminar(null));
    });
    ventana.webContents.once('did-fail-load', () => terminar(null));
    cargar(ventana).catch(() => terminar(null));
  });
}

async function migrarDatosDeArchivo() {
  const prefs = readPrefs();
  if (prefs.migradoDeArchivo || !webLocal) return;
  try {
    const vacia = path.join(app.getPath('userData'), 'nexus-migrar.html');
    fs.writeFileSync(vacia, '<!DOCTYPE html><title>Nexus</title>');
    const json = await ejecutarEnPaginaOculta(v => v.loadFile(vacia),
      '(() => { const o = {}; for (let i = 0; i < localStorage.length; i++) { const k = localStorage.key(i); o[k] = localStorage.getItem(k); } return JSON.stringify(o); })()');
    try { fs.unlinkSync(vacia); } catch (e) {}
    const datos = json ? JSON.parse(json) : {};
    const claves = Object.keys(datos).filter(k => !/^nexus_session_/.test(k));
    if (claves.length) {
      const copia = {};
      claves.forEach(k => { copia[k] = datos[k]; });
      // Solo si el origen nuevo aún está vacío: nunca se pisa lo que ya hay
      await ejecutarEnPaginaOculta(v => v.loadURL(baseUrl.replace(/\/$/, '') + servidorLocal.RUTA_VACIA),
        `(() => { if (localStorage.getItem('nexus_orb_v3')) return false; const d = ${JSON.stringify(copia)};` +
        ' Object.keys(d).forEach(k => localStorage.setItem(k, d[k])); return true; })()');
    }
  } catch (err) {
    console.warn('No se pudieron pasar los datos de la versión anterior:', err);
  }
  updatePrefs({ migradoDeArchivo: true });
}

// ---------------- Arranque ----------------
keepUserDataFolder();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(async () => {
    app.setAppUserModelId('com.nexusorb.focusflow');
    const remoto = servidorElegido();
    if (remoto) {
      baseUrl = remoto;
    } else {
      await iniciarModoLocal();
      await migrarDatosDeArchivo();
    }
    createTray();
    // Al arrancar con el sistema se queda en la bandeja, sin abrir la ventana
    createWindow({ hidden: process.argv.includes('--oculto') && !!tray });
    iniciando = false;
    registerQuickCaptureShortcut();
    // Primera vez: elegir dónde está el servidor (por defecto, este equipo)
    if (!readPrefs().servidorElegido && !process.argv.includes('--oculto')) {
      updatePrefs({ servidorElegido: true }); // se pregunta una vez; luego, desde la bandeja
      abrirVentanaServidor();
    }

    app.on('activate', showWindow);
  });
}

app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopBackendService();
  if (webLocal) {
    try { webLocal.servidor.close(); } catch (err) {}
  }
});

app.on('window-all-closed', () => {
  if (iniciando) return;
  if (process.platform !== 'darwin') app.quit();
});
