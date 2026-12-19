const state = {
  farm: null,
  loaded: false,
  loading: false,
  settingsDirty: false,
  gpuDirty: new Set(),
  toastTimer: null
};

const byId = (id) => document.getElementById(id);

function escapeHtml(value) {
  return String(value ?? '').replace(/[&<>"']/g, (character) => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  })[character]);
}

function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function formatValue(value, suffix = '', digits = 0) {
  return Number.isFinite(value) ? `${value.toFixed(digits)}${suffix}` : '—';
}

function statusLabel(status) {
  return {
    online: 'Онлайн',
    offline: 'Отключена',
    warning: 'Перегрев'
  }[status] || 'Неизвестно';
}

function showToast(message, isError = false) {
  const toast = byId('toast');
  toast.textContent = message;
  toast.classList.toggle('error', isError);
  toast.classList.add('visible');
  clearTimeout(state.toastTimer);
  state.toastTimer = setTimeout(() => toast.classList.remove('visible'), 4200);
}

function setConnectionBadge(kind, text) {
  const badge = byId('connection-badge');
  badge.className = `badge badge-${kind}`;
  badge.textContent = text;
}

async function api(path, options = {}) {
  const token = localStorage.getItem('farmToken') || '';
  const headers = {
    ...(options.body ? { 'Content-Type': 'application/json' } : {}),
    ...(token ? { 'X-Farm-Token': token } : {}),
    ...(options.headers || {})
  };
  const response = await fetch(path, { ...options, headers });
  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }
  if (!response.ok) {
    const error = new Error(data.error || `Ошибка сервера: ${response.status}`);
    error.status = response.status;
    if (response.status === 401) {
      byId('token-button').hidden = false;
    }
    throw error;
  }
  return data;
}

function metric(label, value, percent, warm = false) {
  return `
    <div class="metric">
      <div class="metric-heading"><span>${label}</span><strong>${value}</strong></div>
      <div class="bar${warm ? ' bar-warm' : ''}"><i style="width:${clamp(percent, 0, 100)}%"></i></div>
    </div>`;
}

function gpuCard(gpu, index) {
  const temperature = Number.isFinite(gpu.temperature) ? gpu.temperature : 0;
  const utilization = Number.isFinite(gpu.utilization) ? gpu.utilization : 0;
  const fanSpeed = Number.isFinite(gpu.fanSpeed) ? gpu.fanSpeed : 0;
  return `
    <article class="gpu-card" data-card-id="${escapeHtml(gpu.id)}">
      <div class="gpu-card-header">
        <div>
          <span class="gpu-index">GPU ${String(index + 1).padStart(2, '0')}</span>
          <h3>${escapeHtml(gpu.name)}</h3>
          <span class="vendor">${escapeHtml(gpu.vendor)}</span>
        </div>
        <label class="switch" title="Включить или отключить GPU">
          <input class="gpu-enabled" type="checkbox" ${gpu.enabled ? 'checked' : ''} aria-label="Включить ${escapeHtml(gpu.name)}">
          <span></span>
        </label>
      </div>
      <div class="gpu-metrics">
        ${metric('Температура', formatValue(gpu.temperature, ' °C', 1), temperature, temperature >= 85)}
        ${metric('Загрузка', formatValue(gpu.utilization, '%'), utilization)}
        ${metric('Вентиляторы', formatValue(gpu.fanSpeed, '%'), fanSpeed)}
      </div>
      <div class="hint gpu-extra">Питание: ${formatValue(gpu.powerDraw, ' Вт')} · Hashrate: ${formatValue(gpu.hashrateEstimate, ' MH/s', 2)}</div>
      <div class="gpu-card-footer">
        <span class="status-text ${gpu.status}">${statusLabel(gpu.status)}</span>
        <button class="button button-ghost button-small save-gpu" type="button">Сохранить</button>
      </div>
      <details class="advanced">
        <summary>Продвинутые настройки</summary>
        <div class="advanced-grid">
          <label>Интенсивность, %<input class="input-intensity" type="number" min="1" max="100" value="${gpu.intensity}"></label>
          <label>Обороты вентилятора, %<input class="input-fan" type="number" min="0" max="100" value="${gpu.fanSpeed}"></label>
          <label>Лимит питания, %<input class="input-power" type="number" min="50" max="150" value="${gpu.powerLimit}"></label>
          <label>Core offset<input class="input-core" type="number" min="-2000" max="2000" value="${gpu.coreOffset}"></label>
          <label>Memory offset<input class="input-memory" type="number" min="-2000" max="2000" value="${gpu.memoryOffset}"></label>
        </div>
      </details>
    </article>`;
}

function renderStats(gpus) {
  const online = gpus.filter((gpu) => gpu.status !== 'offline').length;
  const temperatures = gpus.map((gpu) => gpu.temperature).filter(Number.isFinite);
  const powers = gpus.map((gpu) => gpu.powerDraw).filter(Number.isFinite);
  const hashrates = gpus.map((gpu) => gpu.hashrateEstimate).filter(Number.isFinite);
  const averageTemperature = temperatures.length ? temperatures.reduce((sum, value) => sum + value, 0) / temperatures.length : null;
  const totalPower = powers.length ? powers.reduce((sum, value) => sum + value, 0) : null;
  const totalHashrate = hashrates.length ? hashrates.reduce((sum, value) => sum + value, 0) : null;
  byId('stat-online').textContent = String(online);
  byId('stat-gpu-count').textContent = `из ${gpus.length}`;
  byId('stat-temperature').textContent = formatValue(averageTemperature, ' °C', 1);
  byId('stat-power').textContent = formatValue(totalPower, ' Вт');
  byId('stat-hashrate').textContent = formatValue(totalHashrate, ' MH/s', 1);
}

function renderRack(gpus) {
  byId('rack-visual').innerHTML = gpus.map((gpu, index) => `
    <div class="rack-unit ${gpu.status}" style="--i:${index}" data-gpu-id="${escapeHtml(gpu.id)}" role="button" tabindex="0" aria-label="Открыть настройки ${escapeHtml(gpu.name)}">
      <span class="rack-led"></span>
      <div class="rack-label">GPU ${String(index + 1).padStart(2, '0')}<small>${escapeHtml(gpu.name)}</small></div>
      <div class="rack-fans"><span class="mini-fan"></span><span class="mini-fan"></span><span class="mini-fan"></span></div>
      <span class="rack-temp">${formatValue(gpu.temperature, '°')}</span>
    </div>`).join('');
  byId('rack-visual').querySelectorAll('.rack-unit').forEach((unit) => {
    const openGpu = () => {
      const card = document.querySelector(`[data-card-id="${unit.dataset.gpuId}"]`);
      if (card) {
        card.scrollIntoView({ behavior: 'smooth', block: 'center' });
        card.animate([{ borderColor: 'rgba(85,246,196,0.9)' }, { borderColor: 'rgba(148,163,184,0.16)' }], { duration: 1400 });
      }
    };
    unit.addEventListener('click', openGpu);
    unit.addEventListener('keydown', (event) => {
      if (event.key === 'Enter' || event.key === ' ') {
        event.preventDefault();
        openGpu();
      }
    });
  });
}

function renderGpuGrid(gpus) {
  const existing = new Map([...document.querySelectorAll('.gpu-card')].map((card) => [card.dataset.cardId, card]));
  byId('gpu-grid').innerHTML = gpus.map((gpu, index) => {
    if (state.gpuDirty.has(gpu.id) && existing.has(gpu.id)) {
      return existing.get(gpu.id).outerHTML;
    }
    return gpuCard(gpu, index);
  }).join('');
  byId('gpu-grid').querySelectorAll('.gpu-card').forEach((card) => {
    const id = card.dataset.cardId;
    card.querySelectorAll('input').forEach((input) => {
      input.addEventListener('input', () => state.gpuDirty.add(id));
      input.addEventListener('change', () => state.gpuDirty.add(id));
    });
    card.querySelector('.save-gpu').addEventListener('click', () => saveGpu(id, card));
  });
}

function renderSettings(config) {
  byId('farm-name').value = config.farm.name;
  byId('farm-worker').value = config.farm.worker;
  byId('mining-pool').value = config.mining.pool;
  byId('mining-wallet').value = '';
  byId('mining-coin').value = config.mining.coin;
  byId('mining-algorithm').value = config.mining.algorithm;
  byId('mining-path').value = config.mining.minerPath;
  byId('mining-template').value = config.mining.commandTemplate;
  byId('wallet-status').textContent = config.mining.walletConfigured
    ? 'Wallet сохранён в конфигурации. Введите новый, чтобы заменить.'
    : 'Wallet пока не задан.';
}

function renderMiners(miners) {
  const processes = miners?.processes || [];
  byId('miner-count').textContent = `${processes.length} запущено`;
  byId('miner-processes').innerHTML = processes.length
    ? processes.map((entry) => `
      <div class="process-item">
        <strong>GPU ${escapeHtml(entry.gpuId)}</strong>
        <span>PID ${escapeHtml(entry.pid)}</span>
        <span>${escapeHtml(entry.startedAt || '')}</span>
      </div>`).join('')
    : '<p class="hint">Процессы не запущены</p>';
}

function render(data) {
  state.farm = data;
  const { config, gpus = [] } = data;
  byId('demo-banner').hidden = !config.server.demoMode;
  byId('rack-source').textContent = data.source === 'hardware' ? 'hardware' : data.source === 'wmi' ? 'WMI' : 'демо';
  renderStats(gpus);
  renderRack(gpus);
  renderGpuGrid(gpus);
  if (!state.settingsDirty) {
    renderSettings(config);
  }
  renderMiners(data.miners);
}

async function loadFarm({ silent = false } = {}) {
  if (state.loading) {
    return;
  }
  state.loading = true;
  if (!silent) {
    setConnectionBadge('wait', 'Подключение');
  }
  try {
    const data = await api('/api/farm');
    state.loaded = true;
    render(data);
    setConnectionBadge('online', 'Сервер онлайн');
    byId('token-button').hidden = true;
  } catch (error) {
    setConnectionBadge('error', 'Нет связи');
    if (!state.loaded || error.status === 401) {
      showToast(error.message, true);
    }
  } finally {
    state.loading = false;
  }
}

async function saveGpu(id, card) {
  const payload = {
    enabled: card.querySelector('.gpu-enabled').checked,
    intensity: Number(card.querySelector('.input-intensity').value),
    fanSpeed: Number(card.querySelector('.input-fan').value),
    powerLimit: Number(card.querySelector('.input-power').value),
    coreOffset: Number(card.querySelector('.input-core').value),
    memoryOffset: Number(card.querySelector('.input-memory').value)
  };
  try {
    await api(`/api/gpus/${id}`, { method: 'PUT', body: JSON.stringify(payload) });
    state.gpuDirty.delete(id);
    showToast(`Настройки GPU ${id} сохранены`);
    await loadFarm({ silent: true });
  } catch (error) {
    showToast(error.message, true);
  }
}

async function saveSettings(event) {
  event.preventDefault();
  const payload = {
    farm: {
      name: byId('farm-name').value,
      worker: byId('farm-worker').value
    },
    mining: {
      pool: byId('mining-pool').value,
      wallet: byId('mining-wallet').value,
      coin: byId('mining-coin').value,
      algorithm: byId('mining-algorithm').value,
      minerPath: byId('mining-path').value,
      commandTemplate: byId('mining-template').value
    }
  };
  try {
    await api('/api/settings', { method: 'PUT', body: JSON.stringify(payload) });
    state.settingsDirty = false;
    showToast('Настройки фермы сохранены');
    await loadFarm({ silent: true });
  } catch (error) {
    showToast(error.message, true);
  }
}

async function runAutotune() {
  const buttons = [byId('autotune-button'), byId('apply-autotune')];
  buttons.forEach((button) => { button.disabled = true; });
  try {
    const data = await api('/api/autotune', {
      method: 'POST',
      body: JSON.stringify({ targetTemperature: Number(byId('target-temperature').value) })
    });
    showToast(data.changes.length ? `Автотюнинг применён к ${data.changes.length} GPU` : 'Изменения не требуются');
    await loadFarm({ silent: true });
  } catch (error) {
    showToast(error.message, true);
  } finally {
    buttons.forEach((button) => { button.disabled = false; });
  }
}

async function detectHardware() {
  const button = byId('detect-button');
  button.disabled = true;
  try {
    const data = await api('/api/hardware/detect', { method: 'POST' });
    showToast(data.message || 'GPU определены');
    await loadFarm({ silent: true });
  } catch (error) {
    showToast(error.message, true);
  } finally {
    button.disabled = false;
  }
}

async function minerAction(action) {
  try {
    await api(`/api/miners/${action}`, { method: 'POST' });
    showToast(`Команда ${action} выполнена`);
    await loadFarm({ silent: true });
  } catch (error) {
    showToast(error.message, true);
  }
}

function init() {
  byId('settings-form').addEventListener('submit', saveSettings);
  byId('settings-form').addEventListener('input', () => { state.settingsDirty = true; });
  byId('refresh-button').addEventListener('click', () => loadFarm());
  byId('autotune-button').addEventListener('click', runAutotune);
  byId('apply-autotune').addEventListener('click', runAutotune);
  byId('detect-button').addEventListener('click', detectHardware);
  byId('start-miners').addEventListener('click', () => minerAction('start'));
  byId('stop-miners').addEventListener('click', () => minerAction('stop'));
  byId('restart-miners').addEventListener('click', () => minerAction('restart'));
  byId('target-temperature').addEventListener('input', (event) => {
    byId('target-output').value = event.target.value;
  });
  byId('token-button').addEventListener('click', () => {
    const token = prompt('Введите токен FARM_AUTH_TOKEN');
    if (token) {
      localStorage.setItem('farmToken', token);
      loadFarm();
    }
  });
  loadFarm();
  setInterval(() => loadFarm({ silent: true }), 5000);
}

init();
