/*
 * Configuração base da app.
 * Os valores reais vêm do bootstrap remoto (bootstrap.nos.pt); este objeto é
 * o fallback e espelha o que foi observado na app Android 11.5.0.1.
 * Ver ../ANALISE.md secção 2.
 */
window.NOSTV_CONFIG = {
  // tag da app usada pelo backend para escolher o contexto correto
  appTag: 'nostv',

  // URL do bootstrap remoto. "_v3" era o caminho Android; para TV a NOS
  // terá outro contexto (ex.: nostv_tizen_v1). Até confirmarmos, usamos o
  // fallback local abaixo.
  bootstrapUrl: 'https://bootstrap.nos.pt/bootstrap/nostv/nostv_android_v3.json',

  // Secções que não queremos na TV, mesmo que o bootstrap remoto as traga.
  hiddenMenuIds: [],

  // ---- Fallback local (usado se o bootstrap remoto falhar) ----
  fallback: {
    oauth2: {
      authorizeUrl: 'https://api.clg.nos.pt/nosid/oauth2/v3/authorize',
      tokenUrl: 'https://api.clg.nos.pt/nosid/oauth2/v3/token',
      logoutUrl: 'https://api.clg.nos.pt/nosid/oauth2/v3/logout',
      revokeUrl: 'https://api.clg.nos.pt/nosid/oauth2/v3/token/revoke',
      scopes: ['openid'],
      // O client_id (o da app web nostv.pt) e o login vêm na sessão criada pelo
      // Login.cmd no PC (js/session.js) — a TV só renova tokens.
      clientId: null,
      redirectUri: null
    },
    services: {
      ottnextgen: 'https://api.clg.nos.pt/nostv/ott',
      mage: 'https://mage2.stream.nos.pt/mage/v1'
    },
    streaming: {
      widevine: {
        format: 'dash',
        nagra: {
          licenseServerUrl: 'https://nos71zv1.anycast.nagra.com/NOS71ZV1/wvls/contentlicenseservice/v1/licenses',
          certUrl: 'https://nos71zv1.anycast.nagra.com/NOS71ZV1/wvls/contentlicenseservice/v1/certificates/NOS71ZV1',
          ssmSetupUrl: 'https://nos71zv1-ssm.anycast.nagra.com/NOS71ZV1/ssm/v1/sessions/setup',
          ssmTeardownUrl: 'https://nos71zv1-ssm.anycast.nagra.com/NOS71ZV1/ssm/v1/sessions/teardown',
          ssmRenewUrl: 'https://nos71zv1-ssm.anycast.nagra.com/NOS71ZV1/ssm/v1/sessions/renewal-license-wv'
        }
      }
    },
    menu: {
      startItemId: 'home',
      items: [
        { id: 'home',     label: 'Início',    url: '/v1/mytv/root?context=ott_mobile_web_v2',          type: 'rails' },
        { id: 'browse',   label: 'Explorar',  url: '/v1/mytv/root?context=explore_area_mobile_web_v1', type: 'sections' },
        { id: 'channels', label: 'Canais',    url: null,                                                type: 'local' },
        { id: 'guide',    label: 'Guia',      url: null,                                                type: 'local' },
        { id: 'store',    label: 'Videoclube', url: '/store/v2/root/items',                             type: 'sections' }
      ]
    },
    search: { url: '/v4/search/items', minChars: 3 },
    endpoints: {
      channels: '/channels',
      channelCategories: '/channels/categories',
      epgRange: '/schedule/range/contents',
      profiles: '/v2/profiles',
      devicesSignin: '/v2/devices/signin',
      appDictionary: '/v2/appDictionary',
      bookmark: '/bookmark',
      gridItems: '/grid/items',
      nodeItems: '/nodeItems/'
    }
  }
};
