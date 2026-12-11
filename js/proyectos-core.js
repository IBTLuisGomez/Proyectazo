'use strict';
/* exported ProyectosCore */
// Proyectos y tareas: reglas puras, sin DOM (las usan js/app/views/hacer.js y js/app/features/crud.js).
// - Plantillas de proyecto: tres primeros pasos para no empezar en blanco.
// - Repetir al terminar: la tarea hecha deja preparada la siguiente con la fecha movida.
// - «Esperando a…»: a quién y cuándo volver a preguntar.
// - Orden a mano de «Siguiente» (rank) y enlace de la tarea (solo http/https).

const ProyectosCore = (() => {
  const REPETICIONES = {
    diaria: 'Cada día',
    semanal: 'Cada semana',
    mensual: 'Cada mes'
  };

  // Pocas y concretas: el primer paso de cada una cabe en 5–15 min
  const PLANTILLAS = [
    { id: 'vacio', icon: '✨', label: 'En blanco', pasos: [] },
    {
      id: 'tramite', icon: '📑', label: 'Trámite', emoji: '📑', tramite: true,
      pasos: ['Buscar qué papeles piden', 'Reunir los papeles en una carpeta', 'Pedir cita o enviar la solicitud']
    },
    {
      id: 'creativo', icon: '🎨', label: 'Proyecto creativo', emoji: '🎨',
      pasos: ['Apuntar 3 ideas sin juzgarlas', 'Elegir una y hacer un boceto feo', 'Enseñárselo a alguien']
    },
    {
      id: 'evento', icon: '🎉', label: 'Evento', emoji: '🎉',
      pasos: ['Decidir fecha y lugar', 'Hacer la lista de invitados', 'Enviar las invitaciones']
    },
    {
      id: 'aprender', icon: '📚', label: 'Aprender algo', emoji: '📚',
      pasos: ['Encontrar un curso o libro', 'Hacer la primera lección (15 min)', 'Anotar una duda para la próxima vez']
    }
  ];

  const plantilla = id => PLANTILLAS.find(p => p.id === id) || PLANTILLAS[0];

  // Siguiente fecha tras terminar. Si la fecha ya pasó, salta hasta la primera futura
  // (una factura mensual olvidada dos meses no deja dos tareas atrasadas).
  function siguienteFecha(dueAt, repeat, ahoraMs = Date.now()) {
    if (!REPETICIONES[repeat]) return null;
    const base = dueAt ? new Date(dueAt) : new Date(ahoraMs);
    if (!Number.isFinite(base.getTime())) return null;
    const d = new Date(base.getTime());
    const dia = base.getDate();
    const avanzar = () => {
      if (repeat === 'diaria') d.setDate(d.getDate() + 1);
      else if (repeat === 'semanal') d.setDate(d.getDate() + 7);
      else {
        // Día 31 en un mes de 30: el último día del mes, sin saltar al siguiente
        d.setDate(1);
        d.setMonth(d.getMonth() + 1);
        const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
        d.setDate(Math.min(dia, ultimo));
      }
    };
    avanzar();
    for (let i = 0; i < 400 && d.getTime() <= ahoraMs; i++) avanzar();
    return d.toISOString();
  }

  // La copia que queda para la próxima vez: mismos datos, pasos sin marcar y nada del cierre anterior
  function repetir(task, nuevoId, ahoraMs = Date.now()) {
    const dueAt = siguienteFecha(task.dueAt, task.repeat, ahoraMs);
    if (!dueAt) return null;
    const ahora = new Date(ahoraMs).toISOString();
    const copia = {
      id: nuevoId,
      title: task.title,
      column: 'proximo',
      effort: task.effort || 'S',
      isBureaucratic: !!task.isBureaucratic,
      notes: task.notes || null,
      link: task.link || null,
      repeat: task.repeat,
      dueAt,
      createdAt: ahora,
      updatedAt: ahora
    };
    if (Array.isArray(task.steps) && task.steps.length) {
      copia.steps = task.steps.map(s => ({ id: s.id, text: s.text, done: false }));
    }
    return copia;
  }

  // Enlace de la tarea: solo http(s), sin espacios ni comillas (acaba en un <a href>)
  function enlaceSeguro(valor) {
    const v = String(valor || '').trim();
    if (!v) return null;
    const conEsquema = /^[a-z][a-z0-9+.-]*:/i.test(v) ? v : `https://${v}`;
    if (!/^https?:\/\/[^\s<>"']+$/i.test(conEsquema)) return null;
    try {
      const u = new URL(conEsquema);
      return u.protocol === 'http:' || u.protocol === 'https:' ? conEsquema : null;
    } catch (e) {
      return null;
    }
  }

  // Texto corto del enlace: el dominio, sin «www.»
  function dominio(link) {
    try { return new URL(link).hostname.replace(/^www\./, ''); } catch (e) { return ''; }
  }

  // ¿Toca volver a preguntar? (fecha de seguimiento hoy o antes)
  function tocaPreguntar(task, finHoyMs) {
    if (!task || task.column !== 'esperando' || !task.followUpAt) return false;
    const at = new Date(task.followUpAt).getTime();
    return Number.isFinite(at) && at <= finHoyMs;
  }

  // Fecha de seguimiento a partir de «en N días», a las 10:00
  function seguimientoEnDias(dias, ahoraMs = Date.now()) {
    const n = Number(dias);
    if (!Number.isFinite(n) || n <= 0) return null;
    const d = new Date(ahoraMs);
    d.setDate(d.getDate() + Math.round(n));
    d.setHours(10, 0, 0, 0);
    return d.toISOString();
  }

  // Orden de «Siguiente»: primero las ordenadas a mano (rank), luego por creación
  function ordenar(tareas) {
    const valor = t => (typeof t.rank === 'number' && Number.isFinite(t.rank) ? t.rank : null);
    return [...tareas].sort((a, b) => {
      const ra = valor(a), rb = valor(b);
      if (ra !== null && rb !== null && ra !== rb) return ra - rb;
      if (ra !== null && rb === null) return -1;
      if (ra === null && rb !== null) return 1;
      return String(a.createdAt || '').localeCompare(String(b.createdAt || ''));
    });
  }

  // Sube o baja una tarea en la lista ordenada. Devuelve { id: rank } solo de las que cambian.
  // Se renumera la lista entera (10, 20, 30…): son pocas tareas y así nunca hay empates.
  function mover(tareas, id, delta) {
    const lista = ordenar(tareas);
    const i = lista.findIndex(t => t.id === id);
    const j = i + (delta < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= lista.length) return {};
    [lista[i], lista[j]] = [lista[j], lista[i]];
    const cambios = {};
    lista.forEach((t, k) => {
      const rank = (k + 1) * 10;
      if (t.rank !== rank) cambios[t.id] = rank;
    });
    return cambios;
  }

  return { REPETICIONES, PLANTILLAS, plantilla, siguienteFecha, repetir, enlaceSeguro, dominio, tocaPreguntar, seguimientoEnDias, ordenar, mover };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ProyectosCore;
