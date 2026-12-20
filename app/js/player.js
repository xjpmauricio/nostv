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
  var asset = null;   // assetId do que está a tocar (ex. "EPGC419")
  var gen = 0;        // conta os arranques: um arranque substituído por outro (mudar de canal depressa) não é erro
  var certCache = null;   // certificado Widevine (igual para todos os canais): descarregado uma vez
  var parked = null, PARK_MS = 60000;   // canal em pausa depois de sair do player (temporizador do fecho)
  function superseded() { var s = new Error('substituído por outro canal'); s.superseded = true; return s; }

  function log(m) {
    dbg.push(new Date().toISOString().substr(11, 8) + ' ' + m);
    if (dbg.length > 40) dbg.shift();
    console.log('[player] ' + m);
  }
  function nagra() { return window.CONFIG.streaming.widevine.nagra; }
  // indicador de carregamento no ecrã inteiro (no player pequeno de "Canais" não se vê: está no ecrã do player)
  function loading(on) {
    var el = document.getElementById('player-loading');
    if (el) el.className = on || covered ? '' : 'hidden';
  }

  // Ao abrir um canal o ecrã fica tapado a preto (com o indicador) até a imagem estar a tocar há meio
  // segundo: o Tizen por vezes mostra as primeiras imagens noutra escala e depois ajusta ("resize" visível).
  // A capa fica por cima do vídeo (que é um plano por baixo da página) e por baixo do menu/indicador.
  var covered = false, coverTimer = null, REVEAL_MS = 500, COVER_MAX = 15000;
  function cover(on) {
    clearTimeout(coverTimer);
    covered = on;
    var el = document.getElementById('player-cover');
    if (el) el.className = on ? '' : 'hidden';
    if (on) coverTimer = setTimeout(function () { cover(false); loading(false); }, COVER_MAX);   // nunca fica preso
    loading(on);
  }
  function revealSoon() {
    if (!covered) return;
    clearTimeout(coverTimer);
    coverTimer = setTimeout(function () { cover(false); }, REVEAL_MS);
  }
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

  // limites para o arranque, conforme a escolha guardada: altura fixa -> no máximo essa (só um teto: se o canal
  // não tiver essa altura exata usa a mais alta abaixo, em vez de o Shaka falhar); máxima/auto -> sem limites
  function startRestrictions() {
    var pref = qualityPref(), h = parseInt(pref, 10);
    return isFinite(h) ? { maxHeight: h } : {};
  }
  // depois de arrancar, os limites deixam de ser precisos (o seletor de qualidade troca à vontade)
  function clearRestrictions() {
    try { shakaPlayer.configure({ restrictions: { minHeight: 0, maxHeight: Infinity } }); } catch (e) {}
  }

  function applyQuality() {
    if (!shakaPlayer) return;
    var pref = qualityPref(), opts = qualityOptions();
    if (pref === 'auto') {
      shakaPlayer.configure({ abr: { enabled: true } });
    } else {
      var o = opts.filter(function (x) { return x.id === pref; })[0] || opts[0];
      shakaPlayer.configure({ abr: { enabled: false } });
      // só troca se ainda não estiver nessa qualidade: trocar limpa o buffer e a imagem recomeça
      // (era o "resize" visível logo a seguir a mudar de canal)
      if (o && o.track && !o.track.active) {
        log('trocar para ' + o.track.height + 'p (estava em ' + currentHeight() + ')');
        shakaPlayer.selectVariantTrack(o.track, true);
      }
    }
    log('qualidade: ' + pref + ' (' + opts.map(function (o) { return o.label; }).join(', ') + ')');
    showQuality();
  }

  function currentHeight() {
    var a = shakaPlayer && shakaPlayer.getVariantTracks().filter(function (t) { return t.active; })[0];
    return a ? a.height + 'p' : '?';
  }

  // o menu do player mostra a qualidade no botão
  function showQuality() { if (window.PlayerMenu) window.PlayerMenu.qualityChanged(); }

  // ---------------- timeline (recuar/avançar) ----------------
  // O direto da NOS guarda 2 h (timeShiftBufferDepth=PT7200S): seekRange() = [início da janela, direto].
  var LIVE_MARGIN = 12;     // s: até aqui do fim da janela conta como "Direto"
  var tlTimer = null, seekTarget = null, seekTimer = null;

  // hora de emissão (ms) = offset + currentTime*1000 — constante enquanto o manifesto é o mesmo
  function wallOffset() {
    try {
      if (!shakaPlayer || !shakaPlayer.isLive()) return null;
      var d = shakaPlayer.getPlayheadTimeAsDate();
      return d ? d.getTime() - video().currentTime * 1000 : null;
    } catch (e) { return null; }
  }

  function timeline() {
    if (!shakaPlayer) return null;
    var v = video(), r = shakaPlayer.seekRange();
    if (!isFinite(r.end) || r.end <= r.start) return null;
    var pos = seekTarget !== null ? seekTarget : v.currentTime;
    var behind = Math.max(0, r.end - pos);
    // horas de emissão (só em direto): do ponto atual, do direto e do início da janela de recuo
    var off = wallOffset();
    var at = off !== null ? new Date(off + pos * 1000) : null;
    return { start: r.start, end: r.end, pos: pos, behind: behind, live: shakaPlayer.isLive(),
             atLive: behind <= LIVE_MARGIN, at: at,
             liveAt: off !== null ? new Date(off + r.end * 1000) : null,
             startAt: off !== null ? new Date(off + r.start * 1000) : null,
             paused: v.paused, seeking: seekTarget !== null };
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
      log(shakaPlayer.isLive() ? 'saltar para ' + Math.round(shakaPlayer.seekRange().end - to) + ' s antes do direto'
                               : 'saltar para ' + Math.floor(to / 60) + ' min ' + Math.round(to % 60) + ' s do conteúdo');
      v.currentTime = to;
      if (v.paused) v.play();
      updateTimeline();
    }, 450);
  }

  // ---------------- motor Shaka (EME) ----------------
  function shakaAvailable() {
    return !!(window.shaka && shaka.Player && shaka.Player.isBrowserSupported());
  }

  // my: n.º do arranque; se entretanto se pedir outro canal, este pára em cada passo (sem tocar no leitor novo)
  function startShaka(pb, my, startTime) {
    var v = video();
    v.style.display = 'block';
    if (!v._dbg) {   // eventos do <video> no registo (diagnóstico)
      v._dbg = true;
      // a imagem chegou: tira o indicador de carregamento
      v.addEventListener('playing', function () { if (covered) revealSoon(); else loading(false); });
      // diagnóstico do "resize": cada mudança de resolução da imagem
      v.addEventListener('resize', function () { log('imagem: ' + v.videoWidth + 'x' + v.videoHeight); });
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
    var p = shakaPlayer = new shaka.Player();
    var c = cur;
    function alive() { return my === gen && shakaPlayer === p; }
    function check() { if (!alive()) throw superseded(); }

    p.addEventListener('error', function (ev) {
      var e = ev.detail || {};
      if (!alive()) return;   // leitor de um canal já abandonado: não é erro para mostrar
      log('erro shaka ' + e.code + ' (cat ' + e.category + ') ' + JSON.stringify(e.data || []).substr(0, 200));
      bookmarkNow('erro do leitor');
      cover(false);
      UI.toast('Erro de reprodução (' + e.code + ')');
    });
    p.addEventListener('buffering', function (ev) {
      if (!alive()) return;
      log(ev.buffering ? 'buffering…' : 'buffering ok');
      loading(ev.buffering);   // também ao recuar/avançar, enquanto chegam os segmentos
    });

    var net = p.getNetworkingEngine();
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

    // o certificado de serviço é opcional (sem ele, o Widevine pede-o pelo canal da licença); fica em memória
    var gotCert = certCache ? Promise.resolve(certCache) : fetch(nagra().certUrl).then(function (r) {
      if (!r.ok) throw new Error('HTTP ' + r.status);
      return r.arrayBuffer();
    }).then(function (cert) { log('certificado ok (' + cert.byteLength + ' bytes)'); return (certCache = new Uint8Array(cert)); },
            function (e) { log('certificado falhou (' + e.message + ') — sigo sem ele'); return null; });
    return gotCert.then(function (cert) {
      check();
      var adv = {};
      if (cert) adv['com.widevine.alpha'] = { serverCertificate: cert };
      p.configure({
        drm: { servers: { 'com.widevine.alpha': nagra().licenseServerUrl }, advanced: adv },
        preferredAudioLanguage: 'pt',
        // arrancar já na qualidade alta (por omissão o Shaka começa a estimar a rede por baixo)
        abr: { enabled: qualityPref() === 'auto', defaultBandwidthEstimate: 20000000 },
        // qualidade fixa (máxima ou uma altura): escolhida antes de abrir o stream, para a 1.ª imagem
        // já vir nessa resolução em vez de se trocar depois (com salto visível)
        restrictions: startRestrictions()
      });
      log('a abrir manifesto (shaka ' + shaka.Player.version + ')');
      if (startTime) log('começar em ' + Math.round(startTime) + ' s');
      return p.attach(v, false).then(function () { check(); return startTime ? p.load(pb.Path, startTime) : p.load(pb.Path); });
    }).then(function () {
      check();
      if (cur) cur.recording = !shakaPlayer.isLive();   // gravação / a pedido (só se sabe depois do manifesto)
      clearRestrictions();
      applyQuality();
      // diagnóstico do "resize": trocas de qualidade feitas pelo Shaka depois de arrancar
      shakaPlayer.addEventListener('adaptation', function () { log('qualidade mudou (adaptação): ' + currentHeight()); showQuality(); });
      shakaPlayer.addEventListener('variantchanged', function () { log('qualidade mudou: ' + currentHeight()); showQuality(); });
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
      onbufferingstart: function () { log('buffering…'); loading(true); },
      onbufferingcomplete: function () { log('buffering ok'); if (covered) revealSoon(); else loading(false); },
      onstreamcompleted: function () { log('fim do stream'); Player.stop(); },
      oncurrentplaytime: function (ms) { UI.playerTime(ms, av.getDuration()); },
      onerror: function (err) { log('erro AVPlay: ' + err); cover(false); UI.toast('Erro de reprodução: ' + err); },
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

  // ---------- ponto de visualização ("Continuar a ver"), como a app web ----------
  // POST <BookmarkSubmitLink da ação "watch"> { Bookmark: <segundos> }. A web envia ao pausar, 5 s depois
  // de avançar/recuar, em erro do leitor e ao sair do leitor; só se a posição mudou e for > 0.
  // Só conteúdos a pedido com esse link (filmes, gravações, programas já emitidos); nunca o direto.
  var bm = null;   // { link, sent, timer }
  var lastSave = Promise.resolve();
  function position() {
    if (shakaPlayer) { try { return shakaPlayer.isLive() ? 0 : video().currentTime; } catch (e) { return 0; } }
    if (av) { try { return av.getCurrentTime() / 1000; } catch (e) { return 0; } }
    return 0;
  }
  function bookmarkNow(why) {
    if (!bm) return Promise.resolve();
    clearTimeout(bm.timer); bm.timer = null;
    var s = Math.floor(position());
    if (!(s > 0) || s === bm.sent) return Promise.resolve();
    var b = bm; b.sent = s;
    log('ponto de visualização ' + s + ' s (' + why + ')');
    return window.Api.raw(b.link, { method: 'POST', body: { Bookmark: s } }).then(null, function (e) {
      if (b.sent === s) b.sent = null;   // volta a tentar na próxima ocasião
      log('ponto de visualização falhou: ' + e.message);
    });
  }
  function bookmarkSoon() {   // avançar/recuar: espera 5 s sem mexer (como a web), para não mandar um por salto
    if (!bm) return;
    clearTimeout(bm.timer);
    bm.timer = setTimeout(function () { bookmarkNow('salto'); }, 5000);
  }
  function onVideoPause() { if (cur && video().style.display !== 'none') bookmarkNow('pausa'); }
  function onVideoSeeked() { bookmarkSoon(); }
  // Home do comando / outra app à frente: guarda já
  document.addEventListener('visibilitychange', function () {
    if (document.hidden) { hiddenAt = Date.now(); bookmarkNow('app escondida'); }
    else if (hiddenAt) { var away = Date.now() - hiddenAt; hiddenAt = 0; if (away > RESUME_MS) resumed(away, 'app visível outra vez'); }
  });

  // TV desligada no comando: a app não fecha, fica suspensa (às vezes sem "visibilitychange").
  // Ao voltar horas depois a sessão Nagra, a licença, o token e o manifesto já expiraram
  // (dava "impossível reproduzir" ou ecrã preto): deteta-se o salto no relógio e reabre-se o canal do zero.
  var RESUME_MS = 90 * 1000, hiddenAt = 0, lastTick = Date.now(), lastStart = null, resumeAt = 0;
  setInterval(function () {
    var t = Date.now(), gap = t - lastTick;
    lastTick = t;
    if (gap > RESUME_MS) resumed(gap, 'relógio saltou');
  }, 5000);
  function resumed(away, why) {
    if (Date.now() - resumeAt < 10000) return;   // os dois sinais chegam quase juntos: só um reabre
    resumeAt = Date.now();
    log('voltou de suspensão (' + why + ', ' + Math.round(away / 60000) + ' min fora)');
    if (window.ErrorLog) ErrorLog.note('voltou de suspensão (' + why + ', ' + Math.round(away / 60000) + ' min fora)' +
                                       (cur && asset ? ': a reabrir ' + asset : ''));
    if (parked) { log('canal estacionado: fecha'); Player.stop(); return; }
    if (!cur || !asset) return;
    var a = asset, st = lastStart || {};
    var pos = null;
    if (cur.recording) { try { pos = Math.floor(video().currentTime) || st.t || null; } catch (e) { pos = st.t || null; } }
    log('a reabrir ' + a + ' (sessão de vídeo antiga já expirou)');
    Player.stop();
    Player.playAsset(a, pos || undefined, st.opts).then(null, function (e) {
      if (e && e.superseded) return;
      var msg = (e && e.message) || ('erro do leitor ' + (e && e.code));
      console.warn('[player] reabrir falhou: ' + msg);
      if (window.UI && UI.toast) UI.toast('Não foi possível retomar: ' + msg);
    });
  }

  // app fechada/reinstalada a meio de um canal: fechar a sessão Nagra (não ocupar o limite da conta)
  function onUnload() { bookmarkNow('app fechada'); if (cur && cur.sessionToken) ssmTeardown(cur.sessionToken, true); }
  window.addEventListener('beforeunload', onUnload);
  window.addEventListener('pagehide', onUnload);

  return {
    log: function () { return dbg.slice(); },

    // assetId de um canal, ex. "EPGC419"
    // startTime (opcional): segundos onde começar um conteúdo a pedido (ex. gravação: saltar a margem inicial)
    // opts.bookmark (opcional): BookmarkSubmitLink da ação "watch" — guarda o ponto para "Continuar a ver"
    playAsset: function (assetId, startTime, opts) {
      // o mesmo canal ficou "estacionado" há pouco (saiu-se do player): retoma sem reabrir
      // (sem novo path, sessão Nagra, licença nem manifesto)
      if (parked && assetId === asset && !startTime && shakaPlayer && cur) {
        clearTimeout(parked); parked = null;
        var v = video();
        v.style.display = 'block';
        log('retomar ' + assetId + ' (sem reabrir)');
        if (shakaPlayer.isLive()) Player.goLive(); else v.play();
        v.ontimeupdate = updateTimeline;
        clearInterval(tlTimer); tlTimer = setInterval(updateTimeline, 1000);
        showQuality();
        return Promise.resolve();
      }
      Player.stop();
      dbg = [];
      if (opts && opts.bookmark) {
        bm = { link: opts.bookmark, sent: Math.floor(startTime || 0) || null, timer: null };
        var vv = video();
        vv.removeEventListener('pause', onVideoPause); vv.addEventListener('pause', onVideoPause);
        vv.removeEventListener('seeked', onVideoSeeked); vv.addEventListener('seeked', onVideoSeeked);
      }
      // página de desenvolvimento no PC: sem Widevine o vídeo nunca toca, e cada tentativa
      // abriria uma sessão Nagra que ocupava o limite da conta (a TV deixava de conseguir tocar)
      if (window.NOSTV_DEV_NO_PLAYBACK) {
        log('asset ' + assetId + ': reprodução desligada no PC (dev)');
        return Promise.reject(new Error('reprodução desligada na página de desenvolvimento'));
      }
      asset = assetId;
      lastStart = { t: startTime, opts: opts };
      var my = ++gen;
      var engine = shakaAvailable() ? 'shaka' : 'avplay';
      log('asset ' + assetId + ' (motor ' + engine + ')');
      cover(true);   // ecrã preto + indicador até a imagem estar a tocar (e já ajustada)
      return window.Api.playbackPath(assetId).then(function (pb) {
        if (my !== gen) throw superseded();   // já se pediu outro canal: nem abre sessão
        log('path ok (SessionControl ' + pb.SessionControl + ')');
        cur = { pb: pb, sessionToken: null, licenses: 0, engine: engine };
        var mine = cur;
        return ssmSetup(pb).then(function (tok) {
          // entretanto mudou de canal: fecha logo esta sessão (senão contam para o limite da conta: erro 1007)
          if (my !== gen || cur !== mine) { ssmTeardown(tok); throw superseded(); }
          cur.sessionToken = tok;
          return engine === 'shaka' ? startShaka(pb, my, startTime) : startAvplay(pb);
        }).then(null, function (e) {
          // não arrancou: fecha já a sessão (senão ficava a contar para o limite até expirar)
          if (cur === mine && mine.sessionToken) { ssmTeardown(mine.sessionToken); mine.sessionToken = null; }
          throw e;
        });
      }).then(null, function (e) {
        // entretanto pediu-se outro canal: o "erro" é só o arranque antigo a ser interrompido
        // (ex.: "play() request was interrupted by a call to pause()") — não mostrar nada
        if (my !== gen || (e && e.superseded)) {
          log('arranque de ' + assetId + ' substituído' + (e && e.superseded ? '' : ' (' + ((e && e.message) || e) + ')'));
          throw superseded();
        }
        cover(false);   // falhou: sem capa nem indicador para sempre
        throw e;
      });
    },

    // ---- qualidade (menu do player) ----
    // opções [{ id, label }]: máxima, outras alturas, "Automática"
    qualities: function () { return qualityOptions().map(function (o) { return { id: o.id, label: o.label }; }); },
    quality: function () { return qualityPref(); },
    // texto curto para o botão (ex. "1080p", "Auto")
    qualityLabel: function () {
      if (!shakaPlayer) return '';
      return qualityPref() === 'auto' ? 'Auto' : currentHeight();
    },
    setQuality: function (id) {
      if (!shakaPlayer) return;
      try { localStorage.setItem(QKEY, id); } catch (e) {}
      applyQuality();
    },

    currentAsset: function () { return asset; },
    // conteúdo aberto é uma gravação / a pedido (não é direto) — falso enquanto ainda carrega
    isRecording: function () { return !!(cur && cur.recording); },
    isLive: function () { try { return !!shakaPlayer && shakaPlayer.isLive(); } catch (e) { return false; } },

    // salta para uma hora de emissão (ex. início do programa). Devolve 'ok', 'clipped' (antes do início
    // da janela de recuo: vai para o ponto mais antigo) ou false (sem horas de emissão: a pedido vai ao início)
    seekToDate: function (d) {
      if (!shakaPlayer) return false;
      var v = video(), r = shakaPlayer.seekRange(), off = wallOffset();
      clearTimeout(seekTimer); seekTarget = null;
      var to = off !== null ? (d.getTime() - off) / 1000 : r.start;
      var clipped = to < r.start + 2;
      v.currentTime = Math.max(r.start + 2, Math.min(r.end, to));
      if (v.paused) v.play();
      log('saltar para ' + (off !== null ? new Date(off + v.currentTime * 1000).toISOString().substr(11, 8) : 'o início'));
      updateTimeline();
      return off === null ? false : (clipped ? 'clipped' : 'ok');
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

    // promessa do último envio do ponto (ao sair da app, esperar por ele antes de fechar)
    bookmarkSaved: function () { return lastSave; },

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

    // sair do player sem fechar logo: o canal fica em pausa e escondido durante PARK_MS; se se voltar
    // ao mesmo canal nesse tempo retoma-se (playAsset), senão fecha-se como no stop()
    park: function () {
      if (!shakaPlayer || !cur) return Player.stop();   // AVPlay ou nada a tocar: fecha já
      bookmarkNow('saída do leitor');
      clearTimeout(parked);
      cover(false);
      clearInterval(tlTimer); tlTimer = null;
      clearTimeout(seekTimer); seekTarget = null;
      var v = video();
      v.ontimeupdate = null;
      try { v.pause(); } catch (e) {}
      v.style.display = 'none';
      log('estacionado ' + asset + ' (fecha daqui a ' + PARK_MS / 1000 + ' s)');
      parked = setTimeout(function () { parked = null; log('estacionamento expirou'); Player.stop(); }, PARK_MS);
    },

    // nunca bloqueia o regresso ao menu: cada passo isolado
    stop: function () {
      var saved = bookmarkNow('saída do leitor');   // lê a posição antes de destruir o leitor
      if (bm) { clearTimeout(bm.timer); bm = null; }
      lastSave = saved;
      clearTimeout(parked); parked = null;
      var c = cur; cur = null; asset = null; gen++;
      cover(false);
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
