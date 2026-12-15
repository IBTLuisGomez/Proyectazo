# Despliegue de Hive Brain en producción (D1)

## Estado actual (revisado el 2026-12-07)

- `nexus.fisioalep.com` apunta al droplet **cytohelix-ops** (161.35.111.74, 2 GB, Nueva York 1), que comparte con otros servicios.
- Ese dominio ya sirve una versión **anterior** de Hive Brain, con HTTPS válido. La última página se publicó el 4 de diciembre, así que le faltan las fases de seguridad S1–S3, U1 y M1:
  - no tiene CSP ni cabeceras de seguridad;
  - el Baúl no está cifrado;
  - no hay cuentas de usuario.
- Delante de la app responde un nginx. Desde fuera no se sabe si el certificado lo pone un nginx del propio droplet o el Caddy de este repositorio.

## Opción A: actualizar el despliegue actual (recomendada)

En el droplet, dentro de la carpeta del repositorio:

```sh
git status                      # debe estar limpio
grep -E '^(PORT|HTTP_BIND|COMPOSE_PROFILES|NEXUS_DOMAIN)=' .env   # ver cómo está montado (sin mostrar secretos)
```

Antes de actualizar, completa el `.env`. Los nombres están en `.env.example`:

| Variable | Valor |
|---|---|
| `NEXUS_ADMIN_PASSWORD` | 12 caracteres o más (`deploy.sh` lo exige) |
| `NEXUS_SECRET_KEY` | `openssl rand -hex 32`. **Guárdala también fuera del servidor**: cifra las copias y los secretos |
| `NEXUS_PUBLIC_URL` | `https://nexus.fisioalep.com` |
| `CORS_ALLOWED_ORIGINS` | `https://nexus.fisioalep.com` |
| `NEXUS_REGISTRO` | `cerrado` mientras solo lo uses tú. Con `invitacion`, el dueño crea códigos de un solo uso en Ajustes → Servidor |
| `HTTP_BIND` | `127.0.0.1` si el HTTPS lo pone otro proxy del droplet (así el puerto sin cifrar no queda abierto a internet; Docker se salta UFW) |

Actualiza:

```sh
scripts/actualizar.sh    # copia previa, trae main, reconstruye y vuelve atrás solo si no responde
```

Comprueba que tiene las protecciones nuevas:

```sh
curl -sI https://nexus.fisioalep.com/ | grep -iE 'content-security-policy|strict-transport|x-frame'
```

Debe aparecer `Content-Security-Policy`. Si **falta `Strict-Transport-Security`**, el HTTPS lo pone un nginx externo: añade `add_header Strict-Transport-Security "max-age=31536000; includeSubDomains" always;` en su bloque `server` de `nexus.fisioalep.com`.

Programa las tareas periódicas con `crontab -e`:

```cron
*/5 * * * *  cd /RUTA/Proyectazo && scripts/vigilar.sh >> vigilancia.log 2>&1
30 4 * * *   cd /RUTA/Proyectazo && scripts/copia-fuera.sh REMOTO:hivebrain >> copias.log 2>&1
0 5 1 * *    cd /RUTA/Proyectazo && scripts/probar-copia.sh >> copias.log 2>&1
```

`copia-fuera.sh` deja fuera las mismas copias que hay en el servidor (las últimas `NEXUS_BACKUP_KEEP`), ni una más: así, lo borrado desaparece también de las copias externas en ese plazo. `probar-copia.sh` abre la copia más reciente aparte, sin tocar la base en uso, y comprueba que se puede restaurar.

Para `copia-fuera.sh` hace falta `rclone config` una vez (por ejemplo con DigitalOcean Spaces o Google Drive).

## Opción B: droplet propio

Un droplet `s-1vcpu-1gb` (6 USD/mes) basta para uso personal o unas decenas de cuentas. Así Hive Brain no comparte memoria ni puertos con los otros servicios.

1. Crear el droplet (Ubuntu 24.04) y apuntar el registro A `nexus.fisioalep.com` (u otro subdominio) a su IP.
2. `git clone` del repositorio, `cp .env.example .env` y rellenarlo (tabla de arriba), con `COMPOSE_PROFILES=https` y `NEXUS_DOMAIN=nexus.fisioalep.com`.
3. `./deploy.sh`: instala Docker, abre los puertos 22, 80 y 443, comprueba el `.env` y arranca con Caddy (certificado automático y HSTS).
4. Las mismas tareas de cron que en la opción A.

## Después de desplegar

- [ ] Entrar con la cuenta de administrador y añadir el correo en *Ajustes → Mi cuenta*.
- [ ] Configurar Gmail en *Ajustes*, para los recordatorios y para «¿Olvidaste la contraseña?».
- [ ] En el móvil, cambiar la dirección del servidor a `https://nexus.fisioalep.com`. Con HTTPS ya funcionan los avisos push y el micrófono.
- [ ] Probar que la copia de seguridad se restaura: `scripts/restaurar-copia.sh` lista las copias; restaurar una en un entorno de prueba.
