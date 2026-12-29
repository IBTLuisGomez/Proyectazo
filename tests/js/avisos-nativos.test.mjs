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

test('silencio nocturno: espera al final, salvo medicación, agenda y foco; el hábito de ayer se descarta', () => {
  const a = (id, h, m = 0, d = 17) => ({ id, title: 'x', at: new Date(2026, 11, d, h, m).getTime() });
  const ajustes = { silencio: true, desde: '22:00', hasta: '08:00' };
  const lista = [a('t1', 23), a('t2', 21, 59), a('evento:e:0', 23), a('foco:bloque', 23), a('habito:med:2026-12-17:0', 23), a('habito:h:2026-12-17:0', 23), a('habito:h:2026-12-18:0', 7, 0, 18)];
  const r = new Map(Core.silenciar(lista, ajustes, id => id === 'med').map(x => [x.id, x.at]));
  const ocho = new Date(2026, 11, 18, 8).getTime();
  assert.equal(r.get('t1'), ocho);
  assert.equal(r.get('t2'), lista[1].at);
  for (const i of [2, 3, 4]) assert.equal(r.get(lista[i].id), lista[i].at);
  assert.ok(!r.has('habito:h:2026-12-17:0'));
  assert.equal(r.get('habito:h:2026-12-18:0'), ocho);
  assert.deepEqual(Core.silenciar(lista, { ...ajustes, silencio: false }), lista);
  assert.equal(Core.finSilencio(new Date(2026, 11, 17, 14).getTime(), '13:00', '15:00'), new Date(2026, 11, 17, 15).getTime());
});

test('cada aviso dice a qué se refiere, para «Hecho» y «+15 min»', () => {
  almacen.clear();
  const state = {
    projects: [{ id: 'p1', tasks: [{ id: 't1', title: 'Pagar', column: 'proximo', dueAt: new Date(AHORA + H).toISOString() },
      { id: 't2', title: 'Ana', column: 'esperando', followUpAt: new Date(AHORA + H).toISOString() }] }],
    pensadero: [{ id: 'z1', content: 'Llamar', dueAt: new Date(AHORA + H).toISOString() }], notas: [],
    modulos: { habits: [HabitosCore.crear({ id: 'h1', name: 'Agua', times: ['09:00', '14:00'] })] }
  };
  const app = appFalsa(state, ['habitos']);
  app.finDeBloque = () => ({ taskId: 'foco:bloque', title: 'Fin', sendAt: AHORA + H });
  const r = new Map(app.calcularAvisosNativos(AHORA).map(a => [a.id, a]));
  assert.deepEqual(r.get('t1').accion, { tipo: 'tarea', projectId: 'p1', taskId: 't1' });
  assert.equal(r.get('t2:seguir').accion.soloPosponer, true);
  assert.deepEqual(r.get('z1').accion, { tipo: 'pensamiento', id: 'z1' });
  assert.deepEqual(r.get('habito:h1:2026-12-17:0900-0').accion, { tipo: 'habito', habitId: 'h1', day: '2026-12-17', hora: '09:00' });
  assert.equal(r.get('foco:bloque').accion, undefined);
  assert.equal(r.get('foco:bloque').vista, 'ahora');
});

test('un «+15 min» de algo ya hecho se quita del teléfono', () => {
  let quitados = null;
  globalThis.window = { NexusNative: { quitarPospuestos: j => { quitados = JSON.parse(j); } } };
  const state = { projects: [{ id: 'p1', tasks: [{ id: 't1', column: 'victorias' }, { id: 't2', column: 'proximo' }] }], pensadero: [], modulos: { habits: [] } };
  appFalsa(state).quitarPospuestosHechos({ pospuestos: [
    { id: 't1', accion: { tipo: 'tarea', taskId: 't1' } }, { id: 't2', accion: { tipo: 'tarea', taskId: 't2' } }, { id: 'x', accion: null }] });
  assert.deepEqual(quitados, ['t1']);
  delete globalThis.window;
});
