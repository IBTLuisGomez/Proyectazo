"""Conexión completa con Google Calendar por OAuth (Fase 1 de las integraciones con Google).

- Lee el calendario principal de la cuenta (solo lectura: `calendar.events.readonly`).
- Escribe solo en un calendario secundario «Nexus» que crea la propia app (`calendar.app.created`): los
  bloques de foco y lo que se apunta en la Agenda de Nexus. Nunca toca los eventos del usuario.
- Trae a Soltar las tareas nuevas de la lista principal de Google Tasks (solo lectura: `tasks.readonly`),
  que es donde guarda Gemini lo que se le dicta («agrega a mis tareas…»). Solo las creadas o cambiadas
  después de conectar, para no llenar Soltar con lo antiguo.
- El permiso (refresh token) se guarda por cuenta, cifrado con NEXUS_SECRET_KEY, en la tabla settings.
  El cliente nunca ve tokens ni habla con Google.

Variables: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y NEXUS_PUBLIC_URL (o un origen permitido) para la
dirección de vuelta `<url>/api/google/callback`, que debe estar dada de alta en Google Cloud tal cual.
"""
import base64
import hashlib
import json
import os
import secrets
import threading
import time
import urllib.error
import urllib.parse
import urllib.request
from datetime import datetime, timedelta, timezone

AUTH_URL = "https://accounts.google.com/o/oauth2/v2/auth"
TOKEN_URL = "https://oauth2.googleapis.com/token"
REVOKE_URL = "https://oauth2.googleapis.com/revoke"
API = "https://www.googleapis.com/calendar/v3"
TASKS_API = "https://tasks.googleapis.com/tasks/v1"
SCOPES = ("https://www.googleapis.com/auth/calendar.events.readonly",
          "https://www.googleapis.com/auth/calendar.app.created",
          "https://www.googleapis.com/auth/tasks.readonly")  # lo que se dicta a Gemini cae en Google Tasks
TAREAS_MAX = 100  # por pasada
STATE_TTL_S = 10 * 60
DIAS_LECTURA = 90   # como el .ics (AgendaCore.VENTANA)
MAX_EVENTOS = 300   # como AgendaCore
MAX_ESPEJO = 300
NOMBRE_CALENDARIO = "Nexus"
TIMEOUT_S = 20


class GoogleError(Exception):
    """Error con un mensaje para el usuario. `reconectar` indica que el permiso ya no vale."""

    def __init__(self, message, reconectar=False):
        super().__init__(message)
        self.reconectar = reconectar


def _http(method, url, data=None, headers=None, form=False):
    """Petición a Google. Devuelve (status, dict). Sin dependencias externas."""
    body = None
    headers = dict(headers or {})
    if data is not None:
        if form:
            body = urllib.parse.urlencode(data).encode()
            headers["Content-Type"] = "application/x-www-form-urlencoded"
        else:
            body = json.dumps(data).encode()
            headers["Content-Type"] = "application/json"
    req = urllib.request.Request(url, data=body, method=method, headers=headers)
    try:
        with urllib.request.urlopen(req, timeout=TIMEOUT_S) as r:
            raw = r.read()
            return r.status, (json.loads(raw) if raw else {})
    except urllib.error.HTTPError as e:
        raw = e.read()
        try:
            return e.code, (json.loads(raw) if raw else {})
        except ValueError:
            return e.code, {}
    except (urllib.error.URLError, TimeoutError, OSError):
        raise GoogleError("Google no respondió. Se intentará más tarde.")


def id_google(nexus_id):
    """Id de evento de Google para un evento de Nexus: siempre el mismo, con letras válidas (base32hex)."""
    return "nx" + hashlib.sha1(str(nexus_id).encode()).hexdigest()


def _iso(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%S.000Z")


def _fecha(valor):
    try:
        return datetime.fromisoformat(str(valor).replace("Z", "+00:00"))
    except ValueError:
        return None


def evento_a_nexus(e):
    """Evento de la API de Google → { id, title, start, end, allDay, free, place } (o None)."""
    if not isinstance(e, dict) or e.get("status") == "cancelled":
        return None
    ini, fin = e.get("start") or {}, e.get("end") or {}
    dia = "date" in ini and "dateTime" not in ini
    if dia:
        # Todo el día: fecha sin zona («2026-12-24T00:00:00»), que el cliente lee como medianoche local,
        # como hace el lector de .ics con DTSTART;VALUE=DATE
        start, end = f"{ini['date']}T00:00:00", f"{(fin.get('date') or ini['date'])}T00:00:00"
    else:
        start, end = ini.get("dateTime"), fin.get("dateTime") or ini.get("dateTime")
    if not start or not e.get("id"):
        return None
    return {
        "id": "gc" + hashlib.sha1(f"{e['id']}".encode()).hexdigest()[:16],
        "title": str(e.get("summary") or "(sin título)")[:120],
        "start": start, "end": end, "allDay": dia,
        "free": e.get("transparency") == "transparent",
        "place": str(e.get("location") or "")[:120],
    }


class GoogleCalendar:
    def __init__(self, db, box, client_id=None, client_secret=None, http=_http, reloj=time.time):
        self.db = db
        self.box = box
        self.client_id = client_id if client_id is not None else (os.getenv("GOOGLE_CLIENT_ID") or "").strip()
        self.client_secret = client_secret if client_secret is not None else (os.getenv("GOOGLE_CLIENT_SECRET") or "").strip()
        self.http = http
        self.reloj = reloj
        self._estados = {}   # state → (user_id, verifier, redirect_uri, caduca)
        self._accesos = {}   # user_id → (access_token, caduca)
        self._lock = threading.Lock()

    @property
    def disponible(self):
        return bool(self.client_id and self.client_secret and self.box.enabled)

    # ---------------- Guardado por cuenta ----------------
    @staticmethod
    def _k(user_id, que):
        return f"google.{que}.{int(user_id)}"

    def _get(self, user_id, que, secreto=False):
        v = self.db.get_setting(self._k(user_id, que))
        if v and secreto:
            try:
                return self.box.open(v)
            except Exception:
                return None
        return v

    def _set(self, user_id, que, valor, secreto=False):
        self.db.set_setting(self._k(user_id, que), self.box.seal(valor) if secreto else valor)

    def _borrar_todo(self, user_id):
        self.db.execute("DELETE FROM settings WHERE key LIKE ?", (f"google.%.{int(user_id)}",))
        with self._lock:
            self._accesos.pop(user_id, None)

    def conectado(self, user_id):
        return bool(self._get(user_id, "refresh", secreto=True))

    def estado(self, user_id):
        return {"disponible": self.disponible, "conectado": self.disponible and self.conectado(user_id),
                "espejo": self._get(user_id, "espejo") != "no"}

    def set_espejo(self, user_id, activo):
        self._set(user_id, "espejo", "si" if activo else "no")

    # ---------------- OAuth ----------------
    def url_conectar(self, user_id, base_url):
        if not self.disponible:
            raise GoogleError("Falta configurar Google en el servidor (GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET y NEXUS_SECRET_KEY).")
        if not base_url.startswith(("https://", "http://localhost", "http://127.0.0.1")):
            raise GoogleError("Falta NEXUS_PUBLIC_URL con https en el servidor.")
        redirect = base_url.rstrip("/") + "/api/google/callback"
        state = secrets.token_urlsafe(32)
        verifier = secrets.token_urlsafe(64)
        challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).rstrip(b"=").decode()
        ahora = self.reloj()
        with self._lock:
            self._estados = {s: v for s, v in self._estados.items() if v[3] > ahora}
            self._estados[state] = (user_id, verifier, redirect, ahora + STATE_TTL_S)
        return AUTH_URL + "?" + urllib.parse.urlencode({
            "client_id": self.client_id, "redirect_uri": redirect, "response_type": "code",
            "scope": " ".join(SCOPES), "access_type": "offline", "prompt": "consent",
            "include_granted_scopes": "true", "state": state,
            "code_challenge": challenge, "code_challenge_method": "S256",
        })

    def callback(self, state, code, error=None):
        """Termina la conexión. Devuelve la dirección de la app a la que volver. Un state desconocido o caducado se rechaza."""
        with self._lock:
            datos = self._estados.pop(state or "", None)
        if not datos or datos[3] < self.reloj():
            raise GoogleError("El enlace de conexión caducó. Vuelve a pulsar «Conectar con Google».")
        user_id, verifier, redirect, _ = datos
        if error or not code:
            raise GoogleError("No se dio permiso en Google.")
        status, tok = self.http("POST", TOKEN_URL, {
            "code": code, "client_id": self.client_id, "client_secret": self.client_secret,
            "redirect_uri": redirect, "grant_type": "authorization_code", "code_verifier": verifier,
        }, form=True)
        if status != 200 or not tok.get("refresh_token"):
            raise GoogleError("Google no aceptó la conexión. Prueba otra vez.")
        concedidos = set(str(tok.get("scope") or "").split())
        if not set(SCOPES) <= concedidos:
            raise GoogleError("Hace falta marcar todas las casillas de permisos en Google.")
        self._set(user_id, "refresh", tok["refresh_token"], secreto=True)
        self._set(user_id, "tareas_desde", _iso(datetime.now(timezone.utc)))
        with self._lock:
            self._accesos[user_id] = (tok.get("access_token"), self.reloj() + int(tok.get("expires_in") or 0) - 60)
        return redirect[: -len("/api/google/callback")]

    def desconectar(self, user_id):
        refresh = self._get(user_id, "refresh", secreto=True)
        if refresh:
            try:
                self.http("POST", REVOKE_URL, {"token": refresh}, form=True)
            except GoogleError:
                pass  # se borra igual: el permiso caduca solo si no se usa
        self._borrar_todo(user_id)

    def _token(self, user_id):
        with self._lock:
            hit = self._accesos.get(user_id)
        if hit and hit[0] and hit[1] > self.reloj():
            return hit[0]
        refresh = self._get(user_id, "refresh", secreto=True)
        if not refresh:
            raise GoogleError("Google no está conectado.", reconectar=True)
        status, tok = self.http("POST", TOKEN_URL, {
            "refresh_token": refresh, "client_id": self.client_id, "client_secret": self.client_secret,
            "grant_type": "refresh_token",
        }, form=True)
        if status in (400, 401):
            self._borrar_todo(user_id)  # permiso retirado o caducado (modo Prueba: 7 días)
            raise GoogleError("Google retiró el permiso. Vuelve a conectar Google.", reconectar=True)
        if status != 200:
            raise GoogleError("Google no respondió. Se intentará más tarde.")
        with self._lock:
            self._accesos[user_id] = (tok["access_token"], self.reloj() + int(tok.get("expires_in") or 0) - 60)
        return tok["access_token"]

    def _api(self, user_id, method, path, data=None, query=None, base=API):
        url = base + path + ("?" + urllib.parse.urlencode(query) if query else "")
        status, body = self.http(method, url, data, {"Authorization": f"Bearer {self._token(user_id)}"})
        if status == 401:
            with self._lock:
                self._accesos.pop(user_id, None)
            status, body = self.http(method, url, data, {"Authorization": f"Bearer {self._token(user_id)}"})
        return status, body

    # ---------------- Leer el calendario principal ----------------
    def leer(self, user_id, ahora=None):
        """Eventos de los próximos 90 días del calendario principal, en formato Nexus."""
        ahora = ahora or datetime.now(timezone.utc)
        eventos, pagina = [], None
        while len(eventos) < MAX_EVENTOS:
            q = {"singleEvents": "true", "orderBy": "startTime", "maxResults": "250",
                 "timeMin": _iso(ahora - timedelta(days=1)), "timeMax": _iso(ahora + timedelta(days=DIAS_LECTURA))}
            if pagina:
                q["pageToken"] = pagina
            status, body = self._api(user_id, "GET", "/calendars/primary/events", query=q)
            if status != 200:
                raise GoogleError("No pude leer tu Google Calendar. Se intentará más tarde.")
            eventos += [x for x in map(evento_a_nexus, body.get("items") or []) if x]
            pagina = body.get("nextPageToken")
            if not pagina:
                break
        return {"eventos": eventos[:MAX_EVENTOS], "recortados": max(0, len(eventos) - MAX_EVENTOS), "nombre": "Google Calendar"}

    # ---------------- Escribir en el calendario «Nexus» ----------------
    def _calendario(self, user_id):
        cal = self._get(user_id, "calendario")
        if cal:
            return cal
        status, body = self._api(user_id, "POST", "/calendars", {"summary": NOMBRE_CALENDARIO, "description": "Bloques de foco y eventos de Nexus."})
        if status not in (200, 201) or not body.get("id"):
            raise GoogleError("No pude crear el calendario «Nexus» en Google.")
        self._set(user_id, "calendario", body["id"])
        return body["id"]

    def espejo(self, user_id, eventos, ahora=None):
        """Deja el calendario «Nexus» igual que la lista de eventos propios de Nexus (próximos días).
        Crea, cambia y quita lo necesario. Devuelve {creados, cambiados, quitados}."""
        if self._get(user_id, "espejo") == "no":
            return {"creados": 0, "cambiados": 0, "quitados": 0, "apagado": True}
        ahora = ahora or datetime.now(timezone.utc)
        cal = urllib.parse.quote(self._calendario(user_id), safe="")
        deseados = {}
        for e in (eventos or [])[:MAX_ESPEJO]:
            cuerpo = self._a_google(e)
            if cuerpo:
                deseados[cuerpo["id"]] = cuerpo
        status, body = self._api(user_id, "GET", f"/calendars/{cal}/events", query={
            "singleEvents": "true", "maxResults": "2500", "showDeleted": "false",
            "timeMin": _iso(ahora - timedelta(days=1)), "timeMax": _iso(ahora + timedelta(days=DIAS_LECTURA))})
        if status == 404:  # el usuario borró el calendario en Google: se crea otro
            self.db.execute("DELETE FROM settings WHERE key = ?", (self._k(user_id, "calendario"),))
            cal = urllib.parse.quote(self._calendario(user_id), safe="")
            body = {"items": []}
        elif status != 200:
            raise GoogleError("No pude leer el calendario «Nexus». Se intentará más tarde.")
        actuales = {x["id"]: x for x in body.get("items") or [] if x.get("status") != "cancelled"}
        n = {"creados": 0, "cambiados": 0, "quitados": 0}
        for gid, cuerpo in deseados.items():
            previo = actuales.get(gid)
            if previo is None:
                st, _ = self._api(user_id, "POST", f"/calendars/{cal}/events", cuerpo)
                if st == 409:  # ya existía (borrado antes): se actualiza
                    st, _ = self._api(user_id, "PUT", f"/calendars/{cal}/events/{gid}", cuerpo)
                n["creados"] += st in (200, 201)
            elif self._distinto(previo, cuerpo):
                st, _ = self._api(user_id, "PUT", f"/calendars/{cal}/events/{gid}", cuerpo)
                n["cambiados"] += st == 200
        for gid, previo in actuales.items():
            if gid not in deseados and gid.startswith("nx"):
                fin = _fecha((previo.get("end") or {}).get("dateTime") or "")
                if fin and fin < ahora:
                    continue  # lo pasado se queda
                st, _ = self._api(user_id, "DELETE", f"/calendars/{cal}/events/{gid}")
                n["quitados"] += st in (200, 204, 410)
        return n

    @staticmethod
    def _a_google(e):
        if not isinstance(e, dict) or not e.get("id") or not str(e.get("title") or "").strip():
            return None
        ini, fin = _fecha(e.get("start")), _fecha(e.get("end"))
        if not ini or not fin or ini.tzinfo is None:
            return None
        cuerpo = {"id": id_google(e["id"]), "summary": str(e["title"])[:120],
                  "location": str(e.get("place") or "")[:120],
                  "transparency": "transparent" if e.get("free") else "opaque",
                  "reminders": {"useDefault": False, "overrides": []}}  # avisa Nexus: sin avisos repetidos
        if e.get("allDay"):
            dia_fin = fin.date() if fin.date() > ini.date() else ini.date() + timedelta(days=1)
            cuerpo["start"], cuerpo["end"] = {"date": ini.date().isoformat()}, {"date": dia_fin.isoformat()}
        else:
            cuerpo["start"], cuerpo["end"] = {"dateTime": _iso(ini)}, {"dateTime": _iso(fin)}
        return cuerpo

    @staticmethod
    def _distinto(previo, cuerpo):
        def norm(x):
            x = x or {}
            if x.get("dateTime"):
                f = _fecha(x["dateTime"])
                return _iso(f) if f else x["dateTime"]
            return x.get("date")
        return (previo.get("summary") or "") != cuerpo["summary"] or (previo.get("location") or "") != cuerpo["location"] \
            or norm(previo.get("start")) != norm(cuerpo["start"]) or norm(previo.get("end")) != norm(cuerpo["end"]) \
            or (previo.get("transparency") or "opaque") != cuerpo["transparency"]

    # ---------------- Google Tasks → Soltar ----------------
    def tareas_nuevas(self, user_id):
        """Tareas pendientes de la lista principal creadas o cambiadas desde que se conectó, en formato
        Pensadero ({id, content, source}). El id sale de la tarea: añadirlas dos veces no duplica."""
        desde = self._get(user_id, "tareas_desde")
        if not desde:
            return []
        status, body = self._api(user_id, "GET", "/lists/@default/tasks", query={
            "showCompleted": "false", "showHidden": "false", "maxResults": str(TAREAS_MAX), "updatedMin": desde}, base=TASKS_API)
        if status == 403:
            raise GoogleError("Falta el permiso de Google Tasks. Vuelve a conectar Google.", reconectar=False)
        if status != 200:
            raise GoogleError("No pude leer Google Tasks. Se intentará más tarde.")
        out = []
        for t in body.get("items") or []:
            titulo = str(t.get("title") or "").strip()
            if not t.get("id") or not titulo or t.get("status") == "completed" or t.get("deleted"):
                continue
            texto = titulo
            notas = str(t.get("notes") or "").strip()
            if notas:
                texto += "\n" + notas
            dia = str(t.get("due") or "")[:10]  # Google Tasks solo guarda el día, sin hora
            if len(dia) == 10:
                texto += f" (para el {dia[8:10]}/{dia[5:7]})"
            out.append({"id": "gt" + hashlib.sha1(str(t["id"]).encode()).hexdigest()[:16], "content": texto[:2000],
                        "source": "google_tasks"})
        return out

    def usuarios_conectados(self):
        return [int(r["key"].rsplit(".", 1)[1]) for r in self.db.query("SELECT key FROM settings WHERE key LIKE 'google.refresh.%'")]

    def importar_tareas(self, user_id, store):
        """Añade a Soltar las tareas nuevas de Google Tasks. Devuelve cuántas eran nuevas de verdad."""
        nuevas = 0
        for item in self.tareas_nuevas(user_id):
            antes = store._item_row("pensadero", item["id"])
            if antes is not None:
                continue
            try:
                store.add_pensadero(user_id, item)
            except Exception:  # la otra pasada (app abierta y servidor a la vez) la añadió justo antes
                continue
            nuevas += antes is None and store._item_row("pensadero", item["id"]) is not None
        return nuevas

    def start_scheduler(self, store, interval_s=300, initial_delay_s=60, log=print):
        """Cada 5 min trae las tareas de Google de cada cuenta conectada, aunque la app esté cerrada."""
        stop = threading.Event()

        def loop():
            if stop.wait(initial_delay_s):
                return
            while True:
                for uid in self.usuarios_conectados():
                    try:
                        self.importar_tareas(uid, store)
                    except GoogleError:
                        pass  # se reintenta en la próxima pasada
                    except Exception as e:
                        log(f"[Google] Error trayendo tareas de la cuenta {uid}: {type(e).__name__}")
                if stop.wait(interval_s):
                    return

        threading.Thread(target=loop, name="google-tasks", daemon=True).start()
        return stop
