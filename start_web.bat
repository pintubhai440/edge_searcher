@echo off
cd /d "%~dp0"
title J.A.R.V.I.S. All-In-One Command ^(Web HUD + Windows Edge Agent^)
echo ============================================================
echo   J.A.R.V.I.S. All-In-One Local Windows Launcher
echo   ^(Web HUD :3000 + Edge Bridge :8765 + Chrome Auto-Open^)
echo ============================================================
echo.

where node >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Node.js is not installed or not in PATH.
    echo Please install Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

where npm >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] npm was not found in PATH.
    echo Please reinstall Node.js LTS from https://nodejs.org/
    pause
    exit /b 1
)

where python >nul 2>nul
if %errorlevel% neq 0 (
    echo [ERROR] Python is not installed or not in PATH.
    echo Please install Python 3.10+ from https://www.python.org/downloads/
    echo IMPORTANT: Check "Add Python to PATH" during installation.
    pause
    exit /b 1
)

if not exist ".env" (
    if exist ".env.example" (
        copy /Y ".env.example" ".env" >nul
        echo [INFO] Created .env from .env.example.
        echo [IMPORTANT] Open .env in Notepad and paste your real GEMINI_API_KEY!
        echo.
    ) else (
        echo [WARNING] .env file not found. Create a .env file with GEMINI_API_KEY="your_key".
        echo.
    )
)

if not exist "node_modules\.bin\tsx.cmd" (
    echo [1/3] Installing Node.js dependencies for the first time...
    call npm install --no-audit --no-fund
    if %errorlevel% neq 0 (
        echo [INFO] Retrying npm install with --legacy-peer-deps...
        call npm install --legacy-peer-deps --no-audit --no-fund
    )
    if %errorlevel% neq 0 (
        echo [ERROR] npm install failed. Check internet connection and try again.
        pause
        exit /b 1
    )
    echo.
) else (
    echo [1/3] Node dependencies ready.
)

if not exist ".jarvis_venv\Scripts\python.exe" (
    echo [2/3] Creating local Python virtual environment ^(.jarvis_venv^)...
    python -m venv ".jarvis_venv"
    if %errorlevel% neq 0 (
        echo [ERROR] Could not create Python virtual environment.
        pause
        exit /b 1
    )
)

if not exist ".jarvis_venv\Lib\site-packages\comtypes" (
    echo [2/3] Installing Edge UIA ^& Voice packages ^(pyttsx3, comtypes^)...
    ".jarvis_venv\Scripts\python.exe" -m pip install --disable-pip-version-check "pyttsx3>=2.90" "comtypes>=1.4.0"
    if %errorlevel% neq 0 (
        echo [ERROR] Python package installation failed. Check internet connection and try again.
        pause
        exit /b 1
    )
) else (
    echo [2/3] Python Edge Bridge dependencies ready.
)

echo.
echo [3/3] Starting J.A.R.V.I.S. Server + Edge Bridge in this window...
echo Chrome will open http://localhost:3000 automatically once ready.
echo Close this window anytime to stop everything cleanly.
echo.
set "JARVIS_AUTO_OPEN_CHROME=1"
call npm run dev
pause
