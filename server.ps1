# Iskatel - local static HTTP server (Windows PowerShell 5.1+, no admin rights).
# Serves only the files of this folder on 127.0.0.1. No external requests are made here:
# the browser downloads AI models directly from huggingface.co on first run.

param(
    [int]$Port = 8787,
    [int]$MaxPort = 8810,
    [switch]$Open
)

$ErrorActionPreference = 'Stop'
# Консоль в UTF-8, чтобы русские сообщения отображались корректно (в том числе при перенаправлении вывода).
try { [Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false) } catch { }
$root = [System.IO.Path]::GetFullPath((Split-Path -Parent $MyInvocation.MyCommand.Path))
$rootPrefix = $root.TrimEnd('\') + '\'

$mime = @{
    '.html'  = 'text/html; charset=utf-8'
    '.htm'   = 'text/html; charset=utf-8'
    '.css'   = 'text/css; charset=utf-8'
    '.js'    = 'text/javascript; charset=utf-8'
    '.mjs'   = 'text/javascript; charset=utf-8'
    '.json'  = 'application/json; charset=utf-8'
    '.wasm'  = 'application/wasm'
    '.svg'   = 'image/svg+xml'
    '.png'   = 'image/png'
    '.jpg'   = 'image/jpeg'
    '.jpeg'  = 'image/jpeg'
    '.webp'  = 'image/webp'
    '.ico'   = 'image/x-icon'
    '.woff2' = 'font/woff2'
    '.txt'   = 'text/plain; charset=utf-8'
    '.map'   = 'application/json; charset=utf-8'
}

function Send-TextResponse {
    param($Stream, [int]$Code, [string]$Status, [string]$Body, [string]$Method, [string]$ContentType = 'text/plain; charset=utf-8')
    $bytes = [System.Text.Encoding]::UTF8.GetBytes($Body)
    $head = "HTTP/1.1 $Code $Status`r`nContent-Type: $ContentType`r`nContent-Length: $($bytes.Length)`r`nCache-Control: no-store`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
    $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
    $Stream.Write($headBytes, 0, $headBytes.Length)
    if ($Method -ne 'HEAD') { $Stream.Write($bytes, 0, $bytes.Length) }
    $Stream.Flush()
}

$listener = $null
$chosenPort = $Port
for ($p = $Port; $p -le $MaxPort; $p++) {
    try {
        $candidate = New-Object System.Net.Sockets.TcpListener([System.Net.IPAddress]::Loopback, $p)
        $candidate.Start()
        $listener = $candidate
        $chosenPort = $p
        break
    } catch {
        $listener = $null
    }
}

if ($null -eq $listener) {
    Write-Host "Не удалось запустить сервер: свободный порт в диапазоне $Port-$MaxPort не найден." -ForegroundColor Red
    exit 1
}

$url = "http://127.0.0.1:$chosenPort/"
try { $Host.UI.RawUI.WindowTitle = 'Искатель — локальный сервер (закройте окно, чтобы остановить)' } catch { }

Write-Host ''
Write-Host '  «Искатель» запущен:' -ForegroundColor Green
Write-Host "  $url" -ForegroundColor Cyan
Write-Host ''
Write-Host '  Не закрывайте это окно, пока пользуетесь приложением.'
Write-Host '  Чтобы остановить сервер, нажмите Ctrl+C или просто закройте окно.'
Write-Host ''

if ($Open) {
    try { Start-Process $url } catch { Write-Host 'Откройте адрес выше вручную в Chrome или Edge.' -ForegroundColor Yellow }
}

while ($true) {
    $client = $null
    try {
        $client = $listener.AcceptTcpClient()
        $client.ReceiveTimeout = 8000
        $client.SendTimeout = 30000
        $stream = $client.GetStream()
        $reader = New-Object System.IO.StreamReader($stream, [System.Text.Encoding]::ASCII, $false, 8192, $true)
        $requestLine = $reader.ReadLine()
        if ([string]::IsNullOrWhiteSpace($requestLine)) { continue }
        while ($true) {
            $header = $reader.ReadLine()
            if ([string]::IsNullOrEmpty($header)) { break }
        }

        $parts = $requestLine -split ' '
        if ($parts.Length -lt 2) {
            Send-TextResponse $stream 400 'Bad Request' 'Bad request' 'GET'
            continue
        }
        $method = $parts[0].ToUpperInvariant()
        $target = $parts[1]
        if ($method -ne 'GET' -and $method -ne 'HEAD') {
            Send-TextResponse $stream 405 'Method Not Allowed' 'Method not allowed' 'GET'
            continue
        }

        $path = $target
        $cut = $path.IndexOfAny([char[]]@('?', '#'))
        if ($cut -ge 0) { $path = $path.Substring(0, $cut) }
        if (-not $path.StartsWith('/')) { $path = '/' + $path }
        $path = [System.Uri]::UnescapeDataString($path)
        if ($path -eq '/') { $path = '/index.html' }

        $relative = $path.TrimStart('/').Replace('/', '\')
        $full = [System.IO.Path]::GetFullPath((Join-Path $root $relative))
        if (-not $full.StartsWith($rootPrefix, [System.StringComparison]::OrdinalIgnoreCase)) {
            Send-TextResponse $stream 403 'Forbidden' 'Forbidden' $method
            continue
        }
        if (Test-Path -LiteralPath $full -PathType Container) {
            $full = Join-Path $full 'index.html'
        }
        if (-not (Test-Path -LiteralPath $full -PathType Leaf)) {
            Send-TextResponse $stream 404 'Not Found' 'Not found' $method
            continue
        }

        $ext = [System.IO.Path]::GetExtension($full).ToLowerInvariant()
        $contentType = 'application/octet-stream'
        if ($mime.ContainsKey($ext)) { $contentType = $mime[$ext] }
        $bytes = [System.IO.File]::ReadAllBytes($full)
        $cache = 'no-cache'
        if ($path.StartsWith('/vendor/')) { $cache = 'public, max-age=86400' }
        $head = "HTTP/1.1 200 OK`r`nContent-Type: $contentType`r`nContent-Length: $($bytes.Length)`r`nCache-Control: $cache`r`nX-Content-Type-Options: nosniff`r`nConnection: close`r`n`r`n"
        $headBytes = [System.Text.Encoding]::ASCII.GetBytes($head)
        $stream.Write($headBytes, 0, $headBytes.Length)
        if ($method -ne 'HEAD') { $stream.Write($bytes, 0, $bytes.Length) }
        $stream.Flush()
    } catch {
        if ($null -ne $client -and $client.Connected) {
            try {
                $s = $client.GetStream()
                Send-TextResponse $s 500 'Internal Server Error' 'Internal server error' 'GET'
            } catch { }
        }
    } finally {
        if ($null -ne $client) {
            try { $client.Close() } catch { }
        }
    }
}
