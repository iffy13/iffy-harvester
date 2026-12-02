@echo off
cd /d "%~dp0"
echo Your public link is printed below (https://....trycloudflare.com)
bin\cloudflared.exe tunnel --url http://localhost:4000 --no-autoupdate
