param(
  [string]$ConfigPath = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../config/farm.json')),
  [string]$DataDir = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '../data'))
)

$ErrorActionPreference = 'Stop'
& (Join-Path $PSScriptRoot 'Stop-Farm.ps1') -ConfigPath $ConfigPath -DataDir $DataDir
& (Join-Path $PSScriptRoot 'Start-Farm.ps1') -ConfigPath $ConfigPath -DataDir $DataDir
