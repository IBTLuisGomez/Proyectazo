'use strict';
// Servidor HTTP mínimo para la app de escritorio, solo en 127.0.0.1.
//
// Antes la ventana cargaba index.html desde file://. Ese origen manda «Origin: null» y el backend
// (lista blanca de CORS) rechazaba todas las peticiones: no se podía entrar ni sincronizar. Además, en
// file:// no hay service worker ni cabeceras de seguridad. Ahora la web se sirve desde
// http://127.0.0.1:<puerto> y /api, /nexus y /health se reenvían al backend local, igual que hace nginx
// en el servidor: mismo origen, sin CORS, con CSP y con service worker.
//
// Sin dependencias de Electron, para poder probarlo con node --test (tests/js/escritorio.test.mjs).

const http = require('http');
const fs = require('fs');
const path = require('path');

// Lo único que se sirve de la carpeta de la app (en desarrollo es la raíz del repo, con server/, .env…)
const PERMITIDOS_RAIZ = new Set(['index.html', 'favicon.svg', 'manifest.json', 'sw.js', 'privacidad.html', 'terminos.html']);
const CARPETAS_PERMITIDAS = ['js/', 'assets/', 'legal/'];

const TIPOS = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.gif': 'image/gif',
  '.ico': 'image/x-icon',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.mp4': 'video/mp4',
  '.webm': 'video/webm',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8'
};

// Las mismas cabeceras que nginx/seguridad.conf (sin servicios externos de imágenes)
const CABECERAS_SEGURIDAD = {
  'X-Content-Type-Options': 'nosniff',
  'X-Frame-Options': 'SAMEORIGIN',
  'Referrer-Policy': 'strict-origin-when-cross-origin',
  'Permissions-Policy': 'camera=(), microphone=(self), geolocation=()',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Content-Security-Policy': "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; " +
    "font-src 'self' https://fonts.gstatic.com; img-src 'self' data: blob:; media-src 'self' blob:; connect-src 'self'; " +
    "worker-src 'self'; manifest-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'self'"
};

const RUTA_VACIA = '/_nexus_vacio';

// Rutas que van al backend (como los location de nginx/nginx.conf)
function esRutaBackend(ruta) {
  return ruta.startsWith('/api/') || ruta === '/api' || ruta.startsWith('/nexus/') || ruta === '/health' || ruta === '/actuator/health';
}

/**
 * Archivo que corresponde a una ruta pedida, o null si no se puede servir.
 * Bloquea «..», rutas absolutas y todo lo que no esté en la lista de permitidos.
 */
function archivoParaRuta(raiz, rutaUrl) {
  let ruta;
  try {
    ruta = decodeURIComponent(String(rutaUrl || '/').split('?')[0].split('#')[0]);
  } catch (e) {
    return null;
  }
  if (ruta.includes('\0') || ruta.includes('\\')) return null;
  if (ruta === '/' || ruta === '') ruta = '/index.html';
  const relativa = path.posix.normalize(ruta).replace(/^\/+/, '');
  if (!relativa || relativa.startsWith('..') || relativa.split('/').includes('..')) return null;
  const permitida = PERMITIDOS_RAIZ.has(relativa) || CARPETAS_PERMITIDAS.some(c => relativa.startsWith(c));
  if (!permitida) return null;
  const absoluta = path.resolve(raiz, ...relativa.split('/'));
  const base = path.resolve(raiz) + path.sep;
  if (!absoluta.startsWith(base)) return null;
  return absoluta;
}

function cabecerasArchivo(archivo) {
  const ext = path.extname(archivo).toLowerCase();
  const cab = { ...CABECERAS_SEGURIDAD, 'Content-Type': TIPOS[ext] || 'application/octet-stream' };
  // Mismo criterio que nginx: el código y el service worker siempre al día
  cab['Cache-Control'] = ['.html', '.js', '.json', '.css'].includes(ext) ? 'no-cache' : 'max-age=3600';
  return cab;
}

function servirArchivo(raiz, req, res) {
  if (req.method !== 'GET' && req.method !== 'HEAD') {
    res.writeHead(405, { ...CABECERAS_SEGURIDAD, Allow: 'GET, HEAD' });
    res.end();
    return;
  }
  const archivo = archivoParaRuta(raiz, req.url);
  if (!archivo) {
    res.writeHead(404, CABECERAS_SEGURIDAD);
    res.end();
    return;
  }
  fs.stat(archivo, (err, st) => {
    if (err || !st.isFile()) {
      res.writeHead(404, CABECERAS_SEGURIDAD);
      res.end();
      return;
    }
    res.writeHead(200, { ...cabecerasArchivo(archivo), 'Content-Length': st.size });
    if (req.method === 'HEAD') {
      res.end();
      return;
    }
    fs.createReadStream(archivo).on('error', () => res.destroy()).pipe(res);
  });
}

function reenviarAlBackend(backendPuerto, req, res) {
  const cabeceras = { ...req.headers, host: `127.0.0.1:${backendPuerto}` };
  // El backend usa estas cabeceras para la IP del cliente: aquí siempre es este equipo
  delete cabeceras['x-real-ip'];
  delete cabeceras['x-forwarded-for'];
  const salida = http.request({ host: '127.0.0.1', port: backendPuerto, method: req.method, path: req.url, headers: cabeceras }, resp => {
    res.writeHead(resp.statusCode || 502, resp.headers);
    resp.pipe(res);
  });
  salida.on('error', () => {
    if (!res.headersSent) res.writeHead(502, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
    res.end(JSON.stringify({ error: 'El servidor de Nexus en este equipo no responde.' }));
  });
  req.pipe(salida);
}

/**
 * Arranca el servidor. Resuelve con { servidor, puerto }. Si el puerto está ocupado, rechaza con EADDRINUSE.
 * @param {{ raiz: string, puerto: number, backendPuerto: number }} opciones
 */
function iniciar({ raiz, puerto, backendPuerto }) {
  const servidor = http.createServer((req, res) => {
    const ruta = String(req.url || '/').split('?')[0];
    if (ruta === RUTA_VACIA) {
      // Página en blanco del mismo origen: main.js la usa para pasar los datos guardados en file:// sin arrancar la app
      res.writeHead(200, { ...CABECERAS_SEGURIDAD, 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' });
      res.end('<!DOCTYPE html><title>Nexus</title>');
      return;
    }
    if (esRutaBackend(ruta)) reenviarAlBackend(backendPuerto, req, res);
    else servirArchivo(raiz, req, res);
  });
  return new Promise((resolve, reject) => {
    servidor.once('error', reject);
    servidor.listen(puerto, '127.0.0.1', () => {
      servidor.removeListener('error', reject);
      resolve({ servidor, puerto: servidor.address().port });
    });
  });
}

/** Normaliza la dirección que escribe el usuario: «192.168.1.20:8000» → «http://192.168.1.20:8000». null si no vale. */
function normalizarServidor(texto) {
  let url = String(texto || '').trim().replace(/\/+$/, '');
  if (!url) return null;
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(url) && !/^https?:\/\//i.test(url)) return null; // ftp://, file://…
  if (!/^https?:\/\//i.test(url)) url = `http://${url}`;
  try {
    const u = new URL(url);
    if (!u.hostname || (u.protocol !== 'http:' && u.protocol !== 'https:') || u.username || u.password) return null;
    return u.href.replace(/\/+$/, '');
  } catch (e) {
    return null;
  }
}

/** Línea del backend con la contraseña temporal del primer usuario (server/auth.py, bootstrap_admin). */
function leerUsuarioInicial(linea) {
  const m = /Usuario inicial creado: '([^']+)'\s+contraseña temporal: (\S+)/.exec(String(linea || ''));
  return m ? { usuario: m[1], clave: m[2] } : null;
}

module.exports = { RUTA_VACIA, iniciar, archivoParaRuta, esRutaBackend, normalizarServidor, leerUsuarioInicial, CABECERAS_SEGURIDAD };
