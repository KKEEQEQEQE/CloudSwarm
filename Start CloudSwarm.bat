@echo off
setlocal
cd /d "%~dp0"
title CloudSwarm Local

if not exist ".venv\\Scripts\\python.exe" (
  echo [1/4] Creating lightweight Python environment...
  py -3 -m venv .venv
  if errorlevel 1 (
    echo Python 3.11 or newer is required. Install it from python.org and try again.
    pause
    exit /b 1
  )
)

if not exist ".venv\\.cloudswarm-deps-installed" (
  echo [2/4] Installing dependencies for the first time...
  ".venv\\Scripts\\python.exe" -m pip install --disable-pip-version-check -q -r bridge\\requirements.txt
  if errorlevel 1 (
    echo Dependency installation failed.
    pause
    exit /b 1
  )
  echo ready>.venv\\.cloudswarm-deps-installed
)

if not exist "bridge\\config.json" (
  echo [3/4] Creating your private local configuration...
  copy "bridge\\config.example.json" "bridge\\config.json" >nul
  notepad "bridge\\config.json"
  echo Add at least one AI provider API key, save, and close Notepad.
  pause
)

echo [4/4] Starting CloudSwarm...
start "" "https://KKEEQEQEQE.github.io/CloudSwarm/"
".venv\\Scripts\\python.exe" local_server.py
pause
