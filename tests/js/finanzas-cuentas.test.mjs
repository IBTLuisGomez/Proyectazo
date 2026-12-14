// Finanzas, segunda tanda: cuentas simples (con qué se pagó) y «Mañana se cobra Netflix» en el resumen.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
globalThis.defineAppMethods = globalThis.defineAppMethods || (() => {});
Object.assign(globalThis, require('../../js/app/ui/html.js'));
const FinanzasCore = require('../../js/app/modulos/finanzas.js');
const BuscarCore = require('../../js/app/features/buscar.js');

// Lunes 14 de diciembre de 2026, 8:00 (hora local)
const AHORA = new Date(2026, 11, 14, 8, 0).getTime();
const creado = new Date(2026, 10, 1).toISOString();

test('cuentas: se leen del texto y no ensucian el concepto', () => {
  assert.deepEqual(FinanzasCore.interpretar('café 65 con tarjeta'), { amount: 65, note: 'café', cuenta: 'tarjeta' });
  assert.deepEqual(FinanzasCore.interpretar('gasté 200 en super en efectivo'), { amount: 200, note: 'super', cuenta: 'efectivo' });
  assert.deepEqual(FinanzasCore.interpretar('pagué 420 de gas con débito', { estricto: true }), { amount: 420, note: 'gas', cuenta: 'debito' });
  assert.equal(FinanzasCore.interpretar('uber 120 con tarjeta de crédito').cuenta, 'credito');
  assert.equal(FinanzasCore.interpretar('café 65').cuenta, undefined);
  // Un ingreso no lleva cuenta
  assert.equal(FinanzasCore.interpretar('cobré 15000 sueldo por transferencia').cuenta, undefined);
  assert.equal(FinanzasCore.idCuenta('Débito'), 'debito');
  assert.equal(FinanzasCore.idCuenta('bitcoin'), null);
});

test('cuentas: crear, editar, quitar y sumar por cuenta', () => {
  const g = FinanzasCore.crear({ amount: 65, note: 'café', cuenta: 'debito' });
  assert.equal(g.cuenta, 'debito');
  assert.equal(FinanzasCore.crear({ amount: 65, note: 'café', account: 'efectivo' }).cuenta, 'efectivo', 'acepta el nombre que mandaba la captura');
  assert.equal(FinanzasCore.crear({ amount: 65, note: 'café', cuenta: 'oro' }).cuenta, undefined);
  assert.equal(FinanzasCore.crear({ amount: 900, note: 'venta', ingreso: true, cuenta: 'debito' }).cuenta, undefined);
  assert.equal(FinanzasCore.editar(g, { cuenta: 'credito' }).cuenta, 'credito');
  assert.equal('cuenta' in FinanzasCore.editar(g, { cuenta: '' }), false);
  assert.equal(FinanzasCore.editar(g, { note: 'té' }).cuenta, 'debito', 'sin tocar el campo se conserva');
  const gastos = [
    { ...g, createdAt: '2026-12-01T10:00:00Z' },
    { ...FinanzasCore.crear({ amount: 0.1, note: 'a', cuenta: 'efectivo' }), createdAt: '2026-12-02T10:00:00Z' },
    { ...FinanzasCore.crear({ amount: 0.2, note: 'b', cuenta: 'efectivo' }), createdAt: '2026-12-03T10:00:00Z' },
    FinanzasCore.crear({ amount: 50, note: 'sin cuenta' })
  ];
  assert.deepEqual(FinanzasCore.porCuenta(gastos), [{ cuenta: 'debito', total: 65 }, { cuenta: 'efectivo', total: 0.3 }]);
  assert.equal(FinanzasCore.ultimaCuenta(gastos), 'efectivo');
  assert.deepEqual(FinanzasCore.porCuenta([FinanzasCore.crear({ amount: 5, note: 'x' })]), []);
});

test('cuentas: el ajuste viaja en el documento sincronizado y el CSV trae la columna', () => {
  assert.equal(FinanzasCore.ajustes([], {}).cuentas, false, 'apagado por defecto');
  assert.equal(FinanzasCore.ajustes([{ id: 'ajustes', tipo: 'ajustes', cuentas: true }]).cuentas, true);
  const csv = BuscarCore.csv(BuscarCore.gastos([{ id: 'a', amount: 65, note: 'café', category: 'comida', cuenta: 'debito', createdAt: '2026-12-01T10:00:00Z' }], 'MXN'));
  assert.match(csv, /moneda,cuenta/);
  assert.match(csv, /,MXN,debito/);
});

test('«Mañana se cobra Netflix»: cobros de hoy y mañana, y lo de «lo pago yo» sin marcar', () => {
  const netflix = FinanzasCore.crearFijo({ id: 'netflix', note: 'Netflix', amount: 219, dia: 15, createdAt: creado }, creado);
  const renta = FinanzasCore.crearFijo({ id: 'renta', note: 'renta', amount: 8000, dia: 14, auto: false, createdAt: creado }, creado);
  const luz = FinanzasCore.crearFijo({ id: 'luz', note: 'luz', amount: 450, dia: 10, auto: false, createdAt: creado }, creado);
  const gym = FinanzasCore.crearFijo({ id: 'gym', note: 'gym', amount: 500, dia: 20, createdAt: creado }, creado);
  const cobros = FinanzasCore.cobrosCercanos([netflix, renta, luz, gym], [], AHORA);
  assert.deepEqual(cobros.map(c => [c.fijo.id, c.dias, c.vencido]), [['luz', -4, true], ['renta', 0, false], ['netflix', 1, false]]);
  assert.equal(FinanzasCore.fraseCobros(cobros), 'Sigue sin marcar luz ($450) · Hoy toca pagar renta ($8,000) · Mañana se cobra Netflix ($219)');
  // Pagadas la renta y la luz (también las de noviembre), solo queda Netflix
  const pagados = ['f-renta-2026-11', 'f-renta-2026-12', 'f-luz-2026-11', 'f-luz-2026-12'].map(id => ({ id, amount: 1 }));
  assert.equal(FinanzasCore.fraseCobros(FinanzasCore.cobrosCercanos([netflix, renta, luz], pagados, AHORA)), 'Mañana se cobra Netflix ($219)');
  // Un fijo que termina antes no sale; sin fijos, nada
  const fin = FinanzasCore.crearFijo({ id: 'prueba', note: 'Prueba', amount: 99, dia: 15, fin: '2026-12-01', createdAt: creado }, creado);
  assert.equal(FinanzasCore.fraseCobros(FinanzasCore.cobrosCercanos([fin], [], AHORA)), '');
  assert.equal(FinanzasCore.fraseCobros([]), '');
});
