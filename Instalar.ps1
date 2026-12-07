# Empacota a app "NOS TV", instala-a na TV Samsung e abre-a.
# Uso: duplo clique em "Instalar.cmd" (ou: pwsh -File Instalar.ps1 [ip-da-tv] [-SoEmpacotar])
# Requisitos: Tizen Studio CLI em C:\tizen-studio e perfil de assinatura (o Instalar-SDK.cmd trata dos dois),
#             modo programador ligado na TV (com o IP deste PC).
# Assina com o mesmo certificado de autor da app "mysamsung" (perfil "mysamsung"), que a TV já aceita.

param(
    [string]$TvIp = '192.168.1.172',   # Samsung Q60B (2022, Tizen 6.5); a antiga UE55NU7026 é a 192.168.1.230
    [switch]$SoEmpacotar   # só cria o .wgt (para testar o build sem a TV)
)

$ErrorActionPreference = 'Stop'
$root    = $PSScriptRoot
$tv      = "${TvIp}:26101"
$tizen   = 'C:\tizen-studio\tools\ide\bin\tizen.bat'
$sdb     = 'C:\tizen-studio\tools\sdb.exe'
$appId   = 'NosTvTizn1.nostv'
$signProfile = 'mysamsung'
$wgt     = 'NOSTV.wgt'

function Fail($msg) {
    Write-Host ""
    Write-Host $msg -ForegroundColor Red
    if (-not $SoEmpacotar) { Read-Host "Carrega em Enter para fechar" }
    exit 1
}
function Step($msg) { Write-Host $msg -ForegroundColor Cyan }

if (-not (Test-Path $tizen)) { Fail "Não encontrei o Tizen Studio em C:\tizen-studio.`nCorre primeiro o Instalar-SDK.cmd (descarrega e instala o Tizen Studio CLI)." }

# 1) perfil de assinatura (criado pela app mysamsung)
$profiles = Get-Content 'C:\tizen-studio-data\profile\profiles.xml' -Raw -ErrorAction SilentlyContinue
if ($profiles -notmatch "profile name=`"$signProfile`"") {
    Fail "Não encontrei o perfil de assinatura '$signProfile'.`nCorre primeiro o Instalar-SDK.cmd (cria o certificado e o perfil)."
}

# 2) empacotar: só a pasta app\ (o código de desenvolvimento em dev\ nunca vai para a TV)
Step "A empacotar..."
$build = Join-Path $root 'build'
if (Test-Path $build) { Remove-Item $build -Recurse -Force }
Copy-Item (Join-Path $root 'app') $build -Recurse
# ícone da app (o da app web nostv.pt) — posto só no pacote, não fica no repositório;
# sem rede, gera-se um ícone genérico "TV"
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
$appIcon = Join-Path $build 'icon.png'
try {
    Invoke-WebRequest 'https://nostv.pt/icons/icon-512.png' -OutFile $appIcon -UseBasicParsing -TimeoutSec 15
    Write-Host "  ícone NOS incluído" -ForegroundColor DarkGray
} catch {
    & (Join-Path $root 'tools\make-icon.ps1') $appIcon
    Write-Host "  não consegui descarregar o ícone NOS — uso um ícone genérico" -ForegroundColor Yellow
}
if (-not (Test-Path $appIcon)) { Fail "Não foi possível criar o icon.png." }
# o ícone da NOS tem os cantos arredondados (transparentes); na lista de apps da TV tem de ser quadrado:
# pinta-se por baixo um quadrado da cor do fundo do próprio ícone (lida a meio da margem de cima)
try {
    Add-Type -AssemblyName System.Drawing
    $src = [System.Drawing.Image]::FromFile($appIcon)
    $bg = ([System.Drawing.Bitmap]$src).GetPixel([int]($src.Width / 2), 2)
    if ($bg.A -eq 255) {
        $sq = New-Object System.Drawing.Bitmap $src.Width, $src.Height
        $g = [System.Drawing.Graphics]::FromImage($sq)
        $g.Clear($bg)
        $g.DrawImage($src, 0, 0, $src.Width, $src.Height)
        $g.Dispose(); $src.Dispose()
        $sq.Save($appIcon, [System.Drawing.Imaging.ImageFormat]::Png)
        $sq.Dispose()
        Write-Host "  ícone com cantos retos" -ForegroundColor DarkGray
    } else { $src.Dispose() }
} catch { Write-Host "  não consegui endireitar os cantos do ícone ($($_.Exception.Message))" -ForegroundColor Yellow }

# SDK DAS da app web (nostv.pt): descarregado no PC e posto só no pacote (a TV de 2018
# pode não conseguir carregá-lo diretamente da nostv.pt — certificado/segurança)
try {
    [Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12
    Invoke-WebRequest 'https://nostv.pt/assets/packages/device_manager/web/lib/das-web-sdk.js' -OutFile (Join-Path $build 'js\das-web-sdk.js') -UseBasicParsing
    Write-Host "  SDK DAS incluído" -ForegroundColor DarkGray
} catch { Write-Host "  não consegui descarregar o SDK DAS ($($_.Exception.Message)) — a TV tenta da nostv.pt" -ForegroundColor Yellow }

# Shaka Player (Apache-2.0), o leitor da app web — posto só no pacote
try {
    Invoke-WebRequest 'https://cdn.jsdelivr.net/npm/shaka-player@4.3.16/dist/shaka-player.compiled.js' -OutFile (Join-Path $build 'js\shaka.js') -UseBasicParsing
    Write-Host "  Shaka Player incluído" -ForegroundColor DarkGray
} catch { Write-Host "  não consegui descarregar o Shaka Player — a TV usa o AVPlay" -ForegroundColor Yellow }

# logótipo NOS do menu (o mesmo da app web) — posto só no pacote, não fica no repositório
try {
    New-Item -ItemType Directory -Force (Join-Path $build 'img') | Out-Null
    Invoke-WebRequest 'https://nostv.pt/assets/assets/icons/logo.svg' -OutFile (Join-Path $build 'img\logo.svg') -UseBasicParsing
    Write-Host "  logótipo NOS incluído" -ForegroundColor DarkGray
} catch { Write-Host "  não consegui descarregar o logótipo — o menu mostra 'NOS' em texto" -ForegroundColor Yellow }

# ícones do menu de topo (os da app web: assets/icons/menu-<id>.svg), postos em js\menuicons.js;
# vêm a preto (a app web pinta-os): passam a "currentColor" para seguirem a cor do texto do menu
# (também os do leitor: recuar/avançar 10 s, pausa e play, que aparecem no centro do ecrã)
$icons = @{}
$ids = 'home', 'browse', 'channels', 'guide', 'store', 'search',
       'player-rewind-10-seconds', 'player-forward-10-seconds', 'player-pause', 'player-play'
foreach ($id in $ids) {
    try {
        $file = if ($id -eq 'search' -or $id -like 'player-*') { "$id.svg" } else { "menu-$id.svg" }
        $svg = (Invoke-WebRequest "https://nostv.pt/assets/assets/icons/$file" -UseBasicParsing -TimeoutSec 15).Content
        if ($svg -is [byte[]]) { $svg = [Text.Encoding]::UTF8.GetString($svg) }
        # só SVG simples: sem scripts nem atributos de eventos
        if ($svg -match '^\s*<svg' -and $svg -notmatch '(?i)<script|\son\w+\s*=|javascript:') {
            $icons[$id] = ($svg -replace 'fill="(?i:black|#000000|#000|#F7F7F8|white|#FFFFFF|#FFF)"', 'fill="currentColor"' -replace 'stroke="(?i:black|#000000|#000|#F7F7F8|white|#FFFFFF|#FFF)"', 'stroke="currentColor"' -replace '\s+', ' ').Trim()
        }
    } catch {}
}
$json = ($icons.GetEnumerator() | ForEach-Object { '"' + $_.Key + '":' + (ConvertTo-Json $_.Value -Compress) }) -join ','
Set-Content -Path (Join-Path $build 'js\menuicons.js') -Value "window.NOSTV_MENU_ICONS = {$json};" -Encoding UTF8
Write-Host "  ícones do menu e do leitor incluídos ($($icons.Count)/$($ids.Count))" -ForegroundColor DarkGray

# registo remoto: a app envia o seu log para este PC (dev\logserver.py, porta 8793)
$udp = New-Object Net.Sockets.Socket([Net.Sockets.AddressFamily]::InterNetwork, [Net.Sockets.SocketType]::Dgram, [Net.Sockets.ProtocolType]::Udp)
$udp.Connect($TvIp, 1900); $pcIp = $udp.LocalEndPoint.Address.ToString(); $udp.Dispose()
Set-Content (Join-Path $build 'js\debug.js') "window.NOSTV_LOG_URL = 'http://${pcIp}:8793/log';" -Encoding UTF8
Write-Host "  registo da TV -> http://${pcIp}:8793 (dev\logserver.py)" -ForegroundColor DarkGray

# sessão NOS do Login.cmd -> js/session.js (só no pacote; app\js\session.js fica vazio)
$session = Join-Path $root '.sessao\nos-session.json'
if (Test-Path $session) {
    $json = (Get-Content $session -Raw -Encoding UTF8 | ConvertFrom-Json) | ConvertTo-Json -Depth 6 -Compress
    [IO.File]::WriteAllText((Join-Path $build 'js\session.js'), "window.NOS_SESSION = $json;`n", (New-Object Text.UTF8Encoding $false))
    Write-Host "  sessão NOS incluída (de $((Get-Item $session).LastWriteTime.ToString('g')))" -ForegroundColor DarkGray
} else {
    Write-Host "  sem sessão NOS (corre o Login.cmd primeiro para a TV entrar sozinha)" -ForegroundColor Yellow
}

$out = & $tizen package -t wgt -s $signProfile -- $build 2>&1 | Out-String
$made = Get-ChildItem $build -Filter *.wgt | Select-Object -First 1
if (-not $made) { Write-Host $out; Fail "O empacotamento falhou." }
Rename-Item $made.FullName $wgt -Force
Write-Host "  $build\$wgt ($([math]::Round((Get-Item (Join-Path $build $wgt)).Length / 1KB)) KB)" -ForegroundColor DarkGray
if ($SoEmpacotar) { Write-Host "Pacote criado (sem instalar)." -ForegroundColor Green; exit 0 }

# 3) ligar à TV
Step "A ligar à TV ($tv)..."
$out = & $sdb connect $tv 2>&1 | Out-String
if ($out -notmatch 'connected') {
    Fail "Não consegui ligar à TV em $tv.`nConfirma que a TV está ligada e que o modo programador está ativo com o IP deste PC."
}

# 4) instalar e abrir
Step "A instalar na TV..."
$out = & $tizen install -n $wgt -s $tv -- $build 2>&1 | Out-String
if ($out -notmatch 'successfully installed') { Write-Host $out; Fail "A instalação falhou." }

Step "A abrir a app na TV..."
& $tizen run -p $appId -s $tv | Out-Null
Write-Host "Pronto: NOS TV está a correr na TV." -ForegroundColor Green
Start-Sleep 2
