'use strict';

(function () {
  const form = document.getElementById('add-form');
  const nameInput = document.getElementById('name');
  const messageInput = document.getElementById('message');
  const nameCounter = document.getElementById('name-counter');
  const messageCounter = document.getElementById('message-counter');
  const saveBtn = document.getElementById('save-btn');
  const statusToast = document.getElementById('status-toast');
  const toastText = document.getElementById('toast-text');
  const toastLink = document.getElementById('toast-link');
  const previewMessage = document.getElementById('preview-message');
  const previewAuthor = document.getElementById('preview-author');
  const starCanvas = document.getElementById('starfield');
  const store = window.AnonimStore;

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

  function updateCountersAndPreview() {
    const nameLen = nameInput.value.length;
    const msgLen = messageInput.value.length;

    nameCounter.textContent = `${nameLen} / 80`;
    messageCounter.textContent = `${msgLen} / 500`;
    nameCounter.classList.toggle('is-near-limit', nameLen >= 70);
    messageCounter.classList.toggle('is-near-limit', msgLen >= 450);

    const trimmedName = nameInput.value.trim();
    const trimmedMsg = messageInput.value.trim();

    previewMessage.textContent = trimmedMsg || 'KATA-KATA ANDA AKAN TAMPIL DI SINI';
    previewAuthor.textContent = trimmedName ? `- ${trimmedName} -` : '- Nama -';
  }

  function showToast(type, text, showViewLink) {
    statusToast.hidden = false;
    statusToast.classList.remove('is-success', 'is-error');
    statusToast.classList.add(type === 'success' ? 'is-success' : 'is-error');
    toastText.textContent = text;
    toastLink.hidden = !showViewLink;
  }

  form.addEventListener('submit', async (event) => {
    event.preventDefault();

    const name = nameInput.value.trim();
    const message = messageInput.value.trim();

    if (!name) {
      showToast('error', 'Nama sebutan wajib diisi.', false);
      nameInput.focus();
      return;
    }

    if (!message) {
      showToast('error', 'Kata-kata wajib diisi.', false);
      messageInput.focus();
      return;
    }

    saveBtn.disabled = true;
    saveBtn.textContent = 'Menyimpan...';

    try {
      const data = await store.addMessage({ name, message });
      if (!data || !data.ok) {
        showToast('error', (data && data.error) || 'Gagal menyimpan pesan. Coba lagi.', false);
        return;
      }

      form.reset();
      updateCountersAndPreview();
      const suffix =
        store.getMode() === 'static'
          ? ' (tersimpan di browser ini; gunakan Export di /admin untuk memperbarui data.json).'
          : ' sekarang tampil paling atas.';
      showToast('success', `Berhasil disimpan! Pesan dari - ${name} -${suffix}`, true);
      nameInput.focus();
    } catch {
      showToast('error', 'Terjadi kesalahan saat menyimpan pesan.', false);
    } finally {
      saveBtn.disabled = false;
      saveBtn.textContent = 'Save';
    }
  });

  nameInput.addEventListener('input', updateCountersAndPreview);
  messageInput.addEventListener('input', updateCountersAndPreview);

  initStarfield();
  updateCountersAndPreview();
  if (store) {
    store.init();
  }
})();
