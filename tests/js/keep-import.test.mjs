// «Traer de Keep»: leer la descarga de Google Takeout y poner al día las notas sin duplicar.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { readFileSync } from 'node:fs';

const require = createRequire(import.meta.url);
globalThis.NotasCore = require('../../js/notas-core.js');
const KeepImport = require('../../js/keep-import.js');
const zip = readFileSync(new URL('./keep-takeout.zip', import.meta.url));
const archivo = (name, buf) => Object.assign(new Blob([buf]), { name });

test('Keep: lee el .zip de Takeout (comprimido y sin comprimir) y solo los .json de Keep', async () => {
  const textos = await KeepImport.jsonDeZip(archivo('takeout.zip', zip));
  assert.equal(textos.length, 4);
  const notas = await KeepImport.leerArchivos([archivo('takeout-20261211.zip', zip)]);
  const compra = notas.find(n => n.title === 'Compra');
  assert.deepEqual([compra.kind, compra.color, compra.pinned, compra.labels], ['lista', 'arena', true, ['Casa']]);
  assert.deepEqual(compra.items, [{ text: 'Leche', done: false }, { text: 'Pan', done: true }]);
  assert.ok(notas.find(n => n.text === 'Idea <b>app</b>').archived);
  assert.ok(notas.find(n => n.title === 'Sin comprimir'));
  await assert.rejects(KeepImport.leerArchivos([archivo('x.zip', Buffer.from('hola'))]));
  const sueltos = await KeepImport.leerArchivos([archivo('a.json', JSON.stringify({ title: 'Suelta', textContent: 't', createdTimestampUsec: 1 })), archivo('b.json', '{mal')]);
  assert.deepEqual(sueltos.map(n => n.title), ['Suelta']);
  assert.equal(KeepImport.leerNota({ foo: 1 }), null);
});

test('Keep: traer otra vez no duplica, gana lo más reciente y la papelera de Keep se respeta', async () => {
  const keep = await KeepImport.leerArchivos([archivo('t.zip', zip)]);
  const T0 = '2026-12-11T10:00:00.000Z';
  let r = KeepImport.plan(keep, [], T0);
  assert.deepEqual([r.nuevas, r.actualizadas, r.iguales], [3, 0, 1], 'la borrada en Keep no entra');
  const notas = r.guardar;
  assert.equal(notas.find(n => n.title === 'Compra').items.length, 2);

  r = KeepImport.plan(keep, notas, '2026-12-11T11:00:00.000Z');
  assert.deepEqual([r.guardar.length, r.iguales], [0, 4], 'misma descarga: nada que hacer');

  // Cambio en Keep después del último cambio en Nexus: se actualiza, conservando el id de lo que no cambió
  const compra = notas.find(n => n.title === 'Compra');
  const leche = compra.items[0].id;
  const k2 = keep.map(k => k.title === 'Compra'
    ? { ...k, editadaEnKeep: '2026-12-11T12:00:00.000Z', items: [{ text: 'Leche', done: false }, { text: 'Huevos', done: false }] } : k);
  r = KeepImport.plan(k2, notas, '2026-12-11T12:30:00.000Z');
  assert.equal(r.actualizadas, 1);
  const nueva = r.guardar[0];
  assert.equal(nueva.id, compra.id);
  assert.equal(nueva.items[0].id, leche);
  assert.deepEqual(NotasCore.itemsVivos(nueva).map(i => i.text), ['Leche', 'Huevos']);
  assert.ok(nueva.items.some(i => i.deleted), 'Pan queda con marca de borrado');

  // Cambiado en Nexus después: no se pisa
  const local = { ...compra, metaAt: '2026-12-11T13:00:00.000Z' };
  r = KeepImport.plan(k2, notas.map(n => (n.id === local.id ? local : n)), '2026-12-11T13:30:00.000Z');
  assert.equal(r.guardar.length, 0);

  // Mandada a la papelera en Keep después: va a la papelera de Nexus
  const k3 = keep.map(k => k.title === 'Compra' ? { ...k, papelera: true, editadaEnKeep: '2026-12-11T14:00:00.000Z' } : k);
  r = KeepImport.plan(k3, notas, '2026-12-11T14:30:00.000Z');
  assert.ok(r.guardar[0].trashedAt);
});

test('Keep: la vista importa, avisa y deshace', async () => {
  const methods = {};
  globalThis.defineAppMethods = m => Object.assign(methods, m);
  globalThis.KeepImport = KeepImport;
  Object.assign(globalThis, require('../../js/app/ui/html.js'));
  require('../../js/app/views/notas.js');
  const a = Object.assign(Object.create(methods), {
    state: { notas: [{ id: 'n1', kind: 'nota', title: 'Mía', text: '', items: [], updatedAt: 'x', metaAt: 'x' }] },
    showToast(m, fn) { a.aviso = m; a.deshacer = fn; }, guardarNotas() { a.guardadas = (a.guardadas || 0) + 1; }, repintarVistaNotas() {}
  });
  const input = { files: [archivo('t.zip', zip)], value: 'c:/t.zip' };
  await a.traerDeKeep({ target: input });
  assert.match(a.aviso, /Keep: 3 nuevas/);
  assert.equal(input.value, '');
  assert.equal(a.state.notas.length, 4);
  a.deshacer();
  assert.equal(a.state.notas.filter(n => !n.deleted).length, 1, 'deshacer quita lo traído');
  assert.ok(a.state.notas.filter(n => n.deleted).every(n => n.id.startsWith('keep-')));
  await a.traerDeKeep({ target: { files: [archivo('t.zip', zip)] } });
  assert.match(a.aviso, /ya estaban al día/, 'lo deshecho no vuelve: quedó borrado');
  await a.traerDeKeep({ target: { files: [archivo('nada.txt', 'x')] } });
  assert.match(a.aviso, /No encontré notas/);
});
