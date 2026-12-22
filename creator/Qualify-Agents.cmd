@echo off
setlocal DisableDelayedExpansion
pushd "%~dp0" || exit /b 1
echo NoaCG Creator - Windows account check
echo Sends two test messages per selected agent using your account quota.
echo Uses local test graphics only. No paid API selection or publishing.
echo Results go to your NoaCG Creator\Agent checks folder.
choice /C 1234Q /M "1 Codex, 2 Claude Code, 3 Antigravity, 4 All three, Q Cancel"
if errorlevel 5 goto cancel
if errorlevel 4 (set "TARGET=all") else if errorlevel 3 (set "TARGET=agy") else if errorlevel 2 (set "TARGET=claude") else if errorlevel 1 (set "TARGET=codex") else goto cancel
".\runtime\node.exe" qualify.mjs --live-account %TARGET%
set "CHECK_RESULT=%ERRORLEVEL%"
pause
popd
exit /b %CHECK_RESULT%
:cancel
popd
exit /b 0
