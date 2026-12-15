'use strict';
// Diagnóstico (Fase 48), lectura cómoda (Fase 49) y «Hoy no puedo» (Fase 50).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const LecturaCore = {
  TAMANOS: { normal: '', grande: '112.5%', muy: '125%' },
  leer() {
    try {
      const v = JSON.parse(localStorage.getItem('nexus_lectura') || 'null') || {};
      return { letra: Object.prototype.hasOwnProperty.call(this.TAMANOS, v.letra) ? v.letra : 'normal', calma: v.calma === true };
    } catch (e) { return { letra: 'normal', calma: false }; }
  },
  // Es de cada dispositivo: la letra que va bien en el móvil no es la del ordenador
  aplicar() {
    const v = this.leer();
    if (!document.documentElement.style) return;
    document.documentElement.style.fontSize = this.TAMANOS[v.letra];
    document.documentElement.classList.toggle('sin-animaciones', v.calma);
  }
};

defineAppMethods({

  // ---------------- 48. Diagnóstico ----------------
  // servidor: lo que devuelve /api/diagnostico, o null si no responde
  puntosDiagnostico(servidor, nav = {}) {
    const p = (ok, texto, arreglo = '') => ({ ok, texto, arreglo });
    const out = [
      p(!!servidor, 'Servidor conectado', 'Revisa que Docker esté encendido y tu sesión iniciada. Mientras, todo se guarda en este dispositivo.'),
      p(!!nav.seguro, 'Conexión segura', 'Sin HTTPS, el móvil no permite avisos ni micrófono.'),
      p(!!nav.sw, 'Funciona sin conexión', 'Abre la app con HTTPS o en localhost y recárgala una vez.'),
      p(nav.permiso === 'granted', 'Permiso de avisos', 'Actívalo en Ajustes → Notificaciones.'),
      p(!!nav.microfono, 'Dictado disponible', 'Este navegador no lo ofrece; en Chrome o Edge sí.')
    ];
    if (servidor) {
      const n = Number(servidor.dispositivos) || 0;
      out.push(p(servidor.cifrado === true, 'Secretos cifrados', 'Falta NEXUS_SECRET_KEY en .env.'));
      out.push(p(n > 0, `Dispositivos con avisos: ${n}`, 'Activa los avisos en el dispositivo que quieras.'));
      out.push(p(servidor.ia !== 'local', servidor.ia === 'local' ? 'Nexus sin IA' : 'Nexus con IA', 'Opcional: ANTHROPIC_API_KEY en .env. Sin ella, guarda lo que digas.'));
    }
    return out;
  },

  async abrirDiagnostico() {
    let servidor = null;
    try {
      const res = await fetch(`${this.API_BASE}/diagnostico`);
      if (res.ok) servidor = await res.json();
    } catch (e) {}
    const nav = {
      seguro: !!window.isSecureContext, sw: !!navigator.serviceWorker?.controller,
      permiso: typeof Notification !== 'undefined' ? Notification.permission : 'no',
      microfono: 'SpeechRecognition' in window || 'webkitSpeechRecognition' in window
    };
    this.abrirHoja('diagnostico', html`
      <div class="px-5 pt-5"><h2 class="font-display font-bold text-lg">🩺 Estado de la app</h2></div>
      <ul class="flex-1 overflow-y-auto px-5 py-3 space-y-2">${this.puntosDiagnostico(servidor, nav).map(x => html`
        <li class="p-3 rounded-xl theme-card-subtle border theme-border text-sm">${x.ok ? '✅' : '🟠'} ${x.texto}${x.ok ? '' : html`<span class="block text-[11px] theme-text-muted mt-1">${x.arreglo}</span>`}</li>`)}</ul>
      <div class="px-5 pb-5 flex justify-end"><button type="button" data-on-click="${accion('cerrarHoja', 'diagnostico')}" class="min-h-[44px] px-5 text-sm">Cerrar</button></div>`, 'Estado de la app');
  },

  renderDiagnosticoAjustes() {
    return String(html`<button type="button" data-on-click="${accion('abrirDiagnostico')}" class="w-full min-h-[48px] p-4 rounded-3xl theme-card border theme-border text-left text-sm font-semibold">🩺 Comprobar que todo funciona</button>`);
  },

  // ---------------- 49. Lectura cómoda ----------------
  setLectura(campo, valor) {
    try { localStorage.setItem('nexus_lectura', JSON.stringify({ ...LecturaCore.leer(), [campo]: valor })); } catch (e) {}
    LecturaCore.aplicar();
    this.render();
  },

  renderLecturaAjustes() {
    const v = LecturaCore.leer();
    return String(html`
      <section class="p-4 rounded-3xl theme-card border theme-border space-y-3">
        <h3 class="font-display font-bold text-base">👓 Lectura en este dispositivo</h3>
        <label class="flex items-center justify-between gap-3 text-sm">Tamaño de letra
          <select data-on-change="${accion('setLectura', 'letra', '$value')}" class="min-h-[44px] px-2 rounded-xl theme-card-subtle border theme-border text-xs">
            ${[['normal', 'Normal'], ['grande', 'Grande'], ['muy', 'Muy grande']].map(([k, n]) => html`<option value="${k}" ${k === v.letra ? raw('selected') : ''}>${n}</option>`)}
          </select></label>
        <label class="flex items-center justify-between gap-3 text-sm min-h-[44px]">Sin animaciones
          <input type="checkbox" ${v.calma ? raw('checked') : ''} data-on-change="${accion('setLectura', 'calma', '$checked')}" class="w-5 h-5 accent-emerald-500"></label>
      </section>`);
  },

  // ---------------- 50. Hoy no puedo ----------------
  abrirDiaDificil() {
    const items = this.dueItems();
    this._dificil = items.map(it => ({ ...it, va: true }));
    this.abrirHoja('dia-dificil', html`
      <div class="px-5 pt-5"><h2 class="font-display font-bold text-lg">🫧 Hoy no puedo</h2>
        <p class="text-xs theme-text-muted mt-1">Pasa. La energía queda en baja${items.length ? ' y lo marcado va a mañana a las 9:00' : ''}. Hábitos, medicación y agenda no se tocan.</p></div>
      <div class="flex-1 overflow-y-auto px-5 py-3 space-y-2">${items.map((it, i) => html`
        <label class="flex items-center gap-3 p-3 rounded-xl theme-card-subtle border theme-border text-sm">
          <input type="checkbox" checked data-on-change="${accion('marcarDiaDificil', i, '$checked')}" class="w-5 h-5 shrink-0"><span class="min-w-0 truncate">${it.title}</span></label>`)}</div>
      <div class="px-5 pb-5 flex justify-between gap-2">
        <button type="button" data-on-click="${accion('cerrarHoja', 'dia-dificil')}" class="min-h-[44px] px-4 text-sm theme-text-muted">Cancelar</button>
        <button type="button" data-on-click="${accion('aplicarDiaDificil')}" class="min-h-[44px] px-5 rounded-xl bg-cyan-500 text-slate-950 text-sm font-bold">Aligerar hoy</button></div>`, 'Hoy no puedo');
  },

  marcarDiaDificil(i, va) {
    if (this._dificil && this._dificil[i]) this._dificil[i].va = !!va;
  },

  aplicarDiaDificil() {
    const energiaAntes = this.getEnergyToday();
    const manana = new Date();
    manana.setDate(manana.getDate() + 1);
    manana.setHours(9, 0, 0, 0);
    const poner = (it, dueAt) => {
      const x = this.findDueTarget(it.kind, it.id, it.projectId);
      if (!x) return false;
      x.dueAt = dueAt;
      x.updatedAt = new Date().toISOString();
      const p = it.kind === 'task' && (this.state.projects || []).find(q => q.id === it.projectId);
      if (p) p.updatedAt = x.updatedAt;
      // Un aviso para una hora ya pasada lo rechaza el servidor: se quita el de mañana para que no quede huérfano
      if (this.backendAvailable && new Date(dueAt).getTime() > Date.now()) this.scheduleBackgroundPush(it.id, x.title || x.content, dueAt).catch(() => {});
      else if (this.backendAvailable && typeof this.quitarAvisos === 'function') this.quitarAvisos([it.id]).catch(() => {});
      return true;
    };
    const movidas = (this._dificil || []).filter(it => it.va).map(it => [it, (this.findDueTarget(it.kind, it.id, it.projectId) || {}).dueAt])
      .filter(([it, antes]) => antes && poner(it, manana.toISOString()));
    this._dificil = [];
    this.cerrarHoja('dia-dificil');
    this.setEnergyToday('baja');
    this.saveState();
    this.render();
    this.showToast(movidas.length ? `🫧 ${movidas.length} para mañana. Hoy, lo mínimo.` : '🫧 Energía baja. Hoy, lo mínimo.', () => {
      movidas.forEach(([it, antes]) => poner(it, antes));
      this.setEnergyToday(energiaAntes);
      this.saveState();
      this.render();
    }, 'Deshacer');
  }
});

if (typeof document !== 'undefined' && document.documentElement) LecturaCore.aplicar();
if (typeof module !== 'undefined' && module.exports) {
  module.exports = LecturaCore;
}
