@echo off
setlocal EnableDelayedExpansion
set "DESKTOP=%~dp0"
set "ROOT=%DESKTOP%.."
set "FW=%WINDIR%\Microsoft.NET\Framework64\v4.0.30319"
set "CSC=%FW%\csc.exe"

if not exist "%CSC%" (
  echo BUILD FAILED: csc.exe not found at %CSC%
  exit /b 1
)

if not exist "%ROOT%\packages\editor\dist\index.html" (
  echo BUILD FAILED: Missing packages\editor\dist\index.html. Run "node scripts/workspace-run.mjs build" first.
  exit /b 1
)

if not exist "%ROOT%\packages\renderer-webgl\dist\browser-bundle.js" (
  echo BUILD FAILED: Missing packages\renderer-webgl\dist\browser-bundle.js. Run "node scripts/workspace-run.mjs build" first.
  exit /b 1
)

set "WV2_DIR="
set "WV2_LOADER="

if defined WEBVIEW2_LIB_DIR (
  if exist "%WEBVIEW2_LIB_DIR%\Microsoft.Web.WebView2.Core.dll" (
    set "WV2_DIR=%WEBVIEW2_LIB_DIR%"
    if exist "%WEBVIEW2_LIB_DIR%\WebView2Loader.dll" set "WV2_LOADER=%WEBVIEW2_LIB_DIR%\WebView2Loader.dll"
  )
)

if not defined WV2_DIR if exist "%DESKTOP%lib\Microsoft.Web.WebView2.Core.dll" (
  set "WV2_DIR=%DESKTOP%lib"
  if exist "%DESKTOP%lib\WebView2Loader.dll" set "WV2_LOADER=%DESKTOP%lib\WebView2Loader.dll"
)

if not defined WV2_DIR if exist "E:\workspace\ai-ui-tuner\desktop\lib\Microsoft.Web.WebView2.Core.dll" (
  set "WV2_DIR=E:\workspace\ai-ui-tuner\desktop\lib"
  if exist "E:\workspace\ai-ui-tuner\desktop\lib\WebView2Loader.dll" set "WV2_LOADER=E:\workspace\ai-ui-tuner\desktop\lib\WebView2Loader.dll"
)

if not defined WV2_DIR if exist "E:\workspace\penguin-wall2\lib\Microsoft.Web.WebView2.Core.dll" (
  set "WV2_DIR=E:\workspace\penguin-wall2\lib"
  if exist "E:\workspace\penguin-wall2\lib\WebView2Loader.dll" set "WV2_LOADER=E:\workspace\penguin-wall2\lib\WebView2Loader.dll"
)

if not defined WV2_DIR if exist "%USERPROFILE%\.nuget\packages\microsoft.web.webview2" (
  for /f "delims=" %%V in ('dir /b /ad /o-n "%USERPROFILE%\.nuget\packages\microsoft.web.webview2" 2^>nul') do (
    if not defined WV2_DIR (
      set "CAND=%USERPROFILE%\.nuget\packages\microsoft.web.webview2\%%V"
      if exist "!CAND!\lib\net462\Microsoft.Web.WebView2.Core.dll" (
        set "WV2_DIR=!CAND!\lib\net462"
        if exist "!CAND!\runtimes\win-x64\native\WebView2Loader.dll" set "WV2_LOADER=!CAND!\runtimes\win-x64\native\WebView2Loader.dll"
      ) else if exist "!CAND!\lib\net45\Microsoft.Web.WebView2.Core.dll" (
        set "WV2_DIR=!CAND!\lib\net45"
        if exist "!CAND!\runtimes\win-x64\native\WebView2Loader.dll" set "WV2_LOADER=!CAND!\runtimes\win-x64\native\WebView2Loader.dll"
      )
    )
  )
)

if not defined WV2_DIR (
  echo BUILD FAILED: WebView2 SDK DLLs not found. Set WEBVIEW2_LIB_DIR or place DLLs in desktop\lib\.
  exit /b 1
)

if not defined WV2_LOADER (
  echo BUILD FAILED: WebView2Loader.dll not found alongside %WV2_DIR%.
  exit /b 1
)

echo Using WebView2 DLLs from: %WV2_DIR%

if not exist "%DESKTOP%bin" mkdir "%DESKTOP%bin"
if not exist "%DESKTOP%bin\runtimes\win-x64\native" mkdir "%DESKTOP%bin\runtimes\win-x64\native"
if not exist "%DESKTOP%bin\editor" mkdir "%DESKTOP%bin\editor"

"%CSC%" /nologo /target:winexe /platform:x64 /optimize+ /utf8output /codepage:65001 ^
 /win32manifest:"%DESKTOP%src\app.manifest" ^
 /out:"%DESKTOP%bin\OpenRigStudio.exe" ^
 /r:"%FW%\System.dll" ^
 /r:"%FW%\System.Core.dll" ^
 /r:"%FW%\System.Drawing.dll" ^
 /r:"%FW%\System.Windows.Forms.dll" ^
 /r:"%FW%\System.Web.Extensions.dll" ^
 /r:"%FW%\System.Xaml.dll" ^
 /r:"%FW%\WPF\WindowsBase.dll" ^
 /r:"%FW%\WPF\PresentationCore.dll" ^
 /r:"%FW%\WPF\PresentationFramework.dll" ^
 /r:"%WV2_DIR%\Microsoft.Web.WebView2.Core.dll" ^
 /r:"%WV2_DIR%\Microsoft.Web.WebView2.Wpf.dll" ^
 "%DESKTOP%src\*.cs"

if errorlevel 1 (
  echo BUILD FAILED
  exit /b 1
)

copy /y "%WV2_DIR%\Microsoft.Web.WebView2.Core.dll" "%DESKTOP%bin\" >nul
copy /y "%WV2_DIR%\Microsoft.Web.WebView2.Wpf.dll" "%DESKTOP%bin\" >nul
copy /y "%WV2_LOADER%" "%DESKTOP%bin\WebView2Loader.dll" >nul
copy /y "%WV2_LOADER%" "%DESKTOP%bin\runtimes\win-x64\native\WebView2Loader.dll" >nul

rmdir /s /q "%DESKTOP%bin\editor" 2>nul
mkdir "%DESKTOP%bin\editor"
xcopy /y /q /e "%ROOT%\packages\editor\dist\*" "%DESKTOP%bin\editor\" >nul
if errorlevel 1 (
  echo BUILD FAILED: failed copying editor dist
  exit /b 1
)

copy /y "%ROOT%\packages\renderer-webgl\dist\browser-bundle.js" "%DESKTOP%bin\player-bundle.js" >nul
if errorlevel 1 (
  echo BUILD FAILED: failed copying player-bundle.js
  exit /b 1
)

if exist "%ROOT%\packages\cli\dist\index.js" (
  rmdir /s /q "%DESKTOP%bin\demo-project" 2>nul
  node "%ROOT%\packages\cli\dist\index.js" demo "%DESKTOP%bin\demo-project"
  if errorlevel 1 (
    echo BUILD FAILED: failed seeding demo-project
    exit /b 1
  )
)

echo BUILD OK -^> %DESKTOP%bin\OpenRigStudio.exe
