// Hábitos con varias horas al día: tomas que se marcan aparte, avisos por toma y mezcla entre dispositivos.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const HabitosCore = require('../../js/app/modulos/habitos.js');
const ModulosCore = require('../../js/modulos-core.js');

// Viernes 27 de noviembre de 2026, a las 8:00 (hora local)
const AHORA = new Date(2026, 10, 27, 8, 0, 0).getTime();
const HOY = HabitosCore.claveDia(AHORA);
const iso = min => new Date(AHORA + min * 60000).toISOString();

test('crear: horas limpias, sin repetir, en orden y `time` = la primera', () => {
  const h = HabitosCore.crear({ name: 'Pastilla', times: ['21:00', '09:00', '09:00', '25:00', ''], med: true });
  assert.deepEqual(h.times, ['09:00', '21:00']);
  assert.equal(h.time, '09:00');
  assert.equal(h.discreet, true);
  // Documento viejo (solo `time`) y cambio de hora desde Nexus (solo `time`)
  assert.deepEqual(HabitosCore.horas({ time: '07:30' }), ['07:30']);
  assert.deepEqual(HabitosCore.editar(h, { time: '10:00' }).times, ['10:00']);
  assert.deepEqual(HabitosCore.editar(h, { time: '' }).times, []);
  assert.equal(HabitosCore.crear({ name: 'x', times: Array.from({ length: 12 }, (_, i) => `${String(i + 8).padStart(2, '0')}:00`) }).times.length, HabitosCore.MAX_HORAS);
});

test('tomas: el día queda hecho al completar todas; desmarcar el día quita las tomas', () => {
  let h = HabitosCore.crear({ name: 'Agua', times: ['09:00', '14:00', '20:00'] });
  assert.equal(HabitosCore.siguienteToma(h, HOY), '09:00');
  h = HabitosCore.marcarToma(h, HOY, '09:00', true, iso(1));
  h = HabitosCore.marcarToma(h, HOY, '14:00', true, iso(2));
  assert.equal(HabitosCore.hecho(h, HOY), false);
  assert.equal(HabitosCore.siguienteToma(h, HOY), '20:00');
  h = HabitosCore.marcarToma(h, HOY, '20:00', true, iso(3));
  assert.equal(HabitosCore.hecho(h, HOY), true);
  assert.equal(HabitosCore.racha(h, AHORA), 1);
  // Desde el widget o Nexus se marca/desmarca el día entero
  h = HabitosCore.marcar(h, HOY, false, iso(4));
  assert.equal(HabitosCore.hecho(h, HOY), false);
  assert.deepEqual(HabitosCore.tomas(h, HOY).map(t => t.hecha), [false, false, false]);
  h = HabitosCore.marcar(h, HOY, true, iso(5));
  assert.deepEqual(HabitosCore.tomas(h, HOY).map(t => t.hecha), [true, true, true]);
  // Tras marcar el día entero, quitar una toma deja el día sin hacer y el resto hecho
  h = HabitosCore.marcarToma(h, HOY, '14:00', false, iso(6));
  assert.deepEqual(HabitosCore.tomas(h, HOY).map(t => t.hecha), [true, false, true]);
  assert.equal(HabitosCore.hecho(h, HOY), false);
  assert.equal(HabitosCore.marcarToma(h, HOY, '11:11', true), h, 'una hora que no es del hábito no cambia nada');
});

test('tomas de dos dispositivos se juntan al sincronizar', () => {
  const h = HabitosCore.crear({ id: 'h1', name: 'Pastilla', times: ['09:00', '21:00'], med: true }, iso(0));
  const movil = HabitosCore.marcarToma(h, HOY, '09:00', true, iso(1));
  const pc = HabitosCore.marcarToma(h, HOY, '21:00', true, iso(2));
  const [junto] = ModulosCore.mezclar([movil], [pc]);
  assert.equal(HabitosCore.hecho(junto, HOY), true);
});

test('avisos: uno por hora (y su repetición si es medicación); salta las tomas hechas', () => {
  let h = HabitosCore.crear({ id: 'm', name: 'Pastilla', times: ['09:00', '21:00'], med: true });
  const ids = HabitosCore.avisos([h], AHORA, 1).map(a => a.taskId);
  assert.deepEqual(ids, ['habito:m:2026-11-27:0900-0', 'habito:m:2026-11-27:0900-1', 'habito:m:2026-11-27:2100-0', 'habito:m:2026-11-27:2100-1']);
  h = HabitosCore.marcarToma(h, HOY, '09:00', true, iso(1));
  assert.deepEqual(HabitosCore.avisos([h], AHORA, 1).map(a => a.taskId), ['habito:m:2026-11-27:2100-0', 'habito:m:2026-11-27:2100-1']);
  // Una sola hora conserva el formato de siempre
  assert.deepEqual(HabitosCore.avisos([HabitosCore.crear({ id: 'u', name: 'Agua', times: ['10:00'] })], AHORA, 1).map(a => a.taskId), ['habito:u:2026-11-27:0']);
  // El programa cuenta todas las horas para no pasarse del tope del servidor
  const muchos = Array.from({ length: 10 }, (_, i) => HabitosCore.crear({ name: `H${i}`, times: ['08:30', '12:00', '16:00', '20:00'], med: true }));
  assert.ok(HabitosCore.programa(muchos, AHORA).reminders.length <= 480);
});

test('medicación con varias tomas: en «Ahora» aparece al llegar la hora de la siguiente', () => {
  let h = HabitosCore.crear({ name: 'Pastilla', times: ['07:00', '21:00'], med: true });
  assert.equal(HabitosCore.sugeribles([h], AHORA).length, 1);
  h = HabitosCore.marcarToma(h, HOY, '07:00', true, iso(1));
  assert.equal(HabitosCore.sugeribles([h], AHORA).length, 0, 'la de las 21:00 aún no toca');
  assert.equal(HabitosCore.sugeribles([h], AHORA + 13 * 3600e3).length, 1);
});
