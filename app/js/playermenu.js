/*
 * Menu do player em ecrã inteiro (como o leitor da app NOS), aberto com OK:
 *
 *   ▶ Título do programa  T9 Ep51                     [qualidade] [ver do início]   <- linha de cima
 *   ━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━━●────────────────                              <- timeline (foco inicial)
 *   [Programação] [Episódios]                                 00:09:00 / 00:15:00   <- linha de baixo
 *
 * O menu só aparece com OK. Sem menu: ▲ canal seguinte, ▼ canal anterior; ◀▶ recuam/avançam 10 s
 * (só com os ícones ao centro, sem abrir o menu).
 * ▲▼ mudam de linha; ◀▶ mudam de botão (na timeline recuam/avançam 10 s, como antes); OK ativa;
 * Voltar fecha o que estiver aberto (lista de qualidade, faixa, menu) e só depois sai do player.
 *   - qualidade: pequena lista por cima do botão; ◀ ou Voltar fecha-a;
 *   - ver do início: salta para o início do programa (se ainda estiver na janela de recuo de 2 h);
 *   - Programação: faixa com o que está a dar nos outros canais; OK muda de canal;
 *   - Direto (ícone, abaixo da timeline): volta ao ponto mais recente da emissão;
 *   - Episódios: faixa com a programação do canal, como na Guia: abre no dia do que se está a ver e,
 *     ao chegar perto de uma ponta, carrega o dia anterior / seguinte (um de cada vez; até 7 dias para
 *     trás e 6 para a frente). OK num programa já emitido salta para ele (no recuo de 2 h) ou, mais
 *     antigo, abre a gravação do programa.
 * Números (teclado numérico do comando): escreve o número do canal; Concluído/OK (ou 2,5 s sem
 * teclas) muda para esse canal.
 * A timeline mostra o programa em emissão (início -> fim), como na app NOS; sem programação
 * (conteúdos a pedido) mostra o conteúdo inteiro.
 */
window.PlayerMenu = (function () {
  var esc = Util.esc;
  var HIDE_MS = 6000, PANEL_MS = 20000, NUM_MS = 2500;
  var DONE = 65376, CANCEL = 65385;   // teclado do comando: Concluído / Cancelar
  var LAST = 'nostv.lastChannel';
  var CARD = 370;                      // largura de um card da faixa + espaço (px)

  var visible = false, row = 'tl', idx = { top: 1, bottom: 0 };
  var popup = null;   // { opts, i }
  var panel = null;   // { kind: 'prog'|'eps', items, i }
  var hideTimer = null;

  var chansP = null, chanList = null;   // canais da subscrição, por ordem de número
  var asset = null, ch = null, fallbackTitle = '';
  var sched = null;   // { key, progs, until, at }
  var lastT = null, curProg = null, lastPaused = null;
  var num = '', numTimer = null;

  function $(id) { return document.getElementById(id); }
  function log(m) { console.log('[menu] ' + m); }
  function two(n) { return ('0' + n).slice(-2); }
  function hm(d) { return two(d.getHours()) + 'h' + two(d.getMinutes()); }
  function hms(ms) {
    var s = Math.max(0, Math.round(ms / 1000));
    return two(Math.floor(s / 3600)) + ':' + two(Math.floor(s % 3600 / 60)) + ':' + two(s % 60);
  }
  function iso(d) { return d.toISOString().replace(/\.\d+Z$/, 'Z'); }
  function t0(p) { return new Date(p.UtcDateTimeStart).getTime(); }
  function t1(p) { return new Date(p.UtcDateTimeEnd).getTime(); }
  function keyOf(c) { return String(c.ServiceId || c.id || ''); }
  function epLabel(m) { return m && m.Season ? 'T' + m.Season + (m.Episode ? ' Ep' + m.Episode : '') : ''; }
  function logoOf(c) {
    var im = (c.Images || []).filter(function (i) { return i.Type === 16; })[0] || (c.Images || [])[0];
    return (im && im.Url) || '';
  }
  function imgOf(p) {
    var imgs = (p && p.Images) || [];
    var im = imgs.filter(function (i) { return i.Type === 38; })[0] || imgs[0];
    return (im && im.Url) || '';
  }
  function icon(id, glyph) { return (window.NOSTV_MENU_ICONS || {})[id] || glyph; }

  var IC_RESTART = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round">' +
    '<path d="M4.5 13a7.5 7.5 0 1 0 2.2-5.3"/><path d="M4 4.5v4.5h4.5"/></svg>';
  // emissão em direto: ponto com ondas de transmissão
  var IC_LIVE = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
    '<circle cx="12" cy="12" r="2.6" fill="currentColor" stroke="none"/><path d="M8 8a5.6 5.6 0 0 0 0 8M16 8a5.6 5.6 0 0 1 0 8"/>' +
    '<path d="M5 5a9.9 9.9 0 0 0 0 14M19 5a9.9 9.9 0 0 1 0 14"/></svg>';
  var IC_QUALITY = '<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round">' +
    '<path d="M4 7h9M17 7h3M4 17h3M11 17h9"/><circle cx="15" cy="7" r="2.2"/><circle cx="9" cy="17" r="2.2"/></svg>';

  // ---------------- canais e programação ----------------
  function channels() {
    if (!chansP) {
      chansP = window.Api.channels().then(function (data) {
        chanList = (Array.isArray(data) ? data : (data.channels || data.items || [])).filter(function (c) {
          var ps = c.PersonalSettings;
          return !ps || (ps.IsSubscribed !== false && ps.IsPlaybackEnabled !== false);
        }).sort(function (a, b) { return (a.Position || 0) - (b.Position || 0); });
        return chanList;
      }, function (e) { chansP = null; throw e; });
    }
    return chansP;
  }

  // programação do canal a tocar: de há 3 h (o recuo é de 2 h) até daqui a 5 h
  function loadSchedule() {
    if (!ch) return Promise.resolve(null);
    var c = ch, now = Date.now();
    var from = new Date(now - 3 * 3600000), to = new Date(now + 5 * 3600000);
    if (sched) sched.at = now;   // não repetir pedidos enquanto este não volta
    return window.Api.raw('/schedule/range/contents?channels=' + keyOf(c) + '&minDate=' + iso(from) +
                          '&maxDate=' + iso(to) + '&isDateInclusive=true')
      .then(function (r) {
        if (ch !== c) return null;
        var progs = (Array.isArray(r) ? r : []).slice().sort(function (a, b) { return t0(a) - t0(b); });
        sched = { key: keyOf(c), progs: progs, at: now,
                  until: progs.length ? t1(progs[progs.length - 1]) : now + 600000 };
        refreshProg();
        return sched;
      }, function (e) { console.warn('[menu] programação: ' + e.message); return null; });
  }

  // ---- programação por dias (faixa Episódios), como na Guia: um dia de cada vez, só quando é preciso ----
  var DAYS_BACK = 7, DAYS_AHEAD = 6;   // os mesmos limites da Guia
  var WD = ['Dom', 'Seg', 'Ter', 'Qua', 'Qui', 'Sex', 'Sáb'];
  var dayCache = {};                   // 'ServiceId|início do dia' -> programas (esquecido ao mudar de conteúdo)
  function dayStart(o) { var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() + o); return d; }
  function dayOffset(ms) { return Math.round((new Date(ms).setHours(0, 0, 0, 0) - dayStart(0).getTime()) / 86400000); }
  function dayLabel(o) {
    if (o === 0) return 'Hoje';
    if (o === -1) return 'Ontem';
    if (o === 1) return 'Amanhã';
    var d = dayStart(o);
    return WD[d.getDay()] + ' ' + two(d.getDate()) + '/' + two(d.getMonth() + 1);
  }
  function loadDay(c, o) {
    var a = dayStart(o), k = keyOf(c) + '|' + a.getTime();
    if (dayCache[k]) return Promise.resolve(dayCache[k]);
    var b = new Date(a.getTime() + 86400000 - 1000);
    log('programação de ' + dayLabel(o) + ' (' + (c.Name || keyOf(c)) + ')');
    return window.Api.raw('/schedule/range/contents?channels=' + keyOf(c) + '&minDate=' + iso(a) +
                          '&maxDate=' + iso(b) + '&isDateInclusive=true').then(function (r) {
      r = (Array.isArray(r) ? r : []).slice().sort(function (x, y) { return t0(x) - t0(y); });
      dayCache[k] = r;
      return r;
    });
  }

  // a faixa chegou perto de uma ponta: junta o dia anterior (dir -1) ou o seguinte (dir 1)
  function extendDays(dir) {
    var my = panel;
    if (!my || my.kind !== 'eps' || !my.items || my.busy) return;
    var o = dir < 0 ? my.dayMin - 1 : my.dayMax + 1;
    if (o < -DAYS_BACK || o > DAYS_AHEAD) return;
    my.busy = true;
    loadDay(my.ch, o).then(function (progs) {
      if (panel !== my) return;
      my.busy = false;
      if (dir < 0) my.dayMin = o; else my.dayMax = o;
      // um programa que passa a meia-noite vem nos dois dias: fica só uma vez
      var first = t0(my.items[0].p), last = t0(my.items[my.items.length - 1].p);
      var add = progs.filter(function (p) { return dir < 0 ? t0(p) < first : t0(p) > last; })
                     .map(function (p) { return { ch: my.ch, p: p }; });
      if (add.length) {
        var html = add.map(function (it) { return cardHtml('eps', it); }).join('');
        var strip = $('pm-strip');
        if (dir < 0) {
          my.items = add.concat(my.items); my.i += add.length;
          strip.insertAdjacentHTML('afterbegin', html);
        } else {
          my.items = my.items.concat(add);
          strip.insertAdjacentHTML('beforeend', html);
        }
        panelFocus();
      } else extendDays(dir);   // dia vazio: tenta o seguinte (até ao limite)
    }, function (e) {
      if (panel !== my) return;
      my.busy = false;
      log('programação de ' + dayLabel(o) + ' falhou: ' + e.message);
    });
  }

  function progAt(ms) {
    if (!sched) return null;
    for (var i = 0; i < sched.progs.length; i++) {
      var p = sched.progs[i];
      if (t0(p) <= ms && ms < t1(p)) return p;
    }
    return null;
  }

  // programa no ponto que se está a ver (muda ao recuar/avançar e quando um programa acaba)
  function refreshProg() {
    var at = lastT && lastT.at ? lastT.at.getTime() : Date.now();
    var p = progAt(at);
    if (p !== curProg) { curProg = p; renderTitle(); }
    // passou o fim da programação carregada: pede mais (no máximo uma vez por minuto)
    if (ch && sched && at >= sched.until && Date.now() - sched.at > 60000) loadSchedule();
  }

  // ---------------- desenho do menu ----------------
  function renderTitle() {
    var el = $('pm-title');
    if (!el) return;
    var m = curProg && curProg.Metadata;
    var paused = lastT ? lastT.paused && !lastT.seeking : !window.Player.isPlaying();
    lastPaused = paused;
    var name = m ? m.Title : fallbackTitle;
    el.innerHTML = '<span class="pm-state">' + (paused ? icon('player-pause', '❚❚') : icon('player-play', '▶')) + '</span>' +
      '<b>' + esc(name || '') + '</b>' + (m && epLabel(m) ? '<span class="pm-ep">' + esc(epLabel(m)) + '</span>' : '');
  }

  function renderQualityBtn() {
    var b = $('pm-quality-label');
    if (b) b.textContent = window.Player.qualityLabel() || '';
  }

  function renderTimeline() {
    var t = lastT;
    if (!t) return;
    var frac, avail, text, p = curProg;
    if (p && t.at) {
      var a = t0(p), b = t1(p), at = t.at.getTime(), live = t.liveAt ? t.liveAt.getTime() : Date.now();
      frac = (at - a) / (b - a);
      avail = (live - a) / (b - a);
      text = hms(at - a) + ' / <b>' + hms(b - a) + '</b>';
    } else {
      var span = t.end - t.start;
      frac = span > 0 ? (t.pos - t.start) / span : 0;
      avail = 1;
      text = t.live ? '' : hms((t.pos - t.start) * 1000) + ' / <b>' + hms(span * 1000) + '</b>';
    }
    function pc(x) { return Math.max(0, Math.min(100, 100 * x)) + '%'; }
    $('player-progress-bar').style.width = pc(frac);
    $('pm-avail').style.width = pc(avail);
    $('pm-knob').style.left = pc(frac);
    var badge = !t.live ? '' : t.atLive ? '<span class="live-badge">● DIRETO</span>'
                                        : '<span class="behind">−' + hms(t.behind * 1000) + '</span>';
    $('player-time').innerHTML = badge + text;
    renderLiveBtn();
    if ((t.paused && !t.seeking) !== lastPaused) renderTitle();
  }

  function renderFocus() {
    Array.prototype.forEach.call(document.querySelectorAll('#player-ui .pm-focus'), function (e) { e.classList.remove('pm-focus'); });
    var el = row === 'tl' ? $('pm-timeline')
           : document.querySelectorAll('#player-ui .pm-' + row + ' .pm-btn')[idx[row]];
    if (el) el.classList.add('pm-focus');
  }

  // ---------------- mostrar / esconder ----------------
  function arm() {
    clearTimeout(hideTimer);
    hideTimer = setTimeout(function () {
      // em pausa o menu fica à vista (só a faixa/lista se fecham)
      if (!window.Player.isPlaying() && !panel && !popup) return arm();
      hide();
    }, panel || popup ? PANEL_MS : HIDE_MS);
  }

  function show(focusRow) {
    if (!visible) { row = 'tl'; }
    if (focusRow) row = focusRow;
    visible = true;
    $('player-ui').className = '';
    renderTitle(); renderQualityBtn(); renderTimeline(); renderFocus();
    arm();
  }

  function hide() {
    clearTimeout(hideTimer);
    closePopup(); closePanel();
    visible = false;
    row = 'tl';
    var ui = $('player-ui');
    if (ui) ui.className = 'hidden';
  }

  // ---------------- qualidade ----------------
  function openQuality() {
    var opts = window.Player.qualities();
    if (!opts.length) { UI.toast('Seleção de qualidade indisponível neste conteúdo'); return; }
    var pref = window.Player.quality(), i = 0;
    opts.forEach(function (o, k) { if (o.id === pref) i = k; });
    popup = { opts: opts, i: i, pref: pref };
    renderPopup();
  }
  function renderPopup() {
    var box = $('pm-quality-pop');
    if (!popup) { box.className = 'hidden'; box.innerHTML = ''; return; }
    box.innerHTML = '<div class="pm-q-head">Qualidade</div>' + popup.opts.map(function (o, k) {
      return '<div class="pm-q' + (k === popup.i ? ' focused' : '') + (o.id === popup.pref ? ' sel' : '') + '">' + esc(o.label) + '</div>';
    }).join('');
    box.className = '';
  }
  function closePopup() { popup = null; var b = $('pm-quality-pop'); if (b) { b.className = 'hidden'; b.innerHTML = ''; } }

  // ---------------- ver do início ----------------
  function restart() {
    if (!window.Player.isLive() || !curProg) {
      if (window.Player.isLive()) { UI.toast('Sem informação do programa para ver do início'); return; }
      window.Player.seekToDate(new Date(0));   // a pedido: volta ao início
      return;
    }
    var r = window.Player.seekToDate(new Date(t0(curProg)));
    if (r === 'clipped') UI.toast('O início já saiu do recuo (2 h): a ver desde o ponto mais antigo');
    else if (r === false) UI.toast('Não foi possível ver do início');
  }

  // ---------------- direto ----------------
  function goLive() {
    if (!window.Player.isLive()) { UI.toast('Este conteúdo não é uma emissão em direto'); return; }
    if (lastT && lastT.atLive) { UI.toast('Já está no direto'); return; }
    window.Player.goLive();
  }
  // o botão fica esbatido quando já se está no direto
  function renderLiveBtn() {
    var b = document.querySelector('#player-ui .pm-btn[data-k=live]');
    if (b) b.classList.toggle('pm-dim', !lastT || !lastT.live || lastT.atLive);
  }

  // ---------------- faixas (Programação / Episódios) ----------------
  function openPanel(kind) {
    if (kind === 'eps' && !ch) { UI.toast('Sem programação para este conteúdo'); return; }
    panel = { kind: kind, items: null, i: 0 };
    var my = panel;
    $('player-ui').className = 'panel';
    $('pm-panel-head').innerHTML = panelHead(kind);
    $('pm-strip').innerHTML = '<div class="pm-loading">A carregar…</div>';
    $('pm-strip').style.transform = $('pm-strip').style.webkitTransform = '';
    // Episódios: começa só no dia do ponto que se está a ver; os outros dias entram ao navegar (extendDays)
    var seen = lastT && lastT.at ? lastT.at.getTime() : Date.now();
    if (kind === 'eps') { my.ch = ch; my.dayMin = my.dayMax = Math.max(-DAYS_BACK, Math.min(DAYS_AHEAD, dayOffset(seen))); }
    var got = kind === 'eps'
      ? loadDay(ch, my.dayMin).then(function (progs) { return progs.map(function (p) { return { ch: my.ch, p: p }; }); })
      : channels().then(function (list) {
          var ids = list.map(keyOf).filter(Boolean), now = iso(new Date());
          return window.Api.raw('/schedule/range/contents?channels=' + ids.join(',') + '&minDate=' + now +
                                '&maxDate=' + now + '&isDateInclusive=true').then(function (r) {
            var map = {}, t = Date.now();
            (Array.isArray(r) ? r : []).forEach(function (p) {
              var id = p.AiringChannel && String(p.AiringChannel.ServiceId);
              if (id && (t0(p) <= t && t < t1(p) || !map[id])) map[id] = p;
            });
            return list.map(function (c) { return { ch: c, p: map[keyOf(c)] || null }; });
          }, function () { return list.map(function (c) { return { ch: c, p: null }; }); });
        });
    got.then(function (items) {
      if (panel !== my) return;
      if (!items.length) { $('pm-strip').innerHTML = '<div class="pm-loading">Sem programação.</div>'; return; }
      my.items = items;
      // foco inicial: o canal a tocar / o programa que se está a ver
      var now = seen, i = 0;
      items.forEach(function (it, k) {
        if (kind === 'prog' ? (ch && keyOf(it.ch) === keyOf(ch)) : (t0(it.p) <= now && now < t1(it.p))) i = k;
      });
      my.i = i;
      $('pm-strip').innerHTML = items.map(function (it) { return cardHtml(kind, it); }).join('');
      panelFocus();
    }, function (e) {
      if (panel === my) $('pm-strip').innerHTML = '<div class="pm-loading">Erro: ' + esc(e.message) + '</div>';
    });
    arm();
  }

  function panelHead(kind) {
    var hint = '<span class="pm-panel-hint">◀ ▶ navegar    OK ' + (kind === 'prog' ? 'mudar de canal' : 'ver') + '    Voltar fechar</span>';
    if (kind === 'prog') return '<span class="pm-panel-title">Programação</span>' + hint;
    var logo = logoOf(ch);
    return '<span class="pm-panel-ch"><span class="pm-panel-num">' + esc(ch.Position || '') + '</span>' +
      (logo ? '<img src="' + esc(Util.imgUrl(logo)) + '" alt="">' : '<b>' + esc(ch.Name || '') + '</b>') +
      '<span class="pm-panel-day" id="pm-panel-day"></span></span>' + hint;
  }

  function cardHtml(kind, it) {
    var p = it.p, m = (p && p.Metadata) || {}, now = Date.now();
    var live = p && t0(p) <= now && now < t1(p);
    var past = p && t1(p) <= now;
    var bar = live ? '<span class="pm-card-bar"><i style="width:' + Math.round(100 * (now - t0(p)) / (t1(p) - t0(p))) + '%"></i></span>' : '';
    var dayO = p ? dayOffset(t0(p)) : 0;
    var when = p ? (live ? 'Agora, ' : kind === 'eps' && dayO !== 0 ? dayLabel(dayO) + ', ' : '') +
                   hm(new Date(t0(p))) + ' - ' + hm(new Date(t1(p))) : '';
    var top = '';
    if (kind === 'prog') {
      var logo = logoOf(it.ch);
      top = '<span class="pm-card-ch"><span>' + esc(it.ch.Position || '') + '</span>' +
            (logo ? '<img data-src="' + esc(Util.imgUrl(logo)) + '" alt="">' : esc(it.ch.Name || '')) + '</span>';
    } else if (live) top = '<span class="pm-card-now">AGORA</span>';
    else if (past) top = '<span class="pm-card-play">' + icon('player-play', '▶') + '</span>';
    var img = imgOf(p);
    return '<div class="pm-card' + (live && kind === 'eps' ? ' live' : '') + (past ? ' past' : '') + '">' +
      '<div class="pm-card-img">' + (img ? '<img class="pm-card-pic" data-src="' + esc(Util.imgUrl(img)) + '" alt="">' : '') +
        top + bar + '</div>' +
      '<div class="pm-card-text"><b>' + esc(m.Title || it.ch.Name || '') + '</b>' +
        (epLabel(m) ? '<span>' + esc(epLabel(m)) + '</span>' : '') + '</div>' +
      '<div class="pm-card-when">' + esc(kind === 'prog' ? [it.ch.Name, when].filter(Boolean).join('  •  ') : when) + '</div>' +
    '</div>';
  }

  // foco na faixa: marca o card, desliza a faixa e carrega as imagens perto do foco
  function panelFocus() {
    if (!panel || !panel.items) return;
    var cards = $('pm-strip').children, i = panel.i;
    for (var k = 0; k < cards.length; k++) {
      cards[k].classList.toggle('focused', k === i);
      if (k >= i - 3 && k <= i + 6) {
        Array.prototype.forEach.call(cards[k].querySelectorAll('img[data-src]'), function (im) {
          im.src = im.getAttribute('data-src'); im.removeAttribute('data-src');
        });
      }
    }
    var off = Math.max(0, (i - 1) * CARD);
    $('pm-strip').style.transform = $('pm-strip').style.webkitTransform = 'translateX(-' + off + 'px)';
    if (panel.kind === 'eps') {
      // dia do programa com foco, ao lado do canal
      var d = $('pm-panel-day'), it = panel.items[i];
      if (d && it) d.textContent = dayLabel(dayOffset(t0(it.p)));
      // perto de uma ponta: carrega o dia anterior / seguinte (só esse)
      if (i < 4) extendDays(-1);
      else if (i > panel.items.length - 5) extendDays(1);
    }
  }

  function closePanel() {
    if (!panel) return;
    panel = null;
    var s = $('pm-strip'); if (s) s.innerHTML = '';
    var ui = $('player-ui'); if (ui && visible) ui.className = '';
  }

  function activateCard() {
    if (!panel || !panel.items) return;
    var it = panel.items[panel.i], p = it.p;
    if (panel.kind === 'prog') {
      if (ch && keyOf(it.ch) === keyOf(ch)) { closePanel(); renderFocus(); return; }
      return switchTo(it.ch);
    }
    var now = Date.now();
    if (t0(p) > now) { UI.toast('Ainda não começou (começa às ' + hm(new Date(t0(p))) + ')'); return; }
    if (t1(p) > now && (!curProg || curProg === p) && lastT && lastT.atLive) { hide(); return; }   // já está no direto
    var oldest = lastT && lastT.startAt ? lastT.startAt.getTime() : now - 7200000;
    if (t1(p) <= oldest) {
      // fora do recuo de 2 h: como na Guia, vê-se a gravação do programa (se a NOS a tiver)
      var m = p.Metadata || {};
      if (!p.ContentId) { UI.toast('Sem gravação disponível para este programa'); return; }
      log('ver gravação de "' + (m.Title || '') + '" (' + p.ContentId + ')');
      hide();
      window.ViewDetail.playProgram(p.ContentId, (it.ch.Name || '') + '  —  ' + (m.Title || ''));
      return;
    }
    var r = window.Player.seekToDate(new Date(t0(p)));
    if (r === 'clipped') UI.toast('O início já saiu do recuo (2 h): a ver desde o ponto mais antigo');
    hide();
  }

  // ---------------- mudar de canal ----------------
  function switchTo(c) {
    log('mudar para canal ' + c.Position + ' ' + c.Name + ' (' + c.AssetId + ')');
    hide();
    showChannel(c);
    try { localStorage.setItem(LAST, keyOf(c)); } catch (e) {}
    App.switchChannel(c);
  }

  // canal +/- (▲▼, CH±): o número/logótipo muda logo a cada toque, mas o canal só abre quando se pára
  // (600 ms sem toques). Abrir cada canal por onde se passa abria uma sessão Nagra por canal ->
  // "demasiadas sessões" (1007) e leitores sobrepostos (erro 3015).
  var zapTarget = null, zapTimer = null, ZAP_MS = 600;
  function step(dir) {
    // gravação / conteúdo a pedido: não há canal atual, ▲▼ não mudam de canal
    // (antes saltava para o fim da lista de canais, ex. 299 Russia Today, a meio de um filme)
    if (!ch && !zapTarget) { log('▲▼ ignorado: conteúdo a pedido, não é um canal'); return; }
    channels().then(function (list) {
      if (!list.length) return;
      var base = zapTarget || ch, i = -1;
      list.forEach(function (c, k) { if (base && keyOf(c) === keyOf(base)) i = k; });
      var n = list[(i + dir + list.length) % list.length];
      if (!n) return;
      zapTarget = n;
      showChannel(n);
      clearTimeout(zapTimer);
      zapTimer = setTimeout(function () {
        var t = zapTarget; zapTarget = null;
        if (!t || (ch && keyOf(t) === keyOf(ch))) return;
        switchTo(t);
      }, ZAP_MS);
    });
  }

  function byNumber(n) {
    return (chanList || []).filter(function (c) { return String(c.Position) === n; })[0] || null;
  }
  function renderNumber(msg) {
    var box = $('pm-number');
    if (!num && !msg) { box.className = 'hidden'; return; }
    var c = num && byNumber(num);
    box.innerHTML = badge(c ? chLogo(c) : '', num || '', msg || (c ? c.Name || '' : ''));
    box.className = '';
  }
  // logótipo do canal, numa caixa de tamanho fixo: logótipos largos ou altos encolhem lá dentro
  function chLogo(c) {
    var l = c && logoOf(c);
    return l ? '<span class="pm-num-logo"><img src="' + esc(Util.imgUrl(l)) + '" alt=""></span>' : '';
  }
  // na vertical: número (grande), logótipo, nome do canal
  function badge(logo, n, sub) {
    return '<b>' + esc(n) + '</b>' + logo + (sub ? '<small>' + esc(sub) + '</small>' : '');
  }
  // ao mudar de canal: logótipo, número e nome no canto superior direito durante uns segundos
  var chTimer = null;
  function showChannel(c) {
    clearTimeout(numTimer); num = '';
    var box = $('pm-number');
    box.innerHTML = badge(chLogo(c), String(c.Position || ''), c.Name || '');
    box.className = '';
    clearTimeout(chTimer);
    chTimer = setTimeout(function () { if (!num) box.className = 'hidden'; }, 3500);
  }
  function digit(d) {
    clearTimeout(chTimer);
    channels();   // garante a lista para mostrar o nome do canal
    if (num.length >= 4) num = '';
    num += d;
    log('número: "' + num + '"' + (chanList ? '' : ' (lista de canais ainda não carregada)'));
    renderNumber();
    clearTimeout(numTimer);
    numTimer = setTimeout(function () { commitNumber('tempo'); }, NUM_MS);
  }
  function clearNumber() { clearTimeout(numTimer); num = ''; renderNumber(); }
  function commitNumber(why) {
    clearTimeout(numTimer);
    var n = num; num = '';
    log('número "' + n + '" confirmado por ' + why);
    if (!n) return renderNumber();
    channels().then(function (list) {
      var c = byNumber(String(parseInt(n, 10)));
      if (!c) {
        log('canal ' + n + ' não existe na lista (' + list.length + ' canais)');
        renderNumber('Canal ' + n + ' indisponível');
        numTimer = setTimeout(function () { renderNumber(); }, 1800);
        return;
      }
      renderNumber();
      if (ch && keyOf(c) === keyOf(ch)) { log('canal ' + n + ' já está a tocar'); return; }
      switchTo(c);
    }, function (e) { log('lista de canais falhou: ' + (e && e.message)); renderNumber(); });
  }

  // ---------------- teclas ----------------
  function seek(sec) { window.Player.seekBy(sec); UI.playerCenter(sec < 0 ? 'rew' : 'fwd'); }

  // devolve true se a tecla foi tratada (senão a app trata: Voltar sai do player)
  function onKey(code) {
    var K = window.KEYS;
    if (code === K.STOP || code === K.EXIT) return false;
    // diagnóstico: teclas durante a escrita do número e teclas desconhecidas (ex. "Concluído" do teclado numérico)
    var known = [K.LEFT, K.RIGHT, K.UP, K.DOWN, K.ENTER, K.BACK, K.PLAY, K.PAUSE, K.PLAYPAUSE, K.REWIND, K.FF,
                 K.GREEN, K.INFO, K.CH_UP, K.CH_DOWN];
    if (num || known.indexOf(code) < 0) log('tecla ' + code + (num ? ' (número "' + num + '")' : ''));

    // número do canal
    var d = code >= 48 && code <= 57 ? code - 48 : code >= 96 && code <= 105 ? code - 96 : -1;
    if (d >= 0) { digit(String(d)); return true; }
    if (num) {
      if (code === K.ENTER || code === DONE) { commitNumber(code === DONE ? 'Concluído' : 'OK'); return true; }
      if (code === K.BACK || code === CANCEL) { clearNumber(); return true; }
    }
    if (code === DONE || code === CANCEL) return true;

    // teclas de media e cores: funcionam com ou sem menu
    if (code === K.PLAY || code === K.PAUSE || code === K.PLAYPAUSE) {
      window.Player.togglePause(); UI.playerCenter('pp'); if (visible) { renderTitle(); arm(); } return true;
    }
    if (code === K.REWIND || code === K.FF) { seek(code === K.FF ? 10 : -10); if (visible) arm(); return true; }
    if (code === K.GREEN || code === 71 /* G no PC */) { window.Player.goLive(); return true; }
    if (code === K.INFO || code === 73 /* I no PC */) { App.showPlayerLog(); return true; }
    if (code === K.CH_UP || code === K.CH_DOWN) { step(code === K.CH_UP ? 1 : -1); return true; }

    if (!visible) {
      if (code === K.BACK) return false;
      if (code === K.LEFT || code === K.RIGHT) { seek(code === K.RIGHT ? 10 : -10); return true; }
      if (code === K.UP || code === K.DOWN) { step(code === K.UP ? 1 : -1); return true; }   // canal +/-
      if (code === K.ENTER) { show('tl'); return true; }
      return true;
    }
    arm();

    // lista de qualidade aberta
    if (popup) {
      if (code === K.UP) { popup.i = Math.max(0, popup.i - 1); renderPopup(); }
      else if (code === K.DOWN) { popup.i = Math.min(popup.opts.length - 1, popup.i + 1); renderPopup(); }
      else if (code === K.ENTER) {
        var o = popup.opts[popup.i];
        closePopup();
        window.Player.setQuality(o.id);
        renderQualityBtn();
        UI.toast('Qualidade: ' + o.label);
      } else if (code === K.BACK || code === K.LEFT) closePopup();
      return true;
    }

    // faixa aberta
    if (panel) {
      if (code === K.LEFT && panel.items) { panel.i = Math.max(0, panel.i - 1); panelFocus(); }
      else if (code === K.RIGHT && panel.items) { panel.i = Math.min(panel.items.length - 1, panel.i + 1); panelFocus(); }
      else if (code === K.ENTER) activateCard();
      else if (code === K.BACK || code === K.UP) { closePanel(); renderFocus(); }
      return true;
    }

    if (code === K.BACK) { hide(); return true; }

    if (row === 'tl') {
      if (code === K.LEFT || code === K.RIGHT) seek(code === K.RIGHT ? 10 : -10);
      else if (code === K.ENTER) { window.Player.togglePause(); UI.playerCenter('pp'); renderTitle(); }
      else if (code === K.UP) { row = 'top'; renderFocus(); }
      else if (code === K.DOWN) { row = 'bottom'; renderFocus(); }
      return true;
    }
    var n = document.querySelectorAll('#player-ui .pm-' + row + ' .pm-btn').length;
    if (code === K.LEFT) idx[row] = Math.max(0, idx[row] - 1);
    else if (code === K.RIGHT) idx[row] = Math.min(n - 1, idx[row] + 1);
    else if (code === K.UP && row === 'bottom') row = 'tl';
    else if (code === K.DOWN && row === 'top') row = 'tl';
    else if (code === K.DOWN && row === 'bottom') {
      // ▼ em Programação / Episódios abre a faixa (como o OK)
      var dk = document.querySelectorAll('#player-ui .pm-bottom .pm-btn')[idx.bottom].getAttribute('data-k');
      if (dk === 'prog' || dk === 'eps') openPanel(dk);
    }
    else if (code === K.ENTER) {
      var what = document.querySelectorAll('#player-ui .pm-' + row + ' .pm-btn')[idx[row]].getAttribute('data-k');
      if (what === 'quality') openQuality();
      else if (what === 'restart') restart();
      else if (what === 'live') goLive();
      else openPanel(what);
    }
    renderFocus();
    return true;
  }

  // ícones dos botões (uma vez)
  function init() {
    var q = $('pm-quality-ic'), r = $('pm-restart-ic'), l = $('pm-live-ic');
    if (l && !l.innerHTML) l.innerHTML = IC_LIVE;
    if (q && !q.innerHTML) q.innerHTML = IC_QUALITY;
    if (r && !r.innerHTML) r.innerHTML = IC_RESTART;
  }

  return {
    // um conteúdo novo no player (ou o do player pequeno passado a ecrã inteiro).
    // O menu começa sempre fechado: só abre com OK.
    start: function (assetId, title) {
      init();
      asset = assetId; fallbackTitle = title || '';
      ch = null; sched = null; curProg = null; lastT = null; dayCache = {};
      closePopup(); closePanel();
      var my = assetId;
      if (assetId) channels().then(function (list) {
        if (asset !== my) return;
        ch = list.filter(function (c) { return c.AssetId === my || c.id === my; })[0] || null;
        if (ch) {
          // último canal visto (venha de onde vier: Guia, Início, número…) — é por ele que a app arranca
          try { localStorage.setItem(LAST, keyOf(ch)); } catch (e) {}
          loadSchedule();
        }
      }, function () {});
      hide();
    },
    timeline: function (t) { lastT = t; refreshProg(); if (visible && !panel) renderTimeline(); },
    qualityChanged: function () { renderQualityBtn(); if (popup) { popup.pref = window.Player.quality(); renderPopup(); } },
    onKey: onKey,
    show: function () { show(); },
    // ao sair do player
    reset: function () { hide(); clearNumber(); clearTimeout(zapTimer); zapTarget = null; asset = null; ch = null; sched = null; curProg = null; lastT = null; }
  };
})();
