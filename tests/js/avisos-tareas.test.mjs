// Fecha límite de las tareas y avisos push de cada tarea: qué se programa y qué se quita.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const P = require('../../js/proyectos-core.js');

// Viernes 27 de noviembre de 2026, 12:00 (hora local)
const AHORA = new Date(2026, 10, 27, 12, 0, 0).getTime();
const a9 = (d, m = 10) => new Date(2026, m, d, 9, 0, 0).getTime();

test('fecha límite: solo AAAA-MM-DD válidas y texto corto para el chip', () => {
  assert.equal(P.limpiarLimite('2026-12-05'), '2026-12-05');
  assert.equal(P.limpiarLimite('2026-02-30'), null);
  assert.equal(P.limpiarLimite('mañana'), null);
  assert.equal(P.limpiarLimite(''), null);
  assert.equal(P.textoLimite('2026-11-27', AHORA).texto, 'vence hoy');
  assert.equal(P.textoLimite('2026-11-28', AHORA).texto, 'vence mañana');
  assert.equal(P.textoLimite('2026-11-26', AHORA).nivel, 'pasada');
  assert.equal(P.textoLimite('2026-12-20', AHORA).nivel, 'normal');
  assert.equal(P.diasHastaLimite('2026-11-30', AHORA), 3);
});

test('avisos de la tarea: «Para cuándo», el día antes y el mismo día del límite, y volver a preguntar', () => {
  const t = { id: 't1', title: 'Pagar luz', column: 'proximo', dueAt: new Date(2026, 10, 28, 18).toISOString(), deadline: '2026-11-30' };
  assert.deepEqual(P.avisosTarea(t, AHORA).map(a => [a.taskId, a.title, a.sendAt]), [
    ['t1', 'Pagar luz', new Date(2026, 10, 28, 18).getTime()],
    ['t1:limite:1', 'Vence mañana: Pagar luz', a9(29)],
    ['t1:limite:0', 'Vence hoy: Pagar luz', a9(30)]
  ]);
  // Lo pasado no se programa; hecha no tiene avisos
  assert.deepEqual(P.avisosTarea({ ...t, dueAt: null, deadline: '2026-11-27' }, AHORA), []);
  assert.deepEqual(P.avisosTarea({ ...t, column: 'victorias' }, AHORA), []);
  const esperando = { id: 't2', title: 'Presupuesto', column: 'esperando', waitingFor: 'Ana', followUpAt: new Date(2026, 10, 30, 10).toISOString() };
  assert.deepEqual(P.avisosTarea(esperando, AHORA).map(a => [a.taskId, a.title]), [['t2:seguir', 'Preguntar a Ana: Presupuesto']]);
});

test('cambios: mover, quitar al borrar la fecha y nada si no cambia', () => {
  const t = { id: 't1', title: 'Pagar luz', column: 'proximo', dueAt: new Date(2026, 10, 28, 18).toISOString(), deadline: '2026-11-30' };
  assert.equal(P.cambiosAvisos(null, t, AHORA).programar.length, 3);
  assert.deepEqual(P.cambiosAvisos(t, { ...t }, AHORA), { programar: [], quitar: [] });
  // Quitar la fecha quita su aviso (antes seguía sonando)
  assert.deepEqual(P.cambiosAvisos(t, { ...t, dueAt: null }, AHORA), { programar: [], quitar: ['t1'] });
  assert.deepEqual(P.cambiosAvisos(t, { ...t, deadline: null }, AHORA).quitar, ['t1:limite:1', 't1:limite:0']);
  // Renombrar reprograma con el título nuevo
  assert.deepEqual(P.cambiosAvisos(t, { ...t, title: 'Pagar agua' }, AHORA).programar.map(a => a.title), ['Pagar agua', 'Vence mañana: Pagar agua', 'Vence hoy: Pagar agua']);
  // Hecha: se quitan todos
  assert.deepEqual(P.cambiosAvisos(t, { ...t, column: 'victorias' }, AHORA).quitar, ['t1', 't1:limite:1', 't1:limite:0']);
});

test('sin red, los avisos de la tarea esperan en una cola y salen tras sincronizar', async () => {
  const { readFileSync } = await import('node:fs');
  const methods = {};
  const src = readFileSync(new URL('../../js/app/features/correo-push.js', import.meta.url), 'utf8');
  const html = () => '', accion = () => '';
  new Function('defineAppMethods', 'ProyectosCore', 'html', 'accion', 'raw', src)(m => Object.assign(methods, m), P, html, accion, html);
  const enviados = [];
  const app = Object.assign(Object.create(methods), {
    state: {}, backendAvailable: false, saveState() {},
    scheduleBackgroundPush: async (id, title, sendAt) => { enviados.push([id, title]); },
    quitarAvisos: async ids => { enviados.push(['quitar', ids]); }
  });
  const futuro = new Date(Date.now() + 864e5).toISOString();
  app.sincronizarAvisosTarea(null, { id: 't1', title: 'Llamar', column: 'proximo', dueAt: futuro });
  assert.deepEqual(enviados, [], 'sin servidor no se manda nada…');
  assert.ok(app.state.avisosPendientes.programar.t1, '…pero queda en la cola');
  app.backendAvailable = true;
  await app.vaciarAvisosPendientes();
  assert.deepEqual(enviados, [['t1', 'Llamar']]);
  assert.equal(app.state.avisosPendientes, null);
});
