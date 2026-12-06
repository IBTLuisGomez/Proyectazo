#!/bin/sh
# Saca las copias de seguridad del servidor (si se pierde el droplet, se pierden con él).
#
#   scripts/copia-fuera.sh                    copia las copias a ./copias-fuera/ (para bajarlas con scp)
#   scripts/copia-fuera.sh remoto:carpeta     además las sube con rclone (p. ej. DigitalOcean Spaces o Google Drive)
#
# Programarlo cada noche en el droplet:  crontab -e  →  30 4 * * * cd /ruta/Proyectazo && scripts/copia-fuera.sh spaces:hivebrain
# Con NEXUS_SECRET_KEY las copias ya van cifradas (.db.enc); guarda esa clave fuera del servidor o no podrás abrirlas.
set -eu
cd "$(dirname "$0")/.."
DESTINO=copias-fuera
mkdir -p "$DESTINO"
CONTENEDOR=$(docker compose ps -q app)
[ -n "$CONTENEDOR" ] || { echo "La app no está en marcha." >&2; exit 1; }
docker cp "$CONTENEDOR:/app/data/backups/." "$DESTINO/"
echo "Copias en $(pwd)/$DESTINO:"
ls -1 "$DESTINO"
if [ $# -ge 1 ]; then
    command -v rclone >/dev/null || { echo "Instala rclone (https://rclone.org/install/) y configura el remoto con: rclone config" >&2; exit 1; }
    rclone copy "$DESTINO" "$1" --include "nexus-*.db*"
    echo "Subidas a $1."
fi
