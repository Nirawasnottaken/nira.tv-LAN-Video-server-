@echo off
title Nira.tv - LAN Video Streaming Platform
color 0C
echo ======================================================================
echo    _   _ _____ _____            _______      __
echo   ^| \ ^| ^|_   _^|  __ \     /\   ^|__   __^\ \   / /
echo   ^|  ^\^| ^| ^| ^| ^| ^|__) ^|   /  ^\     ^| ^|    ^\ \_/ / 
echo   ^| . ` ^| ^| ^| ^|  _  /   / /\ \    ^| ^|     ^\   /  
echo   ^| ^|^\  ^|_^| ^|_^| ^| \ \  / ____ \   ^| ^|      ^| ^|   
echo   ^|_^| \_^|_____^|_^|  \_\/_/    \_\  ^|_^|      ^|_^|   
echo.
echo           NETFLIX ^& HOTSTAR STYLE LAN STREAMING
echo ======================================================================
echo.
echo Checking dependencies...
python -m pip install -r "%~dp0requirements.txt" --quiet
echo.
echo Starting Nira.tv Server...
python "%~dp0server.py"
pause
