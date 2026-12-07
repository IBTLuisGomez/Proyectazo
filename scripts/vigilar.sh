#!/bin/sh
# Vigilancia mínima para cron (cada 5 min):  */5 * * * * cd /ruta/Proyectazo && scripts/vigilar.sh >> vigilancia.log 2>&1
# Si la app no responde dos veces seguidas, reinicia los contenedores y lo apunta en el registro.
set -u
cd "$(dirname "$0")/.."
PUERTO=$(grep -E '^PORT=' .env 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d ' "')
SALUD="http://127.0.0.1:${PUERTO:-8080}/api/health"
if curl -fsS -m 10 "$SALUD" >/dev/null 2>&1; then exit 0; fi
sleep 20
if curl -fsS -m 10 "$SALUD" >/dev/null 2>&1; then exit 0; fi
echo "$(date -u +%FT%TZ) sin respuesta en $SALUD: reinicio"
docker compose restart
