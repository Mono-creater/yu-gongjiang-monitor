@echo off
setlocal enabledelayedexpansion
cd /d "%~dp0"
title Pantograph Platform - Start All

echo ============================================================
echo   Start ALL services (order matters)
echo   1. MySQL 97 (3306)
echo   2. PLC simulator (1502)
echo   3. Platform (3000)
echo   4. Camera pipeline: ring buffer + auto-slice
echo ============================================================
echo.

where node >nul 2>nul
if errorlevel 1 (
  echo [ERROR] Node.js not found in PATH.
  pause
  exit /b 1
)

rem ---------- 1. MySQL ----------
echo [1/4] MySQL
sc query MySQL97 | find /i "RUNNING" >nul
if errorlevel 1 (
  echo        MySQL97 not running, trying to start it...
  net start MySQL97 >nul 2>nul
  if errorlevel 1 (
    echo        [WARN] cannot start MySQL97 here ^(needs admin^).
    echo               Platform will run WITHOUT database persistence.
  ) else (
    echo        MySQL97 started.
  )
) else (
  echo        MySQL97 already running.
)

rem ---------- 2. PLC simulator ----------
echo [2/4] PLC simulator on 1502
netstat -ano | find ":1502" | find "LISTENING" >nul
if errorlevel 1 (
  start "PLC-Sim" cmd /k "npm run plc-sim"
  echo        started, waiting 6s for Modbus slave...
  timeout /t 6 >nul
) else (
  echo        already listening on 1502.
)

rem ---------- 3. Platform ----------
echo [3/4] Platform on 3000
netstat -ano | find ":3000" | find "LISTENING" >nul
if errorlevel 1 (
  start "Platform" cmd /k "npm start"
  echo        started, waiting 8s...
  timeout /t 8 >nul
) else (
  echo        already listening on 3000.
)

rem ---------- 4. Camera pipeline ----------
rem tools/ has exactly one subfolder (the Chinese-named camera dir).
rem Use for /d to resolve it, so this file stays pure ASCII (no encoding trap).
set "TOOLS="
for /d %%d in ("%~dp0tools\*") do set "TOOLS=%%d"
if not defined TOOLS (
  echo [WARN] tools folder not found, skip camera pipeline.
  goto done
)

echo [4/4] Camera pipeline in !TOOLS!
start "Record" "!TOOLS!\1-start-record.bat"
timeout /t 2 >nul
start "AutoSlice" "!TOOLS!\2-start-autoslice.bat"

:done
echo.
echo ============================================================
echo   UI      : http://localhost:3000
echo   Health  : http://localhost:3000/api/health
echo   Camera  : 192.168.1.6  (admin / see tools .env)
echo ============================================================
echo   Check "mode":"real" in health JSON to confirm PLC link.
echo   Camera must be powered and joined to WiFi SSID 317.
echo ============================================================
pause
