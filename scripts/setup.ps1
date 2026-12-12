# 本文件需保留 UTF-8 BOM，以兼容 Windows 自带的 PowerShell 5.1。
$ErrorActionPreference = 'Stop'

$projectRoot = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot '..'))
Set-Location -LiteralPath $projectRoot

function Invoke-Npm {
  param([Parameter(Mandatory = $true)][string[]]$Arguments)

  & npm.cmd @Arguments
  if ($LASTEXITCODE -ne 0) {
    throw "npm $($Arguments -join ' ') 执行失败，退出码：$LASTEXITCODE"
  }
}

if (-not (Get-Command node -ErrorAction SilentlyContinue)) {
  throw '未检测到 Node.js。请先安装 Node.js 20.19+ 或 22.12+。'
}

if (-not (Get-Command npm.cmd -ErrorAction SilentlyContinue)) {
  throw '未检测到 npm。请重新安装包含 npm 的 Node.js。'
}

$nodeVersionText = (& node -p "process.versions.node").Trim()
$nodeVersion = [System.Version]$nodeVersionText
$nodeSupported = (
  ($nodeVersion.Major -eq 20 -and $nodeVersion.Minor -ge 19) -or
  ($nodeVersion.Major -eq 22 -and $nodeVersion.Minor -ge 12) -or
  ($nodeVersion.Major -gt 22)
)

if (-not $nodeSupported) {
  throw "当前 Node.js 为 $nodeVersionText。本项目需要 Node.js 20.19+ 或 22.12+。"
}

Write-Host "[CSPL] Node.js $nodeVersionText 已就绪。" -ForegroundColor Green

Write-Host '[CSPL] 正在安装依赖、重新构建前端并准备 Chromium……' -ForegroundColor Cyan
Invoke-Npm -Arguments @('ci', '--include=dev')
Invoke-Npm -Arguments @('run', 'setup')
Write-Host '[CSPL] 安装完成。' -ForegroundColor Green
