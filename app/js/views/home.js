/*
 * View "Início"/"Explorar": filas (rails) de conteúdos, no formato real da API NOS:
 *   root -> [{ Title, RailType, SubNodeItemsNavLink }]
 *   SubNodeItemsNavLink -> { SubNodeItems: [{ Title, TileImage, Content:{ ContentId, Images, Metadata } }] }
 * Também aceita o formato do mock de desenvolvimento ({ rails:[{ title, items }] }).
 */
window.ViewHome = (function () {
  var esc = Util.esc;

  // filas da loja ("Alugueres e compras", "Packs ativos"): cartazes e janela do Videoclube
  function storeRail(r) { return /^\/store\//i.test(r.SubNodeItemsNavLink || ''); }

  var imgUrl = function (u) { return Util.imgUrl(u); };

  function itemsOf(data) {
    if (Array.isArray(data)) return data;
    return (data && (data.SubNodeItems || data.Items || data.items || data.contents)) || [];
  }

  function cardHtml(it) {
    var c = it.Content || {};
    var title = it.Title || (c.Metadata && c.Metadata.Title) || it.title || it.name || '';
    var img = (it.TileImage && it.TileImage.Url) || (c.Images && c.Images[0] && c.Images[0].Url) ||
              it.image || it.poster || '';
    var id = c.ContentId || it.NodeItemId || it.id || '';
    var sub = c.AiringChannel ? c.AiringChannel.Name : '';
    // programas em direto tocam pelo canal (AssetId, ex. "EPGC419"); o resto ainda não
    // só o que está a dar agora toca pelo canal (ex. "Os meus canais"); gravações e programas já
    // emitidos também trazem AiringChannel, mas esses abrem o detalhe (com "Ver" da gravação)
    var now = Date.now();
    var onAir = c.AiringChannel && c.UtcDateTimeStart && c.UtcDateTimeEnd &&
                new Date(c.UtcDateTimeStart).getTime() <= now && now < new Date(c.UtcDateTimeEnd).getTime();
    var asset = onAir ? c.AiringChannel.AssetId : (it.id && !c.ContentId ? it.id : '');
    // pasta (ex. "Gravações" → Últimas/Filmes/…): sem Content, só com a ligação para o que tem dentro
    var folder = !it.Content && it.SubNodeItemsNavLink ? it.SubNodeItemsNavLink : '';
    if (folder) { asset = ''; id = ''; }
    return '<div class="card focusable' + (folder ? ' folder' : '') + '" data-asset-id="' + esc(asset) +
           '" data-content-id="' + esc(id) + '" data-detail-link="' + esc(it.DetailNodeItemNavLink || '') +
           '" data-folder="' + esc(folder) + '" data-node-id="' + esc(folder ? it.NodeItemId || '' : '') +
           '" data-title="' + esc(title) + '">' +
      (img ? '<img src="' + esc(imgUrl(img)) + '" alt="">' : '<div class="card-noimg"></div>') +
      '<span class="card-title"><span class="card-t' + (sub ? '' : ' two') + '">' + esc(title) + '</span>' +
      (sub ? '<span class="card-sub">' + esc(sub) + '</span>' : '') + '</span></div>';
  }

  function fillRail(el, items) {
    items = items.filter(function (it) { return !/videoclube/i.test(it.Title || ''); });
    if (!items.length) { el.parentNode.parentNode.removeChild(el.parentNode); return; }
    el.innerHTML = items.map(cardHtml).join('');
    App.bindContentClicks(el, '.card');
    window.Nav.ensure();
  }

  return {
    cardHtml: cardHtml,
    render: function (container, menuItem) {
      container.innerHTML = '<div class="loading">A carregar ' + esc(menuItem.label) + '…</div>';
      if (!menuItem.url) { container.innerHTML = '<div class="empty">Sem conteúdo.</div>'; return; }

      window.Api.root(menuItem.url).then(function (data) {
        var rails = (Array.isArray(data) ? data : (data.rails || data.items || data.sections || []))
          .filter(function (r) { return !r.IsHidden; });
        if (!rails.length) { container.innerHTML = '<div class="empty">Sem conteúdos.</div>'; return; }

        container.innerHTML = rails.map(function (r, i) {
          return '<div class="rail"><h2>' + esc(r.Title || r.title || r.name) + '</h2>' +
                 '<div class="rail-items" id="rail-' + i + '"><div class="loading">…</div></div></div>';
        }).join('');

        rails.forEach(function (r, i) {
          var el = document.getElementById('rail-' + i);
          if (r.items || r.contents) return fillRail(el, r.items || r.contents);   // mock
          if (!r.SubNodeItemsNavLink) return fillRail(el, []);
          window.Api.raw(r.SubNodeItemsNavLink).then(function (d) {
            if (!storeRail(r)) return fillRail(el, itemsOf(d));
            if (!window.ViewStore.homeRail(el, itemsOf(d))) fillRail(el, []);
            window.Nav.ensure();
          },
            function (e) { console.warn('[home] fila', r.Title, e.message); fillRail(el, []); });
        });
      }).catch(function (e) { App.showError(container, e); });
    }
  };
})();
