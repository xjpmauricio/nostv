/*
 * Página de detalhe de um conteúdo (filme, série, episódio), como o "programa" da app web:
 *   GET /nodeItems/<ContentId>/detail -> { Content:{ Metadata, Images, OfferInContext, PersonalSettings, Actions } }
 *   Actions: watch (AssetId EPGE… = gravação "timewarp"), watch_trailer (AssetId CIPV…)
 *   Séries: GET /nodeitems/<series@…>/children -> temporadas; /nodeitems/<season@…>/children -> episódios
 * Reproduz com o mesmo player dos canais (Api.playbackPath(AssetId)).
 */
window.ViewDetail = (function () {
  var esc = Util.esc;
  var MONTHS = ['jan', 'fev', 'mar', 'abr', 'mai', 'jun', 'jul', 'ago', 'set', 'out', 'nov', 'dez'];

  function two(n) { return ('0' + n).slice(-2); }
  function when(iso) {   // "29/nov, 06h18"
    var d = new Date(iso); if (isNaN(d)) return '';
    return d.getDate() + '/' + MONTHS[d.getMonth()] + ', ' + two(d.getHours()) + 'h' + two(d.getMinutes());
  }
  function day(iso) { var d = new Date(iso); return isNaN(d) ? '' : two(d.getDate()) + '/' + two(d.getMonth() + 1); }

  function props(a) { var p = {}; (a.Properties || []).forEach(function (x) { p[x.Name] = x.Value; }); return p; }
  function action(c, name) {
    var a = (c.Actions || []).filter(function (x) { return x.Action === name; })[0];
    return a ? props(a) : null;
  }
  function canPlay(c) {
    var w = action(c, 'watch');
    return w && w.AssetId && !(c.PersonalSettings && c.PersonalSettings.IsPlaybackEnabled === false) ? w : null;
  }
  function image(c, type) {
    var im = (c.Images || []).filter(function (i) { return i.Type === type; })[0] || (c.Images || [])[0];
    return im ? Util.imgUrl(im.Url) : '';
  }
  function isSeries(c) { return /^series@/.test(c.ContentId || '') || c.Type === 13; }

  function detailLink(contentId) { return '/nodeItems/' + contentId + '/detail?context=default'; }

  function play(assetId, title, startTime) { App.openContent(assetId, title, startTime); }

  // gravações "timewarp" (EPGE…): o excerto começa na margem antes do programa (StartTime, ex. 1 min antes);
  // começar na hora oficial do programa (EventStartDate) em vez de mostrar o fim do programa anterior
  function startOffset(w, o) {
    if (!w || w.StreamType !== 'timewarp' || !w.StartTime || !o || !o.EventStartDate) return 0;
    var s = (new Date(o.EventStartDate).getTime() - new Date(w.StartTime).getTime()) / 1000;
    return isFinite(s) && s > 0 && s < 1800 ? s : 0;
  }
  function logPlay(title, w, o) {
    console.log('[detalhe] ver "' + title + '" ' + w.AssetId + ' (' + (w.StreamType || '?') + ', gravação desde ' +
                (w.StartTime || '?') + ', programa ' + ((o && o.EventStartDate) || '?') + ' - ' + ((o && o.EventEndDate) || '?') +
                (o && o.Source ? ', ' + o.Source : '') + ', começa em +' + startOffset(w, o) + ' s)');
  }

  // linha "Versão Original • T9 Ep2 • Star Channel HD • 29/nov, 06h18"
  function sourceLine(c) {
    var m = c.Metadata || {}, o = c.OfferInContext || {}, parts = [];
    if (o.Version) parts.push(o.Version);
    if (m.Season) parts.push('T' + m.Season + (m.Episode ? ' Ep' + m.Episode : ''));
    if (o.Source) parts.push(o.Source);
    if (o.EventStartDate) parts.push(when(o.EventStartDate));
    return parts.join(' • ');
  }
  function metaLine(c) {
    var m = c.Metadata || {}, parts = [];
    var g = (m.GenreDisplayArray || (m.GenreDisplay || '').split('|')).filter(Boolean).slice(0, 3);
    if (g.length) parts.push(g.join(', '));
    if (m.RatingDisplay) parts.push(m.RatingDisplay);
    if (m.Duration) parts.push(m.Duration + ' min');
    if (m.ReleaseYear) parts.push(m.ReleaseYear);
    return parts.join(' • ');
  }

  // link: endereço de detalhe dado pela API (ex. gravações: /v1/nodeitems/personalrecording@…/detail?context=recordings)
  function render(area, contentId, fallbackTitle, link) {
    area.innerHTML = '<h1 class="view-title">' + esc(fallbackTitle || '') + '</h1><div class="loading">A carregar…</div>';
    window.Api.raw(link || detailLink(contentId)).then(function (d) {
      var c = d.Content || d, m = c.Metadata || {}, o = c.OfferInContext || {};
      var title = m.Title || d.Title || fallbackTitle || '';
      var sub = m.SubTitle && m.SubTitle !== title ? m.SubTitle : '';
      var w = canPlay(c), tr = action(c, 'watch_trailer');
      var bg = image(c, 1);

      var buttons = '';
      if (w) buttons += '<button class="btn btn-primary focusable" data-act="watch">▶  Ver</button>';
      // filme do Videoclube por alugar/comprar: abre a janela do Videoclube (PIN de compra)
      var buy = (c.Actions || []).filter(function (a) { return /^(rent|purchase)_(tvod|bvod)$/.test(a.Action) && a.SubmitAction; })[0];
      var buyPrice = buy && ((buy.SubmitAction.Parameters || []).filter(function (p) { return p.Name === 'Price'; })[0] || {}).Value;
      if (!w && buy) buttons += '<button class="btn btn-primary focusable" data-act="buy">' + esc((buy.Name || 'Alugar') + ' ' + (buyPrice || '')) + '</button>';
      if (tr && tr.AssetId) buttons += '<button class="btn focusable" data-act="trailer">Ver trailer</button>';

      var notes = [];
      var future = o.EventStartDate && new Date(o.EventStartDate).getTime() > Date.now();
      if (!w && future) notes.push('Ainda não começou: ' + when(o.EventStartDate) + (o.Source ? ' na ' + o.Source : '') + '.');
      else if (!w && !buy) notes.push(action(c, 'watch') ?'Não incluído na tua subscrição.' :
                         (c.Providers || []).some(function (p) { return /videoclube/i.test(p.Name); })
                           ? 'Só disponível no Videoclube (não suportado nesta app).' : 'Sem gravação disponível para ver.');
      if (w && o.ExpirationDate) notes.push('Disponível até ' + day(o.ExpirationDate));

      area.innerHTML =
        '<div class="detail">' +
          (bg ? '<div class="detail-bg"><img src="' + esc(bg) + '" alt=""><div class="detail-fade"></div></div>' : '') +
          '<div class="detail-info">' +
            '<h1>' + esc(title) + '</h1>' +
            (sub ? '<div class="detail-sub">' + esc(sub) + '</div>' : '') +
            '<div class="detail-source">' + esc(sourceLine(c)) + '</div>' +
            '<div class="detail-buttons">' + buttons + '</div>' +
            (m.ImdbRating ? '<div class="detail-imdb">IMDb ' + esc(m.ImdbRating) + '</div>' : '') +
            '<div class="detail-meta">' + esc(metaLine(c)) + '</div>' +
            '<p class="detail-desc">' + esc(m.Description || '') + '</p>' +
            (notes.length ? '<div class="detail-note">' + esc(notes.join('  ·  ')) + '</div>' : '') +
          '</div>' +
          '<div class="detail-episodes"></div>' +
        '</div>';

      var bw = area.querySelector('[data-act=watch]'), bt = area.querySelector('[data-act=trailer]');
      if (bw) bw.addEventListener('click', function () {
        logPlay(title, w, o);
        play(w.AssetId, title + (m.Season ? ' — T' + m.Season + ' Ep' + m.Episode : '') + (sub ? ' · ' + sub : ''), startOffset(w, o));
      });
      if (bt) bt.addEventListener('click', function () { play(tr.AssetId, title + ' — trailer'); });
      var bb = area.querySelector('[data-act=buy]');
      if (bb) bb.addEventListener('click', function () { window.ViewStore.openItem(c.ContentId || contentId, title); });

      var first = area.querySelector('.detail-buttons .focusable');
      if (first) window.Nav.setFocus(first);

      var seriesId = isSeries(c) ? c.ContentId : c.SeriesId;
      if (seriesId) loadSeasons(area, area.querySelector('.detail-episodes'), seriesId, m.Season);
      if (!first) setTimeout(function () { if (!area.querySelector('.focused')) window.Nav.refresh(); }, 0);
    }).catch(function (e) { App.showError(area, e); });
  }

  // ---------------- séries: temporadas e episódios ----------------
  function loadSeasons(area, box, seriesId, curSeason) {
    box.innerHTML = '<h2>Episódios</h2><div class="loading">…</div>';
    window.Api.raw('/nodeitems/' + seriesId + '/children').then(function (r) {
      var seasons = (r.SubNodeItems || r || []).filter(function (s) { return s.SubNodeItemsNavLink; });
      if (!seasons.length) { box.innerHTML = ''; return; }
      var pick = seasons.length - 1;
      seasons.forEach(function (s, i) { if (curSeason && new RegExp('T' + curSeason + '$').test(s.Title || '')) pick = i; });
      box.innerHTML = '<h2>Episódios</h2><div class="subtabs season-tabs">' + seasons.map(function (s, i) {
        var t = (s.Title || '').match(/T\d+$/); t = t ? 'Temporada ' + t[0].substr(1) : s.Title;
        return '<button class="subtab focusable" data-i="' + i + '">' + esc(t) + '</button>';
      }).join('') + '</div><div class="rail-items episode-list"></div>';
      var tabs = box.querySelectorAll('.subtab'), list = box.querySelector('.episode-list');
      function show(i) {
        Array.prototype.forEach.call(tabs, function (t, k) { t.classList.toggle('active', k === i); });
        loadEpisodes(list, seasons[i]);
      }
      Array.prototype.forEach.call(tabs, function (t, k) { t.addEventListener('click', function () { show(k); }); });
      show(pick);
    }, function (e) { console.warn('[detalhe] temporadas', e.message); box.innerHTML = ''; });
  }

  function loadEpisodes(list, season) {
    list.innerHTML = '<div class="loading">…</div>';
    window.Api.raw(season.SubNodeItemsNavLink).then(function (r) {
      var eps = (r.SubNodeItems || r || []).filter(function (e) { return e.Content; });
      if (!eps.length) { list.innerHTML = '<div class="empty">Sem episódios disponíveis.</div>'; return; }
      list.innerHTML = eps.map(function (e, i) {
        var c = e.Content, m = c.Metadata || {}, o = c.OfferInContext || {};
        var ok = !(c.PersonalSettings && c.PersonalSettings.IsPlaybackEnabled === false);
        var img = (e.TileImage && e.TileImage.Url) ? Util.imgUrl(e.TileImage.Url) : image(c, 38);
        var t = (m.Episode ? 'Ep' + m.Episode + ' · ' : '') + (m.SubTitle || m.Title || e.Title || '');
        var s = (o.Source || '') + (o.EventStartDate ? ' · ' + when(o.EventStartDate) : '');
        return '<div class="card focusable' + (ok ? '' : ' unavailable') + '" data-i="' + i + '">' +
          (img ? '<img src="' + esc(img) + '" alt="">' : '<div class="card-noimg"></div>') +
          '<span class="card-title"><span class="card-t">' + esc(t) + '</span>' +
          '<span class="card-sub">' + esc(ok ? s : 'indisponível') + '</span></span></div>';
      }).join('');
      Array.prototype.forEach.call(list.querySelectorAll('.card'), function (card) {
        card.addEventListener('click', function () { playEpisode(eps[+card.getAttribute('data-i')]); });
      });
    }, function (e) { list.innerHTML = '<div class="error">' + esc(e.message) + '</div>'; });
  }

  // o item da lista não traz as ações: pede o detalhe do episódio para saber o AssetId
  function playEpisode(e) {
    var c = e.Content, m = c.Metadata || {};
    window.Api.raw(detailLink(c.ContentId)).then(function (d) {
      var dc = d.Content || d, w = canPlay(dc);
      if (!w) return UI.toast('Este episódio não está disponível para ver.');
      logPlay(m.Title || '', w, dc.OfferInContext);
      play(w.AssetId, (m.Title || '') + ' — T' + m.Season + ' Ep' + m.Episode + (m.SubTitle ? ' · ' + m.SubTitle : ''),
           startOffset(w, dc.OfferInContext));
    }, function (err) { UI.toast('Erro: ' + err.message); });
  }

  return {
    // vê já a gravação de um programa (ex. da faixa Episódios do player), sem passar pela página de detalhe
    playProgram: function (contentId, title) {
      window.Api.raw(detailLink(contentId)).then(function (d) {
        var c = d.Content || d, w = canPlay(c), o = c.OfferInContext;
        if (!w) return UI.toast('Sem gravação disponível para este programa');
        logPlay(title || '', w, o);
        play(w.AssetId, title, startOffset(w, o));
      }, function (err) { UI.toast('Erro: ' + err.message); });
    },

    // abre o detalhe numa subvista (Voltar regressa à lista)
    open: function (contentId, title, link) {
      App.pushView(function (area) { render(area, contentId, title, link || null); });
    }
  };
})();
