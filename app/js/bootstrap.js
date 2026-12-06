/*
 * Carrega a configuração remota (bootstrap) com fallback local.
 * Normaliza tudo para window.CONFIG, usado pelo resto da app.
 */
window.Bootstrap = (function () {
  // nomes de menu em português (o bootstrap só traz o "deeplink.name", ex.: "inicio")
  var LABELS = { home: 'Início', browse: 'Explorar', channels: 'Canais', guide: 'Guia', store: 'Videoclube' };

  // retira do menu as secções que não queremos (config.hiddenMenuIds)
  function filterMenu(cfg) {
    var hidden = window.NOSTV_CONFIG.hiddenMenuIds || [];
    cfg.menu.items = cfg.menu.items.filter(function (it) { return hidden.indexOf(it.id) < 0; });
    if (!cfg.menu.items.some(function (it) { return it.id === cfg.menu.startItemId; })) {
      cfg.menu.startItemId = cfg.menu.items.length ? cfg.menu.items[0].id : null;
    }
    return cfg;
  }

  function fromRemote(json) {
    // Mapeia o formato observado (chaves com pontos) para o nosso modelo.
    var login = (json['login'] && json['login'].oauth2) || {};
    var authN = (login['auth.n']) || {};
    var svc = {};
    (json['services'] || []).forEach(function (s) { svc[s.name] = s.url; });
    var wv = (((json['streaming'] || {}).widevine) || {}).nagra || {};
    var menu = json['menu'] || {};
    return {
      oauth2: {
        authorizeUrl: authN['authorize.url'],
        tokenUrl: authN['token.url'],
        logoutUrl: authN['logout.url'],
        scopes: authN['scopes'] || ['openid'],
        clientId: window.NOSTV_CONFIG.fallback.oauth2.clientId,
        redirectUri: window.NOSTV_CONFIG.fallback.oauth2.redirectUri
      },
      services: {
        ottnextgen: svc['ottnextgen'],
        mage: svc['mage']
      },
      // campos em falta no bootstrap remoto (ex.: o certificado) vêm do fallback local
      streaming: { widevine: { nagra: (function (fb) {
        return {
          licenseServerUrl: wv['license.server.url'] || fb.licenseServerUrl,
          certUrl: wv['license.server.cert.url'] || fb.certUrl,
          ssmSetupUrl: wv['session.setup.url'] || fb.ssmSetupUrl,
          ssmTeardownUrl: wv['session.teardown.url'] || fb.ssmTeardownUrl,
          ssmRenewUrl: wv['license.server.renew.url'] || fb.ssmRenewUrl
        };
      })(window.NOSTV_CONFIG.fallback.streaming.widevine.nagra) }},
      menu: {
        startItemId: menu['start.menu.item.id'] || 'home',
        items: (menu['items'] || []).map(function (it) {
          return { id: it.id, label: LABELS[it.id] || it['deeplink.name'], url: it.url, type: it.type };
        })
      },
      search: {
        url: (json['search'] || {}).url || '/v4/search/items',
        minChars: (json['search'] || {})['minimum.chars'] || 3
      },
      endpoints: window.NOSTV_CONFIG.fallback.endpoints
    };
  }

  return {
    load: function () {
      var url = window.NOSTV_CONFIG.bootstrapUrl;
      return fetch(url, { headers: { 'Accept': 'application/json' } })
        .then(function (r) {
          if (!r.ok) throw new Error('bootstrap HTTP ' + r.status);
          return r.json();
        })
        .then(function (json) {
          window.CONFIG = filterMenu(fromRemote(json));
          window.CONFIG._source = 'remote';
          console.log('[bootstrap] remoto OK');
          return window.CONFIG;
        })
        .catch(function (e) {
          console.warn('[bootstrap] remoto falhou, uso fallback local:', e.message);
          window.CONFIG = filterMenu(JSON.parse(JSON.stringify(window.NOSTV_CONFIG.fallback)));
          window.CONFIG._source = 'fallback';
          return window.CONFIG;
        });
    }
  };
})();
