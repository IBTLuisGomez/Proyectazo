// Fases 27-36: editar, medicación, notas por persona, pensamiento a paso, orbe según carga y batería.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const ModulosCore = require('../../js/modulos-core.js');
const HabitosCore = require('../../js/app/modulos/habitos.js');
const PersonasCore = require('../../js/app/modulos/personas.js');
const PasosCore = require('../../js/pasos-core.js');
const Motor = require('../../js/orb-shader-engine.js');

const AHORA = new Date(2026, 10, 27, 12, 0, 0).getTime();
const T = n => `2026-01-01T${10 + n}:00:00.000Z`;

let els = {};
const document = { getElementById: id => els[id] || null, querySelectorAll: sel => (String(sel).includes('habito-hora') ? els.__horas || [] : []) };
const methods = {};
const llamadas = [];
const fetchFalso = async (url, o) => { llamadas.push([url, JSON.parse(o.body)]); return { ok: true }; };
for (const r of ['features/modulos', 'modulos/habitos', 'modulos/personas', 'features/pasos', 'features/orbe', 'views/repasar']) {
  const src = readFileSync(new URL(`../../js/app/${r}.js`, import.meta.url), 'utf8');
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'ModulosCore', 'PasosCore', 'PensaderoShaderEngine', 'document', 'navigator', 'fetch', 'module', src)(
    m => Object.assign(methods, m), html, raw, accion, ModulosCore, PasosCore, Motor, document, {}, fetchFalso, undefined);
}
function app(extra = {}) {
  els = {};
  llamadas.length = 0;
  return Object.assign(Object.create(methods), {
    state: { settings: { modulos: { habitos: true, personas: true } }, projects: [], pensadero: [] }, API_BASE: '/api', backendAvailable: true, toasts: [],
    saveState() {}, render() {}, navigate() {}, showToast(m, cb, label) { this.toasts.push({ m, cb, label }); }
  }, extra);
}
const valor = (id, value, checked = false) => { els[id] = { value, checked, focus() {} }; };
const horas = (...lista) => { els.__horas = lista.map(value => ({ value })); };

test('editar un hábito conserva lo marcado y la fecha de creación', () => {
  const h = HabitosCore.marcar(HabitosCore.crear({ name: 'Agua', days: [1] }, T(0)), '2026-11-26', true, new Date(AHORA).toISOString());
  const e = HabitosCore.editar(h, { name: 'Agua fría', days: [], time: '08:30', med: true }, T(1));
  assert.deepEqual([e.id, e.name, e.days, e.time, e.med, e.createdAt], [h.id, 'Agua fría', [], '08:30', true, T(0)]);
  assert.deepEqual(e.marks, h.marks);
  assert.equal(HabitosCore.editar(h, { name: ' ' }), null);
  assert.equal(HabitosCore.crear({ name: 'x', med: true }).med, false, 'sin hora no hay medicación');
  assert.equal(HabitosCore.limpiarHora('25:00'), '');
});

test('formulario: editar guarda sobre el mismo documento y la medicación exige hora', () => {
  const a = app();
  valor('habito-nombre', 'Pastilla'); valor('habito-emoji', '💊'); horas(''); valor('habito-med', '', true);
  a.crearHabito();
  assert.equal(a.modVivos('habits').length, 0);
  assert.match(a.toasts.at(-1).m, /hora/);
  horas('09:00');
  a.crearHabito();
  const [h] = a.modVivos('habits');
  assert.equal(h.discreet, true, 'la medicación es discreta por defecto aunque no exista la casilla');
  a.editarHabito(h.id);
  const panel = { innerHTML: '' };
  a.renderViewHabitos(panel);
  assert.match(String(panel.innerHTML), /Guardar cambios/);
  assert.match(String(panel.innerHTML), /value="09:00"/);
  valor('habito-nombre', 'Pastilla azul');
  a.crearHabito();
  assert.deepEqual(a.modVivos('habits').map(x => [x.id, x.name]), [[h.id, 'Pastilla azul']]);
  assert.equal(a._habitoEditando, null);
});

test('avisos: solo futuros, repite la medicación y salta los días ya marcados', () => {
  const med = HabitosCore.crear({ id: 'm', name: 'Pastilla', time: '09:00', med: true });
  const avisos = HabitosCore.avisos([med], AHORA, 3);
  assert.deepEqual(avisos.map(x => x.taskId), ['habito:m:2026-11-28:0', 'habito:m:2026-11-28:1', 'habito:m:2026-11-29:0', 'habito:m:2026-11-29:1']);
  assert.equal(avisos[1].sendAt - avisos[0].sendAt, 30 * 60000);
  const hecho = HabitosCore.marcar(HabitosCore.crear({ id: 'n', name: 'Noche', time: '22:00' }), '2026-11-27', true, new Date(AHORA).toISOString());
  assert.deepEqual(HabitosCore.avisos([hecho], AHORA, 2).map(x => x.taskId), ['habito:n:2026-11-28:0']);
  // En Ahora: la medicación no se adelanta a su hora y, llegada, va primero
  const agua = HabitosCore.crear({ name: 'Agua' });
  const tarde = HabitosCore.crear({ name: 'Tarde', time: '20:00', med: true });
  assert.deepEqual(HabitosCore.sugeribles([agua, tarde, med], AHORA).map(h => h.name), ['Pastilla', 'Agua']);
});

test('avisos al servidor: no repite si nada cambió y apagar el módulo los quita', async () => {
  const a = app();
  a.modGuardar('habits', HabitosCore.crear({ name: 'Agua', time: '23:59' }));
  await a.programarAvisosHabitos();
  await a.programarAvisosHabitos();
  assert.equal(llamadas.length, 1);
  assert.equal(llamadas[0][0], '/api/push/reminders/replace');
  a.setModuloActivo('habitos', false);
  assert.deepEqual(llamadas.at(-1)[1], { prefix: 'habito:', reminders: [] });
});

test('personas: editar conserva notas; notas de dos dispositivos se juntan', () => {
  const ana = PersonasCore.registrarContacto(PersonasCore.crear({ name: 'Ana', everyDays: 7 }, T(0)), T(1));
  const movil = PersonasCore.anotar(ana, 'Se muda', T(2));
  const pc = PersonasCore.anotar(ana, 'Le gusta el té', T(3));
  const [m] = ModulosCore.mezclar([movil], [pc]);
  assert.deepEqual(PersonasCore.notas(m).map(n => n.text), ['Le gusta el té', 'Se muda']);
  const e = PersonasCore.editar(m, { name: 'Ana María', everyDays: 30 }, T(4));
  assert.deepEqual([e.name, e.everyDays, e.lastContactAt, PersonasCore.notas(e).length], ['Ana María', 30, T(1), 2]);
  const q = PersonasCore.quitarNota(e, PersonasCore.notas(e)[0].id, T(5));
  assert.equal(PersonasCore.notas(ModulosCore.mezclar([q], [pc])[0]).length, 1, 'la nota quitada no vuelve');
  assert.equal(PersonasCore.anotar(e, '  '), null);
  let muchas = ana;
  for (let i = 0; i < 65; i++) muchas = PersonasCore.anotar(muchas, `n${i}`, new Date(AHORA + i * 1000).toISOString());
  assert.equal(PersonasCore.notas(muchas).length, 60);
});

test('personas: la ficha escapa las notas y edita sobre la misma persona', () => {
  const a = app();
  a.modGuardar('people', PersonasCore.anotar(PersonasCore.crear({ name: 'Ana', birthday: '03-04' }), '<b>x</b>'));
  const [p] = a.modVivos('people');
  const panel = { innerHTML: '' };
  a.renderViewPersonas(panel);
  assert.match(String(panel.innerHTML), /&lt;b&gt;x/);
  a.editarPersona(p.id);
  a.renderViewPersonas(panel);
  assert.doesNotMatch(String(panel.innerHTML), /Añadir a alguien/, 'editando: un solo formulario, dentro de la tarjeta');
  assert.match(String(panel.innerHTML), /<option value="04" selected>4<\/option>/);
  assert.match(String(panel.innerHTML), /<option value="03" selected>marzo<\/option>/);
  valor('persona-nombre', 'Ana B'); valor('persona-cada', '30'); valor('persona-cumple-dia', '04'); valor('persona-cumple-mes', '03'); valor('persona-nota', '');
  a.crearPersona();
  assert.deepEqual(a.modVivos('people').map(x => [x.id, x.name, x.birthday]), [[p.id, 'Ana B', '03-04']]);
  const n = PersonasCore.notas(a.modVivos('people')[0])[0];
  a.quitarNotaPersona(p.id, n.id);
  assert.equal(PersonasCore.notas(a.modVivos('people')[0]).length, 0);
  a.toasts.at(-1).cb();
  assert.equal(PersonasCore.notas(a.modVivos('people')[0]).length, 1);
});

test('pensamiento a paso: se archiva, y Deshacer lo devuelve y quita el paso', () => {
  const task = { id: 't"1', title: 'Informe <x>', column: 'buzon', steps: [] };
  const a = app({
    backendAvailable: false,
    getPensaderoItem(id) { return this.state.pensadero.find(x => x.id === id); },
    getPensaderoIndex(id) { return this.state.pensadero.findIndex(x => x.id === id); },
    deletePensaderoItem(id) { this.state.pensadero = this.state.pensadero.filter(x => x.id !== id); },
    undoableRestore(fn) { fn(); }, cancelPendingDelete() {}
  });
  a.state.projects = [{ id: 'p1', name: 'P', tasks: [task, { id: 't2', title: 'Hecha', column: 'victorias' }] }];
  a.state.pensadero = [{ id: 'n1', content: 'Buscar datos' }];
  const sel = a.renderSelectorPaso(a.state.pensadero[0]);
  assert.ok(sel.includes('Informe &lt;x&gt;') && !sel.includes('Hecha'));
  a.pensamientoAPaso('n1', 'no es json');
  a.pensamientoAPaso('n1', JSON.stringify(['p1', 't"1']));
  assert.deepEqual([task.steps.map(s => s.text), a.state.pensadero.length], [['Buscar datos'], 0]);
  a.toasts.at(-1).cb();
  assert.deepEqual([task.steps.length, a.state.pensadero.length], [0, 1]);
  task.steps = Array.from({ length: 12 }, (_, i) => ({ id: `s${i}`, text: `p${i}` }));
  a.pensamientoAPaso('n1', JSON.stringify(['p1', 't"1']));
  assert.equal(a.state.pensadero.length, 1, 'tarea llena: el pensamiento no se pierde');
});

test('orbe: más denso con más carga, y ahorro de batería', () => {
  assert.equal(Motor.densidadPorCarga(0), 0.6);
  assert.ok(Motor.densidadPorCarga(5) < Motor.densidadPorCarga(10));
  assert.equal(Motor.densidadPorCarga(15), Motor.densidadPorCarga(500));
  assert.equal(Motor.ahorrar('auto', null), false);
  assert.equal(Motor.ahorrar('auto', { level: 0.15, charging: false }), true);
  assert.equal(Motor.ahorrar('auto', { level: 0.15, charging: true }), false);
  assert.equal(Motor.ahorrar('no', { level: 0.05, charging: false }), false);
  const a = app({ shaderEngine: { setLowPower(v) { this.low = v; }, setCarga(n) { this.n = n; } } });
  a.state.pensadero = [{ id: 1 }, { id: 2, isResolved: true }, { id: 3, inBaul: true }, { id: 4, isPinned: true }, { id: 5, hibernatedUntil: Date.now() + 1e6 }];
  a.actualizarCargaOrbe();
  assert.equal(a.shaderEngine.n, 1);
  a.setAhorroBateria('si');
  assert.equal(a.shaderEngine.low, true);
  a.setAhorroBateria('raro');
  assert.equal(a.state.settings.ahorroBateria, 'si');
});

test('Radar vive dentro de Proyectos y queda un solo nombre', () => {
  const a = app();
  assert.ok(!a.repasarTabs().some(t => t.view === 'radar'));
  assert.match(a.renderProyectosModo('radar'), /&quot;hoy&quot;[\s\S]*&quot;radar&quot;/);
  const leer = r => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
  for (const r of ['index.html', 'manifest.json']) assert.ok(!/FocusFlow|NexusHiveBrain(?!App)|Nexus Orb/.test(leer(r)), r);
  const barra = leer('js/app/views/soltar.js').split('CUENCA CENTRAL')[0];
  assert.ok(!barra.includes('toggleBrownNoise'), 'el ruido está en Ahora');
});

test('ficha de hábitos: marcar ayer desde el mapa, pausar y reanudar, formulario plegado', () => {
  const a = app();
  const panel = { innerHTML: '' };
  a.renderViewHabitos(panel);
  assert.match(String(panel.innerHTML), /Vaso de agua al levantarme/, 'sin hábitos: sugerencias tocables');
  a.sugerirHabito(2);
  a.renderViewHabitos(panel);
  assert.match(String(panel.innerHTML), /value="Caminar 10 minutos"/);
  assert.match(String(panel.innerHTML), /value="3" selected/);
  const h = HabitosCore.crear({ name: 'Agua' });
  a.editarHabito(null);
  a.modGuardar('habits', h);
  a.renderViewHabitos(panel);
  assert.doesNotMatch(String(panel.innerHTML), /id="habito-form"/, 'con hábitos el formulario va plegado');
  assert.match(String(panel.innerHTML), /\+ Nuevo hábito/);
  assert.match(String(panel.innerHTML), /marcarHabitoDia/, 'los últimos días se pueden marcar');
  const ayer = HabitosCore.claveDia(Date.now() - 864e5);
  a.marcarHabitoDia(h.id, ayer, true);
  assert.equal(HabitosCore.hecho(a.modVivos('habits')[0], ayer), true);
  a.marcarHabitoDia(h.id, HabitosCore.claveDia(Date.now() - 5 * 864e5), true);
  assert.equal(Object.keys(a.modVivos('habits')[0].marks).length, 1, 'más atrás no se marca');
  a.toasts.at(-1).cb?.();
  a.pausarHabito(h.id);
  assert.ok(HabitosCore.pausadoHoy(a.modVivos('habits')[0], Date.now()));
  a.renderViewHabitos(panel);
  assert.match(String(panel.innerHTML), /Hoy no toca o en pausa \(1\)/);
  a.toasts.at(-1).cb();
  assert.equal(a.modVivos('habits')[0].pause, undefined, 'Deshacer quita la pausa');
  let hoja = '';
  a.abrirHoja = (id, c) => { hoja = String(c); };
  a.elegirPausaHabito(h.id);
  for (const t of ['3 días', '1 semana', '2 semanas', 'type="date"']) assert.ok(hoja.includes(t), t);
  const en3 = HabitosCore.claveDia(Date.now() + 2 * 864e5);
  assert.ok(hoja.includes(en3));
  a.pausarHabito(h.id, ''); a.pausarHabito(h.id, '0002-01-01');
  assert.equal(a.modVivos('habits')[0].pause, undefined, 'fecha vacía o a medio escribir: nada');
  a.pausarHabito(h.id, en3);
  assert.equal(a.modVivos('habits')[0].pause.to, en3);
  a.toasts.at(-1).cb();
  a.editarHabito(h.id);
  a.renderViewHabitos(panel);
  assert.match(String(panel.innerHTML), /Quitar hábito/);
});
