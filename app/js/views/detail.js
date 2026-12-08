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
    if (!a) return null;
    var p = props(a);
    // onde a NOS quer o ponto de visualização ("Continuar a ver"): POST { Bookmark: s }
    p.BookmarkLink = (a.Links && a.Links.BookmarkSubmitLink) || '';
    return p;
  }
  // retoma onde se parou (LastBookmark, s), como a web; perto do fim (ou sem ponto) começa do início
  function resumeAt(c, w, o) {
    var lb = (c.PersonalSettings && c.PersonalSettings.LastBookmark) || 0;
    var dur = ((c.Metadata && c.Metadata.Duration) || 0) * 60;
    if (lb > 30 && (!dur || lb < dur - 120)) {
      UI.toast('A continuar de ' + clock(lb));
      return lb;
    }
    return startOffset(w, o);
  }
  function clock(s) {
    s = Math.floor(s); var h = Math.floor(s / 3600), m = Math.floor(s / 60) % 60, x = s % 60;
    return (h ? h + ':' + two(m) : m) + ':' + two(x);
  }
  function playOpts(w) { return w && w.BookmarkLink ? { bookmark: w.BookmarkLink } : null; }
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

  // fecha a janela de detalhe antes (o foco volta ao card, e é para lá que se regressa ao sair do leitor)
  function play(assetId, title, startTime, opts) { closeDetail(); App.openContent(assetId, title, startTime, opts); }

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

  // ---------- janela de detalhe (como a app web e a janela do Videoclube) ----------
  // Abre por cima da página (Início, Explorar, Pesquisa, Guia…); ✕ ou Voltar fecha e o foco volta ao card.
  var dlg = null;   // { el, back, prevClose }
  function closeDetail(silent) {
    if (!dlg) return false;
    var d = dlg; dlg = null;
    if (d.el.parentNode) d.el.parentNode.removeChild(d.el);
    App._closeSide = d.prevClose;
    if (!silent) {
      if (d.back && document.body.contains(d.back)) window.Nav.setFocus(d.back); else window.Nav.refresh();
    }
    return true;
  }
  function openDetail(contentId, title, link) {
    // outro detalhe a partir deste (ex. Relacionados): substitui a janela, o foco volta ao card original
    var back = dlg ? dlg.back : window.Nav.current();
    var prevClose = dlg ? dlg.prevClose : App._closeSide;
    closeDetail(true);
    // vindo da janela do Videoclube (Relacionados): substitui-a; o foco volta ao cartão do Videoclube
    if (window.ViewStore.isModalOpen()) { back = window.ViewStore.backEl() || back; window.ViewStore.close(true); }
    var el = document.createElement('div');
    el.className = 'modal open detail-modal';
    el.innerHTML = '<div class="modal-panel">' + topBar(title || '') + '<div class="loading">A carregar…</div></div>';
    document.getElementById('screen-main').appendChild(el);
    dlg = { el: el, back: back, prevClose: prevClose };
    App._closeSide = function () { closeDetail(); };
    var panel = el.querySelector('.modal-panel');
    panel.addEventListener('scroll', function () { el.classList.toggle('scrolled', panel.scrollTop > 380); });
    panel.querySelector('.modal-close').addEventListener('click', function () { closeDetail(); });
    window.Nav.setFocus(panel.querySelector('.modal-close'));
    render(panel, contentId, title, link);
  }
  // barra de cima da janela: o ✕ fica sempre à vista; ao descer, aparece o título (como na web)
  function topBar(title) {
    return '<div class="modal-top"><span class="modal-top-t">' + esc(title) + '</span>' +
      '<button class="modal-close focusable" data-act="close">✕</button></div>';
  }
  // botões do topo da janela: ao focá-los, volta a mostrar a imagem (a janela pode ter descido)
  function topOnFocus(panel) {
    Array.prototype.forEach.call(panel.querySelectorAll('.modal-close, .modal-main .focusable, .modal-round .focusable'), function (b) {
      b._onNavFocus = function () { panel.scrollTop = 0; };
    });
  }

  // link: endereço de detalhe dado pela API (ex. gravações: /v1/nodeitems/personalrecording@…/detail?context=recordings)
  function render(area, contentId, fallbackTitle, link, focusAct) {
    var mine = dlg;
    window.Api.raw(link || detailLink(contentId)).then(function (d) {
      if (dlg !== mine) return;   // entretanto fechou-se ou abriu-se outra
      var c = d.Content || d, m = c.Metadata || {}, o = c.OfferInContext || {};
      var title = m.Title || d.Title || fallbackTitle || '';
      // a NOS às vezes põe só o ano no subtítulo ("Prod Year 2002"): não é um subtítulo
      var sub = m.SubTitle && m.SubTitle !== title && !/^Prod Year \d+$/i.test(m.SubTitle) ? m.SubTitle : '';
      var w = canPlay(c), tr = action(c, 'watch_trailer');
      var bg = image(c, 1);

      // ponto onde ficou (como na web: "Continuar a ver", barra de progresso e "Ver do início")
      var lb = (c.PersonalSettings && c.PersonalSettings.LastBookmark) || 0, dur = (m.Duration || 0) * 60;
      var resume = w && lb > 30 && (!dur || lb < dur - 120);

      var buttons = '';
      if (w) buttons += '<button class="btn btn-primary focusable" data-act="watch">' + (resume ? 'Continuar a ver' : 'Ver') + '</button>';
      // filme do Videoclube para alugar/comprar: abre a janela do Videoclube (PIN de compra); com o filme
      // já alugado a web mostra "Comprar" ao lado, em botão só com contorno
      var buy = (c.Actions || []).filter(function (a) { return /^(rent|purchase)_(tvod|bvod)$/.test(a.Action) && a.SubmitAction; })[0];
      var buyPrice = buy && ((buy.SubmitAction.Parameters || []).filter(function (p) { return p.Name === 'Price'; })[0] || {}).Value;
      if (buy) buttons += '<button class="btn ' + (w ? 'btn-outline' : 'btn-primary') + ' focusable" data-act="buy">' +
        esc((buy.Name || 'Alugar') + ' ' + (buyPrice || '')) + '</button>';
      // botões redondos como na web: Ver do início, Ver trailer e Ver mais tarde
      var later = (c.Actions || []).filter(function (a) { return /^(remove_)?watch_later$/.test(a.Action) && a.SubmitAction; })[0];
      var round = '';
      if (resume) round += '<button class="round-btn focusable" data-act="restart"><span class="round-ic">↺</span>Ver do início</button>';
      if (tr && tr.AssetId) round += '<button class="round-btn focusable" data-act="trailer"><span class="round-ic">▶</span>Ver trailer</button>';
      if (later) round += '<button class="round-btn focusable" data-act="later"><span class="round-ic">' +
        (later.Action === 'remove_watch_later' ? '✓' : '+') + '</span>' + esc(later.Name || 'Ver mais tarde') + '</button>';

      var notes = [];
      var future = o.EventStartDate && new Date(o.EventStartDate).getTime() > Date.now();
      if (!w && future) notes.push('Ainda não começou: ' + when(o.EventStartDate) + (o.Source ? ' na ' + o.Source : '') + '.');
      else if (!w && !buy) notes.push(action(c, 'watch') ?'Não incluído na tua subscrição.' :
                         (c.Providers || []).some(function (p) { return /videoclube/i.test(p.Name); })
                           ? 'Só disponível no Videoclube (não suportado nesta app).' : 'Sem gravação disponível para ver.');
      if (w && o.ExpirationDate) notes.push('Disponível até ' + day(o.ExpirationDate));

      area.innerHTML =
        topBar(title) +
        '<div class="modal-hero">' + (bg ? '<img src="' + esc(bg) + '" alt="">' : '') + '<div class="modal-fade"></div>' +
          '<div class="modal-head">' +
            '<h1>' + esc(title) + '</h1>' +
            (sub ? '<div class="detail-sub">' + esc(sub) + '</div>' : '') +
            '<div class="detail-source">' + esc(sourceLine(c)) + '</div>' +
            (resume && dur ? '<div class="modal-prog"><i style="width:' + Math.min(100, Math.round(lb / dur * 100)) + '%"></i></div>' : '') +
            '<div class="modal-main">' + buttons + '</div>' +
            (round ? '<div class="modal-round">' + round + '</div>' : '') +
          '</div>' +
        '</div>' +
        '<div class="modal-body">' +
          (m.ImdbRating ? '<span class="detail-imdb"><b class="imdb-logo">IMDb</b>' + esc(m.ImdbRating) + '</span>' : '') +
          '<div class="detail-meta">' + esc(metaLine(c)) + '</div>' +
          '<p class="detail-desc">' + esc(m.Description || '') + '</p>' +
          (notes.length ? '<div class="detail-note">' + esc(notes.join('  ·  ')) + '</div>' : '') +
          '<div class="detail-avail"></div>' +
          '<div class="detail-episodes"></div>' +
          '<div class="detail-more"></div>' +
        '</div>';

      function on(act, fn) {
        var b = area.querySelector('[data-act=' + act + ']');
        if (b) b.addEventListener('click', function () { fn(b); });
      }
      on('close', function () { closeDetail(); });
      on('watch', function () {
        logPlay(title, w, o);
        play(w.AssetId, title + (m.Season ? ' — T' + m.Season + ' Ep' + m.Episode : '') + (sub ? ' · ' + sub : ''),
             resumeAt(c, w, o), playOpts(w));
      });
      on('restart', function () {
        logPlay(title, w, o);
        play(w.AssetId, title + (m.Season ? ' — T' + m.Season + ' Ep' + m.Episode : '') + (sub ? ' · ' + sub : ''),
             startOffset(w, o), playOpts(w));
      });
      on('trailer', function () { play(tr.AssetId, title + ' — trailer'); });
      on('buy', function () { closeDetail(); window.ViewStore.openItem(c.ContentId || contentId, title); });
      on('later', function (b) {
        b.disabled = true;
        window.Api.raw(later.SubmitAction.Path, { method: 'POST', body: later.SubmitAction.Parameters || [] }).then(function () {
          UI.toast(later.Action === 'remove_watch_later' ? 'Removido de "Ver mais tarde".' : 'Adicionado a "Ver mais tarde".');
          render(area, contentId, fallbackTitle, link, 'later');   // o botão passa a "Remover…" / "Ver mais tarde"
        }, function (e) { b.disabled = false; UI.toast('Não foi possível: ' + e.message); });
      });
      topOnFocus(area);

      var first = (focusAct && area.querySelector('[data-act=' + focusAct + ']')) ||
                  area.querySelector('.modal-main .focusable') || area.querySelector('.modal-round .focusable') ||
                  area.querySelector('.modal-close');
      window.Nav.setFocus(first);

      var seriesId = isSeries(c) ? c.ContentId : c.SeriesId;
      if (seriesId) loadSeasons(area, area.querySelector('.detail-episodes'), seriesId, m.Season);
      // tabs "Episódios / Elenco / Relacionados" como na web (secções do GridItemsLink do conteúdo)
      var grid = c.GridItemsLink || d.GridItemsLink;
      if (grid) loadMore(area.querySelector('.detail-more'), grid, !!seriesId,
                         { box: area.querySelector('.detail-avail'), c: c, title: title });
    }).catch(function (e) {
      if (dlg !== mine) return;
      var closeBtn = topBar(fallbackTitle || '');
      // algumas séries recomendadas (ex. "Friends" no Top 10 IMDB) não têm página de detalhe na NOS
      // (404 — a app web também falha). As temporadas existem: mostra-as em vez do erro.
      if (/^series@/.test(contentId || '') && e && e.status === 404) {
        console.warn('[detalhe] série sem detalhe na NOS (' + contentId + '): só temporadas');
        area.innerHTML = closeBtn + '<div class="modal-body detail-plain"><h1>' + esc(fallbackTitle || '') + '</h1>' +
          '<div class="detail-note">A NOS não tem a ficha desta série. Escolhe um episódio.</div>' +
          '<div class="detail-episodes"></div></div>';
        loadSeasons(area, area.querySelector('.detail-episodes'), contentId, null);
      } else {
        area.innerHTML = closeBtn + '<div class="modal-body detail-plain"><div class="error">Erro: ' + esc(e.message) + '</div></div>';
      }
      area.querySelector('.modal-close').addEventListener('click', function () { closeDetail(); });
      topOnFocus(area);
      window.Nav.setFocus(area.querySelector('.modal-close'));
    });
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

  // ---------------- Elenco / Relacionados (e Episódios), como as tabs da app web ----------------
  //   GET <Content.GridItemsLink> -> [{ Title:"Disponível em", Type:30 }, { Title:"Elenco", Type:10, SubNodeItems:[pessoas] },
  //                                   { Title:"Relacionados", Type:15, SubNodeItems:[conteúdos] }, { Title:"Episódios", … }]
  //   pessoa: { NodeItemId:"person@…", Type:11, Title, TileImage(foto), GridItemsLink -> [{ Title:"Aparece em", SubNodeItems }] }
  var CAST_MAX = 30;   // há filmes com ~100 nomes: na TV mostra-se os primeiros (a web também começa pelos principais)
  function isPerson(it) { return it.Type === 11 || /^person@/.test(it.NodeItemId || ''); }

  function personCard(p, i) {
    var img = p.TileImage && p.TileImage.Url ? Util.imgUrl(p.TileImage.Url) : '';
    // como na web: a foto ao centro e a mesma foto desfocada a encher os lados
    return '<div class="card person focusable" data-i="' + i + '">' +
      '<span class="person-pic">' +
        (img ? '<span class="person-blur" style="background-image:url(\'' + esc(img) + '\')"></span><img src="' + esc(img) + '" alt="">'
             : '<span class="person-none">' + esc((p.Title || '?').charAt(0)) + '</span>') +
      '</span><span class="card-title"><span class="card-t">' + esc(p.Title || '') + '</span></span></div>';
  }

  // mostra uma secção (pessoas ou conteúdos) numa grelha
  function fillSection(el, items) {
    var people = items.filter(isPerson);
    if (people.length) {
      people = people.slice(0, CAST_MAX);
      el.innerHTML = people.map(personCard).join('');
      Array.prototype.forEach.call(el.querySelectorAll('.person'), function (card) {
        // a página da pessoa abre por baixo: fecha primeiro a janela do filme
        card.addEventListener('click', function () {
          closeDetail(true); window.ViewStore.close(true);
          openPerson(people[+card.getAttribute('data-i')]);
        });
      });
      return;
    }
    var list = items.filter(function (it) { return it.Content; });
    el.innerHTML = list.length ? list.map(window.ViewHome.cardHtml).join('') : '<div class="empty">Sem conteúdos.</div>';
    App.bindContentClicks(el, '.card');
  }

  // ---------------- "Disponível em" + "Ver mais" (formas de ver), como na app web ----------------
  //   secção Type 30 do GridItemsLink: Content.Providers [{ ProviderId, Name, Images(logo), Metadata:{ QualityVersion,
  //   UtcDateTimeStart, IsPlayable } }] e ActionsLink -> waystowatch: [{ Action:"version_aggregation", Name:"Versão
  //   Original", SubActions:[ watch (gravação de um canal) | rent_tvod/purchase_tvod (Videoclube) | go_to_channel_… ] }]
  var QUALITY = { 1: 'SD', 2: 'HD', 3: '4K' };   // igual à web (QualityVersion)
  function provLogo(p) {
    var im = p && (p.Images || []).filter(function (i) { return i.Type === 16; })[0];
    return im ? '<img src="' + esc(Util.imgUrl(im.Url)) + '" alt="' + esc(p.Name || '') + '">'
              : '<b>' + esc((p && p.Name) || '') + '</b>';
  }
  function showAvail(ctx, sec) {
    var provs = (sec.Content && sec.Content.Providers) || [];
    if (!ctx.box || !provs.length) return;
    var shown = provs.slice(0, 2), extra = provs.length - shown.length;
    // como na web, a caixa inteira é o botão (assim ▼ dos botões de cima chega lá: um "Ver mais"
    // sozinho na ponta direita ficava longe e o comando saltava-o)
    var tag = sec.ActionsLink ? 'button' : 'div';
    ctx.box.innerHTML = '<h2>Disponível em</h2><' + tag + ' class="avail-box' + (sec.ActionsLink ? ' avail-more focusable' : '') + '">' +
      shown.map(function (p) { return '<span class="avail-logo">' + provLogo(p) + '</span>'; }).join('') +
      (extra > 0 ? '<span class="avail-extra">+' + extra + '</span>' : '') +
      (sec.ActionsLink ? '<span class="avail-link">Ver mais</span>' : '') + '</' + tag + '>';
    var more = ctx.box.querySelector('.avail-more');
    if (more) more.addEventListener('click', function () { openWays(sec.ActionsLink, provs, ctx); });
  }

  // painel lateral "Disponível em": por versão, uma linha por forma de ver (canal + data, Videoclube + preço)
  function openWays(link, provs, ctx) {
    var back = window.Nav.current(), prevClose = App._closeSide;
    var el = document.createElement('div');
    el.className = 'modal open side-modal ways-modal';
    el.innerHTML = '<div class="side-panel"><h1>Disponível em</h1><div class="ways-body"><div class="loading">A carregar…</div></div></div>';
    document.getElementById('screen-main').appendChild(el);
    function close() {
      if (el.parentNode) el.parentNode.removeChild(el);
      App._closeSide = prevClose;
      if (back && document.body.contains(back)) window.Nav.setFocus(back); else window.Nav.refresh();
    }
    App._closeSide = close;
    var body = el.querySelector('.ways-body');
    function prov(id) { return provs.filter(function (p) { return p.ProviderId === id; })[0] || null; }
    window.Api.raw(link).then(function (list) {
      var groups = (list || []).map(function (g) {
        return g.Action === 'version_aggregation' ? g : { Name: '', SubActions: [g] };
      });
      var rows = [], html = '';
      groups.forEach(function (g) {
        var subs = (g.SubActions || []).filter(function (a) {
          return a.Action === 'watch' || /^(rent|purchase)_(tvod|bvod)$/.test(a.Action) || /subscription/.test(a.Action);
        });
        if (!subs.length) return;
        if (g.Name) html += '<h2>' + esc(g.Name) + '</h2>';
        subs.forEach(function (a) {
          var pp = props(a), p = prov(pp.ProviderId), md = (p && p.Metadata) || {};
          var price = ((a.SubmitAction && a.SubmitAction.Parameters) || []).filter(function (x) { return x.Name === 'Price'; })[0];
          var label = a.Name + (price ? ' ' + price.Value : '');
          var can = a.Action === 'watch' || !!a.SubmitAction;   // "Ativar canal": não há como na TV
          rows.push({ a: a, pp: pp, md: md });
          html += '<button class="ways-row focusable' + (can ? '' : ' off') + '" data-i="' + (rows.length - 1) + '">' +
            '<span class="ways-logo">' + (p ? provLogo(p) : '<b>' + esc(pp.ChannelName || '') + '</b>') + '</span>' +
            '<span class="ways-info"><b>' + esc(QUALITY[md.QualityVersion] || '') + '</b>' +
              (md.UtcDateTimeStart && a.Action === 'watch' ? '<small>' + esc(when(md.UtcDateTimeStart)) + '</small>' : '') + '</span>' +
            '<span class="ways-act">' + esc(label) + '</span></button>';
        });
      });
      body.innerHTML = html || '<div class="empty">Sem outras formas de ver.</div>';
      Array.prototype.forEach.call(body.querySelectorAll('.ways-row'), function (b) {
        b.addEventListener('click', function () {
          var r = rows[+b.getAttribute('data-i')];
          if (r.a.Action === 'watch' && r.pp.AssetId) {
            // gravação de um canal: começa na hora do programa (o excerto tem uma margem antes)
            var off = 0;
            if (r.pp.StartTime && r.md.UtcDateTimeStart) {
              off = (new Date(r.md.UtcDateTimeStart).getTime() - new Date(r.pp.StartTime).getTime()) / 1000;
              if (!(off > 0 && off < 1800)) off = 0;
            }
            close();
            var bl = r.a.Links && r.a.Links.BookmarkSubmitLink;
            play(r.pp.AssetId, ctx.title, off, bl ? { bookmark: bl } : null);
          } else if (r.a.SubmitAction) {
            // alugar/comprar: a janela do Videoclube trata do PIN de compra
            close();
            closeDetail();   // a janela do Videoclube substitui a do detalhe
            window.ViewStore.openItem(ctx.c.ContentId, ctx.title);
          } else {
            UI.toast('Ativar canais não está disponível nesta app.');
          }
        });
      });
      var first = body.querySelector('.ways-row:not(.off)') || body.querySelector('.ways-row');
      if (first) window.Nav.setFocus(first);
    }, function (e) { body.innerHTML = '<div class="error">' + esc(e.message) + '</div>'; });
  }

  function loadMore(box, link, hasSeasons, ctx) {
    window.Api.raw(link).then(function (r) {
      var provSec = (r.SubNodeItems || r || []).filter(function (s) { return s.Type === 30; })[0];
      if (provSec && ctx) showAvail(ctx, provSec);
      var secs = (r.SubNodeItems || r || []).filter(function (s) {
        if (s.Type === 30 || s.IsHidden) return false;                 // "Disponível em" (outra coisa)
        if (hasSeasons && /epis[oó]dio/i.test(s.Title || '')) return false;   // já há a lista por temporada
        return (s.SubNodeItems || []).length > 0;
      });
      if (!secs.length) { box.innerHTML = ''; return; }
      box.innerHTML = '<div class="subtabs more-tabs">' + secs.map(function (s, i) {
        return '<button class="subtab focusable" data-i="' + i + '">' + esc(s.Title) + '</button>';
      }).join('') + '</div><div class="card-grid more-grid"></div>';
      var tabs = box.querySelectorAll('.subtab'), grid = box.querySelector('.more-grid');
      function show(i) {
        Array.prototype.forEach.call(tabs, function (t, k) { t.classList.toggle('active', k === i); });
        fillSection(grid, secs[i].SubNodeItems);
      }
      Array.prototype.forEach.call(tabs, function (t, k) { t.addEventListener('click', function () { show(k); }); });
      show(0);
    }, function (e) { console.warn('[detalhe] elenco/relacionados', e.message); box.innerHTML = ''; });
  }

  // página de uma pessoa (do Elenco): foto, nome e "Aparece em" (a web não mostra as funções; os
  // códigos Topic.Roles não têm significado documentado, por isso não se mostram)
  function openPerson(p) {
    App.pushView(function (area) {
      var img = p.TileImage && p.TileImage.Url ? Util.imgUrl(p.TileImage.Url) : '';
      area.innerHTML =
        '<div class="person-head">' +
          (img ? '<img src="' + esc(img) + '" alt="">' : '') +
          '<div><h1>' + esc(p.Title || '') + '</h1></div>' +
        '</div><div class="person-body"><div class="loading">A carregar…</div></div>';
      var body = area.querySelector('.person-body');
      if (!p.GridItemsLink) { body.innerHTML = ''; return; }
      window.Api.raw(p.GridItemsLink).then(function (r) {
        var secs = (r.SubNodeItems || r || []).filter(function (s) { return (s.SubNodeItems || []).length; });
        if (!secs.length) { body.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }
        body.innerHTML = secs.map(function (s, i) {
          return '<h2>' + esc(s.Title) + '</h2><div class="card-grid" data-i="' + i + '"></div>';
        }).join('');
        Array.prototype.forEach.call(body.querySelectorAll('.card-grid'), function (g) {
          fillSection(g, secs[+g.getAttribute('data-i')].SubNodeItems);
        });
        var first = body.querySelector('.focusable');
        if (first) window.Nav.setFocus(first);
      }, function (e) { App.showError(body, e); });
    });
  }

  // o item da lista não traz as ações: pede o detalhe do episódio para saber o AssetId
  function playEpisode(e) {
    var c = e.Content, m = c.Metadata || {};
    window.Api.raw(detailLink(c.ContentId)).then(function (d) {
      var dc = d.Content || d, w = canPlay(dc);
      if (!w) return UI.toast('Este episódio não está disponível para ver.');
      logPlay(m.Title || '', w, dc.OfferInContext);
      play(w.AssetId, (m.Title || '') + ' — T' + m.Season + ' Ep' + m.Episode + (m.SubTitle ? ' · ' + m.SubTitle : ''),
           resumeAt(dc, w, dc.OfferInContext), playOpts(w));
    }, function (err) { UI.toast('Erro: ' + err.message); });
  }

  return {
    // vê já a gravação de um programa (ex. da faixa Episódios do player), sem passar pela página de detalhe
    playProgram: function (contentId, title) {
      window.Api.raw(detailLink(contentId)).then(function (d) {
        var c = d.Content || d, w = canPlay(c), o = c.OfferInContext;
        if (!w) return UI.toast('Sem gravação disponível para este programa');
        logPlay(title || '', w, o);
        play(w.AssetId, title, resumeAt(c, w, o), playOpts(w));
      }, function (err) { UI.toast('Erro: ' + err.message); });
    },

    // abre o detalhe numa janela de diálogo por cima da página (✕ / Voltar fecha)
    open: function (contentId, title, link) { openDetail(contentId, title, link || null); },
    isOpen: function () { return !!dlg; },
    // partes da janela partilhadas com a do Videoclube (igual na app web)
    topBar: topBar, topOnFocus: topOnFocus,
    loadMore: function (box, link, availBox, c, title) { loadMore(box, link, false, { box: availBox, c: c, title: title }); },
    close: function () { return closeDetail(); }
  };
})();
