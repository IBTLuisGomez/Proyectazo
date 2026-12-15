"""Servidor MCP de Hive Brain (Fase 52): deja que Claude u otro cliente MCP lea y apunte cosas.

Solo biblioteca estándar; habla por stdin/stdout. No borra nada y el Baúl nunca se muestra.
Variables: HIVEBRAIN_URL (http://localhost:8000), HIVEBRAIN_USER y HIVEBRAIN_PASSWORD. Ver docs/GUIA_MCP.md.
"""
import ipaddress
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timezone

VERSIONES = ("2025-06-18", "2025-03-26", "2024-11-05")


class ToolError(Exception):
    pass


class _SinRedireccion(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, *_):  # no reenviar la sesión a otro sitio
        return None


def comprobar_url(url):
    """La contraseña solo viaja sin cifrar hacia este equipo o la red privada."""
    p = urllib.parse.urlsplit(url)
    if p.hostname and p.scheme == "https":
        return url.rstrip("/")
    if p.hostname and p.scheme == "http":
        try:
            if p.hostname == "localhost" or ipaddress.ip_address(p.hostname).is_private:
                return url.rstrip("/")
        except ValueError:
            pass
    raise ToolError("HIVEBRAIN_URL debe ser https, localhost o una IP de tu red.")


class Cliente:
    def __init__(self, url, usuario, clave):
        self.url, self.usuario, self.clave, self.token = comprobar_url(url), usuario, clave, None
        self.abrir = urllib.request.build_opener(_SinRedireccion).open

    def _pedir(self, metodo, ruta, cuerpo=None):
        req = urllib.request.Request(self.url + ruta, method=metodo, data=None if cuerpo is None else json.dumps(cuerpo).encode())
        req.add_header("Content-Type", "application/json")
        if self.token:
            req.add_header("Authorization", f"Bearer {self.token}")
        with self.abrir(req, timeout=15) as r:
            datos = r.read()
            return json.loads(datos) if datos else None

    def _entrar(self):
        if not self.usuario or not self.clave:
            raise ToolError("Faltan HIVEBRAIN_USER o HIVEBRAIN_PASSWORD.")
        self.token = None
        cuerpo = {"username": self.usuario, "password": self.clave, "remember": False}
        self.token = self._pedir("POST", "/api/auth/login", cuerpo)["token"]

    def llamar(self, metodo, ruta, cuerpo=None):
        try:
            if not self.token:
                self._entrar()
            try:
                return self._pedir(metodo, ruta, cuerpo)
            except urllib.error.HTTPError as e:
                if e.code != 401:
                    raise
                self._entrar()
                return self._pedir(metodo, ruta, cuerpo)
        except urllib.error.HTTPError as e:
            raise ToolError("Usuario o contraseña incorrectos." if e.code == 401 else f"El servidor respondió {e.code}.")
        except (OSError, ValueError, KeyError, TypeError):
            raise ToolError("No pude hablar con Nexus. ¿Está encendido?")


def _texto(args, clave, maximo):
    v = args.get(clave)
    if not isinstance(v, str) or not v.strip():
        raise ToolError(f"Falta «{clave}».")
    return v.strip()[:maximo]


def _por_nombre(docs, nombre, campo):
    n = nombre.lower()
    valor = lambda d: str(d.get(campo) or "").strip()  # noqa: E731
    hallados = [d for d in docs if valor(d).lower() == n] or [d for d in docs if n in valor(d).lower()]
    if len(hallados) != 1:
        opciones = ", ".join(valor(d) for d in (hallados or docs)[:20]) or "ninguna"
        raise ToolError(f"{'Hay varios' if hallados else 'No hay ninguno'} con «{nombre}». Opciones: {opciones}")
    return hallados[0]


def _proyectos(c):
    return [p for p in c.llamar("GET", "/api/projects") if not p.get("inBaul")]


def ver_tareas(c, _):
    return [{"proyecto": p["name"], "tareas": [{"titulo": t.get("title"), "estado": t.get("column"), "para": t.get("dueAt")}
            for t in p.get("tasks") or [] if t.get("column") != "victorias"]} for p in _proyectos(c)]


def ver_listas(c, _):
    return [{"lista": n.get("title"), "pendientes": [i.get("text") for i in n.get("items") or [] if not i.get("done")]}
            for n in c.llamar("GET", "/api/notas")
            if n.get("kind") == "lista" and not n.get("archived") and not n.get("inBaul") and not n.get("trashedAt")]


def ver_agenda(c, _):
    docs = (c.llamar("GET", "/api/sync").get("modulos") or {}).get("events") or []
    ahora = datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S")
    vivos = sorted((d for d in docs if not d.get("deleted") and str(d.get("end") or "") >= ahora), key=lambda d: str(d.get("start")))
    return [{"evento": d.get("title"), "inicio": d.get("start"), "fin": d.get("end"), "todo_el_dia": bool(d.get("allDay"))} for d in vivos[:30]]


def soltar_pensamiento(c, a):
    c.llamar("POST", "/api/pensadero", {"content": _texto(a, "texto", 2000)})
    return "Guardado en Soltar."


def crear_tarea(c, a):
    titulo = _texto(a, "titulo", 300)
    p = _por_nombre(_proyectos(c), _texto(a, "proyecto", 120), "name")
    c.llamar("POST", f"/api/projects/{urllib.parse.quote(p['id'], safe='')}/tasks", {"title": titulo, "column": "proximo"})
    return f"Tarea creada en {p['name']}."


def anadir_a_lista(c, a):
    texto = _texto(a, "texto", 2000)
    n = _por_nombre([x for x in c.llamar("GET", "/api/notas") if x.get("kind") == "lista"], _texto(a, "lista", 120), "title")
    c.llamar("POST", f"/api/notas/{urllib.parse.quote(n['id'], safe='')}/items", {"text": texto})
    return f"Añadido a {n.get('title')}."


def _tool(fn, descripcion, escribe=False, **campos):
    props = {k: {"type": "string", "description": v} for k, v in campos.items()}
    return fn, {"name": fn.__name__, "description": descripcion,
                "inputSchema": {"type": "object", "properties": props, "required": list(campos), "additionalProperties": False},
                "annotations": {"readOnlyHint": not escribe, "destructiveHint": False}}


TOOLS = {d["name"]: (fn, d) for fn, d in (
    _tool(ver_tareas, "Tareas pendientes por proyecto."),
    _tool(ver_listas, "Listas y lo que queda por tachar."),
    _tool(ver_agenda, "Próximos eventos de la agenda (horas en UTC)."),
    _tool(soltar_pensamiento, "Guarda una idea en Soltar.", True, texto="La idea"),
    _tool(crear_tarea, "Crea una tarea en un proyecto que ya existe.", True, proyecto="Nombre del proyecto", titulo="Título"),
    _tool(anadir_a_lista, "Añade un elemento a una lista que ya existe.", True, lista="Nombre de la lista", texto="Elemento"))}


def atender(msg, cliente):
    """Respuesta JSON-RPC, o None si es una notificación."""
    if not isinstance(msg, dict) or not isinstance(msg.get("method"), str):
        return {"jsonrpc": "2.0", "id": None, "error": {"code": -32600, "message": "Petición no válida."}}
    if "id" not in msg:
        return None
    base = {"jsonrpc": "2.0", "id": msg["id"]}
    params = msg.get("params") if isinstance(msg.get("params"), dict) else {}
    metodo = msg["method"]
    if metodo == "initialize":
        v = params.get("protocolVersion")
        return {**base, "result": {"protocolVersion": v if v in VERSIONES else VERSIONES[0], "capabilities": {"tools": {}},
                                   "serverInfo": {"name": "nexus", "version": "1.0.0"}}}
    if metodo == "ping":
        return {**base, "result": {}}
    if metodo == "tools/list":
        return {**base, "result": {"tools": [d for _, d in TOOLS.values()]}}
    if metodo != "tools/call":
        return {**base, "error": {"code": -32601, "message": "Método desconocido."}}
    if params.get("name") not in TOOLS:
        return {**base, "error": {"code": -32602, "message": "Herramienta desconocida."}}
    args = params.get("arguments") if isinstance(params.get("arguments"), dict) else {}
    try:
        r = TOOLS[params["name"]][0](cliente, args)
        texto = r if isinstance(r, str) else json.dumps(r, ensure_ascii=False)
        return {**base, "result": {"content": [{"type": "text", "text": texto}]}}
    except ToolError as e:
        return {**base, "result": {"content": [{"type": "text", "text": str(e)}], "isError": True}}
    except Exception as e:  # nunca filtrar datos ni tumbar el proceso
        print(f"[MCP] {type(e).__name__}", file=sys.stderr)
        return {**base, "error": {"code": -32603, "message": "Error interno."}}


def main():
    for s in (sys.stdin, sys.stdout):
        s.reconfigure(encoding="utf-8")
    try:
        cliente = Cliente(os.getenv("HIVEBRAIN_URL", "http://localhost:8000"), os.getenv("HIVEBRAIN_USER"), os.getenv("HIVEBRAIN_PASSWORD"))
    except ToolError as e:
        sys.exit(str(e))
    for linea in sys.stdin:
        if not linea.strip():
            continue
        try:
            r = atender(json.loads(linea), cliente)
        except json.JSONDecodeError:
            r = {"jsonrpc": "2.0", "id": None, "error": {"code": -32700, "message": "JSON no válido."}}
        if r is not None:
            print(json.dumps(r, ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
