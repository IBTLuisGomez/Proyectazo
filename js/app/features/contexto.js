'use strict';
// Contexto (Fase 38) y paneles plegables de «Ahora» y «Soltar» (Fase 41).
// Cada proyecto puede tener un contexto (project.ambito). En «Ahora» se elige dónde estás y lo demás
// desaparece. La elección es de este dispositivo y de hoy: el móvil puede estar en casa y el PC en el trabajo.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const AMBITOS = { trabajo: '💼 Trabajo', estudio: '🎓 Estudio', casa: '🏠 Casa', personal: '🌿 Personal' };

const ContextoCore = {
  AMBITOS,
  limpiar: v => (Object.prototype.hasOwnProperty.call(AMBITOS, v) ? v : ''),
  enUso: projects => Object.keys(AMBITOS).filter(k => (projects || []).some(p => p && !p.inBaul && p.status !== 'completado' && p.ambito === k)),
  // Con contexto elegido solo quedan sus proyectos; los que no tienen contexto se ven en «Todo»
  filtrar: (projects, ambito) => (ambito ? (projects || []).filter(p => p && p.ambito === ambito && p.status !== 'completado') : projects || [])
};

defineAppMethods({

  ambitoAhora() {
    try {
      const raw = JSON.parse(localStorage.getItem('nexus_ambito') || 'null');
      const valor = raw && raw.date === new Date().toDateString() ? ContextoCore.limpiar(raw.valor) : '';
      // Si ya no queda ningún proyecto con ese contexto, «Ahora» no se queda vacía sin salida
      return ContextoCore.enUso(this.state.projects).includes(valor) ? valor : '';
    } catch (e) { return ''; }
  },

  setAmbitoAhora(valor) {
    try { localStorage.setItem('nexus_ambito', JSON.stringify({ date: new Date().toDateString(), valor: ContextoCore.limpiar(valor) })); } catch (e) {}
    this.ahoraOffset = 0;
    this.render();
  },

  proyectosDeAhora(projects) {
    return ContextoCore.filtrar(projects, this.ambitoAhora());
  },

  // Sin proyectos con contexto no se pinta nada: no añade ruido a quien no lo usa
  renderAmbitos() {
    const enUso = ContextoCore.enUso(this.state.projects);
    if (!enUso.length) return '';
    const actual = this.ambitoAhora();
    const opcion = (valor, texto) => html`<option value="${valor}" ${valor === actual ? raw('selected') : ''}>${texto}</option>`;
    return String(html`
      <select data-on-change="${accion('setAmbitoAhora', '$value')}" aria-label="Dónde estás: muestra solo ese contexto"
        class="min-h-[36px] px-2 rounded-full theme-card-subtle border theme-border text-[11px] font-semibold">
        ${opcion('', '🌐 Todo')}${enUso.map(k => opcion(k, AMBITOS[k]))}
      </select>`);
  },

  // ---------------- 41. Paneles plegables: siguen abiertos aunque la vista se repinte ----------------
  panelAbierto(id) {
    return !!(this._panelesAbiertos && this._panelesAbiertos[id]);
  },

  // Va en el <summary>: el navegador despliega el <details>; aquí solo se recuerda
  recordarPanel(id) {
    this._panelesAbiertos = { ...this._panelesAbiertos, [id]: !this.panelAbierto(id) };
  }
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = ContextoCore;
}
