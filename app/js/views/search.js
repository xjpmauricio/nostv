/*
 * Pesquisa (lupa no menu de topo), como a página "pesquisa" da app web:
 *   GET /v4/search/items?keyword=<texto>  -> { SubNodeItems:[ separadores "Todos", "Pessoas", "Filmes", …
 *        { Title, SubNodeItemsNavLink:/v4/search/items?keyword=…&criteria=…, SubNodeItems:[resultados] } ] }
 * Só "Todos" vem preenchido; os outros separadores pedem o seu link quando são escolhidos.
 * Escreve-se com o teclado da TV; pesquisa a partir de 3 letras, depois de uma pausa.
 */
window.ViewSearch = (function () {
  var esc = Util.esc;
  var DELAY = 450;
  var last = '';          // última pesquisa (volta a aparecer ao reabrir)
  var timer = null;

  function minChars() { return (window.CONFIG.search && window.CONFIG.search.minChars) || 3; }
  function url() { return (window.CONFIG.search && window.CONFIG.search.url) || '/v4/search/items'; }

  function empty(box, title, text) {
    box.innerHTML = '<div class="search-empty"><div class="search-empty-ic">⌕</div><h2>' + esc(title) + '</h2>' +
      '<p>' + esc(text) + '</p></div>';
  }

  function cards(el, list) {
    list = list.filter(function (n) { return n && !n.IsHidden && !n.IsAdult && (n.Content || n.SubNodeItemsNavLink); });
    if (!list.length) return false;
    el.innerHTML = list.map(window.ViewHome.cardHtml).join('');
    App.bindContentClicks(el, '.card');
    return true;
  }

  function run(area, q) {
    var tabsBox = area.querySelector('.search-tabs'), res = area.querySelector('.search-results');
    q = (q || '').trim();
    last = q;
    if (q.length < minChars()) {
      tabsBox.innerHTML = '';
      return empty(res, 'Veja o que mais gosta', 'Procure programas, filmes, séries, canais, pessoas ou packs de conteúdo.');
    }
    var token = area._token = {};
    res.innerHTML = '<div class="loading">A pesquisar…</div>';
    window.Api.raw(url() + '?keyword=' + encodeURIComponent(q)).then(function (d) {
      if (area._token !== token) return;
      var cats = (d.SubNodeItems || []).filter(function (c) { return !c.IsHidden; });
      var all = cats[0] && cats[0].SubNodeItems || [];
      if (!cats.length || !all.length) {
        tabsBox.innerHTML = '';
        return empty(res, 'Não encontrámos resultados', 'Por favor, altere a sua pesquisa e tente novamente.');
      }
      tabsBox.innerHTML = '<div class="subtabs">' + cats.map(function (c, i) {
        return '<button class="subtab focusable" data-i="' + i + '">' + esc(c.Title) + '</button>';
      }).join('') + '</div>';
      var els = tabsBox.querySelectorAll('.subtab');
      function show(i) {
        Array.prototype.forEach.call(els, function (t, k) { t.classList.toggle('active', k === i); });
        var c = cats[i];
        res.innerHTML = '<div class="card-grid"></div>';
        var grid = res.firstChild;
        if (c.SubNodeItems && c.SubNodeItems.length) return cards(grid, c.SubNodeItems);
        if (!c.SubNodeItemsNavLink) return empty(res, 'Sem resultados', 'Não há resultados nesta categoria.');
        grid.innerHTML = '<div class="loading">A carregar…</div>';
        window.Api.raw(c.SubNodeItemsNavLink).then(function (r) {
          if (area._token !== token) return;
          c.SubNodeItems = r.SubNodeItems || [];
          if (!cards(grid, c.SubNodeItems)) empty(res, 'Sem resultados', 'Não há resultados nesta categoria.');
        }, function (e) { App.showError(res, e); });
      }
      Array.prototype.forEach.call(els, function (t, k) { t.addEventListener('click', function () { show(k); }); });
      show(0);
    }).catch(function (e) { if (area._token === token) App.showError(res, e); });
  }

  return {
    render: function (area) {
      area.innerHTML =
        '<h1 class="search-title">O que procura?</h1>' +
        '<div class="ch-search-box search-box"><span class="ch-search-icon">⌕</span>' +
          '<input id="search-input" class="focusable" type="text" placeholder="Ex: Telejornal" autocomplete="off"></div>' +
        '<div class="search-tabs"></div><div class="search-results"></div>';
      var input = area.querySelector('#search-input');
      input.value = last;
      // OK no campo abre o teclado da TV; ao escrever, os resultados vão aparecendo (pausa curta entre letras).
      // O teclado da TV nem sempre envia "input" enquanto está aberto: enquanto o campo tem o cursor,
      // lê o valor a cada 250 ms e pesquisa quando muda.
      var seen = input.value;
      function changed() {
        if (input.value === seen) return;
        seen = input.value;
        clearTimeout(timer);
        timer = setTimeout(function () { console.log('[pesquisa] "' + seen + '"'); run(area, seen); }, DELAY);
      }
      var poll = null;
      input.addEventListener('click', function () { input.focus(); });
      input.addEventListener('focus', function () { clearInterval(poll); poll = setInterval(changed, 250); });
      input.addEventListener('blur', function () { clearInterval(poll); changed(); });
      input.addEventListener('input', changed);
      input.addEventListener('keyup', changed);
      run(area, last);
      window.Nav.setFocus(input);
    }
  };
})();
