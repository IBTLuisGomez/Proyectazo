/* exported FinanzasCore */
// Módulo Finanzas rápidas (Fase 24). Arriba la lógica sin DOM (FinanzasCore); abajo la ficha de Repasar.
// Apuntar un gasto en dos toques («café 65») desde la ficha o desde Soltar. Sin presupuestos ni
// números rojos: solo ver por dónde se va el dinero. En gastos altos, una pregunta suave.
// Documento (colección «expenses»):
//   { id, amount, note, category, impulse, askImpulse?, createdAt, updatedAt, deleted? }
// askImpulse: la pregunta «¿dopamina rápida o necesidad?» sigue en la fila hasta que se responde.
const FinanzasCore = (() => {
  const UMBRAL_ALTO = 500;
  const MAX_IMPORTE = 10000000;
  const NUMERO = '(\\d{1,8}(?:[.,]\\d{1,2})?)';
  const MONEDA = '(?:\\s*(?:pesos|euros?|eur|mxn|usd|d[oó]lares|€|\\$))?';
  // «gasté 200 en café», «pagué $1,200.50 de luz», «compré 80 pan»
  const CON_VERBO = new RegExp(`^(?:gast[eé]|pagu[eé]|compr[eé])\\s+\\$?\\s*${NUMERO}${MONEDA}\\s*(?:en|de|por|para)?\\s*(.*)$`, 'i');
  // «café 65», «uber $120»: de una a tres palabras y, al final, el importe
  const CORTO = new RegExp(`^([^\\d$€]{2,40}?)\\s+\\$?\\s*${NUMERO}${MONEDA}$`, 'i');
  // Palabras que, delante de un número, casi nunca son un gasto («llamar 5», «reunión 10»)
  const NO_GASTO = /\b(llamar|llamada|reuni[oó]n|cita|a las|minutos?|min|horas?|d[ií]as?|p[aá]gina|cap[ií]tulo|versi[oó]n|tel[eé]fono|n[uú]mero|piso|sala|talla)\b/i;
  // «ayer café 65», «gasté 200 en super ayer»
  const DIAS_ATRAS = { ayer: 1, antier: 2, anteayer: 2 };
  const DIA_AL_INICIO = /^(ayer|antier|anteayer)\s+/i;
  const DIA_AL_FINAL = /\s+(ayer|antier|anteayer)$/i;

  // Palabras completas (con plural): «pan» no es «pantalones», «agua» no es «aguacate», «bar» no es «barbería».
  const PALABRAS = {
    comida: 'caf[eé]|comida|cena|desayuno|almuerzo|super|supermercado|mercado|pan|panader[ií]a|restaurante|taco|pizza|bebida|cerveza|snack|antojo|tienda|oxxo',
    transporte: 'uber|didi|taxi|gasolina|gasolinera|metro|metrob[uú]s|bus|autob[uú]s|cami[oó]n|peaje|caseta|estacionamiento|parking|tren|vuelo|boleto',
    casa: 'renta|alquiler|luz|agua|gas|internet|tel[eé]fono|celular|limpieza|mueble|hipoteca|predial',
    salud: 'farmacia|medicina|medicamento|m[eé]dico|doctor|dentista|terapia|psic[oó]logo|gimnasio|gym|consulta',
    ocio: 'cine|juego|videojuego|netflix|spotify|libro|concierto|bar|fiesta|regalo|ropa|amazon|suscripci[oó]n'
  };
  const LETRA = 'a-z0-9áéíóúüñ';
  const CATEGORIAS = Object.entries(PALABRAS).map(([id, p]) => [id, new RegExp(`(?:^|[^${LETRA}])(?:${p})(?:s|es)?(?=$|[^${LETRA}])`, 'i')]);
  const ICONOS = { comida: '🍽️', transporte: '🚌', casa: '🏠', salud: '💊', ocio: '🎉', otros: '🧾' };
  const NOMBRES = { comida: 'Comida', transporte: 'Transporte', casa: 'Casa', salud: 'Salud', ocio: 'Ocio', otros: 'Otros' };
  const CATEGORIA_IDS = Object.keys(NOMBRES);

  // Moneda de la persona (Ajustes de la ficha). Por defecto, pesos mexicanos como hasta ahora.
  const MONEDAS = { MXN: 'es-MX', USD: 'en-US', EUR: 'es-ES', COP: 'es-CO', ARS: 'es-AR', CLP: 'es-CL', PEN: 'es-PE' };
  let moneda = 'MXN';
  let formato = null;
  function setMoneda(codigo) {
    const c = MONEDAS[codigo] ? codigo : 'MXN';
    if (c === moneda && formato) return moneda;
    moneda = c;
    formato = null;
    return moneda;
  }
  const getMoneda = () => moneda;

  const nuevoId = () => 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6);

  function tiempo(value) {
    if (!value) return 0;
    const t = new Date(value).getTime();
    return Number.isFinite(t) ? t : 0;
  }

  function numero(texto) {
    const n = Number(String(texto).replace(',', '.'));
    return Number.isFinite(n) && n > 0 && n < MAX_IMPORTE ? Math.round(n * 100) / 100 : null;
  }

  // Importe de un documento llegado de otro dispositivo: siempre número (o 0)
  const importe = g => {
    const n = Number(g && g.amount);
    return Number.isFinite(n) && n > 0 ? n : 0;
  };

  function categoria(nota) {
    const hit = CATEGORIAS.find(([, re]) => re.test(String(nota || '')));
    return hit ? hit[0] : 'otros';
  }

  // Texto libre → { amount, note, diasAtras? } o null si no parece un gasto.
  // estricto: solo la forma con verbo («gasté…»); es lo que se usa al capturar en Soltar por voz.
  function interpretar(texto, { estricto = false } = {}) {
    // «1,200.50» → «1200.50»: la coma de millares se quita antes de buscar el importe
    let t = String(texto || '').trim().replace(/\s+/g, ' ').replace(/(\d),(?=\d{3}(?:\D|$))/g, '$1');
    if (!t || t.length > 120) return null;
    let diasAtras = 0;
    const dia = DIA_AL_INICIO.exec(t) || DIA_AL_FINAL.exec(t);
    if (dia) {
      diasAtras = DIAS_ATRAS[dia[1].toLowerCase()];
      t = t.replace(dia[0], '').trim();
    }
    const con = datos => (datos && diasAtras ? { ...datos, diasAtras } : datos);
    let m = CON_VERBO.exec(t);
    if (m) {
      const amount = numero(m[1]);
      return amount ? con({ amount, note: (m[2] || '').trim().slice(0, 80) || 'Gasto' }) : null;
    }
    if (estricto) return null;
    m = CORTO.exec(t);
    if (!m) return null;
    const note = m[1].trim();
    if (note.split(' ').length > 3 || NO_GASTO.test(t)) return null;
    const amount = numero(m[2]);
    return amount ? con({ amount, note: note.slice(0, 80) }) : null;
  }

  // datos: { amount, note, category?, impulse?, diasAtras?, createdAt? }
  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const amount = numero(datos.amount);
    if (!amount) return null;
    const note = String(datos.note || '').trim().slice(0, 80) || 'Gasto';
    let createdAt = ahoraIso;
    if (datos.createdAt && tiempo(datos.createdAt)) createdAt = new Date(tiempo(datos.createdAt)).toISOString();
    else if (datos.diasAtras > 0) createdAt = new Date(tiempo(ahoraIso) - Math.min(31, datos.diasAtras) * 864e5).toISOString();
    const cat = CATEGORIA_IDS.includes(datos.category) ? datos.category : (note === 'Gasto' ? 'otros' : categoria(note));
    return { id: datos.id || nuevoId(), amount, note, category: cat, impulse: datos.impulse === true, createdAt, updatedAt: ahoraIso };
  }

  // Cambios desde el editor de la ficha. Devuelve el documento nuevo o null si el importe no vale.
  // dia: «AAAA-MM-DD» (hora local); se conserva la hora a la que se apuntó.
  function editar(gasto, cambios = {}) {
    if (!gasto) return null;
    const amount = cambios.amount === undefined ? gasto.amount : numero(cambios.amount);
    if (!amount) return null;
    const note = cambios.note === undefined ? gasto.note : (String(cambios.note).trim().slice(0, 80) || 'Gasto');
    const category = CATEGORIA_IDS.includes(cambios.category) ? cambios.category : gasto.category;
    let createdAt = gasto.createdAt;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(cambios.dia || ''));
    if (m) {
      const antes = new Date(tiempo(gasto.createdAt) || Date.now());
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), antes.getHours(), antes.getMinutes());
      if (Number.isFinite(d.getTime())) createdAt = d.toISOString();
    }
    return { ...gasto, amount, note, category, createdAt };
  }

  // «AAAA-MM-DD» en hora local (para el campo de fecha)
  function claveDia(value) {
    const d = new Date(tiempo(value) || Date.now());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const esAlto = (amount, umbral = UMBRAL_ALTO) => amount >= (Number(umbral) > 0 ? Number(umbral) : UMBRAL_ALTO);

  function inicioSemana(ms) {
    const d = new Date(ms);
    d.setHours(0, 0, 0, 0);
    d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
    return d.getTime();
  }

  function inicioMes(ms, desplazamiento = 0) {
    const d = new Date(ms);
    return new Date(d.getFullYear(), d.getMonth() + desplazamiento, 1).getTime();
  }

  const redondear = n => Math.round(n * 100) / 100;

  function repartir(cats, total) {
    return Object.entries(cats).map(([categoriaId, suma]) => ({ categoria: categoriaId, total: redondear(suma), pct: total ? Math.round((suma / total) * 100) : 0 })).sort((a, b) => b.total - a.total);
  }

  // Totales de la semana y del mes en curso, y el mes repartido por categoría (de mayor a menor).
  // mesAnteriorHastaHoy: el mes pasado hasta el mismo punto (el día 3 se compara con el 1-3 del mes pasado).
  function totales(gastos, ahoraMs) {
    const semanaDesde = inicioSemana(ahoraMs);
    const mesDesde = inicioMes(ahoraMs);
    const antesDesde = inicioMes(ahoraMs, -1);
    const antesHasta = Math.min(mesDesde, antesDesde + (ahoraMs - mesDesde));
    let semana = 0;
    let mes = 0;
    let mesAnterior = 0;
    let mesAnteriorHastaHoy = 0;
    let impulsos = 0;
    const cats = {};
    for (const g of gastos || []) {
      const amount = importe(g);
      if (!g || g.deleted || !amount) continue;
      const at = tiempo(g.createdAt);
      if (at > ahoraMs) continue;
      if (at >= semanaDesde) semana += amount;
      if (at >= antesDesde && at < mesDesde) {
        mesAnterior += amount;
        if (at <= antesHasta) mesAnteriorHastaHoy += amount;
      }
      if (at >= mesDesde) {
        mes += amount;
        const c = g.category || 'otros';
        cats[c] = (cats[c] || 0) + amount;
        if (g.impulse) impulsos += amount;
      }
    }
    // Fase 69: media por día de lo que va de mes
    const diaDelMes = new Date(ahoraMs).getDate();
    return {
      semana: redondear(semana), mes: redondear(mes), mediaDia: redondear(mes / diaDelMes),
      mesAnterior: redondear(mesAnterior), mesAnteriorHastaHoy: redondear(mesAnteriorHastaHoy),
      impulsos: redondear(impulsos), porCategoria: repartir(cats, mes)
    };
  }

  // Un mes completo (0 = el actual, -1 = el anterior…): sus gastos de más nuevo a más viejo, total y categorías
  function delMes(gastos, ahoraMs, desplazamiento = 0) {
    const desde = inicioMes(ahoraMs, desplazamiento);
    const hasta = inicioMes(ahoraMs, desplazamiento + 1);
    const lista = (gastos || []).filter(g => g && !g.deleted && importe(g) && tiempo(g.createdAt) >= desde && tiempo(g.createdAt) < hasta)
      .sort((a, b) => tiempo(b.createdAt) - tiempo(a.createdAt));
    const cats = {};
    let total = 0;
    for (const g of lista) {
      total += importe(g);
      cats[g.category || 'otros'] = (cats[g.category || 'otros'] || 0) + importe(g);
    }
    const nombre = new Date(desde).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    return { desde, hasta, nombre, gastos: lista, total: redondear(total), porCategoria: repartir(cats, total) };
  }

  const recientes = (gastos, n = 15) => (gastos || []).filter(g => g && !g.deleted).sort((a, b) => tiempo(b.createdAt) - tiempo(a.createdAt)).slice(0, n);

  // Fase 58: el mes en curso frente al anterior, solo como dato y a igualdad de días
  // («$300 más que el mes pasado a estas alturas»)
  function comparacion(t) {
    if (!t.mesAnterior) return '';
    const base = t.mesAnteriorHastaHoy === undefined ? t.mesAnterior : t.mesAnteriorHastaHoy;
    const dif = redondear(t.mes - base);
    const parcial = t.mesAnteriorHastaHoy !== undefined && t.mesAnteriorHastaHoy !== t.mesAnterior;
    const cola = parcial ? ` a estas alturas (cerró en ${dinero(t.mesAnterior)}).` : ` (${dinero(t.mesAnterior)}).`;
    if (Math.abs(dif) < 1) return `Igual que el mes pasado${cola}`;
    return `${dinero(Math.abs(dif))} ${dif > 0 ? 'más' : 'menos'} que el mes pasado${cola}`;
  }

  // Fase 80: los gastos más altos del mes en curso
  const mayores = (gastos, ahoraMs, n = 3) => (gastos || []).filter(g => g && !g.deleted && tiempo(g.createdAt) >= inicioMes(ahoraMs)).sort((a, b) => importe(b) - importe(a)).slice(0, n);

  function dinero(n) {
    if (!formato) {
      try {
        formato = new Intl.NumberFormat(MONEDAS[moneda], { style: 'currency', currency: moneda, minimumFractionDigits: 0, maximumFractionDigits: 2 });
      } catch (e) {
        formato = { format: v => '$' + v.toLocaleString('es-MX', { maximumFractionDigits: 2 }) };
      }
    }
    return formato.format(Number(n || 0));
  }

  return {
    UMBRAL_ALTO, ICONOS, NOMBRES, CATEGORIA_IDS, MONEDAS, interpretar, categoria, crear, editar, claveDia, esAlto,
    totales, delMes, comparacion, mayores, recientes, dinero, importe, setMoneda, getMoneda, inicioSemana, inicioMes
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FinanzasCore;
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'finanzas', nombre: 'Finanzas rápidas', icono: '💸', coleccion: 'expenses', render: 'renderViewFinanzas',
  descripcion: 'Apunta un gasto en dos toques («café 65») y mira por dónde se va el dinero.'
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  // Moneda elegida en Ajustes de la ficha; se aplica antes de pintar o de responder a Nexus
  finanzasPreparar() {
    FinanzasCore.setMoneda(this.state.settings?.moneda);
  },

  // ¿Puede Nexus (IA en la nube) ver importes y conceptos? Apagado por defecto: los gastos no salen del dispositivo.
  gastosVisiblesParaNexus() {
    return this.state.settings?.gastosNexus === true;
  },

  renderViewFinanzas(container) {
    this.finanzasPreparar();
    const ahora = Date.now();
    const gastos = this.modVivos('expenses');
    const t = FinanzasCore.totales(gastos, ahora);
    const desplazamiento = Math.min(0, Number(this._finMes) || 0);
    const mes = FinanzasCore.delMes(gastos, ahora, desplazamiento);
    const ajustes = this.state.settings || {};
    const dinero = FinanzasCore.dinero;
    const boton = 'min-w-[44px] min-h-[44px] shrink-0 rounded-xl text-xs';
    const comparacion = FinanzasCore.comparacion(t);

    const editor = g => html`
      <form data-on-submit="${accion('guardarEdicionGasto', g.id, '$event')}" class="p-3 rounded-xl theme-card border theme-border space-y-2">
        <div class="flex gap-2">
          <input id="gasto-ed-nota" type="text" maxlength="80" value="${g.note}" aria-label="Concepto" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
          <input id="gasto-ed-importe" type="text" inputmode="decimal" value="${String(g.amount)}" aria-label="Importe" class="w-28 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm font-mono outline-none focus:border-emerald-500" />
        </div>
        <div class="flex gap-2 flex-wrap">
          <select id="gasto-ed-cat" aria-label="Categoría" class="flex-1 min-w-[8rem] min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm">
            ${FinanzasCore.CATEGORIA_IDS.map(c => html`<option value="${c}" ${c === (g.category || 'otros') ? raw('selected') : ''}>${FinanzasCore.ICONOS[c]} ${FinanzasCore.NOMBRES[c]}</option>`)}
          </select>
          <input id="gasto-ed-dia" type="date" value="${FinanzasCore.claveDia(g.createdAt)}" aria-label="Día del gasto" class="min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm" />
        </div>
        <div class="flex gap-2 justify-end">
          <button type="button" data-on-click="${accion('cancelarEdicionGasto')}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">Cancelar</button>
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Guardar</button>
        </div>
      </form>`;

    const fila = g => this._gastoEditando === g.id ? editor(g) : html`
      <div class="p-2 rounded-xl theme-card-subtle border theme-border">
        <div class="flex items-center gap-1.5">
          <span class="text-base pl-1" aria-hidden="true">${FinanzasCore.ICONOS[g.category] || FinanzasCore.ICONOS.otros}</span>
          <button type="button" data-on-click="${accion('editarGasto', g.id)}" class="min-w-0 flex-1 min-h-[44px] text-left px-1" aria-label="Editar ${g.note}" title="Tocar para editar">
            <span class="block text-sm font-semibold truncate">${g.note}</span>
            <span class="block text-[11px] theme-text-muted">${new Date(g.createdAt).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}${g.impulse ? ' · ⚡ impulso' : ''}</span>
          </button>
          <span class="font-mono text-sm shrink-0">${dinero(g.amount)}</span>
          <button type="button" data-on-click="${accion('marcarImpulso', g.id, !g.impulse)}" aria-pressed="${String(!!g.impulse)}" class="${boton} ${g.impulse ? 'bg-amber-500/15 text-amber-300' : 'theme-text-muted'}" title="${g.impulse ? 'Fue necesidad' : 'Fue un impulso'}" aria-label="Marcar como impulso: ${g.note}">⚡</button>
          <button type="button" data-on-click="${accion('borrarGasto', g.id)}" class="${boton} theme-text-muted hover:text-rose-400" aria-label="Quitar ${g.note}" title="Quitar">✕</button>
        </div>
        ${g.askImpulse && !g.impulse ? html`
          <div class="flex items-center gap-2 flex-wrap mt-1 pl-8 text-xs">
            <span class="theme-text-muted">¿Dopamina rápida o necesidad?</span>
            <button type="button" data-on-click="${accion('responderImpulso', g.id, true)}" class="min-h-[44px] px-3 rounded-xl border theme-border">⚡ Impulso</button>
            <button type="button" data-on-click="${accion('responderImpulso', g.id, false)}" class="min-h-[44px] px-3 rounded-xl border theme-border">Necesidad</button>
          </div>` : ''}
      </div>`;

    const barras = cats => cats.length ? html`
      <div class="p-3.5 rounded-2xl theme-card border theme-border space-y-2">
        ${cats.map(c => html`
          <div>
            <div class="flex justify-between text-xs"><span>${FinanzasCore.ICONOS[c.categoria] || '🧾'} ${FinanzasCore.NOMBRES[c.categoria] || c.categoria}</span><span class="font-mono theme-text-muted">${dinero(c.total)} · ${c.pct}%</span></div>
            <div class="h-1.5 mt-1 rounded-full bg-slate-500/15 overflow-hidden"><span class="block h-full bg-cyan-500" style="width:${c.pct}%"></span></div>
          </div>`)}
      </div>` : '';

    const masDelMes = [
      t.impulsos ? `⚡ ${dinero(t.impulsos)} en impulsos` : '',
      comparacion
    ].filter(Boolean);

    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">💸 Finanzas rápidas</h1>
          <p class="text-xs theme-text-muted mt-1">Sin presupuestos ni culpa: solo ver por dónde se va.</p>
        </div>
        <form data-on-submit="${accion('apuntarGastoRapido', '$event')}" class="flex gap-2">
          <input id="gasto-texto" type="text" maxlength="120" required placeholder="café 65 · ayer uber 120" aria-label="Gasto: concepto e importe" class="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Apuntar</button>
        </form>
        <div class="grid grid-cols-2 gap-2.5">
          <div class="p-3.5 rounded-2xl theme-card border theme-border"><p class="text-[11px] font-mono uppercase tracking-wider theme-text-muted">Esta semana</p><p class="text-xl font-display font-bold mt-0.5">${dinero(t.semana)}</p></div>
          <div class="p-3.5 rounded-2xl theme-card border theme-border">
            <p class="text-[11px] font-mono uppercase tracking-wider theme-text-muted">Este mes</p>
            <p class="text-xl font-display font-bold mt-0.5">${dinero(t.mes)}</p>
            ${t.mes ? html`<p class="text-xs theme-text-muted">${dinero(t.mediaDia)} al día</p>` : ''}
            ${masDelMes.length ? html`<details class="text-xs theme-text-muted mt-1"><summary class="cursor-pointer min-h-[32px] flex items-center">Más</summary>${masDelMes.map(l => html`<p class="mt-0.5">${l}</p>`)}</details>` : ''}
          </div>
        </div>
        ${gastos.length ? html`
          <div class="flex items-center justify-between gap-2">
            <button type="button" data-on-click="${accion('cambiarMesFinanzas', -1)}" class="${boton} border theme-border" aria-label="Mes anterior">‹</button>
            <p class="text-sm font-semibold capitalize">${mes.nombre}${desplazamiento < 0 ? html` · <span class="font-mono">${dinero(mes.total)}</span>` : ''}</p>
            <button type="button" data-on-click="${accion('cambiarMesFinanzas', 1)}" class="${boton} border theme-border ${desplazamiento < 0 ? '' : 'opacity-30'}" ${desplazamiento < 0 ? '' : raw('disabled')} aria-label="Mes siguiente">›</button>
          </div>
          ${barras(mes.porCategoria)}
          ${mes.gastos.length ? html`<div class="space-y-1.5">${mes.gastos.map(fila)}</div>`
            : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Nada apuntado en ${mes.nombre}.</p>`}`
          : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Escribe el concepto y el importe: «café 65», «gasté 200 en super», «ayer uber 120». También vale desde Soltar con «gasté…».</p>`}
        <details class="p-3.5 rounded-2xl theme-card-subtle border theme-border text-sm">
          <summary class="cursor-pointer font-semibold min-h-[32px] flex items-center">⚙️ Ajustes de Finanzas</summary>
          <div class="space-y-3 mt-3">
            <label class="flex items-center justify-between gap-3">
              <span>Moneda</span>
              <select data-on-change="${accion('setAjusteFinanzas', 'moneda', '$value')}" aria-label="Moneda" class="min-h-[44px] px-2 rounded-xl bg-transparent border theme-border">
                ${Object.keys(FinanzasCore.MONEDAS).map(c => html`<option value="${c}" ${c === FinanzasCore.getMoneda() ? raw('selected') : ''}>${c}</option>`)}
              </select>
            </label>
            <label class="flex items-center justify-between gap-3">
              <span>Preguntar «¿impulso o necesidad?» desde</span>
              <input type="number" min="1" step="1" inputmode="numeric" value="${String(Number(ajustes.gastoAlto) > 0 ? Number(ajustes.gastoAlto) : FinanzasCore.UMBRAL_ALTO)}" data-on-change="${accion('setAjusteFinanzas', 'gastoAlto', '$value')}" aria-label="Importe a partir del cual preguntar" class="w-28 min-h-[44px] px-2 rounded-xl bg-transparent border theme-border font-mono" />
            </label>
            <label class="flex items-start justify-between gap-3">
              <span>Nexus puede ver mis gastos<span class="block text-[11px] theme-text-muted">Con la IA en la nube, importes y conceptos se envían al proveedor para responder «¿cuánto llevo gastado?». Apagado, Nexus solo puede apuntar.</span></span>
              <input type="checkbox" ${this.gastosVisiblesParaNexus() ? raw('checked') : ''} data-on-change="${accion('setAjusteFinanzas', 'gastosNexus', '$checked')}" aria-label="Nexus puede ver mis gastos" class="w-5 h-5 mt-1 shrink-0 accent-emerald-500" />
            </label>
          </div>
        </details>
      </div>`;
  },

  setAjusteFinanzas(clave, valor) {
    if (!this.state.settings) this.state.settings = {};
    if (clave === 'moneda') this.state.settings.moneda = FinanzasCore.setMoneda(valor);
    else if (clave === 'gastoAlto') {
      const n = Math.round(Number(valor));
      if (Number.isFinite(n) && n > 0) this.state.settings.gastoAlto = n;
      else delete this.state.settings.gastoAlto;
    } else if (clave === 'gastosNexus') this.state.settings.gastosNexus = valor === true;
    else return;
    this.saveState();
    this.render();
  },

  cambiarMesFinanzas(paso) {
    this._finMes = Math.min(0, (Number(this._finMes) || 0) + (paso > 0 ? 1 : -1));
    this._gastoEditando = null;
    this.render();
  },

  // Guarda el gasto y, si es alto, hace la pregunta suave. Siempre se puede deshacer.
  // Devuelve el documento (o null).
  apuntarGasto(datos, opciones = {}) {
    this.finanzasPreparar();
    const nuevo = FinanzasCore.crear(datos);
    if (!nuevo) return null;
    const alto = FinanzasCore.esAlto(nuevo.amount, this.state.settings?.gastoAlto);
    const gasto = alto ? { ...nuevo, askImpulse: true } : nuevo;
    this.modGuardar('expenses', gasto);
    if (String(this.currentView || '').startsWith('mod-')) this.render();
    if (opciones.silent) return gasto;
    const cuando = datos.diasAtras === 1 ? ' (ayer)' : datos.diasAtras > 1 ? ` (hace ${datos.diasAtras} días)` : '';
    const texto = `💸 ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}${cuando}`;
    // La pregunta de impulso se queda en la fila hasta responderla; el toast deja deshacer un error («café 6500»)
    this.showToast(alto ? `${texto}. ¿Dopamina rápida o necesidad? Puedes responder en la ficha.` : texto, () => this.borrarGasto(gasto.id, true), 'Deshacer');
    return gasto;
  },

  apuntarGastoRapido(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    const datos = FinanzasCore.interpretar(campo?.value || '');
    if (!datos) {
      this.showToast('No veo el importe. Prueba «café 65» o «gasté 200 en super».');
      return;
    }
    this._finMes = 0;
    this.apuntarGasto(datos);
    document.getElementById('gasto-texto')?.focus();
  },

  // Desde Soltar: «gasté 200 en café» va a Finanzas si el módulo está encendido.
  // Devuelve true si se lo quedó (y entonces no se guarda como pensamiento).
  capturarGasto(texto, opts = {}) {
    if (!this.moduloActivo('finanzas') || opts.category || opts.dueAt) return false;
    const datos = FinanzasCore.interpretar(texto, { estricto: true });
    if (!datos) return false;
    const gasto = this.apuntarGasto(datos, { silent: true });
    if (!gasto) return false;
    if (!opts.silent) {
      this.showToast(`💸 Gasto apuntado: ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}`, () => {
        this.borrarGasto(gasto.id, true);
        this.captureThought(texto, { ...opts, noModulos: true, skipSplit: true });
      }, 'Era un pensamiento');
    }
    return true;
  },

  editarGasto(id) {
    this._gastoEditando = id;
    this.render();
    setTimeout(() => document.getElementById('gasto-ed-importe')?.focus(), 30);
  },

  cancelarEdicionGasto() {
    this._gastoEditando = null;
    this.render();
  },

  guardarEdicionGasto(id, ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const gasto = this.modVivos('expenses').find(g => g.id === id);
    if (!gasto) { this.cancelarEdicionGasto(); return; }
    const valor = campo => /** @type {HTMLInputElement|null} */ (document.getElementById(campo))?.value;
    const importe = String(valor('gasto-ed-importe') ?? '').replace(/[^\d.,]/g, '').replace(/,(?=\d{3}(?:\D|$))/g, '');
    const editado = FinanzasCore.editar(gasto, { note: valor('gasto-ed-nota'), amount: importe, category: valor('gasto-ed-cat'), dia: valor('gasto-ed-dia') });
    if (!editado) {
      this.showToast('Ese importe no vale. Escribe solo el número, p. ej. 65 o 1200.50.');
      return;
    }
    this.modGuardar('expenses', editado);
    this._gastoEditando = null;
    this.render();
    this.showToast(`Gasto actualizado: ${FinanzasCore.dinero(editado.amount)} · ${editado.note}`, () => { this.modGuardar('expenses', gasto); this.render(); }, 'Deshacer');
  },

  marcarImpulso(id, impulso = true) {
    const gasto = this.modVivos('expenses').find(g => g.id === id);
    if (!gasto) return;
    this.modGuardar('expenses', { ...gasto, impulse: !!impulso, askImpulse: false });
    this.render();
  },

  responderImpulso(id, impulso) {
    this.marcarImpulso(id, impulso === true);
  },

  borrarGasto(id, silencioso = false) {
    const gasto = this.modVivos('expenses').find(g => g.id === id);
    if (!gasto) return;
    this.modBorrar('expenses', id);
    if (this._gastoEditando === id) this._gastoEditando = null;
    this.render();
    if (silencioso === true) return;
    this.showToast(`Gasto quitado: ${gasto.note}`, () => { this.modGuardar('expenses', { ...gasto, deleted: false }); this.render(); }, 'Deshacer');
  },
});
