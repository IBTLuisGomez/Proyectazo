// Ejecutar: node --test tests/js
// Borradores (js/app/ui/foco.js): lo escrito sin guardar se conserva en este equipo y caduca.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../../js/app/ui/foco.js', import.meta.url), 'utf8');

function cargar() {
  const datos = new Map();
  const localStorage = {
    getItem: k => (datos.has(k) ? datos.get(k) : null),
    setItem: (k, v) => datos.set(k, String(v)),
    removeItem: k => datos.delete(k)
  };
  const mod = { exports: {} };
  // Sin window ni defineAppMethods: solo los objetos
  new Function('module', 'localStorage', src + '\n;module.exports = { HBBorradores };')(mod, localStorage);
  return { B: mod.exports.HBBorradores, datos };
}

test('guarda al volcar, lee y borra', () => {
  const { B, datos } = cargar();
  B.guardar('soltar', 'llamar al banco');
  assert.equal(B.leer('soltar'), 'llamar al banco'); // pendiente aún sin escribir
  B.volcar();
  assert.ok(datos.get('nexus_borrador_soltar').includes('llamar al banco'));
  B.borrar('soltar');
  assert.equal(B.leer('soltar'), '');
  assert.equal(datos.has('nexus_borrador_soltar'), false);
});

test('un texto vacío quita el borrador', () => {
  const { B, datos } = cargar();
  B.guardar('captura', 'algo'); B.volcar();
  B.guardar('captura', '   '); B.volcar();
  assert.equal(datos.has('nexus_borrador_captura'), false);
});

test('caduca a los 14 días', () => {
  const { B, datos } = cargar();
  datos.set('nexus_borrador_volcado', JSON.stringify({ texto: 'viejo', at: Date.now() - 15 * 86400000 }));
  assert.equal(B.leer('volcado'), '');
  assert.equal(datos.has('nexus_borrador_volcado'), false);
});

test('restaurar solo rellena un campo vacío', () => {
  const { B } = cargar();
  B.guardar('soltar', 'idea'); B.volcar();
  const campo = (valor) => ({ value: valor, getAttribute: k => (k === 'data-borrador' ? 'soltar' : null) });
  const vacio = campo('');
  assert.equal(B.restaurar(vacio), 'idea');
  assert.equal(vacio.value, 'idea');
  const lleno = campo('otra cosa');
  assert.equal(B.restaurar(lleno), '');
  assert.equal(lleno.value, 'otra cosa');
});
