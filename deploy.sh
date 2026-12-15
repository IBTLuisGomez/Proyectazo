#!/bin/bash
# ==============================================================================
# Script de Despliegue en DigitalOcean Droplet — NEXUS Ecosistema Cognitivo TDAH
# ==============================================================================

set -e

echo "🚀 Iniciando despliegue de NEXUS en DigitalOcean Droplet..."

# 1. Actualizar paquetes del sistema
echo "📦 Actualizando paquetes de Ubuntu/Debian..."
sudo apt-get update -y && sudo apt-get upgrade -y

# 2. Verificar e instalar Docker si no está presente
if ! command -v docker &> /dev/null; then
    echo "🐳 Instalando Docker..."
    curl -fsSL https://get.docker.com -o get-docker.sh
    sudo sh get-docker.sh
    sudo usermod -aG docker $USER
    rm get-docker.sh
fi

# 3. Verificar e instalar Docker Compose plugin
if ! docker compose version &> /dev/null; then
    echo "🔧 Instalando Docker Compose Plugin..."
    sudo apt-get install -y docker-compose-plugin
fi

# 4. Configurar variables de entorno
if [ ! -f .env ]; then
    echo "⚙️ Creando archivo .env a partir de .env.example..."
    cp .env.example .env
    # Clave para cifrar los secretos en reposo (clave VAPID y contraseña de Gmail). Guárdala también fuera del servidor.
    sed -i "s/^NEXUS_SECRET_KEY=$/NEXUS_SECRET_KEY=$(openssl rand -hex 32)/" .env
    echo "   Revisa .env antes de seguir: NEXUS_ADMIN_USER, NEXUS_ADMIN_PASSWORD y, para HTTPS, NEXUS_DOMAIN."
fi

# 5. Configurar Firewall (UFW)
echo "🛡️ Configurando UFW (Puertos 22, 80, 443)..."
sudo ufw allow 22/tcp || true
sudo ufw allow 80/tcp || true
sudo ufw allow 443/tcp || true
sudo ufw --force enable || true

# 5b. Comprobaciones de seguridad antes de arrancar
PASS=$(grep -E '^NEXUS_ADMIN_PASSWORD=' .env | head -n 1 | cut -d= -f2- | tr -d '"')
if [ ${#PASS} -lt 12 ]; then
    echo "❌ NEXUS_ADMIN_PASSWORD en .env debe tener al menos 12 caracteres. Edítalo y vuelve a ejecutar."
    exit 1
fi
if ! grep -qE '^NEXUS_SECRET_KEY=.{32,}' .env; then
    echo "❌ Falta NEXUS_SECRET_KEY en .env (genera una con: openssl rand -hex 32)."
    exit 1
fi
# Con HTTPS (Caddy de este repo u otro proxy del servidor), el puerto HTTP sin cifrar solo se abre para este
# equipo (Docker se salta UFW en los puertos publicados). H10
if { grep -qE '^COMPOSE_PROFILES=.*https' .env || grep -qE '^NEXUS_PUBLIC_URL=https://' .env; } && ! grep -qE '^HTTP_BIND=' .env; then
    echo "HTTP_BIND=127.0.0.1" >> .env
    echo "🔒 HTTP_BIND=127.0.0.1 añadido a .env: solo se entra por HTTPS."
fi

# 6. Levantar contenedores con Docker Compose
echo "🏗️ Construyendo y levantando servicios en Docker..."
docker compose down || true
docker compose up -d --build

echo ""
echo "=============================================================================="
echo "✅ ¡Despliegue completado con éxito!"
# Con el perfil https (COMPOSE_PROFILES=https y NEXUS_DOMAIN en .env) la entrada es Caddy, con certificado automático
DOMINIO=$(grep -E '^NEXUS_DOMAIN=' .env | head -n 1 | cut -d= -f2- | cut -d, -f1 | tr -d ' "')
PUERTO=$(grep -E '^PORT=' .env | head -n 1 | cut -d= -f2- | tr -d ' "')
if grep -qE '^COMPOSE_PROFILES=.*https' .env && [ -n "$DOMINIO" ]; then
    echo "🌐 Accede a tu servidor en: https://$DOMINIO"
else
    echo "🌐 Accede a tu servidor en: http://$(curl -s ifconfig.me):${PUERTO:-8080}"
    echo "   Sin HTTPS, el móvil no permite avisos push ni micrófono: ver docs/GUIA_PENDIENTES.md, punto 2.2."
fi
echo "💾 Copias de seguridad diarias en el volumen de datos; restaurar con scripts/restaurar-copia.sh"
echo "📊 Para ver logs: docker compose logs -f"
echo "=============================================================================="
