param(
  [string]$ConfigPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../config/farm.json')),
  [string]$DataDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../data')),
  [string]$Pool = '',
  [string]$Wallet = '',
  [string]$MinerPath = '',
  [string]$Worker = '',
  [string]$Coin = '',
  [string]$Algorithm = '',
  [switch]$Reset
)

$ErrorActionPreference = 'Stop'

function Write-Step {
  param([string]$Message)
  Write-Host "[FARM/OS] $Message"
}

try {
  $configDirectory = Split-Path -Parent $ConfigPath
  New-Item -ItemType Directory -Force -Path $configDirectory, $DataDir | Out-Null
  if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
    Write-Warning 'Node.js не найден. Установите Node.js 20 или новее перед запуском сервера.'
  }
  if ($MinerPath -and -not (Test-Path -LiteralPath $MinerPath)) {
    Write-Warning "Указанный minerPath не существует: $MinerPath"
  }

  $existing = $null
  if ((Test-Path -LiteralPath $ConfigPath) -and -not $Reset) {
    $existing = Get-Content -Raw -LiteralPath $ConfigPath | ConvertFrom-Json
  }

  $existingGpus = @()
  if ($null -ne $existing -and $null -ne $existing.gpus) {
    $existingGpus = @($existing.gpus)
  }

  $controllers = @()
  if (Get-Command Get-CimInstance -ErrorAction SilentlyContinue) {
    $controllers = @(Get-CimInstance Win32_VideoController -ErrorAction SilentlyContinue | Select-Object Name, AdapterCompatibility)
  } else {
    $controllers = @(Get-WmiObject Win32_VideoController -ErrorAction SilentlyContinue | Select-Object Name, AdapterCompatibility)
  }

  if ($controllers.Count -eq 0) {
    Write-Warning 'Видеокарты через WMI не определены. Существующие настройки будут сохранены.'
  }

  $newGpus = @()
  if ($controllers.Count -gt 0) {
    for ($index = 0; $index -lt $controllers.Count; $index += 1) {
      $controller = $controllers[$index]
      $vendor = if ($controller.AdapterCompatibility) { [string]$controller.AdapterCompatibility } else { 'unknown' }
      $existingGpu = $existingGpus | Where-Object { [string]$_.id -eq [string]$index } | Select-Object -First 1
      if ($null -ne $existingGpu) {
        $existingGpu.name = [string]$controller.Name
        $existingGpu.vendor = $vendor
        $newGpus += $existingGpu
      } else {
        $newGpus += [ordered]@{
          id = [string]$index
          name = [string]$controller.Name
          vendor = $vendor
          enabled = $true
          intensity = 70
          fanSpeed = 70
          powerLimit = 100
          coreOffset = 0
          memoryOffset = 0
        }
      }
    }
  } elseif ($existingGpus.Count -gt 0) {
    $newGpus = $existingGpus
  } else {
    for ($index = 0; $index -lt 8; $index += 1) {
      $newGpus += [ordered]@{
        id = [string]$index
        name = "GPU $($index + 1)"
        vendor = 'unknown'
        enabled = $true
        intensity = 70
        fanSpeed = 70
        powerLimit = 100
        coreOffset = 0
        memoryOffset = 0
      }
    }
  }

  $farmName = if ($null -ne $existing -and $existing.farm.name) { [string]$existing.farm.name } else { 'Моя ферма' }
  $workerName = if ($Worker) { $Worker } elseif ($null -ne $existing -and $existing.farm.worker) { [string]$existing.farm.worker } else { $env:COMPUTERNAME }
  $poolValue = if ($Pool) { $Pool } elseif ($null -ne $existing -and $existing.mining.pool) { [string]$existing.mining.pool } else { '' }
  $walletValue = if ($Wallet) { $Wallet } elseif ($null -ne $existing -and $existing.mining.wallet) { [string]$existing.mining.wallet } else { '' }
  $minerPathValue = if ($MinerPath) { $MinerPath } elseif ($null -ne $existing -and $existing.mining.minerPath) { [string]$existing.mining.minerPath } else { '' }
  $coinValue = if ($Coin) { $Coin } elseif ($null -ne $existing -and $existing.mining.coin) { [string]$existing.mining.coin } else { 'ETH' }
  $algorithmValue = if ($Algorithm) { $Algorithm } elseif ($null -ne $existing -and $existing.mining.algorithm) { [string]$existing.mining.algorithm } else { 'ETHASH' }
  $templateValue = if ($null -ne $existing -and $existing.mining.commandTemplate) { [string]$existing.mining.commandTemplate } else { '--pool "{pool}" --wallet "{wallet}" --worker "{worker}" --gpu {gpu} --intensity {intensity} --fan {fan}' }
  $demoMode = if ($null -ne $existing -and $null -ne $existing.server.demoMode) { [bool]$existing.server.demoMode } else { $true }
  $hostValue = if ($null -ne $existing -and $existing.server.host) { [string]$existing.server.host } else { '127.0.0.1' }
  $portValue = if ($null -ne $existing -and $existing.server.port) { [int]$existing.server.port } else { 8787 }

  $config = [ordered]@{
    version = 1
    farm = [ordered]@{
      name = $farmName
      worker = $workerName
    }
    mining = [ordered]@{
      pool = $poolValue
      wallet = $walletValue
      coin = $coinValue
      algorithm = $algorithmValue
      minerPath = $minerPathValue
      commandTemplate = $templateValue
    }
    server = [ordered]@{
      host = $hostValue
      port = $portValue
      demoMode = $demoMode
    }
    gpus = @($newGpus)
    updatedAt = (Get-Date).ToString('o')
  }

  $config | ConvertTo-Json -Depth 6 | Set-Content -LiteralPath $ConfigPath -Encoding UTF8
  Write-Step "Найдено GPU: $($newGpus.Count)"
  Write-Step "Конфигурация сохранена: $ConfigPath"
  Write-Step 'Демо-режим остаётся включенным, если он был активен ранее.'
  Write-Step 'Проверьте pool, wallet, minerPath и commandTemplate перед реальным запуском.'
} catch {
  Write-Error "Не удалось подготовить ферму: $($_.Exception.Message)"
  exit 1
}
