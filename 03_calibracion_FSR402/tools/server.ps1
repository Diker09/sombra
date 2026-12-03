# =====================================================================
#  Servidor local alternativo (PowerShell, sin instalar nada) para la
#  aplicación FSR402. Se usa automáticamente desde iniciar.bat cuando
#  Python no está instalado.
#  Sirve la carpeta app\ en http://localhost:8402/ (solo bucle local).
# =====================================================================
param([int]$Port = 8402)

$ErrorActionPreference = 'Stop'
$root = (Resolve-Path (Join-Path $PSScriptRoot '..\app')).Path
$mime = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8';
  '.mjs' = 'text/javascript; charset=utf-8'; '.css' = 'text/css; charset=utf-8';
  '.json' = 'application/json'; '.svg' = 'image/svg+xml'; '.png' = 'image/png'; '.ico' = 'image/x-icon'
}

$listener = New-Object System.Net.HttpListener
$listener.Prefixes.Add("http://localhost:$Port/")
try { $listener.Start() } catch {
  Write-Host "[!] No se pudo abrir el puerto $Port (¿ya está en uso?)." -ForegroundColor Red
  Write-Host "    Abra http://localhost:$Port/ si la aplicación ya está corriendo."
  Read-Host 'Pulse Enter para salir'; exit 1
}

$url = "http://localhost:$Port/"
Write-Host ('=' * 60)
Write-Host ' FSR402 · Banco de caracterización'
Write-Host " Aplicación disponible en: $url"
Write-Host ' Abra esa dirección en Google Chrome o Microsoft Edge.'
Write-Host ' Cierre esta ventana para detener el servidor.'
Write-Host ('=' * 60)
Start-Process $url

try {
  while ($listener.IsListening) {
    $ctx = $listener.GetContext()
    $res = $ctx.Response
    try {
      $rel = [Uri]::UnescapeDataString($ctx.Request.Url.AbsolutePath.TrimStart('/'))
      if ($rel -eq '') { $rel = 'index.html' }
      $path = [IO.Path]::GetFullPath((Join-Path $root $rel))
      if (-not $path.StartsWith($root, [StringComparison]::OrdinalIgnoreCase) -or -not (Test-Path $path -PathType Leaf)) {
        $res.StatusCode = 404
        $bytes = [Text.Encoding]::UTF8.GetBytes('404')
      } else {
        $ext = [IO.Path]::GetExtension($path).ToLower()
        $res.ContentType = if ($mime.ContainsKey($ext)) { $mime[$ext] } else { 'application/octet-stream' }
        $res.Headers.Add('Cache-Control', 'no-store')
        $bytes = [IO.File]::ReadAllBytes($path)
      }
      $res.ContentLength64 = $bytes.Length
      $res.OutputStream.Write($bytes, 0, $bytes.Length)
    } catch { $res.StatusCode = 500 }
    finally { $res.OutputStream.Close() }
  }
} finally { $listener.Stop() }
