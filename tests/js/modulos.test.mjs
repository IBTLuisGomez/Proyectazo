// Módulos opcionales (Fases 21-24): registro, mezcla entre dispositivos, Hábitos, Personas y Finanzas.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const ModulosCore = require('../../js/modulos-core.js');
const HabitosCore = require('../../js/app/modulos/habitos.js');
const PersonasCore = require('../../js/app/modulos/personas.js');
const FinanzasCore = require('../../js/app/modulos/finanzas.js');

const DIA = 864e5;
const T = n => `2026-01-01T${String(10 + n).padStart(2, '0')}:00:00.000Z`;
// Viernes 27 de noviembre de 2026, a mediodía (hora local)
const AHORA = new Date(2026, 10, 27, 12, 0, 0).getTime();
const clave = n => HabitosCore.claveDia(AHORA - n * DIA);

// ---------------- Registro y mezcla ----------------
test('registro: ids únicos, colecciones conocidas y apagado por defecto', t => {
  // El registro es global: se guardan los módulos reales (cargados más abajo) y se devuelven al terminar
  const reales = ModulosCore.lista();
  t.after(() => { ModulosCore.reiniciar(); reales.forEach(m => ModulosCore.registrar(m)); });
  ModulosCore.reiniciar();
  const m = ModulosCore.registrar({ id: 'habitos', nombre: 'Hábitos', icono: '🌱', coleccion: 'habits', render: 'renderViewHabitos' });
  assert.equal(m.vista, 'mod-habitos');
  assert.throws(() => ModulosCore.registrar({ id: 'habitos' }), /duplicado/);
  assert.throws(() => ModulosCore.registrar({ id: 'X y' }), /id válido/);
  assert.throws(() => ModulosCore.registrar({ id: 'otro', coleccion: 'secretos' }), /desconocida/);
  ModulosCore.registrar({ id: 'siempre', activoPorDefecto: true });
  assert.deepEqual(ModulosCore.vistas(), ['mod-habitos'], 'sin ficha no hay vista');
  assert.equal(ModulosCore.activo({}, 'habitos'), false);
  assert.equal(ModulosCore.activo({ modulos: { habitos: true } }, 'habitos'), true);
  assert.equal(ModulosCore.activo({ modulos: { siempre: false } }, 'siempre'), false);
  assert.equal(ModulosCore.activo(undefined, 'siempre'), true);
  assert.equal(ModulosCore.activo({}, 'no-existe'), false);
  assert.equal(ModulosCore.porVista('mod-habitos').id, 'habitos');
});

test('mezcla: gana el documento más reciente y lo borrado no resucita', () => {
  const local = [{ id: 'a', name: 'Agua', updatedAt: T(1) }, { id: 'b', name: 'Leer', updatedAt: T(3) }];
  const remoto = [{ id: 'a', name: 'Agua con limón', updatedAt: T(2) }, { id: 'b', deleted: true, updatedAt: T(2) }, { id: 'c', name: 'Nuevo', updatedAt: T(1) }];
  const out = ModulosCore.mezclar(local, remoto);
  assert.deepEqual(out.map(d => [d.id, d.name]), [['a', 'Agua con limón'], ['b', 'Leer'], ['c', 'Nuevo']]);
  const borrado = ModulosCore.mezclar(local, [{ id: 'b', deleted: true, updatedAt: T(4) }]);
  assert.equal(ModulosCore.vivos(borrado).length, 1);
  assert.equal(ModulosCore.mezclar(borrado, local).find(d => d.id === 'b').deleted, true, 'una copia vieja no lo devuelve');
});

test('mezcla de marcas: cada día por separado', () => {
  const movil = { id: 'h', name: 'Agua', updatedAt: T(3), marks: { '2026-01-02': { done: true, at: T(3) } } };
  const pc = { id: 'h', name: 'Agua', updatedAt: T(2), marks: { '2026-01-01': { done: true, at: T(2) }, '2026-01-02': { done: false, at: T(1) } } };
  for (const [a, b] of [[movil, pc], [pc, movil]]) {
    const [h] = ModulosCore.mezclar([a], [b]);
    assert.deepEqual(h.marks, { '2026-01-01': { done: true, at: T(2) }, '2026-01-02': { done: true, at: T(3) } });
  }
});

test('lo cambiado desde la última sincronización, solo de colecciones conocidas', () => {
  const estado = { habits: [{ id: 'a', updatedAt: T(1) }, { id: 'b', updatedAt: T(5) }], otra: [{ id: 'x', updatedAt: T(9) }], energy: [] };
  assert.deepEqual(ModulosCore.cambiados(estado, new Date(T(2)).getTime()), { habits: [{ id: 'b', updatedAt: T(5) }] });
  assert.equal(ModulosCore.cambiados(estado, 0).habits.length, 2);
  const mezclado = ModulosCore.mezclarEstado({ habits: [{ id: 'a', updatedAt: T(1) }] }, { habits: [{ id: 'z', updatedAt: T(1) }], intruso: [{ id: 'q' }] });
  assert.deepEqual(mezclado.habits.map(d => d.id), ['a', 'z']);
  assert.deepEqual(mezclado.people, []);
  assert.equal(mezclado.intruso, undefined);
});

// ---------------- Hábitos ----------------
test('hábitos: crear, días que toca y marcar', () => {
  assert.equal(HabitosCore.crear({ name: '  ' }), null);
  const h = HabitosCore.crear({ name: ' Agua ', days: [1, 3, 5, 9, '5'] }, T(0));
  assert.deepEqual([h.name, h.emoji, h.days], ['Agua', '🌱', [1, 3, 5]]);
  assert.deepEqual(HabitosCore.crear({ name: 'x', days: [0, 1, 2, 3, 4, 5, 6] }).days, [], 'los siete días es «todos»');
  assert.equal(HabitosCore.toca(h, AHORA), true, 'el 27-11-2026 es viernes');
  assert.equal(HabitosCore.toca(h, AHORA + DIA), false);
  const m = HabitosCore.marcar(h, clave(0), true, new Date(AHORA).toISOString());
  assert.equal(HabitosCore.hecho(m, clave(0)), true);
  assert.equal(HabitosCore.hecho(h, clave(0)), false, 'no muta el original');
  assert.equal(HabitosCore.textoDias(h), 'L · X · V');
  assert.equal(HabitosCore.textoDias({ days: [] }), 'Todos los días');
});

test('racha flexible: un día sin hacerlo no la rompe, dos seguidos sí', () => {
  const con = dias => ({ days: [], marks: Object.fromEntries(dias.map(n => [clave(n), { done: true, at: T(0) }])) });
  assert.equal(HabitosCore.racha(con([0, 1, 2]), AHORA), 3);
  assert.equal(HabitosCore.racha(con([1, 2, 3]), AHORA), 3, 'hoy aún sin hacer no cuenta en contra');
  assert.equal(HabitosCore.racha(con([0, 1, 3, 4]), AHORA), 4, 'un hueco se perdona');
  assert.equal(HabitosCore.racha(con([0, 1, 4, 5]), AHORA), 2, 'dos huecos seguidos la cortan');
  assert.equal(HabitosCore.racha(con([]), AHORA), 0);
  // Solo lunes, miércoles y viernes: los días que no tocan no cuentan como fallo
  const lmv = { days: [1, 3, 5], marks: Object.fromEntries([0, 2, 4, 7].map(n => [clave(n), { done: true, at: T(0) }])) };
  assert.equal(HabitosCore.racha(lmv, AHORA), 4);
  assert.equal(HabitosCore.hechosEn(con([0, 1, 3, 9]), AHORA, 7), 3);
  const mapa = HabitosCore.mapa(con([0, 27]), AHORA, 28);
  assert.equal(mapa.length, 28);
  assert.deepEqual([mapa[0].done, mapa[1].done, mapa[27].done], [true, false, true]);
});

test('hábitos pendientes hoy y búsqueda por nombre', () => {
  const agua = HabitosCore.marcar(HabitosCore.crear({ name: 'Agua' }), clave(0), true);
  const leer = HabitosCore.crear({ name: 'Leer 10 páginas' });
  const sabado = HabitosCore.crear({ name: 'Mercado', days: [6] });
  const borrado = { ...HabitosCore.crear({ name: 'Viejo' }), deleted: true };
  assert.deepEqual(HabitosCore.pendientesHoy([agua, leer, sabado, borrado], AHORA).map(h => h.name), ['Leer 10 páginas']);
  assert.equal(HabitosCore.buscar([agua, leer], 'leer').name, 'Leer 10 páginas');
  assert.equal(HabitosCore.buscar([agua, leer], 'AGUA').name, 'Agua');
  assert.equal(HabitosCore.buscar([agua, borrado], 'viejo'), null);
});

// ---------------- Personas ----------------
test('personas: contacto pendiente y cumpleaños cercanos', () => {
  const hace = n => new Date(AHORA - n * DIA).toISOString();
  const ana = PersonasCore.crear({ name: 'Ana', everyDays: 30, lastContactAt: hace(45) }, hace(100));
  const luis = PersonasCore.crear({ name: 'Luis', everyDays: 30, lastContactAt: hace(10) }, hace(100));
  const eva = PersonasCore.crear({ name: 'Eva', birthday: '2001-11-30', everyDays: 7, lastContactAt: hace(60) }, hace(100));
  const sin = PersonasCore.crear({ name: 'Sin aviso', everyDays: 5, lastContactAt: hace(400) }, hace(500));
  assert.equal(eva.birthday, '11-30');
  assert.equal(sin.everyDays, 0, 'solo los intervalos ofrecidos');
  assert.equal(PersonasCore.limpiarCumple('13-40'), '');
  assert.equal(PersonasCore.diasSinContacto(ana, AHORA), 45);
  assert.equal(PersonasCore.tocaContactar(ana, AHORA), true);
  assert.equal(PersonasCore.tocaContactar(luis, AHORA), false);
  assert.equal(PersonasCore.diasParaCumple(eva, AHORA), 3);
  assert.equal(PersonasCore.diasParaCumple({ birthday: '11-27' }, AHORA), 0);
  assert.equal(PersonasCore.diasParaCumple({ birthday: '11-26' }, AHORA), 364);
  const s = PersonasCore.sugerencias([ana, luis, eva, sin], AHORA);
  assert.deepEqual(s.map(x => [x.id === eva.id ? 'eva' : 'ana', x.tipo]), [['eva', 'cumple'], ['ana', 'contacto']]);
  assert.match(s[0].texto, /Cumpleaños de Eva en 3 días/);
  assert.match(s[1].texto, /¿Le escribes a Ana\? La última vez fue hace mes y medio/);
  const despues = PersonasCore.registrarContacto(ana, new Date(AHORA).toISOString());
  assert.equal(PersonasCore.tocaContactar(despues, AHORA), false);
  assert.equal(PersonasCore.buscar([ana, luis], 'lu').name, 'Luis');
});

test('personas: Nexus no se equivoca de persona y las fechas raras no se cuelan', () => {
  const ana = PersonasCore.crear({ name: 'Ana' });
  const mariana = PersonasCore.crear({ name: 'Mariana' });
  const anaG = PersonasCore.crear({ name: 'Ana García' });
  const juan = PersonasCore.crear({ name: 'Juan' });
  assert.equal(PersonasCore.buscar([mariana], 'ana'), null, '«ana» no es Mariana');
  assert.equal(PersonasCore.buscar([juan], 'Juanito'), null, '«Juanito» no es Juan');
  assert.equal(PersonasCore.buscar([ana, anaG, mariana], 'ana').name, 'Ana', 'el nombre exacto gana');
  assert.equal(PersonasCore.buscar([anaG, mariana], 'Ana').name, 'Ana García');
  assert.equal(PersonasCore.buscar([anaG, PersonasCore.crear({ name: 'Ana López' })], 'ana'), null, 'dos que encajan: pregunta');
  assert.match(PersonasCore.noEncontrada([anaG, PersonasCore.crear({ name: 'Ana López' })], 'ana'), /Ana García, Ana López\. ¿Cuál\?/);
  assert.equal(PersonasCore.buscar([PersonasCore.crear({ name: 'José' })], 'jose').name, 'José', 'sin acentos también');
  assert.ok(PersonasCore.repetida([ana], ' ANA '));
  assert.equal(PersonasCore.repetida([ana], 'Ana', ana.id), null, 'editarse a sí misma no es repetir');

  assert.equal(PersonasCore.limpiarCumple('02-31'), '');
  assert.equal(PersonasCore.limpiarCumple('04-31'), '');
  assert.equal(PersonasCore.limpiarCumple('02-29'), '02-29');
  // 2027 no es bisiesto: el 29 de febrero se celebra el 28
  assert.equal(PersonasCore.diasParaCumple({ birthday: '02-29' }, new Date(2027, 1, 28, 12).getTime()), 0);
  assert.equal(PersonasCore.crear({ name: 'X', everyDays: 365 }).everyDays, 365);
  assert.equal(PersonasCore.limpiarTelefono('+52 (55) 1234-5678'), '+525512345678');
  assert.equal(PersonasCore.limpiarTelefono('llámame'), '');
  assert.deepEqual(PersonasCore.enlaces({ phone: '+525512345678' }), { llamar: 'tel:+525512345678', whatsapp: 'https://wa.me/525512345678', sms: 'sms:+525512345678' });
  assert.equal(PersonasCore.enlaces({ phone: '55 1234 5678' }, 'es-MX').whatsapp, 'https://wa.me/525512345678', 'número local: se pone el prefijo del país');
  assert.equal(PersonasCore.enlaces({ phone: '612 345 678' }, 'es-ES').whatsapp, 'https://wa.me/34612345678');
  assert.equal(PersonasCore.enlaces({ phone: '612 345 678' }, 'es').whatsapp, 'https://wa.me/612345678', 'sin región, tal cual');
  assert.equal(PersonasCore.haceTexto(0), 'hoy');
  assert.equal(PersonasCore.haceTexto(1), 'ayer');
  assert.equal(PersonasCore.enlaces({ phone: '' }), null);
});

test('personas: «Más tarde», última vez al añadir y avisos de cumpleaños', () => {
  const hace = n => new Date(AHORA - n * DIA).toISOString();
  const ana = PersonasCore.crear({ name: 'Ana', everyDays: 30, lastContactAt: PersonasCore.contactoHace(200, AHORA) }, hace(1));
  assert.equal(PersonasCore.tocaContactar(ana, AHORA), true, 'dijo «hace mucho» al añadirla: avisa ya');
  assert.equal(PersonasCore.contactoHace('', AHORA), null);
  const pospuesta = PersonasCore.posponer(ana, 3, AHORA);
  assert.equal(PersonasCore.sugerencias([pospuesta], AHORA).length, 0);
  assert.equal(PersonasCore.sugerencias([pospuesta], AHORA + 4 * DIA).length, 1, 'vuelve pasados los días');
  assert.equal(PersonasCore.registrarContacto(pospuesta).snoozedUntil, null);
  // El cumpleaños: sale hasta que felicitas o lo pospones (antes se quedaba pegado en Ahora)
  const evaHoy = PersonasCore.crear({ name: 'Eva', birthday: '11-27' });
  assert.equal(PersonasCore.sugerencias([evaHoy], AHORA)[0].tipo, 'cumple');
  const hoy = PersonasCore.posponer(evaHoy, 3, AHORA);
  assert.equal(PersonasCore.sugerencias([hoy], AHORA).length, 0, '«En unos días» lo quita');
  assert.equal(PersonasCore.sugerencias([PersonasCore.registrarContacto(evaHoy, new Date(AHORA).toISOString())], AHORA).length, 0, '«Ya le felicité» lo quita');
  assert.equal(PersonasCore.hace(10), '10 días');
  assert.equal(PersonasCore.hace(400), 'más de un año');

  const eva = PersonasCore.crear({ name: 'Eva', birthday: '11-30' });
  const lejos = PersonasCore.crear({ name: 'Leo', birthday: '06-01' });
  const avisos = PersonasCore.avisos([eva, lejos, { ...hoy, deleted: true }], AHORA);
  assert.equal(avisos.length, 1);
  assert.equal(avisos[0].taskId, `persona:${eva.id}:11-30`);
  assert.equal(new Date(avisos[0].sendAt).getHours(), 9);
  assert.equal(new Date(avisos[0].sendAt).getDate(), 30);
  assert.equal(PersonasCore.avisos([PersonasCore.crear({ name: 'Hoy', birthday: '11-27' })], AHORA).length, 0, 'las 9:00 de hoy ya pasaron');
});

// ---------------- Finanzas ----------------
test('finanzas: entiende «café 65» y «gasté 200 en super», y no confunde lo demás', () => {
  assert.deepEqual(FinanzasCore.interpretar('café 65'), { amount: 65, note: 'café' });
  assert.deepEqual(FinanzasCore.interpretar('uber $120.50'), { amount: 120.5, note: 'uber' });
  assert.deepEqual(FinanzasCore.interpretar('Gasté 200 en super'), { amount: 200, note: 'super' });
  assert.deepEqual(FinanzasCore.interpretar('pagué $1,200.50 de luz'), { amount: 1200.5, note: 'luz' });
  assert.deepEqual(FinanzasCore.interpretar('compré 80 pesos pan'), { amount: 80, note: 'pan' });
  assert.deepEqual(FinanzasCore.interpretar('gasté 50'), { amount: 50, note: 'Gasto' });
  for (const no of ['llamar a Ana a las 5', 'reunión 10', 'comprar pan', 'leer capítulo 3', 'una idea muy larga para el proyecto 2', '', 'café 0']) {
    assert.equal(FinanzasCore.interpretar(no), null, no);
  }
  assert.equal(FinanzasCore.interpretar('café 65', { estricto: true }), null, 'en Soltar solo con verbo');
  assert.ok(FinanzasCore.interpretar('gasté 65 en café', { estricto: true }));
  assert.equal(FinanzasCore.categoria('café con Ana'), 'comida');
  assert.equal(FinanzasCore.categoria('uber'), 'transporte');
  assert.equal(FinanzasCore.categoria('cosa rara'), 'otros');
});

test('finanzas: totales de la semana y del mes, por categoría', () => {
  const g = (amount, note, diasAtras, extra = {}) => ({ ...FinanzasCore.crear({ amount, note }, new Date(AHORA - diasAtras * DIA).toISOString()), ...extra });
  const gastos = [g(65, 'café', 0), g(200, 'super', 2), g(120, 'uber', 10, { impulse: true }), g(999, 'viejo', 40), g(50, 'borrado', 0, { deleted: true })];
  const t = FinanzasCore.totales(gastos, AHORA);
  assert.equal(t.semana, 265);
  assert.equal(t.mes, 385);
  assert.equal(t.impulsos, 120);
  assert.deepEqual(t.porCategoria.map(c => [c.categoria, c.total]), [['comida', 265], ['transporte', 120]]);
  assert.equal(FinanzasCore.crear({ amount: -5 }), null);
  assert.equal(FinanzasCore.esAlto(500), true);
  assert.equal(FinanzasCore.esAlto(499), false);
  assert.equal(FinanzasCore.esAlto(100, 80), true);
  assert.deepEqual(FinanzasCore.recientes(gastos, 2).map(x => x.note), ['café', 'super']);
});

test('finanzas: categorías por palabra completa y «Gasto» sin concepto va a otros', () => {
  for (const [nota, cat] of [['pantalones', 'otros'], ['aguacate', 'otros'], ['barbería', 'otros'], ['tacos', 'comida'], ['cafés', 'comida'], ['bar', 'ocio'], ['gasolina', 'transporte'], ['luz', 'casa'], ['farmacia', 'salud']]) {
    assert.equal(FinanzasCore.categoria(nota), cat, nota);
  }
  assert.equal(FinanzasCore.crear(FinanzasCore.interpretar('gasté 200')).category, 'otros');
  assert.equal(FinanzasCore.crear({ amount: 5, note: 'x', category: 'salud' }).category, 'salud');
  assert.equal(FinanzasCore.crear({ amount: 5, note: 'café', category: 'inventada' }).category, 'comida');
});

test('finanzas: «ayer» y «anteayer» ponen el gasto en su día', () => {
  assert.deepEqual(FinanzasCore.interpretar('ayer café 65'), { amount: 65, note: 'café', diasAtras: 1 });
  assert.deepEqual(FinanzasCore.interpretar('gasté 200 en super anteayer'), { amount: 200, note: 'super', diasAtras: 2 });
  assert.deepEqual(FinanzasCore.interpretar('gasté 200 en super ayer', { estricto: true }), { amount: 200, note: 'super', diasAtras: 1 });
  const ahora = new Date(AHORA).toISOString();
  const g = FinanzasCore.crear({ amount: 65, note: 'café', diasAtras: 1 }, ahora);
  assert.equal(new Date(g.createdAt).getTime(), AHORA - DIA);
  assert.equal(g.updatedAt, ahora);
});

test('finanzas: editar importe, concepto, categoría y día', () => {
  const g = FinanzasCore.crear({ amount: 6500, note: 'café' }, new Date(AHORA).toISOString());
  const e = FinanzasCore.editar(g, { amount: '65', note: ' café con Ana ', category: 'ocio', dia: '2026-11-20' });
  assert.deepEqual([e.amount, e.note, e.category, e.id], [65, 'café con Ana', 'ocio', g.id]);
  assert.equal(FinanzasCore.claveDia(e.createdAt), '2026-11-20');
  assert.equal(new Date(e.createdAt).getHours(), 12, 'conserva la hora');
  assert.equal(FinanzasCore.editar(g, { amount: 'abc' }), null);
  assert.equal(FinanzasCore.editar(g, { category: 'rara' }).category, 'comida');
});

test('finanzas: mes a mes, importes de otro dispositivo como texto y moneda', () => {
  const g = (amount, note, diasAtras) => FinanzasCore.crear({ amount, note }, new Date(AHORA - diasAtras * DIA).toISOString());
  const gastos = [g(65, 'café', 0), g(120, 'uber', 30), { ...g(1, 'x', 1), amount: '40' }, { ...g(1, 'y', 1), amount: 'nada' }];
  const t = FinanzasCore.totales(gastos, AHORA);
  assert.equal(t.mes, 105, 'el texto «40» suma como número y «nada» no cuenta');
  const anterior = FinanzasCore.delMes(gastos, AHORA, -1);
  assert.deepEqual([anterior.total, anterior.gastos.map(x => x.note)], [120, ['uber']]);
  assert.match(anterior.nombre, /octubre de 2026/);
  assert.equal(FinanzasCore.delMes(gastos, AHORA, 0).gastos.length, 2);
  assert.equal(FinanzasCore.dinero(1200.5), '$1,200.5');
  assert.equal(FinanzasCore.setMoneda('EUR'), 'EUR');
  assert.match(FinanzasCore.dinero(65), /65\s€/);
  assert.equal(FinanzasCore.setMoneda('XXX'), 'MXN', 'moneda desconocida: la de siempre');
});

// ---------------- Interfaz sobre un DOM mínimo ----------------
class El {
  constructor(value = '') { this.value = value; this._html = ''; }
  get innerHTML() { return this._html; }
  set innerHTML(v) { this._html = String(v); }
  focus() {}
}
let els = {};
let marcados = [];
const document = { getElementById: id => els[id] || null, querySelectorAll: () => marcados };
const methods = {};
ModulosCore.reiniciar();
for (const ruta of ['../../js/app/features/modulos.js', '../../js/app/modulos/habitos.js', '../../js/app/modulos/personas.js', '../../js/app/modulos/finanzas.js']) {
  const src = readFileSync(new URL(ruta, import.meta.url), 'utf8');
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'ModulosCore', 'document', 'navigator', 'module', src)(
    m => Object.assign(methods, m), html, raw, accion, ModulosCore, document, {}, undefined);
}

function fakeApp(encendidos = ['habitos', 'personas', 'finanzas']) {
  els = {};
  marcados = [];
  return Object.assign(Object.create(methods), {
    state: { settings: { modulos: Object.fromEntries(encendidos.map(id => [id, true])) } },
    currentView: 'mod-habitos', toasts: [], saved: 0, renders: 0, navegado: [], capturas: [],
    saveState() { this.saved++; },
    showToast(m, cb, label) { this.toasts.push({ m, cb, label }); },
    render() { this.renders++; },
    navigate(v) { this.navegado.push(v); },
    captureThought(t, o) { this.capturas.push([t, o]); return []; }
  });
}

function comprobarAcciones(app, texto) {
  const des = s => s.replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, '&');
  let n = 0;
  for (const m of String(texto).matchAll(/data-on-[a-z]+="([^"]*)"/g)) {
    assert.equal(typeof app[JSON.parse(des(m[1]))[0]], 'function', `método ${m[1]}`);
    n++;
  }
  return n;
}

test('los tres módulos se registran apagados y con ficha propia', () => {
  assert.deepEqual(ModulosCore.lista().map(m => [m.id, m.coleccion, m.activoPorDefecto]), [['habitos', 'habits', false], ['personas', 'people', false], ['finanzas', 'expenses', false]]);
  const app = fakeApp([]);
  assert.deepEqual(app.fichasDeModulos(), []);
  const ajustes = app.renderModulosAjustes();
  assert.equal(comprobarAcciones(app, ajustes), 3);
  assert.ok(!ajustes.includes(' checked'));
  app.setModuloActivo('habitos', true);
  assert.deepEqual(app.fichasDeModulos(), [{ view: 'mod-habitos', icon: '🌱', label: 'Hábitos' }]);
  assert.match(app.renderModulosAjustes(), / checked/);
  assert.equal(app.tituloModulo('mod-habitos'), '🌱 Hábitos');
  assert.equal(app.tituloModulo('hacer'), '');

  // Una vista de módulo apagado ofrece encenderlo; apagar el que se está viendo lleva a Ajustes
  const panel = new El();
  app.currentView = 'mod-finanzas';
  assert.equal(app.renderVistaModulo(panel), true);
  assert.match(panel.innerHTML, /Encender este módulo/);
  app.currentView = 'hacer';
  assert.equal(app.renderVistaModulo(panel), false);
  app.currentView = 'mod-habitos';
  app.setModuloActivo('habitos', false);
  assert.deepEqual(app.navegado, ['mas']);
});

test('hábitos en la app: añadir, marcar con deshacer, candidato en Ahora y borrar', () => {
  const app = fakeApp();
  els['habito-nombre'] = new El('Agua <b>');
  els['habito-emoji'] = new El('💧');
  marcados = [];
  app.crearHabito({ preventDefault() {} });
  const [h] = app.modVivos('habits');
  assert.equal(h.name, 'Agua <b>');

  const panel = new El();
  app.renderViewHabitos(panel);
  assert.match(panel.innerHTML, /💧 Agua &lt;b&gt;/);
  assert.ok(!panel.innerHTML.includes('Agua <b>'));
  assert.ok(comprobarAcciones(app, panel.innerHTML) >= 3);

  assert.match(app.renderCandidatoModulos(), /También hoy:<\/span> 💧 Agua &lt;b&gt;/);
  assert.deepEqual(app.resumenDeModulos(), ['🌱 Hábitos de hoy: Agua <b>']);
  app.marcarHabito(h.id, true);
  assert.equal(HabitosCore.hecho(app.modVivos('habits')[0], HabitosCore.claveDia(Date.now())), true);
  assert.equal(app.renderCandidatoModulos(), '', 'hecho hoy: deja de sugerirse');
  assert.equal(app.toasts.at(-1).label, 'Deshacer');
  app.toasts.at(-1).cb();
  assert.equal(HabitosCore.hecho(app.modVivos('habits')[0], HabitosCore.claveDia(Date.now())), false);

  app.borrarHabito(h.id);
  assert.equal(app.modVivos('habits').length, 0);
  assert.equal(app.state.modulos.habits[0].deleted, true, 'queda la marca de borrado');
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('habits').length, 1);
});

test('personas en la app: sugerencia en Ahora y «hablamos hoy»', () => {
  const app = fakeApp(['personas']);
  els['persona-nombre'] = new El('Ana');
  els['persona-cada'] = new El('7');
  els['persona-nota'] = new El('Le gusta el <té>');
  app.crearPersona({ preventDefault() {} });
  const [ana] = app.modVivos('people');
  // Se añadió hace 20 días y aún no hay contacto apuntado
  app.state.modulos.people[0] = { ...ana, createdAt: new Date(Date.now() - 20 * DIA).toISOString() };
  assert.match(app.renderCandidatoModulos(), /¿Le escribes a Ana\? Aún no hay ninguna charla apuntada/);
  assert.match(app.renderCandidatoModulos(), /En unos días/);
  const panel = new El();
  app.currentView = 'mod-personas';
  assert.equal(app.renderVistaModulo(panel), true);
  assert.match(panel.innerHTML, /Le gusta el &lt;té&gt;/);
  assert.ok(comprobarAcciones(app, panel.innerHTML) >= 3);
  app.posponerPersona(ana.id);
  assert.equal(app.renderCandidatoModulos(), '', '«Más tarde» la aparta unos días');
  app.toasts.at(-1).cb();
  assert.match(app.renderCandidatoModulos(), /Ana/, 'Deshacer la devuelve');
  els['persona-nombre'] = new El('ana');
  app.crearPersona({ preventDefault() {} });
  assert.equal(app.modVivos('people').length, 1, 'no se duplica');
  assert.match(app.toasts.at(-1).m, /Ya tienes a Ana/);
  app.registrarContactoPersona(ana.id);
  assert.equal(app.renderCandidatoModulos(), '');
  app.borrarPersona(ana.id);
  assert.equal(app.modVivos('people').length, 0);
});

test('finanzas en la app: editar con un toque, ajustes y mes anterior', () => {
  const app = fakeApp(['finanzas']);
  app.currentView = 'mod-finanzas';
  const gasto = app.apuntarGasto({ amount: 6500, note: 'cafe' });
  app.editarGasto(gasto.id);
  const panel = new El();
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /gasto-ed-importe/);
  comprobarAcciones(app, panel.innerHTML);
  Object.assign(els, { 'gasto-ed-nota': new El('café'), 'gasto-ed-importe': new El('$65'), 'gasto-ed-cat': new El('comida'), 'gasto-ed-dia': new El(FinanzasCore.claveDia(gasto.createdAt)) });
  app.guardarEdicionGasto(gasto.id, { preventDefault() {} });
  assert.deepEqual(app.modVivos('expenses').map(g => [g.amount, g.note]), [[65, 'café']]);
  assert.equal(app._gastoEditando, null);
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('expenses')[0].amount, 6500, 'la edición se puede deshacer');
  els['gasto-ed-importe'] = new El('nada');
  app.guardarEdicionGasto(gasto.id, {});
  assert.match(app.toasts.at(-1).m, /importe no vale/);

  app.setAjusteFinanzas('gastoAlto', '1000');
  app.setAjusteFinanzas('moneda', 'EUR');
  const doc = app.modVivos('finance').find(d => d.id === 'ajustes');
  assert.deepEqual([doc.gastoAlto, doc.moneda], [1000, 'EUR'], 'los ajustes se guardan en un documento que se sincroniza');
  assert.deepEqual(ModulosCore.cambiados(app.state.modulos, 0).finance.map(d => d.id), ['ajustes']);
  assert.equal(app.apuntarGasto({ amount: 900, note: 'zapatos' }).askImpulse, undefined, 'por debajo del umbral elegido no pregunta');
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /€/);
  app.setAjusteFinanzas('moneda', 'MXN');
  assert.equal(app.gastosVisiblesParaNexus(), false, 'apagado por defecto');
  app.setAjusteFinanzas('gastosNexus', true);
  assert.equal(app.gastosVisiblesParaNexus(), true);

  app.cambiarMesFinanzas(-1);
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /Nada apuntado en/);
  app.cambiarMesFinanzas(1);
  app.cambiarMesFinanzas(1);
  assert.equal(app._finMes, 0, 'no se pasa del mes actual');
});

test('finanzas en la app: apuntar, pregunta suave en gastos altos y captura desde Soltar', () => {
  const app = fakeApp(['finanzas']);
  app.currentView = 'mod-finanzas';
  els['gasto-texto'] = new El('café 65');
  app.apuntarGastoRapido({ preventDefault() {} });
  assert.equal(app.modVivos('expenses').length, 1);
  assert.equal(app.toasts.at(-1).label, 'Deshacer');
  els['gasto-texto'] = new El('algo sin número');
  app.apuntarGastoRapido({ preventDefault() {} });
  assert.match(app.toasts.at(-1).m, /No veo el importe/);
  assert.equal(app.modVivos('expenses').length, 1);

  // Gasto alto: el toast deja deshacer (un «café 6500» se corrige) y la pregunta queda en la fila
  app.apuntarGasto({ amount: 6500, note: 'café' });
  assert.equal(app.toasts.at(-1).label, 'Deshacer');
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('expenses').length, 1, 'deshecho');
  app.apuntarGasto({ amount: 900, note: 'audífonos' });
  assert.doesNotMatch(app.toasts.at(-1).m, /Dopamina/, 'el toast es corto: la pregunta está en la fila');
  assert.equal(app.toasts.at(-1).label, 'Deshacer');
  const pendiente = new El();
  app.renderViewFinanzas(pendiente);
  assert.match(pendiente.innerHTML, /responderImpulso/);
  const alto = app.modVivos('expenses').find(g => g.note === 'audífonos');
  assert.equal(alto.askImpulse, true);
  app.responderImpulso(alto.id, true);
  assert.deepEqual([app.modVivos('expenses').find(g => g.note === 'audífonos').impulse, app.modVivos('expenses').find(g => g.note === 'audífonos').askImpulse], [true, false]);

  const panel = new El();
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /\$965/);
  assert.ok(!/rose-|red-/.test(panel.innerHTML.replace(/hover:text-rose-400/g, '')), 'sin números rojos');
  assert.ok(comprobarAcciones(app, panel.innerHTML) >= 5);

  // Desde Soltar: solo con verbo, y se puede devolver a pensamiento
  assert.equal(app.capturarGasto('café 65'), false);
  assert.equal(app.capturarGasto('gasté 40 en pan', { category: 'humo_rojo' }), false, 'si eligió categoría, es un pensamiento');
  assert.equal(app.capturarGasto('gasté 40 en pan'), true);
  assert.equal(app.modVivos('expenses').length, 3);
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('expenses').length, 2);
  assert.deepEqual(app.capturas[0], ['gasté 40 en pan', { noModulos: true, skipSplit: true }]);
  assert.equal(fakeApp([]).capturarGasto('gasté 40 en pan'), false, 'módulo apagado: no se queda nada');
});

test('hábitos: marcar ayer, pausa sin culpa y N veces por semana', () => {
  const ahoraIso = new Date(AHORA).toISOString();
  // Marcar hasta anteayer, nunca antes ni en el futuro
  assert.equal(HabitosCore.marcable(clave(0), AHORA), true);
  assert.equal(HabitosCore.marcable(clave(2), AHORA), true);
  assert.equal(HabitosCore.marcable(clave(3), AHORA), false);
  assert.equal(HabitosCore.marcable(clave(-1), AHORA), false);
  assert.equal(HabitosCore.diaDesdeTexto('ayer', AHORA), clave(1));
  assert.equal(HabitosCore.diaDesdeTexto('', AHORA), clave(0));
  // Pausa: los días pausados no tocan, no se sugieren y no rompen la racha
  const con = dias => ({ days: [], marks: Object.fromEntries(dias.map(n => [clave(n), { done: true, at: T(0) }])) });
  const roto = con([0, 4, 5]);
  assert.equal(HabitosCore.racha(roto, AHORA), 1, 'sin pausa, dos huecos la cortan');
  const pausado = { ...roto, pause: { from: clave(3), to: clave(1) } };
  assert.equal(HabitosCore.racha(pausado, AHORA), 3, 'los días en pausa no cuentan en contra');
  const p = HabitosCore.pausar(HabitosCore.crear({ name: 'Correr' }), '', AHORA, ahoraIso);
  assert.deepEqual(p.pause, { from: clave(0), to: clave(-6) });
  assert.deepEqual(HabitosCore.pendientesHoy([p], AHORA), []);
  assert.equal(HabitosCore.reanudar(p, AHORA, ahoraIso).pause, undefined, 'pausa de hoy: reanudar la quita');
  // 3 veces por semana (el 27-11-2026 es viernes; la semana empieza el lunes 23)
  const gym = HabitosCore.crear({ name: 'Gimnasio', perWeek: 3, days: [1] });
  assert.deepEqual([gym.perWeek, gym.days, HabitosCore.textoDias(gym)], [3, [], '3 veces por semana']);
  const semanas = { ...gym, marks: Object.fromEntries([1, 3, 4, 8, 9, 10, 15, 16, 17].map(n => [clave(n), { done: true, at: T(0) }])) };
  assert.equal(HabitosCore.hechosSemana(semanas, AHORA), 3);
  assert.equal(HabitosCore.racha(semanas, AHORA), 3, 'semana actual cumplida + dos anteriores');
  assert.equal(HabitosCore.unidadRacha(semanas, 3), 'semanas');
  assert.deepEqual(HabitosCore.pendientesHoy([semanas], AHORA), [], 'esta semana ya llegó a 3');
  assert.equal(HabitosCore.pendientesHoy([gym], AHORA).length, 1);
  const editado = HabitosCore.editar(semanas, { perWeek: 0, days: [1, 3] });
  assert.deepEqual([editado.perWeek, editado.days], [undefined, [1, 3]]);
});

test('hábitos: avisos discretos, programa con renovación y medicación sin nombre', () => {
  const med = HabitosCore.crear({ id: 'm', name: 'Sertralina', time: '09:00', med: true });
  assert.equal(med.discreet, true, 'la medicación es discreta por defecto');
  assert.equal(HabitosCore.avisos([med], AHORA, 2)[0].title, '🔔 Recordatorio', 'discreto: ni 💊 ni el nombre');
  assert.equal(HabitosCore.avisos([med], AHORA, 2)[0].body, 'Toca para confirmar.');
  const agua = HabitosCore.crear({ id: 'a', name: 'Agua', time: '10:00' });
  assert.equal(agua.discreet, undefined);
  assert.equal(HabitosCore.avisos([agua], AHORA, 2)[0].title, '🌱 Agua');
  assert.equal(HabitosCore.crear({ name: 'x', time: '10:00', med: true, discreet: false }).discreet, undefined);
  const plan = HabitosCore.programa([med, agua], AHORA);
  assert.equal(plan.dias, 28);
  assert.equal(plan.reminders.at(-1).taskId.startsWith('habito:renovar:'), true);
  assert.ok(plan.reminders.length <= 480);
  assert.equal(plan.hasta, clave(-27));
  assert.deepEqual(HabitosCore.programa([HabitosCore.crear({ name: 'Sin hora' })], AHORA).reminders, []);
  // Muchos hábitos con hora: nunca más de lo que acepta el servidor
  const muchos = Array.from({ length: 40 }, (_, i) => HabitosCore.crear({ id: `h${i}`, name: `H${i}`, time: '23:00', med: true }));
  const grande = HabitosCore.programa(muchos, AHORA);
  assert.ok(grande.reminders.length <= 480 && grande.dias === 7);
  // Buscar «la pastilla» encuentra la única medicación
  assert.equal(HabitosCore.buscar([agua, med], 'la pastilla').id, 'm');
  assert.equal(HabitosCore.buscar([agua, med, { ...med, id: 'm2', name: 'Otra' }], 'pastilla'), null);
  // Orden de la ficha: lo que falta hoy primero (medicación delante), lo que no toca aparte
  const sabado = HabitosCore.crear({ name: 'Mercado', days: [6] });
  const hechoHoy = HabitosCore.marcar(HabitosCore.crear({ name: 'Leer' }), clave(0), true);
  const orden = HabitosCore.ordenFicha([hechoHoy, sabado, agua, med], AHORA);
  assert.deepEqual(orden.hoy.map(h => h.name), ['Sertralina', 'Agua', 'Leer']);
  assert.deepEqual(orden.otros.map(h => h.name), ['Mercado']);
});

// ---------------- Finanzas, Fase 100 (lo mejor de Monefy y similares) ----------------
test('finanzas: el punto también separa miles («1.200», «25.000») y hay calculadora', () => {
  assert.deepEqual(FinanzasCore.interpretar('gasté 1.200 en renta'), { amount: 1200, note: 'renta' });
  assert.deepEqual(FinanzasCore.interpretar('super 25.000'), { amount: 25000, note: 'super' });
  assert.deepEqual(FinanzasCore.interpretar('super 1.200,50'), { amount: 1200.5, note: 'super' });
  assert.deepEqual(FinanzasCore.interpretar('uber 120.5'), { amount: 120.5, note: 'uber' });
  assert.deepEqual(FinanzasCore.interpretar('café 45+20'), { amount: 65, note: 'café' });
  assert.deepEqual(FinanzasCore.interpretar('gasté 300/2 en cena'), { amount: 150, note: 'cena' });
  for (const [t, n] of [['1.200', 1200], ['1,200', 1200], ['1.234.567', 1234567], ['1,200.50', 1200.5], ['1.200,50', 1200.5], ['0.500', 0.5], ['65', 65]]) {
    assert.equal(FinanzasCore.leerNumero(t), n, t);
  }
  assert.equal(FinanzasCore.calcular('0.1+0.2'), 0.3, 'dinero exacto, sin errores de coma flotante');
  assert.equal(FinanzasCore.calcular('145 + 32.50'), 177.5);
  assert.equal(FinanzasCore.calcular('2+3x4'), 14, '× antes que +');
  assert.ok(Number.isNaN(FinanzasCore.calcular('10/0')));
  assert.equal(FinanzasCore.soloImporte('1.200'), 1200);
  assert.equal(FinanzasCore.soloImporte('café'), null);
  const g = FinanzasCore.crear({ amount: 10, note: 'x' });
  assert.equal(FinanzasCore.editar(g, { amount: '1.200' }).amount, 1200, 'también al editar');
  const t = FinanzasCore.totales([0.1, 0.2, 0.3].map(a => FinanzasCore.crear({ amount: a, note: 'x' }, new Date(AHORA).toISOString())), AHORA);
  assert.equal(t.mes, 0.6);
});

test('finanzas: «ayer» en cualquier sitio, «hoy», «2 cafés» y el verbo fuera del concepto', () => {
  assert.deepEqual(FinanzasCore.interpretar('gasté 200 ayer en super'), { amount: 200, note: 'super', diasAtras: 1 });
  assert.deepEqual(FinanzasCore.interpretar('hoy uber 80'), { amount: 80, note: 'uber' });
  assert.equal(FinanzasCore.interpretar('compré 2 cafés'), null, 'el número cuenta cosas, no dinero');
  assert.deepEqual(FinanzasCore.interpretar('compré 2 pesos de chicles'), { amount: 2, note: 'chicles' });
  assert.deepEqual(FinanzasCore.interpretar('pagué la luz 450'), { amount: 450, note: 'luz' });
  const g = FinanzasCore.crear({ amount: 10, note: 'x' }, new Date(AHORA).toISOString());
  assert.equal(new Date(FinanzasCore.editar(g, { dia: '2030-01-01' }, AHORA).createdAt).getTime(), AHORA, 'nunca en el futuro');
});

test('finanzas: ingresos y saldo del mes, sin contar como gasto', () => {
  assert.deepEqual(FinanzasCore.interpretar('cobré 15,000 sueldo'), { amount: 15000, note: 'sueldo', ingreso: true });
  assert.deepEqual(FinanzasCore.interpretar('+ 800 venta'), { amount: 800, note: 'venta', ingreso: true });
  assert.equal(FinanzasCore.interpretar('+ 800 venta', { estricto: true }), null, 'en Soltar, solo con verbo');
  assert.ok(FinanzasCore.interpretar('me pagaron 2.500', { estricto: true }).ingreso);
  const iso = new Date(AHORA).toISOString();
  const docs = [FinanzasCore.crear({ amount: 10000, note: 'sueldo', ingreso: true }, iso), FinanzasCore.crear({ amount: 2500.5, note: 'renta' }, iso)];
  assert.equal(docs[0].impulse, false);
  const t = FinanzasCore.totales(docs, AHORA);
  assert.deepEqual([t.mes, t.ingresos, t.saldo], [2500.5, 10000, 7499.5]);
  assert.deepEqual(t.porCategoria.map(c => c.categoria), ['casa'], 'el ingreso no entra en las categorías');
  const mes = FinanzasCore.delMes(docs, AHORA, 0);
  assert.deepEqual([mes.total, mes.ingresos, mes.saldo, mes.gastos.length, mes.movimientos.length], [2500.5, 10000, 7499.5, 1, 2]);
  assert.deepEqual(FinanzasCore.recientes(docs).map(g => g.note), ['renta'], '«quitar el último gasto» no quita ingresos');
});

test('finanzas: tope del mes opcional y umbral según la moneda', () => {
  assert.equal(FinanzasCore.tope(100, null), null);
  assert.deepEqual(FinanzasCore.tope(6500, 8000), { tope: 8000, gastado: 6500, queda: 1500, pasado: 0, pct: 81 });
  assert.equal(FinanzasCore.tope(9000, 8000).pasado, 1000);
  assert.equal(FinanzasCore.cruceDeTope(6000, 6500, 8000), 80);
  assert.equal(FinanzasCore.cruceDeTope(6500, 7000, 8000), 0, 'solo avisa al cruzar');
  assert.equal(FinanzasCore.cruceDeTope(7900, 8100, 8000), 100);
  FinanzasCore.setMoneda('CLP');
  assert.equal(FinanzasCore.esAlto(20000), false, 'en pesos chilenos, 20.000 no es alto');
  assert.equal(FinanzasCore.esAlto(25000), true);
  FinanzasCore.setMoneda('MXN');
  assert.equal(FinanzasCore.umbralPorDefecto('EUR'), 30);
  assert.deepEqual(FinanzasCore.ajustes([], { moneda: 'EUR', gastoAlto: 40, gastosNexus: true }), { moneda: 'EUR', gastoAlto: 40, gastosNexus: true, tope: null, presupuestos: {}, cuentas: false, sincronizado: false }, 'lee los ajustes viejos del dispositivo');
  assert.equal(FinanzasCore.ajustes([{ id: 'ajustes', moneda: 'USD', tope: 900 }], { moneda: 'EUR', gastosNexus: true }).gastosNexus, false, 'el documento sincronizado gana');
});

test('finanzas: gastos fijos que se apuntan solos, sin duplicar entre dispositivos', () => {
  const creado = new Date(AHORA - 30 * DIA).toISOString(); // 28 de octubre
  const netflix = FinanzasCore.crearFijo({ note: 'Netflix', amount: '219', dia: 5 }, creado);
  const renta = FinanzasCore.crearFijo({ note: 'renta', amount: '8.500', dia: 31 }, creado);
  assert.deepEqual([netflix.category, renta.amount, renta.category], ['ocio', 8500, 'casa']);
  assert.equal(FinanzasCore.crearFijo({ note: 'x', amount: 5, dia: 40 }), null);
  const pendientes = FinanzasCore.fijosPendientes([netflix, renta], [], AHORA);
  // Netflix: 5 de noviembre (el 5 de octubre es antes de crearlo). Renta: 31 de octubre; el 30 de noviembre aún no llega.
  assert.deepEqual(pendientes.map(g => [g.note, new Date(g.createdAt).getDate(), new Date(g.createdAt).getMonth()]).sort(), [['Netflix', 5, 10], ['renta', 31, 9]]);
  assert.ok(pendientes.every(g => g.id.startsWith('f-') && g.fijoId));
  assert.equal(FinanzasCore.fijosPendientes([netflix, renta], pendientes, AHORA).length, 0, 'mismo id: no se repite');
  const quitado = { id: pendientes[0].id, deleted: true };
  assert.equal(FinanzasCore.fijosPendientes([netflix, renta], [quitado, pendientes[1]], AHORA).length, 0, 'si lo quitaste, no vuelve');
  const febrero = new Date(2027, 1, 28, 12).getTime();
  assert.equal(new Date(FinanzasCore.fijosPendientes([renta], [], febrero).find(g => g.id.endsWith('2027-02')).createdAt).getDate(), 28, 'el 31 en febrero es el último día');
  assert.deepEqual(FinanzasCore.proximosFijos([netflix, renta], AHORA).map(x => x.fijo.note), ['renta', 'Netflix']);
});

test('finanzas en la app: categoría en un toque, ingreso, tope y gastos fijos', () => {
  const app = fakeApp(['finanzas']);
  app.currentView = 'mod-finanzas';
  els['gasto-texto'] = new El('45+20');
  app.elegirCategoriaGasto('transporte');
  app.apuntarGastoRapido({ preventDefault() {} });
  assert.deepEqual(app.modVivos('expenses').map(g => [g.amount, g.note, g.category]), [[65, 'Transporte', 'transporte']]);
  assert.equal(app._finCat, null, 'la categoría elegida vale para un gasto');
  els['gasto-texto'] = new El('15.000');
  app.elegirCategoriaGasto('ingreso');
  app.apuntarGastoRapido({ preventDefault() {} });
  const ingreso = app.modVivos('expenses').find(g => g.ingreso);
  assert.deepEqual([ingreso.amount, ingreso.askImpulse], [15000, undefined], 'un ingreso alto no pregunta por impulso');
  assert.match(app.toasts.at(-1).m, /💰 \+/);

  app.setAjusteFinanzas('tope', '100');
  assert.equal(app.finanzasAjustes().tope, 100);
  app.apuntarGasto({ amount: 20, note: 'pan' });
  assert.match(app.toasts.at(-1).m, /80 % del tope/);
  app.setAjusteFinanzas('tope', 'abc');
  assert.match(app.toasts.at(-1).m, /tope no vale/);
  assert.equal(app.finanzasAjustes().tope, 100, 'un tope no válido no borra el anterior');

  const primeroDelMes = FinanzasCore.claveDia(new Date(new Date().getFullYear(), new Date().getMonth(), 1).getTime());
  Object.assign(els, { 'fijo-nota': new El('Netflix'), 'fijo-importe': new El('219'), 'fijo-fecha': new El(primeroDelMes) });
  app.crearGastoFijo({ preventDefault() {} });
  assert.equal(app.modVivos('finance').filter(d => d.tipo === 'fijo').length, 1);
  assert.equal(app.toasts.at(-1).label, 'Apuntar el de este mes');

  const panel = new El();
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /Saldo/);
  assert.match(panel.innerHTML, /Quedan|por encima del tope/);
  assert.match(panel.innerHTML, /🔁 Pagos fijos y suscripciones \(1\)/);
  assert.match(panel.innerHTML, /\$219 al mes/);
  assert.match(panel.innerHTML, /peso mexicano/);
  assert.ok(!/rose-|red-/.test(panel.innerHTML.replace(/hover:text-rose-400/g, '')), 'sin números rojos');
  comprobarAcciones(app, panel.innerHTML);
  app.filtrarCategoriaGastos('transporte');
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /Solo Transporte/);
  assert.doesNotMatch(panel.innerHTML, />pan</);
  const fijo = app.modVivos('finance').find(d => d.tipo === 'fijo');
  app.borrarGastoFijo(fijo.id);
  assert.equal(app.modVivos('finance').filter(d => d.tipo === 'fijo').length, 0);
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('finance').filter(d => d.tipo === 'fijo').length, 1, 'quitar un fijo se deshace');
});

test('finanzas: suscripciones cada N meses, con fin, «lo pago yo» y avisos push', () => {
  const creado = new Date(AHORA - 60 * DIA).toISOString(); // 28 de septiembre
  // Seguro anual que se paga a mano, cobro en marzo, avisa una semana antes; prueba de Spotify que termina
  const seguro = FinanzasCore.crearFijo({ note: 'Seguro coche', amount: '6.000', fecha: '2026-12-10', cada: '12', auto: false, avisoDias: '7' }, creado);
  assert.deepEqual([seguro.dia, seguro.cada, seguro.inicio, seguro.auto, seguro.avisoDias], [10, 12, '2026-12', false, 7]);
  const spotify = FinanzasCore.crearFijo({ note: 'Spotify', amount: 129, fecha: '2026-11-30', avisoDias: '1', fin: '2027-01-15' }, creado);
  assert.equal(spotify.avisoDias, 1);
  assert.equal(FinanzasCore.crearFijo({ note: 'x', amount: 5, fecha: '2026-11-30', avisoDias: '' }).avisoDias, undefined, 'sin aviso');
  assert.equal(FinanzasCore.mesDeCobro(seguro, new Date(2027, 11, 1).getTime()), true);
  assert.equal(FinanzasCore.mesDeCobro(seguro, new Date(2027, 5, 1).getTime()), false);
  // «Lo pago yo» no se apunta solo
  assert.deepEqual(FinanzasCore.fijosPendientes([seguro], [], new Date(2026, 11, 11).getTime()), []);
  // Por pagar: 7 días antes ya aparece; vencido sigue ahí hasta «Ya lo pagué»
  assert.deepEqual(FinanzasCore.porPagar([seguro], [], AHORA).map(p => p.id), []);
  const dia5 = new Date(2026, 11, 5, 12).getTime();
  const pendiente = FinanzasCore.porPagar([seguro], [], dia5);
  assert.deepEqual(pendiente.map(p => [p.id, p.vencido]), [[`f-${seguro.id}-2026-12`, false]]);
  const pago = FinanzasCore.pagoDeFijo(seguro, pendiente[0].id, new Date(2026, 11, 12, 12).getTime());
  assert.deepEqual([pago.amount, pago.fijoId, new Date(pago.createdAt).getDate()], [6000, seguro.id, 12]);
  assert.deepEqual(FinanzasCore.porPagar([seguro], [pago], new Date(2026, 11, 12).getTime()), [], 'pagado: desaparece');
  assert.equal(FinanzasCore.porPagar([seguro], [{ ...pago, deleted: true }], new Date(2026, 11, 12).getTime()).length, 1, 'si quitas el pago, vuelve');
  // Fin: después de la fecha no se apunta ni se cobra
  const enero31 = new Date(2027, 0, 31, 12).getTime();
  assert.deepEqual(FinanzasCore.fijosPendientes([spotify], [], enero31).map(g => g.id.slice(-7)), ['2026-12'], 'diciembre sí; enero no: ya terminó');
  assert.deepEqual(FinanzasCore.fijosPendientes([spotify], [], new Date(2026, 11, 31).getTime()).map(g => g.id.slice(-7)), ['2026-11', '2026-12']);
  const prox = FinanzasCore.proximosFijos([spotify, seguro], enero31);
  assert.deepEqual(prox.map(p => [p.fijo.note, p.terminado]), [['Seguro coche', false], ['Spotify', true]]);
  // Avisos: 9:00 del día de aviso; el de fin, antes de terminar; nada pasado ni a más de 30 días
  const avisos = FinanzasCore.avisosPagos([spotify, seguro], [], AHORA);
  assert.deepEqual(avisos.map(a => a.taskId), [`pago:${spotify.id}:2026-11`, `pago:${seguro.id}:2026-12`]);
  assert.match(avisos[0].title, /^Mañana se cobra Spotify/);
  assert.match(avisos[1].title, /^En 7 días toca pagar Seguro coche/);
  assert.equal(new Date(avisos[1].sendAt).getHours(), 9);
  const avisosEnero = FinanzasCore.avisosPagos([spotify], [], new Date(2027, 0, 2).getTime());
  assert.deepEqual(avisosEnero.map(a => a.taskId), [`pago:${spotify.id}:fin`]);
  assert.match(avisosEnero[0].title, /Spotify termina el/);
  assert.deepEqual(FinanzasCore.avisosPagos([seguro], [pago], dia5), [], 'ya pagado: sin aviso');
  // Lo que suman al mes y al año (el anual cuenta 1/12)
  assert.deepEqual(FinanzasCore.resumenFijos([spotify, seguro], AHORA), { cuantos: 2, mensual: 629, anual: 7548 });
  assert.match(FinanzasCore.describirFijo(seguro), /^Cada año, día 10 · lo pago yo · 🔔 7 días antes$/);
  // Al editar el día, lo anterior a «desde» no se apunta de golpe
  const movido = FinanzasCore.crearFijo({ ...spotify, fecha: '2026-12-02', desde: '2026-12-13' }, creado);
  assert.deepEqual(FinanzasCore.fijosPendientes([movido], [], new Date(2026, 11, 13, 12).getTime()).map(g => g.id.slice(-7)), []);
});

test('finanzas: presupuestos por categoría y análisis de 6 meses', () => {
  assert.deepEqual(FinanzasCore.limpiarPresupuestos({ comida: '3000', ocio: -1, raro: 5, casa: 0 }), { comida: 3000 });
  const g = (amount, note, mesesAtras = 0, extra = {}) => ({ ...FinanzasCore.crear({ amount, note, ...extra }), createdAt: new Date(2026, 10 - mesesAtras, 3, 12).toISOString() });
  const gastos = [g(2700, 'super'), g(100, 'cine'), g(500, 'super', 1), g(10000, 'sueldo', 1, { ingreso: true }), g(800, 'uber', 2)];
  const t = FinanzasCore.totales(gastos, AHORA);
  const filas = FinanzasCore.presupuestosDelMes(t.porCategoria, { comida: 3000, salud: 500 });
  assert.deepEqual(filas.map(f => [f.categoria, f.total, f.presupuesto && f.presupuesto.queda]), [['comida', 2700, 300], ['ocio', 100, null], ['salud', 0, 500]]);
  assert.equal(filas[0].presupuesto.pct, 90);
  assert.equal(FinanzasCore.gastadoEnCategoria(gastos, AHORA, 'comida'), 2700);
  const a = FinanzasCore.analisis(gastos, AHORA, 6);
  assert.equal(a.filas.length, 3, 'sin los meses vacíos del principio');
  assert.deepEqual(FinanzasCore.analisis([], AHORA).filas, []);
  assert.deepEqual(a.filas.slice(-3).map(f => [f.gastos, f.ingresos, f.saldo, f.actual]), [[800, 0, -800, false], [500, 10000, 9500, false], [2800, 0, -2800, true]]);
  assert.deepEqual([a.mesesCerrados, a.mediaGastos, a.mediaIngresos, a.maximo], [2, 650, 5000, 10000]);
});

test('finanzas en la app: lo pago yo, ya lo pagué, editar y presupuesto', () => {
  const app = fakeApp(['finanzas']);
  app.currentView = 'mod-finanzas';
  const hoy = FinanzasCore.claveDia(Date.now());
  Object.assign(els, { 'fijo-nota': new El('Luz'), 'fijo-importe': new El('1.200'), 'fijo-fecha': new El(hoy), 'fijo-cada': new El('2'), 'fijo-auto': new El('no'), 'fijo-aviso': new El('3'), 'fijo-fin': new El('') });
  app.crearGastoFijo({ preventDefault() {} });
  const luz = app.modVivos('finance').find(d => d.tipo === 'fijo');
  assert.deepEqual([luz.amount, luz.cada, luz.auto, luz.avisoDias, luz.inicio], [1200, 2, false, 3, hoy.slice(0, 7)]);
  assert.match(app.toasts.at(-1).m, /Por pagar/);
  assert.equal(app.modVivos('expenses').length, 0, 'no se apunta solo');
  const panel = new El();
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /💳 Por pagar/);
  assert.match(panel.innerHTML, /Ya lo pagué/);
  comprobarAcciones(app, panel.innerHTML);
  const [p] = FinanzasCore.porPagar(app.modDocs('finance'), app.modDocs('expenses'), Date.now());
  app.pagarFijo(luz.id, p.id);
  assert.deepEqual(app.modVivos('expenses').map(g => [g.id, g.amount]), [[p.id, 1200]]);
  app.renderViewFinanzas(panel);
  assert.doesNotMatch(panel.innerHTML, /💳 Por pagar/);
  app.toasts.at(-1).cb();
  assert.equal(app.modVivos('expenses').length, 0, '«Ya lo pagué» se deshace');

  // Editar: mismo id, se queda la fecha de creación
  app.editarGastoFijo(luz.id);
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /Editando Luz/);
  els['fijo-importe'] = new El('1300');
  app.crearGastoFijo({ preventDefault() {} });
  const editado = app.modVivos('finance').find(d => d.tipo === 'fijo');
  assert.deepEqual([editado.id, editado.amount, editado.createdAt, app._fijoEditando], [luz.id, 1300, luz.createdAt, null]);

  // Presupuesto de una categoría: aviso suave al 80 %
  app.setPresupuestoFinanzas('comida', '100');
  assert.deepEqual(app.finanzasAjustes().presupuestos, { comida: 100 });
  app.setAjusteFinanzas('moneda', 'EUR');
  assert.deepEqual(app.finanzasAjustes().presupuestos, { comida: 100 }, 'cambiar otro ajuste no borra presupuestos');
  app.apuntarGasto({ amount: 85, note: 'super' });
  assert.match(app.toasts.at(-1).m, /80 % del presupuesto de Comida/);
  app.renderViewFinanzas(panel);
  assert.match(panel.innerHTML, /de 100/);
  assert.match(panel.innerHTML, /Ingresos y gastos \(6 meses\)/);
  assert.ok(!/rose-|red-/.test(panel.innerHTML.replace(/hover:text-rose-400/g, '')), 'sin números rojos');
  app.setPresupuestoFinanzas('comida', '');
  assert.deepEqual(app.finanzasAjustes().presupuestos, {});
  app.setAjusteFinanzas('moneda', 'MXN');
});
