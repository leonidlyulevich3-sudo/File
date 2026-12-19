const test = require('node:test');
const assert = require('node:assert/strict');
const { defaultConfig } = require('../server/config');
const { autotuneConfig } = require('../server/tuning');

test('autotune lowers intensity and power on overheating GPU', () => {
  const config = defaultConfig();
  const statuses = config.gpus.map((gpu) => ({
    id: gpu.id,
    temperature: gpu.id === '0' ? 92 : 70,
    utilization: gpu.id === '0' ? 98 : 50
  }));
  const result = autotuneConfig(config, statuses, 75);
  assert.equal(result.config.gpus[0].intensity, 60);
  assert.equal(result.config.gpus[0].fanSpeed, 80);
  assert.equal(result.config.gpus[0].powerLimit, 95);
  assert.equal(result.changes.length, 1);
});

test('autotune rejects unsafe target temperatures', () => {
  assert.throws(() => autotuneConfig(defaultConfig(), [], 95), /60 до 85/);
});
