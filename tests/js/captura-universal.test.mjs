// Captura universal (Ctrl+K): varias cosas en una frase, cada una a su módulo, y un Deshacer para todo.
// También los arreglos de la ronda 2 de Soltar: borrado diferido y tareas que suben al momento.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const CapturaParser = require('../../js/captura-parser.js');
const U = require('../../js/captura-universal.js');
const NotasCore = require('../../js/notas-core.js');
const { SMOKE_PALETTE, SMOKE_VISIBLE_KEYS, categoriaVisible, etiquetaDe } = require('../../js/smoke-palette.js');
const fuenteFinanzas = readFileSync(new URL('../../js/app/modulos/finanzas.js', import.meta.url), 'utf8');
const FinanzasCore = new Function(`${fuenteFinanzas.slice(0, fuenteFinanzas.indexOf('})();') + 5)}; return FinanzasCore;`)();

const vie = new Date(2026, 11, 11, 16, 22);
const opts = { now: vie, finanzas: true, agenda: true, interpretarGasto: t => FinanzasCore.interpretar(t, { estricto: true }), proyecto: n => (/tesis/i.test(n) ? 'Tesis' : null) };

test('separa un gasto y un aviso de la misma frase', () => {
  const [gasto, aviso] = U.interpretar('Pagué 420 de gas con débito y recordar comprar filtros mañana 10am', opts);
  assert.equal(gasto.tipo, 'gasto');
  assert.equal(gasto.amount, 420);
  assert.equal(gasto.note, 'gas');
  assert.equal(gasto.cuenta, 'debito');
  assert.equal(aviso.tipo, 'aviso');
  assert.equal(aviso.titulo, 'Comprar filtros');
  assert.equal(new Date(aviso.at).getHours(), 10);
});

test('dos gastos con un solo verbo', () => {
  const t = U.interpretar('Gasté 380 en súper con débito y 95 en café en efectivo', opts);
  assert.deepEqual(t.map(x => [x.tipo, x.amount, x.cuenta]), [['gasto', 380, 'debito'], ['gasto', 95, 'efectivo']]);
});

test('no parte «comprar pan y leche»', () => {
  const t = U.interpretar('comprar pan y leche', opts);
  assert.equal(t.length, 1);
  assert.equal(t[0].tipo, 'pensamiento');
});

test('citas con hora van a la Agenda, con duración', () => {
  const [r] = U.interpretar('Reunión equipo viernes 16:00-17:30 en Zoom', opts);
  assert.equal(r.tipo, 'evento');
  assert.equal(r.minutos, 90);
  assert.equal(r.titulo, 'Reunión equipo en Zoom');
  assert.equal(U.interpretar('dentista el lunes a las 10', opts)[0].tipo, 'evento');
  assert.equal(U.interpretar('dentista el lunes a las 10', { ...opts, agenda: false })[0].tipo, 'aviso', 'sin Agenda, es un aviso');
});

test('un ingreso se marca como ingreso si Finanzas lo entiende', () => {
  const [t] = U.interpretar('cobré 15000 sueldo', { ...opts, interpretarGasto: () => ({ amount: 15000, note: 'sueldo', ingreso: true }) });
  assert.equal(t.tipo, 'gasto');
  assert.equal(t.ingreso, true);
});

test('sin Finanzas, un gasto se queda como pensamiento', () => {
  assert.equal(U.interpretar('pagué 420 de gas', { ...opts, finanzas: false })[0].tipo, 'pensamiento');
});

test('«para <proyecto>:» es una tarea de ese proyecto', () => {
  const [t] = U.interpretar('para tesis: revisar capítulo 2 mañana', opts);
  assert.equal(t.tipo, 'tarea');
  assert.equal(t.proyecto, 'Tesis');
  assert.equal(t.titulo, 'Revisar capítulo 2');
});

// ---- Con la app ----
const els = {};
const document = { getElementById: id => els[id] || null, querySelectorAll: () => [] };
const methods = {};
for (const r of ['features/captura', 'features/captura-universal', 'views/soltar']) {
  const src = readFileSync(new URL(`../../js/app/${r}.js`, import.meta.url), 'utf8');
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'CapturaParser', 'CapturaUniversal', 'FinanzasCore', 'NotasCore', 'document', 'navigator', 'setTimeout',
    'SMOKE_PALETTE', 'SMOKE_VISIBLE_KEYS', 'categoriaVisible', 'etiquetaDe', src)(
    m => Object.assign(methods, m), html, raw, accion, CapturaParser, U, FinanzasCore, NotasCore, document, { language: 'es-MX' }, () => 0,
    SMOKE_PALETTE, SMOKE_VISIBLE_KEYS, categoriaVisible, etiquetaDe);
}

function app(state = {}) {
  const a = Object.assign(Object.create(methods), {
    state: { settings: {}, projects: [], pensadero: [], notas: [], pendingDeletes: [], ...state },
    toasts: [], fetches: [], gastos: [], eventos: [], borradosServidor: [], diferidos: [],
    currentView: 'soltar', pensaderoSmokeFilter: 'all', backendAvailable: true, API_BASE: '/api',
    saveState() {}, render() {}, updateBadges() {}, cleanDuplicateThoughts() {}, triggerDopamineReward() {}, actualizarCargaOrbe() {},
    getPensaderoItem(id) { return this.state.pensadero.find(p => p.id === id); },
    showToast(m, fn, label) { this.toasts.push({ m, fn, label }); },
    uid: (() => { let n = 0; return () => `id${++n}`; })(),
    escapeHtml: s => String(s), abrirHoja() {}, cerrarHoja() {}, encontrar: () => [],
    moduloActivo: id => id === 'finanzas' || id === 'agenda',
    apuntarGasto(d) { const g = { id: `g${this.gastos.length}`, ...FinanzasCore.crear(d) }; this.gastos.push(g); return g; },
    borrarGasto(id) { this.gastos = this.gastos.filter(g => g.id !== id); },
    armarEvento: ({ title, start, minutos }) => ({ id: `ev${Math.random()}`, title, start, minutos }),
    modGuardar(c, d) { this.eventos.push(d); return d; },
    modBorrar(c, id) { this.eventos = this.eventos.filter(e => e.id !== id); },
    programarAvisosAgenda() {}, scheduleBackgroundPush: () => Promise.resolve(), isAutoClassifyEnabled: () => false,
    deleteOnServer(kind, id) { this.borradosServidor.push(id); },
    borrarEnServidorDiferido(kind, id) { this.diferidos.push(id); this.state.pendingDeletes.push({ kind, id }); },
    cancelPendingDelete(id) { this.state.pendingDeletes = this.state.pendingDeletes.filter(d => d.id !== id); },
    syncWithBackend() {}, closeModal() {}, openKanbanProject() {}, avisar() {}, renderPensaderoItemsOnly() {},
    getPensaderoIndex(id) { return this.state.pensadero.findIndex(p => p.id === id); }
  });
  return a;
}

globalThis.fetch = (url, init) => { (globalThis.__fetches ||= []).push({ url, init }); return Promise.resolve({ ok: true, json: () => ({}) }); };

test('Ctrl+K guarda un gasto y un aviso, y Deshacer quita los dos', () => {
  const a = app();
  els['captura-universal-texto'] = { value: 'Pagué 420 de gas con débito y recordar comprar filtros mañana 10am' };
  a.previsualizarCaptura(els['captura-universal-texto'].value);
  a.guardarCapturaUniversal();
  assert.equal(a.gastos.length, 1);
  assert.equal(a.gastos[0].note, 'gas');
  assert.equal(a.gastos[0].cuenta, 'debito');
  assert.equal(a.state.pensadero.length, 1);
  assert.equal(a.state.pensadero[0].content, 'Comprar filtros');
  assert.ok(a.state.pensadero[0].dueAt);
  const aviso = a.toasts.at(-1);
  assert.match(aviso.m, /2 cosas/);
  aviso.fn();
  assert.equal(a.gastos.length, 0);
  assert.equal(a.state.pensadero.length, 0);
});

test('quitar una tarjeta no la guarda', () => {
  const a = app();
  els['captura-universal-texto'] = { value: 'Pagué 420 de gas y llamar a Ana mañana a las 5' };
  a.previsualizarCaptura(els['captura-universal-texto'].value);
  a.quitarTarjetaCaptura(0);
  a.guardarCapturaUniversal();
  assert.equal(a.gastos.length, 0);
  assert.equal(a.state.pensadero.length, 1);
});

test('Deshacer no borra algo que ya tenías apuntado', () => {
  const viejo = { id: 'viejo', content: 'Comprar filtros', category: 'humo_general', createdAt: new Date().toISOString() };
  const a = app({ pensadero: [viejo] });
  els['captura-universal-texto'] = { value: 'Pagué 50 de pan y recordar comprar filtros mañana 10am' };
  a.previsualizarCaptura(els['captura-universal-texto'].value);
  a.guardarCapturaUniversal();
  a.toasts.at(-1).fn();
  assert.deepEqual(a.state.pensadero.map(p => p.id), ['viejo']);
});

test('archivar un pensamiento borra en el servidor solo tras el plazo de Deshacer', () => {
  const a = app({ pensadero: [{ id: 'p1', content: 'algo', category: 'humo_general' }] });
  a.deletePensaderoItemWithUndo('p1');
  assert.deepEqual(a.diferidos, ['p1'], 'va a la cola diferida');
  assert.deepEqual(a.borradosServidor, [], 'no se borra al instante');
  a.toasts.at(-1).fn();
  assert.equal(a.state.pensadero.length, 1);
  assert.equal(a.state.pendingDeletes.length, 0, 'Deshacer cancela el borrado pendiente');
});

test('mandar un pensamiento a un proyecto sube la tarea al momento y con updatedAt', () => {
  globalThis.__fetches = [];
  const proyecto = { id: 'pr1', name: 'Tesis', tasks: [] };
  const a = app({ projects: [proyecto], pensadero: [{ id: 'p1', content: 'Leer artículo', category: 'humo_general' }] });
  a.executeDispatchThought('p1', 'pr1', 'buzon');
  assert.equal(proyecto.tasks.length, 1);
  assert.ok(proyecto.tasks[0].updatedAt && proyecto.updatedAt, 'el sync incremental la verá');
  assert.equal(proyecto.tasks[0].originThoughtId, 'p1');
  assert.ok(globalThis.__fetches.some(f => f.url === '/api/projects/pr1/tasks' && f.init.method === 'POST'));
});

test('Soltar: una cita con hora ofrece «A la agenda» y la pasa como evento con su duración', () => {
  const extras = { capturarGasto: () => false, findProjectMatch: () => null, classifyCapturedThought() {} };
  const a = Object.assign(app(), extras);
  a.citaParaAgenda = texto => {
    const t = U.clasificar(texto, { agenda: true });
    return t.tipo === 'evento' && t.at > Date.now() ? t : null;
  };
  a.quitarAvisos = () => Promise.resolve();
  a.agendarBloque = () => { throw new Error('una cita no es un bloque'); };
  const [item] = a.captureThought('reunión con Ana mañana de 16 a 17:30', { source: 'soltar' });
  const toast = a.toasts.find(t => t.label === '🗓️ A la agenda');
  assert.ok(toast, 'ofrece pasarla a la Agenda');
  assert.match(toast.m, /¿Es una cita\?/);
  toast.fn();
  assert.equal(a.eventos.length, 1);
  assert.equal(a.eventos[0].minutos, 90);
  assert.equal(new Date(a.eventos[0].start).getHours(), 16);
  assert.ok(!a.state.pensadero.some(p => p.id === item.id), 'sale de Soltar');
  // Algo con hora que no pinta a cita sigue siendo un aviso, sin pregunta
  const b = Object.assign(app(), extras);
  b.citaParaAgenda = a.citaParaAgenda;
  b.captureThought('comprar pan mañana a las 10', { source: 'soltar' });
  assert.ok(!b.toasts.some(t => t.label === '🗓️ A la agenda'));
});
