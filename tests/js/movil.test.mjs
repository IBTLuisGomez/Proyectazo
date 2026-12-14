// Instalar y abrir en otro dispositivo (js/app/features/movil.js): QR local, sin servicios externos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const methods = {};
Object.assign(globalThis, require('../../js/app/ui/html.js'), {
  defineAppMethods: m => Object.assign(methods, m),
  qrcode: require('../../assets/vendor/qrcode-generator.js'),
  window: { location: { origin: 'https://nexus.midominio.com', pathname: '/index.html' } }
});
require('../../js/app/features/movil.js');

test('la dirección para otro dispositivo no lleva la vista ni index.html', () => {
  assert.equal(methods.direccionDeLaApp.call(methods), 'https://nexus.midominio.com/');
});

test('127.0.0.1 y localhost solo valen en este equipo', () => {
  assert.ok(methods.esDireccionLocal('http://127.0.0.1:47321/'));
  assert.ok(methods.esDireccionLocal('http://localhost:8080/'));
  assert.ok(!methods.esDireccionLocal('http://192.168.1.20:8000/'));
});

test('el QR se genera aquí (data:), no en api.qrserver.com', () => {
  const qr = methods.qrDataUrl('https://nexus.midominio.com/');
  assert.match(qr, /^data:image\/gif;base64,/);
  const codigo = fs.readFileSync(new URL('../../js/app/features/movil.js', import.meta.url), 'utf8');
  assert.doesNotMatch(codigo, /qrserver/);
  const csp = fs.readFileSync(new URL('../../nginx/seguridad.conf', import.meta.url), 'utf8');
  assert.doesNotMatch(csp, /qrserver/);
});

test('«Cambiar servidor» solo en las apps (Android o escritorio)', () => {
  assert.equal(methods.puedeCambiarServidor(), false);
  globalThis.window.NexusNative = { cambiarServidor() { this.llamado = true; } };
  assert.equal(methods.puedeCambiarServidor(), true);
  methods.cambiarServidorDispositivo();
  assert.equal(globalThis.window.NexusNative.llamado, true);
  delete globalThis.window.NexusNative;
});
