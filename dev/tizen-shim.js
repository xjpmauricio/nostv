/*
 * APENAS PARA DESENVOLVIMENTO LOCAL (browser/desktop).
 * Simula as APIs nativas do Tizen e mocka a API da NOS, para podermos testar
 * a UI, a navegação por D-pad e as views sem emulador e sem backend.
 * NÃO é incluído no index.html de produção.
 */
(function () {
  // --- Shim tizen.tvinputdevice ---
  if (typeof window.tizen === 'undefined') {
    window.tizen = { tvinputdevice: { registerKey: function (k) { console.log('[shim] registerKey', k); } } };
  }
  // --- Shim webapis.productinfo + avplay ---
  if (typeof window.webapis === 'undefined') {
    window.webapis = {
      productinfo: {
        getDuid: function () { return 'DEV-DUID-0001'; },
        getRealModel: function () { return 'DEV-TV'; },
        getFirmware: function () { return 'dev'; }
      },
      avplay: {
        _state: 'IDLE', _dur: 1800000, _pt: 0, _timer: null, _l: null,
        open: function (u) { console.log('[shim avplay] open', u); this._state = 'IDLE'; },
        close: function () { this._state = 'NONE'; clearInterval(this._timer); },
        setDisplayRect: function () {},
        setStreamingProperty: function () {},
        setDrm: function (t, c, p) { console.log('[shim avplay] setDrm', t, c, p); },
        setListener: function (l) { this._l = l; },
        getState: function () { return this._state; },
        getDuration: function () { return this._dur; },
        prepareAsync: function (ok) { var s = this; setTimeout(function () { s._state = 'PAUSED'; ok(); }, 300); },
        play: function () {
          var s = this; s._state = 'PLAYING';
          clearInterval(s._timer);
          s._timer = setInterval(function () {
            s._pt += 1000; if (s._l && s._l.oncurrentplaytime) s._l.oncurrentplaytime(s._pt);
            if (s._pt >= s._dur && s._l && s._l.onstreamcompleted) s._l.onstreamcompleted();
          }, 1000);
        },
        pause: function () { this._state = 'PAUSED'; clearInterval(this._timer); },
        stop: function () { this._state = 'IDLE'; this._pt = 0; clearInterval(this._timer); }
      }
    };
  }

  // --- Modo ?real: API NOS verdadeira com a sessão do Login.cmd (.sessao/, só no PC) ---
  if (/[?&]real/.test(location.search)) {
    try {
      var x = new XMLHttpRequest(); x.open('GET', '../.sessao/nos-session.json', false); x.send();
      if (x.status === 200) localStorage.setItem('nostv.session', x.responseText.replace(/^﻿/, ''));
      else console.warn('[shim] sem .sessao/nos-session.json — corre o Login.cmd');
    } catch (e) { console.warn('[shim] sessão real:', e); }
    document.addEventListener('DOMContentLoaded', function () {
      var o = document.getElementById('av-player'); if (o) o.style.display = 'none';
    });
    console.log('[shim] modo REAL (API NOS verdadeira)');
    return;
  }

  // --- Mock da API NOS (intercepta fetch) ---
  var realFetch = window.fetch.bind(window);
  var MOCK = {
    rails: { rails: [
      { title: 'Em destaque', items: [
        { id: 'c1', title: 'Notícias', image: '' },
        { id: 'c2', title: 'Filme da Noite', image: '' },
        { id: 'c3', title: 'Desporto', image: '' } ] },
      { title: 'Rail comprida (teste de scroll)', items: (function () {
        var a = []; for (var i = 1; i <= 14; i++) a.push({ id: 'l' + i, title: 'Item ' + i, image: '' }); return a; })() },
      { title: 'Continuar a ver', items: [
        { id: 'c4', title: 'Série A — Ep. 3', image: '' },
        { id: 'c5', title: 'Documentário', image: '' } ] }
    ]},
    channels: { channels: [
      { id: 'ch1', number: 1, name: 'RTP1' }, { id: 'ch2', number: 2, name: 'RTP2' },
      { id: 'ch3', number: 3, name: 'SIC' },  { id: 'ch4', number: 4, name: 'TVI' },
      { id: 'ch5', number: 5, name: 'CNN Portugal' } ] },
    epg: { channels: [
      { name: 'RTP1', schedule: [
        { id: 'p1', start: Date.now(), title: 'Telejornal' },
        { id: 'p2', start: Date.now() + 3600000, title: 'Filme' } ] },
      { name: 'SIC', schedule: [
        { id: 'p3', start: Date.now(), title: 'Novela' } ] }
    ]},
    // ProfileId/Nickname/IsPinProtected como na API real (permite testar o PIN do perfil no PC)
    profiles: { profiles: [ { id: 'prof1', ProfileId: 'prof1', accountId: 'acc1', name: 'Principal',
                              Nickname: 'Principal', IsPinProtected: true } ] },
    playback: { videopath: 'mock://stream.mpd', license: { customData: 'mock' } }
  };
  window.fetch = function (url, opts) {
    var u = String(url);
    function json(obj) { return Promise.resolve({ ok: true, status: 200,
      headers: { get: function () { return 'application/json'; } },
      json: function () { return Promise.resolve(obj); }, text: function () { return Promise.resolve(''); } }); }
    if (u.indexOf('bootstrap.nos.pt') >= 0) return Promise.reject(new Error('mock: usa fallback'));
    if (u.indexOf('/mytv/root') >= 0 || u.indexOf('/root/items') >= 0) return json(MOCK.rails);
    if (u.indexOf('/channels') >= 0) return json(MOCK.channels);
    if (u.indexOf('/schedule/range') >= 0) return json(MOCK.epg);
    if (u.indexOf('/profiles') >= 0) return json(MOCK.profiles);
    if (u.indexOf('/mage/') >= 0 || u.indexOf('/contents/') >= 0) return json(MOCK.playback);
    console.log('[shim fetch] não mockado:', u);
    return json({});
  };

  // Login já feito, para entrar direto na app durante o dev.
  // Sessão falsa (authZ válida 1h) — ?nologin no URL para testar o ecrã sem sessão.
  try {
    if (/[?&]nologin/.test(location.search)) localStorage.removeItem('nostv.session');
    else localStorage.setItem('nostv.session', JSON.stringify({
      saved_at: '9999', client_id: 'DEV', authz_authorization: 'Basic DEV',
      authN: { refresh_token: 'DEV' },
      authZ: { access_token: 'DEV', expires_in: 3600, obtained_at: Math.floor(Date.now() / 1000) }
    }));
  } catch (e) {}
  // No browser o <object type="application/avplayer"> aparece como plugin partido: esconder.
  document.addEventListener('DOMContentLoaded', function () {
    var o = document.getElementById('av-player'); if (o) o.style.display = 'none';
  });
  console.log('[shim] ambiente de desenvolvimento ativo');
})();
