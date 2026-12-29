# 윈도우에 로그인하면 서버가 창 없이 켜지게 합니다. 서버가 멈추면 다시 켭니다. 끄려면 -Off
param([switch]$Off, [switch]$Run)
$name = 'SmartGlass Skydive'; $port = 8787
if ($Run) { # 예약 작업이 부르는 부분
    Set-Location $PSScriptRoot
    New-Item -ItemType Directory -Force data | Out-Null
    $log = Join-Path $PSScriptRoot 'data\server.log'
    while ($true) {
        if (-not (Get-NetTCPConnection -LocalPort $port -State Listen -ErrorAction SilentlyContinue)) {
            if ((Test-Path $log) -and (Get-Item $log).Length -gt 5MB) { Move-Item -Force $log "$log.old" }
            cmd /c "node src\server.js >> `"$log`" 2>&1"
        }
        Start-Sleep -Seconds 10
    }
}
if ($Off) {
    # 작업만 멈추면 서버가 남으므로, 작업이 켠 것을 함께 끕니다
    Get-CimInstance Win32_Process -Filter "Name='powershell.exe'" | Where-Object { $_.CommandLine -like "*$PSCommandPath*-Run*" } | ForEach-Object { taskkill /PID $_.ProcessId /T /F | Out-Null }
    Stop-ScheduledTask -TaskName $name -ErrorAction SilentlyContinue
    Unregister-ScheduledTask -TaskName $name -Confirm:$false -ErrorAction SilentlyContinue
    Write-Host '자동 시작과 서버를 껐습니다.'; return
}
$me = "$env:USERDOMAIN\$env:USERNAME"
$action = New-ScheduledTaskAction -Execute 'conhost.exe' -Argument "--headless powershell.exe -NoProfile -ExecutionPolicy Bypass -File `"$PSCommandPath`" -Run" -WorkingDirectory $PSScriptRoot
$trigger = New-ScheduledTaskTrigger -AtLogOn -User $me
$who = New-ScheduledTaskPrincipal -UserId $me -LogonType Interactive -RunLevel Limited
$settings = New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -ExecutionTimeLimit ([TimeSpan]::Zero)
try { Register-ScheduledTask -TaskName $name -Action $action -Trigger $trigger -Principal $who -Settings $settings -Force -ErrorAction Stop | Out-Null }
catch { Write-Host "자동 시작을 등록하지 못했습니다. $($_.Exception.Message)" -ForegroundColor Yellow; exit 1 }
Start-ScheduledTask -TaskName $name
Write-Host '이제 로그인하면 서버가 자동으로 켜집니다. 기록은 data\server.log에 있습니다.'
