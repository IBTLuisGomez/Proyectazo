/* exported FavoritosCore */
// Módulo Favoritos. Arriba la lógica sin DOM (FavoritosCore); abajo la ficha de Repasar.
// Accesos rápidos a lo que más usas de cualquier módulo: una nota o lista, un proyecto, una tarea,
// una persona, un hábito, un evento, una pantalla de Nexus o una página web. Cada uno con su icono y su color.
// Se marcan con la estrella ☆ desde la nota, el proyecto, la persona o el hábito, o con «+ Nuevo» en la ficha.
// Documento (colección «favorites»): { id, tipo, ref, nombre, icono, color: '#rrggbb' | '', orden,
//   createdAt, updatedAt, deleted? }. ref = id de lo enlazado, nombre de la pantalla o la URL.
// La misma limpieza está en server/store.py (clean_favorito).
const FavoritosCore = (() => {
  const TIPOS = {
    nota: { nombre: 'Nota o lista', icono: '📝' },
    proyecto: { nombre: 'Proyecto', icono: '💼' },
    tarea: { nombre: 'Tarea', icono: '⚡' },
    persona: { nombre: 'Persona', icono: '🫂' },
    habito: { nombre: 'Hábito', icono: '🌱' },
    evento: { nombre: 'Evento de la Agenda', icono: '🗓️' },
    vista: { nombre: 'Pantalla de Nexus', icono: '🧭' },
    enlace: { nombre: 'Página web', icono: '🔗' }
  };
  // Pantallas a las que se puede ir directamente
  const VISTAS = {
    soltar: '🔮 Soltar', ahora: '🎯 Ahora', hacer: '⚡ Tareas', notas: '📝 Listas', hoy: '💼 Proyectos', freeform: '🎨 Lienzo',
    bitacora: '📜 Historial', 'mod-habitos': '🌱 Hábitos', 'mod-personas': '🫂 Personas', 'mod-finanzas': '💸 Finanzas', 'mod-agenda': '🗓️ Agenda', mas: '⚙️ Ajustes'
  };
  const ICONOS = ['⭐', '📝', '🛒', '💼', '🎯', '💡', '📚', '🏠', '💪', '🧘', '💊', '💰', '🗓️', '🫂', '🎨', '🎵', '✈️', '🍳', '🔗', '❤️'];
  const COLORES = ['#f59e0b', '#f43f5e', '#10b981', '#06b6d4', '#3b82f6', '#8b5cf6', '#ec4899', '#64748b'];
  const COLOR = /^#[0-9a-f]{6}$/;
  const MAX_NOMBRE = 60;

  const nuevoId = () => 'fv' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  // Solo http(s): nada de javascript: ni data:
  function limpiarUrl(valor) {
    let s = String(valor || '').trim();
    if (!s) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(s)) s = 'https://' + s;
    try {
      const u = new URL(s);
      return (u.protocol === 'https:' || u.protocol === 'http:') && u.hostname.includes('.') ? u.href.slice(0, 500) : '';
    } catch (e) { return ''; }
  }

  function limpiarColor(valor) {
    const c = String(valor || '').trim().toLowerCase();
    return COLOR.test(c) ? c : '';
  }

  // Un emoji o dos o tres letras: lo primero visible del texto (máximo 8 caracteres, como los hábitos)
  function limpiarIcono(valor, tipo) {
    const s = String(valor || '').trim().slice(0, 8);
    return s || (TIPOS[tipo] ? TIPOS[tipo].icono : '⭐');
  }

  function limpiarRef(tipo, ref) {
    if (tipo === 'enlace') return limpiarUrl(ref);
    if (tipo === 'vista') return Object.prototype.hasOwnProperty.call(VISTAS, ref) ? ref : '';
    return String(ref || '').trim().slice(0, 200);
  }

  // datos: { tipo, ref, nombre, icono, color, orden }. null si falta algo.
  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const tipo = Object.prototype.hasOwnProperty.call(TIPOS, datos.tipo) ? datos.tipo : null;
    if (!tipo) return null;
    const ref = limpiarRef(tipo, datos.ref);
    const nombre = String(datos.nombre || '').trim().slice(0, MAX_NOMBRE);
    if (!ref || !nombre) return null;
    return {
      id: datos.id || nuevoId(), tipo, ref, nombre, icono: limpiarIcono(datos.icono, tipo), color: limpiarColor(datos.color),
      orden: Number.isFinite(Number(datos.orden)) ? Number(datos.orden) : 0, createdAt: ahoraIso, updatedAt: ahoraIso
    };
  }

  function editar(fav, datos = {}, ahoraIso = new Date().toISOString()) {
    const nuevo = crear({ ...fav, ...datos }, ahoraIso);
    return nuevo && { ...fav, ...nuevo, createdAt: fav.createdAt || ahoraIso };
  }

  const vivos = docs => (docs || []).filter(d => d && !d.deleted && d.tipo);
  const ordenados = docs => vivos(docs).slice().sort((a, b) => (a.orden || 0) - (b.orden || 0) || String(a.createdAt).localeCompare(String(b.createdAt)));
  const buscar = (docs, tipo, ref) => vivos(docs).find(d => d.tipo === tipo && d.ref === ref) || null;
  const siguienteOrden = docs => vivos(docs).reduce((max, d) => Math.max(max, Number(d.orden) || 0), 0) + 1;

  // Sube o baja un puesto. Devuelve los documentos que cambian (con su nuevo orden) o [].
  function mover(docs, id, delta, ahoraIso = new Date().toISOString()) {
    const lista = ordenados(docs);
    const i = lista.findIndex(d => d.id === id);
    const j = i + (delta < 0 ? -1 : 1);
    if (i < 0 || j < 0 || j >= lista.length) return [];
    [lista[i], lista[j]] = [lista[j], lista[i]];
    return lista.map((d, k) => ({ d, orden: k + 1 })).filter(x => x.d.orden !== x.orden)
      .map(x => ({ ...x.d, orden: x.orden, updatedAt: ahoraIso }));
  }

  // ¿Sigue existiendo lo enlazado? state = estado de la app (projects, notas, modulos)
  function destino(fav, state) {
    const s = state || {};
    const mod = col => ((s.modulos && s.modulos[col]) || []).find(d => d && !d.deleted && d.id === fav.ref) || null;
    switch (fav.tipo) {
      case 'nota': return (s.notas || []).find(n => n && n.id === fav.ref && !n.deleted && !n.trashedAt && !n.inBaul) || null;
      case 'proyecto': return (s.projects || []).find(p => p && p.id === fav.ref && !p.inBaul) || null;
      case 'tarea': {
        const [pid, tid] = String(fav.ref).split('/');
        const p = (s.projects || []).find(x => x && x.id === pid && !x.inBaul);
        const t = p && (p.tasks || []).find(x => x && x.id === tid && !x.inBaul);
        return t ? { proyecto: p, tarea: t } : null;
      }
      case 'persona': return mod('people');
      case 'habito': return mod('habits');
      case 'evento': return mod('events');
      case 'vista': return VISTAS[fav.ref] ? { vista: fav.ref } : null;
      case 'enlace': return limpiarUrl(fav.ref) ? { url: fav.ref } : null;
      default: return null;
    }
  }

  // Lo que se puede elegir en «+ Nuevo» para cada tipo: [{ ref, nombre, icono }]
  function opciones(tipo, state) {
    const s = state || {};
    const mod = col => ((s.modulos && s.modulos[col]) || []).filter(d => d && !d.deleted && !d.oculto);
    const proyectos = (s.projects || []).filter(p => p && !p.inBaul);
    switch (tipo) {
      case 'nota': return (s.notas || []).filter(n => n && !n.deleted && !n.trashedAt && !n.inBaul)
        .map(n => ({ ref: n.id, nombre: String(n.title || n.text || (n.items || []).map(i => i && i.text).filter(Boolean)[0] || 'Nota sin título').slice(0, MAX_NOMBRE), icono: n.kind === 'lista' ? '☑️' : '📝' }));
      case 'proyecto': return proyectos.map(p => ({ ref: p.id, nombre: String(p.name || 'Proyecto').slice(0, MAX_NOMBRE), icono: p.emoji || '💼', color: limpiarColor(p.color) }));
      case 'tarea': return proyectos.flatMap(p => (p.tasks || []).filter(t => t && !t.inBaul && t.column !== 'victorias')
        .map(t => ({ ref: `${p.id}/${t.id}`, nombre: String(t.title || 'Tarea').slice(0, MAX_NOMBRE), icono: '⚡', grupo: p.name })));
      case 'persona': return mod('people').map(d => ({ ref: d.id, nombre: String(d.name || '').slice(0, MAX_NOMBRE), icono: '🫂' }));
      case 'habito': return mod('habits').map(d => ({ ref: d.id, nombre: String(d.name || '').slice(0, MAX_NOMBRE), icono: d.emoji || '🌱' }));
      case 'evento': return mod('events').map(d => ({ ref: d.id, nombre: String(d.title || '').slice(0, MAX_NOMBRE), icono: '🗓️' }));
      case 'vista': return Object.entries(VISTAS).map(([ref, txt]) => ({ ref, nombre: txt.slice(txt.indexOf(' ') + 1), icono: txt.slice(0, txt.indexOf(' ')) }));
      default: return [];
    }
  }

  return { TIPOS, VISTAS, ICONOS, COLORES, MAX_NOMBRE, limpiarUrl, limpiarColor, crear, editar, vivos, ordenados, buscar, siguienteOrden, mover, destino, opciones };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FavoritosCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'favoritos', nombre: 'Favoritos', icono: '⭐', coleccion: 'favorites', render: 'renderViewFavoritos',
  descripcion: 'Accesos rápidos a lo que más usas: notas, proyectos, personas, hábitos, pantallas o páginas web.'
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  favoritos() {
    // El color acaba en estilos en línea: solo «#rrggbb»
    return FavoritosCore.ordenados(this.modDocs('favorites')).map(f => ({ ...f, color: FavoritosCore.limpiarColor(f.color) }));
  },

  esFavorito(tipo, ref) {
    return !!FavoritosCore.buscar(this.modDocs('favorites'), tipo, ref);
  },

  // Botón ☆/⭐ para poner en notas, proyectos, personas y hábitos
  botonFavorito(tipo, ref, clase = 'h-10 w-10') {
    if (!this.moduloActivo('favoritos')) return '';
    const on = this.esFavorito(tipo, ref);
    return html`<button type="button" data-on-click="${accion('alternarFavorito', tipo, ref)}" aria-pressed="${String(on)}"
      title="${on ? 'Quitar de Favoritos' : 'Añadir a Favoritos'}" aria-label="${on ? 'Quitar de Favoritos' : 'Añadir a Favoritos'}"
      class="${clase} shrink-0 rounded-full hover:bg-slate-500/20 transition ${on ? 'text-amber-400' : 'opacity-60 hover:opacity-100'}">${on ? '⭐' : '☆'}</button>`;
  },

  // Estrella: añade con el nombre, icono y color de lo enlazado; si ya estaba, lo quita (con Deshacer)
  alternarFavorito(tipo, ref, ev) {
    if (ev && typeof ev.stopPropagation === 'function') ev.stopPropagation();
    const ya = FavoritosCore.buscar(this.modDocs('favorites'), tipo, ref);
    if (ya) {
      this.modBorrar('favorites', ya.id);
      this.refrescarTrasFavorito();
      this.showToast(`Quitado de Favoritos: ${ya.nombre}`, () => { this.modGuardar('favorites', { ...ya, deleted: false }); this.refrescarTrasFavorito(); }, 'Deshacer');
      return;
    }
    const op = FavoritosCore.opciones(tipo, this.state).find(o => o.ref === ref);
    const fav = op && FavoritosCore.crear({ tipo, ref, nombre: op.nombre, icono: op.icono, color: op.color || '', orden: FavoritosCore.siguienteOrden(this.modDocs('favorites')) });
    if (!fav) return;
    this.modGuardar('favorites', fav);
    this.refrescarTrasFavorito();
    this.showToast(`⭐ En Favoritos: ${fav.nombre}`, () => this.editarFavorito(fav.id), 'Cambiar icono');
  },

  refrescarTrasFavorito() {
    if (this.notaAbiertaId && typeof this.renderNotaEditor === 'function') this.renderNotaEditor();
    this.render();
  },

  // Abre lo enlazado
  abrirFavorito(id) {
    const fav = this.favoritos().find(f => f.id === id);
    if (!fav) return;
    const d = FavoritosCore.destino(fav, this.state);
    if (!d) {
      this.showToast(`«${fav.nombre}» ya no existe.`, () => this.editarFavorito(fav.id), 'Cambiar');
      return;
    }
    switch (fav.tipo) {
      case 'nota': this.irANota(fav.ref); break;
      case 'proyecto': this.irAProyecto(fav.ref); break;
      case 'tarea': this.irATarea(d.proyecto.id, d.tarea.id); break;
      case 'persona': this._personaEditando = null; this.navigate('mod-personas'); break;
      case 'habito': this.navigate('mod-habitos'); break;
      case 'evento': this.abrirEventoAgenda(fav.ref); break;
      case 'vista': this.navigate(fav.ref); break;
      case 'enlace': window.open(fav.ref, '_blank', 'noopener,noreferrer'); break;
    }
  },

  // Fila de accesos rápidos bajo «Buscar en todo» (js/app/views/repasar.js)
  renderAccesosFavoritos() {
    if (!this.moduloActivo('favoritos')) return '';
    const favs = this.favoritos();
    if (!favs.length) return '';
    return String(html`
      <div class="flex gap-2 overflow-x-auto pb-1 -mx-1 px-1" role="list" aria-label="Favoritos">
        ${favs.map(f => html`<button type="button" role="listitem" data-on-click="${accion('abrirFavorito', f.id)}" title="${f.nombre}"
          style="${f.color ? `border-color: ${f.color}; background-color: ${f.color}22;` : ''}"
          class="shrink-0 max-w-[11rem] min-h-[40px] px-3 rounded-xl border theme-border theme-card-subtle text-xs font-semibold flex items-center gap-1.5 hover:brightness-125 transition">
          <span aria-hidden="true">${f.icono}</span><span class="truncate">${f.nombre}</span></button>`)}
      </div>`);
  },

  renderViewFavoritos(container) {
    const favs = this.favoritos();
    const tarjeta = (f, i) => {
      const existe = !!FavoritosCore.destino(f, this.state);
      const tipo = FavoritosCore.TIPOS[f.tipo];
      const btn = 'w-10 h-10 shrink-0 rounded-xl theme-text-muted hover:brightness-125 text-sm disabled:opacity-30';
      return html`
        <article class="flex items-center gap-2 p-2 rounded-2xl theme-card border theme-border" style="${f.color ? `border-left: 5px solid ${f.color};` : ''}">
          <button type="button" data-on-click="${accion('abrirFavorito', f.id)}" class="min-w-0 flex-1 min-h-[48px] flex items-center gap-3 px-2 text-left rounded-xl hover:bg-slate-500/10">
            <span class="w-10 h-10 shrink-0 rounded-xl flex items-center justify-center text-xl" style="${f.color ? `background-color: ${f.color}33;` : ''}" aria-hidden="true">${f.icono}</span>
            <span class="min-w-0">
              <span class="block text-sm font-semibold truncate ${existe ? '' : 'line-through opacity-60'}">${f.nombre}</span>
              <span class="block text-[11px] theme-text-muted truncate">${tipo ? tipo.nombre : ''}${existe ? '' : ' · ya no existe'}</span>
            </span>
          </button>
          <button type="button" data-on-click="${accion('moverFavorito', f.id, -1)}" ${i === 0 ? raw('disabled') : ''} class="${btn} hidden sm:block" aria-label="Subir ${f.nombre}" title="Subir">↑</button>
          <button type="button" data-on-click="${accion('moverFavorito', f.id, 1)}" ${i === favs.length - 1 ? raw('disabled') : ''} class="${btn} hidden sm:block" aria-label="Bajar ${f.nombre}" title="Bajar">↓</button>
          <button type="button" data-on-click="${accion('editarFavorito', f.id)}" class="${btn}" aria-label="Editar ${f.nombre}" title="Icono, color, nombre…">✏️</button>
        </article>`;
    };
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div class="flex items-start justify-between gap-3">
          <div>
            <h1 class="text-2xl font-display font-extrabold">⭐ Favoritos</h1>
            <p class="text-xs theme-text-muted mt-1">Lo que más usas, a un toque. También salen arriba en Repasar.</p>
          </div>
          <button type="button" data-on-click="${accion('editarFavorito', null)}" class="min-h-[44px] px-4 shrink-0 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold">+ Nuevo</button>
        </div>
        ${favs.length ? html`<div class="space-y-2">${favs.map(tarjeta)}</div>`
          : html`<div class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted space-y-1">
              <p>Aún no tienes favoritos. Toca «+ Nuevo» o la estrella ☆ en una nota, un proyecto, una persona o un hábito.</p>
              <p class="text-xs">Sirven también para pantallas de Nexus (por ejemplo, Finanzas) o páginas web.</p>
            </div>`}
      </div>`;
  },

  moverFavorito(id, delta) {
    const cambios = FavoritosCore.mover(this.modDocs('favorites'), id, delta);
    if (!cambios.length) return;
    for (const d of cambios) this.modGuardar('favorites', d);
    this.render();
  },

  // ---------------- Formulario (nuevo o editar) en una hoja ----------------
  // this._favBorrador = { id, tipo, ref, nombre, icono, color, nombreTocado }
  editarFavorito(id) {
    const fav = id ? this.favoritos().find(f => f.id === id) : null;
    if (id && !fav) return;
    this._favBorrador = fav ? { ...fav, nombreTocado: true } : { id: null, tipo: 'nota', ref: '', nombre: '', icono: '', color: '', nombreTocado: false };
    this.pintarFormFavorito();
  },

  pintarFormFavorito() {
    const b = this._favBorrador;
    if (!b) return;
    const campo = 'w-full min-h-[44px] px-3 rounded-xl theme-card-subtle border theme-border text-sm outline-none focus:border-amber-500';
    const ops = FavoritosCore.opciones(b.tipo, this.state);
    const icono = b.icono || (FavoritosCore.TIPOS[b.tipo] || {}).icono || '⭐';
    // Agrupa las tareas por proyecto
    const grupos = [...new Set(ops.map(o => o.grupo || ''))];
    const opcion = o => html`<option value="${o.ref}" ${o.ref === b.ref ? raw('selected') : ''}>${o.icono} ${o.nombre}</option>`;
    const selectorDestino = b.tipo === 'enlace'
      ? html`<input id="fav-url" type="url" inputmode="url" maxlength="500" value="${b.ref}" placeholder="https://…" aria-label="Dirección de la página"
          data-on-change="${accion('cambioFormFavorito', 'ref', '$value')}" class="${campo}">`
      : ops.length
        ? html`<select id="fav-ref" aria-label="Cuál" data-on-change="${accion('cambioFormFavorito', 'ref', '$value')}" class="${campo} px-2">
            <option value="">Elige…</option>
            ${grupos.length > 1 || grupos[0] ? grupos.map(g => html`<optgroup label="${g}">${ops.filter(o => (o.grupo || '') === g).map(opcion)}</optgroup>`) : ops.map(opcion)}
          </select>`
        : html`<p class="text-xs theme-text-muted p-3 rounded-xl theme-card-subtle border theme-border">No tienes nada de este tipo todavía${b.tipo === 'persona' || b.tipo === 'habito' || b.tipo === 'evento' ? ' (o el módulo está apagado)' : ''}.</p>`;
    const swatch = (c, etiqueta) => html`<button type="button" data-on-click="${accion('cambioFormFavorito', 'color', c)}" aria-label="${etiqueta}" title="${etiqueta}" aria-pressed="${String(b.color === c)}"
      style="${c ? `background-color: ${c};` : ''}" class="h-8 w-8 shrink-0 rounded-full border-2 text-xs ${b.color === c ? 'border-cyan-400 scale-110' : 'border-slate-500/40'}">${c ? '' : '⦸'}</button>`;
    const libre = b.color && !FavoritosCore.COLORES.includes(b.color);
    this.abrirHoja('favorito-hoja', html`
      <form data-on-submit="${accion('guardarFavorito', '$event')}" class="flex flex-col min-h-0" novalidate>
        <div class="px-5 pt-5 pb-2 flex items-center gap-3">
          <span class="w-12 h-12 shrink-0 rounded-2xl flex items-center justify-center text-2xl border theme-border" style="${b.color ? `background-color: ${b.color}33; border-color: ${b.color};` : ''}" aria-hidden="true">${icono}</span>
          <h2 class="font-display font-bold text-lg">${b.id ? 'Editar favorito' : 'Nuevo favorito'}</h2>
        </div>
        <div class="flex-1 overflow-y-auto px-5 py-2 space-y-4">
          <label class="block text-xs font-semibold">¿Qué quieres tener a mano?
            <select id="fav-tipo" data-on-change="${accion('cambioFormFavorito', 'tipo', '$value')}" class="mt-1 ${campo} px-2">
              ${Object.entries(FavoritosCore.TIPOS).map(([k, t]) => html`<option value="${k}" ${k === b.tipo ? raw('selected') : ''}>${t.icono} ${t.nombre}</option>`)}
            </select>
          </label>
          <div class="text-xs font-semibold space-y-1"><span>${b.tipo === 'enlace' ? 'Dirección' : 'Cuál'}</span>${selectorDestino}</div>
          <label class="block text-xs font-semibold">Nombre
            <input id="fav-nombre" type="text" maxlength="${FavoritosCore.MAX_NOMBRE}" value="${b.nombre}" placeholder="Cómo quieres verlo" autocomplete="off"
              data-on-input="${accion('cambioFormFavorito', 'nombre', '$value')}" class="mt-1 ${campo}">
          </label>
          <fieldset class="space-y-2">
            <legend class="text-xs font-semibold">Icono</legend>
            <div class="flex flex-wrap gap-1.5">
              ${FavoritosCore.ICONOS.map(e => html`<button type="button" data-on-click="${accion('cambioFormFavorito', 'icono', e)}" aria-pressed="${String(icono === e)}" aria-label="Icono ${e}"
                class="h-10 w-10 rounded-xl text-lg border ${icono === e ? 'border-amber-400 bg-amber-500/15' : 'theme-border hover:bg-slate-500/15'}">${e}</button>`)}
            </div>
            <label class="flex items-center gap-2 text-xs theme-text-muted">O escribe/pega otro emoji:
              <input id="fav-icono" type="text" maxlength="8" value="${b.icono}" placeholder="🙂" aria-label="Otro icono"
                data-on-change="${accion('cambioFormFavorito', 'icono', '$value')}" class="w-16 min-h-[40px] px-2 rounded-xl theme-card-subtle border theme-border text-center text-lg outline-none focus:border-amber-500">
            </label>
          </fieldset>
          <fieldset class="space-y-2">
            <legend class="text-xs font-semibold">Color</legend>
            <div class="flex flex-wrap items-center gap-2">
              ${swatch('', 'Sin color')}
              ${FavoritosCore.COLORES.map(c => swatch(c, `Color ${c}`))}
              <label title="Otro color" aria-label="Elegir cualquier color" style="${libre ? `background-color: ${b.color};` : 'background: conic-gradient(#f43f5e, #eab308, #10b981, #06b6d4, #8b5cf6, #f43f5e);'}"
                class="relative h-8 w-8 shrink-0 rounded-full border-2 cursor-pointer overflow-hidden ${libre ? 'border-cyan-400 scale-110' : 'border-slate-500/40'}">
                <input type="color" value="${b.color || '#f59e0b'}" data-on-change="${accion('cambioFormFavorito', 'color', '$value')}" class="absolute inset-0 h-full w-full cursor-pointer opacity-0">
              </label>
            </div>
          </fieldset>
          <p id="fav-error" class="text-xs text-rose-400 hidden" role="alert"></p>
        </div>
        <div class="px-5 py-4 border-t theme-border flex flex-wrap items-center gap-2">
          ${b.id ? html`<button type="button" data-on-click="${accion('borrarFavorito', b.id)}" class="min-h-[44px] px-3 rounded-xl text-sm text-rose-400 hover:bg-rose-500/10">Quitar</button>` : ''}
          <button type="button" data-on-click="${accion('cerrarFormFavorito')}" class="min-h-[44px] px-4 ml-auto rounded-xl text-sm font-semibold theme-text-muted hover:bg-slate-500/20">Cancelar</button>
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-amber-500 hover:bg-amber-400 text-slate-950 text-sm font-bold">${b.id ? 'Guardar' : 'Añadir'}</button>
        </div>
      </form>`, b.id ? 'Editar favorito' : 'Nuevo favorito');
  },

  cambioFormFavorito(campo, valor) {
    const b = this._favBorrador;
    if (!b) return;
    if (campo === 'nombre') { b.nombre = String(valor || ''); b.nombreTocado = !!b.nombre.trim(); return; } // sin repintar: no se pierde el cursor
    if (campo === 'tipo') {
      if (!FavoritosCore.TIPOS[valor] || valor === b.tipo) return;
      Object.assign(b, { tipo: valor, ref: '' });
      if (!b.nombreTocado) b.nombre = '';
    } else if (campo === 'ref') {
      b.ref = String(valor || '');
      const op = FavoritosCore.opciones(b.tipo, this.state).find(o => o.ref === b.ref);
      if (op && !b.nombreTocado) b.nombre = op.nombre;
      if (op && !b.icono) b.icono = op.icono;
      if (op && op.color && !b.color) b.color = op.color;
      if (b.tipo === 'enlace' && !b.nombreTocado) {
        const url = FavoritosCore.limpiarUrl(b.ref);
        try { if (url) b.nombre = new URL(url).hostname.replace(/^www\./, ''); } catch (e) { /* sin nombre */ }
      }
    } else if (campo === 'icono') b.icono = String(valor || '').trim().slice(0, 8);
    else if (campo === 'color') b.color = valor ? FavoritosCore.limpiarColor(valor) : '';
    this.pintarFormFavorito();
  },

  guardarFavorito(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const b = this._favBorrador;
    if (!b) return;
    // El nombre y la URL pueden no haber disparado «change» todavía
    const nombre = /** @type {HTMLInputElement|null} */ (document.getElementById('fav-nombre'));
    if (nombre) b.nombre = nombre.value;
    const url = /** @type {HTMLInputElement|null} */ (document.getElementById('fav-url'));
    if (url) b.ref = url.value;
    const error = texto => {
      const p = document.getElementById('fav-error');
      if (p) { p.textContent = texto; p.classList.remove('hidden'); }
    };
    if (b.tipo === 'enlace' && !FavoritosCore.limpiarUrl(b.ref)) return error('Esa dirección no parece una página web (https://…).');
    if (!String(b.ref || '').trim()) return error('Elige a qué lleva este favorito.');
    if (!String(b.nombre || '').trim()) return error('Ponle un nombre.');
    const previo = b.id ? this.favoritos().find(f => f.id === b.id) : null;
    const datos = { tipo: b.tipo, ref: b.ref, nombre: b.nombre, icono: b.icono, color: b.color };
    const fav = previo ? FavoritosCore.editar(previo, datos) : FavoritosCore.crear({ ...datos, orden: FavoritosCore.siguienteOrden(this.modDocs('favorites')) });
    if (!fav) return error('Falta algo: revisa el destino y el nombre.');
    this.modGuardar('favorites', fav);
    this.cerrarFormFavorito();
    this.refrescarTrasFavorito();
    this.showToast(previo ? `✓ Guardado: ${fav.nombre}` : `⭐ En Favoritos: ${fav.nombre}`);
  },

  cerrarFormFavorito() {
    this._favBorrador = null;
    this.cerrarHoja('favorito-hoja');
  },

  borrarFavorito(id) {
    const fav = this.favoritos().find(f => f.id === id);
    if (!fav) return;
    this.cerrarFormFavorito();
    this.modBorrar('favorites', id);
    this.refrescarTrasFavorito();
    this.showToast(`Quitado de Favoritos: ${fav.nombre}`, () => { this.modGuardar('favorites', { ...fav, deleted: false }); this.refrescarTrasFavorito(); }, 'Deshacer');
  },
});
