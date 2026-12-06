/* exported BaulCore */
// Baúl cifrado (U1): lo que está en el Baúl se guarda cifrado con una frase que solo conoce la persona.
// Sin DOM; lo usan js/app/features/baul-cifrado.js y los tests de Node (WebCrypto existe en los dos).
//
// - Clave: PBKDF2-SHA256 (600 000 iteraciones) sobre la frase, con una sal aleatoria por cuenta que viaja
//   en cada elemento sellado (baulSal): otro dispositivo la lee de ahí y deriva la misma clave.
// - Cifrado: AES-256-GCM con IV aleatorio por elemento. «bv1:» + base64(iv ‖ texto cifrado).
// - En el equipo y en el servidor solo se guarda el «cascarón»: id, fechas, inBaul y el sellado.
//   El contenido real solo existe en memoria mientras el Baúl está abierto.
// - Si se olvida la frase, el contenido no se puede recuperar (no hay copia sin cifrar en ningún sitio).
const BaulCore = (() => {
  const ITERACIONES = 600000;
  const PREFIJO = 'bv1:';
  const FRASE_MIN = 10;
  // Campos que quedan a la vista en el cascarón (sin contenido de la persona)
  const CONSERVAR = ['id', 'createdAt', 'updatedAt', 'metaAt', 'lastActivity', 'deleted'];

  const subtle = () => globalThis.crypto.subtle;
  const codificar = t => new TextEncoder().encode(t);

  function aBase64(bytes) {
    let s = '';
    for (let i = 0; i < bytes.length; i += 0x8000) s += String.fromCharCode.apply(null, bytes.subarray(i, i + 0x8000));
    return btoa(s);
  }

  function deBase64(texto) {
    const s = atob(texto);
    const out = new Uint8Array(s.length);
    for (let i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function nuevaSal() {
    return aBase64(globalThis.crypto.getRandomValues(new Uint8Array(16)));
  }

  function validarFrase(frase) {
    const f = String(frase || '');
    if (f.trim().length < FRASE_MIN) return `La frase debe tener al menos ${FRASE_MIN} caracteres.`;
    return '';
  }

  async function derivarClave(frase, sal, iteraciones = ITERACIONES) {
    const base = await subtle().importKey('raw', codificar(String(frase).normalize('NFC')), 'PBKDF2', false, ['deriveKey']);
    return subtle().deriveKey(
      { name: 'PBKDF2', salt: codificar(`hivebrain-baul:${sal}`), iterations: iteraciones, hash: 'SHA-256' },
      base, { name: 'AES-GCM', length: 256 }, false, ['encrypt', 'decrypt']);
  }

  async function sellar(clave, valor) {
    const iv = globalThis.crypto.getRandomValues(new Uint8Array(12));
    const cifrado = new Uint8Array(await subtle().encrypt({ name: 'AES-GCM', iv }, clave, codificar(JSON.stringify(valor))));
    const todo = new Uint8Array(iv.length + cifrado.length);
    todo.set(iv);
    todo.set(cifrado, iv.length);
    return PREFIJO + aBase64(todo);
  }

  // Lanza un error si la clave no es la buena o el texto está dañado
  async function abrir(clave, sellado) {
    if (typeof sellado !== 'string' || !sellado.startsWith(PREFIJO)) throw new Error('No es un sellado del Baúl.');
    const todo = deBase64(sellado.slice(PREFIJO.length));
    const claro = await subtle().decrypt({ name: 'AES-GCM', iv: todo.subarray(0, 12) }, clave, todo.subarray(12));
    return JSON.parse(new TextDecoder().decode(claro));
  }

  // Lo que se cifra: el elemento entero sin las marcas internas del Baúl
  function contenido(item) {
    const out = {};
    for (const [k, v] of Object.entries(item || {})) {
      if (k === 'baulSellado' || k === 'baulSal' || k.startsWith('_')) continue;
      out[k] = v;
    }
    return out;
  }

  // Lo único que se guarda: sin título, texto ni tareas. Cada colección conserva los campos que la app
  // y el servidor necesitan para no rechazarlo (el pensamiento necesita texto, la nota su tipo…).
  function cascaron(coleccion, item, sellado, sal) {
    const c = {};
    for (const k of CONSERVAR) if (item[k] !== undefined) c[k] = item[k];
    c.inBaul = true;
    c.baulSellado = sellado;
    c.baulSal = sal;
    if (coleccion === 'pensadero') Object.assign(c, { content: '🔒', category: 'humo_general', isResolved: false, isPinned: false });
    if (coleccion === 'projects') Object.assign(c, { name: '🔒', status: 'activo', tasks: [] });
    if (coleccion === 'notas') {
      Object.assign(c, { kind: item.kind === 'lista' ? 'lista' : 'nota', title: '', text: '', items: [], color: 'ninguno', pinned: false, archived: false, labels: [] });
    }
    return c;
  }

  const estaSellado = item => !!item && item.inBaul === true && typeof item.baulSellado === 'string' && !item._abierto;

  return { ITERACIONES, FRASE_MIN, nuevaSal, validarFrase, derivarClave, sellar, abrir, contenido, cascaron, estaSellado };
})();

if (typeof module !== 'undefined' && module.exports) {
  module.exports = BaulCore;
}
