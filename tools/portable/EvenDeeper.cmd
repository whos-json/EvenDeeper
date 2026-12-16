@echo off
setlocal
cd /d "%~dp0"
set "ELECTRON_RUN_AS_NODE="
set "NODE_OPTIONS="
set "DSH_HOME=%LOCALAPPDATA%\EvenDeeper\home"
set "DSH_DESKTOP_PRIMARY_RUNTIME_DIR=%CD%\runtime"
set "DSH_DESKTOP_DSH_DIR=%CD%\host"
set "DSH_DESKTOP_PNPM_ENTRY=%CD%\runtime\dependencies\pnpm\bin\pnpm.mjs"
set "DSH_DESKTOP_OPEN_DEVTOOLS=0"
set "EVENDEEPER_BACKGROUND_ONLY=1"
"runtime\dependencies\node\bin\node.exe" link.mjs
if errorlevel 1 (
  pause
  exit /b 1
)
start "EvenDeeper" "electron\electron.exe" "--user-data-dir=%LOCALAPPDATA%\EvenDeeper\browser" "%CD%\app"
