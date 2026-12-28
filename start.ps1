# 태블릿과 핸드폰을 연결하고 서버를 켭니다. 끄려면 Ctrl+C.
param([switch]$NoOpen)
$port = 8787
Set-Location $PSScriptRoot

# 무선 디버깅이 켜진 기기 중 이 노트북과 이미 페어링된 기기에 연결
adb start-server | Out-Null
$found = adb mdns services | Select-String '_adb-tls-connect\S*\s+(\S+:\d+)' | ForEach-Object { $_.Matches[0].Groups[1].Value }
foreach ($address in $found) { adb connect $address | Out-Null }

$devices = adb devices | Select-String '^(\S+)\s+device$' | ForEach-Object { $_.Matches[0].Groups[1].Value }
if (-not $devices) { Write-Host '연결된 기기가 없습니다. 태블릿과 핸드폰에서 무선 디버깅을 켜고 다시 실행해 주세요.' -ForegroundColor Yellow }
foreach ($d in $devices) {
    adb -s $d reverse "tcp:$port" "tcp:$port" | Out-Null
    $tablet = (adb -s $d shell getprop ro.build.characteristics) -match 'tablet'
    $page = if ($tablet) { '/' } else { '/voice' }
    Write-Host ("{0}: http://localhost:{1}{2}" -f (adb -s $d shell getprop ro.product.model), $port, $page)
    if (-not $NoOpen -and (adb -s $d shell pm list packages kr.smartglass.skydive)) { adb -s $d shell am start -n kr.smartglass.skydive/.MainActivity | Out-Null }
    elseif (-not $NoOpen) { adb -s $d shell am start -a android.intent.action.VIEW -d "http://localhost:$port$page" com.android.chrome | Out-Null }
}

if (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue) { Write-Host '서버가 이미 켜져 있습니다.'; return }
if (-not (Test-Path node_modules)) { npm install --no-audit --no-fund }
node src/server.js
