const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const {
  ROOT_DIR,
  ensureConfig,
  loadConfig,
  saveConfig,
  updateSettings,
  updateGpu,
  toPublicConfig
} = require('./config');
const { getGpuStatuses, detectAndConfigure } = require('./hardware');
const { autotuneConfig } = require('./tuning');
const { minerState, startMiners, stopMiners, restartMiners } = require('./miners');

const PUBLIC_DIR = path.join(ROOT_DIR, 'public');
const CONTENT_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.ico': 'image/x-icon'
};

class HttpError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function sendJson(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'Content-Length': Buffer.byteLength(body)
  });
  res.end(body);
}

function readJson(req) {
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', (chunk) => {
      body += chunk;
      if (body.length > 65536) {
        reject(new HttpError(413, 'Слишком большой запрос'));
        req.destroy();
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch {
        reject(new HttpError(400, 'Некорректный JSON'));
      }
    });
    req.on('error', reject);
  });
}

function isLoopback(host) {
  return ['127.0.0.1', 'localhost', '::1'].includes(host);
}

function authorized(req) {
  const token = process.env.FARM_AUTH_TOKEN;
  if (!token) {
    return true;
  }
  return req.headers['x-farm-token'] === token || req.headers.authorization === `Bearer ${token}`;
}

function serveStatic(req, res, pathname) {
  let relative;
  try {
    relative = pathname === '/' ? 'index.html' : decodeURIComponent(pathname).replace(/^\/+/, '');
  } catch {
    throw new HttpError(400, 'Некорректный URL');
  }
  const file = path.resolve(PUBLIC_DIR, relative);
  if (!file.startsWith(`${PUBLIC_DIR}${path.sep}`)) {
    throw new HttpError(403, 'Доступ запрещён');
  }
  if (!fs.existsSync(file) || !fs.statSync(file).isFile()) {
    throw new HttpError(404, 'Файл не найден');
  }
  const extension = path.extname(file).toLowerCase();
  const body = fs.readFileSync(file);
  res.writeHead(200, {
    'Content-Type': CONTENT_TYPES[extension] || 'application/octet-stream',
    'Content-Length': body.length,
    'Cache-Control': 'no-cache',
    'X-Content-Type-Options': 'nosniff'
  });
  res.end(req.method === 'HEAD' ? undefined : body);
}

async function handleApi(req, res, pathname) {
  if (req.method === 'GET' && pathname === '/api/health') {
    const config = loadConfig();
    sendJson(res, 200, {
      ok: true,
      demoMode: config.server.demoMode,
      platform: process.platform,
      controlEnabled: process.env.FARM_ALLOW_MINER_CONTROL === '1'
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/farm') {
    const config = loadConfig();
    const statuses = await getGpuStatuses(config);
    const miners = await minerState();
    sendJson(res, 200, {
      config: toPublicConfig(config),
      ...statuses,
      miners,
      serverTime: new Date().toISOString()
    });
    return;
  }
  if (req.method === 'GET' && pathname === '/api/miners') {
    sendJson(res, 200, { miners: await minerState() });
    return;
  }
  if (req.method === 'PUT' && pathname === '/api/settings') {
    const body = await readJson(req);
    const updated = updateSettings(loadConfig(), body);
    const saved = saveConfig(updated);
    sendJson(res, 200, { config: toPublicConfig(saved) });
    return;
  }
  const gpuMatch = pathname.match(/^\/api\/gpus\/(\d+)$/);
  if (req.method === 'PUT' && gpuMatch) {
    const body = await readJson(req);
    const updated = updateGpu(loadConfig(), gpuMatch[1], body);
    const saved = saveConfig(updated);
    const gpu = saved.gpus.find((item) => item.id === gpuMatch[1]);
    sendJson(res, 200, { gpu });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/autotune') {
    const body = await readJson(req);
    const targetTemperature = Number(body.targetTemperature ?? 75);
    const config = loadConfig();
    const statuses = await getGpuStatuses(config);
    const result = autotuneConfig(config, statuses.gpus, targetTemperature);
    const saved = saveConfig(result.config);
    const nextStatuses = await getGpuStatuses(saved);
    sendJson(res, 200, {
      config: toPublicConfig(saved),
      changes: result.changes,
      ...nextStatuses
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/hardware/detect') {
    await detectAndConfigure();
    const config = loadConfig();
    const statuses = await getGpuStatuses(config);
    sendJson(res, 200, {
      config: toPublicConfig(config),
      ...statuses,
      message: 'Конфигурация GPU обновлена'
    });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/miners/start') {
    sendJson(res, 200, { miners: await startMiners() });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/miners/stop') {
    sendJson(res, 200, { miners: await stopMiners() });
    return;
  }
  if (req.method === 'POST' && pathname === '/api/miners/restart') {
    sendJson(res, 200, { miners: await restartMiners() });
    return;
  }
  throw new HttpError(404, 'API-метод не найден');
}

function createServer() {
  return http.createServer(async (req, res) => {
    try {
      const url = new URL(req.url, 'http://localhost');
      if (url.pathname.startsWith('/api/')) {
        if (!authorized(req)) {
          throw new HttpError(401, 'Требуется токен доступа');
        }
        await handleApi(req, res, url.pathname);
        return;
      }
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        throw new HttpError(405, 'Метод не поддерживается');
      }
      serveStatic(req, res, url.pathname);
    } catch (error) {
      const status = Number.isInteger(error.status) ? error.status : 500;
      if (status >= 500) {
        console.error(error);
      }
      if (!res.headersSent) {
        sendJson(res, status, { error: error.message || 'Внутренняя ошибка сервера' });
      } else {
        res.end();
      }
    }
  });
}

function startServer() {
  const config = ensureConfig();
  if (!isLoopback(config.server.host) && !process.env.FARM_AUTH_TOKEN) {
    throw new Error('Для неместного адреса задайте FARM_AUTH_TOKEN');
  }
  const server = createServer();
  server.listen(config.server.port, config.server.host, () => {
    console.log(`FARM/OS доступен на http://${config.server.host}:${config.server.port}`);
  });
  return server;
}

module.exports = {
  HttpError,
  createServer,
  startServer,
  isLoopback,
  authorized
};
