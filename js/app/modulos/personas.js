/* exported PersonasCore */
// Módulo Personas (Fase 23). Arriba la lógica sin DOM (PersonasCore); abajo la ficha de Repasar.
// Para no perder de vista a la gente importante: cada cuánto quieres hablar con alguien y su
// cumpleaños. Nunca una lista de «deudas»: como mucho, una sugerencia en «Ahora».
// Documento (colección «people»): { id, name, birthday: 'MM-DD' | '', everyDays: 0|7|14|30|90|180|365,
//   lastContactAt, snoozedUntil, phone, note, marks: { idNota: { text, at, deleted? } }, createdAt, updatedAt, deleted? }
const PersonasCore = (() => {
  const DIA = 24 * 60 * 60000;
  const CADA = [0, 7, 14, 30, 90, 180, 365];
  const NOMBRES_CADA = { 0: 'Sin recordatorio', 7: 'Cada semana', 14: 'Cada dos semanas', 30: 'Cada mes', 90: 'Cada tres meses', 180: 'Cada seis meses', 365: 'Una vez al año' };
  const AVISO_CUMPLE_DIAS = 7;
  const POSPONER_DIAS = 3;
  const HORA_AVISO_CUMPLE = 9;
  const PREFIJO_AVISO = 'persona:';
  const DIAS_MES = [31, 29, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];

  const nuevoId = () => 'pe' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function tiempo(value) {
    if (!value) return 0;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : 0;
  }

  // Acepta 'MM-DD' o 'AAAA-MM-DD' y devuelve 'MM-DD' o ''. El 29 de febrero vale; el 31 de abril, no.
  function limpiarCumple(value) {
    const m = /^(?:\d{4}-)?(\d{2})-(\d{2})$/.exec(String(value || '').trim());
    if (!m) return '';
    const mes = Number(m[1]);
    const dia = Number(m[2]);
    return mes >= 1 && mes <= 12 && dia >= 1 && dia <= DIAS_MES[mes - 1] ? `${m[1]}-${m[2]}` : '';
  }

  // Prefijo del país para WhatsApp cuando el número no lo trae (wa.me lo necesita). Sale del idioma
  // del navegador (es-MX → 52); sin región conocida, el número va tal cual.
  const PREFIJOS = { MX: '52', ES: '34', AR: '54', CO: '57', CL: '56', PE: '51', VE: '58', EC: '593', GT: '502', US: '1', UY: '598', PY: '595', BO: '591', CR: '506', DO: '1', PA: '507', HN: '504', SV: '503', NI: '505' };
  function prefijoPais(idioma) {
    const region = String(idioma || (typeof navigator !== 'undefined' && navigator.language) || '').split('-')[1];
    return PREFIJOS[String(region || '').toUpperCase()] || '';
  }

  // Teléfono para «Escribir»: solo dígitos, con «+» opcional delante. Vacío si no parece un número.
  function limpiarTelefono(value) {
    const s = String(value || '').trim();
    const digitos = s.replace(/\D/g, '');
    if (digitos.length < 7 || digitos.length > 15 || /[^\d\s()+.-]/.test(s)) return '';
    return (s.startsWith('+') ? '+' : '') + digitos;
  }

  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const name = String(datos.name || '').trim().slice(0, 80);
    if (!name) return null;
    const cada = Number(datos.everyDays);
    return {
      id: datos.id || nuevoId(), name, birthday: limpiarCumple(datos.birthday), everyDays: CADA.includes(cada) ? cada : 0,
      lastContactAt: datos.lastContactAt || null, snoozedUntil: datos.snoozedUntil || null, phone: limpiarTelefono(datos.phone),
      note: String(datos.note || '').trim().slice(0, 300), createdAt: ahoraIso, updatedAt: ahoraIso
    };
  }

  // Cambia los datos sin perder el último contacto ni las notas
  function editar(persona, datos = {}, ahoraIso = new Date().toISOString()) {
    const nueva = crear({ ...persona, ...datos }, ahoraIso);
    return nueva && { ...persona, ...nueva, createdAt: persona.createdAt };
  }

  // «¿Cuándo hablasteis por última vez?» al añadir: días atrás → fecha ISO (vacío o no válido = no se sabe)
  function contactoHace(dias, ahoraMs = Date.now()) {
    if (dias === '' || dias === null || dias === undefined) return null;
    const n = Number(dias);
    return Number.isFinite(n) && n >= 0 && n <= 3650 ? new Date(ahoraMs - n * DIA).toISOString() : null;
  }

  // Las notas van en `marks`, que ya se mezcla una a una entre dispositivos (modulos-core.js y store.py)
  const MAX_NOTAS = 60;
  const notas = persona => Object.entries((persona && persona.marks) || {}).filter(([, n]) => n && !n.deleted && n.text)
    .map(([id, n]) => ({ id, text: n.text, at: n.at })).sort((a, b) => tiempo(b.at) - tiempo(a.at));

  function anotar(persona, texto, ahoraIso = new Date().toISOString()) {
    const text = String(texto || '').trim().slice(0, 300);
    if (!text) return null;
    const marks = { ...(persona.marks || {}), [nuevoId()]: { text, at: ahoraIso } };
    // Al pasar del tope se suelta la más antigua
    notas({ marks }).slice(MAX_NOTAS).forEach(n => { marks[n.id] = { deleted: true, at: ahoraIso }; });
    return { ...persona, marks, updatedAt: ahoraIso };
  }

  const quitarNota = (persona, id, ahoraIso = new Date().toISOString()) => ({ ...persona, marks: { ...(persona.marks || {}), [id]: { deleted: true, at: ahoraIso } }, updatedAt: ahoraIso });

  // Días desde el último contacto (o desde que se añadió, si aún no hay ninguno)
  function diasSinContacto(persona, ahoraMs) {
    const desde = tiempo(persona.lastContactAt) || tiempo(persona.createdAt);
    return desde ? Math.max(0, Math.floor((ahoraMs - desde) / DIA)) : 0;
  }

  // «3 días», «2 semanas», «mes y medio», «5 meses», «más de un año»: sin contar al día lo que pesa
  // «Hablasteis hoy», «ayer», «hace 3 días» (antes salía «hace hoy»)
  const haceTexto = dias => (dias <= 0 ? 'hoy' : dias === 1 ? 'ayer' : `hace ${hace(dias)}`);

  function hace(dias) {
    if (dias <= 1) return dias === 1 ? 'un día' : 'hoy';
    if (dias < 14) return `${dias} días`;
    if (dias < 30) return `${Math.round(dias / 7)} semanas`;
    if (dias < 45) return 'un mes';
    if (dias < 60) return 'mes y medio';
    if (dias < 365) return `${Math.round(dias / 30)} meses`;
    return 'más de un año';
  }

  const pospuesta = (persona, ahoraMs) => tiempo(persona.snoozedUntil) > ahoraMs;
  const tocaContactar = (persona, ahoraMs) => persona.everyDays > 0 && !pospuesta(persona, ahoraMs) && diasSinContacto(persona, ahoraMs) >= persona.everyDays;

  // Días que faltan para el próximo cumpleaños (0 = hoy), o null si no se sabe.
  // El 29 de febrero, en años no bisiestos, se celebra el 28.
  function diasParaCumple(persona, ahoraMs) {
    if (!persona.birthday) return null;
    const [mes, dia] = persona.birthday.split('-').map(Number);
    const hoy = new Date(ahoraMs);
    hoy.setHours(0, 0, 0, 0);
    const fecha = anio => {
      const d = new Date(anio, mes - 1, dia);
      return d.getMonth() === mes - 1 ? d : new Date(anio, mes - 1, dia - 1);
    };
    let proximo = fecha(hoy.getFullYear());
    if (proximo.getTime() < hoy.getTime()) proximo = fecha(hoy.getFullYear() + 1);
    return Math.round((proximo.getTime() - hoy.getTime()) / DIA);
  }

  // Hablar con alguien también quita lo pospuesto
  function registrarContacto(persona, ahoraIso = new Date().toISOString()) {
    return { ...persona, lastContactAt: ahoraIso, snoozedUntil: null, updatedAt: ahoraIso };
  }

  function posponer(persona, dias = POSPONER_DIAS, ahoraMs = Date.now()) {
    return { ...persona, snoozedUntil: new Date(ahoraMs + dias * DIA).toISOString(), updatedAt: new Date(ahoraMs).toISOString() };
  }

  // Sugerencias, lo más cercano primero: cumpleaños de esta semana y gente con la que toca hablar.
  // «Ya le felicité» o «En unos días» quitan también el cumpleaños (antes se quedaba pegado en Ahora).
  function sugerencias(personas, ahoraMs) {
    const out = [];
    for (const p of personas || []) {
      if (!p || p.deleted) continue;
      const cumple = diasParaCumple(p, ahoraMs);
      // Ya felicitado (contacto dentro de la semana del cumpleaños) o pospuesto: no vuelve a salir
      const inicioVentana = new Date(ahoraMs).setHours(0, 0, 0, 0) + ((cumple ?? 0) - AVISO_CUMPLE_DIAS) * DIA;
      const felicitado = cumple !== null && tiempo(p.lastContactAt) >= inicioVentana;
      if (cumple !== null && cumple <= AVISO_CUMPLE_DIAS && (felicitado || pospuesta(p, ahoraMs))) continue;
      if (cumple !== null && cumple <= AVISO_CUMPLE_DIAS) {
        out.push({ id: p.id, tipo: 'cumple', orden: cumple, texto: cumple === 0 ? `Hoy es el cumpleaños de ${p.name}` : `Cumpleaños de ${p.name} ${cumple === 1 ? 'mañana' : `en ${cumple} días`}` });
      } else if (tocaContactar(p, ahoraMs)) {
        const dias = diasSinContacto(p, ahoraMs);
        const texto = p.lastContactAt ? `¿Le escribes a ${p.name}? La última vez fue hace ${hace(dias)}` : `¿Le escribes a ${p.name}? Aún no hay ninguna charla apuntada`;
        out.push({ id: p.id, tipo: 'contacto', orden: 10 + Math.max(0, 1000 - dias), dias, texto });
      }
    }
    return out.sort((a, b) => a.orden - b.orden);
  }

  // Fase 81: cumpleaños de los próximos `dias` días, el más cercano primero
  const cumpleanos = (personas, ahoraMs, dias = 60) => (personas || []).filter(p => p && !p.deleted)
    .map(p => ({ name: p.name, dias: diasParaCumple(p, ahoraMs) })).filter(c => c.dias !== null && c.dias <= dias).sort((a, b) => a.dias - b.dias);

  // Avisos push de cumpleaños (el servidor acepta hasta 31 días vista): el mismo día a las 9:00
  function avisos(personas, ahoraMs, dias = 30) {
    const out = [];
    for (const p of personas || []) {
      if (!p || p.deleted) continue;
      const faltan = diasParaCumple(p, ahoraMs);
      if (faltan === null || faltan > dias) continue;
      const d = new Date(ahoraMs);
      d.setHours(0, 0, 0, 0);
      d.setDate(d.getDate() + faltan);
      d.setHours(HORA_AVISO_CUMPLE, 0, 0, 0);
      if (d.getTime() <= ahoraMs) continue;
      out.push({ taskId: `${PREFIJO_AVISO}${p.id}:${p.birthday}`, title: `Hoy cumple ${p.name} 🎂`, body: 'Un mensaje corto basta.', sendAt: d.getTime() });
    }
    return out;
  }

  // Enlaces para escribir o llamar, solo si hay teléfono
  function enlaces(persona, idioma) {
    const tel = limpiarTelefono(persona && persona.phone);
    if (!tel) return null;
    // Sin «+» y con 10 dígitos o menos es un número local: se le pone el prefijo del país
    const pref = prefijoPais(idioma);
    const internacional = tel.startsWith('+') ? tel.slice(1) : (pref && tel.length <= 10 ? pref + tel.replace(/^0+/, '') : tel);
    return { llamar: `tel:${tel}`, whatsapp: `https://wa.me/${internacional}`, sms: `sms:${tel}` };
  }

  const normal = s => String(s || '').normalize('NFD').replace(/[̀-ͯ]/g, '').trim().toLowerCase();

  // Quién encaja con un nombre dicho a Nexus o escrito. Primero el nombre exacto; si no, las personas
  // con alguna palabra que empieza por lo dicho («lu» → Luis, «Ana» → Ana García), nunca a media
  // palabra («ana» no es Mariana). { persona, opciones }: persona solo si no hay duda.
  function resolver(personas, nombre) {
    const n = normal(nombre);
    const vivas = (personas || []).filter(p => p && !p.deleted);
    if (!n) return { persona: null, opciones: [] };
    const exactas = vivas.filter(p => normal(p.name) === n);
    if (exactas.length) return { persona: exactas.length === 1 ? exactas[0] : null, opciones: exactas };
    const palabras = n.split(/\s+/);
    const opciones = vivas.filter(p => {
      const suyas = normal(p.name).split(/\s+/);
      return palabras.every(w => suyas.some(s => s.startsWith(w)));
    });
    return { persona: opciones.length === 1 ? opciones[0] : null, opciones };
  }

  const buscar = (personas, nombre) => resolver(personas, nombre).persona;

  // Respuesta de Nexus cuando no hay una sola persona clara: pregunta en vez de adivinar
  function noEncontrada(personas, nombre) {
    const { opciones } = resolver(personas, nombre);
    if (opciones.length > 1) return `Hay varias personas que encajan con "${String(nombre || '').slice(0, 80)}": ${opciones.map(p => p.name).join(', ')}. ¿Cuál?`;
    const todas = (personas || []).filter(p => p && !p.deleted).map(p => p.name);
    return `No tengo a "${String(nombre || '').slice(0, 80)}" en Personas. Están: ${todas.join(', ') || 'nadie'}.`;
  }

  // ¿Hay ya alguien con ese nombre? (para no duplicar al añadir)
  const repetida = (personas, nombre, exceptoId = null) => (personas || []).find(p => p && !p.deleted && p.id !== exceptoId && normal(p.name) === normal(nombre)) || null;

  return {
    CADA, NOMBRES_CADA, AVISO_CUMPLE_DIAS, POSPONER_DIAS, PREFIJO_AVISO, crear, editar, contactoHace, notas, noEncontrada, anotar, quitarNota,
    limpiarCumple, limpiarTelefono, prefijoPais, diasSinContacto, hace, haceTexto, tocaContactar, diasParaCumple, registrarContacto, posponer,
    sugerencias, cumpleanos, avisos, enlaces, resolver, buscar, repetida
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = PersonasCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'personas', nombre: 'Personas', icono: '🫂', coleccion: 'people', render: 'renderViewPersonas',
  descripcion: 'Cumpleaños y cada cuánto quieres hablar con la gente que te importa.',
  candidatosAhora: (docs, ahoraMs) => PersonasCore.sugerencias(docs, ahoraMs).slice(0, 1).map(s => ({
    texto: s.texto, boton: s.tipo === 'cumple' ? 'Ya le felicité' : 'Ya hablamos', accion: ['registrarContactoPersona', s.id],
    secundaria: { boton: 'En unos días', accion: ['posponerPersona', s.id] }
  })),
  resumen: (docs, ahoraMs) => {
    const s = PersonasCore.sugerencias(docs, ahoraMs)[0];
    return s ? `${s.texto}.` : '';
  }
});

const MESES_PERSONAS = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  // Formulario de una persona: abajo para añadir (solo el nombre a la vista) o dentro de su tarjeta para editar.
  // Solo hay uno en pantalla a la vez, así que los id no se repiten.
  formularioPersona(p) {
    const campo = 'w-full px-3 py-2 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500';
    const [mes, dia] = p && p.birthday ? p.birthday.split('-') : ['', ''];
    const cada = p ? p.everyDays : 30;
    const opciones = html`
      <div class="grid grid-cols-2 gap-2">
        <label class="block text-xs theme-text-muted">Hablar
          <select id="persona-cada" class="mt-1 ${campo} px-2">
            ${PersonasCore.CADA.map(v => html`<option value="${v}" ${v === cada ? raw('selected') : ''}>${PersonasCore.NOMBRES_CADA[v]}</option>`)}
          </select>
        </label>
        ${p ? '' : html`<label class="block text-xs theme-text-muted">Última vez que hablasteis
          <select id="persona-ultima" class="mt-1 ${campo} px-2">
            ${[['', 'No lo sé'], ['0', 'Hoy'], ['7', 'Esta semana'], ['30', 'Hace un mes'], ['180', 'Hace mucho']].map(([v, t]) => html`<option value="${v}">${t}</option>`)}
          </select>
        </label>`}
      </div>
      <fieldset class="text-xs theme-text-muted">
        <legend>Cumpleaños (opcional)</legend>
        <div class="grid grid-cols-2 gap-2 mt-1">
          <select id="persona-cumple-dia" aria-label="Día del cumpleaños" class="${campo} px-2">
            <option value="">Día</option>
            ${Array.from({ length: 31 }, (_, i) => String(i + 1).padStart(2, '0')).map(d => html`<option value="${d}" ${d === dia ? raw('selected') : ''}>${Number(d)}</option>`)}
          </select>
          <select id="persona-cumple-mes" aria-label="Mes del cumpleaños" class="${campo} px-2">
            <option value="">Mes</option>
            ${MESES_PERSONAS.map((nombre, i) => { const m = String(i + 1).padStart(2, '0'); return html`<option value="${m}" ${m === mes ? raw('selected') : ''}>${nombre}</option>`; })}
          </select>
        </div>
      </fieldset>
      <input id="persona-tel" type="tel" inputmode="tel" maxlength="24" value="${p ? p.phone || '' : ''}" placeholder="Teléfono (opcional, para escribirle en un toque)" aria-label="Teléfono" class="${campo}" />
      <input id="persona-nota" type="text" maxlength="300" value="${p ? p.note : ''}" placeholder="Lo que conviene recordar: qué le gusta, nombres de sus hijos…" aria-label="Lo que conviene recordar" class="${campo}" />`;
    return html`
      <form data-on-submit="${accion('crearPersona', '$event')}" class="${p ? 'pt-2' : 'p-3.5 rounded-2xl theme-card-subtle border theme-border'} space-y-3">
        ${p ? '' : html`<p class="text-sm font-semibold">Añadir a alguien</p>`}
        <input id="persona-nombre" type="text" maxlength="80" required value="${p ? p.name : ''}" placeholder="Nombre" aria-label="Nombre" class="${campo}" />
        ${p ? opciones : html`<details><summary class="text-xs theme-text-muted cursor-pointer py-2">Más opciones: cada cuánto, cumpleaños, teléfono…</summary><div class="space-y-3 mt-2">${opciones}</div></details>`}
        <div class="flex gap-2">
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">${p ? 'Guardar cambios' : 'Añadir'}</button>
          ${p ? html`<button type="button" data-on-click="${accion('editarPersona', null)}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">Cancelar</button>
            <button type="button" data-on-click="${accion('borrarPersona', p.id)}" class="min-h-[44px] px-4 ml-auto rounded-xl text-sm theme-text-muted hover:text-rose-400">Quitar de la lista</button>` : ''}
        </div>
      </form>`;
  },

  renderViewPersonas(container) {
    const ahora = Date.now();
    const personas = this.modVivos('people').slice().sort((a, b) => a.name.localeCompare(b.name, 'es'));
    const editando = personas.find(p => p.id === this._personaEditando) || null;
    const avisos = new Map(PersonasCore.sugerencias(personas, ahora).map(s => [s.id, s]));
    const ordenadas = [...personas.filter(p => avisos.has(p.id)).sort((a, b) => avisos.get(a.id).orden - avisos.get(b.id).orden), ...personas.filter(p => !avisos.has(p.id))];
    const tarjeta = p => {
      const aviso = avisos.get(p.id);
      const dias = PersonasCore.diasSinContacto(p, ahora);
      const faltan = PersonasCore.diasParaCumple(p, ahora);
      const enlaces = PersonasCore.enlaces(p);
      const datos = [p.lastContactAt ? `Hablasteis ${PersonasCore.haceTexto(dias)}` : 'Sin charlas apuntadas', p.everyDays ? PersonasCore.NOMBRES_CADA[p.everyDays].toLowerCase() : ''].filter(Boolean).join(' · ');
      const cumple = p.birthday ? `🎂 ${Number(p.birthday.slice(3))} de ${MESES_PERSONAS[Number(p.birthday.slice(0, 2)) - 1]}${faltan !== null && faltan <= 30 ? (faltan === 0 ? ' · hoy' : ` · en ${faltan} ${faltan === 1 ? 'día' : 'días'}`) : ''}` : '';
      const notas = PersonasCore.notas(p);
      return html`
        <article class="p-3.5 rounded-2xl theme-card border ${aviso ? 'border-amber-500/40' : 'theme-border'} space-y-2">
          <div class="flex items-center gap-2">
            <div class="min-w-0 flex-1">
              <p class="font-semibold text-sm truncate">${p.name}</p>
              <p class="text-xs theme-text-muted">${datos}</p>
            </div>
            ${raw(this.botonFavorito ? this.botonFavorito('persona', p.id, 'w-11 h-11') : '')}
            <button type="button" data-on-click="${accion('editarPersona', editando === p ? null : p.id)}" class="w-11 h-11 shrink-0 rounded-xl theme-text-muted hover:brightness-125 text-sm" aria-label="${editando === p ? 'Cerrar edición' : `Editar a ${p.name}`}" aria-expanded="${editando === p ? 'true' : 'false'}" title="Editar">✏️</button>
          </div>
          ${cumple ? html`<span class="inline-block px-2 py-0.5 rounded-full text-xs ${faltan !== null && faltan <= PersonasCore.AVISO_CUMPLE_DIAS ? 'bg-amber-500/15 text-amber-300' : 'theme-card-subtle theme-text-muted'}">${cumple}</span>` : ''}
          ${aviso ? html`<p class="text-xs text-amber-300">${aviso.tipo === 'cumple' ? '🎂' : '💬'} ${aviso.texto}</p>` : ''}
          ${p.note ? html`<p class="text-xs theme-text-muted">📌 ${p.note}</p>` : ''}
          ${editando === p ? this.formularioPersona(p) : html`
            <div class="flex flex-wrap gap-2">
              <button type="button" data-on-click="${accion('registrarContactoPersona', p.id)}" class="min-h-[44px] px-3 rounded-xl text-xs font-bold ${aviso ? 'bg-emerald-600 hover:bg-emerald-500 text-white' : 'border theme-border theme-text-muted hover:brightness-125'}">${aviso && aviso.tipo === 'cumple' ? 'Ya le felicité' : 'Hablamos hoy'}</button>
              ${aviso ? html`<button type="button" data-on-click="${accion('posponerPersona', p.id)}" class="min-h-[44px] px-3 rounded-xl border theme-border text-xs theme-text-muted">En unos días</button>` : ''}
              ${enlaces ? html`<a href="${enlaces.whatsapp}" target="_blank" rel="noopener noreferrer" class="min-h-[44px] px-3 inline-flex items-center rounded-xl border theme-border text-xs">Escribir</a>
                <a href="${enlaces.llamar}" class="min-h-[44px] px-3 inline-flex items-center rounded-xl border theme-border text-xs">Llamar</a>
                <a href="${enlaces.sms}" class="min-h-[44px] px-3 inline-flex items-center rounded-xl border theme-border text-xs">SMS</a>` : ''}
            </div>
            <details>
              <summary class="text-xs theme-text-muted cursor-pointer py-2">Conversaciones (${notas.length})</summary>
              <form data-on-submit="${accion('anotarPersona', p.id, '$event')}" class="flex gap-2 mt-2">
                <input id="nota-${p.id}" type="text" maxlength="300" required placeholder="De qué hablasteis…" aria-label="Nueva nota sobre ${p.name}" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-transparent border theme-border text-xs outline-none focus:border-emerald-500" />
                <button type="submit" class="min-h-[44px] px-3 rounded-xl border theme-border text-xs font-semibold">Anotar</button>
              </form>
              <ul class="mt-2 space-y-1">${notas.map(n => html`
                <li class="flex items-center gap-2 text-xs"><span class="theme-text-muted shrink-0">${new Date(n.at).toLocaleDateString('es-ES', { day: 'numeric', month: 'short' })}</span><span class="min-w-0 flex-1">${n.text}</span>
                  <button type="button" data-on-click="${accion('quitarNotaPersona', p.id, n.id)}" class="w-11 h-11 shrink-0 theme-text-muted hover:text-rose-400" aria-label="Quitar nota">✕</button></li>`)}</ul>
            </details>`}
        </article>`;
    };
    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">🫂 Personas</h1>
          <p class="text-xs theme-text-muted mt-1">Para que la gente importante no dependa de tu memoria.</p>
        </div>
        ${ordenadas.length ? html`<div class="space-y-2.5">${ordenadas.map(tarjeta)}</div>`
          : html`<div class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted space-y-1">
              <p>Empieza por una o dos personas, por ejemplo tu madre cada semana o un amigo cada mes.</p>
              <p class="text-xs">También puedes decírselo a Nexus: «recuérdame hablar con Ana cada mes».</p>
            </div>`}
        ${editando ? '' : this.formularioPersona(null)}
      </div>`;
  },

  crearPersona(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const valor = id => String(/** @type {HTMLInputElement|null} */ (document.getElementById(id))?.value || '');
    const previa = this._personaEditando ? this.modVivos('people').find(p => p.id === this._personaEditando) : null;
    const dia = valor('persona-cumple-dia');
    const mes = valor('persona-cumple-mes');
    const birthday = dia && mes ? PersonasCore.limpiarCumple(`${mes}-${dia}`) : '';
    if (dia && mes && !birthday) { this.showToast('Esa fecha no existe. Revisa el día del cumpleaños.'); return; }
    // Antes se descartaba sin decir nada (y se perdía el cumpleaños guardado)
    if ((dia && !mes) || (!dia && mes)) { this.showToast('Falta el día o el mes del cumpleaños.'); return; }
    const tel = valor('persona-tel').trim();
    if (tel && !PersonasCore.limpiarTelefono(tel)) { this.showToast('Ese teléfono no parece un número. Escribe solo los dígitos (con + y el país si quieres).'); return; }
    const datos = { name: valor('persona-nombre'), everyDays: valor('persona-cada') || (previa ? previa.everyDays : 30), birthday, phone: valor('persona-tel'), note: valor('persona-nota') };
    if (!previa) datos.lastContactAt = PersonasCore.contactoHace(valor('persona-ultima'));
    const repetida = PersonasCore.repetida(this.modVivos('people'), datos.name, previa && previa.id);
    if (repetida) {
      this.showToast(`Ya tienes a ${repetida.name} en la lista.`, () => this.editarPersona(repetida.id), 'Ver');
      return;
    }
    const persona = previa ? PersonasCore.editar(previa, datos) : PersonasCore.crear(datos);
    if (!persona) return;
    this._personaEditando = null;
    this.modGuardar('people', persona);
    this.programarAvisosPersonas();
    this.render();
    this.showToast(previa ? `✓ Guardado: ${persona.name}` : `🫂 Añadido: ${persona.name}`);
  },

  // Abre la edición dentro de la tarjeta de la persona (null = cerrar)
  editarPersona(id) {
    this._personaEditando = id || null;
    this.render();
    if (id) document.getElementById('persona-nombre')?.focus();
  },

  anotarPersona(id, ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const persona = this.modVivos('people').find(p => p.id === id);
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById(`nota-${id}`));
    const nueva = persona && PersonasCore.anotar(persona, campo?.value);
    if (!nueva) return;
    this.modGuardar('people', nueva);
    this.render();
    this.showToast(`📝 Anotado sobre ${persona.name}`);
  },

  quitarNotaPersona(id, notaId) {
    const persona = this.modVivos('people').find(p => p.id === id);
    const nota = persona && PersonasCore.notas(persona).find(n => n.id === notaId);
    if (!nota) return;
    this.modGuardar('people', PersonasCore.quitarNota(persona, notaId));
    this.render();
    this.showToast('Nota quitada', () => {
      const actual = this.modVivos('people').find(p => p.id === id);
      if (!actual) return;
      const at = new Date().toISOString();
      this.modGuardar('people', { ...actual, marks: { ...actual.marks, [notaId]: { text: nota.text, at } } });
      this.render();
    }, 'Deshacer');
  },

  // Devuelve la persona tal como estaba (Deshacer de la ficha, de «Ahora» y de Nexus)
  restaurarPersona(persona) {
    this.modGuardar('people', { ...persona, deleted: false });
    this.programarAvisosPersonas();
    this.render();
  },

  registrarContactoPersona(id) {
    const persona = this.modVivos('people').find(p => p.id === id);
    if (!persona) return;
    this.modGuardar('people', PersonasCore.registrarContacto(persona));
    this.render();
    this.showToast(`💬 Apuntado: hablaste con ${persona.name}`, () => this.restaurarPersona(persona), 'Deshacer');
  },

  // «Más tarde»: la sugerencia vuelve en unos días, sin culpa
  posponerPersona(id) {
    const persona = this.modVivos('people').find(p => p.id === id);
    if (!persona) return;
    this.modGuardar('people', PersonasCore.posponer(persona));
    this.render();
    this.showToast(`Vale, te lo recuerdo en ${PersonasCore.POSPONER_DIAS} días.`, () => this.restaurarPersona(persona), 'Deshacer');
  },

  borrarPersona(id) {
    const persona = this.modVivos('people').find(p => p.id === id);
    if (!persona) return;
    if (this._personaEditando === id) this._personaEditando = null;
    this.modBorrar('people', id);
    this.programarAvisosPersonas();
    this.render();
    this.showToast(`Quitado: ${persona.name}`, () => this.restaurarPersona(persona), 'Deshacer');
  },

  // Como programarAvisosHabitos: deja en el servidor los avisos push de cumpleaños del próximo mes
  // (sustituye a los anteriores). Solo envía si algo cambió.
  async programarAvisosPersonas() {
    if (!this.backendAvailable) return;
    const activo = this.moduloActivo('personas');
    const reminders = activo ? PersonasCore.avisos(this.modVivos('people'), Date.now()) : [];
    const firma = JSON.stringify(reminders);
    // Apagado y sin haber programado nada aquí: no se tocan los avisos de otro dispositivo
    if (firma === this._avisosPersonas || (!activo && !this._avisosPersonas)) return;
    this._avisosPersonas = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: PersonasCore.PREFIJO_AVISO, reminders })
      });
      if (!res.ok) this._avisosPersonas = undefined;
    } catch (e) { this._avisosPersonas = undefined; }
  },
});
