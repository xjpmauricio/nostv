/*
 * Registo do dispositivo e assinatura de pedidos (Nagra DAS) — igual à app web nostv.pt.
 *
 * Usa o SDK web oficial (das-web-sdk.js), carregado em tempo de execução a partir da
 * própria nostv.pt (não é copiado para este projeto). Fluxo:
 *   init(opVault) -> openSession -> getChallenge -> POST /devices/signin -> importLicense
 * Depois, os pedidos de reprodução levam X-Core-Signature/SignKey/SignAlgo/AuthorizationTime.
 */
window.Das = (function () {
  // 1º a cópia que o Instalar.cmd põe no pacote; se não existir, diretamente da nostv.pt
  var SDK_URLS = ['js/das-web-sdk.js',
                  'https://nostv.pt/assets/packages/device_manager/web/lib/das-web-sdk.js'];
  var OPVAULT = 'https://nos71zv1-ov.anycast.nagra.com/filedownload/v1/opvault/';
  // a app web identifica-se assim; usamos os mesmos valores
  var DEV = { scheme: 'web', subType: 'pc', brand: 'pc', model: 'chrome' };

  var sid = null, reg = null, pending = null;

  function ok(r, step) {
    if (!r || r.status !== 'NV_DAS_SUCCESS') {
      throw new Error('DAS ' + step + ': ' + (r && r.status));
    }
    return r;
  }

  function loadSdk() {
    if (typeof window.openSession === 'function') return Promise.resolve();
    var tried = [];
    function attempt(i) {
      if (i >= SDK_URLS.length) return Promise.reject(new Error('não consegui carregar o SDK DAS (' + tried.join('; ') + ')'));
      return new Promise(function (res, rej) {
        var s = document.createElement('script');
        s.src = SDK_URLS[i];
        s.onload = function () {
          if (typeof window.openSession === 'function') res();
          else { tried.push(SDK_URLS[i].split('/')[0] + ': carregou mas sem API'); rej(); }
        };
        s.onerror = function () { tried.push((i ? 'nostv.pt' : 'pacote') + ': falhou'); rej(); };
        document.head.appendChild(s);
      }).then(null, function () { return attempt(i + 1); });
    }
    return attempt(0);
  }

  function deviceHeaders() {
    return {
      'X-Core-DeviceSubType': DEV.subType,
      'X-Core-DeviceBrandId': DEV.brand,
      'X-Core-DeviceModelId': DEV.model,
      'X-Core-DeviceName': DEV.brand + ' ' + DEV.model
    };
  }

  function register() {
    return loadSdk()
      .then(function () { return window.init(OPVAULT); })
      .then(function (r) { ok(r, 'init'); return window.openSession(); })
      // o SDK responde sempre { status, message, data }
      .then(function (r) { ok(r, 'openSession'); sid = r.data;
        if (!sid) throw new Error('DAS openSession sem id');
        return window.getChallenge(sid); })
      .then(function (r) { ok(r, 'getChallenge');
        var challenge = r.data;
        if (!challenge) throw new Error('DAS getChallenge sem desafio');
        return window.Api.raw('/devices/signin', {
          method: 'POST', body: { DasScheme: DEV.scheme, Challenge: challenge },
          headers: deviceHeaders(), _noDas: true
        }); })
      .then(function (d) {
        if (!d || !d.DasEncriptedKey) throw new Error('signin sem chave do dispositivo');
        reg = d;
        return window.importLicense(sid, d.DasEncriptedKey);
      })
      .then(function (r) { ok(r, 'importLicense'); console.log('[das] dispositivo registado', reg.DeviceId); });
  }

  return {
    ready: function () { return !!reg; },
    deviceId: function () { return reg ? reg.DeviceId : null; },

    // registo (uma vez por arranque, como a web); pedidos concorrentes partilham a promessa
    ensure: function () {
      if (reg) return Promise.resolve();
      if (!pending) pending = register().then(null, function (e) { pending = null; throw e; });
      return pending;
    },

    // cabeçalhos assinados para um pedido (ctx: { accountId, profileId })
    signedHeaders: function (ctx) {
      var self = this;
      return self.ensure().then(function () {
        var t = new Date().toISOString();
        var parts = ['x-core-accountid=' + (ctx.accountId || ''),
                     'x-core-authorizationtime=' + t,
                     'x-core-profileid=' + (ctx.profileId || '')].sort();
        return window.sign(sid, reg.SignKeyId, parts.join(','), 'String').then(function (r) {
          ok(r, 'sign');
          var sig = r.data;
          if (!sig) throw new Error('DAS sign sem assinatura');
          var h = deviceHeaders();
          h['X-Core-AuthorizationTime'] = t;
          h['X-Core-SignAlgo'] = reg.SignAlgo;
          h['X-Core-SignKey'] = reg.EncryptedSignKey;
          h['X-Core-Signature'] = sig;
          return h;
        });
      });
    }
  };
})();
