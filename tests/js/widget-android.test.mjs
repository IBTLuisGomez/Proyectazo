// Widgets de Android: «✓ Hecho» del widget Ahora y «No mostrar en el widget» de una lista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const methods = {};
let publicadas = null;
let ack = null;
let ops = [];
Object.assign(globalThis, require('../../js/app/ui/html.js'), {
  NotasCore: require('../../js/notas-core.js'),
  defineAppMethods: m => Object.assign(methods, m),
  window: {
    NexusNative: {
      publishNotas: j => { publicadas = JSON.parse(j); },
      getWidgetOps: () => JSON.stringify(ops),
      ackWidgetOps: j => { ack = JSON.parse(j); }
    }
  }
});
require('../../js/app/views/notas.js');

function nuevaApp() {
  return Object.assign(Object.create(methods), {
    state: {
      notas: [
        { id: 'n1', kind: 'lista', title: 'Compras', items: [], deleted: false },
        { id: 'n2', kind: 'lista', title: 'Regalos', items: [], deleted: false, ocultoWidget: true }
      ],
      projects: [{ id: 'p', name: 'Casa', tasks: [
        { id: 't', title: 'Tirar la basura', column: 'enfoco', updatedAt: '2026-01-01T10:00:00.000Z' },
        { id: 'u', title: 'Cambiada después', column: 'enfoco', updatedAt: '2026-01-01T13:00:00.000Z' }] }]
    },
    saveState() {}, render() {}, refrescarNotas() {}, guardarNotas() {}, showToast() {}, captureThought() {}
  });
}

test('una lista con «No mostrar en el widget» no se envía al teléfono', () => {
  nuevaApp().publicarNotasEnWidget();
  assert.deepEqual(publicadas.map(n => n.id), ['n1']);
});

test('«✓ Hecho» del widget pasa la tarea a victorias y se confirma', () => {
  const app = nuevaApp();
  ops = [
    { opId: 'op1', type: 'tarea_hecha', projectId: 'p', taskId: 't', at: '2026-01-01T12:00:00.000Z' },
    { opId: 'op2', type: 'tarea_hecha', projectId: 'p', taskId: 'u', at: '2026-01-01T12:00:00.000Z' },
    { opId: 'op3', type: 'tarea_hecha', projectId: 'p', taskId: 'borrada', at: '2026-01-01T12:00:00.000Z' }];
  app.recogerCambiosDelWidget();
  const [t, u] = app.state.projects[0].tasks;
  assert.equal(t.column, 'victorias');
  assert.equal(t.updatedAt, '2026-01-01T12:00:00.000Z');
  assert.equal(u.column, 'enfoco', 'un cambio posterior en la app gana');
  assert.deepEqual(ack, ['op1', 'op2', 'op3']);
});
