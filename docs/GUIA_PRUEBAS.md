# Guía de pruebas manuales (fases 11 a 41)

Unos 70 minutos. Puedes parar al final de cualquier bloque. Si algo falla, anota **número, dispositivo y qué viste** (mejor con captura).

Ya comprobado en Docker el 2026-11-29, no hace falta repetirlo: arranque, login, sincronización, conservación de datos al recrear los contenedores, programación de avisos y restauración de copias.

## A. Preparar (10 min)

1. En `.env` pon `NEXUS_ADMIN_USER`, `NEXUS_ADMIN_PASSWORD` (8 caracteres o más) y `NEXUS_SECRET_KEY` (texto largo y aleatorio; guarda copia fuera del equipo).
2. Arranca: `docker compose up -d --build`, y mira con `docker compose ps` que `nexus-app` y `nexus-frontend` estén en *healthy*.
3. Abre `http://localhost:8080` (o el `PORT` de tu `.env`) e inicia sesión.
4. Si ves algo de una versión anterior, recarga con Ctrl+F5.
5. En **Repasar → Ajustes → Módulos** enciende Hábitos, Personas y Finanzas.

Para apagar sin perder datos: `docker compose down` (**sin** `-v`).

## B. Lo nuevo, en el ordenador (20 min)

| # | Haz esto | Debe pasar |
|---|---|---|
| 1 | Mira pestaña, cabecera e inicio | Todo dice «Hive Brain» |
| 2 | Crea un hábito, márcalo y edítalo con ✏️ | Cambia el nombre y sigue marcado |
| 3 | Marca «Es medicación» sin hora y guarda | Pide la hora y no lo crea |
| 4 | Pon una medicación con una hora ya pasada | Sale en Ahora, antes que otros hábitos, con «Ya la tomé» |
| 5 | Pon otra con hora futura | No sale en Ahora hasta esa hora |
| 6 | Añade una persona, dos notas y quita una | Se ven con fecha; **Deshacer** la devuelve |
| 7 | Edita a la persona con ✏️ | Conserva notas y último contacto |
| 8 | Abre Soltar | Arriba solo «Nexus IA» y ⋯; el menú ⋯ se abre entero, sin cortarse |
| 9 | Repasar → Proyectos | Botones «Hoy» y «Todos»; ya no hay ficha Radar |
| 10 | En un pensamiento: ⋯ → «Convertir en paso de…» | Se añade a la tarea; **Deshacer** lo devuelve |
| 11 | Suelta 10 pensamientos y después resuélvelos | El humo se espesa y luego se aclara |
| 12 | Ajustes → Ahorro de batería → Siempre | El orbe va a menos fotogramas y sigue viéndose bien |
| 13 | Tema claro: repite 2, 6, 8 y 9 | Todo se lee |

## B2. Fases 37 a 41, en el ordenador (10 min)

| # | Haz esto | Debe pasar |
|---|---|---|
| 29 | Ahora → Energía → «No sé» y responde | Dos preguntas, una a una; elige el nivel |
| 30 | Cambia la energía en el ordenador y luego en el móvil; sincroniza | Queda la última |
| 31 | Edita dos proyectos con contextos distintos y elige uno en Ahora | Desaparece el otro; «Todo» lo devuelve |
| 32 | Pon etiquetas a una lista, pulsa «Listo» y filtra | Se guardan al primer clic y el filtro funciona |
| 33 | Soltar → «Vuélcalas todas», escribe varias frases | Se separan, las corriges y eliges un paso |
| 34 | Ahora → «Más opciones», abre y arranca el temporizador | El panel sigue abierto y todo funciona (ruido, volumen, +5m) |
| 35 | Soltar → toca la etiqueta de color y cambia de color | El orbe cambia y nada se corta en el móvil |

## C. Lo anterior que nadie ha visto todavía (15 min)

| # | Haz esto | Debe pasar |
|---|---|---|
| 14 | Pon 3 tareas En foco y energía Baja | La barra pasa a ámbar (nunca roja) y ofrece mover algo a mañana |
| 15 | Ahora → «Preguntarme si sigo» cada 10 min, con el temporizador | Llega la pregunta |
| 16 | Cerrar el día → «lo primero mañana» | Al día siguiente sale en el resumen |
| 17 | Revisión semanal | Los pasos se leen y no se pierde lo escrito |
| 18 | Finanzas: «café 65» y luego «audífonos 900» | El segundo pregunta si fue impulso |
| 19 | Soltar: «gasté 40 en pan» | Va a Finanzas y permite devolverlo |
| 20 | Baúl | La primera vez pide crear un PIN |
| 21 | Corta la red, borra un pensamiento y reconecta | No reaparece |

## D. Teléfono (15 min)

Los avisos y el micrófono **necesitan HTTPS**: primero [GUIA_PENDIENTES.md](GUIA_PENDIENTES.md), punto 2.2.

| # | Haz esto | Debe pasar |
|---|---|---|
| 22 | Inicia sesión e instala la app | Icono y nombre «Hive Brain» |
| 23 | Ajustes → Notificaciones → Activar → Probar | Llega el aviso |
| 24 | Pon una medicación para dentro de 5 min y cierra la app | Aviso a su hora y otro a los 30 min |
| 25 | Repite, pero confírmala en el ordenador tras el primer aviso | El segundo **no** llega |
| 26 | Anota algo de la misma persona en móvil y ordenador; sincroniza | Se conservan las dos notas |
| 27 | Mantén pulsado el orbe y habla | Guarda lo dicho (Chrome en Android; iOS y Firefox no lo permiten) |
| 28 | Batería por debajo del 20 %, sin cargador | El orbe baja de fotogramas solo |

El aviso de medicación no sustituye una alarma médica. No dependas de él durante las pruebas.

## E. Opcionales

- **Android nativo:** instalar el APK y probar los widgets, [GUIA_PENDIENTES.md](GUIA_PENDIENTES.md), punto 2.5.
- **Nexus con IA:** con `ANTHROPIC_API_KEY` en `.env`, prueba «parte la tarea X en pasos», «ya hice el primero», «marca agua», «gasté 50 en café» y «anota que Ana se muda».

## Bloque E. Fases 43 a 52 (15 min)

- [ ] Ajustes → Módulos → Agenda: crea un evento para dentro de 40 min; «Ahora» muestra lo que queda.
- [ ] Exporta tu calendario como `.ics` e impórtalo dos veces: no se duplica.
- [ ] Con avisos activados, llega uno 15 y otro 5 min antes.
- [ ] Repasar → Buscar en todo: encuentra una tarea y una lista; nada del Baúl.
- [ ] Ajustes: letra grande, sin animaciones, exportar `.md` y «Comprobar que todo funciona».
- [ ] Ahora → ⋯ → «Hoy no puedo»: mueve lo marcado a mañana; «Deshacer» lo devuelve.

## Bloque F. Fases 53 a 112: Nexus y extras (25 min)

Enciende antes los módulos Agenda, Hábitos, Personas y Finanzas (Repasar → Ajustes → Módulos). Di o escribe cada frase a Nexus y comprueba que la pantalla cambia.

**Tareas**
- [ ] «¿Qué tengo en la agenda esta semana?» → lista los próximos 7 días.
- [ ] «Terminé el informe» → la tarea pasa a Victorias. «Me equivoqué, deshazlo» → vuelve a Próximo paso.
- [ ] «Pon el informe en foco» → columna En foco (máximo 3).
- [ ] «Cambia "informe" por "informe final"» y «ponle fecha el viernes a las 10».
- [ ] «Aplaza lo del banco 2 días» → fecha +2 días, sin regaño.
- [ ] «¿Qué toca hoy?», «¿Qué hago ahora?», «¿Cómo van mis proyectos?», «¿Qué he logrado?».
- [ ] «¿Cómo me fue la semana?» → minutos de foco, tareas, tachados, días cerrados.

**Foco y energía**
- [ ] «Tengo energía baja» y «¿cómo ha ido mi energía?» → 7 días.
- [ ] Empieza un foco; «pausa el foco», «sigue», «reinícialo».
- [ ] «¿Qué dejé dicho ayer?» (cierra el día antes para tener algo).

**Listas**
- [ ] «Crea la lista Viaje», «renómbrala a Viaje Oaxaca», «etiquétala con vacaciones», «¿qué listas tienen vacaciones?».
- [ ] «Quita pasaporte de Viaje Oaxaca», «marca todo como hecho», «vacía los hechos».
- [ ] «Fija la lista arriba», «archívala» y «recupérala».

**Módulos**
- [ ] Pensamientos: «¿qué pensamientos tengo?» y «resuelve el de la luz».
- [ ] Hábitos: «crea el hábito Leer a las 21:00», «solo lunes a viernes», «cambia la hora a las 22:00», «¿cómo voy con Leer?», «quítalo» (debe confirmar antes).
- [ ] Personas: «añade a Ana, cada 14 días», «su cumpleaños es el 05-20», «¿cuándo hablé con Ana?», «quítala» (confirma antes).
- [ ] Finanzas: «gasté 65 en café», «¿cuánto llevo en comida?», «quita el último gasto». La tarjeta muestra media diaria y comparación con el mes pasado.
- [ ] Agenda: «¿cuánto tiempo libre tengo?» y «quita la cita del dentista».

**Exportar**
- [ ] Repasar → Buscar en todo → «Copia completa» (JSON) y «Hábitos» (CSV) descargan archivo.
