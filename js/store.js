'use strict';

(function (global) {
  const STORAGE_KEY = 'anonim_web_messages_v1';
  const DIRTY_KEY = 'anonim_web_dirty_v1';
  const CHANNEL_NAME = 'anonim_web_sync';
  const MAX_NAME_LENGTH = 80;
  const MAX_MESSAGE_LENGTH = 500;
  const MAX_IMPORT_ITEMS = 500;
  const DETECT_TIMEOUT_MS = 1200;

  const DEFAULT_SEED = [
    {
      id: 'seed-1',
      name: 'Agus',
      message: 'HIDUP KADANG DI BAWAH\nKADANG DI SECOND ACCOUNT\nKADANG JUGA JADI\nSECOND CHOICE',
      createdAt: '2026-12-30T08:00:00.000Z'
    },
    {
      id: 'seed-2',
      name: 'Ayu',
      message: 'JANGAN LUPA BAHAGIA MALAM INI\nPULANG HATI-HATI DI JALAN',
      createdAt: '2026-12-30T07:55:00.000Z'
    }
  ];

  let mode = null;
  let initPromise = null;
  let broadcastChannel = null;

  function getBaseDir() {
    const meta = document.querySelector('meta[name="app-base"]');
    const raw = meta ? (meta.getAttribute('content') || '.').trim() : '.';
    const rel = raw === '..' ? '../' : './';
    return new URL(rel, global.location.href);
  }

  function resolveAppUrl(relPath) {
    const cleaned = String(relPath || '').replace(/^\/+/, '');
    return new URL(cleaned, getBaseDir()).href;
  }

  function generateId() {
    if (global.crypto && typeof global.crypto.randomUUID === 'function') {
      return global.crypto.randomUUID();
    }
    return `id-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;
  }

  function cloneSeed() {
    return DEFAULT_SEED.map((item) => ({ ...item }));
  }

  function normalizeItem(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const name = typeof raw.name === 'string' ? raw.name.trim() : '';
    const message = typeof raw.message === 'string' ? raw.message.replace(/\r\n/g, '\n').trim() : '';
    if (!name || !message) return null;
    if (name.length > MAX_NAME_LENGTH || message.length > MAX_MESSAGE_LENGTH) return null;

    const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : generateId();
    const createdAt =
      typeof raw.createdAt === 'string' && !Number.isNaN(new Date(raw.createdAt).getTime())
        ? raw.createdAt
        : new Date().toISOString();

    return { id, name, message, createdAt };
  }

  function normalizeList(rawList) {
    if (!Array.isArray(rawList)) return [];
    const seen = new Set();
    const result = [];
    for (const raw of rawList) {
      const item = normalizeItem(raw);
      if (!item) continue;
      if (seen.has(item.id)) {
        item.id = generateId();
      }
      seen.add(item.id);
      result.push(item);
      if (result.length >= MAX_IMPORT_ITEMS) break;
    }
    return result;
  }

  function readLocalMessages() {
    try {
      const raw = global.localStorage.getItem(STORAGE_KEY);
      if (!raw) return null;
      const parsed = JSON.parse(raw);
      return Array.isArray(parsed) ? parsed : null;
    } catch {
      return null;
    }
  }

  function isLocalDirty() {
    try {
      return global.localStorage.getItem(DIRTY_KEY) === '1';
    } catch {
      return false;
    }
  }

  function saveLocalMessages(list, markDirty) {
    try {
      global.localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
      if (markDirty) {
        global.localStorage.setItem(DIRTY_KEY, '1');
      } else {
        global.localStorage.removeItem(DIRTY_KEY);
      }
    } catch {
      // Abaikan jika penyimpanan lokal dibatasi browser
    }
  }

  function getChannel() {
    if (typeof global.BroadcastChannel === 'undefined') return null;
    if (!broadcastChannel) {
      try {
        broadcastChannel = new global.BroadcastChannel(CHANNEL_NAME);
      } catch {
        return null;
      }
    }
    return broadcastChannel;
  }

  function notifyTabs(messages) {
    const ch = getChannel();
    if (!ch) return;
    try {
      ch.postMessage({ type: 'messages', messages });
    } catch {
      // Abaikan error pengiriman BroadcastChannel
    }
  }

  async function fetchSeedJson() {
    try {
      const res = await fetch(resolveAppUrl('data.json'), { cache: 'no-store' });
      if (!res.ok) return null;
      const parsed = await res.json();
      if (!Array.isArray(parsed)) return null;
      return normalizeList(parsed);
    } catch {
      return null;
    }
  }

  async function detectMode() {
    if (global.location && global.location.protocol === 'file:') {
      return 'static';
    }

    const controller = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const timer = controller ? setTimeout(() => controller.abort(), DETECT_TIMEOUT_MS) : null;

    try {
      const res = await fetch(resolveAppUrl('api/messages'), {
        cache: 'no-store',
        signal: controller ? controller.signal : undefined
      });
      const contentType = String((res.headers && res.headers.get('content-type')) || '').toLowerCase();
      if (!res.ok || !contentType.includes('application/json')) {
        return 'static';
      }
      const data = await res.json();
      if (data && Array.isArray(data.messages)) {
        return 'server';
      }
      return 'static';
    } catch {
      return 'static';
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  function init() {
    if (mode !== null) {
      return Promise.resolve(mode);
    }
    if (!initPromise) {
      initPromise = detectMode().then((detected) => {
        mode = detected;
        return mode;
      });
    }
    return initPromise;
  }

  async function getMessages() {
    await init();

    if (mode === 'server') {
      const res = await fetch(resolveAppUrl('api/messages'), { cache: 'no-store' });
      if (!res.ok) {
        throw new Error('Gagal memuat data dari server.');
      }
      const data = await res.json();
      return data && Array.isArray(data.messages) ? data.messages : [];
    }

    // Static / GitHub Pages mode
    if (isLocalDirty()) {
      const cached = readLocalMessages();
      if (cached !== null) {
        return cached;
      }
    }

    const seeded = await fetchSeedJson();
    if (seeded !== null) {
      saveLocalMessages(seeded, false);
      return seeded;
    }

    const fallbackCached = readLocalMessages();
    if (fallbackCached !== null) {
      return fallbackCached;
    }

    const defaults = cloneSeed();
    saveLocalMessages(defaults, false);
    return defaults;
  }

  async function addMessage(payload) {
    await init();

    const name = payload && typeof payload.name === 'string' ? payload.name.trim() : '';
    const message =
      payload && typeof payload.message === 'string'
        ? payload.message.replace(/\r\n/g, '\n').trim()
        : '';

    if (!name) {
      return { ok: false, error: 'Nama sebutan wajib diisi.' };
    }
    if (!message) {
      return { ok: false, error: 'Kata-kata wajib diisi.' };
    }
    if (name.length > MAX_NAME_LENGTH) {
      return { ok: false, error: `Nama sebutan maksimal ${MAX_NAME_LENGTH} karakter.` };
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      return { ok: false, error: `Kata-kata maksimal ${MAX_MESSAGE_LENGTH} karakter.` };
    }

    if (mode === 'server') {
      const res = await fetch(resolveAppUrl('api/messages'), {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ name, message })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Gagal menyimpan pesan. Coba lagi.' };
      }
      return data;
    }

    const current = (await getMessages()).slice();
    const item = {
      id: generateId(),
      name,
      message,
      createdAt: new Date().toISOString()
    };
    current.unshift(item);
    saveLocalMessages(current, true);
    notifyTabs(current);
    return { ok: true, item, messages: current };
  }

  async function reorderMessages(orderedIds) {
    await init();

    if (!Array.isArray(orderedIds)) {
      return { ok: false, error: 'orderedIds harus berupa array.' };
    }

    if (mode === 'server') {
      const res = await fetch(resolveAppUrl('api/messages/reorder'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ orderedIds })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Gagal menyimpan urutan baru.' };
      }
      return data;
    }

    const current = await getMessages();
    const byId = new Map(current.map((entry) => [entry.id, entry]));
    const mentioned = new Set();
    const ordered = [];

    for (const rawId of orderedIds) {
      if (typeof rawId !== 'string' || mentioned.has(rawId)) continue;
      const found = byId.get(rawId);
      if (found) {
        mentioned.add(rawId);
        ordered.push(found);
      }
    }

    const unmentioned = current.filter((entry) => !mentioned.has(entry.id));
    const next = unmentioned.concat(ordered);
    saveLocalMessages(next, true);
    notifyTabs(next);
    return { ok: true, messages: next };
  }

  async function deleteMessage(id) {
    await init();

    if (mode === 'server') {
      const res = await fetch(resolveAppUrl(`api/messages/${encodeURIComponent(id)}`), {
        method: 'DELETE'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Gagal menghapus pesan.' };
      }
      return data;
    }

    const current = await getMessages();
    const next = current.filter((entry) => entry.id !== id);
    if (next.length === current.length) {
      return { ok: false, error: 'Data tidak ditemukan' };
    }
    saveLocalMessages(next, true);
    notifyTabs(next);
    return { ok: true, messages: next };
  }

  async function replaceAll(items) {
    await init();

    if (!Array.isArray(items)) {
      return { ok: false, error: 'File JSON harus berisi array daftar pesan.' };
    }
    if (items.length > MAX_IMPORT_ITEMS) {
      return { ok: false, error: `Maksimal ${MAX_IMPORT_ITEMS} pesan per file JSON.` };
    }

    const normalized = [];
    const seen = new Set();
    for (const raw of items) {
      const entry = normalizeItem(raw);
      if (!entry) {
        return {
          ok: false,
          error: 'Format item JSON tidak valid. Pastikan setiap item memiliki "name" dan "message".'
        };
      }
      if (seen.has(entry.id)) {
        entry.id = generateId();
      }
      seen.add(entry.id);
      normalized.push(entry);
    }

    if (mode === 'server') {
      const res = await fetch(resolveAppUrl('api/messages/import'), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ messages: normalized })
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.ok) {
        return { ok: false, error: data.error || 'Gagal mengimpor data JSON.' };
      }
      return data;
    }

    saveLocalMessages(normalized, true);
    notifyTabs(normalized);
    return { ok: true, messages: normalized };
  }

  async function resetToSeed() {
    await init();

    if (mode === 'server') {
      const current = await getMessages();
      return { ok: true, messages: current };
    }

    const seeded = await fetchSeedJson();
    const next = seeded !== null ? seeded : cloneSeed();
    saveLocalMessages(next, false);
    notifyTabs(next);
    return { ok: true, messages: next };
  }

  function subscribe(onMessages, onStatus) {
    let active = true;
    let cleanup = null;

    init().then(() => {
      if (!active) return;

      if (mode === 'server' && typeof global.EventSource !== 'undefined') {
        const source = new global.EventSource(resolveAppUrl('api/events'));
        source.onopen = () => {
          if (active && typeof onStatus === 'function') onStatus('connected');
        };
        source.onerror = () => {
          if (active && typeof onStatus === 'function') onStatus('offline');
        };
        source.addEventListener('messages', (event) => {
          if (!active) return;
          if (typeof onStatus === 'function') onStatus('connected');
          try {
            const data = JSON.parse(event.data);
            if (data && Array.isArray(data.messages) && typeof onMessages === 'function') {
              onMessages(data.messages);
            }
          } catch {
            // Abaikan payload tidak valid
          }
        });

        const pollTimer = setInterval(async () => {
          if (!active) return;
          if (source.readyState !== global.EventSource.OPEN) {
            try {
              const list = await getMessages();
              if (active && typeof onMessages === 'function') {
                onMessages(list);
              }
            } catch {
              if (active && typeof onStatus === 'function') onStatus('offline');
            }
          }
        }, 4000);

        cleanup = () => {
          clearInterval(pollTimer);
          source.close();
        };
        return;
      }

      // Static / GitHub Pages cross-tab live sync
      if (typeof onStatus === 'function') onStatus('static');

      const channel = getChannel();
      const onChannelMessage = (event) => {
        if (!active || !event || !event.data) return;
        if (event.data.type === 'messages' && Array.isArray(event.data.messages)) {
          if (typeof onMessages === 'function') {
            onMessages(event.data.messages);
          }
        }
      };
      if (channel) {
        channel.addEventListener('message', onChannelMessage);
      }

      const onStorage = (event) => {
        if (!active) return;
        if (event.key !== STORAGE_KEY && event.key !== DIRTY_KEY) return;
        const latest = readLocalMessages();
        if (latest !== null && typeof onMessages === 'function') {
          onMessages(latest);
        }
      };
      global.addEventListener('storage', onStorage);

      cleanup = () => {
        if (channel) channel.removeEventListener('message', onChannelMessage);
        global.removeEventListener('storage', onStorage);
      };
    });

    return () => {
      active = false;
      if (cleanup) cleanup();
    };
  }

  function exportJsonFile(messages) {
    const list = Array.isArray(messages) ? messages : [];
    const text = JSON.stringify(list, null, 2) + '\n';
    const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.download = 'data.json';
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }

  global.AnonimStore = {
    init,
    getMode: () => mode,
    resolveAppUrl,
    getMessages,
    addMessage,
    reorderMessages,
    deleteMessage,
    replaceAll,
    resetToSeed,
    subscribe,
    exportJsonFile
  };
})(window);
