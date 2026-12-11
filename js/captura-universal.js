/* exported CapturaUniversal */
// Captura universal (Ctrl+K, botón «Soltar» flotante y atajo de escritorio): una frase puede traer varias
// cosas a la vez. «Pagué 420 de gas con débito y recordar comprar filtros mañana 10am» → un gasto y un aviso.
// Aquí solo se interpreta (funciones puras, sin DOM ni red). Guardar lo hace js/app/features/captura-universal.js
// con las funciones que ya existen en cada módulo. Se prueba con node (tests/js/captura-universal.test.mjs).
const CapturaUniversal = (() => {
  const Parser = typeof CapturaParser !== 'undefined' ? CapturaParser : require('./captura-parser.js');

  // Verbos con los que suele empezar una cosa nueva: solo ahí se parte por « y ».
  // «comprar pan y leche» sigue siendo una sola cosa.
  const ARRANQUE = '(?:recordar|recuerdame|recordarme|acuerdate|no olvidar|no olvides|apunta|apuntar|anota|anotar|comprar|llamar|llamarle|escribir|escribirle|mandar|enviar|pagar|pague|gaste|compre|agendar|agenda|cita|reunion|junta|ir|hacer|revisar|preparar|tengo que|hay que|idea|tarea)';
  const RE_CORTE = new RegExp(`\\s*,?\\s+y\\s+(?=${ARRANQUE}\\b)`, 'g');
  // Ingresos («cobré 15000 sueldo», «me pagaron 2500») si Finanzas los entiende (interpretar devuelve ingreso: true)
  const VERBO_GASTO = /^(gast[eé]|pagu[eé]|compr[eé]|cobr[eé]|me pagaron|recib[ií])\s/i;
  // «… y 95 en café en efectivo» detrás de un gasto: otro gasto con el mismo verbo
  const RE_OTRO_IMPORTE = /\s*,?\s+y\s+(?=\$?\s?\d)/;

  // Cosas con hora que son una cita, no un aviso para hacer algo
  const RE_EVENTO = /\b(cita|reunion|junta|consulta|dentista|medico|doctor|doctora|clase|cena con|comida con|almuerzo|almorzar con|desayuno con|cafe con|entrevista|vuelo|boda|cumpleanos de|fiesta|partido|concierto|evento|llamada con|videollamada|zoom|meet|teams|terapia|sesion con|webinar|curso)\b/;
  // «de 16 a 17:30», «16:00-17:30»
  const RE_RANGO = /\b(?:de (\d{1,2})(?:[:.](\d{2}))? ?(?:a|-|–) ?|(\d{1,2})[:.](\d{2}) ?(?:-|–|a) ?)(\d{1,2})(?:[:.](\d{2}))?\b/;
  const RE_DURACION = /(?<!\ben )\b(?:(\d{1,2}) ?h(?:oras?|rs?)?(?: ?(\d{1,2}) ?m(?:in(?:utos)?)?)?|(\d{2,3}) ?min(?:utos)?)\b/;
  const RE_CUENTA = /\s*\b(?:con|en|por)\s+(d[eé]bito|cr[eé]dito|tarjeta(?: de (?:d[eé]bito|cr[eé]dito))?|efectivo|transferencia)\b/i;
  const RE_RECORDAR = /^(?:recordar(?:me)?|recu[eé]rdame|acu[eé]rdate de|no olvid(?:ar|es)|apunta(?:r)?|anota(?:r)?)\s+(?:que\s+|de\s+)?/i;

  const plano = s => Parser.plano(s);
  const mayuscula = s => (s ? s.charAt(0).toUpperCase() + s.slice(1) : s);

  /** Una frase → trozos, uno por cosa. Primero líneas y «;» (splitIdeas); luego « y » + verbo. */
  function separar(texto) {
    const out = [];
    for (const idea of Parser.splitIdeas(texto)) {
      // Los cortes se buscan en la versión sin acentos y se aplican al original (mismas posiciones)
      const p = plano(idea);
      const cortes = [];
      for (const m of p.matchAll(RE_CORTE)) cortes.push([m.index, m.index + m[0].length]);
      let desde = 0;
      const trozos = [];
      for (const [a, b] of cortes) { trozos.push(idea.slice(desde, a)); desde = b; }
      trozos.push(idea.slice(desde));
      for (const trozo of trozos.map(x => x.trim()).filter(x => x.length >= 2).flatMap(partirPorFechas)) {
        const verbo = VERBO_GASTO.exec(trozo);
        const otro = verbo ? RE_OTRO_IMPORTE.exec(trozo) : null;
        if (otro) {
          out.push(trozo.slice(0, otro.index).trim());
          out.push(`${verbo ? verbo[1] : ''} ${trozo.slice(otro.index + otro[0].length).trim()}`);
        } else {
          out.push(trozo);
        }
      }
    }
    return out;
  }

  // «… mañana 10am y dentista el lunes a las 10»: si a cada lado de « y » hay una fecha, son dos cosas
  function partirPorFechas(trozo) {
    const p = plano(trozo);
    for (const m of p.matchAll(/\s+y\s+/g)) {
      const izq = trozo.slice(0, m.index);
      const der = trozo.slice(m.index + m[0].length);
      if (izq.length >= 2 && der.length >= 2 && Parser.parseFecha(izq) && Parser.parseFecha(der)) return [izq.trim(), ...partirPorFechas(der.trim())];
    }
    return [trozo];
  }

  function minutosDe(texto) {
    const p = plano(texto);
    const r = RE_RANGO.exec(p);
    if (r) {
      let ini = +(r[1] || r[3]) * 60 + (+(r[2] || r[4]) || 0);
      let fin = +r[5] * 60 + (+r[6] || 0);
      if (fin <= ini && fin < 12 * 60) fin += 12 * 60;
      if (fin > ini) return { minutos: Math.min(fin - ini, 12 * 60), inicio: ini, parte: [r.index, r.index + r[0].length] };
    }
    const d = RE_DURACION.exec(p);
    if (d) {
      const m = d[3] ? +d[3] : (+d[1] * 60 + (+d[2] || 0));
      if (m > 0 && m <= 12 * 60) return { minutos: m, inicio: null, parte: [d.index, d.index + d[0].length] };
    }
    return null;
  }

  /** @param {string} texto @param {number[]} parte */
  const recortar = (texto, [a, b]) => (texto.slice(0, a) + ' ' + texto.slice(b)).replace(/\s+/g, ' ').trim();

  /**
   * Un trozo → tarjeta { tipo, texto, titulo, at?, minutos?, amount?, note?, cuenta?, proyecto? }
   * tipo: 'gasto' | 'evento' | 'aviso' | 'tarea' | 'pensamiento'
   * opts: { now, finanzas: bool, agenda: bool, interpretarGasto(texto), proyecto(nombre) → nombre|null }
   */
  function clasificar(trozo, opts = {}) {
    const now = opts.now || new Date();
    const texto = Parser.cleanDictation(trozo);
    const base = { texto, titulo: texto };

    // 1. Gasto con verbo («pagué 420 de gas con débito»), si Finanzas está encendido
    if (opts.finanzas && typeof opts.interpretarGasto === 'function' && VERBO_GASTO.test(texto)) {
      const cuentaM = RE_CUENTA.exec(texto);
      const sinCuenta = cuentaM ? recortar(texto, [cuentaM.index, cuentaM.index + cuentaM[0].length]) : texto;
      const gasto = opts.interpretarGasto(sinCuenta);
      if (gasto && gasto.amount) {
        const cuenta = cuentaM ? cuentaM[1].toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').replace(/^tarjeta de /, '') : null;
        return { ...base, tipo: 'gasto', amount: gasto.amount, note: gasto.note, diasAtras: gasto.diasAtras || 0, ingreso: gasto.ingreso === true, cuenta, titulo: gasto.note };
      }
    }

    // 2. «para <proyecto>: …» con un proyecto que existe → tarea en su Buzón
    const pm = texto.match(/^(?:para|en|proyecto)\s+([^:]{2,40}?)\s*:\s*(.+)$/i);
    const proyecto = pm && typeof opts.proyecto === 'function' ? opts.proyecto(pm[1].trim()) : null;
    const fecha = Parser.parseFecha(pm && proyecto ? pm[2] : texto, now);
    if (proyecto) {
      return { ...base, tipo: 'tarea', proyecto, titulo: mayuscula(Parser.quitarFecha(pm[2], now)), at: fecha ? fecha.at : null };
    }
    if (!fecha) return { ...base, tipo: 'pensamiento' };

    // 3. Con hora y pinta de cita («dentista el lunes a las 10», «reunión de 16:00 a 17:30») → evento
    const duracion = minutosDe(texto);
    if (opts.agenda && fecha.hora && (RE_EVENTO.test(plano(texto)) || (duracion && duracion.inicio !== null))) {
      let at = fecha.at;
      let titulo = texto;
      if (duracion) titulo = recortar(titulo, duracion.parte);
      if (duracion && duracion.inicio !== null) {
        const d = new Date(at);
        let h = Math.floor(duracion.inicio / 60);
        if (h >= 1 && h <= 7) h += 12;
        d.setHours(h, duracion.inicio % 60, 0, 0);
        at = d.getTime();
      }
      return { ...base, tipo: 'evento', at, minutos: duracion ? duracion.minutos : 60, titulo: mayuscula(Parser.quitarFecha(titulo, now)) || texto };
    }

    // 4. Con fecha → pensamiento con aviso
    const titulo = mayuscula(Parser.quitarFecha(texto, now).replace(RE_RECORDAR, '').trim()) || texto;
    return { ...base, tipo: 'aviso', at: fecha.at, titulo };
  }

  /** Toda la frase → lista de tarjetas en orden. */
  function interpretar(texto, opts = {}) {
    return separar(texto).map(t => clasificar(t, opts)).filter(t => t.titulo);
  }

  /** Tipos a los que se puede cambiar una tarjeta (botón «Cambiar»). */
  function tiposPosibles(tarjeta, opts = {}) {
    const tipos = ['pensamiento'];
    if (tarjeta.at) tipos.push('aviso');
    if (tarjeta.at && opts.agenda) tipos.push('evento');
    if (tarjeta.amount && opts.finanzas) tipos.push('gasto');
    if (tarjeta.proyecto) tipos.push('tarea');
    if (!tipos.includes(tarjeta.tipo)) tipos.push(tarjeta.tipo);
    return tipos;
  }

  return { separar, clasificar, interpretar, tiposPosibles, minutosDe };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CapturaUniversal;
