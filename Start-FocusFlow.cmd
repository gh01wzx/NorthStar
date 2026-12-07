@echo off
rem FocusFlow is now called NorthStar. This launcher stays so shortcuts to the old name keep working.
call "%~dp0Start-NorthStar.cmd" %*
exit /b %errorlevel%
