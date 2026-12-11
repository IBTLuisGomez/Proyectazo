"""Proyectos y tareas (server/store.py): vaciar campos, límite de foco en Baúl y sincronización,
campos nuevos de la tarea (enlace, repetir, esperando a) y el documento del Lienzo."""
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent
sys.path.insert(0, str(ROOT))

from server.db import Database  # noqa: E402
from server.store import Store, clean_lienzo  # noqa: E402


def _store(tmp_path):
    db = Database(str(tmp_path / "t.db"))
    owner = db.execute("INSERT INTO users(username, password_hash) VALUES ('ana', 'x')").lastrowid
    return Store(db), owner


def _tarea(store, owner, pid="p1", tid="t1", **extra):
    store.save_project(owner, {"id": pid, "name": "Casa"})
    return store.add_task(owner, pid, {"id": tid, "title": "Llamar", **extra})


def test_null_vacia_notas_fecha_codigo_y_enlace(tmp_path):
    store, owner = _store(tmp_path)
    _tarea(store, owner, notes="privado", dueAt="2026-12-20T10:00:00Z", codeSnippet="ls", link="https://ejemplo.org/a")
    t = store.update_task(owner, "t1", {"notes": None, "dueAt": None, "codeSnippet": None, "link": None})
    for campo in ("notes", "dueAt", "codeSnippet", "link"):
        assert t[campo] is None, campo  # null y no ausente: los demás dispositivos lo quitan al mezclar
    # Sin la clave no se toca nada (PUT parcial)
    store.update_task(owner, "t1", {"notes": "otra"})
    assert store.update_task(owner, "t1", {"column": "proximo"})["notes"] == "otra"


def test_sync_mas_nueva_tambien_vacia(tmp_path):
    store, owner = _store(tmp_path)
    _tarea(store, owner, notes="privado")
    store.push(owner, {"projects": [{"id": "p1", "name": "Casa", "updatedAt": "2099-01-01T00:00:00Z",
                                     "tasks": [{"id": "t1", "title": "Llamar", "notes": None,
                                                "updatedAt": "2099-01-01T00:00:00Z"}]}]})
    assert store.list_tasks(owner, "p1")[0]["notes"] is None


def test_campos_nuevos_validados(tmp_path):
    store, owner = _store(tmp_path)
    t = _tarea(store, owner, link="javascript:alert(1)", repeat="cada-hora", rank="x",
               waitingFor="Ana", followUpAt="2026-12-15T10:00:00Z")
    assert t.get("link") is None and t.get("repeat") is None and "rank" not in t
    assert t["waitingFor"] == "Ana" and t["followUpAt"].startswith("2026-12-15")
    t = store.update_task(owner, "t1", {"link": "https://x.org/ruta?a=1", "repeat": "mensual", "rank": 20,
                                        "doneAt": "2026-12-11T09:00:00Z"})
    assert t["link"] == "https://x.org/ruta?a=1" and t["repeat"] == "mensual" and t["rank"] == 20
    assert t["doneAt"].startswith("2026-12-11")


def test_foco_no_cuenta_el_baul_y_el_sync_no_pasa_de_3(tmp_path):
    store, owner = _store(tmp_path)
    store.save_project(owner, {"id": "p1", "name": "A"})
    for i in range(3):
        store.add_task(owner, "p1", {"id": f"a{i}", "title": f"a{i}", "column": "enfoco"})
    # El proyecto pasa al Baúl (el cascarón llega con inBaul): sus tareas dejan de contar
    store.push(owner, {"projects": [{"id": "p1", "name": "🔒", "inBaul": True, "baulSellado": "x",
                                     "updatedAt": "2099-01-01T00:00:00Z", "tasks": []}]})
    assert store._count_focus(owner) == 0
    # Dos dispositivos sin red: el sync no deja más de 3 en foco
    store.save_project(owner, {"id": "p2", "name": "B"})
    tareas = [{"id": f"b{i}", "title": f"b{i}", "column": "enfoco", "updatedAt": "2099-01-01T00:00:00Z"} for i in range(5)]
    store.push(owner, {"projects": [{"id": "p2", "name": "B", "updatedAt": "2099-01-01T00:00:00Z", "tasks": tareas}]})
    columnas = [t["column"] for t in store.list_tasks(owner, "p2")]
    assert columnas.count("enfoco") == 3 and columnas.count("proximo") == 2
    # Y una ya existente que pasa a foco por sync también se queda en Siguiente
    store.add_task(owner, "p2", {"id": "b9", "title": "b9", "column": "proximo"})
    store.push(owner, {"projects": [{"id": "p2", "name": "B", "tasks": [
        {"id": "b9", "title": "b9", "column": "enfoco", "updatedAt": "2099-01-02T00:00:00Z"}]}]})
    assert next(t for t in store.list_tasks(owner, "p2") if t["id"] == "b9")["column"] == "proximo"


def test_lienzo_se_sincroniza_saneado(tmp_path):
    store, owner = _store(tmp_path)
    img = "data:image/jpeg;base64," + "A" * 1000
    store.save_modulos(owner, {"lienzo": [{"id": "lienzo", "image": img, "updatedAt": "2026-12-11T10:00:00Z", "otro": 1,
                                           "notes": [{"id": "n1", "text": "hola", "colorClass": "x\" onclick=", "x": "9", "y": 50},
                                                     {"sin": "id"}]}]})
    doc = store.list_modulos(owner)["lienzo"][0]
    assert doc["image"] == img and "otro" not in doc
    assert doc["notes"] == [{"id": "n1", "text": "hola", "colorClass": "bg-amber-400 text-slate-950",
                             "borderClass": "border-amber-500", "x": 0, "y": 50}]
    assert "image" not in clean_lienzo({"id": "lienzo", "image": "javascript:x"})
    assert clean_lienzo({"id": "lienzo", "image": "data:image/png;base64," + "A" * 1_000_000}) is None


def test_pensadero_con_id_y_boceto_no_duplica(tmp_path):
    store, owner = _store(tmp_path)
    img = "data:image/jpeg;base64,AAAA"
    store.add_pensadero(owner, {"id": "pen-1", "content": "Boceto", "category": "humo_azul", "drawingData": img})
    store.push(owner, {"pensadero": [{"id": "pen-1", "content": "Boceto", "drawingData": img}]})
    items = store.list_pensadero(owner)
    assert len(items) == 1 and items[0]["drawingData"] == img
