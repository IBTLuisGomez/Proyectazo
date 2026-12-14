const { contextBridge, ipcRenderer } = require('electron');

// Solo para la ventana «¿Dónde está tu Nexus?» (servidor.html)
contextBridge.exposeInMainWorld('nexusServidor', {
  actual: () => ipcRenderer.invoke('nexus:servidor-actual'),
  guardar: direccion => ipcRenderer.invoke('nexus:servidor-guardar', String(direccion || '')),
  cerrar: () => ipcRenderer.send('nexus:servidor-cerrar')
});
