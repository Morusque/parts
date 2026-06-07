@echo off
setlocal

cd /d "%~dp0"

echo Starting Ableton extension host...
echo Project: %CD%
echo.

if not exist "node_modules\.bin\tsc.cmd" (
  echo Installing dependencies...
  call npm install
  if errorlevel 1 goto error
  echo.
)

call npm start
if errorlevel 1 goto error

echo.
echo Extension host stopped. Press any key to close this window.
pause >nul
exit /b 0

:error
echo.
echo Extension host failed. Press any key to close this window.
pause >nul
exit /b 1
