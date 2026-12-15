#!/bin/sh
# Prueba de restauración sin parar nada (H15): abre la copia más reciente (o la del día indicado) en un archivo
# temporal dentro del contenedor, comprueba su integridad y cuenta cuentas y proyectos. No toca la base en uso.
#
#   scripts/probar-copia.sh               la más reciente
#   scripts/probar-copia.sh 2026-12-01    la de ese día
#
# Programarlo una vez al mes:  crontab -e  →  0 5 1 * * cd /ruta/Proyectazo && scripts/probar-copia.sh >> copias.log 2>&1
# Sale con error (y lo apunta) si la copia no se puede abrir: por ejemplo, si NEXUS_SECRET_KEY ya no es la misma.
set -eu
cd "$(dirname "$0")/.."
DIA="${1:-}"
case "$DIA" in
    ''|[0-9][0-9][0-9][0-9]-[0-9][0-9]-[0-9][0-9]) ;;
    *) echo "Fecha no válida: usa AAAA-MM-DD" >&2; exit 1 ;;
esac
docker compose exec -T -e DIA="$DIA" app python -c "
import os, sys
from server.backup import Backups, comprobar_copia
from server.db import Database
dia = os.environ.get('DIA')
carpeta = os.path.join(os.path.dirname(os.getenv('NEXUS_DB_PATH', '/app/data/nexus.db')), 'backups')
copias = sorted(f for f in (os.listdir(carpeta) if os.path.isdir(carpeta) else []) if f.startswith('nexus-'))
if dia:
    copias = [f for f in copias if f.startswith('nexus-' + dia + '.db')]
if not copias:
    print('❌ No hay ninguna copia' + (' de ' + dia if dia else '') + '.'); sys.exit(1)
try:
    r = comprobar_copia(os.path.join(carpeta, copias[-1]))
except Exception as e:
    print('❌ No se pudo abrir ' + copias[-1] + ': ' + type(e).__name__ + ' (¿es la misma NEXUS_SECRET_KEY?)'); sys.exit(1)
ok = r['integridad'] == 'ok'
print(('✅' if ok else '❌') + ' {copia}: integridad {integridad}, {cuentas} cuentas, {proyectos} proyectos'.format(**r))
sys.exit(0 if ok else 1)
"
