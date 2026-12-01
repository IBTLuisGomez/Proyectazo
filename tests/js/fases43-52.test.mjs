// Fases 43-50: agenda .ics, huecos, avisos, buscador, exportación, diagnóstico, lectura y «Hoy no puedo».
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const methods = {};
const store = new Map();
const raiz = { style: {}, clases: new Set(), classList: { toggle: (c, on) => (on ? raiz.clases.add(c) : raiz.clases.delete(c)) } };
const els = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.assign(methods, m),
  ModulosCore: require('../../js/modulos-core.js'),
  FocoCore: require('../../js/foco-core.js'),
  document: { documentElement: raiz, getElementById: id => els[id] || null },
  localStorage: { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }
});
const AgendaCore = globalThis.AgendaCore = require('../../js/app/modulos/agenda.js');
const BuscarCore = globalThis.BuscarCore = require('../../js/app/features/buscar.js');
const LecturaCore = require('../../js/app/features/bienestar.js');

const AHORA = new Date(2026, 11, 1, 12, 0).getTime(); // martes
const ics = (...ev) => ['BEGIN:VCALENDAR', 'X-WR-CALNAME:Casa', ...ev.flatMap(e => ['BEGIN:VEVENT', ...e, 'END:VEVENT']), 'END:VCALENDAR'].join('\r\n');
const leer = (...ev) => AgendaCore.leerICS(ics(...ev), AHORA);
const locales = r => r.eventos.map(e => { const d = new Date(e.start); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}`; });

test('43. .ics: líneas partidas, comas, zonas, alarmas, cancelados y todo el día', () => {
  const r = leer(
    ['UID:a', 'SUMMARY:Cita\\, dent', ' ista', 'DTSTART;TZID=Europe/Madrid:20261203T100000', 'DTEND;TZID=Europe/Madrid:20261203T110000', 'BEGIN:VALARM', 'SUMMARY:Alarma', 'END:VALARM'],
    ['UID:b', 'SUMMARY:UTC', 'DTSTART:20261202T100000Z', 'DURATION:PT1H30M'],
    ['UID:c', 'SUMMARY:Fiesta', 'DTSTART;VALUE=DATE:20261205', 'TRANSP:TRANSPARENT'],
    ['UID:d', 'SUMMARY:No', 'DTSTART:20261202T100000Z', 'STATUS:CANCELLED'],
    ['UID:e', 'SUMMARY:Viejo', 'DTSTART:20250101T100000Z'],
    ['UID:f', 'SUMMARY:Zona rara', 'DTSTART;TZID=Mi Zona:20261204T090000']);
  assert.equal(r.nombre, 'Casa');
  assert.deepEqual(r.eventos.map(e => e.title), ['UTC', 'Cita, dentista', 'Zona rara', 'Fiesta']);
  assert.equal(r.eventos[1].start, '2026-12-03T09:00:00.000Z', 'Madrid en invierno es UTC+1');
  assert.equal(r.eventos[0].end, '2026-12-02T11:30:00.000Z');
  assert.ok(r.eventos[3].allDay && r.eventos[3].free);
  assert.deepEqual(AgendaCore.leerICS('basura').eventos, []);
});

test('43. .ics: repeticiones, excepciones, cambios y reglas que no se entienden', () => {
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=DAILY;COUNT=3', 'EXDATE:20261202T180000'])), ['12/1 18', '12/3 18']);
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261130T080000', 'RRULE:FREQ=WEEKLY;BYDAY=MO,WE;UNTIL=20261209T235959'])), ['12/2 8', '12/7 8', '12/9 8'], 'el lunes 30 ya pasó');
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261231T080000', 'RRULE:FREQ=MONTHLY'])), ['12/31 8', '1/31 8'], 'febrero no tiene 31');
  assert.equal(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20101201T080000', 'RRULE:FREQ=YEARLY']).eventos.length, 1);
  const cambio = leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=DAILY;COUNT=2'], ['UID:a', 'SUMMARY:movida', 'DTSTART:20261202T200000', 'RECURRENCE-ID:20261202T180000']);
  assert.deepEqual(locales(cambio), ['12/1 18', '12/2 20']);
  const rara = leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=MONTHLY;BYDAY=1TU']);
  assert.deepEqual([rara.eventos.length, rara.parciales], [1, 1]);
  assert.equal(new Set(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20200101T180000', 'RRULE:FREQ=DAILY']).eventos.map(e => e.id)).size, 90);
});

test('43. reimportar actualiza y solo quita lo futuro de ese calendario', () => {
  const uno = leer(['UID:a', 'SUMMARY:A', 'DTSTART:20261202T100000'], ['UID:b', 'SUMMARY:B', 'DTSTART:20261203T100000']);
  const docs = AgendaCore.planImportar([], uno, 'Casa', AHORA).guardar;
  docs.push(AgendaCore.crear({ title: 'A mano', start: '2026-12-03T10:00:00Z' }), AgendaCore.crear({ title: 'Otro', start: '2026-12-03T10:00:00Z', origin: 'Trabajo' }));
  assert.deepEqual(AgendaCore.planImportar(docs, uno, 'Casa', AHORA), { guardar: [], quitar: [] }, 'sin cambios no toca nada');
  const dos = AgendaCore.planImportar(docs, leer(['UID:a', 'SUMMARY:A2', 'DTSTART:20261202T120000']), 'Casa', AHORA);
  assert.deepEqual([dos.guardar.map(d => d.title), dos.quitar], [['A2'], [docs[1].id]]);
  assert.equal(dos.guardar[0].id, docs[0].id, 'mismo evento, mismo id');
  assert.deepEqual(AgendaCore.planImportar(docs, leer(), 'Casa', AHORA).quitar, [], 'un archivo vacío no borra');
});

test('44 y 45. hueco y avisos', () => {
  const ev = (h, m, extra = {}) => ({ ...AgendaCore.crear({ title: 'Dentista', start: new Date(2026, 11, 1, h, m), end: new Date(2026, 11, 1, h + 1, m) }), ...extra });
  assert.equal(AgendaCore.hueco([ev(15, 0, { allDay: true }), ev(15, 0, { free: true }), ev(15, 0, { deleted: true })], AHORA), null);
  assert.equal(AgendaCore.hueco([ev(16, 0), ev(13, 0)], AHORA).util, 50);
  assert.ok(AgendaCore.hueco([ev(11, 30)], AHORA).ahora);
  assert.equal(AgendaCore.hueco([ev(10, 0)], AHORA), null);
  assert.deepEqual(AgendaCore.avisos([ev(12, 10), ev(9, 0), ev(13, 0, { allDay: true })], AHORA).map(a => a.taskId.split(':').at(-1)), ['1'], 'el de 15 min ya pasó');
  assert.equal(AgendaCore.crear({ title: 'x', start: null }), null);
});

const datos = () => ({
  projects: [{ id: 'p', name: 'Tesis', tasks: [{ id: 't', title: 'Leer artículo', column: 'proximo' }] }, { id: 'b', name: 'Baúl secreto', inBaul: true, tasks: [{ title: 'secreto' }] }],
  pensadero: [{ id: 'n', content: 'Artículo sobre abejas' }, { id: 'x', content: 'secreto', inBaul: true }],
  notas: [{ id: 'l', title: 'Súper', items: [{ text: 'miel', done: true }, { text: 'borrado', deleted: true }] }],
  modulos: { expenses: [{ id: 'g', note: 'miel', amount: 80 }] }
});

test('46. buscador: sin acentos, por orden, sin Baúl ni módulos apagados', () => {
  const b = (q, activo) => BuscarCore.buscar(BuscarCore.indice(datos(), activo), q).map(r => r.texto);
  assert.deepEqual(b('articulo'), ['Artículo sobre abejas', 'Leer artículo']);
  assert.deepEqual(b('leer tesis'), ['Leer artículo']);
  assert.deepEqual(b('secreto'), []);
  assert.deepEqual(b('borrado'), []);
  assert.deepEqual(b('miel'), ['Súper']);
  assert.deepEqual(b('miel', () => true), ['miel', 'Súper']);
  assert.deepEqual(b('  '), []);
});

test('46. buscador: pinta escapado y abre', () => {
  const hechos = [];
  els['buscador-resultados'] = { innerHTML: '' };
  const a = Object.assign(Object.create(methods), { state: { projects: [{ id: 'p', name: '<b>Tesis', tasks: [] }] }, moduloActivo: () => false, cerrarHoja() {}, navigate: v => hechos.push(v) });
  a.buscarTodo('tesis');
  assert.match(String(els['buscador-resultados'].innerHTML), /&lt;b&gt;Tesis/);
  a.abrirEncontrado(0);
  assert.deepEqual([a.selectedKanbanProjectId, hechos], ['p', ['hacer']]);
  a.abrirEncontrado(9);
});

test('47. exportar: sin Baúl y sin fórmulas', () => {
  const md = BuscarCore.markdown(datos(), '2026-12-01');
  assert.match(md, /- \[ \] Leer artículo/);
  assert.match(md, /- \[x\] miel/);
  assert.ok(!/secreto|borrado/.test(md));
  assert.equal(BuscarCore.csv([['=1+1', 'a"b', -5, null]]), '﻿\'=1+1,"a""b",-5,\r\n');
});

test('48 y 49. diagnóstico y lectura', () => {
  const ok = methods.puntosDiagnostico({ cifrado: true, push: true, dispositivos: 1, ia: 'claude' }, { seguro: true, sw: true, permiso: 'granted', microfono: true });
  assert.ok(ok.every(p => p.ok));
  assert.ok(methods.puntosDiagnostico(null).every(p => !p.ok && p.arreglo));
  const a = Object.assign(Object.create(methods), { render() {} });
  a.setLectura('letra', 'grande');
  a.setLectura('calma', true);
  assert.equal(raiz.style.fontSize, '112.5%');
  assert.ok(raiz.clases.has('sin-animaciones'));
  store.set('nexus_lectura', '{"letra":"toString"}');
  assert.equal(LecturaCore.leer().letra, 'normal');
  store.set('nexus_lectura', '{roto');
  LecturaCore.aplicar();
  assert.equal(raiz.style.fontSize, '');
});

test('50. «Hoy no puedo»: mueve solo lo marcado y se deshace', () => {
  const t1 = { title: 'a', dueAt: '2026-12-01T10:00:00Z' };
  const t2 = { title: 'b', dueAt: '2026-12-01T11:00:00Z' };
  let energia = 'alta';
  let deshacer;
  const a = Object.assign(Object.create(methods), {
    state: { projects: [] }, dueItems: () => [{ kind: 'thought', id: 1, title: '<i>' }, { kind: 'thought', id: 2, title: 'b' }], findDueTarget: (k, id) => (id === 1 ? t1 : t2),
    abrirHoja: (id, h) => { a.hoja = String(h); }, cerrarHoja() {}, saveState() {}, render() {}, getEnergyToday: () => energia, setEnergyToday: e => { energia = e; }, showToast: (m, cb) => { deshacer = cb; }
  });
  a.abrirDiaDificil();
  assert.match(a.hoja, /&lt;i&gt;/);
  a.marcarDiaDificil(1, false);
  a.aplicarDiaDificil();
  assert.ok(new Date(t1.dueAt).getHours() === 9 && new Date(t1.dueAt) > new Date());
  assert.deepEqual([t2.dueAt, energia], ['2026-12-01T11:00:00Z', 'baja']);
  deshacer();
  assert.deepEqual([t1.dueAt, energia], ['2026-12-01T10:00:00Z', 'alta']);
});

test('43. ficha y línea de «Ahora»', async () => {
  const docs = [];
  const a = Object.assign(Object.create(methods), {
    state: { modulos: { events: docs } }, timer: {}, moduloActivo: () => true, modVivos: () => a.state.modulos.events.filter(d => !d.deleted), modDocs: () => a.state.modulos.events,
    showToast(m) { a.aviso = m; }, saveState() {}, render() {}
  });
  const c = {};
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Nada en dos semanas/);
  docs.push(AgendaCore.crear({ title: '<b>Cita', start: new Date(Date.now() + 864e5) }));
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /&lt;b&gt;Cita/);
  a.renderHueco();
  const f = new Date(Date.now() + 864e5).toISOString().replace(/[-:]|\.\d+/g, '');
  await a.importarICS({ target: { files: [{ name: 'c.ics', size: 10, text: async () => ics(['UID:z', 'SUMMARY:Z', `DTSTART:${f}`]) }] } });
  assert.match(a.aviso, /Casa: 1 eventos/);
  assert.equal(a.modVivos().length, 2);
  await a.importarICS({ target: { files: [{ name: 'c.txt', size: 1, text: async () => 'hola' }] } });
  assert.match(a.aviso, /No parece/);
});
