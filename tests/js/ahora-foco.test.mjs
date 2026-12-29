// «Ahora»: temporizador que no pierde cambios ni bloques, «Listo» por pasos o con pregunta,
// candidatas de todos los proyectos y pantalla distinta durante el foco.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const PasosCore = require('../../js/pasos-core.js');

let els = {};
const store = new Map();
const document = { getElementById: id => els[id] || null, querySelectorAll: () => [], documentElement: { classList: { contains: () => false } } };
const localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, String(v)), removeItem: k => store.delete(k) };
const intervalos = [];
const setInterval = fn => { intervalos.push(fn); return intervalos.length; };
const clearInterval = () => {};
const methods = {};
// NexusAhora vive en ahora-hoy.js y la usan los demás (en el navegador es global)
globalThis.NexusAhora = { EFFORT_MINUTES: { XS: 5, S: 15, M: 45, L: 90 } };
for (const r of ['views/ahora-hoy', 'features/temporizador', 'features/modos-foco']) {
  const src = readFileSync(new URL(`../../js/app/${r}.js`, import.meta.url), 'utf8');
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'PasosCore', 'document', 'localStorage', 'setInterval', 'clearInterval', 'setTimeout', 'window', 'navigator', src)(
    m => Object.assign(methods, m), html, raw, accion, PasosCore, document, localStorage, setInterval, clearInterval, () => 0, {}, {});
}

function app(state = {}) {
  els = {};
  store.clear();
  intervalos.length = 0;
  return Object.assign(Object.create(methods), {
    state: { settings: {}, projects: [], ...state }, toasts: [], hojas: {}, renders: 0, checkouts: [], focos: [],
    timer: { durationMinutes: 25, secondsLeft: 1500, isRunning: false, intervalId: null },
    currentView: 'ahora',
    saveState() {}, render() { this.renders++; }, showToast(m) { this.toasts.push(m); },
    abrirHoja(id, c) { this.hojas[id] = String(c); }, cerrarHoja(id) { delete this.hojas[id]; },
    escapeHtml: s => String(s).replace(/</g, '&lt;'), uriArg: s => encodeURIComponent(s),
    getEnergyToday: () => 'media', ordenarPorEnergia: x => x, proyectosDeAhora: p => p, focoTick() {},
    endOfToday: () => new Date('2026-12-10T23:59:59').getTime(),
    renderEstimacion: () => '', renderCabida: () => '', renderMedidorEnergia: () => '', renderCandidatoModulos: () => '',
    renderRutinasBar: () => '', renderAmbitos: () => '', renderPasosResumen: () => '', hechoDeHoy: () => ({ minutos: 0, hechas: [] }),
    panelAbierto: () => false, stopBrownNoise() {}, triggerDopamineReward() {}, registrarEstimacion() {},
    sendSystemNotification: () => Promise.resolve(), openCheckout(id) { this.checkouts.push(id); },
    recordFocusSession(min) { this.focos.push(min); },
    _tareaPorId(pid, tid) {
      const project = this.state.projects.find(p => p.id === pid);
      const task = project && project.tasks.find(t => t.id === tid);
      return task ? { project, task } : null;
    },
    toggleTaskStep(pid, tid, sid) { this.pasoMarcado = sid; },
    // La «Hecha» única vive en js/app/views/hacer.js (se prueba en tareas.test.mjs)
    marcarHecha(pid, tid) { this._tareaPorId(pid, tid).task.column = 'victorias'; return { deshacer() {} }; }
  });
}

test('+5 min y cambiar la duración también valen con el temporizador en marcha', () => {
  const a = app();
  a.startPauseTimer();
  const fin = a.timer.endAt;
  a.addTimerMinutes(5);
  assert.equal(a.timer.endAt, fin + 5 * 60000, 'el final se mueve, así el siguiente tic no lo deshace');
  a.setTimerDuration(2);
  assert.ok(Math.abs(a.timer.endAt - (Date.now() + 120000)) < 1000);
  intervalos[0]();
  assert.ok(a.timer.secondsLeft <= 120 && a.timer.secondsLeft >= 119);
});

test('el temporizador sobrevive a cerrar la app', () => {
  const a = app();
  a.startPauseTimer();
  const guardado = store.get('nexus_temporizador');
  assert.ok(guardado && JSON.parse(guardado).isRunning);

  const b = app();
  store.set('nexus_temporizador', guardado);
  assert.equal(b.restaurarTemporizador(), 'sigue');
  assert.ok(b.timer.isRunning && b.timer.secondsLeft > 1490);
  assert.equal(b.restaurarTemporizador(), null, 'solo una vez');

  const c = app();
  const viejo = { ...JSON.parse(guardado), endAt: Date.now() - 60000, segmentStart: Date.now() - 26 * 60000, at: Date.now() - 26 * 60000 };
  store.set('nexus_temporizador', JSON.stringify(viejo));
  assert.equal(c.restaurarTemporizador(), 'terminado');
  assert.deepEqual(c.focos, [25], 'se guardan los minutos del bloque que terminó con la app cerrada');
  assert.equal(c.timer.isRunning, false);

  const d = app();
  store.set('nexus_temporizador', JSON.stringify({ ...viejo, at: Date.now() - 13 * 3600000 }));
  assert.equal(d.restaurarTemporizador(), null, 'lo de hace más de 12 horas se descarta');
});

test('al terminar un bloque se ofrece descanso; el descanso no cuenta como foco', () => {
  const a = app();
  a.timer.focusedMs = 25 * 60000;
  a.onTimerComplete();
  assert.deepEqual(a.focos, [25]);
  assert.match(a.hojas['bloque-terminado'], /empezarDescanso/);
  a.empezarDescanso(5);
  assert.equal(a.timer.modo, 'descanso');
  assert.equal(a.timer.segmentStart, null);
  assert.equal(a.timer.secondsLeft, 300);
  a.timer.isRunning = false;
  a.onTimerComplete();
  assert.deepEqual(a.focos, [25], 'el descanso no suma minutos');
  assert.equal(a.timer.modo, 'foco');
  assert.equal(a.timer.durationMinutes, 25, 'vuelve a la duración del bloque');
});

test('«Listo» para el reloj, guarda el foco y marca el paso o pregunta', () => {
  const conPasos = { id: 't1', title: 'Con pasos', column: 'enfoco', steps: [{ id: 's1', text: 'Uno', done: true }, { id: 's2', text: 'Dos', done: false }] };
  const sinPasos = { id: 't2', title: 'Sin pasos', column: 'enfoco' };
  const a = app({ projects: [{ id: 'p', name: 'P', status: 'activo', tasks: [conPasos, sinPasos] }] });
  a.startPauseTimer();
  a.timer.segmentStart = Date.now() - 3 * 60000;
  a.pulsarListoAhora('p', 't1');
  assert.equal(a.timer.isRunning, false);
  assert.deepEqual(a.focos, [3]);
  assert.equal(a.pasoMarcado, 's2', 'marca el siguiente paso, no la tarea entera');

  a.pulsarListoAhora('p', 't2');
  assert.match(a.hojas['listo-ahora'], /terminarTareaAhora/);
  a.soloAvanceAhora('p', 't2');
  assert.equal(sinPasos.column, 'enfoco', 'solo avance: la tarea sigue donde estaba');
  assert.ok(!a.hojas['listo-ahora']);

  a.pulsarListoAhora('p', 't2');
  a.terminarTareaAhora('p', 't2');
  assert.equal(sinPasos.column, 'victorias');
});

test('candidatas de todos los proyectos: primero lo que vence hoy', () => {
  const a = app({ projects: [
    { id: 'a', name: 'A', status: 'en_ejecucion', tasks: [{ id: 'a1', title: 'A uno', column: 'enfoco' }] },
    { id: 'b', name: 'B', status: 'activo', tasks: [
      { id: 'b1', title: 'B buzón', column: 'buzon' },
      { id: 'b2', title: 'B próximo', column: 'proximo' },
      { id: 'b3', title: 'B vence', column: 'proximo', dueAt: '2026-12-10T10:00:00' }] },
    { id: 'c', name: 'C', status: 'hibernado', tasks: [{ id: 'c1', title: 'C dormida', column: 'enfoco', dueAt: '2026-12-09T10:00:00' }] }] });
  const p = a.propuestaAhora();
  assert.deepEqual(p.pares.map(x => x.task.id), ['b3', 'a1', 'b2'], 'sin buzón de otros proyectos ni hibernados');
  assert.equal(p.project.id, 'b');
  a.elegirTareaAhora(1);
  assert.equal(a.propuestaAhora().task.id, 'a1');
  a.abrirElegirTareaAhora();
  assert.match(a.hojas['elegir-tarea-ahora'], /A uno/);
});

test('durante el foco la pantalla se aligera y aparece «Soltar algo»', () => {
  const a = app({ projects: [{ id: 'p', name: '<b>P</b>', status: 'activo', tasks: [{ id: 't', title: 'T', column: 'enfoco' }] }] });
  const c = { innerHTML: '' };
  a.renderViewAhora(c);
  assert.ok(c.innerHTML.includes('abrirNoSeEnergia') && !c.innerHTML.includes('>💡 Soltar algo<'));
  assert.ok(!c.innerHTML.includes('<b>P</b>'), 'el nombre del proyecto va escapado');
  a.timer.isRunning = true;
  a.renderViewAhora(c);
  assert.ok(!c.innerHTML.includes('abrirNoSeEnergia') && !c.innerHTML.includes('startTinyStep'));
  assert.match(c.innerHTML, /💡 Soltar algo/);
});

test('la vista Hoy escapa nombre, objetivo y pensamientos', () => {
  const src = readFileSync(new URL('../../js/app/views/ahora-hoy.js', import.meta.url), 'utf8');
  assert.ok(!/\$\{heroProject\.(name|objective)\}/.test(src));
  assert.ok(!/\$\{item\.content\}/.test(src));
});

test('el bloque guarda su proyecto: otra pantalla o recargar no lo cambian', () => {
  const a = app({ projects: [{ id: 'p', name: 'P', status: 'activo', tasks: [{ id: 't', title: 'T', column: 'enfoco' }] }] });
  a._ahoraProjectId = 'p';
  a.startPauseTimer();
  assert.equal(a.timer.projectId, 'p');
  a.currentView = 'hacer';
  a.selectedKanbanProjectId = 'otro';
  assert.equal(a.getFocusProjectId(), 'p', 'los minutos van al proyecto del bloque');
  assert.equal(JSON.parse(store.get('nexus_temporizador')).projectId, 'p');
});

test('durante el foco la tarea queda fija y «Otra» elige por id sin volver atrás', () => {
  const a = app({ projects: [{ id: 'p', name: 'P', status: 'activo', tasks: [
    { id: 't1', title: 'Uno', column: 'enfoco' }, { id: 't2', title: 'Dos', column: 'enfoco' }, { id: 't3', title: 'Tres', column: 'enfoco' }] }] });
  a.nextAhoraCandidate();
  assert.equal(a.propuestaAhora().task.id, 't2');
  a.nextAhoraCandidate();
  assert.equal(a.propuestaAhora().task.id, 't3', 'no vuelve a la que se saltó');
  a.ahoraTareaElegida = null; a._ahoraSaltadas = null;
  a.timer.isRunning = true;
  a.renderViewAhora({ innerHTML: '' });
  assert.deepEqual(a.ahoraTareaElegida, { projectId: 'p', taskId: 't1' });
  a.state.projects[0].tasks.reverse(); // una sincronización reordena
  assert.equal(a.propuestaAhora().task.id, 't1');
});

test('cerrar sesión para el bloque y suelta la tarea; la fecha de «Cambiar tarea» es real', () => {
  const a = app({ projects: [{ id: 'p', name: 'P', status: 'activo', tasks: [{ id: 't', title: 'T', column: 'enfoco', dueAt: '2030-01-05T10:00:00' }] }] });
  a.formatDue = () => '5 ene';
  a.startPauseTimer();
  a._ahoraTask = { id: 't', title: 'T' };
  a.pararFocoAlCerrarSesion();
  assert.equal(a.timer.isRunning, false);
  assert.equal(a.getFocusProjectId(), null);
  assert.equal(a._ahoraTask, null);
  assert.equal(store.get('nexus_temporizador'), undefined);
  a.abrirElegirTareaAhora();
  assert.match(a.hojas['elegir-tarea-ahora'], /📅 5 ene/);
  assert.ok(!a.hojas['elegir-tarea-ahora'].includes('📅 hoy'));
});

// ---------------- Un solo camino para el foco ----------------
const dosProyectos = () => ({ projects: [
  { id: 'a', name: 'A', status: 'en_ejecucion', tasks: [{ id: 'a1', title: 'A uno', column: 'enfoco', effort: 'XS' }] },
  { id: 'b', name: 'B', status: 'activo', nextAction: 'Llamar <al> banco', logs: [{ achievement: 'Envié el <formulario>' }],
    tasks: [{ id: 'b1', title: 'B uno', column: 'proximo', effort: 'L' }, { id: 'b2', title: 'B dos', column: 'proximo' }] },
  { id: 'c', name: 'C', status: 'activo', nextAction: 'Primer paso de C', tasks: [] }] });
function conNavegacion(estado) {
  const a = app(estado);
  a.currentView = 'hoy';
  a.navigate = v => { a.currentView = v; };
  return a;
}

test('«Recordar dónde me quedé» abre Ahora con la tarea de ese proyecto y lo último que se logró', () => {
  const a = conNavegacion(dosProyectos());
  a.recordarDondeQuede('b');
  assert.equal(a.currentView, 'ahora');
  assert.equal(a.propuestaAhora().task.id, 'b1');
  assert.equal(a.timer.isRunning, false, 'recordar no pone el reloj en marcha');
  const c = { innerHTML: '' };
  a.renderViewAhora(c);
  assert.match(c.innerHTML, /Envié el &lt;formulario>|Envié el &lt;formulario&gt;/);
  assert.match(c.innerHTML, /Dejaste anotado/);
  assert.ok(!c.innerHTML.includes('<formulario>') && !c.innerHTML.includes('<al>'));
  a.abrirEnAhora('a');
  a.renderViewAhora(c);
  assert.ok(!c.innerHTML.includes('Dejaste anotado'), 'solo sale cuando se pide');
});

test('un proyecto sin tareas abre Ahora con su siguiente paso, y «Listo» lo suelta', () => {
  const a = conNavegacion(dosProyectos());
  a.abrirEnAhora('c');
  assert.equal(a.propuestaAhora().project.id, 'c');
  assert.equal(a.propuestaAhora().task.title, 'Primer paso de C');
  a.elegirTareaAhora(0);
  assert.equal(a.propuestaAhora().project.id, 'c');
  a.pulsarListoAhora('c', 'task-temp');
  assert.equal(a.propuestaAhora().project.id, 'a');
  a.abrirEnAhora('no-existe');
  assert.equal(a.propuestaAhora().project.id, 'a');
});

test('Proyectos sugiere lo mismo que Ahora y empieza con el tiempo de la tarea', () => {
  const a = conNavegacion(dosProyectos());
  Object.assign(a, { daysSince: () => 0, getFreshness: () => ({ label: '' }), getMonthlyHeatmapHistory: () => [], getFocusMinutes: () => 0,
    renderProyectosModo: () => '', renderDueTodayCard: () => '', renderStalledProjectsCard: () => '', renderQuickReviewPrompt: () => '',
    renderProjectCard: () => '', renderProjectCardStitch: () => '', activeFilterEnergy: 'all' });
  const c = { innerHTML: '' };
  a.renderViewHoy(c);
  assert.match(c.innerHTML, /A uno/);
  assert.match(c.innerHTML, /Empezar · 5 min/);
  a.nextAhoraCandidate();
  a.renderViewHoy(c);
  assert.match(c.innerHTML, /B uno/);
  assert.match(c.innerHTML, /Empezar · 45 min/, 'una tarea de 90 min empieza por un bloque de 45');
  a.empezarSugerencia('b', 'b2');
  assert.equal(a.currentView, 'ahora');
  assert.equal(a.propuestaAhora().task.id, 'b2');
  assert.ok(a.timer.isRunning);
  assert.equal(a.timer.durationMinutes, 15);
  assert.equal(a.timer.projectId, 'b');
  a.empezarSugerencia('b', 'b2');
  assert.ok(a.timer.isRunning, 'volver a pulsar no pausa');
});

test('el reloj toma el tiempo de la tarea sin pisar lo que elegiste ni un bloque empezado', () => {
  const a = app();
  const corta = { id: 'x', effort: 'XS' }, normal = { id: 'y', effort: 'S' };
  a.ajustarTiempoATarea(corta);
  assert.equal(a.timer.secondsLeft, 300);
  a._ahoraTask = corta;
  a.setTimerDuration(25);
  a.ajustarTiempoATarea(corta);
  assert.equal(a.timer.durationMinutes, 25, 'tu elección vale para esa tarea');
  assert.equal(a.minutosDelBloque(corta), 25);
  a.ajustarTiempoATarea(normal);
  assert.equal(a.timer.durationMinutes, 15, 'otra tarea, su tiempo');
  a.timer.secondsLeft = 400;
  a.ajustarTiempoATarea(corta);
  assert.equal(a.timer.secondsLeft, 400, 'un bloque a medias no cambia');
});

test('ya no quedan las pantallas aparte de Zen ni de Despegue', () => {
  const lee = r => readFileSync(new URL(`../../${r}`, import.meta.url), 'utf8');
  assert.ok(!/zen-overlay|despegue-/.test(lee('index.html')));
  assert.ok(!/openZenMode|closeZenMode|openDespegue/.test(lee('js/app.js') + lee('js/app/views/hacer.js') + lee('js/app/features/ia-nexus.js')));
});
