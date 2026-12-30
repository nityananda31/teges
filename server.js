'use strict';

const http = require('http');
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');

const PORT = Number(process.env.PORT) || 3000;
const HOST = '0.0.0.0';
const ROOT_DIR = __dirname;
const DATA_FILE = path.join(ROOT_DIR, 'data.json');
const CSS_DIR = path.join(ROOT_DIR, 'css');
const JS_DIR = path.join(ROOT_DIR, 'js');
const MAX_BODY_BYTES = 64 * 1024;
const MAX_IMPORT_BODY_BYTES = 512 * 1024;
const MAX_NAME_LENGTH = 80;
const MAX_MESSAGE_LENGTH = 500;
const MAX_IMPORT_ITEMS = 500;
const HEARTBEAT_MS = 25000;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.svg': 'image/svg+xml; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

const REDIRECT_ROUTES = {
  '/add': '/add/',
  '/add.html': '/add/',
  '/admin': '/admin/',
  '/admin.html': '/admin/'
};

const PAGE_ROUTES = {
  '/': path.join(ROOT_DIR, 'index.html'),
  '/index': path.join(ROOT_DIR, 'index.html'),
  '/index.html': path.join(ROOT_DIR, 'index.html'),
  '/add/': path.join(ROOT_DIR, 'add', 'index.html'),
  '/add/index.html': path.join(ROOT_DIR, 'add', 'index.html'),
  '/admin/': path.join(ROOT_DIR, 'admin', 'index.html'),
  '/admin/index.html': path.join(ROOT_DIR, 'admin', 'index.html')
};

const sseClients = new Set();
let writeQueue = Promise.resolve();

function runQueued(task) {
  const next = writeQueue.then(task, task);
  writeQueue = next.catch(() => {});
  return next;
}

async function readMessages() {
  try {
    const raw = await fs.promises.readFile(DATA_FILE, 'utf8');
    if (!raw.trim()) {
      return [];
    }
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (err) {
    if (err && err.code === 'ENOENT') {
      await writeMessages([]);
      return [];
    }
    throw err;
  }
}

async function writeMessages(messages) {
  const payload = JSON.stringify(messages, null, 2) + '\n';
  const tmpFile = `${DATA_FILE}.tmp`;

  try {
    await fs.promises.writeFile(tmpFile, payload, 'utf8');
    await fs.promises.rename(tmpFile, DATA_FILE);
  } catch (err) {
    if (err && (err.code === 'EPERM' || err.code === 'EBUSY' || err.code === 'EACCES')) {
      await fs.promises.writeFile(DATA_FILE, payload, 'utf8');
      await fs.promises.unlink(tmpFile).catch(() => {});
      return;
    }
    await fs.promises.unlink(tmpFile).catch(() => {});
    throw err;
  }
}

function sendJson(res, statusCode, data) {
  const body = JSON.stringify(data);
  res.writeHead(statusCode, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function formatSseEvent(eventName, data) {
  return `event: ${eventName}\ndata: ${JSON.stringify(data)}\n\n`;
}

function broadcastMessages(messages) {
  const chunk = formatSseEvent('messages', { messages });
  for (const client of sseClients) {
    try {
      client.write(chunk);
    } catch {
      sseClients.delete(client);
    }
  }
}

function readJsonBody(req, maxBytes = MAX_BODY_BYTES) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let totalBytes = 0;
    let settled = false;

    req.on('data', (chunk) => {
      if (settled) return;
      totalBytes += chunk.length;
      if (totalBytes > maxBytes) {
        settled = true;
        const err = new Error(`Payload terlalu besar (maksimal ${Math.round(maxBytes / 1024)}KB)`);
        err.statusCode = 413;
        reject(err);
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });

    req.on('end', () => {
      if (settled) return;
      settled = true;
      const raw = Buffer.concat(chunks).toString('utf8');
      if (!raw.trim()) {
        resolve({});
        return;
      }
      try {
        resolve(JSON.parse(raw));
      } catch {
        const err = new Error('Format JSON tidak valid');
        err.statusCode = 400;
        reject(err);
      }
    });

    req.on('error', (err) => {
      if (settled) return;
      settled = true;
      reject(err);
    });
  });
}

async function serveFile(res, filePath, isHead, cacheControlOverride) {
  try {
    const data = await fs.promises.readFile(filePath);
    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    const headers = {
      'Content-Type': contentType,
      'Content-Length': data.length,
      'Cache-Control': cacheControlOverride || (ext === '.html' ? 'no-cache' : 'public, max-age=60')
    };
    res.writeHead(200, headers);
    res.end(isHead ? undefined : data);
  } catch (err) {
    if (err && (err.code === 'ENOENT' || err.code === 'EISDIR')) {
      sendJson(res, 404, { ok: false, error: 'Halaman atau file tidak ditemukan' });
      return;
    }
    throw err;
  }
}

async function handleSse(req, res) {
  res.writeHead(200, {
    'Content-Type': 'text/event-stream; charset=utf-8',
    'Cache-Control': 'no-cache, no-transform',
    Connection: 'keep-alive',
    'X-Accel-Buffering': 'no'
  });

  if (typeof res.flushHeaders === 'function') {
    res.flushHeaders();
  }

  sseClients.add(res);

  const heartbeat = setInterval(() => {
    try {
      res.write(': ping\n\n');
    } catch {
      clearInterval(heartbeat);
      sseClients.delete(res);
    }
  }, HEARTBEAT_MS);

  const cleanup = () => {
    clearInterval(heartbeat);
    sseClients.delete(res);
  };

  req.on('close', cleanup);
  res.on('close', cleanup);

  try {
    const messages = await readMessages();
    if (sseClients.has(res)) {
      res.write(formatSseEvent('messages', { messages }));
    }
  } catch {
    // Biarkan klien tetap terhubung atau reconnect otomatis
  }
}

function normalizeImportedItem(raw) {
  if (!raw || typeof raw !== 'object') return null;
  const name = typeof raw.name === 'string' ? raw.name.trim() : '';
  const message = typeof raw.message === 'string' ? raw.message.replace(/\r\n/g, '\n').trim() : '';
  if (!name || !message) return null;
  if (name.length > MAX_NAME_LENGTH || message.length > MAX_MESSAGE_LENGTH) return null;

  const id = typeof raw.id === 'string' && raw.id.trim() ? raw.id.trim() : crypto.randomUUID();
  const createdAt =
    typeof raw.createdAt === 'string' && !Number.isNaN(new Date(raw.createdAt).getTime())
      ? raw.createdAt
      : new Date().toISOString();

  return { id, name, message, createdAt };
}

async function handleApi(req, res, pathname) {
  const method = req.method || 'GET';

  if (pathname === '/api/events' && method === 'GET') {
    await handleSse(req, res);
    return true;
  }

  if (pathname === '/api/messages' && method === 'GET') {
    const messages = await readMessages();
    sendJson(res, 200, { messages });
    return true;
  }

  if (pathname === '/api/messages' && method === 'POST') {
    const body = await readJsonBody(req);
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const message = typeof body.message === 'string' ? body.message.replace(/\r\n/g, '\n').trim() : '';

    if (!name) {
      sendJson(res, 400, { ok: false, error: 'Nama sebutan wajib diisi.' });
      return true;
    }
    if (!message) {
      sendJson(res, 400, { ok: false, error: 'Kata-kata wajib diisi.' });
      return true;
    }
    if (name.length > MAX_NAME_LENGTH) {
      sendJson(res, 400, { ok: false, error: `Nama sebutan maksimal ${MAX_NAME_LENGTH} karakter.` });
      return true;
    }
    if (message.length > MAX_MESSAGE_LENGTH) {
      sendJson(res, 400, { ok: false, error: `Kata-kata maksimal ${MAX_MESSAGE_LENGTH} karakter.` });
      return true;
    }

    const item = {
      id: crypto.randomUUID(),
      name,
      message,
      createdAt: new Date().toISOString()
    };

    const messages = await runQueued(async () => {
      const current = await readMessages();
      current.unshift(item);
      await writeMessages(current);
      return current;
    });

    broadcastMessages(messages);
    sendJson(res, 201, { ok: true, item, messages });
    return true;
  }

  if (pathname === '/api/messages/reorder' && method === 'PUT') {
    const body = await readJsonBody(req);
    const orderedIds = body && body.orderedIds;
    if (!Array.isArray(orderedIds)) {
      sendJson(res, 400, { ok: false, error: 'orderedIds harus berupa array.' });
      return true;
    }

    const messages = await runQueued(async () => {
      const current = await readMessages();
      const byId = new Map(current.map((entry) => [entry.id, entry]));
      const mentionedIds = new Set();
      const ordered = [];

      for (const rawId of orderedIds) {
        if (typeof rawId !== 'string' || mentionedIds.has(rawId)) continue;
        const found = byId.get(rawId);
        if (found) {
          mentionedIds.add(rawId);
          ordered.push(found);
        }
      }

      const unmentioned = current.filter((entry) => !mentionedIds.has(entry.id));
      const next = unmentioned.concat(ordered);

      await writeMessages(next);
      return next;
    });

    broadcastMessages(messages);
    sendJson(res, 200, { ok: true, messages });
    return true;
  }

  if (pathname === '/api/messages/import' && method === 'PUT') {
    const body = await readJsonBody(req, MAX_IMPORT_BODY_BYTES);
    const rawItems = body && body.messages;
    if (!Array.isArray(rawItems)) {
      sendJson(res, 400, { ok: false, error: 'messages harus berupa array.' });
      return true;
    }
    if (rawItems.length > MAX_IMPORT_ITEMS) {
      sendJson(res, 400, { ok: false, error: `Maksimal ${MAX_IMPORT_ITEMS} pesan per import.` });
      return true;
    }

    const normalized = [];
    const seen = new Set();
    for (const raw of rawItems) {
      const entry = normalizeImportedItem(raw);
      if (!entry) {
        sendJson(res, 400, {
          ok: false,
          error: 'Format item JSON tidak valid. Pastikan setiap item memiliki "name" dan "message".'
        });
        return true;
      }
      if (seen.has(entry.id)) {
        entry.id = crypto.randomUUID();
      }
      seen.add(entry.id);
      normalized.push(entry);
    }

    const messages = await runQueued(async () => {
      await writeMessages(normalized);
      return normalized;
    });

    broadcastMessages(messages);
    sendJson(res, 200, { ok: true, messages });
    return true;
  }

  if (pathname.startsWith('/api/messages/') && method === 'DELETE') {
    const rawId = pathname.slice('/api/messages/'.length);
    if (!rawId || rawId.includes('/')) {
      sendJson(res, 400, { ok: false, error: 'ID tidak valid.' });
      return true;
    }

    let id;
    try {
      id = decodeURIComponent(rawId);
    } catch {
      sendJson(res, 400, { ok: false, error: 'ID tidak valid.' });
      return true;
    }

    const result = await runQueued(async () => {
      const current = await readMessages();
      const next = current.filter((entry) => entry.id !== id);
      if (next.length === current.length) {
        return { deleted: false, messages: current };
      }
      await writeMessages(next);
      return { deleted: true, messages: next };
    });

    if (!result.deleted) {
      sendJson(res, 404, { ok: false, error: 'Data tidak ditemukan' });
      return true;
    }

    broadcastMessages(result.messages);
    sendJson(res, 200, { ok: true, messages: result.messages });
    return true;
  }

  if (pathname.startsWith('/api/')) {
    sendJson(res, 404, { ok: false, error: 'Endpoint API tidak ditemukan.' });
    return true;
  }

  return false;
}

const server = http.createServer(async (req, res) => {
  try {
    let url;
    try {
      url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    } catch {
      sendJson(res, 400, { ok: false, error: 'URL tidak valid.' });
      return;
    }

    const pathname = url.pathname;
    if (await handleApi(req, res, pathname)) {
      return;
    }

    const method = req.method || 'GET';
    if (method !== 'GET' && method !== 'HEAD') {
      sendJson(res, 405, { ok: false, error: 'Method tidak diizinkan.' });
      return;
    }

    const isHead = method === 'HEAD';

    if (Object.prototype.hasOwnProperty.call(REDIRECT_ROUTES, pathname)) {
      res.writeHead(302, { Location: REDIRECT_ROUTES[pathname] });
      res.end();
      return;
    }

    if (Object.prototype.hasOwnProperty.call(PAGE_ROUTES, pathname)) {
      await serveFile(res, PAGE_ROUTES[pathname], isHead);
      return;
    }

    if (pathname === '/data.json') {
      await serveFile(res, DATA_FILE, isHead, 'no-store');
      return;
    }

    let decodedPath;
    try {
      decodedPath = decodeURIComponent(pathname);
    } catch {
      sendJson(res, 400, { ok: false, error: 'Path tidak valid.' });
      return;
    }

    // Strict allowlist: hanya izinkan file di dalam /css/ dan /js/
    if (decodedPath.startsWith('/css/')) {
      const resolved = path.resolve(CSS_DIR, decodedPath.slice('/css/'.length));
      if (!resolved.startsWith(CSS_DIR + path.sep)) {
        sendJson(res, 403, { ok: false, error: 'Akses ditolak.' });
        return;
      }
      await serveFile(res, resolved, isHead);
      return;
    }

    if (decodedPath.startsWith('/js/')) {
      const resolved = path.resolve(JS_DIR, decodedPath.slice('/js/'.length));
      if (!resolved.startsWith(JS_DIR + path.sep)) {
        sendJson(res, 403, { ok: false, error: 'Akses ditolak.' });
        return;
      }
      await serveFile(res, resolved, isHead);
      return;
    }

    sendJson(res, 404, { ok: false, error: 'Halaman atau file tidak ditemukan' });
  } catch (err) {
    const statusCode = (err && err.statusCode) || 500;
    const message = statusCode >= 500 ? 'Terjadi kesalahan pada server.' : err.message;
    if (statusCode >= 500) {
      console.error('[server error]', err);
    }
    if (!res.headersSent) {
      sendJson(res, statusCode, { ok: false, error: message });
    } else {
      res.end();
    }
  }
});

server.listen(PORT, HOST, () => {
  console.log(`Server berjalan di http://localhost:${PORT}`);
  console.log(`- Layar Utama : http://localhost:${PORT}/`);
  console.log(`- Tambah Pesan: http://localhost:${PORT}/add/`);
  console.log(`- Panel Admin : http://localhost:${PORT}/admin/`);
});
