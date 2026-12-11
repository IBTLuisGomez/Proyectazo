// Ficha Tareas y tablero (js/app/views/hacer.js) y mover tareas (js/app/features/ia-nexus.js).
// Ejecutar: node --test tests/js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const methods = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.defineProperties(methods, Object.getOwnPropertyDescriptors(m)),
  PasosCore: require('../../js/pasos-core.js'),
  ProyectosCore: require('../../js/proyectos-core.js')
});
const { LIMITE_FOCO } = require('../../js/app/views/hacer.js');
require('../../js/app/features/ia-nexus.js');
require('../../js/app/features/pasos.js');

const MALO = '"><img src=x onerror=alert(1)>';

function app(projects) {
  const a = Object.create(methods);
  Object.assign(a, {
    state: { projects, settings: {} },
    modales: [],
    guardados: 0,
    backendAvailable: false,
    escapeHtml: t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;').replace(/'/g, '&#039;'),
    uriArg: t => encodeURIComponent(t || ''),
    daysSince: d => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) : 999),
    isDueTodayOrBefore: () => false,
    formatDue: d => d,
    openModal(id) { this.modales.push(id); },
    saveState() { this.guardados++; },
    render() {},
    triggerDopamineReward() {},
    showToast() {}
  });
  return a;
}

const tarea = (id, column, extra = {}) => ({ id, title: id, column, createdAt: new Date().toISOString(), ...extra });

test('el límite de foco es uno solo para toda la cuenta', () => {
  const a = app([
    { id: 'p1', name: 'A', tasks: [tarea('a1', 'enfoco'), tarea('a2', 'enfoco'), tarea('a3', 'proximo')] },
    { id: 'p2', name: 'B', tasks: [tarea('b1', 'enfoco'), tarea('b2', 'proximo')] }
  ]);
  assert.equal(LIMITE_FOCO, 3);
  assert.equal(a.tareasEnFoco(), 3);
  assert.ok(a.focoLleno());
  assert.ok(!a.focoLleno('a1'), 'sin contar la propia tarea cabe');
  // Antes contaba por proyecto: p2 tenía 1 y dejaba meter otra
  assert.equal(a.moveTaskToColumn('p2', 'b2', 'enfoco'), false);
  assert.deepEqual(a.modales, ['modal-wip-warning']);
  assert.equal(a.state.projects[1].tasks[1].column, 'proximo');
  // Liberar una deja meter la otra, y mover actualiza la fecha de actividad
  assert.equal(a.moveTaskToColumn('p1', 'a1', 'victorias'), true);
  assert.equal(a.moveTaskToColumn('p2', 'b2', 'enfoco'), true);
  assert.ok(a.state.projects[1].tasks[1].updatedAt);
  assert.equal(a.moveTaskToColumn('p2', 'nada', 'enfoco'), false);
});

test('«Empezar» no se salta el límite', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('1', 'enfoco'), tarea('2', 'enfoco'), tarea('3', 'enfoco'), tarea('4', 'proximo')] }]);
  let fue = null;
  a.navigate = v => { fue = v; };
  a.setHeroTaskAndFocus('p', '4');
  assert.equal(fue, null);
  assert.equal(a.state.projects[0].tasks[3].column, 'proximo');
  a.setHeroTaskAndFocus('p', '1');
  assert.equal(fue, 'ahora');
});

test('colorSeguro solo deja pasar colores hexadecimales', () => {
  const a = app([]);
  assert.equal(a.colorSeguro('#abc'), '#abc');
  assert.equal(a.colorSeguro(' #12345678 '), '#12345678');
  assert.equal(a.colorSeguro('red;background:url(x)'), '#10b981');
  assert.equal(a.colorSeguro('#fff" onmouseover="x', '#000'), '#000');
  assert.equal(a.colorSeguro(undefined), '#10b981');
});

test('nombre, emoji y color del proyecto no inyectan HTML en la lista ni en el tablero', () => {
  const p = { id: 'p', name: MALO, emoji: MALO, color: `red"><script>x</script>`, objective: MALO, description: MALO, lastActivity: new Date().toISOString(), tasks: [tarea('t', 'enfoco', { title: MALO, notes: MALO })] };
  const a = app([p, { id: 'q', name: 'Q', tasks: [] }]);
  const cont = { innerHTML: '' };
  a.renderViewHacer(cont);
  assert.ok(!cont.innerHTML.includes('<img'), 'lista');
  assert.ok(!cont.innerHTML.includes('<script'), 'lista');
  a.hacerMode = 'tablero';
  a.renderViewHacer(cont);
  assert.ok(!cont.innerHTML.includes('<img'), 'tablero');
  assert.ok(!cont.innerHTML.includes('<script'), 'tablero');
  assert.ok(!/ondrag|ondrop/.test(cont.innerHTML), 'sin manejadores en línea');
});

test('la lista dice el número real de tareas en foco y busca', () => {
  const a = app([
    { id: 'p1', name: 'Casa', tasks: [tarea('Pintar', 'enfoco'), tarea('Llamar al fontanero', 'proximo')] },
    { id: 'p2', name: 'Tesis', tasks: [tarea('Índice', 'proximo')] }
  ]);
  const cont = { innerHTML: '' };
  a.renderViewHacer(cont);
  assert.match(cont.innerHTML, /1 de 3 en foco/);
  assert.match(cont.innerHTML, /Tablero/, 'con dos proyectos se ofrece el tablero');
  a.hacerSearch = 'fontanero';
  a.renderViewHacer(cont);
  assert.ok(cont.innerHTML.includes('Llamar al fontanero'));
  assert.ok(!cont.innerHTML.includes('Índice'));
});

test('con un solo proyecto y pocas tareas no se ofrece el tablero', () => {
  const a = app([{ id: 'p1', name: 'Casa', tasks: [tarea('x', 'proximo')] }]);
  const cont = { innerHTML: '' };
  a.renderViewHacer(cont);
  assert.ok(!cont.innerHTML.includes('setHacerMode'));
});

test('«Perdiendo inercia» cuenta desde la última actividad, no desde la creación', () => {
  const a = app([]);
  const vieja = new Date(Date.now() - 10 * 86400000).toISOString();
  assert.ok(a.estaEnfriandose({ column: 'proximo', createdAt: vieja }));
  assert.ok(!a.estaEnfriandose({ column: 'proximo', createdAt: vieja, updatedAt: new Date().toISOString() }));
  assert.ok(!a.estaEnfriandose({ column: 'buzon', createdAt: vieja }));
});
