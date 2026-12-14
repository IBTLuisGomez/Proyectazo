'use strict';
// Buscador de todo (Fase 46) y exportación legible (Fase 47). El Baúl nunca aparece ni se exporta.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

const BuscarCore = (() => {
  const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();

  // Todo lo que se puede encontrar: { icono, texto, extra, ir: [método, ...args] }
  function indice(state, activo = () => false) {
    const out = [];
    // busca: texto que también se compara pero no se muestra (descripción, micro-pasos, notas)
    const poner = (icono, texto, extra, ir, busca) => { if (texto) out.push({ icono, texto: String(texto), extra: String(extra || ''), ir, busca: String(busca || '') }); };
    for (const p of state.projects || []) {
      if (!p || p.inBaul) continue;
      poner(p.emoji || '🎯', p.name, 'Proyecto', ['irAProyecto', p.id], [p.objective, p.description, p.nextAction].filter(Boolean).join(' '));
      for (const k of p.tasks || []) {
        if (!k || k.inBaul) continue;
        const pasos = (k.steps || []).map(s => s && s.text).filter(Boolean);
        poner(k.column === 'victorias' ? '✅' : '⚡', k.title, p.name, ['irATarea', p.id, k.id], [k.notes, ...pasos].filter(Boolean).join(' '));
      }
      for (const l of p.logs || []) if (l && l.achievement) poner('📜', l.achievement, `Historial · ${p.name}`, ['irAHistorial', l.achievement], l.nextStep);
    }
    for (const c of state.cierres || []) if (c && c.hecho) poner('🌙', c.hecho, `Cierre del día · ${c.date || ''}`, ['irAHistorial', c.hecho], [c.abierto, c.manana].filter(Boolean).join(' '));
    for (const n of state.pensadero || []) if (n && !n.inBaul) poner('💭', n.content, n.isResolved ? 'Resuelto' : 'Pensamiento', ['navigate', 'soltar']);
    for (const n of state.notas || []) {
      if (!n || n.deleted || n.trashedAt || n.inBaul) continue;
      const cuerpo = [n.text, ...(n.items || []).filter(i => !i.deleted).map(i => i.text), ...(n.labels || [])].filter(Boolean).join(' · ');
      poner('📝', n.title || cuerpo.slice(0, 80), n.title ? cuerpo : 'Nota', ['irANota', n.id]);
    }
    const mod = (id, col, icono, texto, extra) => {
      if (!activo(id)) return;
      for (const d of (state.modulos && state.modulos[col]) || []) if (d && !d.deleted && !d.oculto) poner(icono, texto(d), extra(d), ['navigate', `mod-${id}`]);
    };
    const notasDe = d => Object.values(d.marks || {}).filter(m => m && !m.deleted && m.text).map(m => m.text);
    mod('habitos', 'habits', '🌱', d => d.name, () => 'Hábito');
    mod('personas', 'people', '🫂', d => d.name, d => [d.note, ...notasDe(d)].filter(Boolean).join(' · ') || 'Persona');
    const importe = d => (typeof FinanzasCore !== 'undefined' ? (d.ingreso ? '+' : '') + FinanzasCore.dinero(d.amount) : d.amount);
    mod('finanzas', 'expenses', '🧾', d => `${d.ingreso ? '💰 ' : ''}${d.note}`, importe);
    // Agenda: solo lo que no ha pasado (las series siempre) y al tocarlo se abre el evento, no la lista
    const ahora = Date.now();
    if (activo('agenda')) {
      for (const d of (state.modulos && state.modulos.events) || []) {
        if (!d || d.deleted || d.oculto || (!d.rrule && new Date(d.end).getTime() < ahora)) continue;
        poner('🗓️', d.title, `${new Date(d.start).toLocaleDateString('es-ES')}${d.rrule ? ' · se repite' : ''} ${d.place || ''}`.trim(), ['abrirEventoAgenda', d.id]);
      }
    }
    return out;
  }

  // Todas las palabras tienen que estar. Primero lo que empieza igual, después lo que lo lleva en el título.
  function buscar(items, consulta, max = 30) {
    const palabras = normal(consulta).split(/\s+/).filter(Boolean);
    if (!palabras.length) return [];
    const puntos = it => {
      const titulo = normal(it.texto);
      const todo = `${titulo} ${normal(it.extra)} ${normal(it.busca)}`;
      if (!palabras.every(p => todo.includes(p))) return 0;
      return 1 + (titulo.startsWith(palabras[0]) ? 4 : 0) + (palabras.every(p => titulo.includes(p)) ? 2 : 0);
    };
    return items.map((it, i) => ({ it, i, p: puntos(it) })).filter(x => x.p).sort((a, b) => b.p - a.p || a.i - b.i).slice(0, max).map(x => x.it);
  }

  // ---------------- 47. Exportar ----------------
  const linea = s => String(s || '').replace(/\s+/g, ' ').trim();
  const casilla = hecho => (hecho ? '[x]' : '[ ]');

  function markdown(state, fecha) {
    const out = [`# Hive Brain, ${fecha}`];
    for (const p of state.projects || []) {
      if (!p || p.inBaul) continue;
      out.push('', `## ${linea(`${p.emoji || ''} ${p.name}`)}`, '');
      if (p.objective) out.push(linea(p.objective), '');
      for (const k of p.tasks || []) {
        out.push(`- ${casilla(k.column === 'victorias')} ${linea(k.title)}${k.dueAt ? ` (${String(k.dueAt).slice(0, 10)})` : ''}`);
        for (const s of k.steps || []) out.push(`  - ${casilla(s.done)} ${linea(s.text)}`);
      }
    }
    const ideas = (state.pensadero || []).filter(n => n && !n.inBaul && !n.isResolved);
    if (ideas.length) out.push('', '## Pensamientos', '', ...ideas.map(n => `- ${linea(n.content)}`));
    for (const n of (state.notas || []).filter(x => x && !x.deleted && !x.trashedAt && !x.inBaul)) {
      out.push('', `## Lista: ${linea(n.title) || 'sin título'}`, '');
      if (n.text) out.push(n.text, '');
      for (const i of (n.items || []).filter(x => !x.deleted)) out.push(`- ${casilla(i.done)} ${linea(i.text)}`);
    }
    return out.join('\n') + '\n';
  }

  // Un texto que empieza por = + - @ se ejecutaría como fórmula al abrir el archivo en Excel
  function csv(filas) {
    const celda = v => {
      let s = String(v ?? '');
      if (typeof v !== 'number' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    return '﻿' + filas.map(f => f.map(celda).join(',')).join('\r\n') + '\r\n';
  }

  // Fecha del día local (un gasto de las 21:00 en México no sale con la fecha de mañana) y moneda
  const diaLocal = v => {
    const d = new Date(v || 0);
    return Number.isFinite(d.getTime()) ? `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}` : '';
  };
  const gastos = (docs, moneda = 'MXN') => [['fecha', 'tipo', 'concepto', 'categoria', 'importe', 'moneda', 'cuenta'],
    ...(docs || []).filter(d => d && !d.deleted).sort((a, b) => (a.createdAt < b.createdAt ? -1 : 1))
      .map(d => [diaLocal(d.createdAt), d.ingreso ? 'ingreso' : 'gasto', d.note, d.ingreso ? '' : d.category, Number(d.amount), moneda, d.ingreso ? '' : (d.cuenta || '')])];

  // Fase 60: copia completa en JSON para guardarla aparte (los datos de la app, sin claves)
  const COPIA = ['projects', 'pensadero', 'notas', 'modulos', 'energy', 'settings'];
  function copia(state, fecha) {
    const datos = {};
    for (const k of COPIA) if (state && state[k] !== undefined) datos[k] = state[k];
    return JSON.stringify({ app: 'Hive Brain', version: 1, fecha, datos }, null, 2);
  }

  // Fase 71: hábitos en CSV, una fila por día hecho
  const habitos = docs => [['fecha', 'habito'],
    ...(docs || []).filter(d => d && !d.deleted).flatMap(h => Object.keys(h.marks || {}).filter(k => k.length === 10 && (typeof HabitosCore !== 'undefined' ? HabitosCore.hecho(h, k) : !!(h.marks[k] && h.marks[k].done))).map(k => [k, h.name])).sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))];

  return { indice, buscar, markdown, csv, gastos, copia, habitos };
})();

defineAppMethods({

  abrirBuscador() {
    this.abrirHoja('buscador', html`
      <div class="px-5 pt-5">
        <label for="buscador-texto" class="font-display font-bold text-lg">🔎 Buscar en todo</label>
        <input id="buscador-texto" type="search" autocomplete="off" maxlength="100" data-on-input="${accion('buscarTodo', '$value')}" placeholder="Una palabra basta"
          class="mt-2 w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500">
        <p class="text-[11px] theme-text-muted mt-1.5">Busca también en el historial, los micro-pasos y las notas de cada tarea. Atajo: Ctrl+Shift+K.</p>
      </div>
      <div id="buscador-resultados" class="flex-1 overflow-y-auto px-5 py-3 space-y-1.5" aria-live="polite"></div>
      <div class="px-5 pb-5 flex justify-end"><button type="button" data-on-click="${accion('cerrarHoja', 'buscador')}" class="min-h-[44px] px-5 text-sm theme-text-muted">Cerrar</button></div>`, 'Buscar en todo');
    setTimeout(() => document.getElementById('buscador-texto')?.focus(), 50);
  },

  encontrar(consulta, max) {
    return BuscarCore.buscar(BuscarCore.indice(this.state, id => this.moduloActivo(id)), consulta, max);
  },

  buscarTodo(consulta) {
    const panel = document.getElementById('buscador-resultados');
    if (!panel) return;
    this._encontrados = this.encontrar(consulta);
    const fila = (r, i) => html`
      <button type="button" data-on-click="${accion('abrirEncontrado', i)}" class="w-full min-h-[48px] px-3 py-2 rounded-xl theme-card-subtle border theme-border text-left flex items-center gap-3">
        <span aria-hidden="true">${r.icono}</span>
        <span class="min-w-0"><span class="block text-sm truncate">${r.texto}</span><span class="block text-[11px] theme-text-muted truncate">${r.extra}</span></span>
      </button>`;
    if (this._encontrados.length) panel.innerHTML = html`${this._encontrados.map(fila)}`;
    else panel.innerHTML = String(consulta || '').trim() ? html`<p class="text-sm theme-text-muted">No encuentro nada con eso.</p>` : '';
  },

  abrirEncontrado(i) {
    const r = (this._encontrados || [])[i];
    if (!r) return;
    this.cerrarHoja('buscador');
    const [metodo, ...args] = r.ir;
    this[metodo](...args);
  },

  irAProyecto(id) {
    this.selectedKanbanProjectId = id;
    this.navigate('hacer');
  },

  // Abre la ficha de la tarea (la misma que al tocarla en el Kanban)
  irATarea(projectId, taskId) {
    this.irAProyecto(projectId);
    this.openDeepWork(projectId, taskId);
  },

  irANota(id) {
    this.navigate('notas');
    this.abrirNota(id);
  },

  // ---------------- 47. Exportar ----------------
  descargarTexto(nombre, contenido, tipo) {
    const url = URL.createObjectURL(new Blob([contenido], { type: `${tipo};charset=utf-8` }));
    const a = document.createElement('a');
    a.href = url;
    a.download = nombre;
    document.body.appendChild(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  },

  exportarMarkdown() {
    const hoy = FocoCore.claveDia(Date.now());
    this.descargarTexto(`hivebrain-${hoy}.md`, BuscarCore.markdown(this.state, hoy), 'text/markdown');
  },

  exportarCopia() {
    const hoy = new Date().toISOString().slice(0, 10);
    this.descargarTexto(`hivebrain-copia-${hoy}.json`, BuscarCore.copia(this.estadoSellado(), hoy), 'application/json');
  },

  exportarHabitos() {
    this.descargarTexto(`habitos-${FocoCore.claveDia(Date.now())}.csv`, BuscarCore.csv(BuscarCore.habitos(this.modVivos('habits'))), 'text/csv');
  },

  exportarGastos() {
    this.descargarTexto(`gastos-${FocoCore.claveDia(Date.now())}.csv`, BuscarCore.csv(BuscarCore.gastos(this.modVivos('expenses'), this.finanzasAjustes ? this.finanzasAjustes().moneda : 'MXN')), 'text/csv');
  },

  renderExportarAjustes() {
    const boton = (metodo, txt) => html`<button type="button" data-on-click="${accion(metodo)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-xs font-semibold">${txt}</button>`;
    return String(html`
      <section class="p-4 rounded-3xl theme-card border theme-border space-y-3">
        <div><h3 class="font-display font-bold text-base">📤 Llevarte tus datos</h3>
        <p class="text-[11px] theme-text-muted mt-1">Para leer fuera de la app. El Baúl no se incluye. La copia completa se puede volver a importar desde Ajustes.</p></div>
        <div class="flex gap-2 flex-wrap">${boton('exportarMarkdown', 'Proyectos y listas (.md)')}${boton('exportarHistorial', 'Historial (.md)')}${boton('exportarCopia', 'Copia completa (.json)')}${this.moduloActivo('finanzas') ? boton('exportarGastos', 'Gastos (.csv)') : ''}${this.moduloActivo('habitos') ? boton('exportarHabitos', 'Hábitos (.csv)') : ''}</div>
      </section>`);
  }
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BuscarCore;
}
