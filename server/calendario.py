"""Suscripción a un calendario por su dirección iCal (Fase 0 de las integraciones con Google).

El usuario pega la «dirección secreta en formato iCal» de Google Calendar (o el enlace de un calendario de
Outlook o iCloud). El servidor la guarda cifrada con NEXUS_SECRET_KEY y la descarga cuando la app lo pide;
la app la lee con el mismo lector de .ics que ya usa para los archivos (AgendaCore.leerICS).

- Solo lectura: no se escribe nada en Google.
- La dirección es un secreto (quien la tenga ve el calendario): nunca se devuelve al cliente, solo su servicio.
- Solo se descargan direcciones https de los servicios conocidos (nada de IPs ni redes internas), sin seguir
  redirecciones a otros sitios, con tope de tamaño y de tiempo.
"""
import threading
import time
import urllib.error
import urllib.request
from urllib.parse import urlsplit

MAX_BYTES = 5 * 1024 * 1024  # el mismo tope que el archivo .ics subido a mano
TIMEOUT_S = 20
CACHE_S = 5 * 60  # varios dispositivos a la vez no descargan el calendario cada uno
MAX_URL = 2000

# Servicio → hosts permitidos (exactos o por sufijo con punto)
SERVICIOS = {
    "Google Calendar": ("calendar.google.com",),
    "Outlook": ("outlook.office365.com", "outlook.live.com", "outlook.office.com"),
    "iCloud": (".icloud.com",),
}


class CalendarioError(Exception):
    pass


def _servicio(host):
    host = (host or "").lower().rstrip(".")
    for nombre, hosts in SERVICIOS.items():
        for h in hosts:
            if host == h or (h.startswith(".") and host.endswith(h)):
                return nombre
    return None


def normalizar_url(url):
    """Devuelve (url https, servicio) o lanza CalendarioError con un mensaje para el usuario."""
    url = str(url or "").strip()
    if not url:
        raise CalendarioError("Pega la dirección del calendario.")
    if len(url) > MAX_URL:
        raise CalendarioError("Esa dirección es demasiado larga.")
    if url.lower().startswith("webcal://"):
        url = "https://" + url[len("webcal://"):]
    partes = urlsplit(url)
    if partes.scheme != "https":
        raise CalendarioError("La dirección debe empezar por https:// (o webcal://).")
    if partes.username or partes.password or partes.port not in (None, 443):
        raise CalendarioError("Esa dirección no es válida.")
    servicio = _servicio(partes.hostname)
    if not servicio:
        raise CalendarioError("Solo se aceptan direcciones de Google Calendar, Outlook o iCloud.")
    return url, servicio


class _SinRedirecciones(urllib.request.HTTPRedirectHandler):
    """Sigue una redirección solo si va a https y a un servicio permitido."""

    def redirect_request(self, req, fp, code, msg, headers, newurl):
        try:
            normalizar_url(newurl)
        except CalendarioError:
            raise urllib.error.HTTPError(newurl, code, "Redirección no permitida", headers, fp)
        return super().redirect_request(req, fp, code, msg, headers, newurl)


def descargar(url, opener=None):
    """Descarga el .ics. Lanza CalendarioError con un mensaje claro si falla."""
    url, _ = normalizar_url(url)
    opener = opener or urllib.request.build_opener(_SinRedirecciones())
    req = urllib.request.Request(url, headers={"User-Agent": "Nexus-agenda/1.0", "Accept": "text/calendar, */*;q=0.5"})
    try:
        with opener.open(req, timeout=TIMEOUT_S) as r:
            datos = r.read(MAX_BYTES + 1)
    except urllib.error.HTTPError as e:
        if e.code in (401, 403, 404):
            raise CalendarioError("El calendario ya no responde a esa dirección. Si la restableciste en Google, pega la nueva.")
        raise CalendarioError("El calendario no respondió. Se intentará más tarde.")
    except (urllib.error.URLError, TimeoutError, OSError):
        raise CalendarioError("No se pudo descargar el calendario. Se intentará más tarde.")
    if len(datos) > MAX_BYTES:
        raise CalendarioError("El calendario pasa de 5 MB.")
    texto = datos.decode("utf-8", errors="replace")
    if "BEGIN:VCALENDAR" not in texto.upper():
        raise CalendarioError("Esa dirección no devuelve un calendario. Usa la «dirección secreta en formato iCal».")
    return texto


class Suscripciones:
    """Una dirección iCal por cuenta, cifrada en la tabla settings."""

    def __init__(self, db, box, fetch=descargar, reloj=time.monotonic):
        self.db = db
        self.box = box
        self.fetch = fetch
        self.reloj = reloj
        self._cache = {}
        self._lock = threading.Lock()

    @staticmethod
    def _clave(user_id):
        return f"agenda.ical.{int(user_id)}"

    def _url(self, user_id):
        guardada = self.db.get_setting(self._clave(user_id))
        if not guardada:
            return None
        try:
            return self.box.open(guardada)
        except Exception:
            return None  # falta o cambió NEXUS_SECRET_KEY: como si no hubiera

    def estado(self, user_id):
        url = self._url(user_id)
        if not url:
            return {"activa": False, "cifrado": self.box.enabled}
        try:
            _, servicio = normalizar_url(url)
        except CalendarioError:
            servicio = "Calendario"
        return {"activa": True, "servicio": servicio, "cifrado": self.box.enabled}

    def guardar(self, user_id, url):
        if not self.box.enabled:
            raise CalendarioError("Falta NEXUS_SECRET_KEY en el servidor: sin ella la dirección no se puede guardar cifrada.")
        url, servicio = normalizar_url(url)
        ics = self.fetch(url)  # se prueba antes de guardar
        self.db.set_setting(self._clave(user_id), self.box.seal(url))
        with self._lock:
            self._cache[user_id] = (self.reloj(), ics)
        return {"activa": True, "servicio": servicio, "ics": ics}

    def quitar(self, user_id):
        self.db.execute("DELETE FROM settings WHERE key = ?", (self._clave(user_id),))
        with self._lock:
            self._cache.pop(user_id, None)

    def leer(self, user_id):
        """El .ics de la suscripción (de la caché si es reciente) o None si no hay suscripción."""
        url = self._url(user_id)
        if not url:
            return None
        with self._lock:
            hit = self._cache.get(user_id)
        if hit and self.reloj() - hit[0] < CACHE_S:
            return hit[1]
        ics = self.fetch(url)
        with self._lock:
            self._cache[user_id] = (self.reloj(), ics)
        return ics
