function clamp(value, min, max) {
  return Math.max(min, Math.min(max, value));
}

function autotuneConfig(config, statuses, targetTemperature = 75) {
  if (!Number.isFinite(targetTemperature) || targetTemperature < 60 || targetTemperature > 85) {
    const error = new Error('Целевая температура должна быть от 60 до 85 °C');
    error.status = 400;
    throw error;
  }
  const next = JSON.parse(JSON.stringify(config));
  const statusMap = new Map(statuses.map((status) => [status.id, status]));
  const changes = [];
  for (const gpu of next.gpus) {
    if (!gpu.enabled) {
      continue;
    }
    const status = statusMap.get(gpu.id);
    const temperature = status?.temperature ?? 70;
    const utilization = status?.utilization ?? 70;
    const before = {
      intensity: gpu.intensity,
      fanSpeed: gpu.fanSpeed,
      powerLimit: gpu.powerLimit
    };
    const reasons = [];
    if (temperature > targetTemperature + 3) {
      gpu.intensity = clamp(gpu.intensity - 10, 1, 100);
      gpu.fanSpeed = clamp(gpu.fanSpeed + 10, 30, 100);
      gpu.powerLimit = clamp(gpu.powerLimit - 5, 50, 150);
      reasons.push('перегрев');
    } else if (temperature < targetTemperature - 8 && utilization > 80) {
      gpu.intensity = clamp(gpu.intensity + 5, 1, 100);
      gpu.fanSpeed = clamp(gpu.fanSpeed - 5, 30, 100);
      reasons.push('запас по температуре');
    } else if (utilization < 40 && temperature < targetTemperature) {
      gpu.intensity = clamp(gpu.intensity + 5, 1, 100);
      reasons.push('низкая загрузка');
    }
    gpu.fanSpeed = clamp(gpu.fanSpeed, 30, 100);
    const after = {
      intensity: gpu.intensity,
      fanSpeed: gpu.fanSpeed,
      powerLimit: gpu.powerLimit
    };
    if (JSON.stringify(before) !== JSON.stringify(after)) {
      changes.push({ id: gpu.id, name: gpu.name, before, after, reasons });
    }
  }
  return { config: next, changes };
}

module.exports = {
  clamp,
  autotuneConfig
};
