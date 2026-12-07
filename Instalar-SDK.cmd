@echo off
rem Duplo clique: instala o Tizen Studio (linha de comandos) e cria o certificado de assinatura.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0tools\Instalar-SDK.ps1" %*
pause
