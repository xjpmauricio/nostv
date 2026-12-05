# Login NOS (uma vez, no PC) — obtém os tokens que a app da TV usa para entrar sozinha.
# Uso: duplo clique em "Login.cmd".
#
# Como funciona (o mesmo fluxo da app web nostv.pt, OAuth2 + PKCE):
#  1. vai buscar à app web pública (nostv.pt/main.dart.js) o client_id e o cabeçalho de autorização;
#  2. abre o browser na página oficial de login da NOS — és tu que escreves email e password lá
#     (o reCAPTCHA da NOS funciona normalmente; este script nunca vê a password);
#  3. a NOS devolve o "code" a este PC (http://localhost:8791/) e o script troca-o pelos tokens;
#  4. guarda a sessão em .sessao\nos-session.json (fora do git) — o Instalar.cmd põe-na na app da TV.

$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.Web   # HttpUtility (no Windows PowerShell 5.1 não vem carregado)
# qualquer erro inesperado: mostrar e esperar, em vez de fechar a janela
trap { Write-Host ""; Write-Host "Erro: $($_.Exception.Message)" -ForegroundColor Red; Read-Host "Carrega em Enter para fechar"; exit 1 }
$root     = $PSScriptRoot
$port     = 8791
$redirect = "http://localhost:$port/"
$authBase = 'https://api.clg.nos.pt/nosid/oauth2/v3'
$outDir   = Join-Path $root '.sessao'
$outFile  = Join-Path $outDir 'nos-session.json'

function Step($m) { Write-Host $m -ForegroundColor Cyan }
function Fail($m) { Write-Host ""; Write-Host $m -ForegroundColor Red; Read-Host "Carrega em Enter para fechar"; exit 1 }
function B64Url([byte[]]$b) { [Convert]::ToBase64String($b).TrimEnd('=').Replace('+','-').Replace('/','_') }
function FormBody($h) { ($h.GetEnumerator() | ForEach-Object { [uri]::EscapeDataString($_.Key) + '=' + [uri]::EscapeDataString([string]$_.Value) }) -join '&' }
function JwtClaims($jwt) {
    $p = $jwt.Split('.')[1].Replace('-','+').Replace('_','/'); while ($p.Length % 4) { $p += '=' }
    [Text.Encoding]::UTF8.GetString([Convert]::FromBase64String($p)) | ConvertFrom-Json
}
# POST de formulário que devolve sempre { status, json } (também em erro HTTP)
function PostForm($url, $fields, $headers) {
    try {
        $r = Invoke-WebRequest $url -Method Post -Body (FormBody $fields) -ContentType 'application/x-www-form-urlencoded' -Headers $headers -UseBasicParsing
        return @{ status = [int]$r.StatusCode; json = ($r.Content | ConvertFrom-Json) }
    } catch {
        $resp = $_.Exception.Response
        if (-not $resp) { throw }
        $body = (New-Object IO.StreamReader($resp.GetResponseStream())).ReadToEnd()
        $j = $null; try { $j = $body | ConvertFrom-Json } catch { }
        return @{ status = [int]$resp.StatusCode; json = $j; raw = $body }
    }
}
[Net.ServicePointManager]::SecurityProtocol = [Net.SecurityProtocolType]::Tls12

# 1) client_id + cabeçalho AuthZ da app web pública (lidos sempre de novo: se a NOS os mudar, continua a funcionar)
Step "A ler a configuração pública da app web NOS TV..."
$js = (Invoke-WebRequest 'https://nostv.pt/main.dart.js' -UseBasicParsing).Content
$uAt = $js.IndexOf('var u={'); if ($uAt -lt 0) { Fail "Não encontrei a configuração na app web (a NOS mudou o formato?)." }
$seg = $js.Substring($uAt, [Math]::Min(400000, $js.Length - $uAt))
$clientId  = [regex]::Match($seg, '[,{]n:"([^"]+)"').Groups[1].Value
$authzAuth = [regex]::Match($seg, '[,{]L:"(Basic [^"]+)"').Groups[1].Value
$apiKey    = [regex]::Match($seg, '[,{]s:"([^"]+)"').Groups[1].Value   # cabeçalho X-Apikey da API OTT
if (-not $clientId -or -not $authzAuth -or -not $apiKey) { Fail "Não consegui ler o client_id / cabeçalhos da app web." }

# 2) PKCE + state
$rng = [Security.Cryptography.RandomNumberGenerator]::Create()
$b = New-Object byte[] 32; $rng.GetBytes($b); $verifier = B64Url $b
$challenge = B64Url ([Security.Cryptography.SHA256]::Create().ComputeHash([Text.Encoding]::ASCII.GetBytes($verifier)))
$b = New-Object byte[] 16; $rng.GetBytes($b); $state = B64Url $b

$authUrl = "$authBase/authorize?" + (FormBody ([ordered]@{
    client_id = $clientId; redirect_uri = $redirect; response_type = 'code'; scope = 'openid'
    code_challenge_method = 'S256'; code_challenge = $challenge; state = $state }))

# 3) receber o code em http://localhost:8791/
$listener = New-Object Net.HttpListener
$listener.Prefixes.Add($redirect)
try { $listener.Start() } catch { Fail "Não consegui abrir $redirect (porta $port ocupada?)." }

Step "A abrir a página de login da NOS no browser..."
Write-Host "  Entra com o teu email e password NOS. Depois volta aqui." -ForegroundColor DarkGray
Start-Process $authUrl

$code = $null
$deadline = (Get-Date).AddMinutes(5)
while (-not $code) {
    $task = $listener.GetContextAsync()
    while (-not $task.Wait(500)) { if ((Get-Date) -gt $deadline) { $listener.Stop(); Fail "Passaram 5 minutos sem login. Volta a correr o Login.cmd." } }
    $ctx = $task.Result
    $q = [Web.HttpUtility]::ParseQueryString($ctx.Request.Url.Query)
    $ok = $q['code'] -and $q['state'] -eq $state
    $msg = if ($ok) { 'Login feito. Podes fechar esta janela e voltar ao PC.' }
           elseif ($q['error']) { 'A NOS devolveu um erro: ' + [Web.HttpUtility]::HtmlEncode($q['error'] + ' ' + $q['error_description']) }
           else { 'A aguardar o login...' }
    $html = [Text.Encoding]::UTF8.GetBytes("<!doctype html><meta charset=utf-8><title>NOS TV</title><body style='font:20px sans-serif;background:#0a0a0f;color:#fff;padding:60px'><h2 style='color:#8bc53f'>NOS TV</h2><p>$msg</p>")
    $ctx.Response.ContentType = 'text/html; charset=utf-8'
    $ctx.Response.OutputStream.Write($html, 0, $html.Length); $ctx.Response.Close()
    if ($q['error']) { $listener.Stop(); Fail "Login recusado pela NOS: $($q['error']) $($q['error_description'])" }
    if ($ok) { $code = $q['code'] }
}
$listener.Stop()

# 4) code -> tokens NOS ID (authN)
Step "A obter a sessão NOS ID..."
$r = PostForm "$authBase/token" @{ client_id = $clientId; code = $code; redirect_uri = $redirect; code_verifier = $verifier; grant_type = 'authorization_code' } @{}
if ($r.status -ne 200 -or -not $r.json.id_token) { Fail "Falhou a troca do code (HTTP $($r.status)): $($r.raw)" }
$authN = $r.json; $authN | Add-Member obtained_at ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -Force

# 5) id_token -> token de autorização NOS TV (authZ), como a app web
Step "A obter a autorização NOS TV..."
$r = PostForm "$authBase/token" @{ grant_type = 'urn:ietf:params:oauth:grant-type:jwt-bearer'; assertion = $authN.id_token; scope = 'openid' } @{ Authorization = $authzAuth }
if ($r.status -ne 200) { Fail "Falhou a autorização NOS TV (HTTP $($r.status)): $($r.raw)" }
$authZ = $r.json; $authZ | Add-Member obtained_at ([DateTimeOffset]::UtcNow.ToUnixTimeSeconds()) -Force

# 6) diagnóstico: quanto duram os tokens e se o refresh_token funciona (para a TV renovar sozinha)
$idExp = (JwtClaims $authN.id_token).exp
$refreshOk = $false
if ($authN.refresh_token) {
    $r = PostForm "$authBase/token" @{ client_id = $clientId; grant_type = 'refresh_token'; refresh_token = $authN.refresh_token } @{}
    if ($r.status -eq 200 -and $r.json.id_token) {
        $refreshOk = $true
        foreach ($p in $r.json.PSObject.Properties) { $authN | Add-Member $p.Name $p.Value -Force }
        $authN.obtained_at = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
        $idExp = (JwtClaims $authN.id_token).exp
    } else { Write-Host "  refresh_token recusado (HTTP $($r.status))" -ForegroundColor Yellow }
}

New-Item -ItemType Directory -Force $outDir | Out-Null
[ordered]@{
    saved_at = (Get-Date).ToString('s'); client_id = $clientId; authz_authorization = $authzAuth; api_key = $apiKey
    redirect_uri = $redirect; refresh_works = $refreshOk; authN = $authN; authZ = $authZ
} | ConvertTo-Json -Depth 6 | Set-Content $outFile -Encoding UTF8

function Dur($s) { if (-not $s) { return '?' }; $t = [TimeSpan]::FromSeconds([double]$s); if ($t.TotalDays -ge 1) { '{0:N1} dias' -f $t.TotalDays } elseif ($t.TotalHours -ge 1) { '{0:N1} h' -f $t.TotalHours } else { '{0:N0} min' -f $t.TotalMinutes } }
$now = [DateTimeOffset]::UtcNow.ToUnixTimeSeconds()
Write-Host ""
Write-Host "Sessão guardada em $outFile (não partilhar; está fora do git)." -ForegroundColor Green
Write-Host ("  NOS ID: access {0}, id_token {1}, refresh_token: {2}" -f (Dur $authN.expires_in), (Dur ($idExp - $now)), $(if ($refreshOk) { 'funciona' } elseif ($authN.refresh_token) { 'recebido mas recusado' } else { 'não recebido' }))
Write-Host ("  NOS TV (authZ): {0}" -f (Dur $authZ.expires_in))
if (-not $authN.refresh_token) { Write-Host "  (sem refresh_token: a TV renova a autorização com o id_token até ele expirar)" -ForegroundColor DarkGray }
Write-Host "Agora corre o Instalar.cmd para pôr a sessão na TV."
Read-Host "Carrega em Enter para fechar"
