# Prepara o PC para empacotar e instalar a app NOS TV na TV Samsung:
#   1. Tizen Studio "Web CLI" (só linha de comandos: tizen.bat + sdb.exe; sem IDE) em C:\tizen-studio
#   2. perfil de assinatura "mysamsung" (certificado de autor Tizen), se ainda não existir
# Uso: Instalar-SDK.cmd (na pasta nosapp) ou: powershell -ExecutionPolicy Bypass -File tools\Instalar-SDK.ps1
# Opções: -Versao 6.1 (Tizen Studio), -Destino C:\tizen-studio, -Perfil mysamsung
# O instalador (~280 MB) vem de https://download.tizen.org/sdk/Installer/ e traz o seu próprio Java.

param(
    [string]$Versao  = '6.1',
    [string]$Destino = 'C:\tizen-studio',
    [string]$Perfil  = 'mysamsung'
)

$ErrorActionPreference = 'Stop'
$root  = Split-Path $PSScriptRoot -Parent        # pasta nosapp
$tizen = Join-Path $Destino 'tools\ide\bin\tizen.bat'
$sdb   = Join-Path $Destino 'tools\sdb.exe'
$data  = "$Destino-data"                          # o Tizen Studio guarda certificados e perfis aqui
function Step($m) { Write-Host $m -ForegroundColor Cyan }
function Fail($m) { Write-Host $m -ForegroundColor Red; exit 1 }

# ---- 1) Tizen Studio Web CLI ----
if ((Test-Path $tizen) -and (Test-Path $sdb)) {
    Step "Tizen Studio já instalado em $Destino"
} else {
    $exe = "web-cli_Tizen_Studio_${Versao}_windows-64.exe"
    $url = "https://download.tizen.org/sdk/Installer/tizen-studio_$Versao/$exe"
    $tmp = Join-Path $env:TEMP "tizen-sdk-$Versao"
    New-Item -ItemType Directory -Force $tmp | Out-Null
    $file = Join-Path $tmp $exe
    if (-not (Test-Path $file)) {
        Step "A descarregar $url (~280 MB)..."
        [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
        $ProgressPreference = 'SilentlyContinue'   # a barra de progresso torna o Invoke-WebRequest muito lento
        Invoke-WebRequest $url -OutFile "$file.part" -UseBasicParsing
        Move-Item "$file.part" $file -Force
    }
    # o instalador tem de ser o da Tizen (assinatura digital válida)
    $sig = Get-AuthenticodeSignature $file
    if ($sig.Status -ne 'Valid') { Fail "Assinatura do instalador inválida ($($sig.Status)): $file" }
    Write-Host "  assinado por: $($sig.SignerCertificate.Subject)" -ForegroundColor DarkGray

    Step "A instalar em $Destino (sem janelas; demora alguns minutos)..."
    # --accept-license <pasta>: instalação sem perguntas (aceita a licença da Tizen)
    $p = Start-Process $file -ArgumentList '--accept-license', $Destino -Wait -PassThru
    if (-not (Test-Path $tizen)) { Fail "A instalação terminou (código $($p.ExitCode)) mas não encontrei $tizen." }
    Remove-Item $tmp -Recurse -Force -ErrorAction SilentlyContinue
}
& $tizen version 2>&1 | Select-Object -First 3 | ForEach-Object { Write-Host "  $_" -ForegroundColor DarkGray }

# ---- 2) perfil de assinatura ----
# pasta de dados do Tizen Studio (certificados, perfis): a que o instalador registou em sdk.info
$info = Get-Content (Join-Path $Destino 'sdk.info') -ErrorAction SilentlyContinue | Where-Object { $_ -match '^TIZEN_SDK_DATA_PATH=' }
if ($info) { $data = ($info -split '=', 2)[1].Trim() }
$profilesXml = Join-Path $data 'profile\profiles.xml'
$profiles = Get-Content $profilesXml -Raw -ErrorAction SilentlyContinue
if ($profiles -match "profile name=`"$Perfil`"") {
    Step "Perfil de assinatura '$Perfil' já existe"
} else {
    Step "A criar o certificado de autor e o perfil '$Perfil'..."
    # palavra-passe aleatória, guardada fora do git (.sessao\)
    $pwFile = Join-Path $root '.sessao\signing-password'
    New-Item -ItemType Directory -Force (Split-Path $pwFile) | Out-Null
    if (Test-Path $pwFile) { $pw = (Get-Content $pwFile -Raw).Trim() }
    else {
        $pw = -join ((48..57) + (65..90) + (97..122) | Get-Random -Count 20 | ForEach-Object { [char]$_ })
        Set-Content $pwFile $pw -NoNewline
    }
    $p12 = Join-Path $data "keystore\author\$Perfil.p12"
    if (-not (Test-Path $p12)) { & $tizen certificate -a $Perfil -p $pw -c PT -n $Perfil -f $Perfil | Out-Null }
    if (-not (Test-Path $p12)) { Fail "Não foi possível criar o certificado $p12." }
    & $tizen security-profiles add -n $Perfil -a $p12 -p $pw | Out-Null
    & $tizen cli-config "profiles.path=$profilesXml" | Out-Null
    Write-Host "  palavra-passe do certificado em $pwFile" -ForegroundColor DarkGray
}

Write-Host ""
Write-Host "Pronto. Seguinte: Login.cmd (uma vez) e Instalar.cmd." -ForegroundColor Green
