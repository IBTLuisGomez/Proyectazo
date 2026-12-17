// Ejecutar: node --test tests/js
// Dictado y lectura con el puente de la app Android (js/voz-nativa.js), con un NexusNative falso.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../js/voz-nativa.js', import.meta.url), 'utf8');

// Carga el archivo en una "ventana" falsa; devuelve la ventana y las llamadas al puente
function cargar(nativo) {
  const llamadas = [];
  const win = { location: { origin: 'https://nexus.ejemplo' } };
  if (nativo) {
    win.NexusNative = new Proxy(nativo, {
      get: (obj, k) => (typeof obj[k] === 'function' ? (...a) => { llamadas.push([k, ...a]); return obj[k](...a); } : obj[k]),
    });
  }
  new Function('window', 'globalThis', 'module', src)(win, win, undefined);
  return { win, llamadas };
}

const puente = () => ({ dictarEmpezar() {}, dictarParar() {}, dictarCancelar() {}, hablar() {}, callar() {} });

test('con el puente, SpeechRecognition y webkitSpeechRecognition usan el dictado de Android', () => {
  const { win, llamadas } = cargar(puente());
  assert.equal(win.NexusVoz.nativo, true);
  assert.equal(win.SpeechRecognition, win.NexusVoz.ReconocimientoNativo);
  assert.equal(win.webkitSpeechRecognition, win.NexusVoz.ReconocimientoNativo);

  const rec = new win.webkitSpeechRecognition();
  rec.lang = 'es-MX';
  let dicho = '';
  let fin = 0;
  rec.onresult = e => { dicho = e.results[0][0].transcript; };
  rec.onend = () => fin++;
  rec.start();
  assert.deepEqual(llamadas.at(-1), ['dictarEmpezar', 'es-MX', false]);
  win.__nexusVoz('final', 'llamar al banco');
  win.__nexusVoz('fin', '');
  win.__nexusVoz('fin', ''); // un segundo «fin» no repite onend
  assert.equal(dicho, 'llamar al banco');
  assert.equal(fin, 1);
});

test('dictado continuo (orbe): sigue escuchando tras un silencio y junta las frases', () => {
  const { win, llamadas } = cargar(puente());
  const rec = new win.SpeechRecognition();
  rec.continuous = true;
  rec.interimResults = true;
  let texto = '';
  let errores = 0;
  let fin = 0;
  rec.onresult = e => { texto = Array.from(e.results).map(r => r[0].transcript).join(''); };
  rec.onerror = () => errores++;
  rec.onend = () => fin++;
  rec.start();
  win.__nexusVoz('parcial', 'comprar');
  assert.equal(texto, 'comprar');
  win.__nexusVoz('final', 'comprar pilas');
  win.__nexusVoz('fin', '');
  assert.equal(llamadas.filter(l => l[0] === 'dictarEmpezar').length, 2, 'vuelve a escuchar');
  win.__nexusVoz('error', 'no-speech');
  win.__nexusVoz('fin', '');
  assert.equal(errores, 0, 'un silencio no es un error en continuo');
  win.__nexusVoz('final', 'para el mando');
  rec.stop();
  assert.deepEqual(llamadas.at(-1), ['dictarParar']);
  win.__nexusVoz('fin', '');
  assert.equal(texto, 'comprar pilas para el mando');
  assert.equal(fin, 1);
});

test('sin permiso de micrófono avisa con un error y termina', () => {
  const { win } = cargar(puente());
  const rec = new win.SpeechRecognition();
  const errores = [];
  let fin = 0;
  rec.onerror = e => errores.push(e.error);
  rec.onend = () => fin++;
  rec.start();
  win.__nexusVoz('error', 'not-allowed');
  win.__nexusVoz('fin', '');
  assert.deepEqual(errores, ['not-allowed']);
  assert.equal(fin, 1);
  assert.match(win.NexusVoz.mensajeError('not-allowed'), /permiso/);
});

test('un dictado nuevo cancela el anterior', () => {
  const { win, llamadas } = cargar(puente());
  const a = new win.SpeechRecognition();
  const b = new win.SpeechRecognition();
  let deA = '';
  a.onresult = e => { deA = e.results[0][0].transcript; };
  a.start();
  b.start();
  assert.ok(llamadas.some(l => l[0] === 'dictarCancelar'));
  win.__nexusVoz('final', 'para b');
  assert.equal(deA, '');
});

test('leer en voz alta usa Android si está; app antigua sin puente de voz avisa de actualizar', () => {
  const { win, llamadas } = cargar(puente());
  assert.equal(win.NexusVoz.hablar('Hola', 'es-ES'), true);
  assert.deepEqual(llamadas.at(-1), ['hablar', 'Hola', 'es-ES']);
  win.NexusVoz.callar();
  assert.deepEqual(llamadas.at(-1), ['callar']);

  const viejo = cargar({ isNativeApp: () => true }).win;
  assert.equal(viejo.NexusVoz.nativo, false);
  assert.equal(viejo.SpeechRecognition, undefined, 'no toca la API del navegador');
  assert.match(viejo.NexusVoz.mensajeError('not-allowed'), /nexus\.ejemplo\/descargas\//);

  const web = cargar(null).win;
  assert.equal(web.NexusVoz.appSinVoz, false);
  assert.equal(web.NexusVoz.hablar('Hola'), false, 'sin speechSynthesis no lee');
});
