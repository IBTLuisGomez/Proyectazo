import test from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
const BaulCore = createRequire(import.meta.url)('../../js/baul-core.js');

test('Baúl: sellar y abrir con la frase; otra frase no abre', async () => {
  const sal = BaulCore.nuevaSal();
  const clave = await BaulCore.derivarClave('mi frase muy secreta', sal, 1000);
  const item = { id: 'p1', inBaul: true, name: 'Proyecto secreto', tasks: [{ id: 't1', title: 'oculto' }], _abierto: true };
  const sellado = await BaulCore.sellar(clave, BaulCore.contenido(item));
  assert.ok(sellado.startsWith('bv1:') && !sellado.includes('secreto'));
  const claro = await BaulCore.abrir(await BaulCore.derivarClave('mi frase muy secreta', sal, 1000), sellado);
  assert.equal(claro.name, 'Proyecto secreto');
  assert.equal(claro._abierto, undefined);
  await assert.rejects(BaulCore.abrir(await BaulCore.derivarClave('otra frase distinta', sal, 1000), sellado));
});

test('Baúl: el cascarón no lleva contenido', () => {
  const c = BaulCore.cascaron('projects', { id: 'p1', name: 'Secreto', objective: 'x', tasks: [{ title: 'y' }], updatedAt: 'u' }, 'bv1:zz', 'sal');
  assert.deepEqual(Object.keys(c).sort(), ['baulSal', 'baulSellado', 'id', 'inBaul', 'name', 'status', 'tasks', 'updatedAt'].sort());
  assert.equal(c.name, '🔒');
  assert.deepEqual(c.tasks, []);
  assert.equal(BaulCore.cascaron('pensadero', { id: 'a', content: 'secreto' }, 's', 'x').content, '🔒');
  assert.equal(BaulCore.cascaron('notas', { id: 'n', kind: 'lista', title: 'S', items: [{ text: 'z' }] }, 's', 'x').items.length, 0);
  assert.equal(BaulCore.validarFrase('corta') !== '', true);
  assert.equal(BaulCore.validarFrase('una frase larga'), '');
  assert.equal(BaulCore.estaSellado(c), true);
});

import { readFileSync } from 'node:fs';

function appDePrueba() {
  const methods = {};
  const almacen = new Map();
  const localStorage = { getItem: k => almacen.get(k) ?? null, setItem: (k, v) => almacen.set(k, String(v)), removeItem: k => almacen.delete(k) };
  const src = readFileSync(new URL('../../js/app/features/baul-cifrado.js', import.meta.url), 'utf8');
  new Function('defineAppMethods', 'BaulCore', 'localStorage', src)(m => Object.assign(methods, m), BaulCore, localStorage);
  const app = Object.assign(Object.create(methods), {
    state: {
      pensadero: [{ id: 'a', content: 'mi secreto', inBaul: true }, { id: 'b', content: 'público' }],
      projects: [{ id: 'p', name: 'Proyecto oculto', inBaul: true, tasks: [{ id: 't', title: 'tarea oculta' }] }],
      notas: []
    },
    borrados: [], guardados: 0, currentView: 'baul',
    saveState() { this.guardados++; }, render() {}, deleteOnServer(kind, id) { this.borrados.push([kind, id]); }
  });
  return app;
}

test('Baúl cifrado: lo guardado nunca lleva el contenido y solo la frase lo abre', async () => {
  const app = appDePrueba();
  assert.equal(app.baulTieneFrase(), false);
  assert.equal(await app.desbloquearBaul('frase larga del baul'), true);
  const guardado = JSON.stringify(app.state, (k, v) => app.reemplazoBaul(k, v));
  assert.ok(!guardado.includes('mi secreto') && !guardado.includes('oculto') && guardado.includes('público'));
  assert.ok(guardado.includes('bv1:'));
  assert.deepEqual(app.borrados, [['task', 't']]); // las tareas en claro se quitan del servidor
  assert.equal(app.state.pensadero[0].content, 'mi secreto'); // abierto en memoria

  await app.bloquearBaulSeguro();
  assert.equal(app.state.pensadero[0].content, '🔒');
  assert.equal(app.state.projects[0].tasks.length, 0);
  assert.equal(await app.desbloquearBaul('otra frase cualquiera'), false);
  assert.equal(await app.desbloquearBaul('frase larga del baul'), true);
  assert.equal(app.state.projects[0].tasks[0].title, 'tarea oculta');

  // Sacar algo del Baúl lo deja en claro
  app.state.pensadero[0].inBaul = false;
  await app.resellarBaul();
  assert.ok(JSON.stringify(app.state, (k, v) => app.reemplazoBaul(k, v)).includes('mi secreto'));
});

test('Baúl cifrado: cambiar la frase vuelve a cifrar todo', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  await app.cambiarFraseBaul('nueva frase todavía más larga');
  await app.bloquearBaulSeguro();
  assert.equal(await app.desbloquearBaul('frase larga del baul'), false);
  assert.equal(await app.desbloquearBaul('nueva frase todavía más larga'), true);
  assert.equal(app.state.pensadero[0].content, 'mi secreto');
});

test('Baúl cifrado: las escrituras directas al servidor de algo del Baúl se bloquean', () => {
  const app = appDePrueba();
  assert.equal(app.escrituraDelBaul('/projects/p', '{}'), true);
  assert.equal(app.escrituraDelBaul('/tasks/t', '{}'), true);
  assert.equal(app.escrituraDelBaul('/pensadero/a', '{}'), true);
  assert.equal(app.escrituraDelBaul('/pensadero/b', '{}'), false);
  assert.equal(app.escrituraDelBaul('/sync', '{}'), false);
});
