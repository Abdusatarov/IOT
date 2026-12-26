@echo off
setlocal
set "IMPORT_PYTHON=%~dp0..\air-quality-backend\.venv\Scripts\python.exe"
if not exist "%IMPORT_PYTHON%" (
  echo Backend Python was not found. Read README.md first.
  pause
  exit /b 1
)
"%IMPORT_PYTHON%" -B -X utf8 "%~dp0import-json.py" %*
set "IMPORT_RESULT=%ERRORLEVEL%"
pause
exit /b %IMPORT_RESULT%
