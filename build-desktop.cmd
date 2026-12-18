@echo off
setlocal
set "PATH=%APPDATA%\npm;%PATH%"
cd /d "%~dp0"
call pnpm.cmd desktop:build
if errorlevel 1 (
  echo.
  echo Build gagal. Periksa pesan di atas.
  pause
  exit /b 1
)
echo.
echo Build desktop selesai. Jalankan start-desktop.cmd untuk membuka aplikasi.
pause
endlocal
