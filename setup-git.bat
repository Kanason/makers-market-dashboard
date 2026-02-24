@echo off
echo === Makers Market Dashboard — Git Setup ===
echo.

REM Check if git is installed
git --version >nul 2>&1
if errorlevel 1 (
    echo ERROR: Git not found.
    echo Download and install from: https://git-scm.com/download/win
    echo Then run this script again.
    pause & exit /b 1
)

cd /d "C:\Users\kaifl\Documents\etsy-dashboard-app"

REM Initialize git repo if not already done
if not exist ".git" (
    git init
    echo Git repository initialized.
) else (
    echo Git already initialized.
)

REM Set up .gitignore (already exists)
echo.

REM Stage everything
git add .
git commit -m "Initial release v1.0.0 - Makers Market Dashboard"

echo.
echo === Local git setup complete! ===
echo.
echo Next steps:
echo  1. Go to https://github.com/new
echo  2. Repository name: makers-market-dashboard
echo  3. Set to PUBLIC
echo  4. Do NOT check "Add README" (we already have one)
echo  5. Click "Create repository"
echo  6. Copy the two commands GitHub shows you under
echo     "...or push an existing repository from the command line"
echo     and paste them here
echo.
pause
