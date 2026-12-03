@echo off
REM ================================================================
REM  FSR402 - Inicia la aplicacion local en http://localhost:8402
REM  Usa Python si esta instalado; si no, un servidor PowerShell
REM  incluido en Windows. No requiere Internet.
REM ================================================================
cd /d "%~dp0"
py -3 --version >Nul 2>Nul && (py -3 tools\server.py & goto :eof)
python --version >Nul 2>Nul && (python tools\server.py & goto :eof)
echo Python no encontrado: se usa el servidor PowerShell integrado.
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\server.ps1"
pause
