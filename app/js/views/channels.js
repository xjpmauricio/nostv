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
    return '<div class="ch-row focusable' + (playing ? ' playing' : '') + '" data-key="' + esc(keyOf(ch)) + '">' +
      '<div class="ch-logo"><span class="ch-num">' + esc(num) + '</span>' +
        (logo ? '<img src="' + esc(Util.imgUrl(logo)) + '" alt="">' : '<b>' + esc(ch.Name || ch.name || '') + '</b>') + '</div>' +
      '<div class="ch-prog">' +
        '<span class="ch-title">' + esc(m.Title || ch.Name || ch.name || '') + '</span>' +
        '<span class="ch-sub">' + esc(epLabel(m) || (m.Title ? ch.Name || '' : '')) + '</span>' +
        '<span class="ch-bar"><i style="width:' + pct(p) + '%"></i></span>' +
      '</div>' +
      (playing ? '<span class="ch-live">▶</span>' : '') +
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
      row.addEventListener('click', function () { choose(state.byKey[row.getAttribute('data-key')]); });
      // ▲▼ na lista: o player passa para o canal focado (após uma pausa curta, para não abrir
      // uma sessão de vídeo por cada canal por onde se passa)
      row._onNavFocus = function () { if (!state.silent) zap(state.byKey[row.getAttribute('data-key')]); };
    });
    // mantém o foco no mesmo canal depois de redesenhar a lista (sem mudar de canal)
    if (curKey) {
      var again = box.querySelector('.ch-row[data-key="' + curKey + '"]');
      state.silent = true;
      window.Nav.setFocus(again || box.querySelector('.ch-row') || state.area.querySelector('#ch-search'));
      state.silent = false;
    }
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
      '<div class="ch-info-hint">▲▼ mudar de canal    OK: ecrã inteiro</div>';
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
      if (state !== s || s.playing !== ch) return;
      var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
      console.warn('[player] falhou: ' + msg);
      miniMessage('Não foi possível tocar: ' + msg, true);
    });
  }

  var ZAP_DELAY = 700;   // ms parado num canal antes de o abrir
  function zap(ch) {
    clearTimeout(state.zapTimer);
    if (!ch || (state.playing && keyOf(state.playing) === keyOf(ch))) return;
    var s = state;
    state.zapTimer = setTimeout(function () {
      if (state !== s) return;
      var cur = window.Nav.current();
      if (cur && cur.getAttribute('data-key') === keyOf(ch)) play(ch);
    }, ZAP_DELAY);
  }

  function choose(ch) {
    if (!ch) return;
    clearTimeout(state.zapTimer);
    if (state.playing && keyOf(state.playing) === keyOf(ch) && window.Player.isActive()) return fullscreen();
    play(ch);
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
              '<div class="mini-player focusable" id="mini-player"><div class="mini-msg hidden"></div></div>' +
              '<div class="ch-info"></div>' +
            '</div>' +
            '<div class="ch-right">' +
              '<div class="ch-search-box"><span class="ch-search-icon">⌕</span>' +
                '<input id="ch-search" class="focusable" type="text" placeholder="Canal ou programa" autocomplete="off"></div>' +
              '<div class="ch-list"></div>' +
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
        window.Nav.ensure();   // o foco fica no menu ao entrar; ▼/▶ descem para a página
      }).catch(function (e) { App.showError(container, e); });
    },

    // ao sair de "Canais": parar o player pequeno
    leave: function () {
      if (!state) return;
      clearInterval(state.timer);
      clearTimeout(state.zapTimer);
      state = null;
      window.Player.stop();
      window.Player.setViewport(null);
    },

    // voltar do ecrã inteiro para o player pequeno (sem recomeçar o vídeo)
    restoreMini: function () {
      if (!state) return;
      window.Player.setViewport(MINI);
      renderInfo();
    },

    isActive: function () { return !!state; }
  };
})();
