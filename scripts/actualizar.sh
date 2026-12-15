#!/bin/sh
# Actualiza Hive Brain en el servidor a la última versión de main, con copia previa y vuelta atrás automática.
#
#   cd /ruta/Proyectazo && scripts/actualizar.sh
#
# 1. Guarda una copia de la base de datos (cifrada si hay NEXUS_SECRET_KEY) con la app en marcha.
# 2. Trae main, reconstruye y arranca.
# 3. Comprueba /api/health durante 90 s. Si no responde, vuelve al commit anterior y lo reconstruye.
set -eu
cd "$(dirname "$0")/.."
PUERTO=$(grep -E '^PORT=' .env 2>/dev/null | head -n 1 | cut -d= -f2- | tr -d ' "')
SALUD="http://127.0.0.1:${PUERTO:-8080}/api/health"

# H10: con HTTPS, el puerto sin cifrar no debería quedar abierto a internet (Docker se salta UFW).
# Solo avisa: si el proxy HTTPS de este servidor entra por la IP pública, cerrarlo aquí lo rompería.
if grep -qE '^(COMPOSE_PROFILES=.*https|NEXUS_PUBLIC_URL=https://)' .env 2>/dev/null && ! grep -qE '^HTTP_BIND=127\.0\.0\.1' .env; then
    echo "⚠️  El puerto ${PUERTO:-8080} sin cifrar está abierto a todas las redes. Si tu proxy HTTPS está en este mismo"
    echo "   servidor y entra por 127.0.0.1, añade HTTP_BIND=127.0.0.1 a .env (ver docs/DESPLIEGUE.md)."
fi

ANTES=$(git rev-parse HEAD)
echo "Versión actual: $(git log -1 --oneline)"

echo "Copia de seguridad previa…"
docker compose exec -T app python -c "
import os
from server.db import Database
from server.backup import Backups
from server.secretbox import from_env
db = Database(os.getenv('NEXUS_DB_PATH', 'data/nexus.db'))
print('Copia:', Backups(db, keep=30, box=from_env()).run())
" || echo "⚠️  No se pudo hacer la copia previa (¿la app estaba parada?). Sigo."

git fetch --quiet origin main
if [ "$(git rev-parse origin/main)" = "$ANTES" ]; then
    echo "Ya está en la última versión."
    exit 0
fi
git merge --ff-only origin/main
echo "Nueva versión: $(git log -1 --oneline)"

esperar_salud() {
    i=0
    while [ $i -lt 18 ]; do
        if curl -fsS -m 5 "$SALUD" >/dev/null 2>&1; then return 0; fi
        i=$((i + 1)); sleep 5
    done
    return 1
}

docker compose up -d --build
if esperar_salud; then
    echo "✅ Actualizado y respondiendo en $SALUD"
    docker image prune -f >/dev/null 2>&1 || true
    exit 0
fi

echo "❌ La nueva versión no responde. Volviendo a $ANTES…"
git reset --hard "$ANTES"
docker compose up -d --build
if esperar_salud; then
    echo "↩️  Vuelta atrás hecha: la versión anterior funciona. Revisa: docker compose logs --tail 100 app"
else
    echo "🚨 Tampoco responde la versión anterior. Revisa: docker compose logs --tail 200"
fi
exit 1
