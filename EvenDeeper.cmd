@echo off
setlocal
cd /d "%~dp0apps\desktop"
set "DSH_HOME=%CD%\.desktop-build\evendeeper-home"
set "DSH_DESKTOP_PRIMARY_RUNTIME_DIR=%CD%\.desktop-build\targets\win-x64\runtime\primary-runtime"
set "DSH_DESKTOP_OPEN_DEVTOOLS=0"
set "ELECTRON_RUN_AS_NODE="
if not exist "%DSH_DESKTOP_PRIMARY_RUNTIME_DIR%\runtime.json" goto prepare
if not exist ".desktop-build\development\project\desktop-runtime.json" goto prepare
if not exist "node_modules\electron\dist\electron.exe" goto prepare
start "EvenDeeper" "node_modules\electron\dist\electron.exe" "--user-data-dir=%CD%\.desktop-dev\electron-user-data" "%CD%"
exit /b 0
:prepare
echo Run pnpm run start:desktop from the repository root to prepare the development runtime.
pause
exit /b 1
