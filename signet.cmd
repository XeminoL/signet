<# :
@echo off
set "SIGNET_APP=%~dp0app"
powershell -NoProfile -ExecutionPolicy Bypass -Command "Invoke-Expression ([IO.File]::ReadAllText('%~f0'))"
exit /b
#>
$app = [IO.Path]::GetFullPath($env:SIGNET_APP)
$port = 8742
$mime = @{ html = "text/html; charset=utf-8"; js = "text/javascript"; css = "text/css"; json = "application/json"; svg = "image/svg+xml"; png = "image/png"; jpg = "image/jpeg" }
$server = [Net.HttpListener]::new()
$server.Prefixes.Add("http://localhost:$port/")
$server.Start()
"Signet: http://localhost:$port/"
"Keep this window open while you use it."
Start-Process "http://localhost:$port/"
for (;;) {
  $call = $server.GetContext()
  $name = [Uri]::UnescapeDataString($call.Request.Url.LocalPath).TrimStart("/")
  if (-not $name) { $name = "index.html" }
  $file = [IO.Path]::GetFullPath([IO.Path]::Combine($app, $name))
  $reply = $call.Response
  if ($file.StartsWith($app + [IO.Path]::DirectorySeparatorChar) -and [IO.File]::Exists($file)) {
    $type = $mime[[IO.Path]::GetExtension($file).TrimStart(".")]
    if ($type) { $reply.ContentType = $type }
    $body = [IO.File]::ReadAllBytes($file)
    $reply.OutputStream.Write($body, 0, $body.Length)
  } else {
    $reply.StatusCode = 404
  }
  $reply.Close()
}