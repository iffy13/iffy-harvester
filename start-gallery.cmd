@echo off
cd /d "%~dp0"
echo gallery: http://localhost:4000
node src\cli.js serve
