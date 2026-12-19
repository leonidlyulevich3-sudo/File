const test = require('node:test');
const assert = require('node:assert/strict');
const {
  parseVideoControllers,
  parseNvidiaSmi,
  parseAmdSmi,
  demoMetrics
} = require('../server/hardware');

test('WMI video controller JSON is normalized', () => {
  const controllers = parseVideoControllers(JSON.stringify([
    { Name: 'NVIDIA GeForce RTX 4090', AdapterCompatibility: 'NVIDIA' },
    { Name: 'AMD Radeon RX 7900 XTX', AdapterCompatibility: 'AMD' }
  ]));
  assert.equal(controllers.length, 2);
  assert.equal(controllers[0].id, '0');
  assert.equal(controllers[1].vendor, 'AMD');
});

test('NVIDIA CSV parser supports quoted GPU names', () => {
  const metrics = parseNvidiaSmi('0, "NVIDIA, RTX 4090", GPU-abc, 62, 95, 80, 70, 320.5, 450\n');
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0].name, 'NVIDIA, RTX 4090');
  assert.equal(metrics[0].metrics.temperature, 62);
  assert.equal(metrics[0].metrics.powerDraw, 320.5);
});

test('AMD JSON parser finds GPU metric objects', () => {
  const metrics = parseAmdSmi(JSON.stringify({
    gpu_data: [{
      gpu_id: 0,
      gpu_name: 'AMD Radeon RX 7900 XTX',
      temperature: 65,
      gpu_activity: 90,
      fan_speed: 55,
      power_draw: 250
    }]
  }));
  assert.equal(metrics.length, 1);
  assert.equal(metrics[0].metrics.utilization, 90);
  assert.equal(metrics[0].metrics.fanSpeed, 55);
});

test('parsers ignore a UTF-8 byte order mark', () => {
  const metrics = parseNvidiaSmi('\uFEFF0, NVIDIA RTX 4090, GPU-abc, 62, 95, 80, 70, 320.5, 450\n');
  assert.equal(metrics.length, 1);
  const controllers = parseVideoControllers('\uFEFF[{"Name":"GPU","AdapterCompatibility":"NVIDIA"}]');
  assert.equal(controllers.length, 1);
});

test('demo metrics stay within safe display ranges', () => {
  const metrics = demoMetrics(3, 1700000000000);
  assert.ok(metrics.temperature > 0);
  assert.ok(metrics.utilization >= 20 && metrics.utilization <= 99);
  assert.ok(metrics.fanSpeed >= 0 && metrics.fanSpeed <= 100);
});
