const fs = require('node:fs');
const path = require('node:path');

const ROOT_DIR = path.resolve(__dirname, '..');
const ALLOWED_PLACEHOLDERS = new Set([
  'pool',
  'wallet',
  'worker',
  'gpu',
  'intensity',
  'fan',
  'power',
  'coreOffset',
  'memoryOffset',
  'coin',
  'algorithm'
]);

function validationError(message) {
  const error = new Error(message);
  error.status = 400;
  return error;
}

function defaultGpu(index) {
  return {
    id: String(index),
    name: `GPU ${index + 1}`,
    vendor: 'unknown',
    enabled: true,
    intensity: 70,
    fanSpeed: 70,
    powerLimit: 100,
    coreOffset: 0,
    memoryOffset: 0
  };
}

function defaultConfig() {
  return {
    version: 1,
    farm: {
      name: 'Моя ферма',
      worker: 'rig-01'
    },
    mining: {
      pool: '',
      wallet: '',
      coin: 'ETH',
      algorithm: 'ETHASH',
      minerPath: '',
      commandTemplate: '--pool "{pool}" --wallet "{wallet}" --worker "{worker}" --gpu {gpu} --intensity {intensity} --fan {fan}'
    },
    server: {
      host: '127.0.0.1',
      port: 8787,
      demoMode: true
    },
    gpus: Array.from({ length: 8 }, (_, index) => defaultGpu(index)),
    updatedAt: new Date().toISOString()
  };
}

function configPath() {
  return process.env.FARM_CONFIG_PATH || path.join(ROOT_DIR, 'config', 'farm.json');
}

function dataDir() {
  return process.env.FARM_DATA_DIR || path.join(ROOT_DIR, 'data');
}

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function assertSafeToken(value, field, allowEmpty = true) {
  if (typeof value !== 'string') {
    throw validationError(`${field} должен быть строкой`);
  }
  const trimmed = value.trim();
  if (!trimmed && allowEmpty) {
    return '';
  }
  if (!trimmed) {
    throw validationError(`${field} не может быть пустым`);
  }
  if (trimmed.length > 256) {
    throw validationError(`${field} слишком длинный`);
  }
  if (/[\s\x00-\x1F"\\<>&|]/.test(trimmed)) {
    throw validationError(`${field} содержит недопустимые символы`);
  }
  return trimmed;
}

function validateGpu(gpu) {
  if (!gpu || typeof gpu !== 'object') {
    throw validationError('Некорректная конфигурация GPU');
  }
  if (typeof gpu.id !== 'string' || !/^\d+$/.test(gpu.id)) {
    throw validationError('ID GPU должен быть числом');
  }
  if (typeof gpu.name !== 'string' || !gpu.name.trim() || gpu.name.length > 80) {
    throw validationError('Название GPU должно содержать от 1 до 80 символов');
  }
  if (typeof gpu.vendor !== 'string' || gpu.vendor.length > 80) {
    throw validationError('Некорректный вендор GPU');
  }
  if (typeof gpu.enabled !== 'boolean') {
    throw validationError('Поле enabled должно быть логическим');
  }
  const integerFields = {
    intensity: [1, 100],
    fanSpeed: [0, 100],
    powerLimit: [50, 150],
    coreOffset: [-2000, 2000],
    memoryOffset: [-2000, 2000]
  };
  for (const [field, [min, max]] of Object.entries(integerFields)) {
    if (!Number.isInteger(gpu[field]) || gpu[field] < min || gpu[field] > max) {
      throw validationError(`${field} должен быть целым числом от ${min} до ${max}`);
    }
  }
}

function validateCommandTemplate(template) {
  if (typeof template !== 'string' || !template.trim() || template.length > 1000) {
    throw validationError('commandTemplate должен содержать от 1 до 1000 символов');
  }
  if (/[\x00-\x1F]/.test(template)) {
    throw validationError('commandTemplate содержит недопустимые символы');
  }
  const placeholders = [...template.matchAll(/\{([a-zA-Z]+)\}/g)].map((match) => match[1]);
  for (const placeholder of placeholders) {
    if (!ALLOWED_PLACEHOLDERS.has(placeholder)) {
      throw validationError(`Неизвестный placeholder {${placeholder}}`);
    }
  }
  if (!placeholders.includes('gpu')) {
    throw validationError('commandTemplate должен содержать placeholder {gpu}');
  }
}

function validateConfig(config) {
  if (!config || typeof config !== 'object' || config.version !== 1) {
    throw validationError('Поддерживается только формат конфигурации version 1');
  }
  if (!config.farm || typeof config.farm.name !== 'string' || !config.farm.name.trim() || config.farm.name.length > 80) {
    throw validationError('Некорректное название фермы');
  }
  assertSafeToken(config.farm.worker, 'worker', false);
  if (!config.mining || typeof config.mining !== 'object') {
    throw validationError('Отсутствует секция mining');
  }
  assertSafeToken(config.mining.pool, 'pool');
  assertSafeToken(config.mining.wallet, 'wallet');
  assertSafeToken(config.mining.coin, 'coin', false);
  assertSafeToken(config.mining.algorithm, 'algorithm', false);
  if (typeof config.mining.minerPath !== 'string' || config.mining.minerPath.length > 500 || /[\x00-\x1F]/.test(config.mining.minerPath)) {
    throw validationError('Некорректный путь к майнеру');
  }
  validateCommandTemplate(config.mining.commandTemplate);
  if (!config.server || typeof config.server.host !== 'string' || !Number.isInteger(config.server.port) || config.server.port < 1 || config.server.port > 65535 || typeof config.server.demoMode !== 'boolean') {
    throw validationError('Некорректная секция server');
  }
  if (!Array.isArray(config.gpus) || config.gpus.length < 1 || config.gpus.length > 16) {
    throw validationError('Ферма должна содержать от 1 до 16 GPU');
  }
  const ids = new Set();
  for (const gpu of config.gpus) {
    validateGpu(gpu);
    if (ids.has(gpu.id)) {
      throw validationError(`Дублируется ID GPU ${gpu.id}`);
    }
    ids.add(gpu.id);
  }
  return config;
}

function normalizeConfig(input) {
  const base = defaultConfig();
  if (!input || typeof input !== 'object') {
    return base;
  }
  const config = {
    ...base,
    ...input,
    farm: { ...base.farm, ...(input.farm || {}) },
    mining: { ...base.mining, ...(input.mining || {}) },
    server: { ...base.server, ...(input.server || {}) },
    gpus: Array.isArray(input.gpus) && input.gpus.length
      ? input.gpus.map((gpu, index) => ({ ...defaultGpu(index), ...gpu, id: String(gpu.id ?? index) }))
      : base.gpus,
    updatedAt: input.updatedAt || base.updatedAt
  };
  return validateConfig(config);
}

function loadConfig() {
  const file = configPath();
  if (!fs.existsSync(file)) {
    return defaultConfig();
  }
  return normalizeConfig(JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')));
}

function saveConfig(config) {
  validateConfig(config);
  const file = configPath();
  const next = { ...config, updatedAt: new Date().toISOString() };
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, `${JSON.stringify(next, null, 2)}\n`, { mode: 0o600 });
  fs.renameSync(temporary, file);
  return next;
}

function ensureConfig() {
  if (!fs.existsSync(configPath())) {
    saveConfig(defaultConfig());
  }
  return loadConfig();
}

function updateSettings(config, input) {
  const next = clone(config);
  if (input.farm && typeof input.farm === 'object') {
    if (Object.hasOwn(input.farm, 'name')) {
      next.farm.name = String(input.farm.name).trim();
    }
    if (Object.hasOwn(input.farm, 'worker')) {
      next.farm.worker = String(input.farm.worker).trim();
    }
  }
  if (input.mining && typeof input.mining === 'object') {
    for (const field of ['pool', 'coin', 'algorithm', 'minerPath', 'commandTemplate']) {
      if (Object.hasOwn(input.mining, field)) {
        next.mining[field] = String(input.mining[field]).trim();
      }
    }
    if (Object.hasOwn(input.mining, 'wallet') && String(input.mining.wallet).trim()) {
      next.mining.wallet = String(input.mining.wallet).trim();
    }
  }
  return validateConfig(next);
}

function updateGpu(config, id, input) {
  const next = clone(config);
  const gpu = next.gpus.find((item) => item.id === String(id));
  if (!gpu) {
    const error = new Error(`GPU ${id} не найден`);
    error.status = 404;
    throw error;
  }
  if (Object.hasOwn(input, 'name')) {
    gpu.name = String(input.name).trim();
  }
  if (Object.hasOwn(input, 'enabled')) {
    if (typeof input.enabled !== 'boolean') {
      throw validationError('enabled должен быть логическим');
    }
    gpu.enabled = input.enabled;
  }
  for (const field of ['intensity', 'fanSpeed', 'powerLimit', 'coreOffset', 'memoryOffset']) {
    if (Object.hasOwn(input, field)) {
      gpu[field] = Number(input[field]);
    }
  }
  validateGpu(gpu);
  return validateConfig(next);
}

function toPublicConfig(config) {
  const next = clone(config);
  next.mining.walletConfigured = Boolean(config.mining.wallet);
  next.mining.wallet = '';
  return next;
}

module.exports = {
  ROOT_DIR,
  defaultGpu,
  defaultConfig,
  configPath,
  dataDir,
  loadConfig,
  saveConfig,
  ensureConfig,
  updateSettings,
  updateGpu,
  toPublicConfig,
  validateConfig
};
