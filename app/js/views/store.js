/*
 * "Videoclube", como na app web:
 *   GET /store/v2/root/items              -> separadores [{ Title, SubNodeItemsNavLink:/store/<cat>/children/items }]
 *   separador                             -> { SubNodeItems:[ filas {Title, SubNodeItemsNavLink} ] }
 *   fila                                  -> { SubNodeItems:[ filmes {Content:{Offerings:[{Price,PurchaseType}]}}
 *                                                          | pastas {Title, TileImage, SubNodeItemsNavLink} ] }
 * Cartazes verticais com o preço por baixo; pastas (géneros, realizadores…) abrem uma grelha.
 * OK num filme abre uma janela por cima (como a app web) com as ações do detalhe:
 *   GET /nodeItems/<ContentId>/detail -> Content.Actions:
 *     watch (já alugado/comprado), rent_tvod/purchase_tvod (… "Alugar €9,99"), watch_trailer, watch_later
 *   Alugar/Comprar: PIN de compra -> POST /households/me/pins/purchase/validate {Code}
 *                   -> POST <SubmitAction.Path> com SubmitAction.Parameters (igual à app web)
 *   Ver mais tarde: POST <SubmitAction.Path> sem parâmetros.
 */
window.ViewStore = (function () {
  var esc = Util.esc;
  var GRID_TOP = 60;
  var PIN_LEN = 4;
  var BUY = /^(rent|purchase)_(tvod|bvod)$/;          // ações pagas (pedem PIN de compra)
  var LIST = /^(watch_later|remove_watch_later)$/;     // lista "Ver mais tarde"

  function itemsOf(d) {
    if (Array.isArray(d)) return d;
    return (d && (d.SubNodeItems || d.Items || d.items)) || [];
  }
  function visible(list) { return list.filter(function (n) { return n && !n.IsHidden && !n.IsAdult; }); }
  function withTop(link, n) {
    if (/[?&]top=\d+/i.test(link)) return link.replace(/([?&]top=)\d+/i, '$1' + n);
    return link + (link.indexOf('?') < 0 ? '?' : '&') + 'top=' + n;
  }
  function focusIn(area) {
    var cur = window.Nav.current();
    if (cur && document.body.contains(cur) && cur.offsetParent !== null) return;
    var first = area.querySelector('.focusable');
    if (first) window.Nav.setFocus(first);
  }

  // "€9,99" / "€14"
  function money(p) {
    if (p == null || isNaN(p)) return '';
    return '€' + (Math.round(p * 100) % 100 ? p.toFixed(2).replace('.', ',') : String(Math.round(p)));
  }
  // preço mostrado no cartaz: o do aluguer (PurchaseType 1); sem aluguer, o mais barato
  function cardPrice(c) {
    if (c && c.PersonalSettings && c.PersonalSettings.IsSubscribed) return '';   // pack já subscrito
    var offs = ((c && c.Offerings) || []).filter(function (o) { return o.Price > 0; });
    var rent = offs.filter(function (o) { return o.PurchaseType === 1 && o.Price != null; });
    var list = (rent.length ? rent : offs).map(function (o) { return o.Price; }).filter(function (p) { return p != null; });
    return list.length ? money(Math.min.apply(null, list)) : '';
  }
  function poster(n) {
    var c = n.Content || {};
    var im = (c.Images || []).filter(function (i) { return i.Type === 21; })[0];
    var u = (im && im.Url) || (n.TileImage && n.TileImage.Url) || '';
    return u ? Util.imgUrl(u) : '';
  }

  // cartazes (filmes com preço, pastas com o nome)
  function postersHtml(nodes) {
    return nodes.map(function (n, i) {
      var img = poster(n), c = n.Content;
      var title = n.Title || (c && c.Metadata && c.Metadata.Title) || '';
      // (nas listas o IsPlaybackEnabled vem sempre true; o estado real só vem no detalhe)
      // alugado/comprado ("Alugueres e compras"): como na web, ▶ no cartaz e "Expira em 5h" em vez do preço
      var exp = c && c.PersonalSettings && c.PersonalSettings.Disclaimers && c.PersonalSettings.Disclaimers.Expiration;
      var label = exp || (c ? cardPrice(c) : title);
      return '<div class="card poster focusable' + (c ? '' : ' folder') + '" data-i="' + i + '">' +
        (img ? '<img src="' + esc(img) + '" alt="">' : '<div class="card-noimg poster-noimg">' + esc(title) + '</div>') +
        (exp ? '<span class="card-play"></span>' : '') +
        '<span class="poster-label">' + esc(label || title) + '</span></div>';
    }).join('');
  }
  function bindPosters(el, nodes) {
    Array.prototype.forEach.call(el.querySelectorAll('.poster'), function (p) {
      p.addEventListener('click', function () {
        var n = nodes[+p.getAttribute('data-i')];
        // pack (ex. "AMC SELEKT" em Packs ativos): abre a página do pack, com as filas dele
        if (n.Content && /^svod@/.test(n.Content.ContentId || '') && n.SubNodeItemsNavLink) openPage(n);
        else if (n.Content) openItem(n.Content.ContentId, n.Title, n.DetailNodeItemNavLink);
        else if (n.SubNodeItemsNavLink) openGrid(n);
      });
    });
  }
  function fill(el, list, area, more) {
    var nodes = visible(list).filter(function (n) { return n.Content || n.SubNodeItemsNavLink; });
    if (!nodes.length) return false;
    el.innerHTML = postersHtml(nodes) +
      (more ? '<div class="card poster more focusable"><div class="card-noimg poster-noimg more-box">Ver tudo  ›</div>' +
              '<span class="poster-label">' + esc(more.Title) + '</span></div>' : '');
    bindPosters(el, nodes);
    var m = el.querySelector('.more');
    if (m) m.addEventListener('click', function () { openGrid(more); });
    focusIn(area);
    return true;
  }

  function openGrid(node) { App.pushView(function (area) { renderGrid(area, node); }); }
  function openPage(node) {
    App.pushView(function (area) {
      area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="explore-body"></div>';
      renderTab(area.querySelector('.explore-body'), node, area);
    });
  }

  // fila do Início com itens da loja ("Alugueres e compras", "Packs ativos"): cartazes como no Videoclube;
  // fila vazia traz um item "placeholder@…" só com o texto explicativo
  function homeRail(el, list) {
    var tips = list.filter(function (n) { return /^placeholder@/.test(n.NodeItemId || ''); });
    var rail = el.parentNode;
    if (rail) rail.className += ' poster-rail';
    if (fill(el, list.filter(function (n) { return tips.indexOf(n) < 0; }), el)) return true;
    if (!tips.length) return false;
    if (rail) rail.className = rail.className.replace(' poster-rail', '');
    el.innerHTML = tips.map(function (t) {
      return '<div class="rail-tip"><span class="rail-tip-ic">i</span>' + esc(t.SubTitle || t.Title || '') + '</div>';
    }).join('');
    return true;
  }

  function renderGrid(area, node) {
    area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="loading">A carregar…</div>';
    window.Api.raw(withTop(node.SubNodeItemsNavLink, GRID_TOP)).then(function (d) {
      area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="card-grid poster-grid"></div>';
      if (!fill(area.querySelector('.card-grid'), itemsOf(d), area)) {
        area.querySelector('.card-grid').innerHTML = '<div class="empty">Sem conteúdos.</div>';
      }
    }).catch(function (e) { App.showError(area, e); });
  }

  // separador extra (não existe na app web): a mesma lista da fila "Alugueres e compras" do Início
  var RENTALS = { Title: 'Alugueres Ativos', _rentals: true,
                  SubNodeItemsNavLink: '/store/vodcategory.personal@rentedbought/children/items?expand=conditional' };

  function renderRentals(body, area) {
    body.innerHTML = '<div class="loading">A carregar…</div>';
    var token = body._token = {};
    window.Api.raw(withTop(RENTALS.SubNodeItemsNavLink, GRID_TOP)).then(function (d) {
      if (body._token !== token) return;
      var list = itemsOf(d);
      body.innerHTML = '<div class="card-grid poster-grid"></div>';
      var el = body.firstChild;
      if (fill(el, list.filter(function (n) { return !/^placeholder@/.test(n.NodeItemId || ''); }), area)) return;
      var tip = list.filter(function (n) { return /^placeholder@/.test(n.NodeItemId || ''); })[0];
      el.innerHTML = '<div class="rail-tip"><span class="rail-tip-ic">i</span>' +
        esc('Não tens alugueres ativos. ' + ((tip && tip.SubTitle) || '')) + '</div>';
    }).catch(function (e) { if (body._token === token) App.showError(body, e); });
  }

  // filas de um separador
  function renderTab(body, node, area) {
    if (node._rentals) return renderRentals(body, area);
    body.innerHTML = '<div class="loading">A carregar…</div>';
    var token = body._token = {};
    window.Api.raw(node.SubNodeItemsNavLink).then(function (d) {
      if (body._token !== token) return;
      var rails = visible(itemsOf(d));
      if (!rails.length) { body.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }
      // separador que já é uma lista de filmes (sem filas)
      if (rails[0].Content) {
        body.innerHTML = '<div class="card-grid poster-grid"></div>';
        return fill(body.firstChild, rails, area);
      }
      body.innerHTML = '';
      rails.forEach(function (s) {
        var rail = document.createElement('div');
        rail.className = 'rail poster-rail';
        rail.innerHTML = '<h2>' + esc(s.Title) + '</h2><div class="rail-items"><div class="loading">…</div></div>';
        body.appendChild(rail);
        var el = rail.querySelector('.rail-items');
        var drop = function () { if (rail.parentNode) rail.parentNode.removeChild(rail); };
        if (!s.SubNodeItemsNavLink) return drop();
        window.Api.raw(s.SubNodeItemsNavLink).then(function (r) {
          if (body._token !== token) return;
          var list = itemsOf(r);
          if (!fill(el, list, area, list.length >= 12 ? s : null)) drop();
        }, function (e) { console.warn('[videoclube] fila', s.Title, e.message); drop(); });
      });
    }).catch(function (e) { App.showError(body, e); });
  }

  // =================== janela do filme ===================
  var modal = null;      // { el, contentId, title, link, back (foco a repor), pin }

  function props(a) { var p = {}; (a.Properties || []).forEach(function (x) { p[x.Name] = x.Value; }); return p; }
  function param(a, name) {
    var ps = (a.SubmitAction && a.SubmitAction.Parameters) || [];
    var x = ps.filter(function (p) { return p.Name === name; })[0];
    return x ? x.Value : null;
  }
  function image(c, type) {
    var im = (c.Images || []).filter(function (i) { return i.Type === type; })[0];
    return im ? Util.imgUrl(im.Url) : '';
  }

  function openItem(contentId, title, link) {
    closeModal(true);
    var el = document.createElement('div');
    el.className = 'modal open detail-modal';
    el.innerHTML = '<div class="modal-panel">' + window.ViewDetail.topBar(title || '') + '<div class="loading">A carregar…</div></div>';
    document.getElementById('screen-main').appendChild(el);
    var panel = el.querySelector('.modal-panel');
    // como na web: ao descer, a barra de cima mostra o título
    panel.addEventListener('scroll', function () { el.classList.toggle('scrolled', panel.scrollTop > 380); });
    panel.querySelector('.modal-close').addEventListener('click', function () { closeModal(); });
    modal = { el: el, contentId: contentId, title: title, link: link, back: window.Nav.current() };
    window.Nav.setFocus(panel.querySelector('.modal-close'));
    loadItem();
  }

  function closeModal(silent) {
    if (!modal) return false;
    var m = modal; modal = null;
    if (m.el.parentNode) m.el.parentNode.removeChild(m.el);
    if (!silent) {
      if (m.back && document.body.contains(m.back)) window.Nav.setFocus(m.back);
      else window.Nav.refresh();
    }
    return true;
  }

  function loadItem(focusAct) {
    var m = modal; if (!m) return;
    var panel = m.el.querySelector('.modal-panel');
    var link = m.link ? m.link.replace(/\?.*$/, '') : '/nodeItems/' + m.contentId + '/detail';
    window.Api.raw(link).then(function (d) {
      if (modal !== m) return;
      renderItem(panel, d.Content || d, d, focusAct);
    }).catch(function (e) {
      if (modal !== m) return;
      panel.innerHTML = window.ViewDetail.topBar(m.title || '') + '<div class="modal-body detail-plain"><div class="error">Erro: ' + esc(e.message) + '</div></div>';
      panel.querySelector('.modal-close').addEventListener('click', function () { closeModal(); });
      window.Nav.setFocus(panel.querySelector('.modal-close'));
    });
  }

  function renderItem(panel, c, d, focusAct) {
    var m = c.Metadata || {}, o = c.OfferInContext || {};
    var title = m.Title || d.Title || modal.title || '';
    var acts = c.Actions || [];
    var playable = !(c.PersonalSettings && c.PersonalSettings.IsPlaybackEnabled === false);
    var watch = acts.filter(function (a) { return a.Action === 'watch' && props(a).AssetId; })[0];
    if (watch && !playable) watch = null;
    var buys = acts.filter(function (a) { return BUY.test(a.Action) && a.SubmitAction; });
    var trailer = acts.filter(function (a) { return a.Action === 'watch_trailer' && props(a).AssetId; })[0];
    var later = acts.filter(function (a) { return LIST.test(a.Action) && a.SubmitAction; })[0];

    // primeira ação de compra dá a versão ("Versão Original") quando o OfferInContext não a tem
    var version = o.Version || (buys[0] && props(buys[0]).Version) || '';
    var source = [version, 'Videoclube'].filter(Boolean).join(' • ');
    var g = (m.GenreDisplayArray || (m.GenreDisplay || '').split('|')).filter(Boolean).slice(0, 3);
    var meta = [g.join(', '), m.RatingDisplay, m.Duration ? m.Duration + ' min' : '', m.ReleaseYear].filter(Boolean).join(' • ');

    // ponto onde ficou: "Continuar a ver", barra de progresso e "Ver do início" (como na web)
    var lb = (c.PersonalSettings && c.PersonalSettings.LastBookmark) || 0, dur = (m.Duration || 0) * 60;
    var resume = watch && lb > 30 && (!dur || lb < dur - 120);
    var main = '';
    if (watch) main += '<button class="btn btn-primary focusable" data-act="watch">' + (resume ? 'Continuar a ver' : 'Ver') + '</button>';
    // na web "Alugar" e "Comprar" são botões brancos; com o filme já alugado, "Comprar" fica só com contorno
    buys.forEach(function (a, i) {
      main += '<button class="btn ' + (watch ? 'btn-outline' : 'btn-primary') + ' focusable" data-act="buy" data-i="' + i + '">' +
        esc((a.Name || 'Alugar') + ' ' + (param(a, 'Price') || '')) + '</button>';
    });
    var round = '';
    if (resume) round += '<button class="round-btn focusable" data-act="restart"><span class="round-ic">↺</span>Ver do início</button>';
    if (trailer) round += '<button class="round-btn focusable" data-act="trailer"><span class="round-ic">▶</span>Ver trailer</button>';
    if (later) round += '<button class="round-btn focusable" data-act="later"><span class="round-ic">' +
      (later.Action === 'remove_watch_later' ? '✓' : '+') + '</span>' + esc(later.Name || 'Ver mais tarde') + '</button>';

    var notes = [];
    if (watch && o.ExpirationDate) {
      var x = new Date(o.ExpirationDate);
      if (!isNaN(x)) notes.push('Disponível até ' + ('0' + x.getDate()).slice(-2) + '/' + ('0' + (x.getMonth() + 1)).slice(-2) +
                                ', ' + ('0' + x.getHours()).slice(-2) + 'h' + ('0' + x.getMinutes()).slice(-2));
    }
    if (!watch && !buys.length) notes.push('Este filme não está disponível para alugar nesta conta.');
    var bg = image(c, 1) || image(c, 38) || image(c, 21);

    panel.innerHTML =
      window.ViewDetail.topBar(title) +
      '<div class="modal-hero">' + (bg ? '<img src="' + esc(bg) + '" alt="">' : '') + '<div class="modal-fade"></div>' +
        '<div class="modal-head">' +
          '<h1>' + esc(title) + '</h1>' +
          '<div class="detail-source">' + esc(source) + '</div>' +
          (resume && dur ? '<div class="modal-prog"><i style="width:' + Math.min(100, Math.round(lb / dur * 100)) + '%"></i></div>' : '') +
          '<div class="modal-main">' + main + '</div>' +
          (round ? '<div class="modal-round">' + round + '</div>' : '') +
        '</div>' +
      '</div>' +
      '<div class="modal-body">' +
        (m.ImdbRating ? '<span class="detail-imdb"><b class="imdb-logo">IMDb</b>' + esc(m.ImdbRating) + '</span>' : '') +
        '<div class="detail-meta">' + esc(meta) + '</div>' +
        '<p class="detail-desc">' + esc(m.Description || '') + '</p>' +
        (notes.length ? '<div class="detail-note">' + esc(notes.join('  ·  ')) + '</div>' : '') +
        '<div class="detail-avail"></div>' +
        '<div class="detail-more"></div>' +
      '</div>';

    function on(act, fn) {
      Array.prototype.forEach.call(panel.querySelectorAll('[data-act=' + act + ']'), function (b) {
        b.addEventListener('click', function () { fn(b); });
      });
    }
    on('close', function () { closeModal(); });
    // como no detalhe: retoma onde se parou e guarda o ponto para "Continuar a ver"
    function startWatch(from) {
      var w = props(watch);
      closeModal();
      if (from) UI.toast('A continuar de ' + Math.floor(from / 60) + ' min');
      var link = watch.Links && watch.Links.BookmarkSubmitLink;
      App.openContent(w.AssetId, title, from, link ? { bookmark: link } : null);
    }
    on('watch', function () { startWatch(resume ? lb : 0); });
    on('restart', function () { startWatch(0); });
    on('trailer', function () { closeModal(); App.openContent(props(trailer).AssetId, title + ' — trailer'); });
    on('buy', function (b) { askPin(panel, buys[+b.getAttribute('data-i')], title); });
    on('later', function (b) {
      b.disabled = true;
      window.Api.raw(later.SubmitAction.Path, { method: 'POST', body: later.SubmitAction.Parameters || [] }).then(function () {
        UI.toast(later.Action === 'remove_watch_later' ? 'Removido de "Ver mais tarde".' : 'Adicionado a "Ver mais tarde".');
        loadItem('later');
      }, function (e) { b.disabled = false; UI.toast('Não foi possível: ' + errText(e)); });
    });

    window.ViewDetail.topOnFocus(panel);
    // separadores Elenco / Relacionados (e "Disponível em", se houver), como na web
    var grid = c.GridItemsLink || d.GridItemsLink;
    if (grid) window.ViewDetail.loadMore(panel.querySelector('.detail-more'), grid, panel.querySelector('.detail-avail'), c, title);

    var first = (focusAct && panel.querySelector('[data-act=' + focusAct + ']')) ||
                panel.querySelector('.modal-main .focusable') || panel.querySelector('.modal-round .focusable') ||
                panel.querySelector('.modal-close');
    window.Nav.setFocus(first);
  }

  function errText(e) {
    var i = e && e.info;
    return (i && (i.Message || i.Title)) || (e && e.message) || 'erro';
  }

  // ---------- PIN de compra (teclado no ecrã; as teclas numéricas do comando também servem) ----------
  function askPin(panel, act, title) {
    var price = param(act, 'Price') || '';
    var hours = param(act, 'RentalWindow');
    var verb = (act.Name || 'Alugar');
    var what = /^rent/.test(act.Action)
      ? verb + ' por ' + price + (hours ? ' · podes ver durante ' + hours + ' horas' : '')
      : verb + ' por ' + price + ' · fica teu para ver sempre que quiseres';
    var keys = [1, 2, 3, 4, 5, 6, 7, 8, 9, 0].map(function (n) {
      return '<button class="pin-key focusable" data-n="' + n + '">' + n + '</button>';
    }).join('') + '<button class="pin-key wide focusable" data-n="del">⌫</button>';
    var box = document.createElement('div');
    box.className = 'pin-box';
    box.innerHTML =
      '<h2>' + esc(title) + '</h2>' +
      '<div class="pin-what">' + esc(what) + '</div>' +
      '<div class="pin-ask">Introduz o PIN de compra</div>' +
      '<div class="pin-dots">' + new Array(PIN_LEN + 1).join('<i></i>') + '</div>' +
      '<div class="pin-msg"></div>' +
      '<div class="pin-keys">' + keys + '</div>' +
      '<button class="btn focusable pin-cancel">Cancelar</button>';
    panel.innerHTML = '';
    panel.scrollTop = 0;
    panel.appendChild(box);
    modal.pin = { code: '', busy: false, act: act, box: box, title: title };
    Array.prototype.forEach.call(box.querySelectorAll('.pin-key'), function (k) {
      k.addEventListener('click', function () { pinKey(k.getAttribute('data-n')); });
    });
    box.querySelector('.pin-cancel').addEventListener('click', function () { modal.pin = null; loadItem(); });
    window.Nav.setFocus(box.querySelector('.pin-key'));
  }

  function pinDraw() {
    var p = modal && modal.pin; if (!p) return;
    Array.prototype.forEach.call(p.box.querySelectorAll('.pin-dots i'), function (d, i) {
      d.className = i < p.code.length ? 'on' : '';
    });
  }
  function pinMsg(t, ok) {
    var el = modal && modal.pin && modal.pin.box.querySelector('.pin-msg');
    if (el) { el.textContent = t || ''; el.className = 'pin-msg' + (ok ? ' ok' : ''); }
  }

  function pinKey(n) {
    var p = modal && modal.pin; if (!p || p.busy) return;
    if (n === 'del') p.code = p.code.slice(0, -1);
    else if (p.code.length < PIN_LEN) p.code += n;
    pinMsg('');
    pinDraw();
    if (p.code.length === PIN_LEN) confirmPin(p);
  }

  function confirmPin(p) {
    p.busy = true;
    pinMsg('A confirmar…', true);
    var code = p.code;
    window.Api.raw('/households/me/pins/purchase/validate', { method: 'POST', body: { Code: code } }).then(function () {
      if (!modal || modal.pin !== p) return;
      pinMsg('A concluir…', true);
      var sa = p.act.SubmitAction;
      return window.Api.raw(sa.Path, { method: 'POST', body: sa.Parameters || [] }).then(function () {
        console.log('[videoclube] ' + p.act.Action + ' concluído: ' + p.title);
        if (!modal || modal.pin !== p) return;
        modal.pin = null;
        UI.toast(/^rent/.test(p.act.Action) ? 'Alugado. Já podes ver.' : 'Comprado. Já podes ver.');
        loadItem('watch');
      }, function (e) {
        console.warn('[videoclube] falhou ' + p.act.Action + ': ' + e.message);
        if (!modal || modal.pin !== p) return;
        p.busy = false; p.code = ''; pinDraw();
        pinMsg('Não foi possível concluir: ' + errText(e));
      });
    }, function (e) {
      if (!modal || modal.pin !== p) return;
      p.busy = false; p.code = ''; pinDraw();
      pinMsg(e.status && e.status < 500 ? 'PIN incorreto. Tenta outra vez.' : 'Erro: ' + errText(e));
    });
  }

  return {
    // abre a janela de um filme do Videoclube (também usada a partir de outras secções)
    openItem: openItem,
    homeRail: homeRail,
    isModalOpen: function () { return !!modal; },
    close: function (silent) { return closeModal(silent); },
    backEl: function () { return modal && modal.back; },
    // Voltar: no PIN volta à janela; na janela fecha-a
    back: function () {
      if (!modal) return false;
      if (modal.pin) { modal.pin = null; loadItem(); return true; }
      return closeModal();
    },
    // teclas 0–9 do comando no ecrã do PIN
    digit: function (n) { if (modal && modal.pin) { pinKey(String(n)); return true; } return false; },

    render: function (container, menuItem) {
      container.innerHTML = '<div class="loading">A carregar ' + esc(menuItem.label) + '…</div>';
      window.Api.root(menuItem.url).then(function (data) {
        var tabs = visible(itemsOf(data)).filter(function (c) { return c.SubNodeItemsNavLink; });
        tabs.push(RENTALS);   // separador próprio desta app, no fim
        container.innerHTML = '<div class="subtabs">' + tabs.map(function (c, i) {
          return '<button class="subtab focusable" data-i="' + i + '">' + esc(c.Title) + '</button>';
        }).join('') + '</div><div class="explore-body"></div>';
        var body = container.querySelector('.explore-body');
        var els = container.querySelectorAll('.subtab');
        function show(i) {
          Array.prototype.forEach.call(els, function (t, k) { t.classList.toggle('active', k === i); });
          renderTab(body, tabs[i], container);
        }
        Array.prototype.forEach.call(els, function (t, k) { t.addEventListener('click', function () { show(k); }); });
        show(0);
        window.Nav.ensure();
      }).catch(function (e) { App.showError(container, e); });
    }
  };
})();
