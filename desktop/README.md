# Nexus — Aplicación de Escritorio (Desktop)

Este directorio contiene la arquitectura para ejecutar y compilar Nexus como aplicación nativa de escritorio para Windows, macOS y Linux.

---

## ⚡ Método 1: Lanzador Rápido de Windows (Sin instalación requerida)
En la carpeta raíz del proyecto encontrarás el archivo:
- **`iniciar_escritorio.bat`**

Solo haz **doble clic** sobre `iniciar_escritorio.bat`. 
Este script:
1. Verifica e inicia el backend local (`python -m server`: API + IA) en el puerto 8081 en segundo plano. La primera vez crea `data/nexus.db` y el usuario inicial (la contraseña temporal sale en la consola si no defines `NEXUS_ADMIN_PASSWORD`).
2. Abre Nexus en una ventana de escritorio nativa independiente (usando el motor Chromium de Edge o Chrome en modo `--app`), sin barras de URL ni distracciones del navegador.

---

## 💻 Método 2: Instalación PWA Directa (1-Clic desde el navegador)
1. Abre la aplicación en tu navegador (Google Chrome, Microsoft Edge, Brave u Opera).
2. Haz clic en el botón con icono **💻** en la barra superior o en **Ajustes ⚙️ > Instalar en Escritorio**.
3. Acepta la instalación: la aplicación se integrará con el menú de inicio de Windows, creará un acceso directo en tu escritorio y funcionará con notificaciones del sistema.

---

## 📦 Método 3: Paquete Nativo con Electron

> Solo la app Electron tiene **atajo global**: `Ctrl+Shift+Espacio` (`Cmd+Shift+Espacio` en macOS) trae la ventana al frente y abre la captura rápida desde cualquier aplicación. Si otra app ya usa esa combinación, se avisa en la consola y la app sigue funcionando sin el atajo.
Si deseas compilar un instalador ejecutable (`.exe` para Windows):

1. Abre una terminal dentro de la carpeta `desktop/`:
   ```bash
   cd desktop
   npm install
   ```

2. Probar la aplicación en modo desarrollo:
   ```bash
   npm start
   ```

3. Generar instalador para Windows (`.exe` en `desktop/dist/`):
   ```bash
   npm run dist
   ```

---

## Bandeja del sistema y arranque

- Cerrar la ventana **no cierra Nexus**: queda en la bandeja del sistema (junto al reloj) para que el atajo `Ctrl+Shift+Espacio` siga funcionando. Para salir del todo: clic derecho en el icono → **Salir**.
- En el mismo menú, **Abrir al iniciar sesión** arranca Nexus con Windows (o macOS) directamente en la bandeja.
- Los enlaces externos se abren en tu navegador, nunca dentro de la ventana de Nexus.
## Dónde está tu servidor

La primera vez, Nexus pregunta **«¿Dónde está tu Nexus?»** (se puede cambiar después: icono de la bandeja → **Cambiar servidor…**):

- **En este equipo**: la app arranca `python -m server` solo para este PC (`NEXUS_HOST=127.0.0.1`, puerto 8081) y sirve la web en `http://127.0.0.1:47321`, reenviando `/api` y `/nexus` al servidor como hace nginx. Mismo origen: sin problemas de CORS, con CSP y con service worker. La primera vez, Nexus enseña el usuario inicial y su contraseña temporal en una ventana (antes se perdía en la consola).
- **En otro sitio**: la ventana abre directamente tu servidor de casa o de internet (`https://…` recomendado).

Si Python no está o le faltan paquetes, Nexus avisa y sigue funcionando con lo guardado en el equipo.
Antes la web se abría desde `file://`, que el servidor rechazaba por CORS (`Origin: null`). Lo guardado entonces en la ventana se copia una vez al origen nuevo (sin la sesión).

> `iniciar_escritorio.bat` sigue abriendo `file://`, así que no puede iniciar sesión en el servidor local. Para uso diario, usa la app Electron o la PWA instalada desde tu servidor.

- El instalador (`npm run dist`) incluye la web y el servidor en `resources/nexus`. El servidor necesita **Python** instalado con `server/requirements.txt`; sus datos se guardan en la carpeta de usuario de la app (en Windows, `%APPDATA%\FocusFlow OS` si ya existía, o `%APPDATA%\Nexus`).
