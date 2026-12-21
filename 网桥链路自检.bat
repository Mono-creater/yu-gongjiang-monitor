@echo off
chcp 65001 >nul
setlocal
cd /d "%~dp0"
title 网桥链路自检（环境参数 + 图传）

echo.
echo ============================================================
echo   网桥链路自检：Modbus 环境参数 + 相机快照/RTSP
echo   默认读 .env；也可直接改下面的参数
echo ============================================================
echo.

set PLC=192.168.1.10
set PLCPORT=502
set CAM=192.168.1.88

set /p PLC=PLC/温压湿源 IP [%PLC%]:
set /p PLCPORT=Modbus 端口（真实 502 / 模拟器 1502）[%PLCPORT%]:
set /p CAM=相机 IP [%CAM%]:
echo.

node tools\check-bridge.js --plc %PLC% --port %PLCPORT% --cam %CAM% --rounds 5

echo.
if errorlevel 1 (
  echo [结果] 有业务不通，按上面的提示逐项排查。
) else (
  echo [结果] 两类业务均通，可继续启动平台。
)
echo.
pause
