@echo off
setlocal
cd /d "%~dp0"

if exist "game-dir.txt" (
  set /p DT2_GAME_DIR=<game-dir.txt
) else (
  set "DT2_GAME_DIR=%~dp0..\DeadTrigger2Offline\game"
)

if not exist "%DT2_GAME_DIR%\server.js" (
  echo.
  echo [ERROR] game folder not found: %DT2_GAME_DIR%
  echo Put the Dead Trigger 2 game folder next to this project, or write its path
  echo into game-dir.txt ^(one line, no quotes^).
  echo.
  pause
  exit /b 1
)

echo Using game folder: %DT2_GAME_DIR%
echo Server: http://127.0.0.1:8650/
echo.
node "%~dp0src\server.js" 8650
pause
