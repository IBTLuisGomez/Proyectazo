# Hive Brain — especificación vigente del producto

Este es el **único** documento que describe qué es la app y cómo debe comportarse. Las especificaciones anteriores (PDFs de Claude/GPT/DeepSeek, la descripción de los 9 colores, la v1.1) se retiraron el 2026-12-02; siguen en el historial de git (`git log -- docs/archivo`). La hoja de ruta está en [PROPUESTA_MEJORA.md](PROPUESTA_MEJORA.md).

## Para quién y para qué
Una persona con TDAH que lleva varios proyectos a la vez. La app debe **quitar decisiones**, no añadirlas: capturar sin pensar, decir qué hacer ahora y recordar por ella. A medio plazo funciona como un asistente personal (Nexus) que conversa, recuerda y avisa por iniciativa propia.

## Principios
1. **Una pantalla, una decisión.** Nunca listas largas como primera vista.
2. **Sin culpa.** Nada de contadores rojos acumulados; posponer e hibernar son acciones normales.
3. **Todo se puede deshacer.**
4. **Local primero.** Funciona sin red; la IA en la nube es opcional y está apagada por defecto. El Baúl se cifra en el dispositivo con una frase y solo viaja cifrado: ni el servidor puede leerlo.
5. **Capturar en 1 segundo** desde cualquier sitio: orbe (mantener para hablar), Ctrl+Shift+Espacio, compartir en Android.

## Las 3 secciones
| Sección | Pregunta que responde | Contenido |
|---|---|---|
| **Soltar** | "Tengo algo en la cabeza" | Orbe, captura por voz/texto, pensamientos recientes y repaso rápido |
| **Ahora** | "¿Qué hago ya?" | Una tarjeta con la siguiente acción, tiempo estimado, *Empezar*; "No sé por dónde empezar"; energía del día; "Para hoy" plegado |
| **Repasar** | "¿Cómo voy?" | Fichas: Tareas · Listas · Proyectos · Lienzo · Historial · Radar · Baúl · Ajustes, más una por cada módulo encendido |

## Las categorías (4 + Luego)
Las asigna el clasificador (local) o Nexus; el usuario solo corrige.

| Categoría | Significado | Categorías antiguas que agrupa | Etiqueta automática |
|---|---|---|---|
| 🔴 **Urgente** | Tiene fecha o consecuencia | humo_rojo | — |
| 🔵 **Proyecto** | Trabajo de un proyecto o foco profundo | humo_azul | — |
| 🟢 **Vida** | Rutina, salud, personas, dinero | humo_verde, humo_purpura, humo_naranja | salud · personas · dinero |
| 🟡 **Idea** | Aún sin acción | humo_dorado | — |
| ⚪ **Luego** | Algún día, desahogo, hibernado | humo_blanco, humo_ceniza | desahogo · algún día |
| ✨ Sin clasificar | Pendiente de repaso | humo_general | — |

Los datos se siguen guardando con las claves antiguas (`humo_*`); la agrupación se hace al mostrar (`categoriaVisible()` en `js/smoke-palette.js`). Así no hay migración ni cambios en el backend.

## Proyectos y micro-pasos
- **Proyecto**: para crearlo basta el nombre y, si se quiere, el primer paso (que se convierte en tarea). Al crearlo se puede **empezar desde una plantilla** (En blanco · Trámite · Proyecto creativo · Evento · Aprender algo) que deja tres primeros pasos en Siguiente (`js/proyectos-core.js`). Emoji, descripción (contexto para tu yo del futuro), objetivo, color, estado, energía, palabras clave y contexto van plegados en «Más detalles». Se edita con «✏️ Editar» en el tablero o en la tarjeta del proyecto. Borrar un proyecto no pregunta: se borra y ofrece **Deshacer** unos segundos (el servidor se entera después).
- **Ficha Tareas**: dos vistas. **Lista** (por defecto): En foco, Siguiente y, plegados, Esperando, Entrada y Más tarde; filtro por proyecto y búsqueda 🔍. **Tablero** de un proyecto (solo se ofrece con 2 proyectos o más de 10 tareas): columnas Entrada · Siguiente · En foco · Esperando · Hecho, y «Más tarde» al pedirlo. En el móvil se mueve con «⋯ → Mover a…». Un solo botón para ponerse: **▶ Empezar** (lleva a Ahora **con esa tarea**). «Siguiente» se ordena a mano con ↑/↓.
- **Hecha**: una sola para toda la app (lista, tablero, Editar, Ahora, Nexus, Una Cosa). Recompensa, fecha de terminado y aviso con **Deshacer**; no abre el cierre del proyecto (eso es «⏸️ Pausar»).
- **Más en cada tarea** (plegado en Editar): **enlace** (se abre con un toque), **repetir al terminarla** (cada día, semana o mes: al marcarla hecha queda preparada la siguiente con la fecha movida; las rutinas con racha son de Hábitos) y **esperando a** quién y cuándo volver a preguntar. Al pasar una tarea a Esperando, la app pregunta a quién; el día de preguntar llega un aviso y la lista lo dice arriba.
- **Límite de foco**: 3 tareas en foco **en total**, sumando todos los proyectos (lo del Baúl no cuenta). Lo aplican la app, el servidor (`server/store.py`) y la sincronización.
- **Lienzo**: pizarra para dibujar o pegar un boceto. Se guarda solo y **se sincroniza** entre dispositivos (JPEG reducido; en el propio dispositivo queda el PNG completo). «Vincular a proyecto» crea una tarea que lo recuerda.
- **Micro-pasos** (`task.steps`): una tarea grande se parte en pasos de 5–15 min **dentro de la misma tarjeta**. La tarjeta muestra el progreso y el siguiente paso; Ahora muestra «Solo esto ahora» con un botón grande. 🪄 sugiere pasos con Nexus (o una plantilla de 3 pasos sin IA). Máximo 12 pasos. Modelo en `js/pasos-core.js`.

## Listas y notas (tipo Keep)
Ficha **Listas** de Repasar. Para lo que no es de ningún proyecto: compras, recados, pendientes sueltos.

- **Lista** (casillas) o **nota** (texto); se puede pasar de una a otra. Color, fijar arriba, archivar, buscar.
- Marcar un pendiente lo baja a «completados»; en la tarjeta se queda tachado 2,5 s en su sitio (otro toque lo desmarca). Nada se pierde y todo borrado ofrece **Deshacer**.
- **Reordenar**: asa ⋮⋮ de cada pendiente en el editor (arrastrar con ratón o dedo) o Alt + ↑ ↓. El orden viaja entre dispositivos.
- **Papelera**: borrar una nota la deja 7 días en la ficha «🗑️ Papelera» (solo aparece si hay algo) y después se borra sola. Las del Baúl se borran al momento.
- **Hacer una copia** (en «Más opciones»): para listas plantilla (maleta, mudanza).
- Máximo 500 pendientes vivos por lista (lo quitado no cuenta; sus marcas se limpian a los 30 días). Si se llena, se avisa.
- Funciona sin red y se sincroniza entre dispositivos. Si dos dispositivos cambian la misma lista, se mezclan los cambios pendiente a pendiente (marcar uno en el móvil no pisa otro que se editó en el ordenador).
- **Widgets de Android** (app nativa): *Lista de pendientes* (casillas que se marcan desde la pantalla de inicio) y *Añadir pendiente* (barra de captura). Funcionan con la app cerrada; ver [GUIA_USUARIO_MOVIL.md](GUIA_USUARIO_MOVIL.md).
- No sustituye a las tareas de proyecto (ficha Tareas) ni al Pensadero: aquí no hay clasificación ni límite de foco.

Detalle técnico: el modelo y la regla de mezcla están en `js/notas-core.js`; la misma regla está en `server/store.py` (`merge_nota`) y en `android/.../notas/NotasStore.kt`. Lo borrado se guarda como marca (`deleted`) para que otro dispositivo no lo resucite.

## Energía del día
Una sola energía en toda la app (🪫 baja · 🔋 media · ⚡ alta), elegida en Ahora o en Proyectos. Se guarda una vez al día y se sincroniza.

- **Medidor.** La energía da una capacidad en puntos (baja 3 · media 6 · alta 9). Gasta lo que está En foco o tiene fecha hasta hoy: XS 0,5 · S 1 · M 2 · L 3, más 0,25 por micro-paso pendiente. Si se pasa, la barra se pone ámbar y ofrece mover algo a mañana. Nunca rojo, nunca bloquea.
- **¿Qué cabe ahora?** Ahora propone primero las tareas que caben en la energía que queda; si la propuesta es grande, lo dice.
- **Incubadora.** Una tarea del Buzón o de Próximo sin fecha que nadie toca en 14 días pasa sola a «Más tarde» (Congelador), con aviso y Deshacer. En la revisión semanal se decide: retomarla o dejarla fuera de la vista.

Detalle técnico: `js/energia-core.js` y `FocoCore.incubables` en `js/foco-core.js`; interfaz en `js/app/features/energia.js`.

## Módulos opcionales
Se encienden en **Repasar → Ajustes → 🧩 Módulos** y nacen apagados. Regla: un módulo nunca añade una pestaña principal. Aporta una ficha a Repasar, como mucho **una** sugerencia en Ahora («También hoy: …»), una línea al resumen de la mañana y herramientas a Nexus. Apagarlo conserva sus datos.

| Módulo | Qué hace |
|---|---|
| 🌱 **Hábitos** | Rutinas por días fijos o «N veces por semana». Racha flexible: un día (o semana) sin hacerlo no la rompe, dos seguidos sí. Se puede marcar ayer y anteayer tocando el mapa, y pausar un hábito sin romper la racha. Se muestra lo hecho (racha, mejor racha y últimos 28 días). Los avisos se programan hasta 28 días y, antes de acabarse, piden abrir la app; la medicación avisa de forma discreta (sin el nombre en la pantalla de bloqueo) y su nombre no va al contexto de Nexus. Un pensamiento verde de Soltar se puede convertir en hábito |
| 🫂 **Personas** | Cada cuánto quieres hablar con alguien (semana, dos semanas, mes, tres meses) y su cumpleaños. Avisa de cumpleaños a 7 días y de «hace N días que no hablas con…» |
| 💸 **Finanzas rápidas** | Gasto en dos toques («café 65», «gasté 1.200 en super», «ayer uber 120»), o tocando la categoría y escribiendo solo el importe; el importe acepta punto o coma de miles y sumas («45+20»). También desde Soltar si empieza por gasté/pagué/compré (o cobré/me pagaron, para ingresos), y desde el «💳 Gasto» de un pensamiento naranja (lo apunta o lo congela 72 h). Ingresos opcionales («cobré 15,000 sueldo» o «Ingreso») con el saldo del mes; nunca cuentan como gasto. Pagos fijos y suscripciones (renta, Netflix, seguro anual): fecha de cobro o corte, cada 1, 2, 3, 6 o 12 meses, fecha de fin opcional (prueba gratis, permanencia) y aviso push el mismo día o 1, 3 o 7 días antes (y antes de que termine). Los domiciliados se apuntan solos; los de «lo pago yo» salen en «💳 Por pagar» con «Ya lo pagué». Muestra cuánto suman al mes y al año. Tope del mes y presupuesto por categoría opcionales: barra con lo que queda y un aviso suave al 80 % y al 100 %, sin rojo. «📊 Ingresos y gastos» de los últimos 6 meses con medias y el peso de los pagos fijos. Tocar un gasto lo edita; tocar una categoría filtra el mes. Totales de la semana y del mes, ‹ › para meses anteriores y comparación a igualdad de días. En gastos altos (umbral según la moneda: 500 MXN, 30 EUR…) pregunta «¿dopamina rápida o necesidad?» en la fila durante una semana, y siempre se puede deshacer. Ajustes (moneda, tope, presupuestos, umbral y si Nexus puede ver los gastos) se sincronizan entre dispositivos |
| 🗓️ **Agenda** | Eventos a mano o importados de un `.ics` (Google, Outlook, Apple; repeticiones habituales, también «el segundo martes de cada mes»). Ahora dice cuánto queda hasta el próximo evento y ajusta el temporizador. Aviso antes de cada evento (5, 10, 15 o 30 min, y otro a los 5). Tocar un evento lo edita; lo importado que quitas o cambias se respeta al reimportar. Los eventos propios se pueden repetir (cada día, de lunes a viernes, cada semana, cada mes o «el segundo martes», cada año) y se cambia o quita solo una fecha o toda la serie. Cada día dice cuántas horas tiene ocupadas. Los botones «📅 Agendar» de Tareas, Soltar y el cierre guardan el bloque en el primer hueco libre (de lunes a viernes, 9 a 19 h por defecto, saltando los días enteros ocupados), con «Deshacer» en el aviso; si después apuntas algo encima, ofrece mover el bloque. Avisos hasta 30 días por delante. «Compartir la agenda con Nexus» se puede apagar: Nexus deja de verla pero puede seguir apuntando citas. Nexus también puede mover un evento |

Los datos se sincronizan entre dispositivos (gana la versión más reciente de cada ficha; las marcas de un hábito se mezclan día a día). Nexus recibe los nombres de hábitos y personas. Importes y conceptos de gastos solo si la persona activa «Nexus puede ver mis gastos» en Finanzas (apagado por defecto; sin permiso, Nexus puede apuntar un gasto pero no consultarlos). Nunca recibe notas.

Detalle técnico: registro y mezcla en `js/modulos-core.js` (la misma regla en `server/store.py`, tabla `modulos`); cada módulo en `js/app/modulos/` con `ModulosCore.registrar({...})`; datos en `state.modulos`.

## Foco acompañado y rutinas
Al pie de **Ahora**. Todo esto se guarda en el dispositivo y no se sincroniza.

- **Acompañamiento** («Preguntarme si sigo»: No, 10, 15 o 25 min; apagado por defecto). Con el temporizador en marcha pregunta si sigues con la tarea; «Me distraje» lo anota sin culpa. A los 90 minutos seguidos sugiere agua, estirar y comer. Con la app en segundo plano llega como notificación.
- **Estimaciones aprendidas.** Al registrar un avance se guarda el foco real frente a lo estimado por el tamaño de la tarea. Con tres tareas de un tamaño, Ahora añade «sueles tardar ~N».
- **Listo.** Con micro-pasos marca el siguiente; sin ellos pregunta «¿Terminada o solo avancé?» (el avance deja la tarea donde estaba). Siempre para el reloj y guarda los minutos de foco.
- **Bloques y descanso.** Duración 5, 15, 25 o 45 min (+5 en marcha). Al terminar un bloque se ofrece descanso de 5 min, otro bloque o apuntar dónde te quedaste. El reloj sigue aunque se cierre la app; si terminó con la app cerrada, sus minutos se guardan.
- **Cerrar el día** (un minuto): qué hiciste, qué queda abierto y qué es lo primero mañana. Lo último abre el resumen de la mañana siguiente. A partir de las 18:00 se ofrece una vez si hubo foco ese día.
- **Revisión semanal** (diez minutos, cinco pasos): lo hecho, pensamientos sin ordenar, proyectos quietos, lo que la incubadora mandó a «Más tarde» y el foco de la semana, que aparece en el resumen de cada mañana. Se ofrece una vez de viernes a domingo.

Principio: los resúmenes cuentan lo hecho, nunca lo que falta; los avisos se ofrecen una vez y no insisten.

## Historial, Radar y búsqueda
- **Historial** (Repasar): una sola línea de tiempo con las sesiones cerradas de cada proyecto, las tareas terminadas y los «Cerrar el día», agrupada en Hoy · Ayer · Últimos 7 días · por mes. Arriba, un resumen de la semana que cuenta solo lo hecho. Se filtra por texto y por proyecto, se descarga en .md y se imprime solo la lista. Lo que está en el Baúl no aparece.
- **Radar** (Proyectos → «📡 Todos»): proyectos agrupados por estado; el estado se elige directamente y se puede deshacer. Como mucho 3 en foco: si ya hay 3, la app pregunta cuál pasa a descansar. Sin rojo y sin grupos vacíos.
- **Captura universal** (Ctrl+K, el botón flotante «🔮 Soltar» y Ctrl+Shift+Espacio en escritorio): una sola caja. Una frase puede traer varias cosas («Pagué 420 de gas con débito y recordar comprar filtros mañana 10am»); antes de guardar enseña una tarjeta por cosa (💭 pensamiento, ⏰ aviso, 🗓️ Agenda, 💸 gasto, ✅ tarea de un proyecto) con «Cambiar» y ✕. Enter guarda todo y el aviso deja deshacerlo todo de una vez. Agenda y gasto solo salen con esos módulos encendidos. Una sola cosa sin nada especial va a Soltar como siempre, y debajo enseña hasta 3 cosas parecidas que ya tienes. Sustituye a la antigua «Captura rápida al Pensadero» y al Gadget del orbe. Lógica en `js/captura-universal.js`.
- **Buscar en todo** (arriba de Repasar o Ctrl+Shift+K): proyectos (también objetivo y descripción), tareas (también notas y micro-pasos), Historial, pensamientos, listas y módulos encendidos. Una tarea encontrada se abre directamente. El Baúl nunca aparece.

Detalle técnico: `HistorialCore` en `js/app/views/bitacora-radar.js`; `BuscarCore` en `js/app/features/buscar.js`.

## Funciones TDAH que se mantienen
Límite de tareas en curso, modo Zen con temporizador y ruido marrón, Checkout/cierre de sesión, reactivar o hibernar proyectos sin culpa, deconstruir metas en micro-pasos, avisos push, Baúl cifrado con frase.

## Nexus (asistente)
Se abre con el botón 🤖/🎙️ flotante, desde Ajustes o desde el aviso del resumen diario. Se habla o se escribe en lenguaje normal.

- **Qué puede hacer** (herramientas, se ejecutan en el navegador sobre tus datos): soltar un pensamiento, crear, mover, renombrar, fechar, aplazar y completar tareas, programar un aviso, crear y ordenar listas (añadir varios elementos dictados de una vez, marcar, quitar elementos, archivar, fijar), apuntar una nota de texto en Notas o añadir al final de una que ya existe, partir una tarea en micro-pasos y marcarlos, arrancar o pausar un foco, poner la energía, recordar un dato sobre ti, abrir una sección y consultar lo de hoy, la semana y las victorias. Con su módulo encendido, también hábitos, personas, gastos y agenda; las herramientas de un módulo apagado ni se le ofrecen a la IA.
- **Quitar y deshacer**: Nexus puede quitar elementos de una lista, un hábito, una persona, un evento o el último gasto, y marcar o vaciar una lista entera, pero solo si se lo pides. Tras cada turno que quita o cambia algo en bloque, o que añade a una lista o a una nota (por si el dictado entendió mal), aparece **↩️ Deshacer** en el chat; Nexus se entera de que lo deshiciste. No borra proyectos, tareas ni pensamientos.
- **Lo que sabe de ti** (🧠 en el panel): ver y olvidar cada dato que le pediste recordar.
- **Memoria y conversación**: se guardan en este dispositivo (no en el servidor) y son de la cuenta que entró: otra cuenta en el mismo equipo no las ve, y «Cerrar y borrar de este equipo» las borra. 🧹 empieza una conversación nueva; la memoria se conserva.
- **Qué recibe la IA**: el contexto (proyectos, listas, lo de hoy, nombres de hábitos y personas, tu memoria) y lo que devuelvan las herramientas que use. Los importes de gastos, solo con el permiso de Finanzas. La IA nunca recibe el Baúl.
- **Partir en pasos y Reactivar** (botones de un proyecto): con IA dicen «Nexus»; sin IA muestran una plantilla y lo indican («Plantilla sin IA»).
- **Proveedor de IA**: `NEXUS_AI_PROVIDER` en `.env` (`claude`, `gemini` o `local`). Sin clave de IA funciona en modo local: lo que digas se guarda en Soltar con el intérprete de siempre (entiende "para <proyecto>: …" y fechas). Sin IA también entiende «lista de la compra: pan, leche y huevos», «añade a la lista del viaje: …», «nota: …» y «apunta en la nota <título>: …». Con los módulos encendidos, también «apunta gasto 30 en gasolina», «cobré 500», «¿cuánto gasté esta semana / ayer / en comida este mes?» (se calcula en el dispositivo), «hice ejercicio» o «marca el hábito meditar» (solo si el nombre coincide con un hábito) y «haz una lista de viaje». Tras cada acción, el panel ofrece «Ver en Notas», «Abrir Finanzas» o «Abrir Hábitos» y Deshacer. Con IA, la pregunta de dinero se responde igual en el dispositivo si «Nexus puede ver mis gastos» está apagado.
- **Servicios externos** (Google Keep, Google Tasks): todavía no hay conexión; si se pide «Keep», Nexus lo guarda en Notas o en una lista de la app. El punto de enganche es `registrarDestinoNexus(fn)` en `js/app/features/jarvis.js`: recibe cada nota, lista o tarea que Nexus crea o amplía.
- **Resumen del día**: una vez al día, a partir de las 6:00, al abrir la app: lo que vence hoy, lo urgente, la primera tarea propuesta y un proyecto quieto. Se calcula en el dispositivo, sin IA.
- **Voz**: 🎙️ dicta y envía solo al terminar de hablar; 🔈/🔊 activa la lectura de respuestas en voz alta. Escape cierra el panel.
- **Panel vacío**: tres frases tocables según la hora («¿Qué tengo hoy?», «Apunta: …»). Sin IA, el panel sigue abierto y confirma dónde quedó lo dicho.
