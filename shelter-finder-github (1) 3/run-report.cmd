@echo off
setlocal
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0scripts\start.ps1" -Report
if errorlevel 1 (
  pause
) else (
  start "Shelter Finder Result Report" "%~dp0reports\result-report.html"
)
