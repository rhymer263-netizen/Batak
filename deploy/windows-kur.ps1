# Batak Online - Windows tek tik kurulum
# BATAK-KUR.bat tarafindan calistirilir. Tekrar calistirilirsa gunceller.
param([int]$Port = 3000, [string]$Dir = 'C:\batak')

$ErrorActionPreference = 'Stop'
$ProgressPreference = 'SilentlyContinue'
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

$Branch = 'ccr-a8afd8af-hg1925'
$ZipUrl = "https://github.com/rhymer263-netizen/Batak/archive/refs/heads/$Branch.zip"
$TaskName = 'BatakOnline'

function Step($t) { Write-Host ""; Write-Host "==> $t" -ForegroundColor Green }

try {
  # ---------------------------------------------------------- 1) Node.js
  Step 'Node.js kontrol ediliyor'
  $nodeOk = $false
  $node = Get-Command node -ErrorAction SilentlyContinue
  if ($node) {
    $major = [int]((& node -p "process.versions.node.split('.')[0]") | Out-String).Trim()
    if ($major -ge 18) { $nodeOk = $true }
  }
  if (-not $nodeOk) {
    Step 'Node.js 22 LTS indiriliyor ve kuruluyor (1-2 dakika)'
    $idx = Invoke-RestMethod 'https://nodejs.org/dist/index.json' -UseBasicParsing
    $ver = ($idx | Where-Object { $_.version -like 'v22.*' -and $_.lts } | Select-Object -First 1).version
    $msi = Join-Path $env:TEMP "node-$ver-x64.msi"
    Invoke-WebRequest "https://nodejs.org/dist/$ver/node-$ver-x64.msi" -OutFile $msi -UseBasicParsing
    Start-Process msiexec.exe -ArgumentList "/i `"$msi`" /qn /norestart" -Wait
    $env:Path = [Environment]::GetEnvironmentVariable('Path', 'Machine') + ';' + [Environment]::GetEnvironmentVariable('Path', 'User')
  }
  $nodeExe = (Get-Command node).Source
  $npm = Join-Path (Split-Path $nodeExe) 'npm.cmd'
  Write-Host ("Node.js " + (& node -v))

  # ---------------------------------------------------------- 2) Oyun dosyalari
  Step "Oyun dosyalari indiriliyor -> $Dir"
  $zip = Join-Path $env:TEMP 'batak.zip'
  $tmp = Join-Path $env:TEMP 'batak-src'
  Invoke-WebRequest $ZipUrl -OutFile $zip -UseBasicParsing
  if (Test-Path $tmp) { Remove-Item $tmp -Recurse -Force }
  Expand-Archive $zip -DestinationPath $tmp -Force
  $src = Get-ChildItem $tmp -Directory | Select-Object -First 1

  # Calisiyorsa once durdur (dosyalar kilitli kalmasin)
  if (Get-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue) {
    Stop-ScheduledTask -TaskName $TaskName -ErrorAction SilentlyContinue
  }
  Get-CimInstance Win32_Process -Filter "Name='node.exe'" |
    Where-Object { $_.CommandLine -like '*server\index.js*' } |
    ForEach-Object { Stop-Process -Id $_.ProcessId -Force -ErrorAction SilentlyContinue }

  New-Item $Dir -ItemType Directory -Force | Out-Null
  Copy-Item (Join-Path $src.FullName '*') $Dir -Recurse -Force

  Step 'Gerekli paketler kuruluyor'
  Push-Location $Dir
  & $npm install --omit=dev --no-audit --no-fund
  if ($LASTEXITCODE -ne 0) { throw 'npm install basarisiz' }
  Pop-Location

  # ---------------------------------------------------------- 3) Guvenlik duvari
  Step "Guvenlik duvarinda $Port portu aciliyor"
  netsh advfirewall firewall delete rule name="Batak Online" | Out-Null
  netsh advfirewall firewall add rule name="Batak Online" dir=in action=allow protocol=TCP localport=$Port | Out-Null

  # ---------------------------------------------------------- 4) Otomatik baslatma
  Step 'Sunucu acilisinda otomatik baslama ayarlaniyor'
  $action = New-ScheduledTaskAction -Execute 'cmd.exe' -Argument "/c set PORT=$Port&& `"$nodeExe`" server\index.js" -WorkingDirectory $Dir
  $trigger = New-ScheduledTaskTrigger -AtStartup
  $principal = New-ScheduledTaskPrincipal -UserId 'SYSTEM' -LogonType ServiceAccount -RunLevel Highest
  $settings = New-ScheduledTaskSettingsSet -ExecutionTimeLimit ([TimeSpan]::Zero) -RestartCount 999 -RestartInterval (New-TimeSpan -Minutes 1) -AllowStartIfOnBatteries
  Register-ScheduledTask -TaskName $TaskName -Action $action -Trigger $trigger -Principal $principal -Settings $settings -Force | Out-Null
  Start-ScheduledTask -TaskName $TaskName

  # ---------------------------------------------------------- 5) Kontrol
  Step 'Calisiyor mu kontrol ediliyor'
  $ok = $false
  for ($i = 0; $i -lt 15 -and -not $ok; $i++) {
    Start-Sleep -Seconds 1
    try { Invoke-WebRequest "http://localhost:$Port/saglik" -UseBasicParsing | Out-Null; $ok = $true } catch {}
  }
  if (-not $ok) { throw "Sunucu baslamadi. $Dir klasorunde baslat.bat ile deneyip hatayi gorebilirsiniz." }

  $ip = $null
  try { $ip = (Invoke-RestMethod 'https://api.ipify.org' -UseBasicParsing -TimeoutSec 5) } catch {}
  if (-not $ip) { $ip = 'VDS_IP' }

  Write-Host ""
  Write-Host "=============================================" -ForegroundColor Yellow
  Write-Host " KURULUM TAMAM!  Oyun adresi:" -ForegroundColor Yellow
  Write-Host "   http://${ip}:$Port" -ForegroundColor Cyan
  Write-Host " Sunucu yeniden baslasa da oyun kendiliginden acilir." -ForegroundColor Yellow
  Write-Host " Guncellemek icin bu dosyayi tekrar calistirin." -ForegroundColor Yellow
  Write-Host " Not: VDS firmanizin panelinde ayrica firewall varsa $Port portunu orada da acin." -ForegroundColor Yellow
  Write-Host "=============================================" -ForegroundColor Yellow
}
catch {
  Write-Host ""
  Write-Host ("HATA: " + $_.Exception.Message) -ForegroundColor Red
  Write-Host 'Bu ekranin fotografini cekip gonderin.' -ForegroundColor Red
  exit 1
}
