// Ejecutar: node --test tests/js
// Prueba las herramientas de Jarvis sobre un "this" falso, sin navegador.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../js/app/features/jarvis.js', import.meta.url), 'utf8');
const methods = {};
const store = new Map();
const localStorage = { getItem: k => (store.has(k) ? store.get(k) : null), setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
import { createRequire } from 'node:module';
const { html, accion } = createRequire(import.meta.url)('../../js/app/ui/html.js');
const NotasCore = createRequire(import.meta.url)('../../js/notas-core.js');
const req = createRequire(import.meta.url);
const CapturaParser = req('../../js/captura-parser.js');
const PasosCore = req('../../js/pasos-core.js');
const ModulosCore = req('../../js/modulos-core.js');
const HabitosCore = req('../../js/app/modulos/habitos.js');
const PersonasCore = req('../../js/app/modulos/personas.js');
const FinanzasCore = req('../../js/app/modulos/finanzas.js');
const AgendaCore = req('../../js/app/modulos/agenda.js');
const FocoCore = req('../../js/foco-core.js');
globalThis.defineAppMethods = () => {};
const BuscarCore = req('../../js/app/features/buscar.js');
delete globalThis.defineAppMethods;
new Function('defineAppMethods', 'localStorage', 'html', 'accion', 'NotasCore', 'PasosCore', 'HabitosCore', 'PersonasCore', 'FinanzasCore', 'CapturaParser', 'AgendaCore', 'BuscarCore', 'FocoCore', src)(
  m => Object.assign(methods, m), localStorage, html, accion, NotasCore, PasosCore, HabitosCore, PersonasCore, FinanzasCore, CapturaParser, AgendaCore, BuscarCore, req('../../js/foco-core.js'));

function fakeApp() {
  const calls = [];
  let app;
  const project = { id: 'p1', name: 'CytoHelix', tasks: [{ id: 't1', title: 'Leer paper', column: 'proximo', effort: 'S' }] };
  app = Object.assign(Object.create(methods), {
    calls,
    state: { projects: [project], pensadero: [], notas: [] },
    listaNotas: () => app.state.notas,
    notaCambiada: (n, o) => calls.push(['notaCambiada', n.title, o]),
    refrescarNotas: () => {},
    timer: { isRunning: false },
    backendAvailable: false,
    findProjectMatch: name => (/cyto/i.test(name) ? { project } : null),
    captureThought: (t, o) => { calls.push(['captureThought', t, o]); return [app.nextCapture || { id: 'n1', content: t, dueAt: o.dueAt }]; },
    addTaskFromCapture: (p, parsed) => calls.push(['addTask', p.name, parsed]),
    quickDumpToOrbe: (t, c, x) => { calls.push(['dump', t, c, x]); return { item: { id: 'n1' }, created: Promise.resolve() }; },
    scheduleCaptureReminder: () => calls.push(['reminder']),
    formatDue: iso => iso.slice(0, 10),
    setTimerDuration: m => calls.push(['timer', m]),
    startPauseTimer: () => calls.push(['start']),
    navigate: v => calls.push(['navigate', v]),
    closeJarvis: () => {}
  });
  return app;
}

const run = (app, name, input) => app.runJarvisTool({ id: 'x', name, input });

test('soltar_pensamiento traduce la categoría visible a la clave guardada', () => {
  const app = fakeApp();
  const r = run(app, 'soltar_pensamiento', { texto: 'comprar pan', categoria: 'vida' });
  assert.equal(r.is_error, undefined);
  assert.equal(app.calls[0][2].category, 'humo_verde');
  run(app, 'soltar_pensamiento', { texto: 'algo', categoria: 'auto' });
  assert.equal(app.calls[1][2].category, undefined);
});

test('crear_tarea valida proyecto y fecha y pasa el tamaño', () => {
  const app = fakeApp();
  assert.equal(run(app, 'crear_tarea', { proyecto: 'Nada', titulo: 'x', tamano: 'S', para_cuando: null }).is_error, true);
  assert.equal(run(app, 'crear_tarea', { proyecto: 'CytoHelix', titulo: 'x', tamano: 'S', para_cuando: 'mañana' }).is_error, true);
  const ok = run(app, 'crear_tarea', { proyecto: 'cytohelix', titulo: 'Escribir intro', tamano: 'M', para_cuando: '2030-01-02T10:00:00+01:00' });
  assert.equal(ok.is_error, undefined);
  const [, name, parsed] = app.calls.at(-1);
  assert.equal(name, 'CytoHelix');
  assert.equal(parsed.effort, 'M');
  assert.equal(parsed.dueAt, '2030-01-02T09:00:00.000Z');
});

test('programar_aviso rechaza horas pasadas y programa las futuras', () => {
  const app = fakeApp();
  assert.equal(run(app, 'programar_aviso', { texto: 'x', cuando: '2000-01-01T00:00:00Z' }).is_error, true);
  const r = run(app, 'programar_aviso', { texto: 'llamar al banco', cuando: '2030-01-01T09:00:00Z' });
  assert.equal(r.is_error, undefined);
  const [name, , opts] = app.calls[0];
  assert.equal(name, 'captureThought');
  assert.equal(opts.category, 'humo_rojo');
  assert.equal(opts.dueAt, '2030-01-01T09:00:00.000Z');
});

test('recordar_dato guarda sin duplicar y empezar_foco limita minutos', () => {
  const app = fakeApp();
  run(app, 'recordar_dato', { dato: 'Trabaja mejor por la mañana' });
  run(app, 'recordar_dato', { dato: 'Trabaja mejor por la mañana' });
  // Sin sesión la memoria va a la cuenta «local»; con sesión, a la clave de ese usuario
  assert.equal(JSON.parse(store.get('nexus_jarvis_memoria:local')).length, 1);
  assert.equal(run(app, 'empezar_foco', { minutos: 500 }).is_error, true);
  run(app, 'empezar_foco', { minutos: 10 });
  assert.deepEqual(app.calls.map(c => c[0]), ['timer', 'start', 'navigate']);
});

test('herramienta desconocida devuelve error, no excepción', () => {
  assert.equal(run(fakeApp(), 'borrar_todo', {}).is_error, true);
});

test('soltar_pensamiento informa lo que pasó de verdad', () => {
  const app = fakeApp();
  app.nextCapture = { id: 't9', kind: 'task', projectName: 'CytoHelix' };
  assert.match(run(app, 'soltar_pensamiento', { texto: 'para cyto: x', categoria: 'auto' }).content, /tarea en CytoHelix/);
  app.nextCapture = { id: 'n2', content: 'pan', count: 3 };
  assert.match(run(app, 'soltar_pensamiento', { texto: 'pan', categoria: 'auto' }).content, /Ya estaba apuntado/);
});

test('programar_aviso falla si el pensamiento no quedó con fecha', () => {
  const app = fakeApp();
  app.nextCapture = { id: 'n3', content: 'banco' }; // p. ej. repetido sin dueAt
  assert.equal(run(app, 'programar_aviso', { texto: 'banco', cuando: '2030-01-01T09:00:00Z' }).is_error, true);
});

test('el resumen del día escapa nombres y conserva el formato', () => {
  const app = fakeApp();
  app.state.projects[0].name = '<img src=x onerror=alert(1)>';
  app.state.projects[0].status = 'activo';
  app.state.projects[0].lastActivity = '2020-01-01T00:00:00Z';
  Object.assign(app, {
    dueItems: () => [{ title: 'Pagar <b>luz</b>' }],
    getEnergyToday: () => 'media',
    propuestaAhora: ps => ({ project: ps[0], task: ps[0].tasks[0], pares: ps[0].tasks }),
    daysSince: () => 30
  });
  const out = String(app.buildBriefing());
  assert.ok(!out.includes('<img') && !out.includes('<b>'));
  assert.match(out, /&lt;img src=x/);
  assert.match(out, /<strong>/);
  assert.match(out, /<br>/);
});

test('anadir_a_lista crea la lista, encuentra la existente y no duplica pendientes', () => {
  const app = fakeApp();
  assert.equal(run(app, 'anadir_a_lista', { lista: '', elementos: ['x'] }).is_error, true);
  assert.equal(run(app, 'anadir_a_lista', { lista: 'Compras', elementos: [] }).is_error, true);
  const r = run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Pan', ' Leche ', ''] });
  assert.match(r.content, /Lista nueva Compras: Pan, Leche/);
  assert.equal(app.state.notas.length, 1);
  // "compra" encuentra "Compras"; «pan» ya está pendiente
  const r2 = run(app, 'anadir_a_lista', { lista: 'compra', elementos: ['pan', 'Huevos'] });
  assert.match(r2.content, /Añadido a Compras: Huevos/);
  assert.equal(app.state.notas.length, 1);
  assert.deepEqual(app.state.notas[0].items.map(i => i.text), ['Pan', 'Leche', 'Huevos']);
  assert.match(run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['PAN'] }).content, /Ya estaba todo/);
});

test('ver_listas y marcar_en_lista', () => {
  const app = fakeApp();
  assert.equal(run(app, 'ver_listas', { lista: null }).content, 'No hay listas.');
  run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Pan integral', 'Leche'] });
  assert.equal(run(app, 'ver_listas', { lista: null }).content, 'Compras (2 pendientes)');
  assert.equal(run(app, 'ver_listas', { lista: 'compras' }).content, 'Compras: Pan integral; Leche');
  assert.equal(run(app, 'ver_listas', { lista: 'Viaje' }).is_error, true);

  assert.match(run(app, 'marcar_en_lista', { lista: 'Compras', elemento: 'pan', hecho: true }).content, /Hecho en Compras: Pan integral/);
  assert.equal(app.state.notas[0].items[0].done, true);
  assert.equal(run(app, 'marcar_en_lista', { lista: 'Compras', elemento: 'pan', hecho: true }).is_error, true, 'ya estaba hecho');
  assert.equal(run(app, 'ver_listas', { lista: 'Compras' }).content, 'Compras: Leche');
  assert.match(run(app, 'marcar_en_lista', { lista: 'Compras', elemento: 'pan', hecho: false }).content, /De vuelta a pendiente/);
  assert.equal(run(app, 'marcar_en_lista', { lista: 'Nada', elemento: 'pan', hecho: true }).is_error, true);
  // Una lista archivada o borrada no se toca
  app.state.notas[0].archived = true;
  assert.equal(run(app, 'marcar_en_lista', { lista: 'Compras', elemento: 'leche', hecho: true }).is_error, true);
});

test('el contexto de Jarvis incluye las listas', () => {
  const app = fakeApp();
  run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Pan'] });
  assert.match(app.jarvisContext(true), /Listas: Compras \(1 pendientes\)/);
  assert.ok(!app.jarvisContext(false).includes('Listas:'));
});

// ---------------- Micro-pasos y módulos (Fases 20 y 26) ----------------
function appConModulos(encendidos = []) {
  const app = fakeApp();
  const docs = { habits: [], people: [], expenses: [] };
  Object.assign(app, {
    _guardarPasos: t => app.calls.push(['guardarPasos', t.id]),
    moduloActivo: id => encendidos.includes(id),
    modVivos: col => ModulosCore.vivos(docs[col]),
    modGuardar: (col, doc) => { docs[col] = [...docs[col].filter(d => d.id !== doc.id), doc]; return doc; },
    apuntarGasto: datos => { const g = FinanzasCore.crear(datos); if (g) docs.expenses.push(g); return g; },
    gastosVisiblesParaNexus: () => app.permisoGastos !== false,
    docs
  });
  return app;
}

test('partir_en_pasos añade pasos dentro de la tarea, sin duplicar', () => {
  const app = appConModulos();
  const tarea = app.state.projects[0].tasks[0];
  assert.equal(run(app, 'partir_en_pasos', { proyecto: null, tarea: 'no existe', pasos: ['a'] }).is_error, true);
  assert.equal(run(app, 'partir_en_pasos', { proyecto: null, tarea: 'paper', pasos: [] }).is_error, true);
  const r = run(app, 'partir_en_pasos', { proyecto: 'CytoHelix', tarea: 'leer paper', pasos: ['Abrir el PDF', 'Leer el resumen', '  '] });
  assert.equal(r.is_error, undefined);
  assert.match(r.content, /2 pasos añadidos a "Leer paper"\. El siguiente: Abrir el PDF/);
  assert.deepEqual(tarea.steps.map(s => [s.text, s.done]), [['Abrir el PDF', false], ['Leer el resumen', false]]);
  assert.match(run(app, 'partir_en_pasos', { proyecto: null, tarea: 'paper', pasos: ['abrir el pdf'] }).content, /ya estaban/);
  assert.match(run(app, 'ver_tareas', { proyecto: null }).content, /pasos 0\/2/);
});

test('marcar_paso marca el siguiente pendiente o el que se nombre', () => {
  const app = appConModulos();
  const tarea = app.state.projects[0].tasks[0];
  assert.match(run(app, 'marcar_paso', { tarea: 'paper', paso: null, hecho: true }).content, /no tiene pasos/);
  run(app, 'partir_en_pasos', { proyecto: null, tarea: 'paper', pasos: ['Abrir el PDF', 'Leer el resumen', 'Anotar tres ideas'] });
  assert.match(run(app, 'marcar_paso', { tarea: 'paper', paso: null, hecho: true }).content, /Paso hecho: Abrir el PDF \(1\/3\)\. Siguiente: Leer el resumen/);
  assert.match(run(app, 'marcar_paso', { tarea: 'paper', paso: 'ideas', hecho: true }).content, /Anotar tres ideas \(2\/3\)/);
  assert.equal(run(app, 'marcar_paso', { tarea: 'paper', paso: 'ideas', hecho: true }).is_error, true, 'ya estaba hecho');
  assert.match(run(app, 'marcar_paso', { tarea: 'paper', paso: 'abrir', hecho: false }).content, /de vuelta a pendiente/);
  assert.deepEqual(tarea.steps.map(s => s.done), [false, false, true]);
  run(app, 'marcar_paso', { tarea: 'paper', paso: null, hecho: true });
  assert.match(run(app, 'marcar_paso', { tarea: 'paper', paso: null, hecho: true }).content, /Todos los pasos hechos/);
});

test('las herramientas de módulos solo funcionan con el módulo encendido', () => {
  const apagado = appConModulos([]);
  for (const [nombre, input] of [['marcar_habito', { habito: 'Agua', hecho: true }], ['apuntar_gasto', { cantidad: 65, concepto: 'café' }], ['registrar_contacto', { persona: 'Ana' }]]) {
    const r = run(apagado, nombre, input);
    assert.equal(r.is_error, true);
    assert.match(r.content, /apagado/);
  }
  assert.ok(!apagado.jarvisContext(true).includes('Hábitos:'));

  const app = appConModulos(['habitos', 'personas', 'finanzas']);
  app.docs.habits.push(HabitosCore.crear({ name: 'Agua' }));
  app.docs.people.push(PersonasCore.crear({ name: 'Ana', everyDays: 7 }));
  const contexto = app.jarvisContext(true);
  assert.match(contexto, /Hábitos: Agua/);
  assert.match(contexto, /Personas: Ana/);

  assert.match(run(app, 'marcar_habito', { habito: 'agua', hecho: true }).content, /Hecho hoy: Agua/);
  assert.equal(HabitosCore.hecho(app.docs.habits[0], HabitosCore.claveDia(Date.now())), true);
  assert.equal(run(app, 'marcar_habito', { habito: 'yoga', hecho: true }).is_error, true);

  assert.match(run(app, 'apuntar_gasto', { cantidad: 65, concepto: 'café' }).content, /\$65 en café\. Esta semana: \$65/);
  assert.equal(run(app, 'apuntar_gasto', { cantidad: 0, concepto: 'nada' }).is_error, true);

  assert.match(run(app, 'registrar_contacto', { persona: 'ana' }).content, /hoy hablaste con Ana/);
  assert.ok(app.docs.people[0].lastContactAt);
  assert.equal(run(app, 'registrar_contacto', { persona: 'Zoe' }).is_error, true);
});

test('Nexus abierto desde un proyecto: sin IA apunta ahí, y el Baúl no sale al contexto (Fase 42)', () => {
  const app = fakeApp();
  const vistos = [];
  Object.assign(app, { saveState() {}, showToast() {}, render() {}, renderJarvisLog: x => vistos.push(String(x)) });
  app._jarvisProyecto = 'p1';
  app.runJarvisLocal('- revisar datos\n- pedir cita');
  assert.deepEqual(app.calls.filter(c => c[0] === 'addTask').map(c => [c[1], c[2].text]), [['CytoHelix', 'Revisar datos'], ['CytoHelix', 'Pedir cita']]);
  assert.match(app.jarvisContext(false), /Habla desde el proyecto: CytoHelix/);
  app.state.projects[0].inBaul = true;
  assert.ok(!app.jarvisContext(true).includes('CytoHelix'));
  app._jarvisProyecto = null;
  app.runJarvisLocal('suelto');
  assert.equal(app.calls.at(-1)[0], 'captureThought');
  // El panel no se cierra: dice dónde quedó lo dicho
  assert.match(vistos[0], /2 tareas añadidas a CytoHelix/);
  assert.match(vistos[1], /Guardado en Soltar: suelto/);
});

test('Nexus y la agenda: apunta, consulta y busca sin sacar el Baúl, gastos ni notas de personas (Fase 51)', () => {
  assert.equal(run(appConModulos([]), 'apuntar_evento', { titulo: 'x', cuando: '2030-01-01T10:00:00Z', minutos: 30 }).is_error, true);
  const app = appConModulos(['agenda', 'finanzas', 'personas']);
  const docs = [];
  const manana = new Date(Date.now() + 864e5).toISOString();
  Object.assign(app, { modVivos: () => docs, guardarEvento: d => { const e = AgendaCore.crear(d); if (e) docs.push(e); return e; } });
  assert.match(run(app, 'apuntar_evento', { titulo: 'Dentista', cuando: manana, minutos: 30 }).content, /Dentista/);
  assert.equal(run(app, 'apuntar_evento', { titulo: 'x', cuando: 'luego', minutos: 30 }).is_error, true);
  assert.match(run(app, 'ver_agenda', {}).content, /Dentista/);
  assert.match(app.jarvisContext(true), /Agenda de hoy/);
  app.state.settings = { ...app.state.settings, agenda: { nexus: false } };
  assert.doesNotMatch(app.jarvisContext(true), /Agenda de hoy/, 'el usuario apagó compartir la agenda');
  assert.equal(run(app, 'ver_agenda', {}).is_error, true);
  assert.equal(run(app, 'tiempo_libre', {}).is_error, true);
  app.state.settings.agenda = { nexus: true };
  app.state.modulos = { expenses: [{ id: 'g', note: 'secreto', amount: 5 }], people: [{ id: 'p', name: 'secreto' }] };
  app.state.projects.push({ id: 'b', name: 'secreto', inBaul: true, tasks: [{ title: 'secreto' }] });
  assert.equal(run(app, 'buscar', { texto: 'secreto' }).content, 'Nada con eso.');
  assert.match(run(app, 'buscar', { texto: 'paper' }).content, /Leer paper/);
});

test('Fases 53-57: completar tareas y consultar Soltar, hábitos, personas y gastos', () => {
  const app = appConModulos(['habitos', 'personas', 'finanzas']);
  app.marcarHecha = (pid, tid) => {
    const t = app.state.projects.find(p => p.id === pid).tasks.find(x => x.id === tid);
    const antes = t.column;
    t.column = 'victorias';
    return { deshacer: () => { t.column = antes; } };
  };
  assert.match(run(app, 'completar_tarea', { proyecto: null, tarea: 'paper' }).content, /Hecha: Leer paper \(CytoHelix\)/);
  assert.equal(app.state.projects[0].tasks[0].column, 'victorias');
  assert.equal(run(app, 'completar_tarea', { proyecto: null, tarea: 'paper' }).is_error, true, 'ya estaba hecha');

  assert.equal(run(app, 'ver_pensamientos', {}).content, 'Soltar está vacío.');
  app.state.pensadero = [{ content: 'idea' }, { content: 'pagar luz', category: 'humo_rojo' }, { content: 'vieja', isResolved: true }, { content: 'oculta', inBaul: true }];
  assert.equal(run(app, 'ver_pensamientos', {}).content, '2 sin repasar:\n🔴 pagar luz\nidea');

  assert.equal(run(app, 'ver_habitos', {}).content, 'No hay hábitos.');
  app.docs.habits.push(HabitosCore.crear({ name: 'Agua' }));
  assert.match(run(app, 'ver_habitos', {}).content, /Faltan hoy: Agua\nAgua: racha 0 \(mejor 0\), 0 de 7 días/);
  run(app, 'marcar_habito', { habito: 'agua', hecho: true });
  assert.match(run(app, 'ver_habitos', {}).content, /Hoy no falta ninguno\.\nAgua: racha 1 \(mejor 1\), 1 de 7/);

  assert.match(run(app, 'ver_personas', {}).content, /Nadie pendiente/);
  const hace = new Date(Date.now() - 20 * 864e5).toISOString();
  app.docs.people.push({ ...PersonasCore.crear({ name: 'Ana', everyDays: 7 }), createdAt: hace });
  assert.match(run(app, 'ver_personas', {}).content, /¿Le escribes a Ana\? Aún no hay ninguna charla apuntada/);

  run(app, 'apuntar_gasto', { cantidad: 65, concepto: 'café' });
  assert.match(run(app, 'ver_gastos', {}).content, /Semana: \$65\. Mes: \$65 \(\$[\d.,]+ al día\)\.[\s\S]*comida \$65 \(100%\)/);

  const apagado = appConModulos([]);
  for (const n of ['ver_habitos', 'ver_personas', 'ver_gastos']) assert.match(run(apagado, n, {}).content, /apagado/);
});

test('Fase 58: el mes frente al anterior', () => {
  const ahora = new Date(2026, 11, 15).getTime();
  const g = (d, amount) => ({ ...FinanzasCore.crear({ amount, note: 'x' }), createdAt: new Date(d).toISOString() });
  const t = FinanzasCore.totales([g(new Date(2026, 11, 2), 300), g(new Date(2026, 10, 20), 100), g(new Date(2026, 9, 20), 999)], ahora);
  assert.deepEqual([t.mes, t.mesAnterior, t.mesAnteriorHastaHoy], [300, 100, 0]);
  // Se compara a igualdad de días: el 15 de diciembre frente al 1-15 de noviembre
  assert.equal(FinanzasCore.comparacion(t), '$300 más que el mes pasado a estas alturas (cerró en $100).');
  const t2 = FinanzasCore.totales([g(new Date(2026, 11, 2), 300), g(new Date(2026, 10, 5), 100), g(new Date(2026, 10, 25), 400)], ahora);
  assert.deepEqual([t2.mesAnterior, t2.mesAnteriorHastaHoy], [500, 100]);
  assert.equal(FinanzasCore.comparacion(t2), '$200 más que el mes pasado a estas alturas (cerró en $500).');
  assert.equal(FinanzasCore.comparacion({ mes: 50, mesAnterior: 0 }), '');
  assert.equal(FinanzasCore.comparacion({ mes: 50, mesAnterior: 80 }), '$30 menos que el mes pasado ($80).');
});

test('Fase 59: ver_agenda acepta los días (1 a 30)', () => {
  const app = appConModulos(['agenda']);
  const docs = [AgendaCore.crear({ title: 'Lejos', start: new Date(Date.now() + 20 * 864e5).toISOString() })];
  app.modVivos = () => docs;
  assert.equal(run(app, 'ver_agenda', { dias: null }).content, 'Nada en 7 días.');
  assert.match(run(app, 'ver_agenda', { dias: 25 }).content, /Lejos/);
  assert.equal(run(app, 'ver_agenda', { dias: 1 }).content, 'Nada en 1 día.');
});

test('Fase 60: la copia JSON guarda los datos y nada más', () => {
  const c = JSON.parse(BuscarCore.copia({ projects: [{ id: 'p' }], notas: [], otro: 'no', settings: { theme: 't' } }, '2026-12-02'));
  assert.deepEqual(c, { app: 'Nexus', version: 1, fecha: '2026-12-02', datos: { projects: [{ id: 'p' }], notas: [], settings: { theme: 't' } } });
});

test('Fases 63-68: mover tareas, resolver pensamientos, energía, crear hábitos y personas, quitar gasto', () => {
  const app = appConModulos(['habitos', 'personas', 'finanzas']);
  app.moveTaskToColumn = (pid, tid, col) => { app.state.projects.find(p => p.id === pid).tasks.find(t => t.id === tid).column = col; return true; };
  assert.match(run(app, 'mover_tarea', { proyecto: null, tarea: 'paper', columna: 'enfoco' }).content, /En foco/);
  assert.equal(app.state.projects[0].tasks[0].column, 'enfoco');
  assert.equal(run(app, 'mover_tarea', { proyecto: null, tarea: 'paper', columna: 'victorias' }).is_error, true);

  app.saveState = () => app.calls.push(['save']);
  app.state.pensadero = [{ content: 'Pagar la luz' }];
  assert.match(run(app, 'resolver_pensamiento', { texto: 'luz' }).content, /Resuelto: Pagar la luz/);
  assert.equal(app.state.pensadero[0].isResolved, true);
  assert.equal(run(app, 'resolver_pensamiento', { texto: 'luz' }).is_error, true);

  app.setEnergyToday = n => app.calls.push(['energia', n]);
  assert.match(run(app, 'poner_energia', { nivel: 'baja' }).content, /baja/);
  assert.deepEqual(app.calls.at(-1), ['energia', 'baja']);
  assert.equal(run(app, 'poner_energia', { nivel: 'roja' }).is_error, true);

  assert.match(run(app, 'crear_habito', { nombre: 'Leer', hora: '21:00' }).content, /Hábito añadido: Leer \(aviso a las 21:00\)/);
  assert.match(run(app, 'crear_habito', { nombre: 'leer', hora: null }).content, /ya existe/);
  assert.equal(app.docs.habits.length, 1);
  assert.equal(run(app, 'crear_habito', { nombre: 'Pastilla', hora: null, medicacion: true }).is_error, true, 'la medicación necesita hora');
  assert.match(run(app, 'crear_habito', { nombre: 'Pastilla', hora: '09:00', medicacion: true }).content, /no muestra el nombre/);
  const med = app.docs.habits.find(h => h.name === 'Pastilla');
  assert.ok(med.med && med.discreet);

  assert.match(run(app, 'anadir_persona', { nombre: 'Luis', cada_dias: 14 }).content, /Luis, cada 14 días/);
  assert.match(run(app, 'anadir_persona', { nombre: 'luis', cada_dias: null }).content, /ya está/);

  assert.equal(run(app, 'quitar_ultimo_gasto', {}).is_error, true);
  app.borrarGasto = id => { app.docs.expenses = app.docs.expenses.filter(g => g.id !== id); };
  run(app, 'apuntar_gasto', { cantidad: 65, concepto: 'café' });
  assert.match(run(app, 'quitar_ultimo_gasto', {}).content, /Quitado: \$65 en café/);
  assert.equal(app.docs.expenses.length, 0);
});

test('Fases 69-71: media diaria, mejor racha y hábitos en CSV', () => {
  const ahora = new Date(2026, 11, 10, 12).getTime();
  const t = FinanzasCore.totales([{ ...FinanzasCore.crear({ amount: 100, note: 'x' }), createdAt: new Date(2026, 11, 2).toISOString() }], ahora);
  assert.equal(t.mediaDia, 10);

  let h = HabitosCore.crear({ name: 'Agua' });
  for (const d of [1, 2, 3, 4, 7, 8]) h = HabitosCore.marcar(h, HabitosCore.claveDia(new Date(2026, 11, d, 12).getTime()), true);
  assert.equal(HabitosCore.mejorRacha(h, ahora), 4);
  assert.equal(HabitosCore.racha(h, ahora), 2);

  const filas = BuscarCore.habitos([h, { deleted: true }]);
  assert.equal(filas.length, 7);
  assert.deepEqual(filas[1], ['2026-12-01', 'Agua']);
});

test('Fases 73-79: renombrar y fechar tareas, victorias, listas, agenda y energía', () => {
  const app = appConModulos(['agenda']);
  const guardadas = [];
  app._guardarTarea = (t, c) => guardadas.push(c);
  assert.match(run(app, 'renombrar_tarea', { tarea: 'paper', nuevo_titulo: 'Leer el paper de Ana' }).content, /ahora se llama "Leer el paper de Ana"/);
  assert.deepEqual(guardadas.pop(), { title: 'Leer el paper de Ana' });
  assert.equal(run(app, 'fecha_tarea', { tarea: 'paper', cuando: 'mañana' }).is_error, true);
  assert.match(run(app, 'fecha_tarea', { tarea: 'paper', cuando: '2030-01-02T10:00:00Z' }).content, /para 2030-01-02/);
  assert.equal(app.state.projects[0].tasks[0].dueAt, '2030-01-02T10:00:00.000Z');

  assert.match(run(app, 'ver_victorias', {}).content, /Todavía no hay/);
  app.state.projects[0].tasks.push({ id: 'v', title: 'Enviar CV', column: 'victorias' });
  assert.match(run(app, 'ver_victorias', {}).content, /1 victoria\. Las últimas:\nEnviar CV \(CytoHelix\)/);

  assert.match(run(app, 'crear_lista', { nombre: 'Viaje' }).content, /Lista creada en Notas: Viaje/);
  assert.match(run(app, 'crear_lista', { nombre: 'viaje' }).content, /ya existe/);
  run(app, 'anadir_a_lista', { lista: 'Viaje', elementos: ['pasaporte', 'cargador'] });
  assert.match(run(app, 'quitar_de_lista', { lista: 'viaje', elemento: 'carga' }).content, /Quitado de Viaje: cargador/);
  assert.equal(run(app, 'quitar_de_lista', { lista: 'viaje', elemento: 'carga' }).is_error, true);
  assert.match(run(app, 'ver_listas', { lista: 'Viaje' }).content, /Viaje: pasaporte$/);

  const eventos = [AgendaCore.crear({ title: 'Dentista', start: new Date(Date.now() + 864e5).toISOString() })];
  app.modVivos = col => (col === 'events' ? eventos.filter(e => !e.deleted) : col === 'energy' ? [{ id: FocoCore.claveDia(Date.now()), level: 'alta' }] : []);
  app.modBorrar = (col, id) => { eventos.find(e => e.id === id).deleted = true; };
  app.modGuardar = (col, doc) => { const i = eventos.findIndex(e => e.id === doc.id); eventos[i] = doc; return doc; };
  assert.match(run(app, 'quitar_evento', { titulo: 'denti' }).content, /Quitado de la agenda: Dentista/);
  assert.equal(run(app, 'quitar_evento', { titulo: 'denti' }).is_error, true);
  // Se puede deshacer desde el chat
  Object.assign(app, { saveState() {}, render() {}, renderJarvisLog() {} });
  app.deshacerJarvis();
  assert.ok(eventos.some(e => e.title === 'Dentista' && !e.deleted));
  assert.match(app.jarvisContext(false), /deshizo con el botón: Quitado de la agenda: Dentista/);
  app._jarvisDeshacer = [];

  const energia = run(app, 'ver_energia', {}).content.split('\n');
  assert.equal(energia.length, 7);
  assert.match(energia[6], /alta$/);
  assert.match(energia[0], /sin dato$/);
});

test('Fases 80-81: gastos más altos y próximos cumpleaños', () => {
  const ahora = new Date(2026, 11, 10, 12).getTime();
  const g = (amount, d = 5) => ({ ...FinanzasCore.crear({ amount, note: 'n' + amount }), createdAt: new Date(2026, 11, d).toISOString() });
  assert.deepEqual(FinanzasCore.mayores([g(10), g(500), g(80), g(9999, 1 - 40), g(200)], ahora).map(x => x.amount), [500, 200, 80]);
  const p = (name, birthday) => PersonasCore.crear({ name, birthday });
  assert.deepEqual(PersonasCore.cumpleanos([p('A', '12-20'), p('B', '01-05'), p('C', '06-01'), p('D', '')], ahora), [{ name: 'A', dias: 10 }, { name: 'B', dias: 26 }]);
});

test('Fases 83-91: el día, proyectos, Ahora, tiempo libre, listas y quitar de módulos', () => {
  const app = appConModulos(['agenda', 'habitos', 'personas']);
  app._guardarTarea = () => {};
  const tareas = app.state.projects[0].tasks;
  assert.equal(run(app, 'ver_para_hoy', {}).content, 'Nada con fecha para hoy.');
  tareas.push({ id: 'a', title: 'Pagar luz', column: 'proximo', dueAt: new Date(Date.now() - 3 * 864e5).toISOString() });
  assert.match(run(app, 'ver_para_hoy', {}).content, /^Vencida: Pagar luz \(CytoHelix\)$/);

  assert.equal(run(app, 'aplazar_tarea', { tarea: 'luz', dias: 0 }).is_error, true);
  assert.match(run(app, 'aplazar_tarea', { tarea: 'luz', dias: 2 }).content, /aplazada/);
  const dif = new Date(tareas[1].dueAt).getTime() - Date.now();
  assert.ok(dif > 1.9 * 864e5 && dif < 2.1 * 864e5, 'vencida: cuenta desde hoy');

  app.daysSince = () => 4;
  assert.equal(run(app, 'ver_proyectos', {}).content, 'CytoHelix [activo]: 2 pendientes, 4 días sin tocar');

  app.propuestaAhora = () => ({ project: app.state.projects[0], task: { title: 'Leer paper', steps: [{ text: 'Abrir PDF' }] }, energy: 'baja' });
  assert.equal(run(app, 'que_hago_ahora', {}).content, 'Con energía baja: Leer paper (CytoHelix). Primer paso: Abrir PDF');

  const eventos = [];
  app.modVivos = col => (col === 'events' ? eventos : col === 'habits' ? app.docs.habits.filter(d => !d.deleted) : col === 'people' ? app.docs.people.filter(d => !d.deleted) : []);
  assert.match(run(app, 'tiempo_libre', {}).content, /libre/);
  eventos.push(AgendaCore.crear({ title: 'Reunión', start: new Date(Date.now() + 90 * 60000).toISOString() }));
  if (new Date(Date.now() + 90 * 60000).getDate() === new Date().getDate()) assert.match(run(app, 'tiempo_libre', {}).content, /Quedan (89|90) minutos hasta Reunión/);

  run(app, 'anadir_a_lista', { lista: 'Compra', elementos: ['pan', 'leche'] });
  run(app, 'marcar_en_lista', { lista: 'Compra', elemento: 'pan', hecho: true });
  assert.match(run(app, 'vaciar_hechos', { lista: 'compra' }).content, /1 elemento quitado de Compra/);
  assert.match(run(app, 'vaciar_hechos', { lista: 'compra' }).content, /no tiene nada hecho/);
  assert.match(run(app, 'renombrar_lista', { lista: 'compra', nuevo_nombre: 'Súper' }).content, /ahora se llama "Súper"/);
  assert.match(run(app, 'ver_listas', { lista: 'Súper' }).content, /Súper: leche$/);

  app.modBorrar = (col, id) => { app.docs[col].find(d => d.id === id).deleted = true; };
  app.docs.habits.push(HabitosCore.crear({ name: 'Agua' }));
  app.docs.people.push(PersonasCore.crear({ name: 'Ana' }), PersonasCore.crear({ name: 'Mariana' }), PersonasCore.crear({ name: 'Leo Ruiz' }));
  assert.match(run(app, 'quitar_habito', { habito: 'agua' }).content, /Hábito quitado: Agua/);
  assert.equal(run(app, 'quitar_habito', { habito: 'agua' }).is_error, true);
  const leo = run(app, 'quitar_persona', { persona: 'leo' });
  assert.equal(leo.is_error, true, 'quitar pide el nombre completo');
  assert.match(leo.content, /¿Te refieres a Leo Ruiz\?/);
  assert.match(run(app, 'quitar_persona', { persona: 'ana' }).content, /Ana ya no está/);
  assert.equal(run(app, 'quitar_persona', { persona: 'ana' }).is_error, true, 'nunca cae en Mariana');
  assert.equal(app.docs.people.find(p => p.name === 'Mariana').deleted, undefined);
});

test('Fases 93-101: deshacer, listas enteras, personas, hábitos, gastos, foco, semana y etiquetas', () => {
  const app = appConModulos(['personas', 'habitos', 'finanzas']);
  app.moveTaskToColumn = (pid, tid, col) => { app.state.projects.find(p => p.id === pid).tasks.find(t => t.id === tid).column = col; };
  assert.equal(run(app, 'deshacer_tarea', { tarea: 'paper' }).is_error, true);
  app.state.projects[0].tasks[0].column = 'victorias';
  assert.match(run(app, 'deshacer_tarea', { tarea: 'paper' }).content, /vuelve a Próximo paso/);
  assert.equal(app.state.projects[0].tasks[0].column, 'proximo');

  run(app, 'anadir_a_lista', { lista: 'Compra', elementos: ['pan', 'leche'] });
  assert.match(run(app, 'marcar_todo_lista', { lista: 'compra' }).content, /2 hechos en Compra/);
  assert.match(run(app, 'marcar_todo_lista', { lista: 'compra' }).content, /no tiene pendientes/);

  app.docs.people.push({ ...PersonasCore.crear({ name: 'Ana' }), lastContactAt: new Date(Date.now() - 3 * 864e5).toISOString() });
  assert.match(run(app, 'ultima_vez_persona', { persona: 'ana' }).content, /Hace 3 días que hablaste con Ana/);

  app.docs.habits.push(HabitosCore.crear({ name: 'Agua' }));
  run(app, 'marcar_habito', { habito: 'agua', hecho: true });
  const mapa = run(app, 'ver_habito', { habito: 'agua' }).content.split('\n');
  assert.equal(mapa.length, 15);
  assert.match(mapa[14], /hecho$/);

  run(app, 'apuntar_gasto', { cantidad: 65, concepto: 'café' });
  run(app, 'apuntar_gasto', { cantidad: 35, concepto: 'pan' });
  assert.match(run(app, 'gastos_de', { texto: 'comida' }).content, /2 gastos este mes, \$100/);
  assert.match(run(app, 'gastos_de', { texto: 'café' }).content, /1 gasto este mes, \$65/);
  assert.match(run(app, 'gastos_de', { texto: 'uber' }).content, /Nada/);

  assert.match(run(app, 'pausar_foco', {}).content, /no estaba/);
  app.timer = { isRunning: true, secondsLeft: 600 };
  app.startPauseTimer = () => { app.timer.isRunning = false; };
  assert.match(run(app, 'pausar_foco', {}).content, /quedan 10 min/);

  assert.match(run(app, 'ver_semana', {}).content, /^Esta semana: \d+ min de foco, \d+ tareas cerradas/);

  assert.match(run(app, 'etiquetar_lista', { lista: 'compra', etiquetas: ['#Casa', 'súper', 'casa'] }).content, /Compra: casa, súper\./);
  assert.equal(run(app, 'listas_con_etiqueta', { etiqueta: 'Casa' }).content, 'Compra');
  assert.match(run(app, 'listas_con_etiqueta', { etiqueta: 'trabajo' }).content, /Ninguna/);
});

test('Fases 103-111: archivar y fijar listas, plan de hoy, foco, personas y hábitos', () => {
  const app = appConModulos(['personas', 'habitos']);
  run(app, 'anadir_a_lista', { lista: 'Compra', elementos: ['pan'] });
  assert.match(run(app, 'fijar_lista', { lista: 'compra', fijar: true }).content, /fijada arriba/);
  assert.match(run(app, 'archivar_lista', { lista: 'compra', archivar: true }).content, /archivada/);
  assert.equal(app.state.notas[0].archived, true);
  assert.match(run(app, 'archivar_lista', { lista: 'compra', archivar: false }).content, /recuperada/);

  assert.match(run(app, 'ver_plan_de_hoy', {}).content, /No dejaste nada dicho/);
  app.primeroDeHoy = () => 'Llamar al banco';
  app.semanaActual = () => ({ focos: 'Tesis' });
  assert.equal(run(app, 'ver_plan_de_hoy', {}).content, 'Ayer dejaste dicho que lo primero es: Llamar al banco\nFoco de la semana: Tesis');

  app.timer = { isRunning: false, secondsLeft: 1500, durationMinutes: 25 };
  assert.match(run(app, 'reanudar_foco', {}).content, /No hay un foco en pausa/);
  app.timer.secondsLeft = 600;
  app.startPauseTimer = () => { app.timer.isRunning = true; };
  assert.match(run(app, 'reanudar_foco', {}).content, /quedan 10 min/);
  app.resetTimer = () => { app.timer.isRunning = false; };
  assert.match(run(app, 'reiniciar_foco', {}).content, /reiniciado/);

  app.docs.people.push(PersonasCore.crear({ name: 'Ana' }));
  assert.equal(run(app, 'cumple_persona', { persona: 'ana', fecha: '31-12' }).is_error, true);
  assert.match(run(app, 'cumple_persona', { persona: 'ana', fecha: '12-31' }).content, /31 de diciembre/);
  assert.equal(run(app, 'cada_cuanto_persona', { persona: 'ana', dias: 5 }).is_error, true);
  assert.match(run(app, 'cada_cuanto_persona', { persona: 'ana', dias: 14 }).content, /cada 14 días/);
  assert.deepEqual([app.docs.people[0].birthday, app.docs.people[0].everyDays], ['12-31', 14]);

  app.docs.habits.push(HabitosCore.crear({ name: 'Agua' }));
  assert.equal(run(app, 'hora_habito', { habito: 'agua', hora: '25:00' }).is_error, true);
  assert.match(run(app, 'hora_habito', { habito: 'agua', hora: '08:30' }).content, /aviso a las 08:30/);
  assert.match(run(app, 'hora_habito', { habito: 'agua', hora: null }).content, /sin aviso/);
  assert.match(run(app, 'dias_habito', { habito: 'agua', dias: [1, 3, 5] }).content, /Agua: /);
  assert.deepEqual(app.docs.habits[0].days, [1, 3, 5]);
});

test('Notas: Baúl, proyecto y pensamientos convertidos', () => {
  const a = NotasCore.crear({ kind: 'lista', title: 'Súper' });
  const b = NotasCore.crear({ kind: 'nota', title: 'Secreta' });
  b.inBaul = true;
  a.projectId = 'p1';
  assert.deepEqual(NotasCore.visibles([a, b]).map(n => n.title), ['Súper']);
  assert.deepEqual(NotasCore.visibles([a, b], { baul: true }).map(n => n.title), ['Secreta']);
  assert.equal(NotasCore.visibles([a, b], { proyecto: 'p2' }).length, 0);
  const lista = NotasCore.desdePensamiento('Viaje\npasaporte\nmaleta', 'lista');
  assert.equal(lista.title, 'Viaje');
  assert.deepEqual(lista.items.map(i => i.text), ['pasaporte', 'maleta']);
  assert.equal(NotasCore.desdePensamiento('comprar pan', 'lista').items[0].text, 'comprar pan');
  assert.equal(NotasCore.desdePensamiento('una idea suelta', 'nota').text, 'una idea suelta');
  assert.equal(NotasCore.desdePensamiento('   ', 'nota'), null);
  assert.equal(NotasCore.anadirTexto(a, 'leche'), true);
  assert.equal(NotasCore.pendientes(a).at(-1).text, 'leche');
  const n = NotasCore.crear({ kind: 'nota', text: 'hola' });
  NotasCore.anadirTexto(n, 'adiós');
  assert.equal(n.text, 'hola\nadiós');
});

test('conversación y memoria van por cuenta y el panel se olvida al cerrar sesión', () => {
  store.clear();
  store.set('nexus_jarvis_memoria', JSON.stringify(['dato antiguo']));
  store.set('nexus_session_user', 'ana');
  const app = Object.assign(fakeApp(), { closeJarvis() {} });
  // Lo antiguo (sin usuario) pasa una vez a la cuenta que abre Nexus
  assert.match(app.jarvisContext(true), /dato antiguo/);
  assert.equal(store.has('nexus_jarvis_memoria'), false);
  run(app, 'recordar_dato', { dato: 'Le gusta el té' });
  assert.equal(JSON.parse(store.get('nexus_jarvis_memoria:ana')).length, 2);
  // Otra cuenta en el mismo dispositivo no ve nada de Ana
  store.set('nexus_session_user', 'luis');
  assert.ok(!app.jarvisContext(true).includes('té'));
  // Las claves llevan el prefijo nexus_: cuentas.js las aparta o las borra con el resto de la cuenta
  assert.ok([...store.keys()].filter(k => k.includes('jarvis')).every(k => k.startsWith('nexus_')));
  app._jarvisDeshacer = [{ texto: 'x', fn() {} }];
  globalThis.document = { getElementById: () => null };
  try { app.borrarDatosNexus(); } finally { delete globalThis.document; }
  assert.equal(app.jarvisBotonDeshacer(), null);
  store.clear();
});

test('deshacer devuelve lo que Nexus quitó de una lista y de Personas', () => {
  const app = appConModulos(['personas']);
  const personas = [PersonasCore.crear({ name: 'Marta' })];
  Object.assign(app, {
    modVivos: col => (col === 'people' ? personas.filter(p => !p.deleted) : []),
    modBorrar: (col, id) => { personas.find(p => p.id === id).deleted = true; },
    modGuardar: (col, doc) => { const i = personas.findIndex(p => p.id === doc.id); personas[i] = doc; return doc; },
    saveState() {}, render() {}, renderJarvisLog() {}
  });
  const lista = NotasCore.crear({ kind: 'lista', title: 'Compra' });
  lista.items = [NotasCore.crearItem('pan'), NotasCore.crearItem('leche')];
  app.state.notas.push(lista);
  app._jarvisDeshacer = [];
  run(app, 'quitar_persona', { persona: 'Marta' });
  run(app, 'quitar_de_lista', { lista: 'compra', elemento: 'pan' });
  assert.equal(app._jarvisDeshacer.length, 2);
  assert.ok(String(app.jarvisBotonDeshacer()).includes('2 cambios'));
  app.deshacerJarvis();
  assert.ok(!personas[0].deleted);
  assert.equal(NotasCore.pendientes(lista).length, 2);
  assert.equal(app.jarvisBotonDeshacer(), null);
});

test('Finanzas: sin permiso, Nexus apunta gastos pero no ve importes ni conceptos', () => {
  const app = appConModulos(['finanzas']);
  app.permisoGastos = false;
  assert.equal(run(app, 'apuntar_gasto', { cantidad: 65, concepto: 'café secreto' }).content, 'Gasto apuntado.');
  assert.equal(app.docs.expenses.length, 1);
  for (const n of ['ver_gastos', 'gastos_de']) {
    const r = run(app, n, { texto: 'café' });
    assert.equal(r.is_error, true, n);
    assert.match(r.content, /permiso/);
  }
  assert.match(app.jarvisContext(true), /no ver importes/);
  app.borrarGasto = id => { app.docs.expenses = app.docs.expenses.filter(g => g.id !== id); };
  assert.equal(run(app, 'quitar_ultimo_gasto', {}).content, 'Quitado el último gasto apuntado.');
  app.permisoGastos = true;
  assert.ok(!app.jarvisContext(true).includes('no ver importes'));
});

test('apuntar_nota crea una nota de texto o añade a la existente, y se puede deshacer', () => {
  const app = fakeApp();
  Object.assign(app, { saveState() {}, render() {}, renderJarvisLog() {} });
  assert.equal(run(app, 'apuntar_nota', { nota: null, texto: '  ' }).is_error, true);
  assert.equal(run(app, 'apuntar_nota', { nota: null, texto: 'Llamar al seguro por la ventana rota' }).content, 'Nota nueva en Notas.');
  assert.match(run(app, 'apuntar_nota', { nota: 'Ideas', texto: 'App para regar plantas' }).content, /Nota nueva en Notas: Ideas/);
  assert.equal(app.state.notas.length, 2);
  assert.equal(app.state.notas[1].kind, 'nota');
  app._jarvisDeshacer = []; // turno nuevo
  // «ideas» encuentra la nota «Ideas» y añade una línea al final
  assert.match(run(app, 'apuntar_nota', { nota: 'ideas', texto: 'Podcast de TDAH' }).content, /Añadido a la nota Ideas/);
  assert.equal(app.state.notas[1].text, 'App para regar plantas\nPodcast de TDAH');
  // Lo dicho más largo que el título no cae en otra nota: crea la suya
  assert.match(run(app, 'apuntar_nota', { nota: 'Ideas para la boda', texto: 'Flores' }).content, /Nota nueva en Notas: Ideas para la boda/);
  // Una lista con el mismo nombre no cuenta como nota
  run(app, 'anadir_a_lista', { lista: 'Viaje', elementos: ['pasaporte'] });
  assert.match(run(app, 'apuntar_nota', { nota: 'Viaje', texto: 'Hotel junto a la estación' }).content, /Nota nueva/);
  app.deshacerJarvis();
  // Deshace todo lo del turno: la línea añadida, la lista nueva y la nota nueva
  assert.equal(app.state.notas[1].text, 'App para regar plantas');
  assert.equal(app.state.notas.filter(n => !n.deleted).length, 2);
  assert.ok(app.state.notas.find(n => n.title === 'Ideas para la boda').deleted);
});

test('anadir_a_lista se puede deshacer: quita lo añadido o la lista nueva', () => {
  const app = fakeApp();
  Object.assign(app, { saveState() {}, render() {}, renderJarvisLog() {} });
  run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Pan'] });
  app._jarvisDeshacer = [];
  run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Leche', 'Huevos'] });
  app.deshacerJarvis();
  assert.deepEqual(NotasCore.pendientes(app.state.notas[0]).map(i => i.text), ['Pan']);
  run(app, 'anadir_a_lista', { lista: 'Farmacia', elementos: ['Ibuprofeno'] });
  app.deshacerJarvis();
  assert.equal(app.state.notas.find(n => n.title === 'Farmacia').deleted, true);
});

test('los destinos externos reciben lo creado y un fallo no rompe la acción', () => {
  const app = fakeApp();
  const eventos = [];
  const quitar = app.registrarDestinoNexus(e => eventos.push(e));
  app.registrarDestinoNexus(() => { throw new Error('sin red'); });
  const orig = console.warn; console.warn = () => {};
  try {
    assert.equal(run(app, 'anadir_a_lista', { lista: 'Compras', elementos: ['Pan', 'Leche'] }).is_error, undefined);
    run(app, 'apuntar_nota', { nota: 'Ideas', texto: 'Algo' });
    run(app, 'crear_tarea', { proyecto: 'CytoHelix', titulo: 'Escribir intro', tamano: 'S', para_cuando: null });
  } finally { console.warn = orig; }
  assert.deepEqual(eventos.map(e => [e.tipo, e.accion, e.titulo]), [['lista', 'crear', 'Compras'], ['nota', 'crear', 'Ideas'], ['tarea', 'crear', 'Escribir intro']]);
  assert.deepEqual(eventos[0].elementos, ['Pan', 'Leche']);
  quitar();
  run(app, 'apuntar_nota', { nota: 'Ideas', texto: 'Otra' });
  assert.equal(eventos.length, 3);
});

test('sin IA entiende «lista …: a, b y c» y «nota: …»; lo demás va a Soltar', () => {
  const app = fakeApp();
  const vistos = [];
  Object.assign(app, { saveState() {}, showToast() {}, render() {}, renderJarvisLog: x => vistos.push(String(x)), jarvisProyecto: () => null });
  app.runJarvisLocal('Lista de la compra: pan, leche y huevos');
  assert.equal(app.state.notas[0].title, 'Compra');
  assert.deepEqual(NotasCore.pendientes(app.state.notas[0]).map(i => i.text), ['pan', 'leche', 'huevos']);
  assert.match(vistos.at(-1), /Lista nueva Compra/);
  assert.match(vistos.at(-1), /Deshacer/);
  app.runJarvisLocal('añade a la lista de la compra: café');
  assert.equal(app.state.notas.length, 1);
  assert.equal(NotasCore.pendientes(app.state.notas[0]).length, 4);
  app.runJarvisLocal('nota: el código del portal es 4512');
  assert.equal(app.state.notas[1].kind, 'nota');
  assert.equal(app.state.notas[1].text, 'el código del portal es 4512');
  app.runJarvisLocal('apunta en la nota de ideas: taller de cerámica');
  assert.equal(app.state.notas[2].title, 'ideas');
  app.runJarvisLocal('apunta en la nota ideas: huerto');
  assert.equal(app.state.notas[2].text, 'taller de cerámica\nhuerto');
  assert.ok(!app.calls.some(c => c[0] === 'captureThought'));
  app.runJarvisLocal('Apunta: llamar a mamá');
  assert.equal(app.calls.at(-1)[0], 'captureThought');
});

// ---------------- Nexus actúa en Finanzas, Hábitos y Notas (también sin IA) ----------------
function appLocal(encendidos = ['finanzas', 'habitos']) {
  const app = appConModulos(encendidos);
  const vistos = [];
  Object.assign(app, {
    vistos, saveState() {}, showToast() {}, render() {}, jarvisProyecto: () => null,
    renderJarvisLog: x => vistos.push(String(x)),
    borrarGasto: id => { app.docs.expenses = app.docs.expenses.filter(g => g.id !== id); }
  });
  return app;
}

test('sin IA: «apunta gasto 30» y «cobré 500» van a Finanzas, con Deshacer y «Abrir Finanzas»', () => {
  const app = appLocal();
  app.runJarvisLocal('apunta gasto 30');
  assert.equal(app.docs.expenses.length, 1);
  assert.equal(app.docs.expenses[0].amount, 30);
  assert.match(app.vistos.at(-1), /Gasto apuntado en Finanzas/);
  assert.match(app.vistos.at(-1), /Abrir Finanzas/);
  assert.match(app.vistos.at(-1), /Deshacer/);
  app.deshacerJarvis();
  assert.equal(app.docs.expenses.length, 0);
  app.runJarvisLocal('apunta un gasto de 45 en gasolina ayer');
  assert.equal(app.docs.expenses.at(-1).note, 'gasolina');
  app.runJarvisLocal('anota 120 de luz');
  assert.equal(app.docs.expenses.at(-1).amount, 120);
  app.runJarvisLocal('cobré 500 de sueldo');
  assert.equal(app.docs.expenses.at(-1).ingreso, true);
  assert.ok(!app.calls.some(c => c[0] === 'captureThought'));
});

test('sin IA: «¿cuánto gasté esta semana?» responde con los datos de Finanzas', () => {
  const app = appLocal();
  app.runJarvisLocal('¿cuánto gasté esta semana?');
  assert.match(app.vistos.at(-1), /No hay gastos apuntados esta semana/);
  app.docs.expenses.push({ ...FinanzasCore.crear({ amount: 30, note: 'café' }), createdAt: new Date(Date.now() - 1000).toISOString() });
  app.docs.expenses.push({ ...FinanzasCore.crear({ amount: 70, note: 'uber' }), createdAt: new Date(Date.now() - 1000).toISOString() });
  app.runJarvisLocal('¿cuánto gasté esta semana?');
  assert.match(app.vistos.at(-1), /Esta semana llevas \$100 \(2 gastos\)/);
  app.runJarvisLocal('cuánto llevo gastado en uber este mes');
  assert.match(app.vistos.at(-1), /\$70 en uber \(1 gasto\)/);
  assert.equal(app.docs.expenses.length, 2);
});

test('FinanzasCore.consulta entiende periodos, filtros, ingresos y saldo', () => {
  assert.deepEqual(FinanzasCore.consulta('¿Cuánto me gasté en comida la semana pasada?'), { periodo: 'semana_pasada', filtro: 'comida', ingresos: false, saldo: false });
  assert.equal(FinanzasCore.consulta('cuánto gasté ayer').periodo, 'ayer');
  assert.equal(FinanzasCore.consulta('cuanto llevo gastado').periodo, 'mes');
  assert.equal(FinanzasCore.consulta('cuánto cobré este mes').ingresos, true);
  assert.equal(FinanzasCore.consulta('saldo del mes').saldo, true);
  assert.equal(FinanzasCore.consulta('gasté 30 en café'), null);
  assert.equal(FinanzasCore.consulta('apunta gasto 30'), null);
  const ahora = new Date(2026, 11, 13, 12).getTime(); // domingo
  const g = (amount, note, dia, extra = {}) => ({ id: note, amount, note, createdAt: new Date(2026, 11, dia, 10).toISOString(), ...extra });
  const gastos = [g(10, 'café', 13), g(20, 'super', 12), g(40, 'cine', 5), g(500, 'sueldo', 1, { ingreso: true })];
  assert.equal(FinanzasCore.resumenPeriodo(gastos, ahora, { periodo: 'hoy' }).total, 10);
  assert.equal(FinanzasCore.resumenPeriodo(gastos, ahora, { periodo: 'ayer' }).total, 20);
  assert.equal(FinanzasCore.resumenPeriodo(gastos, ahora, { periodo: 'semana' }).total, 30);
  assert.equal(FinanzasCore.resumenPeriodo(gastos, ahora, { periodo: 'semana_pasada' }).total, 40);
  const mes = FinanzasCore.resumenPeriodo(gastos, ahora, { periodo: 'mes' });
  assert.deepEqual([mes.total, mes.ingresos, mes.saldo], [70, 500, 430]);
});

test('sin IA: «hice ejercicio» marca el hábito; lo que no es un hábito sigue a Soltar', () => {
  const app = appLocal();
  app.docs.habits.push(HabitosCore.crear({ name: 'Ejercicio 20 min' }));
  app.runJarvisLocal('hice ejercicio');
  const h = app.docs.habits[0];
  assert.equal(HabitosCore.hecho(h, HabitosCore.claveDia(Date.now())), true);
  assert.match(app.vistos.at(-1), /Hecho hoy: Ejercicio 20 min/);
  assert.match(app.vistos.at(-1), /Abrir Hábitos/);
  app.deshacerJarvis();
  assert.equal(HabitosCore.hecho(app.docs.habits[0], HabitosCore.claveDia(Date.now())), false);
  app.runJarvisLocal('marca la tarea informe como hecha');
  assert.equal(app.calls.at(-1)[0], 'captureThought');
});

test('sin IA: «haz una lista de viaje» crea la lista en Notas con «Ver en Notas»', () => {
  const app = appLocal([]);
  app.runJarvisLocal('haz una lista de viaje');
  assert.equal(app.state.notas[0].kind, 'lista');
  assert.equal(app.state.notas[0].title, 'Viaje');
  assert.match(app.vistos.at(-1), /Ver en Notas/);
});

test('sin IA: «haz una lista de compras con pan, leche y huevos» crea la lista con sus casillas', () => {
  const app = appLocal([]);
  app.runJarvisLocal('haz una lista de compras con pan, leche y huevos');
  assert.equal(app.state.notas[0].title, 'Compras');
  assert.deepEqual(app.state.notas[0].items.map(i => i.text), ['pan', 'leche', 'huevos']);
  app.runJarvisLocal('crea una lista viaje: cargador; pasaporte');
  assert.deepEqual(app.state.notas.find(n => n.title === 'Viaje').items.map(i => i.text), ['cargador', 'pasaporte']);
});

test('cuanto_gaste responde por periodo y respeta el permiso', () => {
  const app = appConModulos(['finanzas']);
  app.docs.expenses.push({ ...FinanzasCore.crear({ amount: 25, note: 'café' }), createdAt: new Date(Date.now() - 1000).toISOString() });
  assert.match(run(app, 'cuanto_gaste', { periodo: 'semana', que: null, tipo: 'gastos' }).content, /\$25/);
  app.permisoGastos = false;
  assert.equal(run(app, 'cuanto_gaste', { periodo: 'semana', que: null, tipo: 'gastos' }).is_error, true);
});

test('ronda 2: medicación sin nombre, búsqueda en un solo sentido con dudas y Deshacer en lo que cambia', () => {
  const app = appConModulos(['habitos']);
  app.docs.habits.push(HabitosCore.crear({ name: 'Metilfenidato' }), HabitosCore.crear({ name: 'Leer' }));
  app.docs.habits[0].med = true;
  const habitos = run(app, 'ver_habitos', {}).content;
  assert.ok(!habitos.includes('Metilfenidato') && habitos.includes('Medicación') && habitos.includes('Leer'));

  const tareas = app.state.projects[0].tasks;
  tareas.push({ id: 't2', title: 'Llamar', column: 'proximo' }, { id: 't3', title: 'Llamar a Ana', column: 'proximo' });
  assert.equal(app.jarvisFindTask('llamar al banco', null), null, 'no cae en «Llamar» por estar contenida en lo dicho');
  assert.equal(app.jarvisFindTask('llamar', null).task.id, 't2', 'exacta primero');
  tareas.push({ id: 't4', title: 'Llamar a Luis', column: 'proximo' });
  const r = run(app, 'renombrar_tarea', { tarea: 'llamar a', nuevo_titulo: 'x' });
  assert.equal(r.is_error, true);
  assert.match(r.content, /varias parecidas: Llamar a Ana \(CytoHelix\); Llamar a Luis/);

  app._guardarTarea = () => {};
  app._jarvisDeshacer = [];
  run(app, 'renombrar_tarea', { tarea: 'paper', nuevo_titulo: 'Leer el paper' });
  run(app, 'fecha_tarea', { tarea: 'paper', cuando: '2030-01-02T10:00:00Z' });
  app.state.pensadero = [{ id: 'n', content: 'idea suelta' }];
  app.saveState = () => {};
  run(app, 'resolver_pensamiento', { texto: 'idea' });
  assert.equal(app._jarvisDeshacer.length, 3);
  app._jarvisDeshacer.reverse().forEach(d => d.fn());
  assert.equal(tareas[0].title, 'Leer paper');
  assert.equal(tareas[0].dueAt, null);
  assert.equal(app.state.pensadero[0].isResolved, false);
});

test('si Nexus falla, lo dicho se guarda en Soltar con un toque y una sola vez', () => {
  const app = fakeApp();
  let pintado = '';
  app.renderJarvisLog = x => { pintado = String(x || ''); };
  app._jarvisSinGuardar = 'llamar al <banco>';
  app.soltarLoDicho();
  assert.equal(app.calls.filter(c => c[0] === 'captureThought').length, 1);
  assert.equal(app.calls.find(c => c[0] === 'captureThought')[1], 'llamar al <banco>');
  assert.match(pintado, /Guardado en Soltar: llamar al &lt;banco/);
  app.soltarLoDicho();
  assert.equal(app.calls.filter(c => c[0] === 'captureThought').length, 1);
});
