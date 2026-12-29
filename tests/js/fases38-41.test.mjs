// Fases 38-41: contexto en Ahora, etiquetas en listas, volcado y menos botones a la vista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const NotasCore = require('../../js/notas-core.js');
const CapturaParser = require('../../js/captura-parser.js');
const EnergiaCore = require('../../js/energia-core.js');
const PasosCore = require('../../js/pasos-core.js');

let els = {};
const store = new Map();
const document = { getElementById: id => els[id] || null, querySelectorAll: () => [], activeElement: null };
const localStorage = { getItem: k => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) };
const paleta = { humo_general: { hex: '#fff', icon: '·', name: 'General' }, humo_rojo: { hex: '#f00', icon: 'R', name: 'Urgente' } };
const methods = {};
let ContextoCore;
for (const r of ['features/contexto', 'features/volcado', 'views/notas', 'views/ahora-hoy', 'views/soltar']) {
  const src = readFileSync(new URL(`../../js/app/${r}.js`, import.meta.url), 'utf8');
  const mod = { exports: {} };
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'NotasCore', 'CapturaParser', 'EnergiaCore', 'PasosCore', 'document', 'localStorage', 'setTimeout', 'SMOKE_PALETTE', 'SMOKE_VISIBLE_KEYS', 'categoriaVisible', 'module', src)(
    m => Object.assign(methods, m), html, raw, accion, NotasCore, CapturaParser, EnergiaCore, PasosCore, document, localStorage, () => 0, paleta, Object.keys(paleta), x => x, mod);
  if (r === 'features/contexto') ContextoCore = mod.exports;
}
function app(state = {}) {
  els = {};
  store.clear();
  return Object.assign(Object.create(methods), {
    state: { settings: {}, projects: [], pensadero: [], notas: [], ...state }, toasts: [], hojas: [],
    timer: { secondsLeft: 1500, durationMinutes: 25 },
    saveState() {}, render() {}, showToast(m) { this.toasts.push(m); }, guardarNotas() {},
    abrirHoja(id, c) { this.hojas.push(String(c)); }, cerrarHoja() {},
    escapeHtml: s => String(s), uriArg: s => s, getEnergyToday: () => 'media', ordenarPorEnergia: x => x,
    ajustarTiempoATarea() {}, renderEstimacion: () => '', renderCabida: () => '', renderMedidorEnergia: () => '', renderCandidatoModulos: () => '', renderRutinasBar: () => '', renderQuickReviewPrompt: () => '', hechoDeHoy: () => ({ minutos: 0, hechas: [] })
  });
}
// Lo que se ve sin desplegar nada
const sinPlegados = s => s.replace(/<details[\s\S]*?<\/details>/g, '');
const botones = s => (s.match(/<button[^]*?<\/button>/g) || []).filter(b => !/^<button[^]*?underline[^]*?>/.test(b.split('>')[0] + '>'));
const equilibrado = (s, t) => assert.equal((s.match(new RegExp(`<${t}[\\s>]`, 'g')) || []).length, (s.match(new RegExp(`</${t}>`, 'g')) || []).length, `<${t}> sin cerrar`);
const proyecto = (id, ambito, extra = {}) => ({ id, name: `P-${id}`, status: 'activo', ambito, tasks: [{ id: `t${id}`, title: `Tarea ${id}`, column: 'enfoco' }], ...extra });

test('38. contexto: solo quedan los proyectos elegidos y no deja la vista sin salida', () => {
  const a = app({ projects: [proyecto('1', 'trabajo', { status: 'en_ejecucion' }), proyecto('2', 'casa'), proyecto('3'), proyecto('4', 'estudio', { inBaul: true })] });
  assert.deepEqual(ContextoCore.enUso(a.state.projects), ['trabajo', 'casa'], 'el Baúl no cuenta');
  const c = { innerHTML: '' };
  a.renderViewAhora(c);
  assert.match(c.innerHTML, /Tarea 1/);
  a.setAmbitoAhora('casa');
  a.selectedKanbanProjectId = '1';
  a.renderViewAhora(c);
  assert.ok(c.innerHTML.includes('Tarea 2') && !c.innerHTML.includes('Tarea 1'), 'ni el proyecto seleccionado se cuela');
  assert.match(a.renderAmbitos(), /value="casa" selected/);
  a.state.projects[1].ambito = '';
  assert.equal(a.ambitoAhora(), '', 'sin proyectos de ese contexto vuelve a Todo');
  store.set('nexus_ambito', JSON.stringify({ date: 'ayer', valor: 'trabajo' }));
  assert.equal(a.ambitoAhora(), '', 'dura un día');
  store.set('nexus_ambito', '{roto');
  assert.equal(a.ambitoAhora(), '');
  assert.equal(app({ projects: [proyecto('1')] }).renderAmbitos(), '', 'sin usarlo no se pinta');
  assert.equal(ContextoCore.limpiar('toString'), '');
});

test('39. etiquetas: limpieza, filtro, búsqueda y mezcla', () => {
  assert.deepEqual(NotasCore.limpiarEtiquetas('#Casa, casa,  Súper  mercado ,,a,b,c,d'), ['casa', 'súper mercado', 'a', 'b', 'c']);
  const x = NotasCore.crear({ title: 'X' });
  const y = NotasCore.crear({ title: 'Y' });
  x.labels = ['casa'];
  assert.deepEqual(NotasCore.visibles([x, y], { etiqueta: 'casa' }).map(n => n.title), ['X']);
  assert.deepEqual(NotasCore.visibles([x, y], { busqueda: 'cas' }).map(n => n.title), ['X']);
  assert.deepEqual(NotasCore.todasEtiquetas([x, y, { ...y, labels: ['z'], deleted: true }]), ['casa']);
  const vacia = { ...x, labels: [], metaAt: '2099-01-01T00:00:00Z' };
  assert.deepEqual(NotasCore.mezclar(x, vacia).labels, [], 'quitarlas también se sincroniza');
  const a = app({ notas: [x, y] });
  els = { 'notas-grid': { innerHTML: '' }, 'notas-etiquetas': { innerHTML: '' } };
  a.setNotaEtiquetas(y.id, '<b>, casa');
  a.renderNotasGrid();
  assert.match(String(els['notas-etiquetas'].innerHTML), /#&lt;b&gt;/);
  a.setNotasEtiqueta('casa');
  assert.match(String(els['notas-grid'].innerHTML), /#casa/);
  a.setNotaEtiquetas(x.id, '');
  a.setNotaEtiquetas(y.id, '');
  a.renderNotasGrid();
  assert.equal(a.notasEtiqueta, '', 'una etiqueta que desaparece no deja la vista vacía');
});

test('40. volcado: separa frases, no abreviaturas ni decimales, y no repite', () => {
  const s = CapturaParser.separarVolcado;
  assert.deepEqual(s('Llamar al Dr. López. Comprar pan; leche\n- comprar pan\n¿Pagué la luz? Cuesta 3.50 pesos y además ver a Ana.'),
    ['Llamar al Dr. López', 'Comprar pan', 'leche', '¿Pagué la luz?', 'Cuesta 3.50 pesos', 'ver a Ana']);
  assert.deepEqual(s('pan y leche, huevos'), ['pan y leche, huevos']);
  assert.deepEqual(s('  '), []);
  assert.deepEqual(s(null), []);
});

test('40. volcado: nada se guarda hasta confirmar y se elige un solo paso', () => {
  const a = app();
  const guardadas = [];
  Object.assign(a, {
    captureThought(t, o) { guardadas.push([t, o.skipSplit, o.silent]); return t.startsWith('gasté') ? [{ kind: 'gasto', content: t }] : [{ id: `id-${t}`, content: t }]; },
    quickDispatchThoughtToProject(id) { this.enviado = id; }
  });
  a.setVolcado('');
  a.separarVolcado();
  assert.match(a.toasts[0], /al menos una/);
  a.setVolcado('Uno <i>\ndos\ntres\ngasté 5');
  a.separarVolcado();
  assert.match(a.hojas.at(-1), /Uno &lt;i&gt;/);
  a.setIdeaVolcado(1, 'dos bis');
  a.quitarIdeaVolcado(2);
  assert.equal(guardadas.length, 0);
  a.guardarVolcado();
  assert.deepEqual(guardadas, [['Uno <i>', true, true], ['dos bis', true, true], ['gasté 5', true, true]]);
  assert.equal((a.hojas.at(-1).match(/elegirPasoVolcado/g) || []).length, 2, 'un gasto no es un paso');
  assert.equal(a._volcado, '');
  a.elegirPasoVolcado('id-dos bis');
  assert.equal(a.enviado, 'id-dos bis');
});

test('41. Ahora: antes de empezar solo Empezar y Listo como botones; lo demás son enlaces o está plegado', () => {
  const a = app({ projects: [proyecto('1')] });
  const c = { innerHTML: '' };
  a.renderViewAhora(c);
  const s = c.innerHTML;
  for (const t of ['div', 'section', 'details', 'button', 'summary']) equilibrado(s, t);
  for (const m of ['startTinyStep', 'startPauseTimer', 'pulsarListoAhora', 'abrirElegirTareaAhora', 'setTimerDuration', 'addTimerMinutes', 'resetTimer', 'toggleBrownNoise', 'zen-volume-slider', 'breakTaskIntoSteps', 'thought-drain-panel', 'abrirNoSeEnergia']) assert.ok(s.includes(m), m);
  // El panel para soltar una distracción está oculto hasta que se pide
  const visible = sinPlegados(s).replace(/<div id="thought-drain-panel" class="hidden[\s\S]*?<\/section>/, '');
  assert.equal(botones(visible).length, 2, 'Empezar y Listo');
  assert.ok(!s.includes('breakdownTaskWithAI') && !s.includes('setNoisePreset'), 'sin el desglose repetido ni los sonidos que no existían');
  a.recordarPanel('ahora-mas');
  a.renderViewAhora(c);
  assert.match(c.innerHTML, /<details open/);
});

test('41. Soltar: color y filtro plegados, con el volcado a la vista', () => {
  const a = app();
  const c = { innerHTML: '' };
  a.renderViewSoltar(c);
  for (const t of ['div', 'details', 'button', 'summary', 'span']) equilibrado(c.innerHTML, t);
  const visible = sinPlegados(c.innerHTML);
  assert.ok(!visible.includes('smoke-reactor-btn') && !visible.includes('filterPensaderoSmoke'));
  assert.ok(c.innerHTML.includes('smoke-reactor-btn') && c.innerHTML.includes('filterPensaderoSmoke'));
  assert.equal(botones(visible).length, 2, 'dictar y Soltar (Nexus ya tiene su botón flotante)');
  assert.ok(visible.includes('abrirVolcado'));
});
