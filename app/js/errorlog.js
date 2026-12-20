/*
 * Registo de erros guardado na própria TV (localStorage), para ver em Definições > Registo de erros.
 * Guarda avisos, erros e alguns acontecimentos importantes (ex.: voltar de suspensão).
 * Ocupa pouco: no máximo MAX entradas de até LINE caracteres (~60 KB); as mais antigas saem primeiro.
 * Nunca guarda tokens.
 */
window.ErrorLog = (function () {
  var KEY = 'nostv.errlog', MAX = 200, LINE = 300;
  var list = [];
  try { list = JSON.parse(localStorage.getItem(KEY) || '[]') || []; } catch (e) { list = []; }
  var booted = false, timer = null;

  // ruído conhecido que não é erro da app
  var IGNORE = /PalmServiceBridge|LG model|getLGModelName/;

  function pad(n) { return ('0' + n).slice(-2); }
  function stamp() {
    var d = new Date();
    return pad(d.getDate()) + '/' + pad(d.getMonth() + 1) + ' ' + pad(d.getHours()) + ':' + pad(d.getMinutes()) + ':' + pad(d.getSeconds());
  }
  function save() {
    timer = null;
    try { localStorage.setItem(KEY, JSON.stringify(list)); }
    catch (e) { list = list.slice(-Math.floor(MAX / 2)); try { localStorage.setItem(KEY, JSON.stringify(list)); } catch (x) {} }
  }
  function text(args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a && typeof a === 'object') { try { a = a.message || JSON.stringify(a); } catch (e) { a = String(a); } }
      parts.push(String(a));
    }
    return parts.join(' ').replace(/(Bearer\s+|token["=:\s]+)[A-Za-z0-9._\-]{16,}/gi, '$1***');
  }
  function add(level, msg) {
    if (IGNORE.test(msg)) return;
    // a marca de arranque só entra quando há algo a registar nesta sessão da app
    if (!booted) { booted = true; list.push(stamp() + ' ---- app arrancou ----'); }
    list.push((stamp() + ' ' + level + ' ' + msg).substr(0, LINE));
    if (list.length > MAX) list = list.slice(-MAX);
    if (!timer) timer = setTimeout(save, 1000);
  }

  ['warn', 'error'].forEach(function (lv) {
    var orig = console[lv];
    console[lv] = function () {
      try { add(lv === 'warn' ? 'AVISO' : 'ERRO', text(arguments)); } catch (e) {}
      if (orig) orig.apply(console, arguments);
    };
  });
  window.addEventListener('error', function (e) {
    add('ERRO JS', (e.message || '?') + ' @ ' + (e.filename || '').split('/').pop() + ':' + e.lineno);
  });
  window.addEventListener('unhandledrejection', function (e) {
    var r = e.reason;
    add('ERRO', 'promessa rejeitada: ' + ((r && r.message) || r));
  });
  window.addEventListener('pagehide', function () { if (timer) { clearTimeout(timer); save(); } });

  // cópia para o PC (só na versão instalada pelo Instalar, com o recetor dev\logserver.py a correr):
  // envia o registo todo ao arrancar e depois a cada minuto se mudou -> .sessao/tv-erros.log no PC
  var synced = -1;   // n.º de linhas da última cópia que o PC recebeu (-1: ainda nenhuma)
  var changes = 0;
  function sync() {
    var url = window.NOSTV_LOG_URL;
    if (!url || changes === synced) return;
    var mark = changes;
    try {
      var x = new XMLHttpRequest();
      x.open('POST', url.replace(/\/log$/, '') + '/errlog', true);
      x.setRequestHeader('Content-Type', 'text/plain');
      x.onload = function () { if (x.status < 300) synced = mark; };
      x.send(list.join('\n') || '(sem erros registados)');
    } catch (e) {}
  }
  var addRaw = add;
  add = function (level, msg) { var n = list.length; addRaw(level, msg); if (list.length !== n || n === MAX) changes++; };
  setTimeout(sync, 3000);
  setInterval(sync, 60000);

  return {
    // acontecimento importante que não é erro (ex.: "voltou de suspensão")
    note: function (msg) { add('INFO', String(msg)); },
    entries: function () { return list.slice(); },
    clear: function () { list = []; booted = false; save(); changes++; }
  };
})();
