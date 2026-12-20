@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"

set "PS=%SystemRoot%\System32\WindowsPowerShell\v1.0\powershell.exe"
if not exist "%PS%" set "PS=powershell.exe"

if not exist "%~dp0server.ps1" (
  echo [Ошибка] Файл server.ps1 не найден рядом со start.bat.
  pause
  exit /b 1
)

echo Запускаю «Искатель»…
start "Искатель — локальный сервер" "%PS%" -NoLogo -NoProfile -ExecutionPolicy Bypass -NoExit -File "%~dp0server.ps1" -Open
exit /b 0
