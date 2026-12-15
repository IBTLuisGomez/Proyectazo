"""Registro de eventos de seguridad y alerta al dueño (H9).

Cada evento es una línea `[seguridad] {...}` en la salida del servidor (la ve `docker compose logs app`):
qué pasó, con qué resultado, qué cuenta (id, o el nombre que se intentó en el login) y desde qué IP.
Nunca contraseñas, tokens, códigos ni contenido de la cuenta.

Alerta: si hay muchos inicios de sesión fallidos en poco tiempo (por defecto 30 en 10 min, NEXUS_ALERTA_FALLOS),
el dueño recibe un aviso push, como mucho uno por hora.
"""
import json
import os
import threading
import time
from collections import deque

from .db import iso, now

# Función de la ruta → nombre del evento. Solo lo que cambia el acceso o borra datos.
EVENTOS = {
    "login": "login",
    "auth_register": "alta",
    "auth_restablecer": "restablecer_clave",
    "auth_email": "cambio_correo",
    "credentials": "cambio_credenciales",
    "auth_borrar_cuenta": "borrar_cuenta",
    "auth_cerrar_otras": "cerrar_otras_sesiones",
    "auth_cerrar_sesion": "cerrar_sesion",
    "admin_restablecer": "admin_codigo_clave",
    "admin_desactivar": "admin_desactivar",
    "admin_invitar": "admin_invitacion",
    "admin_anular_invitacion": "admin_anular_invitacion",
    "sync_push": "vaciar_datos",  # solo si es un vaciado (wipe)
}
VENTANA_S = 600
ALERTA_CADA_S = 3600


class RegistroSeguridad:
    def __init__(self, push=None, owner_ids=None, log=print, umbral=None):
        self.push = push
        self.owner_ids = owner_ids or (lambda: [])
        self.log = log
        try:
            self.umbral = int(umbral if umbral is not None else os.getenv("NEXUS_ALERTA_FALLOS") or 30)
        except ValueError:
            self.umbral = 30
        self._fallos = deque()
        self._ultima_alerta = None
        self._lock = threading.Lock()

    def registrar(self, funcion, status, ip, user=None, body=None, params=None):
        evento = EVENTOS.get(funcion)
        if not evento:
            return None
        body = body if isinstance(body, dict) else {}
        if evento == "vaciar_datos" and body.get("wipe") is not True:
            return None
        linea = {"at": iso(now()), "evento": evento, "status": status, "ip": ip}
        if user:
            linea["cuenta"] = user.get("id")
        elif evento in ("login", "alta"):
            linea["usuario"] = str(body.get("username") or "").strip().lower()[:40]
        if params and params.get("id"):
            linea["objetivo"] = str(params["id"])[:20]
        self.log("[seguridad] " + json.dumps(linea, ensure_ascii=False))
        if evento == "login" and status in (401, 429):
            self._fallo_de_login()
        return linea

    def _fallo_de_login(self):
        t = time.monotonic()
        with self._lock:
            self._fallos.append(t)
            while self._fallos and t - self._fallos[0] > VENTANA_S:
                self._fallos.popleft()
            if len(self._fallos) < self.umbral:
                return
            if self._ultima_alerta is not None and t - self._ultima_alerta < ALERTA_CADA_S:
                return
            self._ultima_alerta = t
            n = len(self._fallos)
        self.alertar(f"{n} intentos de entrar fallidos en 10 minutos",
                     "Puede ser alguien probando contraseñas. Si no eres tú, revisa los registros del servidor "
                     "(docker compose logs app | grep seguridad).")

    def alertar(self, titulo, texto):
        self.log("[seguridad] " + json.dumps({"at": iso(now()), "evento": "alerta", "motivo": titulo}, ensure_ascii=False))
        if not self.push or not getattr(self.push, "enabled", False):
            return 0
        enviados = 0
        for owner in self.owner_ids():
            try:
                enviados += self.push.send_to_user(owner, "⚠️ Nexus: " + titulo, texto, "./index.html", tag="alerta-seguridad")
            except Exception:  # noqa: BLE001 — una alerta que falla no puede tumbar el login
                pass
        return enviados
