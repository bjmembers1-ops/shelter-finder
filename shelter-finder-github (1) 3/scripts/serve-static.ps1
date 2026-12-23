# Serves outputs/ exactly as GitHub Pages would: static files only, no Node server.
# The pages use the Supabase settings in outputs/config.js, as they do on github.io.
# /reports/ is also served so the execution report can be read in the same browser.
# Local preview only: listens on 127.0.0.1.
#
#   powershell -ExecutionPolicy Bypass -File scripts/serve-static.ps1 [-Port 8090]
param([int]$Port = 8090)

$ErrorActionPreference = 'Stop'
$projectRoot = Split-Path -Parent $PSScriptRoot
$roots = @{
  '/reports/' = (Resolve-Path (Join-Path $projectRoot 'reports')).Path
  '/'         = (Resolve-Path (Join-Path $projectRoot 'outputs')).Path
}
$types = @{
  '.html' = 'text/html; charset=utf-8'; '.js' = 'text/javascript; charset=utf-8'; '.mjs' = 'text/javascript; charset=utf-8'
  '.css' = 'text/css; charset=utf-8'; '.json' = 'application/json; charset=utf-8'; '.svg' = 'image/svg+xml'
  '.png' = 'image/png'; '.jpg' = 'image/jpeg'; '.jpeg' = 'image/jpeg'; '.webp' = 'image/webp'; '.ico' = 'image/x-icon'
  '.txt' = 'text/plain; charset=utf-8'; '.pdf' = 'application/pdf'; '.csv' = 'text/csv; charset=utf-8'
}

$listener = [System.Net.HttpListener]::new()
$listener.Prefixes.Add("http://127.0.0.1:$Port/")
$listener.Start()
Write-Host "Static preview (GitHub Pages mode): http://127.0.0.1:$Port/"
Write-Host "Execution report: http://127.0.0.1:$Port/reports/result-report.html"

try {
  while ($listener.IsListening) {
    $context = $listener.GetContext()
    $response = $context.Response
    try {
      $path = [System.Uri]::UnescapeDataString($context.Request.Url.AbsolutePath)
      $prefix = if ($path.StartsWith('/reports/')) { '/reports/' } else { '/' }
      $relative = $path.Substring($prefix.Length)
      if ($relative -eq '' -or $relative.EndsWith('/')) { $relative += 'index.html' }
      $root = $roots[$prefix]
      $file = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
      $inside = $file.StartsWith($root + [System.IO.Path]::DirectorySeparatorChar, [System.StringComparison]::OrdinalIgnoreCase)
      if ($context.Request.HttpMethod -notin @('GET', 'HEAD')) {
        $response.StatusCode = 405
      } elseif (-not $inside -or -not (Test-Path -LiteralPath $file -PathType Leaf)) {
        $response.StatusCode = 404
        $bytes = [System.Text.Encoding]::UTF8.GetBytes('Not found')
        $response.OutputStream.Write($bytes, 0, $bytes.Length)
      } else {
        $extension = [System.IO.Path]::GetExtension($file).ToLowerInvariant()
        $response.ContentType = if ($types.ContainsKey($extension)) { $types[$extension] } else { 'application/octet-stream' }
        $response.Headers['Cache-Control'] = 'no-store'
        $bytes = [System.IO.File]::ReadAllBytes($file)
        $response.ContentLength64 = $bytes.Length
        if ($context.Request.HttpMethod -eq 'GET') { $response.OutputStream.Write($bytes, 0, $bytes.Length) }
      }
      Write-Host ("{0} {1} {2}" -f $context.Request.HttpMethod, $path, $response.StatusCode)
    } catch {
      $response.StatusCode = 500
    } finally {
      $response.Close()
    }
  }
} finally {
  $listener.Stop()
}
