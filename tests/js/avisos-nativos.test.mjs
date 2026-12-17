// Avisos en la app de Android: se calculan en el teléfono con los datos que hay y se dejan en Android.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.ProyectosCore = require('../../js/proyectos-core.js');
globalThis.HabitosCore = require('../../js/app/modulos/habitos.js');
const almacen = new Map();
globalThis.localStorage = { getItem: k => (almacen.has(k) ? almacen.get(k) : null), setItem: (k, v) => almacen.set(k, String(v)), removeItem: k => almacen.delete(k) };
let metodos = {};
globalThis.defineAppMethods = m => { metodos = { ...metodos, ...m }; };
const Core = require('../../js/app/features/avisos-nativos.js');
delete globalThis.defineAppMethods;

const AHORA = new Date(2026, 11, 17, 8, 0, 0).getTime();
const H = 3600000;

test('normalizar: título y pantalla como en el servidor; fuera lo pasado, lo lejano y la renovación', () => {
  const r = Core.normalizar([[
    { taskId: 't1', title: 'Llamar', sendAt: AHORA + H },
    { taskId: 'persona:p1:12-18', title: 'Hoy cumple Ana 🎂', body: 'Un mensaje corto basta.', sendAt: AHORA + 2 * H },
    { taskId: 'habito:h1:2026-12-17:0', title: '🌱 Agua', body: 'Cuando puedas', sendAt: AHORA + 30 * 60000 },
    { taskId: 'habito:renovar:2026-12-30:0', title: 'Hábitos', sendAt: AHORA + 5 * H },
    { taskId: 'pasado', title: 'x', sendAt: AHORA - 1 },
    { taskId: 'lejos', title: 'x', sendAt: AHORA + 40 * 24 * H },
    { taskId: 'sin-titulo', title: '', sendAt: AHORA + H }
  ]], AHORA);
  assert.deepEqual(r.map(a => a.id), ['habito:h1:2026-12-17:0', 't1', 'persona:p1:12-18']);
  assert.deepEqual(r.map(a => a.vista), ['ahora', 'hacer', 'mod-personas']);
  assert.equal(r[1].title, '⏰ Llamar');
  assert.equal(r[1].body, 'Es el momento de tu micro-paso.');
  assert.equal(r[2].title, 'Hoy cumple Ana 🎂', 'los cumpleaños sin «⏰»');
  assert.equal(Core.vistaDe('evento:e1:0'), 'mod-agenda');
  assert.equal(Core.vistaDe('pago:f1:2026-12'), 'mod-finanzas');
  assert.equal(Core.vistaDe('nota:n1:1'), 'notas');
});

function appFalsa(state, activos = []) {
  return Object.assign(Object.create(metodos), {
    state,
    moduloActivo: id => activos.includes(id),
    modVivos: col => (state.modulos[col] || []).filter(d => !d.deleted),
    modDocs: col => state.modulos[col] || [],
    listaNotas: () => state.notas || []
  });
}

test('calcular: tareas (también las que llegaron de otro dispositivo), pensamientos con hora y hábitos encendidos', () => {
  almacen.clear();
  const manana = new Date(AHORA + 24 * H);
  const limite = `${manana.getFullYear()}-${String(manana.getMonth() + 1).padStart(2, '0')}-${String(manana.getDate()).padStart(2, '0')}`;
  const state = {
    projects: [
      { id: 'p1', tasks: [
        { id: 't1', title: 'Pagar luz', column: 'proximo', dueAt: new Date(AHORA + 2 * H).toISOString(), deadline: limite },
        { id: 't2', title: 'Hecha', column: 'victorias', dueAt: new Date(AHORA + 2 * H).toISOString() }
      ] },
      { id: 'p2', inBaul: true, tasks: [{ id: 't3', title: 'Secreta', column: 'proximo', dueAt: new Date(AHORA + 2 * H).toISOString() }] }
    ],
    pensadero: [{ id: 'z1', content: 'Llamar al médico', dueAt: new Date(AHORA + 3 * H).toISOString() }],
    notas: [],
    modulos: { habits: [HabitosCore.crear({ name: 'Agua', times: ['09:00', '14:00'] })] }
  };
  const sinHabitos = appFalsa(state).calcularAvisosNativos(AHORA).map(a => a.id);
  assert.ok(sinHabitos.includes('t1') && sinHabitos.includes('t1:limite:0') && sinHabitos.includes('z1'));
  assert.ok(!sinHabitos.includes('t2') && !sinHabitos.includes('t3'), 'nada de lo hecho ni del Baúl');
  assert.ok(!sinHabitos.some(id => id.startsWith('habito:')), 'módulo apagado: sin avisos de hábitos');
  const conHabitos = appFalsa(state, ['habitos']).calcularAvisosNativos(AHORA).map(a => a.id);
  assert.ok(conHabitos.some(id => id.startsWith('habito:')) && !conHabitos.some(id => id.startsWith('habito:renovar')));
});

test('avisos sueltos: los de «Programar recordatorio» se guardan; los de una tarea salen de la tarea', () => {
  almacen.clear();
  Core.guardarSueltos({ manual1: { title: 'Revisar correo', sendAt: AHORA + H }, 't1:limite:0': { title: 'viejo', sendAt: AHORA + H } });
  const state = { projects: [{ id: 'p1', tasks: [{ id: 't1', title: 'Hecha en el PC', column: 'victorias' }] }], pensadero: [], notas: [], modulos: {} };
  const ids = appFalsa(state).calcularAvisosNativos(AHORA).map(a => a.id);
  assert.deepEqual(ids, ['manual1'], 'la tarea hecha en otro dispositivo ya no avisa aquí');
});
