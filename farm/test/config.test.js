const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const {
  defaultConfig,
  loadConfig,
  updateSettings,
  updateGpu,
  toPublicConfig,
  validateConfig
} = require('../server/config');

test('default configuration contains eight GPUs', () => {
  const config = defaultConfig();
  assert.equal(config.gpus.length, 8);
  assert.equal(config.server.demoMode, true);
  assert.equal(config.server.host, '127.0.0.1');
  assert.doesNotThrow(() => validateConfig(config));
});

test('blank wallet preserves the saved wallet and is masked in public config', () => {
  const config = defaultConfig();
  config.mining.wallet = 'wallet-address';
  const updated = updateSettings(config, { mining: { wallet: '' } });
  assert.equal(updated.mining.wallet, 'wallet-address');
  const publicConfig = toPublicConfig(updated);
  assert.equal(publicConfig.mining.wallet, '');
  assert.equal(publicConfig.mining.walletConfigured, true);
});

test('GPU settings are range validated', () => {
  assert.throws(() => updateGpu(defaultConfig(), '0', { intensity: 101 }), /intensity/);
  assert.throws(() => updateGpu(defaultConfig(), '0', { fanSpeed: -1 }), /fanSpeed/);
  assert.throws(() => updateGpu(defaultConfig(), '99', { enabled: true }), /не найден/);
});

test('command template rejects unknown placeholders', () => {
  const config = defaultConfig();
  config.mining.commandTemplate = '--gpu {gpu} --unknown {secret}';
  assert.throws(() => validateConfig(config), /Неизвестный placeholder/);
});

test('configuration loader accepts a UTF-8 byte order mark', () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), 'farm-os-bom-'));
  const previousPath = process.env.FARM_CONFIG_PATH;
  process.env.FARM_CONFIG_PATH = path.join(directory, 'farm.json');
  fs.writeFileSync(process.env.FARM_CONFIG_PATH, `\uFEFF${JSON.stringify(defaultConfig())}`);
  try {
    assert.equal(loadConfig().gpus.length, 8);
  } finally {
    if (previousPath === undefined) {
      delete process.env.FARM_CONFIG_PATH;
    } else {
      process.env.FARM_CONFIG_PATH = previousPath;
    }
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
