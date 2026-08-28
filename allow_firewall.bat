@echo off
title Nira.tv - Open Windows Firewall Port 5000
color 0A
echo ======================================================================
echo             NIRA.TV - LAN FIREWALL PERMISSION SETUP
echo ======================================================================
echo.
echo This script configures Windows Firewall to allow other computers,
echo Smart TVs, and phones on your Wi-Fi to connect to Nira.tv on port 5000.
echo.
echo Requesting Administrator permissions...
powershell -Command "Start-Process cmd -ArgumentList '/c netsh advfirewall firewall add rule name=\"Nira TV LAN Streaming\" dir=in action=allow protocol=TCP localport=5000,80,8080,8000 profile=any & echo. & echo Windows Firewall rules added successfully for ports 5000, 80, 8080, 8000! & pause' -Verb RunAs"
echo.
echo If prompted by Windows (UAC), click YES to allow.
pause
