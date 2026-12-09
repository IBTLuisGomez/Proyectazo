// Se carga en <head> antes de pintar: aplica el tema guardado (evita el destello oscuro) y marca si
// corre como app instalada (PWA standalone, app Android o escritorio) para ocultar "Instalar".
(function () {
  var html = document.documentElement;
  var tema = null;
  try {
    tema = localStorage.getItem('nexus_theme');
    if (!tema) {
      var raw = localStorage.getItem('nexus_orb_v3');
      var estado = raw ? JSON.parse(raw) : null;
      tema = estado && estado.settings && estado.settings.theme;
    }
  } catch (e) {}
  var colores = { 'theme-light': '#f0f4f9', 'theme-dark-deep': '#0a0e18', 'theme-dark-soft': '#171b26' };
  if (tema && colores[tema]) {
    html.classList.remove('theme-light', 'theme-dark-soft', 'theme-dark-deep', 'dark');
    html.classList.add(tema);
    if (tema !== 'theme-light') html.classList.add('dark');
    var meta = document.getElementById('theme-color-meta');
    if (meta) meta.setAttribute('content', colores[tema]);
  }
  var instalada = false;
  try {
    instalada = window.matchMedia('(display-mode: standalone)').matches
      || window.matchMedia('(display-mode: fullscreen)').matches
      || window.navigator.standalone === true
      || /HiveBrainApp|; wv\)/.test(navigator.userAgent || '')
      || !!window.NexusNative
      || !!(window.electronAPI && window.electronAPI.isElectron);
  } catch (e) {}
  if (instalada) html.dataset.installed = '1';
})();
