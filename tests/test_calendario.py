"""Suscripción a un calendario por dirección iCal (server/calendario.py) y sus rutas."""
import io
import sys
import urllib.error
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server import calendario  # noqa: E402
from server.calendario import CalendarioError, Suscripciones, normalizar_url  # noqa: E402
from server.db import Database  # noqa: E402
from server.secretbox import SecretBox  # noqa: E402
from tests.test_server import api  # noqa: E402,F401  (misma API de prueba)

ICS = "BEGIN:VCALENDAR\r\nX-WR-CALNAME:Personal\r\nEND:VCALENDAR\r\n"
URL = "https://calendar.google.com/calendar/ical/ana%40gmail.com/private-abc123/basic.ics"


def test_normalizar_url_solo_servicios_conocidos():
    assert normalizar_url(URL) == (URL, "Google Calendar")
    assert normalizar_url("webcal://p42-caldav.icloud.com/published/2/xyz")[1] == "iCloud"
    assert normalizar_url("https://outlook.office365.com/owa/calendar/a/b/calendar.ics")[1] == "Outlook"
    for mala in ("", "http://calendar.google.com/x.ics", "https://evil.com/calendar.google.com.ics",
                 "https://calendar.google.com.evil.com/x", "https://127.0.0.1/x.ics", "https://user:pw@calendar.google.com/x",
                 "https://calendar.google.com:8443/x", "file:///etc/passwd", "https://icloud.com.evil.net/x", "https://x" + "a" * 3000):
        with pytest.raises(CalendarioError):
            normalizar_url(mala)


class _Resp(io.BytesIO):
    def __enter__(self):
        return self

    def __exit__(self, *a):
        return False


class _Opener:
    def __init__(self, data=None, error=None):
        self.data, self.error, self.urls = data, error, []

    def open(self, req, timeout=None):
        self.urls.append(req.full_url)
        if self.error:
            raise self.error
        return _Resp(self.data)


def test_descargar_comprueba_contenido_y_errores(monkeypatch):
    assert calendario.descargar(URL, opener=_Opener(ICS.encode())) == ICS
    with pytest.raises(CalendarioError, match="no devuelve un calendario"):
        calendario.descargar(URL, opener=_Opener(b"<html>login</html>"))
    with pytest.raises(CalendarioError, match="ya no responde"):
        calendario.descargar(URL, opener=_Opener(error=urllib.error.HTTPError(URL, 404, "x", {}, None)))
    with pytest.raises(CalendarioError, match="más tarde"):
        calendario.descargar(URL, opener=_Opener(error=urllib.error.URLError("dns")))
    monkeypatch.setattr(calendario, "MAX_BYTES", 10)
    with pytest.raises(CalendarioError, match="5 MB"):
        calendario.descargar(URL, opener=_Opener(ICS.encode()))


def test_redireccion_a_otro_sitio_se_rechaza():
    h = calendario._SinRedirecciones()
    with pytest.raises(urllib.error.HTTPError):
        h.redirect_request(None, None, 302, "Found", {}, "https://169.254.169.254/latest/meta-data")


def test_suscripcion_cifrada_cache_y_quitar(tmp_path):
    db = Database(str(tmp_path / "c.db"))
    llamadas = []
    reloj = [0.0]

    def fetch(url):
        llamadas.append(url)
        return ICS

    subs = Suscripciones(db, SecretBox("clave-de-prueba"), fetch=fetch, reloj=lambda: reloj[0])
    assert subs.estado(1) == {"activa": False, "cifrado": True}
    assert subs.leer(1) is None
    out = subs.guardar(1, URL)
    assert out["activa"] and out["servicio"] == "Google Calendar" and out["ics"] == ICS
    guardada = db.get_setting("agenda.ical.1")
    assert guardada.startswith("enc:v1:") and "private-abc123" not in guardada
    assert subs.estado(1) == {"activa": True, "servicio": "Google Calendar", "cifrado": True}
    assert subs.leer(1) == ICS and len(llamadas) == 1  # de la caché
    reloj[0] += calendario.CACHE_S + 1
    assert subs.leer(1) == ICS and len(llamadas) == 2
    assert subs.leer(2) is None  # cada cuenta la suya
    subs.quitar(1)
    assert subs.leer(1) is None and db.get_setting("agenda.ical.1") is None


def test_sin_clave_no_se_guarda(tmp_path):
    subs = Suscripciones(Database(str(tmp_path / "c.db")), SecretBox(""), fetch=lambda u: ICS)
    with pytest.raises(CalendarioError, match="NEXUS_SECRET_KEY"):
        subs.guardar(1, URL)


def test_rutas_agenda_suscripcion(api):
    api.login()
    subs = api.ctx.calendarios
    subs.box = SecretBox("clave-de-prueba")
    subs.fetch = lambda url: ICS
    assert api.call("GET", "/api/agenda/suscripcion")[1] == {"activa": False, "cifrado": True}
    assert api.call("POST", "/api/agenda/suscripcion/leer")[0] == 204
    status, err, _ = api.call("PUT", "/api/agenda/suscripcion", {"url": "https://evil.com/x.ics"})
    assert status == 400 and "Google Calendar" in err["error"]
    status, body, _ = api.call("PUT", "/api/agenda/suscripcion", {"url": URL})
    assert status == 200 and body["ics"] == ICS and "url" not in body
    estado = api.call("GET", "/api/agenda/suscripcion")[1]
    assert estado["activa"] and "private-abc123" not in str(estado)
    assert api.call("POST", "/api/agenda/suscripcion/leer")[1] == {"ics": ICS}

    def falla(url):
        raise CalendarioError("No se pudo descargar el calendario. Se intentará más tarde.")
    subs.fetch, subs._cache = falla, {}
    status, err, _ = api.call("POST", "/api/agenda/suscripcion/leer")
    assert status == 502 and "más tarde" in err["error"]
    assert api.call("POST", "/api/agenda/suscripcion/quitar")[0] == 204
    assert api.call("GET", "/api/agenda/suscripcion")[1]["activa"] is False
    assert api.call("GET", "/api/agenda/suscripcion", token=None)[0] == 401
