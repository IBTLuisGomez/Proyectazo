// Sincronización del orbe (Soltar) entre dispositivos: lo recibido no se reestampa como cambio propio,
// lo borrado no vuelve aunque el servidor aún lo entregue y lo nuevo nace con su hora.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import vm from 'node:vm';

const src = readFileSync(new URL('../../js/app.js', import.meta.url), 'utf8');
const ctx = { window: { addEventListener() {} }, console, setTimeout: () => 0, clearTimeout() {}, document: { hidden: false } };
vm.createContext(ctx);
vm.runInContext(src, ctx);
const App = ctx.window.NexusHiveBrainApp;

function app(pensadero = []) {
  return Object.assign(Object.create(App.prototype), {
    state: { projects: [], inbox: [], pensadero, notas: [] },
    backendAvailable: true, syncs: 0,
    mezclarModulosRemotos() {}, updateBadges() {}, programarResellado() {}, reemplazoBaul: (k, v) => v,
    writeLocalCache() {}, scheduleIndexedDBWrite() {},
    syncWithBackend() { this.syncs++; }
  });
}

test('lo que llega de otro dispositivo conserva su hora (no se vuelve a subir como nuevo)', () => {
  const a = app([{ id: 'x', content: 'idea', category: 'humo_general', createdAt: '2026-01-01T00:00:00.000Z', updatedAt: '2026-01-01T00:00:00.000Z' }]);
  a.captureEntitySignatures();
  const remota = '2026-01-02T00:00:00.000Z';
  a.mergeRemoteIntoLocal({ pensadero: [{ id: 'x', content: 'idea editada', category: 'humo_rojo', updatedAt: remota }] });
  a.saveState();
  assert.equal(a.state.pensadero[0].content, 'idea editada');
  assert.equal(a.state.pensadero[0].updatedAt, remota, 'antes se ponía la hora de este equipo y pisaba lo editado en otro');
});

test('lo editado aquí antes de mezclar no pierde su cambio', () => {
  const a = app([{ id: 'x', content: 'idea', category: 'humo_general', updatedAt: '2026-01-01T00:00:00.000Z' }]);
  a.captureEntitySignatures();
  a.state.pensadero[0].isPinned = true; // sin saveState todavía
  a.mergeRemoteIntoLocal({ pensadero: [] });
  assert.ok(a.state.pensadero[0].updatedAt > '2026-01-01T00:00:00.000Z');
});

test('un pensamiento borrado no vuelve aunque el servidor todavía lo entregue', () => {
  const a = app([]);
  a.captureEntitySignatures();
  a.mergeRemoteIntoLocal({ pensadero: [{ id: 'z', content: 'borrado', updatedAt: '2026-01-01T00:00:00.000Z' }], deleted: { pensadero: ['z'] } });
  assert.deepEqual(a.state.pensadero, []);
});

test('un pensamiento nuevo nace con hora y pide sincronizar pronto', () => {
  const a = app([]);
  a.captureEntitySignatures();
  let programado = 0;
  a.programarSyncPronto = () => { programado++; };
  a.state.pensadero.unshift({ id: 'n', content: 'nuevo', createdAt: '2026-01-03T00:00:00.000Z' });
  a.saveState();
  assert.equal(a.state.pensadero[0].updatedAt, '2026-01-03T00:00:00.000Z');
  assert.equal(programado, 1);
  a.state.pensadero = [];
  a.saveState();
  assert.equal(programado, 2, 'borrar también se sube pronto');
  a.saveState();
  assert.equal(programado, 2, 'sin cambios no se sincroniza');
});
