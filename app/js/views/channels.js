/*
 * View "Canais", como na app web: player pequeno à esquerda (com o programa atual por baixo) e,
 * à direita, a pesquisa "Canal ou programa" + a lista de canais com o programa que está a dar.
 *   GET /channels -> [{ ServiceId, AssetId, Name, Position, Images, PersonalSettings }]
 *   GET /schedule/range/contents?channels=<ServiceId,…>&minDate=<agora>&maxDate=<agora>&isDateInclusive=true
 *       -> [{ AiringChannel:{ServiceId}, UtcDateTimeStart, UtcDateTimeEnd, Metadata:{Title, SubTitle, Season, Episode} }]
 * OK num canal muda o player pequeno; OK no canal que já está a tocar (ou no player) passa a ecrã inteiro.
 * Mock (dev): { channels: [{ id, number, name }] }
 */
window.ViewChannels = (function () {
  var esc = Util.esc;
  var LAST = 'nostv.lastChannel';
  // posição do player pequeno (px do ecrã 1920x1080; o <video> é posto por cima da app neste retângulo)
  var MINI = { left: 60, top: 140, width: 1120, height: 630 };

  var state = null;   // { list, now:{ServiceId:prog}, playing:ch, area, timer }

  function two(n) { return ('0' + n).slice(-2); }
  function hm(d) { return two(d.getHours()) + 'h' + two(d.getMinutes()); }
  function fold(s) {   // sem acentos nem maiúsculas, para a pesquisa
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s;
  }
  function logoOf(ch) {   // Type 16 = logótipo (ex. 170x64); o Type 15 é uma imagem de fundo 16:9
    var imgs = ch.Images || [];
    var im = imgs.filter(function (i) { return i.Type === 16; })[0] || imgs[0];
    return (im && im.Url) || ch.logo || '';
  }
  function keyOf(ch) { return String(ch.ServiceId || ch.id || ''); }
  function assetOf(ch) { return ch.AssetId || ch.id || ''; }
  function progOf(ch) { return state && state.now[keyOf(ch)]; }
  function pct(p) {
    if (!p) return 0;
    var a = new Date(p.UtcDateTimeStart).getTime(), b = new Date(p.UtcDateTimeEnd).getTime(), n = Date.now();
    return b > a ? Math.max(0, Math.min(100, 100 * (n - a) / (b - a))) : 0;
  }
  function epLabel(m) { return m && m.Season ? 'T' + m.Season + (m.Episode ? ' Ep' + m.Episode : '') : ''; }

  // ---------------- programa atual ----------------
  function loadSchedule() {
    var ids = state.list.map(keyOf).filter(Boolean);
    if (!ids.length || !window.Api.raw) return Promise.resolve();
    var now = new Date().toISOString().replace(/\.\d+Z$/, 'Z');
    var s = state;
    return window.Api.raw('/schedule/range/contents?channels=' + ids.join(',') +
                          '&minDate=' + now + '&maxDate=' + now + '&isDateInclusive=true')
      .then(function (r) {
        if (state !== s) return;
        var map = {}, t = Date.now();
        (Array.isArray(r) ? r : []).forEach(function (p) {
          var id = p.AiringChannel && String(p.AiringChannel.ServiceId);
          if (!id) return;
          var a = new Date(p.UtcDateTimeStart).getTime(), b = new Date(p.UtcDateTimeEnd).getTime();
          if (a <= t && t < b || !map[id]) map[id] = p;
        });
        s.now = map;
        s.nextRefresh = Math.min.apply(null, Object.keys(map).map(function (k) {
          return new Date(map[k].UtcDateTimeEnd).getTime();
        }).concat([t + 10 * 60000]));
        renderList();
        renderInfo();
      }, function (e) { console.warn('[canais] programação', e.message); });
  }

  // a cada 30 s: barras de progresso; quando um programa acaba, pede a programação outra vez
  function tick() {
    if (!state) return;
    if (state.nextRefresh && Date.now() >= state.nextRefresh) { state.nextRefresh = 0; loadSchedule(); return; }
    Array.prototype.forEach.call(state.area.querySelectorAll('.ch-row'), function (row) {
      var ch = state.byKey[row.getAttribute('data-key')], bar = row.querySelector('.ch-bar i');
      if (ch && bar) bar.style.width = pct(progOf(ch)) + '%';
    });
    renderInfo();
  }

  // ---------------- lista + pesquisa ----------------
  function filtered() {
    var q = fold(state.query).trim();
    if (!q) return state.list;
    return state.list.filter(function (ch) {
      var p = progOf(ch), m = p && p.Metadata;
      return fold(ch.Name || ch.name).indexOf(q) >= 0 ||
             (m && fold(m.Title).indexOf(q) >= 0) ||
             String(ch.Position || ch.number || '') === q;
    });
  }

  function rowHtml(ch) {
    var p = progOf(ch), m = (p && p.Metadata) || {};
    var logo = logoOf(ch), num = ch.Position || ch.number || '';
    var playing = state.playing && keyOf(state.playing) === keyOf(ch);
    // "nav-prefer": ao entrar na lista (vindo do menu ou da pesquisa) o foco vai para o canal a tocar
    return '<div class="ch-row focusable' + (playing ? ' playing nav-prefer' : '') + '" data-key="' + esc(keyOf(ch)) + '">' +
      '<div class="ch-logo"><span class="ch-num">' + esc(num) + '</span>' +
        (logo ? '<img src="' + esc(Util.imgUrl(logo)) + '" alt="">' : '<b>' + esc(ch.Name || ch.name || '') + '</b>') + '</div>' +
      '<div class="ch-prog">' +
        '<span class="ch-title">' + esc(m.Title || ch.Name || ch.name || '') + '</span>' +
        '<span class="ch-sub">' + esc(epLabel(m) || (m.Title ? ch.Name || '' : '')) + '</span>' +
        '<span class="ch-bar"><i style="width:' + pct(p) + '%"></i></span>' +
      '</div>' +
    '</div>';
  }

  function renderList() {
    if (!state) return;
    var box = state.area.querySelector('.ch-list');
    var cur = window.Nav.current();
    var curKey = cur && cur.classList.contains('ch-row') ? cur.getAttribute('data-key') : null;
    var list = filtered();
    box.innerHTML = list.length ? list.map(rowHtml).join('')
                                : '<div class="empty">Nenhum canal ou programa com "' + esc(state.query) + '".</div>';
    Array.prototype.forEach.call(box.querySelectorAll('.ch-row'), function (row) {
      // ▲▼ só percorrem a lista; OK põe o canal no player (e OK no canal que já está a tocar: ecrã inteiro)
      row.addEventListener('click', function () { choose(state.byKey[row.getAttribute('data-key')]); });
      // o canal com foco fica sempre ao centro da lista (▲▼ deslizam a lista à volta do centro);
      // chamado pelo Nav depois do scrollIntoView, por isso prevalece sobre ele (que o punha no fundo)
      row._onNavFocus = function () { centerRow(box, row); };
    });
    // mantém o foco no mesmo canal depois de redesenhar a lista
    if (curKey) {
      var again = box.querySelector('.ch-row[data-key="' + curKey + '"]');
      window.Nav.setFocus(again || box.querySelector('.ch-row') || state.area.querySelector('#ch-search'));
    } else showPlaying(box);
  }

  // põe uma linha ao centro da lista (a lista não tem barra de deslocamento)
  function centerRow(box, row) {
    var top = row.offsetTop - box.offsetTop;   // posição dentro da lista (sem depender do zoom do ecrã)
    box.scrollTop = Math.max(0, Math.round(top - (box.clientHeight - row.offsetHeight) / 2));
  }

  // sem foco na lista: deixa o canal a tocar à vista, ao centro
  function showPlaying(box) {
    var row = box.querySelector('.ch-row.playing');
    if (!row) { box.scrollTop = 0; return; }
    centerRow(box, row);
  }

  // ---------------- player pequeno ----------------
  function renderInfo() {
    if (!state) return;
    var ch = state.playing, el = state.area.querySelector('.ch-info');
    if (!el) return;
    if (!ch) { el.innerHTML = ''; return; }
    var p = progOf(ch), m = (p && p.Metadata) || {};
    var times = p ? hm(new Date(p.UtcDateTimeStart)) + ' - ' + hm(new Date(p.UtcDateTimeEnd)) : '';
    el.innerHTML =
      '<h1>' + esc(m.Title || ch.Name || '') + '</h1>' +
      '<div class="ch-info-line">' + esc([ch.Name, epLabel(m), m.SubTitle].filter(Boolean).join('  •  ')) + '</div>' +
      (p ? '<div class="ch-info-time">' + esc(times) + '<span class="ch-bar big"><i style="width:' + pct(p) + '%"></i></span></div>' : '') +
      '<div class="ch-info-hint">OK num canal: ver no player    OK no canal a tocar: ecrã inteiro</div>';
  }

  function miniMessage(t, isError) {
    var m = state && state.area.querySelector('.mini-msg');
    if (!m) return;
    m.textContent = t || '';
    m.className = 'mini-msg' + (isError ? ' error' : '') + (t ? '' : ' hidden');
  }

  function play(ch) {
    state.playing = ch;
    try { localStorage.setItem(LAST, keyOf(ch)); } catch (e) {}
    renderList(); renderInfo();
    miniMessage('A abrir ' + (ch.Name || '') + '…');
    window.Player.setViewport(MINI);
    var s = state;
    window.Player.playAsset(assetOf(ch)).then(function () {
      if (state === s && s.playing === ch) miniMessage('');
    }, function (e) {
      if ((e && e.superseded) || state !== s || s.playing !== ch) return;
      var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
      console.warn('[player] falhou: ' + msg);
      miniMessage('Não foi possível tocar: ' + msg, true);
    });
  }

  function choose(ch) {
    if (!ch) return;
    if (state.playing && keyOf(state.playing) === keyOf(ch) && window.Player.isActive()) return fullscreen();
    play(ch);
  }

  // ---------------- número do canal (teclado numérico do comando) ----------------
  // escreve-se o número (aparece por cima da lista); OK, 2 s sem teclas ou o n.º máximo de algarismos
  // confirmam: o canal fica selecionado na lista e passa a tocar no player pequeno
  var NUM_MS = 2000;
  // o mesmo card do player (#pm-number): número grande, logótipo e nome do canal, no canto superior direito
  function numBox() {
    var b = state.area.querySelector('.ch-numbox');
    if (!b) {
      b = document.createElement('div'); b.className = 'ch-numbox hidden';
      state.area.querySelector('.ch-page').appendChild(b);
    }
    return b;
  }
  function byNum(n) {
    return state.list.filter(function (c) { return String(c.Position || c.number || '') === n; })[0] || null;
  }
  // n: número escrito; sub: texto por baixo (senão o nome do canal com esse número)
  function numShow(n, sub) {
    var b = numBox();
    if (!n) { b.className = 'ch-numbox hidden'; return; }
    var c = byNum(n), logo = c && logoOf(c);
    b.innerHTML = '<b>' + esc(n) + '</b>' +
      (logo ? '<span class="pm-num-logo"><img src="' + esc(Util.imgUrl(logo)) + '" alt=""></span>' : '') +
      ((sub || (c && c.Name)) ? '<small>' + esc(sub || c.Name) + '</small>' : '');
    b.className = 'ch-numbox';
  }
  function digit(d) {
    if (!state) return;
    clearTimeout(state.numTimer);
    state.num = ((state.num || '') + d).replace(/^0+(?=\d)/, '');
    var maxLen = String(state.list.reduce(function (m, c) { return Math.max(m, c.Position || c.number || 0); }, 0)).length;
    numShow(state.num);
    if (state.num.length >= maxLen) return confirmNum();
    state.numTimer = setTimeout(confirmNum, NUM_MS);
  }
  function confirmNum() {
    if (!state || !state.num) return;
    clearTimeout(state.numTimer);
    var n = state.num; state.num = '';
    var ch = byNum(n);
    if (!ch) {
      numShow(n, 'Canal indisponível');
      state.numTimer = setTimeout(function () { if (state) numShow(''); }, 1800);
      return;
    }
    // como no player: o card do canal escolhido fica uns segundos à vista
    numShow(n);
    state.numTimer = setTimeout(function () { if (state && !state.num) numShow(''); }, 3500);
    // com a lista filtrada pela pesquisa o canal pode não estar à vista: limpa a pesquisa
    if (state.query) {
      state.query = '';
      var input = state.area.querySelector('#ch-search'); if (input) input.value = '';
    }
    if (!(state.playing && keyOf(state.playing) === keyOf(ch))) play(ch); else renderList();
    var row = state.area.querySelector('.ch-row[data-key="' + keyOf(ch) + '"]');
    if (row) window.Nav.setFocus(row);
  }

  function fullscreen() {
    var ch = state.playing; if (!ch) return;
    var p = progOf(ch), m = (p && p.Metadata) || {};
    App.fullscreenPlayer((ch.Name || '') + (m.Title ? '  —  ' + m.Title : ''));
  }

  return {
    render: function (container) {
      container.innerHTML = '<div class="loading">A carregar canais…</div>';
      window.Api.channels().then(function (data) {
        var list = Array.isArray(data) ? data : (data.channels || data.items || []);
        // só os canais da subscrição que se podem ver neste dispositivo, pela ordem da NOS
        list = list.filter(function (ch) {
          var ps = ch.PersonalSettings;
          return !ps || (ps.IsSubscribed !== false && ps.IsPlaybackEnabled !== false);
        }).sort(function (a, b) { return (a.Position || a.number || 0) - (b.Position || b.number || 0); });
        if (!list.length) { container.innerHTML = '<div class="empty">Sem canais.</div>'; return; }

        if (state) clearInterval(state.timer);
        state = { list: list, now: {}, byKey: {}, playing: null, area: container, query: '' };
        list.forEach(function (ch) { state.byKey[keyOf(ch)] = ch; });

        container.innerHTML =
          '<div class="ch-page">' +
            '<div class="ch-left">' +
              '<div class="mini-player" id="mini-player"><div class="mini-msg hidden"></div></div>' +
              '<div class="ch-info"></div>' +
            '</div>' +
            '<div class="ch-right">' +
              '<div class="ch-search-box"><span class="ch-search-icon">⌕</span>' +
                '<input id="ch-search" class="focusable" type="text" placeholder="Canal ou programa" autocomplete="off"></div>' +
              '<div class="ch-list nav-group"></div>' +
            '</div>' +
          '</div>';

        var input = container.querySelector('#ch-search');
        // OK no campo abre o teclado da TV; a lista vai filtrando a cada letra
        input.addEventListener('click', function () { input.focus(); });
        input.addEventListener('input', function () { state.query = input.value; renderList(); });
        container.querySelector('#mini-player').addEventListener('click', function () {
          if (state.playing && window.Player.isActive()) fullscreen();
        });

        renderList();
        state.timer = setInterval(tick, 30000);
        loadSchedule();

        var last = null; try { last = localStorage.getItem(LAST); } catch (e) {}
        var start = state.byKey[last] || list[0];
        play(start);
        // ao entrar, o foco vai para o canal que está a tocar (ao centro da lista)
        var row = container.querySelector('.ch-row.playing');
        if (row && container.offsetParent !== null) window.Nav.setFocus(row);
        else window.Nav.ensure();
      }).catch(function (e) { App.showError(container, e); });
    },

    // ao sair de "Canais": parar o player pequeno
    leave: function () {
      if (!state) return;
      clearInterval(state.timer);
      state = null;
      window.Player.park();   // em pausa 1 min: voltar a "Canais" ou ir para o mesmo canal retoma sem reabrir
      window.Player.setViewport(null);
    },

    // voltar do ecrã inteiro para o player pequeno (sem recomeçar o vídeo)
    restoreMini: function () {
      if (!state) return;
      window.Player.setViewport(MINI);
      renderInfo();
      var box = state.area.querySelector('.ch-list');
      var row = box && box.querySelector('.ch-row.playing');
      if (row) centerRow(box, row);
    },

    // o ecrã inteiro mudou de canal: este passa a ser o canal da página (o vídeo já é o dele)
    syncPlaying: function (ch) {
      if (!state) return;
      state.playing = state.byKey[keyOf(ch)] || ch;
      try { localStorage.setItem(LAST, keyOf(ch)); } catch (e) {}
      renderList(); renderInfo();
    },

    // ícone "emissão" do menu de topo: o canal do player pequeno em ecrã inteiro (false se nada a tocar)
    fullscreenPlaying: function () {
      if (!state || !state.playing || !window.Player.isActive()) return false;
      fullscreen();
      return true;
    },

    isActive: function () { return !!state; },

    // teclado numérico: digit(0..9); typingNumber() diz se há um número a meio (OK confirma-o)
    digit: digit,
    typingNumber: function () { return !!(state && state.num); },
    confirmNumber: confirmNum
  };
})();
