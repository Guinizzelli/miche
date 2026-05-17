@echo off
setlocal

set "ROOT=%~dp0"

echo Starting Michelle backend and frontend...
echo.

if not exist "%ROOT%backend\node_modules" (
    echo [warning] backend\node_modules not found. Run npm install in backend first.
)

if not exist "%ROOT%frontend\node_modules" (
    echo [warning] frontend\node_modules not found. Run npm install in frontend first.
)

start "Michelle Backend" /D "%ROOT%backend" cmd /k npm run dev
timeout /t 2 /nobreak >nul
start "Michelle Frontend" /D "%ROOT%frontend" cmd /k npm run dev

echo.
echo Backend:  usually http://localhost:3001
echo Frontend: usually http://localhost:3000
echo.
echo Two terminal windows were opened. Close them to stop the servers.

endlocal
