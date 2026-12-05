/* backdrop.js — 背景の3層。
   奥 = 画面ごとに色相の違う光（body[data-route] で CSS が切り替える）
   中 = その月の季節の挿絵（日めくり暦の下に刷られた版画のようなベタ塗りの風景。カレンダーでは表示中の月）
   手前 = 和紙の繊維・網点・周辺減光（CSS）
   機能には触れない。#main の data-month と App.route を見て、body の data-season / data-route を付け替えるだけ。 */
(function () {
  'use strict';
  var SEASON = { 12: 'winter', 1: 'winter', 2: 'winter', 3: 'spring', 4: 'spring', 5: 'spring', 6: 'summer', 7: 'summer', 8: 'summer', 9: 'autumn', 10: 'autumn', 11: 'autumn' };

  // 色は CSS 変数（--s1〜）で塗る。昼夜（ライト／ダーク）の差し替えは theme.css 側
  function blobs(list, cls) { // 丸の集まり（花・葉・雲）
    return list.map(function (c) { return '<circle class="' + cls + '" cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '"/>'; }).join('');
  }
  function scatter(n, seed, x0, x1, y0, y1, r0, r1) { // 決まった並びの散らし（毎回同じ絵になるよう擬似乱数）
    var out = [], s = seed;
    function rnd() { s = (s * 9301 + 49297) % 233280; return s / 233280; }
    for (var i = 0; i < n; i++) out.push([Math.round(x0 + rnd() * (x1 - x0)), Math.round(y0 + rnd() * (y1 - y0)), +(r0 + rnd() * (r1 - r0)).toFixed(1)]);
    return out;
  }

  var SCENES = {
    // 冬：雪をかぶった連山、町の屋根、左下に椿の枝、舞う雪
    winter:
      '<path class="f-far" d="M0 250 L120 170 L190 215 L300 120 L410 205 L470 175 L560 240 L680 140 L790 225 L880 180 L1000 245 L1100 160 L1200 220 L1200 400 L0 400Z"/>' +
      '<path class="f-snow" d="M300 120 L340 150 L322 152 L300 140 L280 158 L262 150Z M680 140 L716 168 L698 170 L680 160 L662 174 L646 166Z M1100 160 L1132 186 L1114 186 L1100 178 L1086 190 L1070 182Z M120 170 L146 188 L132 190 L120 184 L108 192 L96 186Z"/>' +
      '<path class="f-mid" d="M0 300 Q150 262 300 290 T600 282 T900 292 T1200 276 L1200 400 L0 400Z"/>' +
      // 町の屋根
      '<g class="f-roof">' + [620, 690, 760, 840, 905, 975].map(function (x, i) {
        var w = 56 + (i % 3) * 10, h = 26 + (i % 2) * 10, y = 300 - (i % 3) * 6;
        return '<path d="M' + x + ' ' + y + ' L' + (x + w / 2) + ' ' + (y - h) + ' L' + (x + w) + ' ' + y + 'Z"/><rect x="' + (x + 6) + '" y="' + y + '" width="' + (w - 12) + '" height="34"/>';
      }).join('') + '</g>' +
      '<g class="f-win">' + [632, 702, 776, 852, 918, 990].map(function (x) { return '<rect x="' + x + '" y="310" width="9" height="11"/>'; }).join('') + '</g>' +
      '<path class="f-near" d="M0 352 Q200 330 420 348 T820 344 T1200 338 L1200 400 L0 400Z"/>' +
      // 椿の枝（スマホ幅でも見えるよう中央寄りに置く）
      '<g transform="translate(250 0)"><path class="f-branch" d="M-10 330 Q60 300 110 250 Q140 222 190 214 M88 272 Q120 280 150 300 M120 240 Q118 205 140 180"/>' +
      blobs([[118, 252, 15], [168, 218, 13], [92, 290, 13], [150, 300, 12], [140, 186, 12]], 'f-leaf') +
      blobs([[136, 236, 17], [186, 208, 14], [70, 300, 15]], 'f-flower') +
      blobs([[136, 236, 5], [186, 208, 4], [70, 300, 4.5]], 'f-pistil') + '</g>' +
      '<g class="f-flake">' + blobs(scatter(46, 7, 0, 1200, 20, 330, 1.6, 3.6), '') + '</g>',

    // 春：なだらかな丘、菜の花の帯、右に桜の木、舞う花びら
    spring:
      '<path class="f-far" d="M0 240 Q160 190 330 226 T680 214 T1000 232 T1200 210 L1200 400 L0 400Z"/>' +
      '<path class="f-mid" d="M0 290 Q240 250 520 286 T1200 270 L1200 400 L0 400Z"/>' +
      '<path class="f-field" d="M0 330 Q300 300 640 326 T1200 314 L1200 360 Q900 368 600 356 T0 364Z"/>' +
      '<g class="f-dot">' + blobs(scatter(70, 3, 0, 1200, 316, 352, 2, 4.2), '') + '</g>' +
      '<path class="f-near" d="M0 362 Q260 346 600 360 T1200 352 L1200 400 L0 400Z"/>' +
      // 桜の木
      '<g transform="translate(-240 0)"><path class="f-trunk" d="M1010 360 Q1018 300 1000 250 Q992 228 1006 206 M1004 262 Q1040 236 1072 228 M998 238 Q964 218 944 190"/>' +
      blobs([[1000, 190, 52], [1060, 214, 44], [946, 200, 40], [1020, 150, 40], [1090, 176, 34], [960, 156, 30]], 'f-bloom') +
      blobs(scatter(22, 11, 930, 1110, 140, 240, 5, 11), 'f-bloom2') + '</g>' +
      '<g class="f-petal">' + scatter(30, 5, 200, 1180, 40, 330, 2.2, 4).map(function (c) {
        return '<ellipse cx="' + c[0] + '" cy="' + c[1] + '" rx="' + c[2] + '" ry="' + (c[2] * 0.55).toFixed(1) + '" transform="rotate(' + ((c[0] * 7) % 180) + ' ' + c[0] + ' ' + c[1] + ')"/>';
      }).join('') + '</g>',

    // 夏：入道雲、海、青田、左下に紫陽花
    summer:
      blobs([[760, 150, 70], [840, 120, 82], [930, 150, 66], [690, 186, 52], [990, 190, 50], [860, 196, 74]], 'f-cloud') +
      '<path class="f-sea" d="M0 238 L1200 238 L1200 286 L0 286Z"/>' +
      '<path class="f-wave" d="M40 254 h60 M220 266 h80 M420 250 h50 M640 270 h70 M880 256 h60 M1060 268 h70"/>' +
      '<path class="f-mid" d="M0 280 Q300 268 600 284 T1200 276 L1200 400 L0 400Z"/>' +
      '<g class="f-rice">' + Array.from({ length: 8 }, function (_, i) { return '<path d="M0 ' + (300 + i * 12) + ' Q600 ' + (292 + i * 12) + ' 1200 ' + (302 + i * 12) + '"/>'; }).join('') + '</g>' +
      '<path class="f-near" d="M0 360 Q300 346 640 358 T1200 350 L1200 400 L0 400Z"/>' +
      '<g transform="translate(260 0)">' + blobs([[96, 330, 30], [150, 352, 26], [52, 360, 24], [180, 316, 20]], 'f-leaf') +
      blobs(scatter(26, 9, 60, 150, 250, 330, 7, 12), 'f-hydra') +
      blobs(scatter(14, 13, 70, 140, 258, 320, 4, 7), 'f-hydra2') + '</g>',

    // 秋：大きな月、紅葉の木々、稲穂の帯
    autumn:
      '<circle class="f-moon" cx="800" cy="104" r="58"/>' +
      '<path class="f-far" d="M0 250 Q200 200 420 236 T820 222 T1200 240 L1200 400 L0 400Z"/>' +
      [[120, 250, 46], [210, 262, 38], [300, 246, 50], [1040, 258, 44], [1120, 246, 40]].map(function (t, i) {
        return '<rect class="f-trunk2" x="' + (t[0] - 4) + '" y="' + t[1] + '" width="8" height="54"/><circle class="' + (i % 2 ? 'f-maple2' : 'f-maple') + '" cx="' + t[0] + '" cy="' + t[1] + '" r="' + t[2] + '"/>';
      }).join('') +
      '<path class="f-mid" d="M0 296 Q300 270 600 292 T1200 282 L1200 400 L0 400Z"/>' +
      '<g class="f-ear">' + scatter(60, 17, 0, 1200, 300, 344, 3, 6).map(function (c) {
        return '<path d="M' + c[0] + ' ' + (c[1] + 18) + ' Q' + (c[0] + 4) + ' ' + c[1] + ' ' + (c[0] + 10) + ' ' + (c[1] - 4) + '" stroke-width="' + (c[2] / 2.4).toFixed(1) + '"/>';
      }).join('') + '</g>' +
      '<path class="f-near" d="M0 356 Q280 340 620 354 T1200 346 L1200 400 L0 400Z"/>'
  };

  // 版画の網点（挿絵の上にだけ重ねる）
  var HALFTONE = '<defs><pattern id="bd-ht" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.1" class="f-ht"/></pattern></defs>';
  var host = document.createElement('div');
  host.className = 'bd'; host.setAttribute('aria-hidden', 'true');
  host.innerHTML = '<div class="bd-sky"></div><svg class="bd-scene" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice"></svg><div class="bd-fiber"></div>';
  document.body.insertBefore(host, document.body.firstChild);
  var svg = host.querySelector('.bd-scene'), cur = '';

  function update() {
    var main = document.getElementById('main'), mo = main && Number(main.dataset.month);
    var season = SEASON[mo] || SEASON[new Date().getMonth() + 1];
    var route = (window.App && window.App.route) || (location.hash.slice(1) || 'today');
    if (document.body.dataset.route !== route) document.body.dataset.route = route;
    if (season !== cur) { cur = season; document.body.dataset.season = season; svg.innerHTML = HALFTONE + SCENES[season] + '<rect width="1200" height="400" fill="url(#bd-ht)"/>'; }
  }
  update();
  var main = document.getElementById('main');
  if (main && window.MutationObserver) new MutationObserver(update).observe(main, { attributes: true, attributeFilter: ['data-month'], childList: true });
  window.addEventListener('hashchange', update);
})();
