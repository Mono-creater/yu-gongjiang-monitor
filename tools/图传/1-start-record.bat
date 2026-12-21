@echo off
cd /d "%~dp0"
echo [record] ring buffer 15s segments, 15min window. Ctrl+C to stop.
node record-slice-upload.js record
pause
