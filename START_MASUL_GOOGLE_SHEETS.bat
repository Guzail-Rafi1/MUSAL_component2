@echo off
title MASUL Between the Lines - Google Sheets
cd /d "%~dp0"
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0START_MASUL_GOOGLE_SHEETS.ps1"
if errorlevel 1 pause
