@echo off
REM ============================================================
REM  build-executables.bat
REM  Compiles fetch_trends.py and poll_printers.py into
REM  standalone .exe files using PyInstaller.
REM ============================================================

echo.
echo === Makers Market Dashboard — Build Python Executables ===
echo.

REM Check Python
echo [0/4] Checking Python...
python --version
if errorlevel 1 (
    echo ERROR: Python not found. Install from https://python.org
    pause & exit /b 1
)

REM Check pip
echo [0/4] Checking pip...
python -m pip --version
if errorlevel 1 (
    echo ERROR: pip not found. Try: python -m ensurepip
    pause & exit /b 1
)

REM Upgrade pip first (old pip versions fail on some packages)
echo [1/4] Upgrading pip...
python -m pip install --upgrade pip
if errorlevel 1 (
    echo WARNING: pip upgrade failed, continuing anyway...
)

REM Install dependencies one at a time so we can see which one fails
echo [2/4] Installing pyinstaller...
python -m pip install pyinstaller
if errorlevel 1 ( echo ERROR: pyinstaller install failed & pause & exit /b 1 )

echo [2/4] Installing pytrends...
python -m pip install pytrends
if errorlevel 1 ( echo ERROR: pytrends install failed & pause & exit /b 1 )

echo [2/4] Installing requests...
python -m pip install requests
if errorlevel 1 ( echo ERROR: requests install failed & pause & exit /b 1 )

echo [2/4] Installing websocket-client...
python -m pip install websocket-client
if errorlevel 1 ( echo ERROR: websocket-client install failed & pause & exit /b 1 )

echo.
echo [3/4] Building executables...
cd /d "%~dp0src\python"

REM Clean previous builds
if exist dist  rmdir /s /q dist
if exist build rmdir /s /q build

REM Build fetch_trends.exe
echo Building fetch_trends.exe...
python -m PyInstaller --onefile --console --name fetch_trends ^
    --hidden-import pytrends ^
    --hidden-import pytrends.request ^
    --hidden-import requests ^
    fetch_trends.py

if errorlevel 1 (
    echo ERROR: fetch_trends build failed.
    pause & exit /b 1
)

REM Build poll_printers.exe
echo Building poll_printers.exe...
python -m PyInstaller --onefile --console --name poll_printers ^
    --hidden-import websocket ^
    --hidden-import requests ^
    poll_printers.py

if errorlevel 1 (
    echo ERROR: poll_printers build failed.
    pause & exit /b 1
)

REM Verify outputs
echo [4/4] Verifying outputs...
if not exist dist\fetch_trends.exe  ( echo ERROR: fetch_trends.exe missing!  & pause & exit /b 1 )
if not exist dist\poll_printers.exe ( echo ERROR: poll_printers.exe missing! & pause & exit /b 1 )

echo.
echo === Build complete! ===
echo    src\python\dist\fetch_trends.exe
echo    src\python\dist\poll_printers.exe
echo.
echo Next: run  npm run build:store
echo.
pause
