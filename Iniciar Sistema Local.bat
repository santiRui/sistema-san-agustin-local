@echo off
setlocal EnableExtensions
pushd "%~dp0"

where npm >nul 2>&1
if errorlevel 1 (
  echo [ERROR] No se encontro npm. Instala Node.js 18+ desde https://nodejs.org
  pause
  exit /b 1
)

if not exist node_modules (
  echo Instalando dependencias...
  call npm install || (
    echo [ERROR] Fallo la instalacion de dependencias.
    pause
    exit /b 1
  )
)

echo Iniciando Sistema Local...
call npm run dev

popd
endlocal
