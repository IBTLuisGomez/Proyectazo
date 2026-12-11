// Widgets de Android «Hábitos de hoy» y «Lo próximo»: lo que la web les pasa y cómo recoge lo marcado en ellos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const methods = {};
Object.assign(globalThis, require('../../js/app/ui/html.js'), {
  defineAppMethods: m => Object.assign(methods, m),
  window: {},
  localStorage: { getItem: () => null, setItem: () => {} }
});
globalThis.ModulosCore = require('../../js/modulos-core.js');
globalThis.HabitosCore = require('../../js/app/modulos/habitos.js');
globalThis.AgendaCore = require('../../js/app/modulos/agenda.js');
require('../../js/app/features/modulos.js');

const HORA = 36e5;
function nuevaApp(modulos = {}) {
  return Object.assign(Object.create(methods), {
    state: { settings: { modulos }, modulos: {} },
    saveState() {},
    programarAvisosHabitos() {}
  });
}

test('sin puente nativo (navegador) no hace nada', () => {
  globalThis.window.NexusNative = undefined;
  assert.doesNotThrow(() => nuevaApp().publicarModulosEnWidget());
});

test('publica hábitos vivos y próximos eventos, con el módulo encendido o no, sin repetir envíos', () => {
  const enviados = { habitos: [], agenda: [] };
  globalThis.window.NexusNative = {
    publishHabitos: j => enviados.habitos.push(JSON.parse(j)),
    publishAgenda: j => enviados.agenda.push(JSON.parse(j))
  };
  const app = nuevaApp({ habitos: true });
  const ahora = Date.now();
  app.state.modulos.habits = [
    { id: 'h1', name: 'Agua', emoji: '💧', days: [], marks: {}, updatedAt: new Date().toISOString() },
    { id: 'h2', deleted: true, updatedAt: new Date().toISOString() }];
  app.state.modulos.events = [
    { id: 'e1', title: 'Dentista', start: new Date(ahora + HORA).toISOString(), end: new Date(ahora + 2 * HORA).toISOString(), place: 'Centro' },
    { id: 'e0', title: 'Pasado', start: new Date(ahora - 3 * HORA).toISOString(), end: new Date(ahora - 2 * HORA).toISOString() }];
  app.publicarModulosEnWidget();
  app.publicarModulosEnWidget();
  assert.equal(enviados.habitos.length, 1);
  assert.equal(enviados.habitos[0].activo, true);
  assert.deepEqual(enviados.habitos[0].habits.map(h => h.id), ['h1']);
  assert.equal(enviados.agenda.length, 1);
  assert.equal(enviados.agenda[0].activo, false, 'Agenda apagada: el widget lo dice');
  assert.deepEqual(enviados.agenda[0].events.map(e => [e.id, e.place, e.allDay]), [['e1', 'Centro', false]]);
});

test('una marca del widget entra en el hábito; una más antigua no pisa la de la app', () => {
  const app = nuevaApp({ habitos: true });
  const hoy = HabitosCore.claveDia(Date.now());
  app.state.modulos.habits = [{ id: 'h1', name: 'Agua', emoji: '💧', days: [], marks: {}, updatedAt: '2026-01-01T00:00:00.000Z' }];
  const at = new Date().toISOString();
  assert.equal(app.aplicarMarcaDelWidget({ type: 'habito', habitId: 'h1', day: hoy, done: true, at }), true);
  const h = app.modVivos('habits')[0];
  assert.deepEqual(h.marks[hoy], { done: true, at });
  assert.ok(h.updatedAt > '2026-01-01T00:00:00.000Z', 'sale en el siguiente sincronizado');
  assert.equal(app.aplicarMarcaDelWidget({ type: 'habito', habitId: 'h1', day: hoy, done: false, at: '2020-01-01T00:00:00.000Z' }), false);
  assert.equal(app.modVivos('habits')[0].marks[hoy].done, true);
  assert.equal(app.aplicarMarcaDelWidget({ type: 'habito', habitId: 'nadie', day: hoy, done: true, at }), false);
  assert.equal(app.aplicarMarcaDelWidget({ type: 'habito', habitId: 'h1', day: 'ayer', done: true, at }), false);
});
