/*
 * Gestor de foco por D-pad (navegação espacial simples).
 * Elementos focáveis têm a classe "focusable". O foco move-se para o
 * elemento visível mais próximo na direção premida.
 */
window.Nav = (function () {
  var current = null;

  function focusables() {
    // com uma janela aberta (ex.: filme do Videoclube) o foco fica dentro dela;
    // com várias (ex.: ajuda dos PINs por cima das definições) conta a última, a de cima
    var open = document.querySelectorAll('.screen.active .modal.open');
    var modal = open.length ? open[open.length - 1] : null;
    return Array.prototype.slice.call((modal || document).querySelectorAll(modal ? '.focusable' : '.screen.active .focusable'))
      .filter(function (el) { return el.offsetParent !== null; });
  }

  function rect(el) { var r = el.getBoundingClientRect(); return { cx: r.left + r.width / 2, cy: r.top + r.height / 2, r: r }; }

  function setFocus(el) {
    if (!el) return;
    if (current) current.classList.remove('focused');
    current = el;
    el.classList.add('focused');
    // Tizen 4 (~Chrome 56) não suporta as opções de scrollIntoView; com "false" alinha em baixo,
    // o que mantém o menu do topo visível ao descer.
    try { if (el.scrollIntoView) el.scrollIntoView(false); } catch (e) {}
    // filas vazias no fim do Início (ex. "Pessoas que segue") não têm nada focável: ao chegar à
    // última fila com cards, mostra também essas, senão nunca entravam no ecrã
    try {
      var rail = el.closest && el.closest('.rail'), n = rail && rail.nextElementSibling, last = null;
      while (n && /\bis-empty\b/.test(n.className)) { last = n; n = n.nextElementSibling; }
      if (last && !n) last.scrollIntoView(false);
    } catch (e) {}
    // avisa o elemento de que recebeu o foco (ex.: lista de canais muda o canal do player)
    if (el._onNavFocus) try { el._onNavFocus(); } catch (e) { console.warn('[nav]', e.message); }
  }

  function move(dir) {
    if (!current) { setFocus(focusables()[0]); return; }
    var from = rect(current);
    var best = null, bestScore = Infinity;
    var list = focusables();
    // ▲ dentro da página: o menu do topo está sempre à vista e pode ficar mais perto do que a fila
    // de cima (ex.: no fim do Início, por cima de uma fila vazia); só se vai ao menu quando não há
    // mais nada acima na página
    var menu = document.getElementById('main-menu');
    if (dir === 'UP' && menu && !menu.contains(current)) {
      var fromTop = from.cy;
      var inPage = list.filter(function (el) { return !menu.contains(el) && rect(el).cy < fromTop - 1; });
      if (inPage.length) list = inPage;
    }
    list.forEach(function (el) {
      if (el === current) return;
      var to = rect(el);
      var dx = to.cx - from.cx, dy = to.cy - from.cy;
      var ok = (dir === 'LEFT' && dx < -1) || (dir === 'RIGHT' && dx > 1) ||
               (dir === 'UP' && dy < -1) || (dir === 'DOWN' && dy > 1);
      if (!ok) return;
      // esquerda/direita só para elementos na mesma linha (sobreposição vertical);
      // no fim de uma linha a tecla não faz nada, como nas apps de TV
      if ((dir === 'LEFT' || dir === 'RIGHT') &&
          (to.r.bottom <= from.r.top || to.r.top >= from.r.bottom)) return;
      var primary = (dir === 'LEFT' || dir === 'RIGHT') ? Math.abs(dx) : Math.abs(dy);
      // desvio lateral: 0 quando os dois elementos se sobrepõem nessa direção (ex.: ▲ dos resultados da
      // pesquisa para o campo largo por cima, cujo centro fica longe); o desvio entre centros só desempata
      var gap = (dir === 'LEFT' || dir === 'RIGHT')
        ? Math.max(0, to.r.top - from.r.bottom, from.r.top - to.r.bottom)
        : Math.max(0, to.r.left - from.r.right, from.r.left - to.r.right);
      var center = (dir === 'LEFT' || dir === 'RIGHT') ? Math.abs(dy) : Math.abs(dx);
      var score = primary + gap * 3 + center * 0.2;
      if (score < bestScore) { bestScore = score; best = el; }
    });
    // ao entrar numa coluna/grupo (class "nav-group") vindo de fora, vai para o item escolhido nele
    // (".nav-prefer" ou ".active"), em vez do que calhar à mesma altura — ex.: na Guia, ► do canal
    // vai para o dia selecionado, não muda de dia; em Canais, ▼ do menu/pesquisa vai para o canal a tocar
    if (best) {
      var g = best.parentNode;
      while (g && g !== document.body && !(g.classList && g.classList.contains('nav-group'))) g = g.parentNode;
      if (g && g !== document.body && !g.contains(current)) {
        var pref = g.querySelector('.focusable.nav-prefer') || g.querySelector('.focusable.active');
        if (pref && pref.offsetParent !== null) best = pref;
      }
    }
    if (best) setFocus(best);
  }

  return {
    refresh: function (preferId) {
      var list = focusables();
      var pref = preferId && document.getElementById(preferId);
      setFocus(pref && list.indexOf(pref) >= 0 ? pref : list[0]);
    },
    // Mantém o foco atual se ainda estiver no ecrã (ex.: no item do menu que abriu a view);
    // só escolhe o primeiro elemento se o foco se perdeu.
    ensure: function () {
      if (current && document.body.contains(current) && current.offsetParent !== null) return;
      this.refresh();
    },
    move: move,
    current: function () { return current; },
    setFocus: setFocus,
    activate: function () { if (current) current.click(); }
  };
})();
