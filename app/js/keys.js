/*
 * Mapeamento das teclas do comando Samsung (Tizen TV).
 * As teclas de media/cor têm de ser registadas via tizen.tvinputdevice.
 */
window.KEYS = {
  LEFT: 37, UP: 38, RIGHT: 39, DOWN: 40,
  ENTER: 13, BACK: 10009, // tecla "Return" do comando Samsung
  PLAY: 415, PAUSE: 19, PLAYPAUSE: 10252, STOP: 413,
  REWIND: 412, FF: 417,
  RED: 403, GREEN: 404, YELLOW: 405, BLUE: 406,
  CH_UP: 427, CH_DOWN: 428,
  INFO: 457, EXIT: 10182
};

window.registerTVKeys = function () {
  if (typeof tizen === 'undefined' || !tizen.tvinputdevice) {
    console.warn('[keys] tizen.tvinputdevice indisponível (a correr fora da TV?)');
    return;
  }
  var wanted = ['MediaPlay', 'MediaPause', 'MediaPlayPause', 'MediaStop',
                'MediaRewind', 'MediaFastForward',
                'ColorF0Red', 'ColorF1Green', 'ColorF2Yellow', 'ColorF3Blue',
                'ChannelUp', 'ChannelDown', 'Info',
                '0', '1', '2', '3', '4', '5', '6', '7', '8', '9'];   // números: PIN de compra do Videoclube
  wanted.forEach(function (k) {
    try { tizen.tvinputdevice.registerKey(k); }
    catch (e) { console.warn('[keys] não registou', k, e && e.message); }
  });
};
