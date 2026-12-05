/*
 * Identidade e assinatura do dispositivo.
 *
 * ⚠️ PONTO CRÍTICO (ver ../ANALISE.md secção 5).
 * A app Android assina CADA pedido à API com os headers X-Core-Signature /
 * X-Core-SignKey / X-Core-SignAlgo, gerados pelo *Nagra DAS SDK* (uma lib
 * nativa proprietária: initDasSDK / getChallengeDasSDK / openSessionDasSDK /
 * generateSignatureDasSDK / importLicenseDasSDK).
 *
 * Não é possível reproduzir essa assinatura a partir da app Android sem
 * extrair chaves protegidas — não o fazemos. Para a API de produção aceitar
 * os pedidos é preciso a versão Tizen/SmartTV do DAS SDK + uma API key
 * atribuída pela NOS.
 *
 * Esta classe isola esse detalhe atrás de uma interface. Enquanto não houver
 * SDK, signRequest() devolve headers vazios: o login e as chamadas que não
 * exigem assinatura podem ser testadas; as que exigem vão falhar com 401/403,
 * o que é esperado e fica registado no ecrã.
 */
window.DeviceManager = (function () {
  var info = null;

  function readTizenInfo() {
    var d = {
      deviceId: 'UNKNOWN',
      modelName: 'TizenTV',
      brand: 'Samsung',
      deviceType: 'TV',
      deviceSubType: 'SmartTV',
      deviceName: 'Samsung TV',
      firmware: 'unknown'
    };
    try {
      if (typeof webapis !== 'undefined' && webapis.productinfo) {
        d.deviceId = webapis.productinfo.getDuid ? webapis.productinfo.getDuid() : d.deviceId;
        d.modelName = webapis.productinfo.getRealModel ? webapis.productinfo.getRealModel() : d.modelName;
        d.firmware = webapis.productinfo.getFirmware ? webapis.productinfo.getFirmware() : d.firmware;
      }
    } catch (e) {
      console.warn('[device] productinfo indisponível', e && e.message);
    }
    return d;
  }

  return {
    init: function () {
      info = readTizenInfo();
      console.log('[device] identidade', info);
      // TODO(NOS SDK): DeviceManager.initDasSDK() aqui, quando o SDK existir.
      return Promise.resolve(info);
    },

    getInfo: function () { return info || readTizenInfo(); },

    // Headers X-Core-* não relacionados com assinatura (podemos preencher já).
    coreHeaders: function (ctx) {
      ctx = ctx || {};
      var d = this.getInfo();
      // iguais aos da app web nostv.pt (a API aceita-os sem assinatura Nagra)
      var h = {
        // depois do registo DAS, a NOS atribui o DeviceId (como na web)
        'X-Core-DeviceId': (window.Das && window.Das.deviceId()) || d.deviceId,
        'X-Core-DeviceType': 'web',
        'X-Core-Language': 'pt',
        'X-Core-TimeZoneOffset': String(-new Date().getTimezoneOffset()),
        'X-Core-AppVersion': '1000000',
        'X-Core-ContentRatingLimit': String(ctx.ratingLimit || 0)
      };
      var key = window.Auth && window.Auth.apiKey();
      if (key) h['X-Apikey'] = key;
      // (o accountId não vai em cabeçalho: só entra no texto assinado, ver das.js)
      if (ctx.profileId) h['X-Core-ProfileId'] = ctx.profileId;
      return h;
    },

    // Assinatura por pedido — por fornecer (Nagra DAS SDK).
    // method/url/body são a entrada típica de um esquema HMAC de pedido.
    signRequest: function (/* method, url, body */) {
      // Sem SDK: devolve nada. Quando houver SDK:
      //   var t = Date.now();
      //   var sig = webapis.nagra.das.generateSignature(method, url, body, t);
      //   return { 'X-Core-AuthorizationTime': t, 'X-Core-SignAlgo': 'HMAC-SHA256',
      //            'X-Core-SignKey': sig.key, 'X-Core-Signature': sig.value };
      return {};
    },

    isSigningAvailable: function () { return false; }
  };
})();
