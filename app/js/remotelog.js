/*
 * Registo remoto (desenvolvimento): se o Instalar.ps1 definiu window.NOSTV_LOG_URL
 * (js/debug.js, só no pacote), envia console.log/warn/error e erros JS para o PC.
 * Sem esse ficheiro não faz nada.
 */
(function () {
  var url = window.NOSTV_LOG_URL;
  if (!url) return;
  var queue = [], timer = null;

  function flush() {
    timer = null;
    if (!queue.length) return;
    var body = queue.join('\n'); queue = [];
    try {
      var x = new XMLHttpRequest();
      x.open('POST', url, true);
      x.setRequestHeader('Content-Type', 'text/plain');
      x.send(body);
    } catch (e) {}
  }
  function push(level, args) {
    var parts = [];
    for (var i = 0; i < args.length; i++) {
      var a = args[i];
      if (a && typeof a === 'object') { try { a = JSON.stringify(a); } catch (e) { a = String(a); } }
      parts.push(String(a));
    }
    // nunca enviar tokens
    var line = (level + ' ' + parts.join(' ')).replace(/(Bearer\s+|token["=:\s]+)[A-Za-z0-9._\-]{16,}/gi, '$1***');
    queue.push(line.substr(0, 2000));
    if (!timer) timer = setTimeout(flush, 300);
  }
  ['log', 'warn', 'error'].forEach(function (lv) {
    var orig = console[lv];
    console[lv] = function () { push(lv.toUpperCase(), arguments); if (orig) orig.apply(console, arguments); };
  });
  window.addEventListener('error', function (e) {
    push('JSERR', [e.message + ' @ ' + (e.filename || '').split('/').pop() + ':' + e.lineno]);
  });
  window.addEventListener('unhandledrejection', function (e) {
    push('REJECT', [e.reason && (e.reason.message || e.reason)]);
  });
  push('LOG', ['=== app arrancou: ' + navigator.userAgent]);

  // diagnóstico: o browser da TV consegue chegar (TLS/CORS) aos servidores do player?
  var probes = {
    'nagra-cert': 'https://nos71zv1.anycast.nagra.com/NOS71ZV1/wvls/contentlicenseservice/v1/certificates/NOS71ZV1',
    'cdngw (manifesto)': 'https://cdngw.apis.nos.pt/',
    'nosedge (segmentos)': 'https://nosedge-pce5.stream.nos.pt/',
    'nostv.pt': 'https://nostv.pt/version.json',
    'mage (imagens)': 'https://mage2.stream.nos.pt/mage/v1/Images'
  };
  setTimeout(function () {
    push('LOG', ['[probe] EME widevine: ' + !!navigator.requestMediaKeySystemAccess +
                 ' MSE: ' + !!window.MediaSource]);
    if (navigator.requestMediaKeySystemAccess) {
      navigator.requestMediaKeySystemAccess('com.widevine.alpha', [{
        videoCapabilities: [{ contentType: 'video/mp4; codecs="avc1.640028"' }],
        audioCapabilities: [{ contentType: 'audio/mp4; codecs="mp4a.40.5"' }]
      }]).then(function () { push('LOG', ['[probe] Widevine EME: disponível']); },
               function (e) { push('LOG', ['[probe] Widevine EME: NÃO (' + (e && e.message) + ')']); });
    }
    // MSE: um <video> aceita um MediaSource (blob:)? com e sem o <object> do AVPlay na página
    function mseProbe(tag, done) {
      var v = document.createElement('video');
      v.style.cssText = 'position:absolute;left:0;top:0;width:16px;height:9px';
      document.body.appendChild(v);
      var ms = new MediaSource(), fin = false;
      function end(msg) { if (fin) return; fin = true; push('LOG', ['[probe] MSE ' + tag + ': ' + msg]);
        try { v.removeAttribute('src'); v.load(); document.body.removeChild(v); } catch (e) {} if (done) done(); }
      ms.addEventListener('sourceopen', function () { end('sourceopen OK'); });
      v.addEventListener('error', function () { end('erro video code=' + (v.error && v.error.code)); });
      setTimeout(function () { end('sem resposta (3s)'); }, 3000);
      try { v.src = URL.createObjectURL(ms); } catch (e) { end('createObjectURL falhou ' + e.message); }
    }
    if (window.MediaSource) {
      push('LOG', ['[probe] isTypeSupported avc1.640028=' + MediaSource.isTypeSupported('video/mp4; codecs="avc1.640028"') +
                   ' mp4a.40.5=' + MediaSource.isTypeSupported('audio/mp4; codecs="mp4a.40.5"')]);
      mseProbe('com <object avplayer>', function () {
        var o = document.getElementById('av-player');
        var parent = o && o.parentNode, next = o && o.nextSibling;
        if (o) parent.removeChild(o);
        mseProbe('sem <object avplayer>', function () { if (o) parent.insertBefore(o, next); });
      });
    }
    Object.keys(probes).forEach(function (k) {
      fetch(probes[k], { method: 'GET' }).then(
        function (r) { push('LOG', ['[probe] ' + k + ': HTTP ' + r.status]); },
        function (e) { push('LOG', ['[probe] ' + k + ': FALHOU (' + (e && e.message) + ')']); });
    });
  }, 1500);

  // ---- telemetria de memória/desempenho (sessões longas): uma linha [mem] a cada 5 min ----
  var t0 = Date.now(), lastDropped = 0;
  function mb(b) { return (b / 1048576).toFixed(1) + ' MB'; }
  function dur(ms) { var m = Math.floor(ms / 60000); return Math.floor(m / 60) + 'h' + ('0' + m % 60).slice(-2); }
  function memLine() {
    var p = [];
    p.push('ligada ' + dur(Date.now() - t0));
    var pm = window.performance && performance.memory;
    if (pm) p.push('JS ' + mb(pm.usedJSHeapSize) + ' / ' + mb(pm.totalJSHeapSize) + ' (limite ' + mb(pm.jsHeapSizeLimit) + ')');
    try {
      var si = window.tizen && tizen.systeminfo;
      if (si && si.getAvailableMemory) p.push('TV livre ' + mb(si.getAvailableMemory()) + ' de ' + mb(si.getTotalMemory()));
    } catch (e) { p.push('TV livre ? (' + e.name + ')'); }
    p.push('DOM ' + document.getElementsByTagName('*').length + ' nós, ' + document.images.length + ' imagens');
    var v = document.getElementById('video');
    if (v && v.style.display !== 'none' && v.readyState) {
      var ahead = 0, behind = 0, b = v.buffered;
      for (var i = 0; i < b.length; i++) {
        if (b.start(i) <= v.currentTime && v.currentTime <= b.end(i)) { ahead = b.end(i) - v.currentTime; behind = v.currentTime - b.start(i); }
      }
      var q = v.getVideoPlaybackQuality ? v.getVideoPlaybackQuality() : null;
      p.push('vídeo ' + (v.paused ? 'pausa' : 'a tocar') + ' ' + v.videoWidth + 'x' + v.videoHeight +
             ', buffer +' + Math.round(ahead) + 's/-' + Math.round(behind) + 's (' + b.length + ' troços)');
      if (q) { p.push('frames perdidos ' + q.droppedVideoFrames + '/' + q.totalVideoFrames + ' (+' + (q.droppedVideoFrames - lastDropped) + ')');
               lastDropped = q.droppedVideoFrames; }
    } else p.push('vídeo parado');
    try { if (window.Player && Player.currentAsset()) p.push('asset ' + Player.currentAsset()); } catch (e) {}
    push('LOG', ['[mem] ' + p.join(' | ')]);
  }
  setTimeout(memLine, 60000);
  setInterval(memLine, 300000);
})();
