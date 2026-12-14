// Listas y notas (tipo Keep): modelo y mezcla entre dispositivos. Ejecutar: node --test tests/js/*.test.mjs
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const NotasCore = require('../../js/notas-core.js');

const T1 = '2026-01-01T10:00:00.000Z';
const T2 = '2026-01-01T11:00:00.000Z';
const T3 = '2026-01-01T12:00:00.000Z';

function lista(extra = {}) {
  return {
    id: 'n1', kind: 'lista', title: 'Compras', text: '', color: 'ninguno', pinned: false, archived: false, deleted: false,
    items: [{ id: 'a', text: 'Pan', done: false, updatedAt: T1 }, { id: 'b', text: 'Leche', done: false, updatedAt: T1 }],
    createdAt: T1, updatedAt: T1, metaAt: T1, ...extra
  };
}

test('crear: lista con elementos y fechas', () => {
  const n = NotasCore.crear({ title: 'Súper', items: ['Pan', '  ', 'Leche'] }, T1);
  assert.equal(n.kind, 'lista');
  assert.deepEqual(n.items.map(i => i.text), ['Pan', 'Leche']);
  assert.equal(n.metaAt, T1);
  assert.notEqual(n.items[0].id, n.items[1].id);
});

test('mezclar: cambios en elementos distintos desde dos dispositivos se conservan los dos', () => {
  const web = lista({ updatedAt: T2 });
  web.items[0] = { id: 'a', text: 'Pan integral', done: false, updatedAt: T2 };
  const widget = lista({ updatedAt: T3 });
  widget.items[1] = { id: 'b', text: 'Leche', done: true, updatedAt: T3 };
  const out = NotasCore.mezclar(web, widget);
  assert.equal(out.items.find(i => i.id === 'a').text, 'Pan integral');
  assert.equal(out.items.find(i => i.id === 'b').done, true);
  assert.equal(out.updatedAt, T3);
});

test('mezclar: marcar en el widget no pisa un título más nuevo', () => {
  const web = lista({ title: 'Compras del sábado', metaAt: T2, updatedAt: T2 });
  const widget = lista({ updatedAt: T3 }); // metaAt sigue en T1
  widget.items[0] = { id: 'a', text: 'Pan', done: true, updatedAt: T3 };
  for (const out of [NotasCore.mezclar(web, widget), NotasCore.mezclar(widget, web)]) {
    assert.equal(out.title, 'Compras del sábado');
    assert.equal(out.items[0].done, true);
  }
});

test('mezclar: un elemento nuevo del otro lado se añade y el orden lo pone quien gana', () => {
  const local = lista({ metaAt: T2, updatedAt: T2 });
  local.items.reverse();
  const remota = lista();
  remota.items.push({ id: 'c', text: 'Huevos', done: false, updatedAt: T1 });
  assert.deepEqual(NotasCore.mezclar(local, remota).items.map(i => i.id), ['b', 'a', 'c']);
});

test('mezclar: lo borrado no resucita, y deshacer el borrado sí lo devuelve', () => {
  const borrada = { id: 'n1', deleted: true, title: '', items: [], createdAt: T1, updatedAt: T2, metaAt: T2 };
  const vieja = lista();
  const out = NotasCore.mezclar(vieja, borrada);
  assert.equal(out.deleted, true);
  assert.deepEqual(out.items, []);
  const restaurada = lista({ updatedAt: T3, metaAt: T3 });
  const vuelta = NotasCore.mezclar(borrada, restaurada);
  assert.equal(vuelta.deleted, false);
  assert.equal(vuelta.items.length, 2);
});

test('mezclar: un elemento quitado no vuelve con una copia más vieja', () => {
  const local = lista({ updatedAt: T2 });
  local.items[0] = { id: 'a', text: 'Pan', done: false, updatedAt: T2, deleted: true };
  const out = NotasCore.mezclar(local, lista());
  assert.deepEqual(NotasCore.itemsVivos(out).map(i => i.id), ['b']);
});

test('mezclarListas: añade las nuevas, mezcla las comunes y conserva las solo locales', () => {
  const soloLocal = lista({ id: 'n2', title: 'Local' });
  const out = NotasCore.mezclarListas([lista(), soloLocal], [lista({ title: 'Otra', metaAt: T2, updatedAt: T2 }), lista({ id: 'n3' })]);
  assert.deepEqual(out.map(n => n.id), ['n1', 'n2', 'n3']);
  assert.equal(out[0].title, 'Otra');
});

test('visibles: sin borradas ni archivadas, fijadas primero y búsqueda en elementos', () => {
  const notas = [
    lista({ id: 'x', title: 'Vieja', createdAt: T1 }),
    lista({ id: 'y', title: 'Nueva', createdAt: T3 }),
    lista({ id: 'z', title: 'Fijada', pinned: true, createdAt: T2 }),
    lista({ id: 'w', archived: true }),
    lista({ id: 'v', deleted: true })
  ];
  assert.deepEqual(NotasCore.visibles(notas).map(n => n.id), ['z', 'y', 'x']);
  assert.deepEqual(NotasCore.visibles(notas, { archivo: true }).map(n => n.id), ['w']);
  assert.equal(NotasCore.visibles(notas, { busqueda: 'LECHE' }).length, 3);
  assert.equal(NotasCore.visibles(notas, { busqueda: 'nada de esto' }).length, 0);
});

test('aLista y aTexto: cada línea es un elemento y al revés', () => {
  const n = NotasCore.crear({ kind: 'nota', text: 'Pan\n\nLeche' }, T1);
  NotasCore.aLista(n, T2);
  assert.equal(n.kind, 'lista');
  assert.deepEqual(NotasCore.itemsVivos(n).map(i => i.text), ['Pan', 'Leche']);
  NotasCore.aTexto(n, T3);
  assert.equal(n.text, 'Pan\nLeche');
  assert.equal(NotasCore.itemsVivos(n).length, 0);
});

test('estaVacia', () => {
  assert.equal(NotasCore.estaVacia(NotasCore.crear()), true);
  assert.equal(NotasCore.estaVacia(NotasCore.crear({ items: ['x'] })), false);
});

test('aplicarOperacion: los cambios del widget se aplican una sola vez', () => {
  const notas = [lista()];
  const add = { opId: 'o1', type: 'add', notaId: 'n1', itemId: 'c', text: ' Huevos ', at: T2 };
  assert.equal(NotasCore.aplicarOperacion(notas, add), true);
  assert.equal(NotasCore.aplicarOperacion(notas, add), false);
  assert.deepEqual(notas[0].items.map(i => i.text), ['Pan', 'Leche', 'Huevos']);

  assert.equal(NotasCore.aplicarOperacion(notas, { type: 'done', notaId: 'n1', itemId: 'a', done: true, at: T2 }), true);
  assert.equal(notas[0].items[0].done, true);
  assert.ok(NotasCore.tiempo(notas[0].updatedAt) > NotasCore.tiempo(T2), 'la nota queda marcada para enviarse');

  // Un cambio del widget más viejo que lo que ya hay no pisa
  notas[0].items[0].updatedAt = T3;
  assert.equal(NotasCore.aplicarOperacion(notas, { type: 'done', notaId: 'n1', itemId: 'a', done: false, at: T2 }), false);
  assert.equal(notas[0].items[0].done, true);

  // Lista creada en el widget y operaciones sobre listas que ya no existen
  const nueva = lista({ id: 'n9', title: 'Pendientes' });
  assert.equal(NotasCore.aplicarOperacion(notas, { type: 'nota', nota: nueva }), true);
  assert.equal(NotasCore.aplicarOperacion(notas, { type: 'nota', nota: nueva }), false);
  assert.equal(NotasCore.aplicarOperacion(notas, { type: 'add', notaId: 'no-existe', itemId: 'q', text: 'x' }), false);
});

// ---------------- Revisión UX del módulo (desmarcar, Enter, borrados sin texto, casos compartidos) ----------------
test('desmarcarTodo: vuelve a dejar pendientes los completados y dice cuáles', () => {
  const n = lista();
  n.items[0].done = true;
  const cambiados = NotasCore.desmarcarTodo(n, T2);
  assert.deepEqual(cambiados.map(i => i.id), ['a']);
  assert.equal(n.items[0].done, false);
  assert.equal(n.items[0].updatedAt, T2);
  assert.deepEqual(NotasCore.desmarcarTodo(n, T3), []);
});

test('insertarItemDespues: el nuevo va justo debajo', () => {
  const n = lista();
  const nuevo = NotasCore.insertarItemDespues(n, 'a', 'Huevos', T2);
  assert.deepEqual(n.items.map(i => i.id), ['a', nuevo.id, 'b']);
  NotasCore.insertarItemDespues(n, 'no-existe', 'Fin', T2);
  assert.equal(n.items.at(-1).text, 'Fin');
});

test('marcarBorrado y aTexto: lo quitado no conserva su texto', () => {
  const n = lista();
  NotasCore.marcarBorrado(n.items[0], T2);
  assert.deepEqual(n.items[0], { id: 'a', text: '', done: false, updatedAt: T2, deleted: true });
  const m = lista();
  NotasCore.aTexto(m, T2);
  assert.equal(m.text, 'Pan\nLeche');
  assert.ok(m.items.every(i => i.deleted && i.text === ''));
});

test('COLORES_SELECTOR: seis colores, todos existentes', () => {
  assert.equal(NotasCore.COLORES_SELECTOR.length, 6);
  assert.ok(NotasCore.COLORES_SELECTOR.every(c => NotasCore.COLORES[c]));
});

test('casos de mezcla compartidos con el servidor (tests/notas_mezcla_casos.json)', () => {
  const { casos } = require('../notas_mezcla_casos.json');
  for (const caso of casos) {
    const out = NotasCore.mezclar(structuredClone(caso.local), structuredClone(caso.remota));
    for (const [clave, valor] of Object.entries(caso.esperado)) {
      if (clave === 'items') {
        assert.deepEqual(out.items.map(i => [i.id, i.text, i.done === true, i.deleted === true]), valor, caso.nombre);
      } else {
        assert.equal(out[clave], valor, `${caso.nombre}: ${clave}`);
      }
    }
  }
});

// ---------------- Ronda 2 y funciones de Keep (papelera, reordenar, copia, tope de pendientes) ----------------
test('podarItems: el tope cuenta solo los vivos y las marcas antiguas se limpian', () => {
  const ref = '2026-06-01T00:00:00.000Z';
  const marcas = Array.from({ length: 600 }, (_, i) => ({ id: `m${i}`, text: '', done: false, deleted: true, updatedAt: '2026-01-01T00:00:00.000Z' }));
  const vivos = Array.from({ length: 3 }, (_, i) => ({ id: `v${i}`, text: `x${i}`, done: false, updatedAt: ref }));
  const out = NotasCore.podarItems([...marcas, ...vivos], ref);
  assert.deepEqual(out.map(i => i.id), ['v0', 'v1', 'v2']); // lo nuevo, al final, ya no se pierde
  const muchos = Array.from({ length: 510 }, (_, i) => ({ id: `w${i}`, text: 'a', done: false, updatedAt: ref }));
  assert.equal(NotasCore.podarItems(muchos, ref).length, NotasCore.MAX_ITEMS);
});

test('estaLlena y anadirTexto respetan el tope de pendientes vivos', () => {
  const n = NotasCore.crear({ title: 'L', items: Array.from({ length: NotasCore.MAX_ITEMS }, (_, i) => `p${i}`) }, T1);
  assert.equal(NotasCore.estaLlena(n), true);
  assert.equal(NotasCore.anadirTexto(n, 'uno más', T2), false);
  NotasCore.marcarBorrado(n.items[0], T2);
  assert.equal(NotasCore.estaLlena(n), false);
  assert.equal(NotasCore.anadirTexto(n, 'uno más', T2), true);
});

test('papelera: borrar la guarda 7 días con su contenido, recuperar la devuelve y luego se borra sola', () => {
  const n = lista();
  NotasCore.aPapelera(n, T2);
  assert.equal(NotasCore.enPapelera(n), true);
  assert.equal(NotasCore.visibles([n]).length, 0);
  assert.equal(NotasCore.papelera([n]).length, 1);
  assert.equal(n.items.length, 2); // conserva el contenido mientras está en la papelera
  assert.equal(NotasCore.diasEnPapelera(n, T3), 7);
  NotasCore.sacarDePapelera(n, T3);
  assert.equal(NotasCore.visibles([n]).length, 1);
  NotasCore.aPapelera(n, '2026-01-01T00:00:00.000Z');
  assert.equal(NotasCore.vaciarCaducadas([n], '2026-01-05T00:00:00.000Z').length, 0);
  assert.equal(NotasCore.vaciarCaducadas([n], '2026-01-09T00:00:00.000Z').length, 1);
  assert.equal(n.deleted, true);
  assert.equal(n.title, '');
  assert.deepEqual(n.items, []);
});

test('moverItem y moverItemUnPuesto cambian el orden y lo marcan como cambio de la nota', () => {
  const n = lista();
  n.items.push({ id: 'c', text: 'Huevos', done: false, updatedAt: T1 });
  assert.equal(NotasCore.moverItem(n, 'c', 'a', false, T2), true);
  assert.deepEqual(n.items.map(i => i.id), ['c', 'a', 'b']);
  assert.equal(n.metaAt, T2);
  assert.equal(NotasCore.moverItemUnPuesto(n, 'c', 1, T3), true);
  assert.deepEqual(n.items.map(i => i.id), ['a', 'c', 'b']);
  assert.equal(NotasCore.moverItemUnPuesto(n, 'a', -1, T3), false); // ya es el primero
  // El orden viaja: la versión con el orden más nuevo gana
  const otra = lista();
  assert.deepEqual(NotasCore.mezclar(otra, n).items.map(i => i.id), ['a', 'c', 'b']);
});

test('duplicar: copia título, color y pendientes con ids nuevos, sin fijar', () => {
  const n = lista({ color: 'menta', pinned: true, labels: ['casa'] });
  n.items[1].done = true;
  const copia = NotasCore.duplicar(n, T2);
  assert.notEqual(copia.id, n.id);
  assert.equal(copia.title, 'Compras');
  assert.equal(copia.color, 'menta');
  assert.equal(copia.pinned, false);
  assert.deepEqual(copia.labels, ['casa']);
  assert.deepEqual(copia.items.map(i => [i.text, i.done]), [['Pan', false], ['Leche', true]]);
  assert.ok(copia.items.every(i => !['a', 'b'].includes(i.id)));
});

test('color libre: «#rrggbb» vale además de los colores con nombre', () => {
  assert.ok(NotasCore.colorValido('#a1b2c3'));
  assert.ok(NotasCore.colorValido('menta'));
  for (const malo of ['#ABC', '#A1B2C3', 'red', '#a1b2c3;', '', null, 'toString']) assert.ok(!NotasCore.colorValido(malo), String(malo));
  assert.equal(NotasCore.rgbDe('#ff8000'), '255, 128, 0');
  assert.equal(NotasCore.rgbDe('menta'), NotasCore.COLORES.menta.rgb);
  assert.equal(NotasCore.rgbDe('ninguno'), null);
  assert.equal(NotasCore.hexDe('#ff8000'), '#ff8000');
  assert.equal(NotasCore.hexDe('cielo'), '#06b6d4');
  assert.equal(NotasCore.hexDe('ninguno', '#000000'), '#000000');
});
