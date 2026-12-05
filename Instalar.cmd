@echo off
rem Duplo clique: empacota a app NOS TV, instala-a na TV e abre-a.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Instalar.ps1" %*
