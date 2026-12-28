# 본인 Tailscale 계정으로 로그인한 다른 PC에서 화면을 볼 수 있게 합니다. 인터넷에는 공개하지 않습니다. 끄려면 -Off
param([switch]$Off)
$file = Join-Path $PSScriptRoot 'data\remote.json'
if ($Off) {
    tailscale serve --https=443 off
    if (Test-Path $file) { Remove-Item $file }
    Write-Host '원격 화면을 껐습니다.'; return
}
$s = (tailscale status --json | Out-String) | ConvertFrom-Json
if ($s.BackendState -ne 'Running') { Write-Host 'Tailscale에 먼저 로그인해 주세요.' -ForegroundColor Yellow; exit 1 }
$name = $s.Self.DNSName.TrimEnd('.')
$login = $s.User.("$($s.Self.UserID)").LoginName
if (-not $name -or -not $login) { Write-Host 'Tailscale 주소나 계정을 읽지 못했습니다.' -ForegroundColor Yellow; exit 1 }
tailscale serve --bg 8787
if ($LASTEXITCODE -ne 0) { exit 1 }
New-Item -ItemType Directory -Force (Split-Path $file) | Out-Null
[IO.File]::WriteAllText($file, (@{ host = $name; login = $login } | ConvertTo-Json))
Write-Host "다른 PC에서 여는 주소: https://$name (서버를 다시 켜야 적용됩니다)"
