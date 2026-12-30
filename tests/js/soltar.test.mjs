// Soltar: el color elegido vale para una sola captura, el filtro no decide categorías,
// la voz entiende los nombres actuales y nada sin escapar llega al HTML.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { html, raw, accion } = require('../../js/app/ui/html.js');
const CapturaParser = require('../../js/captura-parser.js');
const NotasCore = require('../../js/notas-core.js');
const { SMOKE_PALETTE, SMOKE_VISIBLE_KEYS, categoriaVisible, etiquetaDe } = require('../../js/smoke-palette.js');

const els = {};
const document = { getElementById: id => els[id] || null, querySelectorAll: () => [] };
const methods = {};
for (const r of ['features/captura', 'views/soltar']) {
  const src = readFileSync(new URL(`../../js/app/${r}.js`, import.meta.url), 'utf8');
  new Function('defineAppMethods', 'html', 'raw', 'accion', 'CapturaParser', 'NotasCore', 'document', 'navigator', 'setTimeout',
    'SMOKE_PALETTE', 'SMOKE_VISIBLE_KEYS', 'categoriaVisible', 'etiquetaDe', src)(
    m => Object.assign(methods, m), html, raw, accion, CapturaParser, NotasCore, document, { language: 'es-MX' }, () => 0,
    SMOKE_PALETTE, SMOKE_VISIBLE_KEYS, categoriaVisible, etiquetaDe);
}

function app(state = {}) {
  return Object.assign(Object.create(methods), {
    state: { settings: {}, projects: [], pensadero: [], notas: [], ...state },
    toasts: [], notificaciones: 0, currentView: 'soltar', pensaderoSmokeFilter: 'all', backendAvailable: false,
    saveState() {}, render() {}, updateBadges() {}, cleanDuplicateThoughts() {}, triggerDopamineReward() {}, actualizarCargaOrbe() {},
    getPensaderoItem(id) { return this.state.pensadero.find(p => p.id === id); },
    showToast(m) { this.toasts.push(m); }, sendSystemNotification() { this.notificaciones++; },
    capturarGasto: () => false, uid: (() => { let n = 0; return () => `id${++n}`; })(),
    escapeHtml: s => String(s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;'),
    uriArg: s => s, panelAbierto: () => false, renderQuickReviewPrompt: () => '', renderSelectorPaso: () => '', moduloActivo: () => false
  });
}
const soltar = (a, texto) => { els['soltar-input'] = { value: texto, focus() {} }; a.quickSoltar(); };

test('tras clasificar algo como Urgente, lo siguiente no hereda la categoría', async () => {
  const a = app();
  soltar(a, 'pagar el impuesto urgente');
  await new Promise(r => setImmediate(r));
  assert.equal(a.state.pensadero[0].category, 'humo_rojo');
  soltar(a, 'comprar pan');
  await new Promise(r => setImmediate(r));
  const pan = a.state.pensadero.find(p => p.content === 'Comprar pan');
  assert.equal(pan.category, 'humo_naranja', 'lo clasifica el clasificador, no el color anterior');
  assert.equal(a.pensaderoSmokeFilter, 'all', 'el filtro de la lista no cambia solo');
});

test('el color elegido a mano vale para una sola captura', () => {
  const a = app();
  a.elegirColorCaptura('humo_dorado');
  soltar(a, 'algo sin pistas uno');
  soltar(a, 'algo sin pistas dos');
  assert.equal(a.state.pensadero.find(p => p.content === 'Algo sin pistas uno').category, 'humo_dorado');
  assert.equal(a.state.pensadero.find(p => p.content === 'Algo sin pistas dos').category, 'humo_general');
  a.elegirColorCaptura('humo_rojo');
  a.elegirColorCaptura('humo_rojo');
  assert.equal(a.colorCaptura, null, 'tocar el mismo color lo quita');
});

test('el filtro de la lista no decide la categoría de lo que se suelta', () => {
  const a = app();
  a.pensaderoSmokeFilter = 'humo_ceniza';
  soltar(a, 'otra cosa sin pistas');
  assert.equal(a.state.pensadero[0].category, 'humo_general');
});

test('sin notificaciones del sistema por cada captura', () => {
  const a = app();
  soltar(a, 'urgente: llamar al banco');
  soltar(a, 'cosa sin pistas');
  assert.equal(a.notificaciones, 0);
});

test('la lista repintada agrupa Vida y Luego igual que la vista', () => {
  const a = app({ pensadero: [
    { id: '1', content: 'a', category: 'humo_purpura' }, { id: '2', content: 'b', category: 'humo_verde' },
    { id: '3', content: 'c', category: 'humo_blanco' }, { id: '4', content: 'd', category: 'humo_rojo' },
    { id: '5', content: 'e', category: 'humo_verde', inBaul: true }
  ] });
  els['pensadero-list'] = { innerHTML: '' };
  a.pensaderoSmokeFilter = 'humo_verde';
  a.renderPensaderoItemsOnly();
  const vida = els['pensadero-list'].innerHTML;
  assert.ok(vida.includes('>a</p>') && vida.includes('>b</p>') && !vida.includes('>e</p>'), 'personas dentro de Vida, el Baúl fuera');
  a.pensaderoSmokeFilter = 'humo_ceniza';
  a.renderPensaderoItemsOnly();
  assert.ok(els['pensadero-list'].innerHTML.includes('>c</p>'), 'el desahogo está en Luego');
  delete els['pensadero-list'];
});

test('decidir por voz entiende Urgente, Proyecto, Vida, Idea y Luego', () => {
  const a = app();
  assert.equal(a.categoriaDesdeVoz('márcalo como urgente'), 'humo_rojo');
  assert.equal(a.categoriaDesdeVoz('a proyecto'), 'humo_azul');
  assert.equal(categoriaVisible(a.categoriaDesdeVoz('a vida')), 'humo_verde');
  assert.equal(a.categoriaDesdeVoz('es una idea'), 'humo_dorado');
  assert.equal(categoriaVisible(a.categoriaDesdeVoz('déjalo para luego')), 'humo_ceniza');
  assert.equal(a.categoriaDesdeVoz('algún día'), 'humo_ceniza');
  assert.equal(a.categoriaDesdeVoz('todo bien'), null, '«todo» ya no es una tarea');
});

test('idioma del dictado: ajuste, o el español del navegador', () => {
  const a = app();
  assert.equal(a.idiomaDictado(), 'es-MX');
  a.setIdiomaDictado('es-AR');
  assert.equal(a.idiomaDictado(), 'es-AR');
  a.setIdiomaDictado('<script>');
  assert.equal(a.idiomaDictado(), 'es-MX');
});

test('el aviso confirma la fecha que entendió', () => {
  const a = app();
  const manana = new Date(); manana.setDate(manana.getDate() + 1); manana.setHours(10, 0, 0, 0);
  assert.match(a.textoAviso(manana.toISOString()), /⏰ mañana 10:00/);
  assert.equal(a.textoAviso(null), '');
});

test('la tarjeta no mete sin escapar el boceto ni los ids de notas', () => {
  const a = app({ notas: [{ id: 'n"><img src=x onerror=alert(1)>', kind: 'lista', title: 'L', items: [] }] });
  const card = a.renderPensaderoCard({ id: 'p1', content: 'x', category: 'humo_general', createdAt: new Date().toISOString(), drawingData: 'x" onerror="alert(1)' }, 0);
  assert.ok(!card.includes('onerror="alert'), 'boceto no válido: no se pinta');
  assert.ok(!card.includes('<img src=x'), 'id de nota escapado');
  const menu = a.htmlMenuPensamiento({ id: 'p1', content: 'x', category: 'humo_general' });
  assert.ok(menu.includes('anadirPensamientoANotaElegida') && !menu.includes('<img src=x'), 'el menú lleva las notas, escapadas');
  assert.ok(a.esImagenSegura('data:image/png;base64,iVBORw0KGgo='));
  assert.ok(!a.esImagenSegura('javascript:alert(1)'));
});

test('la vista de Soltar no muestra contador ni restos del gadget o del pulso', () => {
  const a = app({ pensadero: [{ id: '1', content: 'a', category: 'humo_general', createdAt: new Date().toISOString() }] });
  const c = { innerHTML: '' };
  a.renderViewSoltar(c);
  assert.ok(!/pensamientos<\/span>/.test(c.innerHTML) && !c.innerHTML.includes('openOrbeQuickGadget') && !c.innerHTML.includes('Pulso'));
  assert.ok(c.innerHTML.includes('Mantén pulsado el orbe para hablar'), 'pista de voz para quien empieza');
});

test('cada tarjeta de Soltar no lleva dentro las notas ni las tareas: el menu ⋯ se pinta al abrirlo', () => {
  const notas = Array.from({ length: 50 }, (_, i) => ({ id: 'n' + i, kind: 'lista', title: 'Lista ' + i, items: [] }));
  const a = app({ notas });
  const card = a.renderPensaderoCard({ id: 'p1', content: 'x', category: 'humo_general', createdAt: new Date().toISOString() }, 0);
  assert.ok(!card.includes('Lista 7') && !card.includes('anadirPensamientoANotaElegida'), 'sin la lista de notas en la tarjeta');
  assert.ok(card.includes('data-menu-pensamiento="p1"'), 'el panel sabe de qué pensamiento es');
  assert.ok(a.htmlMenuPensamiento({ id: 'p1', content: 'x', category: 'humo_general' }).includes('Lista 7'));
});

test('el campo del orbe toma su color del tema, no uno fijo', () => {
  const vista = readFileSync(new URL('../../js/app/views/soltar.js', import.meta.url), 'utf8');
  const campo = /<input[^>]*id="soltar-input"[\s\S]*?\/>/.exec(vista)[0];
  assert.doesNotMatch(campo, /style=|text-white/);
  const css = readFileSync(new URL('../../assets/tema-claro.css', import.meta.url), 'utf8');
  assert.match(css, /#soltar-input \{[^}]*color: var\(--text-main\)/);
});
