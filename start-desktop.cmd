@echo off
setlocal
set "ROOT=%~dp0"
set "APP=%ROOT%apps\desktop"
set "ELECTRON=%APP%\node_modules\electron\dist\electron.exe"

if not exist "%ELECTRON%" (
  echo Dependensi desktop belum terpasang.
  echo Jalankan sekali di PowerShell: cd /d "%ROOT%" ^&^& pnpm install
  pause
  exit /b 1
)

if not exist "%APP%\dist-electron\main\index.js" (
  echo Build desktop belum ada. Jalankan build-desktop.cmd terlebih dahulu.
  pause
  exit /b 1
)

if not exist "%APP%\dist\renderer\index.html" (
  echo Build renderer belum ada. Jalankan build-desktop.cmd terlebih dahulu.
  pause
  exit /b 1
)

start "" "%ELECTRON%" "%APP%"
endlocal
