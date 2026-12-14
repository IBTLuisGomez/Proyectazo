// Proyectos y tareas, segunda tanda: micro-paso → tarea, «Usar como plantilla» y filtros rápidos de la lista.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const ProyectosCore = require('../../js/proyectos-core.js');

const AHORA = new Date(2026, 11, 14, 10, 0).getTime();
const ids = (() => { let n = 0; return () => `n${++n}`; })();

test('micro-paso → tarea: sale de la tarea y queda justo detrás en Siguiente', () => {
  const origen = { id: 't1', title: 'Mudanza', column: 'proximo', rank: 10, steps: [{ id: 's1', text: 'Pedir cajas' }, { id: 's2', text: 'Contratar camión' }] };
  const hermanas = [origen, { id: 't2', title: 'Otra', column: 'proximo', rank: 20 }, { id: 't3', title: 'En foco', column: 'enfoco' }];
  const r = ProyectosCore.pasoATarea(origen, 's2', 'nueva', hermanas, AHORA);
  assert.equal(r.tarea.title, 'Contratar camión');
  assert.equal(r.tarea.column, 'proximo');
  assert.equal(r.tarea.rank, 15, 'entre la de origen y la siguiente');
  assert.deepEqual(r.pasos.map(s => s.id), ['s1']);
  assert.deepEqual(ProyectosCore.ordenar([...hermanas.filter(t => t.column === 'proximo'), r.tarea]).map(t => t.id), ['t1', 'nueva', 't2']);
  // Si la tarea de origen no está en Siguiente, va al final
  const enFoco = { ...origen, column: 'enfoco' };
  assert.equal(ProyectosCore.pasoATarea(enFoco, 's1', 'x', [enFoco, hermanas[1]], AHORA).tarea.rank, 30);
  assert.equal(ProyectosCore.pasoATarea(origen, 'no-existe', 'x', hermanas, AHORA), null);
});

test('usar como plantilla: lo pendiente, en orden, sin fechas ni pasos marcados', () => {
  const proyecto = {
    id: 'p1', name: 'Declaración 2026', emoji: '📑', color: '#3b82f6', keywords: ['sat'],
    tasks: [
      { id: 'a', title: 'Hecha', column: 'victorias' },
      { id: 'b', title: 'Segunda', column: 'proximo', rank: 20, dueAt: '2026-12-20T10:00:00Z', deadline: '2026-12-31' },
      { id: 'c', title: 'Primera', column: 'proximo', rank: 10, steps: [{ id: 's', text: 'Abrir el portal', done: true }], link: 'https://sat.gob.mx' },
      { id: 'd', title: 'Esperando', column: 'esperando', waitingFor: 'Ana', followUpAt: '2026-12-15T10:00:00Z' },
      { id: 'e', title: 'Foco', column: 'enfoco', effort: 'M' },
      { id: 'f', title: 'Borrada', column: 'proximo', deleted: true }
    ]
  };
  const copia = ProyectosCore.copiaComoPlantilla(proyecto, ids, AHORA);
  assert.equal(copia.name, 'Declaración 2026 (copia)');
  assert.deepEqual(copia.tasks.map(t => t.title), ['Foco', 'Primera', 'Segunda', 'Esperando']);
  assert.ok(copia.tasks.every(t => t.column === 'proximo' && !t.dueAt && !t.deadline && !t.waitingFor && !t.followUpAt));
  assert.deepEqual(copia.tasks.map(t => t.rank), [10, 20, 30, 40]);
  assert.equal(copia.tasks[1].steps[0].done, false);
  assert.equal(copia.tasks[1].link, 'https://sat.gob.mx');
  assert.equal(copia.tasks[0].effort, 'M');
  assert.notEqual(copia.id, proyecto.id);
  assert.equal(new Set(copia.tasks.map(t => t.id)).size, 4);
  assert.notDeepEqual(copia.keywords, undefined);
  copia.keywords.push('x');
  assert.deepEqual(proyecto.keywords, ['sat'], 'no comparte listas con el original');
});

test('filtros rápidos: vence en 3 días (o ya venció) y esperando', () => {
  const dia = n => new Date(AHORA + n * 864e5);
  const clave = d => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const tareas = [
    { id: 'limite2', column: 'proximo', deadline: clave(dia(2)) },
    { id: 'vencida', column: 'buzon', deadline: clave(dia(-1)) },
    { id: 'para3', column: 'proximo', dueAt: dia(3).toISOString() },
    { id: 'lejos', column: 'proximo', deadline: clave(dia(10)) },
    { id: 'hecha', column: 'victorias', deadline: clave(dia(1)) },
    { id: 'espera', column: 'esperando' }
  ];
  assert.deepEqual(ProyectosCore.filtroRapido(tareas, 'pronto', AHORA).map(t => t.id), ['vencida', 'limite2', 'para3']);
  assert.deepEqual(ProyectosCore.filtroRapido(tareas, 'esperando', AHORA).map(t => t.id), ['espera']);
});
