// Favoritos: limpieza, orden y destino. Ejecutar: node --test tests/js/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const FavoritosCore = require('../../js/app/modulos/favoritos.js');
const T = '2026-01-01T10:00:00.000Z';

test('crear: tipo, destino y nombre obligatorios; icono y color por defecto', () => {
  const f = FavoritosCore.crear({ tipo: 'nota', ref: 'n1', nombre: '  Compras  ' }, T);
  assert.equal(f.nombre, 'Compras');
  assert.equal(f.icono, '📝');
  assert.equal(f.color, '');
  assert.equal(FavoritosCore.crear({ tipo: 'nota', ref: '', nombre: 'x' }), null);
  assert.equal(FavoritosCore.crear({ tipo: 'nota', ref: 'n1', nombre: ' ' }), null);
  assert.equal(FavoritosCore.crear({ tipo: 'otro', ref: 'n1', nombre: 'x' }), null);
  assert.equal(FavoritosCore.crear({ tipo: 'vista', ref: 'inventada', nombre: 'x' }), null);
  assert.equal(FavoritosCore.crear({ tipo: 'nota', ref: 'n1', nombre: 'x', color: '#ABCDEF' }).color, '#abcdef');
  assert.equal(FavoritosCore.crear({ tipo: 'nota', ref: 'n1', nombre: 'x', color: 'red' }).color, '');
});

test('enlaces: solo http(s), y sin esquema se pone https', () => {
  assert.equal(FavoritosCore.limpiarUrl('example.com/a'), 'https://example.com/a');
  assert.equal(FavoritosCore.limpiarUrl('http://example.com'), 'http://example.com/');
  assert.equal(FavoritosCore.limpiarUrl('javascript:alert(1)'), '');
  assert.equal(FavoritosCore.limpiarUrl('data:text/html,x'), '');
  assert.equal(FavoritosCore.limpiarUrl('hola'), '');
});

test('orden y mover un puesto', () => {
  const docs = ['a', 'b', 'c'].map((n, i) => FavoritosCore.crear({ id: n, tipo: 'vista', ref: 'notas', nombre: n, orden: i + 1 }, T));
  assert.equal(FavoritosCore.siguienteOrden(docs), 4);
  const cambios = FavoritosCore.mover(docs, 'c', -1, T);
  assert.deepEqual(cambios.map(d => [d.id, d.orden]).sort(), [['b', 3], ['c', 2]]);
  assert.deepEqual(FavoritosCore.mover(docs, 'a', -1), []);
  const borrados = [...docs, { id: 'x', deleted: true }];
  assert.deepEqual(FavoritosCore.ordenados(borrados).map(d => d.id), ['a', 'b', 'c']);
});

test('destino: sabe si lo enlazado sigue existiendo', () => {
  const state = {
    notas: [{ id: 'n1', title: 'Compras' }, { id: 'n2', title: 'Borrada', deleted: true }],
    projects: [{ id: 'p1', name: 'Tesis', tasks: [{ id: 't1', title: 'Leer' }] }],
    modulos: { people: [{ id: 'pe1', name: 'Ana' }], habits: [], events: [] }
  };
  const d = (tipo, ref) => FavoritosCore.destino({ tipo, ref }, state);
  assert.ok(d('nota', 'n1'));
  assert.equal(d('nota', 'n2'), null);
  assert.ok(d('proyecto', 'p1'));
  assert.equal(d('tarea', 'p1/t1').tarea.title, 'Leer');
  assert.equal(d('tarea', 'p1/t9'), null);
  assert.ok(d('persona', 'pe1'));
  assert.equal(d('habito', 'h1'), null);
  assert.ok(d('vista', 'mod-finanzas'));
});

test('opciones: lo que se puede elegir de cada tipo', () => {
  const state = { notas: [{ id: 'n1', kind: 'lista', title: '', items: [{ text: 'Pan' }] }], projects: [{ id: 'p1', name: 'Tesis', emoji: '📚', color: '#112233', tasks: [{ id: 't1', title: 'Leer' }, { id: 't2', title: 'Hecha', column: 'victorias' }] }] };
  assert.deepEqual(FavoritosCore.opciones('nota', state), [{ ref: 'n1', nombre: 'Pan', icono: '☑️' }]);
  assert.deepEqual(FavoritosCore.opciones('proyecto', state), [{ ref: 'p1', nombre: 'Tesis', icono: '📚', color: '#112233' }]);
  assert.deepEqual(FavoritosCore.opciones('tarea', state).map(o => o.ref), ['p1/t1']);
  assert.ok(FavoritosCore.opciones('vista', state).some(o => o.ref === 'mod-finanzas' && o.nombre === 'Finanzas'));
});
