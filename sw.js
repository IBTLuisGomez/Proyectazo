const CACHE_NAME = 'nexus-orb-v3.53';
const ASSETS_TO_CACHE = [
  './',
  './index.html',
  './manifest.json',
  './favicon.svg',
  './assets/tailwind.css',
  './assets/contraste.css',
  './assets/tema-claro.css',
  './js/arranque.js',
  './js/errores.js',
  './js/idb-store.js',
  './js/smoke-palette.js',
  './js/clasificador-reglas.js',
  './js/captura-parser.js',
  './js/captura-universal.js',
  './js/notas-core.js',
  './js/keep-import.js',
  './js/foco-core.js',
  './js/pasos-core.js',
  './js/proyectos-core.js',
  './js/energia-core.js',
  './js/modulos-core.js',
  './js/orb-shader-engine.js',
  './js/app.js',
  './js/app/views/ahora-hoy.js',
  './js/app/views/soltar.js',
  './js/app/views/mas.js',
  './js/app/views/repasar.js',
  './js/app/views/notas.js',
  './js/app/views/hacer.js',
  './js/app/features/modos-foco.js',
  './js/app/features/ia-nexus.js',
  './js/app/features/correo-push.js',
  './js/app/views/bitacora-radar.js',
  './js/app/features/crud.js',
  './js/app/features/temporizador.js',
  './js/baul-core.js',
  './js/app/features/baul-cifrado.js',
  './js/app/features/cuentas.js',
  './js/app/ui/dialogo.js',
  './js/app/ui/modales-ajustes.js',
  './js/app/views/lienzo.js',
  './assets/vendor/qrcode-generator.js',
  './js/app/features/movil.js',
  './js/app/features/captura.js',
  './js/app/features/captura-universal.js',
  './js/app/ui/contraste.js',
  './js/app/ui/foco.js',
  './js/app/features/fechas.js',
  './js/app/features/jarvis.js',
  './js/app/features/acompanamiento.js',
  './js/app/features/pasos.js',
  './js/app/features/energia.js',
  './js/app/features/orbe.js',
  './js/app/features/contexto.js',
  './js/app/features/volcado.js',
  './js/app/features/modulos.js',
  './js/app/modulos/habitos.js',
  './js/app/modulos/personas.js',
  './js/app/modulos/finanzas.js',
  './js/app/modulos/agenda.js',
  './js/app/modulos/favoritos.js',
  './js/app/features/avisos-nativos.js',
  './js/app/features/buscar.js',
  './js/app/features/bienestar.js',
  './js/app/ui/acciones.js',
  './js/app/ui/html.js',
  './js/voz-nativa.js',
  './assets/nexus_n.jpg',
  './assets/nexus_n_banner.jpg',
  './assets/nexus_core.jpg',
  './assets/icon-192.png',
  './assets/icon-512.png',
  './assets/icon-maskable.png',
  './assets/logo_icon_sin_bk.png'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => {
      return cache.addAll(ASSETS_TO_CACHE);
    }).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys => {
      return Promise.all(
        keys.filter(key => key !== CACHE_NAME).map(key => caches.delete(key))
      );
    }).then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  // Ignore API requests and video media streaming in cache
  const url = new URL(event.request.url);
  if (url.pathname.startsWith('/api') || url.pathname.startsWith('/nexus') || url.pathname.startsWith('/descargas') || url.pathname.endsWith('.mp4')) {
    return;
  }

  // Red primero para el HTML, el código de la app y el CSS: deben ir siempre en la misma versión
  const isDocument = event.request.mode === 'navigate'
    || url.pathname.endsWith('.html')
    || url.pathname.endsWith('/')
    || url.pathname.includes('/js/')
    || url.pathname.endsWith('/tailwind.css');
  if (isDocument) {
    event.respondWith(
      fetch(event.request).then(networkResponse => {
        if (networkResponse && networkResponse.status === 200) {
          const copy = networkResponse.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(event.request, copy));
        }
        return networkResponse;
      }).catch(() => caches.match(event.request).then(cached => cached || caches.match('./index.html')))
    );
    return;
  }

  event.respondWith(
    caches.match(event.request).then(cachedResponse => {
      if (cachedResponse) {
        fetch(event.request).then(networkResponse => {
          if (networkResponse && networkResponse.status === 200) {
            caches.open(CACHE_NAME).then(cache => cache.put(event.request, networkResponse));
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request).catch(() => caches.match('./index.html'));
    })
  );
});

// Soporte de Notificaciones del Sistema (PC y Móvil)
// Al tocar un aviso se abre la vista que indica (p. ej. ./index.html#ahora), también si la app ya estaba abierta
// «Hecho» y «+15 min»: se resuelven aquí, sin abrir la app. La clave vino cifrada en el propio aviso (server/push.py)
async function resolverAviso(notificacion, boton) {
  const { id, clave } = notificacion.data.accion;
  try {
    const res = await fetch(new URL('./api/push/accion', self.registration.scope), {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, clave, accion: boton, tz: Intl.DateTimeFormat().resolvedOptions().timeZone })
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    // Con la app abierta en otra ventana, que se vea ya
    const ventanas = await clients.matchAll({ type: 'window', includeUncontrolled: true });
    ventanas.forEach(v => v.postMessage({ tipo: 'aviso-resuelto' }));
  } catch (e) {
    // No se pierde: el aviso vuelve, sin sonar, y dice qué pasó
    await self.registration.showNotification(notificacion.title, {
      body: 'No se pudo guardar. Prueba otra vez con conexión o toca para abrir Nexus.',
      icon: './assets/logo_icon_sin_bk.png', badge: './favicon.svg', tag: notificacion.tag || undefined, silent: true,
      data: notificacion.data, actions: botonesDe(notificacion.data)
    });
  }
}

const BOTONES = { hecho: '✓ Hecho', mas15: '+15 min' };
function botonesDe(data) {
  const lista = data && data.accion && Array.isArray(data.accion.botones) ? data.accion.botones : [];
  return lista.filter(b => BOTONES[b]).map(b => ({ action: b, title: BOTONES[b] }));
}

self.addEventListener('notificationclick', event => {
  event.notification.close();
  if (BOTONES[event.action] && event.notification.data && event.notification.data.accion) {
    event.waitUntil(resolverAviso(event.notification, event.action));
    return;
  }
  const targetUrl = (event.notification.data && event.notification.data.url) ? event.notification.data.url : './index.html';
  let destino = null;
  try {
    destino = new URL(targetUrl, self.registration.scope);
    if (destino.origin !== self.location.origin) destino = null;
  } catch (e) {
    destino = null;
  }
  event.waitUntil(
    clients.matchAll({ type: 'window', includeUncontrolled: true }).then(windowClients => {
      for (const client of windowClients) {
        if (client.url && 'focus' in client) {
          return client.focus().then(enfocado => {
            // Solo si el aviso pide una vista concreta: ir a ./index.html a secas recargaría la app
            if (destino && (destino.hash || destino.search) && enfocado && 'navigate' in enfocado && enfocado.url !== destino.href) {
              return enfocado.navigate(destino.href).catch(() => enfocado);
            }
            return enfocado;
          });
        }
      }
      if (clients.openWindow) {
        return clients.openWindow(destino ? destino.href : './index.html');
      }
    })
  );
});

self.addEventListener('push', event => {
  if (event.data) {
    try {
      const data = event.data.json();
      event.waitUntil(
        self.registration.showNotification(data.title || 'Nexus', {
          body: data.body || 'Recordatorio de enfoque',
          icon: './assets/logo_icon_sin_bk.png',
          badge: './favicon.svg',
          tag: data.tag || undefined, // el mismo aviso no se apila dos veces
          data: data.data || { url: './index.html' },
          actions: botonesDe(data.data)
        })
      );
    } catch (e) {
      event.waitUntil(
        self.registration.showNotification('Nexus', {
          body: event.data.text(),
          icon: './assets/logo_icon_sin_bk.png'
        })
      );
    }
  }
});
