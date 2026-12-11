const { app, BrowserWindow, Menu, Tray, Notification, nativeImage, screen, globalShortcut, shell } = require('electron');
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');

const APP_NAME = 'Nexus';

let mainWindow = null;
let tray = null;
let pythonProcess = null;
let quitting = false;

// Atajo global: abre la captura universal (la misma que Ctrl+K) desde cualquier aplicación
const QUICK_CAPTURE_SHORTCUT = 'CommandOrControl+Shift+Space';

// ---------------- Rutas ----------------
// En desarrollo la web y el servidor están en la carpeta de arriba; en el instalador, en resources/nexus
// (ver "extraResources" en package.json).
function appRoot() {
  return app.isPackaged ? path.join(process.resourcesPath, 'nexus') : path.join(__dirname, '..');
}

function indexFile() {
  return path.join(appRoot(), 'index.html');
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

// Solo la propia app se abre dentro de la ventana; cualquier enlace externo va al navegador
function isAppUrl(url) {
  try {
    const target = new URL(url);
    if (target.protocol !== 'file:') return false;
    const file = path.normalize(decodeURIComponent(target.pathname).replace(/^\/([A-Za-z]:)/, '$1'));
    return file.startsWith(path.normalize(appRoot()));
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
    minWidth: 1024,
    minHeight: 680,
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

  mainWindow.loadFile(indexFile());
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

// ---------------- Bandeja del sistema ----------------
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

function avisarBandejaUnaVez() {
  const prefs = readPrefs();
  if (prefs.trayHintShown) return;
  writePrefs({ ...prefs, trayHintShown: true });
  if (!Notification.isSupported()) return;
  new Notification({
    title: `${APP_NAME} sigue abierto`,
    body: 'Está en la bandeja del sistema, junto al reloj. Ctrl+Shift+Espacio abre la captura rápida.',
    icon: iconFile()
  }).show();
}

function startsWithSystem() {
  return app.getLoginItemSettings().openAtLogin;
}

function buildTrayMenu() {
  const items = [
    { label: `Abrir ${APP_NAME}`, click: showWindow },
    { label: 'Captura rápida (Ctrl+Shift+Espacio)', click: showQuickCapture },
    { type: 'separator' }
  ];
  // Arrancar con el sistema: Windows y macOS (en Linux depende del escritorio)
  if (process.platform === 'win32' || process.platform === 'darwin') {
    items.push({
      label: 'Abrir al iniciar sesión',
      type: 'checkbox',
      checked: startsWithSystem(),
      click: item => {
        app.setLoginItemSettings({ openAtLogin: item.checked, args: ['--oculto'] });
      }
    });
    items.push({ type: 'separator' });
  }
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
function startBackendService() {
  // Backend único (API + IA) en el puerto 8081: python -m server
  const root = appRoot();
  if (!fs.existsSync(path.join(root, 'server'))) return;
  // Instalado, la carpeta del programa no admite escritura: los datos van a la carpeta del usuario
  const cwd = app.isPackaged ? app.getPath('userData') : root;
  const env = { ...process.env };
  if (app.isPackaged) env.PYTHONPATH = [root, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter);
  try {
    pythonProcess = spawn('python', ['-m', 'server'], {
      cwd,
      env,
      stdio: 'ignore',
      windowsHide: true
    });
    pythonProcess.on('error', err => {
      console.warn('No se pudo arrancar el backend (¿está Python instalado?):', err.message);
      pythonProcess = null;
    });
  } catch (err) {
    console.warn('No se pudo arrancar el backend (python -m server) desde Electron:', err);
  }
}

function stopBackendService() {
  if (pythonProcess && !pythonProcess.killed) {
    try { pythonProcess.kill(); } catch (err) {}
  }
}

// ---------------- Arranque ----------------
keepUserDataFolder();

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', showWindow);

  app.whenReady().then(() => {
    app.setAppUserModelId('com.nexusorb.focusflow');
    startBackendService();
    createTray();
    // Al arrancar con el sistema se queda en la bandeja, sin abrir la ventana
    createWindow({ hidden: process.argv.includes('--oculto') && !!tray });
    registerQuickCaptureShortcut();

    app.on('activate', showWindow);
  });
}

app.on('before-quit', () => {
  quitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
  stopBackendService();
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') app.quit();
});
