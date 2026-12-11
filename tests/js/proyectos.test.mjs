// Proyectos y tareas, primera tanda (js/proyectos-core.js y js/app/views/hacer.js):
// «Hecha» única con Deshacer, repetir, «Esperando a…», orden a mano, enlace y límite de foco sin el Baúl.
// Ejecutar: node --test tests/js
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const ProyectosCore = require('../../js/proyectos-core.js');
const methods = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.defineProperties(methods, Object.getOwnPropertyDescriptors(m)),
  PasosCore: require('../../js/pasos-core.js'),
  ProyectosCore
});
require('../../js/app/views/hacer.js');
require('../../js/app/features/ia-nexus.js');
require('../../js/app/features/pasos.js');

let n = 0;
function app(projects) {
  const a = Object.create(methods);
  Object.assign(a, {
    state: { projects, settings: {} },
    modales: [], toasts: [], hojas: {}, enviados: [], borrados: [], recompensas: 0,
    backendAvailable: false,
    escapeHtml: t => String(t ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    uriArg: t => encodeURIComponent(t || ''),
    uid: () => `nuevo${++n}`,
    daysSince: d => (d ? Math.floor((Date.now() - new Date(d).getTime()) / 86400000) : 999),
    isDueTodayOrBefore: () => false,
    formatDue: d => String(d).slice(0, 10),
    endOfToday: () => new Date().setHours(23, 59, 59, 999),
    openModal(id) { this.modales.push(id); },
    saveState() {}, render() {},
    triggerDopamineReward() { this.recompensas++; },
    showToast(m, accionFn, texto) { this.toasts.push({ m, accionFn, texto }); },
    abrirHoja(id, c) { this.hojas[id] = String(c); }, cerrarHoja(id) { delete this.hojas[id]; },
    enviarTarea(t, campos) { this.enviados.push([t.id, campos]); },
    crearTareaEnServidor() {},
    deleteOnServer(kind, id) { this.borrados.push(id); }
  });
  return a;
}
const tarea = (id, column, extra = {}) => ({ id, title: id, column, createdAt: '2026-12-01T10:00:00Z', ...extra });

test('una sola «Hecha»: doneAt, recompensa, sin cierre y con Deshacer', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'enfoco')] }]);
  assert.equal(a.moveTaskToColumn('p', 't', 'victorias'), true, 'el tablero también pasa por aquí');
  const t = a.state.projects[0].tasks[0];
  assert.equal(t.column, 'victorias');
  assert.ok(t.doneAt);
  assert.equal(a.recompensas, 1);
  assert.deepEqual(a.modales, [], 'no abre el cierre del proyecto');
  const aviso = a.toasts.at(-1);
  assert.match(aviso.m, /Hecha/);
  assert.equal(aviso.texto, 'Deshacer');
  aviso.accionFn();
  assert.equal(t.column, 'enfoco');
  assert.equal(t.doneAt, undefined);
  assert.deepEqual(a.enviados.at(-1), ['t', { column: 'enfoco', doneAt: null }]);
  // Ya hecha: no se repite la recompensa
  a.marcarHecha('p', 't');
  assert.equal(a.marcarHecha('p', 't'), null);
});

test('salir de Hecho quita doneAt; salir de Esperando olvida a quién se esperaba', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'victorias', { doneAt: '2026-12-10T10:00:00Z' }),
    tarea('e', 'esperando', { waitingFor: 'Ana', followUpAt: '2026-12-12T10:00:00Z' })] }]);
  a.moveTaskToColumn('p', 't', 'proximo');
  assert.equal(a.state.projects[0].tasks[0].doneAt, undefined);
  assert.deepEqual(a.enviados.at(-1), ['t', { column: 'proximo', doneAt: null }]);
  a.yaLlegoTarea('p', 'e');
  const e = a.state.projects[0].tasks[1];
  assert.equal(e.column, 'proximo');
  assert.equal(e.waitingFor, null);
  assert.equal(e.followUpAt, null);
});

test('repetir al terminar deja la siguiente en Siguiente y Deshacer la quita', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'proximo', { repeat: 'mensual', dueAt: '2099-01-31T09:00:00.000Z',
    steps: [{ id: 's1', text: 'Abrir banco', done: true }] })] }]);
  const r = a.marcarHecha('p', 't');
  const tareas = a.state.projects[0].tasks;
  assert.equal(tareas.length, 2);
  const copia = tareas[1];
  assert.equal(copia.column, 'proximo');
  assert.equal(copia.repeat, 'mensual');
  assert.equal(copia.steps[0].done, false, 'los pasos vuelven sin marcar');
  assert.equal(new Date(copia.dueAt).getUTCDate(), 28, 'del 31 de enero al último día de febrero');
  r.deshacer();
  assert.equal(a.state.projects[0].tasks.length, 1);
  assert.deepEqual(a.borrados, [copia.id]);
});

test('siguienteFecha salta hasta la primera fecha futura', () => {
  const ahora = new Date('2026-12-11T12:00:00Z').getTime();
  const sig = ProyectosCore.siguienteFecha('2026-10-01T09:00:00Z', 'semanal', ahora);
  assert.ok(new Date(sig).getTime() > ahora);
  assert.ok(new Date(sig).getTime() - ahora <= 7 * 864e5);
  assert.equal(ProyectosCore.siguienteFecha(null, 'nunca', ahora), null);
  assert.equal(ProyectosCore.repetir({ title: 'x' }, 'id', ahora), null, 'sin repetición no hay copia');
});

test('el límite de foco no cuenta las tareas del Baúl', () => {
  const a = app([
    { id: 'b', name: '🔒', inBaul: true, tasks: [tarea('b1', 'enfoco'), tarea('b2', 'enfoco')] },
    { id: 'p', name: 'P', tasks: [tarea('p1', 'enfoco'), tarea('p2', 'proximo')] }
  ]);
  assert.equal(a.tareasEnFoco(), 1);
  assert.equal(a.moveTaskToColumn('p', 'p2', 'enfoco'), true);
});

test('«Empezar» deja elegida esa tarea para Ahora', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'proximo')] }]);
  a.navigate = v => { a.vista = v; };
  a.ahoraOffset = 4;
  a.setHeroTaskAndFocus('p', 't');
  assert.deepEqual(a.ahoraTareaElegida, { projectId: 'p', taskId: 't' });
  assert.equal(a.ahoraOffset, 0);
  assert.equal(a.vista, 'ahora');
});

test('orden a mano en Siguiente con ↑/↓', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [
    tarea('a', 'proximo', { createdAt: '2026-12-01T00:00:00Z' }),
    tarea('b', 'proximo', { createdAt: '2026-12-02T00:00:00Z' }),
    tarea('c', 'proximo', { createdAt: '2026-12-03T00:00:00Z' })] }]);
  a.moverTareaEnSiguiente('p', 'c', -1);
  assert.deepEqual(ProyectosCore.ordenar(a.state.projects[0].tasks).map(t => t.id), ['a', 'c', 'b']);
  a.moverTareaEnSiguiente('p', 'a', -1); // ya es la primera: nada cambia
  assert.deepEqual(ProyectosCore.ordenar(a.state.projects[0].tasks).map(t => t.id), ['a', 'c', 'b']);
  const html = (() => { const c = { innerHTML: '' }; a.renderViewHacer(c); return c.innerHTML; })();
  assert.match(html, /moverTareaEnSiguiente/);
});

test('«Esperando a…»: pregunta a quién y avisa cuando toca volver a preguntar', () => {
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'proximo')] }]);
  a.moveTaskToColumn('p', 't', 'esperando');
  assert.ok(a.hojas['hoja-esperando'], 'abre la hoja');
  globalThis.document = { getElementById: id => (id === 'esperando-quien' ? { value: '  Ana ' } : null) };
  try {
    a.guardarEsperandoA('p', 't', 3);
  } finally {
    delete globalThis.document;
  }
  const t = a.state.projects[0].tasks[0];
  assert.equal(t.waitingFor, 'Ana');
  assert.ok(new Date(t.followUpAt).getTime() > Date.now());
  // Llegó el día: la lista lo dice arriba y abre «Esperando»
  t.followUpAt = new Date(Date.now() - 1000).toISOString();
  const c = { innerHTML: '' };
  a.renderViewHacer(c);
  assert.match(c.innerHTML, /Toca volver a preguntar a <strong>Ana<\/strong>/);
  assert.match(c.innerHTML, /<details[^>]*open/);
});

test('enlace: solo http(s) y sin inyectar HTML', () => {
  assert.equal(ProyectosCore.enlaceSeguro('ejemplo.org/a'), 'https://ejemplo.org/a');
  assert.equal(ProyectosCore.enlaceSeguro('javascript:alert(1)'), null);
  assert.equal(ProyectosCore.enlaceSeguro('https://x.org/"><img>'), null);
  assert.equal(ProyectosCore.dominio('https://www.boe.es/x'), 'boe.es');
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'proximo', { link: 'javascript:alert(1)' }), tarea('u', 'proximo', { link: 'https://boe.es' })] }]);
  const c = { innerHTML: '' };
  a.renderViewHacer(c);
  assert.doesNotMatch(c.innerHTML, /javascript:/);
  assert.match(c.innerHTML, /href="https:\/\/boe\.es" target="_blank" rel="noopener noreferrer"/);
});

test('plantillas: tres primeros pasos y la búsqueda mira los micro-pasos', () => {
  const t = ProyectosCore.plantilla('tramite');
  assert.equal(t.pasos.length, 3);
  assert.equal(ProyectosCore.plantilla('no-existe').id, 'vacio');
  const a = app([{ id: 'p', name: 'P', tasks: [tarea('t', 'proximo', { title: 'Renovar DNI', steps: [{ id: 's', text: 'Pedir cita previa', done: false }] }),
    tarea('u', 'proximo', { title: 'Otra' })] }]);
  a.hacerSearch = 'cita';
  const c = { innerHTML: '' };
  a.renderViewHacer(c);
  assert.match(c.innerHTML, /Renovar DNI/);
  assert.doesNotMatch(c.innerHTML, />Otra</);
});
