'use strict';
// Avisos en la app de Android. El WebView no recibe Web Push: sin esto, en la app no sonaba ningún aviso
// (hábitos, tareas, agenda, notas, cumpleaños ni cobros). Aquí se calculan TODOS los avisos de los próximos
// días a partir de los datos que ya hay en el teléfono (también los que llegaron de otro dispositivo al
// sincronizar) y se dejan en Android (NexusNative.reemplazarAvisos), que los hace sonar con la app cerrada.
// Lo que ya no toca (hábito marcado, fecha quitada, cobro pagado) deja de estar al recalcular.
// En el navegador no hace nada: ahí siguen los avisos del servidor (js/app/features/correo-push.js).
// Métodos de NexusHiveBrainApp.

/* exported AvisosNativosCore */
const AvisosNativosCore = (() => {
  const DIA = 24 * 60 * 60000;
  const HORIZONTE = 31 * DIA; // lo mismo que acepta el servidor
  const MAX = 1000;
  const CLAVE_SUELTOS = 'nexus_avisos_sueltos';

  // A qué pantalla lleva cada aviso y su título, igual que server/push.py (dispatch_due)
  function vistaDe(id) {
    if (id.startsWith('habito:')) return 'ahora';
    if (id.startsWith('persona:')) return 'mod-personas';
    if (id.startsWith('nota:')) return 'notas';
    if (id.startsWith('pago:')) return 'mod-finanzas';
    if (id.startsWith('evento:')) return 'mod-agenda';
    return 'hacer';
  }

  // [{ taskId, title, body?, sendAt }] (como se mandan al servidor) → [{ id, title, body, at, vista }]
  function normalizar(listas, ahoraMs) {
    const vistos = new Map();
    for (const a of listas.flat()) {
      if (!a || typeof a.taskId !== 'string' || !a.taskId || !a.title) continue;
      if (a.taskId.startsWith('habito:renovar:')) continue; // en la app se recalcula al abrirla: no hace falta
      const at = Number(a.sendAt);
      if (!Number.isFinite(at) || at <= ahoraMs || at > ahoraMs + HORIZONTE) continue;
      const persona = a.taskId.startsWith('persona:');
      vistos.set(a.taskId, {
        id: a.taskId,
        title: (persona ? '' : '⏰ ') + String(a.title).slice(0, 200),
        body: String(a.body || '').trim() || (persona ? '' : 'Es el momento de tu micro-paso.'),
        at,
        vista: vistaDe(a.taskId)
      });
    }
    return [...vistos.values()].sort((x, y) => x.at - y.at).slice(0, MAX);
  }

  // Avisos puestos a mano («Programar recordatorio») que no salen de ningún dato: se guardan en este equipo
  function leerSueltos() {
    try {
      const o = JSON.parse(localStorage.getItem(CLAVE_SUELTOS) || '{}');
      return o && typeof o === 'object' ? o : {};
    } catch (e) { return {}; }
  }

  function guardarSueltos(o) {
    try { localStorage.setItem(CLAVE_SUELTOS, JSON.stringify(o)); } catch (e) { /* sin espacio */ }
  }

  return { vistaDe, normalizar, leerSueltos, guardarSueltos, HORIZONTE };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = AvisosNativosCore;

(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  avisosNativosDisponibles() {
    const n = typeof window !== 'undefined' ? window.NexusNative : null;
    return !!(n && typeof n.reemplazarAvisos === 'function');
  },

  // { permiso, exactas, pendientes } o null fuera de la app de Android
  estadoAvisosNativos() {
    if (!this.avisosNativosDisponibles()) return null;
    try { return JSON.parse(window.NexusNative.estadoAvisos()); } catch (e) { return null; }
  },

  // Todos los avisos de los próximos días con los datos de este teléfono
  calcularAvisosNativos(ahoraMs = Date.now()) {
    const listas = [];
    const probar = f => { try { const r = f(); if (Array.isArray(r)) listas.push(r); } catch (e) { console.warn('Avisos:', e); } };
    const activo = id => typeof this.moduloActivo === 'function' && this.moduloActivo(id);
    // Tareas: Para cuándo, fecha límite y «volver a preguntar»
    probar(() => (this.state.projects || []).filter(p => p && !p.inBaul)
      .flatMap(p => (p.tasks || []).flatMap(t => ProyectosCore.avisosTarea(t, ahoraMs))));
    // Pensamientos con hora («llamar al médico mañana a las 10»)
    probar(() => (this.state.pensadero || []).filter(x => x && x.dueAt && !x.inBaul && !x.isResolved)
      .map(x => ({ taskId: x.id, title: String(x.content || x.text || 'Recordatorio'), sendAt: new Date(x.dueAt).getTime() })));
    if (typeof NotasCore !== 'undefined' && typeof this.listaNotas === 'function') probar(() => NotasCore.avisos(this.listaNotas(), ahoraMs));
    if (activo('habitos') && typeof HabitosCore !== 'undefined') probar(() => HabitosCore.programa(this.modVivos('habits'), ahoraMs).reminders);
    if (activo('agenda') && typeof AgendaCore !== 'undefined') probar(() => AgendaCore.avisos(this.modVivos('events'), ahoraMs, this.ajustesAgenda().aviso));
    if (activo('personas') && typeof PersonasCore !== 'undefined') probar(() => PersonasCore.avisos(this.modVivos('people'), ahoraMs));
    if (activo('finanzas') && typeof FinanzasCore !== 'undefined') probar(() => FinanzasCore.avisosPagos(this.modDocs('finance'), this.modDocs('expenses'), ahoraMs));
    // Los puestos a mano van primero: si coinciden con uno calculado, gana el calculado (dato más nuevo)
    // Los de una tarea o un pensamiento ya salen de sus datos: el suelto se ignora (si la tarea se hizo en otro
    // dispositivo, su aviso no debe sonar aquí)
    const propios = new Set([...(this.state.projects || []).flatMap(p => (p.tasks || []).map(t => t && t.id)), ...(this.state.pensadero || []).map(x => x && x.id)].filter(Boolean));
    const sueltos = Object.entries(AvisosNativosCore.leerSueltos())
      .filter(([taskId]) => !propios.has(taskId.split(':')[0]))
      .map(([taskId, a]) => ({ taskId, title: a.title, sendAt: a.sendAt }));
    return AvisosNativosCore.normalizar([sueltos, ...listas], ahoraMs);
  },

  // Se llama al guardar (saveState) y al abrir: espera a que se deje de tocar y solo envía si algo cambió
  programarAvisosNativos(inmediato = false) {
    if (!this.avisosNativosDisponibles() || !localStorage.getItem('nexus_session_token')) return;
    clearTimeout(this._avisosNativosTimer);
    const hacer = () => {
      this._avisosNativosTimer = null;
      const avisos = this.calcularAvisosNativos();
      const firma = JSON.stringify(avisos);
      const estado = this.estadoAvisosNativos();
      // Si Android los perdió (cambio de sesión, reinstalar), se mandan aunque no hayan cambiado aquí
      if (firma === this._avisosNativosFirma && !(avisos.length && estado && !estado.pendientes)) return;
      this._avisosNativosFirma = firma;
      try { window.NexusNative.reemplazarAvisos(firma); } catch (e) { this._avisosNativosFirma = undefined; return; }
      // La primera vez que hay algo que avisar, se pide el permiso (una vez por instalación)
      if (avisos.length && estado && !estado.permiso && !localStorage.getItem('nexus_avisos_permiso_pedido')) {
        try { localStorage.setItem('nexus_avisos_permiso_pedido', '1'); } catch (e) {}
        this.pedirPermisoAvisosNativos();
      }
    };
    if (inmediato) hacer();
    else this._avisosNativosTimer = setTimeout(hacer, 1500);
  },

  pedirPermisoAvisosNativos() {
    if (!this.avisosNativosDisponibles()) return;
    try { window.NexusNative.pedirPermisoAvisos(); } catch (e) {}
  },

  // «Programar recordatorio» y avisos sueltos: también en el teléfono
  anotarAvisoNativo(taskId, title, sendAt) {
    if (!this.avisosNativosDisponibles() || !taskId) return;
    const sueltos = AvisosNativosCore.leerSueltos();
    const ahora = Date.now();
    for (const [k, a] of Object.entries(sueltos)) if (!(Number(a.sendAt) > ahora)) delete sueltos[k];
    sueltos[taskId] = { title: String(title || 'Recordatorio').slice(0, 200), sendAt: Number(sendAt) };
    AvisosNativosCore.guardarSueltos(sueltos);
    this.programarAvisosNativos();
  },

  quitarAvisosNativos(taskIds) {
    if (!this.avisosNativosDisponibles()) return;
    const sueltos = AvisosNativosCore.leerSueltos();
    (taskIds || []).forEach(id => { delete sueltos[id]; });
    AvisosNativosCore.guardarSueltos(sueltos);
    this.programarAvisosNativos();
  },

  // Ajustes → Notificaciones, en la app: el botón dice si este teléfono avisa y qué falta
  pintarEstadoAvisosNativos() {
    const estado = this.estadoAvisosNativos();
    if (!estado) return false;
    this.marcarBotonPush(!!estado.permiso);
    this.setPushStatus(!estado.permiso
      ? 'Los avisos están desactivados para Nexus en este teléfono. Toca el botón para permitirlos.'
      : estado.exactas
        ? `Este teléfono avisa aunque Nexus esté cerrado${estado.pendientes ? ` (${estado.pendientes} avisos en los próximos días)` : ''}.`
        : 'Este teléfono avisa, pero puede llegar unos minutos tarde. Para que sea a la hora exacta, permite «Alarmas y recordatorios».');
    const btn = document.getElementById('push-exactas-btn');
    if (btn) btn.classList.toggle('hidden', !estado.permiso || !!estado.exactas);
    return true;
  },

  abrirAjustesAlarmasNativas() {
    if (!this.avisosNativosDisponibles()) return;
    try { window.NexusNative.abrirAjustesAlarmas(); } catch (e) {}
  }
});
