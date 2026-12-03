@echo off
cd /d "%~dp0"
echo Original arcade on http://localhost:8080
python server.py --port 8080
pause
