@echo off
cd /d "%~dp0"
set PORT=8899
set PYTHON_EXE=C:\Users\Administrator\.cache\codex-runtimes\codex-primary-runtime\dependencies\python\python.exe

if not exist "%PYTHON_EXE%" (
  set PYTHON_EXE=python
)

:find_port
netstat -ano | findstr ":%PORT% " >nul
if not errorlevel 1 (
  set /a PORT+=1
  goto find_port
)

start "币安现货市值监控服务" /min "%PYTHON_EXE%" -m http.server %PORT% --bind 127.0.0.1
timeout /t 1 /nobreak >nul
start "" "http://127.0.0.1:%PORT%/index.html"
