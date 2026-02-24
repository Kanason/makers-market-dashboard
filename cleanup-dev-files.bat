@echo off
REM Removes dev/build artifacts from src\python that shouldn't ship
del /q "src\python\assemble.bat"     2>nul
del /q "src\python\assemble.py"      2>nul
del /q "src\python\assemble_index.py"2>nul
del /q "src\python\decode_index.py"  2>nul
del /q "src\python\deploy.js"        2>nul
del /q "src\python\b64_1a.txt"       2>nul
del /q "src\python\b64_1b.txt"       2>nul
del /q "src\python\b64_2a.txt"       2>nul
del /q "src\python\b64_2b.txt"       2>nul
del /q "src\python\p1.txt"           2>nul
del /q "src\config.json"             2>nul
del /q "Install.bat"                 2>nul
del /q "Launch.bat"                  2>nul
del /q "Launch Dashboard.bat"        2>nul
del /q "fix-ui.ps1"                  2>nul
echo Done — dev files removed.
