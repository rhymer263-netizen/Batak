@echo off
REM Batak Online - Windows icin baslatma dosyasi
REM Cift tiklayin. Ilk calistirmada gerekli paketler kurulur.
title Batak Online
cd /d "%~dp0"

where node >/dev/null 2>nul
if errorlevel 1 (
  echo [HATA] Node.js bulunamadi.
  echo https://nodejs.org adresinden LTS surumunu kurup tekrar deneyin.
  pause
  exit /b 1
)

if not exist node_modules\socket.io (
  echo Gerekli paketler kuruluyor, lutfen bekleyin...
  call npm install --omit=dev --no-audit --no-fund
  if errorlevel 1 (
    echo [HATA] Paketler kurulamadi. Internet baglantinizi kontrol edin.
    pause
    exit /b 1
  )
)

if "%PORT%"=="" set PORT=3000
echo.
echo Batak Online baslatiliyor... Tarayicida: http://localhost:%PORT%
echo Kapatmak icin bu pencereyi kapatin veya CTRL+C basin.
echo.
node server\index.js
pause
