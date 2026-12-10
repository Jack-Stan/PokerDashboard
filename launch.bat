@echo off
rem Opens Poker Night (index.html in this folder) in Chrome, else Edge, from the disk. No server, no internet.
rem Always open it this way: the saved night belongs to the address file:///<this folder>/index.html in that browser.
rem (Set PN_DRYRUN=1 to print the command instead of starting the browser.)
setlocal EnableDelayedExpansion

set "HERE=%~dp0"
set "URL=file:///%HERE:\=/%index.html"
set "URL=!URL: =%%20!"

set "BROWSER="
if exist "%ProgramFiles%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe" set "BROWSER=%ProgramFiles(x86)%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%LocalAppData%\Google\Chrome\Application\chrome.exe" set "BROWSER=%LocalAppData%\Google\Chrome\Application\chrome.exe"
if not defined BROWSER if exist "%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles(x86)%\Microsoft\Edge\Application\msedge.exe"
if not defined BROWSER if exist "%ProgramFiles%\Microsoft\Edge\Application\msedge.exe" set "BROWSER=%ProgramFiles%\Microsoft\Edge\Application\msedge.exe"

if not defined BROWSER (
  echo Chrome or Edge was not found. Install one of them, then run this again.
  pause
  exit /b 1
)

if not exist "%HERE%index.html" (
  echo index.html was not found next to this file. Keep launch.bat inside the PokerNight folder.
  pause
  exit /b 1
)

if defined PN_DRYRUN (
  echo "%BROWSER%" --new-window "!URL!"
  exit /b 0
)

start "" "%BROWSER%" --new-window "!URL!"
exit /b 0
