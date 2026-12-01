# Conectar Claude (u otro cliente MCP) a Hive Brain

`scripts/mcp_hivebrain.py` permite leer tareas, listas y agenda, y apuntar pensamientos, tareas y elementos de lista. No borra nada y no muestra el Baúl.

Necesita Python 3.9 o posterior y Hive Brain encendido. No instala nada.

En la configuración de servidores MCP del cliente:

```json
{
  "mcpServers": {
    "hive-brain": {
      "command": "python",
      "args": ["RUTA/A/Proyectazo/scripts/mcp_hivebrain.py"],
      "env": {
        "HIVEBRAIN_URL": "http://localhost:8000",
        "HIVEBRAIN_USER": "tu_usuario",
        "HIVEBRAIN_PASSWORD": "tu_contraseña"
      }
    }
  }
}
```

- Usa en `HIVEBRAIN_URL` el `PORT` de tu `.env`. Fuera de tu equipo o tu red, solo se acepta HTTPS.
- Ese archivo contiene tu contraseña: no lo subas a ningún repositorio.
- Lo que el cliente lea (títulos de tareas, listas y eventos) llega a su proveedor de IA. Si no quieres compartirlo, no lo conectes.
