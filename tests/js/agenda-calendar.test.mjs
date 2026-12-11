// Agenda, ronda 2 y lo mejor de Google Calendar: series propias, hueco realista, carga del día,
// bloques que chocan, avisos a 30 días, Deshacer al agendar y Nexus con fechas locales.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const methods = {};
const els = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.assign(methods, m),
  ModulosCore: require('../../js/modulos-core.js'),
  document: { getElementById: id => els[id] || null }
});
const AgendaCore = globalThis.AgendaCore = require('../../js/app/modulos/agenda.js');
const BuscarCore = globalThis.BuscarCore = require('../../js/app/features/buscar.js');

const H = 3600e3;
const local = (m, d, h = 0, min = 0) => new Date(2026, m - 1, d, h, min).getTime();
const iso = ms => new Date(ms).toISOString();
const ev = (title, ini, minutos = 60, extra = {}) => ({ ...AgendaCore.crear({ title, start: iso(ini), end: iso(ini + minutos * 60000), ...extra }), ...extra });
const resumen = lista => lista.map(e => { const d = new Date(e.start); return `${d.getMonth() + 1}/${d.getDate()} ${d.getHours()}:${String(d.getMinutes()).padStart(2, '0')}`; });

test('series propias: reglas del formulario, fechas en hora local y fechas quitadas', () => {
  const martes = local(12, 1, 18);
  assert.equal(AgendaCore.reglaRepite('laborables', martes), 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR');
  assert.equal(AgendaCore.reglaRepite('mesdia', local(12, 8)), 'FREQ=MONTHLY;BYDAY=2TU');
  assert.equal(AgendaCore.reglaRepite('mesdia', local(12, 29)), 'FREQ=MONTHLY;BYDAY=-1TU', 'la última semana es «el último»');
  assert.equal(AgendaCore.textoRepite('FREQ=MONTHLY;BYDAY=-1TU'), 'Cada mes, el último martes');
  assert.equal(AgendaCore.claveRepite('FREQ=WEEKLY;INTERVAL=2'), 'otra');
  assert.deepEqual(AgendaCore.crear({ title: 'x', start: iso(martes), enlace: { tipo: 'lista', id: 'i1' } }).enlace, { tipo: 'lista', id: 'i1' });
  assert.equal(AgendaCore.crear({ title: 'x', start: iso(martes), rrule: 'FREQ=MONTHLY;BYWEEKNO=3' }).rrule, undefined, 'una regla que no se sabe repetir no se guarda');

  const gym = ev('Gym', martes, 60, { rrule: 'FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR' });
  assert.deepEqual(resumen(AgendaCore.proximos([gym], local(12, 1, 12), 7)), ['12/1 18:00', '12/2 18:00', '12/3 18:00', '12/4 18:00', '12/7 18:00']);
  // Cambio de hora (marzo): la serie sigue a las 18:00 de aquí
  const marzo = AgendaCore.proximos([gym], local(3, 27, 12), 4);
  assert.ok(marzo.every(e => new Date(e.start).getHours() === 18));

  const segunda = AgendaCore.proximos([gym], local(12, 1, 12), 7)[1];
  assert.equal(segunda.serie, gym.id);
  assert.deepEqual(AgendaCore.porId([gym], segunda.id).start, segunda.start, 'una fecha de una serie se encuentra por su id');
  const q = AgendaCore.planQuitar([gym], segunda);
  assert.deepEqual([q.borrar, q.guardar[0].exdates], [[], [segunda.inicio]]);
  assert.deepEqual(resumen(AgendaCore.proximos(q.guardar, local(12, 1, 12), 3)), ['12/1 18:00', '12/3 18:00']);

  const solo = AgendaCore.planSoloEste([gym], segunda, AgendaCore.crear({ ...segunda, start: iso(local(12, 2, 20)), end: iso(local(12, 2, 21)), rrule: '' }));
  assert.equal(solo.creado.rrule, undefined);
  assert.deepEqual(resumen(AgendaCore.proximos(solo.guardar, local(12, 1, 12), 3)), ['12/1 18:00', '12/2 20:00', '12/3 18:00']);
});

test('hueco libre: sin fines de semana, sin días enteros ocupados y null si no cabe', () => {
  const viernesLleno = [ev('Trabajo', local(12, 4, 9), 600)];
  const lunes = new Date(AgendaCore.primerHueco(viernesLleno, local(12, 4, 8), 60));
  assert.deepEqual([lunes.getDay(), lunes.getHours()], [1, 9], 'viernes lleno: el lunes, no el sábado');
  const sabado = new Date(AgendaCore.primerHueco(viernesLleno, local(12, 4, 8), 60, { finde: true }));
  assert.equal(sabado.getDay(), 6, 'con «también fines de semana», el sábado');
  const vacaciones = [{ ...ev('Vacaciones', local(12, 7), 3 * 24 * 60), allDay: true }];
  assert.equal(new Date(AgendaCore.primerHueco(vacaciones, local(12, 7, 8), 60)).getDate(), 10, 'tres días de vacaciones se saltan');
  const cumple = [{ ...ev('Cumple de Ana', local(12, 7), 24 * 60), allDay: true, free: true }];
  assert.equal(new Date(AgendaCore.primerHueco(cumple, local(12, 7, 8), 60)).getDate(), 7, 'lo de todo el día marcado libre no bloquea');
  assert.equal(new Date(AgendaCore.primerHueco([], local(12, 7, 8), 60, { inicio: 15, fin: 20 })).getHours(), 15);
  const todo = Array.from({ length: 30 }, (_, i) => ({ ...ev('x', local(12, 1 + i), 24 * 60), allDay: true }));
  assert.equal(AgendaCore.primerHueco(todo, local(12, 1, 8), 60), null);
  const bloque = ev('Foco', local(12, 7, 9), 60, { tipo: 'bloque' });
  assert.equal(new Date(AgendaCore.primerHueco([bloque], local(12, 7, 8), 60, { excluir: bloque.id })).getHours(), 9, 'el bloque que se mueve no se cuenta');
});

test('avisos a 30 días, texto propio para bloques, carga del día y choques', () => {
  const ahora = local(12, 1, 12);
  const lejos = ev('Notario', ahora + 20 * 24 * H);
  assert.equal(AgendaCore.avisos([lejos], ahora).length, 2, 'una cita a 20 días también avisa');
  assert.equal(AgendaCore.avisos([ev('Muy lejos', ahora + 40 * 24 * H)], ahora).length, 0);
  const foco = ev('⚡ Informe', ahora + 2 * H, 60, { tipo: 'bloque' });
  assert.match(AgendaCore.avisos([foco], ahora)[1].body, /Empieza tu bloque de foco/);
  assert.match(AgendaCore.avisos([ev('Dentista', ahora + 2 * H)], ahora)[1].body, /Hora de moverte/);
  const semanal = ev('Clase', ahora + 3 * H, 60, { rrule: 'FREQ=WEEKLY' });
  assert.equal(AgendaCore.avisos([semanal], ahora).length, 10, 'cinco semanas de una serie, dos avisos cada una');

  const dia = [ev('a', local(12, 2, 9), 120), ev('b', local(12, 2, 10), 120), ev('libre', local(12, 2, 15), 60, { free: true })];
  assert.equal(AgendaCore.carga(dia, local(12, 2, 12)), 180, 'lo que se solapa no cuenta dos veces y lo libre no cuenta');

  const cita = ev('Reunión', local(12, 2, 10, 30), 60);
  assert.deepEqual(AgendaCore.choques([foco, ev('⚡ Leer', local(12, 2, 10), 60, { tipo: 'bloque' })], cita, ahora).map(x => x.title), ['⚡ Leer']);
  assert.deepEqual(AgendaCore.choques([ev('⚡ Leer', local(12, 2, 10), 60, { tipo: 'bloque' })], { ...cita, free: true }, ahora), []);
  assert.deepEqual([AgendaCore.duraTexto(480), AgendaCore.duraTexto(1440), AgendaCore.duraTexto(90), AgendaCore.duraTexto(150)], ['8 h', '1 día', '90 min', '2 h 30 min']);
});

test('reimportar purga lo importado que acabó hace más de 60 días', () => {
  const ahora = local(12, 1, 12);
  const viejo = { ...ev('Viejo', ahora - 90 * 24 * H), origin: 'Casa' };
  const reciente = { ...ev('Reciente', ahora - 10 * 24 * H), origin: 'Casa' };
  const aMano = ev('A mano', ahora - 90 * 24 * H);
  const plan = AgendaCore.planImportar([viejo, reciente, aMano], { eventos: [], recortados: 0 }, 'Casa', ahora);
  assert.deepEqual(plan.quitar, [viejo.id]);
});

test('.ics descargado: escapa ; , y \\ y pliega a 75 octetos', () => {
  assert.equal(AgendaCore.escICS('a;b,c\\d\ne'), 'a\\;b\\,c\\\\d\\ne');
  const linea = AgendaCore.lineaICS(`SUMMARY:${'ñ'.repeat(80)}`);
  const partes = linea.split('\r\n');
  assert.ok(partes.length > 1 && partes.slice(1).every(p => p.startsWith(' ')));
  assert.ok(partes.every(p => new TextEncoder().encode(p).length <= 75));
  assert.equal(partes.map((p, i) => (i ? p.slice(1) : p)).join(''), `SUMMARY:${'ñ'.repeat(80)}`);
  const src = readFileSync(new URL('../../js/app/features/ia-nexus.js', import.meta.url), 'utf8');
  assert.doesNotMatch(src, /Hive Brain\/\/|@hive-brain/);
});

function appAgenda(docs = []) {
  const a = Object.assign(Object.create(methods), {
    state: { modulos: { events: docs }, settings: {} }, timer: {}, moduloActivo: () => true, vista: null,
    modVivos: () => docs.filter(d => !d.deleted), modDocs: () => docs,
    modGuardar(c, d) { const i = docs.findIndex(x => x.id === d.id); if (i >= 0) docs[i] = d; else docs.push(d); return d; },
    modBorrar(c, id) { const i = docs.findIndex(x => x.id === id); docs[i] = { id, deleted: true }; },
    showToast(m, fn, texto) { a.aviso = m; a.accionAviso = fn; a.textoAviso = texto; }, saveState() {}, render() {},
    navigate(v) { a.vista = v; }, programarAvisosAgenda() {}
  });
  return a;
}
const rellenar = (campos) => Object.entries(campos).forEach(([k, v]) => { els[`evento-${k}`] = { value: v }; });

test('ficha: crear una serie, cambiar solo una fecha o todas, quitar una fecha y la serie', () => {
  const docs = [];
  const a = appAgenda(docs);
  const lunes = new Date(Date.now() + 7 * 24 * H);
  lunes.setHours(10, 0, 0, 0);
  rellenar({ titulo: 'Terapia', inicio: AgendaCore.paraInput(lunes.getTime()), dura: '60', lugar: '', repite: 'semana' });
  a.crearEvento({ preventDefault() {} });
  assert.equal(docs[0].rrule, 'FREQ=WEEKLY');
  assert.match(a.aviso, /cada semana/);
  const fechas = AgendaCore.proximos(docs, Date.now(), 30);
  assert.ok(fechas.length >= 3);

  // Solo esta fecha: la serie sigue y aparece un evento suelto
  a._agendaForm = { id: fechas[1].id };
  const c = {};
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /Guardar solo este/);
  assert.match(String(c.innerHTML), /Quitar toda la serie/);
  const nueva = new Date(fechas[1].start).getTime() + 2 * H;
  rellenar({ titulo: 'Terapia (otra hora)', inicio: AgendaCore.paraInput(nueva), repite: 'semana' });
  a.crearEvento({ preventDefault() {} });
  assert.equal(docs.length, 2);
  assert.deepEqual(docs[0].exdates, [fechas[1].inicio]);
  assert.equal(docs[1].title, 'Terapia (otra hora)');
  assert.equal(docs[1].rrule, undefined);
  a.accionAviso();
  assert.equal(docs[0].exdates, undefined, 'Deshacer devuelve la serie como estaba');
  assert.ok(docs[1].deleted);

  // Todas: mover una fecha 30 min mueve la serie entera
  a._agendaForm = { id: fechas[2].id };
  rellenar({ titulo: 'Terapia', inicio: AgendaCore.paraInput(new Date(fechas[2].start).getTime() + 30 * 60000), repite: 'semana' });
  a.crearEvento(null, 'serie');
  assert.equal(new Date(docs[0].start).getMinutes(), 30);
  assert.ok(AgendaCore.proximos(docs, Date.now(), 30).every(e => new Date(e.start).getMinutes() === 30));

  // ✕ en una fecha: solo esa
  const otra = AgendaCore.proximos(docs, Date.now(), 30)[0];
  a.borrarEvento(otra.id);
  assert.match(a.aviso, /solo este día/);
  assert.equal(docs[0].exdates.length, 1);
  a.quitarSerie(docs[0].id);
  assert.ok(docs[0].deleted);
  a.accionAviso();
  assert.ok(!docs[0].deleted && docs[0].rrule);
});

test('ficha: un evento de varios días sigue siéndolo al editarlo y la duración se lee en horas', () => {
  const ini = new Date(Date.now() + 3 * 24 * H);
  ini.setHours(0, 0, 0, 0);
  const turno = new Date(Date.now() + 24 * H).setHours(9, 0, 0, 0);
  const docs = [{ ...ev('Congreso', ini.getTime(), 3 * 24 * 60), allDay: true, origin: 'Trabajo' }, ev('Turno', turno, 480)];
  const a = appAgenda(docs);
  a._agendaForm = { id: docs[0].id };
  rellenar({ titulo: 'Congreso (Madrid)', inicio: AgendaCore.paraInput(ini.getTime()), dura: 'dia', lugar: '', repite: '' });
  a.crearEvento({ preventDefault() {} });
  assert.equal((new Date(docs[0].end) - new Date(docs[0].start)) / (24 * H), 3);
  assert.ok(docs[0].editado);
  a._agendaForm = { id: docs[1].id };
  const c = {};
  a.renderViewAgenda(c);
  assert.match(String(c.innerHTML), /<option value="480" selected>8 h<\/option>/);
  assert.match(String(c.innerHTML), /8 h ocupadas, día cargado/);
});

test('agendar con un toque: Deshacer en el aviso, sin hueco ofrece elegir la hora y los choques se mueven', () => {
  const docs = [];
  const a = appAgenda(docs);
  const b = a.agendarBloque({ title: '⚡ Informe', minutos: 60, nota: 'detalles' });
  assert.equal(b.tipo, 'bloque');
  assert.equal(b.nota, 'detalles');
  a.avisarBloqueAgendado(b);
  assert.equal(a.textoAviso, 'Deshacer');
  a.accionAviso();
  assert.ok(docs[0].deleted && a.aviso === 'Quitado de la agenda.');

  const lleno = Array.from({ length: 20 }, (_, i) => ({ ...ev('Viaje', new Date(new Date().setHours(0, 0, 0, 0)).getTime() + i * 24 * H, 24 * 60), allDay: true }));
  docs.push(...lleno);
  assert.equal(a.agendarBloque({ title: 'Foco', minutos: 90 }), false);
  assert.match(a.aviso, /No veo un hueco de 90 min/);
  assert.equal(a.textoAviso, 'Elegir hora');
  a.accionAviso();
  assert.equal(a.vista, 'mod-agenda');
  assert.deepEqual([a._agendaForm.title, a._agendaForm.minutos, a._agendaForm.tipo], ['Foco', 90, 'bloque']);
  docs.length = 0;

  const foco = a.agendarBloque({ title: '⚡ Leer', minutos: 60, inicioMs: Date.now() + 26 * H });
  a.guardarEvento({ title: 'Médico', start: new Date(new Date(foco.start).getTime() + 15 * 60000).toISOString(), minutos: 30 });
  assert.match(a.aviso, /Choca con tu bloque «⚡ Leer»/);
  a.accionAviso();
  const movido = docs.find(d => d.id === foco.id);
  assert.ok(new Date(movido.start).getTime() !== new Date(foco.start).getTime());
  assert.equal(AgendaCore.choques(docs, docs.find(d => d.title === 'Médico')).length, 0);
  a.accionAviso();
  assert.equal(docs.find(d => d.id === foco.id).start, foco.start, 'mover el bloque se deshace');
});

test('buscador: no enseña eventos pasados y abre el evento', () => {
  const state = { modulos: { events: [ev('Pasado', Date.now() - 48 * H), ev('Futuro', Date.now() + 48 * H), ev('Clase', Date.now() - 400 * H, 60, { rrule: 'FREQ=WEEKLY' })] } };
  const r = BuscarCore.indice(state, id => id === 'agenda');
  assert.deepEqual(r.map(x => x.texto), ['Futuro', 'Clase']);
  assert.equal(r[0].ir[0], 'abrirEventoAgenda');
  assert.match(r[1].extra, /se repite/);
});

// ---------------- Nexus ----------------
const src = readFileSync(new URL('../../js/app/features/jarvis.js', import.meta.url), 'utf8');
const jm = {};
const almacen = new Map();
new Function('defineAppMethods', 'localStorage', 'html', 'accion', 'NotasCore', 'PasosCore', 'HabitosCore', 'PersonasCore', 'FinanzasCore', 'CapturaParser', 'AgendaCore', 'BuscarCore', 'FocoCore', src)(
  m => Object.assign(jm, m), { getItem: k => almacen.get(k) ?? null, setItem: (k, v) => almacen.set(k, String(v)), removeItem: k => almacen.delete(k) },
  ui.html, ui.accion, require('../../js/notas-core.js'), require('../../js/pasos-core.js'), {}, {}, {}, require('../../js/captura-parser.js'), AgendaCore, BuscarCore, require('../../js/foco-core.js'));

function nexus(docs, compartir = true) {
  const app = Object.assign(Object.create(jm), {
    state: { projects: [], pensadero: [], notas: [], settings: { agenda: { nexus: compartir } }, modulos: { events: docs } },
    moduloActivo: id => id === 'agenda', modVivos: () => docs.filter(d => !d.deleted),
    modGuardar(c, d) { const i = docs.findIndex(x => x.id === d.id); if (i >= 0) docs[i] = d; else docs.push(d); return d; },
    modBorrar(c, id) { const i = docs.findIndex(x => x.id === id); docs[i] = { id, deleted: true }; },
    guardarEvento: d => { const e = AgendaCore.crear({ ...d, end: d.start && new Date(new Date(d.start).getTime() + d.minutos * 60000).toISOString(), rrule: AgendaCore.reglaRepite(d.repite, new Date(d.start).getTime()) }); if (e) docs.push(e); return e; },
    formatDue: s => s.slice(0, 10), saveState() {}, render() {}, renderJarvisLog() {}
  });
  return app;
}
const correr = (app, name, input) => app.runJarvisTool({ id: 'x', name, input });

test('Nexus: fechas locales, quitar sin que vuelva al reimportar, mover y apuntar series', () => {
  const manana = new Date(Date.now() + 24 * H);
  manana.setHours(0, 0, 0, 0);
  const docs = [{ ...ev('Puente', manana.getTime(), 24 * 60), allDay: true }, { ...ev('Dentista', manana.getTime() + 10 * H), origin: 'Casa' }];
  const app = nexus(docs);
  const visto = correr(app, 'ver_agenda', { dias: 3 }).content;
  const diaLocal = manana.toLocaleDateString('es-ES', { weekday: 'long', day: 'numeric', month: 'long' });
  assert.ok(visto.includes(`Puente: ${diaLocal} (todo el día)`), visto);
  assert.match(visto, /Dentista: .*, 10:00 a 11:00/);
  assert.doesNotMatch(visto, /\d{4}-\d\d-\d\dT/, 'sin ISO en UTC');

  assert.match(correr(app, 'mover_evento', { titulo: 'dentista', cuando: new Date(manana.getTime() + 18 * H).toISOString(), minutos: null }).content, /Movido: Dentista, ahora .*18:00 a 19:00/);
  assert.ok(docs[1].editado, 'lo importado y movido no se pisa al reimportar');
  app.deshacerJarvis();
  assert.equal(new Date(docs[1].start).getHours(), 10);

  correr(app, 'quitar_evento', { titulo: 'Dentista' });
  assert.ok(docs[1].oculto && !docs[1].deleted, 'lo importado se oculta, no se borra');

  assert.match(correr(app, 'apuntar_evento', { titulo: 'Yoga', cuando: new Date(manana.getTime() + 19 * H).toISOString(), minutos: 60, repite: 'semana' }).content, /En la agenda: Yoga/);
  assert.equal(docs.at(-1).rrule, 'FREQ=WEEKLY');
  const segunda = AgendaCore.proximos(docs, Date.now(), 10).filter(e => e.title === 'Yoga')[1];
  assert.match(correr(app, 'mover_evento', { titulo: 'yoga', cuando: new Date(new Date(segunda.start).getTime() + H).toISOString(), minutos: 30 }).content, /Movido: Yoga/);
  const yogas = AgendaCore.proximos(docs, Date.now(), 10).filter(e => e.title === 'Yoga');
  assert.equal(yogas.length, 2, 'la primera fecha se movió sola; la serie sigue');
});

test('Nexus: con la agenda sin compartir sigue pudiendo apuntar, no ver', () => {
  const docs = [ev('Secreto', Date.now() + 2 * H)];
  const app = nexus(docs, false);
  const ctx = app.jarvisContext(true);
  assert.doesNotMatch(ctx, /Secreto/);
  assert.match(ctx, /Agenda: encendida .*sí puedes apuntar citas/);
  assert.equal(correr(app, 'ver_agenda', {}).is_error, true);
  assert.equal(correr(app, 'mover_evento', { titulo: 'Secreto', cuando: new Date().toISOString(), minutos: null }).is_error, true);
  assert.match(correr(app, 'apuntar_evento', { titulo: 'Cita', cuando: new Date(Date.now() + 5 * H).toISOString(), minutos: 30, repite: null }).content, /En la agenda: Cita/);
  const py = readFileSync(new URL('../../jarvis.py', import.meta.url), 'utf8');
  assert.match(py, /"mover_evento"/);
  assert.doesNotMatch(py, /Solo si el contexto muestra la agenda\.",\n\s+"input_schema": _obj\(\{\n\s+"titulo": \{"type": "string"\},\n\s+"cuando": \{"type": "string", "description": "Inicio/);
});
