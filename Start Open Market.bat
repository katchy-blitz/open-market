@echo off
cd /d "%~dp0"
echo Starting Open Market. Keep this window open. Close any older Open Market window first.
node tools/serve-all.mjs
pause
