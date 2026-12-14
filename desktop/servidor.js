'use strict';
// Ventana «¿Dónde está tu Nexus?» (desktop/servidor.html). Habla con main.js por window.nexusServidor.
(async () => {
  const api = window.nexusServidor;
  const local = document.getElementById('modo-local');
  const remoto = document.getElementById('modo-remoto');
  const direccion = document.getElementById('direccion');
  const aviso = document.getElementById('aviso');

  const actual = await api.actual();
  if (actual) {
    remoto.checked = true;
    direccion.value = actual;
  } else {
    local.checked = true;
  }

  function pintar() {
    direccion.disabled = !remoto.checked;
    const texto = direccion.value.trim().toLowerCase();
    aviso.textContent = remoto.checked && texto && !texto.startsWith('https://')
      ? 'Ojo: sin https:// la conexión no va cifrada. Úsalo solo en la red de tu casa.'
      : '';
  }
  [local, remoto].forEach(r => r.addEventListener('change', () => { pintar(); if (remoto.checked) direccion.focus(); }));
  direccion.addEventListener('input', pintar);
  direccion.addEventListener('focus', () => { remoto.checked = true; pintar(); });
  pintar();

  document.getElementById('cancelar').addEventListener('click', () => api.cerrar());
  document.getElementById('form').addEventListener('submit', async e => {
    e.preventDefault();
    const r = await api.guardar(remoto.checked ? direccion.value : '');
    if (r && r.error) aviso.textContent = r.error;
  });
})();
