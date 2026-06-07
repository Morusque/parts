@echo off
setlocal

cd /d "%~dp0"

echo Installing dependencies if needed...
call npm install
if errorlevel 1 goto error

echo.
echo Building and packaging extension...
call npm run package
if errorlevel 1 goto error

echo.
echo Done. The .ablx file was generated in:
echo %CD%
echo.
pause
exit /b 0

:error
echo.
echo Build/package failed. Press any key to close this window.
pause >nul
exit /b 1
