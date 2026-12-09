@echo off
title Credenciamento - Verificacao do notebook
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0verificar-notebook.ps1"
echo.
echo Pressione qualquer tecla para fechar.
pause >nul
