/*
 * Autenticação NOS — o mesmo modelo da app web nostv.pt, em duas fases:
 *   authN (NOS ID): access_token + id_token + refresh_token, via OAuth2 Code + PKCE;
 *   authZ (NOS TV): token obtido trocando o id_token (grant jwt-bearer) — é o usado na API.
 *
 * Login sem escrever a password na TV: corre-se o Login.cmd uma vez no PC (login na
 * página oficial NOS), e o Instalar.cmd põe a sessão em js/session.js (window.NOS_SESSION).
 * A partir daí a TV renova os tokens sozinha com o refresh_token e guarda-os em localStorage.
 * A app nunca vê nem guarda a password.
 */
window.Auth = (function () {
  var KEY = 'nostv.session';
  var MARGIN = 120; // renovar 2 min antes de expirar
  var s = null;     // { saved_at, client_id, authz_authorization, authN:{...}, authZ:{...} }
  var pending = null;

  function now() { return Math.floor(Date.now() / 1000); }
  function save() { try { localStorage.setItem(KEY, JSON.stringify(s)); } catch (e) {} }
  function tokenUrl() { return window.CONFIG.oauth2.tokenUrl; }

  function jwtExp(jwt) {
    try {
      var p = jwt.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      while (p.length % 4) p += '=';
      return JSON.parse(atob(p)).exp || 0;
    } catch (e) { return 0; }
  }
  function valid(t, jwtField) {
    if (!t) return false;
    var exp = jwtField && t[jwtField] ? jwtExp(t[jwtField])
            : (t.obtained_at || 0) + (t.expires_in || 0);
    return exp - MARGIN > now();
  }

  function post(fields, headers) {
    return fetch(tokenUrl(), {
      method: 'POST',
      headers: Object.assign({ 'Content-Type': 'application/x-www-form-urlencoded' }, headers || {}),
      body: Util.qs(fields)
    }).then(function (r) {
      return r.text().then(function (txt) {
        var j = null; try { j = JSON.parse(txt); } catch (e) {}
        if (!r.ok) {
          var err = new Error('token HTTP ' + r.status + (j && j.error ? ' (' + j.error + ')' : ''));
          err.status = r.status; err.oauth = j && j.error;
          throw err;
        }
        j.obtained_at = now();
        return j;
      });
    });
  }

  // authN: refresh_token -> novos access/id tokens (o refresh_token pode rodar)
  function refreshAuthN() {
    if (!s.authN || !s.authN.refresh_token) return Promise.reject(new Error('sem refresh_token'));
    return post({ grant_type: 'refresh_token', refresh_token: s.authN.refresh_token, client_id: s.client_id })
      .then(function (t) { s.authN = Object.assign({}, s.authN, t); save(); });
  }

  // authZ: id_token -> token NOS TV
  function authorize() {
    return post({ grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer', assertion: s.authN.id_token, scope: 'openid' },
                { Authorization: s.authz_authorization })
      .then(function (t) { s.authZ = t; save(); });
  }

  // A NOS não dá refresh_token a este cliente, mas o id_token dura ~1 ano:
  // a autorização NOS TV (5 h) renova-se com ele. Só quando expirar é preciso novo Login.cmd.
  function doEnsure(force) {
    if (!s) return Promise.reject(new Error('sem sessão'));
    if (!force && valid(s.authZ)) return Promise.resolve();
    if (valid(s.authN, 'id_token')) return authorize();
    if (s.authN && s.authN.refresh_token) return refreshAuthN().then(authorize);
    var e = new Error('sessão NOS expirada'); e.oauth = 'invalid_grant';
    return Promise.reject(e);
  }

  return {
    // carrega a sessão: a guardada na TV, ou a que veio no pacote (se for mais recente)
    restore: function () {
      var stored = null;
      try { stored = JSON.parse(localStorage.getItem(KEY) || 'null'); } catch (e) {}
      var seed = window.NOS_SESSION || null;
      s = stored;
      if (seed && (!stored || (seed.saved_at || '') > (stored.saved_at || ''))) { s = seed; save(); }
      return s;
    },

    hasSession: function () { return !!(s && s.authN && (s.authN.id_token || s.authN.refresh_token)); },
    isLoggedIn: function () { return !!(s && valid(s.authZ)); },
    apiKey: function () { return s ? s.api_key : null; },
    // conta NOS (ex.: "s123456789"): claim user_sa do id_token da autorização NOS TV
    accountId: function () {
      try {
        var p = s.authZ.id_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
        while (p.length % 4) p += '=';
        return JSON.parse(atob(p)).user_sa || null;
      } catch (e) { return null; }
    },
    accessToken: function () { return s && s.authZ ? s.authZ.access_token : null; },

    // garante tokens válidos (renova se preciso); force=true após um 401 da API
    ensureFresh: function (force) {
      if (!pending) {
        pending = doEnsure(force).then(
          function () { pending = null; },
          function (e) { pending = null; throw e; });
      }
      return pending;
    },

    // sessão definitivamente inválida (refresh_token expirado/revogado)
    isFatal: function (e) { return e && (e.oauth === 'invalid_grant' || e.status === 400 || e.status === 401); },

    logout: function () {
      s = null;
      try { localStorage.removeItem(KEY); } catch (e) {}
    }
  };
})();
