/*
 * View "Guia", como na app web: três colunas — canais (com pesquisa "Canal"), dias (de há 7 dias até
 * daqui a 6) e os programas do canal/dia escolhidos.
 *   GET /channels
 *   GET /schedule/range/contents?channels=<ServiceId>&minDate=<00:00>&maxDate=<23:59:59>&isDateInclusive=true
 *       -> [{ ContentId:"epg@…", UtcDateTimeStart, UtcDateTimeEnd, Images, Metadata:{Title, Season, Episode,
 *             RatingDisplay, GenreDisplay}, AiringChannel:{AssetId} }]
 * Mover o foco num canal/dia muda a lista de programas. OK num programa em direto abre o canal;
 * noutro programa abre o detalhe (gravação "Ver" quando existe).
 */
window.ViewGuide = (function () {
  var esc = Util.esc;
  var DAYS_BACK = 7, DAYS_AHEAD = 6;
  var WEEKDAYS = ['Domingo', 'Segunda', 'Terça', 'Quarta', 'Quinta', 'Sexta', 'Sábado'];
  var MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];
  var LAST = 'nostv.lastChannel';
  var state = null;

  function two(n) { return ('0' + n).slice(-2); }
  function hm(d) { return two(d.getHours()) + 'h' + two(d.getMinutes()); }
  function iso(d) { return d.toISOString().replace(/\.\d+Z$/, 'Z'); }
  function fold(s) {
    s = String(s || '').toLowerCase();
    try { s = s.normalize('NFD').replace(/[̀-ͯ]/g, ''); } catch (e) {}
    return s;
  }
  function keyOf(ch) { return String(ch.ServiceId || ch.id || ''); }
  function logoOf(ch) {
    var imgs = ch.Images || [];
    var im = imgs.filter(function (i) { return i.Type === 16; })[0] || imgs[0];
    return (im && im.Url) || '';
  }
  function dayStart(offset) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + offset); return d; }
  function dayLabel(offset) {
    if (offset === -1) return 'Ontem';
    if (offset === 0) return 'Hoje';
    if (offset === 1) return 'Amanhã';
    var d = dayStart(offset);
    return WEEKDAYS[d.getDay()] + ', ' + two(d.getDate()) + '/' + MONTHS[d.getMonth()];
  }
  function isLive(p) {
    var n = Date.now();
    return new Date(p.UtcDateTimeStart).getTime() <= n && n < new Date(p.UtcDateTimeEnd).getTime();
  }
  function pct(p) {
    var a = new Date(p.UtcDateTimeStart).getTime(), b = new Date(p.UtcDateTimeEnd).getTime();
    return b > a ? Math.max(0, Math.min(100, 100 * (Date.now() - a) / (b - a))) : 0;
  }

  // ---------------- coluna dos canais (+ pesquisa) ----------------
  function renderChannels() {
    var q = fold(state.query).trim();
    var list = q ? state.list.filter(function (ch) { return fold(ch.Name).indexOf(q) >= 0 || String(ch.Position) === q; })
                 : state.list;
    var box = state.area.querySelector('.gd-channels');
    box.innerHTML = list.length ? list.map(function (ch) {
      var logo = logoOf(ch);
      return '<div class="gd-ch focusable' + (state.channel && keyOf(state.channel) === keyOf(ch) ? ' active' : '') +
             '" data-key="' + esc(keyOf(ch)) + '"><span class="gd-num">' + esc(ch.Position || '') + '</span>' +
             (logo ? '<img src="' + esc(Util.imgUrl(logo)) + '" alt="">' : '<b>' + esc(ch.Name || '') + '</b>') + '</div>';
    }).join('') : '<div class="empty">Nenhum canal.</div>';
    Array.prototype.forEach.call(box.querySelectorAll('.gd-ch'), function (el) {
      var ch = state.byKey[el.getAttribute('data-key')];
      el._onNavFocus = function () { selectChannel(ch); };
      // OK num canal: vê-o em direto
      el.addEventListener('click', function () { App.openContent(ch.AssetId, ch.Name); });
    });
  }

  function selectChannel(ch) {
    if (state.channel && keyOf(state.channel) === keyOf(ch)) return;
    state.channel = ch;
    try { localStorage.setItem(LAST, keyOf(ch)); } catch (e) {}
    Array.prototype.forEach.call(state.area.querySelectorAll('.gd-ch'), function (el) {
      el.classList.toggle('active', el.getAttribute('data-key') === keyOf(ch));
    });
    scheduleLoad();
  }

  // ---------------- coluna dos dias ----------------
  function renderDays() {
    var box = state.area.querySelector('.gd-days'), html = '';
    for (var o = -DAYS_BACK; o <= DAYS_AHEAD; o++) {
      html += '<div class="gd-day focusable' + (o === state.day ? ' active' : '') + '" data-o="' + o + '">' + esc(dayLabel(o)) + '</div>';
    }
    box.innerHTML = html;
    Array.prototype.forEach.call(box.querySelectorAll('.gd-day'), function (el) {
      var o = +el.getAttribute('data-o');
      el._onNavFocus = function () { selectDay(o); };
      el.addEventListener('click', function () { selectDay(o); });
    });
    // "Hoje" visível, sem mudar o foco
    var today = box.querySelector('.gd-day.active');
    if (today) box.scrollTop = Math.max(0, today.offsetTop - box.clientHeight / 2 + today.offsetHeight / 2);
  }

  function selectDay(o) {
    if (state.day === o) return;
    state.day = o;
    Array.prototype.forEach.call(state.area.querySelectorAll('.gd-day'), function (el) {
      el.classList.toggle('active', +el.getAttribute('data-o') === o);
    });
    scheduleLoad();
  }

  // ---------------- coluna dos programas ----------------
  // pequena pausa: ao percorrer canais/dias com as setas só se pede a programação onde o foco parar
  function scheduleLoad() {
    clearTimeout(state.loadTimer);
    var box = state.area.querySelector('.gd-progs');
    box.innerHTML = '<div class="loading">A carregar programação…</div>';
    state.loadTimer = setTimeout(loadPrograms, 300);
  }

  function loadPrograms() {
    var s = state, ch = s.channel, day = s.day;
    if (!ch) return;
    var cacheKey = keyOf(ch) + '|' + day;
    var box = s.area.querySelector('.gd-progs');
    var got = s.cache[cacheKey] ? Promise.resolve(s.cache[cacheKey]) : (function () {
      var a = dayStart(day), b = new Date(a.getTime() + 86400000 - 1000);
      return window.Api.raw('/schedule/range/contents?channels=' + keyOf(ch) + '&minDate=' + iso(a) +
                            '&maxDate=' + iso(b) + '&isDateInclusive=true')
        .then(function (r) { r = Array.isArray(r) ? r : []; s.cache[cacheKey] = r; return r; });
    })();
    got.then(function (progs) {
      if (state !== s || s.channel !== ch || s.day !== day) return;   // entretanto mudou
      if (!progs.length) { box.innerHTML = '<div class="empty">Sem programação para este dia.</div>'; return; }
      box.innerHTML = progs.map(progHtml).join('');
      Array.prototype.forEach.call(box.querySelectorAll('.gd-prog'), function (el, i) {
        el.addEventListener('click', function () { openProgram(progs[i]); });
      });
      // mostra o programa em direto (hoje) ou o início do dia, sem tirar o foco de onde está
      var live = box.querySelector('.gd-prog.live');
      box.scrollTop = live ? Math.max(0, live.offsetTop - 140) : 0;
    }, function (e) {
      if (state === s) box.innerHTML = '<div class="error">Erro: ' + esc(e.message) + '</div>';
    });
  }

  function progHtml(p) {
    var m = p.Metadata || {}, live = isLive(p);
    var imgs = p.Images || [], im = imgs.filter(function (i) { return i.Type === 38; })[0] || imgs[0];
    var ep = m.Season ? 'T' + m.Season + (m.Episode ? ' Ep' + m.Episode : '') : (m.SubTitle || '');
    var genre = (m.GenreDisplay || '').split('|')[0];
    var past = new Date(p.UtcDateTimeEnd).getTime() <= Date.now();
    return '<div class="gd-prog focusable' + (live ? ' live nav-prefer' : '') + (past ? ' past' : '') + '">' +
      '<div class="gd-thumb">' + (im ? '<img src="' + esc(Util.imgUrl(im.Url)) + '" alt="">' : '') +
        (live ? '<span class="gd-badge">DIRETO</span>' : '') + '</div>' +
      '<div class="gd-text">' +
        '<span class="gd-title">' + esc(m.Title || '') + '</span>' +
        '<span class="gd-ep">' + esc(ep) + '</span>' +
        (live ? '<span class="ch-bar"><i style="width:' + pct(p) + '%"></i></span>' : '') +
        '<span class="gd-time">' + hm(new Date(p.UtcDateTimeStart)) + ' - ' + hm(new Date(p.UtcDateTimeEnd)) + '</span>' +
      '</div>' +
      '<span class="gd-genre">' + esc([m.RatingDisplay, genre].filter(Boolean).join(' · ')) + '</span>' +
    '</div>';
  }

  function openProgram(p) {
    var ch = state.channel, m = p.Metadata || {};
    if (isLive(p)) return App.openContent(ch.AssetId, (ch.Name || '') + '  —  ' + (m.Title || ''));
    window.ViewDetail.open(p.ContentId, m.Title);
  }

  return {
    render: function (container) {
      container.innerHTML = '<div class="loading">A carregar a guia…</div>';
      window.Api.channels().then(function (data) {
        var list = (Array.isArray(data) ? data : (data.channels || data.items || [])).filter(function (ch) {
          var ps = ch.PersonalSettings;
          return !ps || (ps.IsSubscribed !== false && ps.IsPlaybackEnabled !== false);
        }).sort(function (a, b) { return (a.Position || 0) - (b.Position || 0); });
        if (!list.length) { container.innerHTML = '<div class="empty">Sem canais.</div>'; return; }

        if (state) { clearTimeout(state.loadTimer); clearInterval(state.tick); }
        state = { list: list, byKey: {}, channel: null, day: 0, cache: {}, query: '', area: container };
        list.forEach(function (ch) { state.byKey[keyOf(ch)] = ch; });

        container.innerHTML =
          '<div class="gd-page">' +
            '<div class="ch-search-box gd-search"><span class="ch-search-icon">⌕</span>' +
              '<input id="gd-search" class="focusable" type="text" placeholder="Canal" autocomplete="off"></div>' +
            '<div class="gd-channels nav-group"></div>' +
            '<div class="gd-days nav-group"></div>' +
            '<div class="gd-progs nav-group"></div>' +
          '</div>';

        var input = container.querySelector('#gd-search');
        input.addEventListener('click', function () { input.focus(); });
        input.addEventListener('input', function () { state.query = input.value; renderChannels(); });

        var last = null; try { last = localStorage.getItem(LAST); } catch (e) {}
        state.channel = state.byKey[last] || list[0];
        renderChannels();
        renderDays();
        var act = container.querySelector('.gd-ch.active');
        if (act) container.querySelector('.gd-channels').scrollTop = Math.max(0, act.offsetTop - 200);
        loadPrograms();
        // a cada minuto: marca "DIRETO" e o progresso certos (só se a lista for de hoje)
        state.tick = setInterval(function () {
          if (state && state.day === 0) { delete state.cache[keyOf(state.channel) + '|0']; loadPrograms(); }
        }, 5 * 60000);
        window.Nav.ensure();
      }).catch(function (e) { App.showError(container, e); });
    },

    leave: function () {
      if (!state) return;
      clearTimeout(state.loadTimer); clearInterval(state.tick);
      state = null;
    },

    isActive: function () { return !!state; }
  };
})();
