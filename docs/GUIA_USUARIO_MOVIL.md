# 📱 Guía de Usuario — Nexus App Móvil (PWA & Android)

Bienvenido a la guía de uso de **Nexus** optimizada para dispositivos móviles (smartphones y tablets).

---

## 1. Instalación en tu Pantalla de Inicio

Nexus está construido como una **Progressive Web App (PWA)** de alto rendimiento con soporte offline integral.

### 1.1 En Android (Google Chrome / Brave / Edge)
1. Abre el navegador y visita la URL de tu servidor (ej. `http://192.168.1.20:8000`).
2. En la barra inferior de la app, pulsa el botón con destello **"📲 Instala Aquí"** o abre el menú de tres puntos de Chrome (`⋮`).
3. Selecciona **"Instalar aplicación"** o **"Agregar a la pantalla principal"**.
4. Se creará un acceso directo con el **isotipo oficial oscuro (`logo_dark.png`)** que abre la aplicación a **pantalla completa nativa** (sin barras de navegador ni URL).

### 1.2 En iPhone / iPad (Safari)
1. Abre la app en Safari.
2. Toca el botón **Compartir** (icono de cuadrado con flecha hacia arriba en la barra inferior de Safari).
3. Desplázate hacia abajo y selecciona **"Agregar a pantalla de inicio"** (Add to Home Screen).
4. Pulsa **"Agregar"**. La app se abrirá en modo standalone sin marcos de Safari.

### 1.3 App Android (APK del proyecto)
1. La primera vez la app pregunta **«¿Dónde está tu Nexus?»**. Escribe la dirección de tu servidor (por ejemplo `nexus.midominio.com` o `192.168.1.20:8000`; si no pones `http://` o `https://`, se añade `http://`).
2. Si más adelante no encuentra el servidor, el mismo cuadro te deja **Reintentar** o escribir otra dirección. Lo que apuntes en los widgets mientras tanto se guarda y se envía después.
3. El micrófono se pide la primera vez que mantienes pulsado el orbe para hablar, no al abrir la app.
4. **Compartir → Soltar en Nexus**: desde cualquier app (navegador, WhatsApp, correo…) comparte un texto o un enlace y llega al Pensadero, aunque no tengas red.
5. Las exportaciones (Markdown, `.ics`, imagen del lienzo) se guardan en **Descargas**.

> Con `http://` la conexión no va cifrada: úsalo solo en tu Wi-Fi de casa. Fuera de casa usa la dirección `https://`.

---

## 2. Gestos Táctiles en la Esfera Nexus Orb 3D

La esfera central de cristal ocupa el 88% del ancho de la pantalla móvil para brindar una experiencia inmersiva y sensorial.

### 2.1 Deslizamiento Táctil Horizontal (Swipe Left / Right)
- **Desliza tu dedo hacia la izquierda o derecha sobre la esfera** para alternar fluidamente los colores de humo neón (Rojo fuego, Azul foco, Dorado ideas, Verde hábitos, Púrpura CRM, etc.).
- Cada deslizamiento emite una vibración háptica suave confirmando el cambio de color.

### 2.2 Mantener Presionado para Grabar (Walkie-Talkie Nexus IA)
- **Mantén tu pulgar presionado sobre la esfera** durante más de 300 ms.
- Tu teléfono vibrará y la esfera activará el resplandor de grabación mientras escuchas la indicación en pantalla: *"🎙️ Nexus IA Grabando... Habla tu pensamiento o indicación"*.
- Puedes dictar directamente:
  - Un pensamiento libre: *"Idea para optimizar el cultivo celular"*.
  - Un comando hacia un proyecto: *"Mandar a CytoHelix crear sección de precios"*.
- **Al levantar el pulgar**: El audio se procesa y se almacena en el sistema con un pulso de luz y vibración de confirmación.

### 2.3 Toque Rápido (Tap)
- Un toque simple dispara una onda de choque expansiva que limpia visualmente la mente y reproduce un acorde resonante.

---

## 3. Widgets para tu Pantalla de Inicio & Dock Flotante Dual

### 3.1 Cómo crear los Widgets en tu Pantalla de Inicio (Android / iOS)
Una vez instalada la PWA, puedes colocar botones de acceso rápido como widgets independientes:
1. **Mantén presionado el icono de la app** en tu pantalla de inicio durante 1 segundo.
2. En el menú emergente verás los accesos directos:
   - 💭 **Soltar**: captura rápida, escribe o dicta y listo.
   - 🔴 **Urgente**: captura marcada como urgente.
   - 🎯 **Ahora**: la única tarea que toca ahora.
   - 📝 **Listas**: tus listas con casillas.
3. **Arrastra el acceso directo a tu pantalla de inicio**: Mantén presionado cualquiera de los accesos y arrástralo a tu pantalla para crear un **Widget / Botón de 1 toque**.

### 3.2 Widgets de listas de pendientes (app Android)
Estos son widgets de verdad (no accesos directos) y necesitan la **app Android** del proyecto (`android/`), no la PWA: Android no permite widgets a las apps instaladas desde el navegador, y en iPhone no hay app nativa.

1. Abre la app al menos una vez e inicia sesión (así el widget recibe tus listas).
2. Mantén pulsado un hueco de la pantalla de inicio → **Widgets** → **Nexus**.
3. Elige:
   - **Lista de pendientes** (redimensionable): muestra una lista con sus casillas. Toca una casilla para marcarla, **＋** para añadir, el **título** para cambiar de lista y **↗** para abrirla en la app.
   - **Añadir pendiente** (barra de una fila): abre un cuadro para apuntar; escribe, pulsa Enter y sigue con el siguiente. Va a tu primera lista (si no hay ninguna, crea «Pendientes»).
   - **Soltar un pensamiento** (barra de una fila): para sacar algo de la cabeza al momento. Llega a Soltar; si la app estaba cerrada, queda sin clasificar para el repaso.
   - **Ahora**: la única tarea que toca, según tu energía. Toca el texto para abrir Ahora, o **✓ Hecho** para cerrarla sin abrir la app (pasa a victorias). El widget celebra la victoria y, al tocarlo, te enseña la siguiente.
   - **Hábitos de hoy** (necesita el módulo Hábitos encendido): lo que toca hoy, con casilla, y la racha al lado. Toca un hábito para marcarlo (o desmarcarlo) sin abrir la app. Los hábitos discretos (como la medicación) salen como «💊 Medicación» o «🌱 Recordatorio», sin el nombre, porque la pantalla de inicio la ve cualquiera.
   - **Lo próximo** (necesita el módulo Agenda encendido): lo que tienes ahora («hasta las 17:30») o lo siguiente («en 25 min»), y cuánto te queda para lo tuyo antes de prepararte. Tócalo para abrir la Agenda.

**Mosaico de Ajustes rápidos «Soltar en Nexus»**: baja la cortina de notificaciones, toca el lápiz (editar) y arrastra **Soltar en Nexus** a tus mosaicos. Desde cualquier pantalla, un toque abre el cuadro para soltar un pensamiento. Con el móvil bloqueado, primero te pide desbloquear.

Funcionan con la app cerrada y sin cobertura: lo que marques se guarda en el teléfono y se envía cuando haya red o al abrir la app. Los cambios hechos en otros dispositivos llegan al widget cada 30 minutos aproximadamente (límite de Android) o al abrir la app.

Los widgets siguen el tema claro u oscuro del móvil y, desde Android 12, toman los colores de tu fondo de pantalla.

¿Una lista que no quieres ver en la pantalla de inicio (regalos, cosas privadas)? Ábrela → **▾ Más opciones** → **🙈 No mostrar en el widget**. Lo que está en el Baúl tampoco sale nunca.

Las listas se gestionan en la app en **Repasar → 📝 Listas**. En la PWA tienes el acceso directo **📝 Listas de pendientes** (mantén pulsado el icono).

### 3.3 Dock Flotante Dual en Pantalla `[ 🔮 Orbe | 🎙️ Nexus IA ]`
Dentro de la aplicación dispones de una cápsula flotante dual:
- **Botón `[ 🔮 Orbe ]`**: Lanza al instante el Gadget del Orbe Aislado para vaciar tu mente sin cambiar de vista.
- **Botón `[ 🎙️ Nexus IA ]`**: Inicia la escucha por voz de la inteligencia artificial.
- **Manija de arrastre (`⋮⋮`)**: Arrastra la cápsula con el pulgar para situarla a la altura y lado que prefieras; la app recuerda su posición en memoria permanentemente.

## 4. Modo Modo Tarjetas (Estilo Tinder) en Móvil

Cuando estás en el móvil y entras al menú **"📋 Kanban"**, la vista se adapta para revisión con una sola mano:
- En lugar de columnas horizontales anchas, puedes activar el **Modo Tarjetas**:
  - Te presenta las tareas de una en una con botones grandes de acción:
    - ❄️ **Congelar** (mandar al Icebox).
    - ⚡ **Poner En Foco**.
    - 🏆 **Marcar como Victoria** (dispara lluvia de confeti y dopamina sensorial).

---

## 5. El Gadget Aislado de Bolsillo

Cuando necesites desahogar tu mente mientras caminas o vas de prisa:
1. Pulsa el botón **🔮** junto a la barra de vaciado.
2. Se abrirá el **Gadget Aislado**: únicamente verás la esfera flotante en el centro de tu pantalla.
3. Mantén presionado con el pulgar, habla lo que tienes en mente y suelta: el pensamiento se guarda en menos de 2 segundos sin que veas pendientes que te distraigan.

---

## 6. Sincronización y Funcionamiento Offline

- **100% Offline-First**: Si entras en un túnel, metro o modo avión, la app continúa funcionando con normalidad guardando todo en el almacenamiento local del teléfono.
- **Sincronización Silenciosa**: En cuanto tu teléfono recupera conexión Wi-Fi con el servidor local o la nube, la píldora superior cambiará a **🟢 Conectado / En Nube** y respaldará todos tus datos automáticamente en la base de datos PostgreSQL.
