# SPDX-License-Identifier: GPL-3.0-or-later
# ==========================================================================
# server.ps1 — launcher tipis untuk server pengembangan lokal.
#
# Jalankan dari PowerShell:  .\server.ps1
# Lalu buka:                 http://127.0.0.1:4173/
#
# Server ini memakai `electron/server.js` yang sama dengan aplikasi desktop,
# jadi rute /api/* (health, search, resolve, stream, lossless, radio,
# download) berasal dari `api/*` dan tidak lagi diduplikasi di PowerShell.
# Endpoint job MP3/ffmpeg lama sudah dihapus karena unduhan kini berjalan
# langsung di browser (lihat js/downloads.js).
#
# Argumen:
#   -Port 4173      port yang dipakai (default 4173)
#   -Root <folder>  akar berkas statis (default folder skrip ini)
# ==========================================================================

param(
  [int]$Port = 4173,
  [string]$Root = $PSScriptRoot
)

$ErrorActionPreference = "Stop"

$node = Get-Command node -ErrorAction SilentlyContinue
if (-not $node) {
  Write-Host "Node.js tidak ditemukan. Pasang Node.js lalu jalankan lagi." -ForegroundColor Red
  exit 1
}

$script = Join-Path $PSScriptRoot "scripts\dev-server.js"

& $node.Source $script --port $Port --root $Root
exit $LASTEXITCODE
