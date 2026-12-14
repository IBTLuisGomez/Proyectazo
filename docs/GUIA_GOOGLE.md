# Guía para conectar Google Calendar

Unos 20 minutos. Al terminar, en la Agenda aparece **«Conectar con Google»**: Nexus lee tu calendario principal y pone tus bloques de foco y eventos de Nexus en un calendario aparte llamado **«Nexus»**. Nunca cambia tus eventos de Google. Los nombres de los menús pueden variar un poco.

> **Atajo sin Google Cloud:** Agenda → «Conectar calendario y ajustes» → pega la *dirección secreta en formato iCal* de tu calendario (Google Calendar web → Configuración → tu calendario → «Integrar el calendario»). Solo lectura, sin escribir en Google.

## Qué hace falta
- Un dominio con **https** para Nexus (por ejemplo `https://nexus.midominio.com`). Una IP como `192.168.x.x` no sirve: Google solo vuelve a direcciones https o a `localhost`.
- `NEXUS_SECRET_KEY` en `.env`: el permiso de Google se guarda cifrado con ella. Si ya la tienes, no la cambies.

## 1. Proyecto
1. Entra en <https://console.cloud.google.com/> con tu cuenta.
2. Selector de proyectos → **Proyecto nuevo** → `nexus` → Crear, y selecciónalo.

## 2. Activar la API
**APIs y servicios → Biblioteca** → *Google Calendar API* → **Habilitar**. Nada más.

## 3. Pantalla de consentimiento
En **Google Auth Platform** (o «Pantalla de consentimiento de OAuth»):
1. **Información de la app:** nombre `Nexus` y tu correo.
2. **Público:** **Externo**. No elijas «Personal»: solo dejaría entrar a tu cuenta y las demás cuentas de Nexus no podrían conectar su Google. *Interno* solo existe en Google Workspace.
3. **Usuarios de prueba:** añade tu correo (y el de cada persona que vaya a conectar mientras esté en Prueba).

## 4. Permisos
En **Acceso a los datos → Agregar o quitar permisos**, pega estos dos en «Agregar permisos manualmente»:

| Permiso | Para qué |
|---|---|
| `https://www.googleapis.com/auth/calendar.events.readonly` | Leer tus eventos (solo lectura) |
| `https://www.googleapis.com/auth/calendar.app.created` | Crear el calendario «Nexus» y escribir solo en él |

Ninguno más. Al conectar, Google enseña dos casillas: hay que marcar las dos.

## 5. Credenciales
**Clientes → Crear cliente → Aplicación web**, nombre `nexus-web`. En **URIs de redireccionamiento autorizados**:

```
https://TU-DOMINIO/api/google/callback
```

- Debe coincidir exactamente con `NEXUS_PUBLIC_URL` + `/api/google/callback`, sin barra final.
- Para probar en el equipo puedes añadir también `http://localhost:8080/api/google/callback` (cambia 8080 si tu puerto es otro).

**Guarda el secreto al crearlo**: puede que no se vuelva a mostrar.

## 6. Guardar en `.env`

```
GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=xxxx
NEXUS_PUBLIC_URL=https://TU-DOMINIO
NEXUS_SECRET_KEY=texto largo y aleatorio
```

Reinicia Nexus (`docker compose up -d`). **No pegues el secreto en el chat ni lo subas a git.**

## 7. Prueba o producción

| Modo | Efecto |
|---|---|
| **Prueba** | Solo los usuarios de prueba. El permiso **caduca a los 7 días** y Nexus pedirá volver a conectar |
| **En producción, sin verificar** | No caduca. Al conectar sale el aviso «Google no ha verificado esta app» (pulsa *Configuración avanzada → Ir a Nexus*). Hasta 100 usuarios |

Empieza en Prueba. Cuando funcione, pulsa **Publicar app** para pasar a producción y no reconectar cada semana. Para abrir Nexus a más de 100 personas, Google pide verificar la app (los dos permisos son «sensibles», no «restringidos»).

## 8. Conectar
Agenda → «Conectar calendario y ajustes» → **Conectar con Google**. En la app de Android o de escritorio se abre el navegador para dar permiso; al terminar, vuelve a Nexus.

## Errores comunes

| Error | Causa |
|---|---|
| `redirect_uri_mismatch` | La URI de Google Cloud no coincide letra por letra con `NEXUS_PUBLIC_URL/api/google/callback` |
| `access_denied` / 403 | Tu cuenta no está en Usuarios de prueba |
| «Hace falta marcar las dos casillas» | En la pantalla de Google quedó una casilla sin marcar |
| Pide reconectar a la semana | La app sigue en modo Prueba |
| No aparece «Conectar con Google» | Falta `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` o `NEXUS_SECRET_KEY`, o no reiniciaste |

## Fuentes
- [Permisos de Google Calendar](https://developers.google.com/calendar/api/auth)
- [Público de la app](https://support.google.com/cloud/answer/15549945?hl=en)
- [Apps sin verificar](https://support.google.com/cloud/answer/7454865?hl=en)
- [OAuth 2.0 para aplicaciones web](https://developers.google.com/identity/protocols/oauth2/web-server)
