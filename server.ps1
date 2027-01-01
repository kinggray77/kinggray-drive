# KINGGRAY DRIVE - local static web server for the production build (dist/).
#
# Uses the built-in Windows HTTP listener: no admin rights, no Node.js and no
# internet connection are required. Started for you by "Start KINGGRAY DRIVE.bat".
#
# Usage:
#   powershell -ExecutionPolicy Bypass -File server.ps1 [-Port 8080] [-Open]
#
# If port 8080 is busy the next free port (up to +20) is used automatically.

param(
  [int]$Port = 8080,
  [switch]$Open,
  [int]$PortTries = 20
)

$ErrorActionPreference = 'Stop'

$root = [System.IO.Path]::GetFullPath((Join-Path $PSScriptRoot 'dist'))
$indexFile = Join-Path $root 'index.html'
if (-not (Test-Path -LiteralPath $indexFile -PathType Leaf)) {
  Write-Host ''
  Write-Host '  KINGGRAY DRIVE production build was not found in:' -ForegroundColor Red
  Write-Host "    $root" -ForegroundColor Red
  Write-Host ''
  Write-Host '  Build it once with Node.js:  npm install  then  npm run build' -ForegroundColor Yellow
  Write-Host '  (or run the dev server with:  npm run dev).' -ForegroundColor Yellow
  Write-Host ''
  exit 1
}

$mime = @{
  '.html'  = 'text/html; charset=utf-8'
  '.htm'   = 'text/html; charset=utf-8'
  '.js'    = 'text/javascript; charset=utf-8'
  '.mjs'   = 'text/javascript; charset=utf-8'
  '.css'   = 'text/css; charset=utf-8'
  '.json'  = 'application/json; charset=utf-8'
  '.map'   = 'application/json; charset=utf-8'
  '.txt'   = 'text/plain; charset=utf-8'
  '.svg'   = 'image/svg+xml'
  '.png'   = 'image/png'
  '.jpg'   = 'image/jpeg'
  '.jpeg'  = 'image/jpeg'
  '.webp'  = 'image/webp'
  '.gif'   = 'image/gif'
  '.ico'   = 'image/x-icon'
  '.woff'  = 'font/woff'
  '.woff2' = 'font/woff2'
  '.ttf'   = 'font/ttf'
  '.otf'   = 'font/otf'
  '.wasm'  = 'application/wasm'
}

$listener = $null
$chosen = 0
for ($p = $Port; $p -lt ($Port + $PortTries); $p++) {
  $candidate = $null
  try {
    $candidate = New-Object System.Net.HttpListener
    $candidate.Prefixes.Add("http://localhost:$p/")
    $candidate.Start()
    $listener = $candidate
    $chosen = $p
    break
  } catch {
    if ($candidate) {
      try { $candidate.Close() } catch { }
    }
  }
}

if (-not $listener) {
  Write-Host ''
  Write-Host "  Could not open a local port between $Port and $($Port + $PortTries - 1)." -ForegroundColor Red
  Write-Host '  Close the program using that port and try again.' -ForegroundColor Yellow
  Write-Host ''
  exit 1
}

$url = "http://localhost:$chosen/"
$sep = [System.IO.Path]::DirectorySeparatorChar

function Write-Body($ctx, [int]$code, [string]$type, [string]$text, [bool]$headOnly) {
  $bytes = [System.Text.Encoding]::UTF8.GetBytes($text)
  $ctx.Response.StatusCode = $code
  $ctx.Response.ContentType = $type
  $ctx.Response.ContentLength64 = $bytes.Length
  if (-not $headOnly -and $bytes.Length -gt 0) {
    $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
  }
}

Write-Host ''
Write-Host '  ==============================================' -ForegroundColor DarkYellow
Write-Host '   KINGGRAY DRIVE  -  Aurelia Valley' -ForegroundColor Yellow
Write-Host '  ==============================================' -ForegroundColor DarkYellow
Write-Host "   Serving:  $root"
Write-Host "   Open:     $url" -ForegroundColor Cyan
Write-Host '   Keep this window open while you play. Press Ctrl+C to stop.' -ForegroundColor DarkGray
Write-Host ''

if ($Open) {
  try { Start-Process $url | Out-Null } catch { }
}

try {
  while ($listener.IsListening) {
    $ctx = $null
    try {
      $ctx = $listener.GetContext()
    } catch {
      break
    }

    try {
      $req = $ctx.Request
      $method = $req.HttpMethod
      $headOnly = ($method -eq 'HEAD')

      $ctx.Response.Headers['Cache-Control'] = 'no-cache'
      $ctx.Response.Headers['X-Content-Type-Options'] = 'nosniff'

      if ($method -ne 'GET' -and -not $headOnly) {
        Write-Body $ctx 405 'text/plain; charset=utf-8' 'Method not allowed' $false
      } else {
        $rawPath = $req.Url.AbsolutePath
        try { $path = [System.Uri]::UnescapeDataString($rawPath) } catch { $path = $rawPath }
        if ([string]::IsNullOrEmpty($path) -or $path -eq '/') { $path = '/index.html' }

        $rel = $path.TrimStart('/').Replace('/', $sep)
        $full = [System.IO.Path]::GetFullPath((Join-Path $root $rel))

        # Never serve anything outside the dist/ folder.
        if (-not $full.StartsWith($root + $sep, [System.StringComparison]::OrdinalIgnoreCase)) {
          Write-Body $ctx 403 'text/plain; charset=utf-8' 'Forbidden' $headOnly
        } elseif (Test-Path -LiteralPath $full -PathType Container) {
          Write-Body $ctx 404 'text/plain; charset=utf-8' 'Not found' $headOnly
        } elseif (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
          Write-Body $ctx 404 'text/plain; charset=utf-8' 'Not found' $headOnly
        } else {
          $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
          $type = $mime[$ext]
          if (-not $type) { $type = 'application/octet-stream' }
          $bytes = [System.IO.File]::ReadAllBytes($full)
          $ctx.Response.StatusCode = 200
          $ctx.Response.ContentType = $type
          $ctx.Response.ContentLength64 = $bytes.Length
          if (-not $headOnly -and $bytes.Length -gt 0) {
            $ctx.Response.OutputStream.Write($bytes, 0, $bytes.Length)
          }
        }
      }
    } catch {
      try {
        $ctx.Response.StatusCode = 500
        $ctx.Response.ContentType = 'text/plain; charset=utf-8'
      } catch { }
    } finally {
      try { $ctx.Response.OutputStream.Close() } catch { }
      try { $ctx.Response.Close() } catch { }
    }
  }
} finally {
  try { $listener.Stop() } catch { }
  try { $listener.Close() } catch { }
  Write-Host ''
  Write-Host '  KINGGRAY DRIVE server stopped.' -ForegroundColor DarkGray
}
