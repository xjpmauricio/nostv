/*
 * Cliente da API OTT da NOS.
 * Junta: base do serviço + Authorization Bearer + headers X-Core-* +
 * assinatura do dispositivo (quando o DAS SDK existir).
 * Ver ../ANALISE.md secções 3 e 5.
 */
window.Api = (function () {
  var ctx = { accountId: null, profileId: null, ratingLimit: null };

  function base() { return window.CONFIG.services.ottnextgen; }

  function request(path, opts) {
    opts = opts || {};
    // tokens válidos antes de cada pedido (renova sozinho quando expiram)
    if (!opts._fresh && window.Auth.hasSession()) {
      return window.Auth.ensureFresh().then(function () {
        return request(path, Object.assign({}, opts, { _fresh: true }));
      });
    }
    // pedidos de reprodução vão assinados pelo dispositivo (Nagra DAS, como a web)
    if (opts.signed && !opts._signed) {
      return window.Das.signedHeaders(ctx).then(function (sh) {
        return request(path, Object.assign({}, opts, { _signed: true, headers: Object.assign({}, opts.headers || {}, sh) }));
      });
    }
    var method = opts.method || 'GET';
    var url = /^https?:/.test(path) ? path : base() + path;
    var body = opts.body ? JSON.stringify(opts.body) : null;

    var headers = Object.assign(
      { 'Accept': 'application/json' },
      body ? { 'Content-Type': 'application/json' } : {},
      window.DeviceManager.coreHeaders(ctx),
      window.DeviceManager.signRequest(method, url, body),
      opts.headers || {}
    );
    var tok = window.Auth.accessToken();
    if (tok) headers['Authorization'] = 'Bearer ' + tok;

    return fetch(url, { method: method, headers: headers, body: body })
      .then(function (r) {
        if (r.status === 401 && !opts._retried && window.Auth.hasSession()) {
          return window.Auth.ensureFresh(true).then(function () {
            return request(path, Object.assign({}, opts, { _retried: true }));
          });
        }
        if (!r.ok) {
          var err = new Error('API ' + r.status + ' em ' + path);
          err.status = r.status;
          if (r.status === 401 || r.status === 403) {
            err.hint = window.DeviceManager.isSigningAvailable()
              ? 'Não autorizado.'
              : 'Provável falha de assinatura: falta o Nagra DAS SDK de TV (ver ANALISE.md §5).';
          }
          // a API explica muitos erros em { Info:{ Code, Title, Message } } (ex.: PIN errado)
          return r.text().then(function (t) {
            try { var j = JSON.parse(t); err.info = (j && (j.Info || j)) || null; } catch (x) {}
            throw err;
          }, function () { throw err; });
        }
        var ct = r.headers.get('content-type') || '';
        return ct.indexOf('json') >= 0 ? r.json() : r.text();
      });
  }

  return {
    setContext: function (c) { ctx = Object.assign(ctx, c); },
    getContext: function () { return ctx; },

    // Navegação / catálogo
    root: function (menuUrl) { return request(menuUrl); },
    node: function (path) { return request(window.CONFIG.endpoints.nodeItems + path); },
    gridItems: function (path) { return request(window.CONFIG.endpoints.gridItems + '?' + path); },
    search: function (q) {
      return request(window.CONFIG.search.url + '?q=' + encodeURIComponent(q));
    },

    // Canais / EPG
    channels: function () { return request(window.CONFIG.endpoints.channels); },
    channelCategories: function () { return request(window.CONFIG.endpoints.channelCategories); },
    epgRange: function (fromISO, toISO, channelIds) {
      return request(window.CONFIG.endpoints.epgRange + '?' + Util.qs({
        from: fromISO, to: toISO, channels: channelIds ? channelIds.join(',') : null
      }));
    },

    // Perfis / dispositivo
    profiles: function () { return request(window.CONFIG.endpoints.profiles); },
    deviceSignin: function () {
      return request(window.CONFIG.endpoints.devicesSignin, { method: 'POST', body: {} });
    },
    appDictionary: function () { return request(window.CONFIG.endpoints.appDictionary); },

    // Playback: { Path (manifesto DASH), ClmToken, SessionControl, LicenseProvider, ... }
    // assetId: ex. "EPGC419" (canal em direto)
    playbackPath: function (assetId) {
      return request('/v2/assets/' + encodeURIComponent(assetId) + '/video/dash/path', { signed: true });
    },
    playbackFromLink: function (link) { return request(link, { signed: true }); },

    raw: request
  };
})();
