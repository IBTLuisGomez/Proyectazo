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
    saveState() { this.guardados++; }, render() {}, deleteOnServer(kind, id) { this.borrados.push([kind, id]); },
    avisos: [], toasts: [], n: 0,
    uid() { return `nuevo${++this.n}`; }, avisar(t) { this.avisos.push(t); },
    showToast(texto, accion, etiqueta) { this.toasts.push({ texto, accion, etiqueta }); }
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

test('Baúl cifrado: borrar avisa al servidor (no vuelve con la sincronización) y se puede deshacer', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  app.borrados = [];
  app.deleteBaulThought('a');
  assert.deepEqual(app.borrados, [['pensadero', 'a']]);
  assert.equal(app.state.pensadero.some(x => x.id === 'a'), false);
  const { accion, etiqueta } = app.toasts.at(-1);
  assert.equal(etiqueta, 'Deshacer');
  accion();
  const vuelto = app.state.pensadero.find(x => x.content === 'mi secreto');
  assert.ok(vuelto && vuelto.inBaul && vuelto.id !== 'a'); // id nuevo: el viejo quedó borrado en el servidor
  await app.resellarBaul();
  assert.ok(!JSON.stringify(app.state, (k, v) => app.reemplazoBaul(k, v)).includes('mi secreto'));
});

test('Baúl cifrado: sacar del Baúl se puede deshacer y vuelve cifrado', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  app.unbaulProject('p');
  assert.equal(app.state.projects[0].inBaul, false);
  await app.toasts.at(-1).accion();
  assert.equal(app.state.projects[0].inBaul, true);
  assert.ok(!JSON.stringify(app.state, (k, v) => app.reemplazoBaul(k, v)).includes('Proyecto oculto'));
});

test('Baúl cifrado: tras 5 frases fallidas hay que esperar, sin bloquear del todo', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  await app.bloquearBaulSeguro();
  for (let i = 0; i < 4; i++) assert.equal(await app.intentarFraseBaul('frase equivocada ' + i), false);
  assert.equal(app.baulEsperaRestante(), 0);
  await app.intentarFraseBaul('frase equivocada 5');
  assert.ok(app.baulEsperaRestante() > 0 && app.baulEsperaRestante() <= 5);
  assert.equal(app.baulEsperaRestante(Date.now() + 6000), 0);
  assert.equal(await app.intentarFraseBaul('frase larga del baul'), true);
  assert.equal(app.baulEsperaRestante(), 0);
});

test('Baúl cifrado: se cierra solo por inactividad o al quedar oculto', async () => {
  const app = appDePrueba();
  assert.equal(app.baulDebeCerrarse(), false); // cerrado: nada que hacer
  await app.desbloquearBaul('frase larga del baul');
  const ahora = Date.now();
  app._baulUltimaActividad = ahora;
  assert.equal(app.baulMinutosCierre(), 5);
  assert.equal(app.baulDebeCerrarse(ahora + 4 * 60000), false);
  assert.equal(app.baulDebeCerrarse(ahora + 5 * 60000), true);
  app.state.settings = { baulCierreMin: 1 };
  assert.equal(app.baulDebeCerrarse(ahora + 61000), true);
  app.state.settings = { baulCierreMin: 15 };
  app._baulOcultoDesde = ahora;
  assert.equal(app.baulDebeCerrarse(ahora + 30000), false);
  assert.equal(app.baulDebeCerrarse(ahora + 60000), true);
});

test('Baúl cifrado: cuenta lo que no se pudo abrir con la frase actual', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  const otro = appDePrueba();
  otro.state.pensadero = [{ id: 'z', content: 'de otra frase', inBaul: true }];
  otro.state.projects = [];
  await otro.desbloquearBaul('una frase completamente distinta');
  await otro.bloquearBaulSeguro();
  app.state.pensadero.push(otro.state.pensadero[0]);
  await app.abrirBaulEnMemoria();
  assert.equal(app.baulNoAbiertos, 1);
});

test('Baúl cifrado: la primera frase se pide dos veces y no se cambia con elementos sin abrir', async () => {
  const app = appDePrueba();
  const pedidas = [];
  const respuestas = ['frase larga del baul', 'frase larga del baux'];
  app.pedirTexto = async opciones => { pedidas.push(opciones.titulo); const r = respuestas.shift(); return opciones.validar && opciones.validar(r) ? null : r; };
  app.baulEsperaRestante = () => 0;
  assert.equal(await app.pedirFraseBaul(), false, 'con una errata al repetir no se crea');
  assert.deepEqual(pedidas, ['Crea la frase de tu Baúl', 'Repite la frase']);
  assert.equal(app.baulAbierto(), false);
  respuestas.push('frase larga del baul', 'frase larga del baul');
  assert.equal(await app.pedirFraseBaul(), true);
  app.abrirBaulEnMemoria = async () => { app.baulNoAbiertos = 1; };
  assert.equal(await app.cambiarFraseBaul('nueva frase todavía más larga'), false, 'lo no abierto se perdería');
});

test('Baúl cifrado (H5): lo recién creado en el Baúl y aún sin cifrar no sube con /sync', async () => {
  const app = appDePrueba();
  await app.desbloquearBaul('frase larga del baul');
  // Nota recién creada en el Baúl: inBaul, sin _abierto ni sellado (antes salía en claro)
  const nueva = { id: 'n1', kind: 'nota', text: 'clave del banco', inBaul: true };
  app.state.notas.push(nueva);
  const antes = app.sinBaulEnClaro(app.state.notas);
  assert.equal(antes.length, 0);
  assert.ok(!JSON.stringify(antes, (k, v) => app.reemplazoBaul(k, v)).includes('clave del banco'));
  // En cuanto se cifra, sí sube, y solo cifrada
  await app.resellarBaul();
  const despues = app.sinBaulEnClaro(app.state.notas);
  assert.equal(despues.length, 1);
  const json = JSON.stringify(despues, (k, v) => app.reemplazoBaul(k, v));
  assert.ok(!json.includes('clave del banco') && json.includes('bv1:'));
  // Lo que no es del Baúl sube como siempre
  assert.deepEqual(app.sinBaulEnClaro([{ id: 'x', text: 'normal' }]).map(i => i.id), ['x']);
});
