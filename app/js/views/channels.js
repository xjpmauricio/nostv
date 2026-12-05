/*
 * View "Canais": grelha de canais em direto (GET /channels, como a app web).
 * Real: [{ ServiceId, AssetId, Name, Position, Images:[{Url}], PersonalSettings:{ IsSubscribed, IsPlaybackEnabled } }]
 * Mock (dev): { channels: [{ id, number, name }] }
 */
window.ViewChannels = {
  render: function (container) {
    var esc = Util.esc;
    container.innerHTML = '<div class="loading">A carregar canais…</div>';
    window.Api.channels().then(function (data) {
      var list = Array.isArray(data) ? data : (data.channels || data.items || []);
      // só os canais da subscrição que se podem ver neste dispositivo, pela ordem da NOS
      list = list.filter(function (ch) {
        var ps = ch.PersonalSettings;
        return !ps || (ps.IsSubscribed !== false && ps.IsPlaybackEnabled !== false);
      }).sort(function (a, b) { return (a.Position || a.number || 0) - (b.Position || b.number || 0); });
      if (!list.length) { container.innerHTML = '<div class="empty">Sem canais.</div>'; return; }

      container.innerHTML = '<div class="channel-grid">' + list.map(function (ch) {
        // Type 16 = logótipo do canal (ex. 170x64); o Type 15 é uma imagem de fundo 16:9
        var imgs = ch.Images || [];
        var logoImg = imgs.filter(function (i) { return i.Type === 16; })[0] || imgs[0];
        var logo = (logoImg && logoImg.Url) || ch.logo || '';
        var name = ch.Name || ch.name || '';
        var num = ch.Position || ch.number;
        return '<div class="channel focusable" data-asset-id="' + esc(ch.AssetId || ch.id || '') + '" data-title="' + esc(name) + '">' +
               (logo ? '<img src="' + esc(Util.imgUrl(logo)) + '" alt="">' : '<div class="card-noimg"></div>') +
               '<span>' + (num ? esc(num) + '. ' : '') + esc(name) + '</span></div>';
      }).join('') + '</div>';
      App.bindContentClicks(container, '.channel');
      window.Nav.ensure();
    }).catch(function (e) { App.showError(container, e); });
  }
};
