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
# Mismas copias que en el servidor, ni una más (H15): al borrar una cuenta, sus datos desaparecen también de
# aquí y del remoto cuando sale la copia más antigua (NEXUS_BACKUP_KEEP días, lo que promete el aviso de privacidad)
EN_SERVIDOR=$(docker exec "$CONTENEDOR" ls -1 /app/data/backups 2>/dev/null | grep -E '^nexus-[0-9]{4}-[0-9]{2}-[0-9]{2}\.db(\.enc)?$' || true)
if [ -z "$EN_SERVIDOR" ]; then
    echo "El servidor no tiene copias: no se toca nada (ni aquí ni en el remoto)." >&2
    exit 1
fi
docker cp "$CONTENEDOR:/app/data/backups/." "$DESTINO/"
for f in "$DESTINO"/nexus-*.db*; do
    [ -e "$f" ] || continue
    printf '%s\n' "$EN_SERVIDOR" | grep -qx "$(basename "$f")" || { rm -f "$f"; echo "Retirada (ya no está en el servidor): $(basename "$f")"; }
done
rm -f "$DESTINO"/*.tmp
echo "Copias en $(pwd)/$DESTINO:"
ls -1 "$DESTINO"
if [ $# -ge 1 ]; then
    command -v rclone >/dev/null || { echo "Instala rclone (https://rclone.org/install/) y configura el remoto con: rclone config" >&2; exit 1; }
    # sync (no copy): lo que sale del servidor sale también del remoto
    rclone sync "$DESTINO" "$1" --include "nexus-*.db*"
    echo "Sincronizadas con $1."
fi
