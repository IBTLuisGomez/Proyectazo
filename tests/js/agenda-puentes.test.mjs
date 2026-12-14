// Puentes entre módulos (segunda tanda de la captura universal y de la Agenda): pagos y fechas límite como
// capa de la Agenda, gastos de un evento, nota de un evento y casilla de lista ↔ evento con estado.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const methods = {};
const els = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.assign(methods, m),
  ModulosCore: require('../../js/modulos-core.js'),
  document: { getElementById: id => els[id] || null, activeElement: null }
});
const NotasCore = globalThis.NotasCore = require('../../js/notas-core.js');
const FinanzasCore = globalThis.FinanzasCore = require('../../js/app/modulos/finanzas.js');
const AgendaCore = globalThis.AgendaCore = require('../../js/app/modulos/agenda.js');
require('../../js/app/views/notas.js');

const local = (m, d, h = 0) => new Date(2026, m - 1, d, h).getTime();
const creado = new Date(2026, 10, 1).toISOString();

test('capa de la Agenda: pagos fijos y fechas límite, solo lectura', () => {
  const desde = local(12, 14);
  const hasta = desde + 21 * 864e5;
  const netflix = FinanzasCore.crearFijo({ id: 'netflix', note: 'Netflix', amount: 219, dia: 15, createdAt: creado }, creado);
  const renta = FinanzasCore.crearFijo({ id: 'renta', note: 'Renta', amount: 8000, dia: 1, auto: false, createdAt: creado }, creado);
  const cobros = FinanzasCore.cobrosEntre([netflix, renta], [{ id: 'f-renta-2027-01' }], desde, hasta);
  assert.deepEqual(cobros.map(c => [c.fijo.id, new Date(c.cuando).getDate(), c.pagado]), [['netflix', 15, false], ['renta', 1, true]]);
  const proyectos = [
    { id: 'p1', name: 'Trámites', emoji: '📄', tasks: [
      { id: 't1', title: 'Declaración', deadline: '2026-12-20', column: 'siguiente' },
      { id: 't2', title: 'Hecha', deadline: '2026-12-18', column: 'victorias' },
      { id: 't3', title: 'Lejos', deadline: '2027-03-01', column: 'siguiente' },
      { id: 't4', title: 'Sin fecha', column: 'siguiente' }
    ] },
    { id: 'p2', name: 'Guardado', inBaul: true, tasks: [{ id: 't5', title: 'En el Baúl', deadline: '2026-12-16' }] }
  ];
  const capa = AgendaCore.vencimientos({ cobros, proyectos }, desde, hasta);
  assert.deepEqual(capa.map(c => [c.capa, c.title, c.hecho]), [['pago', 'Netflix', false], ['limite', 'Declaración', false], ['pago', 'Renta', true]]);
  assert.equal(capa[1].detalle, 'Fecha límite · 📄 Trámites');
  assert.equal(capa[2].detalle, 'Pagado');
  assert.ok(capa.every(c => c.allDay && c.id.startsWith('capa-')));
});

test('gastos de un evento: se suman aparte y viajan con eventId', () => {
  const g1 = FinanzasCore.crear({ amount: 120, note: 'taxi', eventId: 'ev1' });
  const g2 = FinanzasCore.crear({ amount: 1800, note: 'hotel', eventId: 'ev1' });
  const g3 = FinanzasCore.crear({ amount: 50, note: 'café' });
  assert.equal(g1.eventId, 'ev1');
  assert.deepEqual(FinanzasCore.delEvento([g1, g2, g3], 'ev1').total, 1920);
  assert.equal(FinanzasCore.delEvento([g1, { ...g2, deleted: true }], 'ev1').cuantos, 1);
  assert.equal(FinanzasCore.delEvento([g1], '').cuantos, 0);
});

function app() {
  const docs = { events: [], expenses: [], finance: [] };
  const a = Object.assign(Object.create(methods), {
    state: { modulos: docs, settings: {}, projects: [], notas: [] }, timer: {}, vista: null, toasts: [],
    moduloActivo: () => true,
    modVivos: c => docs[c].filter(d => !d.deleted), modDocs: c => docs[c],
    modGuardar(c, d) { const i = docs[c].findIndex(x => x.id === d.id); if (i >= 0) docs[c][i] = d; else docs[c].push(d); return d; },
    modBorrar(c, id) { const i = docs[c].findIndex(x => x.id === id); docs[c][i] = { id, deleted: true }; },
    showToast(m, fn, texto) { a.toasts.push({ m, fn, texto }); }, saveState() {}, render() {}, refrescarNotas() {},
    navigate(v) { a.vista = v; }, programarAvisosAgenda() {}, notaCambiada() {}, renderNotaEditor() {},
    apuntarGasto(d) { const g = FinanzasCore.crear(d); if (g) docs.expenses.push(g); return g; },
    listaNotas() { return this.state.notas; }
  });
  return { a, docs };
}

test('ficha del evento: gasto con su fecha y nota enlazada', () => {
  const { a, docs } = app();
  const ayer = Date.now() - 864e5;
  const viaje = AgendaCore.crear({ title: 'Viaje a Puebla', start: new Date(ayer).toISOString(), end: new Date(ayer + 3600e3).toISOString() });
  docs.events.push(viaje);
  els['evento-gasto'] = { value: 'taxi 120', focus() {} };
  a.apuntarGastoEvento(viaje.id);
  els['evento-gasto'] = { value: '300', focus() {} };
  a.apuntarGastoEvento(viaje.id);
  assert.deepEqual(docs.expenses.map(g => [g.note, g.amount, g.eventId]), [['taxi', 120, viaje.id], ['Viaje a Puebla', 300, viaje.id]]);
  assert.equal(docs.expenses[0].createdAt, viaje.start, 'el gasto queda en el día del evento');
  const c = {};
  a._agendaForm = { id: viaje.id };
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Gastado: \$420 en 2 gastos/);

  a.notaDeEvento(viaje.id);
  assert.equal(a.state.notas.length, 1);
  const nota = a.state.notas[0];
  assert.match(nota.title, /^Viaje a Puebla · /);
  assert.deepEqual(docs.events[0].enlace, { tipo: 'nota', id: nota.id });
  assert.equal(a.vista, 'notas');
  // La segunda vez abre la misma
  a.notaDeEvento(viaje.id);
  assert.equal(a.state.notas.length, 1);
});

test('casilla de lista ↔ evento: se marca desde la Agenda y se ve hecha', () => {
  const { a, docs } = app();
  const lista = NotasCore.crear({ kind: 'lista', title: 'Pendientes', items: ['Llevar el coche al taller'] });
  a.state.notas.push(lista);
  const item = lista.items[0];
  const mañana = Date.now() + 864e5;
  const evento = AgendaCore.crear({ title: item.text, start: new Date(mañana).toISOString(), end: new Date(mañana + 1800e3).toISOString(), enlace: { tipo: 'nota', id: lista.id } });
  docs.events.push(evento);
  NotasCore.enlazarItem(lista, item.id, { tipo: 'evento', id: evento.id });
  assert.equal(a.itemDeEvento(evento).item.id, item.id);
  a.marcarItemDesdeAgenda(lista.id, item.id);
  assert.equal(item.done, true);
  const c = {};
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /aria-pressed="true"[^>]*>☑/);
  assert.match(String(c.innerHTML), /line-through">Llevar el coche/);
  a.toasts.at(-1).fn();
  assert.equal(item.done, false, 'Deshacer');
});
