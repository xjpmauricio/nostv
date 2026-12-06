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

TVs de teste: Samsung QE43Q60BA (2022, Tizen 6.5) em `192.168.1.172` (predefinida) e
UE55NU7026 (2018, Tizen 4.0) em `192.168.1.230`; PC em `192.168.1.246`.

1. **Modo programador na TV**: Apps → `1 2 3 4 5` → **Developer mode: On** → IP do PC → reiniciar a TV.
2. **Tizen Studio** (CLI + extensão TV) em `C:\tizen-studio`, e o perfil de assinatura `mysamsung`
   (criado pelo `Instalar.cmd` da app [mysamsung](https://github.com/xjpmauricio/mysamsung)).
3. **Login** (uma vez): `Login.cmd`.
4. **Instalar**: `Instalar.cmd` (ou `Instalar.ps1 -TvIp <ip>` para outra TV). Empacota, instala e abre a app.
