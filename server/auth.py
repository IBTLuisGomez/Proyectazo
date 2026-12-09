"""Usuarios y sesiones. Compatible con lo que guardaba Spring:
contraseñas BCrypt ($2a$/$2b$, coste 12) y tokens opacos guardados como SHA-256.
"""
import hashlib
import re
import secrets
import threading
import time
from collections import deque
from datetime import timedelta

import bcrypt

from .db import iso, now, parse_dt

MIN_PASSWORD_LENGTH = 8
NEW_PASSWORD_LENGTH = 10  # cuentas nuevas y contraseñas restablecidas
USERNAME_RE = re.compile(r"^[A-Za-z0-9_.-]{3,40}$")
EMAIL_RE = re.compile(r"^[^@\s]{1,64}@[^@\s]{1,190}\.[^@\s]{2,}$")
RESET_MINUTES = 60
VERIFY_HOURS = 24
# Tablas con datos de una cuenta (las tareas y la bitácora cuelgan del proyecto y se borran en cascada)
OWNER_TABLES = ("projects", "pensadero", "inbox", "notas", "modulos")
USER_TABLES = ("push_subscriptions", "push_reminders", "client_errors", "tokens", "password_resets", "email_verifications")
BCRYPT_COST = 12


def sha256(value):
    return hashlib.sha256(value.encode("utf-8")).hexdigest()


def hash_password(password):
    return bcrypt.hashpw(password.encode("utf-8"), bcrypt.gensalt(BCRYPT_COST)).decode("ascii")


def check_password(password, password_hash):
    if not password or not password_hash:
        return False
    try:
        return bcrypt.checkpw(password.encode("utf-8"), password_hash.encode("ascii"))
    except ValueError:
        return False


class AuthError(Exception):
    pass


class Auth:
    def __init__(self, db):
        self.db = db

    def bootstrap_admin(self, username, password, log=print):
        """Crea el usuario inicial si no hay ninguno. Sin contraseña válida genera una temporal y la muestra en el log."""
        if self.db.one("SELECT 1 FROM users LIMIT 1"):
            return
        user = (username or "").strip() or "admin"
        generated = not password or len(password) < MIN_PASSWORD_LENGTH
        if generated:
            password = secrets.token_urlsafe(12)
        self.db.execute("INSERT INTO users(username, password_hash, created_at) VALUES (?, ?, ?)",
                        (user, hash_password(password), iso(now())))
        if generated:
            log("=" * 58)
            log(f" Usuario inicial creado: '{user}'  contraseña temporal: {password}")
            log(" Cámbiala desde Ajustes o define NEXUS_ADMIN_PASSWORD.")
            log("=" * 58)
        else:
            log(f"Usuario inicial '{user}' creado desde NEXUS_ADMIN_PASSWORD.")

    def login(self, username, password, remember=True, user_agent=None):
        """Con el nombre de usuario o con el correo."""
        if not username or not password:
            return None
        nombre = username.strip()
        row = self.db.one("SELECT id, username, password_hash FROM users WHERE username = ? OR lower(email) = lower(?)", (nombre, nombre))
        if not row or not check_password(password, row["password_hash"]):
            return None
        self.db.execute("DELETE FROM tokens WHERE expires_at < ?", (iso(now()),))
        return self._issue(row["id"], row["username"], 30 if remember else 7, user_agent)

    def _issue(self, user_id, username, days, user_agent=None):
        raw = secrets.token_urlsafe(32)
        expires = now() + timedelta(days=days)
        self.db.execute("INSERT INTO tokens(token_hash, user_id, expires_at, created_at, user_agent) VALUES (?, ?, ?, ?, ?)",
                        (sha256(raw), user_id, iso(expires), iso(now()), (user_agent or "")[:200] or None))
        return {"token": raw, "username": username, "expiresAt": int(expires.timestamp() * 1000)}

    def resolve(self, raw_token):
        """Devuelve {'id', 'username'} del dueño de un token vigente, o None."""
        if not raw_token:
            return None
        row = self.db.one("SELECT u.id, u.username, t.expires_at FROM tokens t JOIN users u ON u.id = t.user_id "
                          "WHERE t.token_hash = ?", (sha256(raw_token),))
        if not row:
            return None
        expires = parse_dt(row["expires_at"])
        if expires is None or expires <= now():
            return None
        return {"id": row["id"], "username": row["username"]}

    # ---------------- Cuentas (M1) ----------------
    def register(self, username, email, password, accepted, user_agent=None):
        username = (username or "").strip()
        email = (email or "").strip()
        if not USERNAME_RE.match(username):
            raise AuthError("El usuario debe tener de 3 a 40 letras, números, «.», «-» o «_».")
        if not EMAIL_RE.match(email):
            raise AuthError("El correo no es válido.")
        if not password or len(password) < NEW_PASSWORD_LENGTH:
            raise AuthError(f"La contraseña debe tener al menos {NEW_PASSWORD_LENGTH} caracteres.")
        if accepted is not True:
            raise AuthError("Hace falta aceptar los términos y el aviso de privacidad.")
        if self.db.one("SELECT 1 FROM users WHERE username = ? OR lower(email) = lower(?)", (username, email)):
            raise AuthError("Ese usuario o correo ya tiene cuenta.")
        stamp = iso(now())
        cur = self.db.execute("INSERT INTO users(username, password_hash, created_at, email, accepted_terms_at) VALUES (?, ?, ?, ?, ?)",
                              (username, hash_password(password), stamp, email, stamp))
        return self._issue(cur.lastrowid, username, 30, user_agent)

    def profile(self, user):
        row = self.db.one("SELECT username, email, email_verified_at FROM users WHERE id = ?", (user["id"],))
        if not row:
            return None
        return {"username": row["username"], "email": row["email"], "emailVerified": bool(row["email"] and row["email_verified_at"])}

    def set_email(self, user, email, password):
        email = (email or "").strip()
        row = self.db.one("SELECT password_hash FROM users WHERE id = ?", (user["id"],))
        if not row or not check_password(password or "", row["password_hash"]):
            raise AuthError("La contraseña no coincide.")
        if not EMAIL_RE.match(email):
            raise AuthError("El correo no es válido.")
        other = self.db.one("SELECT id FROM users WHERE lower(email) = lower(?)", (email,))
        if other and other["id"] != user["id"]:
            raise AuthError("Ese correo ya tiene cuenta.")
        with self.db.transaction() as conn:
            # Un correo nuevo vuelve a quedar sin confirmar (si es el mismo, no cambia nada)
            conn.execute("UPDATE users SET email_verified_at = NULL WHERE id = ? AND lower(coalesce(email, '')) != lower(?)", (user["id"], email))
            conn.execute("UPDATE users SET email = ? WHERE id = ?", (email, user["id"]))

    def start_verification(self, user_id):
        """Crea un enlace de un solo uso (24 h) para confirmar el correo. Devuelve (token, correo) o None."""
        row = self.db.one("SELECT email, email_verified_at FROM users WHERE id = ?", (user_id,))
        if not row or not row["email"] or row["email_verified_at"]:
            return None
        raw = secrets.token_urlsafe(32)
        with self.db.transaction() as conn:
            conn.execute("DELETE FROM email_verifications WHERE user_id = ? OR expires_at < ?", (user_id, iso(now())))
            conn.execute("INSERT INTO email_verifications(token_hash, user_id, email, expires_at) VALUES (?, ?, ?, ?)",
                         (sha256(raw), user_id, row["email"], iso(now() + timedelta(hours=VERIFY_HOURS))))
        return raw, row["email"]

    def finish_verification(self, raw_token):
        row = self.db.one("SELECT user_id, email, expires_at FROM email_verifications WHERE token_hash = ?", (sha256(raw_token or ""),))
        expires = parse_dt(row["expires_at"]) if row else None
        if not row or expires is None or expires <= now():
            raise AuthError("El enlace no es válido o ya caducó. Pide otro desde Ajustes.")
        with self.db.transaction() as conn:
            # Solo vale para el correo al que se mandó: si se cambió después, no confirma el nuevo
            conn.execute("UPDATE users SET email_verified_at = ? WHERE id = ? AND lower(email) = lower(?)",
                         (iso(now()), row["user_id"], row["email"]))
            conn.execute("DELETE FROM email_verifications WHERE user_id = ?", (row["user_id"],))

    def start_reset(self, email):
        """Crea un enlace de un solo uso (1 h). Devuelve (token, correo) o None si no hay cuenta con ese correo confirmado."""
        row = self.db.one("SELECT id, email FROM users WHERE lower(email) = lower(?) AND email_verified_at IS NOT NULL",
                          ((email or "").strip(),))
        if not row:
            return None
        raw = secrets.token_urlsafe(32)
        with self.db.transaction() as conn:
            conn.execute("DELETE FROM password_resets WHERE user_id = ? OR expires_at < ?", (row["id"], iso(now())))
            conn.execute("INSERT INTO password_resets(token_hash, user_id, expires_at) VALUES (?, ?, ?)",
                         (sha256(raw), row["id"], iso(now() + timedelta(minutes=RESET_MINUTES))))
        return raw, row["email"]

    def finish_reset(self, raw_token, password):
        if not password or len(password) < NEW_PASSWORD_LENGTH:
            raise AuthError(f"La contraseña debe tener al menos {NEW_PASSWORD_LENGTH} caracteres.")
        row = self.db.one("SELECT user_id, expires_at FROM password_resets WHERE token_hash = ?", (sha256(raw_token or ""),))
        expires = parse_dt(row["expires_at"]) if row else None
        if not row or expires is None or expires <= now():
            raise AuthError("El enlace no es válido o ya caducó. Pide otro.")
        with self.db.transaction() as conn:
            conn.execute("UPDATE users SET password_hash = ? WHERE id = ?", (hash_password(password), row["user_id"]))
            conn.execute("DELETE FROM password_resets WHERE user_id = ?", (row["user_id"],))
            conn.execute("DELETE FROM tokens WHERE user_id = ?", (row["user_id"],))  # cierra todas las sesiones

    def sessions(self, user, raw_token):
        actual = sha256(raw_token or "")
        rows = self.db.query("SELECT rowid AS id, token_hash, created_at, expires_at, user_agent FROM tokens "
                             "WHERE user_id = ? AND expires_at > ? ORDER BY created_at DESC", (user["id"], iso(now())))
        return [{"id": r["id"], "createdAt": r["created_at"], "expiresAt": r["expires_at"], "device": r["user_agent"] or "",
                 "current": r["token_hash"] == actual} for r in rows]

    def revoke_session(self, user, session_id):
        cur = self.db.execute("DELETE FROM tokens WHERE rowid = ? AND user_id = ?", (session_id, user["id"]))
        return cur.rowcount > 0

    def delete_account(self, user, password):
        """Borra la cuenta y todos sus datos. Pide la contraseña."""
        row = self.db.one("SELECT password_hash FROM users WHERE id = ?", (user["id"],))
        if not row or not check_password(password or "", row["password_hash"]):
            raise AuthError("La contraseña no coincide.")
        with self.db.transaction() as conn:
            for table in OWNER_TABLES:
                conn.execute(f"DELETE FROM {table} WHERE owner_id = ?", (user["id"],))
            for table in USER_TABLES:
                conn.execute(f"DELETE FROM {table} WHERE user_id = ?", (user["id"],))
            conn.execute("DELETE FROM users WHERE id = ?", (user["id"],))

    def logout(self, raw_token):
        if raw_token:
            self.db.execute("DELETE FROM tokens WHERE token_hash = ?", (sha256(raw_token),))

    def change_credentials(self, user, current_password, new_username, new_password):
        row = self.db.one("SELECT password_hash FROM users WHERE id = ?", (user["id"],))
        if not row or not check_password(current_password or "", row["password_hash"]):
            raise AuthError("La contraseña actual no coincide.")
        username = user["username"]
        if new_username and new_username.strip():
            username = new_username.strip()
            if not USERNAME_RE.match(username):
                raise AuthError("El usuario debe tener entre 3 y 40 caracteres (letras, números, . _ -).")
            other = self.db.one("SELECT id FROM users WHERE username = ?", (username,))
            if other and other["id"] != user["id"]:
                raise AuthError("Ese nombre de usuario ya existe.")
        password_hash = row["password_hash"]
        if new_password:
            if len(new_password) < NEW_PASSWORD_LENGTH:
                raise AuthError(f"La nueva contraseña debe tener al menos {NEW_PASSWORD_LENGTH} caracteres.")
            password_hash = hash_password(new_password)
        with self.db.transaction() as conn:
            conn.execute("UPDATE users SET username = ?, password_hash = ? WHERE id = ?", (username, password_hash, user["id"]))
            conn.execute("DELETE FROM tokens WHERE user_id = ?", (user["id"],))  # revoca todas las sesiones
        return self._issue(user["id"], username, 30)


class UsageLimiter:
    """Peticiones de IA por usuario: como máximo `per_minute` por minuto y `per_day` cada 24 h (en memoria)."""

    def __init__(self, per_minute=20, per_day=400):
        self.per_minute = per_minute
        self.per_day = per_day
        self._hits = {}
        self._lock = threading.Lock()

    def allow(self, key):
        with self._lock:
            q = self._hits.setdefault(key, deque())
            t = time.monotonic()
            while q and t - q[0] > 86400:
                q.popleft()
            ultimo_minuto = sum(1 for x in q if t - x <= 60)
            if ultimo_minuto >= self.per_minute or len(q) >= self.per_day:
                return False
            q.append(t)
            return True


class LoginRateLimiter:
    """Como máximo 5 intentos fallidos por minuto y por IP."""
    MAX_FAILURES = 5
    WINDOW_S = 60

    def __init__(self):
        self._failures = {}
        self._lock = threading.Lock()

    def _prune(self, q, t):
        while q and t - q[0] > self.WINDOW_S:
            q.popleft()

    def is_blocked(self, key):
        with self._lock:
            q = self._failures.get(key)
            if not q:
                return False
            self._prune(q, time.monotonic())
            return len(q) >= self.MAX_FAILURES

    def record_failure(self, key):
        with self._lock:
            q = self._failures.setdefault(key, deque())
            t = time.monotonic()
            self._prune(q, t)
            q.append(t)
            if len(self._failures) > 10_000:
                for k in [k for k, v in self._failures.items() if not v]:
                    del self._failures[k]

    def reset(self, key):
        with self._lock:
            self._failures.pop(key, None)
