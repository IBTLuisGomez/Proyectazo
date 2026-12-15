'use strict';
// Vistas "Historial" (antes Bitácora) y "Radar" (Proyectos → Todos).
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

// Historial: une los cierres de sesión de proyecto, las tareas terminadas y los «Cerrar el día»
// en una sola línea de tiempo. Lo que está en el Baúl nunca aparece. Funciones puras (se prueban en node).
const HistorialCore = (() => {
  const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').toLowerCase();
  const ms = f => new Date(f).getTime();
  const inicioDia = t => { const d = new Date(t); return new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime(); };
  const DIA = 24 * 60 * 60 * 1000;

  function entradas(state) {
    const out = [];
    for (const p of (state && state.projects) || []) {
      if (!p || p.inBaul) continue;
      const proyecto = { id: p.id, nombre: p.name || 'Proyecto', emoji: p.emoji || '🎯' };
      for (const l of p.logs || []) {
        if (l && l.date && l.achievement) {
          out.push({ tipo: 'sesion', id: l.id, fecha: l.date, texto: String(l.achievement), siguiente: String(l.nextStep || ''), minutos: Number(l.duration) || 0, proyecto });
        }
      }
      for (const t of p.tasks || []) {
        const fecha = t && (t.doneAt || t.completedAt || t.updatedAt); // doneAt: no «viaja» al editar la tarea
        if (t && !t.inBaul && t.column === 'victorias' && t.title && fecha) {
          out.push({ tipo: 'tarea', id: t.id, fecha, texto: String(t.title), siguiente: '', minutos: 0, proyecto });
        }
      }
    }
    for (const c of (state && state.cierres) || []) {
      if (c && c.hecho) out.push({ tipo: 'dia', id: c.date, fecha: c.at || c.date, texto: String(c.hecho), siguiente: String(c.manana || ''), minutos: 0, proyecto: null });
    }
    return out.filter(e => !Number.isNaN(ms(e.fecha))).sort((a, b) => ms(b.fecha) - ms(a.fecha));
  }

  // Todas las palabras tienen que estar (sin acentos ni mayúsculas). proyectoId '' = todos.
  function filtrar(lista, texto, proyectoId) {
    const palabras = normal(texto).split(/\s+/).filter(Boolean);
    return lista.filter(e => {
      if (proyectoId && (!e.proyecto || e.proyecto.id !== proyectoId)) return false;
      const todo = normal(`${e.texto} ${e.siguiente} ${e.proyecto ? e.proyecto.nombre : ''}`);
      return palabras.every(p => todo.includes(p));
    });
  }

  // Hoy · Ayer · Últimos 7 días · y después por mes
  function grupo(fecha, ahora) {
    const hoy = inicioDia(ahora);
    const d = inicioDia(fecha);
    if (d >= hoy) return 'Hoy';
    if (d >= hoy - DIA) return 'Ayer';
    if (d >= hoy - 6 * DIA) return 'Últimos 7 días';
    const mes = new Date(fecha).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    return mes.charAt(0).toUpperCase() + mes.slice(1);
  }

  function agrupar(lista, ahora) {
    const out = [];
    for (const e of lista) {
      const titulo = grupo(e.fecha, ahora);
      const ultimo = out[out.length - 1];
      if (ultimo && ultimo.titulo === titulo) ultimo.entradas.push(e);
      else out.push({ titulo, entradas: [e] });
    }
    return out;
  }

  const plural = (n, uno, varios) => `${n} ${n === 1 ? uno : varios}`;
  function duracion(min) {
    const h = Math.floor(min / 60);
    const m = Math.round(min % 60);
    return h ? (m ? `${h} h ${m} min` : `${h} h`) : `${m} min`;
  }

  // Cuenta solo lo hecho en los últimos 7 días; nunca lo que falta. '' si no hay nada.
  // Los minutos son los del temporizador de foco (minutosFoco); las sesiones no tienen duración real.
  function resumenSemana(lista, ahora, minutosFoco = 0) {
    const desde = inicioDia(ahora) - 6 * DIA;
    const semana = lista.filter(e => ms(e.fecha) >= desde);
    const tareas = semana.filter(e => e.tipo === 'tarea').length;
    const sesiones = semana.filter(e => e.tipo === 'sesion');
    const minutos = Math.max(0, Number(minutosFoco) || 0);
    const partes = [];
    if (tareas) partes.push(plural(tareas, 'tarea terminada', 'tareas terminadas'));
    if (sesiones.length) partes.push(plural(sesiones.length, 'sesión cerrada', 'sesiones cerradas'));
    if (minutos) partes.push(`${duracion(minutos)} de foco`);
    return partes.length ? `Esta semana: ${partes.join(' · ')}` : '';
  }

  const linea = s => String(s || '').replace(/\s+/g, ' ').trim();
  function markdown(lista, fecha) {
    const out = [`# Historial, ${fecha}`];
    for (const g of agrupar(lista, ms(fecha) || Date.now())) {
      out.push('', `## ${g.titulo}`, '');
      for (const e of g.entradas) {
        const dia = String(e.fecha).slice(0, 10);
        const donde = e.proyecto ? ` (${linea(`${e.proyecto.emoji} ${e.proyecto.nombre}`)})` : '';
        const icono = e.tipo === 'tarea' ? '✅' : e.tipo === 'dia' ? '🌙' : '📜';
        out.push(`- ${dia} ${icono} ${linea(e.texto)}${donde}${e.siguiente ? ` → ${linea(e.siguiente)}` : ''}`);
      }
    }
    return out.join('\n') + '\n';
  }

  return { entradas, filtrar, agrupar, resumenSemana, markdown, duracion };
})();

// Estados de proyecto en el orden del Radar
const ESTADOS_PROYECTO = [
  { id: 'en_ejecucion', icono: '🔥', corto: 'En foco', titulo: 'En foco (máximo 3)' },
  { id: 'activo', icono: '⚡', corto: 'Activo', titulo: 'Activos' },
  { id: 'pausado', icono: '🟡', corto: 'Descansando', titulo: 'Descansando, sin culpa' },
  { id: 'idea', icono: '🔵', corto: 'Idea', titulo: 'Ideas para más adelante' },
  { id: 'completado', icono: '🟣', corto: 'Terminado', titulo: 'Terminados' }
];
const MAX_EN_FOCO = 3;

defineAppMethods({

  // ==========================================
  // HISTORIAL
  // ==========================================
  renderViewBitacora(container) {
    const todas = HistorialCore.entradas(this.state);
    const resumen = HistorialCore.resumenSemana(todas, Date.now(), typeof this.getFocusMinutes === 'function' ? this.getFocusMinutes(7) : 0);
    const proyectos = (this.state.projects || []).filter(p => p && !p.inBaul && todas.some(e => e.proyecto && e.proyecto.id === p.id));
    if (this._historialProyecto && !proyectos.some(p => p.id === this._historialProyecto)) this._historialProyecto = '';
    const opcion = p => html`<option value="${p.id}" ${this._historialProyecto === p.id ? 'selected' : ''}>${p.emoji || '🎯'} ${p.name}</option>`;

    container.innerHTML = html`
      <div class="mb-5 space-y-3">
        <div class="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div>
            <h1 class="text-2xl sm:text-3xl font-display font-extrabold">📜 Historial</h1>
            <p class="text-sm theme-text-muted mt-1">${resumen || 'Lo que vas haciendo queda guardado aquí.'}</p>
          </div>
          ${todas.length ? html`
            <div class="flex gap-2">
              <button type="button" data-on-click="${accion('exportarHistorial')}" class="min-h-[44px] px-4 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">⬇️ Descargar (.md)</button>
              <button type="button" data-on-click="${accion('printBitacoraReport')}" class="min-h-[44px] px-4 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">🖨️ Imprimir</button>
            </div>` : ''}
        </div>
        ${todas.length ? html`
          <div class="flex flex-col sm:flex-row gap-2">
            <label for="bitacora-search" class="sr-only">Buscar en el historial</label>
            <input type="search" id="bitacora-search" autocomplete="off" maxlength="100" value="${this._historialTexto || ''}" data-on-input="${accion('filterBitacora', '$value')}" placeholder="Buscar en el historial"
              class="flex-1 min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-cyan-500" />
            ${proyectos.length > 1 ? html`
              <label for="bitacora-proyecto" class="sr-only">Proyecto</label>
              <select id="bitacora-proyecto" data-on-change="${accion('filtrarHistorialProyecto', '$value')}"
                class="min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm">
                <option value="">Todos los proyectos</option>${proyectos.map(opcion)}
              </select>` : ''}
          </div>` : ''}
      </div>
      <div id="bitacora-list" aria-live="polite"></div>`;
    this._historialTodas = todas;
    this.pintarHistorial();
  },

  pintarHistorial() {
    const lista = document.getElementById('bitacora-list');
    if (!lista) return;
    const todas = this._historialTodas || [];
    if (!todas.length) {
      lista.innerHTML = html`
        <div class="p-10 text-center rounded-3xl border border-dashed theme-border theme-text-muted">
          <span class="text-4xl block mb-2" aria-hidden="true">📜</span>
          <p class="font-semibold text-sm">Aún no hay nada aquí.</p>
          <p class="text-sm mt-1">Cuando termines una tarea, cierres una sesión de proyecto o cierres el día, aparecerá aquí.</p>
          <button type="button" data-on-click="${accion('navigate', 'ahora')}" class="mt-4 min-h-[44px] px-5 rounded-xl bg-cyan-500 hover:bg-cyan-400 text-slate-950 text-sm font-bold">Ir a Ahora</button>
        </div>`;
      return;
    }
    const vistas = HistorialCore.filtrar(todas, this._historialTexto, this._historialProyecto);
    if (!vistas.length) {
      lista.innerHTML = html`
        <div class="p-6 text-center theme-text-muted text-sm">
          <p>Nada con eso.</p>
          <button type="button" data-on-click="${accion('limpiarFiltroHistorial')}" class="mt-2 min-h-[44px] px-4 rounded-xl border theme-border text-xs font-semibold">Ver todo</button>
        </div>`;
      return;
    }
    lista.innerHTML = html`<div class="space-y-6">${HistorialCore.agrupar(vistas, Date.now()).map(g => html`
      <section>
        <h2 class="text-xs font-bold uppercase tracking-wider theme-text-muted mb-2">${g.titulo}</h2>
        <ul class="space-y-2.5">${g.entradas.map(e => this.renderBitacoraItem(e))}</ul>
      </section>`)}</div>`;
  },

  renderBitacoraItem(e) {
    const d = new Date(e.fecha);
    const cuando = d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })
      + (e.tipo === 'dia' ? '' : `, ${d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}`);
    const tipo = { sesion: '📜 Sesión', tarea: '✅ Tarea terminada', dia: '🌙 Cierre del día' }[e.tipo];
    const pie = e.tipo === 'dia' ? 'Lo primero mañana:' : 'Para retomar:';
    return html`
      <li class="bitacora-entry p-4 rounded-2xl theme-card border theme-border">
        <div class="flex flex-wrap items-center justify-between gap-2 mb-1.5 text-xs theme-text-muted">
          <span class="flex items-center gap-2 min-w-0">
            <span>${tipo}</span>
            ${e.proyecto ? html`<button type="button" data-on-click="${accion('irAProyecto', e.proyecto.id)}" class="font-semibold truncate hover:underline">${e.proyecto.emoji} ${e.proyecto.nombre}</button>` : ''}
            ${e.tipo === 'sesion' && e.minutos ? html`<span class="font-mono">${HistorialCore.duracion(e.minutos)}</span>` : ''}
          </span>
          <time datetime="${d.toISOString()}" class="font-mono">${cuando}</time>
        </div>
        <p class="text-sm font-medium leading-relaxed whitespace-pre-line">${e.texto}</p>
        ${e.siguiente ? html`
          <p class="mt-2 pt-2 border-t theme-border text-sm"><span class="font-semibold text-emerald-500">→ ${pie}</span> <span class="theme-text-muted">${e.siguiente}</span></p>` : ''}
      </li>`;
  },

  filterBitacora(texto) {
    this._historialTexto = String(texto || '');
    this.pintarHistorial();
  },

  filtrarHistorialProyecto(id) {
    this._historialProyecto = String(id || '');
    this.pintarHistorial();
  },

  limpiarFiltroHistorial() {
    this._historialTexto = '';
    this._historialProyecto = '';
    const caja = document.getElementById('bitacora-search');
    if (caja) caja.value = '';
    const sel = document.getElementById('bitacora-proyecto');
    if (sel) sel.value = '';
    this.pintarHistorial();
  },

  // Desde el buscador: abre el Historial ya filtrado
  irAHistorial(texto) {
    this._historialTexto = String(texto || '').slice(0, 100);
    this._historialProyecto = '';
    this.navigate('bitacora');
  },

  exportarHistorial() {
    const hoy = FocoCore.claveDia(Date.now());
    this.descargarTexto(`historial-${hoy}.md`, HistorialCore.markdown(HistorialCore.entradas(this.state), hoy), 'text/markdown');
  },

  // Imprime solo la lista del Historial, en blanco y negro (la CSP permite estilos en línea)
  printBitacoraReport() {
    if (!document.getElementById('estilo-imprimir-historial')) {
      const estilo = document.createElement('style');
      estilo.id = 'estilo-imprimir-historial';
      estilo.textContent = `@media print {
        body.imprimiendo-historial * { visibility: hidden !important; }
        body.imprimiendo-historial #bitacora-list, body.imprimiendo-historial #bitacora-list * { visibility: visible !important; color: #000 !important; background: #fff !important; box-shadow: none !important; }
        body.imprimiendo-historial #bitacora-list { position: absolute; inset: 0 auto auto 0; width: 100%; }
        body.imprimiendo-historial #bitacora-list button { border: 0 !important; padding: 0 !important; }
        body.imprimiendo-historial .bitacora-entry { break-inside: avoid; border: 1px solid #ccc !important; }
      }`;
      document.head.appendChild(estilo);
    }
    document.body.classList.add('imprimiendo-historial');
    const quitar = () => { document.body.classList.remove('imprimiendo-historial'); window.removeEventListener('afterprint', quitar); };
    window.addEventListener('afterprint', quitar);
    window.print();
  },

  // ==========================================
  // RADAR (Proyectos → Todos)
  // ==========================================
  renderViewRadar(container) {
    const projects = (this.state.projects || []).filter(p => p && !p.inBaul);
    const enFoco = projects.filter(p => p.status === 'en_ejecucion').length;
    const grupos = ESTADOS_PROYECTO.map(e => ({ ...e, lista: projects.filter(p => p.status === e.id) })).filter(g => g.lista.length);
    const conocidos = new Set(ESTADOS_PROYECTO.map(e => e.id));
    const sinEstado = projects.filter(p => !conocidos.has(p.status));
    if (sinEstado.length) grupos.push({ id: '', icono: '•', titulo: 'Sin estado', lista: sinEstado });

    const selector = p => html`
      <label class="sr-only" for="estado-${p.id}">Estado de ${p.name}</label>
      <select id="estado-${p.id}" data-on-change="${accion('cambiarEstadoProyecto', p.id, '$value')}"
        class="min-h-[44px] px-2 rounded-xl theme-card-subtle border theme-border text-xs font-semibold">
        ${conocidos.has(p.status) ? '' : html`<option value="" selected>Elegir estado</option>`}
        ${ESTADOS_PROYECTO.map(e => html`<option value="${e.id}" ${p.status === e.id ? 'selected' : ''}>${e.icono} ${e.corto}</option>`)}
      </select>`;

    const tarjeta = (p, enfocado) => html`
      <li class="p-4 rounded-2xl theme-card border ${enfocado ? 'border-cyan-500/50' : 'theme-border'} flex items-center justify-between gap-3">
        <div class="flex items-center gap-3 min-w-0">
          <span class="text-2xl" aria-hidden="true">${p.emoji || '🎯'}</span>
          <div class="min-w-0">
            <h4 class="font-bold text-sm truncate">${p.name}</h4>
            <p class="text-xs theme-text-muted line-clamp-2">${p.nextAction || 'Sin siguiente paso'}</p>
          </div>
        </div>
        <div class="flex items-center gap-1.5 shrink-0">
          ${selector(p)}
          <button type="button" data-on-click="${accion('openProjectModal', p.id)}" class="min-h-[44px] min-w-[44px] rounded-xl theme-text-muted hover:brightness-125 text-sm" title="Editar proyecto" aria-label="Editar ${p.name}">✏️</button>
        </div>
      </li>`;

    container.innerHTML = html`
      ${raw(this.renderProyectosModo('radar'))}
      <div class="mb-5 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div>
          <h1 class="text-2xl sm:text-3xl font-display font-extrabold">📡 Todos los proyectos</h1>
          <p class="text-sm theme-text-muted mt-1">${projects.length
            ? `En foco: ${enFoco} de ${MAX_EN_FOCO}. Pausar o dejar para más adelante también es avanzar.`
            : 'Aún no tienes proyectos.'}</p>
        </div>
        <button type="button" data-on-click="${accion('openProjectModal')}" class="min-h-[44px] px-4 rounded-xl bg-brand-600 hover:bg-brand-500 text-white font-bold text-xs self-start md:self-auto">+ Crear proyecto</button>
      </div>
      <div class="space-y-6">
        ${grupos.map(g => html`
          <section>
            <h3 class="text-xs font-bold uppercase tracking-wider theme-text-muted mb-2">${g.icono} ${g.titulo} (${g.lista.length})</h3>
            <ul class="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">${g.lista.map(p => tarjeta(p, g.id === 'en_ejecucion'))}</ul>
          </section>`)}
      </div>`;
  },

  // Cambia el estado con Deshacer. Si ya hay 3 en foco, pregunta cuál descansa en vez de decidir solo.
  cambiarEstadoProyecto(projectId, estado) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    if (!p || !ESTADOS_PROYECTO.some(e => e.id === estado) || p.status === estado) return;
    if (estado === 'en_ejecucion') {
      const otros = this.state.projects.filter(x => x && !x.inBaul && x.status === 'en_ejecucion' && x.id !== projectId);
      if (otros.length >= MAX_EN_FOCO) {
        this.render();
        this.preguntarCualDescansa(p, otros);
        return;
      }
    }
    const antes = p.status;
    this.aplicarEstadosProyecto([[p, estado]]);
    const meta = ESTADOS_PROYECTO.find(e => e.id === estado);
    this.showToast(`${p.emoji || '🎯'} ${p.name}: ${meta.icono} ${meta.corto}`, () => this.aplicarEstadosProyecto([[p, antes]]), 'Deshacer');
  },

  preguntarCualDescansa(nuevo, enFoco) {
    const fila = x => html`
      <button type="button" data-on-click="${accion('intercambiarFoco', nuevo.id, x.id)}" class="w-full min-h-[48px] px-3 py-2 rounded-xl theme-card-subtle border theme-border text-left text-sm flex items-center gap-3">
        <span aria-hidden="true">${x.emoji || '🎯'}</span><span class="truncate">${x.name}</span>
      </button>`;
    this.abrirHoja('hoja-foco-lleno', html`
      <div class="px-5 pt-5">
        <h2 class="font-display font-bold text-lg">Ya tienes ${MAX_EN_FOCO} proyectos en foco</h2>
        <p class="text-sm theme-text-muted mt-1">Para poner en foco ${nuevo.emoji || '🎯'} ${nuevo.name}, ¿cuál pasa a descansar? Podrás retomarlo cuando quieras.</p>
      </div>
      <div class="px-5 py-3 space-y-1.5">${enFoco.map(fila)}</div>
      <div class="px-5 pb-5 flex justify-end"><button type="button" data-on-click="${accion('cerrarHoja', 'hoja-foco-lleno')}" class="min-h-[44px] px-5 text-sm theme-text-muted">Ahora no</button></div>`, 'Foco lleno');
  },

  intercambiarFoco(nuevoId, descansaId) {
    this.cerrarHoja('hoja-foco-lleno');
    const nuevo = this.state.projects.find(x => x.id === nuevoId);
    const descansa = this.state.projects.find(x => x.id === descansaId);
    if (!nuevo || !descansa) return;
    const antes = [[nuevo, nuevo.status], [descansa, descansa.status]];
    this.aplicarEstadosProyecto([[nuevo, 'en_ejecucion'], [descansa, 'pausado']]);
    this.showToast(`🔥 ${nuevo.name} en foco · 🟡 ${descansa.name} descansa`, () => this.aplicarEstadosProyecto(antes), 'Deshacer');
  },

  // Cambiar el estado marca updatedAt: si no, el sync no lo sube y otro equipo lo deshace.
  // Se busca el proyecto por id (el Deshacer puede llegar después de un sync que lo reemplazó).
  aplicarEstadosProyecto(cambios) {
    const ahora = new Date().toISOString();
    for (const [ref, estado] of cambios) {
      const id = ref && typeof ref === 'object' ? ref.id : ref;
      const p = (this.state.projects || []).find(x => x.id === id) || (ref && typeof ref === 'object' ? ref : null);
      if (!p) continue;
      p.status = estado;
      p.updatedAt = ahora;
      if (this.backendAvailable && typeof fetch === 'function') {
        fetch(`${this.API_BASE}/projects/${encodeURIComponent(p.id)}`, {
          method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ status: estado })
        }).catch(() => {}); // sin red lo sube el siguiente sync (updatedAt)
      }
    }
    this.saveState();
    this.render();
  },
});

if (typeof module !== 'undefined' && module.exports) {
  module.exports = { HistorialCore, ESTADOS_PROYECTO };
}
