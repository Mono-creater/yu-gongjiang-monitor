@echo off
cd /d "%~dp0"
echo Watching foreground windows for 90 seconds.
echo Now minimize the browser window and watch it pop back.
echo Log: %~dp0focus-watch.log
python focus-watch.py 90
echo.
echo Done. Send the log to the assistant:
echo   %~dp0focus-watch.log
pause
