/*
 * Player com o fluxo DRM da app web nostv.pt:
 *   1. Api.playbackPath(assetId) [assinado DAS] -> { Path (manifesto DASH), ClmToken, SessionControl }
 *   2. se SessionControl: Nagra SSM sessions/setup (nv-authorizations: ClmToken) -> sessionToken
 *   3. reprodução com Widevine; pedidos de licença no formato da Nagra:
 *        inicial:   POST licenseServerUrl {challenge: base64}, nv-authorizations: ClmToken,sessionToken
 *                   -> { license: [base64] }
 *        renovação: POST renewal URL, nv-authorizations: sessionToken -> { license, sessionToken }
 *   4. no fim: SSM sessions/teardown.
 *
 * Motores:
 *   - "shaka": <video> + EME com o Shaka Player (o mesmo leitor da app web) — preferido;
 *   - "avplay": AVPlay do Tizen com licença pedida pela app — alternativa.
 */
window.Player = (function () {
  var cur = null;   // { pb, sessionToken, licenses, engine }
  var dbg = [];
  var av = null, shakaPlayer = null;

  function log(m) {
    dbg.push(new Date().toISOString().substr(11, 8) + ' ' + m);
    if (dbg.length > 40) dbg.shift();
    console.log('[player] ' + m);
  }
  function nagra() { return window.CONFIG.streaming.widevine.nagra; }
  function video() { return document.getElementById('video'); }

  function toB64(buf) {
    var bytes = new Uint8Array(buf), s = '';
    for (var i = 0; i < bytes.length; i++) s += String.fromCharCode(bytes[i]);
    return btoa(s);
  }
  function fromB64(b) {
    var s = atob(b), out = new Uint8Array(s.length);
    for (var i = 0; i < s.length; i++) out[i] = s.charCodeAt(i);
    return out;
  }

  function postJson(url, auth, body) {
    return fetch(url, {
      method: 'POST',
      headers: { 'Accept': 'application/json', 'Content-Type': 'application/json', 'nv-authorizations': auth },
      body: body ? JSON.stringify(body) : null
    }).then(function (r) {
      return r.text().then(function (t) {
        var j = null; try { j = JSON.parse(t); } catch (e) {}
        if (!r.ok) throw new Error('HTTP ' + r.status + ' ' + url.split('/').slice(-2).join('/') +
                                   (j && (j.errorCode || j.message) ? ' (' + (j.errorCode || j.message) + ')' : ''));
        return j || {};
      });
    });
  }

  // A sessão Nagra aberta fica guardada até ser fechada: se a app for morta a meio (reinstalar, desligar a TV,
  // fechar à força) não há tempo para o teardown, e a sessão ficava a ocupar o limite da conta (erro 1007).
  // No arranque seguinte fecha-se a que ficou pendurada.
  var SSM_KEY = 'nostv.ssm.open';
  function remember(token) { try { token ? localStorage.setItem(SSM_KEY, token) : localStorage.removeItem(SSM_KEY); } catch (e) {} }

  function ssmSetup(pb) {
    if (!pb.SessionControl) return Promise.resolve(null);
    return postJson(nagra().ssmSetupUrl, pb.ClmToken).then(function (j) {
      log('SSM setup ok (heartbeat ' + j.heartbeat + 's)');
      remember(j.sessionToken || null);
      return j.sessionToken || null;
    }, function (e) {
      // 1007: limite de sessões em simultâneo (sessões antigas expiram sozinhas em poucos minutos)
      if (/\(1007\)/.test(e.message)) e.message = 'demasiadas sessões de vídeo abertas na conta — tenta daqui a uns minutos';
      throw e;
    });
  }
  function ssmTeardown(token, unloading) {
    if (!token) return;
    if (unloading) {
      // a página vai morrer: fetch com keepalive sobrevive ao fecho (o XHR síncrono é bloqueado pelos browsers
      // novos); se nem isso chegar, fica guardada e fecha-se no próximo arranque
      try {
        fetch(nagra().ssmTeardownUrl, { method: 'POST', keepalive: true,
          headers: { 'Content-Type': 'application/json', 'nv-authorizations': token } });
      } catch (e) {}
      return;
    }
    postJson(nagra().ssmTeardownUrl, token).then(function () {
      log('SSM teardown ok');
      try { if (localStorage.getItem(SSM_KEY) === token) remember(null); } catch (e) {}
    }, function (e) { log('SSM teardown falhou: ' + e.message); });
  }

  // arranque: fechar a sessão que a execução anterior deixou aberta
  (function closeLeftover() {
    var old = null; try { old = localStorage.getItem(SSM_KEY); } catch (e) {}
    if (!old) return;
    remember(null);
    // espera pela configuração (URL do teardown) antes de pedir
    var tries = 0;
    (function go() {
      if (!(window.CONFIG && window.CONFIG.streaming)) { if (++tries < 60) setTimeout(go, 500); return; }
      postJson(nagra().ssmTeardownUrl, old).then(function () { console.log('[player] sessão de vídeo anterior fechada'); },
        function (e) { console.log('[player] sessão anterior já tinha expirado (' + e.message + ')'); });
    })();
  })();

  function licenseTarget(c) {
    var renewal = c.licenses > 0 && c.sessionToken;
    return {
      renewal: !!renewal,
      url: renewal ? nagra().ssmRenewUrl : nagra().licenseServerUrl,
      auth: renewal ? c.sessionToken : (c.sessionToken ? c.pb.ClmToken + ',' + c.sessionToken : c.pb.ClmToken)
    };
  }
  // resposta da Nagra -> licença em base64 (e roda o sessionToken)
  function unwrapLicense(c, j) {
    c.licenses++;
    if (j.sessionToken) c.sessionToken = j.sessionToken;
    var lic = Array.isArray(j.license) ? j.license[0] : j.license;
    if (!lic) throw new Error('resposta de licença sem "license" (status ' + j.status + ', ' + j.errorCode + ')');
    return lic;
  }

  // ---------------- qualidade ----------------
  // escolha guardada: 'max' (predefinida), 'auto', ou uma altura (ex. 576)
  var QKEY = 'nostv.quality';
  function qualityPref() { try { return localStorage.getItem(QKEY) || 'max'; } catch (e) { return 'max'; } }

  // variantes do idioma de áudio atual, uma por altura (a de maior débito), da melhor para a pior
  function variantsByHeight() {
    var tracks = shakaPlayer.getVariantTracks(), active = null, byH = {};
    tracks.forEach(function (t) { if (t.active) active = t; });
    tracks.forEach(function (t) {
      if (active && t.language !== active.language) return;
      if (!t.height) return;
      if (!byH[t.height] || t.bandwidth > byH[t.height].bandwidth) byH[t.height] = t;
    });
    return Object.keys(byH).map(function (h) { return byH[h]; })
      .sort(function (a, b) { return b.height - a.height || b.bandwidth - a.bandwidth; });
  }

  // opções do seletor: [máxima, ...alturas..., automática]
  function qualityOptions() {
    if (!shakaPlayer) return [];
    var v = variantsByHeight();
    return v.map(function (t, i) { return { id: i === 0 ? 'max' : String(t.height), track: t,
             label: t.height + 'p' + (i === 0 ? ' (máxima)' : '') }; })
      .concat([{ id: 'auto', label: 'Automática' }]);
  }

  function applyQuality() {
    if (!shakaPlayer) return;
    var pref = qualityPref(), opts = qualityOptions();
    if (pref === 'auto') {
      shakaPlayer.configure({ abr: { enabled: true } });
    } else {
      var o = opts.filter(function (x) { return x.id === pref; })[0] || opts[0];
      shakaPlayer.configure({ abr: { enabled: false } });
      if (o && o.track) shakaPlayer.selectVariantTrack(o.track, true);
    }
    log('qualidade: ' + pref + ' (' + opts.map(function (o) { return o.label; }).join(', ') + ')');
    showQuality();
  }

  function currentHeight() {
    var a = shakaPlayer && shakaPlayer.getVariantTracks().filter(function (t) { return t.active; })[0];
    return a ? a.height + 'p' : '?';
  }

  function showQuality() {
    var el = document.getElementById('player-quality');
    if (!el || !shakaPlayer) return;
    var pref = qualityPref();
    var name = pref === 'auto' ? 'Automática (' + currentHeight() + ')'
             : pref === 'max' ? currentHeight() + ' (máxima)' : currentHeight();
    el.textContent = 'Qualidade: ' + name + '   ▲▼ mudar';
    var h = document.getElementById('player-hint');
    if (h) h.textContent = '◀ ▶ 10 s    OK pausa' + (shakaPlayer.isLive() ? '    verde: direto' : '');
  }

  // ---------------- timeline (recuar/avançar) ----------------
  // O direto da NOS guarda 2 h (timeShiftBufferDepth=PT7200S): seekRange() = [início da janela, direto].
  var LIVE_MARGIN = 12;     // s: até aqui do fim da janela conta como "Direto"
  var tlTimer = null, seekTarget = null, seekTimer = null;

  function timeline() {
    if (!shakaPlayer) return null;
    var v = video(), r = shakaPlayer.seekRange();
    if (!isFinite(r.end) || r.end <= r.start) return null;
    var pos = seekTarget !== null ? seekTarget : v.currentTime;
    var behind = Math.max(0, r.end - pos);
    var at = null;   // hora de emissão do ponto atual (só em direto)
    try {
      if (shakaPlayer.isLive()) {
        at = seekTarget !== null ? new Date(Date.now() - behind * 1000 - LIVE_MARGIN * 1000)
                                 : shakaPlayer.getPlayheadTimeAsDate();
      }
    } catch (e) {}
    return { start: r.start, end: r.end, pos: pos, behind: behind, live: shakaPlayer.isLive(),
             atLive: behind <= LIVE_MARGIN, at: at, paused: v.paused, seeking: seekTarget !== null };
  }
  function updateTimeline() { var t = timeline(); if (t) UI.playerTimeline(t); }

  // junta toques seguidos (ou tecla mantida) num só salto, para não pedir segmentos a cada 10 s
  function seekBy(sec) {
    if (!shakaPlayer) return;
    var v = video(), r = shakaPlayer.seekRange();
    var base = seekTarget !== null ? seekTarget : v.currentTime;
    seekTarget = Math.max(r.start + 2, Math.min(r.end, base + sec));
    updateTimeline();
    clearTimeout(seekTimer);
    seekTimer = setTimeout(function () {
      var to = seekTarget; seekTarget = null;
      if (!shakaPlayer) return;
      log('saltar para ' + Math.round(shakaPlayer.seekRange().end - to) + ' s antes do direto');
      v.currentTime = to;
      if (v.paused) v.play();
      updateTimeline();
    }, 450);
  }

  // ---------------- motor Shaka (EME) ----------------
  function shakaAvailable() {
    return !!(window.shaka && shaka.Player && shaka.Player.isBrowserSupported());
  }

  function startShaka(pb) {
    var v = video();
    v.style.display = 'block';
    if (!v._dbg) {   // eventos do <video> no registo (diagnóstico)
      v._dbg = true;
      ['loadstart', 'loadedmetadata', 'canplay', 'playing', 'waiting', 'stalled', 'emptied', 'encrypted'].forEach(function (n) {
        v.addEventListener(n, function () { log('video: ' + n); });
      });
      v.addEventListener('error', function () {
        var me = v.error || {};
        log('video: error code=' + me.code + ' msg=' + (me.message || '') + ' src=' + String(v.src).substr(0, 40));
      });
    }
    document.getElementById('av-player').style.display = 'none';
    // polyfills do Shaka (inclui correções para Tizen) — uma vez
    if (!window._shakaPoly) { shaka.polyfill.installAll(); window._shakaPoly = true; }
    // sem MediaSource antecipado: só é criado no load (o Tizen 4 recusa um MediaSource vazio)
    shakaPlayer = new shaka.Player();
    var c = cur;

    shakaPlayer.addEventListener('error', function (ev) {
      var e = ev.detail || {};
      log('erro shaka ' + e.code + ' (cat ' + e.category + ') ' + JSON.stringify(e.data || []).substr(0, 200));
      UI.toast('Erro de reprodução (' + e.code + ')');
    });
    shakaPlayer.addEventListener('buffering', function (ev) { log(ev.buffering ? 'buffering…' : 'buffering ok'); });

    var net = shakaPlayer.getNetworkingEngine();
    var LIC = shaka.net.NetworkingEngine.RequestType.LICENSE;
    net.registerRequestFilter(function (type, req) {
      if (type !== LIC || !cur) return;
      var t = licenseTarget(c);
      log((t.renewal ? 'renovação' : 'licença') + ': a pedir (challenge ' + req.body.byteLength + ' bytes)');
      req.uris = [t.url];
      req.headers = { 'Accept': 'application/json', 'Content-Type': 'application/json', 'nv-authorizations': t.auth };
      req.body = shaka.util.StringUtils.toUTF8(JSON.stringify({ challenge: toB64(req.body) }));
    });
    net.registerResponseFilter(function (type, resp) {
      if (type !== LIC || !cur) return;
      var j = JSON.parse(shaka.util.StringUtils.fromUTF8(resp.data));
      var lic = unwrapLicense(c, j);
      resp.data = fromB64(lic);
      log('licença ok (' + resp.data.length + ' bytes)');
    });

    // o certificado de serviço é opcional (sem ele, o Widevine pede-o pelo canal da licença)
    return fetch(nagra().certUrl).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (cert) { log('certificado ok (' + cert.byteLength + ' bytes)'); return new Uint8Array(cert); },
            function (e) { log('certificado falhou (' + e.message + ') — sigo sem ele'); return null; })
    .then(function (cert) {
      var adv = {};
      if (cert) adv['com.widevine.alpha'] = { serverCertificate: cert };
      shakaPlayer.configure({
        drm: { servers: { 'com.widevine.alpha': nagra().licenseServerUrl }, advanced: adv },
        preferredAudioLanguage: 'pt',
        // arrancar já na qualidade alta (por omissão o Shaka começa a estimar a rede por baixo)
        abr: { enabled: qualityPref() === 'auto', defaultBandwidthEstimate: 20000000 }
      });
      log('a abrir manifesto (shaka ' + shaka.Player.version + ')');
      return shakaPlayer.attach(v, false).then(function () { return shakaPlayer.load(pb.Path); });
    }).then(function () {
      applyQuality();
      shakaPlayer.addEventListener('adaptation', function () { showQuality(); });
      shakaPlayer.addEventListener('variantchanged', function () { showQuality(); });
      log('a reproduzir');
      var r = shakaPlayer.seekRange();
      log('timeline: ' + Math.round(r.end - r.start) + ' s (' + (shakaPlayer.isLive() ? 'direto' : 'a pedido') + ')');
      v.ontimeupdate = updateTimeline;
      // em pausa o direto continua a andar: atualizar a barra mesmo sem "timeupdate"
      clearInterval(tlTimer); tlTimer = setInterval(updateTimeline, 1000);
      return v.play();
    });
  }

  // ---------------- motor AVPlay ----------------
  function startAvplay(pb) {
    if (typeof webapis === 'undefined' || !webapis.avplay) throw new Error('AVPlay indisponível (fora da TV?)');
    av = webapis.avplay;
    var c = cur;
    document.getElementById('av-player').style.display = 'block';
    video().style.display = 'none';
    try { av.close(); } catch (e) {}
    av.open(pb.Path);
    av.setDisplayRect(0, 0, 1920, 1080);
    av.setListener({
      onbufferingstart: function () { log('buffering…'); },
      onbufferingcomplete: function () { log('buffering ok'); },
      onstreamcompleted: function () { log('fim do stream'); Player.stop(); },
      oncurrentplaytime: function (ms) { UI.playerTime(ms, av.getDuration()); },
      onerror: function (err) { log('erro AVPlay: ' + err); UI.toast('Erro de reprodução: ' + err); },
      onevent: function (t, d) { log('evento ' + t + ' ' + (d || '')); },
      ondrmevent: function (type, data) {
        log('drm evento: ' + (data && data.name) + ' (' + type + ')');
        if (!data || data.name !== 'Challenge' || !cur) return;
        var t = licenseTarget(c);
        postJson(t.url, t.auth, { challenge: data.challenge }).then(function (j) {
          var lic = unwrapLicense(c, j);
          av.setDrm('WIDEVINE_CDM', 'widevine_license_data',
                    data.session_id + 'PARAM_START_POSITION' + lic + 'PARAM_START_POSITION');
          log('licença instalada');
        }).then(null, function (e) { log('licença falhou: ' + e.message); });
      }
    });
    av.setDrm('WIDEVINE_CDM', 'Initialize', '');
    av.setDrm('WIDEVINE_CDM', 'widevine_app_session', pb.SessionId || String(Date.now()));
    av.setDrm('WIDEVINE_CDM', 'widevine_data_type', 'mpeg-dash');
    av.prepareAsync(function () { log('a reproduzir'); av.play(); },
      function (err) { log('prepare falhou: ' + err); UI.toast('Falha ao preparar: ' + err); });
  }

  // app fechada/reinstalada a meio de um canal: fechar a sessão Nagra (não ocupar o limite da conta)
  function onUnload() { if (cur && cur.sessionToken) ssmTeardown(cur.sessionToken, true); }
  window.addEventListener('beforeunload', onUnload);
  window.addEventListener('pagehide', onUnload);

  return {
    log: function () { return dbg.slice(); },

    // assetId de um canal, ex. "EPGC419"
    playAsset: function (assetId) {
      Player.stop();
      dbg = [];
      // página de desenvolvimento no PC: sem Widevine o vídeo nunca toca, e cada tentativa
      // abriria uma sessão Nagra que ocupava o limite da conta (a TV deixava de conseguir tocar)
      if (window.NOSTV_DEV_NO_PLAYBACK) {
        log('asset ' + assetId + ': reprodução desligada no PC (dev)');
        return Promise.reject(new Error('reprodução desligada na página de desenvolvimento'));
      }
      var engine = shakaAvailable() ? 'shaka' : 'avplay';
      log('asset ' + assetId + ' (motor ' + engine + ')');
      return window.Api.playbackPath(assetId).then(function (pb) {
        log('path ok (SessionControl ' + pb.SessionControl + ')');
        cur = { pb: pb, sessionToken: null, licenses: 0, engine: engine };
        var mine = cur;
        return ssmSetup(pb).then(function (tok) {
          if (cur !== mine) { ssmTeardown(tok); return; }   // entretanto mudou de canal: não deixar a sessão aberta
          cur.sessionToken = tok;
          return engine === 'shaka' ? startShaka(pb) : startAvplay(pb);
        }).then(null, function (e) {
          // não arrancou: fecha já a sessão (senão ficava a contar para o limite até expirar)
          if (cur === mine && mine.sessionToken) { ssmTeardown(mine.sessionToken); mine.sessionToken = null; }
          throw e;
        });
      });
    },

    // ▲ = melhor, ▼ = pior; a última opção é "Automática". A escolha fica guardada.
    cycleQuality: function (dir) {
      if (!shakaPlayer) return;
      var opts = qualityOptions(), pref = qualityPref(), i = 0;
      for (var k = 0; k < opts.length; k++) if (opts[k].id === pref) i = k;
      i = Math.max(0, Math.min(opts.length - 1, i + (dir > 0 ? -1 : 1)));
      try { localStorage.setItem(QKEY, opts[i].id); } catch (e) {}
      applyQuality();
      UI.toast('Qualidade: ' + opts[i].label);
    },

    // ◀ ▶: recuar/avançar (segundos); no AVPlay, salto relativo do próprio leitor
    seekBy: function (sec) {
      if (shakaPlayer) return seekBy(sec);
      if (!av) return;
      try { sec > 0 ? av.jumpForward(sec * 1000) : av.jumpBackward(-sec * 1000); } catch (e) { log('salto falhou: ' + e.message); }
    },

    // volta ao ponto mais recente do direto
    goLive: function () {
      if (!shakaPlayer || !shakaPlayer.isLive()) return;
      clearTimeout(seekTimer); seekTarget = null;
      var v = video();
      v.currentTime = shakaPlayer.seekRange().end;
      if (v.paused) v.play();
      log('ir para o direto');
      updateTimeline();
    },

    // retângulo do vídeo: { left, top, width, height } (player pequeno, por cima da app) ou null (ecrã inteiro)
    setViewport: function (r) {
      var v = video();
      if (r) {
        v.style.left = r.left + 'px'; v.style.top = r.top + 'px';
        v.style.width = r.width + 'px'; v.style.height = r.height + 'px';
        v.style.zIndex = 2;
      } else {
        v.style.left = v.style.top = v.style.width = v.style.height = v.style.zIndex = '';
      }
      if (av) try { r ? av.setDisplayRect(r.left, r.top, r.width, r.height) : av.setDisplayRect(0, 0, 1920, 1080); } catch (e) {}
    },

    // há um canal a tocar (ou a abrir)?
    isActive: function () { return !!cur; },

    // atualiza qualidade/dicas/tempo do ecrã do player (ao passar do player pequeno para ecrã inteiro)
    refreshUi: function () { showQuality(); updateTimeline(); },

    isPlaying: function () {
      if (shakaPlayer) { var v = video(); return !v.paused && !v.ended; }
      try { return !!av && av.getState() === 'PLAYING'; } catch (e) { return false; }
    },

    togglePause: function () {
      if (shakaPlayer) { var v = video(); if (v.paused) v.play(); else v.pause(); return; }
      if (!av) return;
      var st = av.getState();
      if (st === 'PLAYING') av.pause(); else if (st === 'PAUSED') av.play();
    },

    // nunca bloqueia o regresso ao menu: cada passo isolado
    stop: function () {
      var c = cur; cur = null;
      clearInterval(tlTimer); tlTimer = null;
      clearTimeout(seekTimer); seekTarget = null;
      if (shakaPlayer) {
        var p = shakaPlayer; shakaPlayer = null;
        try { video().pause(); } catch (e) {}
        p.destroy().then(null, function () {});
        video().style.display = 'none';
      }
      if (av) {
        try { av.stop(); } catch (e) {}
        try { av.close(); } catch (e) {}
        av = null;
      }
      if (c) ssmTeardown(c.sessionToken);
    }
  };
})();
