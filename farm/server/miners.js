const fs = require('node:fs');
const path = require('node:path');
const { execFile } = require('node:child_process');
const { promisify } = require('node:util');
const { ROOT_DIR, configPath, dataDir, loadConfig } = require('./config');

const execFileAsync = promisify(execFile);

function statePath() {
  return path.join(dataDir(), 'miners.json');
}

function readState() {
  const file = statePath();
  if (!fs.existsSync(file)) {
    return { processes: [] };
  }
  try {
    const state = JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, ''));
    return { processes: Array.isArray(state.processes) ? state.processes : [] };
  } catch {
    return { processes: [] };
  }
}

function writeState(state) {
  const file = statePath();
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify(state, null, 2)}\n`, { mode: 0o600 });
}

function controlEnabled() {
  return process.env.FARM_ALLOW_MINER_CONTROL === '1';
}

async function minerState() {
  const config = loadConfig();
  const state = readState();
  const processes = state.processes.filter((entry) => {
    if (!entry.pid) {
      return false;
    }
    try {
      process.kill(entry.pid, 0);
      return true;
    } catch {
      return false;
    }
  });
  if (processes.length !== state.processes.length) {
    writeState({ processes });
  }
  return {
    demoMode: config.server.demoMode,
    controlEnabled: controlEnabled(),
    processes
  };
}

async function runWindowsScript(scriptName) {
  if (process.platform !== 'win32') {
    const error = new Error('Управление майнерами доступно только в Windows');
    error.status = 409;
    throw error;
  }
  if (!controlEnabled()) {
    const error = new Error('Реальное управление отключено. Задайте FARM_ALLOW_MINER_CONTROL=1 и demoMode=false вручную');
    error.status = 409;
    throw error;
  }
  const script = path.join(ROOT_DIR, 'windows', scriptName);
  const { stdout, stderr } = await execFileAsync('powershell.exe', [
    '-NoProfile',
    '-NonInteractive',
    '-File',
    script,
    '-ConfigPath',
    configPath(),
    '-DataDir',
    dataDir()
  ], {
    env: { ...process.env, FARM_ALLOW_MINER_CONTROL: '1' },
    timeout: 20000,
    windowsHide: true,
    maxBuffer: 4 * 1024 * 1024
  });
  return { stdout, stderr };
}

async function startMiners() {
  const config = loadConfig();
  if (config.server.demoMode) {
    const error = new Error('Демо-режим активен. Отключите его в config/farm.json после проверки настроек');
    error.status = 409;
    throw error;
  }
  if (!config.mining.pool || !config.mining.wallet || !config.mining.minerPath) {
    const error = new Error('Для запуска укажите pool, wallet и minerPath в config/farm.json');
    error.status = 409;
    throw error;
  }
  await runWindowsScript('Start-Farm.ps1');
  return minerState();
}

async function stopMiners() {
  await runWindowsScript('Stop-Farm.ps1');
  return minerState();
}

async function restartMiners() {
  const config = loadConfig();
  if (config.server.demoMode) {
    const error = new Error('Демо-режим активен');
    error.status = 409;
    throw error;
  }
  await runWindowsScript('Restart-Farm.ps1');
  return minerState();
}

module.exports = {
  controlEnabled,
  readState,
  writeState,
  minerState,
  startMiners,
  stopMiners,
  restartMiners
};
