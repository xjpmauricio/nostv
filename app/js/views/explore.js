/*
 * View "Explorar": árvore de pastas da API NOS.
 *   root (explore_area)  -> categorias [{ Title, SubNodeItemsNavLink:/v2/recommendations/folder/... }]
 *   categoria (folder)   -> { SubNodeItems:[ fila {Title, SubNodeItemsNavLink:/v1/recommendations/usecase/...}
 *                                            | grupo {Title, SubNodeItems:[géneros com TileImage + link]} ] }
 *   usecase              -> { SubNodeItems:[ conteúdos {Content:{...}} ] }
 * Entrar numa categoria/género empilha uma vista (App.pushView); "Voltar" regressa.
 */
window.ViewExplore = (function () {
  var esc = Util.esc;

  function hidden(t) { return /videoclube/i.test(t || ''); }
  function itemsOf(d) {
    if (Array.isArray(d)) return d;
    return (d && (d.SubNodeItems || d.Items || d.items)) || [];
  }
  function visible(list) {
    return list.filter(function (n) { return n && !n.IsHidden && !n.IsAdult && !hidden(n.Title); });
  }

  // foco no primeiro elemento da área quando a vista nova chega (o foco antigo ficou na vista anterior)
  function focusIn(area) {
    var cur = window.Nav.current();
    if (cur && document.body.contains(cur) && cur.offsetParent !== null) return;
    var first = area.querySelector('.focusable');
    if (first) window.Nav.setFocus(first);
  }

  // mosaico de pastas (categorias ou géneros); OK abre a pasta
  function tilesHtml(nodes) {
    return nodes.map(function (n, i) {
      var img = n.TileImage && n.TileImage.Url;
      return '<div class="card tile focusable" data-i="' + i + '">' +
        (img ? '<img src="' + esc(Util.imgUrl(img)) + '" alt="">' +
               '<span class="card-title"><span class="card-t two">' + esc(n.Title) + '</span></span>'
             : '<div class="card-noimg tile-noimg">' + esc(n.Title) + '</div>') + '</div>';
    }).join('');
  }
  function bindTiles(el, nodes, open) {
    Array.prototype.forEach.call(el.querySelectorAll('.tile'), function (t) {
      t.addEventListener('click', function () { open(nodes[+t.getAttribute('data-i')]); });
    });
  }

  function openFolder(node) {
    App.pushView(function (area) { renderCategory(area, node); });
  }
  function openGrid(node) {
    App.pushView(function (area) { renderGrid(area, node); });
  }

  function contentCards(el, items, area) {
    items = items.filter(function (it) { return !hidden(it.Title) && (it.Content || it.Title); });
    if (!items.length) return false;
    el.innerHTML = items.map(window.ViewHome.cardHtml).join('');
    App.bindContentClicks(el, '.card');
    focusIn(area);
    return true;
  }

  // Categoria: uma fila por sub-nó (conteúdos), ou uma fila de géneros (pastas)
  function renderCategory(area, node) {
    area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="loading">A carregar…</div>';
    window.Api.raw(node.SubNodeItemsNavLink).then(function (d) {
      var subs = visible(itemsOf(d));
      if (!subs.length) { area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="empty">Sem conteúdos.</div>'; return; }
      area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1>';
      subs.forEach(function (s) {
        var rail = document.createElement('div');
        rail.className = 'rail';
        rail.innerHTML = '<h2>' + esc(s.Title) + '</h2><div class="rail-items"><div class="loading">…</div></div>';
        area.appendChild(rail);
        var el = rail.querySelector('.rail-items');
        var drop = function () { if (rail.parentNode) rail.parentNode.removeChild(rail); };

        if (s.SubNodeItems && s.SubNodeItems.length && !s.SubNodeItems[0].Content) {
          var genres = visible(s.SubNodeItems);            // grupo de pastas (ex. "Filmes por género")
          if (!genres.length) return drop();
          el.innerHTML = tilesHtml(genres);
          bindTiles(el, genres, function (g) { g.SubNodeItemsNavLink ? openGrid(g) : openFolder(g); });
          return focusIn(area);
        }
        if (s.Content) return contentCards(el, [s], area) || drop();
        if (!s.SubNodeItemsNavLink) return drop();
        window.Api.raw(s.SubNodeItemsNavLink).then(function (r) {
          var list = itemsOf(r);
          // às vezes a fila devolve pastas em vez de conteúdos
          if (list.length && !list[0].Content && list[0].SubNodeItemsNavLink) {
            var folders = visible(list);
            el.innerHTML = tilesHtml(folders);
            bindTiles(el, folders, openGrid);
            return focusIn(area);
          }
          if (!contentCards(el, list, area)) drop();
        }, function (e) { console.warn('[explorar] fila', s.Title, e.message); drop(); });
      });
      focusIn(area);
    }).catch(function (e) { App.showError(area, e); });
  }

  // Género: grelha com todos os conteúdos
  function renderGrid(area, node) {
    area.innerHTML = '<h1 class="view-title">' + esc(node.Title) + '</h1><div class="loading">A carregar…</div>';
    var link = node.SubNodeItemsNavLink;
    if (!/[?&]top=/.test(link)) link += (link.indexOf('?') < 0 ? '?' : '&') + 'top=60';
    window.Api.raw(link).then(function (d) {
      var list = itemsOf(d);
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
    // nível de topo: mosaico de categorias (Filmes, Séries, Infantil, …)
    render: function (container, menuItem) {
      container.innerHTML = '<div class="loading">A carregar ' + esc(menuItem.label) + '…</div>';
      window.Api.root(menuItem.url).then(function (data) {
        var cats = visible(Array.isArray(data) ? data : itemsOf(data))
          .filter(function (c) { return c.SubNodeItemsNavLink && !/^\/store\//i.test(c.SubNodeItemsNavLink); });
        if (!cats.length) { container.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }
        container.innerHTML = '<div class="tile-grid">' + tilesHtml(cats) + '</div>';
        bindTiles(container, cats, openFolder);
        window.Nav.ensure();
      }).catch(function (e) { App.showError(container, e); });
    }
  };
})();
