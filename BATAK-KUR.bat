@echo off
REM Batak Online - Windows tek tik kurulum. Cift tiklayin.
title Batak Online Kurulum

net session >nul 2>&1
if errorlevel 1 (
  echo Yonetici izni isteniyor...
  powershell -NoProfile -Command "Start-Process -FilePath '%~f0' -Verb RunAs"
  exit /b
)

set "PS1=%~dp0deploy\windows-kur.ps1"
if exist "%PS1%" goto run
set "PS1=%TEMP%\batak-kur.ps1"
echo Kurulum dosyasi indiriliyor...
powershell -NoProfile -Command "[Net.ServicePointManager]::SecurityProtocol='Tls12'; Invoke-WebRequest 'https://raw.githubusercontent.com/rhymer263-netizen/Batak/ccr-a8afd8af-hg1925/deploy/windows-kur.ps1' -OutFile $env:TEMP\batak-kur.ps1 -UseBasicParsing"
if errorlevel 1 (
  echo [HATA] Indirilemedi. GitHub deposu Public olmali.
  pause
  exit /b 1
)

:run
powershell -NoProfile -ExecutionPolicy Bypass -File "%PS1%"
echo.
pause
