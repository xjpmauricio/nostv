# NOS TV para Samsung (Tizen)

App para TVs Samsung (Tizen, web app `.wgt`) instalada a partir do PC, com os canais em direto da NOS TV.
Usa a mesma API e o mesmo leitor da app web [nostv.pt](https://nostv.pt) (Shaka Player + Widevine via Nagra).
Projeto pessoal, para uso com uma assinatura NOS própria.

- **Início**: as filas da página inicial da NOS ("Os meus canais", "Continuar a ver", …); os programas em direto tocam pelo canal.
- **Explorar**: categorias → filas e géneros → grelha de conteúdos; `Voltar` sobe um nível.
- **Canais**: grelha dos canais da subscrição, pela ordem da NOS; OK abre o direto.
- **Leitor**: abre na qualidade máxima (720p); ▲/▼ mudam a qualidade (720p, 396p, 288p, 144p, Automática),
  a escolha fica guardada; `Info` mostra o registo do leitor; `Voltar` regressa ao menu.
- Sem Guia (EPG) nem Videoclube. Filmes/séries a pedido ainda não tocam.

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
  `navigation.js` (D-pad), `views/` (Início, Explorar, Canais), `app.js` (arranque, ecrãs, teclas)
- `app/js/remotelog.js` + `dev/logserver.py`: registo da TV enviado para o PC (porta 8793, `.sessao/tv.log`)
- `dev/`: versão para o browser do PC (`dev.html?real` usa a sessão real; sem `?real` usa dados simulados)
- ícone, logótipo e ícones do menu/leitor: são da NOS, por isso não estão no repositório — o `Instalar.ps1`
  descarrega-os da app web (ex.: `https://nostv.pt/icons/icon-512.png`) só para `build/`
- `tools/make-icon.ps1`: gera um ícone genérico (sem marca NOS), usado se o download do ícone falhar

## Instalar na TV a partir do PC

TVs de teste: Samsung QE43Q60BA (2022, Tizen 6.5) em `192.168.1.172` (predefinida) e
UE55NU7026 (2018, Tizen 4.0) em `192.168.1.230`; PC em `192.168.1.246`.

1. **Modo programador na TV**: Apps → `1 2 3 4 5` → **Developer mode: On** → IP do PC → reiniciar a TV.
2. **Tizen Studio** (CLI + extensão TV) em `C:\tizen-studio`, e o perfil de assinatura `mysamsung`
   (criado pelo `Instalar.cmd` da app [mysamsung](https://github.com/xjpmauricio/mysamsung)).
3. **Login** (uma vez): `Login.cmd`.
4. **Instalar**: `Instalar.cmd` (ou `Instalar.ps1 -TvIp <ip>` para outra TV). Empacota, instala e abre a app.
