# Propuesta de mejora integral — Nexus Orb / Proyectazo

Fecha: 2026-11-19 · Rama revisada: `dev`

Objetivo: que la app deje de ser "un sistema con muchas funciones" y pase a ser **un asistente personal (tipo Jarvis) que piensa por ti las partes aburridas**, pensado para un cerebro con TDAH: menos decisiones, menos pantallas, más empuje proactivo.

---

## 0. Diagnóstico rápido

**Lo que ya está bien (conservar):**
- Captura ultrarrápida (orbe, mantener para hablar, Ctrl+Shift+Espacio, compartir desde Android).
- Clasificador local sin nube por defecto, con memoria de correcciones.
- Offline-first con IndexedDB y cola de borrados.
- Ideas TDAH sólidas: límite WIP, "Para hoy" sin culpa, hibernar sin culpa, Deshacer en todo, modo Zen, ruido marrón, reactivación de proyectos.
- Tests (pytest, node --test, integración Spring) y CI con Dependabot.

**Problemas principales:**

| Ámbito | Problema | Impacto |
|---|---|---|
| Utilidad / TDAH | Demasiados conceptos: 9 colores de humo, Pensadero, Baúl, Lienzo, Radar, Bitácora, Zen, Deep Work, Kanban, CRM, fricción financiera… | Carga cognitiva alta: justo lo que la app quiere evitar. Cuesta decidir *dónde* va algo |
| Jarvis | Nexus es un **parser de comandos** + 3 llamadas sueltas a Gemini (clasificar, deconstruir, reactivar). No conversa, no recuerda, no actúa por iniciativa propia | No se siente como asistente, sino como formulario por voz |
| Arquitectura | 4 servicios (Postgres + Spring Boot + Python + nginx) para **una persona**, en un equipo con ~260 MB libres | Pesado de arrancar y mantener; dos lenguajes de backend |
| Frontend | `index.html` de 160 KB, 148 `onclick` inline, objeto global `app` al que 17 archivos añaden métodos, HTML generado con cadenas | Difícil de cambiar sin romper otra cosa; riesgo XSS permanente (depende de `escapeHtml` en cada sitio) |
| Servicio IA | `http.server` a mano, nombres de modelo fijos con cadena de reintentos (`gemini-1.5-flash` ya retirado, `gemini-3.8-flash` en health) | Fallos silenciosos cuando Google retira un modelo |
| Seguridad | Contraseña de aplicación de Gmail en texto plano; VAPID privada en BD | Riesgo si se filtra el disco o un backup |
| Repositorio | `nexus_deploy_v1.tar.gz` 52 MB, `archive/`, `__pycache__`, `android/build`, 6 especificaciones distintas (Claude/GPT/DeepSeek…) | Ruido; no hay una única fuente de verdad del producto |

---

## 1. Producto y utilidad (lo más importante)

### 1.1 Reducir a 3 verbos
Toda la app gira en torno a tres preguntas que una persona con TDAH se hace:

1. **Soltar** — "tengo algo en la cabeza" → captura en 1 segundo, sin elegir nada.
2. **Ahora** — "¿qué hago ya?" → **una sola** acción visible, con tiempo estimado y botón *Empezar*.
3. **Repasar** — "¿cómo voy?" → resumen diario/semanal, proyectos, archivo.

Todo lo demás (Baúl, Lienzo, Radar, Bitácora, CRM, finanzas) se convierte en **filtros o etiquetas dentro de Repasar**, no en pantallas propias. Navegación inferior de 3 botones + el orbe en el centro.

### 1.2 Simplificar la taxonomía de colores
De 9 colores a **4 + "luego"**, y que los asigne siempre Jarvis (el usuario solo corrige):

| Color | Significado |
|---|---|
| 🔴 Urgente | Tiene fecha o consecuencia |
| 🔵 Proyecto | Pertenece a un proyecto (Jarvis elige cuál) |
| 🟢 Rutina / vida | Hábitos, salud, recados, personas, dinero |
| 🟡 Idea | Sin acción todavía |
| ⚪ Luego / soltar | Someday, desahogo, hibernado |

Los subtipos actuales (CRM, finanzas, hábitos…) pasan a ser etiquetas automáticas.

### 1.3 Funciones TDAH nuevas
- **Ceguera temporal**: estimación de duración en cada tarea, temporizador visual (disco que se vacía), y aprendizaje "estimaste 15 min, tardaste 40" para corregir futuras estimaciones.
- **Arranque asistido (anti-parálisis)**: botón "No sé por dónde empezar" → Jarvis propone el primer paso de 2 minutos y arranca un temporizador corto.
- **Body doubling**: modo foco con Jarvis "acompañando": check-in suave cada X minutos por voz/notificación ("¿Sigues con el contrato?") y registro de distracciones con un toque.
- **Cierre del día en 60 s**: 3 preguntas (¿qué hiciste?, ¿qué queda abierto?, ¿qué es lo primero mañana?). Alimenta el briefing de la mañana.
- **Energía antes que prioridad**: al abrir "Ahora", preguntar nivel de energía (🔋 baja/media/alta) y adaptar la sugerencia.
- **Recompensas sin culpa**: racha flexible (no se rompe por un día), "has hecho X esta semana" en vez de "tienes Y pendientes". Nunca mostrar contadores rojos acumulados.
- **Recordatorios por contexto**: "cuando llegue a casa", "cuando abra el ordenador" (geofence en Android, inicio de sesión en Electron).
- **Hiperfoco**: aviso amable tras 90 min seguidos (agua, comer, moverse).

---

## 2. Jarvis: de parser a asistente real

### 2.1 Arquitectura del agente
```
Voz / texto / atajo / notificación
            │
            ▼
   Jarvis (LLM con herramientas)
   ├─ Memoria: perfil, preferencias, historial resumido
   ├─ Contexto: tareas, proyectos, calendario, energía, hora
   └─ Herramientas (llaman a la API propia):
        crear_tarea · mover_tarea · programar_aviso · buscar
        deconstruir_meta · agendar_bloque · leer_calendario
        resumir_dia · enviar_correo (con confirmación)
```
- Un único endpoint `POST /api/jarvis` con conversación + **tool calling**, en lugar de N endpoints de IA especializados.
- **Proveedor intercambiable** (Claude, Gemini o un modelo local vía Ollama) detrás de una interfaz; el modelo se configura en `.env`, no se codifica en el código. Recomendación por defecto: Claude Sonnet 5.5 para conversación y Haiku 5.5 para clasificación barata.
- **Modo local primero**: el clasificador por reglas sigue siendo la primera capa (gratis, offline, privado); el LLM solo entra cuando hace falta o el usuario lo activa.
- **Acciones destructivas o externas** (enviar correo, borrar, mover muchas tareas) siempre con confirmación y botón Deshacer.

### 2.2 Jarvis proactivo
- **Briefing de mañana** (hora configurable): agenda del día, 1–3 cosas importantes, algo que lleva días parado. Por voz al abrir la app o como notificación.
- **Recordatorio de transición**: 10 min antes de cada evento del calendario ("En 10 min tienes la llamada; cierra lo que estás haciendo").
- **Rescate de proyectos dormidos**: semanal, "CytoHelix lleva 12 días sin tocar: ¿lo reactivo con un paso pequeño o lo hiberno?".
- **Revisión semanal guiada** (10 min, viernes).

### 2.3 Voz
- Entrada: Web Speech donde exista; **Whisper en servidor** (o `whisper.cpp` pequeño) como alternativa para iOS/Firefox (ya listado en pendientes).
- **Salida por voz** (TTS) opcional, con frases cortas. Palabra de activación opcional en escritorio ("Oye Nexus").

### 2.4 Integraciones (por prioridad)
1. **Google Calendar (OAuth)** — leer y crear bloques. Sustituye también la contraseña de Gmail.
2. **Gmail (OAuth)** — "¿tengo algo urgente?" y convertir correos en tareas.
3. Recordatorios del móvil / notificaciones push (ya existe la base).
4. Más adelante: Notion/Drive, WhatsApp vía compartir.

---

## 3. Software y arquitectura

### 3.1 Backend: un solo servicio
Recomendación: **unificar en un único backend Python (FastAPI) + SQLite** (Postgres opcional).
- Motivo: la IA ya está en Python; un usuario no necesita Postgres; consumo de RAM de ~1,5 GB a ~150 MB; un solo lenguaje.
- Migración: portar los controladores de Spring (auth, proyectos, tareas, pensadero, inbox, push, sync) uno a uno manteniendo **los mismos contratos JSON**, con los tests de integración actuales como referencia.
- Alternativa si se prefiere mantener Java: dejar Spring y absorber el servicio IA en él (Spring AI). Lo importante es **pasar de 4 a 2 contenedores** (app + proxy).
- Migraciones de esquema con Alembic (o Flyway si se queda Java), pendiente ya identificado.
- Tareas programadas (briefings, avisos) en el propio backend con un planificador (APScheduler).

### 3.2 Frontend: modularizar sin reescribir de golpe
1. Introducir **Vite** (ya hay npm para Tailwind) y pasar los `<script>` a **módulos ES** (`import`/`export`).
2. Sustituir los 148 `onclick` por delegación de eventos (`data-action="..."`).
3. Migrar vista a vista a **componentes** (recomendado: Svelte o Preact, ligeros) empezando por "Ahora", que es la más usada. HTML con plantillas que escapan por defecto → adiós al riesgo XSS por olvido.
4. **TypeScript** progresivo (JSDoc + `checkJs` primero).
5. Estado en un store central con eventos, en lugar de un objeto `app` gigante.
6. El orbe WebGL se mantiene como componente aislado; pausarlo cuando no se ve (ahorra batería).

### 3.3 Plataformas
- Mantener **PWA** como base. Android: se quedó la app nativa con WebView y widgets en Kotlin; Capacitor se descartó el 2026-12-01.
- **Widget Android / acceso rápido** en pantalla de bloqueo: "Soltar" y "Ahora".
- Electron: mantener solo para el atajo global y la bandeja del sistema.

### 3.4 Calidad
- Tests E2E con Playwright **en CI** (no en local, por la RAM del equipo).
- Lint/format (ESLint + Prettier, Ruff) en CI.
- Registro de errores del cliente hacia el backend (sin datos personales).

---

## 4. Diseño (UI/UX)

- **Una pantalla, una decisión.** "Ahora" muestra una tarjeta grande: título, tiempo estimado, botón *Empezar*, enlaces pequeños *Otra* / *Partir en pasos* / *Luego*.
- **Modo calma**: tipografía grande, mucho espacio, animaciones reducidas (respetar `prefers-reduced-motion`), sin badges rojos.
- **Orbe como estado de Jarvis**: escucha (pulsa), piensa (gira), habla (onda), en foco (tenue). Que comunique, no solo decore.
- **Feedback inmediato**: sonido/vibración corta al completar; animación de 300 ms, no más.
- Tema claro revisado con el script de contraste existente; tema "nocturno cálido" para la noche.
- **Onboarding de 3 pasos** (no un tour): nombre, hora del briefing, permiso de notificaciones. El resto se descubre con sugerencias contextuales.
- Accesibilidad: objetivos táctiles ≥ 44 px (ya), foco visible, todo usable con teclado y lector de pantalla.

---

## 5. Estructura del repositorio

```
Proyectazo/
├── apps/
│   ├── web/          # Vite + componentes (lo que hoy es index.html + js/)
│   ├── desktop/      # Electron (atajo global)
│   └── android/      # WebView + widgets nativos (Kotlin)
├── server/           # backend único (API + Jarvis + planificador)
│   ├── api/  jarvis/  tools/  scheduler/  tests/
├── shared/           # reglas del clasificador, tipos/contratos JSON
├── docs/
│   ├── PRODUCTO.md   # ÚNICA especificación vigente
│   └── (archivo/ retirado el 2026-12-02: queda en git)
├── docker-compose.yml  # app + proxy HTTPS (Caddy)
└── .github/
```
Limpieza inmediata: borrar `nexus_deploy_v1.tar.gz`, `__pycache__/`, `android/build/`, mover `archive/` y los PDFs a `docs/archivo/` (o fuera del repo).

---

## 6. Seguridad y privacidad
- OAuth para Google (elimina la contraseña de Gmail en texto plano).
- Secretos (VAPID, claves de IA) cifrados en reposo con una clave de `.env`.
- **HTTPS por defecto** con Caddy en el compose (necesario para voz y push en el móvil).
- Backup automático diario de la base de datos (un archivo SQLite es trivial de copiar).
- Jarvis: enviar al LLM solo el contexto necesario; el Baúl nunca sale del dispositivo.
- Rotar `GEMINI_API_KEY` si el `.env` se compartió.

---

## 7. Hoja de ruta y estado

**Actualizado: 2026-12-02.** Se desarrolla en la rama `development` y, cuando está probado, se fusiona a `main`.

Leyenda: ✅ hecho y probado con tests · 🟡 hecho, falta una comprobación que no se puede hacer en el equipo de desarrollo · ⏳ pendiente · 🔒 bloqueado por algo externo.

### 7.1 Fases de la propuesta original

| Fase | Estado | Qué hay | Qué falta |
|---|---|---|---|
| **0. Limpieza** | ✅ | Repo ordenado, especificación única ([PRODUCTO.md](PRODUCTO.md)), modelo de IA configurable | — |
| **1. Simplificar UX** | ✅ | 3 secciones, 4 colores + Luego, tarjeta «Ahora», energía, «No sé por dónde empezar» | — (recordatorios por lugar descartados el 2026-12-01: gastan batería y piden ubicación) |
| **2. Jarvis v1** | ✅ | Herramientas, memoria, resumen del día, voz de entrada y salida. Con Claude (`ANTHROPIC_API_KEY`) o Gemini (`GEMINI_API_KEY`, desde el 2026-12-02); avisos de transición en la Fase 45 | Probar las herramientas desde la app con una IA real (por la API, el 2026-12-02, con Gemini: OK) |
| **3. Backend único** | ✅ | Python + SQLite, mismos contratos; HTTPS con Caddy (perfil `https`) | — (`backend/` Spring retirado el 2026-11-27) |
| **4. Frontend modular** | 🟡 | Acciones `data-on-*`, plantillas que escapan, ESLint y comprobación de tipos | Módulos ES con un bundle, componentes, store central y E2E con Playwright. A propósito: solo se puede validar en un navegador, con CI |
| **5. Integraciones** | 🔒 | Nada todavía | Google Calendar y Gmail con OAuth (hace falta tu *Client ID* de Google Cloud); Whisper en servidor para voz en iOS/Firefox |
| **6. Móvil nativo** | 🟡 | Cuatro widgets Android: lista de pendientes, añadir pendiente, soltar y **Ahora** (2026-12-02) | Compilar el APK con el widget «Ahora» y probarlo todo en un teléfono. Capacitor descartado el 2026-12-01: ya hay app Android |

### 7.2 Fases añadidas (7 a 16)

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **Listas tipo Keep** | ✅ | Listas con casillas y notas, color, fijar, archivar; mezcla entre dispositivos pendiente a pendiente | `js/notas-core.js`, `js/app/views/notas.js`, `server/store.py` |
| **7. Copias de seguridad** | ✅ | Copia diaria de la base en caliente, con comprobación de integridad y rotación | `server/backup.py` |
| **8. Secretos cifrados** | ✅ | Con `NEXUS_SECRET_KEY`, la clave VAPID y la contraseña de Gmail se guardan cifradas | `server/secretbox.py` |
| **9. Errores del navegador** | ✅ | Los fallos de JavaScript llegan al servidor (mensaje, archivo, línea y vista; nunca contenido) | `js/errores.js`, `server/clientlog.py` |
| **10. Jarvis y las listas** | ✅ | Jarvis añade, consulta y marca en las listas | `js/app/features/jarvis.js`, `jarvis.py` |
| **11. Acompañamiento** | 🟡 | Pregunta cada 10, 15 o 25 min si sigues con ello; aviso a los 90 min seguidos | `js/foco-core.js`, `js/app/features/acompanamiento.js` |
| **12. Estimaciones aprendidas** | 🟡 | Compara lo estimado con el foco real y muestra «sueles tardar» | los mismos |
| **13. Cierre del día** | 🟡 | Tres preguntas en un minuto; «lo primero mañana» abre el resumen de la mañana | los mismos |
| **14. Revisión semanal** | 🟡 | Lo hecho, pensamientos sin ordenar, proyectos quietos y foco de la semana | los mismos |
| **15. Android: Soltar y HTTPS local** | 🟡 | Widget «Soltar»; la app acepta certificados instalados por el usuario | `android/app/src/main/java/com/nexus/orb/notas/` |
| **16. Despliegue** | 🟡 | `deploy.sh` genera la clave de cifrado y conoce el perfil HTTPS; script para restaurar una copia | `deploy.sh`, `scripts/restaurar-copia.sh` |

Qué significa 🟡 en cada caso:
- **11 a 14**: la lógica y la interfaz pasan sus tests sin navegador; falta verlas en uno real.
- **15**: compila desde el 2026-11-30 (Docker, AGP 9.5.3); falta probarla en un teléfono.
- **16**: el script de restauración se ejecutó con éxito en Docker el 2026-11-29; falta probar HTTPS con un dominio.

### 7.3 Fases 17 a 26: energía y módulos

Siguen la hoja de ruta de [ECOSISTEMA_HIVEBRAIN.md](ECOSISTEMA_HIVEBRAIN.md) (una sola app con módulos que se encienden). Todas tienen tests de su lógica y de su interfaz sobre un DOM simulado; **ninguna se ha visto todavía en un navegador real**, por eso van en 🟡.

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **17. Medidor de energía** | 🟡 | La energía del día da una capacidad (3, 6 o 9 puntos); lo de hoy la gasta. Al pasarse: ámbar y «¿mover algo a mañana?». Se guarda por día y se sincroniza | `js/energia-core.js`, `js/app/features/energia.js` |
| **18. ¿Qué cabe ahora?** | 🟡 | «Ahora» propone primero lo que cabe en la energía que queda y avisa si la propuesta es grande | los mismos |
| **19. Incubadora** | 🟡 | Lo que lleva 14 días sin tocarse pasa a «Más tarde», con Deshacer; la revisión semanal gana un paso para decidir | `js/foco-core.js`, `js/app/features/energia.js` |
| **20. Pasos en Jarvis** | 🟡 | Herramientas `partir_en_pasos` y `marcar_paso` | `js/app/features/jarvis.js`, `jarvis.py` |
| **21. Registro de módulos** | 🟡 | `ModulosCore.registrar`, interruptores en Ajustes, fichas en Repasar y sincronización con el servidor (tabla `modulos`) | `js/modulos-core.js`, `js/app/features/modulos.js`, `server/store.py` |
| **22. Hábitos** | 🟡 | Racha flexible, días de la semana, sugerencia en Ahora | `js/app/modulos/habitos.js` |
| **23. Personas** | 🟡 | Cumpleaños y «hace N días que no hablas con…» | `js/app/modulos/personas.js` |
| **24. Finanzas rápidas** | 🟡 | «café 65» en dos toques, también desde Soltar; totales por semana, mes y categoría | `js/app/modulos/finanzas.js` |
| **25. Limpieza** | 🟡 | Fuera «Masticar»; una sola energía (adiós «Batería mental»); «Esta semana: N avances» en vez de 28 puntos; etiqueta duplicada arreglada | `js/app/views/ahora-hoy.js`, `js/app.js` |
| **26. Jarvis y los módulos** | 🟡 | `marcar_habito`, `apuntar_gasto`, `registrar_contacto`; línea de cada módulo en el resumen de la mañana | `js/app/features/jarvis.js`, `jarvis.py` |

Además hay un test nuevo (`tests/js/carga.test.mjs`) que carga todos los scripts de `index.html` en orden: caza un método repetido o un script sin registrar en el service worker, que antes solo se veían al abrir la app.

### 7.3b Fases 27 a 36: completar lo que quedó fuera

Con tests sobre un DOM simulado; probadas en Docker el 2026-11-29; **sin ver en un navegador real** ([GUIA_PRUEBAS.md](GUIA_PRUEBAS.md)), por eso van en 🟡.

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **27. Editar hábitos** | 🟡 | ✏️ en cada hábito; no pierde lo marcado | `js/app/modulos/habitos.js` |
| **28. Editar personas** | 🟡 | ✏️ en cada persona; conserva contacto y notas | `js/app/modulos/personas.js` |
| **29. Medicación** | 🟡 | Hora por hábito; la medicación avisa dos veces (a su hora y a los 30 min) si no se confirma. El servidor no envía lo ya confirmado. Se programan 7 días: hay que abrir la app al menos una vez por semana. No sustituye una alarma médica | `habitos.js`, `server/push.py` |
| **30. Notas por persona** | 🟡 | Notas con fecha, mezcladas una a una entre dispositivos; Jarvis: `anotar_persona` | `personas.js`, `jarvis.py` |
| **31. Un solo nombre** | 🟡 | Hive Brain en web, PWA, avisos y Android. El asistente se llama **Nexus** (decidido el 2026-11-30; en el código y en `.env` sigue el nombre interno `jarvis`); en escritorio se mantiene `productName` para no mover la carpeta de datos | varios |
| **32. Orbe con menos botones** | 🟡 | Nexus IA a la vista; Gadget, Pulso y Limpiar en ⋯; Ruido solo en Ahora | `js/app/views/soltar.js` |
| **33. Radar en Proyectos** | 🟡 | Una ficha con «Hoy» y «Todos» | `js/app/views/repasar.js` |
| **34. Pensamiento a paso** | 🟡 | Desde ⋯, a un paso de una tarea; con Deshacer | `js/app/features/pasos.js` |
| **35. Orbe según la carga** | 🟡 | Más pensamientos sin repasar, humo más denso | `js/orb-shader-engine.js`, `js/app/features/orbe.js` |
| **36. Ahorro de batería** | 🟡 | Automático, siempre o nunca; 20 fps y menos resolución | los mismos |

### 7.3c Fase 37 y lo tomado de otras apps TDAH

Fuente: comparación aportada por el usuario (DoubleDone, Ilseon, DailyWave, Momentum, Kept); no se ha verificado contra esos proyectos.

| Idea | Origen | Decisión |
|---|---|---|
| Energía: medidor, ámbar nunca rojo, guardado por día y sincronizado, «¿qué cabe ahora?» | DoubleDone | Ya estaba (Fases 17 y 18) |
| Energía: «No sé» con dos preguntas, barra animada, gana el último dispositivo | DoubleDone | 🟡 **Fase 37**, hecha sin ver en navegador |
| Capacidad 5/9/14 contando tareas | DoubleDone | No: ya se usan 3/6/9 puntos con tamaño y micro-pasos, que es más preciso |
| React, Spring/JPA, Postgres y `/api/energy` | Código aportado | No: la app es JS sin framework con SQLite, y la colección `energy` ya cubre lo mismo |
| Colores, fijar y casillas | Kept | Ya estaba en Listas |
| Etiquetas en las listas | Kept | 🟡 **Fase 39**: hasta 5 por lista, filtro y búsqueda |
| Filtro por contexto (trabajo, casa…) en Ahora | Ilseon | 🟡 **Fase 38**: contexto por proyecto (trabajo, estudio, casa, personal); la elección dura un día y es de cada dispositivo |
| Una sola tarea y captura rápida | Ilseon, DailyWave | Ya estaba (Ahora, Soltar) |
| Volcar varias cosas de golpe y separarlas | DailyWave | 🟡 **Fase 40**: volcar, revisar cómo se separa, guardar y elegir un solo paso |
| Máximo 3 acciones por pantalla | Momentum | 🟡 **Fase 41**: tres botones principales en Ahora y Soltar; lo demás, plegado |
| XP, recompensas y mascota | ADHD Focus, Baajit | No: añade ruido |
| API MCP propia | DoubleDone | 🟡 **Fase 52** |

Fases 37 a 41 probadas en Docker el 2026-11-30; sin ver en un navegador. **Fase 42 (🟡, 2026-11-30):** una sola ventana de Nexus. El antiguo modal de voz desaparece; «Capturar» dentro de un proyecto abre el chat y apunta ahí.

No reutilizar código de Kept (figura como AGPL-3.0) ni de DoubleDone (sin licencia clara): solo ideas.

Las herramientas de Nexus (Jarvis en el código) añadidas desde la Fase 20 no se han probado contra la API de Claude. Con Gemini, el 2026-12-02 se probó por la API un ciclo completo (petición, `anadir_a_lista`, resultado y respuesta), no desde la app.

**Nexus con Gemini (2026-12-02).** `jarvis.py` traduce los bloques que guarda el navegador al formato de Gemini y vuelta, así que el bucle del navegador no cambia. Prioridad automática: Claude si hay credencial, si no Gemini, si no local. Modelos de `NEXUS_AI_MODELS` en orden y `gemini-flash-lite-latest` como último recurso: en la prueba real los modelos grandes daban 503 por demanda y el «lite» respondió. Lo que se dice a Nexus y el contexto que la app adjunta (proyectos, listas, agenda) se envían a Google.

**Widget «Ahora» (2026-12-02).** La web calcula la propuesta con la misma función que la pantalla (`propuestaAhora`) y la entrega al widget con `NexusNative.publishAhora` solo cuando cambia. El widget muestra proyecto, tarea, minutos y energía; tocarlo abre Ahora. Si la propuesta tiene más de 6 horas, lo dice en vez de darla por actual. Sin compilar todavía: falta memoria libre en el equipo.

### 7.3d Fases 43 a 52 (2026-12-01)

Con tests automáticos; **sin ver en un navegador real**, por eso van en 🟡.

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **43. Agenda** | 🟡 | Módulo opcional: eventos a mano o importando un `.ics` (90 días, repeticiones habituales). No necesita Google; hay que reimportar para actualizar | `js/app/modulos/agenda.js` |
| **44. Huecos** | 🟡 | «Ahora» dice cuánto queda hasta el próximo evento y ajusta el temporizador | el mismo |
| **45. Avisos de transición** | 🟡 | 15 y 5 minutos antes; se programan 7 días: hay que abrir la app al menos una vez por semana | el mismo, `server/push.py` |
| **46. Buscador** | 🟡 | Busca en todo menos el Baúl; en Repasar y con Ctrl+Mayús+K | `js/app/features/buscar.js` |
| **47. Exportar** | 🟡 | Proyectos y listas en Markdown; gastos en CSV | el mismo |
| **48. Estado de la app** | 🟡 | Comprueba servidor, HTTPS, avisos, micrófono, cifrado e IA | `js/app/features/bienestar.js`, `/api/diagnostico` |
| **49. Lectura cómoda** | 🟡 | Tamaño de letra y sin animaciones, por dispositivo (no afecta al orbe) | `js/app/features/bienestar.js` |
| **50. Hoy no puedo** | 🟡 | Energía baja y lo de hoy a mañana, con Deshacer | el mismo |
| **51. Nexus y la agenda** | 🟡 | `apuntar_evento`, `ver_agenda`, `buscar`; sin probar con la API real | `js/app/features/jarvis.js`, `jarvis.py` |
| **52. MCP** | 🟡 | Claude u otro cliente lee y apunta ([GUIA_MCP.md](GUIA_MCP.md)) | `scripts/mcp_hivebrain.py` |

### 7.3e Fases 53 a 62 (2026-12-02)

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **53. Terminar por voz** | 🟡 | Nexus: `completar_tarea` pasa una tarea a Victorias | `js/app/features/jarvis.js`, `jarvis.py` |
| **54. ¿Qué tengo en Soltar?** | 🟡 | `ver_pensamientos`, lo urgente primero; el Baúl no sale | los mismos |
| **55. ¿Qué hábitos me faltan?** | 🟡 | `ver_habitos`: lo que falta hoy, rachas y días de la semana | los mismos |
| **56. ¿Con quién hablo?** | 🟡 | `ver_personas`: cumpleaños cercanos y contactos atrasados | los mismos |
| **57. ¿Cuánto llevo?** | 🟡 | `ver_gastos`: semana, mes y categorías, sin juicios | los mismos |
| **58. Mes frente al anterior** | 🟡 | Una línea en Finanzas y en `ver_gastos` | `js/app/modulos/finanzas.js` |
| **59. Agenda a más días** | 🟡 | `ver_agenda` acepta de 1 a 30 días | `js/app/features/jarvis.js` |
| **60. Copia completa** | 🟡 | Exportar todo en `.json` desde el buscador | `js/app/features/buscar.js` |
| **61. APK 1.1.0** | 🟡 | `versionCode` 2: se instala encima de la 1.0.0 sin desinstalar | `android/app/build.gradle.kts` |
| **62. Nexus sabe consultar** | 🟡 | Las instrucciones le dicen cuándo usar las herramientas nuevas | `jarvis.py` |

### 7.3f Fases 63 a 72 (2026-12-02)

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **63. Mover tareas** | 🟡 | Nexus: `mover_tarea` a En foco, Próximo, En espera o Buzón | `js/app/features/jarvis.js`, `jarvis.py` |
| **64. Resolver pensamientos** | 🟡 | `resolver_pensamiento` da por resuelto algo de Soltar | los mismos |
| **65. Energía por voz** | 🟡 | `poner_energia` guarda la energía de hoy | los mismos |
| **66. Crear hábitos** | 🟡 | `crear_habito`, con hora de aviso opcional; no duplica | los mismos |
| **67. Añadir personas** | 🟡 | `anadir_persona`, cada 7/14/30/90 días; no duplica | los mismos |
| **68. Corregir un gasto** | 🟡 | `quitar_ultimo_gasto` | los mismos |
| **69. Media diaria** | 🟡 | Gasto medio por día del mes, en Finanzas y en `ver_gastos` | `js/app/modulos/finanzas.js` |
| **70. Mejor racha** | 🟡 | La racha más larga de cada hábito, en `ver_habitos` | `js/app/modulos/habitos.js` |
| **71. Hábitos en CSV** | 🟡 | Exportar los días hechos desde el buscador | `js/app/features/buscar.js` |
| **72. Instrucciones** | 🟡 | Nexus sabe cuándo usar cada herramienta nueva | `jarvis.py` |

### 7.3g Fases 73 a 82 (2026-12-03)

| Fase | Estado | Qué hace | Dónde |
|---|---|---|---|
| **73. Renombrar tareas** | 🟡 | Nexus: `renombrar_tarea`, también en el servidor | `js/app/features/jarvis.js`, `js/app/features/pasos.js`, `jarvis.py` |
| **74. Fechas por voz** | 🟡 | `fecha_tarea` pone o cambia la fecha límite | los mismos |
| **75. Victorias** | 🟡 | `ver_victorias`: lo ya logrado, lo último primero | `jarvis.js`, `jarvis.py` |
| **76. Listas nuevas** | 🟡 | `crear_lista` vacía; no duplica | los mismos |
| **77. Quitar de una lista** | 🟡 | `quitar_de_lista` borra (no marca) un elemento | los mismos |
| **78. Quitar eventos** | 🟡 | `quitar_evento` de la agenda (próximos 90 días) | los mismos |
| **79. Energía de la semana** | 🟡 | `ver_energia`: los últimos 7 días | los mismos |
| **80. Gastos más altos** | 🟡 | Los tres mayores del mes en `ver_gastos` | `js/app/modulos/finanzas.js` |
| **81. Próximos cumpleaños** | 🟡 | Los de los próximos 60 días en `ver_personas` | `js/app/modulos/personas.js` |
| **82. Instrucciones** | 🟡 | Nexus sabe cuándo usar cada herramienta nueva | `jarvis.py` |

### 7.3h Fases 83 a 92 (2026-12-03)

| Fase | Estado | Qué hace |
|---|---|---|
| **83. Para hoy** | 🟡 | Nexus: `ver_para_hoy`, tareas de hoy y vencidas |
| **84. Aplazar sin culpa** | 🟡 | `aplazar_tarea` N días (desde hoy si ya venció) |
| **85. Proyectos** | 🟡 | `ver_proyectos`: estado, pendientes y días quieto |
| **86. ¿Qué hago ahora?** | 🟡 | `que_hago_ahora`: la propuesta de Ahora y su primer paso |
| **87. Tiempo libre** | 🟡 | `tiempo_libre` hasta el próximo evento |
| **88. Vaciar hechos** | 🟡 | `vaciar_hechos` limpia lo marcado de una lista |
| **89. Renombrar listas** | 🟡 | `renombrar_lista` |
| **90. Quitar hábitos** | 🟡 | `quitar_habito`, confirmando antes |
| **91. Quitar personas** | 🟡 | `quitar_persona`, confirmando antes |
| **92. Instrucciones** | 🟡 | Nexus sabe cuándo usar cada herramienta nueva |

Todas en `js/app/features/jarvis.js` y `jarvis.py`.

### 7.3i Fases 93 a 102 (2026-12-03)

| Fase | Estado | Qué hace |
|---|---|---|
| **93. Deshacer una victoria** | 🟡 | Nexus: `deshacer_tarea` la devuelve a Próximo paso |
| **94. Lista entera hecha** | 🟡 | `marcar_todo_lista` |
| **95. Última vez** | 🟡 | `ultima_vez_persona`: días sin hablar con alguien |
| **96. Un hábito de cerca** | 🟡 | `ver_habito`: los últimos 14 días |
| **97. Gastos de algo** | 🟡 | `gastos_de` una categoría o concepto este mes |
| **98. Pausar el foco** | 🟡 | `pausar_foco` |
| **99. Mi semana** | 🟡 | `ver_semana`: foco, tareas cerradas, tachados y días cerrados |
| **100. Etiquetar listas** | 🟡 | `etiquetar_lista` (hasta 5) |
| **101. Listas por etiqueta** | 🟡 | `listas_con_etiqueta` |
| **102. Instrucciones** | 🟡 | Nexus sabe cuándo usar cada herramienta nueva |

Todas en `js/app/features/jarvis.js` y `jarvis.py`.

### 7.3j Fases 103 a 112 (2026-12-03)

| Fase | Estado | Qué hace |
|---|---|---|
| **103. Archivar listas** | 🟡 | Nexus: `archivar_lista` (y recuperar) |
| **104. Fijar listas** | 🟡 | `fijar_lista` |
| **105. Plan de hoy** | 🟡 | `ver_plan_de_hoy`: lo dicho al cerrar el día y el foco de la semana |
| **106. Reanudar el foco** | 🟡 | `reanudar_foco` |
| **107. Reiniciar el foco** | 🟡 | `reiniciar_foco` (guarda lo de 5 min o más) |
| **108. Cumpleaños por voz** | 🟡 | `cumple_persona` (MM-DD) |
| **109. Cada cuánto** | 🟡 | `cada_cuanto_persona`: 7, 14, 30, 90 o sin recordatorio |
| **110. Hora del hábito** | 🟡 | `hora_habito`; la medicación no se queda sin hora |
| **111. Días del hábito** | 🟡 | `dias_habito` |
| **112. Instrucciones** | 🟡 | Nexus sabe cuándo usar cada herramienta nueva |

Todas en `js/app/features/jarvis.js` y `jarvis.py`. Con esto Nexus ya hace por voz casi todo lo que se hace con botones.

### 7.4 Lo que falta, por orden recomendado

Las fases 0 a 42 están en `main` y las 43 a 52 en `development`, salvo la 5, que no ha empezado, y partes de la 4 y la 6. Android compila y tiene clave de firma fija (PR #29, 2026-11-30). No hay PRs abiertos. Última prueba: 113 tests JS, 61 Python y Docker 22/22 y 12/12, antes del PR #29, que solo toca Android. No conviene añadir fases antes del paso 5.

| # | Qué | Quién |
|---|---|---|
| 1 | Completar `.env`: `NEXUS_ADMIN_USER`, `NEXUS_ADMIN_PASSWORD`, `NEXUS_SECRET_KEY` ([GUIA_PENDIENTES.md](GUIA_PENDIENTES.md), 1) | Usuario |
| 2 | Copia de seguridad de la clave de firma de Android, que está fuera del repositorio | Usuario |
| 3 | Probar en el ordenador: bloques A, B, B2 y C de [GUIA_PRUEBAS.md](GUIA_PRUEBAS.md) | Usuario |
| 4 | Instalar el APK: inicio de sesión, notas y widgets ([GUIA_PENDIENTES.md](GUIA_PENDIENTES.md), 2.5) | Usuario |
| 5 | Corregir lo que salga en 3 y 4 | Desarrollo |
| 6 | Dominio y HTTPS: sin él, la web en el móvil no permite push ni micrófono | Usuario y desarrollo |
| 7 | Probar el resto en el teléfono (bloque D) | Usuario |
| 8 | Credenciales de Google ([GUIA_GOOGLE.md](GUIA_GOOGLE.md)) | Usuario |
| 9 | Fase 5: Calendar automático (la 43 ya importa `.ics`); Gmail después | Desarrollo, tras el 8 |
| 10 | Nexus con IA: `ANTHROPIC_API_KEY` y prueba real (opcional) | Usuario |
| 11 | Más adelante: terminar la 4 y la 6, Whisper (Capacitor y recordatorios por lugar, descartados) | Desarrollo |

Ramas: `development` (trabajo), `movil` (Android) y `main` (probado). Se prueba en local, sin CI: tras varios cambios se levanta Docker, se pasan los tests y, si salen bien, se sube el PR; después se borra el Docker de pruebas.

Decisión abierta: el dominio para HTTPS.

---

## 8. Decisiones que necesito de ti
1. **Backend**: ¿unificar en Python (recomendado) o mantener Java?
2. **Proveedor de IA** de Jarvis: Claude, Gemini, local (Ollama) o intercambiable.
3. **Framework de frontend**: Svelte (recomendado), Preact, o seguir vanilla con módulos.
4. ¿Estás de acuerdo con reducir a 3 secciones y 4 colores, o hay alguna pantalla actual que uses mucho y quieras conservar tal cual?
5. ¿Por dónde empezamos? Sugerencia: **Fase 0 + Fase 1** (impacto inmediato, poco riesgo).
