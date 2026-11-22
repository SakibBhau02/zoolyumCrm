@echo off
REM Wrapper for the Windows Task Scheduler entry "Zoolyum OS Daily Backup".
REM A .cmd is used because schtasks mangles quotes around paths with spaces.
setlocal
cd /d "%~dp0.."
if exist "%ProgramFiles%\nodejs\node.exe" (
  "%ProgramFiles%\nodejs\node.exe" "scripts\backup.mjs" >> "%LOCALAPPDATA%\zoolyum-backup-task.log" 2>&1
) else (
  node "scripts\backup.mjs" >> "%LOCALAPPDATA%\zoolyum-backup-task.log" 2>&1
)
endlocal
