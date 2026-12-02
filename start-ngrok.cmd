@echo off
cd /d "%~dp0"
if "%~1"=="" (
  echo usage: start-ngrok.cmd your-name.ngrok-free.app
  echo get your permanent address at dashboard.ngrok.com -^> Universal Gateway -^> Domains
  exit /b 1
)
echo permanent link: https://%~1
bin\ngrok.exe http 4000 --url=https://%~1
