'use strict';

(function () {
  const hudContent = document.getElementById('hud-content');
  const displayMessage = document.getElementById('display-message');
  const displayAuthor = document.getElementById('display-author');
  const hudNav = document.getElementById('hud-nav');
  const fullscreenBtn = document.getElementById('fullscreen-btn');
  const starCanvas = document.getElementById('starfield');
  const store = window.AnonimStore;

  let currentSignature = null;
  let updateTimer = null;
  let idleTimer = null;

  /* ------------------------------------------------------------------------
     Starfield + 4-Point Cross-Sparkle Canvas Animation
     ------------------------------------------------------------------------ */
  function initStarfield() {
    if (!starCanvas) return;
    const ctx = starCanvas.getContext('2d');
    if (!ctx) return;

    const prefersReducedMotion =
      window.matchMedia && window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    let width = 0;
    let height = 0;
    let dpr = 1;
    let stars = [];
    let flares = [];

    function seedParticles() {
      stars = Array.from({ length: 140 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        r: 0.6 + Math.random() * 1.45,
        vy: 0.03 + Math.random() * 0.11,
        vx: (Math.random() - 0.5) * 0.04,
        baseAlpha: 0.18 + Math.random() * 0.58,
        twinkleSpeed: 0.008 + Math.random() * 0.025,
        phase: Math.random() * Math.PI * 2
      }));

      flares = Array.from({ length: 16 }, () => ({
        x: Math.random() * width,
        y: Math.random() * height,
        size: 5 + Math.random() * 10,
        alpha: 0.25 + Math.random() * 0.55,
        speed: 0.01 + Math.random() * 0.02,
        phase: Math.random() * Math.PI * 2,
        vy: 0.02 + Math.random() * 0.05
      }));
    }

    function resize() {
      dpr = Math.min(window.devicePixelRatio || 1, 2);
      width = window.innerWidth;
      height = window.innerHeight;
      starCanvas.width = Math.floor(width * dpr);
      starCanvas.height = Math.floor(height * dpr);
      starCanvas.style.width = `${width}px`;
      starCanvas.style.height = `${height}px`;
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      seedParticles();
    }

    function drawCrossFlare(x, y, size, alpha) {
      ctx.save();
      ctx.translate(x, y);
      ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;

      ctx.beginPath();
      const inner = size * 0.16;
      ctx.moveTo(0, -size);
      ctx.quadraticCurveTo(inner, -inner, size, 0);
      ctx.quadraticCurveTo(inner, inner, 0, size);
      ctx.quadraticCurveTo(-inner, inner, -size, 0);
      ctx.quadraticCurveTo(-inner, -inner, 0, -size);
      ctx.closePath();
      ctx.fill();

      const glow = ctx.createRadialGradient(0, 0, 0, 0, 0, size * 0.9);
      glow.addColorStop(0, `rgba(255, 255, 255, ${alpha * 0.85})`);
      glow.addColorStop(1, 'rgba(255, 255, 255, 0)');
      ctx.fillStyle = glow;
      ctx.beginPath();
      ctx.arc(0, 0, size * 0.9, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    function renderFrame(tick) {
      ctx.clearRect(0, 0, width, height);

      for (const s of stars) {
        const twinkle = prefersReducedMotion
          ? 1
          : 0.55 + 0.45 * Math.sin(tick * s.twinkleSpeed + s.phase);
        const alpha = Math.min(1, s.baseAlpha * twinkle);
        ctx.fillStyle = `rgba(255, 255, 255, ${alpha})`;
        ctx.beginPath();
        ctx.arc(s.x, s.y, s.r, 0, Math.PI * 2);
        ctx.fill();

        if (!prefersReducedMotion) {
          s.x += s.vx;
          s.y -= s.vy;
          if (s.y < -4) s.y = height + 4;
          if (s.x < -4) s.x = width + 4;
          if (s.x > width + 4) s.x = -4;
        }
      }

      for (const f of flares) {
        const pulse = prefersReducedMotion
          ? 0.85
          : 0.35 + 0.65 * Math.abs(Math.sin(tick * f.speed + f.phase));
        drawCrossFlare(f.x, f.y, f.size * (0.72 + pulse * 0.38), f.alpha * pulse);

        if (!prefersReducedMotion) {
          f.y -= f.vy;
          if (f.y < -20) {
            f.y = height + 20;
            f.x = Math.random() * width;
          }
        }
      }
    }

    resize();
    window.addEventListener('resize', resize);

    let tick = 0;
    if (prefersReducedMotion) {
      renderFrame(0);
      return;
    }

    function loop() {
      tick += 1;
      renderFrame(tick);
      requestAnimationFrame(loop);
    }
    requestAnimationFrame(loop);
  }

  /* ------------------------------------------------------------------------
     Auto-fit Font Scaling Inside the HUD Frame
     ------------------------------------------------------------------------ */
  function fitMessageText() {
    if (!hudContent || !displayMessage || !displayAuthor) return;

    const stageWidth = hudContent.clientWidth || window.innerWidth;
    const isNarrow = window.innerWidth <= 680;
    let msgSize = Math.round(Math.max(18, Math.min(46, stageWidth * (isNarrow ? 0.064 : 0.041))));
    const minMsgSize = isNarrow ? 13 : 15;

    displayMessage.style.fontSize = `${msgSize}px`;
    displayAuthor.style.fontSize = `${Math.round(Math.max(12, Math.min(22, msgSize * 0.48)))}px`;

    while (
      msgSize > minMsgSize &&
      (hudContent.scrollHeight > hudContent.clientHeight + 2 ||
        displayMessage.scrollWidth > displayMessage.clientWidth + 2)
    ) {
      msgSize -= 1;
      displayMessage.style.fontSize = `${msgSize}px`;
      displayAuthor.style.fontSize = `${Math.round(Math.max(11, Math.min(20, msgSize * 0.5)))}px`;
    }
  }

  /* ------------------------------------------------------------------------
     Message Rendering & Smooth Transition
     ------------------------------------------------------------------------ */
  function applyTopContent(text, author) {
    displayMessage.textContent = text;
    displayAuthor.textContent = author;
    requestAnimationFrame(fitMessageText);
  }

  function renderTopMessage(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const top = list.length > 0 ? list[0] : null;

    const nextText = top ? String(top.message || '') : 'BELUM ADA KATA-KATA';
    const nextAuthor = top ? `- ${String(top.name || '')} -` : '- Kirim pesan melalui /add -';
    const nextSignature = top
      ? `${top.id}::${nextAuthor}::${nextText}`
      : '__EMPTY__';

    if (nextSignature === currentSignature) {
      return;
    }

    const isFirstPaint = currentSignature === null;
    currentSignature = nextSignature;

    if (updateTimer) {
      clearTimeout(updateTimer);
      updateTimer = null;
    }

    if (isFirstPaint) {
      applyTopContent(nextText, nextAuthor);
      return;
    }

    hudContent.classList.add('is-updating');
    updateTimer = setTimeout(() => {
      applyTopContent(nextText, nextAuthor);
      hudContent.classList.remove('is-updating');
      updateTimer = null;
    }, 220);
  }

  /* ------------------------------------------------------------------------
     Idle Nav Fade & Fullscreen Toggle
     ------------------------------------------------------------------------ */
  function wakeNav() {
    if (!hudNav) return;
    hudNav.classList.remove('is-idle');
    if (idleTimer) clearTimeout(idleTimer);
    idleTimer = setTimeout(() => {
      hudNav.classList.add('is-idle');
    }, 2500);
  }

  function setupFullscreen() {
    if (!fullscreenBtn) return;

    function syncLabel() {
      const isFs = Boolean(document.fullscreenElement);
      fullscreenBtn.textContent = isFs ? '✕ Exit Full' : '⛶ Fullscreen';
    }

    fullscreenBtn.addEventListener('click', async () => {
      try {
        if (!document.fullscreenElement) {
          await document.documentElement.requestFullscreen();
        } else {
          await document.exitFullscreen();
        }
      } catch {
        // Fullscreen ditolak browser
      }
    });

    document.addEventListener('fullscreenchange', () => {
      syncLabel();
      setTimeout(fitMessageText, 120);
    });
    syncLabel();
  }

  /* ------------------------------------------------------------------------
     Bootstrap
     ------------------------------------------------------------------------ */
  initStarfield();
  setupFullscreen();
  wakeNav();

  window.addEventListener('mousemove', wakeNav, { passive: true });
  window.addEventListener('touchstart', wakeNav, { passive: true });
  window.addEventListener('keydown', wakeNav);
  window.addEventListener('resize', () => requestAnimationFrame(fitMessageText));

  if (store) {
    store.init().then(async () => {
      try {
        const list = await store.getMessages();
        renderTopMessage(list);
      } catch {
        renderTopMessage([]);
      }
      store.subscribe((list) => renderTopMessage(list));
    });
  } else {
    renderTopMessage([]);
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => requestAnimationFrame(fitMessageText));
  }
})();
