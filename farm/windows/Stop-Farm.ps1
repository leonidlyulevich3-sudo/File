param(
  [string]$ConfigPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../config/farm.json')),
  [string]$DataDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../data'))
)

$ErrorActionPreference = 'Stop'

if ($env:FARM_ALLOW_MINER_CONTROL -ne '1') {
  throw 'Реальное управление отключено. Задайте FARM_ALLOW_MINER_CONTROL=1.'
}

$stateFile = Join-Path $DataDir 'miners.json'
if (-not (Test-Path -LiteralPath $stateFile)) {
  Write-Host 'Запущенных процессов FARM/OS не найдено.'
  exit 0
}

$state = Get-Content -Raw -LiteralPath $stateFile | ConvertFrom-Json
foreach ($entry in @($state.processes)) {
  try {
    $process = Get-Process -Id $entry.pid -ErrorAction Stop
    $process | Stop-Process -Force
    Write-Host "GPU $($entry.gpuId): процесс $($entry.pid) остановлен"
  } catch {
    Write-Host "GPU $($entry.gpuId): процесс $($entry.pid) уже завершён"
  }
}

[ordered]@{ processes = @() } | ConvertTo-Json -Depth 4 | Set-Content -LiteralPath $stateFile -Encoding UTF8
Write-Host 'Все процессы FARM/OS остановлены.'
