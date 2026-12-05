@echo off
rem Duplo clique: login NOS no browser (uma vez) e guarda a sessão para a app da TV.
powershell.exe -NoProfile -ExecutionPolicy Bypass -File "%~dp0Login.ps1" %*
