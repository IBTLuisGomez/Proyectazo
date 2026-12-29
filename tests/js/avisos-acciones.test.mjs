// Botones de la notificación en sw.js y aviso del fin del bloque de foco (temporizador.js)
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const leer = f => readFileSync(new URL(`../../${f}`, import.meta.url), 'utf8');

function serviceWorker(respuesta) {
  const eventos = {};
  const vistos = { fetch: [], avisos: [], mensajes: [] };
  const ventana = { url: 'https://n.test/', postMessage: m => vistos.mensajes.push(m) };
  const ctx = vm.createContext({
    URL, Intl, JSON, Promise, caches: {}, console,
    fetch: async (url, o) => { vistos.fetch.push([String(url), JSON.parse(o.body)]); return respuesta(); },
    clients: { matchAll: async () => [ventana] },
    self: {
      addEventListener: (n, f) => { eventos[n] = f; }, location: { origin: 'https://n.test' },
      registration: { scope: 'https://n.test/', showNotification: async (t, o) => vistos.avisos.push([t, o]) }
    }
  });
  vm.runInContext(leer('sw.js'), ctx);
  const lanzar = async (n, e) => { let p; eventos[n]({ ...e, waitUntil: x => { p = x; } }); await p; };
  return { vistos, lanzar };
}
const data = { url: './index.html#hacer', accion: { id: 7, clave: 'k', botones: ['hecho', 'mas15', 'otro'] } };

test('el aviso push lleva solo los botones conocidos', async () => {
  const { vistos, lanzar } = serviceWorker(() => ({ ok: true }));
  await lanzar('push', { data: { json: () => ({ title: 'x', data }) } });
  await lanzar('push', { data: { json: () => ({ title: 'y', data: { url: './' } }) } });
  assert.deepEqual(JSON.parse(JSON.stringify(vistos.avisos[0][1].actions)), [{ action: 'hecho', title: '✓ Hecho' }, { action: 'mas15', title: '+15 min' }]);
  assert.equal(vistos.avisos[1][1].actions.length, 0);
});

test('«Hecho» llama al servidor sin abrir la app; si falla, el aviso vuelve', async () => {
  const notification = { title: 'x', tag: 't1', data, close() {} };
  const bien = serviceWorker(() => ({ ok: true }));
  await bien.lanzar('notificationclick', { action: 'hecho', notification });
  assert.equal(bien.vistos.fetch[0][0], 'https://n.test/api/push/accion');
  const { tz, ...cuerpo } = bien.vistos.fetch[0][1];
  assert.ok(tz);
  assert.deepEqual(cuerpo, { id: 7, clave: 'k', accion: 'hecho' });
  assert.equal(bien.vistos.mensajes[0].tipo, 'aviso-resuelto');
  assert.equal(bien.vistos.avisos.length, 0);
  const mal = serviceWorker(() => { throw new TypeError('sin red'); });
  await mal.lanzar('notificationclick', { action: 'mas15', notification });
  assert.match(mal.vistos.avisos[0][1].body, /No se pudo guardar/);
  assert.equal(mal.vistos.avisos[0][1].actions.length, 2);
});

test('fin del bloque: se programa al empezar, se mueve al cambiar y se quita al pausar', async () => {
  let metodos = {};
  const pedidos = [];
  const guardado = new Map([['nexus_push_enabled', 'true']]);
  vm.runInNewContext(leer('js/app/features/temporizador.js'), {
    defineAppMethods: m => { metodos = m; }, Date, Math, Number, JSON, Promise, String,
    localStorage: { getItem: k => guardado.get(k) ?? null, setItem: (k, v) => guardado.set(k, v) },
    fetch: async (u, o) => { pedidos.push([u, JSON.parse(o.body)]); return { ok: true }; }
  });
  const app = Object.assign(Object.create(metodos), { API_BASE: '/api', backendAvailable: true, timer: { isRunning: true, endAt: Date.now() + 60000, modo: 'foco' } });
  app.guardarTemporizador();
  app.guardarTemporizador();
  app.timer.endAt += 60000;
  app.guardarTemporizador();
  app.timer.isRunning = false;
  app.guardarTemporizador();
  await app._colaBloque;
  assert.deepEqual(pedidos.map(p => p[0]), ['/api/push/reminders', '/api/push/reminders', '/api/push/reminders/cancel']);
  assert.equal(pedidos[1][1].sendAt - pedidos[0][1].sendAt, 60000);
  assert.deepEqual(pedidos[2][1], { taskIds: ['foco:bloque'] });
});
