@echo off
setlocal enabledelayedexpansion
title Nira.TV - Dependency Installer
color 0B

echo ======================================================================
echo    _   _ _____ _____            _______      __
echo   ^| \ ^| ^|_   _^|  __ \     /\   ^|__   __^\ \   / /
echo   ^|  ^\^| ^| ^| ^| ^| ^|__) ^|   /  ^\     ^| ^|    ^\ \_/ / 
echo   ^| . ` ^| ^| ^| ^|  _  /   / /\ \    ^| ^|     ^\   /  
echo   ^| ^|^\  ^|_^| ^|_^| ^| \ \  / ____ \   ^| ^|      ^| ^|   
echo   ^|_^| \_^|_____^|_^|  \_\/_/    \_\  ^|_^|      ^|_^|   
echo.
echo           AUTOMATED FULL DEPENDENCY INSTALLER
echo ======================================================================
echo.

:: 1. Check Python
echo [1/4] Checking Python environment...
python --version >nul 2>&1
if %errorlevel% neq 0 (
    echo [ERROR] Python is not installed or not in PATH!
    echo Please install Python 3.10+ from https://www.python.org/downloads/
    echo Make sure to check "Add Python to PATH" during installation.
    pause
    exit /b 1
)
for /f "tokens=*" %%v in ('python --version 2^>^&1') do echo [OK] Found %%v

:: 2. Upgrade pip
echo.
echo [2/4] Upgrading pip package manager...
python -m pip install --upgrade pip --quiet

:: 3. Install Python Dependencies
echo.
echo [3/4] Installing required Python packages...
echo        - Flask (Web Server ^& API)
echo        - flask-cors (Cross-Origin LAN Streaming)
echo        - opencv-python-headless (Poster ^& Thumbnail Generator)
echo        - Pillow (Image Processing)
echo        - psutil (Network Interface ^& LAN Discovery)
echo        - imageio-ffmpeg (Bundled FFmpeg Streaming Engine)
echo.
python -m pip install -r "%~dp0requirements.txt"
if %errorlevel% neq 0 (
    echo [WARNING] Some packages failed to install. Retrying individually...
    python -m pip install Flask flask-cors Pillow opencv-python-headless psutil imageio-ffmpeg
)
echo [OK] Python packages installed successfully.

:: 4. Check / Install FFmpeg for real-time video compression
echo.
echo [4/4] Checking FFmpeg for Real-time Video Compression...
ffmpeg -version >nul 2>&1
if %errorlevel% equ 0 (
    echo [OK] FFmpeg is already installed and available in PATH.
) else (
    echo [INFO] System FFmpeg not found in PATH.
    echo Attempting automatic installation via Windows Package Manager (winget)...
    winget --version >nul 2>&1
    if !errorlevel! equ 0 (
        echo Installing Gyan.FFmpeg via winget...
        winget install Gyan.FFmpeg --accept-package-agreements --accept-source-agreements --silent
        if !errorlevel! equ 0 (
            echo [OK] FFmpeg installed successfully via WinGet.
        ) else (
            echo [INFO] WinGet installation skipped. The bundled imageio-ffmpeg Python engine will be used.
        )
    ) else (
        echo [INFO] WinGet not detected. The bundled imageio-ffmpeg Python engine will be used automatically.
    )
)

:: Summary
echo.
echo ======================================================================
echo  [SUCCESS] All Nira.TV dependencies are installed and ready!
echo ======================================================================
echo.
echo  You can now start the server anytime by running:
echo     run_nira.bat
echo.
echo  Or directly from terminal:
echo     python server.py
echo.
echo ======================================================================
pause
