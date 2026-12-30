"""Avisos Web Push: suscripciones, recordatorios programados y envío.

Las claves VAPID se leen de NEXUS_VAPID_* o de la tabla settings (vapid.public / vapid.private, el mismo
formato que guardaba Spring), así los dispositivos ya suscritos siguen funcionando tras la migración.
"""
import base64
import hashlib
import hmac
import json
import os
import threading
from datetime import datetime, timedelta, timezone

from .db import iso, now, parse_dt
from .husos import huso
from .secretbox import SecretBox

KEY_PUBLIC = "vapid.public"
KEY_PRIVATE = "vapid.private"
EVENT_PREFIX = "evento:"      # avisos de la agenda: evento:<id>:<n>
HABIT_PREFIX = "habito:"      # avisos de hábitos: habito:<id>:<AAAA-MM-DD>:<n> o, con varias horas, :<HHMM>-<n>
HABIT_LATE = timedelta(hours=2)  # un aviso de hábito con más retraso (servidor apagado) ya no se envía
PERSON_PREFIX = "persona:"    # cumpleaños del módulo Personas: persona:<id>:<MM-DD>
NOTE_PREFIX = "nota:"         # recordatorio de una nota o lista: nota:<id>:<ms>
PAGO_PREFIX = "pago:"         # cobros de Finanzas: pago:<fijo>:<AAAA-MM> o pago:<fijo>:fin
FOCO_ID = "foco:bloque"       # fin del bloque de foco en marcha (uno por cuenta)
SNOOZE_PREFIX = "pospuesto:"  # «+15 min» desde la notificación: pospuesto:<id del aviso original>
SNOOZE = timedelta(minutes=15)
ACCION_CADUCA = timedelta(hours=24)  # los botones de una notificación más vieja ya no hacen nada
MAX_REPLACE = 500
# Servicios de push de los navegadores (H8): el servidor solo hace POST a estos, nunca a una URL cualquiera
# (eso permitía llamar a máquinas de la red interna). NEXUS_PUSH_HOSTS añade otros, separados por comas.
PUSH_HOSTS = ("fcm.googleapis.com", "updates.push.services.mozilla.com", ".push.services.mozilla.com",
              ".notify.windows.com", "web.push.apple.com", ".push.apple.com")


def push_host_permitido(endpoint):
    from urllib.parse import urlsplit
    try:
        partes = urlsplit(endpoint)
        host = (partes.hostname or "").lower().rstrip(".")
        puerto = partes.port
    except ValueError:
        return False
    if partes.scheme != "https" or not host or puerto not in (None, 443) or partes.username or partes.password:
        return False
    extra = tuple(h.strip().lower() for h in (os.getenv("NEXUS_PUSH_HOSTS") or "").split(",") if h.strip())
    for permitido in PUSH_HOSTS + extra:
        if host == permitido.lstrip(".") or (permitido.startswith(".") and host.endswith(permitido)):
            return True
    return False


def fin_silencio(local, desde, hasta):
    """Si `local` (hora de la persona) cae en el silencio [desde, hasta), cuándo termina. Si no, None."""
    minutos = lambda v: int(v[:2]) * 60 + int(v[3:])  # noqa: E731 — «HH:MM» ya validado en store.clean_avisos
    try:
        a, b = minutos(desde), minutos(hasta)
    except (TypeError, ValueError):
        return None
    ahora = local.hour * 60 + local.minute
    dentro = a <= ahora < b if a < b else ahora >= a or ahora < b
    if a == b or not dentro:
        return None
    dia = local.date() + timedelta(days=1 if ahora >= b else 0)
    return datetime(dia.year, dia.month, dia.day, b // 60, b % 60, tzinfo=local.tzinfo)


def _b64url(data):
    return base64.urlsafe_b64encode(data).rstrip(b"=").decode("ascii")


def generate_vapid_keys():
    """Par P-256: pública como punto sin comprimir (65 bytes) y privada como escalar de 32 bytes, en base64url."""
    from cryptography.hazmat.primitives.asymmetric import ec
    key = ec.generate_private_key(ec.SECP256R1())
    numbers = key.public_key().public_numbers()
    point = b"\x04" + numbers.x.to_bytes(32, "big") + numbers.y.to_bytes(32, "big")
    private = key.private_numbers().private_value.to_bytes(32, "big")
    return _b64url(point), _b64url(private)


class WebPushSender:
    """Envío real con pywebpush. Devuelve el código HTTP del servicio de push."""

    def __init__(self, private_key, subject):
        from py_vapid import Vapid01
        self.subject = subject
        # La privada viene como escalar en base64url. from_raw la decodifica: pasarle los bytes ya
        # decodificados fallaba o, peor, producía otra clave según el azar (2026-11-30).
        self.vapid = Vapid01.from_raw(private_key.strip().rstrip("=").encode("ascii"))

    def send(self, sub, payload):
        from pywebpush import WebPushException, webpush
        info = {"endpoint": sub["endpoint"], "keys": {"p256dh": sub["p256dh"], "auth": sub["auth"]}}
        try:
            response = webpush(info, data=payload, vapid_private_key=self.vapid,
                               vapid_claims={"sub": self.subject}, ttl=86400, timeout=15)
            return response.status_code
        except WebPushException as e:
            if e.response is not None:
                return e.response.status_code
            raise


def original(task_id):
    """El id del aviso original de uno pospuesto (o el mismo id)."""
    task_id = task_id or ""
    return task_id[len(SNOOZE_PREFIX):] if task_id.startswith(SNOOZE_PREFIX) else task_id


class Push:
    def __init__(self, db, public_key=None, private_key=None, subject="mailto:admin@localhost", sender=None, log=print,
                 box=None):
        self.db = db
        self.log = log
        self.enabled = False
        self.public_key = None
        self.sender = sender
        self._firma = None  # clave de los botones de las notificaciones
        box = box or SecretBox()
        try:
            if not public_key or not private_key:
                public_key, stored = db.get_setting(KEY_PUBLIC), db.get_setting(KEY_PRIVATE)
                # Con NEXUS_SECRET_KEY la privada se guarda cifrada. Si no se puede descifrar, push queda
                # desactivado (no se generan otras claves: pisarían las que usan los dispositivos ya suscritos)
                private_key = box.open(stored) if stored else None
                if not public_key or not private_key:
                    public_key, private_key = generate_vapid_keys()
                    db.set_setting(KEY_PUBLIC, public_key)
                    db.set_setting(KEY_PRIVATE, box.seal(private_key))
                    log("Claves VAPID generadas y guardadas en la base de datos.")
                elif box.enabled and not box.is_sealed(stored):
                    db.set_setting(KEY_PRIVATE, box.seal(private_key))
                    log("Clave privada VAPID cifrada con NEXUS_SECRET_KEY.")
            if self.sender is None:
                self.sender = WebPushSender(private_key, subject)
            self.public_key = public_key
            self._firma = hashlib.sha256(b"nexus-accion-aviso:" + private_key.encode("utf-8")).digest()
            self.enabled = True
        except Exception as e:  # sin cryptography/pywebpush o claves inválidas: la app funciona sin push
            log(f"Web Push desactivado: no se pudieron preparar las claves VAPID ({e})")

    # ---- suscripciones ----
    def subscribe(self, user_id, endpoint, p256dh, auth):
        if not endpoint or not p256dh or not auth:
            raise ValueError("Suscripción incompleta: faltan endpoint o claves.")
        if not str(endpoint).startswith("https://"):
            raise ValueError("El endpoint de push debe ser https.")
        if not push_host_permitido(endpoint):
            raise ValueError("Ese servicio de avisos no está permitido.")
        otra = self.db.one("SELECT user_id, p256dh, auth FROM push_subscriptions WHERE endpoint = ?", (endpoint,))
        if otra and otra["user_id"] != user_id and (otra["p256dh"], otra["auth"]) != (p256dh, auth):
            # Un endpoint de otra cuenta solo cambia de dueño desde el mismo navegador (mismas claves): nadie se
            # queda los avisos de otro con solo conocer su dirección.
            raise ValueError("Ese dispositivo ya recibe los avisos de otra cuenta.")
        self.db.execute(
            "INSERT INTO push_subscriptions(user_id, endpoint, p256dh, auth, created_at) VALUES (?, ?, ?, ?, ?) "
            "ON CONFLICT(endpoint) DO UPDATE SET user_id = excluded.user_id, p256dh = excluded.p256dh, auth = excluded.auth",
            (user_id, endpoint, p256dh, auth, iso(now())))

    def unsubscribe(self, user_id, endpoint):
        if endpoint:
            self.db.execute("DELETE FROM push_subscriptions WHERE endpoint = ? AND user_id = ?", (endpoint, user_id))

    def count(self, user_id):
        return self.db.one("SELECT COUNT(*) AS n FROM push_subscriptions WHERE user_id = ?", (user_id,))["n"]

    def send_to_user(self, user_id, title, body, url="./index.html", tag=None, accion=None):
        """Envía a todos los dispositivos del usuario; borra las suscripciones caducadas (404/410)."""
        if not self.enabled:
            return 0
        msg = {"title": title, "body": body or "", "data": {"url": url or "./index.html"}}
        if tag:
            msg["tag"] = str(tag)[:160]  # el mismo aviso no se apila dos veces en la bandeja
        if accion:  # {id, clave, botones}: lo usa sw.js para «Hecho» y «+15 min» sin abrir la app
            msg["data"]["accion"] = accion
        payload = json.dumps(msg, ensure_ascii=False)
        delivered = 0
        for sub in self.db.query("SELECT id, endpoint, p256dh, auth FROM push_subscriptions WHERE user_id = ?", (user_id,)):
            try:
                status = self.sender.send(dict(sub), payload)
            except Exception as e:
                self.log(f"Fallo enviando push a la suscripción {sub['id']}: {e}")
                continue
            if status in (404, 410):
                self.db.execute("DELETE FROM push_subscriptions WHERE id = ?", (sub["id"],))
            elif 200 <= status < 300:
                delivered += 1
            else:
                self.log(f"Push rechazado con estado {status} para la suscripción {sub['id']}")
        return delivered

    # ---- recordatorios ----
    def schedule(self, user_id, title, body, task_id, send_at_ms):
        if not title or not str(title).strip():
            raise ValueError("El recordatorio necesita un título.")
        if send_at_ms is None:
            raise ValueError("Falta la fecha del recordatorio.")
        send_at = parse_dt(send_at_ms)
        if send_at is None:
            raise ValueError("Fecha del recordatorio no válida.")
        if send_at > now() + timedelta(days=366):
            raise ValueError("La fecha del recordatorio es demasiado lejana.")
        title = str(title)[:255]
        with self.db.transaction() as conn:
            # Un aviso pendiente por tarea: cambiar la fecha lo mueve en vez de duplicarlo
            if task_id:
                # (y el «+15 min» que hubiera de ese mismo aviso)
                conn.execute("DELETE FROM push_reminders WHERE user_id = ? AND task_id IN (?, ?) AND sent_at IS NULL",
                             (user_id, task_id, SNOOZE_PREFIX + str(task_id)))
            cur = conn.execute("INSERT INTO push_reminders(user_id, title, body, task_id, send_at, created_at) "
                               "VALUES (?, ?, ?, ?, ?, ?)", (user_id, title, body, task_id or None, iso(send_at), iso(now())))
            rid = cur.lastrowid
        return self._reminder_out(self.db.one("SELECT * FROM push_reminders WHERE id = ?", (rid,)))

    def replace(self, user_id, prefix, reminders):
        """Sustituye de una vez los avisos pendientes cuyo task_id empieza por el prefijo. Todo o nada."""
        if prefix not in (HABIT_PREFIX, EVENT_PREFIX, PERSON_PREFIX, NOTE_PREFIX, PAGO_PREFIX):
            raise ValueError("Prefijo de avisos no válido.")
        if not isinstance(reminders, list) or len(reminders) > MAX_REPLACE:
            raise ValueError(f"Se esperaba una lista de avisos (máx. {MAX_REPLACE}).")
        rows = []
        for r in reminders:
            task_id = r.get("taskId") if isinstance(r, dict) else None
            title = r.get("title") if isinstance(r, dict) else None
            send_at = parse_dt(r.get("sendAt")) if isinstance(r, dict) and r.get("sendAt") is not None else None
            if not isinstance(task_id, str) or not task_id.startswith(prefix) or len(task_id) > 160 \
                    or not isinstance(title, str) or not title.strip() or send_at is None \
                    or send_at > now() + timedelta(days=31):
                raise ValueError("Aviso no válido.")
            rows.append((user_id, title[:255], str(r.get("body") or "")[:500], task_id, iso(send_at), iso(now())))
        with self.db.transaction() as conn:
            conn.execute("DELETE FROM push_reminders WHERE user_id = ? AND sent_at IS NULL AND substr(task_id, 1, ?) = ?",
                         (user_id, len(prefix), prefix))
            conn.executemany("INSERT INTO push_reminders(user_id, title, body, task_id, send_at, created_at) "
                             "VALUES (?, ?, ?, ?, ?, ?)", rows)
        return len(rows)

    @staticmethod
    def _habit_toma_hecha(marks, day, hora):
        """Como HabitosCore.tomaHecha: la marca del día entero, si es más reciente, manda sobre la de la toma."""
        dia, toma = marks.get(day), marks.get(f"{day}@{hora}")
        dia = dia if isinstance(dia, dict) else None
        toma = toma if isinstance(toma, dict) else None
        stamp = lambda m: parse_dt(m.get("at")) or datetime.min.replace(tzinfo=timezone.utc)  # noqa: E731
        if dia and (not toma or stamp(dia) >= stamp(toma)):
            return dia.get("done") is True
        return bool(toma and toma.get("done") is True)

    def _habit_reminder_stale(self, reminder):
        """True si el aviso es de un hábito (o de esa toma) ya confirmado ese día en cualquier dispositivo,
        de un hábito borrado o de uno que llega con más de HABIT_LATE de retraso."""
        parts = (reminder["task_id"] or "").split(":")
        if len(parts) != 4 or parts[0] + ":" != HABIT_PREFIX:
            return False
        send_at = parse_dt(reminder["send_at"])
        if send_at is not None and now() - send_at > HABIT_LATE:
            return True  # tras un apagón no llegan de golpe avisos de horas atrás (p. ej. la medicación)
        row = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'habits' AND id = ?",
                          (reminder["user_id"], parts[1]))
        if not row:
            return False  # aún no sincronizado: mejor avisar de más que de menos
        doc = json.loads(row["doc"])
        if doc.get("deleted") is True:
            return True
        marks = doc.get("marks") or {}
        toma = parts[3].split("-")[0] if "-" in parts[3] else ""
        if len(toma) == 4 and toma.isdigit():
            return self._habit_toma_hecha(marks, parts[2], f"{toma[:2]}:{toma[2:]}")
        mark = marks.get(parts[2])
        return isinstance(mark, dict) and mark.get("done") is True

    @staticmethod
    def _date_gone(doc, field, reminder):
        """La fecha que dio pie al aviso ya no está y se quitó después de programarlo (en cualquier equipo)."""
        if doc.get(field):
            return False
        changed, created = parse_dt(doc.get("updatedAt")), parse_dt(reminder["created_at"])
        return changed is not None and created is not None and changed > created

    def _note_reminder_stale(self, reminder):
        """True si el aviso es de una nota borrada, en la papelera, archivada o cuyo aviso se cambió en otro dispositivo."""
        parts = (reminder["task_id"] or "").split(":")
        if len(parts) != 3 or parts[0] + ":" != NOTE_PREFIX:
            return False
        row = self.db.one("SELECT doc FROM notas WHERE owner_id = ? AND id = ?", (reminder["user_id"], parts[1]))
        if not row:
            return False  # aún no sincronizada: mejor avisar de más que de menos
        doc = json.loads(row["doc"])
        if doc.get("deleted") is True or doc.get("trashedAt") or doc.get("archived") is True:
            return True
        aviso = parse_dt(doc.get("avisoAt")) if doc.get("avisoAt") else None
        return aviso is None or str(int(aviso.timestamp() * 1000)) != parts[2]

    def _pago_reminder_stale(self, reminder):
        """True si el pago fijo se quitó o, si es de los que paga la persona, ese cobro ya está apuntado."""
        parts = (reminder["task_id"] or "").split(":")
        if len(parts) != 3 or parts[0] + ":" != PAGO_PREFIX:
            return False
        owner = reminder["user_id"]
        row = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'finance' AND id = ?", (owner, parts[1]))
        if not row:
            return False  # aún no sincronizado: mejor avisar de más que de menos
        doc = json.loads(row["doc"])
        if doc.get("deleted") is True:
            return True
        if doc.get("auto") is False and parts[2] != "fin":
            pago = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'expenses' AND id = ?",
                               (owner, f"f-{parts[1]}-{parts[2]}"))
            return bool(pago) and json.loads(pago["doc"]).get("deleted") is not True
        return False

    def _task_reminder_stale(self, reminder):
        """True si el aviso es de una tarea o pensamiento ya hecho o borrado, o si ya no tiene la fecha
        que lo originó. Ids: <id> (Para cuándo), <id>:limite:<n> (Terminar antes de), <id>:seguir
        (Volver a preguntar) y <id>:aviso (Recordar, sin fecha propia)."""
        task_id = reminder["task_id"] or ""
        if not task_id or task_id.startswith((HABIT_PREFIX, EVENT_PREFIX, PERSON_PREFIX, NOTE_PREFIX, PAGO_PREFIX)):
            return False
        base, _, kind = task_id.partition(":")
        kind = kind.split(":")[0]
        field = {"": "dueAt", "limite": "deadline", "seguir": "followUpAt"}.get(kind)
        owner = reminder["user_id"]
        if self.db.one("SELECT 1 FROM tombstones WHERE owner_id = ? AND kind IN ('task', 'pensadero') AND id = ?",
                       (owner, base)):
            return True
        row = self.db.one("SELECT t.doc FROM tasks t JOIN projects p ON p.id = t.project_id "
                          "WHERE t.id = ? AND p.owner_id = ?", (base, owner))
        if row:
            doc = json.loads(row["doc"])
            if doc.get("column") == "victorias":
                return True
            if kind == "seguir" and doc.get("column") != "esperando":
                return True
            return bool(field) and self._date_gone(doc, field, reminder)
        row = self.db.one("SELECT doc FROM pensadero WHERE id = ? AND owner_id = ?", (base, owner))
        if row:
            doc = json.loads(row["doc"])
            return doc.get("isResolved") is True or (kind == "" and self._date_gone(doc, "dueAt", reminder))
        return False  # aún no sincronizado: mejor avisar de más que de menos

    @staticmethod
    def _reminder_out(row):
        return {"id": row["id"], "title": row["title"], "taskId": row["task_id"] or "",
                "sendAt": int(parse_dt(row["send_at"]).timestamp() * 1000)}

    def pending(self, user_id):
        rows = self.db.query("SELECT * FROM push_reminders WHERE user_id = ? AND sent_at IS NULL ORDER BY send_at", (user_id,))
        return [self._reminder_out(r) for r in rows]

    def cancel_tasks(self, user_id, task_ids):
        """Quita los avisos pendientes con esos task_id exactos (no los de hábitos, agenda ni personas)."""
        if not isinstance(task_ids, list) or len(task_ids) > 50:
            raise ValueError("Se esperaba una lista de ids (máx. 50).")
        removed = 0
        for task_id in task_ids:
            if not isinstance(task_id, str) or not task_id or len(task_id) > 160 \
                    or task_id.startswith((HABIT_PREFIX, EVENT_PREFIX, PERSON_PREFIX, PAGO_PREFIX)):
                continue
            removed += self.db.execute("DELETE FROM push_reminders WHERE user_id = ? AND task_id IN (?, ?) AND sent_at IS NULL",
                                       (user_id, task_id, SNOOZE_PREFIX + task_id)).rowcount
        return removed

    def cancel(self, user_id, reminder_id):
        cur = self.db.execute("DELETE FROM push_reminders WHERE id = ? AND user_id = ? AND sent_at IS NULL",
                              (reminder_id, user_id))
        return cur.rowcount > 0

    def dispatch_due(self):
        """Envía los recordatorios vencidos. Se marcan como enviados aunque no haya dispositivos, para no repetir."""
        due = self.db.query("SELECT * FROM push_reminders WHERE sent_at IS NULL AND send_at <= ?", (iso(now()),))
        for fila in due:
            # Un aviso pospuesto se comprueba como el original (hecho, borrado…)
            r = {**dict(fila), "task_id": original(fila["task_id"])}
            if self._habit_reminder_stale(r) or self._note_reminder_stale(r) or self._task_reminder_stale(r) \
                    or self._pago_reminder_stale(r):
                self.db.execute("UPDATE push_reminders SET sent_at = ? WHERE id = ?", (iso(now()), r["id"]))
                continue
            task_id = r["task_id"] or ""
            if not (fila["task_id"] or "").startswith(SNOOZE_PREFIX):
                espera = self._espera_silencio(r)
                if espera is not None:
                    if espera is False:
                        self.db.execute("UPDATE push_reminders SET sent_at = ? WHERE id = ?", (iso(now()), r["id"]))
                    else:
                        self.db.execute("UPDATE push_reminders SET send_at = ? WHERE id = ?", (iso(espera), r["id"]))
                    continue
            view = "ahora" if task_id.startswith(HABIT_PREFIX) or task_id == FOCO_ID else "mod-personas" if task_id.startswith(PERSON_PREFIX) else "notas" if task_id.startswith(NOTE_PREFIX) \
                else "mod-finanzas" if task_id.startswith(PAGO_PREFIX) else "hacer"
            body = r["body"] if r["body"] and r["body"].strip() else "Es el momento de tu micro-paso."
            # Los cumpleaños ya llevan su 🎂: sin «⏰» delante
            titulo = r["title"] if task_id.startswith(PERSON_PREFIX) else "⏰ " + r["title"]
            self.send_to_user(r["user_id"], titulo, body, f"./index.html#{view}", tag=r["task_id"] or None,
                              accion=self._accion(r))
            self.db.execute("UPDATE push_reminders SET sent_at = ? WHERE id = ?", (iso(now()), r["id"]))
        return len(due)

    # ---- silencio nocturno ----
    def _espera_silencio(self, r):
        """None = avisar ya. Una fecha = esperar hasta el final del silencio. False = descartarlo (un hábito de
        ayer no se recuerda a la mañana siguiente). La medicación, la agenda y el fin del foco suenan siempre."""
        task_id = r["task_id"] or ""
        if not task_id or task_id == FOCO_ID or task_id.startswith(EVENT_PREFIX):
            return None
        row = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'avisos' AND id = 'ajustes'", (r["user_id"],))
        if not row:
            return None
        ajustes = json.loads(row["doc"])
        if ajustes.get("silencio") is not True:
            return None
        zona = huso(ajustes.get("tz"))
        if zona is None:
            return None
        local = now().astimezone(zona)
        fin = fin_silencio(local, ajustes.get("desde"), ajustes.get("hasta"))
        if fin is None:
            return None
        if task_id.startswith(HABIT_PREFIX):
            parts = task_id.split(":")
            row = self.db.one("SELECT doc FROM modulos WHERE owner_id = ? AND kind = 'habits' AND id = ?", (r["user_id"], parts[1]))
            if not row or json.loads(row["doc"]).get("med") is True:
                return None  # medicación, o hábito que aún no llegó al servidor: mejor avisar
            if len(parts) == 4 and parts[2] < fin.date().isoformat():
                return False
        return fin.astimezone(timezone.utc)

    # ---- botones de la notificación ----
    def _clave(self, r):
        texto = f"{r['id']}|{r['user_id']}|{original(r['task_id'])}"
        return _b64url(hmac.new(self._firma, texto.encode("utf-8"), hashlib.sha256).digest())

    def _destino(self, user_id, task_id):
        """A qué se refiere el aviso: ("habito", id, día, hora), ("tarea", id), ("pensamiento", id) o None."""
        if task_id.startswith(HABIT_PREFIX):
            parts = task_id.split(":")
            if len(parts) != 4 or parts[1] == "renovar":
                return None
            toma = parts[3].split("-")[0] if "-" in parts[3] else ""
            return ("habito", parts[1], parts[2], f"{toma[:2]}:{toma[2:]}" if len(toma) == 4 and toma.isdigit() else "")
        if not task_id or task_id == FOCO_ID or task_id.startswith((EVENT_PREFIX, PERSON_PREFIX, NOTE_PREFIX, PAGO_PREFIX)):
            return None
        base = task_id.partition(":")[0]
        if self.db.one("SELECT 1 FROM tasks t JOIN projects p ON p.id = t.project_id WHERE t.id = ? AND p.owner_id = ?", (base, user_id)):
            return ("tarea", base)
        if self.db.one("SELECT 1 FROM pensadero WHERE id = ? AND owner_id = ?", (base, user_id)):
            return ("pensamiento", base)
        return None

    def _accion(self, r):
        if not self._firma or not self._destino(r["user_id"], r["task_id"] or ""):
            return None
        # «Volver a preguntar» no se da por hecha la tarea con un toque: solo posponer
        botones = ["mas15"] if (r["task_id"] or "").endswith(":seguir") else ["hecho", "mas15"]
        return {"id": r["id"], "clave": self._clave(r), "botones": botones}

    def aviso_de_accion(self, reminder_id, clave):
        """El aviso enviado al que pertenece la clave del botón, o None. La clave viaja cifrada dentro del push y
        solo sirve para ese aviso y durante 24 horas: no da acceso a nada más de la cuenta."""
        if not self._firma or isinstance(reminder_id, bool) or not isinstance(reminder_id, int) or not isinstance(clave, str):
            return None
        row = self.db.one("SELECT r.* FROM push_reminders r JOIN users u ON u.id = r.user_id "
                          "WHERE r.id = ? AND u.disabled_at IS NULL", (reminder_id,))
        if not row or not hmac.compare_digest(self._clave(row).encode(), clave.encode("utf-8")):
            return None
        sent = parse_dt(row["sent_at"]) if row["sent_at"] else None
        if sent is None or now() - sent > ACCION_CADUCA:
            return None
        aviso = {**dict(row), "task_id": original(row["task_id"])}
        aviso["destino"] = self._destino(row["user_id"], aviso["task_id"])
        return aviso

    def posponer(self, aviso):
        """Vuelve a avisar en 15 minutos. Repetirlo mueve el mismo aviso, no lo duplica."""
        return self.schedule(aviso["user_id"], aviso["title"], aviso["body"], SNOOZE_PREFIX + aviso["task_id"],
                             int((now() + SNOOZE).timestamp() * 1000))

    def start_scheduler(self, interval_s=30, initial_delay_s=15):
        stop = threading.Event()

        def loop():
            if stop.wait(initial_delay_s):
                return
            while True:
                try:
                    self.dispatch_due()
                except Exception as e:
                    self.log(f"Error enviando recordatorios: {e}")
                if stop.wait(interval_s):
                    return

        threading.Thread(target=loop, name="push-scheduler", daemon=True).start()
        return stop
