const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ROOT_DIR, configPath } = require('./config');

const execFileAsync = promisify(execFile);

function numberOrNull(value) {
  if (value === null || value === undefined || value === '') {
    return null;
  }
  const parsed = Number.parseFloat(String(value).replace(',', '.'));
  return Number.isFinite(parsed) ? parsed : null;
}

function parseCsvLine(line) {
  const values = [];
  let current = '';
  let quoted = false;
  for (let index = 0; index < line.length; index += 1) {
    const character = line[index];
    if (character === '"') {
      if (quoted && line[index + 1] === '"') {
        current += '"';
        index += 1;
      } else {
        quoted = !quoted;
      }
    } else if (character === ',' && !quoted) {
      values.push(current.trim());
      current = '';
    } else {
      current += character;
    }
  }
  values.push(current.trim());
  return values;
}

function parseVideoControllers(input) {
  if (!input) {
    return [];
  }
  const parsed = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : input;
  const items = Array.isArray(parsed) ? parsed : [parsed];
  return items
    .filter((item) => item && item.Name)
    .map((item, index) => ({
      index,
      id: String(index),
      name: String(item.Name),
      vendor: String(item.AdapterCompatibility || 'unknown'),
      driverVersion: item.DriverVersion ? String(item.DriverVersion) : null,
      pnpDeviceId: item.PNPDeviceID ? String(item.PNPDeviceID) : null
    }));
}

function parseNvidiaSmi(input) {
  if (!input) {
    return [];
  }
  return String(input).replace(/^\uFEFF/, '')
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean)
    .map((line) => parseCsvLine(line))
    .filter((columns) => columns.length >= 9 && Number.isInteger(Number(columns[0])))
    .map((columns) => ({
      index: Number(columns[0]),
      id: String(columns[0]),
      name: columns[1],
      uuid: columns[2] || null,
      metrics: {
        temperature: numberOrNull(columns[3]),
        utilization: numberOrNull(columns[4]),
        memoryUtilization: numberOrNull(columns[5]),
        fanSpeed: numberOrNull(columns[6]),
        powerDraw: numberOrNull(columns[7]),
        powerLimit: numberOrNull(columns[8])
      }
    }));
}

function parseAmdSmi(input) {
  if (!input) {
    return [];
  }
  const parsed = typeof input === 'string' ? JSON.parse(input.replace(/^\uFEFF/, '')) : input;
  const items = [];
  function visit(value) {
    if (Array.isArray(value)) {
      value.forEach(visit);
      return;
    }
    if (!value || typeof value !== 'object') {
      return;
    }
    const name = value.gpu_name ?? value.gpuName ?? value.name;
    const metricKeys = ['temperature', 'edge_temperature', 'gpu_activity', 'utilization', 'fan_speed', 'power_draw', 'power'];
    if (name && metricKeys.some((key) => Object.hasOwn(value, key))) {
      items.push(value);
    }
    Object.values(value).forEach(visit);
  }
  visit(parsed);
  return items.map((item, index) => ({
    index: Number(item.gpu_id ?? item.index ?? index),
    id: String(item.gpu_id ?? item.index ?? index),
    name: String(item.gpu_name ?? item.gpuName ?? item.name),
    uuid: item.gpu_uuid ?? item.uuid ?? null,
    metrics: {
      temperature: numberOrNull(item.temperature ?? item.edge_temperature ?? item.temp),
      utilization: numberOrNull(item.gpu_activity ?? item.utilization ?? item.gpu_utilization),
      memoryUtilization: numberOrNull(item.memory_usage ?? item.memory_utilization),
      fanSpeed: numberOrNull(item.fan_speed ?? item.fan),
      powerDraw: numberOrNull(item.power_draw ?? item.power),
      powerLimit: numberOrNull(item.power_limit)
    }
  }));
}

async function tryRun(command, args, timeout = 7000) {
  try {
    const { stdout } = await execFileAsync(command, args, {
      timeout,
      windowsHide: true,
      maxBuffer: 4 * 1024 * 1024
    });
    return stdout;
  } catch {
    return null;
  }
}

async function detectHardware() {
  if (process.platform !== 'win32') {
    return { controllers: [], metrics: [], source: 'demo' };
  }
  const controllerScript = 'Get-CimInstance Win32_VideoController | Select-Object Name,AdapterCompatibility,DriverVersion,PNPDeviceID | ConvertTo-Json -Compress -Depth 3';
  const controllerOutput = await tryRun('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', controllerScript], 9000);
  let controllers = [];
  try {
    controllers = parseVideoControllers(controllerOutput);
  } catch {
    controllers = [];
  }
  const nvidiaOutput = await tryRun('nvidia-smi.exe', [
    '--query-gpu=index,name,uuid,temperature.gpu,utilization.gpu,utilization.memory,fan.speed,power.draw,power.limit',
    '--format=csv,noheader,nounits'
  ]);
  let metrics = [];
  if (nvidiaOutput) {
    try {
      metrics = parseNvidiaSmi(nvidiaOutput);
    } catch {
      metrics = [];
    }
  }
  if (!metrics.length) {
    const amdOutput = await tryRun('amd-smi.exe', ['metric', '--json']);
    if (amdOutput) {
      try {
        metrics = parseAmdSmi(amdOutput);
      } catch {
        metrics = [];
      }
    }
  }
  return {
    controllers,
    metrics,
    source: metrics.length ? 'hardware' : controllers.length ? 'wmi' : 'demo'
  };
}

function demoMetrics(index, now = Date.now()) {
  const time = now / 1000;
  const temperature = Math.round((58 + (index % 4) * 4 + Math.sin(time / 8 + index) * 5) * 10) / 10;
  const utilization = Math.round(68 + (index % 3) * 8 + Math.sin(time / 5 + index * 0.7) * 12);
  const fanSpeed = Math.round(62 + (index % 5) * 5 + Math.cos(time / 9 + index) * 8);
  const powerDraw = Math.round(170 + (index % 4) * 35 + Math.sin(time / 6 + index) * 25);
  return {
    temperature,
    utilization: Math.max(20, Math.min(99, utilization)),
    memoryUtilization: Math.max(20, Math.min(99, utilization - 8)),
    fanSpeed: Math.max(0, Math.min(100, fanSpeed)),
    powerDraw,
    powerLimit: null
  };
}

function estimateHashrate(gpu, utilization) {
  if (!Number.isFinite(utilization)) {
    return null;
  }
  return Math.round((utilization / 100) * (gpu.intensity / 100) * 120 * 100) / 100;
}

async function getGpuStatuses(config, now = Date.now()) {
  const hardware = await detectHardware();
  const controllers = new Map(hardware.controllers.map((item) => [String(item.index), item]));
  const metrics = new Map(hardware.metrics.map((item) => [String(item.index), item]));
  const demo = hardware.source === 'demo';
  const gpus = config.gpus.map((gpu, index) => {
    const controller = controllers.get(String(index));
    const metric = metrics.get(String(index));
    const simulated = demo ? demoMetrics(index, now) : null;
    const values = metric?.metrics || simulated || {};
    const temperature = values.temperature ?? null;
    const utilization = values.utilization ?? null;
    const status = !gpu.enabled ? 'offline' : temperature !== null && temperature >= 85 ? 'warning' : 'online';
    return {
      ...gpu,
      name: controller?.name || gpu.name,
      vendor: controller?.vendor || gpu.vendor,
      uuid: metric?.uuid || null,
      temperature,
      utilization,
      memoryUtilization: values.memoryUtilization ?? null,
      fanSpeed: values.fanSpeed ?? null,
      powerDraw: values.powerDraw ?? null,
      powerLimitWatts: values.powerLimit ?? null,
      hashrateEstimate: estimateHashrate(gpu, utilization),
      status,
      source: metric ? 'hardware' : simulated ? 'demo' : 'wmi'
    };
  });
  return {
    gpus,
    source: hardware.source,
    detectedCount: Math.max(hardware.controllers.length, hardware.metrics.length)
  };
}

async function detectAndConfigure() {
  if (process.platform !== 'win32') {
    const error = new Error('Автоопределение GPU доступно только в Windows');
    error.status = 409;
    throw error;
  }
  const script = path.join(ROOT_DIR, 'windows', 'Initialize-Farm.ps1');
  const { stdout, stderr } = await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-File',
    script,
    '-ConfigPath',
    configPath()
  ], {
    timeout: 20000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  });
  return { stdout, stderr };
}

module.exports = {
  numberOrNull,
  parseCsvLine,
  parseVideoControllers,
  parseNvidiaSmi,
  parseAmdSmi,
  detectHardware,
  demoMetrics,
  getGpuStatuses,
  detectAndConfigure
};
