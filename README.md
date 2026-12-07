# NOS TV para Samsung (Tizen)

**Os canais NOS na sua TV Samsung, sem box e sem cabo.**

Esta app leva a NOS TV diretamente para a Smart TV: basta a TV estar ligada à internet (Wi-Fi ou rede de casa)
para ver os canais em direto, voltar atrás na emissão e ver gravações e filmes do Videoclube. Não é preciso
instalar cabo de TV, nem box, nem antena: a emissão chega pela internet, como na app web [nostv.pt](https://nostv.pt).
Precisa apenas de uma assinatura NOS TV ativa.

Projeto pessoal, para uso com uma assinatura NOS própria. A app é uma web app Tizen (`.wgt`) instalada a partir
do PC, e usa a mesma API e o mesmo leitor da app web (Shaka Player + Widevine via Nagra).

### O que a app faz

- **Arranque direto na TV**: abre logo no último canal visto (ou no canal 1).
- **Leitor**: OK mostra o menu do leitor (linha do tempo, ver do início, qualidade, direto, Programação, Episódios).
  Episódios mostra a programação do canal como a Guia: abre no dia que se está a ver e carrega o dia
  anterior/seguinte só ao chegar perto da ponta (até 7 dias para trás e 6 para a frente); OK num programa
  antigo salta para ele (recuo de 2 h) ou abre a gravação. Ao sair do leitor o canal fica 1 min em pausa:
  voltar a ele nesse tempo retoma sem reabrir (sem nova sessão de vídeo).
  Sem o menu, ▲/▼ mudam de canal e ◀/▶ andam para trás ou para a frente na emissão; os números do comando
  mudam diretamente para esse canal.
- **Início**: as filas da página inicial da NOS ("Os meus canais", "Continuar a ver", …).
- **Explorar**: categorias, filas e géneros; `Voltar` sobe um nível.
- **Canais**: a lista dos canais da subscrição com um leitor pequeno; OK no canal a tocar abre-o em ecrã inteiro.
- **Guia**: a programação dos canais.
- **Videoclube**: filmes para alugar ou comprar (com o PIN de compras da NOS) e os alugueres ativos.
- **Pesquisa**: canais, programas e filmes.
- `Voltar` fecha janelas e regressa ao menu; no menu de topo pergunta antes de sair da app.

## Como funciona

- **Sessão**: o login faz-se **uma vez no PC** (`Login.cmd`) na página oficial da NOS (OAuth2 PKCE, NOS ID).
  Os tokens ficam em `.sessao/` (fora do git) e o `Instalar.ps1` põe-nos no pacote. A app nunca vê a password;
  renova a autorização sozinha com o id_token (válido ~1 ano). Quando expirar: `Login.cmd` + `Instalar.cmd`.
- **Dispositivo**: regista-se na NOS com o SDK DAS da Nagra (o mesmo da app web) e assina os pedidos de reprodução.
- **Reprodução**: `/v2/assets/<canal>/video/dash/path` → manifesto DASH, sessão SSM e licença Widevine (Nagra).
- O SDK DAS e o Shaka Player 4.3.16 são descarregados pelo `Instalar.ps1` na altura de empacotar (não estão no repo).

## Ficheiros

- `app/config.xml`: nome `NOS TV`, ID `NosTvTizn1.nostv`, perfil `tv-samsung`, privilégio `drmplay`, CSP com `blob:`
- `app/index.html`, `app/css/style.css`: ecrã 1920×1080
- `app/js/`: `auth.js` (sessão), `api.js` (API OTT), `das.js` (registo/assinatura), `player.js` (Shaka/AVPlay),
  `playermenu.js` (menu do leitor, mudança de canal), `navigation.js` (D-pad),
  `views/` (Início, Explorar, Canais, Guia, Videoclube, Pesquisa, detalhe), `app.js` (arranque, ecrãs, teclas)
- `app/js/remotelog.js` + `dev/logserver.py`: registo da TV enviado para o PC (porta 8793, `.sessao/tv.log`)
- `dev/`: versão para o browser do PC (`dev.html?real` usa a sessão real; sem `?real` usa dados simulados)
- ícone, logótipo e ícones do menu/leitor: são da NOS, por isso não estão no repositório — o `Instalar.ps1`
  descarrega-os da app web (ex.: `https://nostv.pt/icons/icon-512.png`) só para `build/`
- `tools/make-icon.ps1`: gera um ícone genérico (sem marca NOS), usado se o download do ícone falhar

## Instalar na TV a partir do PC

Testada em Samsung QE43Q60BA (2022, Tizen 6.5) e UE55NU7026 (2018, Tizen 4.0). O IP da TV predefinida está
no início do `Instalar.ps1` (`$TvIp`); para outra TV usa `Instalar.ps1 -TvIp <ip-da-tv>`.

### O que é preciso no PC

| | Para quê | Como obter |
|---|---|---|
| **Tizen Studio CLI** (`web-cli`) em `C:\tizen-studio` | `tizen.bat` (empacotar, assinar, instalar, abrir) e `sdb.exe` (ligar à TV) | `Instalar-SDK.cmd` (automático) |
| Certificado de autor + perfil de assinatura `mysamsung` | assinar o `.wgt` (a TV em modo programador aceita um certificado de autor Tizen) | `Instalar-SDK.cmd` (automático) |
| Windows PowerShell 5.1 ou 7 | correr os scripts | já vem com o Windows |
| Python 3 (opcional) | `dev/logserver.py` (registo da TV no PC) e `dev/serve.py` (versão do PC) | `winget install Python.Python.3.12` |

**Não é preciso** o IDE do Tizen Studio, nem as extensões da Samsung (TV Extension, Samsung Certificate):
só a linha de comandos. O instalador traz o seu próprio Java.

### Instalar o Tizen Studio automaticamente (PowerShell)

```powershell
cd <pasta do projeto>\nosapp
.\Instalar-SDK.cmd
```

O `tools\Instalar-SDK.ps1` faz o seguinte e salta os passos que já estiverem feitos:
1. descarrega o instalador oficial
   `https://download.tizen.org/sdk/Installer/tizen-studio_6.1/web-cli_Tizen_Studio_6.1_windows-64.exe` (~280 MB),
   confirma a assinatura digital e instala sem perguntas em `C:\tizen-studio` (`--accept-license C:\tizen-studio`);
2. cria o certificado de autor e o perfil de assinatura `mysamsung` (`tizen certificate` +
   `tizen security-profiles add`); a palavra-passe fica em `.sessao\signing-password` (fora do git).

Opções: `-Versao 6.1` (outra versão do Tizen Studio), `-Destino C:\tizen-studio`, `-Perfil mysamsung`.
Os mesmos passos à mão, se preferires:

```powershell
$exe = "$env:TEMP\web-cli_Tizen_Studio_6.1_windows-64.exe"
Invoke-WebRequest https://download.tizen.org/sdk/Installer/tizen-studio_6.1/web-cli_Tizen_Studio_6.1_windows-64.exe -OutFile $exe -UseBasicParsing
Start-Process $exe -ArgumentList '--accept-license','C:\tizen-studio' -Wait
C:\tizen-studio\tools\ide\bin\tizen.bat certificate -a mysamsung -p <palavra-passe> -c PT -n mysamsung -f mysamsung
C:\tizen-studio\tools\ide\bin\tizen.bat security-profiles add -n mysamsung -a C:\tizen-studio-data\keystore\author\mysamsung.p12 -p <palavra-passe>
```

> Se a TV já tem a app instalada com outro certificado (ex. o do `mysamsung` de outro PC), a instalação
> falha por assinatura diferente: desinstala a app na TV primeiro ou usa o mesmo `.p12`.
> Existe também o "Tizen SDK 10" (`tizen-sdk_10.0/web-cli_Tizen_SDK_10.0_windows-64.exe`), ainda não testado
> com esta app.

### Passos

1. **Modo programador na TV**: Apps → `1 2 3 4 5` → **Developer mode: On** → IP do PC → reiniciar a TV.
2. **SDK**: `Instalar-SDK.cmd` (uma vez por PC).
3. **Login** (uma vez): `Login.cmd`.
4. **Instalar**: `Instalar.cmd` (ou `Instalar.ps1 -TvIp <ip>` para outra TV). Empacota, instala e abre a app.
   `Instalar.ps1 -SoEmpacotar` só cria o `build\NOSTV.wgt`, sem precisar da TV.

### Registo da TV (desenvolvimento)

Os pacotes feitos pelo `Instalar.ps1` enviam o registo da app para o PC. Para o receber:

```powershell
python dev\logserver.py
```

As linhas ficam em `.sessao\tv.log`: erros, eventos do leitor e, a cada 5 min, uma linha `[mem]` com a memória
(JS e livre na TV), nós do DOM e imagens, buffer do vídeo e frames perdidos. A tecla **Info** do comando mostra
as últimas linhas do leitor no ecrã.
