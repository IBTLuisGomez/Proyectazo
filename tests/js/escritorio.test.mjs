// App de escritorio: servidor local de la web (desktop/servidor-local.js).
// Antes la ventana cargaba file://, que el backend rechazaba por CORS (Origin: null).
import test from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const raiz = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const local = require(path.join(raiz, 'desktop', 'servidor-local.js'));

test('solo sirve la web: nada del servidor, .env ni rutas con ..', () => {
  assert.ok(local.archivoParaRuta(raiz, '/'));
  assert.ok(local.archivoParaRuta(raiz, '/index.html?x=1'));
  assert.ok(local.archivoParaRuta(raiz, '/js/app.js'));
  assert.ok(local.archivoParaRuta(raiz, '/assets/tailwind.css'));
  for (const ruta of ['/server/app.py', '/.env', '/data/nexus.db', '/../etc/passwd', '/js/../server/app.py',
    '/js/%2e%2e/server/app.py', '/%2e%2e/.env', '/js\\..\\server', '/js/%00', '/desktop/main.js', '/%E0%A4%A']) {
    assert.equal(local.archivoParaRuta(raiz, ruta), null, ruta);
  }
});

test('rutas del backend, como en nginx', () => {
  assert.ok(local.esRutaBackend('/api/auth/login'));
  assert.ok(local.esRutaBackend('/nexus/api/nexus/chat'));
  assert.ok(local.esRutaBackend('/health'));
  assert.ok(!local.esRutaBackend('/apis.html'));
  assert.ok(!local.esRutaBackend('/index.html'));
});

test('dirección del servidor elegida por el usuario', () => {
  assert.equal(local.normalizarServidor('192.168.1.20:8000'), 'http://192.168.1.20:8000');
  assert.equal(local.normalizarServidor(' https://nexus.midominio.com/ '), 'https://nexus.midominio.com');
  assert.equal(local.normalizarServidor(''), null);
  assert.equal(local.normalizarServidor('ftp://x'), null);
  assert.equal(local.normalizarServidor('javascript:alert(1)'), null);
  assert.equal(local.normalizarServidor('https://usuario:clave@x.com'), null);
});

test('lee la contraseña temporal que imprime server/auth.py', () => {
  assert.deepEqual(local.leerUsuarioInicial(" Usuario inicial creado: 'admin'  contraseña temporal: Ab-c_12xyz"),
    { usuario: 'admin', clave: 'Ab-c_12xyz' });
  assert.equal(local.leerUsuarioInicial('[Nexus] Servidor único escuchando'), null);
});

test('sirve la web con CSP y reenvía /api al backend en el mismo origen', async () => {
  const vistos = [];
  const backend = http.createServer((req, res) => {
    vistos.push({ url: req.url, ip: req.headers['x-real-ip'], metodo: req.method });
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end('{"status":"UP"}');
  });
  await new Promise(r => backend.listen(0, '127.0.0.1', r));
  const { servidor, puerto } = await local.iniciar({ raiz, puerto: 0, backendPuerto: backend.address().port });
  try {
    const base = `http://127.0.0.1:${puerto}`;
    const html = await fetch(`${base}/`);
    assert.equal(html.status, 200);
    assert.match(html.headers.get('content-type'), /text\/html/);
    assert.match(html.headers.get('content-security-policy'), /script-src 'self'/);
    assert.doesNotMatch(html.headers.get('content-security-policy'), /qrserver/);

    const api = await fetch(`${base}/api/health`, { method: 'POST', headers: { 'X-Real-IP': '10.0.0.9' }, body: '{}' });
    assert.equal(api.status, 200);
    assert.deepEqual(await api.json(), { status: 'UP' });
    assert.equal(vistos[0].url, '/api/health');
    assert.equal(vistos[0].metodo, 'POST');
    assert.equal(vistos[0].ip, undefined, 'no deja pasar X-Real-IP');

    assert.equal((await fetch(`${base}/server/app.py`)).status, 404);
    assert.equal((await fetch(`${base}/index.html`, { method: 'POST' })).status, 405);
    const vacia = await fetch(`${base}${local.RUTA_VACIA}`);
    assert.equal(vacia.status, 200);
  } finally {
    servidor.close();
    backend.close();
  }
});

test('backend caído: 502 con mensaje, no se cuelga', async () => {
  const libre = http.createServer();
  await new Promise(r => libre.listen(0, '127.0.0.1', r));
  const puertoMuerto = libre.address().port;
  await new Promise(r => libre.close(r));
  const { servidor, puerto } = await local.iniciar({ raiz, puerto: 0, backendPuerto: puertoMuerto });
  try {
    const r = await fetch(`http://127.0.0.1:${puerto}/api/auth/me`);
    assert.equal(r.status, 502);
    assert.match((await r.json()).error, /no responde/);
  } finally {
    servidor.close();
  }
});
