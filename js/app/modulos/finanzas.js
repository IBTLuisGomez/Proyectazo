/* exported FinanzasCore */
// Módulo Finanzas rápidas (Fase 24). Arriba la lógica sin DOM (FinanzasCore); abajo la ficha de Repasar.
// Apuntar un gasto en dos toques («café 65», o tocar la categoría y escribir el importe) desde la ficha o
// desde Soltar. Sin números rojos: solo ver por dónde se va el dinero. En gastos altos, una pregunta suave.
// Documentos:
//   «expenses»: { id, amount, note, category, impulse, askImpulse?, fijoId?, cuenta?, eventId?, createdAt, updatedAt, deleted? }
//               eventId: evento de la Agenda al que pertenece («cuánto me costó el viaje»)
//   «finance»:  { id: 'ajustes', tipo: 'ajustes', moneda, gastoAlto, gastosNexus, tope, presupuestos, cuentas } y pagos fijos
//               { id, tipo: 'fijo', note, amount, category, dia, cada, inicio, auto, avisoDias, fin, … } (ver crearFijo)
// askImpulse: la pregunta «¿dopamina rápida o necesidad?» sigue en la fila (una semana como mucho).
const FinanzasCore = (() => {
  const UMBRAL_ALTO = 500;
  const MAX_IMPORTE = 10000000;
  // Importe con separador de miles («1,200», «1.200», «25.000», «1.200,50») o sin él («65», «120.50»)
  const NUM = '\\d{1,3}(?:[.,]\\d{3})+(?:[.,]\\d{1,2})?|\\d{1,8}(?:[.,]\\d{1,2})?';
  // Con calculadora: «45+20», «3x25», «300/2» (Fase 100, como el teclado de Monefy)
  const OPERADOR = '\\s*[-+*/×x÷]\\s*';
  const NUMERO = `((?:${NUM})(?:${OPERADOR}(?:${NUM}))*)`;
  const MONEDA = '(?:\\s*(?:pesos|euros?|eur|mxn|usd|d[oó]lares|€|\\$))?';
  const VERBO = '(?:gast[eé]|pagu[eé]|compr[eé])';
  // «gasté 200 en café», «pagué $1,200.50 de luz», «compré 80 pan»
  const CON_VERBO = new RegExp(`^${VERBO}\\s+\\$?\\s*${NUMERO}(${MONEDA})\\s*(en|de|por|para)?\\s*(.*)$`, 'i');
  // «café 65», «uber $120»: de una a tres palabras y, al final, el importe
  const CORTO = new RegExp(`^([^\\d$€]{2,40}?)\\s+\\$?\\s*${NUMERO}${MONEDA}$`, 'i');
  const VERBO_INICIAL = new RegExp(`^${VERBO}\\s+`, 'i');
  // Ingresos (Fase 100): «cobré 15,000 sueldo», «me pagaron 2.500 de un trabajo», «+ 800 venta»
  const VERBO_INGRESO = '(?:cobr[eé]|me pagaron|me depositaron|recib[ií]|ingreso(?:\\s+de)?)';
  const INGRESO = new RegExp(`^(?:${VERBO_INGRESO}\\s+|\\+\\s*)\\$?\\s*${NUMERO}${MONEDA}\\s*(?:en|de|por|del)?\\s*(.*)$`, 'i');
  const INGRESO_CON_VERBO = new RegExp(`^${VERBO_INGRESO}\\s`, 'i');
  // Palabras que, delante de un número, casi nunca son un gasto («llamar 5», «reunión 10»)
  const NO_GASTO = /\b(llamar|llamada|reuni[oó]n|cita|a las|minutos?|min|horas?|d[ií]as?|p[aá]gina|cap[ií]tulo|versi[oó]n|tel[eé]fono|n[uú]mero|piso|sala|talla)\b/i;
  // «ayer café 65», «gasté 200 ayer en super», «hoy uber 80»: la palabra suelta, en cualquier sitio
  const DIAS_ATRAS = { hoy: 0, ayer: 1, antier: 2, anteayer: 2 };
  const DIA = /(?:^|\s)(hoy|ayer|antier|anteayer)(?=\s|$)/i;
  // Cuentas simples: con qué se pagó, como etiqueta opcional (sin saldos ni transferencias).
  // «café 65 con tarjeta», «gasté 200 en efectivo», «pagué 420 de gas con débito»
  const CUENTAS = { efectivo: 'Efectivo', debito: 'Débito', credito: 'Crédito', tarjeta: 'Tarjeta', transferencia: 'Transferencia' };
  const ICONOS_CUENTA = { efectivo: '💵', debito: '💳', credito: '💳', tarjeta: '💳', transferencia: '🏦' };
  const CUENTA_IDS = Object.keys(CUENTAS);
  const CUENTA = /(?:^|\s)(?:con|en|por)\s+(?:la\s+|el\s+)?(d[eé]bito|cr[eé]dito|tarjeta(?:\s+de\s+(?:d[eé]bito|cr[eé]dito))?|efectivo|transferencia)(?=[\s.,;]|$)/i;

  // Umbral de la pregunta de impulso mientras la persona no lo cambie: depende de la moneda
  const UMBRALES = { MXN: 500, USD: 30, EUR: 30, COP: 100000, ARS: 30000, CLP: 25000, PEN: 100 };

  // Dinero exacto: se cuenta en centavos (enteros) para que 0.1 + 0.2 no dé 0.30000000000000004
  const centavos = n => Math.round(Number(n) * 100);
  const deCentavos = c => c / 100;

  // «1.200» → 1200, «1,200.50» → 1200.5, «1.200,50» → 1200.5, «120.5» → 120.5, «0.500» → 0.5.
  // Un punto o una coma seguidos de exactamente tres cifras son miles; con una o dos, decimales.
  function leerNumero(texto) {
    const t = String(texto ?? '').replace(/[\s$€]/g, '');
    if (!/^\d+(?:[.,]\d+)*$/.test(t)) return NaN;
    const partes = t.split(/[.,]/);
    if (partes.length === 1) return Number(t);
    const ultimo = partes[partes.length - 1];
    const separadores = t.replace(/\d/g, '');
    const mixto = separadores.includes('.') && separadores.includes(',');
    const decimalAlFinal = ultimo.length <= 2 && (mixto || partes.length === 2 || separadores[separadores.length - 1] !== separadores[0]);
    if (decimalAlFinal) return Number(partes.slice(0, -1).join('') + '.' + ultimo);
    // Todo miles: cada grupo después del primero tiene tres cifras
    if (partes.slice(1).every(p => p.length === 3) && partes[0] !== '0') return Number(partes.join(''));
    return partes.length === 2 ? Number(partes[0] + '.' + ultimo) : NaN;
  }

  // Calculadora: «45+20» → 65, «3x25» → 75, «1.200/2» → 600. Sin eval; × y ÷ antes que + y −.
  function calcular(texto) {
    const t = String(texto ?? '').replace(/[$€]/g, '').trim();
    if (!t) return NaN;
    const piezas = t.split(/\s*([-+*/×x÷])\s*/i);
    if (piezas.length % 2 === 0) return NaN;
    const nums = [];
    const ops = [];
    for (let i = 0; i < piezas.length; i++) {
      if (i % 2 === 0) {
        const n = leerNumero(piezas[i]);
        if (!Number.isFinite(n)) return NaN;
        nums.push(n);
      } else ops.push(piezas[i].toLowerCase());
    }
    // Primero × y ÷
    const sumandos = [nums[0]];
    const signos = [];
    for (let i = 0; i < ops.length; i++) {
      const op = ops[i];
      const n = nums[i + 1];
      if (op === '*' || op === '×' || op === 'x') sumandos[sumandos.length - 1] *= n;
      else if (op === '/' || op === '÷') {
        if (!n) return NaN;
        sumandos[sumandos.length - 1] /= n;
      } else { signos.push(op); sumandos.push(n); }
    }
    let c = centavos(sumandos[0]);
    for (let i = 0; i < signos.length; i++) c += signos[i] === '-' ? -centavos(sumandos[i + 1]) : centavos(sumandos[i + 1]);
    return deCentavos(c);
  }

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
  const NOMBRES_MONEDA = { MXN: 'peso mexicano', USD: 'dólar', EUR: 'euro', COP: 'peso colombiano', ARS: 'peso argentino', CLP: 'peso chileno', PEN: 'sol' };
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

  // Importe válido (número o texto, también con calculadora) → número con dos decimales como mucho, o null
  function numero(valor) {
    const n = typeof valor === 'number' ? valor : calcular(valor);
    return Number.isFinite(n) && n > 0 && n < MAX_IMPORTE ? deCentavos(centavos(n)) : null;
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

  // «débito», «Tarjeta de crédito», «crédito» → id de cuenta, o null
  function idCuenta(valor) {
    const t = String(valor || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '').replace(/^tarjeta\s+de\s+/, '').trim();
    return CUENTA_IDS.includes(t) ? t : null;
  }

  // Quita «con débito» / «en efectivo» del texto: { cuenta, resto }
  function sacarCuenta(texto) {
    const t = String(texto || '');
    const m = CUENTA.exec(t);
    if (!m) return { cuenta: null, resto: t };
    return { cuenta: idCuenta(m[1]), resto: (t.slice(0, m.index) + ' ' + t.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim() };
  }

  // Texto libre → { amount, note, diasAtras?, ingreso?, cuenta? } o null si no parece un gasto ni un ingreso.
  // estricto: solo la forma con verbo («gasté…», «cobré…»); es lo que se usa al capturar en Soltar por voz.
  function interpretar(texto, { estricto = false } = {}) {
    let t = String(texto || '').trim().replace(/\s+/g, ' ');
    if (!t || t.length > 120) return null;
    let diasAtras = 0;
    const dia = DIA.exec(t);
    if (dia) {
      diasAtras = DIAS_ATRAS[dia[1].toLowerCase()];
      t = (t.slice(0, dia.index) + ' ' + t.slice(dia.index + dia[0].length)).replace(/\s+/g, ' ').trim();
    }
    const pago = sacarCuenta(t);
    t = pago.resto;
    const con = datos => {
      if (!datos) return datos;
      const out = diasAtras ? { ...datos, diasAtras } : { ...datos };
      if (pago.cuenta && !out.ingreso) out.cuenta = pago.cuenta;
      return out;
    };
    let m = INGRESO.exec(t);
    if (m && (!estricto || INGRESO_CON_VERBO.test(t))) {
      const amount = numero(m[1]);
      return amount ? con({ amount, note: (m[2] || '').trim().slice(0, 80) || 'Ingreso', ingreso: true }) : null;
    }
    m = CON_VERBO.exec(t);
    if (m) {
      const [, cifra, moneda, preposicion, resto] = m;
      // «compré 2 cafés»: el número cuenta cosas, no dinero. Mejor no apuntar que apuntar $2.
      if (!moneda.trim() && !preposicion && /^[a-záéíóúüñ]+s(?:\s|$)/i.test(resto || '')) return null;
      const amount = numero(cifra);
      return amount ? con({ amount, note: (resto || '').trim().slice(0, 80) || 'Gasto' }) : null;
    }
    if (estricto) return null;
    m = CORTO.exec(t);
    if (!m) return null;
    // «pagué la luz 450» → «la luz»
    const sinVerbo = m[1].trim().replace(VERBO_INICIAL, '');
    const note = (sinVerbo === m[1].trim() ? sinVerbo : sinVerbo.replace(/^(?:el|la|los|las|un|una)\s+/i, '')).trim() || 'Gasto';
    if (note.split(' ').length > 3 || NO_GASTO.test(t)) return null;
    const amount = numero(m[2]);
    return amount ? con({ amount, note: note.slice(0, 80) }) : null;
  }

  // Solo un importe (con calculadora): «65», «45+20», «1.200». Para cuando ya se eligió la categoría.
  function soloImporte(texto) {
    const t = String(texto || '').trim();
    return new RegExp(`^\\$?\\s*${NUMERO}${MONEDA}$`, 'i').test(t) ? numero(t.replace(/\s*(pesos|euros?|eur|mxn|usd|d[oó]lares)$/i, '')) : null;
  }

  const umbralPorDefecto = (codigo = moneda) => UMBRALES[codigo] || UMBRAL_ALTO;

  // datos: { amount, note, category?, impulse?, diasAtras?, createdAt? }
  function crear(datos = {}, ahoraIso = new Date().toISOString()) {
    const amount = numero(datos.amount);
    if (!amount) return null;
    const ingreso = datos.ingreso === true;
    const note = String(datos.note || '').trim().slice(0, 80) || (ingreso ? 'Ingreso' : 'Gasto');
    let createdAt = ahoraIso;
    if (datos.createdAt && tiempo(datos.createdAt)) createdAt = new Date(tiempo(datos.createdAt)).toISOString();
    else if (datos.diasAtras > 0) createdAt = new Date(tiempo(ahoraIso) - Math.min(31, datos.diasAtras) * 864e5).toISOString();
    if (ingreso) return { id: datos.id || nuevoId(), amount, note, category: 'otros', ingreso: true, impulse: false, createdAt, updatedAt: ahoraIso };
    const cat = CATEGORIA_IDS.includes(datos.category) ? datos.category : (note === 'Gasto' ? 'otros' : categoria(note));
    const doc = { id: datos.id || nuevoId(), amount, note, category: cat, impulse: datos.impulse === true, createdAt, updatedAt: ahoraIso };
    const cuenta = idCuenta(datos.cuenta || datos.account);
    if (cuenta) doc.cuenta = cuenta;
    if (datos.eventId) doc.eventId = String(datos.eventId).slice(0, 80);
    return doc;
  }

  // Cambios desde el editor de la ficha. Devuelve el documento nuevo o null si el importe no vale.
  // dia: «AAAA-MM-DD» (hora local); se conserva la hora a la que se apuntó.
  function editar(gasto, cambios = {}, ahoraMs = Date.now()) {
    if (!gasto) return null;
    const amount = cambios.amount === undefined ? gasto.amount : numero(cambios.amount);
    if (!amount) return null;
    const note = cambios.note === undefined ? gasto.note : (String(cambios.note).trim().slice(0, 80) || (gasto.ingreso ? 'Ingreso' : 'Gasto'));
    const category = CATEGORIA_IDS.includes(cambios.category) ? cambios.category : gasto.category;
    let createdAt = gasto.createdAt;
    const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(String(cambios.dia || ''));
    if (m) {
      const antes = new Date(tiempo(gasto.createdAt) || Date.now());
      const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), antes.getHours(), antes.getMinutes());
      // Un gasto no puede ser del futuro: no sumaría en «Este mes» y confundiría
      if (Number.isFinite(d.getTime())) createdAt = new Date(Math.min(d.getTime(), ahoraMs)).toISOString();
    }
    const out = { ...gasto, amount, note, category, createdAt };
    // cuenta: '' la quita; undefined la deja como estaba
    if (cambios.cuenta !== undefined && !gasto.ingreso) {
      const cuenta = idCuenta(cambios.cuenta);
      if (cuenta) out.cuenta = cuenta; else delete out.cuenta;
    }
    return out;
  }

  // Lo gastado en el mes por cuenta, solo si algún gasto la tiene: [{ cuenta, total }] de mayor a menor
  function porCuenta(gastos) {
    const sumas = {};
    for (const g of gastos || []) {
      if (!g || g.deleted || esIngreso(g) || !CUENTA_IDS.includes(g.cuenta)) continue;
      sumas[g.cuenta] = (sumas[g.cuenta] || 0) + centavos(importe(g));
    }
    return Object.entries(sumas).map(([cuenta, c]) => ({ cuenta, total: deCentavos(c) })).sort((a, b) => b.total - a.total);
  }

  // Gastos de un evento de la Agenda: { total, cuantos, gastos }
  function delEvento(gastos, eventId) {
    const lista = (gastos || []).filter(g => g && !g.deleted && !esIngreso(g) && eventId && g.eventId === eventId)
      .sort((a, b) => tiempo(a.createdAt) - tiempo(b.createdAt));
    return { total: deCentavos(lista.reduce((s, g) => s + centavos(importe(g)), 0)), cuantos: lista.length, gastos: lista };
  }

  // La cuenta del último gasto que la tenía (para dejarla elegida al apuntar)
  function ultimaCuenta(gastos) {
    let mejor = null;
    for (const g of gastos || []) {
      if (g && !g.deleted && CUENTA_IDS.includes(g.cuenta) && (!mejor || tiempo(g.createdAt) > tiempo(mejor.createdAt))) mejor = g;
    }
    return mejor ? mejor.cuenta : null;
  }

  // «AAAA-MM-DD» en hora local (para el campo de fecha)
  function claveDia(value) {
    const d = new Date(tiempo(value) || Date.now());
    return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  }

  const esAlto = (amount, umbral) => amount >= (Number(umbral) > 0 ? Number(umbral) : umbralPorDefecto());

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

  const redondear = n => deCentavos(Math.round(n * 100));

  // cats y total en centavos
  function repartir(cats, total) {
    return Object.entries(cats).map(([categoriaId, suma]) => ({ categoria: categoriaId, total: deCentavos(suma), pct: total ? Math.round((suma / total) * 100) : 0 })).sort((a, b) => b.total - a.total);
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
    let ingresos = 0;
    const cats = {};
    for (const g of gastos || []) {
      const amount = centavos(importe(g));
      if (!g || g.deleted || !amount) continue;
      const at = tiempo(g.createdAt);
      if (at > ahoraMs) continue;
      // Los ingresos no son gasto: solo cuentan para el saldo del mes
      if (esIngreso(g)) {
        if (at >= mesDesde) ingresos += amount;
        continue;
      }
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
      semana: deCentavos(semana), mes: deCentavos(mes), mediaDia: deCentavos(Math.round(mes / diaDelMes)),
      mesAnterior: deCentavos(mesAnterior), mesAnteriorHastaHoy: deCentavos(mesAnteriorHastaHoy),
      impulsos: deCentavos(impulsos), porCategoria: repartir(cats, mes),
      ingresos: deCentavos(ingresos), saldo: deCentavos(ingresos - mes)
    };
  }

  const esIngreso = g => !!g && g.ingreso === true;

  // ---- Preguntas sobre el dinero («¿cuánto gasté esta semana?»), para Nexus sin IA o sin permiso ----
  // Se calculan en el dispositivo: los importes no salen de él.
  const PERIODOS = {
    hoy: 'hoy', ayer: 'ayer', semana: 'esta semana', semana_pasada: 'la semana pasada', mes: 'este mes', mes_pasado: 'el mes pasado'
  };
  const PERIODO_TEXTO = [
    [/\b(?:la\s+)?semana\s+pasada\b/i, 'semana_pasada'],
    [/\b(?:el\s+)?mes\s+pasado\b/i, 'mes_pasado'],
    [/\b(?:est[ae]|la|en\s+la|en\s+esta|en\s+lo\s+que\s+va\s+de(?:\s+la)?)\s*semana\b|\bsemanal(?:es)?\b/i, 'semana'],
    [/\b(?:este|el|en\s+el|en\s+este|en\s+lo\s+que\s+va\s+del?)\s*mes\b|\bmensual(?:es)?\b/i, 'mes'],
    [/\b(?:antier|anteayer)\b/i, null],
    [/\bayer\b/i, 'ayer'],
    [/\bhoy\b/i, 'hoy']
  ];
  // «cuánto gasté…», «cuánto llevo gastado», «cuánto me gasté en comida», «cuánto cobré este mes»,
  // «mis gastos de la semana», «gastos de hoy», «total del mes»
  const FIN = '(?![a-záéíóúüñ])';
  const PREGUNTA_GASTO = new RegExp(`\\bcu[aá]nto${FIN}[^?]*?\\b(?:gast[a-záéíóúüñ]*|pagu[eé]|he\\s+pagado|compr[eé]|sal(?:i[oó]|ido))${FIN}|^(?:dime\\s+|ver\\s+|mu[eé]strame\\s+|y\\s+)?(?:mis\\s+|los\\s+)?gastos\\s+(?:de|del|esta|este|en)${FIN}|^(?:dime\\s+(?:el\\s+)?)?total\\s+(?:de\\s+gastos|gastado)${FIN}`, 'i');
  const PREGUNTA_INGRESO = new RegExp(`\\bcu[aá]nto${FIN}[^?]*?\\b(?:cobr[eé]|he\\s+cobrado|ingres[a-záéíóúüñ]*|gan[eé]|he\\s+ganado|me\\s+pagaron|entr[oó])${FIN}|^(?:mis\\s+|los\\s+)?ingresos\\s+(?:de|del|esta|este)${FIN}`, 'i');
  const PREGUNTA_SALDO = /\b(?:saldo|balance|cu[aá]nto\s+me\s+queda)\b/i;

  // Texto → { periodo, filtro, ingresos, saldo } o null si no es una pregunta de dinero
  function consulta(texto) {
    const t = String(texto || '').trim().replace(/[¿?¡!.]+/g, ' ').replace(/\s+/g, ' ').trim();
    if (!t || t.length > 140) return null;
    const ingresos = PREGUNTA_INGRESO.test(t);
    const saldo = !ingresos && PREGUNTA_SALDO.test(t) && /\b(?:mes|saldo|balance|queda)\b/i.test(t);
    if (!ingresos && !saldo && !PREGUNTA_GASTO.test(t)) return null;
    let periodo = null;
    let resto = t;
    for (const [re, id] of PERIODO_TEXTO) {
      const m = re.exec(resto);
      if (!m) continue;
      if (id === null) return null; // «antier» no tiene periodo propio: mejor que lo responda la ficha
      periodo = id;
      resto = (resto.slice(0, m.index) + ' ' + resto.slice(m.index + m[0].length)).replace(/\s+/g, ' ').trim();
      break;
    }
    // «en comida», «de transporte», «en café»: la categoría o lo que diga la nota
    const f = /\b(?:en|de|por)\s+(?!(?:lo|la|el|los|las|mi|mis|gastos?|dinero)\b)([a-záéíóúüñ][a-záéíóúüñ ]{1,30}?)\s*$/i.exec(resto);
    const filtro = f && !ingresos && !saldo ? f[1].trim().toLowerCase() : null;
    return { periodo: periodo || 'mes', filtro, ingresos, saldo };
  }

  // [desde, hasta) del periodo en hora local
  function rangoPeriodo(periodo, ahoraMs) {
    const dia = new Date(ahoraMs);
    dia.setHours(0, 0, 0, 0);
    const hoy = dia.getTime();
    const ayer = new Date(dia.getFullYear(), dia.getMonth(), dia.getDate() - 1).getTime();
    const semana = inicioSemana(ahoraMs);
    switch (periodo) {
      case 'hoy': return [hoy, Infinity];
      case 'ayer': return [ayer, hoy];
      case 'semana_pasada': return [inicioSemana(semana - 1), semana];
      case 'mes_pasado': return [inicioMes(ahoraMs, -1), inicioMes(ahoraMs)];
      case 'semana': return [semana, Infinity];
      default: return [inicioMes(ahoraMs), Infinity];
    }
  }

  // Lo que coincide con el filtro: el nombre de una categoría («comida»), una palabra que la delata («café»)
  // o un trozo de la nota («netflix»)
  function coincide(g, filtro) {
    if (!filtro) return true;
    const porNombre = CATEGORIA_IDS.find(id => id === filtro || NOMBRES[id].toLowerCase() === filtro);
    if (porNombre) return (g.category || 'otros') === porNombre;
    const cat = categoria(filtro);
    if (cat !== 'otros' && (g.category || 'otros') === cat) return true;
    return String(g.note || '').toLowerCase().includes(filtro);
  }

  // Respuesta a consulta(): { total, n, ingresos, saldo, etiqueta, mayores: [{ note, amount }] }
  function resumenPeriodo(gastos, ahoraMs, pregunta = {}) {
    const periodo = PERIODOS[pregunta.periodo] ? pregunta.periodo : 'mes';
    const [desde, hasta] = rangoPeriodo(periodo, ahoraMs);
    let total = 0;
    let entradas = 0;
    let n = 0;
    const lista = [];
    for (const g of gastos || []) {
      const amount = centavos(importe(g));
      if (!g || g.deleted || !amount) continue;
      const at = tiempo(g.createdAt);
      if (at < desde || at >= hasta || at > ahoraMs) continue;
      if (esIngreso(g)) { entradas += amount; continue; }
      if (!coincide(g, pregunta.filtro)) continue;
      total += amount;
      n++;
      lista.push(g);
    }
    const mayores = lista.sort((a, b) => importe(b) - importe(a)).slice(0, 3).map(g => ({ note: g.note, amount: importe(g) }));
    return {
      periodo, etiqueta: PERIODOS[periodo], total: deCentavos(total), n, ingresos: deCentavos(entradas),
      saldo: deCentavos(entradas - total), mayores
    };
  }

  // Frase para la persona (sin juicios, sin rojo)
  function fraseResumen(r, pregunta = {}) {
    if (pregunta.ingresos) return r.ingresos ? `Ingresos de ${r.etiqueta}: ${dinero(r.ingresos)}.` : `No hay ingresos apuntados ${r.etiqueta}.`;
    if (pregunta.saldo) return `${r.etiqueta.charAt(0).toUpperCase() + r.etiqueta.slice(1)}: entraron ${dinero(r.ingresos)} y salieron ${dinero(r.total)}. Saldo: ${r.saldo < 0 ? '-' : ''}${dinero(Math.abs(r.saldo))}.`;
    const que = pregunta.filtro ? ` en ${pregunta.filtro}` : '';
    const cuando = r.etiqueta;
    if (!r.n) return `No hay gastos${que} apuntados ${cuando}.`;
    const mayores = r.n > 1 ? ` Los más altos: ${r.mayores.map(m => `${m.note} ${dinero(m.amount)}`).join(', ')}.` : '';
    return `${cuando.charAt(0).toUpperCase() + cuando.slice(1)} llevas ${dinero(r.total)}${que} (${r.n} ${r.n === 1 ? 'gasto' : 'gastos'}).${mayores}`;
  }


  // Un mes completo (0 = el actual, -1 = el anterior…): sus gastos de más nuevo a más viejo, total y categorías.
  // movimientos: gastos e ingresos juntos (para la lista); ingresos y saldo aparte.
  function delMes(gastos, ahoraMs, desplazamiento = 0) {
    const desde = inicioMes(ahoraMs, desplazamiento);
    const hasta = inicioMes(ahoraMs, desplazamiento + 1);
    const movimientos = (gastos || []).filter(g => g && !g.deleted && importe(g) && tiempo(g.createdAt) >= desde && tiempo(g.createdAt) < hasta)
      .sort((a, b) => tiempo(b.createdAt) - tiempo(a.createdAt));
    const lista = movimientos.filter(g => !esIngreso(g));
    const ingresos = movimientos.filter(esIngreso).reduce((suma, g) => suma + centavos(importe(g)), 0);
    const cats = {};
    let total = 0;
    for (const g of lista) {
      const c = centavos(importe(g));
      total += c;
      cats[g.category || 'otros'] = (cats[g.category || 'otros'] || 0) + c;
    }
    const nombre = new Date(desde).toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
    return {
      desde, hasta, nombre, gastos: lista, movimientos, total: deCentavos(total), porCategoria: repartir(cats, total),
      ingresos: deCentavos(ingresos), saldo: deCentavos(ingresos - total)
    };
  }

  const recientes = (gastos, n = 15) => (gastos || []).filter(g => g && !g.deleted && !esIngreso(g)).sort((a, b) => tiempo(b.createdAt) - tiempo(a.createdAt)).slice(0, n);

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
  const mayores = (gastos, ahoraMs, n = 3) => (gastos || []).filter(g => g && !g.deleted && !esIngreso(g) && tiempo(g.createdAt) >= inicioMes(ahoraMs)).sort((a, b) => importe(b) - importe(a)).slice(0, n);

  // ---------------- Ajustes que viajan entre dispositivos (colección «finance», id «ajustes») ----------------
  // { id: 'ajustes', tipo: 'ajustes', moneda, gastoAlto?, gastosNexus, tope?, presupuestos? }
  // Antes vivían en state.settings (solo en el dispositivo); si aún no hay documento, se leen de ahí.
  const AJUSTES_ID = 'ajustes';
  function ajustes(docFinanzas, settingsViejos) {
    const doc = (docFinanzas || []).find(d => d && d.id === AJUSTES_ID && !d.deleted);
    const base = doc || settingsViejos || {};
    const positivo = v => (Number(v) > 0 && Number(v) < MAX_IMPORTE ? Number(v) : null);
    return {
      moneda: MONEDAS[base.moneda] ? base.moneda : 'MXN',
      gastoAlto: positivo(base.gastoAlto),
      gastosNexus: base.gastosNexus === true,
      tope: doc ? positivo(doc.tope) : null,
      presupuestos: doc ? limpiarPresupuestos(doc.presupuestos) : {},
      cuentas: doc ? doc.cuentas === true : false,
      sincronizado: !!doc
    };
  }

  // { comida: 3000, ocio: 800 }: solo categorías conocidas e importes válidos
  function limpiarPresupuestos(p) {
    const out = {};
    if (!p || typeof p !== 'object') return out;
    for (const c of CATEGORIA_IDS) {
      const n = Number(p[c]);
      if (n > 0 && n < MAX_IMPORTE) out[c] = deCentavos(centavos(n));
    }
    return out;
  }

  // ---------------- Presupuestos por categoría (opcionales, sin rojo) ----------------
  // porCategoria: la de totales()/delMes(). Devuelve una fila por categoría con presupuesto o con gasto,
  // en el orden de las categorías: { categoria, total, pct (del gasto del mes), presupuesto: tope()|null }
  function presupuestosDelMes(porCategoria, presupuestos = {}) {
    const gastado = Object.fromEntries((porCategoria || []).map(c => [c.categoria, c]));
    const filas = [];
    for (const c of [...CATEGORIA_IDS, ...Object.keys(gastado).filter(k => !CATEGORIA_IDS.includes(k))]) {
      const g = gastado[c];
      const limite = presupuestos[c];
      if (!g && !limite) continue;
      filas.push({ categoria: c, total: g ? g.total : 0, pct: g ? g.pct : 0, presupuesto: limite ? tope(g ? g.total : 0, limite) : null });
    }
    // Primero lo que más se gasta, como antes; las categorías con presupuesto y sin gasto, al final
    return filas.sort((a, b) => b.total - a.total);
  }

  // Lo gastado este mes en una categoría (para avisar al cruzar el 80 % o el 100 % de su presupuesto)
  function gastadoEnCategoria(gastos, ahoraMs, categoriaId) {
    const fila = totales(gastos, ahoraMs).porCategoria.find(c => c.categoria === categoriaId);
    return fila ? fila.total : 0;
  }

  // ---------------- Ingresos y gastos de los últimos meses ----------------
  // [{ nombre: 'jul', ingresos, gastos, saldo, actual }] del más viejo al actual, y medias de los meses
  // cerrados que tienen algo apuntado (el mes en curso no cuenta: aún no ha terminado).
  function analisis(gastos, ahoraMs, meses = 6) {
    const filas = [];
    for (let i = meses - 1; i >= 0; i--) {
      const m = delMes(gastos, ahoraMs, -i);
      filas.push({ nombre: new Date(m.desde).toLocaleDateString('es-ES', { month: 'short' }).replace('.', ''), ingresos: m.ingresos, gastos: m.total, saldo: m.saldo, actual: i === 0 });
    }
    const cerrados = filas.filter(f => !f.actual && (f.gastos || f.ingresos));
    // Medias en unidades enteras: es una orientación, no contabilidad
    const media = clave => (cerrados.length ? Math.round(cerrados.reduce((s, f) => s + centavos(f[clave]), 0) / cerrados.length / 100) : 0);
    const maximo = Math.max(0, ...filas.map(f => Math.max(f.ingresos, f.gastos)));
    // Los meses vacíos del principio (antes de empezar a apuntar) no se muestran
    const primero = filas.findIndex(f => f.gastos || f.ingresos);
    return { filas: primero < 0 ? [] : filas.slice(primero), maximo, mediaGastos: media('gastos'), mediaIngresos: media('ingresos'), mediaSaldo: media('saldo'), mesesCerrados: cerrados.length };
  }

  // ---------------- Tope del mes (opcional, sin rojo ni culpa) ----------------
  // gastado y tope en la moneda; devuelve null si no hay tope
  function tope(gastado, limite) {
    const l = Number(limite);
    if (!(l > 0)) return null;
    const g = centavos(gastado);
    const lc = centavos(l);
    return { tope: l, gastado: deCentavos(g), queda: deCentavos(Math.max(0, lc - g)), pasado: deCentavos(Math.max(0, g - lc)), pct: Math.round((g / lc) * 100) };
  }

  // ¿Este gasto cruzó el 80 % o el 100 % del tope? → 80, 100 o 0. Para avisar una sola vez, al cruzar.
  function cruceDeTope(antes, despues, limite) {
    const l = Number(limite);
    if (!(l > 0)) return 0;
    if (antes < l && despues >= l) return 100;
    if (antes < l * 0.8 && despues >= l * 0.8) return 80;
    return 0;
  }

  // ---------------- Pagos fijos y suscripciones (renta, internet, Netflix…) ----------------
  // Documento: { id, tipo: 'fijo', note, amount, category, dia (1-31), cada?, inicio?, auto?, avisoDias?, fin?,
  //              createdAt, updatedAt, deleted? }
  //   cada: meses entre cobros (1, 2, 3, 6 o 12; sin él, cada mes). inicio: «AAAA-MM» de un mes con cobro
  //         (con cada > 1 dice qué meses tocan).
  //   auto: false = «lo pago yo» (no se apunta solo: aparece en «Por pagar» con «Ya lo pagué»).
  //   avisoDias: aviso push 0, 1, 3 o 7 días antes del cobro (sin él, sin aviso).
  //   fin: «AAAA-MM-DD» en que termina (prueba gratis, plazo): después no se cobra ni se apunta.
  //   desde: «AAAA-MM-DD» al editar el día o la periodicidad: los cobros anteriores no se apuntan solos
  //          (cambiar del 20 al 5 no apunta de golpe el día 5 que ya pasó).
  // El gasto creado tiene id «f-<fijo>-<AAAA-MM>»: si dos dispositivos lo apuntan a la vez, es el mismo
  // documento y no se duplica.
  const CADAS = { 1: 'Cada mes', 2: 'Cada 2 meses', 3: 'Cada 3 meses', 6: 'Cada 6 meses', 12: 'Cada año' };
  const AVISO_DIAS = [0, 1, 3, 7];
  const PREFIJO_AVISO = 'pago:';
  const FECHA = /^(\d{4})-(\d{2})-(\d{2})$/;
  const MES = /^(\d{4})-(\d{2})$/;

  function crearFijo(datos = {}, ahoraIso = new Date().toISOString()) {
    const amount = numero(datos.amount);
    // La fecha de un cobro («AAAA-MM-DD») da el día y, si no es mensual, qué meses tocan
    const fecha = FECHA.exec(String(datos.fecha || ''));
    const dia = fecha ? Number(fecha[3]) : Math.round(Number(datos.dia));
    const note = String(datos.note || '').trim().slice(0, 80);
    if (!amount || !note || !(dia >= 1 && dia <= 31)) return null;
    const category = CATEGORIA_IDS.includes(datos.category) ? datos.category : categoria(note);
    const cada = CADAS[datos.cada] ? Number(datos.cada) : 1;
    const doc = { id: datos.id || 'fijo' + nuevoId().slice(1), tipo: 'fijo', note, amount, category, dia, cada, auto: datos.auto !== false, createdAt: datos.createdAt || ahoraIso, updatedAt: ahoraIso };
    if (cada > 1) doc.inicio = fecha ? `${fecha[1]}-${fecha[2]}` : MES.test(String(datos.inicio || '')) ? datos.inicio : claveMes(tiempo(ahoraIso) || Date.now());
    const aviso = datos.avisoDias === null || datos.avisoDias === undefined || datos.avisoDias === '' ? NaN : Number(datos.avisoDias);
    if (AVISO_DIAS.includes(aviso)) doc.avisoDias = aviso;
    if (FECHA.test(String(datos.fin || ''))) doc.fin = datos.fin;
    if (FECHA.test(String(datos.desde || ''))) doc.desde = datos.desde;
    return doc;
  }

  const fijosVivos = docs => (docs || []).filter(d => d && !d.deleted && d.tipo === 'fijo' && numero(d.amount) && d.dia >= 1);
  const claveMes = ms => { const d = new Date(ms); return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`; };
  const idFijo = (fijo, ms) => `f-${fijo.id}-${claveMes(ms)}`;
  const cadaDe = fijo => (CADAS[fijo && fijo.cada] ? Number(fijo.cada) : 1);

  // ¿Toca cobro este mes? Cada mes, siempre; si no, cuenta desde «inicio».
  function mesDeCobro(fijo, mesMs) {
    const cada = cadaDe(fijo);
    const m = MES.exec(String(fijo.inicio || ''));
    if (cada === 1 || !m) return true;
    const d = new Date(mesMs);
    const dif = (d.getFullYear() - Number(m[1])) * 12 + d.getMonth() - (Number(m[2]) - 1);
    return ((dif % cada) + cada) % cada === 0;
  }

  // Primer instante en que puede haber cobros: el día en que se creó o, si se editó, el de «desde»
  function desdeMs(fijo, ahoraMs) {
    const creado = new Date(tiempo(fijo.createdAt) || ahoraMs).setHours(0, 0, 0, 0);
    const m = FECHA.exec(String(fijo.desde || ''));
    return m ? Math.max(creado, new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3])).getTime()) : creado;
  }

  // Último instante del día de fin (hora local), o Infinity
  function finMs(fijo) {
    const m = FECHA.exec(String(fijo.fin || ''));
    return m ? new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]), 23, 59, 59).getTime() : Infinity;
  }

  // Día de cobro en un mes (el 31 en febrero es el último día de febrero), a las 9:00
  function cobroDelMes(fijo, mesMs) {
    const d = new Date(mesMs);
    const ultimo = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
    return new Date(d.getFullYear(), d.getMonth(), Math.min(fijo.dia, ultimo), 9, 0).getTime();
  }

  // El cobro de ese mes (ms) o null si ese mes no toca o ya terminó
  function cobroEn(fijo, mesMs) {
    if (!mesDeCobro(fijo, mesMs)) return null;
    const c = cobroDelMes(fijo, mesMs);
    return c <= finMs(fijo) ? c : null;
  }

  const gastoDeFijo = (fijo, id, cuandoMs, ahoraIso) => {
    const g = crear({ id, amount: fijo.amount, note: fijo.note, category: fijo.category, createdAt: new Date(cuandoMs).toISOString() }, ahoraIso);
    return g ? { ...g, fijoId: fijo.id } : null;
  };

  // El cobro de este mes, si su día ya pasó (para ofrecer «Apuntar el de este mes» al crear el fijo)
  function cobroPasadoDelMes(fijo, ahoraMs) {
    const cuando = cobroEn(fijo, inicioMes(ahoraMs));
    if (!cuando || cuando > ahoraMs) return null;
    return gastoDeFijo(fijo, idFijo(fijo, ahoraMs), cuando, new Date(ahoraMs).toISOString());
  }

  // Gastos que faltan por apuntar: los del mes en curso y el anterior cuyo día ya llegó, a partir del día
  // en que se creó el fijo. Nunca repite uno que ya existe (aunque se haya quitado a mano).
  // Los de «lo pago yo» no se apuntan solos: van a porPagar().
  function fijosPendientes(docsFinanzas, gastos, ahoraMs, ahoraIso = new Date(ahoraMs).toISOString()) {
    const existentes = new Set((gastos || []).filter(g => g && g.id).map(g => g.id));
    const out = [];
    for (const fijo of fijosVivos(docsFinanzas)) {
      if (fijo.auto === false) continue;
      const desde = desdeMs(fijo, ahoraMs);
      for (const desplazamiento of [-1, 0]) {
        const mes = inicioMes(ahoraMs, desplazamiento);
        const cuando = cobroEn(fijo, mes);
        const id = idFijo(fijo, mes);
        if (!cuando || cuando < desde || cuando > ahoraMs || existentes.has(id)) continue;
        const g = gastoDeFijo(fijo, id, cuando, ahoraIso);
        if (g) out.push(g);
      }
    }
    return out;
  }

  // «Lo pago yo»: cobros vencidos sin pagar (de este mes y el anterior) y los que llegan en 7 días.
  // [{ fijo, cuando, id, vencido }] por fecha. Pagado = existe el gasto «f-<fijo>-<AAAA-MM>» (vivo).
  function porPagar(docsFinanzas, gastos, ahoraMs) {
    const pagados = new Set((gastos || []).filter(g => g && g.id && !g.deleted).map(g => g.id));
    const out = [];
    for (const fijo of fijosVivos(docsFinanzas)) {
      if (fijo.auto !== false) continue;
      const desde = desdeMs(fijo, ahoraMs);
      for (const desplazamiento of [-1, 0, 1]) {
        const mes = inicioMes(ahoraMs, desplazamiento);
        const cuando = cobroEn(fijo, mes);
        const id = idFijo(fijo, mes);
        if (!cuando || cuando < desde || cuando > ahoraMs + 7 * 864e5 || pagados.has(id)) continue;
        out.push({ fijo, cuando, id, vencido: cuando <= ahoraMs });
      }
    }
    return out.sort((a, b) => a.cuando - b.cuando);
  }

  // «Ya lo pagué»: el gasto de ese cobro, con fecha de hoy (el día en que se pagó de verdad)
  function pagoDeFijo(fijo, id, ahoraMs = Date.now()) {
    return gastoDeFijo(fijo, id, ahoraMs, new Date(ahoraMs).toISOString());
  }

  // Próximo cobro de cada fijo (para la lista de la ficha): [{ fijo, cuando }] ordenado por fecha.
  // cuando es null si no queda ningún cobro (por la fecha de fin); terminado: la fecha de fin ya pasó.
  function proximosFijos(docsFinanzas, ahoraMs) {
    return fijosVivos(docsFinanzas).map(fijo => {
      let cuando = null;
      for (let i = 0; i <= 12 && cuando === null; i++) {
        const c = cobroEn(fijo, inicioMes(ahoraMs, i));
        if (c && c > ahoraMs) cuando = c;
      }
      return { fijo, cuando, terminado: finMs(fijo) <= ahoraMs };
    }).sort((a, b) => (a.cuando ?? Infinity) - (b.cuando ?? Infinity));
  }

  // Lo que suman los pagos fijos vigentes, llevado a un mes (los anuales cuentan 1/12) y a un año
  function resumenFijos(docsFinanzas, ahoraMs) {
    const vigentes = fijosVivos(docsFinanzas).filter(f => finMs(f) > ahoraMs);
    const mensual = vigentes.reduce((s, f) => s + centavos(f.amount) / cadaDe(f), 0);
    return { cuantos: vigentes.length, mensual: deCentavos(Math.round(mensual)), anual: deCentavos(Math.round(mensual * 12)) };
  }

  // «Mañana», «En 3 días», «Hoy»
  const enDias = n => (n === 0 ? 'Hoy' : n === 1 ? 'Mañana' : `En ${n} días`);
  const fechaCorta = ms => new Date(ms).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });

  // Avisos push de los próximos cobros (el servidor acepta hasta 31 días vista), a las 9:00, avisoDias antes.
  // Con fecha de fin, otro aviso antes de que termine para decidir si renovar o cancelar.
  // Los de «lo pago yo» ya pagados no se avisan.
  function avisosPagos(docsFinanzas, gastos, ahoraMs, dias = 30) {
    const pagados = new Set((gastos || []).filter(g => g && g.id && !g.deleted).map(g => g.id));
    const hasta = ahoraMs + dias * 864e5;
    const out = [];
    for (const fijo of fijosVivos(docsFinanzas)) {
      if (!AVISO_DIAS.includes(fijo.avisoDias)) continue;
      const manual = fijo.auto === false;
      for (const desplazamiento of [0, 1, 2]) {
        const mes = inicioMes(ahoraMs, desplazamiento);
        const cuando = cobroEn(fijo, mes);
        if (!cuando || (manual && pagados.has(idFijo(fijo, mes)))) continue;
        const sendAt = cuando - fijo.avisoDias * 864e5;
        if (sendAt <= ahoraMs || sendAt > hasta) continue;
        const cuandoTxt = enDias(fijo.avisoDias);
        out.push({
          taskId: `${PREFIJO_AVISO}${fijo.id}:${claveMes(mes)}`,
          title: manual ? `${cuandoTxt} toca pagar ${fijo.note}` : `${cuandoTxt} se cobra ${fijo.note}`,
          body: `${dinero(fijo.amount)} · ${fechaCorta(cuando)}${manual ? ' · Al pagarlo, márcalo en Finanzas.' : ''}`,
          sendAt
        });
      }
      const fin = finMs(fijo);
      if (Number.isFinite(fin)) {
        const d = new Date(fin);
        const sendAt = new Date(d.getFullYear(), d.getMonth(), d.getDate() - Math.max(1, fijo.avisoDias), 9, 0).getTime();
        if (sendAt > ahoraMs && sendAt <= hasta) {
          out.push({ taskId: `${PREFIJO_AVISO}${fijo.id}:fin`, title: `${fijo.note} termina el ${fechaCorta(fin)}`, body: '¿Renovar o cancelar? Decídelo antes de que se cobre de más.', sendAt });
        }
      }
    }
    return out.sort((a, b) => a.sendAt - b.sendAt);
  }

  // Cobros de hoy y mañana para el resumen de la mañana y «Ahora» («Mañana se cobra Netflix ($219)»).
  // También los de «lo pago yo» que ya vencieron sin marcar. [{ fijo, cuando, id, dias, manual, vencido }]
  function cobrosCercanos(docsFinanzas, gastos, ahoraMs) {
    const pagados = new Set((gastos || []).filter(g => g && g.id && !g.deleted).map(g => g.id));
    const hoy0 = new Date(ahoraMs).setHours(0, 0, 0, 0);
    const dias = ms => Math.round((new Date(ms).setHours(0, 0, 0, 0) - hoy0) / 864e5);
    const out = [];
    for (const fijo of fijosVivos(docsFinanzas)) {
      const manual = fijo.auto === false;
      const desde = desdeMs(fijo, ahoraMs);
      for (const desplazamiento of [-1, 0, 1]) {
        const mes = inicioMes(ahoraMs, desplazamiento);
        const cuando = cobroEn(fijo, mes);
        const id = idFijo(fijo, mes);
        if (!cuando || cuando < desde) continue;
        const d = dias(cuando);
        const vencido = manual && d < 0 && !pagados.has(id);
        if (!vencido && (d < 0 || d > 1)) continue;
        if (manual && pagados.has(id)) continue;
        // Un pago se nombra una vez: el cobro más reciente (hoy antes que el del mes pasado sin marcar)
        const previo = out.findIndex(c => c.fijo.id === fijo.id);
        if (previo >= 0) out.splice(previo, 1);
        out.push({ fijo, cuando, id, dias: d, manual, vencido });
      }
    }
    return out.sort((a, b) => a.cuando - b.cuando);
  }

  // Cobros entre dos fechas (para verlos en la Agenda, solo lectura): [{ fijo, cuando, id, pagado }]
  function cobrosEntre(docsFinanzas, gastos, desdeMs, hastaMs) {
    const hechos = new Set((gastos || []).filter(g => g && g.id && !g.deleted).map(g => g.id));
    const out = [];
    for (const fijo of fijosVivos(docsFinanzas)) {
      for (let i = 0; i <= 2; i++) {
        const mes = inicioMes(desdeMs, i);
        if (mes > hastaMs) break;
        const cuando = cobroEn(fijo, mes);
        if (!cuando || cuando < desdeMs || cuando > hastaMs) continue;
        const id = idFijo(fijo, mes);
        out.push({ fijo, cuando, id, pagado: hechos.has(id) });
      }
    }
    return out.sort((a, b) => a.cuando - b.cuando);
  }

  // «Hoy se cobra Netflix ($219) · Mañana toca pagar la renta ($8,000)», o ''
  function fraseCobros(cobros) {
    const partes = (cobros || []).slice(0, 3).map(c => {
      const cuando = c.vencido ? 'Sigue sin marcar' : c.dias === 0 ? 'Hoy' : 'Mañana';
      const verbo = c.vencido ? '' : c.manual ? ' toca pagar' : ' se cobra';
      return `${cuando}${verbo} ${c.fijo.note} (${dinero(c.fijo.amount)})`;
    });
    const resto = (cobros || []).length - partes.length;
    return partes.length ? partes.join(' · ') + (resto > 0 ? ` y ${resto} más` : '') : '';
  }

  // Texto corto de un fijo: «Cada mes, día 5 · se cobra solo · 🔔 1 día antes · hasta 3 mar 2027»
  function describirFijo(fijo) {
    const cada = cadaDe(fijo);
    const aviso = AVISO_DIAS.includes(fijo.avisoDias) ? (fijo.avisoDias === 0 ? '🔔 el mismo día' : `🔔 ${fijo.avisoDias} día${fijo.avisoDias > 1 ? 's' : ''} antes`) : '';
    const fin = Number.isFinite(finMs(fijo)) ? `hasta ${new Date(finMs(fijo)).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: 'numeric' })}` : '';
    return [`${CADAS[cada]}, día ${fijo.dia}`, fijo.auto === false ? 'lo pago yo' : 'se cobra solo', aviso, fin].filter(Boolean).join(' · ');
  }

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
    UMBRAL_ALTO, UMBRALES, ICONOS, NOMBRES, CATEGORIA_IDS, MONEDAS, NOMBRES_MONEDA, AJUSTES_ID, interpretar, soloImporte, leerNumero, calcular,
    categoria, crear, editar, esIngreso, claveDia, esAlto, umbralPorDefecto, totales, delMes, comparacion, mayores, recientes, dinero, importe,
    setMoneda, getMoneda, inicioSemana, inicioMes, ajustes, consulta, resumenPeriodo, fraseResumen, PERIODOS, tope, cruceDeTope, crearFijo, fijosVivos, fijosPendientes, proximosFijos, cobroPasadoDelMes,
    CADAS, AVISO_DIAS, PREFIJO_AVISO, mesDeCobro, cobroEn, porPagar, pagoDeFijo, resumenFijos, avisosPagos, describirFijo, claveMes,
    presupuestosDelMes, gastadoEnCategoria, analisis, limpiarPresupuestos,
    CUENTAS, ICONOS_CUENTA, CUENTA_IDS, idCuenta, sacarCuenta, porCuenta, ultimaCuenta, cobrosCercanos, fraseCobros, delEvento, cobrosEntre
  };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = FinanzasCore;
}

// Cobros de hoy y mañana con la moneda de la persona (el resumen puede pintarse antes que la ficha)
function cobrosDeEstado(gastos, ahoraMs, estado) {
  const finance = ModulosCore.vivos(estado && estado.finance);
  FinanzasCore.setMoneda(FinanzasCore.ajustes(finance).moneda);
  return FinanzasCore.cobrosCercanos(finance, gastos, ahoraMs);
}

if (typeof ModulosCore !== 'undefined' && typeof defineAppMethods === 'function') ModulosCore.registrar({
  id: 'finanzas', nombre: 'Finanzas rápidas', icono: '💸', coleccion: 'expenses', render: 'renderViewFinanzas',
  descripcion: 'Apunta un gasto en dos toques («café 65») y mira por dónde se va el dinero.',
  // «Mañana se cobra Netflix ($219)»: en el resumen de la mañana y, si toca pagarlo a mano hoy, en «Ahora»
  resumen: (gastos, ahoraMs, estado) => FinanzasCore.fraseCobros(cobrosDeEstado(gastos, ahoraMs, estado)),
  candidatosAhora: (gastos, ahoraMs, estado) => cobrosDeEstado(gastos, ahoraMs, estado)
    .filter(c => c.manual && c.dias <= 0).slice(0, 1)
    .map(c => ({ texto: `${c.vencido ? 'Sigue sin marcar' : 'Hoy toca pagar'} ${c.fijo.note} (${FinanzasCore.dinero(c.fijo.amount)})`, accion: ['pagarFijo', c.fijo.id, c.id], boton: 'Ya lo pagué' }))
});

// En los tests (sin app) no se define nada
(typeof defineAppMethods === 'function' ? defineAppMethods : () => {})({

  // Ajustes de Finanzas: documento «ajustes» de la colección «finance», que se sincroniza.
  // Mientras no exista, se leen los antiguos de state.settings (solo de este dispositivo).
  finanzasAjustes() {
    return FinanzasCore.ajustes(this.modDocs('finance'), this.state.settings);
  },

  // Moneda elegida y gastos fijos al día; se llama antes de pintar o de responder a Nexus
  finanzasPreparar() {
    FinanzasCore.setMoneda(this.finanzasAjustes().moneda);
    this.aplicarGastosFijos();
    this.programarAvisosFinanzas();
  },

  // Como programarAvisosPersonas: deja en el servidor los avisos push de los próximos cobros
  // (sustituye a los anteriores con el prefijo «pago:»). Solo envía si algo cambió.
  async programarAvisosFinanzas() {
    if (!this.backendAvailable) return;
    const activo = this.moduloActivo('finanzas');
    const reminders = activo ? FinanzasCore.avisosPagos(this.modDocs('finance'), this.modDocs('expenses'), Date.now()) : [];
    const firma = JSON.stringify(reminders);
    // Apagado y sin haber programado nada aquí: no se tocan los avisos de otro dispositivo
    if (firma === this._avisosFinanzas || (!activo && !this._avisosFinanzas)) return;
    this._avisosFinanzas = firma;
    try {
      const res = await fetch(`${this.API_BASE}/push/reminders/replace`, {
        method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ prefix: FinanzasCore.PREFIJO_AVISO, reminders })
      });
      if (!res.ok) this._avisosFinanzas = undefined;
    } catch (e) { this._avisosFinanzas = undefined; }
  },

  // Apunta los gastos fijos cuyo día ya llegó (renta, Netflix…). Sin toast: se ven en la lista con 🔁.
  aplicarGastosFijos() {
    if (!this.moduloActivo('finanzas')) return 0;
    const nuevos = FinanzasCore.fijosPendientes(this.modDocs('finance'), this.modDocs('expenses'), Date.now());
    for (const g of nuevos) this.modGuardar('expenses', g);
    return nuevos.length;
  },

  // ¿Puede Nexus (IA en la nube) ver importes y conceptos? Apagado por defecto: los gastos no salen del dispositivo.
  gastosVisiblesParaNexus() {
    return this.finanzasAjustes().gastosNexus === true;
  },

  renderViewFinanzas(container) {
    this.finanzasPreparar();
    const ahora = Date.now();
    const gastos = this.modVivos('expenses');
    const t = FinanzasCore.totales(gastos, ahora);
    const desplazamiento = Math.min(0, Number(this._finMes) || 0);
    const mes = FinanzasCore.delMes(gastos, ahora, desplazamiento);
    const ajustes = this.finanzasAjustes();
    const dinero = FinanzasCore.dinero;
    const boton = 'min-w-[44px] min-h-[44px] shrink-0 rounded-xl text-xs';
    const comparacion = FinanzasCore.comparacion(t);
    const tope = FinanzasCore.tope(t.mes, ajustes.tope);
    const catElegida = FinanzasCore.CATEGORIA_IDS.includes(this._finCat) || this._finCat === 'ingreso' ? this._finCat : null;
    const nombreElegida = catElegida === 'ingreso' ? 'un ingreso' : FinanzasCore.NOMBRES[catElegida];
    const filtro = FinanzasCore.CATEGORIA_IDS.includes(this._finFiltro) ? this._finFiltro : null;
    const listaMes = filtro ? mes.gastos.filter(g => (g.category || 'otros') === filtro) : mes.movimientos;
    const conSigno = n => (n < 0 ? `−${dinero(-n)}` : dinero(n));
    const fijos = FinanzasCore.proximosFijos(this.modDocs('finance'), ahora);
    const resumenFijos = FinanzasCore.resumenFijos(this.modDocs('finance'), ahora);
    const porPagar = FinanzasCore.porPagar(this.modDocs('finance'), this.modDocs('expenses'), ahora);
    const filasCategorias = FinanzasCore.presupuestosDelMes(mes.porCategoria, desplazamiento === 0 ? ajustes.presupuestos : {});
    const analisis = FinanzasCore.analisis(gastos, ahora, 6);
    const fijoEditando = fijos.find(f => f.fijo.id === this._fijoEditando) || null;
    const SIETE_DIAS = 7 * 864e5;
    const diaCorto = ms => new Date(ms).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
    const hoy0 = new Date(ahora).setHours(0, 0, 0, 0);
    const cuantoFalta = ms => {
      const d = Math.round((new Date(ms).setHours(0, 0, 0, 0) - hoy0) / 864e5);
      return d === 0 ? 'hoy' : d === 1 ? 'mañana' : d === -1 ? 'ayer' : d < 0 ? `hace ${-d} días` : `en ${d} días`;
    };

    const editor = g => html`
      <form data-on-submit="${accion('guardarEdicionGasto', g.id, '$event')}" data-on-keydown="${accion('teclaEditorGasto', '$event')}" class="p-3 rounded-xl theme-card border theme-border space-y-2">
        <div class="flex gap-2">
          <input id="gasto-ed-nota" type="text" maxlength="80" value="${g.note}" aria-label="Concepto" class="flex-1 min-w-0 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
          <input id="gasto-ed-importe" type="text" inputmode="decimal" value="${String(g.amount)}" aria-label="Importe (vale sumar: 45+20)" class="w-28 px-3 py-2 rounded-xl bg-transparent border theme-border text-sm font-mono outline-none focus:border-emerald-500" />
        </div>
        <div class="flex gap-2 flex-wrap">
          ${g.ingreso ? html`<span class="flex-1 min-w-[8rem] min-h-[44px] flex items-center text-sm theme-text-muted">💰 Ingreso</span>` : html`
          <select id="gasto-ed-cat" aria-label="Categoría" class="flex-1 min-w-[8rem] min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm">
            ${FinanzasCore.CATEGORIA_IDS.map(c => html`<option value="${c}" ${c === (g.category || 'otros') ? raw('selected') : ''}>${FinanzasCore.ICONOS[c]} ${FinanzasCore.NOMBRES[c]}</option>`)}
          </select>`}
          ${!g.ingreso && (ajustes.cuentas || g.cuenta) ? html`
          <select id="gasto-ed-cuenta" aria-label="Con qué pagaste" class="flex-1 min-w-[8rem] min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm">
            <option value="">Sin cuenta</option>
            ${FinanzasCore.CUENTA_IDS.map(c => html`<option value="${c}" ${c === g.cuenta ? raw('selected') : ''}>${FinanzasCore.ICONOS_CUENTA[c]} ${FinanzasCore.CUENTAS[c]}</option>`)}
          </select>` : ''}
          <input id="gasto-ed-dia" type="date" value="${FinanzasCore.claveDia(g.createdAt)}" max="${FinanzasCore.claveDia(ahora)}" aria-label="Día del gasto" class="min-h-[44px] px-2 rounded-xl bg-transparent border theme-border text-sm" />
        </div>
        <div class="flex gap-2 justify-end">
          <button type="button" data-on-click="${accion('cancelarEdicionGasto')}" class="min-h-[44px] px-4 rounded-xl border theme-border text-sm">Cancelar</button>
          <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Guardar</button>
        </div>
      </form>`;

    // Gasto de un evento de la Agenda: «· 🗓️ Viaje a Puebla»
    const deEvento = g => {
      if (!g.eventId || typeof AgendaCore === 'undefined') return '';
      const e = AgendaCore.porId(this.modDocs('events'), g.eventId);
      return e ? ` · 🗓️ ${e.title}` : '';
    };

    // La pregunta de impulso caduca: pasada una semana ya no aporta
    const preguntaImpulso = g => g.askImpulse && !g.impulse && ahora - new Date(g.createdAt).getTime() < SIETE_DIAS;

    const filaIngreso = g => html`
      <div class="p-2 rounded-xl theme-card-subtle border theme-border">
        <div class="flex items-center gap-1.5">
          <span class="text-base pl-1" aria-hidden="true">💰</span>
          <button type="button" data-on-click="${accion('editarGasto', g.id)}" class="min-w-0 flex-1 min-h-[44px] text-left px-1" aria-label="Editar ${g.note}" title="Tocar para editar">
            <span class="block text-sm font-semibold truncate">${g.note}</span>
            <span class="block text-[11px] theme-text-muted">${new Date(g.createdAt).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })} · ingreso</span>
          </button>
          <span class="font-mono text-sm shrink-0 text-emerald-400">+${dinero(g.amount)}</span>
          <button type="button" data-on-click="${accion('borrarGasto', g.id)}" class="${boton} theme-text-muted hover:text-rose-400" aria-label="Quitar ${g.note}" title="Quitar">✕</button>
        </div>
      </div>`;

    const fila = g => this._gastoEditando === g.id ? editor(g) : g.ingreso ? filaIngreso(g) : html`
      <div class="p-2 rounded-xl theme-card-subtle border theme-border">
        <div class="flex items-center gap-1.5">
          <span class="text-base pl-1" aria-hidden="true">${FinanzasCore.ICONOS[g.category] || FinanzasCore.ICONOS.otros}</span>
          <button type="button" data-on-click="${accion('editarGasto', g.id)}" class="min-w-0 flex-1 min-h-[44px] text-left px-1" aria-label="Editar ${g.note}" title="Tocar para editar">
            <span class="block text-sm font-semibold truncate">${g.note}</span>
            <span class="block text-[11px] theme-text-muted">${new Date(g.createdAt).toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' })}${g.fijoId ? ' · 🔁 fijo' : ''}${deEvento(g)}${FinanzasCore.CUENTAS[g.cuenta] ? ` · ${FinanzasCore.ICONOS_CUENTA[g.cuenta]} ${FinanzasCore.CUENTAS[g.cuenta]}` : ''}${g.impulse ? ' · ⚡ impulso' : ''}</span>
          </button>
          <span class="font-mono text-sm shrink-0">${dinero(g.amount)}</span>
          <button type="button" data-on-click="${accion('marcarImpulso', g.id, !g.impulse)}" aria-pressed="${String(!!g.impulse)}" class="${boton} ${g.impulse ? 'bg-amber-500/15 text-amber-300' : 'theme-text-muted'}" title="${g.impulse ? 'Fue necesidad' : 'Fue un impulso'}" aria-label="Marcar como impulso: ${g.note}">⚡</button>
          <button type="button" data-on-click="${accion('borrarGasto', g.id)}" class="${boton} theme-text-muted hover:text-rose-400" aria-label="Quitar ${g.note}" title="Quitar">✕</button>
        </div>
        ${preguntaImpulso(g) ? html`
          <div class="flex items-center gap-2 flex-wrap mt-1 pl-8 text-xs">
            <span class="theme-text-muted">¿Dopamina rápida o necesidad?</span>
            <button type="button" data-on-click="${accion('responderImpulso', g.id, true)}" class="min-h-[44px] px-3 rounded-xl border theme-border">⚡ Impulso</button>
            <button type="button" data-on-click="${accion('responderImpulso', g.id, false)}" class="min-h-[44px] px-3 rounded-xl border theme-border">Necesidad</button>
          </div>` : ''}
      </div>`;

    // Tocar una categoría filtra la lista del mes (como el anillo de Monefy); otra vez, la quita.
    // Con presupuesto, la barra es lo gastado frente al presupuesto (ámbar desde el 80 %, nunca rojo).
    const barras = cats => cats.length ? html`
      <div class="p-2 rounded-2xl theme-card border theme-border">
        ${cats.map(c => {
          const p = c.presupuesto;
          const ancho = p ? Math.min(100, p.pct) : c.pct;
          const derecha = p ? `${dinero(c.total)} de ${dinero(p.tope)}` : `${dinero(c.total)} · ${c.pct}%`;
          return html`
          <button type="button" data-on-click="${accion('filtrarCategoriaGastos', c.categoria)}" aria-pressed="${String(filtro === c.categoria)}" class="block w-full min-h-[44px] px-1.5 py-1.5 rounded-xl text-left ${filtro === c.categoria ? 'bg-cyan-500/10' : ''} ${filtro && filtro !== c.categoria ? 'opacity-50' : ''}" aria-label="Ver solo ${FinanzasCore.NOMBRES[c.categoria] || c.categoria}">
            <span class="flex justify-between text-xs"><span>${FinanzasCore.ICONOS[c.categoria] || '🧾'} ${FinanzasCore.NOMBRES[c.categoria] || c.categoria}</span><span class="font-mono theme-text-muted">${derecha}</span></span>
            <span class="block h-1.5 mt-1 rounded-full bg-slate-500/15 overflow-hidden"><span class="block h-full ${p && p.pct >= 80 ? 'bg-amber-400' : 'bg-cyan-500'}" style="width:${ancho}%"></span></span>
            ${p ? html`<span class="block text-[11px] theme-text-muted mt-0.5">${p.pasado ? `${dinero(p.pasado)} por encima del presupuesto` : `Quedan ${dinero(p.queda)}`}</span>` : ''}
          </button>`;
        })}
      </div>` : '';

    const masDelMes = [
      t.impulsos ? `⚡ ${dinero(t.impulsos)} en impulsos` : '',
      comparacion
    ].filter(Boolean);

    // Tope del mes: barra neutra (cian, ámbar desde el 80 %). Nunca rojo.
    const barraTope = tope ? html`
      <div class="mt-2" aria-label="Tope del mes">
        <div class="h-1.5 rounded-full bg-slate-500/15 overflow-hidden"><span class="block h-full ${tope.pct >= 80 ? 'bg-amber-400' : 'bg-cyan-500'}" style="width:${Math.min(100, tope.pct)}%"></span></div>
        <p class="text-xs theme-text-muted mt-1">${tope.pasado ? `${dinero(tope.pasado)} por encima del tope de ${dinero(tope.tope)}` : `Quedan ${dinero(tope.queda)} de ${dinero(tope.tope)}`}</p>
      </div>` : '';

    const chips = html`
      <div class="grid grid-cols-7 gap-1" role="group" aria-label="Elegir categoría antes del importe">
        ${[...FinanzasCore.CATEGORIA_IDS, 'ingreso'].map(c => html`
          <button type="button" data-on-click="${accion('elegirCategoriaGasto', c)}" aria-pressed="${String(catElegida === c)}" class="min-h-[44px] min-w-0 rounded-xl border text-center ${catElegida === c ? 'border-emerald-500 bg-emerald-500/10' : 'theme-border'}" title="${c === 'ingreso' ? 'Ingreso' : FinanzasCore.NOMBRES[c]}">
            <span class="block text-base leading-none" aria-hidden="true">${c === 'ingreso' ? '💰' : FinanzasCore.ICONOS[c]}</span>
            <span class="block text-[10px] mt-0.5 truncate">${c === 'ingreso' ? 'Ingreso' : c === 'transporte' ? 'Transp.' : FinanzasCore.NOMBRES[c]}</span>
          </button>`)}
      </div>`;

    // Cuentas simples: solo si la persona las encendió en Ajustes. Queda elegida la última usada.
    const cuentaElegida = ajustes.cuentas ? this.cuentaElegidaFinanzas() : null;
    const chipsCuentas = ajustes.cuentas && catElegida !== 'ingreso' ? html`
      <div class="flex gap-1 flex-wrap items-center" role="group" aria-label="Con qué pagas">
        <span class="text-[11px] theme-text-muted pr-1">Pago con</span>
        ${['efectivo', 'debito', 'credito', 'transferencia'].map(c => html`
          <button type="button" data-on-click="${accion('elegirCuentaGasto', c)}" aria-pressed="${String(cuentaElegida === c)}" class="min-h-[44px] px-2.5 rounded-xl border text-xs ${cuentaElegida === c ? 'border-emerald-500 bg-emerald-500/10' : 'theme-border'}">${FinanzasCore.ICONOS_CUENTA[c]} ${FinanzasCore.CUENTAS[c]}</button>`)}
      </div>` : '';
    const cuentasMes = FinanzasCore.porCuenta(mes.gastos);

    // Pagos fijos y suscripciones: qué hay, cuánto suman y cuándo toca cada uno
    const fe = fijoEditando ? fijoEditando.fijo : null;
    const opcion = (valor, actual, texto) => html`<option value="${String(valor)}" ${String(valor) === String(actual) ? raw('selected') : ''}>${texto}</option>`;
    const filaFijo = ({ fijo, cuando, terminado }) => html`
      <div class="flex items-center gap-2 p-2 rounded-xl theme-card border theme-border ${terminado ? 'opacity-60' : ''}">
        <span aria-hidden="true">${FinanzasCore.ICONOS[fijo.category] || '🧾'}</span>
        <button type="button" data-on-click="${accion('editarGastoFijo', fijo.id)}" class="min-w-0 flex-1 min-h-[44px] text-left" aria-label="Editar ${fijo.note}" title="Tocar para editar">
          <span class="block font-semibold truncate">${fijo.note}</span>
          <span class="block text-[11px] theme-text-muted">${terminado ? 'Terminó · ' : cuando ? `Próximo ${diaCorto(cuando)} · ` : 'Sin más cobros · '}${FinanzasCore.describirFijo(fijo)}</span>
        </button>
        <span class="font-mono shrink-0">${dinero(fijo.amount)}</span>
        <button type="button" data-on-click="${accion('borrarGastoFijo', fijo.id)}" class="${boton} theme-text-muted hover:text-rose-400" aria-label="Quitar el pago fijo ${fijo.note}" title="Quitar">✕</button>
      </div>`;
    const campo = 'min-h-[44px] px-2 rounded-xl bg-transparent border theme-border';
    const listaFijos = html`
      <details id="fin-fijos" class="p-3.5 rounded-2xl theme-card-subtle border theme-border text-sm" ${this._finFijosAbierto ? raw('open') : ''}>
        <summary class="desplegable cursor-pointer font-semibold min-h-[44px] flex items-center" data-on-click="${accion('alternarFijosFinanzas')}">🔁 Pagos fijos y suscripciones${fijos.length ? ` (${fijos.length})` : ''}</summary>
        ${resumenFijos.cuantos ? html`<p class="text-xs mt-1"><span class="font-semibold">${dinero(resumenFijos.mensual)} al mes</span> <span class="theme-text-muted">· ${dinero(resumenFijos.anual)} al año en ${String(resumenFijos.cuantos)} pago${resumenFijos.cuantos === 1 ? '' : 's'}</span></p>`
          : html`<p class="text-xs theme-text-muted mt-1">Renta, internet, Netflix, el gimnasio: apúntalos una vez y te avisa antes de cada cobro.</p>`}
        ${fijos.length ? html`<div class="space-y-1.5 mt-2">${fijos.map(filaFijo)}</div>` : ''}
        <form data-on-submit="${accion('crearGastoFijo', '$event')}" class="space-y-2 mt-3 ${fe ? 'p-2 rounded-xl border border-emerald-500/50' : ''}">
          ${fe ? html`<p class="text-xs font-semibold">Editando ${fe.note}</p>` : ''}
          <div class="flex gap-2 flex-wrap">
            <input id="fijo-nota" type="text" maxlength="80" required placeholder="Netflix" value="${fe ? fe.note : ''}" aria-label="Concepto del pago fijo" class="flex-1 min-w-[7rem] ${campo} px-3 outline-none focus:border-emerald-500" />
            <input id="fijo-importe" type="text" inputmode="decimal" required placeholder="219" value="${fe ? String(fe.amount) : ''}" aria-label="Importe" class="w-24 ${campo} px-3 font-mono outline-none focus:border-emerald-500" />
          </div>
          <div class="grid grid-cols-2 gap-2">
            <label class="text-[11px] theme-text-muted">Próximo cobro o corte
              <input id="fijo-fecha" type="date" required value="${fijoEditando && fijoEditando.cuando ? FinanzasCore.claveDia(fijoEditando.cuando) : ''}" class="block w-full mt-0.5 ${campo} text-sm theme-text" /></label>
            <label class="text-[11px] theme-text-muted">Se repite
              <select id="fijo-cada" class="block w-full mt-0.5 ${campo} text-sm theme-text">
                ${Object.entries(FinanzasCore.CADAS).map(([v, t]) => opcion(v, fe ? fe.cada || 1 : 1, t))}
              </select></label>
            <label class="text-[11px] theme-text-muted">Cómo se paga
              <select id="fijo-auto" class="block w-full mt-0.5 ${campo} text-sm theme-text">
                ${opcion('si', fe && fe.auto === false ? 'no' : 'si', 'Se cobra solo')}
                ${opcion('no', fe && fe.auto === false ? 'no' : 'si', 'Lo pago yo')}
              </select></label>
            <label class="text-[11px] theme-text-muted">Avisarme
              <select id="fijo-aviso" class="block w-full mt-0.5 ${campo} text-sm theme-text">
                ${[['', 'Sin aviso'], ['0', 'El mismo día'], ['1', '1 día antes'], ['3', '3 días antes'], ['7', '1 semana antes']].map(([v, t]) => opcion(v, fe ? (FinanzasCore.AVISO_DIAS.includes(fe.avisoDias) ? fe.avisoDias : '') : '1', t))}
              </select></label>
            <label class="text-[11px] theme-text-muted col-span-2">Termina el (opcional: prueba gratis, plazo, permanencia)
              <input id="fijo-fin" type="date" value="${fe && fe.fin ? fe.fin : ''}" class="block w-full mt-0.5 ${campo} text-sm theme-text" /></label>
          </div>
          <div class="flex gap-2 justify-end">
            ${fe ? html`<button type="button" data-on-click="${accion('cancelarEdicionFijo')}" class="min-h-[44px] px-4 rounded-xl border theme-border">Cancelar</button>` : ''}
            <button type="submit" class="min-h-[44px] px-4 rounded-xl border theme-border font-semibold">${fe ? 'Guardar' : 'Añadir'}</button>
          </div>
          <p class="text-[11px] theme-text-muted">Los avisos llegan como notificación si las tienes activadas en Ajustes.</p>
        </form>
      </details>`;

    // «Lo pago yo»: lo que vence (o ya venció) y aún no está marcado como pagado
    const bloquePorPagar = porPagar.length ? html`
      <div class="p-3 rounded-2xl border border-amber-400/40 bg-amber-500/5 text-sm" aria-label="Pagos por hacer">
        <p class="font-semibold">💳 Por pagar</p>
        <div class="space-y-1.5 mt-2">${porPagar.map(p => html`
          <div class="flex items-center gap-2">
            <span class="min-w-0 flex-1"><span class="block font-semibold truncate">${p.fijo.note} · <span class="font-mono font-normal">${dinero(p.fijo.amount)}</span></span><span class="block text-[11px] theme-text-muted">${p.vencido ? 'Tocaba' : 'Toca'} ${cuantoFalta(p.cuando)} (${diaCorto(p.cuando)})</span></span>
            <button type="button" data-on-click="${accion('pagarFijo', p.fijo.id, p.id)}" class="min-h-[44px] px-3 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold shrink-0">Ya lo pagué</button>
          </div>`)}</div>
      </div>` : '';

    // Ingresos y gastos de los últimos 6 meses, como dato (sin juicio)
    const escala = n => (analisis.maximo ? Math.round((n / analisis.maximo) * 100) : 0);
    const bloqueAnalisis = analisis.filas.length ? html`
      <details class="p-3.5 rounded-2xl theme-card-subtle border theme-border text-sm" ${this._finAnalisisAbierto ? raw('open') : ''}>
        <summary class="desplegable cursor-pointer font-semibold min-h-[44px] flex items-center" data-on-click="${accion('alternarAnalisisFinanzas')}">📊 Ingresos y gastos (6 meses)</summary>
        <div class="space-y-2 mt-2">${analisis.filas.map(f => html`
          <div class="grid grid-cols-[2.5rem_1fr_auto] items-center gap-2 text-xs">
            <span class="theme-text-muted first-letter:uppercase">${f.nombre}${f.actual ? '*' : ''}</span>
            <span class="space-y-0.5">
              <span class="block h-1.5 rounded-full bg-emerald-500" style="width:${escala(f.ingresos)}%" title="Ingresos ${dinero(f.ingresos)}"></span>
              <span class="block h-1.5 rounded-full bg-cyan-500" style="width:${escala(f.gastos)}%" title="Gastos ${dinero(f.gastos)}"></span>
            </span>
            <span class="font-mono text-right">${f.ingresos ? conSigno(f.saldo) : dinero(f.gastos)}</span>
          </div>`)}</div>
        <p class="text-[11px] theme-text-muted mt-2"><span class="text-emerald-400">▬</span> ingresos · <span class="text-cyan-400">▬</span> gastos · a la derecha, el saldo (o el gasto si no hay ingresos). * mes en curso.</p>
        ${analisis.mesesCerrados ? html`
          <div class="mt-2 space-y-0.5 text-xs">
            <p>Gasto medio: <span class="font-mono">${dinero(analisis.mediaGastos)}</span> al mes</p>
            ${analisis.mediaIngresos ? html`<p>Ingreso medio: <span class="font-mono">${dinero(analisis.mediaIngresos)}</span> al mes · saldo medio <span class="font-mono">${conSigno(analisis.mediaSaldo)}</span></p>` : ''}
            ${resumenFijos.mensual ? html`<p>Pagos fijos: <span class="font-mono">${dinero(resumenFijos.mensual)}</span> al mes${analisis.mediaIngresos ? ` (${Math.round((resumenFijos.mensual / analisis.mediaIngresos) * 100)} % de lo que entra)` : ''}</p>` : ''}
          </div>` : ''}
      </details>` : '';

    container.innerHTML = html`
      <div class="max-w-2xl mx-auto space-y-4 py-2">
        <div>
          <h1 class="text-2xl font-display font-extrabold">💸 Finanzas rápidas</h1>
          <p class="text-xs theme-text-muted mt-1">Sin culpa: solo ver por dónde se va.</p>
        </div>
        <div class="space-y-2">
          <form data-on-submit="${accion('apuntarGastoRapido', '$event')}" class="flex gap-2">
            <input id="gasto-texto" type="text" maxlength="120" required placeholder="${catElegida ? `Importe para ${nombreElegida} · vale 45+20` : 'café 65 · ayer uber 120'}" aria-label="${catElegida ? `Importe para ${nombreElegida}` : 'Gasto: concepto e importe'}" class="flex-1 min-w-0 px-3 py-2.5 rounded-xl bg-transparent border theme-border text-sm outline-none focus:border-emerald-500" />
            <button type="submit" class="min-h-[44px] px-5 rounded-xl bg-emerald-600 hover:bg-emerald-500 text-white text-sm font-bold">Apuntar</button>
          </form>
          ${chips}
          ${chipsCuentas}
        </div>
        ${bloquePorPagar}
        <div class="grid grid-cols-2 gap-2.5">
          <div class="p-3.5 rounded-2xl theme-card border theme-border"><p class="text-[11px] font-mono uppercase tracking-wider theme-text-muted">Esta semana</p><p class="text-xl font-display font-bold mt-0.5">${dinero(t.semana)}</p></div>
          <div class="p-3.5 rounded-2xl theme-card border theme-border">
            <p class="text-[11px] font-mono uppercase tracking-wider theme-text-muted">Este mes</p>
            <p class="text-xl font-display font-bold mt-0.5">${dinero(t.mes)}</p>
            ${t.mes ? html`<p class="text-xs theme-text-muted">${dinero(t.mediaDia)} al día</p>` : ''}
            ${barraTope}
            ${masDelMes.length ? html`<details class="text-xs theme-text-muted mt-1"><summary class="desplegable cursor-pointer min-h-[44px] flex items-center">Más</summary>${masDelMes.map(l => html`<p class="mt-0.5">${l}</p>`)}</details>` : ''}
          </div>
        </div>
        ${gastos.length ? html`
          <div class="flex items-center justify-between gap-2">
            <button type="button" data-on-click="${accion('cambiarMesFinanzas', -1)}" class="${boton} border theme-border" aria-label="Mes anterior">‹</button>
            <p class="text-sm font-semibold text-center first-letter:uppercase">${mes.nombre}${desplazamiento < 0 ? html` · <span class="font-mono">${dinero(mes.total)}</span>` : ''}</p>
            <button type="button" data-on-click="${accion('cambiarMesFinanzas', 1)}" class="${boton} border theme-border ${desplazamiento < 0 ? '' : 'opacity-30'}" ${desplazamiento < 0 ? '' : raw('disabled')} aria-label="Mes siguiente">›</button>
          </div>
          ${mes.ingresos ? html`<p class="text-xs text-center theme-text-muted">💰 Ingresos ${dinero(mes.ingresos)} · Gastos ${dinero(mes.total)} · <span class="font-semibold">Saldo ${conSigno(mes.saldo)}</span></p>` : ''}
          ${desplazamiento < -1 ? html`<button type="button" data-on-click="${accion('volverMesActualFinanzas')}" class="w-full min-h-[44px] rounded-xl border theme-border text-xs">Volver a este mes</button>` : ''}
          ${barras(filasCategorias)}
          ${cuentasMes.length ? html`<p class="text-xs text-center theme-text-muted" aria-label="Gasto del mes por cuenta">${cuentasMes.map(c => `${FinanzasCore.ICONOS_CUENTA[c.cuenta]} ${FinanzasCore.CUENTAS[c.cuenta]} ${dinero(c.total)}`).join(' · ')}</p>` : ''}
          ${filtro ? html`<button type="button" data-on-click="${accion('filtrarCategoriaGastos', filtro)}" class="min-h-[44px] px-3 rounded-xl border theme-border text-xs">${FinanzasCore.ICONOS[filtro]} Solo ${FinanzasCore.NOMBRES[filtro]} · ver todas ✕</button>` : ''}
          ${listaMes.length ? html`<div class="space-y-1.5">${listaMes.map(fila)}</div>`
            : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Nada apuntado en ${mes.nombre}${filtro ? ` en ${FinanzasCore.NOMBRES[filtro]}` : ''}.</p>`}`
          : html`<p class="p-4 rounded-2xl theme-card-subtle border theme-border text-sm theme-text-muted">Escribe el concepto y el importe: «café 65», «gasté 1.200 en renta», «ayer uber 120». O toca una categoría y escribe solo el importe. Para un ingreso, «cobré 15,000 sueldo» o «+ Ingreso». También vale desde Soltar con «gasté…» o «cobré…».</p>`}
        ${listaFijos}
        ${bloqueAnalisis}
        <details class="p-3.5 rounded-2xl theme-card-subtle border theme-border text-sm">
          <summary class="desplegable cursor-pointer font-semibold min-h-[44px] flex items-center">⚙️ Ajustes de Finanzas</summary>
          <div class="space-y-3 mt-3">
            <label class="flex items-center justify-between gap-3">
              <span>Moneda</span>
              <select data-on-change="${accion('setAjusteFinanzas', 'moneda', '$value')}" aria-label="Moneda" class="min-h-[44px] px-2 rounded-xl bg-transparent border theme-border">
                ${Object.keys(FinanzasCore.MONEDAS).map(c => html`<option value="${c}" ${c === ajustes.moneda ? raw('selected') : ''}>${c} · ${FinanzasCore.NOMBRES_MONEDA[c]}</option>`)}
              </select>
            </label>
            <label class="flex items-center justify-between gap-3">
              <span>Tope del mes<span class="block text-[11px] theme-text-muted">Opcional. Una barra con lo que queda y un aviso suave al 80 %.</span></span>
              <input type="text" inputmode="decimal" value="${ajustes.tope ? String(ajustes.tope) : ''}" placeholder="sin tope" data-on-change="${accion('setAjusteFinanzas', 'tope', '$value')}" aria-label="Tope de gasto del mes" class="w-28 min-h-[44px] px-2 rounded-xl bg-transparent border theme-border font-mono" />
            </label>
            <div>
              <p>Presupuesto por categoría<span class="block text-[11px] theme-text-muted">Opcional. Pon solo los que quieras vigilar; la barra de cada categoría muestra lo que queda.</span></p>
              <div class="grid grid-cols-2 gap-2 mt-2">
                ${FinanzasCore.CATEGORIA_IDS.map(c => html`
                  <label class="flex items-center gap-2 text-xs"><span class="flex-1 min-w-0 truncate">${FinanzasCore.ICONOS[c]} ${FinanzasCore.NOMBRES[c]}</span>
                    <input type="text" inputmode="decimal" value="${ajustes.presupuestos[c] ? String(ajustes.presupuestos[c]) : ''}" placeholder="—" data-on-change="${accion('setPresupuestoFinanzas', c, '$value')}" aria-label="Presupuesto del mes para ${FinanzasCore.NOMBRES[c]}" class="w-24 min-h-[44px] px-2 rounded-xl bg-transparent border theme-border font-mono" /></label>`)}
              </div>
            </div>
            <label class="flex items-start justify-between gap-3">
              <span>Apuntar con qué pago<span class="block text-[11px] theme-text-muted">Opcional. Una fila «efectivo · débito · crédito · transferencia» bajo el campo, con la última elegida. Solo como etiqueta: sin saldos. Escribir «con débito» funciona siempre.</span></span>
              <input type="checkbox" ${ajustes.cuentas ? raw('checked') : ''} data-on-change="${accion('setAjusteFinanzas', 'cuentas', '$checked')}" aria-label="Apuntar con qué pago" class="w-5 h-5 mt-1 shrink-0 accent-emerald-500" />
            </label>
            <label class="flex items-center justify-between gap-3">
              <span>Preguntar «¿impulso o necesidad?» desde</span>
              <input type="number" min="1" step="1" inputmode="numeric" value="${String(ajustes.gastoAlto || FinanzasCore.umbralPorDefecto(ajustes.moneda))}" data-on-change="${accion('setAjusteFinanzas', 'gastoAlto', '$value')}" aria-label="Importe a partir del cual preguntar" class="w-28 min-h-[44px] px-2 rounded-xl bg-transparent border theme-border font-mono" />
            </label>
            <label class="flex items-start justify-between gap-3">
              <span>Nexus puede ver mis gastos<span class="block text-[11px] theme-text-muted">Con la IA en la nube, importes y conceptos se envían al proveedor para responder «¿cuánto llevo gastado?». Apagado, Nexus solo puede apuntar.</span></span>
              <input type="checkbox" ${ajustes.gastosNexus ? raw('checked') : ''} data-on-change="${accion('setAjusteFinanzas', 'gastosNexus', '$checked')}" aria-label="Nexus puede ver mis gastos" class="w-5 h-5 mt-1 shrink-0 accent-emerald-500" />
            </label>
            <p class="text-[11px] theme-text-muted">Estos ajustes se sincronizan entre tus dispositivos.</p>
          </div>
        </details>
      </div>`;
  },

  // El documento de ajustes con todo lo actual (para cambiar una sola clave sin perder las demás)
  docAjustesFinanzas(actual = this.finanzasAjustes()) {
    return { id: FinanzasCore.AJUSTES_ID, tipo: 'ajustes', moneda: actual.moneda, gastoAlto: actual.gastoAlto, gastosNexus: actual.gastosNexus, tope: actual.tope, presupuestos: actual.presupuestos, cuentas: actual.cuentas === true };
  },

  // Cuenta elegida para el próximo gasto: la que tocó la persona o, si no, la del último gasto con cuenta
  cuentaElegidaFinanzas() {
    if (this._finCuenta === '') return null;
    return FinanzasCore.CUENTA_IDS.includes(this._finCuenta) ? this._finCuenta : FinanzasCore.ultimaCuenta(this.modVivos('expenses'));
  },

  elegirCuentaGasto(cuenta) {
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    const escrito = campo ? campo.value : '';
    this._finCuenta = this.cuentaElegidaFinanzas() === cuenta ? '' : cuenta;
    this.render();
    const nuevo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    if (nuevo) { nuevo.value = escrito; nuevo.focus(); }
  },

  // Guarda los ajustes como documento sincronizado (colección «finance»)
  setAjusteFinanzas(clave, valor) {
    const actual = this.finanzasAjustes();
    const doc = this.docAjustesFinanzas(actual);
    if (clave === 'moneda') doc.moneda = FinanzasCore.setMoneda(valor);
    else if (clave === 'gastoAlto') {
      const n = Math.round(Number(valor));
      doc.gastoAlto = Number.isFinite(n) && n > 0 ? n : null;
    } else if (clave === 'tope') {
      doc.tope = String(valor || '').trim() ? FinanzasCore.soloImporte(valor) : null;
      if (String(valor || '').trim() && !doc.tope) { this.showToast('Ese tope no vale. Escribe solo el número, p. ej. 8000.'); this.render(); return; }
    } else if (clave === 'gastosNexus') doc.gastosNexus = valor === true;
    else if (clave === 'cuentas') doc.cuentas = valor === true;
    else return;
    this.modGuardar('finance', doc);
    this.render();
  },

  // Presupuesto de una categoría (vacío = sin presupuesto). Viaja en el documento de ajustes.
  setPresupuestoFinanzas(categoria, valor) {
    if (!FinanzasCore.CATEGORIA_IDS.includes(categoria)) return;
    const actual = this.finanzasAjustes();
    const presupuestos = { ...actual.presupuestos };
    const texto = String(valor || '').trim();
    if (!texto) delete presupuestos[categoria];
    else {
      const n = FinanzasCore.soloImporte(texto);
      if (!n) { this.showToast('Ese presupuesto no vale. Escribe solo el número, p. ej. 3000.'); this.render(); return; }
      presupuestos[categoria] = n;
    }
    this.modGuardar('finance', { ...this.docAjustesFinanzas(actual), presupuestos });
    this.render();
  },

  cambiarMesFinanzas(paso) {
    this._finMes = Math.min(0, (Number(this._finMes) || 0) + (paso > 0 ? 1 : -1));
    this._gastoEditando = null;
    this.render();
  },

  volverMesActualFinanzas() {
    this._finMes = 0;
    this._gastoEditando = null;
    this.render();
  },

  filtrarCategoriaGastos(categoria) {
    this._finFiltro = this._finFiltro === categoria ? null : categoria;
    this.render();
  },

  // Monefy: tocar la categoría y escribir solo el importe. Conserva lo ya escrito.
  elegirCategoriaGasto(categoria) {
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    const escrito = campo ? campo.value : '';
    this._finCat = this._finCat === categoria ? null : categoria;
    this.render();
    const nuevo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    if (nuevo) { nuevo.value = escrito; nuevo.focus(); }
  },

  alternarFijosFinanzas() {
    this._finFijosAbierto = !this._finFijosAbierto;
  },

  alternarAnalisisFinanzas() {
    this._finAnalisisAbierto = !this._finAnalisisAbierto;
  },

  // Guarda el gasto y, si es alto, hace la pregunta suave. Siempre se puede deshacer.
  // Devuelve el documento (o null).
  apuntarGasto(datos, opciones = {}) {
    this.finanzasPreparar();
    const nuevo = FinanzasCore.crear(datos);
    if (!nuevo) return null;
    const ajustes = this.finanzasAjustes();
    const alto = !nuevo.ingreso && FinanzasCore.esAlto(nuevo.amount, ajustes.gastoAlto);
    const gasto = alto ? { ...nuevo, askImpulse: true } : nuevo;
    const antes = FinanzasCore.totales(this.modVivos('expenses'), Date.now()).mes;
    const limiteCat = gasto.ingreso ? null : ajustes.presupuestos[gasto.category];
    const antesCat = limiteCat ? FinanzasCore.gastadoEnCategoria(this.modVivos('expenses'), Date.now(), gasto.category) : 0;
    this.modGuardar('expenses', gasto);
    const despues = FinanzasCore.totales(this.modVivos('expenses'), Date.now()).mes;
    const cruce = FinanzasCore.cruceDeTope(antes, despues, ajustes.tope);
    const cruceCat = limiteCat ? FinanzasCore.cruceDeTope(antesCat, FinanzasCore.gastadoEnCategoria(this.modVivos('expenses'), Date.now(), gasto.category), limiteCat) : 0;
    if (String(this.currentView || '').startsWith('mod-')) this.render();
    if (opciones.silent) return gasto;
    if (gasto.ingreso) {
      this.showToast(`💰 +${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}`, () => this.borrarGasto(gasto.id, true), 'Deshacer');
      return gasto;
    }
    const cuando = datos.diasAtras === 1 ? ' (ayer)' : datos.diasAtras > 1 ? ` (hace ${datos.diasAtras} días)` : '';
    const nombreCat = FinanzasCore.NOMBRES[gasto.category] || gasto.category;
    const aviso = cruce === 100 ? ' · Llegaste al tope del mes' : cruce === 80 ? ' · Llevas el 80 % del tope del mes'
      : cruceCat === 100 ? ` · Llegaste al presupuesto de ${nombreCat}` : cruceCat === 80 ? ` · Llevas el 80 % del presupuesto de ${nombreCat}` : '';
    // La pregunta de impulso se queda en la fila; el toast solo deja deshacer un error («café 6500»)
    this.showToast(`💸 ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}${cuando}${aviso}`, () => this.borrarGasto(gasto.id, true), 'Deshacer');
    return gasto;
  },

  apuntarGastoRapido(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const campo = /** @type {HTMLInputElement|null} */ (document.getElementById('gasto-texto'));
    const texto = campo?.value || '';
    const cat = FinanzasCore.CATEGORIA_IDS.includes(this._finCat) ? this._finCat : null;
    let datos = null;
    if (this._finCat === 'ingreso') {
      const amount = FinanzasCore.soloImporte(texto);
      const leido = amount ? null : FinanzasCore.interpretar(texto);
      datos = amount ? { amount, note: 'Ingreso', ingreso: true } : leido ? { ...leido, ingreso: true } : null;
    } else if (cat) {
      const amount = FinanzasCore.soloImporte(texto);
      datos = amount ? { amount, note: FinanzasCore.NOMBRES[cat], category: cat } : FinanzasCore.interpretar(texto);
      if (datos) datos = { ...datos, category: cat };
    } else datos = FinanzasCore.interpretar(texto);
    if (!datos) {
      this.showToast(cat || this._finCat === 'ingreso' ? 'No veo el importe. Escribe solo el número, p. ej. 65 o 45+20.' : 'No veo el importe. Prueba «café 65» o «gasté 200 en super».');
      return;
    }
    // Con «Apuntar con qué pago» encendido, la cuenta elegida (si el texto no dice otra)
    if (!datos.ingreso && !datos.cuenta && this.finanzasAjustes().cuentas) {
      const cuenta = this.cuentaElegidaFinanzas();
      if (cuenta) datos = { ...datos, cuenta };
    }
    this._finMes = 0;
    this._finCat = null;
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
      this.showToast(gasto.ingreso ? `💰 Ingreso apuntado: +${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}` : `💸 Gasto apuntado: ${FinanzasCore.dinero(gasto.amount)} · ${gasto.note}`, () => {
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

  teclaEditorGasto(ev) {
    if (ev && ev.key === 'Escape') {
      ev.preventDefault();
      this.cancelarEdicionGasto();
    }
  },

  guardarEdicionGasto(id, ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const gasto = this.modVivos('expenses').find(g => g.id === id);
    if (!gasto) { this.cancelarEdicionGasto(); return; }
    const valor = campo => /** @type {HTMLInputElement|null} */ (document.getElementById(campo))?.value;
    // El importe admite miles con punto o coma y la calculadora («1.200», «45+20»)
    const editado = FinanzasCore.editar(gasto, { note: valor('gasto-ed-nota'), amount: String(valor('gasto-ed-importe') ?? ''), category: valor('gasto-ed-cat'), dia: valor('gasto-ed-dia'), cuenta: valor('gasto-ed-cuenta') });
    if (!editado) {
      this.showToast('Ese importe no vale. Escribe solo el número, p. ej. 65 o 1,200.50.');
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

  // ---------------- Pagos fijos y suscripciones ----------------
  // Crea uno nuevo o guarda el que se está editando (mismo id: los gastos ya apuntados siguen ligados)
  crearGastoFijo(ev) {
    if (ev && typeof ev.preventDefault === 'function') ev.preventDefault();
    const valor = campo => /** @type {HTMLInputElement|null} */ (document.getElementById(campo))?.value || '';
    const previo = this._fijoEditando ? this.modDocs('finance').find(d => d && d.id === this._fijoEditando && !d.deleted) : null;
    const fijo = FinanzasCore.crearFijo({
      id: previo ? previo.id : undefined, createdAt: previo ? previo.createdAt : undefined, category: previo ? previo.category : undefined,
      note: valor('fijo-nota'), amount: FinanzasCore.soloImporte(valor('fijo-importe')), fecha: valor('fijo-fecha'),
      cada: valor('fijo-cada'), auto: valor('fijo-auto') !== 'no', avisoDias: valor('fijo-aviso'), fin: valor('fijo-fin')
    });
    if (!fijo) {
      this.showToast('Pon el concepto, el importe y la fecha del próximo cobro.');
      return;
    }
    // Al cambiar el día o la periodicidad, lo de antes de hoy no se apunta solo con la fecha nueva
    if (previo && (previo.dia !== fijo.dia || (previo.cada || 1) !== fijo.cada || previo.inicio !== fijo.inicio)) fijo.desde = FinanzasCore.claveDia(Date.now());
    else if (previo && previo.desde) fijo.desde = previo.desde;
    if (fijo.fin && fijo.fin < FinanzasCore.claveDia(Date.now()) && !previo) {
      this.showToast('La fecha de fin ya pasó. Déjala vacía si sigue activo.');
      return;
    }
    this.finanzasPreparar();
    this.modGuardar('finance', fijo);
    this._finFijosAbierto = true;
    this._fijoEditando = null;
    this.programarAvisosFinanzas();
    this.render();
    const cuando = FinanzasCore.describirFijo(fijo).split(' · ')[0].toLowerCase();
    if (previo) {
      this.showToast(`🔁 ${fijo.note} actualizado.`, () => { this.modGuardar('finance', previo); this.programarAvisosFinanzas(); this.render(); }, 'Deshacer');
      return;
    }
    // Si el cobro de este mes ya pasó, se ofrece apuntarlo también (quizá ya se pagó)
    const pasado = fijo.auto === false ? null : FinanzasCore.cobroPasadoDelMes(fijo, Date.now());
    const texto = fijo.auto === false ? `🔁 ${fijo.note}: ${cuando}. Te lo recordaré en «Por pagar».` : `🔁 ${fijo.note}: se apuntará solo (${cuando}).`;
    if (pasado && !this.modDocs('expenses').some(g => g.id === pasado.id)) {
      this.showToast(texto, () => {
        this.modGuardar('expenses', pasado);
        this.render();
      }, 'Apuntar el de este mes');
    } else this.showToast(texto);
  },

  editarGastoFijo(id) {
    this._fijoEditando = this._fijoEditando === id ? null : id;
    this._finFijosAbierto = true;
    this.render();
    if (this._fijoEditando) setTimeout(() => document.getElementById('fijo-importe')?.focus(), 30);
  },

  cancelarEdicionFijo() {
    this._fijoEditando = null;
    this.render();
  },

  // «Ya lo pagué» de un pago que hago yo: lo apunta como gasto de hoy (id del cobro: no se duplica)
  pagarFijo(fijoId, gastoId) {
    const fijo = this.modDocs('finance').find(d => d && d.id === fijoId && !d.deleted);
    if (!fijo) return;
    const gasto = FinanzasCore.pagoDeFijo(fijo, gastoId, Date.now());
    if (!gasto) return;
    this.modGuardar('expenses', gasto);
    this.programarAvisosFinanzas();
    this.render();
    this.showToast(`✅ Pagado: ${fijo.note} · ${FinanzasCore.dinero(gasto.amount)}`, () => this.borrarGasto(gasto.id, true), 'Deshacer');
  },

  borrarGastoFijo(id) {
    const fijo = this.modDocs('finance').find(d => d && d.id === id && !d.deleted);
    if (!fijo) return;
    this.modBorrar('finance', id);
    if (this._fijoEditando === id) this._fijoEditando = null;
    this.programarAvisosFinanzas();
    this.render();
    // Los gastos ya apuntados se quedan: solo deja de apuntarse y de avisar en adelante
    this.showToast(`${fijo.note} quitado. Lo ya apuntado se queda.`, () => { this.modGuardar('finance', { ...fijo, deleted: false }); this.programarAvisosFinanzas(); this.render(); }, 'Deshacer');
  },
});
