@echo off
setlocal
set "ROOT=%~dp0"
set "ADB=%ROOT%apps\desktop\resources\platform-tools\adb.exe"
set "APK=%ROOT%apps\android\app\build\outputs\apk\debug\app-debug.apk"

if not exist "%ADB%" (
  echo adb belum ada. Jalankan di PowerShell: cd /d "%ROOT%" ^&^& pnpm adb:fetch
  pause
  exit /b 1
)
if not exist "%APK%" (
  echo APK belum ada. Jalankan build Android dulu, atau minta APK yang sudah dibuild.
  pause
  exit /b 1
)

echo Mendeteksi HP Android yang terhubung...
"%ADB%" devices -l
echo.
echo Menginstal APK debug ke HP...
"%ADB%" install -r "%APK%"
echo.
echo Jika berhasil, buka aplikasi DroidBridge di HP.
pause
endlocal
