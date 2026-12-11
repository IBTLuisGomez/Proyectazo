// Widget «Ahora» de Android: la web le pasa la misma propuesta que pinta la pantalla Ahora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const methods = {};
const enviados = [];
Object.assign(globalThis, require('../../js/app/ui/html.js'), {
  defineAppMethods: m => Object.assign(methods, m),
  window: {},
  localStorage: { getItem: () => null, setItem: () => {} }
});
require('../../js/app/views/ahora-hoy.js');

const app = Object.assign(Object.create(methods), {
  state: { projects: [] },
  proyectosDeAhora: p => p,
  ordenarPorEnergia: t => t,
  energiaGuardadaHoy: () => 'baja'
});

test('sin puente nativo (navegador) no hace nada', () => {
  assert.doesNotThrow(() => app.publicarAhoraEnWidget());
});

test('sin proyectos: propuesta vacía y el widget lo sabe', () => {
  globalThis.window.NexusNative = { publishAhora: j => enviados.push(JSON.parse(j)) };
  assert.equal(app.propuestaAhora(), null);
  app.publicarAhoraEnWidget();
  assert.deepEqual(enviados.pop(), { title: '', project: '', emoji: '🎯', energy: 'baja', minutes: 0 });
});

test('con energía baja va primero lo pequeño; el Baúl no cuenta; no repite envíos iguales', () => {
  app.state.projects = [
    { id: 'b', name: 'Guardado', inBaul: true, status: 'en_ejecucion', tasks: [{ id: 'x', title: 'No', column: 'enfoco', effort: 'XS' }] },
    { id: 'p', name: 'Casa', emoji: '🏠', status: 'activo', tasks: [
      { id: 'g', title: 'Ordenar trastero', column: 'enfoco', effort: 'L' },
      { id: 'c', title: 'Tirar la basura', column: 'enfoco', effort: 'XS' },
      { id: 'h', title: 'Hecha', column: 'hecho', effort: 'XS' }] }];
  const p = app.propuestaAhora();
  assert.equal(p.project.id, 'p');
  assert.equal(p.task.title, 'Tirar la basura');
  app.publicarAhoraEnWidget();
  app.publicarAhoraEnWidget();
  assert.equal(enviados.length, 1);
  assert.deepEqual(enviados[0], { title: 'Tirar la basura', project: 'Casa', emoji: '🏠', energy: 'baja', minutes: 5, taskId: 'c', projectId: 'p' });
});

test('un fallo del puente no rompe la pantalla', () => {
  app._ahoraWidget = null;
  globalThis.window.NexusNative = { publishAhora: () => { throw new Error('puente'); } };
  const warn = console.warn;
  console.warn = () => {};
  try {
    assert.doesNotThrow(() => app.publicarAhoraEnWidget());
  } finally {
    console.warn = warn;
  }
});
