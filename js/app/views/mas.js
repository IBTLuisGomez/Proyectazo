'use strict';
// Ficha "Ajustes" de Repasar (antes "Más"): ajustes, instalación y Nexus.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // VISTA 4: ⋯ MÁS (HUB DE HERRAMIENTAS TDAH)
  // Ajustes, instalación y Nexus
  // ==========================================
  renderViewMas(container) {
    container.innerHTML = `
      <div class="max-w-4xl mx-auto space-y-4 py-2">

        <div class="mb-4">
          <div class="flex items-center gap-2">
            <span class="text-xs font-mono font-bold uppercase theme-text-muted tracking-wider">Repasar</span>
          </div>
          <h1 class="text-2xl sm:text-3xl font-display font-extrabold mt-1">
            ⚙️ Ajustes
          </h1>
          <p class="text-xs theme-text-muted mt-1">
            Configuración, instalación y asistente Nexus.
          </p>
        </div>

        <div class="grid grid-cols-1 sm:grid-cols-2 gap-3.5">

          <!-- 6. Ajustes del Sistema & Nube -->
          <div data-on-click="${accion('openSettings')}" class="p-4 sm:p-5 rounded-3xl theme-card border theme-border hover:brightness-110 text-left transition cursor-pointer flex items-start gap-4 group">
            <div class="w-12 h-12 rounded-2xl theme-card-subtle border theme-border flex items-center justify-center text-2xl shrink-0 group-hover:scale-105 transition">
              ⚙️
            </div>
            <div class="flex-1 min-w-0">
              <h3 class="font-display font-bold text-base">Ajustes y mi cuenta</h3>
              <p class="text-xs theme-text-muted mt-1">Tema, avisos, contraseña, sesiones y copias.</p>
            </div>
          </div>

          <!-- 6. Versión de Escritorio -->
          <div data-on-click="${accion('triggerDesktopInstall')}" class="pwa-install-only p-4 sm:p-5 rounded-3xl theme-card border theme-border hover:brightness-110 text-left transition cursor-pointer flex items-start gap-4 group">
            <div class="w-12 h-12 rounded-2xl bg-cyan-500/10 border border-cyan-500/30 flex items-center justify-center text-2xl shrink-0 group-hover:scale-105 transition">
              💻
            </div>
            <div class="flex-1 min-w-0">
              <h3 class="font-display font-bold text-base">Instalar en el ordenador</h3>
              <p class="text-xs theme-text-muted mt-1">Instalar Hive Brain como app independiente en Windows sin barras de navegador.</p>
            </div>
          </div>

          <!-- 7. Nexus IA -->
          <div data-on-click="${accion('openJarvis')}" class="p-4 sm:p-5 rounded-3xl theme-card border border-purple-500/30 hover:border-purple-500/60 text-left transition cursor-pointer flex items-start gap-4 group">
            <div class="w-12 h-12 rounded-2xl bg-purple-500/10 border border-purple-500/30 flex items-center justify-center text-2xl shrink-0 group-hover:scale-105 transition">
              🤖
            </div>
            <div class="flex-1 min-w-0">
              <div class="flex items-center justify-between">
                <h3 class="font-display font-bold text-base">Nexus IA</h3>
                
              </div>
              <p class="text-xs theme-text-muted mt-1">Habla o escribe: apunta, avisa y te ayuda a empezar.</p>
            </div>
          </div>

        </div>

        ${this.renderModulosAjustes()}
        ${this.renderAhorroAjustes()}
        ${this.renderLecturaAjustes()}
        ${this.renderExportarAjustes()}
        ${this.renderDiagnosticoAjustes()}
        ${this.renderServidorAjustes()}

      </div>
    `;
  },
});
