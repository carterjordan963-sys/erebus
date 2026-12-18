@echo off
setlocal
REM Starts EREBUS in this window. Close the window or press Ctrl+C to stop it cleanly.
title EREBUS 6.0.3
cd /d "%~dp0"

if not exist "%~dp0package.json" goto wrongfolder
if not exist "%~dp0index.js" goto wrongfolder

REM Make sure Node.js/npm are on PATH even in windows opened before Node was installed.
if exist "%ProgramFiles%\nodejs\npm.cmd" set "PATH=%ProgramFiles%\nodejs;%PATH%"
if exist "%LOCALAPPDATA%\Programs\nodejs\npm.cmd" set "PATH=%LOCALAPPDATA%\Programs\nodejs;%PATH%"

where npm >nul 2>&1
if errorlevel 1 (
  echo Node.js was not found. Install it from https://nodejs.org ^(LTS^) and run this again.
  pause >nul
  exit /b 1
)
if not exist "%~dp0node_modules\discord.js" (
  echo Installing bot dependencies once, this may take a minute...
  call npm ci --no-audit --no-fund
)

echo Checking configuration...
call npm run health
if errorlevel 1 goto failed

echo.
echo Starting EREBUS. Keep this window open while the bot runs.
echo.
node "%~dp0index.js"
echo.
echo EREBUS has stopped. Press any key to close.
pause >nul
exit /b 0

:wrongfolder
echo This START-EREBUS.cmd is a copy in:
echo   %~dp0
echo EREBUS is not installed here. Run the one in C:\Users\gtre3\EREBUS instead.
pause >nul
exit /b 1

:failed
echo.
echo Health check failed - see the messages above. The bot was NOT started.
echo Press any key to exit.
pause >nul
exit /b 1
