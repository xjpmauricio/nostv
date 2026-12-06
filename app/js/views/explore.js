/*
 * View "Explorar", como na app web: separadores de categorias (Filmes, Séries, Infantil, …) por baixo do menu;
 * cada categoria mostra as suas filas.
 *   root (explore_area)  -> categorias [{ Title, SubNodeItemsNavLink:/v2/recommendations/folder/... }]
 *   categoria (folder)   -> { SubNodeItems:[ fila {Title, SubNodeItemsNavLink:/v1/recommendations/usecase/...}
 *                                            | grupo {Title, SubNodeItems:[géneros com TileImage + link]} ] }
 *   usecase              -> { SubNodeItems:[ conteúdos {Content:{...}} ] }
 * Filas de conteúdos acabam com "Ver tudo" (grelha); géneros abrem grelha; conteúdos abrem o detalhe.
 * Subvistas com App.pushView; "Voltar" regressa.
 */
window.ViewExplore = (function () {
  var esc = Util.esc;
  var GRID_TOP = 60;

  function hidden(t) { return /videoclube/i.test(t || ''); }
  function itemsOf(d) {
    if (Array.isArray(d)) return d;
    return (d && (d.SubNodeItems || d.Items || d.items)) || [];
  }
  function visible(list) {
    return list.filter(function (n) { return n && !n.IsHidden && !n.IsAdult && !hidden(n.Title); });
  }
  function withTop(link, n) {
    if (/[?&]top=\d+/i.test(link)) return link.replace(/([?&]top=)\d+/i, '$1' + n);
    return link + (link.indexOf('?') < 0 ? '?' : '&') + 'top=' + n;
  }

  // foco no primeiro elemento da área quando a vista nova chega (se o foco ficou na vista anterior)
  function focusIn(area) {
    var cur = window.Nav.current();
    if (cur && document.body.contains(cur) && cur.offsetParent !== null) return;
    var first = area.querySelector('.focusable');
    if (first) window.Nav.setFocus(first);
  }

  // mosaico de pastas (géneros); OK abre a pasta
  function tilesHtml(nodes) {
    return nodes.map(function (n, i) {
      var img = n.TileImage && n.TileImage.Url;
      return '<div class="card tile focusable" data-i="' + i + '">' +
        (img ? '<img src="' + esc(Util.imgUrl(img)) + '" alt="">' +
               '<span class="tile-label">' + esc(n.Title) + '</span>'
             : '<div class="card-noimg tile-noimg">' + esc(n.Title) + '</div>') + '</div>';
    }).join('');
  }
  function bindTiles(el, nodes, open) {
    Array.prototype.forEach.call(el.querySelectorAll('.tile'), function (t) {
      t.addEventListener('click', function () { open(nodes[+t.getAttribute('data-i')]); });
    });
  }

  function openGrid(node) {
    App.pushView(function (area) { renderGrid(area, node); });
  }

  function contentCards(el, items, area, more) {
    items = items.filter(function (it) { return !hidden(it.Title) && it.Content; });
    if (!items.length) return false;
    el.innerHTML = items.map(window.ViewHome.cardHtml).join('') +
      (more ? '<div class="card more focusable"><div class="card-noimg more-box">Ver tudo  ›</div>' +
              '<span class="card-title"><span class="card-t">' + esc(more.Title) + '</span></span></div>' : '');
    App.bindContentClicks(el, '.card:not(.more)');
    var m = el.querySelector('.more');
    if (m) m.addEventListener('click', function () { openGrid(more); });
    focusIn(area);
    return true;
  }

  // filas de uma categoria, dentro de "body"
  function renderCategory(body, node, area) {
    body.innerHTML = '<div class="loading">A carregar…</div>';
    var token = body._token = {};
    window.Api.raw(node.SubNodeItemsNavLink).then(function (d) {
      if (body._token !== token) return;   // entretanto mudou de categoria
      var subs = visible(itemsOf(d));
      if (!subs.length) { body.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }
      body.innerHTML = '';
      subs.forEach(function (s) {
        var rail = document.createElement('div');
        rail.className = 'rail';
        rail.innerHTML = '<h2>' + esc(s.Title) + '</h2><div class="rail-items"><div class="loading">…</div></div>';
        body.appendChild(rail);
        var el = rail.querySelector('.rail-items');
        var drop = function () { if (rail.parentNode) rail.parentNode.removeChild(rail); };

        if (s.SubNodeItems && s.SubNodeItems.length && !s.SubNodeItems[0].Content) {
          var genres = visible(s.SubNodeItems);            // grupo de pastas (ex. "Filmes por género")
          if (!genres.length) return drop();
          el.innerHTML = tilesHtml(genres);
          return bindTiles(el, genres, openGrid);
        }
        if (s.Content) return contentCards(el, [s], area) || drop();
        if (!s.SubNodeItemsNavLink) return drop();
        window.Api.raw(s.SubNodeItemsNavLink).then(function (r) {
          var list = itemsOf(r);
          if (list.length && !list[0].Content && list[0].SubNodeItemsNavLink) {   // fila de pastas
            var folders = visible(list);
            el.innerHTML = tilesHtml(folders);
            return bindTiles(el, folders, openGrid);
          }
          // "Ver tudo" quando a fila pode ter mais do que o que veio
          var more = list.length >= 8 ? s : null;
          if (!contentCards(el, list, area, more)) drop();
        }, function (e) { console.warn('[explorar] fila', s.Title, e.message); drop(); });
      });
    }).catch(function (e) { App.showError(body, e); });
  }

  // grelha com todos os conteúdos de uma fila ou género
  function renderGrid(area, node) {
    area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="loading">A carregar…</div>';
    window.Api.raw(withTop(node.SubNodeItemsNavLink, GRID_TOP)).then(function (d) {
      var list = itemsOf(d);
      // pasta que devolve outra vez a lista de pastas (ex. Gravações → Últimas devolve Últimas/Filmes/…):
      // entra logo na que foi escolhida (mesmo NodeItemId), ou na única que houver
      var folders = list.filter(function (x) { return !x.Content && x.SubNodeItemsNavLink; });
      var same = folders.filter(function (x) { return node.NodeItemId && x.NodeItemId === node.NodeItemId; })[0] ||
                 (list.length === 1 ? folders[0] : null);
      if (same && same.SubNodeItemsNavLink !== node.SubNodeItemsNavLink) {
        return renderGrid(area, { Title: node.Title, SubNodeItemsNavLink: same.SubNodeItemsNavLink });
      }
      area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="card-grid"></div>';
      var el = area.querySelector('.card-grid');
      if (list.length && !list[0].Content && list[0].SubNodeItemsNavLink) {
        var folders = visible(list);
        el.innerHTML = tilesHtml(folders);
        bindTiles(el, folders, openGrid);
        return focusIn(area);
      }
      if (!contentCards(el, list, area)) el.innerHTML = '<div class="empty">Sem conteúdos.</div>';
    }).catch(function (e) { App.showError(area, e); });
  }

  return {
    // abre uma pasta (ex. "Gravações → Últimas" no Início) numa grelha
    openFolder: openGrid,

    // separadores de categorias + filas da categoria escolhida (OK num separador muda de categoria)
    render: function (container, menuItem) {
      container.innerHTML = '<div class="loading">A carregar ' + esc(menuItem.label) + '…</div>';
      window.Api.root(menuItem.url).then(function (data) {
        var cats = visible(Array.isArray(data) ? data : itemsOf(data))
          .filter(function (c) { return c.SubNodeItemsNavLink && !/^\/store\//i.test(c.SubNodeItemsNavLink); });
        if (!cats.length) { container.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }
        container.innerHTML = '<div class="subtabs">' + cats.map(function (c, i) {
          return '<button class="subtab focusable" data-i="' + i + '">' + esc(c.Title) + '</button>';
        }).join('') + '</div><div class="explore-body"></div>';
        var body = container.querySelector('.explore-body');
        var tabs = container.querySelectorAll('.subtab');
        function show(i) {
          Array.prototype.forEach.call(tabs, function (t, k) { t.classList.toggle('active', k === i); });
          renderCategory(body, cats[i], container);
        }
        Array.prototype.forEach.call(tabs, function (t, k) { t.addEventListener('click', function () { show(k); }); });
        show(0);
        window.Nav.ensure();
      }).catch(function (e) { App.showError(container, e); });
    }
  };
})();
