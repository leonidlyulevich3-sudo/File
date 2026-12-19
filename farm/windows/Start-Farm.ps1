param(
  [string]$ConfigPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../config/farm.json')),
  [string]$DataDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../data'))
)

$ErrorActionPreference = 'Stop'

function Assert-SafeValue {
  param(
    [string]$Value,
    [string]$Name
  )
  if ([string]::IsNullOrWhiteSpace($Value)) {
    throw "$Name не может быть пустым"
  }
  if ($Value -match '[\s\x00-\x1F"\\<>&|]') {
    throw "$Name содержит недопустимые символы"
  }
}

if ($env:FARM_ALLOW_MINER_CONTROL -ne '1') {
  throw 'Реальное управление отключено. Задайте FARM_ALLOW_MINER_CONTROL=1.'
}
if (-not (Test-Path -LiteralPath $ConfigPath)) {
  throw "Конфигурация не найдена: $ConfigPath"
}

$config = Get-Content -Raw -LiteralPath $ConfigPath | ConvertFrom-Json
if ($config.server.demoMode) {
  throw 'Демо-режим активен. Отключите demoMode вручную после проверки конфигурации.'
}
if ([string]::IsNullOrWhiteSpace($config.mining.pool) -or [string]::IsNullOrWhiteSpace($config.mining.wallet) -or [string]::IsNullOrWhiteSpace($config.mining.minerPath)) {
  throw 'Укажите pool, wallet и minerPath в конфигурации.'
}
Assert-SafeValue $config.mining.pool 'pool'
Assert-SafeValue $config.mining.wallet 'wallet'
Assert-SafeValue $config.farm.worker 'worker'
Assert-SafeValue $config.mining.coin 'coin'
Assert-SafeValue $config.mining.algorithm 'algorithm'
if (($config.mining.minerPath -match '[\x00-\x1F"]') -or (-not [System.IO.Path]::IsPathRooted($config.mining.minerPath))) {
  throw 'minerPath должен быть корректным абсолютным путем'
}

New-Item -ItemType Directory -Force -Path $DataDir | Out-Null
$stateFile = Join-Path $DataDir 'miners.json'
$state = if (Test-Path -LiteralPath $stateFile) { Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json } else { [ordered]@{ processes = @() } }
$processes = @($state.processes | Where-Object { $null -ne $_ })
$runningGpuIds = @($processes | ForEach-Object { [string]$_.gpuId })

foreach ($gpu in @($config.gpus)) {
  if ((-not $gpu.enabled) -or ($runningGpuIds -contains [string]$gpu.id)) {
    continue
  }
  $arguments = [string]$config.mining.commandTemplate
  $replacements = @{
    pool = [string]$config.mining.pool
    wallet = [string]$config.mining.wallet
    worker = [string]$config.farm.worker
    gpu = [string]$gpu.id
    intensity = [string]$gpu.intensity
    fan = [string]$gpu.fanSpeed
    power = [string]$gpu.powerLimit
    coreOffset = [string]$gpu.coreOffset
    memoryOffset = [string]$gpu.memoryOffset
    coin = [string]$config.mining.coin
    algorithm = [string]$config.mining.algorithm
  }
  foreach ($key in $replacements.Keys) {
    $arguments = $arguments.Replace('{' + $key + '}', [string]$replacements[$key])
  }
  if ($arguments -match '\{[a-zA-Z]+\}') {
    throw "Неизвестный placeholder в аргументах GPU $($gpu.id)"
  }
  $minerDirectory = Split-Path -Parent $config.mining.minerPath
  if ([string]::IsNullOrWhiteSpace($minerDirectory)) {
    $minerDirectory = (Get-Location).Path
  }
  $process = Start-Process -FilePath $config.mining.minerPath -ArgumentList $arguments -WorkingDirectory $minerDirectory -PassThru
  $processes += [ordered]@{
    gpuId = [string]$gpu.id
    pid = $process.Id
    processName = $process.ProcessName
    startedAt = (Get-Date).ToString('o')
  }
  $runningGpuIds += [string]$gpu.id
  Write-Host "GPU $($gpu.id) запущен, PID $($process.Id)"
}

[ordered]@{ processes = $processes } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $stateFile -Encoding UTF8
Write-Host "Активных процессов: $($processes.Count)"
