'use strict';

(function () {
  const messageList = document.getElementById('message-list');
  const emptyState = document.getElementById('empty-state');
  const totalCount = document.getElementById('total-count');
  const liveDot = document.getElementById('live-dot');
  const liveStatus = document.getElementById('live-status');
  const adminToast = document.getElementById('admin-toast');

  const exportJsonBtn = document.getElementById('export-json-btn');
  const importJsonBtn = document.getElementById('import-json-btn');
  const importJsonInput = document.getElementById('import-json-input');
  const resetJsonBtn = document.getElementById('reset-json-btn');

  const deleteModal = document.getElementById('delete-modal');
  const modalMessagePreview = document.getElementById('modal-message-preview');
  const modalAuthorPreview = document.getElementById('modal-author-preview');
  const cancelDeleteBtn = document.getElementById('cancel-delete-btn');
  const confirmDeleteBtn = document.getElementById('confirm-delete-btn');
  const starCanvas = document.getElementById('starfield');
  const store = window.AnonimStore;

  let messages = [];
  let pendingMessages = null;
  let isDragging = false;
  let draggedId = null;
  let deleteTarget = null;
  let toastTimer = null;
  let isSavingOrder = false;

  function initStarfield() {
    if (!starCanvas) return;
    const ctx = starCanvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let stars = [];

    function resize() {
      const dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      starCanvas.width = Math.floor(width * dpr);
      starCanvas.height = Math.floor(height * dpr);
      starCanvas.style.width = `${width}px`;
      starCanvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);

      stars = Array.from({ length: 85 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.55 + Math.random() * 1.2,
        vy: 0.02 + Math.random() * 0.08,
        alpha: 0.16 + Math.random() * 0.45,
        phase: Math.random() * Math.PI * 2,
        speed: 0.008 + Math.random() * 0.02
      }));
    }

    let tick = 0;
    function draw() {
      tick += 1;
      ctx.clearRect(0, 0, width, height);
      for (const s of stars) {
        const twinkle = prefersReducedMotion ? 1 : 0.55 + 0.45 * Math.sin(tick * s.speed + s.phase);
        ctx.fillStyle = `rgba(255, 255, 255, ${s.alpha * twinkle})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();
        if (!prefersReducedMotion) {
          s.y -= s.vy;
          if (s.y < -3) s.y = height + 3;
        }
      }
      if (!prefersReducedMotion) {
        requestAnimationFrame(draw);
      }
    }

    resize();
    window.addEventListener('resize', resize);
    draw();
  }

  function showToast(text, type) {
    if (!adminToast) return;
    adminToast.textContent = text;
    adminToast.hidden = false;
    adminToast.classList.remove('is-success', 'is-error');
    if (type === 'success') adminToast.classList.add('is-success');
    if (type === 'error') adminToast.classList.add('is-error');

    if (toastTimer) clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      adminToast.hidden = true;
    }, 3200);
  }

  function setLiveState(state) {
    liveDot.classList.remove('is-connected', 'is-offline');
    if (state === 'connected') {
      liveDot.classList.add('is-connected');
      liveStatus.textContent = 'Live (Server)';
      if (resetJsonBtn) resetJsonBtn.hidden = true;
    } else if (state === 'static') {
      liveDot.classList.add('is-connected');
      liveStatus.textContent = 'Mode GitHub Pages (Sync Tab)';
      if (resetJsonBtn) resetJsonBtn.hidden = false;
    } else if (state === 'offline') {
      liveDot.classList.add('is-offline');
      liveStatus.textContent = 'Terputus';
    } else {
      liveStatus.textContent = 'Menghubungkan...';
    }
  }

  function formatTimestamp(isoString) {
    if (!isoString) return '';
    const date = new Date(isoString);
    if (Number.isNaN(date.getTime())) return '';
    try {
      return new Intl.DateTimeFormat('id-ID', {
        day: '2-digit',
        month: 'short',
        year: 'numeric',
        hour: '2-digit',
        minute: '2-digit'
      }).format(date);
    } catch {
      return date.toLocaleString();
    }
  }

  function clearDragIndicators() {
    const cards = messageList.querySelectorAll('.msg-card');
    for (const card of cards) {
      card.classList.remove('drag-over-top', 'drag-over-bottom', 'dragging');
    }
  }

  function openDeleteModal(item) {
    deleteTarget = item;
    modalMessagePreview.textContent = String(item.message || '');
    modalAuthorPreview.textContent = `- ${String(item.name || '')} -`;
    deleteModal.hidden = false;
    confirmDeleteBtn.focus();
  }

  function closeDeleteModal() {
    deleteTarget = null;
    deleteModal.hidden = true;
    confirmDeleteBtn.disabled = false;
    confirmDeleteBtn.textContent = 'Ya, Hapus';
  }

  async function persistOrder(nextMessages, successMessage) {
    if (isSavingOrder) return;
    isSavingOrder = true;

    const previous = messages.slice();
    const orderedIds = nextMessages.map((item) => item.id);
    messages = nextMessages;
    renderList();

    try {
      const data = await store.reorderMessages(orderedIds);
      if (!data || !data.ok) {
        messages = previous;
        renderList();
        showToast((data && data.error) || 'Gagal menyimpan urutan baru.', 'error');
        return;
      }
      if (Array.isArray(data.messages)) {
        messages = data.messages;
        renderList();
      }
      if (successMessage) {
        showToast(successMessage, 'success');
      }
    } catch {
      messages = previous;
      renderList();
      showToast('Koneksi gagal saat menyimpan urutan.', 'error');
    } finally {
      isSavingOrder = false;
    }
  }

  function moveItemToTop(id) {
    const index = messages.findIndex((item) => item.id === id);
    if (index <= 0) return;
    const next = messages.slice();
    const [picked] = next.splice(index, 1);
    next.unshift(picked);
    persistOrder(next, `Pesan - ${picked.name} - dipindah ke paling atas.`);
  }

  function moveItemByOffset(id, offset) {
    const index = messages.findIndex((item) => item.id === id);
    if (index === -1) return;
    const targetIndex = index + offset;
    if (targetIndex < 0 || targetIndex >= messages.length) return;
    const next = messages.slice();
    const temp = next[index];
    next[index] = next[targetIndex];
    next[targetIndex] = temp;
    persistOrder(next, 'Urutan pesan berhasil diperbarui.');
  }

  function createButton(label, className, title, onClick, disabled) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = className;
    btn.textContent = label;
    btn.title = title;
    btn.disabled = Boolean(disabled);
    btn.addEventListener('click', onClick);
    return btn;
  }

  function buildCard(item, index) {
    const isTop = index === 0;
    const isLast = index === messages.length - 1;

    const card = document.createElement('article');
    card.className = isTop ? 'msg-card is-top' : 'msg-card';
    card.draggable = true;
    card.dataset.id = item.id;

    const handleCol = document.createElement('div');
    handleCol.className = 'msg-handle-col';

    const handle = document.createElement('span');
    handle.className = 'drag-handle';
    handle.title = 'Seret untuk mengubah urutan';
    handle.setAttribute('aria-hidden', 'true');
    handle.textContent = '⠿';

    const orderBadge = document.createElement('span');
    orderBadge.className = 'order-badge';
    orderBadge.textContent = `#${index + 1}`;

    handleCol.appendChild(handle);
    handleCol.appendChild(orderBadge);

    const body = document.createElement('div');
    body.className = 'msg-body';

    const metaTop = document.createElement('div');
    metaTop.className = 'msg-meta-top';

    if (isTop) {
      const topPill = document.createElement('span');
      topPill.className = 'top-pill';
      topPill.textContent = '★ TAMPIL DI LAYAR (PALING ATAS)';
      metaTop.appendChild(topPill);
    }

    const authorTag = document.createElement('span');
    authorTag.className = 'msg-author-tag';
    authorTag.textContent = `- ${String(item.name || '')} -`;
    metaTop.appendChild(authorTag);

    const formattedTime = formatTimestamp(item.createdAt);
    if (formattedTime) {
      const timeEl = document.createElement('span');
      timeEl.className = 'msg-time';
      timeEl.textContent = formattedTime;
      metaTop.appendChild(timeEl);
    }

    const textEl = document.createElement('p');
    textEl.className = 'msg-text';
    textEl.textContent = String(item.message || '');

    body.appendChild(metaTop);
    body.appendChild(textEl);

    const actions = document.createElement('div');
    actions.className = 'msg-actions';

    if (!isTop) {
      actions.appendChild(
        createButton(
          'Paling Atas',
          'btn-secondary',
          'Tampilkan pesan ini di posisi paling atas',
          () => moveItemToTop(item.id),
          false
        )
      );
    }

    actions.appendChild(
      createButton(
        '↑',
        'btn-secondary btn-icon',
        'Geser ke atas',
        () => moveItemByOffset(item.id, -1),
        isTop
      )
    );

    actions.appendChild(
      createButton(
        '↓',
        'btn-secondary btn-icon',
        'Geser ke bawah',
        () => moveItemByOffset(item.id, 1),
        isLast
      )
    );

    actions.appendChild(
      createButton(
        'Hapus',
        'btn-secondary btn-danger',
        'Hapus pesan ini',
        () => openDeleteModal(item),
        false
      )
    );

    card.appendChild(handleCol);
    card.appendChild(body);
    card.appendChild(actions);

    card.addEventListener('dragstart', (event) => {
      isDragging = true;
      draggedId = item.id;
      card.classList.add('dragging');
      if (event.dataTransfer) {
        event.dataTransfer.effectAllowed = 'move';
        event.dataTransfer.setData('text/plain', item.id);
      }
    });

    card.addEventListener('dragover', (event) => {
      if (!draggedId || draggedId === item.id) return;
      event.preventDefault();
      if (event.dataTransfer) {
        event.dataTransfer.dropEffect = 'move';
      }
      const rect = card.getBoundingClientRect();
      const isUpperHalf = event.clientY < rect.top + rect.height / 2;
      card.classList.toggle('drag-over-top', isUpperHalf);
      card.classList.toggle('drag-over-bottom', !isUpperHalf);
    });

    card.addEventListener('dragleave', () => {
      card.classList.remove('drag-over-top', 'drag-over-bottom');
    });

    card.addEventListener('drop', (event) => {
      event.preventDefault();
      const sourceId = draggedId || (event.dataTransfer ? event.dataTransfer.getData('text/plain') : '');
      const rect = card.getBoundingClientRect();
      const insertBefore = event.clientY < rect.top + rect.height / 2;
      clearDragIndicators();

      if (!sourceId || sourceId === item.id) return;

      const next = messages.slice();
      const fromIndex = next.findIndex((entry) => entry.id === sourceId);
      const targetIndex = next.findIndex((entry) => entry.id === item.id);
      if (fromIndex === -1 || targetIndex === -1) return;

      const [moved] = next.splice(fromIndex, 1);
      let insertIndex = next.findIndex((entry) => entry.id === item.id);
      if (!insertBefore) {
        insertIndex += 1;
      }
      next.splice(insertIndex, 0, moved);

      pendingMessages = null;
      persistOrder(next, `Urutan pesan - ${moved.name} - diperbarui.`);
    });

    card.addEventListener('dragend', () => {
      isDragging = false;
      draggedId = null;
      clearDragIndicators();
      if (pendingMessages !== null) {
        messages = pendingMessages;
        pendingMessages = null;
        renderList();
      }
    });

    return card;
  }

  function renderList() {
    totalCount.textContent = String(messages.length);
    messageList.textContent = '';

    if (messages.length === 0) {
      emptyState.hidden = false;
      return;
    }

    emptyState.hidden = true;
    const fragment = document.createDocumentFragment();
    messages.forEach((item, index) => {
      fragment.appendChild(buildCard(item, index));
    });
    messageList.appendChild(fragment);
  }

  function applyIncomingMessages(list) {
    if (!Array.isArray(list)) return;
    if (isDragging) {
      pendingMessages = list;
      return;
    }
    messages = list;
    renderList();
  }

  // Export / Import / Reset JSON controls
  if (exportJsonBtn) {
    exportJsonBtn.addEventListener('click', () => {
      store.exportJsonFile(messages);
      showToast('File data.json berhasil diunduh.', 'success');
    });
  }

  if (importJsonBtn && importJsonInput) {
    importJsonBtn.addEventListener('click', () => {
      importJsonInput.value = '';
      importJsonInput.click();
    });

    importJsonInput.addEventListener('change', async () => {
      const file = importJsonInput.files && importJsonInput.files[0];
      if (!file) return;

      try {
        const text = await file.text();
        const parsed = JSON.parse(text);
        const list = Array.isArray(parsed) ? parsed : parsed && Array.isArray(parsed.messages) ? parsed.messages : null;
        if (!list) {
          showToast('File JSON harus berisi array daftar pesan.', 'error');
          return;
        }
        const data = await store.replaceAll(list);
        if (!data || !data.ok) {
          showToast((data && data.error) || 'Gagal mengimpor file JSON.', 'error');
          return;
        }
        applyIncomingMessages(data.messages);
        showToast(`Berhasil mengimpor ${data.messages.length} pesan dari JSON.`, 'success');
      } catch {
        showToast('File JSON tidak valid atau gagal dibaca.', 'error');
      }
    });
  }

  if (resetJsonBtn) {
    resetJsonBtn.addEventListener('click', async () => {
      try {
        const data = await store.resetToSeed();
        if (data && Array.isArray(data.messages)) {
          applyIncomingMessages(data.messages);
          showToast('Daftar berhasil dikembalikan ke isi data.json awal.', 'success');
        }
      } catch {
        showToast('Gagal mereset data ke data.json.', 'error');
      }
    });
  }

  // Delete modal handlers
  cancelDeleteBtn.addEventListener('click', closeDeleteModal);
  deleteModal.addEventListener('click', (event) => {
    if (event.target === deleteModal) {
      closeDeleteModal();
    }
  });
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && !deleteModal.hidden) {
      closeDeleteModal();
    }
  });

  confirmDeleteBtn.addEventListener('click', async () => {
    if (!deleteTarget) return;
    const target = deleteTarget;
    confirmDeleteBtn.disabled = true;
    confirmDeleteBtn.textContent = 'Menghapus...';

    try {
      const data = await store.deleteMessage(target.id);
      if (!data || !data.ok) {
        showToast((data && data.error) || 'Gagal menghapus pesan.', 'error');
        confirmDeleteBtn.disabled = false;
        confirmDeleteBtn.textContent = 'Ya, Hapus';
        return;
      }

      if (Array.isArray(data.messages)) {
        messages = data.messages;
        renderList();
      } else {
        const latest = await store.getMessages();
        applyIncomingMessages(latest);
      }
      closeDeleteModal();
      showToast(`Pesan - ${target.name} - berhasil dihapus.`, 'success');
    } catch {
      showToast('Koneksi gagal saat menghapus pesan.', 'error');
      confirmDeleteBtn.disabled = false;
      confirmDeleteBtn.textContent = 'Ya, Hapus';
    }
  });

  initStarfield();

  if (store) {
    store.init().then(async () => {
      setLiveState(store.getMode() === 'server' ? 'connected' : 'static');
      try {
        const list = await store.getMessages();
        applyIncomingMessages(list);
      } catch {
        setLiveState('offline');
      }
      store.subscribe(
        (list) => applyIncomingMessages(list),
        (status) => setLiveState(status)
      );
    });
  }
})();
