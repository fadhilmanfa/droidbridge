@echo off
setlocal
cd /d "%~dp0"
node scripts\run-android.mjs
if errorlevel 1 (
  echo.
  echo Gagal menjalankan aplikasi Android. Periksa pesan di atas.
  pause
  exit /b 1
)
echo.
pause
endlocal
