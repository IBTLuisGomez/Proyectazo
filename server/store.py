"""Datos de la app: proyectos, tareas, bitácora, pensadero, bandeja y sincronización.

Reglas portadas del backend Spring (SyncService, ProjectService, TaskService, PensaderoService):
- cada cuenta solo ve y toca lo suyo; un id de otra cuenta se ignora o se trata como inexistente;
- máximo 3 tareas «enfoco» por cuenta, sumando todos sus proyectos (límite de foco);
- en la sincronización gana la versión con updatedAt más reciente.
Diferencias a propósito: se conservan todos los campos del documento (no solo los conocidos),
las fechas vuelven con zona (Z) y el id que manda el cliente se respeta.
"""
import math
import re
from calendar import monthrange
from datetime import date, datetime, timedelta, timezone

from .db import dumps, loads, normalize_dates, now, iso, parse_dt, short_id
from .husos import huso

WIP_LIMIT = 3
WIP_ERROR = "Límite de foco: ya tienes 3 tareas en foco entre todos tus proyectos."
DEMO_PROJECT_IDS = {"p-focusflow", "p-cytohelix", "p-cytocore", "proj_focusflow", "proj_cytohelix", "proj_cytocore"}

# Campos que gestiona el servidor y nunca se copian desde el cliente
PROJECT_RESERVED = {"id", "ownerId", "tasks", "logs", "createdAt"}
PROJECT_STATUSES = {"en_ejecucion", "activo", "pausado", "idea", "completado"}
ENERGIAS = {"baja", "media", "alta"}
CHECKOUT_MAX_TEXTO = 2000
TASK_RESERVED = {"id", "projectId", "project", "createdAt"}
ITEM_RESERVED = {"id", "ownerId", "createdAt"}

PROJECT_DEFAULTS = {"emoji": "⚡", "color": "#10b981", "status": "activo", "energy": "media", "nextActionType": "hacer"}

# Lo que el cliente pinta en HTML/CSS se valida aquí también: un color que no es «#hex» o una
# columna desconocida se cambian por el valor por defecto, y los textos tienen tope.
TASK_COLUMNS = {"buzon", "proximo", "enfoco", "esperando", "victorias", "congelador"}
TASK_EFFORTS = {"XS", "S", "M", "L"}
_COLOR_RE = re.compile(r"^#[0-9a-fA-F]{3,8}$")
PROJECT_TEXT_MAX = {"name": 200, "emoji": 16, "objective": 500, "description": 5000, "nextAction": 500,
                    "keywords": 1000, "status": 40, "energy": 20, "nextActionType": 40, "ambito": 40}
TASK_TEXT_MAX = {"title": 500, "notes": 20_000, "codeSnippet": 50_000, "originThoughtContent": 2000,
                 "link": 2000, "waitingFor": 120}
STEPS_MAX, STEP_TEXT_MAX = 12, 140
# Campos de la tarea que se pueden vaciar: un null del cliente los quita (antes se ignoraba y volvía el valor viejo)
TASK_CLEARABLE = ("notes", "dueAt", "deadline", "codeSnippet", "link", "waitingFor", "followUpAt", "repeat", "doneAt")
TASK_REPEATS = {"diaria", "semanal", "mensual"}
_LINK_RE = re.compile(r"^https?://[^\s<>\"']+$", re.IGNORECASE)


class NotFound(Exception):
    pass


class BadRequest(Exception):
    pass


def _blank(value):
    return value is None or (isinstance(value, str) and not value.strip())


# Los ids acaban dentro del HTML de la app: solo letras, números, «-», «_» y «.» (evita inyectar código con un id)
_ID_RE = re.compile(r"^[A-Za-z0-9_.-]{1,80}$")


def _no_id(value):
    """True si el id falta o no es seguro (entonces se genera uno nuevo o se descarta)."""
    return not isinstance(value, (str, int)) or isinstance(value, bool) or not _ID_RE.match(str(value))


def _clean(doc):
    return {k: v for k, v in (doc or {}).items() if not k.startswith("_")}


def _copy_non_null(target, source, reserved):
    for key, value in source.items():
        if key in reserved or value is None:
            continue
        target[key] = value


def _recortar(doc, topes):
    for key, tope in topes.items():
        if key in doc and doc[key] is not None:
            doc[key] = str(doc[key])[:tope]


def sanear_proyecto(doc):
    """Deja el documento del proyecto en forma segura para pintarlo (se llama antes de guardar)."""
    _recortar(doc, PROJECT_TEXT_MAX)
    color = doc.get("color")
    if not (isinstance(color, str) and _COLOR_RE.match(color.strip())):
        doc["color"] = PROJECT_DEFAULTS["color"]
    else:
        doc["color"] = color.strip()
    return doc


def sanear_tarea(doc):
    """Igual para una tarea: columna y tamaño conocidos, textos con tope y pasos acotados."""
    _recortar(doc, TASK_TEXT_MAX)
    column = str(doc.get("column") or "buzon").lower()
    doc["column"] = column if column in TASK_COLUMNS else "buzon"
    effort = str(doc.get("effort") or "S").upper()
    doc["effort"] = effort if effort in TASK_EFFORTS else "S"
    steps = doc.get("steps")
    if steps is not None:
        limpios = []
        for paso in steps if isinstance(steps, list) else []:
            if isinstance(paso, dict) and not _blank(paso.get("text")):
                limpio = {k: v for k, v in paso.items() if k in ("id", "text", "done", "doneAt")}
                limpio["text"] = str(limpio["text"])[:STEP_TEXT_MAX]
                limpio["done"] = limpio.get("done") is True
                limpios.append(limpio)
        doc["steps"] = limpios[:STEPS_MAX]
    # Enlace: solo http(s), porque acaba en un <a href>
    if doc.get("link") is not None and not (isinstance(doc["link"], str) and _LINK_RE.match(doc["link"].strip())):
        doc["link"] = None
    elif doc.get("link") is not None:
        doc["link"] = doc["link"].strip()
    if doc.get("repeat") is not None and doc["repeat"] not in TASK_REPEATS:
        doc["repeat"] = None
    rank = doc.get("rank")
    if rank is not None and (isinstance(rank, bool) or not isinstance(rank, (int, float)) or rank != rank):
        doc.pop("rank")
    return doc


def _aplicar_vaciables(doc, incoming):
    """Copia los campos vaciables que trae el cliente, también cuando vienen a null (= quitar).

    Se guardan como null y no se borran: el cliente mezcla con Object.assign y una clave que falta
    no quitaría el valor viejo en los demás dispositivos.
    """
    for key in TASK_CLEARABLE:
        if key in incoming:
            value = incoming[key]
            doc[key] = None if value is None or (isinstance(value, str) and not value.strip()) else value


def _is_newer(incoming, existing):
    a, b = parse_dt(incoming), parse_dt(existing)
    if a is None:
        return False
    if b is None:
        return True
    return a > b


# ---------------- Pensadero (Soltar): lo que se acepta del cliente ----------------
# Las mismas claves que js/smoke-palette.js (SMOKE_PALETTE); cualquier otra se guarda como «Sin clasificar».
PENSADERO_CATEGORIAS = {"humo_general", "humo_blanco", "humo_rojo", "humo_dorado", "humo_azul", "humo_verde",
                        "humo_purpura", "humo_naranja", "humo_ceniza", "humo_tarea"}
PENSADERO_TEXT_MAX = 10000
_IMAGEN_RE = re.compile(r"^data:image/(png|jpeg|webp|gif);base64,[A-Za-z0-9+/=]+$")


def _pensadero_limpio(doc):
    """Categoría conocida, texto acotado y bocetos solo como imagen data: (acaban en <img src>)."""
    doc = _clean(doc)
    if "category" in doc and doc["category"] is not None and doc["category"] not in PENSADERO_CATEGORIAS:
        doc["category"] = "humo_general"
    if isinstance(doc.get("content"), str) and len(doc["content"]) > PENSADERO_TEXT_MAX:
        doc["content"] = doc["content"][:PENSADERO_TEXT_MAX]
    if "drawingData" in doc and doc["drawingData"] is not None and not (
            isinstance(doc["drawingData"], str) and _IMAGEN_RE.match(doc["drawingData"])):
        doc.pop("drawingData")
    return doc


# ---------------- Notas: limpieza y mezcla (la misma regla que js/notas-core.js) ----------------
NOTA_TEXT_MAX = 2000
NOTA_TEXTO_MAX = 100_000  # texto de la nota (hasta un documento largo), como NotasCore.MAX_TEXTO
NOTA_BLOC_MAX = 40
NOTA_ITEMS_MAX = 500          # pendientes vivos por lista (las marcas de borrado no cuentan)
NOTA_MARCA_DIAS = 30          # las marcas de borrado de un pendiente se limpian pasado este tiempo
NOTA_PAPELERA_DIAS = 7        # una nota en la papelera se borra de verdad pasado este tiempo
NOTAS_POR_CUENTA_MAX = 5000  # notas y listas vivas por cuenta (las borradas no cuentan)
NOTA_COLORES = ("ninguno", "coral", "naranja", "arena", "menta", "cielo", "azul", "lavanda", "rosa")  # js/notas-core.js
NOTA_COLOR_LIBRE = re.compile(r"^#[0-9a-f]{6}$")  # color libre del selector (js/notas-core.js COLOR_LIBRE)
# Lo único que se guarda de una nota: el resto de campos que mande un cliente se descarta.
NOTA_CAMPOS = ("id", "kind", "title", "text", "color", "pinned", "archived", "deleted", "items", "labels",
               "trashedAt", "projectId", "inBaul", "baulSellado", "baulSal", "ocultoWidget", "createdAt", "updatedAt",
               "metaAt", "lastActivity", "orden", "avisoAt", "bloc")
NOTA_REF_TIPOS = ("tarea", "evento", "nota")  # a qué se convirtió una casilla (js/notas-core.js, enlazarItem)
EPOCH = parse_dt("1970-01-01T00:00:00Z")


def _stamp(value):
    return parse_dt(value) or EPOCH


def _latest(a, b):
    return a if _stamp(a) >= _stamp(b) else b


def _meta_stamp(nota):
    return _stamp(nota.get("metaAt") or nota.get("updatedAt"))


def prune_items(items, reference=None):
    """Quita las marcas de borrado antiguas y deja como mucho NOTA_ITEMS_MAX pendientes vivos
    (los primeros). Como NotasCore.podarItems: sin esto una lista reutilizada dejaba de sincronizar.
    «Antiguas» se cuenta desde el último cambio de la nota (reference), igual en todos los dispositivos."""
    limit = (reference or now()) - timedelta(days=NOTA_MARCA_DIAS)
    out, alive = [], 0
    for item in items:
        if item.get("deleted"):
            if _stamp(item.get("updatedAt")) >= limit:
                out.append(item)
            continue
        alive += 1
        if alive <= NOTA_ITEMS_MAX:
            out.append(item)
    return out


def _alive_count(items):
    return sum(1 for i in items or [] if not i.get("deleted"))


def _wipe_nota(doc, stamp):
    """Borrar de verdad: solo queda la marca (como NotasCore.borrarDeVerdad)."""
    doc.update({"deleted": True, "trashedAt": None, "title": "", "text": "", "items": [], "labels": [],
                "avisoAt": None, "updatedAt": stamp, "metaAt": stamp})
    return doc


def clean_labels(labels):
    """Etiquetas de una nota: minúsculas, sin repetir, máximo 5 de 30 caracteres (como js/notas-core.js)."""
    out = []
    for raw in labels if isinstance(labels, list) else []:
        if not isinstance(raw, str):
            continue
        label = " ".join(raw.lstrip("# \t\r\n").split()).lower()[:30].strip()
        if label and label not in out:
            out.append(label)
    return out[:5]


def clean_nota(incoming):
    """Valida y normaliza una nota que llega del cliente. Lanza BadRequest si no es una nota."""
    if not isinstance(incoming, dict):
        raise BadRequest("Nota no válida.")
    doc = normalize_dates({k: v for k, v in incoming.items() if k in NOTA_CAMPOS})
    stamp = iso(now())
    doc["id"] = str(doc["id"]) if not _no_id(doc.get("id")) else short_id("n")
    color = doc.get("color")
    doc["color"] = color if isinstance(color, str) and (color in NOTA_COLORES or NOTA_COLOR_LIBRE.fullmatch(color)) else "ninguno"
    if "projectId" in doc and not (doc["projectId"] is None or isinstance(doc["projectId"], str)):
        doc["projectId"] = None
    if "inBaul" in doc:
        doc["inBaul"] = doc["inBaul"] is True
    if "ocultoWidget" in doc:  # «No mostrar en el widget» de Android
        doc["ocultoWidget"] = doc["ocultoWidget"] is True
    doc["title"] = str(doc.get("title") or "")[:300]
    doc["text"] = str(doc.get("text") or "")[:NOTA_TEXTO_MAX]
    doc["kind"] = "nota" if doc.get("kind") == "nota" else "lista"
    for flag in ("pinned", "archived", "deleted"):
        doc[flag] = doc.get(flag) is True
    doc["updatedAt"] = doc.get("updatedAt") or stamp
    doc["createdAt"] = doc.get("createdAt") or doc["updatedAt"]
    doc["metaAt"] = doc.get("metaAt") or doc["updatedAt"]
    trashed = parse_dt(doc.get("trashedAt")) if doc.get("trashedAt") else None
    doc["trashedAt"] = iso(trashed) if trashed and not doc["deleted"] else None
    items, seen = [], set()
    # Recorte de seguridad del tamaño bruto; el tope real (vivos) lo pone prune_items
    for raw in (doc.get("items") if isinstance(doc.get("items"), list) else [])[:NOTA_ITEMS_MAX * 10]:
        if not isinstance(raw, dict) or _no_id(raw.get("id")) or raw["id"] in seen:
            continue
        if raw.get("deleted") is not True and not str(raw.get("text") or "").strip():
            continue  # un pendiente vacío (Enter sin escribir) no se guarda
        seen.add(raw["id"])
        item = {"id": str(raw["id"]), "text": str(raw.get("text") or "")[:NOTA_TEXT_MAX], "done": raw.get("done") is True,
                "updatedAt": iso(parse_dt(raw.get("updatedAt"))) or doc["updatedAt"]}
        if raw.get("deleted") is True:
            item["deleted"] = True
            item["text"] = ""  # lo borrado no guarda su texto (como NotasCore.marcarBorrado)
        else:
            ref = _clean_item_ref(raw.get("ref"))
            if ref:
                item["ref"] = ref
        items.append(item)
    doc["items"] = [] if doc["deleted"] else prune_items(items, parse_dt(doc["updatedAt"]))
    if "labels" in doc:  # un dispositivo con la app antigua no las manda: no se tocan
        doc["labels"] = clean_labels(doc["labels"])
    if "orden" in doc:  # posición elegida a mano en el tablero (milisegundos en negativo)
        orden = doc["orden"]
        ok = isinstance(orden, (int, float)) and not isinstance(orden, bool) and math.isfinite(orden) and abs(orden) < 1e15
        doc["orden"] = orden if ok else None
    if "bloc" in doc:  # bloc (cuaderno) de la nota; vacío = sin bloc
        bloc = " ".join(doc["bloc"].split())[:NOTA_BLOC_MAX].strip() if isinstance(doc["bloc"], str) else ""
        doc["bloc"] = bloc or None
    if "avisoAt" in doc:  # recordatorio de la nota
        aviso = parse_dt(doc["avisoAt"]) if doc["avisoAt"] else None
        doc["avisoAt"] = iso(aviso) if aviso and not doc["deleted"] else None
    if trashed and not doc["deleted"] and trashed < now() - timedelta(days=NOTA_PAPELERA_DIAS):
        _wipe_nota(doc, stamp)  # caducada en la papelera
    return doc


def _clean_item_ref(ref):
    """Enlace de una casilla con lo que se creó a partir de ella: { tipo, id, proyecto? } o None."""
    if not isinstance(ref, dict) or ref.get("tipo") not in NOTA_REF_TIPOS or _no_id(ref.get("id")):
        return None
    out = {"tipo": ref["tipo"], "id": str(ref["id"])[:80]}
    if isinstance(ref.get("proyecto"), str) and ref["proyecto"]:
        out["proyecto"] = ref["proyecto"][:80]
    return out


def merge_nota(existing, incoming):
    """Mezcla dos versiones de la misma nota sin perder cambios hechos en dispositivos distintos.

    - Título, texto, color, fijada, archivada, borrada y el orden: gana la versión con metaAt más reciente.
    - Cada elemento de la lista: gana su versión con updatedAt más reciente (marcar uno en el widget
      no pisa otro que se editó a la vez en la web).
    Con fechas iguales gana la versión guardada.
    """
    win, lose = (incoming, existing) if _meta_stamp(incoming) > _meta_stamp(existing) else (existing, incoming)
    out = {**lose, **win}
    for flag in ("pinned", "archived", "deleted"):
        out[flag] = win.get(flag) is True
    out["trashedAt"] = win.get("trashedAt") or None
    for campo in ("orden", "avisoAt", "bloc"):  # la app antigua no los manda: entonces se conserva lo que había
        if campo in win:
            out[campo] = win.get(campo)
        elif campo in lose:
            out[campo] = lose.get(campo)
    by_id, order = {}, []
    for item in list(win.get("items") or []) + list(lose.get("items") or []):
        current = by_id.get(item.get("id"))
        if current is None:
            by_id[item["id"]] = item
            order.append(item["id"])
        elif _stamp(item.get("updatedAt")) > _stamp(current.get("updatedAt")):
            by_id[item["id"]] = item
    out["items"] = [] if out["deleted"] else [by_id[i] for i in order]
    for item in out["items"]:
        if item.get("deleted") and item.get("text"):
            item["text"] = ""  # notas guardadas antes de esta regla
    out["id"] = existing["id"]
    created = [c for c in (existing.get("createdAt"), incoming.get("createdAt")) if c]
    out["createdAt"] = min(created, key=_stamp) if created else None
    out["updatedAt"] = _latest(existing.get("updatedAt"), incoming.get("updatedAt"))
    out["items"] = prune_items(out["items"], parse_dt(out["updatedAt"]))
    out["metaAt"] = win.get("metaAt") or win.get("updatedAt")
    trashed = parse_dt(out.get("trashedAt"))
    if trashed and not out["deleted"] and trashed < now() - timedelta(days=NOTA_PAPELERA_DIAS):
        _wipe_nota(out, iso(now()))  # caducada en la papelera
    return out


# ---------------- Módulos opcionales (la misma regla que js/modulos-core.js) ----------------
# Hábitos, personas, gastos y energía del día: documentos JSON por colección. El servidor no
# interpreta su contenido; solo los guarda por cuenta y los mezcla entre dispositivos.
MODULO_KINDS = ("habits", "people", "expenses", "energy", "events", "lienzo", "finance", "favorites", "cierres", "avisos")
# El Lienzo es un solo documento con el dibujo (JPEG reducido) y los post-it
LIENZO_DOC_MAX = 900_000
LIENZO_NOTAS_MAX, LIENZO_NOTA_TEXTO_MAX = 40, 1000
LIENZO_COLORES = {"bg-amber-400 text-slate-950", "bg-emerald-400 text-slate-950", "bg-purple-300 text-slate-950",
                  "bg-rose-300 text-slate-950"}
LIENZO_BORDES = {"border-amber-500", "border-emerald-500", "border-purple-400", "border-rose-400"}
MODULO_DOC_MAX = 40_000       # caracteres del documento serializado
MODULO_DOCS_MAX = 5000        # documentos por colección y cuenta


GASTO_CATEGORIAS = ("comida", "transporte", "casa", "salud", "ocio", "otros")
GASTO_MAX = 10_000_000
GASTO_CUENTAS = ("efectivo", "debito", "credito", "tarjeta", "transferencia")  # FinanzasCore.CUENTAS


def clean_gasto(doc):
    """Finanzas rápidas (js/app/modulos/finanzas.js): importe numérico, concepto corto, categoría conocida."""
    amount = doc.get("amount")
    if isinstance(amount, bool):
        return None
    try:
        amount = float(str(amount).replace(",", ".")) if isinstance(amount, str) else float(amount)
    except (TypeError, ValueError):
        return None
    if not (0 < amount < GASTO_MAX) or amount != amount:
        return None
    doc["amount"] = round(amount, 2)
    doc["note"] = (str(doc.get("note") or "").strip()[:80]) or "Gasto"
    if doc.get("category") not in GASTO_CATEGORIAS:
        doc["category"] = "otros"
    doc["impulse"] = doc.get("impulse") is True
    if "askImpulse" in doc:
        doc["askImpulse"] = doc.get("askImpulse") is True
    # Ingreso (sueldo, venta): no es gasto ni impulso; sin categoría de gasto
    if doc.get("ingreso") is True:
        doc.update(ingreso=True, impulse=False, category="otros")
        doc.pop("askImpulse", None)
    else:
        doc.pop("ingreso", None)
    # Cuenta simple (con qué se pagó): etiqueta opcional de los gastos, sin saldos
    if doc.get("cuenta") not in GASTO_CUENTAS or doc.get("ingreso"):
        doc.pop("cuenta", None)
    # Evento de la Agenda al que pertenece el gasto (puente gasto ↔ evento)
    if isinstance(doc.get("eventId"), str) and doc["eventId"].strip() and not doc.get("ingreso"):
        doc["eventId"] = doc["eventId"].strip()[:80]
    else:
        doc.pop("eventId", None)
    return doc


FINANZAS_MONEDAS = ("MXN", "USD", "EUR", "COP", "ARS", "CLP", "PEN")
FIJO_CADAS = (1, 2, 3, 6, 12)
FIJO_AVISOS = (0, 1, 3, 7)
_MES_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")
_FECHA_RE = re.compile(r"^\d{4}-(0[1-9]|1[0-2])-(0[1-9]|[12]\d|3[01])$")


def _importe(value):
    """Número positivo con dos decimales como mucho, o None."""
    if isinstance(value, bool) or value is None:
        return None
    try:
        n = float(value)
    except (TypeError, ValueError):
        return None
    return round(n, 2) if n == n and 0 < n < GASTO_MAX else None


def clean_finanzas(doc):
    """Colección «finance» (js/app/modulos/finanzas.js): el documento de ajustes y los gastos fijos."""
    if doc.get("id") == "ajustes":
        return {
            "id": "ajustes", "tipo": "ajustes",
            "moneda": doc.get("moneda") if doc.get("moneda") in FINANZAS_MONEDAS else "MXN",
            "gastoAlto": _importe(doc.get("gastoAlto")),
            "gastosNexus": doc.get("gastosNexus") is True,
            "tope": _importe(doc.get("tope")),
            "presupuestos": _presupuestos(doc.get("presupuestos")),
            "cuentas": doc.get("cuentas") is True,
            "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"],
        }
    if doc.get("tipo") != "fijo":
        return None
    amount = _importe(doc.get("amount"))
    dia = doc.get("dia")
    if amount is None or isinstance(dia, bool) or not isinstance(dia, (int, float)) or not 1 <= int(dia) <= 31:
        return None
    note = str(doc.get("note") or "").strip()[:80]
    if not note:
        return None
    out = {
        "id": doc["id"], "tipo": "fijo", "note": note, "amount": amount, "dia": int(dia),
        "category": doc.get("category") if doc.get("category") in GASTO_CATEGORIAS else "otros",
        # Pagos fijos y suscripciones: periodicidad en meses, «lo pago yo», aviso y fecha de fin
        "cada": doc.get("cada") if doc.get("cada") in FIJO_CADAS and not isinstance(doc.get("cada"), bool) else 1,
        "auto": doc.get("auto") is not False,
        "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"],
    }
    if out["cada"] > 1 and isinstance(doc.get("inicio"), str) and _MES_RE.match(doc["inicio"]):
        out["inicio"] = doc["inicio"]
    aviso = doc.get("avisoDias")
    if aviso in FIJO_AVISOS and not isinstance(aviso, bool):
        out["avisoDias"] = int(aviso)
    for clave in ("fin", "desde"):
        if isinstance(doc.get(clave), str) and _FECHA_RE.match(doc[clave]):
            out[clave] = doc[clave]
    return out


def _presupuestos(value):
    """{categoría: importe} solo con categorías de gasto conocidas e importes válidos."""
    if not isinstance(value, dict):
        return {}
    out = {}
    for cat in GASTO_CATEGORIAS:
        n = _importe(value.get(cat))
        if n is not None:
            out[cat] = n
    return out


FAVORITO_TIPOS = ("nota", "proyecto", "tarea", "persona", "habito", "evento", "vista", "enlace")  # js/app/modulos/favoritos.js
FAVORITO_VISTAS = ("soltar", "ahora", "hacer", "notas", "hoy", "freeform", "bitacora", "mod-habitos", "mod-personas",
                   "mod-finanzas", "mod-agenda", "mas")


def clean_favorito(doc):
    """Colección «favorites» (js/app/modulos/favoritos.js): acceso rápido con icono y color."""
    tipo = doc.get("tipo")
    if tipo not in FAVORITO_TIPOS:
        return None
    ref = str(doc.get("ref") or "").strip()
    if tipo == "enlace":
        ref = ref[:500] if re.fullmatch(r"https?://[^\s<>\"']+", ref) else ""
    elif tipo == "vista":
        ref = ref if ref in FAVORITO_VISTAS else ""
    else:
        ref = ref[:200]
    nombre = str(doc.get("nombre") or "").strip()[:60]
    if not ref or not nombre:
        return None
    color = doc.get("color")
    orden = doc.get("orden")
    return {
        "id": doc["id"], "tipo": tipo, "ref": ref, "nombre": nombre,
        "icono": str(doc.get("icono") or "").strip()[:8] or "⭐",
        "color": color if isinstance(color, str) and NOTA_COLOR_LIBRE.fullmatch(color) else "",
        "orden": orden if isinstance(orden, (int, float)) and not isinstance(orden, bool) and orden == orden else 0,
        "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"],
    }


_DIA_RE = re.compile(r"\d{4}-\d{2}-\d{2}")


def clean_cierre(doc):
    """«Cerrar el día»: id = el día (AAAA-MM-DD) y tres textos cortos."""
    if not _DIA_RE.fullmatch(doc["id"]):
        return None
    texto = lambda k: doc.get(k)[:500] if isinstance(doc.get(k), str) else ""
    out = {"id": doc["id"], "date": doc["id"], "hecho": texto("hecho"), "abierto": texto("abierto"),
           "manana": texto("manana"), "at": iso(parse_dt(doc.get("at"))) or doc["updatedAt"],
           "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"]}
    return out if out["hecho"] or out["abierto"] or out["manana"] else None


_HORA_RE = re.compile(r"([01]\d|2[0-3]):[0-5]\d")


def clean_avisos(doc):
    """Ajustes de avisos de la cuenta: un solo documento con el silencio nocturno (lo lee server/push.py)."""
    if doc["id"] != "ajustes":
        return None
    hora = lambda k, defecto: doc[k] if isinstance(doc.get(k), str) and _HORA_RE.fullmatch(doc[k]) else defecto
    return {"id": "ajustes", "silencio": doc.get("silencio") is True, "desde": hora("desde", "22:00"),
            "hasta": hora("hasta", "08:00"), "tz": doc["tz"] if huso(doc.get("tz")) else None,
            "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"]}


# ---------------- Repetir al terminar (la misma regla que js/proyectos-core.js) ----------------
_REPETIDA_RE = re.compile(r"-r-\d{8}$")


def siguiente_fecha(due, repeat, ahora, zona=None):
    """La próxima fecha futura, a la misma hora local. None si no se repite."""
    if repeat not in ("diaria", "semanal", "mensual"):
        return None
    base = (due or ahora).astimezone(zona or timezone.utc)
    dia, n = base.date(), 0
    while True:
        n += 1
        if repeat == "mensual":
            mes = dia.year * 12 + dia.month - 1 + n
            anio, mes = divmod(mes, 12)
            nuevo = date(anio, mes + 1, min(dia.day, monthrange(anio, mes + 1)[1]))
        else:
            nuevo = dia + timedelta(days=n * (7 if repeat == "semanal" else 1))
        d = datetime.combine(nuevo, base.timetz())
        if d > ahora or n >= 400:
            return d.astimezone(timezone.utc)


def tarea_repetida(doc, ahora, zona=None):
    """La copia para la próxima vez. El id sale del de la tarea: hacerlo en dos equipos no deja dos copias."""
    due = siguiente_fecha(parse_dt(doc.get("dueAt")) if doc.get("dueAt") else None, doc.get("repeat"), ahora, zona)
    if due is None:
        return None
    copia = {"id": f"{_REPETIDA_RE.sub('', doc['id'])}-r-{due:%Y%m%d}", "title": doc.get("title"), "column": "proximo",
             "effort": doc.get("effort") or "S", "isBureaucratic": bool(doc.get("isBureaucratic")),
             "repeat": doc["repeat"], "dueAt": iso(due)}
    for k in ("notes", "link"):
        if doc.get(k):
            copia[k] = doc[k]
    if doc.get("steps"):
        copia["steps"] = [{"id": s.get("id"), "text": s.get("text"), "done": False} for s in doc["steps"] if isinstance(s, dict)]
    return copia


def clean_modulo_doc(incoming, kind=None):
    """Valida un documento de módulo. Devuelve None si no se puede guardar."""
    if not isinstance(incoming, dict) or _no_id(incoming.get("id")):
        return None
    doc = _clean(incoming)
    doc.pop("ownerId", None)
    doc["id"] = str(doc["id"])[:80]
    doc["updatedAt"] = iso(parse_dt(doc.get("updatedAt"))) or iso(now())
    if doc.get("createdAt") is not None:
        doc["createdAt"] = iso(parse_dt(doc["createdAt"]))
    if doc.get("deleted") is True:
        doc = {"id": doc["id"], "deleted": True, "createdAt": doc.get("createdAt"), "updatedAt": doc["updatedAt"]}
    if "marks" in doc and not isinstance(doc["marks"], dict):
        doc.pop("marks")
    if kind == "expenses" and not doc.get("deleted"):
        doc = clean_gasto(doc)
        if doc is None:
            return None
    if kind == "finance" and not doc.get("deleted"):
        doc = clean_finanzas(doc)
        if doc is None:
            return None
    if kind == "favorites" and not doc.get("deleted"):
        doc = clean_favorito(doc)
        if doc is None:
            return None
    if kind == "cierres" and not doc.get("deleted"):
        doc = clean_cierre(doc)
        if doc is None:
            return None
    if kind == "avisos":
        return None if doc.get("deleted") else clean_avisos(doc)
    if kind == "lienzo":
        return clean_lienzo(doc)
    return doc if len(dumps(doc)) <= MODULO_DOC_MAX else None


def _numero(value, minimo=0, maximo=10_000):
    if isinstance(value, bool) or not isinstance(value, (int, float)) or value != value:
        return minimo
    return max(minimo, min(maximo, value))


def clean_lienzo(doc):
    """Lienzo (js/app/views/lienzo.js): la imagen solo como data:image y los post-it con clases conocidas."""
    if doc.get("deleted"):
        return doc
    image = doc.get("image")
    if image is not None and not (isinstance(image, str) and _IMAGEN_RE.match(image)):
        doc.pop("image")
    notas = []
    for nota in doc.get("notes") if isinstance(doc.get("notes"), list) else []:
        if not isinstance(nota, dict) or _no_id(nota.get("id")):
            continue
        notas.append({
            "id": str(nota["id"])[:80],
            "text": str(nota.get("text") or "")[:LIENZO_NOTA_TEXTO_MAX],
            "colorClass": nota.get("colorClass") if nota.get("colorClass") in LIENZO_COLORES else "bg-amber-400 text-slate-950",
            "borderClass": nota.get("borderClass") if nota.get("borderClass") in LIENZO_BORDES else "border-amber-500",
            "x": _numero(nota.get("x")), "y": _numero(nota.get("y")),
        })
        color = nota.get("color")
        if isinstance(color, str) and NOTA_COLOR_LIBRE.fullmatch(color):
            notas[-1]["color"] = color  # color libre del selector (js/app/views/lienzo.js)
    doc["notes"] = notas[:LIENZO_NOTAS_MAX]
    doc = {k: v for k, v in doc.items() if k in ("id", "image", "notes", "createdAt", "updatedAt")}
    return doc if len(dumps(doc)) <= LIENZO_DOC_MAX else None


def merge_marks(a, b):
    """Marcas por día ({fecha: {done, at}}): gana, día a día, la de «at» más reciente."""
    out = dict(a or {})
    for key, mark in (b or {}).items():
        if not isinstance(mark, dict):
            continue
        current = out.get(key)
        if not isinstance(current, dict) or _stamp(mark.get("at")) > _stamp(current.get("at")):
            out[key] = mark
    return out


def merge_modulo_doc(existing, incoming):
    """Gana el documento con updatedAt más reciente (con fechas iguales, el guardado); las marcas se mezclan."""
    win = incoming if _stamp(incoming.get("updatedAt")) > _stamp(existing.get("updatedAt")) else existing
    out = dict(win)
    if "marks" in existing or "marks" in incoming:
        out["marks"] = {} if win.get("deleted") else merge_marks(existing.get("marks"), incoming.get("marks"))
        if win.get("deleted"):
            out.pop("marks")
    return out


def nota_public(doc):
    out = dict(doc)
    out["items"] = [i for i in doc.get("items") or [] if not i.get("deleted")]
    return out


class Store:
    def __init__(self, db):
        self.db = db

    # ---------------- Proyectos ----------------
    def _project_row(self, project_id):
        return self.db.one("SELECT id, owner_id, doc FROM projects WHERE id = ?", (project_id,))

    def _require_project(self, owner, project_id):
        row = self._project_row(project_id)
        if not row or row["owner_id"] != owner:
            raise NotFound(f"Proyecto no encontrado: {project_id}")
        return loads(row["doc"])

    def _project_out(self, doc):
        out = dict(doc)
        out.pop("ownerId", None)
        tasks = [self._task_out(loads(r["doc"]), doc["id"]) for r in
                 self.db.query("SELECT doc FROM tasks WHERE project_id = ? ORDER BY rowid", (doc["id"],))]
        logs = [self._log_out(loads(r["doc"]), doc) for r in
                self.db.query("SELECT doc FROM session_logs WHERE project_id = ? ORDER BY rowid", (doc["id"],))]
        out["tasks"] = tasks
        out["logs"] = logs
        return out

    @staticmethod
    def _task_out(doc, project_id):
        out = dict(doc)
        out["projectId"] = project_id
        return out

    @staticmethod
    def _log_out(doc, project):
        out = dict(doc)
        out.update({"projectId": project["id"], "projectName": project.get("name"),
                    "projectEmoji": project.get("emoji"), "projectColor": project.get("color")})
        return out

    def list_projects(self, owner, status=None):
        docs = [loads(r["doc"]) for r in self.db.query("SELECT doc FROM projects WHERE owner_id = ?", (owner,))]
        if status:
            docs = [d for d in docs if d.get("status") == status]
        docs.sort(key=lambda d: parse_dt(d.get("lastActivity")) or parse_dt("1970-01-01T00:00:00Z"), reverse=True)
        return [self._project_out(d) for d in docs]

    def get_project(self, owner, project_id):
        return self._project_out(self._require_project(owner, project_id))

    def save_project(self, owner, incoming, from_sync=False):
        """Crea (o reemplaza si es del mismo dueño) un proyecto con sus tareas y bitácora.

        Desde la sincronización se respeta el updatedAt del cliente: es la versión con la que se compara después.
        """
        incoming = _clean(incoming)
        project_id = incoming.get("id")
        if _no_id(project_id):
            project_id = short_id("p")
        else:
            row = self._project_row(project_id)
            if row and row["owner_id"] != owner:
                project_id = short_id("p")  # id de otra cuenta: no se pisa
        stamp = iso(now())
        with self.db.transaction() as conn:
            row = conn.execute("SELECT doc FROM projects WHERE id = ?", (project_id,)).fetchone()
            doc = loads(row["doc"]) if row else dict(PROJECT_DEFAULTS)
            _copy_non_null(doc, incoming, PROJECT_RESERVED)
            if _blank(doc.get("name")):
                raise BadRequest("El proyecto necesita un nombre.")
            doc["id"] = project_id
            doc.setdefault("createdAt", incoming.get("createdAt") or stamp)
            doc.setdefault("lastActivity", incoming.get("lastActivity") or stamp)
            doc["updatedAt"] = (incoming.get("updatedAt") if from_sync else None) or stamp
            normalize_dates(doc)
            sanear_proyecto(doc)
            conn.execute("INSERT INTO projects(id, owner_id, doc) VALUES (?, ?, ?) "
                         "ON CONFLICT(id) DO UPDATE SET doc = excluded.doc", (project_id, owner, dumps(doc)))
            for task in incoming.get("tasks") or []:
                if isinstance(task, dict) and not _blank(task.get("title")):
                    self._upsert_task(conn, owner, project_id, task, keep_dates=True)
            self._insert_logs(conn, project_id, incoming.get("logs"))
        return self.get_project(owner, project_id)

    @staticmethod
    def _insert_logs(conn, project_id, logs):
        """Une por id las sesiones cerradas que llegan (alta o sync): las que ya están no se tocan.

        Las sesiones antiguas tenían un id distinto en el cliente y en el servidor: si ya hay una con el mismo
        logro y siguiente paso cerrada a menos de una hora, es la misma y no se duplica.
        """
        if not isinstance(logs, list):
            return
        existentes = [loads(r["doc"]) for r in conn.execute(
            "SELECT doc FROM session_logs WHERE project_id = ?", (project_id,)).fetchall()]
        for log in logs[:500]:
            if not isinstance(log, dict) or not isinstance(log.get("achievement"), str) or _blank(log.get("achievement")):
                continue
            log = normalize_dates(_clean(log))
            for k in ("projectId", "projectName", "projectEmoji", "projectColor"):
                log.pop(k, None)
            log["achievement"] = log["achievement"][:CHECKOUT_MAX_TEXTO]
            if not isinstance(log.get("nextStep"), str):
                log["nextStep"] = ""
            log["nextStep"] = log["nextStep"][:CHECKOUT_MAX_TEXTO]
            if _no_id(log.get("id")):
                log["id"] = short_id("l")
            fecha = parse_dt(log.get("date"))
            if any(e.get("id") == log["id"] or (
                    e.get("achievement") == log["achievement"] and (e.get("nextStep") or "") == log["nextStep"]
                    and fecha and parse_dt(e.get("date")) and abs((parse_dt(e.get("date")) - fecha).total_seconds()) < 3600)
                   for e in existentes):
                continue
            conn.execute("INSERT OR IGNORE INTO session_logs(id, project_id, doc) VALUES (?, ?, ?)",
                         (log["id"], project_id, dumps(log)))
            existentes.append(log)

    def update_project(self, owner, project_id, data):
        doc = self._require_project(owner, project_id)
        _copy_non_null(doc, _clean(data), PROJECT_RESERVED)
        doc["updatedAt"] = iso(now())
        normalize_dates(doc)
        sanear_proyecto(doc)
        self.db.execute("UPDATE projects SET doc = ? WHERE id = ?", (dumps(doc), project_id))
        return self.get_project(owner, project_id)

    def delete_project(self, owner, project_id):
        self.db.execute("DELETE FROM projects WHERE id = ? AND owner_id = ?", (project_id, owner))
        self._tombstone(owner, "project", project_id)

    def _tombstone(self, owner, kind, item_id):
        if not _no_id(item_id):
            self.db.execute("INSERT OR REPLACE INTO tombstones(owner_id, kind, id, deleted_at) VALUES (?, ?, ?, ?)",
                            (owner, kind, item_id, iso(now())))

    def _is_tombstoned(self, owner, kind, item_id):
        return not _no_id(item_id) and self.db.one(
            "SELECT 1 FROM tombstones WHERE owner_id = ? AND kind = ? AND id = ?", (owner, kind, item_id)) is not None

    def list_tombstones(self, owner):
        out = {"projects": [], "tasks": [], "pensadero": []}
        names = {"project": "projects", "task": "tasks", "pensadero": "pensadero"}
        for r in self.db.query("SELECT kind, id FROM tombstones WHERE owner_id = ?", (owner,)):
            if r["kind"] in names:
                out[names[r["kind"]]].append(r["id"])
        return out

    def skip_project(self, owner, project_id):
        doc = self._require_project(owner, project_id)
        doc["lastActivity"] = doc["updatedAt"] = iso(now())
        self.db.execute("UPDATE projects SET doc = ? WHERE id = ?", (dumps(doc), project_id))
        return self.get_project(owner, project_id)

    def checkout(self, owner, project_id, req):
        req = req or {}
        if _blank(req.get("achievement")) or _blank(req.get("nextStep")):
            raise BadRequest("Falta lo logrado o el siguiente paso.")
        if not isinstance(req["achievement"], str) or not isinstance(req["nextStep"], str) \
                or len(req["achievement"]) > CHECKOUT_MAX_TEXTO or len(req["nextStep"]) > CHECKOUT_MAX_TEXTO:
            raise BadRequest(f"Lo logrado y el siguiente paso deben ser texto de hasta {CHECKOUT_MAX_TEXTO} caracteres.")
        if req.get("status") and req["status"] not in PROJECT_STATUSES:
            raise BadRequest("Estado de proyecto no válido.")
        if req.get("energy") and req["energy"] not in ENERGIAS:
            raise BadRequest("Energía no válida.")
        duracion = req.get("duration")
        if duracion is not None and (isinstance(duracion, bool) or not isinstance(duracion, (int, float)) or not 0 < duracion <= 24 * 60):
            raise BadRequest("Duración no válida.")
        doc = self._require_project(owner, project_id)
        stamp = iso(now())
        log_id = req.get("id") if not _no_id(req.get("id")) else short_id("log")
        if self.db.one("SELECT 1 FROM session_logs WHERE id = ?", (log_id,)):
            log_id = short_id("log")  # ya existe (reintento o id de otra cuenta): no se pisa
        log = {"id": log_id, "date": stamp, "achievement": req["achievement"], "nextStep": req["nextStep"],
               "energy": req.get("energy") or "media", "duration": req.get("duration") or 25}
        doc["nextAction"] = req["nextStep"]
        for key in ("nextActionType", "status", "energy"):
            if req.get(key):
                doc[key] = req[key]
        doc["lastActivity"] = doc["updatedAt"] = stamp
        with self.db.transaction() as conn:
            conn.execute("UPDATE projects SET doc = ? WHERE id = ?", (dumps(doc), project_id))
            conn.execute("INSERT OR IGNORE INTO session_logs(id, project_id, doc) VALUES (?, ?, ?)",
                         (log["id"], project_id, dumps(log)))
        return self._log_out(log, doc)

    # ---------------- Tareas ----------------
    def _task_row(self, task_id):
        return self.db.one("SELECT t.id, t.project_id, t.doc, p.owner_id FROM tasks t "
                           "JOIN projects p ON p.id = t.project_id WHERE t.id = ?", (task_id,))

    def _require_task(self, owner, task_id):
        row = self._task_row(task_id)
        if not row or row["owner_id"] != owner:
            raise NotFound(f"Tarea no encontrada: {task_id}")
        return row["project_id"], loads(row["doc"])

    def _count_focus(self, owner, exclude_id=None):
        """Tareas en foco de la cuenta, en todos sus proyectos (el límite es uno solo)."""
        count = 0
        for r in self.db.query("SELECT t.id, t.doc, p.doc AS pdoc FROM tasks t JOIN projects p ON p.id = t.project_id "
                               "WHERE p.owner_id = ?", (owner,)):
            # Lo que está en el Baúl no se ve en la ficha: tampoco cuenta para el límite
            if r["id"] != exclude_id and loads(r["doc"]).get("column") == "enfoco" and not loads(r["pdoc"]).get("inBaul"):
                count += 1
        return count

    def _count_focus_conn(self, conn, owner, exclude_id=None):
        count = 0
        for r in conn.execute("SELECT t.id, t.doc, p.doc AS pdoc FROM tasks t JOIN projects p ON p.id = t.project_id "
                              "WHERE p.owner_id = ?", (owner,)).fetchall():
            if r["id"] != exclude_id and loads(r["doc"]).get("column") == "enfoco" and not loads(r["pdoc"]).get("inBaul"):
                count += 1
        return count

    def _upsert_task(self, conn, owner, project_id, incoming, keep_dates=False, cap_focus=False):
        incoming = _clean(incoming)
        task_id = incoming.get("id")
        if _no_id(task_id):
            task_id = short_id("t")
        row = conn.execute("SELECT t.doc, p.owner_id FROM tasks t JOIN projects p ON p.id = t.project_id "
                           "WHERE t.id = ?", (task_id,)).fetchone()
        if row and row["owner_id"] != owner:
            task_id = short_id("t")
            row = None
        doc = loads(row["doc"]) if row else {"column": "buzon", "effort": "S"}
        before = doc.get("column")
        _copy_non_null(doc, incoming, TASK_RESERVED)
        _aplicar_vaciables(doc, incoming)
        doc["id"] = task_id
        if cap_focus and doc.get("column") == "enfoco" and before != "enfoco" \
                and self._count_focus_conn(conn, owner, task_id) >= WIP_LIMIT:
            doc["column"] = "proximo"  # sincronizar no puede dejar más de 3 en foco
        stamp = iso(now())
        doc["createdAt"] = doc.get("createdAt") or (incoming.get("createdAt") if keep_dates else None) or stamp
        if not keep_dates or not doc.get("updatedAt"):
            doc["updatedAt"] = stamp
        normalize_dates(doc)
        sanear_tarea(doc)
        conn.execute("INSERT INTO tasks(id, project_id, doc) VALUES (?, ?, ?) "
                     "ON CONFLICT(id) DO UPDATE SET project_id = excluded.project_id, doc = excluded.doc",
                     (task_id, project_id, dumps(doc)))
        return doc

    def list_tasks(self, owner, project_id):
        self._require_project(owner, project_id)
        return [self._task_out(loads(r["doc"]), project_id)
                for r in self.db.query("SELECT doc FROM tasks WHERE project_id = ? ORDER BY rowid", (project_id,))]

    def add_task(self, owner, project_id, task):
        self._require_project(owner, project_id)
        task = _clean(task)
        if _blank(task.get("title")):
            raise BadRequest("La tarea necesita un título.")
        if str(task.get("column") or "").lower() == "enfoco" and self._count_focus(owner) >= WIP_LIMIT:
            raise BadRequest(WIP_ERROR)
        if task.get("column"):
            task["column"] = str(task["column"]).lower()
        with self.db.transaction() as conn:
            doc = self._upsert_task(conn, owner, project_id, task)
        return self._task_out(doc, project_id)

    def update_task(self, owner, task_id, data):
        project_id, doc = self._require_task(owner, task_id)
        data = _clean(data)
        if not _blank(data.get("title")):
            data["title"] = data["title"].strip()
        else:
            data.pop("title", None)
        if not _blank(data.get("column")):
            target = str(data["column"]).lower()
            if target not in TASK_COLUMNS:
                raise BadRequest("Columna no válida.")
            if target == "enfoco" and doc.get("column") != "enfoco" and self._count_focus(owner, task_id) >= WIP_LIMIT:
                raise BadRequest(WIP_ERROR)
            data["column"] = target
        else:
            data.pop("column", None)
        _copy_non_null(doc, data, TASK_RESERVED)
        _aplicar_vaciables(doc, data)
        doc["updatedAt"] = iso(now())
        normalize_dates(doc)
        sanear_tarea(doc)
        self.db.execute("UPDATE tasks SET doc = ? WHERE id = ?", (dumps(doc), task_id))
        return self._task_out(doc, project_id)

    def complete_task(self, owner, task_id, tz=None):
        """«Hecho» desde una notificación: a victorias con su fecha y, si se repite, la siguiente ya preparada.
        Repetirlo no cambia nada. Devuelve la copia de la próxima vez, o None."""
        project_id, doc = self._require_task(owner, task_id)
        if doc.get("column") == "victorias":
            return None
        ahora = now()
        copia = tarea_repetida(doc, ahora, huso(tz))
        self.update_task(owner, task_id, {"column": "victorias", "doneAt": iso(ahora)})
        if not copia or self._task_row(copia["id"]) or self._is_tombstoned(owner, "task", copia["id"]):
            return None
        return self.add_task(owner, project_id, copia)

    def mark_habit(self, owner, habit_id, day, hora=""):
        """Marca hecho un hábito ese día (o solo esa toma). False si el hábito ya no existe."""
        row = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'habits' AND id = ?", (owner, habit_id))
        doc = loads(row["doc"]) if row else None
        if not doc or doc.get("deleted"):
            return False
        # Con su propio updatedAt: no pisa un cambio de otro equipo, y las marcas se mezclan una a una
        clave = f"{day}@{hora}" if hora else day
        self.save_modulos(owner, {"habits": [{**doc, "marks": {clave: {"done": True, "at": iso(now())}}}]})
        return True

    def move_task(self, owner, task_id, column):
        if _blank(column):
            raise BadRequest("Falta la columna destino.")
        return self.update_task(owner, task_id, {"column": column})

    def delete_task(self, owner, task_id):
        row = self._task_row(task_id)
        if row and row["owner_id"] == owner:
            self.db.execute("DELETE FROM tasks WHERE id = ?", (task_id,))
            self._tombstone(owner, "task", task_id)

    # ---------------- Pensadero ----------------
    def _item_row(self, table, item_id):
        return self.db.one(f"SELECT owner_id, doc FROM {table} WHERE id = ?", (item_id,))

    def list_pensadero(self, owner, category=None):
        # Un pensamiento con marca de borrado no se entrega aunque siga en la tabla (llegó un alta
        # retrasada después del borrado): si no, cada dispositivo lo volvía a pintar.
        docs = [loads(r["doc"]) for r in self.db.query(
            "SELECT doc FROM pensadero p WHERE owner_id = ? AND NOT EXISTS (SELECT 1 FROM tombstones t "
            "WHERE t.owner_id = p.owner_id AND t.kind = 'pensadero' AND t.id = p.id)", (owner,))]
        if category:
            docs = [d for d in docs if d.get("category") == category]
        epoch = parse_dt("1970-01-01T00:00:00Z")
        docs.sort(key=lambda d: parse_dt(d.get("createdAt")) or epoch, reverse=True)
        if not category:
            docs.sort(key=lambda d: bool(d.get("isPinned")), reverse=True)
        for d in docs:
            d.pop("ownerId", None)
        return docs

    def add_pensadero(self, owner, payload):
        payload = _clean(payload)
        content = payload.get("content")
        if _blank(content):
            raise BadRequest("El pensamiento está vacío.")
        if not isinstance(content, str) or len(content) > PENSADERO_TEXT_MAX:
            raise BadRequest(f"El pensamiento es demasiado largo (máximo {PENSADERO_TEXT_MAX} caracteres).")
        payload = _pensadero_limpio(payload)
        item_id = payload.get("id")
        if not _no_id(item_id):
            row = self._item_row("pensadero", item_id)
            if row and row["owner_id"] == owner:
                return loads(row["doc"])  # reintento del mismo envío: idempotente
            if row:
                item_id = None
        stamp = iso(now())
        doc = {"id": item_id if not _no_id(item_id) else short_id("pen"), "content": content.strip(),
               "category": payload.get("category") or "humo_general", "cognitiveWeight": "medio",
               "isPinned": False, "isResolved": False, "createdAt": stamp, "updatedAt": stamp}
        for key in ("amount", "contactName"):
            if not _blank(payload.get(key)):
                doc[key] = str(payload[key])
        # Lo que el resto de dispositivos necesita ver: la hora del aviso, «Luego» congelado y el origen
        due = parse_dt(payload.get("dueAt")) if isinstance(payload.get("dueAt"), str) else None
        if due:
            doc["dueAt"] = iso(due)
        if isinstance(payload.get("hibernatedUntil"), (int, float)) and not isinstance(payload.get("hibernatedUntil"), bool):
            doc["hibernatedUntil"] = payload["hibernatedUntil"]
        for key in ("source", "cognitiveWeight", "module"):
            if isinstance(payload.get(key), str) and 0 < len(payload[key]) <= 40:
                doc[key] = payload[key]
        if payload.get("drawingData"):  # boceto del Lienzo, ya validado como data:image en _pensadero_limpio
            doc["drawingData"] = payload["drawingData"]
            doc["isPinned"] = True
        if self._is_tombstoned(owner, "pensadero", doc["id"]):
            return doc  # el alta llegó después de su borrado (red lenta): no se resucita
        self.db.execute("INSERT INTO pensadero(id, owner_id, doc) VALUES (?, ?, ?)", (doc["id"], owner, dumps(doc)))
        return doc

    def update_pensadero(self, owner, item_id, data):
        row = self._item_row("pensadero", item_id)
        if not row or row["owner_id"] != owner:
            raise NotFound(f"Pensamiento no encontrado: {item_id}")
        doc = loads(row["doc"])
        _copy_non_null(doc, _pensadero_limpio(data), ITEM_RESERVED)
        doc["updatedAt"] = iso(now())
        normalize_dates(doc)
        self.db.execute("UPDATE pensadero SET doc = ? WHERE id = ?", (dumps(doc), item_id))
        return doc

    def toggle_pin(self, owner, item_id):
        row = self._item_row("pensadero", item_id)
        if not row or row["owner_id"] != owner:
            raise NotFound(f"Pensamiento no encontrado: {item_id}")
        doc = loads(row["doc"])
        return self.update_pensadero(owner, item_id, {"isPinned": not doc.get("isPinned")})

    def delete_pensadero(self, owner, item_id):
        self.db.execute("DELETE FROM pensadero WHERE id = ? AND owner_id = ?", (item_id, owner))
        self._tombstone(owner, "pensadero", item_id)

    # ---------------- Notas y listas de pendientes (tipo Keep) ----------------
    # Una nota borrada se queda como marca (deleted) para que otro dispositivo no la resucite al sincronizar.
    def _nota_doc(self, owner, nota_id):
        row = self._item_row("notas", nota_id)
        if not row or row["owner_id"] != owner:
            raise NotFound(f"Lista no encontrada: {nota_id}")
        doc = loads(row["doc"])
        if doc.get("deleted") or doc.get("trashedAt"):
            raise NotFound(f"Lista no encontrada: {nota_id}")
        return doc

    def _write_nota(self, owner, doc):
        self.db.execute("INSERT INTO notas(id, owner_id, doc) VALUES (?, ?, ?) "
                        "ON CONFLICT(id) DO UPDATE SET doc = excluded.doc", (doc["id"], owner, dumps(doc)))

    def list_notas(self, owner, include_deleted=False):
        """Sin include_deleted: solo notas y elementos vivos, fijadas primero (lo que pintan los widgets)."""
        docs = [loads(r["doc"]) for r in self.db.query("SELECT doc FROM notas WHERE owner_id = ?", (owner,))]
        if include_deleted:
            return docs
        docs = [nota_public(d) for d in docs if not d.get("deleted") and not d.get("trashedAt")]
        docs.sort(key=lambda d: _stamp(d.get("createdAt")), reverse=True)
        docs.sort(key=lambda d: bool(d.get("pinned")), reverse=True)
        return docs

    def _count_notas(self, conn, owner):
        return conn.execute("SELECT COUNT(*) FROM notas WHERE owner_id = ? AND NOT COALESCE(json_extract(doc, '$.deleted'), 0)",
                            (owner,)).fetchone()[0]

    def save_nota(self, owner, incoming, strict=True):
        """Crea la nota o la mezcla con la guardada (ver merge_nota). De otra cuenta: se guarda con id nuevo.

        Con strict=False (sincronizado) una nota nueva por encima del tope se ignora en vez de fallar."""
        incoming = clean_nota(incoming)
        if incoming.get("projectId"):
            project = self._project_row(incoming["projectId"])
            if not project or project["owner_id"] != owner:
                incoming["projectId"] = None
        with self.db.transaction() as conn:
            row = conn.execute("SELECT owner_id, doc FROM notas WHERE id = ?", (incoming["id"],)).fetchone()
            if row and row["owner_id"] != owner:
                incoming["id"] = short_id("n")
                row = None
            if row is None and not incoming["deleted"] and self._count_notas(conn, owner) >= NOTAS_POR_CUENTA_MAX:
                if strict:
                    raise BadRequest(f"Has llegado al máximo de {NOTAS_POR_CUENTA_MAX} listas y notas. Borra o archiva alguna.")
                return None
            doc = merge_nota(loads(row["doc"]), incoming) if row else incoming
            conn.execute("INSERT INTO notas(id, owner_id, doc) VALUES (?, ?, ?) "
                         "ON CONFLICT(id) DO UPDATE SET doc = excluded.doc", (doc["id"], owner, dumps(doc)))
        return nota_public(doc)

    def delete_nota(self, owner, nota_id):
        row = self._item_row("notas", nota_id)
        if not row or row["owner_id"] != owner:
            return
        doc = loads(row["doc"])
        stamp = iso(now())
        self._write_nota(owner, {"id": nota_id, "deleted": True, "title": "", "items": [],
                                 "createdAt": doc.get("createdAt"), "updatedAt": stamp, "metaAt": stamp})

    def add_nota_item(self, owner, nota_id, body):
        body = body or {}
        text = str(body.get("text") or "").strip()
        if not text:
            raise BadRequest("El pendiente está vacío.")
        with self.db.transaction():
            doc = self._nota_doc(owner, nota_id)
            items = doc.setdefault("items", [])
            item_id = body.get("id") if not _no_id(body.get("id")) else short_id("i")
            if not any(i.get("id") == item_id for i in items):  # reintento del mismo envío: idempotente
                if _alive_count(items) >= NOTA_ITEMS_MAX:
                    raise BadRequest(f"Esta lista está llena ({NOTA_ITEMS_MAX} pendientes). Quita los completados o empieza otra.")
                stamp = iso(parse_dt(body.get("updatedAt"))) or iso(now())
                items.append({"id": str(item_id), "text": text[:NOTA_TEXT_MAX], "done": False, "updatedAt": stamp})
                doc["kind"] = "lista"
                doc["updatedAt"] = _latest(doc.get("updatedAt"), stamp)
                self._write_nota(owner, doc)
        return nota_public(doc)

    def update_nota_item(self, owner, nota_id, item_id, body):
        body = body or {}
        with self.db.transaction():
            doc = self._nota_doc(owner, nota_id)
            item = next((i for i in doc.get("items") or [] if i.get("id") == item_id and not i.get("deleted")), None)
            if item is None:
                raise NotFound(f"Pendiente no encontrado: {item_id}")
            stamp = iso(parse_dt(body.get("updatedAt"))) or iso(now())
            if _stamp(stamp) >= _stamp(item.get("updatedAt")):  # un cambio más viejo que el guardado no pisa
                if isinstance(body.get("done"), bool):
                    item["done"] = body["done"]
                if not _blank(body.get("text")):
                    item["text"] = str(body["text"]).strip()[:NOTA_TEXT_MAX]
                if body.get("deleted") is True:
                    item["deleted"] = True
                    item["text"] = ""
                item["updatedAt"] = stamp
                doc["updatedAt"] = _latest(doc.get("updatedAt"), stamp)
                self._write_nota(owner, doc)
        return nota_public(doc)

    # ---------------- Módulos opcionales ----------------
    def list_modulos(self, owner):
        """{colección: [documentos]} con todas las colecciones, incluidas las marcas de borrado."""
        out = {kind: [] for kind in MODULO_KINDS}
        for r in self.db.query("SELECT kind, doc FROM modulos WHERE owner_id = ? ORDER BY rowid", (owner,)):
            if r["kind"] in out:
                out[r["kind"]].append(loads(r["doc"]))
        return out

    def save_modulos(self, owner, incoming):
        """Mezcla lo que manda un dispositivo. Colecciones desconocidas y documentos no válidos se ignoran."""
        if not isinstance(incoming, dict):
            return
        with self.db.transaction() as conn:
            for kind in MODULO_KINDS:
                docs = incoming.get(kind)
                if not isinstance(docs, list):
                    continue
                count = conn.execute("SELECT COUNT(*) AS n FROM modulos WHERE owner_id = ? AND kind = ?", (owner, kind)).fetchone()["n"]
                for raw in docs[:MODULO_DOCS_MAX]:
                    doc = clean_modulo_doc(raw, kind)
                    if doc is None:
                        continue
                    row = conn.execute("SELECT doc FROM modulos WHERE owner_id = ? AND kind = ? AND id = ?",
                                       (owner, kind, doc["id"])).fetchone()
                    if row:
                        doc = merge_modulo_doc(loads(row["doc"]), doc)
                    elif count >= MODULO_DOCS_MAX:
                        continue
                    else:
                        count += 1
                    conn.execute("INSERT INTO modulos(owner_id, kind, id, doc) VALUES (?, ?, ?, ?) "
                                 "ON CONFLICT(owner_id, kind, id) DO UPDATE SET doc = excluded.doc",
                                 (owner, kind, doc["id"], dumps(doc)))

    # ---------------- Sincronización ----------------
    def pull(self, owner):
        inbox = [loads(r["doc"]) for r in self.db.query("SELECT doc FROM inbox WHERE owner_id = ?", (owner,))]
        epoch = parse_dt("1970-01-01T00:00:00Z")
        inbox.sort(key=lambda d: parse_dt(d.get("createdAt")) or epoch, reverse=True)
        return {"projects": self.list_projects(owner), "inbox": inbox, "pensadero": self.list_pensadero(owner),
                "notas": self.list_notas(owner, include_deleted=True), "modulos": self.list_modulos(owner),
                "deleted": self.list_tombstones(owner), "wipedAt": self.wiped_at(owner)}

    # «Vaciar mis datos»: la marca evita que otro equipo con sesión vuelva a subir lo que se vació
    @staticmethod
    def _wipe_key(owner):
        return f"wipe.{int(owner)}"

    def wiped_at(self, owner):
        row = self.db.one("SELECT value FROM settings WHERE key = ?", (self._wipe_key(owner),))
        return row["value"] if row else None

    def push(self, owner, incoming):
        if not isinstance(incoming, dict):
            return self.pull(owner)
        if incoming.get("wipe") is True:
            with self.db.transaction() as conn:
                for table in ("projects", "inbox", "pensadero", "notas", "modulos", "tombstones"):
                    conn.execute(f"DELETE FROM {table} WHERE owner_id = ?", (owner,))
                conn.execute("INSERT INTO settings(key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
                             (self._wipe_key(owner), iso(now())))
            return self.pull(owner)
        wiped = self.wiped_at(owner)
        if wiped and incoming.get("wipeSeen") != wiped:
            # Este equipo aún no se enteró del vaciado: lo que manda es de antes y se ignora. Con la respuesta
            # ve `wipedAt` y se vacía también.
            return self.pull(owner)
        for project in incoming.get("projects") or []:
            if isinstance(project, dict) and project.get("id") not in DEMO_PROJECT_IDS:
                self._merge_project(owner, project)
        for item in incoming.get("inbox") or []:
            if isinstance(item, dict) and not _no_id(item.get("id")) and not _blank(item.get("text")):
                doc = normalize_dates(_clean(item))
                doc.pop("ownerId", None)
                self.db.execute("INSERT OR IGNORE INTO inbox(id, owner_id, doc) VALUES (?, ?, ?)",
                                (doc["id"], owner, dumps(doc)))
        for item in incoming.get("pensadero") or []:
            if isinstance(item, dict):
                self._merge_pensadero(owner, item)
        for nota in incoming.get("notas") or []:
            if isinstance(nota, dict) and not _no_id(nota.get("id")):
                self.save_nota(owner, nota, strict=False)
        self.save_modulos(owner, incoming.get("modulos"))
        return self.pull(owner)

    def _merge_project(self, owner, incoming):
        incoming = _clean(incoming)
        project_id = incoming.get("id")
        row = None if _no_id(project_id) else self._project_row(project_id)
        if row is None:
            if self._is_tombstoned(owner, "project", project_id):
                return  # borrado en otro dispositivo: no se resucita
            if not _blank(incoming.get("name")):
                self.save_project(owner, incoming, from_sync=True)
            return
        if row["owner_id"] != owner:
            return  # de otra cuenta: no se toca
        existing = loads(row["doc"])
        incoming_stamp = incoming.get("updatedAt") or incoming.get("lastActivity")
        existing_stamp = existing.get("updatedAt") or existing.get("lastActivity")
        newer = _is_newer(incoming_stamp, existing_stamp)
        with self.db.transaction() as conn:
            if newer:
                name = incoming.get("name")
                _copy_non_null(existing, incoming, PROJECT_RESERVED | {"name"})
                if not _blank(name):
                    existing["name"] = name
                normalize_dates(existing)
                sanear_proyecto(existing)
                conn.execute("UPDATE projects SET doc = ? WHERE id = ?", (dumps(existing), project_id))
            for task in incoming.get("tasks") or []:
                if isinstance(task, dict) and not _blank(task.get("title")):
                    self._merge_task(conn, owner, project_id, task, newer)
            # Las sesiones cerradas sin red llegan por aquí (antes solo con el POST /checkout, que se perdía)
            self._insert_logs(conn, project_id, incoming.get("logs"))

    def _merge_task(self, conn, owner, project_id, incoming, project_newer):
        incoming = _clean(incoming)
        task_id = incoming.get("id")
        row = None
        if not _no_id(task_id):
            row = conn.execute("SELECT t.doc, t.project_id, p.owner_id FROM tasks t JOIN projects p "
                               "ON p.id = t.project_id WHERE t.id = ?", (task_id,)).fetchone()
        if row is None:
            if not _no_id(task_id) and conn.execute("SELECT 1 FROM tombstones WHERE owner_id = ? AND kind = 'task' "
                                                    "AND id = ?", (owner, task_id)).fetchone():
                return
            self._upsert_task(conn, owner, project_id, incoming, keep_dates=True, cap_focus=True)
            return
        if row["owner_id"] != owner:
            return
        current = loads(row["doc"])
        if not (_is_newer(incoming.get("updatedAt"), current.get("updatedAt"))
                or (incoming.get("updatedAt") is None and project_newer)):
            return
        before = current.get("column")
        _copy_non_null(current, incoming, TASK_RESERVED)
        # La versión más nueva manda también para quitar: fecha, notas, código, enlace…
        _aplicar_vaciables(current, {k: incoming.get(k) for k in TASK_CLEARABLE})
        if current.get("column") == "enfoco" and before != "enfoco" \
                and self._count_focus_conn(conn, owner, task_id) >= WIP_LIMIT:
            current["column"] = "proximo"  # dos dispositivos sin red no pueden dejar más de 3 en foco
        normalize_dates(current)
        sanear_tarea(current)
        # Una tarea movida a otro proyecto del mismo dueño se lleva con ella
        conn.execute("UPDATE tasks SET project_id = ?, doc = ? WHERE id = ?", (project_id, dumps(current), task_id))

    def _merge_pensadero(self, owner, incoming):
        incoming = _pensadero_limpio(incoming)
        if _blank(incoming.get("content")):
            return
        item_id = incoming.get("id")
        if not _no_id(item_id) and (item_id.startswith("pens_init_") or item_id.startswith("demo_")):
            return
        row = None if _no_id(item_id) else self._item_row("pensadero", item_id)
        if row is None:
            if self._is_tombstoned(owner, "pensadero", item_id):
                return  # borrado en otro dispositivo: no se resucita
            doc = normalize_dates(dict(incoming))
            doc.pop("ownerId", None)
            doc["id"] = item_id if not _no_id(item_id) else short_id("pen")
            doc.setdefault("category", "humo_general")
            self.db.execute("INSERT INTO pensadero(id, owner_id, doc) VALUES (?, ?, ?)", (doc["id"], owner, dumps(doc)))
            return
        if row["owner_id"] != owner:
            return
        existing = loads(row["doc"])
        if incoming.get("updatedAt") is None:
            if existing.get("updatedAt") is not None:
                return
        elif not _is_newer(incoming["updatedAt"], existing.get("updatedAt")):
            return
        _copy_non_null(existing, incoming, ITEM_RESERVED)
        normalize_dates(existing)
        self.db.execute("UPDATE pensadero SET doc = ? WHERE id = ?", (dumps(existing), item_id))
