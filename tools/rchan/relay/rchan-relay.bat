@echo off
rem Rchan relay launcher. Settings: rchan-relay.json in this folder (or pass -Url / -Deck / -Port)
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0rchan-relay.ps1" %*
pause
