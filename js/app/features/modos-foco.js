'use strict';
// Modos de foco: abrir Ahora con un proyecto y Modo Una Sola Cosa.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // UN SOLO CAMINO PARA EL FOCO: AHORA
  // ==========================================
  // Abre Ahora con la tarea que toca en ese proyecto (o la indicada). Sin tareas, con su siguiente paso anotado.
  // recordar: añade una línea con lo último que se logró. empezar: pone el reloj en marcha.
  abrirEnAhora(projectId, { taskId = null, recordar = false, empezar = false } = {}) {
    const p = (this.state.projects || []).find(x => x.id === projectId && !x.inBaul);
    if (!p) return;
    const candidatas = this.ordenarPorEnergia(this.ahoraCandidates(p, this.getEnergyToday()));
    const tarea = candidatas.find(t => t.id === taskId) || candidatas[0] || null;
    this.selectedKanbanProjectId = p.id;
    this._ahoraProjectId = p.id;
    this.ahoraTareaElegida = { projectId: p.id, taskId: tarea ? tarea.id : null };
    this.ahoraOffset = 0;
    this._ahoraRecordar = recordar ? p.id : null;
    this.navigate('ahora');
    if (empezar && !this.timer.isRunning) {
      if (this.timer.modo === 'descanso') this._volverAFoco(); // un descanso en pausa no es el bloque que se pide
      this.ajustarTiempoATarea(tarea);
      this.startPauseTimer();
    }
  },

  // «Recordar dónde me quedé» del tablero
  recordarDondeQuede(projectId) {
    this.abrirEnAhora(projectId, { recordar: true });
  },

  // Botón de la «Sugerencia del día»: la misma tarea que propone Ahora, con el reloj en marcha
  empezarSugerencia(projectId, taskId) {
    this.abrirEnAhora(projectId, { taskId, empezar: true });
  },

  // ==========================================
  // MODO ONE THING (FILTRO DE RUIDO TDAH TOTAL)
  // ==========================================
  openOneThingMode(projectId = null, taskId = null) {
    let p = projectId ? this.state.projects.find(x => x.id === projectId) : this.state.projects.find(x => x.id === this.selectedKanbanProjectId) || this.state.projects.find(x => !x.inBaul);
    if (!p) return;

    let task = null;
    if (taskId && p.tasks) {
      task = p.tasks.find(x => x.id === taskId);
    }
    if (!task && p.tasks) {
      task = p.tasks.find(x => x.column === 'enfoco') || p.tasks.find(x => x.column === 'proximo') || p.tasks[0];
    }

    if (!task) {
      task = { id: this.uid(), title: p.nextAction || 'Micro-paso del proyecto', column: 'enfoco', isKickstart: true };
    }

    this.currentOneThingTask = { projectId: p.id, taskId: task.id, title: task.title, isKickstart: !!task.isKickstart };

    const overlay = document.getElementById('onething-overlay');
    const projectTag = document.getElementById('onething-project-tag');
    const taskTitle = document.getElementById('onething-task-title');
    const taskDesc = document.getElementById('onething-task-desc');
    const kickBadge = document.getElementById('onething-kickstart-badge');
    const progBar = document.getElementById('onething-progress-bar');

    if (projectTag) projectTag.textContent = `${p.emoji || '🎯'} ${p.name}`;
    if (taskTitle) taskTitle.textContent = task.title;
    if (taskDesc) {
      taskDesc.textContent = task.notes || (task.isKickstart ? '🚀 Primer paso: algo pequeño para arrancar en menos de 10 min.' : 'Mantén tu foco visual exclusivo en esta tarjeta para evitar sobrecarga.');
    }

    if (kickBadge) {
      if (task.isKickstart) kickBadge.classList.remove('hidden');
      else kickBadge.classList.add('hidden');
    }

    // Progreso visual fluido
    const tasks = p.tasks || [];
    const doneTasks = tasks.filter(t => t.column === 'victorias').length;
    const totalTasks = Math.max(1, tasks.length);
    const progressPct = Math.round((doneTasks / totalTasks) * 100);
    if (progBar) progBar.style.width = `${Math.max(15, progressPct)}%`;

    if (overlay) {
      overlay.classList.remove('hidden');
      overlay.classList.add('active');
    }
  },

  closeOneThingMode() {
    const overlay = document.getElementById('onething-overlay');
    if (overlay) {
      overlay.classList.remove('active');
      overlay.classList.add('hidden');
    }
    this.currentOneThingTask = null;
  },

  completeOneThing() {
    const cur = this.currentOneThingTask;
    if (cur) {
      const p = this.state.projects.find(x => x.id === cur.projectId);
      const t = (p?.tasks || []).find(x => x.id === cur.taskId);

      // Sonido y vibración solo si están activados en Ajustes (triggerDopamineReward hace lo mismo)
      if (t?.isBureaucratic && this.state.settings?.vibration && navigator.vibrate) {
        try { navigator.vibrate([120, 50, 160]); } catch (e) {}
      }
      // Recompensa (doble si es trámite), doneAt y Deshacer: js/app/views/hacer.js
      if (t) this.marcarHecha(cur.projectId, cur.taskId);

      // Animar barra al 100% momentáneamente
      const progBar = document.getElementById('onething-progress-bar');
      if (progBar) progBar.style.width = '100%';
    }

    setTimeout(() => {
      this.closeOneThingMode();
      this.render();
    }, 500);
  },

  postponeOneThing() {
    const cur = this.currentOneThingTask;
    this.closeOneThingMode();
    if (cur) {
      this.openCheckout(cur.projectId);
    }
  },

  freezeOneThing() {
    const cur = this.currentOneThingTask;
    if (cur) {
      this.moveTaskToColumn(cur.projectId, cur.taskId, 'congelador');
    }
    this.closeOneThingMode();
    this.showNotification('❄️ Tarea enviada al congelador para no saturar tu memoria de trabajo.', 'info');
  },

  triggerAIDeconstructFromOneThing() {
    const cur = this.currentOneThingTask;
    if (!cur) return;
    this.closeOneThingMode();
    this.openDeconstructModal(cur.projectId, cur.title);
  },

  breakdownTaskWithAI(taskTitle, projectId) {
    const title = taskTitle ? decodeURIComponent(taskTitle) : '';
    this.openDeconstructModal(projectId, title);
  },
});
