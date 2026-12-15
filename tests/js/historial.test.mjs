// Historial, Radar y búsqueda: línea de tiempo, filtros, escapado de HTML, Baúl y cambio de estado con Deshacer.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ui = require('../../js/app/ui/html.js');
const methods = {};
const els = {};
Object.assign(globalThis, ui, {
  defineAppMethods: m => Object.assign(methods, m),
  FocoCore: require('../../js/foco-core.js'),
  ModulosCore: require('../../js/modulos-core.js'),
  document: { getElementById: id => els[id] || null }
});
const { HistorialCore } = require('../../js/app/views/bitacora-radar.js');
const BuscarCore = require('../../js/app/features/buscar.js');

const AHORA = new Date(2026, 11, 10, 18, 0).getTime();
const hace = dias => new Date(AHORA - dias * 864e5).toISOString();

const datos = () => ({
  projects: [
    {
      id: 'p1', name: 'Tesis', emoji: '📚', status: 'en_ejecucion', objective: 'Defender en junio',
      logs: [{ id: 'l1', date: hace(0), achievement: 'Capítulo <b>dos</b>', nextStep: 'Revisar citas', duration: 50 }],
      tasks: [
        { id: 't1', title: 'Índice', column: 'victorias', updatedAt: hace(1) },
        { id: 't2', title: 'Bibliografía', column: 'enfoco', updatedAt: hace(0), notes: 'usar Zotero', steps: [{ text: 'exportar BibTeX' }] }
      ]
    },
    { id: 'p2', name: 'Secreto', inBaul: true, status: 'activo', logs: [{ id: 'l2', date: hace(0), achievement: 'oculto' }], tasks: [{ id: 't3', title: 'oculta', column: 'victorias', updatedAt: hace(0) }] },
    { id: 'p3', name: 'Casa', emoji: '🏠', status: 'pausado', logs: [{ id: 'l3', date: hace(40), achievement: 'Pinté el salón' }], tasks: [] }
  ],
  cierres: [{ date: '2026-12-08', at: hace(2), hecho: 'Ordené papeles', manana: 'Llamar al banco' }]
});

test('Historial: une sesiones, tareas terminadas y cierres del día, sin el Baúl', () => {
  const e = HistorialCore.entradas(datos());
  assert.deepEqual(e.map(x => x.tipo), ['sesion', 'tarea', 'dia', 'sesion']);
  assert.ok(!e.some(x => /oculto|oculta/.test(x.texto)));
});

test('Historial: agrupa por día y resume solo lo hecho', () => {
  const e = HistorialCore.entradas(datos());
  assert.deepEqual(HistorialCore.agrupar(e, AHORA).map(g => g.titulo.toLowerCase()), ['hoy', 'ayer', 'últimos 7 días', 'octubre de 2026']);
  assert.equal(HistorialCore.resumenSemana(e, AHORA, 50), 'Esta semana: 1 tarea terminada · 1 sesión cerrada · 50 min de foco');
  assert.equal(HistorialCore.resumenSemana(e, AHORA), 'Esta semana: 1 tarea terminada · 1 sesión cerrada', 'sin inventar 25 min por sesión');
  assert.equal(HistorialCore.resumenSemana([], AHORA), '');
  assert.equal(HistorialCore.duracion(135), '2 h 15 min');
});

test('Historial: filtra por texto sin acentos y por proyecto', () => {
  const e = HistorialCore.entradas(datos());
  assert.deepEqual(HistorialCore.filtrar(e, 'pinte SALON', '').map(x => x.id), ['l3']);
  assert.deepEqual(HistorialCore.filtrar(e, 'citas', '').map(x => x.id), ['l1']);
  assert.deepEqual(HistorialCore.filtrar(e, '', 'p1').map(x => x.id), ['l1', 't1']);
  assert.match(HistorialCore.markdown(e, '2026-12-10'), /- 2026-12-08 🌙 Ordené papeles → Llamar al banco/);
});

test('Historial y Radar escapan el HTML de los datos', () => {
  const pintado = String(methods.renderBitacoraItem.call({}, HistorialCore.entradas(datos())[0]));
  assert.ok(pintado.includes('Capítulo &lt;b&gt;dos&lt;/b&gt;'));
  assert.ok(!pintado.includes('<b>'));

  const app = { state: { projects: [{ id: 'x', name: '<img src=x>', emoji: '<i>', status: 'activo', nextAction: '<a href=y>' }] }, renderProyectosModo: () => '' };
  const cont = {};
  methods.renderViewRadar.call(app, cont);
  const pint = String(cont.innerHTML);
  assert.ok(!/<img|<i>|<a href/.test(pint));
  assert.ok(!pint.includes('Descansando, sin culpa'), 'no pinta grupos vacíos');
});

test('Radar: cambiar estado tiene Deshacer y el foco lleno pregunta cuál descansa', () => {
  const projects = [1, 2, 3].map(i => ({ id: `f${i}`, name: `F${i}`, status: 'en_ejecucion' })).concat({ id: 'n', name: 'N', status: 'activo' });
  let deshacer = null;
  let pregunta = null;
  const app = {
    ...methods, state: { projects }, saveState() {}, render() {},
    showToast: (_m, cb) => { deshacer = cb; },
    preguntarCualDescansa: (p, otros) => { pregunta = [p.id, otros.length]; }
  };
  app.cambiarEstadoProyecto('n', 'en_ejecucion');
  assert.deepEqual(pregunta, ['n', 3]);
  assert.equal(projects[3].status, 'activo');

  app.cerrarHoja = () => {};
  app.intercambiarFoco('n', 'f1');
  assert.equal(projects[3].status, 'en_ejecucion');
  assert.equal(projects[0].status, 'pausado');
  deshacer();
  assert.equal(projects[3].status, 'activo');
  assert.equal(projects[0].status, 'en_ejecucion');

  app.cambiarEstadoProyecto('f2', 'completado');
  assert.equal(projects[1].status, 'completado');
  deshacer();
  assert.equal(projects[1].status, 'en_ejecucion');
  app.cambiarEstadoProyecto('f2', 'inventado');
  assert.equal(projects[1].status, 'en_ejecucion');
  assert.ok(projects[1].updatedAt && projects[3].updatedAt, 'el cambio de estado marca updatedAt (si no, el sync no lo sube)');
  // El Deshacer busca por id: vale aunque un sync haya cambiado el objeto
  app.cambiarEstadoProyecto('f2', 'pausado');
  projects[1] = { ...projects[1] };
  deshacer();
  assert.equal(projects[1].status, 'en_ejecucion');
});

test('Buscador: encuentra historial, cierres, objetivo, notas y micro-pasos; lleva a la tarea', () => {
  const idx = BuscarCore.indice(datos());
  const b = q => BuscarCore.buscar(idx, q);
  assert.deepEqual(b('capitulo')[0].ir, ['irAHistorial', 'Capítulo <b>dos</b>']);
  assert.equal(b('papeles')[0].icono, '🌙');
  assert.equal(b('junio')[0].texto, 'Tesis');
  assert.deepEqual(b('zotero')[0].ir, ['irATarea', 'p1', 't2']);
  assert.equal(b('bibtex')[0].texto, 'Bibliografía');
  assert.equal(b('oculto').length, 0);
});
