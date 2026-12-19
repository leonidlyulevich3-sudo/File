const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { ensureConfig } = require('../server/config');
const { createServer } = require('../server/app');

async function withServer(run) {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-os-test-'));
  process.env.FARM_CONFIG_PATH = path.join(directory, 'farm.json');
  process.env.FARM_DATA_DIR = path.join(directory, 'data');
  delete process.env.FARM_AUTH_TOKEN;
  ensureConfig();
  const server = createServer();
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  try {
    await run(base);
  } finally {
    await new Promise((resolve) => server.close(resolve));
    fs.rmSync(directory, { recursive: true, force: true });
  }
}

test('farm API serves dashboard data and saves settings', async () => {
  await withServer(async (base) => {
    const health = await fetch(`${base}/api/health`).then((response) => response.json());
    assert.equal(health.ok, true);
    assert.equal(health.demoMode, true);

    const farm = await fetch(`${base}/api/farm`).then((response) => response.json());
    assert.equal(farm.gpus.length, 8);
    assert.equal(farm.source, 'demo');
    assert.equal(farm.config.mining.wallet, '');

    const updateResponse = await fetch(`${base}/api/settings`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        farm: { name: 'Тестовая ферма', worker: 'rig-test' },
        mining: { pool: 'stratum+tcp://pool.example:3333', wallet: 'wallet-address' }
      })
    });
    assert.equal(updateResponse.status, 200);
    const updated = await fetch(`${base}/api/farm`).then((response) => response.json());
    assert.equal(updated.config.farm.name, 'Тестовая ферма');
    assert.equal(updated.config.mining.walletConfigured, true);
    assert.equal(updated.config.mining.wallet, '');

    const gpuResponse = await fetch(`${base}/api/gpus/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intensity: 75, fanSpeed: 80 })
    });
    assert.equal(gpuResponse.status, 200);
    const gpu = await gpuResponse.json();
    assert.equal(gpu.gpu.intensity, 75);

    const invalidResponse = await fetch(`${base}/api/gpus/0`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ intensity: 500 })
    });
    assert.equal(invalidResponse.status, 400);

    const startResponse = await fetch(`${base}/api/miners/start`, { method: 'POST' });
    assert.equal(startResponse.status, 409);

    const page = await fetch(`${base}/`);
    assert.equal(page.status, 200);
    assert.match(await page.text(), /FARM\/\/OS/);
  });
});

test('API requires a token when FARM_AUTH_TOKEN is configured', async () => {
  await withServer(async (base) => {
    process.env.FARM_AUTH_TOKEN = 'test-token';
    const denied = await fetch(`${base}/api/farm`);
    assert.equal(denied.status, 401);
    const allowed = await fetch(`${base}/api/farm`, { headers: { 'X-Farm-Token': 'test-token' } });
    assert.equal(allowed.status, 200);
  });
});
