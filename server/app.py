"""Servidor HTTP único: API de la app (/api/*, antes Spring Boot) + IA y Jarvis (/api/nexus/*, antes Nexus).

Mismos contratos JSON que el backend Spring para que el frontend no cambie. Autenticación por
«Authorization: Bearer <token>»; sin cookies, por eso no aplica CSRF.
"""
import ipaddress
import json
import os
import re
import secrets
from http.server import ThreadingHTTPServer
from urllib.parse import parse_qs, urlsplit

import jarvis
import nexus_service

from . import secretbox
from .auth import UsageLimiter, Auth, AuthError, CuentaPausada, LoginRateLimiter
from .backup import Backups
from .calendario import CalendarioError, Suscripciones
from .google_cal import GoogleCalendar, GoogleError
from .clientlog import ClientLog
from .db import Database
from .eventos import RegistroSeguridad
from .push import Push
from .store import BadRequest, NotFound, Store

MAX_BODY = 2 * 1024 * 1024
NEXUS_PREFIXES = ("/api/nexus/", "/nexus/")
PUBLIC_NEXUS = {"/api/nexus/health", "/nexus/health", "/health", ""}
# La web pide la IA en /nexus/api/nexus/* (NEXUS_API_BASE en js/app.js). nginx y la app de escritorio
# mandan esa ruta tal cual, pero nexus_service solo conoce /api/nexus/*: sin quitar «/nexus» daba 404.
NEXUS_WEB_PREFIX = "/nexus/api/nexus/"
WIPE_CONFIRMATION = "BORRAR-TODO"  # cabecera X-Confirm-Wipe obligatoria para el borrado total
DEFAULT_ORIGINS = "http://localhost:8080,http://127.0.0.1:8080,http://localhost:5173,http://localhost:3000"


class HttpError(Exception):
    def __init__(self, status, message=None):
        super().__init__(message)
        self.status = status
        self.message = message


# Desde dónde se cree la cabecera X-Real-IP: este equipo y las redes que crea Docker (172.16.0.0/12)
DEFAULT_TRUSTED_PROXIES = "127.0.0.0/8,::1/128,172.16.0.0/12"


def proxies_de_confianza(valor):
    """Lista de redes (CIDR o IP sueltas, separadas por comas). Una entrada no válida se ignora y se avisa."""
    redes = []
    for parte in (valor if valor is not None and valor.strip() else DEFAULT_TRUSTED_PROXIES).split(","):
        parte = parte.strip()
        if not parte:
            continue
        try:
            redes.append(ipaddress.ip_network(parte, strict=False))
        except ValueError:
            print(f"[Nexus] NEXUS_TRUSTED_PROXIES: «{parte}» no es una IP ni una red válida; se ignora.")
    return redes


class Context:
    """Estado compartido del servidor (se inyecta en el manejador)."""

    def __init__(self, db, push, allowed_origins, box=None):
        self.db = db
        self.store = Store(db)
        self.auth = Auth(db)
        self.push = push
        self.client_log = ClientLog(db)
        self.limiter = LoginRateLimiter()
        self.signup_limiter = UsageLimiter(5, 30)  # registro y «olvidé la contraseña», por IP
        # Escrituras de los widgets en /api/notas: holgado para el uso normal, frena un bucle o un abuso
        self.notas_limiter = UsageLimiter(int(os.getenv("NEXUS_NOTAS_PER_MINUTE", "120")), int(os.getenv("NEXUS_NOTAS_PER_DAY", "20000")))
        self.ai_limiter = UsageLimiter(int(os.getenv("NEXUS_AI_PER_MINUTE", "20")), int(os.getenv("NEXUS_AI_PER_DAY", "400")))
        # Tope diario sumando todas las cuentas (H7): con el registro abierto, muchas cuentas no disparan el gasto
        self.ai_global_limiter = UsageLimiter(10 ** 9, int(os.getenv("NEXUS_AI_GLOBAL_PER_DAY", "2000")))
        self.allowed_origins = {o.strip() for o in allowed_origins.split(",") if o.strip()}
        self.trusted_proxies = proxies_de_confianza(os.getenv("NEXUS_TRUSTED_PROXIES"))
        self.seguridad = RegistroSeguridad(push, self.auth.owner_ids)
        box = box if box is not None else secretbox.from_env()
        self.calendarios = Suscripciones(db, box)
        self.google = GoogleCalendar(db, box)

    def owner_id(self):
        """El dueño del servidor (el usuario inicial). Hay columna `role` desde el esquema 4; antes era el id más bajo."""
        ids = self.auth.owner_ids()
        return ids[0] if ids else None


ROUTES = []


def route(method, pattern, public=False):
    regex = re.compile("^" + re.sub(r"\{(\w+)\}", r"(?P<\1>[^/]+)", pattern) + "$")

    def deco(fn):
        ROUTES.append((method, regex, fn, public))
        return fn
    return deco


# ---------------- Rutas ----------------
@route("GET", "/actuator/health", public=True)
@route("GET", "/api/health", public=True)
def health(h, **_):
    return 200, {"status": "UP"}


@route("POST", "/api/auth/login", public=True)
def login(h, body, **_):
    ip = h.client_ip()
    cuenta = "u:" + str(body.get("username") or "").strip().lower()[:80]
    cuenta_ip = cuenta + "|" + ip
    # El bloqueo por cuenta (frena ataques repartidos entre IPs) solo alcanza a las IPs que ya fallaron con
    # esa cuenta: así 5 intentos ajenos no dejan fuera al dueño real, que entra desde una IP limpia (H2).
    cuenta_bloqueada = h.ctx.limiter.is_blocked(cuenta) and h.ctx.limiter.has_failures(cuenta_ip)
    if h.ctx.limiter.is_blocked(ip) or cuenta_bloqueada:
        return 429, {"error": "Demasiados intentos. Espera un minuto y vuelve a probar."}, {"Retry-After": "60"}
    try:
        issued = h.ctx.auth.login(body.get("username"), body.get("password"), body.get("remember") is not False, h.headers.get("User-Agent"))
    except CuentaPausada as e:  # solo con la contraseña correcta: no da pistas a quien no la sabe
        return 403, {"error": str(e)}
    if not issued:
        h.ctx.limiter.record_failure(ip)
        h.ctx.limiter.record_failure(cuenta)
        h.ctx.limiter.record_failure(cuenta_ip)
        return 401, {"error": "Usuario o contraseña incorrectos."}
    h.ctx.limiter.reset(ip)
    h.ctx.limiter.reset(cuenta)
    h.ctx.limiter.reset(cuenta_ip)
    return 200, issued


@route("GET", "/api/auth/me")
def me(h, user, **_):
    return 200, h.ctx.auth.profile(user) or {"username": user["username"]}


# ---------------- Cuentas (M1) ----------------
def registro_modo():
    """NEXUS_REGISTRO: cerrado (por defecto), abierto, o invitacion. En modo invitación vale un código de un solo uso
    creado por el dueño en Ajustes → Servidor, o NEXUS_INVITACION si está definido (nunca un código vacío)."""
    modo = (os.getenv("NEXUS_REGISTRO") or "cerrado").strip().lower()
    return modo if modo in ("abierto", "invitacion") else "cerrado"


def invitacion_fija_valida(codigo):
    fija = (os.getenv("NEXUS_INVITACION") or "").strip()
    codigo = (codigo or "").strip()
    return bool(fija and codigo) and secrets.compare_digest(codigo.encode("utf-8"), fija.encode("utf-8"))


def url_publica(h):
    """Dirección de la app para los enlaces de los correos. Solo NEXUS_PUBLIC_URL o un origen de la lista blanca:
    nunca la cabecera Host, que la controla quien hace la petición."""
    base = (os.getenv("NEXUS_PUBLIC_URL") or "").strip().rstrip("/")
    if base:
        return base
    origin = h.headers.get("Origin")
    return origin if origin and origin in h.ctx.allowed_origins else ""


@route("GET", "/api/auth/config", public=True)
def auth_config(h, **_):
    return 200, {"registro": registro_modo(), "recuperar": nexus_service.mail_manager.get_status().get("configured") is True}


@route("POST", "/api/auth/register", public=True)
def auth_register(h, body, **_):
    modo = registro_modo()
    if modo == "cerrado":
        return 403, {"error": "El registro está cerrado en este servidor."}
    if not h.ctx.signup_limiter.allow("ip:" + h.client_ip()):
        return 429, {"error": "Demasiados intentos. Prueba más tarde."}, {"Retry-After": "60"}
    codigo = (body.get("invitacion") or "").strip()
    de_un_uso = None
    if modo == "invitacion":
        if h.ctx.auth.invitation_valid(codigo):
            de_un_uso = codigo
        elif not invitacion_fija_valida(codigo):
            return 403, {"error": "El código de invitación no es válido."}
    try:
        issued = h.ctx.auth.register(body.get("username"), body.get("email"), body.get("password"),
                                     body.get("acceptTerms"), h.headers.get("User-Agent"), de_un_uso)
    except AuthError as e:
        return 400, {"error": str(e)}
    enviar_verificacion(h, None, issued)
    return 201, issued


def enviar_verificacion(h, user_id, issued=None):
    """Manda «Confirma tu correo». Si el correo no está configurado o falla, no rompe nada: devuelve False."""
    if user_id is None and issued:
        user = h.ctx.auth.resolve(issued.get("token"))
        user_id = user["id"] if user else None
    if user_id is None:
        return False
    pedido = h.ctx.auth.start_verification(user_id)
    if not pedido:
        return False
    token, correo = pedido
    base = url_publica(h)
    enlace = f"{base}/#verificar={token}" if base else ""
    try:
        return bool(nexus_service.mail_manager.enviar_sistema(
            correo, "Nexus: confirma tu correo",
            "Confirma que este correo es tuyo para poder recuperar la contraseña de Nexus.\n\n"
            + (f"{enlace}\n\n" if enlace else "")
            + f"Código (pégalo en Nexus → Ajustes → Mi cuenta): {token}\n\n"
            "El enlace sirve una vez y caduca en 24 horas. Si no creaste una cuenta, ignora este correo."))
    except Exception:  # noqa: BLE001 — sin correo configurado el alta sigue
        return False


@route("POST", "/api/auth/verificar", public=True)
def auth_verificar(h, body, **_):
    if not h.ctx.signup_limiter.allow("ip:" + h.client_ip()):
        return 429, {"error": "Demasiados intentos. Prueba más tarde."}, {"Retry-After": "60"}
    try:
        h.ctx.auth.finish_verification(body.get("token"))
    except AuthError as e:
        return 400, {"error": str(e)}
    return 200, {"ok": True}


@route("POST", "/api/auth/verificar/reenviar")
def auth_verificar_reenviar(h, user, **_):
    if not h.ctx.signup_limiter.allow("user:" + str(user["id"])):
        return 429, {"error": "Demasiados intentos. Prueba más tarde."}, {"Retry-After": "60"}
    perfil = h.ctx.auth.profile(user) or {}
    if perfil.get("emailVerified"):
        return 200, {"ok": True, "mensaje": "Tu correo ya está confirmado."}
    if not perfil.get("email"):
        return 400, {"error": "Primero guarda un correo."}
    if not enviar_verificacion(h, user["id"]):
        return 503, {"error": "No se pudo mandar el correo. Revisa la configuración del correo del servidor."}
    return 200, {"ok": True, "mensaje": "Te mandamos un enlace para confirmar tu correo."}


@route("POST", "/api/auth/recuperar", public=True)
def auth_recuperar(h, body, **_):
    # Siempre la misma respuesta: no revela si el correo tiene cuenta
    respuesta = (200, {"ok": True, "mensaje": "Si ese correo tiene cuenta, te llegará un enlace para elegir otra contraseña."})
    if not h.ctx.signup_limiter.allow("ip:" + h.client_ip()):
        return 429, {"error": "Demasiados intentos. Prueba más tarde."}, {"Retry-After": "60"}
    pedido = h.ctx.auth.start_reset(body.get("email"))
    if pedido:
        token, correo = pedido
        base = url_publica(h)
        enlace = f"{base}/#restablecer={token}" if base else f"Código (pégalo en Nexus → «¿Olvidaste la contraseña?»): {token}"
        nexus_service.mail_manager.enviar_sistema(
            correo, "Nexus: elegir otra contraseña",
            f"Alguien (seguramente tú) pidió cambiar la contraseña de Nexus.\n\n{enlace}\n\n"
            "El enlace sirve una vez y caduca en 1 hora. Si no fuiste tú, ignora este correo: tu contraseña no cambia.")
    return respuesta


@route("POST", "/api/auth/restablecer", public=True)
def auth_restablecer(h, body, **_):
    if not h.ctx.signup_limiter.allow("ip:" + h.client_ip()):
        return 429, {"error": "Demasiados intentos. Prueba más tarde."}, {"Retry-After": "60"}
    try:
        h.ctx.auth.finish_reset(body.get("token"), body.get("password"))
    except AuthError as e:
        return 400, {"error": str(e)}
    return 200, {"ok": True}


def aviso_de_seguridad(h, user_id, asunto, texto, correo=None):
    """Una línea por correo (al confirmado, o al que se indique) y por push. Nunca rompe la petición."""
    correo = correo or h.ctx.auth.email_of(user_id)
    try:
        if correo:
            nexus_service.mail_manager.enviar_sistema(correo, f"Nexus: {asunto}", texto)
    except Exception:  # noqa: BLE001
        pass
    try:
        h.ctx.push.send_to_user(user_id, f"🔐 {asunto}", texto.split("\n")[0], "./index.html")
    except Exception:  # noqa: BLE001
        pass


def con_limite_de_clave(h, user, accion):
    """Rutas que comprueban la contraseña con una sesión abierta: 5 fallos por minuto y cuenta, como el login.
    Así un token robado no sirve para adivinar la contraseña."""
    clave = f"pw:{user['id']}"
    if h.ctx.limiter.is_blocked(clave):
        return 429, {"error": "Demasiados intentos. Espera un minuto y vuelve a probar."}, {"Retry-After": "60"}
    try:
        resultado = accion()
    except AuthError as e:
        h.ctx.limiter.record_failure(clave)
        return 400, {"error": str(e)}
    h.ctx.limiter.reset(clave)
    return resultado


@route("PUT", "/api/auth/email")
def auth_email(h, user, body, **_):
    anterior = h.ctx.auth.email_of(user["id"])
    fallo = con_limite_de_clave(h, user, lambda: h.ctx.auth.set_email(user, body.get("email"), body.get("password")))
    if fallo:
        return fallo
    nuevo = (h.ctx.auth.profile(user) or {}).get("email")
    if anterior and nuevo and anterior.lower() != nuevo.lower():
        # Al correo de antes: si alguien con tu sesión cambió el correo, te enteras y no se queda con la recuperación
        aviso_de_seguridad(h, user["id"], "cambió el correo de tu cuenta",
                           f"El correo de tu cuenta de Nexus ahora es {nuevo[:2]}***@{nuevo.split('@')[-1]}.\n\n"
                           "Si no fuiste tú, cambia tu contraseña y cierra las sesiones de otros equipos en Ajustes → Mi cuenta.",
                           correo=anterior)
    enviar_verificacion(h, user["id"])  # solo manda si el correo quedó sin confirmar
    return 200, h.ctx.auth.profile(user)


@route("GET", "/api/auth/sesiones")
def auth_sesiones(h, user, **_):
    return 200, h.ctx.auth.sessions(user, h.bearer())


@route("DELETE", "/api/auth/sesiones/{id}")
def auth_cerrar_sesion(h, user, id, **_):
    try:
        ok = h.ctx.auth.revoke_session(user, int(id))
    except ValueError:
        ok = False
    return (204, None) if ok else (404, {"error": "No existe esa sesión."})


@route("POST", "/api/auth/sesiones/cerrar-otras")
def auth_cerrar_otras(h, user, **_):
    return 200, {"cerradas": h.ctx.auth.revoke_other_sessions(user, h.bearer())}


@route("POST", "/api/auth/cuenta/borrar")  # POST: lleva la contraseña en el cuerpo
def auth_borrar_cuenta(h, user, body, **_):
    if h.ctx.auth.is_owner(user) and len(h.ctx.auth.owner_ids()) == 1 and h.ctx.db.one("SELECT COUNT(*) AS n FROM users")["n"] > 1:
        return 403, {"error": "La cuenta del dueño del servidor no se puede borrar mientras haya otras cuentas."}
    fallo = con_limite_de_clave(h, user, lambda: h.ctx.auth.delete_account(user, body.get("password")))
    return fallo or (204, None)


@route("POST", "/api/auth/logout")
def logout(h, **_):
    h.ctx.auth.logout(h.bearer())
    return 204, None


@route("POST", "/api/auth/credentials")
def credentials(h, user, body, **_):
    return con_limite_de_clave(h, user, lambda: (200, h.ctx.auth.change_credentials(
        user, body.get("currentPassword"), body.get("newUsername"), body.get("newPassword"), h.headers.get("User-Agent"))))


# ---------------- Administración: solo el dueño del servidor ----------------
# Cuentas e invitaciones; nunca el contenido de otra cuenta.
def solo_dueno(h, user):
    if not h.ctx.auth.is_owner(user):
        raise HttpError(403, "Solo el dueño del servidor puede hacer esto.")


def _id_entero(valor):
    try:
        return int(valor)
    except (TypeError, ValueError):
        raise HttpError(404, "No existe.")


@route("GET", "/api/admin/cuentas")
def admin_cuentas(h, user, **_):
    solo_dueno(h, user)
    return 200, {"cuentas": h.ctx.auth.accounts(), "registro": registro_modo(),
                 "invitacionFija": bool((os.getenv("NEXUS_INVITACION") or "").strip())}


@route("POST", "/api/admin/cuentas/{id}/restablecer")
def admin_restablecer(h, user, id, **_):
    solo_dueno(h, user)
    try:
        codigo = h.ctx.auth.admin_reset_code(user, _id_entero(id))
    except AuthError as e:
        return 400, {"error": str(e)}
    # Con este código el dueño podría entrar en la cuenta: la persona siempre se entera
    aviso_de_seguridad(h, codigo["userId"], "código para cambiar tu contraseña",
                       f"Quien administra Nexus ({user['username']}) creó un código para cambiar la contraseña de tu cuenta. "
                       "Sirve una vez durante 24 horas.\n\nSi no lo pediste, habla con esa persona. Tu Baúl sigue cifrado con tu frase.")
    return 200, codigo


@route("POST", "/api/admin/cuentas/{id}/desactivar")
def admin_desactivar(h, user, id, body, **_):
    solo_dueno(h, user)
    try:
        h.ctx.auth.set_disabled(user, _id_entero(id), body.get("disabled") is not False)
    except AuthError as e:
        return 400, {"error": str(e)}
    return 200, {"ok": True}


@route("GET", "/api/admin/invitaciones")
def admin_invitaciones(h, user, **_):
    solo_dueno(h, user)
    return 200, h.ctx.auth.invitations()


@route("POST", "/api/admin/invitaciones")
def admin_invitar(h, user, **_):
    solo_dueno(h, user)
    return 201, h.ctx.auth.create_invitation(user)


@route("DELETE", "/api/admin/invitaciones/{id}")
def admin_anular_invitacion(h, user, id, **_):
    solo_dueno(h, user)
    return (204, None) if h.ctx.auth.revoke_invitation(_id_entero(id)) else (404, {"error": "No existe o ya se usó."})


@route("GET", "/api/sync")
def sync_pull(h, user, **_):
    return 200, h.ctx.store.pull(user["id"])


@route("POST", "/api/sync")
def sync_push(h, user, body, **_):
    if body.get("wipe") is True and h.headers.get("X-Confirm-Wipe") != WIPE_CONFIRMATION:
        return 428, {"error": f"El borrado total requiere la cabecera X-Confirm-Wipe: {WIPE_CONFIRMATION}"}
    return 200, h.ctx.store.push(user["id"], body)


@route("GET", "/api/projects")
def projects_list(h, user, query, **_):
    return 200, h.ctx.store.list_projects(user["id"], (query.get("status") or [None])[0])


@route("GET", "/api/projects/{id}")
def projects_get(h, user, id, **_):
    return 200, h.ctx.store.get_project(user["id"], id)


@route("POST", "/api/projects")
def projects_create(h, user, body, **_):
    return 201, h.ctx.store.save_project(user["id"], body)


@route("PUT", "/api/projects/{id}")
def projects_update(h, user, id, body, **_):
    return 200, h.ctx.store.update_project(user["id"], id, body)


@route("DELETE", "/api/projects/{id}")
def projects_delete(h, user, id, **_):
    h.ctx.store.delete_project(user["id"], id)
    return 204, None


@route("POST", "/api/projects/{id}/skip")
def projects_skip(h, user, id, **_):
    return 200, h.ctx.store.skip_project(user["id"], id)


@route("POST", "/api/projects/{id}/checkout")
def projects_checkout(h, user, id, body, **_):
    return 200, h.ctx.store.checkout(user["id"], id, body)


@route("GET", "/api/projects/{id}/tasks")
def tasks_list(h, user, id, **_):
    return 200, h.ctx.store.list_tasks(user["id"], id)


@route("POST", "/api/projects/{id}/tasks")
def tasks_create(h, user, id, body, **_):
    return 201, h.ctx.store.add_task(user["id"], id, body)


@route("PUT", "/api/tasks/{id}")
def tasks_update(h, user, id, body, **_):
    return 200, h.ctx.store.update_task(user["id"], id, body)


@route("PATCH", "/api/tasks/{id}/move")
def tasks_move(h, user, id, body, **_):
    return 200, h.ctx.store.move_task(user["id"], id, body.get("column"))


@route("DELETE", "/api/tasks/{id}")
def tasks_delete(h, user, id, **_):
    h.ctx.store.delete_task(user["id"], id)
    return 204, None


@route("GET", "/api/pensadero")
def pensadero_list(h, user, query, **_):
    return 200, h.ctx.store.list_pensadero(user["id"], (query.get("category") or [None])[0])


@route("POST", "/api/pensadero")
def pensadero_create(h, user, body, **_):
    return 201, h.ctx.store.add_pensadero(user["id"], body)


@route("PUT", "/api/pensadero/{id}")
def pensadero_update(h, user, id, body, **_):
    return 200, h.ctx.store.update_pensadero(user["id"], id, body)


@route("PATCH", "/api/pensadero/{id}/pin")
def pensadero_pin(h, user, id, **_):
    return 200, h.ctx.store.toggle_pin(user["id"], id)


@route("DELETE", "/api/pensadero/{id}")
def pensadero_delete(h, user, id, **_):
    h.ctx.store.delete_pensadero(user["id"], id)
    return 204, None


# Notas y listas de pendientes (tipo Keep). La app web las sincroniza por /api/sync;
# estas rutas las usan los widgets de Android (solo GET, POST y PUT: HttpURLConnection no admite PATCH).
NOTAS_LIMITE = {"error": "Demasiados cambios seguidos en tus listas. Prueba en un minuto."}


@route("GET", "/api/notas")
def notas_list(h, user, **_):
    return 200, h.ctx.store.list_notas(user["id"])


@route("POST", "/api/notas")
def notas_save(h, user, body, **_):
    if not h.ctx.notas_limiter.allow(user["id"]):
        return 429, NOTAS_LIMITE
    return 201, h.ctx.store.save_nota(user["id"], body)


@route("DELETE", "/api/notas/{id}")
def notas_delete(h, user, id, **_):
    if not h.ctx.notas_limiter.allow(user["id"]):
        return 429, NOTAS_LIMITE
    h.ctx.store.delete_nota(user["id"], id)
    return 204, None


@route("POST", "/api/notas/{id}/items")
def notas_item_add(h, user, id, body, **_):
    if not h.ctx.notas_limiter.allow(user["id"]):
        return 429, NOTAS_LIMITE
    return 201, h.ctx.store.add_nota_item(user["id"], id, body)


@route("PUT", "/api/notas/{id}/items/{item}")
def notas_item_update(h, user, id, item, body, **_):
    if not h.ctx.notas_limiter.allow(user["id"]):
        return 429, NOTAS_LIMITE
    return 200, h.ctx.store.update_nota_item(user["id"], id, item, body)


# ---------------- Agenda: suscripción por dirección iCal (solo lectura) ----------------
# La dirección es un secreto: se guarda cifrada y nunca vuelve al cliente.
@route("GET", "/api/agenda/suscripcion")
def agenda_suscripcion(h, user, **_):
    return 200, h.ctx.calendarios.estado(user["id"])


@route("PUT", "/api/agenda/suscripcion")
def agenda_suscribir(h, user, body, **_):
    try:
        return 200, h.ctx.calendarios.guardar(user["id"], body.get("url"))
    except CalendarioError as e:
        return 400, {"error": str(e)}


@route("POST", "/api/agenda/suscripcion/quitar")  # POST: hace falta red (no va a la cola de borrados sin conexión)
def agenda_desuscribir(h, user, **_):
    h.ctx.calendarios.quitar(user["id"])
    return 204, None


@route("POST", "/api/agenda/suscripcion/leer")
def agenda_leer(h, user, **_):
    try:
        ics = h.ctx.calendarios.leer(user["id"])
    except CalendarioError as e:
        return 502, {"error": str(e)}
    return (200, {"ics": ics}) if ics is not None else (204, None)


# ---------------- Google Calendar por OAuth: leer el principal y escribir en «Nexus» ----------------
def _google(fn):
    """Errores de Google → 502 con mensaje (o 409 si hay que volver a conectar)."""
    def envuelto(h, user, **kw):
        try:
            return fn(h, user, **kw)
        except GoogleError as e:
            return (409 if e.reconectar else 502), {"error": str(e), "reconectar": e.reconectar}
    return envuelto


@route("GET", "/api/google/estado")
def google_estado(h, user, **_):
    return 200, h.ctx.google.estado(user["id"])


@route("POST", "/api/google/conectar")
@_google
def google_conectar(h, user, **_):
    return 200, {"url": h.ctx.google.url_conectar(user["id"], url_publica(h))}


@route("GET", "/api/google/callback", public=True)
def google_callback(h, query, **_):
    uno = lambda k: (query.get(k) or [""])[0]  # noqa: E731
    try:
        base = h.ctx.google.callback(uno("state"), uno("code"), uno("error"))
        destino = f"{base}/index.html#google=ok"
    except GoogleError as e:
        base = url_publica(h) or ""
        destino = f"{base}/index.html#google=error"
        print(f"[Google] Conexión fallida: {e}")
    return 302, None, {"Location": destino, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer"}


@route("POST", "/api/google/leer")
@_google
def google_leer(h, user, **_):
    if not h.ctx.google.conectado(user["id"]):
        return 204, None
    leido = h.ctx.google.leer(user["id"])
    try:
        leido["tareas"] = h.ctx.google.importar_tareas(user["id"], h.ctx.store)  # lo dictado a Gemini, a Soltar
    except GoogleError:
        leido["tareas"] = 0  # el calendario sí llegó: las tareas se reintentan en la próxima pasada
    return 200, leido


@route("POST", "/api/google/espejo")
@_google
def google_espejo(h, user, body, **_):
    if not h.ctx.google.conectado(user["id"]):
        return 204, None
    eventos = body.get("eventos")
    if not isinstance(eventos, list):
        return 400, {"error": "Faltan los eventos."}
    return 200, h.ctx.google.espejo(user["id"], eventos)


@route("PUT", "/api/google/ajustes")
def google_ajustes(h, user, body, **_):
    h.ctx.google.set_espejo(user["id"], body.get("espejo") is not False)
    return 200, h.ctx.google.estado(user["id"])


@route("POST", "/api/google/desconectar")
def google_desconectar(h, user, **_):
    h.ctx.google.desconectar(user["id"])
    return 204, None


@route("GET", "/api/push/public-key")
def push_key(h, user, **_):
    if not h.ctx.push.enabled:
        return 503, {"error": "Web Push no está disponible en el servidor."}
    return 200, {"publicKey": h.ctx.push.public_key, "devices": h.ctx.push.count(user["id"])}


@route("GET", "/api/diagnostico")
def diagnostico(h, user, **_):
    """Solo síes y noes para la pantalla de estado: nunca valores de configuración."""
    return 200, {"cifrado": bool((os.getenv("NEXUS_SECRET_KEY") or "").strip()), "push": bool(h.ctx.push.enabled),
                 "dispositivos": h.ctx.push.count(user["id"]), "ia": jarvis.status()["provider"]}


@route("POST", "/api/push/subscribe")
def push_subscribe(h, user, body, **_):
    keys = body.get("keys") or {}
    try:
        h.ctx.push.subscribe(user["id"], body.get("endpoint"), keys.get("p256dh"), keys.get("auth"))
    except ValueError as e:
        return 400, {"error": str(e)}
    return 200, {"devices": h.ctx.push.count(user["id"])}


@route("POST", "/api/push/unsubscribe")
def push_unsubscribe(h, user, body, **_):
    h.ctx.push.unsubscribe(user["id"], body.get("endpoint"))
    return 200, {"devices": h.ctx.push.count(user["id"])}


@route("POST", "/api/push/test")
def push_test(h, user, **_):
    delivered = h.ctx.push.send_to_user(user["id"], "🔔 Nexus",
                                        "Los avisos con la app cerrada funcionan en este dispositivo.", "./index.html")
    return 200, {"delivered": delivered}


@route("POST", "/api/push/reminders")
def push_schedule(h, user, body, **_):
    try:
        return 201, h.ctx.push.schedule(user["id"], body.get("title"), body.get("body"), body.get("taskId"), body.get("sendAt"))
    except ValueError as e:
        return 400, {"error": str(e)}


@route("POST", "/api/push/reminders/replace")
def push_replace(h, user, body, **_):
    try:
        return 200, {"scheduled": h.ctx.push.replace(user["id"], body.get("prefix"), body.get("reminders"))}
    except ValueError as e:
        return 400, {"error": str(e)}


@route("POST", "/api/push/reminders/cancel")
def push_cancel_tasks(h, user, body, **_):
    """Quita los avisos pendientes de esos ids de tarea (p. ej. al borrar la fecha de una tarea)."""
    try:
        return 200, {"removed": h.ctx.push.cancel_tasks(user["id"], body.get("taskIds"))}
    except ValueError as e:
        return 400, {"error": str(e)}


@route("GET", "/api/push/reminders")
def push_pending(h, user, **_):
    return 200, h.ctx.push.pending(user["id"])


@route("DELETE", "/api/push/reminders/{id}")
def push_cancel(h, user, id, **_):
    if not id.isdigit():
        return 404, None
    return (204, None) if h.ctx.push.cancel(user["id"], int(id)) else (404, None)


def programar_repetida(h, user_id, copia):
    if copia and copia.get("dueAt"):
        try:
            h.ctx.push.schedule(user_id, copia["title"], None, copia["id"], copia["dueAt"])
        except ValueError:
            pass


@route("POST", "/api/tasks/{id}/hecha")
def task_done(h, user, id, body, **_):
    """«Hecho» de los avisos y del widget de Android, con la app cerrada."""
    copia = h.ctx.store.complete_task(user["id"], id, body.get("tz"))
    programar_repetida(h, user["id"], copia)
    return 200, {"ok": True, "siguiente": copia}


@route("POST", "/api/push/accion", public=True)
def push_accion(h, body, **_):
    """Botones «Hecho» y «+15 min» de la notificación web (sw.js). El service worker no tiene la sesión: vale la
    clave de ese aviso, que llegó cifrada dentro del propio push."""
    aviso = h.ctx.push.aviso_de_accion(body.get("id"), body.get("clave"))
    if not aviso or not aviso["destino"]:
        return 403, {"error": "Este aviso ya no se puede cambiar desde aquí."}
    que, user_id, destino = body.get("accion"), aviso["user_id"], aviso["destino"]
    if que == "mas15":
        h.ctx.push.posponer(aviso)
    elif que == "hecho" and destino[0] == "tarea":
        programar_repetida(h, user_id, h.ctx.store.complete_task(user_id, destino[1], body.get("tz")))
    elif que == "hecho" and destino[0] == "pensamiento":
        h.ctx.store.update_pensadero(user_id, destino[1], {"isResolved": True})
    elif que == "hecho" and destino[0] == "habito":
        if not h.ctx.store.mark_habit(user_id, *destino[1:]):
            return 404, {"error": "Ese hábito ya no existe."}
    else:
        return 400, {"error": "Acción no válida."}
    return 200, {"ok": True}


# Errores de JavaScript del navegador (js/app/features/errores.js)
@route("POST", "/api/client-errors")
def client_errors_add(h, user, body, **_):
    return 202, {"stored": h.ctx.client_log.add(user["id"], body)}


@route("GET", "/api/client-errors")
def client_errors_list(h, user, **_):
    return 200, h.ctx.client_log.recent(user["id"])


# ---------------- Manejador ----------------
class AppHandler(nexus_service.NexusRequestHandler):
    ctx = None  # Context, asignado al crear el servidor
    server_version = "NexusOrb"
    sys_version = ""

    # CORS: lista blanca (antes, Nexus respondía «*»)
    def _send_cors_headers(self):
        origin = self.headers.get("Origin")
        if origin and origin in self.ctx.allowed_origins:
            self.send_header("Access-Control-Allow-Origin", origin)
            self.send_header("Vary", "Origin")
        self.send_header("Access-Control-Allow-Methods", "GET, POST, PUT, PATCH, DELETE, OPTIONS")
        self.send_header("Access-Control-Allow-Headers", "Content-Type, Authorization, X-Requested-With, X-Confirm-Wipe")
        self.send_header("X-Content-Type-Options", "nosniff")
        self.send_header("Referrer-Policy", "strict-origin-when-cross-origin")
        self.send_header("Cache-Control", "no-store")

    def log_message(self, fmt, *args):  # sin tokens ni cuerpos en el log
        pass

    def bearer(self):
        header = self.headers.get("Authorization") or ""
        return header[7:].strip() if header.startswith("Bearer ") else None

    def client_ip(self):
        # nginx pone X-Real-IP. Solo se cree si la conexión llega de un proxy de confianza (NEXUS_TRUSTED_PROXIES:
        # por defecto este equipo y las redes de Docker). Cualquier otro, también uno de la red de casa, no puede
        # elegir su IP y saltarse los límites de intentos (H6).
        socket_ip = self.client_address[0]
        try:
            ip = ipaddress.ip_address(socket_ip)
            de_confianza = any(ip in red for red in self.ctx.trusted_proxies)
        except ValueError:
            de_confianza = False
        real = (self.headers.get("X-Real-IP") or "").strip()
        return real if real and de_confianza else socket_ip

    def _send_json(self, status, body, extra_headers=None):
        self.send_response(status)
        self._send_cors_headers()
        for k, v in (extra_headers or {}).items():
            self.send_header(k, v)
        if body is None:
            self.send_header("Content-Length", "0")
            self.end_headers()
            return
        data = json.dumps(body, ensure_ascii=False).encode("utf-8")
        self.send_header("Content-Type", "application/json; charset=utf-8")
        self.send_header("Content-Length", str(len(data)))
        self.end_headers()
        self.wfile.write(data)

    def _is_nexus(self, path):
        return path.startswith(NEXUS_PREFIXES) or path in ("/health", "")

    def _dispatch(self, method):
        parts = urlsplit(self.path)
        path = parts.path.rstrip("/") if parts.path != "/" else ""
        if (path + "/").startswith(NEXUS_WEB_PREFIX):
            path = path[len("/nexus"):]
            self.path = path + (f"?{parts.query}" if parts.query else "")
        if self._is_nexus(path):
            # IA y Jarvis: ahora exigen sesión también sin nginx (antes el puerto 8002 quedaba abierto)
            user = None if path in PUBLIC_NEXUS or method == "OPTIONS" else self.ctx.auth.resolve(self.bearer())
            if path not in PUBLIC_NEXUS and method != "OPTIONS" and not user:
                return self._send_json(401, None)
            # El correo usa la cuenta de Gmail del servidor: solo la gestiona el dueño (el primer usuario)
            if user and "/mail" in path and not self.ctx.auth.is_owner(user):
                return self._send_json(403, {"error": "Solo el dueño del servidor gestiona el correo."})
            # La IA cuesta dinero: límite por usuario
            if user and method == "POST" and "/mail" not in path and not (
                    self.ctx.ai_limiter.allow(user["id"]) and self.ctx.ai_global_limiter.allow("todas")):
                return self._send_json(429, {"error": "Has llegado al límite de uso de la IA por ahora. Prueba en un rato."}, {"Retry-After": "60"})
            handler = getattr(nexus_service.NexusRequestHandler, f"do_{method}", None)
            return handler(self) if handler else self._send_json(405, {"error": "Método no permitido."})
        if method == "OPTIONS":
            self.send_response(204)
            self._send_cors_headers()
            self.send_header("Content-Length", "0")
            return self.end_headers()
        try:
            self._handle_api(method, path, parse_qs(parts.query))
        except HttpError as e:
            self._send_json(e.status, {"error": e.message} if e.message else None)
        except NotFound as e:
            self._send_json(404, {"error": str(e)})
        except BadRequest as e:
            self._send_json(400, {"error": str(e)})
        except Exception as e:  # nunca filtrar trazas al cliente
            print(f"[API] Error en {method} {path}: {type(e).__name__}: {e}")
            self._send_json(500, {"error": "Error interno del servidor."})

    def _read_json(self):
        try:
            length = int(self.headers.get("Content-Length") or 0)
        except ValueError:
            length = 0
        if length > MAX_BODY:
            raise HttpError(413, "Petición demasiado grande (máx. 2 MB).")
        if length <= 0:
            return {}
        raw = self.rfile.read(length)
        try:
            body = json.loads(raw.decode("utf-8"))
        except (UnicodeDecodeError, json.JSONDecodeError):
            raise HttpError(400, "JSON no válido.")
        return body if isinstance(body, dict) else {}

    def _evento(self, fn, status, user, body, match):
        try:
            self.ctx.seguridad.registrar(fn.__name__, status, self.client_ip(), user, body, match.groupdict())
        except Exception as e:  # noqa: BLE001 — el registro nunca rompe la petición
            print(f"[seguridad] no se pudo registrar el evento: {type(e).__name__}")

    def _handle_api(self, method, path, query):
        for m, regex, fn, public in ROUTES:
            if m != method:
                continue
            match = regex.match(path)
            if not match:
                continue
            user = None
            if not public:
                user = self.ctx.auth.resolve(self.bearer())
                if not user:
                    raise HttpError(401)
            body = self._read_json() if method in ("POST", "PUT", "PATCH") else {}
            try:
                result = fn(self, user=user, body=body, query=query, **match.groupdict())
            except HttpError as e:
                self._evento(fn, e.status, user, body, match)
                raise
            status, payload = result[0], result[1]
            self._evento(fn, status, user, body, match)
            return self._send_json(status, payload, result[2] if len(result) > 2 else None)
        raise HttpError(404, "Ruta no encontrada.")

    def do_GET(self):
        self._dispatch("GET")

    def do_POST(self):
        self._dispatch("POST")

    def do_PUT(self):
        self._dispatch("PUT")

    def do_PATCH(self):
        self._dispatch("PATCH")

    def do_DELETE(self):
        self._dispatch("DELETE")

    def do_OPTIONS(self):
        self._dispatch("OPTIONS")

    def do_HEAD(self):
        self._dispatch("HEAD") if self._is_nexus(urlsplit(self.path).path.rstrip("/")) else self._send_json(200, None)


def build_server(ctx, host="", port=8081):
    handler = type("BoundAppHandler", (AppHandler,), {"ctx": ctx})
    return ThreadingHTTPServer((host, port), handler)


def create_context_from_env():
    db = Database(os.getenv("NEXUS_DB_PATH", os.path.join("data", "nexus.db")))
    Auth(db).bootstrap_admin(os.getenv("NEXUS_ADMIN_USER", "admin"), os.getenv("NEXUS_ADMIN_PASSWORD", ""))
    push = Push(db, os.getenv("NEXUS_VAPID_PUBLIC_KEY") or None, os.getenv("NEXUS_VAPID_PRIVATE_KEY") or None,
                os.getenv("NEXUS_PUSH_SUBJECT", "mailto:admin@localhost"), box=secretbox.from_env())
    return Context(db, push, os.getenv("CORS_ALLOWED_ORIGINS", DEFAULT_ORIGINS))


def backups_from_env(db):
    try:
        keep = int(os.getenv("NEXUS_BACKUP_KEEP") or 14)
    except ValueError:
        keep = 14
    from .secretbox import from_env
    return Backups(db, os.getenv("NEXUS_BACKUP_DIR") or None, keep, box=from_env())


def main():
    ctx = create_context_from_env()
    if ctx.push.enabled:
        ctx.push.start_scheduler()
    if ctx.google.disponible:
        ctx.google.start_scheduler(ctx.store)
    backups = backups_from_env(ctx.db)
    backups.start_scheduler()
    print(f"[Nexus] Copias de seguridad: {'diarias en ' + backups.directory if backups.enabled else 'desactivadas'}")
    port = int(os.getenv("PORT", "8081"))
    # NEXUS_HOST=127.0.0.1: solo este equipo (lo usa la app de escritorio). Vacío: todas las interfaces (Docker, red de casa)
    host = (os.getenv("NEXUS_HOST") or "").strip()
    httpd = build_server(ctx, host=host, port=port)
    print(f"[Nexus] Servidor único escuchando en http://{host or '0.0.0.0'}:{port} (API + IA)")
    httpd.serve_forever()
