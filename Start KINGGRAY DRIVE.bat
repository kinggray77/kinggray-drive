@echo off
setlocal
title KINGGRAY DRIVE
cd /d "%~dp0"

rem Starts the local server for the production build and opens the game in
rem your default browser. Keep the server window open while playing.

where pwsh >nul 2>nul
if %errorlevel%==0 (
  pwsh -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Open
) else (
  powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0server.ps1" -Open
)

if errorlevel 1 (
  echo.
  echo KINGGRAY DRIVE could not start. See the message above.
  pause
)
endlocal
