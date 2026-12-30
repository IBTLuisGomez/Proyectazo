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
  const rara = leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=MONTHLY;BYDAY=1TU;BYWEEKNO=2']);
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

test('Agenda: repeticiones mensuales por día de la semana', () => {
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=MONTHLY;BYDAY=1TU'])), ['12/1 18', '1/5 18', '2/2 18']);
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261208T090000', 'RRULE:FREQ=MONTHLY;BYDAY=2TU;COUNT=2'])), ['12/8 9', '1/12 9']);
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261225T090000', 'RRULE:FREQ=MONTHLY;BYDAY=-1FR'])), ['12/25 9', '1/29 9', '2/26 9']);
  assert.deepEqual(locales(leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261208T090000', 'RRULE:FREQ=MONTHLY;BYDAY=TU;BYSETPOS=2;UNTIL=20270131T000000Z'])), ['12/8 9', '1/12 9'], 'Outlook');
  const r = leer(['UID:a', 'SUMMARY:x', 'DTSTART:20261201T180000', 'RRULE:FREQ=MONTHLY;BYDAY=TU,TH;BYSETPOS=1']);
  assert.equal(r.parciales, 1, 'BYSETPOS con varios días no se adivina');
});

test('Agenda: primer hueco libre, margen de aviso y lugar', () => {
  const ini = new Date(2026, 11, 1, 9, 0).getTime();
  const ev = (h, m, dura, extra = {}) => AgendaCore.crear({ title: 'e', start: new Date(ini + ((h - 9) * 60 + m) * 60000).toISOString(), end: new Date(ini + ((h - 9) * 60 + m + dura) * 60000).toISOString(), ...extra });
  const docs = [ev(10, 0, 60), ev(11, 0, 30), ev(12, 0, 600, { free: true })];
  const h = new Date(AgendaCore.primerHueco(docs, ini + 50 * 60000, 30));
  assert.deepEqual([h.getHours(), h.getMinutes()], [11, 30], 'salta los dos eventos seguidos y no cuenta lo libre');
  const tarde = new Date(AgendaCore.primerHueco([], new Date(2026, 11, 1, 18, 50).getTime(), 60));
  assert.deepEqual([tarde.getDate(), tarde.getHours()], [2, 9], 'no cabe hoy: mañana a las 9');
  assert.equal(AgendaCore.primerHueco([ev(9, 0, 600)], ini, 60, { dias: 0 }), null);
  const pronto = [AgendaCore.crear({ title: 'Dentista', place: 'Calle Mayor 3', start: new Date(AHORA + 2 * 3600e3).toISOString() })];
  assert.deepEqual(AgendaCore.avisos(pronto, AHORA, 30).map(a => a.title), ['🗓️ Dentista en 30 min', '🗓️ Dentista en 5 min']);
  assert.match(AgendaCore.avisos(pronto, AHORA, 30)[1].body, /Calle Mayor 3/);
  assert.deepEqual(AgendaCore.avisos(pronto, AHORA, 5).map(a => a.title), ['🗓️ Dentista en 5 min']);
  assert.equal(AgendaCore.avisos(pronto, AHORA, 7).length, 2, 'valor no válido: 15 y 5');
  assert.equal(AgendaCore.paraInput(new Date(2026, 0, 2, 3, 4).getTime()), '2027-01-02T03:04'.replace('2027', '2026'));
});

test('Agenda: reimportar respeta lo ocultado y lo editado', () => {
  const f = n => new Date(AHORA + n * 864e5).toISOString().replace(/[-:]|\.\d+/g, '');
  const leido = leer(['UID:a', 'SUMMARY:A', `DTSTART:${f(1)}`], ['UID:b', 'SUMMARY:B', `DTSTART:${f(2)}`]);
  const docs = AgendaCore.planImportar([], leido, 'Casa', AHORA).guardar;
  docs[0] = { ...docs[0], oculto: true };
  docs[1] = { ...docs[1], title: 'B cambiado', editado: true };
  assert.deepEqual(AgendaCore.planImportar(docs, leido, 'Casa', AHORA).guardar, []);
  assert.deepEqual(AgendaCore.proximos(docs, AHORA, 7).map(e => e.title), ['B cambiado'], 'lo oculto no se ve');
  const sinB = leer(['UID:a', 'SUMMARY:A', `DTSTART:${f(1)}`]);
  assert.deepEqual(AgendaCore.planImportar(docs, sinB, 'Casa', AHORA).quitar, [], 'lo editado no se quita');
});

test('Agenda: editar, ocultar, ajustes, Nexus y bloques', () => {
  const docs = [];
  els['evento-titulo'] = { value: 'Médico' };
  els['evento-inicio'] = { value: '2030-05-02T10:00' };
  els['evento-dura'] = { value: '30' };
  els['evento-lugar'] = { value: 'Centro' };
  let activo = true;
  const a = Object.assign(Object.create(methods), {
    state: { modulos: { events: docs }, settings: {} }, timer: {}, moduloActivo: () => activo,
    modVivos: () => a.state.modulos.events.filter(d => !d.deleted), modDocs: () => a.state.modulos.events,
    modGuardar(c, d) { const i = docs.findIndex(x => x.id === d.id); if (i >= 0) docs[i] = d; else docs.push(d); return d; },
    modBorrar(c, id) { const i = docs.findIndex(x => x.id === id); docs[i] = { id, deleted: true }; },
    showToast(m, fn) { a.aviso = m; a.deshacer = fn; }, saveState() {}, render() {}
  });
  a.crearEvento({ preventDefault() {} });
  assert.equal(docs.length, 1);
  assert.deepEqual([docs[0].place, (new Date(docs[0].end) - new Date(docs[0].start)) / 60000], ['Centro', 30]);
  a._agendaForm = { id: docs[0].id };
  const c = {};
  a.renderViewAgenda(c);
  els['evento-titulo'].value = 'Médico <i>';
  els['evento-dura'].value = 'dia';
  a.crearEvento({ preventDefault() {} });
  assert.equal(docs.length, 1);
  assert.ok(docs[0].allDay && docs[0].title === 'Médico <i>' && !docs[0].editado, 'a mano no se marca editado');
  assert.equal(a._agendaForm, null);
  a.deshacer();
  assert.equal(docs[0].title, 'Médico');

  docs.push({ ...AgendaCore.crear({ title: 'Importado', start: '2030-05-03T10:00', origin: 'Casa' }), id: 'icsx' });
  a.borrarEvento('icsx');
  assert.ok(docs[1].oculto && !docs[1].deleted, 'lo importado se oculta');
  a.deshacer();
  assert.ok(!docs[1].oculto);
  a.borrarEvento(docs[0].id);
  assert.ok(docs[0].deleted, 'lo apuntado a mano se borra');

  assert.deepEqual(a.ajustesAgenda(), { aviso: 15, nexus: true, inicio: 9, fin: 19, finde: false, capa: true });
  a.setAjusteAgenda('aviso', '30');
  a.setAjusteAgenda('nexus', false);
  assert.deepEqual(a.ajustesAgenda(), { aviso: 30, nexus: false, inicio: 9, fin: 19, finde: false, capa: true });
  assert.equal(a.agendaParaNexus(), false);

  const b = a.agendarBloque({ title: 'Foco', minutos: 60, desdeMs: new Date(2030, 4, 3, 9, 30).getTime() });
  assert.equal(new Date(b.start).getHours(), 11, 'después del importado de las 10');
  activo = false;
  assert.equal(a.agendarBloque({ title: 'Foco', minutos: 60 }), null);
});

test('Agenda: calendario conectado por dirección iCal', async () => {
  const docs = [];
  const futuro = new Date(Date.now() + 2 * 864e5).toISOString().replace(/[-:]|\.\d+/g, '');
  let respuesta = { status: 200, body: { activa: true, servicio: 'Google Calendar', ics: ics(['UID:g1', 'SUMMARY:Dentista', `DTSTART:${futuro}`]) } };
  const pedidas = [];
  globalThis.fetch = async (url, init = {}) => {
    if (String(url).includes('/google/')) return { ok: true, status: 204, json: async () => null }; // Google sin conectar
    pedidas.push(`${init.method || 'GET'} ${url}`);
    return { ok: respuesta.status < 300, status: respuesta.status, json: async () => respuesta.body };
  };
  const a = Object.assign(Object.create(methods), {
    API_BASE: '/api', backendAvailable: true,
    state: { modulos: { events: docs }, settings: {} }, timer: {}, moduloActivo: () => true,
    modVivos: () => a.state.modulos.events.filter(d => !d.deleted), modDocs: () => a.state.modulos.events,
    showToast(m) { a.aviso = m; }, saveState() {}, render() {}, programarAvisosAgenda() {}
  });
  const c = {};
  a._agendaMas = true;
  a._agendaSus = { activa: false, cifrado: true };
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Dirección secreta en formato iCal/);
  els['agenda-ical-url'] = { value: 'https://calendar.google.com/calendar/ical/x/private-y/basic.ics' };
  await a.conectarSuscripcionAgenda({ preventDefault() {} });
  assert.match(a.aviso, /Casa: 1 eventos.*Se actualizará solo/);
  assert.equal(a.modVivos()[0].title, 'Dentista');
  assert.equal(a.state.settings.agendaSusOrigen, 'Casa');
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Conectado a Google Calendar/);
  assert.doesNotMatch(String(c.innerHTML), /private-y/, 'la dirección no se enseña');

  // Sin forzar no vuelve a pedir antes de 15 min; forzado trae los cambios
  pedidas.length = 0;
  await a.refrescarSuscripcionAgenda();
  assert.equal(pedidas.length, 0);
  respuesta = { status: 200, body: { ics: ics(['UID:g1', 'SUMMARY:Dentista (cambiado)', `DTSTART:${futuro}`]) } };
  await a.refrescarSuscripcionAgenda(true);
  assert.deepEqual(pedidas, ['POST /api/agenda/suscripcion/leer']);
  assert.equal(a.modVivos()[0].title, 'Dentista (cambiado)');
  await a.refrescarSuscripcionAgenda(true);
  assert.match(a.aviso, /ya estaba al día/);
  respuesta = { status: 502, body: { error: 'No se pudo descargar el calendario. Se intentará más tarde.' } };
  await a.refrescarSuscripcionAgenda(true);
  assert.match(a.aviso, /más tarde/);
  assert.equal(a.modVivos().length, 1, 'un fallo no borra nada');

  // Desconectar quita lo que trajo y deja lo apuntado a mano
  a.state.modulos.events.push(AgendaCore.crear({ title: 'Mío', start: new Date(Date.now() + 864e5) }));
  respuesta = { status: 204, body: null };
  await a.quitarSuscripcionAgenda();
  assert.deepEqual(a.modVivos().map(d => d.title), ['Mío']);
  assert.match(a.aviso, /desconectado: se quitaron 1/);
  await a.refrescarSuscripcionAgenda();
  assert.equal(a._agendaSus.activa, false);
  delete globalThis.fetch;
});

test('Agenda: Google Calendar conectado (leer el principal y espejo en «Nexus»)', async () => {
  const futuro = new Date(Date.now() + 2 * 864e5).toISOString();
  const pedidas = [];
  let leer = { status: 200, body: { eventos: [{ id: 'gc1', title: 'Dentista', start: futuro, end: futuro, allDay: false, free: false, place: '' }], recortados: 0, nombre: 'Google Calendar' } };
  globalThis.fetch = async (url, init = {}) => {
    pedidas.push([`${init.method || 'GET'} ${url}`, init.body]);
    if (url.endsWith('/google/leer')) return { ok: leer.status < 300, status: leer.status, json: async () => leer.body };
    if (url.endsWith('/google/estado')) return { ok: true, status: 200, json: async () => ({ disponible: true, conectado: false, espejo: true }) };
    return { ok: true, status: 200, json: async () => ({}) };
  };
  const a = Object.assign(Object.create(methods), {
    API_BASE: '/api', backendAvailable: true,
    state: { modulos: { events: [] }, settings: {} }, timer: {}, moduloActivo: () => true,
    modVivos: () => a.state.modulos.events.filter(d => !d.deleted), modDocs: () => a.state.modulos.events,
    modGuardar(c, d) { a.state.modulos.events.push(d); return d; },
    showToast(m) { a.aviso = m; }, saveState() {}, render() {}
  });
  await a.cargarSuscripcionAgenda();
  const c = {};
  a._agendaMas = true;
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Conectar con Google/);
  assert.match(String(c.innerHTML), /O solo leer, con la dirección iCal/);

  await a.refrescarSuscripcionAgenda(true);
  assert.equal(a._google.conectado, true);
  assert.equal(a.modVivos()[0].origin, 'Google Calendar');
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Google Calendar conectado/);

  // Lo apuntado en Nexus va al espejo; lo que vino de Google, no
  a.guardarEvento({ title: 'Foco: informe', start: futuro, minutos: 60 });
  await a.enviarEspejoGoogle();
  const espejo = pedidas.filter(([p]) => p === 'POST /api/google/espejo').pop();
  assert.deepEqual(JSON.parse(espejo[1]).eventos.map(e => e.title), ['Foco: informe']);
  const n = pedidas.length;
  await a.enviarEspejoGoogle();
  assert.equal(pedidas.length, n, 'sin cambios no se reenvía');

  // Tareas dictadas a Gemini que el servidor ya dejó en Soltar: aviso y sincronización
  leer = { status: 200, body: { ...leer.body, tareas: 2 } };
  let sincronizado = false;
  a.syncWithBackend = async () => { sincronizado = true; };
  await a.refrescarSuscripcionAgenda(true);
  await new Promise(r => setTimeout(r, 5));
  assert.match(a.aviso, /2 tareas de Google en Soltar/);
  assert.ok(sincronizado);

  // Permiso retirado: se avisa y se vuelve a ofrecer conectar
  leer = { status: 409, body: { error: 'Google retiró el permiso. Vuelve a conectar Google.', reconectar: true } };
  await a.refrescarSuscripcionAgenda(true);
  assert.match(a.aviso, /retiró el permiso/);
  assert.equal(a._google.conectado, false);

  // Desconectar quita lo futuro que vino de Google y deja lo propio
  a._google.conectado = true;
  await a.desconectarGoogle();
  assert.deepEqual(a.modVivos().map(e => e.title), ['Foco: informe']);
  delete globalThis.fetch;
});
