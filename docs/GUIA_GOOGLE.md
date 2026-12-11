# Guía para conectar Google (Fase 5)

> **Atajo sin Google Cloud (ya funciona):** Agenda → «Conectar calendario y ajustes» → pega la *dirección secreta en formato iCal* de tu calendario (Google Calendar web → Configuración → tu calendario → «Integrar el calendario»). Nexus la guarda cifrada (hace falta `NEXUS_SECRET_KEY`), la lee al volver a la app como mucho cada 15 min y no escribe nada en Google. Lo de abajo es para la conexión completa por OAuth (escribir bloques de foco en un calendario «Nexus»).

Unos 20 minutos. Al terminar tendrás un **Client ID** y un **Client secret**. La app **todavía no tiene el código de OAuth**: esto es lo que hace falta para programarlo y probarlo. Los nombres de los menús pueden variar un poco.

Recomendación: **empieza solo con Calendar**. Leer Gmail usa un permiso *restringido*, con más requisitos.

## 1. Proyecto
1. Entra en <https://console.cloud.google.com/> con la cuenta cuyo calendario quieres usar.
2. Selector de proyectos → **Proyecto nuevo** → `nexus` → Crear, y selecciónalo.

## 2. Activar la API
**APIs y servicios → Biblioteca** → *Google Calendar API* → **Habilitar**. (*Gmail API* solo si más adelante quieres leer correo.)

## 3. Pantalla de consentimiento
En **Google Auth Platform** (o «Pantalla de consentimiento de OAuth»):
1. **Información de la app:** nombre `Nexus` y tu correo.
2. **Público:**
   - Si te ofrece modo **Personal**, úsalo si solo tú vas a entrar: no pide verificación ni muestra la pantalla de «app no verificada». No se puede convertir después a otro tipo.
   - Si no, elige **Externo** y añádete en **Usuarios de prueba**. *Interno* solo existe en Google Workspace.

## 4. Permisos
En **Acceso a los datos → Agregar permisos**:

| Permiso | Para qué |
|---|---|
| `https://www.googleapis.com/auth/calendar.freebusy` | Ver huecos libres |
| `https://www.googleapis.com/auth/calendar.events` | Leer eventos y crear bloques de foco |

No añadas `gmail.readonly` por ahora.

## 5. Credenciales
**Clientes → Crear cliente → Aplicación web**, nombre `nexus-web`. En **URIs de redireccionamiento autorizados**:

```
http://localhost:8080/api/google/callback
https://TU-DOMINIO/api/google/callback
```

- La primera es para probar en el equipo; cambia 8080 si tu `PORT` es otro.
- La segunda, cuando tengas dominio con HTTPS. Una IP como `192.168.x.x` no sirve.
- Debe coincidir exactamente, sin barra final.

**Guarda el secreto al crearlo**: puede que no se vuelva a mostrar.

## 6. Guardar en `.env`

```
GOOGLE_CLIENT_ID=xxxx.apps.googleusercontent.com
GOOGLE_CLIENT_SECRET=xxxx
NEXUS_SECRET_KEY=texto largo y aleatorio
```

`NEXUS_SECRET_KEY` servirá para cifrar el permiso guardado; si ya la tienes, no la cambies. **No pegues el secreto en el chat ni lo subas a git**: basta con avisar de que está en `.env`.

## 7. Prueba o producción

| Modo | Efecto |
|---|---|
| **Prueba** | Hasta 100 usuarios de prueba. El permiso **caduca a los 7 días** y hay que volver a conectar |
| **En producción, sin verificar** | Ya no caduca a los 7 días. Sale el aviso de «app no verificada»; con 100 usuarios como tope. Para uso personal, Google no exige verificación |
| **Personal** | Solo tu cuenta, sin verificación ni aviso |

Empieza en Prueba. Cuando funcione, pásalo a producción para no reconectar cada semana.

## 8. Qué avisar al terminar
- «Client ID listo en `.env`».
- Qué modo quedó: Personal, Prueba o Producción.
- El dominio, si ya lo hay.

## 9. Cómo encaja la Agenda de Nexus con Google Calendar
Para cuando se programe la conexión (estudio en el hilo de integraciones). Los eventos de la Agenda ya guardan lo mismo que la API de Google, así que no hará falta migrar nada:

| Agenda (`events`) | Google Calendar API (`Event`) |
|---|---|
| `title`, `place`, `nota` | `summary`, `location`, `description` |
| `start`, `end` (ISO UTC) + `allDay` | `start.dateTime` / `start.date` (todo el día), igual con `end` |
| `rrule` (sin el prefijo) | `recurrence: ["RRULE:…"]` |
| `exdates` (inicios quitados de la serie) | `recurrence: ["EXDATE:…"]` o instancias `cancelled` |
| `free: true` | `transparency: "transparent"` |
| `tipo: 'bloque'` (bloques de foco que agenda Nexus) | `eventType: "focusTime"` |
| `origin` (nombre del calendario) | `organizer.displayName` / calendario de origen |

Una fecha cambiada «solo esta» se guarda como evento suelto y la serie recibe esa fecha en `exdates`; en Google sería una instancia con `recurringEventId`. Al sincronizar habría que añadir un campo `gcalId` para no duplicar.

## Errores comunes

| Error | Causa |
|---|---|
| `redirect_uri_mismatch` | La URI no coincide letra por letra |
| `access_denied` / 403 | Tu cuenta no está en Usuarios de prueba |
| `invalid_grant` a la semana | Sigue en Prueba: caducó a los 7 días |
| Bloqueado por el administrador | Cuenta de Workspace con apps restringidas |

## Fuentes
- [Público de la app](https://support.google.com/cloud/answer/15549945?hl=en)
- [Cuándo no hace falta verificación](https://support.google.com/cloud/answer/13464323?hl=en)
- [Apps sin verificar](https://support.google.com/cloud/answer/7454865?hl=en)
- [Preguntas sobre verificación](https://support.google.com/cloud/answer/9110914?hl=en-GB)
- [OAuth 2.0 y caducidad](https://developers.google.com/identity/protocols/oauth2)
- [OAuth para aplicaciones web](https://developers.google.com/identity/protocols/oauth2/web-server)
