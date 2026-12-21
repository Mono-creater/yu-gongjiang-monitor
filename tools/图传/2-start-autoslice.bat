@echo off
cd /d "%~dp0"
echo [auto-slice] poll platform alerts every 2s, slice ring buffer, attach video back. Ctrl+C to stop.
node auto-slice.js
pause
