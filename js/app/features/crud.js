'use strict';
// Checkout, captura rápida y altas/ediciones de proyectos, pensamientos y tareas.
// Métodos de NexusHiveBrainApp (la clase base está en js/app.js).

defineAppMethods({

  // ==========================================
  // PROTOCOLO DE CIERRE (CHECKOUT)
  // ==========================================
  openCheckout(projectId) {
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;

    document.getElementById('checkout-project-id').value = p.id;
    document.getElementById('checkout-project-badge').textContent = `${p.emoji || '🎯'} ${p.name}`;
    document.getElementById('checkout-achievement').value = '';
    document.getElementById('checkout-next-action').value = p.nextAction || '';
    document.getElementById('checkout-action-type').value = p.nextActionType || 'hacer';
    document.getElementById('checkout-energy').value = p.energy || 'media';

    document.querySelectorAll('input[name="checkout-status"]').forEach(r => {
      r.checked = (r.value === p.status);
    });

    this.openModal('modal-checkout');
  },

  submitCheckout(e) {
    e.preventDefault();
    const projectId = document.getElementById('checkout-project-id').value;
    const achievement = document.getElementById('checkout-achievement').value.trim();
    const nextAction = document.getElementById('checkout-next-action').value.trim();
    const actionType = document.getElementById('checkout-action-type').value;
    const energy = document.getElementById('checkout-energy').value;
    const p = this.state.projects.find(x => x.id === projectId);
    if (!p) return;
    // Sin estado elegido (p. ej. el proyecto era «Idea»), el estado no cambia. Antes esto rompía al guardar.
    const status = document.querySelector('input[name="checkout-status"]:checked')?.value || p.status || 'activo';
    if (status === 'en_ejecucion' && p.status !== 'en_ejecucion'
        && (this.state.projects || []).filter(x => !x.inBaul && x.status === 'en_ejecucion' && x.id !== p.id).length >= 3) {
      this.avisar('Ya hay 3 proyectos en marcha. Elige «Activo» o pasa otro a pausa antes.');
      return;
    }

    const newLog = {
      id: this.uid(),
      date: new Date().toISOString(),
      achievement: achievement,
      nextStep: nextAction,
      energy: energy,
      duration: 25
    };

    if (!p.logs) p.logs = [];
    p.logs.unshift(newLog);

    p.nextAction = nextAction;
    p.nextActionType = actionType;
    p.energy = energy;
    p.status = status;
    p.lastActivity = p.updatedAt = new Date().toISOString(); // sin red, el sync sube el proyecto con su sesión

    this.saveState();
    this.closeModal('modal-checkout');
    this.triggerDopamineReward();
    this.render();

    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/projects/${projectId}/checkout`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: newLog.id, // el mismo id en los dos lados: el sync no la duplica
          achievement: achievement,
          nextStep: nextAction,
          nextActionType: actionType,
          energy: energy,
          status: status,
          duration: 25
        })
      }).catch(() => {});
    }
  },

  // La captura rápida (Ctrl+K) vive en js/app/features/captura-universal.js

  // ==========================================
  // PROJECT CRUD
  // ==========================================
  openProjectModal(projectId = null) {
    const titleEl = document.getElementById('project-modal-title');
    const deleteBtn = document.getElementById('btn-delete-project');
    const plantillaBtn = document.getElementById('btn-plantilla-project');
    if (plantillaBtn) plantillaBtn.classList.toggle('hidden', !projectId);

    if (projectId) {
      const p = this.state.projects.find(x => x.id === projectId);
      if (!p) return;
      titleEl.textContent = 'Editar Proyecto';
      document.getElementById('project-form-id').value = p.id;
      document.getElementById('project-form-emoji').value = p.emoji || '⚡';
      document.getElementById('project-form-name').value = p.name || '';
      document.getElementById('project-form-objective').value = p.objective || '';
      document.getElementById('project-form-description').value = p.description || '';
      document.getElementById('project-form-next-action').value = p.nextAction || '';
      document.getElementById('project-form-keywords').value = p.keywords || '';
      document.getElementById('project-form-status').value = p.status || 'activo';
      document.getElementById('project-form-energy').value = p.energy || 'media';
      document.getElementById('project-form-ambito').value = ContextoCore.limpiar(p.ambito);
      this.selectProjectColor(p.color || '#10b981');
      deleteBtn.classList.remove('hidden');
    } else {
      titleEl.textContent = 'Nuevo Proyecto';
      document.getElementById('project-form-id').value = '';
      document.getElementById('project-form-emoji').value = '⚡';
      document.getElementById('project-form-name').value = '';
      document.getElementById('project-form-objective').value = '';
      document.getElementById('project-form-description').value = '';
      document.getElementById('project-form-next-action').value = '';
      document.getElementById('project-form-keywords').value = '';
      document.getElementById('project-form-status').value = 'activo';
      document.getElementById('project-form-energy').value = 'media';
      document.getElementById('project-form-ambito').value = '';
      this.selectProjectColor('#10b981');
      deleteBtn.classList.add('hidden');
    }
    // Plantillas: solo al crear. Tres primeros pasos para no empezar en blanco.
    this.elegirPlantillaProyecto(projectId ? null : 'vacio');

    // Crear: solo nombre y primer paso a la vista. Editar: los detalles abiertos.
    const mas = document.getElementById('project-form-mas');
    if (mas) mas.open = !!projectId;
    this.updateProjectFormPreview();
    this.openModal('modal-project');
    // Editar: el cursor va al nombre, que es lo que más se cambia
    if (projectId) setTimeout(() => document.getElementById('project-form-name')?.focus(), 80);
  },

  submitProjectForm(e) {
    e.preventDefault();
    const id = document.getElementById('project-form-id').value;
    // Un emoji (o dos símbolos como mucho): el campo es texto libre
    const emoji = this.primerGrafema(document.getElementById('project-form-emoji').value.trim()) || '⚡';
    const name = document.getElementById('project-form-name').value.trim();
    const color = this.colorSeguro(document.getElementById('project-form-color').value);
    const objective = document.getElementById('project-form-objective').value.trim();
    const description = document.getElementById('project-form-description').value.trim();
    const nextAction = document.getElementById('project-form-next-action').value.trim();
    const status = document.getElementById('project-form-status').value;
    const energy = document.getElementById('project-form-energy').value;
    const ambito = ContextoCore.limpiar(document.getElementById('project-form-ambito').value);
    const keywords = document.getElementById('project-form-keywords').value
      .split(',').map(k => k.trim()).filter(Boolean).join(', ');

    // Límite TDAH: Máximo 3 proyectos "en_ejecucion" simultáneamente
    if (status === 'en_ejecucion') {
      const currentExecution = (this.state.projects || []).filter(p => !p.inBaul && p.status === 'en_ejecucion' && p.id !== id);
      if (currentExecution.length >= 3) {
        this.avisar('Ya hay 3 proyectos en marcha. Pasa uno a «Activo» o a «En pausa» antes.');
        return;
      }
    }

    if (id) {
      const p = this.state.projects.find(x => x.id === id);
      if (p) {
        p.emoji = emoji;
        p.name = name;
        p.color = color;
        p.objective = objective;
        p.description = description;
        p.nextAction = nextAction;
        p.updatedAt = new Date().toISOString();
        p.status = status;
        p.energy = energy;
        p.keywords = keywords;
        p.ambito = ambito; // '' (no null): así el servidor también lo quita

        if (this.backendAvailable) {
          fetch(`${this.API_BASE}/projects/${id}`, {
            method: 'PUT',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(p)
          }).catch(() => {});
        }
      }
    } else {
      const newProject = {
        id: this.uid(),
        name: name,
        emoji: emoji,
        color: color,
        objective: objective,
        description: description,
        nextAction: nextAction,
        nextActionType: 'hacer',
        status: status,
        energy: energy,
        keywords: keywords,
        ambito: ambito,
        lastActivity: new Date().toISOString(),
        logs: [],
        // El primer paso solo se convierte en tarea si se escribió (nada de tareas de relleno);
        // con plantilla, sus pasos van detrás y el primero (o el escrito) queda primero en Siguiente
        tasks: this.tareasDePlantilla(nextAction)
      };
      this.state.projects.unshift(newProject);

      if (this.backendAvailable) {
        fetch(`${this.API_BASE}/projects`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(newProject)
        }).catch(() => {});
      }
    }

    this.saveState();
    this.closeModal('modal-project');
    this.render();
    this.showToast(id ? `✓ ${emoji} ${name} actualizado` : `✓ ${emoji} ${name} creado`);
  },

  // Fila de plantillas del formulario de proyecto (null la oculta: al editar no se ofrecen)
  elegirPlantillaProyecto(id) {
    const caja = document.getElementById('project-form-plantillas');
    const campo = document.getElementById('project-form-plantilla');
    if (!caja || !campo) return;
    caja.classList.toggle('hidden', id === null);
    if (id === null) { campo.value = 'vacio'; return; }
    const elegida = ProyectosCore.plantilla(id);
    const anterior = ProyectosCore.plantilla(campo.value);
    campo.value = elegida.id;
    const lista = document.getElementById('project-form-plantillas-lista');
    if (lista) {
      lista.innerHTML = ProyectosCore.PLANTILLAS.map(t => html`<button type="button" data-on-click="${accion('elegirPlantillaProyecto', t.id)}"
          aria-pressed="${String(t.id === elegida.id)}"
          class="min-h-[40px] px-3 rounded-xl border text-xs font-semibold ${t.id === elegida.id ? 'border-brand-500 bg-brand-500/10' : 'theme-card-subtle theme-border'}">${t.icon} ${t.label}</button>`).join('');
    }
    const pasos = document.getElementById('project-form-plantilla-pasos');
    if (pasos) pasos.textContent = elegida.pasos.length ? `Empieza con: ${elegida.pasos.join(' · ')}` : '';
    // El emoji de la plantilla solo si no se cambió a mano
    const emoji = document.getElementById('project-form-emoji');
    if (emoji && elegida.emoji && (emoji.value === '⚡' || emoji.value === (anterior.emoji || '⚡'))) emoji.value = elegida.emoji;
    if (emoji && !elegida.emoji && anterior.emoji && emoji.value === anterior.emoji) emoji.value = '⚡';
    this.updateProjectFormPreview();
  },

  tareasDePlantilla(primerPaso) {
    const plantilla = ProyectosCore.plantilla(document.getElementById('project-form-plantilla')?.value);
    const ahora = new Date().toISOString();
    const titulos = [primerPaso, ...plantilla.pasos].filter(Boolean)
      .filter((t, i, todos) => todos.findIndex(x => x.toLowerCase() === t.toLowerCase()) === i);
    return titulos.map((title, i) => ({
      id: this.uid(), title, column: 'proximo', effort: 'S', rank: (i + 1) * 10,
      isBureaucratic: !!plantilla.tramite, createdAt: ahora
    }));
  },

  // Un solo emoji aunque sea compuesto (👨‍👩‍👧, 🏳️‍🌈): cortar por puntos de código los rompía
  primerGrafema(texto) {
    const t = String(texto || '');
    if (!t) return '';
    if (typeof Intl !== 'undefined' && typeof Intl.Segmenter === 'function') {
      const primero = new Intl.Segmenter(undefined, { granularity: 'grapheme' }).segment(t)[Symbol.iterator]().next();
      return primero.done ? '' : primero.value.segment;
    }
    return Array.from(t).slice(0, 2).join('');
  },

  async deleteCurrentProject() {
    const id = document.getElementById('project-form-id').value;
    if (!id) return;
    if (await this.deleteProject(id)) this.closeModal('modal-project');
  },

  // También lo usa el botón 🗑️ de los proyectos del Baúl.
  // Sin pregunta previa: se borra al momento y el aviso ofrece «Deshacer» unos segundos.
  async deleteProject(id) {
    const idx = (this.state.projects || []).findIndex(x => x.id === id);
    if (idx < 0) return false;
    const p = this.state.projects[idx];
    const cascaron = p.inBaul && this._baulSellos ? this._baulSellos.get(p.id) || null : null;
    this.state.projects = this.state.projects.filter(x => x.id !== id);
    if (this.selectedKanbanProjectId === id) this.selectedKanbanProjectId = null;
    if (this.hacerProjectFilter === id) this.hacerProjectFilter = 'all';
    this.saveState();
    this.render();
    this.borrarEnServidorDiferido('project', id);
    this.showToast(`🗑️ Proyecto borrado: ${String(p.name || '').slice(0, 30)}`, () => {
      // Si el Baúl se cerró solo entre medias, el proyecto abierto ya no se puede volver a cifrar:
      // se devuelve su versión cifrada (la del momento de borrar). Sin ella, se avisa y no se pierde en claro.
      let vuelve = p;
      if (p.inBaul && p._abierto && typeof this.baulAbierto === 'function' && !this.baulAbierto()) {
        if (!cascaron) { this.avisar('El Baúl se cerró y este borrado ya no se puede deshacer.'); return; }
        vuelve = cascaron;
      }
      this.cancelPendingDelete(id);
      this.state.projects.splice(Math.min(idx, this.state.projects.length), 0, vuelve);
      this.saveState();
      this.render();
    }, 'Deshacer');
    return true;
  },

  // Encola el borrado y lo manda al servidor cuando ya no se puede deshacer (el aviso dura 6 s).
  // Si la app se cierra antes, la cola se vacía en la siguiente sincronización.
  // notBefore: un sync en mitad del plazo no lo manda antes de tiempo (si no, «Deshacer» ya no serviría).
  borrarEnServidorDiferido(kind, id, ms = 7000) {
    if (!Array.isArray(this.state.pendingDeletes)) this.state.pendingDeletes = [];
    const notBefore = new Date(Date.now() + ms).toISOString();
    const previo = this.state.pendingDeletes.find(d => d.kind === kind && d.id === id);
    if (previo) previo.notBefore = notBefore;
    else this.state.pendingDeletes.push({ kind, id, at: new Date().toISOString(), notBefore });
    this.saveState();
    setTimeout(() => {
      if (this.isPendingDelete(kind, id) && this.backendAvailable) this.flushDeletionQueue();
    }, ms + 50);
  },

  // ==========================================
  // GESTIÓN DE EJECUCIÓN VS ACTIVO (MÁX 3 EJECUCIÓN)
  // ==========================================
  promoteToEjecucion(projectId) {
    const enEjecucion = (this.state.projects || []).filter(p => p.status === 'en_ejecucion');
    if (enEjecucion.length >= 3) {
      this.showToast('Ya hay 3 proyectos en marcha. Pasa uno a Activo o a pausa primero.');
      return;
    }
    const p = (this.state.projects || []).find(x => x.id === projectId);
    if (p) {
      p.status = 'en_ejecucion';
      this.saveState();
      this.render();
      p.updatedAt = new Date().toISOString();
      this.saveState();
      this.showToast(`🔥 ${p.name} ahora está en marcha`);
    }
  },

  demoteToActivo(projectId) {
    const p = (this.state.projects || []).find(x => x.id === projectId);
    if (p) {
      p.status = 'activo';
      p.updatedAt = new Date().toISOString();
      this.saveState();
      this.render();
      this.showToast(`⚡ ${p.name} ahora está activo`);
    }
  },

  // ==========================================
  // PENSADERO CRUD (EDITAR / BORRAR PENSAMIENTOS)
  // ==========================================
  openEditThoughtModal(id) {
    const item = this.getPensaderoItem(id);
    if (!item) return;

    document.getElementById('edit-thought-id').value = item.id;
    const contenido = document.getElementById('edit-thought-content');
    contenido.value = item.content || '';
    // Borrador de lo que se estaba cambiando (no para lo del Baúl: no se guarda nada en claro)
    contenido.removeAttribute('data-borrador');
    if (!item.inBaul && typeof HBBorradores !== 'undefined') {
      const clave = `pensamiento:${item.id}`;
      contenido.setAttribute('data-borrador', clave);
      const borrador = HBBorradores.leer(clave);
      if (borrador && borrador !== contenido.value) {
        contenido.value = borrador;
        this.showToast('✍️ Recuperé lo que estabas cambiando sin guardar.');
      } else if (borrador) HBBorradores.borrar(clave);
    }
    document.getElementById('edit-thought-category').value = item.category || 'humo_general';
    document.getElementById('edit-thought-weight').value = item.cognitiveWeight || 'medio';
    document.getElementById('edit-thought-contact').value = item.contactName || '';
    document.getElementById('edit-thought-amount').value = item.amount || '';
    document.getElementById('edit-thought-pinned').checked = !!item.isPinned;
    document.getElementById('edit-thought-resolved').checked = !!item.isResolved;

    this.openModal('modal-edit-thought');
  },

  saveThoughtEdit(e) {
    e.preventDefault();
    const id = document.getElementById('edit-thought-id').value;
    const content = document.getElementById('edit-thought-content').value.trim();
    const category = document.getElementById('edit-thought-category').value;
    const weight = document.getElementById('edit-thought-weight').value;
    const contact = document.getElementById('edit-thought-contact').value.trim();
    const amount = document.getElementById('edit-thought-amount').value.trim();
    const isPinned = document.getElementById('edit-thought-pinned').checked;
    const isResolved = document.getElementById('edit-thought-resolved').checked;

    if (!content) return;

    const item = this.getPensaderoItem(id);
    if (typeof HBBorradores !== 'undefined') HBBorradores.borrar(`pensamiento:${id}`);
    if (item) {
      item.content = content;
      item.category = category;
      item.cognitiveWeight = weight;
      item.contactName = contact || null;
      item.amount = amount || null;
      item.isPinned = isPinned;
      item.isResolved = isResolved;
      item.updatedAt = new Date().toISOString();

      this.saveState();
      this.closeModal('modal-edit-thought');
      this.showToast('✓ Pensamiento actualizado');
      this.render();
    }
  },

  // «Cancelar» descarta lo cambiado; cerrar con ✕, Esc o tocando fuera lo guarda como borrador
  descartarEdicionPensamiento() {
    const id = document.getElementById('edit-thought-id').value;
    if (id && typeof HBBorradores !== 'undefined') HBBorradores.borrar(`pensamiento:${id}`);
    this.closeModal('modal-edit-thought');
  },

  deletePensaderoFromEditModal() {
    const id = document.getElementById('edit-thought-id').value;
    if (!id) return;
    if (typeof HBBorradores !== 'undefined') HBBorradores.borrar(`pensamiento:${id}`);
    this.closeModal('modal-edit-thought');
    this.deletePensaderoItem(id);
  },

  // ==========================================
  // TASK CRUD (CREAR / EDITAR / BORRAR TAREAS)
  // ==========================================
  openCreateTaskModal(projectId = null, columnKey = 'proximo') {
    // Lo del Baúl no se ofrece: una tarea creada ahí entraría en un proyecto cifrado sin que se note
    const projects = (this.state.projects || []).filter(p => !p.inBaul);
    if (projects.length === 0) {
      this.avisar('Primero crea un proyecto para poder añadir tareas.');
      this.openProjectModal();
      return;
    }

    const projSelect = document.getElementById('add-task-project-id');
    if (projSelect) {
      projSelect.innerHTML = projects.map(p => `
        <option value="${this.escapeHtml(p.id)}" ${(projectId === p.id || (!projectId && p.id === this.selectedKanbanProjectId)) ? 'selected' : ''}>
          ${this.escapeHtml(p.emoji || '📁')} ${this.escapeHtml(p.name)}
        </option>
      `).join('');
    }

    document.getElementById('add-task-title').value = '';
    document.getElementById('add-task-column').value = columnKey || 'proximo';
    document.getElementById('add-task-effort').value = 'S';
    document.getElementById('add-task-is-bureaucratic').checked = false;
    document.getElementById('add-task-notes').value = '';
    document.getElementById('add-task-due').value = '';
    const limiteNuevo = /** @type {HTMLInputElement|null} */ (document.getElementById('add-task-deadline'));
    if (limiteNuevo) limiteNuevo.value = '';

    this.openModal('modal-add-task');
    setTimeout(() => document.getElementById('add-task-title')?.focus(), 100);
  },

  submitCreateTask(e) {
    e.preventDefault();
    const projId = document.getElementById('add-task-project-id').value;
    const title = document.getElementById('add-task-title').value.trim();
    const column = document.getElementById('add-task-column').value;
    const effort = document.getElementById('add-task-effort').value;
    const isBureaucratic = document.getElementById('add-task-is-bureaucratic').checked;
    const notes = document.getElementById('add-task-notes').value.trim();
    const dueAt = this.dueFromInput(document.getElementById('add-task-due').value);
    const deadline = ProyectosCore.limpiarLimite(/** @type {HTMLInputElement|null} */ (document.getElementById('add-task-deadline'))?.value);

    if (!title) return;

    const project = (this.state.projects || []).find(p => p.id === projId);
    if (!project) return;

    if (column === 'enfoco' && this.focoLleno()) {
      this.openModal('modal-wip-warning');
      return;
    }

    const newTask = {
      id: this.uid(),
      title: title,
      column: column,
      effort: effort,
      isBureaucratic: isBureaucratic,
      notes: notes || null,
      dueAt,
      deadline,
      createdAt: new Date().toISOString()
    };

    if (!project.tasks) project.tasks = [];
    project.tasks.push(newTask);
    this.sincronizarAvisosTarea(null, newTask);
    this.saveState();
    this.closeModal('modal-add-task');
    this.showToast('✓ Tarea agregada con éxito');
    this.render();

    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/projects/${projId}/tasks`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(newTask)
      }).catch(() => {});
    }
  },

  openEditTaskModal(projectId, taskId) {
    const project = (this.state.projects || []).find(p => p.id === projectId);
    if (!project) return;
    const task = (project.tasks || []).find(t => t.id === taskId);
    if (!task) return;

    const projects = (this.state.projects || []).filter(p => !p.inBaul || p.id === projectId);
    const projSelect = document.getElementById('edit-task-project-id');
    if (projSelect) {
      projSelect.innerHTML = projects.map(p => `
        <option value="${this.escapeHtml(p.id)}" ${p.id === projectId ? 'selected' : ''}>
          ${this.escapeHtml(p.emoji || '📁')} ${this.escapeHtml(p.name)}
        </option>
      `).join('');
    }

    document.getElementById('edit-task-original-project-id').value = projectId;
    document.getElementById('edit-task-id').value = task.id;
    document.getElementById('edit-task-title').value = task.title || '';
    document.getElementById('edit-task-column').value = task.column || 'buzon';
    document.getElementById('edit-task-effort').value = task.effort || 'M';
    document.getElementById('edit-task-is-bureaucratic').checked = !!task.isBureaucratic;
    document.getElementById('edit-task-notes').value = task.notes || '';
    document.getElementById('edit-task-code').value = task.codeSnippet || '';
    document.getElementById('edit-task-due').value = this.dueToInput(task.dueAt);
    const limiteEl = /** @type {HTMLInputElement|null} */ (document.getElementById('edit-task-deadline'));
    if (limiteEl) limiteEl.value = ProyectosCore.limpiarLimite(task.deadline) || '';
    // Más opciones: enlace, repetir y a quién se espera (plegadas si están vacías)
    document.getElementById('edit-task-link').value = task.link || '';
    document.getElementById('edit-task-repeat').value = ProyectosCore.REPETICIONES[task.repeat] ? task.repeat : '';
    document.getElementById('edit-task-waiting').value = task.waitingFor || '';
    document.getElementById('edit-task-followup').value = this.dueToInput(task.followUpAt);
    const mas = document.getElementById('edit-task-mas');
    if (mas) mas.open = !!(task.link || task.repeat || task.waitingFor || task.followUpAt);
    const stepInput = document.getElementById('edit-task-step-input');
    if (stepInput) stepInput.value = '';
    this.cargarPasosEdicion(task);

    this.openModal('modal-edit-task');
  },

  saveTaskEdit(e) {
    e.preventDefault();
    const origProjId = document.getElementById('edit-task-original-project-id').value;
    const newProjId = document.getElementById('edit-task-project-id').value;
    const taskId = document.getElementById('edit-task-id').value;
    const title = document.getElementById('edit-task-title').value.trim();
    const column = document.getElementById('edit-task-column').value;
    const effort = document.getElementById('edit-task-effort').value;
    const isBureaucratic = document.getElementById('edit-task-is-bureaucratic').checked;
    const notes = document.getElementById('edit-task-notes').value.trim();
    const codeSnippet = document.getElementById('edit-task-code').value.trim();
    const dueAt = this.dueFromInput(document.getElementById('edit-task-due').value);
    const deadline = ProyectosCore.limpiarLimite(/** @type {HTMLInputElement|null} */ (document.getElementById('edit-task-deadline'))?.value);
    const linkEscrito = document.getElementById('edit-task-link').value.trim();
    const link = ProyectosCore.enlaceSeguro(linkEscrito);
    const repeatSel = document.getElementById('edit-task-repeat').value;
    const repeat = ProyectosCore.REPETICIONES[repeatSel] ? repeatSel : null;
    const waitingFor = document.getElementById('edit-task-waiting').value.trim().slice(0, 120) || null;
    const followUpAt = this.dueFromInput(document.getElementById('edit-task-followup').value);

    if (!title) return;
    if (linkEscrito && !link) {
      this.avisar('El enlace tiene que ser una dirección web (https://…).');
      return;
    }

    const origProject = (this.state.projects || []).find(p => p.id === origProjId);
    if (!origProject) return;

    const targetProject = (this.state.projects || []).find(p => p.id === newProjId) || origProject;

    // Límite de foco: cuenta todas las tareas en foco de la cuenta, menos esta
    if (column === 'enfoco' && this.focoLleno(taskId)) {
      this.openModal('modal-wip-warning');
      return;
    }

    const taskIndex = (origProject.tasks || []).findIndex(t => t.id === taskId);
    if (taskIndex === -1) return;

    const task = origProject.tasks[taskIndex];
    const antes = { ...task }; // para mover o quitar sus avisos al final
    const columnaAntes = task.column;
    // «Hecho» elegido en el selector pasa por marcarHecha (recompensa, doneAt, repetir y Deshacer)
    const marcarComoHecha = column === 'victorias' && columnaAntes !== 'victorias';
    task.title = title;
    task.column = marcarComoHecha ? columnaAntes : column;
    if (columnaAntes === 'victorias' && column !== 'victorias') task.doneAt = null;
    task.effort = effort;
    task.isBureaucratic = isBureaucratic;
    task.notes = notes || null;
    task.codeSnippet = codeSnippet || null;
    // Un paso escrito y sin pulsar Enter también cuenta
    const pendiente = (document.getElementById('edit-task-step-input')?.value || '').trim();
    task.steps = PasosCore.normalizar([...(this._editSteps || []), ...(pendiente ? [{ text: pendiente }] : [])]);
    task.dueAt = dueAt;
    task.deadline = deadline;
    task.link = link;
    task.repeat = repeat;
    task.waitingFor = waitingFor;
    task.followUpAt = followUpAt;
    task.updatedAt = new Date().toISOString();
    // Fecha nueva, cambiada o borrada (y título nuevo) → mover o quitar sus avisos push
    this.sincronizarAvisosTarea(antes, task);

    // Si cambió de proyecto asignado:
    if (origProjId !== newProjId) {
      origProject.tasks.splice(taskIndex, 1);
      if (!targetProject.tasks) targetProject.tasks = [];
      targetProject.tasks.push(task);
    }

    this.saveState();
    this.closeModal('modal-edit-task');
    this.render();

    // Antes los cambios de la tarea solo llegaban al servidor con la sincronización completa.
    // Los campos vacíos van como null: el servidor los quita (antes volvía el texto viejo con el sync).
    const { id: _id, ...campos } = task;
    for (const k of ['notes', 'codeSnippet', 'dueAt', 'deadline', 'link', 'repeat', 'waitingFor', 'followUpAt', 'doneAt']) {
      if (campos[k] === undefined || campos[k] === '') campos[k] = null;
    }
    if (marcarComoHecha) delete campos.column; // la columna la manda marcarHecha (evita dos PUT cruzados)
    this.enviarTarea(task, campos); // el cambio de proyecto lo lleva la sincronización (projectId es reservado)

    if (marcarComoHecha) this.marcarHecha(targetProject.id, task.id);
    else this.showToast('✓ Tarea actualizada');
  },

  // «📑 Usar como plantilla»: proyecto nuevo con lo pendiente de este (todo en Siguiente, pasos sin marcar)
  usarProyectoComoPlantilla() {
    const id = /** @type {HTMLInputElement|null} */ (document.getElementById('project-form-id'))?.value;
    const origen = (this.state.projects || []).find(p => p.id === id);
    if (!origen) return;
    const nuevo = ProyectosCore.copiaComoPlantilla(origen, () => this.uid(), Date.now());
    this.state.projects.unshift(nuevo);
    if (this.backendAvailable) {
      fetch(`${this.API_BASE}/projects`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(nuevo) }).catch(() => {});
    }
    this.saveState();
    this.closeModal('modal-project');
    this.render();
    this.showToast(`📑 ${nuevo.emoji} ${nuevo.name} creado con ${nuevo.tasks.length} tarea${nuevo.tasks.length === 1 ? '' : 's'}`, () => this.openProjectModal(nuevo.id), 'Renombrar');
  },

  deleteTaskFromEditModal() {
    const origProjId = document.getElementById('edit-task-original-project-id').value;
    const taskId = document.getElementById('edit-task-id').value;
    if (!origProjId || !taskId) return;
    this.closeModal('modal-edit-task');
    this.deleteTask(origProjId, taskId);
  },
});
