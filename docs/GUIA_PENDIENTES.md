# Guía de pendientes (lo que te toca a ti)

Actualizado: 2026-11-30. Se desarrolla en `development` y `main` tiene lo probado. El plan completo está en [PROPUESTA_MEJORA.md](PROPUESTA_MEJORA.md), sección 7.4.

---

## 1. Antes de arrancar (obligatorio)

### 1.1 Completar `.env`
Copia lo que falte desde [`.env.example`](../.env.example).

| Variable | Qué poner |
|---|---|
| `NEXUS_ADMIN_USER` | Tu usuario de login. Si falta, será `admin` |
| `NEXUS_ADMIN_PASSWORD` | Mínimo 8 caracteres. Si la dejas vacía, se genera una temporal y aparece en `docker logs nexus-app` |
| `NEXUS_SECRET_KEY` | Texto largo y aleatorio: cifra los secretos en disco. Guarda copia fuera del equipo |
| `NEXUS_PUSH_SUBJECT` | `mailto:tu_correo@...` (lo exigen los servicios de push) |
| `CORS_ALLOWED_ORIGINS` | Solo si abres la app desde **otra** dirección que el propio servidor (ver 2.3) |
| `NEXUS_VAPID_PUBLIC_KEY` / `NEXUS_VAPID_PRIVATE_KEY` | Opcional: vacías, se generan solas |
| `GOOGLE_CLIENT_ID` / `GOOGLE_CLIENT_SECRET` | Para la Fase 5 ([GUIA_GOOGLE.md](GUIA_GOOGLE.md)); la app aún no las usa |

Para generar una clave o contraseña segura:
```powershell
[Convert]::ToBase64String([Security.Cryptography.RandomNumberGenerator]::GetBytes(32))
```
(PowerShell 7.)

> El usuario inicial **solo se crea si no existe ninguno**. Cambiar `NEXUS_ADMIN_PASSWORD` después no cambia la contraseña: hazlo desde Ajustes → Avanzado → Seguridad.

### 1.2 Arrancar y comprobar
```powershell
docker compose up -d --build
docker compose ps       # nexus-app y nexus-frontend en "healthy"
docker logs nexus-app   # si no fijaste contraseña, aquí está la temporal
```
Abre `http://localhost:8080` (o el `PORT` de tu `.env`). Para apagar sin perder datos: `docker compose down`, **sin** `-v`.

---

## 2. Probar en un navegador real

Sigue [GUIA_PRUEBAS.md](GUIA_PRUEBAS.md): 35 pruebas, unos 70 minutos, por bloques. Es la lista vigente de lo nuevo (fases 11 a 41). Lo de abajo es lo anterior, por si quieres un repaso completo.

- [ ] Login con tu usuario. Contraseña incorrecta debe dar error.
- [ ] Aparece la **guía de bienvenida** la primera vez (se repite en Ajustes → Guía rápida).
- [ ] Soltar un pensamiento sin color → Nexus lo clasifica y ofrece **Deshacer**.
- [ ] En un pensamiento: **🚀 Mandar a Proyecto** abre la ventana y lo envía.
- [ ] Borrar una tarea → **Deshacer** la recupera.
- [ ] Editar un proyecto y poner **Palabras clave**; dictar/escribir una y comprobar que va a ese proyecto.
- [ ] Abrir el **Baúl**: la primera vez pide crear el PIN.
- [ ] Modo Zen: al acabar el sprint llega la notificación y "Cerrar sesión" abre el Checkout.
- [ ] Desde otro dispositivo (móvil): login y ver que los datos se sincronizan.

**Captura y clasificación**
- [ ] Soltar `- Comprar pan` y `- Llamar a Ana` en dos líneas: se separan en 2 tarjetas (con botón **Unir**).
- [ ] `urgente: pagar la luz mañana a las 9`: queda en 🔴 Urgente con aviso para mañana.
- [ ] `para <tu proyecto>: revisar contrato`: crea la tarea directamente en ese proyecto.
- [ ] Cambiar a mano el color de un pensamiento y soltar otro parecido: debe recordar tu elección.
- [ ] Con 3+ sin clasificar aparece **🧹 Repaso**: ordenarlos con las teclas 1–9.
- [ ] Ajustes → "Usar IA en la nube" está **apagado** por defecto (todo se clasifica en el dispositivo).

**Tarjetas, fechas y tema**
- [ ] Cada tarjeta muestra 3 acciones y **⋯**; el menú se cierra al tocar fuera.
- [ ] Crear una tarea con **Para cuándo** hoy: aparece en Hoy → **📅 Para hoy**; probar **Mañana**.
- [ ] Tema claro (Ajustes → Versión Clara): revisar que los textos se lean bien; dime cuáles no.
- [ ] Android con la app instalada: **Compartir → Hive Brain** desde el navegador guarda el enlace.

**Listas y notas (Repasar → 📝 Listas)**
- [ ] Crear una lista, añadir tres pendientes (pega varias líneas: uno por línea), marcar uno: baja a «completados».
- [ ] Color, fijar, archivar y borrar; cada borrado ofrece **Deshacer**.
- [ ] En otro dispositivo: la lista aparece; marca un pendiente en cada uno y sincroniza: se conservan los dos.
- [ ] Tema claro: los colores de las tarjetas se leen bien.

### 2.1 Datos que ya tenías
- Lo guardado en cada navegador se sube al servidor **la primera vez que inicias sesión** en ese dispositivo. Abre la app en cada uno al menos una vez.
- El antiguo PIN del Baúl se conserva (se convierte a hash). La antigua contraseña local se borra: ahora vale la del servidor.

### 2.2 Avisos con la app cerrada (Web Push) y voz
Requieren **HTTPS** (o `localhost`). En la red local por IP (`http://192.168.x.x`) el móvil **no** permitirá push ni micrófono.
Con HTTPS: Ajustes → Notificaciones → **Activar avisos con la app cerrada** en cada dispositivo → **Probar**.

#### Activar HTTPS (Caddy, incluido en el compose)
Añade a `.env` y arranca de nuevo con `docker compose up -d --build`:
```
COMPOSE_PROFILES=https
NEXUS_DOMAIN=nexus.tu-dominio.com
HTTP_BIND=127.0.0.1
```
- `PORT` no puede ser 80: Caddy usa los puertos 80 y 443.
- `HTTP_BIND=127.0.0.1` cierra el acceso sin cifrar desde otros equipos (opcional, recomendado).
- Para volver a HTTP, quita `COMPOSE_PROFILES` y ejecuta `docker compose --profile https down` seguido de `docker compose up -d`.

**Con un dominio público** (servidor en internet): el dominio debe apuntar al servidor y los puertos 80 y 443 estar abiertos. El certificado de Let's Encrypt se pide y se renueva solo. No borres el volumen `caddy_data`: Let's Encrypt limita cuántos certificados emite por semana.

**En la red local** (sin dominio): pon los nombres por los que entras, por ejemplo `NEXUS_DOMAIN=localhost, 192.168.100.13`. Caddy crea su propia autoridad de certificados, y cada dispositivo debe instalarla una vez o el navegador avisará de sitio no seguro (y push seguirá sin funcionar):
```powershell
docker compose cp caddy:/data/caddy/pki/authorities/local/root.crt caddy-raiz.crt
```
Pasa ese archivo al dispositivo e instálalo: en Android, Ajustes → Seguridad → Cifrado y credenciales → Instalar un certificado → Certificado de CA; en Windows, doble clic → Instalar → «Entidades de certificación raíz de confianza». La IP del equipo debe ser fija.
La **app Android** (`android/`) también acepta ese certificado (hay que recompilarla). Alternativa sin instalar nada: un túnel (Cloudflare Tunnel, Tailscale Funnel), que da un dominio público.

### 2.3 Si pones otro proxy HTTPS delante (Cloudflare…)
No hace falta con el Caddy del compose. Si el HTTPS lo termina **otro** proxy antes de nginx, nginx ve `http` y el navegador `https`. Añade tu dirección pública a `.env`:
```
CORS_ALLOWED_ORIGINS=https://tu-dominio.com,null
```
(`null` es la app de escritorio Electron.) Síntoma si falta: al guardar, error 403 en la consola del navegador.

### 2.4 App de escritorio (atajo Ctrl+Shift+Espacio)
```powershell
cd desktop
npm install
npm start
```
Pulsa `Ctrl+Shift+Espacio` desde cualquier programa: debe abrir la captura rápida.

### 2.5 App Android
La app carga la URL del servidor (configurable dentro de la app). Apúntala a tu dirección HTTPS para tener push y voz.

**Widgets de listas (compilados, sin probar en un teléfono):** instala el APK firmado (no está en el repositorio) y pon en la app la dirección del servidor: `http://IP-DE-TU-PC:8080` o el `PORT` de tu `.env`. Teléfono y PC en la misma red Wi‑Fi.
- [x] La app compila (2026-11-30).
- [ ] La app se instala, se abre e inicia sesión.
- [ ] Pantalla de inicio → Widgets → Nexus: aparecen **Lista de pendientes**, **Añadir pendiente**, **Soltar un pensamiento** y **Ahora**.
- [ ] Widget **Ahora**: **✓ Hecho** cierra la tarea sin abrir la app (sale «🎉 Victoria»); en la app y en el ordenador aparece en victorias.
- [ ] Con el móvil en tema claro, los widgets se ven claros; en oscuro, oscuros; en Android 12+ con los colores del fondo de pantalla.
- [ ] Una lista con **🙈 No mostrar en el widget** desaparece del widget y del selector de listas.
- [ ] Tras actualizar desde la 1.4.0, el widget sigue sincronizando sin volver a iniciar sesión (el token se pasa a cifrado).
- [ ] Marcar una casilla en el widget y abrir la app: el pendiente sale marcado; mirar también en el ordenador.
- [ ] **＋** en el widget con el modo avión: se añade; al volver la red llega al servidor.
- [ ] Marcar algo en el ordenador: el widget lo refleja al abrir la app o en ~30 min.
- [ ] Tocar el título cambia de lista; **↗** abre la app en esa lista.
- [ ] Widget **Soltar un pensamiento**: lo escrito aparece en Soltar (sin clasificar si la app estaba cerrada).
- [ ] Con HTTPS de red local y el certificado raíz de Caddy instalado en el teléfono, la app carga sin aviso.

---

## 3. Revisar y subir el trabajo

Hay tres ramas: `development` (trabajo), `movil` (Android) y `main` (probado). Cada tanda se prueba en Docker local, sin CI, y entra por Pull Request con tu confirmación. El último que cambió la aplicación fue el #29 (Android). No hay PRs abiertos.

---

## 4. Decisiones pendientes (dime y lo hago)

| Tema | Qué implica |
|---|---|
| **Voz en iOS/Firefox** | No tienen reconocimiento de voz en el navegador. Requiere transcribir en el servidor (Whisper), que pide ~1–2 GB de RAM más |
| **Google Calendar / Gmail con OAuth** | Sustituye la contraseña de aplicación de Gmail. Pasos en [GUIA_GOOGLE.md](GUIA_GOOGLE.md). Deja las credenciales en `.env` y avisa; no las pegues en el chat |
| **Dominio para HTTPS** | Sin él, el móvil no permite avisos ni micrófono (punto 2.2) |

---

## 5. Limpieza (hecha)

- Borrados `nexus_deploy_v1.tar.gz`, `__pycache__/`, `.pytest_cache/` y `android/build/`.
- Las especificaciones antiguas se retiraron el 2026-12-02 (quedan en el historial de git). La especificación vigente es [PRODUCTO.md](PRODUCTO.md).
- Los modelos de IA se eligen con `NEXUS_AI_MODELS` en `.env` (ver `.env.example`).

## 5b. Activar Nexus con IA (opcional)

1. Crea una clave en https://console.anthropic.com y ponla en `.env`: `ANTHROPIC_API_KEY=...`
2. `docker compose up -d --build app`
3. Comprueba: `http://localhost:8080/nexus/health` debe mostrar `"jarvis": {"provider": "claude", ...}`.
4. Prueba: abre Nexus y di "mañana a las 10 recuérdame llamar al banco".

Modelo por defecto `claude-opus-5-5` con esfuerzo `low` (respuestas rápidas). Para gastar menos: `JARVIS_MODEL=claude-sonnet-5-5` o `claude-haiku-5-5`. Sin clave, Nexus funciona en modo local.

## 5c. Backend único y frontend modular

El servidor Spring con Postgres se retiró; todo corre en un servicio Python con SQLite. Si tienes datos antiguos, [MIGRACION.md](MIGRACION.md) explica cómo traerlos: **no borres** `nexus_db_backup_20261123.sql` hasta decidirlo.

Del frontend quedan módulos ES con un bundle, componentes y E2E. Se harán vista a vista, probando en local.

## 6. A tener en cuenta

- **Memoria del equipo**: el 2026-11-29 llegó a unos 24 MB libres con otros contenedores encendidos. Hive Brain gasta poco (app ~29 MB, web ~9 MB), pero cierra lo que no uses antes de construir o pasar tests.
- **Clasificador**: las reglas están en `js/clasificador-reglas.js` (las usan el navegador y Nexus). Para añadir palabras, edítalas ahí y ejecuta los tests (`node --test tests/js/*.test.mjs` y `pytest tests`).
- **Contraste**: `assets/contraste.css` se genera con `python scripts/gen-contraste.py`; no lo edites a mano.

### Copias de seguridad
- El servidor guarda **una copia diaria** de la base de datos en `backups/` dentro del volumen de datos, y conserva las últimas 14 (`NEXUS_BACKUP_KEEP`; 0 las desactiva). `docker logs nexus-app` lo confirma al arrancar.
- Están en el mismo disco que la base: protegen de un borrado o una base dañada, **no** de perder el servidor. Para eso, copia la carpeta fuera de vez en cuando: `docker compose cp app:/app/data/backups ./copias`.
- Restaurar: `scripts/restaurar-copia.sh` lista las copias y `scripts/restaurar-copia.sh 2026-11-24` restaura la de ese día (para la app, guarda la base actual y arranca de nuevo). Probado con éxito en Docker el 2026-11-29.

### Errores del navegador
Los fallos de JavaScript de cualquier dispositivo con sesión llegan al servidor: `docker logs nexus-app | grep cliente`. Si un botón no responde en el móvil, ahí queda el archivo y la línea. No se envía contenido tuyo.

### Seguridad
- **Cifrar los secretos en disco**: pon `NEXUS_SECRET_KEY=<texto largo y aleatorio>` en `.env` y reinicia. La clave VAPID y la contraseña de Gmail quedan cifradas. Guarda esa clave también fuera del servidor: si se pierde, push y correo se desactivan hasta restaurarla (el resto sigue funcionando).

- **Sin** `NEXUS_SECRET_KEY`, la contraseña de aplicación de Gmail y la clave VAPID se guardan sin cifrar en el volumen de datos. OAuth (punto 4) evitará guardar la de Gmail.
- Si alguna vez compartiste el `.env`, rota la `GEMINI_API_KEY` en Google AI Studio.
