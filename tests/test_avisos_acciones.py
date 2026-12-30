"""Botones «Hecho» y «+15 min» de los avisos, fin del bloque de foco y silencio nocturno (server/push.py)."""
import time
from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

import pytest

from server.push import fin_silencio
from server.store import siguiente_fecha
from test_server import api  # noqa: F401 — la misma app de pruebas

TS = "2026-01-01T00:00:00Z"


@pytest.fixture()
def app(api):  # noqa: F811
    api.login()
    api.call("POST", "/api/push/subscribe", {"endpoint": "https://fcm.googleapis.com/fcm/send/9", "keys": {"p256dh": "a", "auth": "b"}})
    api.call("POST", "/api/sync", {
        "pensadero": [{"id": "pz", "content": "Llamar", "updatedAt": TS}],
        "projects": [{"id": "pr", "name": "P", "updatedAt": TS, "tasks": [
            {"id": "t1", "title": "Banco", "column": "proximo", "updatedAt": TS},
            {"id": "t2", "title": "Regar", "column": "proximo", "repeat": "diaria", "dueAt": "2026-01-01T15:00:00Z",
             "steps": [{"id": "s1", "text": "Agua", "done": True}], "updatedAt": TS},
            {"id": "t3", "title": "Ana", "column": "esperando", "followUpAt": "2026-01-01T15:00:00Z", "updatedAt": TS}]}],
        "modulos": {"habits": [{"id": "h1", "name": "Agua", "times": ["09:00", "21:00"], "updatedAt": TS, "marks": {}},
                               {"id": "med", "name": "X", "med": True, "updatedAt": TS, "marks": {}}]}})
    return api


def suena(app, task_id):
    """Programa el aviso para ya, lo envía y devuelve lo que recibe el navegador (None si no salió)."""
    app.sender.sent.clear()
    ya = int(time.time() * 1000) - 1000
    if task_id.startswith("habito:"):
        app.call("POST", "/api/push/reminders/replace", {"prefix": "habito:", "reminders": [{"taskId": task_id, "title": "x", "sendAt": ya}]})
    else:
        app.call("POST", "/api/push/reminders", {"title": "x", "taskId": task_id, "sendAt": ya})
    app.ctx.push.dispatch_due()
    return app.sender.sent[-1][1] if app.sender.sent else None


def pulsa(app, mensaje, accion, **cambios):
    a = mensaje["data"]["accion"]
    return app.call("POST", "/api/push/accion", {"id": a["id"], "clave": a["clave"], "accion": accion, **cambios}, token=None)[0]


def tarea(app, tid):
    return next(t for p in app.call("GET", "/api/sync")[1]["projects"] for t in p["tasks"] if t["id"] == tid)


def test_hecho_en_tarea_pensamiento_y_toma_sin_sesion(app):
    m = suena(app, "t1")
    assert m["data"]["accion"]["botones"] == ["hecho", "mas15"]
    assert pulsa(app, m, "hecho") == 200
    assert tarea(app, "t1")["column"] == "victorias" and tarea(app, "t1")["doneAt"]
    assert pulsa(app, suena(app, "pz"), "hecho") == 200
    assert app.call("GET", "/api/sync")[1]["pensadero"][0]["isResolved"] is True
    hoy = datetime.now(timezone.utc).date().isoformat()
    assert pulsa(app, suena(app, f"habito:h1:{hoy}:0900-0"), "hecho") == 200
    marcas = app.call("GET", "/api/sync")[1]["modulos"]["habits"][0]["marks"]
    assert list(marcas) == [f"{hoy}@09:00"], "solo esa toma"
    assert suena(app, f"habito:h1:{hoy}:0900-0") is None
    assert suena(app, f"habito:h1:{hoy}:2100-0") is not None


def test_hecho_en_una_tarea_que_se_repite_prepara_la_siguiente_una_sola_vez(app):
    m = suena(app, "t2")
    assert pulsa(app, m, "hecho", tz="America/Mexico_City") == 200
    assert pulsa(app, m, "hecho", tz="America/Mexico_City") == 200
    copias = [t for p in app.call("GET", "/api/sync")[1]["projects"] for t in p["tasks"] if t["id"].startswith("t2-r-")]
    assert len(copias) == 1
    assert copias[0]["column"] == "proximo" and copias[0]["steps"][0]["done"] is False
    assert copias[0]["dueAt"] > datetime.now(timezone.utc).isoformat()
    assert copias[0]["id"] in [r["taskId"] for r in app.call("GET", "/api/push/reminders")[1]]
    # El widget de Android usa la ruta con sesión
    assert app.call("POST", "/api/tasks/t1/hecha", {"tz": "no/existe"})[1] == {"ok": True, "siguiente": None}
    assert app.call("POST", "/api/tasks/nada/hecha", {})[0] == 404


def test_mas15_vuelve_a_sonar_y_se_calla_si_ya_esta_hecha(app):
    m = suena(app, "t1")
    assert pulsa(app, m, "mas15") == 200 and pulsa(app, m, "mas15") == 200
    pendientes = app.call("GET", "/api/push/reminders")[1]
    assert [r["taskId"] for r in pendientes] == ["pospuesto:t1"]
    assert 14 * 60 < pendientes[0]["sendAt"] / 1000 - time.time() <= 15 * 60
    vence = lambda: app.db.execute("UPDATE push_reminders SET send_at = ? WHERE sent_at IS NULL",  # noqa: E731
                                   ((datetime.now(timezone.utc) - timedelta(seconds=5)).isoformat(),))
    app.sender.sent.clear()
    vence()
    app.ctx.push.dispatch_due()
    otra = app.sender.sent[-1][1]
    assert otra["tag"] == "t1", "sustituye al anterior en la bandeja"
    assert pulsa(app, otra, "mas15") == 200
    app.call("PUT", "/api/tasks/t1", {"column": "victorias"})
    app.sender.sent.clear()
    vence()
    app.ctx.push.dispatch_due()
    assert app.sender.sent == []
    # Cambiar la fecha en la app quita el pospuesto
    pulsa(app, suena(app, "pz"), "mas15")
    app.call("POST", "/api/push/reminders", {"title": "x", "taskId": "pz", "sendAt": int(time.time() * 1000) + 3600_000})
    assert [r["taskId"] for r in app.call("GET", "/api/push/reminders")[1]] == ["pz"]


def test_la_clave_solo_vale_para_su_aviso_y_un_dia(app):
    a, b = suena(app, "t1"), suena(app, "pz")
    assert pulsa(app, a, "hecho", clave="x") == 403
    assert pulsa(app, a, "hecho", clave=b["data"]["accion"]["clave"]) == 403
    assert pulsa(app, a, "hecho", id="1") == 403 and pulsa(app, a, "hecho", clave="ñ") == 403
    assert pulsa(app, a, "borrar") == 400
    viejo = (datetime.now(timezone.utc) - timedelta(hours=25)).isoformat()
    app.db.execute("UPDATE push_reminders SET sent_at = ?", (viejo,))
    assert pulsa(app, a, "hecho") == 403
    assert tarea(app, "t1")["column"] == "proximo"
    app.db.execute("UPDATE push_reminders SET sent_at = ?", (datetime.now(timezone.utc).isoformat(),))
    app.db.execute("UPDATE users SET disabled_at = ?", (viejo,))
    assert pulsa(app, a, "hecho") == 403, "cuenta en pausa"


def test_que_avisos_llevan_botones(app):
    assert suena(app, "t3:seguir")["data"]["accion"]["botones"] == ["mas15"]
    foco = suena(app, "foco:bloque")
    assert foco["data"] == {"url": "./index.html#ahora"}
    assert "accion" not in suena(app, "sin-sincronizar")["data"]
    app.call("POST", "/api/push/reminders", {"title": "x", "taskId": "foco:bloque", "sendAt": int(time.time() * 1000) + 60000})
    assert app.call("POST", "/api/push/reminders/cancel", {"taskIds": ["foco:bloque"]})[1] == {"removed": 1}


def test_fin_silencio():
    mx = ZoneInfo("America/Mexico_City")
    a = lambda h, m=0: datetime(2026, 12, 29, h, m, tzinfo=mx)  # noqa: E731
    assert fin_silencio(a(23), "22:00", "08:00") == datetime(2026, 12, 30, 8, tzinfo=mx)
    assert fin_silencio(a(7, 59), "22:00", "08:00") == a(8)
    assert fin_silencio(a(8), "22:00", "08:00") is None and fin_silencio(a(21, 59), "22:00", "08:00") is None
    assert fin_silencio(a(14), "13:00", "15:00") == a(15)
    assert fin_silencio(a(14), "13:00", "13:00") is None and fin_silencio(a(14), None, "x") is None


def test_silencio_espera_salvo_medicacion_agenda_y_foco(app):
    utc_ahora = datetime.now(timezone.utc)
    desde, hasta = ((utc_ahora + timedelta(hours=h)).strftime("%H:%M") for h in (-1, 1))
    ajustes = {"id": "ajustes", "silencio": True, "desde": desde, "hasta": hasta, "tz": "UTC", "updatedAt": utc_ahora.isoformat()}
    doc = app.call("POST", "/api/sync", {"modulos": {"avisos": [ajustes, {"id": "otro", "silencio": True}]}})[1]["modulos"]["avisos"]
    assert len(doc) == 1 and doc[0]["silencio"] is True and doc[0]["desde"] == desde
    ayer = (utc_ahora - timedelta(days=2)).date().isoformat()
    assert suena(app, "t1") is None
    pendiente = app.call("GET", "/api/push/reminders")[1]
    assert pendiente[0]["taskId"] == "t1" and 0 < pendiente[0]["sendAt"] / 1000 - time.time() <= 3600
    assert suena(app, f"habito:h1:{ayer}:2100-0") is None
    assert [r["taskId"] for r in app.call("GET", "/api/push/reminders")[1]] == ["t1"], "el hábito de otro día se descarta"
    assert suena(app, f"habito:med:{ayer}:0") is not None
    assert suena(app, "foco:bloque") is not None and suena(app, "evento:e1:0") is not None
    app.call("POST", "/api/sync", {"modulos": {"avisos": [{**ajustes, "silencio": False, "updatedAt": "2099-01-01T00:00:00Z"}]}})
    assert suena(app, "t1") is not None


def test_ajustes_de_avisos_no_validos(app):
    malo = {"id": "ajustes", "silencio": "si", "desde": "99:99", "hasta": 8, "tz": "../../etc/passwd", "updatedAt": TS}
    d = app.call("POST", "/api/sync", {"modulos": {"avisos": [malo]}})[1]["modulos"]["avisos"][0]
    assert (d["silencio"], d["desde"], d["hasta"], d.get("tz")) == (False, "22:00", "08:00", None)


def test_siguiente_fecha_como_en_el_navegador():
    d = lambda s: datetime.fromisoformat(s).replace(tzinfo=timezone.utc)  # noqa: E731
    mx, es = ZoneInfo("America/Mexico_City"), ZoneInfo("Europe/Madrid")
    assert siguiente_fecha(d("2026-01-31T18:00"), "mensual", d("2026-01-31T19:00"), mx) == d("2026-02-28T18:00")
    assert siguiente_fecha(d("2026-01-31T18:00"), "mensual", d("2026-03-05T00:00"), mx) == d("2026-03-31T18:00")
    assert siguiente_fecha(d("2026-03-28T08:00"), "diaria", d("2026-03-28T09:00"), es) == d("2026-03-29T07:00"), "misma hora con cambio de horario"
    assert siguiente_fecha(d("2026-12-01T18:00"), "semanal", d("2026-12-20T00:00"), mx) == d("2026-12-22T18:00")
    assert siguiente_fecha(None, None, d("2026-12-20T00:00")) is None
