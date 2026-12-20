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
  // timeline (o menu do player desenha o programa em emissão)
  playerTimeline: function (t) { window.PlayerMenu.timeline(t); }
};

window.App = (function () {
  var currentView = null;
  var lastFocused = null; // item focado antes de abrir o player
  // subpastas abertas dentro de uma secção (Explorar): guardam o conteúdo e o foco anteriores
  var viewStack = [];
  var playerFromMini = false; // ecrã inteiro aberto a partir do player pequeno de "Canais"

  // ícone de TV com o ponto vermelho de "em emissão"
  var IC_TV = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">' +
    '<rect x="2.5" y="5" width="19" height="13" rx="2"/><path d="M8 21h8M12 18v3"/>' +
    '<circle class="live-dot" cx="12" cy="11.5" r="2.6" fill="#ff4d5e" stroke="none"/></svg>';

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
    // relógio (data e hora da TV), discreto, à esquerda dos botões
    var clock = document.createElement('span');
    clock.className = 'menu-clock';
    clock.id = 'menu-clock';
    right.appendChild(clock);
    // à esquerda da pesquisa: voltar à emissão do último canal visto (player em ecrã inteiro)
    var live = document.createElement('button');
    live.className = 'menu-round menu-live focusable';
    live.setAttribute('data-menu-id', 'live');
    live.innerHTML = IC_TV;
    live.addEventListener('click', function () { startLastChannel(true); });
    right.appendChild(live);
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
    startClock();   // depois de o menu estar na página (o relógio procura o elemento pelo id)
    drawAvatar();
  }

  // ---------- relógio (hora da TV): menu de topo ("Sáb, 20 dez · 20:15") e menu do player (hora + data) ----------
  var DIAS = ['Domingo', 'Segunda-feira', 'Terça-feira', 'Quarta-feira', 'Quinta-feira', 'Sexta-feira', 'Sábado'];
  var DIAS_CURTOS = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  var MESES = ['janeiro', 'fevereiro', 'março', 'abril', 'maio', 'junho', 'julho', 'agosto', 'setembro',
               'outubro', 'novembro', 'dezembro'];
  var clockTimer = null, clockShown = '';
  function drawClock() {
    var d = new Date();
    var hm = ('0' + d.getHours()).slice(-2) + ':' + ('0' + d.getMinutes()).slice(-2);
    var key = d.toDateString() + hm;
    if (key === clockShown) return;   // só redesenha quando muda o minuto
    clockShown = key;
    var top = document.getElementById('menu-clock');
    if (top) top.textContent = DIAS_CURTOS[d.getDay()] + ', ' + d.getDate() + ' ' + MESES[d.getMonth()].substr(0, 3) + ' · ' + hm;
    var pm = document.getElementById('pm-clock');
    if (pm) pm.innerHTML = '<b>' + hm + '</b><small>' + DIAS[d.getDay()] + ', ' + d.getDate() + ' de ' + MESES[d.getMonth()] + '</small>';
  }
  function startClock() {
    clockShown = '';
    drawClock();
    // de 5 em 5 s: muda no minuto certo (poucos segundos de atraso) e acerta logo depois de a TV suspender
    if (!clockTimer) clockTimer = setInterval(drawClock, 5000);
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

  // ---------- confirmação de saída: Voltar no topo do menu pergunta antes de fechar a app ----------
  // o foco começa em "Sim" (Voltar + OK sai); Voltar outra vez ou "Não" ficam na app
  // sai do player para o menu
  function leavePlayer() {
    App.backToMain();
    if (playerFromMini) {
      // veio do player pequeno de "Canais": continua a tocar lá
      playerFromMini = false;
      window.ViewChannels.restoreMini();
    } else {
      // voltar ao menu primeiro; parar o player depois (o leitor pode demorar a largar)
      // pára mas não fecha logo: voltar ao mesmo canal no minuto seguinte retoma sem reabrir
      setTimeout(function () { window.Player.park(); }, 0);
    }
  }

  // ---------- "Sair da gravação?": Voltar num conteúdo que não é direto (gravação, programa já
  // emitido aberto pela Programação/Episódios, filme) pergunta antes de sair. "Sim" tem o foco;
  // Voltar fecha a janela e o vídeo continua. playerConfirm = função que fecha a janela aberta.
  var playerConfirm = null;
  function askLeaveRecording() {
    var el = document.createElement('div');
    el.className = 'modal open exit-modal';
    el.innerHTML =
      '<div class="exit-panel">' +
        '<h1>Sair da gravação?</h1>' +
        '<div class="exit-btns">' +
          '<button class="btn focusable" data-act="yes">Sim</button>' +
          '<button class="btn focusable" data-act="no">Não</button>' +
        '</div>' +
      '</div>';
    document.getElementById('screen-player').appendChild(el);
    function close() {
      if (el.parentNode) el.parentNode.removeChild(el);
      playerConfirm = null;
    }
    playerConfirm = close;
    el.querySelector('[data-act="no"]').addEventListener('click', close);
    el.querySelector('[data-act="yes"]').addEventListener('click', function () {
      close();
      console.log('[player] saída da gravação confirmada');
      leavePlayer();
    });
    window.Nav.setFocus(el.querySelector('[data-act="yes"]'));
  }

  function confirmExit() {
    if (App._closeSide) return;
    var back = window.Nav.current();
    var inChannels = currentView === 'channels' && window.ViewChannels.isActive();
    var el = document.createElement('div');
    el.className = 'modal open exit-modal';
    el.innerHTML =
      '<div class="exit-panel">' +
        '<h1>' + (inChannels ? 'Voltar à emissão em direto?' : 'Sair da NOS TV?') + '</h1>' +
        '<div class="exit-btns">' +
          '<button class="btn focusable" data-act="exit">Sim</button>' +
          '<button class="btn focusable" data-act="cancel">Não</button>' +
        '</div>' +
      '</div>';
    document.getElementById('screen-main').appendChild(el);
    function close() {
      if (el.parentNode) el.parentNode.removeChild(el);
      App._closeSide = null;
      if (back && document.body.contains(back)) window.Nav.setFocus(back); else window.Nav.refresh();
    }
    App._closeSide = close;
    el.querySelector('[data-act="cancel"]').addEventListener('click', close);
    el.querySelector('[data-act="exit"]').addEventListener('click', function () {
      // em "Canais" o "Sim" não fecha a app: volta à emissão em direto do canal da página, em ecrã inteiro
      if (inChannels) {
        close();
        console.log('[app] Canais: Sim -> direto em ecrã inteiro');
        // ecrã inteiro e sempre no ponto do direto (mesmo que se tivesse recuado no leitor pequeno)
        if (window.ViewChannels.fullscreenPlaying()) window.Player.goLive();
        else startLastChannel(true);
        return;
      }
      console.log('[app] saída confirmada');
      try { window.Player.stop(); } catch (x) {}   // fecha a sessão Nagra antes de sair
      // espera (até 1,5 s) que o ponto de visualização chegue à NOS antes de fechar a app
      var done = false;
      function quit() {
        if (done) return; done = true;
        try { tizen.application.getCurrentApplication().exit(); } catch (x) { close(); }
      }
      window.Player.bookmarkSaved().then(quit, quit);
      setTimeout(quit, 1500);
    });
    window.Nav.setFocus(el.querySelector('[data-act="exit"]'));
  }

  // ---------- PIN do perfil (o mesmo da app web: protege conteúdos e alugueres) ----------
  //   POST /profiles/<id>/validatePin {Code}            -> confirma o PIN atual
  //   PUT  /profiles/<id>/changePin   {Code?, NewCode}  -> define (sem Code) ou muda o PIN
  //   PUT  /profiles/<id>/changePin   {Code}            -> desliga o PIN (a app web só manda
  //        NewCode se não estiver vazio; confirmamos depois relendo o perfil)
  // A NOS nunca devolve o PIN: só se valida ou muda. O PIN nunca vai para o registo.
  var PIN_LEN = 4;
  function pinState() { return profile && profile.IsPinProtected ? 'ativo' : 'desligado'; }

  // relê o perfil na API para saber se o PIN ficou mesmo ativo/desligado
  function reloadProfile() {
    return window.Api.profiles().then(function (p) {
      var list = Array.isArray(p) ? p : (p && (p.profiles || p.items)) || [];
      var pid = profile && profile.ProfileId;
      for (var i = 0; i < list.length; i++) if (list[i].ProfileId === pid) { profile = list[i]; break; }
      return profile;
    });
  }

  // ---------- Ajuda (?) : os vários PINs da NOS e os valores de origem ----------
  // Fecha como as outras janelas da app: botão "Fechar" ou Voltar. Enquanto está aberta,
  // os números do comando não escrevem no PIN que estiver por baixo.
  var PIN_HELP = [
    { t: 'PIN do perfil', v: 'Sem valor de origem',
      d: 'Impede que outras pessoas entrem neste perfil e vejam o que é teu (continuar a ver, recomendações, favoritos). ' +
         'É opcional e és tu que o escolhes. Defines, mudas ou desligas aqui, nas definições, ou em login.nos.pt.' },
    { t: 'PIN de compra', v: 'Valor de origem: 5555',
      d: 'Pedido para alugar ou comprar filmes e séries no Videoclube. Muda-se na Área de Cliente NOS (login.nos.pt).' },
    { t: 'PIN de controlo parental', v: 'Valor de origem: 0000',
      d: 'Bloqueia conteúdos por classificação etária. Muda-se em login.nos.pt, em "PIN Controlo Parental".' }
  ];
  function pinHelp() {
    var back = window.Nav.current();
    var prevClose = App._closeSide, prevKey = App._pinKey;
    var el = document.createElement('div');
    el.className = 'modal open help-modal';
    var html = '<div class="help-panel"><h1>PINs da NOS</h1>';
    PIN_HELP.forEach(function (p) {
      html += '<div class="help-item"><h2>' + Util.esc(p.t) + '<span>' + Util.esc(p.v) + '</span></h2>' +
              '<p>' + Util.esc(p.d) + '</p></div>';
    });
    html += '<div class="help-note">Se mudaste algum destes PINs, vale o teu e não o de origem.</div>' +
            '<button class="btn focusable" data-act="close">Fechar</button></div>';
    el.innerHTML = html;
    document.getElementById('screen-main').appendChild(el);
    function close() {
      if (el.parentNode) el.parentNode.removeChild(el);
      App._closeSide = prevClose; App._pinKey = prevKey;
      if (back && document.body.contains(back)) window.Nav.setFocus(back); else window.Nav.refresh();
    }
    App._closeSide = close; App._pinKey = null;
    el.querySelector('[data-act=close]').addEventListener('click', close);
    window.Nav.setFocus(el.querySelector('[data-act=close]'));
  }
  function helpBtn() { return '<button class="help-btn focusable" data-act="help" aria-label="Ajuda sobre os PINs">?</button>'; }

  // mode: 'set' (definir/mudar) ou 'off' (desligar)
  function profilePin(panel, done, mode) {
    var pid = profile && profile.ProfileId;
    if (!pid) { UI.toast('Perfil desconhecido: não é possível mudar o PIN.'); return; }
    var has = !!profile.IsPinProtected;
    var off = mode === 'off' && has;
    var st = { step: has ? 'cur' : 'new', code: '', cur: null, fresh: null, busy: false };
    var ASK = { cur: off ? 'Introduz o PIN atual para o desligar' : 'Introduz o PIN atual',
                'new': 'Escolhe o novo PIN (' + PIN_LEN + ' dígitos)', rep: 'Repete o novo PIN' };
    var keys = '';
    for (var i = 1; i <= 9; i++) keys += '<button class="pin-key focusable" data-n="' + i + '">' + i + '</button>';
    keys += '<button class="pin-key focusable" data-n="0">0</button><button class="pin-key wide focusable" data-n="del">⌫</button>';
    panel.innerHTML =
      '<div class="pin-box side-pin">' +
        '<h2>' + (off ? 'Desligar PIN do perfil' : has ? 'Mudar PIN do perfil' : 'Definir PIN do perfil') + helpBtn() + '</h2>' +
        '<div class="pin-what">Impede que outros entrem neste perfil</div>' +
        '<div class="pin-ask"></div>' +
        '<div class="pin-dots">' + new Array(PIN_LEN + 1).join('<i></i>') + '</div>' +
        '<div class="pin-msg"></div>' +
        '<div class="pin-keys">' + keys + '</div>' +
        '<button class="btn focusable pin-cancel">Cancelar</button>' +
      '</div>';
    function draw() {
      panel.querySelector('.pin-ask').textContent = ASK[st.step];
      Array.prototype.forEach.call(panel.querySelectorAll('.pin-dots i'), function (d, i) {
        d.className = i < st.code.length ? 'on' : '';
      });
    }
    function msg(t, ok) { var m = panel.querySelector('.pin-msg'); m.textContent = t || ''; m.className = 'pin-msg' + (ok ? ' ok' : ''); }
    function finish() { App._pinKey = null; done(); }
    function key(n) {
      if (st.busy) return;
      if (n === 'del') st.code = st.code.slice(0, -1);
      else if (st.code.length < PIN_LEN) st.code += n;
      msg(''); draw();
      if (st.code.length === PIN_LEN) next();
    }
    function next() {
      var code = st.code; st.code = '';
      if (st.step === 'cur') {
        st.busy = true; msg('A confirmar…', true);
        window.Api.raw('/profiles/' + encodeURIComponent(pid) + '/validatePin', { method: 'POST', body: { Code: code } }).then(function (ok) {
          st.busy = false;
          if (ok === false) { draw(); msg('PIN incorreto. Tenta outra vez.'); return; }
          st.cur = code;
          if (off) { disable(); return; }
          st.step = 'new'; draw(); msg('');
        }, function (e) {
          st.busy = false; draw();
          msg(e.status && e.status < 500 ? 'PIN incorreto. Tenta outra vez.' : 'Erro: ' + e.message);
        });
      } else if (st.step === 'new') {
        st.fresh = code; st.step = 'rep'; draw();
      } else {
        if (code !== st.fresh) { st.fresh = null; st.step = 'new'; draw(); msg('Os PIN não coincidem. Escolhe outra vez.'); return; }
        st.busy = true; msg('A guardar…', true);
        var body = { NewCode: code };
        if (st.cur) body.Code = st.cur;
        window.Api.raw('/profiles/' + encodeURIComponent(pid) + '/changePin', { method: 'PUT', body: body }).then(function () {
          console.log('[perfil] PIN ' + (has ? 'mudado' : 'definido'));
          profile.IsPinProtected = true;
          UI.toast(has ? 'PIN do perfil mudado.' : 'PIN do perfil definido.');
          finish();
        }, function (e) {
          console.warn('[perfil] PIN não guardado: ' + e.message);
          st.busy = false; st.fresh = null; st.step = 'new'; draw();
          var info = e.info && (e.info.Message || e.info.Title);
          msg('Não foi possível guardar o PIN' + (info ? ': ' + info : '') + '.');
        });
      }
    }
    // desligar: changePin só com o PIN atual (sem NewCode), depois confirma no perfil
    function disable() {
      st.busy = true; msg('A desligar…', true);
      window.Api.raw('/profiles/' + encodeURIComponent(pid) + '/changePin', { method: 'PUT', body: { Code: st.cur } })
        .then(reloadProfile)
        .then(function (p) {
          if (p && p.IsPinProtected) {
            console.warn('[perfil] PIN continua ativo após pedido para desligar');
            st.busy = false; st.cur = null; draw();
            msg('A NOS não aceitou desligar o PIN.');
            return;
          }
          console.log('[perfil] PIN desligado');
          if (p) p.IsPinProtected = false;
          UI.toast('PIN do perfil desligado.');
          finish();
        }, function (e) {
          console.warn('[perfil] PIN não desligado: ' + e.message);
          st.busy = false; st.cur = null; draw();
          var info = e.info && (e.info.Message || e.info.Title);
          msg('Não foi possível desligar o PIN' + (info ? ': ' + info : '') + '.');
        });
    }
    Array.prototype.forEach.call(panel.querySelectorAll('.pin-key'), function (k) {
      k.addEventListener('click', function () { key(k.getAttribute('data-n')); });
    });
    panel.querySelector('.pin-cancel').addEventListener('click', finish);
    panel.querySelector('[data-act=help]').addEventListener('click', pinHelp);
    App._pinKey = key;            // números do comando
    App._closeSide = finish;      // Voltar: sai do PIN e volta às definições
    draw();
    window.Nav.setFocus(panel.querySelector('.pin-key'));
  }

  // ---- Registo de erros (Definições): o que ficou guardado na TV pelo ErrorLog ----
  function errCount() {
    var n = window.ErrorLog ? ErrorLog.entries().filter(function (l) { return l.indexOf('----') < 0; }).length : 0;
    return n ? n + (n === 1 ? ' entrada' : ' entradas') : 'sem erros';
  }
  // ocupa o painel das definições; Voltar regressa às definições (done)
  function errLogView(panel, done) {
    var lines = window.ErrorLog ? ErrorLog.entries().reverse() : [];   // mais recentes primeiro
    var sure = false;
    function draw() {
      panel.innerHTML =
        '<h1>Registo de erros</h1>' +
        '<div class="log-btns">' +
          '<button class="side-row focusable" data-act="back"><small>Voltar</small>Definições</button>' +
          (lines.length ? '<button class="side-row focusable" data-act="clear"><small>' +
            (sure ? 'Carrega OK outra vez' : lines.length + ' linhas · máx. 200') + '</small>' +
            (sure ? 'Confirmar limpeza' : 'Limpar registo') + '</button>' : '') +
        '</div>' +
        (lines.length
          ? '<div class="log-list">' + lines.map(function (l) {
              var m = /^(\S+ \S+) (.*)$/.exec(l) || [0, '', l];
              var cls = / ERRO/.test(l) ? ' err' : / AVISO/.test(l) ? ' warn' : l.indexOf('----') >= 0 ? ' boot' : '';
              return '<div class="log-line focusable' + cls + '"><time>' + Util.esc(m[1]) + '</time>' + Util.esc(m[2]) + '</div>';
            }).join('') + '</div>'
          : '<div class="side-note">Sem erros registados. Os avisos e erros da app ficam aqui guardados (os mais antigos vão sendo apagados).</div>');
      panel.querySelector('[data-act=back]').addEventListener('click', done);
      var c = panel.querySelector('[data-act=clear]');
      if (c) c.addEventListener('click', function () {
        if (!sure) { sure = true; draw(); window.Nav.setFocus(panel.querySelector('[data-act=clear]')); return; }
        ErrorLog.clear(); lines = []; sure = false; draw();
        window.Nav.setFocus(panel.querySelector('[data-act=back]'));
      });
    }
    draw();
    App._closeSide = done;
    window.Nav.setFocus(panel.querySelector('.log-line') || panel.querySelector('[data-act=back]'));
  }

  function openProfile(backEl) {
    var back = backEl && backEl.nodeType ? backEl : window.Nav.current();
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
        '<div class="side-pinline">' +
          '<button class="side-row focusable" data-act="pin"><small>PIN do perfil · ' + pinState() + '</small>' +
            (profile && profile.IsPinProtected ? 'Mudar PIN' : 'Definir PIN') + '</button>' + helpBtn() +
        '</div>' +
        (profile && profile.IsPinProtected
          ? '<button class="side-row focusable" data-act="pinoff"><small>PIN do perfil</small>Desligar PIN</button>' : '') +
        '<button class="side-row focusable" data-act="errlog"><small>Diagnóstico · ' + errCount() + '</small>Registo de erros</button>' +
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
    // o fluxo do PIN ocupa o painel; Voltar ou Cancelar regressam às definições (já atualizadas)
    function pinFlow(mode) {
      profilePin(el.querySelector('.side-panel'), function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        App._closeSide = null;
        openProfile(back);
      }, mode);
    }
    el.querySelector('[data-act=pin]').addEventListener('click', function () { pinFlow('set'); });
    var offBtn = el.querySelector('[data-act=pinoff]');
    if (offBtn) offBtn.addEventListener('click', function () { pinFlow('off'); });
    el.querySelector('[data-act=help]').addEventListener('click', pinHelp);
    el.querySelector('[data-act=errlog]').addEventListener('click', function () {
      errLogView(el.querySelector('.side-panel'), function () {
        if (el.parentNode) el.parentNode.removeChild(el);
        App._closeSide = null;
        openProfile(back);
      });
    });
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
    // o arranque vai direto para o player (ecrã preto com o indicador): o menu prepara-se por baixo,
    // sem aparecer; "Canais" tem o seu próprio player pequeno, por isso aí mostra-se logo o menu
    var boot = item.id !== 'channels';
    if (boot) bootCover(true);
    else UI.showScreen('screen-main');
    buildMenu();
    window.Nav.refresh();
    openMenu(item);
    startLastChannel(false, boot);
  }

  function bootCover(on) {
    if (on) UI.showScreen('screen-player');
    ['player-cover', 'player-loading'].forEach(function (id) {
      var el = document.getElementById(id);
      if (el) el.className = on ? '' : 'hidden';
    });
  }
  // o arranque não chegou ao player: mostra o menu que já está carregado
  function bootFailed() {
    bootCover(false);
    UI.showScreen('screen-main');
    window.Nav.refresh();
  }

  // ao arrancar a app: player em ecrã inteiro com o último canal visto (ou o canal 1);
  // Voltar sai para o menu, que já está carregado por baixo
  // fromMenu: carregado no ícone do menu de topo (abre sempre, mesmo em "Canais")
  function startLastChannel(fromMenu, boot) {
    // em "Canais" com o player pequeno a tocar: passa esse canal para ecrã inteiro (sem recomeçar)
    if (fromMenu && window.ViewChannels.isActive() && window.ViewChannels.fullscreenPlaying()) return;
    window.Api.channels().then(function (data) {
      var list = (Array.isArray(data) ? data : (data.channels || data.items || [])).filter(function (c) {
        var ps = c.PersonalSettings;
        return !ps || (ps.IsSubscribed !== false && ps.IsPlaybackEnabled !== false);
      }).sort(function (a, b) { return (a.Position || a.number || 0) - (b.Position || b.number || 0); });
      var last = null; try { last = localStorage.getItem('nostv.lastChannel'); } catch (e) {}
      var ch = list.filter(function (c) { return last && String(c.ServiceId || c.id) === last; })[0] ||
               list.filter(function (c) { return (c.Position || c.number) === 1; })[0] || list[0];
      var asset = ch && (ch.AssetId || ch.id);
      if (!asset) { if (boot) bootFailed(); return; }
      console.log('[app] arranque: canal ' + ch.Position + ' ' + ch.Name + (last ? '' : ' (sem último canal)'));
      // no arranque, "Canais" tem o seu próprio player pequeno: não sobrepor
      if (!fromMenu && window.ViewChannels.isActive()) return;
      if (fromMenu && window.ViewChannels.isActive()) window.ViewChannels.leave();
      App.openContent(asset, ch.Name || ch.name);
    }, function (e) {
      console.warn('[app] arranque sem canal: ' + e.message);
      if (boot) bootFailed();
    });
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

  // ◄ ▶ com o foco no menu de topo: passa ao item anterior/seguinte do próprio menu (pela ordem
  // em que aparecem). Nas pontas não faz nada. Devolve false se o foco não está no menu.
  function menuStep(dir) {
    var cur = window.Nav.current();
    var menu = document.getElementById('main-menu');
    if (!cur || !menu || !menu.contains(cur)) return false;
    var items = Array.prototype.filter.call(menu.querySelectorAll('.focusable'),
      function (el) { return el.offsetParent !== null; });
    var i = items.indexOf(cur);
    if (i >= 0 && items[i + dir]) window.Nav.setFocus(items[i + dir]);
    return true;
  }

  // nome curto do elemento com foco (para o registo)
  function focusName(el) {
    if (!el) return 'nenhum';
    return el.getAttribute('data-menu-id') || el.id ||
           ((el.className || '').toString().split(' ')[0] + ':' + (el.textContent || '').trim().slice(0, 20));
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
      // o menu do player trata das teclas (OK abre o menu, setas navegam, números mudam de canal);
      // Voltar só sai do player com o menu fechado
      // janela "Sair da gravação?" aberta: ◀▶ escolhem, OK confirma, Voltar fecha e continua a ver
      if (playerConfirm) {
        if (code === K.LEFT) window.Nav.move('LEFT');
        else if (code === K.RIGHT) window.Nav.move('RIGHT');
        else if (code === K.ENTER) window.Nav.activate();
        else if (code === K.BACK) playerConfirm();
        e.preventDefault();
        return;
      }
      if (window.PlayerMenu.onKey(code)) { e.preventDefault(); return; }
      if (code === K.BACK || code === K.STOP || code === K.EXIT) {
        // gravação / programa já emitido (não é direto): pergunta antes de sair, para não perder o ponto
        if (window.Player.isRecording() && !playerFromMini) {
          askLeaveRecording();
          e.preventDefault();
          return;
        }
        leavePlayer();
      }
      e.preventDefault();
      return;
    }
    // painel de definições (avatar): Voltar fecha-o
    if (App._closeSide && code === K.BACK) { App._closeSide(); e.preventDefault(); return; }
    // PIN do perfil (nas definições): os números do comando escrevem o PIN
    if (App._pinKey && code >= 48 && code <= 57) { App._pinKey(String(code - 48)); e.preventDefault(); return; }
    if (App._pinKey && code >= 96 && code <= 105) { App._pinKey(String(code - 96)); e.preventDefault(); return; }
    // janela de um filme do Videoclube: Voltar fecha-a (ou sai do PIN); números escrevem o PIN
    if (window.ViewStore.isModalOpen()) {
      if (code === K.BACK) { window.ViewStore.back(); e.preventDefault(); return; }
      if (code >= 48 && code <= 57) { window.ViewStore.digit(code - 48); e.preventDefault(); return; }
      if (code >= 96 && code <= 105) { window.ViewStore.digit(code - 96); e.preventDefault(); return; }
    }
    // Canais: os números do comando escolhem o canal pelo número (OK confirma já)
    if (currentView === 'channels' && window.ViewChannels.isActive() && !document.querySelector('.screen.active .modal.open')) {
      var dg = code >= 48 && code <= 57 ? code - 48 : code >= 96 && code <= 105 ? code - 96 : -1;
      if (dg >= 0) { window.ViewChannels.digit(dg); e.preventDefault(); return; }
      if (code === K.ENTER && window.ViewChannels.typingNumber()) { window.ViewChannels.confirmNumber(); e.preventDefault(); return; }
    }
    // qualquer outra janela de diálogo aberta: Voltar fecha-a primeiro (só depois volta ao menu / pergunta se sai)
    var stray = code === K.BACK && document.querySelector('.screen.active .modal.open');
    if (stray) {
      stray.parentNode.removeChild(stray);
      window.Nav.refresh();
      e.preventDefault();
      return;
    }
    switch (code) {
      case K.LEFT:
        // Canais e Guia: ◄ na lista de canais (ou na pesquisa) volta ao menu de cima, na secção atual
        // (na Guia, nos dias/programas ◄ continua a mudar de coluna)
        if (menuStep(-1)) break;   // no menu de topo ◄ vai para o item anterior do menu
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
            !window.ViewStore.isModalOpen() && !window.ViewDetail.isOpen()) {
          var homeTab = document.querySelector('.menu-item.active');
          if (homeTab) window.Nav.setFocus(homeTab);
        }
        break;
      case K.UP:    window.Nav.move('UP'); break;
      case K.RIGHT:
        // no menu de topo ▶ vai sempre para o item seguinte do menu (nunca salta para a página,
        // ex.: em Canais a lista à direita "roubava" o foco ao passar por Videoclube)
        if (menuStep(1)) break;
        window.Nav.move('RIGHT'); break;
      case K.DOWN:  window.Nav.move('DOWN'); break;
      case K.ENTER: window.Nav.activate(); break;
      case K.BACK:  // "Voltar" sai da subpasta; no topo fecha a app (como a mysamsung)
        e.preventDefault();   // a TV nunca trata o Voltar por conta própria
        var now = window.Nav.current();
        console.log('[tecla] Voltar em ' + currentView + ' (foco: ' + focusName(now) + ')');
        if (viewStack.length) { App.popView(); break; }
        // Voltar com o foco na página (cards, listas, campo da pesquisa…) devolve o foco ao separador
        // da secção no menu de topo (na Pesquisa, à lupa); só com o foco já no menu pergunta se sai
        if (!(now && now.closest && now.closest('#main-menu'))) {
          var tabEl = document.querySelector('#main-menu [data-menu-id="' + currentView + '"]') ||
                      document.querySelector('.menu-item.active');
          if (tabEl) { window.Nav.setFocus(tabEl); break; }
        }
        confirmExit();   // pergunta antes de fechar (evita sair por engano)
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
      if (playerConfirm) playerConfirm();   // nunca deixar a janela "Sair da gravação?" pendurada
      document.getElementById('player-debug').style.display = 'none';
      UI.hidePlayerCenter();
      window.PlayerMenu.reset();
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
      document.getElementById('player-debug').style.display = 'none';
      window.PlayerMenu.start(window.Player.currentAsset(), title);
      window.Player.refreshUi();
    },

    // muda de canal dentro do player (número do canal, Programação, canal +/-)
    switchChannel: function (ch) {
      var title = ch.Name || '';
      // veio do player pequeno de "Canais": a página passa a ter este canal (ao voltar continua nele)
      if (playerFromMini) window.ViewChannels.syncPlaying(ch);
      document.getElementById('player-debug').style.display = 'none';
      window.PlayerMenu.start(ch.AssetId, title);   // menu fechado: ▲▼ seguidos continuam a mudar de canal
      window.Player.playAsset(ch.AssetId).catch(function (e) {
        if (e && e.superseded) return;   // já se mudou para outro canal
        var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
        console.warn('[player] falhou: ' + msg);
        UI.toast('Não foi possível tocar ' + title + ': ' + msg);   // o registo (verde) só com a tecla Info
      });
    },

    // assetId de um canal (ex. "EPGC419")
    // startTime: segundos desde o início do conteúdo onde começar (gravações: hora oficial do programa)
    // opts.bookmark: BookmarkSubmitLink (guarda o ponto para "Continuar a ver")
    openContent: function (assetId, title, startTime, opts) {
      playerFromMini = false;
      lastFocused = window.Nav.current();
      UI.showScreen('screen-player');
      document.getElementById('player-debug').textContent = '';
      window.PlayerMenu.start(assetId, title);
      window.Player.playAsset(assetId, startTime, opts).catch(function (e) {
        if (e && e.superseded) return;   // já se pediu outra coisa
        var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
        console.warn('[player] falhou: ' + msg + (e && e.data ? ' ' + JSON.stringify(e.data).substr(0, 200) : ''));
        UI.toast('Não foi possível tocar: ' + msg);   // o registo (verde) só com a tecla Info
      });
    },

    // registo do player no ecrã (só com a tecla Info) — para diagnosticar na TV
    showPlayerLog: function () {
      var d = document.getElementById('player-debug');
      d.textContent = window.Player.log().slice(-12).join('\n');
      d.style.display = 'block';
    },

    boot: function () {
      document.addEventListener('keydown', onKey);
      // janela aberta no menu principal -> body.modal-open (o vídeo do player pequeno passa para trás)
      var main = document.getElementById('screen-main');
      if (main && window.MutationObserver) {
        new MutationObserver(function () {
          document.body.classList.toggle('modal-open', !!main.querySelector('.modal.open'));
        }).observe(main, { childList: true, subtree: true, attributes: true, attributeFilter: ['class'] });
      }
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
