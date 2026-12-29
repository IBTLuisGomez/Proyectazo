'use strict';
/* exported ProyectosCore */
// Proyectos y tareas: reglas puras, sin DOM (las usan js/app/views/hacer.js y js/app/features/crud.js).
// - Plantillas de proyecto: tres primeros pasos para no empezar en blanco.
// - Repetir al terminar: la tarea hecha deja preparada la siguiente con la fecha movida.
// - «Esperando a…»: a quién y cuándo volver a preguntar.
// - Orden a mano de «Siguiente» (rank) y enlace de la tarea (solo http/https).
// - Fecha límite («Terminar antes de») y qué avisos push le tocan a cada tarea.
// - Segunda tanda: micro-paso → tarea, copiar un proyecto como plantilla y filtros rápidos de la lista.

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

  // Id de la copia cuando la tarea se terminó fuera de la app (aviso, widget). Sale de la tarea y de la fecha,
  // igual que en el servidor (server/store.py, tarea_repetida): hacerlo en los dos sitios no deja dos copias.
  const idRepetida = (id, dueAt) => `${String(id).replace(/-r-\d{8}$/, '')}-r-${new Date(dueAt).toISOString().slice(0, 10).replace(/-/g, '')}`;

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

  // ---------------- Fecha límite y avisos de la tarea ----------------
  // Tres cosas distintas, cada una con su aviso push (mismo sistema que hábitos y agenda):
  //   dueAt      «Para cuándo»: día y hora en que toca hacerla. Aviso a esa hora (id = id de la tarea).
  //   deadline   «Terminar antes de»: 'AAAA-MM-DD'. Aviso el día antes y ese mismo día a las 9:00
  //              (ids «<id>:limite:1» y «<id>:limite:0»).
  //   followUpAt «Volver a preguntar» (Esperando a…). Aviso a esa hora («<id>:seguir»).
  // «🔔 Recordar» de la tarjeta es un aviso suelto («<id>:aviso»): no depende de ninguna fecha.
  const HORA_AVISO_LIMITE = 9;
  const esDia = v => /^\d{4}-\d{2}-\d{2}$/.test(String(v || ''));

  function limpiarLimite(valor) {
    const v = String(valor || '').trim().slice(0, 10);
    if (!esDia(v)) return null;
    const [y, m, d] = v.split('-').map(Number);
    const f = new Date(y, m - 1, d);
    return f.getFullYear() === y && f.getMonth() === m - 1 && f.getDate() === d ? v : null;
  }

  const diaLocal = (clave, dias = 0, hora = 0) => {
    const [y, m, d] = clave.split('-').map(Number);
    return new Date(y, m - 1, d + dias, hora, 0, 0, 0).getTime();
  };

  // Días que faltan hasta la fecha límite (0 = hoy, negativo = ya pasó)
  function diasHastaLimite(deadline, ahoraMs = Date.now()) {
    const v = limpiarLimite(deadline);
    if (!v) return null;
    const hoy = new Date(ahoraMs);
    return Math.round((diaLocal(v) - new Date(hoy.getFullYear(), hoy.getMonth(), hoy.getDate()).getTime()) / 864e5);
  }

  // Texto corto para el chip: «vence hoy», «vence mañana», «antes del 20 dic», «venció el 3 dic»
  function textoLimite(deadline, ahoraMs = Date.now()) {
    const n = diasHastaLimite(deadline, ahoraMs);
    if (n === null) return null;
    const fecha = new Date(diaLocal(limpiarLimite(deadline))).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' });
    if (n < 0) return { texto: `venció el ${fecha}`, nivel: 'pasada' };
    if (n === 0) return { texto: 'vence hoy', nivel: 'hoy' };
    if (n === 1) return { texto: 'vence mañana', nivel: 'pronto' };
    return { texto: `antes del ${fecha}`, nivel: n <= 3 ? 'pronto' : 'normal' };
  }

  const clavesAviso = id => [id, `${id}:limite:1`, `${id}:limite:0`, `${id}:seguir`];

  // Avisos futuros que le tocan a la tarea ahora mismo (ninguno si está hecha)
  function avisosTarea(task, ahoraMs = Date.now()) {
    if (!task || !task.id || task.column === 'victorias' || task.deleted) return [];
    const out = [];
    const titulo = String(task.title || 'Tarea').slice(0, 200);
    const futuro = (taskId, title, sendAt) => { if (Number.isFinite(sendAt) && sendAt > ahoraMs) out.push({ taskId, title, sendAt }); };
    if (task.dueAt) futuro(task.id, titulo, new Date(task.dueAt).getTime());
    const limite = limpiarLimite(task.deadline);
    if (limite) {
      futuro(`${task.id}:limite:1`, `Vence mañana: ${titulo}`, diaLocal(limite, -1, HORA_AVISO_LIMITE));
      futuro(`${task.id}:limite:0`, `Vence hoy: ${titulo}`, diaLocal(limite, 0, HORA_AVISO_LIMITE));
    }
    if (task.column === 'esperando' && task.followUpAt) {
      futuro(`${task.id}:seguir`, `Preguntar${task.waitingFor ? ' a ' + task.waitingFor : ''}: ${titulo}`, new Date(task.followUpAt).getTime());
    }
    return out;
  }

  // Qué cambiar en el servidor al pasar de `antes` a `despues` (cualquiera puede ser null):
  // { programar: avisos nuevos o movidos, quitar: ids que ya no tocan }
  function cambiosAvisos(antes, despues, ahoraMs = Date.now()) {
    const viejos = new Map(avisosTarea(antes, ahoraMs).map(a => [a.taskId, a]));
    const nuevos = avisosTarea(despues, ahoraMs);
    const programar = nuevos.filter(a => {
      const v = viejos.get(a.taskId);
      return !v || v.sendAt !== a.sendAt || v.title !== a.title;
    });
    const ids = new Set(nuevos.map(a => a.taskId));
    // Lo que ya no toca (fecha borrada, tarea hecha) se quita: antes el aviso sonaba igual
    const quitar = [...viejos.keys()].filter(k => !ids.has(k));
    return { programar, quitar };
  }

  // ---------------- Segunda tanda (Trello «convert to card», plantillas propias, filtros rápidos) ----------------
  const ORDEN_COLUMNAS = { enfoco: 0, proximo: 1, esperando: 2, buzon: 3, congelador: 4 };

  // Un micro-paso pasa a ser su propia tarea en Siguiente, justo detrás de la tarea de la que sale.
  // → { tarea, pasos } (pasos: los de la tarea sin ese) o null
  function pasoATarea(task, stepId, nuevoId, hermanas = [], ahoraMs = Date.now()) {
    const pasos = Array.isArray(task && task.steps) ? task.steps : [];
    const paso = pasos.find(s => s && s.id === stepId);
    const texto = paso ? String(paso.text || '').trim() : '';
    if (!texto) return null;
    const ahora = new Date(ahoraMs).toISOString();
    const siguientes = ordenar((hermanas || []).filter(t => t && t.column === 'proximo' && !t.deleted));
    const i = siguientes.findIndex(t => t.id === task.id);
    // Rank entre la tarea de origen (si está en Siguiente) y la que va detrás; si no, al final
    const rankDe = t => (typeof t.rank === 'number' && Number.isFinite(t.rank) ? t.rank : null);
    let rank;
    if (i >= 0) {
      const a = rankDe(siguientes[i]) ?? (i + 1) * 10;
      const b = siguientes[i + 1] ? rankDe(siguientes[i + 1]) : null;
      rank = b !== null && b > a ? (a + b) / 2 : a + 5;
    } else {
      const ultimo = siguientes.length ? rankDe(siguientes[siguientes.length - 1]) : null;
      rank = (ultimo ?? siguientes.length * 10) + 10;
    }
    const tarea = { id: nuevoId, title: texto, column: 'proximo', effort: 'S', rank, isBureaucratic: !!task.isBureaucratic, createdAt: ahora, updatedAt: ahora };
    return { tarea, pasos: pasos.filter(s => s && s.id !== stepId) };
  }

  // «Usar como plantilla»: proyecto nuevo con lo que quedaba por hacer, todo en Siguiente, en el mismo orden
  // y con los micro-pasos sin marcar. Sin fechas, sin «Esperando a…», sin lo hecho.
  // ids: función que da ids nuevos. → proyecto listo para guardar
  function copiaComoPlantilla(proyecto, ids, ahoraMs = Date.now(), nombre = '') {
    const ahora = new Date(ahoraMs).toISOString();
    const vivas = (proyecto.tasks || []).filter(t => t && !t.deleted && t.column !== 'victorias');
    const columnas = [...new Set(vivas.map(t => t.column))].sort((a, b) => (ORDEN_COLUMNAS[a] ?? 5) - (ORDEN_COLUMNAS[b] ?? 5));
    const ordenadas = columnas.flatMap(c => {
      const deColumna = vivas.filter(t => t.column === c);
      return c === 'proximo' ? ordenar(deColumna) : deColumna;
    });
    const tasks = ordenadas.slice(0, 60).map((t, i) => {
      const copia = { id: ids(), title: t.title, column: 'proximo', effort: t.effort || 'S', rank: (i + 1) * 10, isBureaucratic: !!t.isBureaucratic, createdAt: ahora, updatedAt: ahora };
      if (t.notes) copia.notes = t.notes;
      if (t.link) copia.link = t.link;
      if (REPETICIONES[t.repeat]) copia.repeat = t.repeat;
      const pasos = (Array.isArray(t.steps) ? t.steps : []).filter(s => s && String(s.text || '').trim());
      if (pasos.length) copia.steps = pasos.map(s => ({ id: ids(), text: String(s.text).trim(), done: false }));
      return copia;
    });
    return {
      id: ids(), name: (String(nombre || '').trim() || `${proyecto.name || 'Proyecto'} (copia)`).slice(0, 80),
      emoji: proyecto.emoji || '⚡', color: proyecto.color, objective: proyecto.objective || '', description: proyecto.description || '',
      nextAction: tasks[0] ? tasks[0].title : '', nextActionType: 'hacer', status: 'en_ejecucion', energy: proyecto.energy || 'media',
      keywords: Array.isArray(proyecto.keywords) ? [...proyecto.keywords] : [], ambito: proyecto.ambito, lastActivity: ahora, logs: [], tasks,
      createdAt: ahora, updatedAt: ahora
    };
  }

  // Filtros rápidos de la lista: lo que vence en 3 días (o ya venció) y lo que espera a otra persona
  function vencePronto(task, ahoraMs = Date.now(), dias = 3) {
    if (!task || task.deleted || task.column === 'victorias') return false;
    const limite = diasHastaLimite(task.deadline, ahoraMs);
    if (limite !== null && limite <= dias) return true;
    const due = task.dueAt ? new Date(task.dueAt).getTime() : NaN;
    const fin = new Date(ahoraMs);
    fin.setHours(23, 59, 59, 999);
    fin.setDate(fin.getDate() + dias);
    return Number.isFinite(due) && due <= fin.getTime();
  }

  function filtroRapido(tareas, filtro, ahoraMs = Date.now()) {
    const vivas = (tareas || []).filter(t => t && !t.deleted && t.column !== 'victorias');
    if (filtro === 'pronto') {
      const clave = t => {
        const l = limpiarLimite(t.deadline);
        const d = t.dueAt ? new Date(t.dueAt).getTime() : Infinity;
        return Math.min(l ? diaLocal(l, 0, 23) : Infinity, Number.isFinite(d) ? d : Infinity);
      };
      return vivas.filter(t => vencePronto(t, ahoraMs)).sort((a, b) => clave(a) - clave(b));
    }
    if (filtro === 'esperando') return vivas.filter(t => t.column === 'esperando');
    return vivas;
  }

  return {
    pasoATarea, copiaComoPlantilla, vencePronto, filtroRapido,
    REPETICIONES, PLANTILLAS, plantilla, siguienteFecha, repetir, idRepetida, enlaceSeguro, dominio, tocaPreguntar, seguimientoEnDias, ordenar, mover,
    limpiarLimite, diasHastaLimite, textoLimite, clavesAviso, avisosTarea, cambiosAvisos
  };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = ProyectosCore;
