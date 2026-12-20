@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
if not exist "dist\index.html" (
 echo Extract the entire ZIP before starting Creator.
 echo From source, follow the build instructions in README.md.
 goto failed
)
set "CREATOR_NODE=node.exe"
if exist "runtime\node.exe" set "CREATOR_NODE=.\runtime\node.exe"
"%CREATOR_NODE%" -e "if(parseInt(process.versions.node) < 22) process.exit(1)" 2>nul
if errorlevel 1 (
 echo Could not start Node.js. Extract the entire Windows x64 ZIP again
 echo or install Node.js 24 LTS from https://nodejs.org/
 goto failed
)
"%CREATOR_NODE%" server.mjs
if errorlevel 1 goto failed
popd
exit /b 0

:failed
popd
pause
exit /b 1
