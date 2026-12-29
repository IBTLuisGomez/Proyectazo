"""Zona horaria de la persona (nombre IANA que manda el navegador o la app)."""
from zoneinfo import ZoneInfo


def huso(nombre):
    """ZoneInfo, o None si el nombre no es válido."""
    if not isinstance(nombre, str) or not nombre or len(nombre) > 64:
        return None
    try:
        return ZoneInfo(nombre)
    except (KeyError, ValueError, OSError):
        return None
