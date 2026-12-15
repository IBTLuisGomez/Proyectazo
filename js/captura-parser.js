// Pre-procesado y clasificación local de lo que se suelta en la app. Funciones puras, sin DOM ni red:
// las usa js/app/features/captura.js y se prueban con node (tests/js/captura-parser.test.mjs).
const CapturaParser = (() => {
  const reglasPorDefecto = () => (typeof CLASIFICADOR_REGLAS !== 'undefined' ? CLASIFICADOR_REGLAS : require('./clasificador-reglas.js'));

  // Minúsculas, sin acentos y solo letras/números separados por un espacio
  function normalize(text) {
    return String(text || '')
      .toLowerCase()
      .normalize('NFD').replace(/[̀-ͯ]/g, '')
      .replace(/[^a-z0-9$]+/g, ' ')
      .trim();
  }

  function matchesKeyword(padded, keyword) {
    const kw = normalize(keyword.replace(/\*$/, ''));
    if (!kw) return false;
    return keyword.endsWith('*') ? padded.includes(' ' + kw) : padded.includes(' ' + kw + ' ');
  }

  const STOPWORDS = new Set('para pero porque como cuando donde esta este esto estos esas eso tengo tiene hacer algo todo todos muy mas menos sobre entre desde hasta luego antes despues ahora hoy manana'.split(' '));

  function tokens(text) {
    return normalize(text).split(' ').filter(t => t.length >= 4 && !STOPWORDS.has(t) && !/^\d+$/.test(t));
  }

  /**
   * Clasifica por reglas + memoria personal (correcciones previas del usuario).
   * Devuelve { category, matched, score, confidence, reasons, cognitiveWeight, thoughtType }.
   */
  function classifyLocal(text, { rules = reglasPorDefecto(), memory = null } = {}) {
    const padded = ' ' + normalize(text) + ' ';
    const scores = rules.categories.map((cat, order) => {
      const reasons = cat.keywords.filter(k => matchesKeyword(padded, k)).map(k => k.replace(/\*$/, ''));
      let score = reasons.length;
      if (memory) {
        for (const tok of new Set(tokens(text))) {
          const learned = memory[tok] && memory[tok][cat.category];
          if (learned) {
            score += Math.min(learned, 3);
            reasons.push(tok);
          }
        }
      }
      return { cat, order, score, reasons };
    });
    scores.sort((a, b) => b.score - a.score || a.order - b.order);
    const best = scores[0];
    if (!best || best.score <= 0) {
      return { category: 'humo_general', matched: false, score: 0, confidence: 0, reasons: [], cognitiveWeight: 'libre', thoughtType: null };
    }
    const runnerUp = scores[1] ? scores[1].score : 0;
    // Confianza: más pistas y más distancia con la segunda opción → más seguro
    const confidence = Math.min(1, 0.45 + 0.2 * best.score - 0.15 * runnerUp);
    return {
      category: best.cat.category,
      matched: true,
      score: best.score,
      confidence: Math.max(0.3, Number(confidence.toFixed(2))),
      reasons: [...new Set(best.reasons)].slice(0, 3),
      cognitiveWeight: best.cat.cognitiveWeight,
      thoughtType: best.cat.thoughtType
    };
  }

  /** Aprende de una corrección manual: las palabras del texto apuntan a la categoría elegida. */
  function learn(memory, text, category) {
    const mem = memory || {};
    if (!category || category === 'humo_general') return mem;
    for (const tok of new Set(tokens(text))) {
      mem[tok] = mem[tok] || {};
      mem[tok][category] = (mem[tok][category] || 0) + 1;
    }
    // Acotar el tamaño: quedarse con las ~400 palabras más usadas
    const keys = Object.keys(mem);
    if (keys.length > 400) {
      keys.sort((a, b) => sumValues(mem[a]) - sumValues(mem[b]));
      for (const k of keys.slice(0, keys.length - 400)) delete mem[k];
    }
    return mem;
  }

  function sumValues(o) {
    return Object.values(o || {}).reduce((s, v) => s + v, 0);
  }

  /** Quita muletillas del dictado, espacios dobles y pone mayúscula inicial. */
  function cleanDictation(text) {
    let t = String(text || '').replace(/\s+/g, ' ').trim();
    // Muletillas encadenadas al inicio ("eh este ...")
    let prev;
    do {
      prev = t;
      t = t.replace(/^(eh+|em+|este|bueno|o sea|pues|mmm+)[,.]?\s+/i, '');
    } while (t !== prev);
    t = t.replace(/\s+(eh+|em+|o sea|este)\s+(?=\S)/gi, ' ');
    t = t.replace(/\s+([,.;:!?])/g, '$1').trim();
    if (t) t = t.charAt(0).toUpperCase() + t.slice(1);
    return t;
  }

  /**
   * Separa varias ideas: una por línea o viñeta, o unidas por "; ", "y además", "también tengo que".
   * Nunca parte por " y " a secas (cambiaría el sentido de muchas frases).
   */
  function splitIdeas(text) {
    const raw = String(text || '').replace(/\r\n?/g, '\n');
    let parts = raw.split(/\n+/);
    if (parts.length === 1) parts = raw.split(/\s*;\s+|\s*,?\s+y\s+adem[aá]s\s*,?\s+|\s*,?\s+tambi[eé]n\s+tengo\s+que\s+/i);
    return parts
      .map(p => p.replace(/^\s*(?:[-*•·]|\d+[.)])\s+/, '').trim())
      .filter(p => p.length >= 2);
  }

  /**
   * Volcado: separa más que splitIdeas (también por frases), porque la persona revisa el resultado
   * antes de guardar. No corta tras abreviaturas («Dr. López») ni iniciales.
   */
  function separarVolcado(text) {
    const conCortes = String(text || '').replace(/([\wáéíóúüñÁÉÍÓÚÜÑ)]+)([.!?]+)[ \t]+(?=[A-ZÁÉÍÓÚÑ¿¡])/g,
      (todo, palabra, signo) => (signo === '.' && /^(dr|dra|sr|sra|srta|lic|ing|prof|av|col|tel|núm|num|art|pág|[a-zñ])$/i.test(palabra) ? todo : `${palabra}${signo}\n`));
    const vistas = new Set();
    return conCortes.split(/\r?\n/).flatMap(linea => splitIdeas(linea)).map(i => i.replace(/\.+$/, '').trim()).filter(i => {
      const clave = normalize(i) || i;
      if (i.length < 2 || vistas.has(clave)) return false;
      vistas.add(clave);
      return true;
    });
  }

  /** @type {Array<[RegExp, string]>} */

  const COMMANDS = [
    [/^(urgente|fuego)\s*[:,\-–]\s*/i, 'humo_rojo'],
    [/^(idea)\s*[:,\-–]\s*/i, 'humo_dorado'],
    [/^(tarea|pendiente)\s*[:,\-–]\s*/i, 'humo_tarea'],
    [/^(soltar|desahogo)\s*[:,\-–]\s*/i, 'humo_blanco'],
    [/^(h[aá]bito|salud)\s*[:,\-–]\s*/i, 'humo_verde'],
    [/^(compra|dinero|gasto)\s*[:,\-–]\s*/i, 'humo_naranja'],
    [/^(persona|contacto)\s*[:,\-–]\s*/i, 'humo_purpura'],
    [/^(foco|deep work)\s*[:,\-–]\s*/i, 'humo_azul'],
    [/^(alg[uú]n d[ií]a|someday)\s*[:,\-–]\s*/i, 'humo_ceniza']
  ];

  // Minúsculas y sin acentos, carácter a carácter: mismas posiciones que el original, así lo que se
  // encuentra aquí se puede recortar del texto de la persona (quitarFecha).
  function plano(text) {
    return String(text || '').split('').map(c => {
      const r = c.normalize('NFD')[0].toLowerCase();
      return r.length === 1 ? r : c;
    }).join('');
  }

  const SEMANA = ['domingo', 'lunes', 'martes', 'miercoles', 'jueves', 'viernes', 'sabado'];
  const MESES = ['enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio', 'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre'];
  const RE_EN = /\ben (\d{1,3}) ?(minutos|minuto|min|horas|hora|h)\b/;
  // «mañana» es «tomorrow» salvo en «por/de/en la mañana»
  const RE_DIA = /(?<!\bla )\b(pasado manana|manana|hoy)\b/;
  const RE_SEMANA = /\b(?:(?:el|este|el proximo|proximo) )?(lunes|martes|miercoles|jueves|viernes|sabado|domingo)(?: que viene)?\b/;
  const RE_DIA_MES = new RegExp(`\\bel (?:dia )?(\\d{1,2})(?: de (${MESES.join('|')}))?\\b(?![:.]\\d)`);
  const AMPM = '(a\\.? ?m\\.?|p\\.? ?m\\.?|am|pm)';
  const RE_A_LAS = new RegExp(`\\b(?:a las|a la|sobre las|para las|tipo) (\\d{1,2})(?:[:.](\\d{2}))?(?: y (media|cuarto))?(?: ?${AMPM})?(?: ?(?:hrs|hr|h|horas)\\b)?`);
  const RE_AMPM = new RegExp(`\\b(\\d{1,2})(?:[:.](\\d{2}))? ?${AMPM}(?![a-z])`);
  const RE_HHMM = /\b(\d{1,2}):(\d{2})\b/;
  const RE_PERIODO = /\b(?:de|por|en) la (manana|tarde|noche)\b|\b(?:al |a )?(mediodia)\b/;

  /**
   * Fecha y hora en lenguaje natural (es). Devuelve { at, partes: [[inicio, fin], …], hora } o null.
   * - «a las 5» sin am/pm ni «de la mañana» → 17:00 (de 1 a 7 casi siempre es por la tarde).
   * - «de la tarde/noche», «10am», «16:30», «y media».
   * - Días: hoy, mañana, pasado mañana, lunes…domingo («el viernes» = el próximo), «el 15 (de enero)».
   * - «por la mañana» sin «mañana» delante es hoy, no mañana.
   * - Sin día y con la hora ya pasada → mañana.
   */
  function parseFecha(text, now = new Date()) {
    const t = plano(text);
    /** @type {Array<[number, number]>} */
    const partes = [];
    const tomar = m => { if (m) partes.push([m.index, m.index + m[0].length]); return m; };

    const en = tomar(t.match(RE_EN));
    if (en) {
      const n = parseInt(en[1], 10);
      return { at: now.getTime() + n * (en[2].startsWith('h') ? 3600000 : 60000), partes, hora: true };
    }

    const d = new Date(now);
    let dia = false;
    let hoyEsEseDia = false;
    const mDia = tomar(t.match(RE_DIA));
    const mSemana = !mDia ? tomar(t.match(RE_SEMANA)) : null;
    const mMes = !mDia && !mSemana ? t.match(RE_DIA_MES) : null;
    if (mDia) {
      dia = true;
      d.setDate(d.getDate() + (mDia[1] === 'manana' ? 1 : mDia[1] === 'pasado manana' ? 2 : 0));
    } else if (mSemana) {
      dia = true;
      const objetivo = SEMANA.indexOf(mSemana[1]);
      // Hoy es ese día: vale hoy si la hora aún no pasó; si no, el de la semana que viene (más abajo)
      hoyEsEseDia = objetivo === d.getDay();
      d.setDate(d.getDate() + ((objetivo - d.getDay() + 7) % 7));
    } else if (mMes && +mMes[1] >= 1 && +mMes[1] <= 31) {
      tomar(mMes);
      dia = true;
      const mes = mMes[2] ? MESES.indexOf(mMes[2]) : d.getMonth();
      d.setDate(1);
      d.setMonth(mes);
      d.setDate(+mMes[1]);
      if (d.getTime() < new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime()) {
        if (mMes[2]) d.setFullYear(d.getFullYear() + 1);
        else { d.setDate(1); d.setMonth(d.getMonth() + 1); d.setDate(+mMes[1]); }
      }
    }

    const mHora = tomar(t.match(RE_A_LAS)) || tomar(t.match(RE_AMPM)) || tomar(t.match(RE_HHMM));
    const mPeriodo = tomar(t.match(RE_PERIODO));
    const periodo = mPeriodo ? (mPeriodo[1] || mPeriodo[2]) : null;
    /** @type {number} */
    let h = 9;
    let min = 0;
    if (mHora) {
      h = parseInt(mHora[1], 10);
      min = mHora[2] ? parseInt(mHora[2], 10) : 0;
      const resto = mHora.slice(3).filter(Boolean);
      if (resto.includes('media')) min = 30;
      if (resto.includes('cuarto')) min = 15;
      const ampm = resto.find(x => x !== 'media' && x !== 'cuarto');
      if (h > 23 || min > 59) return null;
      if (ampm) {
        const pm = ampm.startsWith('p');
        if (pm && h < 12) h += 12;
        if (!pm && h === 12) h = 0;
      } else if (periodo === 'tarde' || periodo === 'noche') {
        if (h < 12) h += 12;
        if (h === 24) h = 0;
      } else if (!periodo && h >= 1 && h <= 7) {
        h += 12;
      }
    } else if (periodo) {
      h = { manana: 9, tarde: 16, noche: 20, mediodia: 12 }[periodo];
    } else if (!dia) {
      return null;
    }
    d.setHours(h, min, 0, 0);
    if (!dia && d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1);
    if (hoyEsEseDia && d.getTime() <= now.getTime()) d.setDate(d.getDate() + 7);
    return { at: d.getTime(), partes, hora: !!(mHora || periodo) };
  }

  /** Detecta fecha/hora en lenguaje natural. Devuelve epoch ms o null. */
  function parseDue(text, now = new Date()) {
    const r = parseFecha(text, now);
    return r ? r.at : null;
  }

  /** Quita del texto las palabras de fecha que parseFecha entendió («Comprar filtros mañana 10am» → «Comprar filtros»). */
  function quitarFecha(text, now = new Date()) {
    const original = String(text || '');
    const r = parseFecha(original, now);
    if (!r || !r.partes.length) return original.trim();
    let out = original;
    for (const [a, b] of [...r.partes].sort((x, y) => y[0] - x[0])) out = out.slice(0, a) + ' ' + out.slice(b);
    out = out.replace(/\s+/g, ' ').replace(/\s+([,.;:!?])/g, '$1').replace(/(?:\s|,|^)(?:para|a|el|de|y|,)\s*$/i, '').replace(/^[\s,]+|[\s,]+$/g, '');
    return out ? out.charAt(0).toUpperCase() + out.slice(1) : original.trim();
  }

  /**
   * Interpreta una idea: comando inicial, proyecto explícito ("para X:"), importe, persona y fecha.
   * Devuelve { text, category, projectName, amount, contactName, dueAt }.
   */
  function parseIdea(text, now = new Date()) {
    let t = cleanDictation(text);
    /** @type {string | null} */
    let category = null;
    for (const [re, cat] of COMMANDS) {
      if (re.test(t)) {
        category = cat;
        t = t.replace(re, '');
        break;
      }
    }
    /** @type {string | null} */
    let projectName = null;
    let projectPrefix = '';
    const pm = t.match(/^(?:para|en|proyecto)\s+([^:]{2,40}?)\s*:\s*/i);
    if (pm) {
      projectName = pm[1].trim();
      projectPrefix = pm[0].trim();
      t = t.slice(pm[0].length);
    }
    /** @type {number | null} */
    let amount = null;
    const am = t.match(/\$\s?(\d[\d.,]*)|(\d[\d.,]*)\s?(pesos|mxn|usd|dolares|dólares|euros|€)/i);
    if (am) amount = parseFloat((am[1] || am[2]).replace(/[.,](?=\d{3}\b)/g, '').replace(',', '.'));
    /** @type {string | null} */
    let contactName = null;
    const cm = t.match(/@([\p{L}][\p{L}\d_.-]{1,30})/u) || t.match(/\b(?:[Ll]lamar|[Ee]scribirle|[Ee]scribir|[Hh]ablar con|[Mm]ensaje a|[Cc]umplea[nñ]os de)\s+(?:a\s+)?([A-ZÁÉÍÓÚÑ][\p{L}]+)/u);
    if (cm) contactName = cm[1];
    const dueAt = parseDue(t, now);
    t = t.trim();
    if (t) t = t.charAt(0).toUpperCase() + t.slice(1);
    return { text: t, category, projectName, projectPrefix, amount: Number.isFinite(amount) ? amount : null, contactName, dueAt };
  }

  return { normalize, plano, classifyLocal, learn, cleanDictation, splitIdeas, separarVolcado, parseIdea, parseDue, parseFecha, quitarFecha, tokens };
})();

if (typeof module !== 'undefined' && module.exports) module.exports = CapturaParser;
