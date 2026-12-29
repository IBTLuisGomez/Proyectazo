"""Google Calendar por OAuth (server/google_cal.py): conexión, lectura del principal y espejo en «Nexus»."""
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server import google_cal  # noqa: E402
from server.db import Database  # noqa: E402
from server.google_cal import GoogleCalendar, GoogleError, id_google  # noqa: E402
from server.secretbox import SecretBox  # noqa: E402
from tests.test_server import api  # noqa: E402,F401

AHORA = datetime(2026, 12, 14, 18, 0, tzinfo=timezone.utc)
SCOPE = " ".join(google_cal.SCOPES)


class FakeGoogle:
    """Simula los servicios de Google que usa el módulo."""

    def __init__(self):
        self.llamadas = []
        self.nexus = {}       # eventos del calendario «Nexus»
        self.principal = []
        self.tareas = []
        self.tareas_query = None
        self.refresh_ok = True
        self.scope = SCOPE

    def __call__(self, method, url, data=None, headers=None, form=False):
        self.llamadas.append((method, url.split("?")[0]))
        if url == google_cal.TOKEN_URL:
            if data["grant_type"] == "authorization_code":
                assert data["code_verifier"] and data["redirect_uri"].endswith("/api/google/callback")
                return 200, {"access_token": "at1", "refresh_token": "rt-secreto", "expires_in": 3600, "scope": self.scope}
            return (200, {"access_token": "at2", "expires_in": 3600}) if self.refresh_ok else (400, {"error": "invalid_grant"})
        if url == google_cal.REVOKE_URL:
            return 200, {}
        if url.startswith(google_cal.TASKS_API):
            self.tareas_query = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
            return 200, {"items": self.tareas}
        path = urllib.parse.urlsplit(url).path.replace("/calendar/v3", "")
        if path == "/calendars/primary/events":
            return 200, {"items": self.principal}
        if path == "/calendars" and method == "POST":
            return 200, {"id": "nexus123@group.calendar.google.com"}
        if path.startswith("/calendars/nexus123%40group.calendar.google.com/events") or path.startswith("/calendars/nexus123@group.calendar.google.com/events"):
            partes = path.split("/events")
            gid = partes[1].strip("/")
            if method == "GET":
                return 200, {"items": list(self.nexus.values())}
            if method == "POST":
                self.nexus[data["id"]] = data
                return 200, data
            if method == "PUT":
                self.nexus[gid] = data
                return 200, data
            if method == "DELETE":
                self.nexus.pop(gid, None)
                return 204, {}
        return 404, {}


@pytest.fixture()
def g(tmp_path):
    fake = FakeGoogle()
    cal = GoogleCalendar(Database(str(tmp_path / "g.db")), SecretBox("clave"), "cid", "csecret", http=fake)
    cal.fake = fake
    return cal


def conectar(g, user=1):
    url = g.url_conectar(user, "https://nexus.example.com")
    q = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))
    assert q["redirect_uri"] == "https://nexus.example.com/api/google/callback"
    assert q["code_challenge_method"] == "S256" and q["access_type"] == "offline"
    assert set(q["scope"].split()) == set(google_cal.SCOPES)
    return g.callback(q["state"], "codigo")


def test_conectar_guarda_el_permiso_cifrado_y_el_state_vale_una_vez(g):
    assert g.estado(1) == {"disponible": True, "conectado": False, "espejo": True}
    url = g.url_conectar(1, "https://nexus.example.com")
    state = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))["state"]
    assert g.callback(state, "codigo") == "https://nexus.example.com"
    guardado = g.db.get_setting("google.refresh.1")
    assert guardado.startswith("enc:v1:") and "rt-secreto" not in guardado
    assert g.estado(1)["conectado"] and not g.conectado(2)
    with pytest.raises(GoogleError, match="caducó"):
        g.callback(state, "codigo")  # no se puede reutilizar
    with pytest.raises(GoogleError, match="caducó"):
        g.callback("inventado", "codigo")


def test_sin_configuracion_o_sin_https_no_conecta(tmp_path, g):
    sin = GoogleCalendar(Database(str(tmp_path / "s.db")), SecretBox(""), "cid", "csecret")
    assert not sin.disponible
    with pytest.raises(GoogleError, match="NEXUS_SECRET_KEY"):
        sin.url_conectar(1, "https://x.com")
    with pytest.raises(GoogleError, match="https"):
        g.url_conectar(1, "http://192.168.1.5:8080")
    with pytest.raises(GoogleError, match="https"):
        g.url_conectar(1, "")


def test_permisos_incompletos_o_denegados(g):
    g.fake.scope = google_cal.SCOPES[0]
    with pytest.raises(GoogleError, match="todas las casillas"):
        conectar(g)
    assert not g.conectado(1)
    url = g.url_conectar(1, "https://nexus.example.com")
    state = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(url).query))["state"]
    with pytest.raises(GoogleError, match="permiso"):
        g.callback(state, "", "access_denied")


def test_tareas_de_google_llegan_a_soltar_una_vez(tmp_path, g):
    from server.store import Store
    store = Store(g.db)
    assert g.tareas_nuevas(1) == []  # sin conectar
    conectar(g)
    assert g.usuarios_conectados() == [1]
    g.fake.tareas = [
        {"id": "t1", "title": "Comprar pan", "status": "needsAction", "due": "2026-12-30T00:00:00.000Z"},
        {"id": "t2", "title": "Llamar a Marta", "notes": "por lo del viernes", "status": "needsAction"},
        {"id": "t3", "title": "Hecha", "status": "completed"},
        {"id": "t4", "title": "  ", "status": "needsAction"},
    ]
    assert g.importar_tareas(1, store) == 2
    assert g.fake.tareas_query["updatedMin"] == g.db.get_setting("google.tareas_desde.1"), "solo lo nuevo desde que se conectó"
    assert g.fake.tareas_query["showCompleted"] == "false"
    textos = sorted(p["content"] for p in store.list_pensadero(1))
    assert textos == ["Comprar pan (para el 30/12)", "Llamar a Marta\npor lo del viernes"]
    assert all(p["source"] == "google_tasks" for p in store.list_pensadero(1))
    assert g.importar_tareas(1, store) == 0, "no se duplica"
    # Borrada en Nexus: no vuelve
    item = next(p for p in store.list_pensadero(1) if p["content"].startswith("Comprar"))
    store.delete_pensadero(1, item["id"])
    assert g.importar_tareas(1, store) == 0
    assert len(store.list_pensadero(1)) == 1


def test_leer_el_principal(g):
    conectar(g)
    g.fake.principal = [
        {"id": "a", "summary": "Dentista", "location": "Centro", "start": {"dateTime": "2026-12-15T17:00:00-06:00"}, "end": {"dateTime": "2026-12-15T18:00:00-06:00"}},
        {"id": "b", "summary": "Vacaciones", "start": {"date": "2026-12-24"}, "end": {"date": "2026-12-26"}, "transparency": "transparent"},
        {"id": "c", "status": "cancelled"},
    ]
    leido = g.leer(1, AHORA)
    assert leido["nombre"] == "Google Calendar" and len(leido["eventos"]) == 2
    dentista, vacaciones = leido["eventos"]
    assert dentista["title"] == "Dentista" and dentista["place"] == "Centro" and not dentista["allDay"]
    assert vacaciones["allDay"] and vacaciones["free"] and vacaciones["start"] == "2026-12-24T00:00:00"
    assert g.leer(1, AHORA)["eventos"][0]["id"] == dentista["id"], "ids estables"


def test_espejo_crea_cambia_y_quita_solo_en_el_calendario_nexus(g):
    conectar(g)
    eventos = [
        {"id": "e1", "title": "Foco: informe", "start": "2026-12-15T16:00:00.000Z", "end": "2026-12-15T17:00:00.000Z"},
        {"id": "e2", "title": "Cumple", "start": "2026-12-20T06:00:00.000Z", "end": "2026-12-21T06:00:00.000Z", "allDay": True},
        {"id": "e3", "title": "", "start": "2026-12-15T16:00:00.000Z", "end": "2026-12-15T17:00:00.000Z"},
    ]
    assert g.espejo(1, eventos, AHORA) == {"creados": 2, "cambiados": 0, "quitados": 0}
    creado = g.fake.nexus[id_google("e1")]
    assert creado["reminders"] == {"useDefault": False, "overrides": []}
    assert g.fake.nexus[id_google("e2")]["start"] == {"date": "2026-12-20"}
    assert not any("primary" in u and m != "GET" for m, u in g.fake.llamadas), "nunca escribe en el principal"
    assert g.espejo(1, eventos, AHORA) == {"creados": 0, "cambiados": 0, "quitados": 0}
    eventos[0] = {**eventos[0], "title": "Foco: informe final"}
    assert g.espejo(1, eventos[:1], AHORA) == {"creados": 0, "cambiados": 1, "quitados": 1}
    assert list(g.fake.nexus) == [id_google("e1")]
    assert sum(1 for m, u in g.fake.llamadas if m == "POST" and u.endswith("/calendars")) == 1, "el calendario se crea una vez"
    g.set_espejo(1, False)
    assert g.espejo(1, [], AHORA)["apagado"] and list(g.fake.nexus) == [id_google("e1")]


def test_permiso_retirado_pide_reconectar_y_desconectar_revoca(g):
    conectar(g)
    g._accesos.clear()
    g.fake.refresh_ok = False
    with pytest.raises(GoogleError) as e:
        g.leer(1, AHORA)
    assert e.value.reconectar and not g.conectado(1)
    g.fake.refresh_ok = True
    conectar(g)
    g.espejo(1, [], AHORA)
    g.desconectar(1)
    assert ("POST", google_cal.REVOKE_URL) in g.fake.llamadas
    assert not g.conectado(1) and g.db.get_setting("google.calendario.1") is None


def test_rutas_google(api, monkeypatch):
    api.login()
    fake = FakeGoogle()
    g = api.ctx.google
    g.box, g.client_id, g.client_secret, g.http = SecretBox("clave"), "cid", "csecret", fake
    monkeypatch.setenv("NEXUS_PUBLIC_URL", "https://nexus.example.com")
    assert api.call("GET", "/api/google/estado")[1] == {"disponible": True, "conectado": False, "espejo": True}
    assert api.call("POST", "/api/google/leer")[0] == 204
    status, body, _ = api.call("POST", "/api/google/conectar")
    state = dict(urllib.parse.parse_qsl(urllib.parse.urlsplit(body["url"]).query))["state"]
    # El callback es público (vuelve de Google) y redirige a la app


    class SinSeguir(urllib.request.HTTPRedirectHandler):
        def redirect_request(self, *a, **k):
            return None
    opener = urllib.request.build_opener(SinSeguir)
    try:
        opener.open(f"http://127.0.0.1:{api.ctx_port}/api/google/callback?state={state}&code=c", timeout=10)
        assert False, "esperaba una redirección"
    except urllib.error.HTTPError as e:
        assert e.code == 302 and e.headers["Location"] == "https://nexus.example.com/index.html#google=ok"
    try:
        opener.open(f"http://127.0.0.1:{api.ctx_port}/api/google/callback?state=malo&code=c", timeout=10)
    except urllib.error.HTTPError as e:
        assert e.code == 302 and e.headers["Location"].endswith("#google=error")
    assert api.call("GET", "/api/google/estado")[1]["conectado"]
    fake.tareas = [{"id": "t9", "title": "Dictado a Gemini", "status": "needsAction"}]
    leido = api.call("POST", "/api/google/leer")[1]
    assert leido["eventos"] == [] and leido["tareas"] == 1
    assert any(p["content"] == "Dictado a Gemini" for p in api.call("GET", "/api/sync")[1]["pensadero"])
    assert api.call("POST", "/api/google/espejo", {"eventos": "x"})[0] == 400
    ev = {"id": "e1", "title": "Foco", "start": "2030-01-01T10:00:00.000Z", "end": "2030-01-01T11:00:00.000Z"}
    monkeypatch.setattr(google_cal, "DIAS_LECTURA", 9999)
    assert api.call("POST", "/api/google/espejo", {"eventos": [ev]})[1]["creados"] == 1
    assert api.call("PUT", "/api/google/ajustes", {"espejo": False})[1]["espejo"] is False
    assert api.call("POST", "/api/google/desconectar")[0] == 204
    assert api.call("GET", "/api/google/estado")[1]["conectado"] is False
    assert api.call("POST", "/api/google/conectar", token=None)[0] == 401
