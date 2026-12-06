/*
 * Orquestrador da app: arranque, troca de ecrãs, menu e teclado.
 */
window.UI = {
  showScreen: function (id) {
    Array.prototype.forEach.call(document.querySelectorAll('.screen'), function (s) {
      s.classList.toggle('active', s.id === id);
    });
  },
  splashStatus: function (t) { var e = document.getElementById('splash-status'); if (e) e.textContent = t; },
  toast: function (msg) {
    var t = document.getElementById('toast');
    t.textContent = msg; t.classList.add('show');
    clearTimeout(t._timer); t._timer = setTimeout(function () { t.classList.remove('show'); }, 4000);
  },
  // Controlos do player (padrão das TVs, como na mysamsung): aparecem com qualquer tecla,
  // escondem-se após 4 s sem teclas enquanto está a tocar.
  showControls: function () {
    var ui = document.getElementById('player-ui');
    ui.className = '';
    clearTimeout(UI._hideTimer);
    UI._hideTimer = setTimeout(function () {
      if (window.Player.isPlaying()) ui.className = 'faded'; else UI.showControls();
    }, 4000);
  },
  // Ícones ao centro do leitor, como na app web (recuar 10 s | pausa/play | avançar 10 s).
  // "which" (rew/fwd/pp) é a tecla premida: fica destacada por momentos. Escondem-se após 3 s;
  // em pausa o ícone de play fica à vista até se retomar.
  playerCenter: function (which) {
    var box = document.getElementById('player-center');
    if (!box) return;
    var ic = window.NOSTV_MENU_ICONS || {};
    var playing = window.Player.isPlaying();
    var parts = {
      rew: ic['player-rewind-10-seconds'] || '<b>−10</b>',
      fwd: ic['player-forward-10-seconds'] || '<b>+10</b>',
      pp: playing ? (ic['player-pause'] || '<b>❚❚</b>') : (ic['player-play'] || '<b>▶</b>')
    };
    Array.prototype.forEach.call(box.querySelectorAll('span'), function (s) {
      var k = s.getAttribute('data-k');
      s.innerHTML = parts[k];
      s.className = k === 'pp' ? 'big' + (playing ? '' : ' play') : '';
      if (k === which) { void s.offsetWidth; s.className += ' hit'; }   // reinicia a animação
    });
    box.className = '';
    clearTimeout(UI._centerTimer);
    UI._centerTimer = setTimeout(function hide() {
      if (!window.Player.isPlaying() && document.getElementById('screen-player').classList.contains('active')) {
        // em pausa: deixa só o ícone de play ao centro
        box.className = 'paused';
        return;
      }
      box.className = 'hidden';
    }, 3000);
  },
  hidePlayerCenter: function () {
    clearTimeout(UI._centerTimer);
    var box = document.getElementById('player-center');
    if (box) box.className = 'hidden';
  },
  playerTime: function (ms, dur) {
    var bar = document.getElementById('player-progress-bar');
    if (bar && dur) bar.style.width = (100 * ms / dur) + '%';
    var tt = document.getElementById('player-time');
    function f(x) { x = Math.floor(x / 1000); return Math.floor(x / 60) + ':' + ('0' + (x % 60)).slice(-2); }
    if (tt) tt.textContent = f(ms) + (dur ? ' / ' + f(dur) : '');
  },
  // timeline do direto: barra = janela de 2 h; texto = hora de emissão e atraso para o direto
  playerTimeline: function (t) {
    var bar = document.getElementById('player-progress-bar');
    var span = t.end - t.start;
    if (bar && span > 0) bar.style.width = Math.max(0, Math.min(100, 100 * (t.pos - t.start) / span)) + '%';
    var tt = document.getElementById('player-time');
    if (!tt) return;
    function two(n) { return ('0' + n).slice(-2); }
    function dur(s) {
      s = Math.round(s);
      var h = Math.floor(s / 3600), m = Math.floor(s % 3600 / 60), x = s % 60;
      return (h ? h + ':' + two(m) : m) + ':' + two(x);
    }
    var clock = t.at ? two(t.at.getHours()) + ':' + two(t.at.getMinutes()) + ':' + two(t.at.getSeconds()) : '';
    var state = t.paused && !t.seeking ? '❚❚  ' : '';
    var where = t.live
      ? (t.atLive ? '<span class="live-badge">● DIRETO</span>'
                  : '<span class="behind">−' + dur(t.behind) + ' do direto</span>')
      : dur(t.pos) + ' / ' + dur(t.end);
    tt.innerHTML = state + (clock ? clock + '   ' : '') + where;
  }
};

window.App = (function () {
  var currentView = null;
  var lastFocused = null; // item focado antes de abrir o player
  // subpastas abertas dentro de uma secção (Explorar): guardam o conteúdo e o foco anteriores
  var viewStack = [];
  var playerFromMini = false; // ecrã inteiro aberto a partir do player pequeno de "Canais"

  function buildMenu() {
    var nav = document.getElementById('main-menu');
    nav.innerHTML = '';
    // logótipo NOS à esquerda, como na app web (img/logo.svg vem do Instalar.ps1; sem ele, texto)
    var logo = document.createElement('span');
    logo.className = 'menu-logo';
    var img = document.createElement('img');
    img.alt = 'NOS';
    img.onerror = function () { logo.textContent = 'NOS'; logo.className = 'menu-logo text'; };
    img.src = window.NOSTV_LOGO_URL || 'img/logo.svg';
    logo.appendChild(img);
    nav.appendChild(logo);
    window.CONFIG.menu.items.forEach(function (item) {
      var b = document.createElement('button');
      b.className = 'menu-item focusable';
      // ícone da app web (js/menuicons.js, gerado pelo Instalar.ps1) antes do nome
      var icon = (window.NOSTV_MENU_ICONS || {})[item.id];
      if (icon) {
        var ic = document.createElement('span');
        ic.className = 'menu-icon';
        ic.innerHTML = icon;
        b.appendChild(ic);
      }
      b.appendChild(document.createTextNode(item.label));
      b.setAttribute('data-menu-id', item.id);
      b.addEventListener('click', function () { openMenu(item); });
      nav.appendChild(b);
    });
    // à direita, como na app web: lupa (pesquisa) e o avatar do perfil em sessão (definições)
    var right = document.createElement('span');
    right.className = 'menu-right';
    var s = document.createElement('button');
    s.className = 'menu-round focusable';
    s.setAttribute('data-menu-id', 'search');
    s.innerHTML = (window.NOSTV_MENU_ICONS || {}).search || '<span class="menu-glyph">⌕</span>';
    s.addEventListener('click', function () { openMenu({ id: 'search', label: 'Pesquisa' }); });
    var a = document.createElement('button');
    a.className = 'menu-round menu-avatar focusable';
    a.id = 'menu-avatar';
    a.addEventListener('click', openProfile);
    right.appendChild(s);
    right.appendChild(a);
    nav.appendChild(right);
    drawAvatar();
  }

  // ---------- perfil em sessão (avatar no menu + painel "Definições") ----------
  var profile = null;
  function drawAvatar() {
    var a = document.getElementById('menu-avatar');
    if (!a) return;
    var img = profile && profile.Avatar && profile.Avatar.Image && profile.Avatar.Image.Url;
    var nick = (profile && profile.Nickname) || '';
    if (img) a.innerHTML = '<img src="' + Util.esc(Util.imgUrl(img)) + '" alt="">';
    else a.innerHTML = '<span class="menu-glyph">' + Util.esc((nick.charAt(0) || '•').toUpperCase()) + '</span>';
  }

  function openProfile() {
    var back = window.Nav.current();
    var el = document.createElement('div');
    el.className = 'modal open side-modal';
    var img = profile && profile.Avatar && profile.Avatar.Image && profile.Avatar.Image.Url;
    var nick = (profile && profile.Nickname) || 'Perfil';
    var ver = '';
    try { ver = tizen.application.getCurrentApplication().appInfo.version; } catch (x) {}
    el.innerHTML =
      '<div class="side-panel">' +
        '<h1>Definições</h1>' +
        '<div class="side-profile">' +
          (img ? '<img src="' + Util.esc(Util.imgUrl(img)) + '" alt="">' : '<span class="side-noimg">' + Util.esc(nick.charAt(0).toUpperCase()) + '</span>') +
          '<div class="side-nick">' + Util.esc(nick) + '</div>' +
        '</div>' +
        '<button class="side-row focusable" data-act="close"><small>Voltar</small>Fechar definições</button>' +
        '<button class="side-row focusable" data-act="logout"><small>Sessão NOS</small>Terminar sessão</button>' +
        '<div class="side-note"></div>' +
        '<div class="side-ver">NOS TV para Samsung' + (ver ? ' · ' + Util.esc(ver) : '') + '</div>' +
      '</div>';
    document.getElementById('screen-main').appendChild(el);
    function close() {
      if (el.parentNode) el.parentNode.removeChild(el);
      App._closeSide = null;
      if (back && document.body.contains(back)) window.Nav.setFocus(back); else window.Nav.refresh();
    }
    App._closeSide = close;
    var confirm = false;
    el.querySelector('[data-act=close]').addEventListener('click', close);    el.querySelector('[data-act=logout]').addEventListener('click', function () {
      // pede confirmação: depois disto a TV só volta a entrar com o Login.cmd + Instalar no PC
      if (!confirm) {
        confirm = true;
        el.querySelector('.side-note').textContent =
          'Carrega OK outra vez para confirmar. Para voltar a entrar é preciso correr o Login.cmd e o Instalar no PC.';
        return;
      }
      el.querySelector('.side-note').textContent = 'A terminar a sessão na NOS…';
      try { window.Player.stop(); } catch (x) {}
      // logout real: revoga os tokens e termina a sessão NOS ID antes de esquecer a sessão na TV
      window.Auth.logout().then(function (res) {
        close();
        showLogin(res && res.idTokenStillAccepted
          ? 'Sessão terminada na TV (a NOS ainda aceita a sessão antiga até expirar)'
          : 'Sessão terminada');
      }, function () { close(); showLogin('Sessão terminada'); });
    });
    window.Nav.setFocus(el.querySelector('[data-act=close]'));
  }

  function openMenu(item) {
    var area = document.getElementById('content-area');
    currentView = item.id;
    // marca a secção ativa no menu
    Array.prototype.forEach.call(document.querySelectorAll('.menu-item'), function (b) {
      if (b.getAttribute('data-menu-id') === item.id) b.classList.add('active');
      else b.classList.remove('active');
    });
    // sair de "Canais" pára o player pequeno
    if (item.id !== 'channels' && window.ViewChannels.isActive()) window.ViewChannels.leave();
    viewStack = []; // mudar de secção esquece as subpastas abertas
    area.scrollTop = 0;
    if (item.id !== 'guide' && window.ViewGuide.isActive()) window.ViewGuide.leave();
    if (item.id === 'channels') return window.ViewChannels.render(area);
    if (item.id === 'guide') return window.ViewGuide.render(area);
    if (item.id === 'browse') return window.ViewExplore.render(area, item);
    if (item.id === 'store') return window.ViewStore.render(area, item);
    if (item.id === 'search') return window.ViewSearch.render(area);
    return window.ViewHome.render(area, item);
  }

  function startMenuItem() {
    var id = window.CONFIG.menu.startItemId;
    var item = window.CONFIG.menu.items.filter(function (i) { return i.id === id; })[0]
             || window.CONFIG.menu.items[0];
    UI.showScreen('screen-main');
    buildMenu();
    window.Nav.refresh();
    openMenu(item);
  }

  function enterApp() {
    // Carrega contexto (perfis/conta) e arranca o menu inicial.
    UI.splashStatus('A carregar perfil…');
    window.Api.profiles().then(function (p) {
      // a API real devolve um array [{ ProfileId, ... }]; o mock usa { profiles:[{ id }] }
      var list = Array.isArray(p) ? p : (p && (p.profiles || p.items)) || [];
      var prof = list[0] || null;
      profile = prof;
      if (prof) window.Api.setContext({ profileId: prof.ProfileId || prof.id,
                                         accountId: window.Auth.accountId() || prof.accountId });
    }).catch(function (e) {
      console.warn('[app] perfis falhou:', e.message);
      UI.toast('Perfis indisponíveis: ' + e.message);
    }).then(startMenuItem, startMenuItem);
  }

  // sem sessão válida: o login faz-se uma vez no PC (Login.cmd) e vem com o Instalar.cmd
  function showLogin(reason) {
    UI.showScreen('screen-login');
    window.Nav.refresh('btn-login-start');
    document.getElementById('login-text').textContent =
      (reason || 'Sem sessão NOS') + '. No PC, corre o Login.cmd e depois o Instalar.cmd.';
    document.getElementById('btn-login-start').onclick = function () {
      // tentar outra vez (ex.: a rede ainda não estava pronta quando a app abriu)
      window.Auth.restore();
      tryLogin();
    };
  }

  function tryLogin() {
    if (!window.Auth.hasSession()) return showLogin('Sem sessão NOS');
    UI.splashStatus('A iniciar sessão…');
    window.Auth.ensureFresh().then(enterApp, function (e) {
      console.warn('[auth]', e.message);
      if (window.Auth.isFatal(e)) { window.Auth.logout(); showLogin('A sessão NOS expirou'); }
      else showLogin('Não consegui ligar à NOS (' + e.message + ')');
    });
  }

  function onKey(e) {
    var K = window.KEYS, code = e.keyCode;
    // a escrever num campo (pesquisa de canais): as teclas são do teclado da TV/PC;
    // Voltar, Concluído/Cancelar do teclado da TV, Enter ou ▼ fecham o teclado e voltam à navegação
    var ae = document.activeElement;
    if (ae && ae.tagName === 'INPUT') {
      if (code === K.BACK || code === 27 || code === 65376 || code === 65385 || code === K.ENTER || code === K.DOWN) {
        ae.blur();
        if (code === K.DOWN || code === K.ENTER) window.Nav.move('DOWN');
        e.preventDefault();
      }
      return;
    }
    if (code === 27) code = K.BACK; // Esc no PC = Voltar (a TV nunca envia 27)
    if (document.getElementById('screen-player').classList.contains('active')) {
      if (code === K.BACK || code === K.STOP || code === K.EXIT) {
        clearTimeout(UI._hideTimer);
        App.backToMain();
        if (playerFromMini) {
          // veio do player pequeno de "Canais": continua a tocar lá
          playerFromMini = false;
          window.ViewChannels.restoreMini();
        } else {
          // voltar ao menu primeiro; parar o player depois (o leitor pode demorar a largar)
          setTimeout(function () { window.Player.stop(); }, 0);
        }
      } else {
        if (code === K.ENTER || code === K.PLAYPAUSE || code === K.PLAY || code === K.PAUSE) {
          window.Player.togglePause();
          UI.playerCenter('pp');
        }
        if (code === K.INFO || code === 73 /* I no PC */) App.showPlayerLog();
        if (code === K.UP) window.Player.cycleQuality(+1);
        if (code === K.DOWN) window.Player.cycleQuality(-1);
        // recuar/avançar 10 s (como os botões do leitor da app web); tecla mantida acumula
        if (code === K.LEFT || code === K.REWIND) { window.Player.seekBy(-10); UI.playerCenter('rew'); }
        if (code === K.RIGHT || code === K.FF) { window.Player.seekBy(+10); UI.playerCenter('fwd'); }
        if (code === K.GREEN || code === 71 /* G no PC */) window.Player.goLive();
        UI.showControls();
      }
      e.preventDefault();
      return;
    }
    // painel de definições (avatar): Voltar fecha-o
    if (App._closeSide && code === K.BACK) { App._closeSide(); e.preventDefault(); return; }
    // janela de um filme do Videoclube: Voltar fecha-a (ou sai do PIN); números escrevem o PIN
    if (window.ViewStore.isModalOpen()) {
      if (code === K.BACK) { window.ViewStore.back(); e.preventDefault(); return; }
      if (code >= 48 && code <= 57) { window.ViewStore.digit(code - 48); e.preventDefault(); return; }
      if (code >= 96 && code <= 105) { window.ViewStore.digit(code - 96); e.preventDefault(); return; }
    }
    switch (code) {
      case K.LEFT:
        // Canais e Guia: ◄ na lista de canais (ou na pesquisa) volta ao menu de cima, na secção atual
        // (na Guia, nos dias/programas ◄ continua a mudar de coluna)
        var cur = window.Nav.current();
        if (cur && (cur.classList.contains('ch-row') || cur.id === 'ch-search' ||
                    cur.classList.contains('gd-ch') || cur.id === 'gd-search')) {
          var tab = document.querySelector('.menu-item.active') || document.querySelector('.menu-item');
          if (tab) { window.Nav.setFocus(tab); break; }
        }
        window.Nav.move('LEFT');
        // Início: ◄ no primeiro card de uma fila (sem mais nada à esquerda) volta ao menu de cima
        // (o mesmo no Videoclube, nos cartazes e separadores; nunca com a janela de um filme aberta)
        if ((currentView === 'home' || currentView === 'store') && !viewStack.length && window.Nav.current() === cur &&
            cur && (cur.classList.contains('card') || cur.classList.contains('subtab')) &&
            !window.ViewStore.isModalOpen()) {
          var homeTab = document.querySelector('.menu-item.active');
          if (homeTab) window.Nav.setFocus(homeTab);
        }
        break;
      case K.UP:    window.Nav.move('UP'); break;
      case K.RIGHT: window.Nav.move('RIGHT'); break;
      case K.DOWN:  window.Nav.move('DOWN'); break;
      case K.ENTER: window.Nav.activate(); break;
      case K.BACK:  // "Voltar" sai da subpasta; no topo fecha a app (como a mysamsung)
        if (viewStack.length) { App.popView(); break; }
        try { tizen.application.getCurrentApplication().exit(); } catch (x) {}
        break;
      default: break;
    }
  }

  return {
    // OK/clique num item com data-content-id abre o player com o título certo
    bindContentClicks: function (container, selector) {
      Array.prototype.forEach.call(container.querySelectorAll(selector), function (c) {
        c.addEventListener('click', function () {
          // canal / programa em direto -> toca o canal; outro conteúdo -> página de detalhe
          // pasta (ex. Gravações → Últimas) -> lista do que tem dentro
          var asset = c.getAttribute('data-asset-id');
          var content = c.getAttribute('data-content-id');
          var folder = c.getAttribute('data-folder');
          var title = c.getAttribute('data-title');
          if (folder) window.ViewExplore.openFolder({ Title: title, SubNodeItemsNavLink: folder,
                                                      NodeItemId: c.getAttribute('data-node-id') });
          else if (asset) App.openContent(asset, title);
          else if (content) window.ViewDetail.open(content, title, c.getAttribute('data-detail-link'));
          else UI.toast('Este conteúdo não pode ser aberto.');
        });
      });
    },

    // abre uma subvista na área de conteúdo; a anterior fica guardada (sem novo pedido à API ao voltar)
    pushView: function (renderFn) {
      var area = document.getElementById('content-area');
      var saved = document.createElement('div');
      while (area.firstChild) saved.appendChild(area.firstChild);
      viewStack.push({ nodes: saved, focus: window.Nav.current(), scroll: area.scrollTop });
      area.scrollTop = 0;
      renderFn(area);
    },
    popView: function () {
      var prev = viewStack.pop();
      if (!prev) return;
      var area = document.getElementById('content-area');
      area.innerHTML = '';
      while (prev.nodes.firstChild) area.appendChild(prev.nodes.firstChild);
      area.scrollTop = prev.scroll;
      if (prev.focus && document.body.contains(prev.focus)) window.Nav.setFocus(prev.focus);
      else window.Nav.refresh();
    },

    showError: function (container, e) {
      container.innerHTML = '<div class="error">Erro: ' + Util.esc(e.message) +
        (e.hint ? '<br><small>' + Util.esc(e.hint) + '</small>' : '') + '</div>';
    },

    // volta do player para o ecrã principal, com o foco no item que estava selecionado
    backToMain: function () {
      document.getElementById('player-debug').style.display = 'none';
      UI.hidePlayerCenter();
      UI.showScreen('screen-main');
      if (lastFocused && document.body.contains(lastFocused)) window.Nav.setFocus(lastFocused);
      else window.Nav.refresh();
    },

    // passa o canal que está no player pequeno para ecrã inteiro (sem recomeçar)
    fullscreenPlayer: function (title) {
      lastFocused = window.Nav.current();
      playerFromMini = true;
      window.Player.setViewport(null);
      UI.showScreen('screen-player');
      document.getElementById('player-title').textContent = title || '';
      document.getElementById('player-debug').style.display = 'none';
      window.Player.refreshUi();
      UI.showControls();
    },

    // assetId de um canal (ex. "EPGC419")
    openContent: function (assetId, title) {
      playerFromMini = false;
      lastFocused = window.Nav.current();
      UI.showScreen('screen-player');
      document.getElementById('player-title').textContent = title || '';
      document.getElementById('player-debug').textContent = '';
      UI.showControls();
      window.Player.playAsset(assetId).catch(function (e) {
        var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
        console.warn('[player] falhou: ' + msg + (e && e.data ? ' ' + JSON.stringify(e.data).substr(0, 200) : ''));
        UI.toast('Não foi possível tocar: ' + msg);
        App.showPlayerLog();
      });
    },

    // registo do player no ecrã (tecla Info, ou automaticamente em erro) — para diagnosticar na TV
    showPlayerLog: function () {
      var d = document.getElementById('player-debug');
      d.textContent = window.Player.log().slice(-12).join('\n');
      d.style.display = 'block';
    },

    boot: function () {
      document.addEventListener('keydown', onKey);
      if (window.registerTVKeys) window.registerTVKeys();
      UI.splashStatus('A obter configuração…');
      window.Bootstrap.load()
        .then(function () { return window.DeviceManager.init(); })
        .then(function () {
          window.Auth.restore();
          tryLogin();
        })
        .catch(function (e) {
          UI.splashStatus('Erro no arranque: ' + e.message);
        });
    }
  };
})();

window.addEventListener('load', function () { window.App.boot(); });
