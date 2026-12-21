/* backdrop.js — 背景の3層。
   奥 = その月の季節の絵（写真風の風景画。body[data-season] で CSS が /bg/*.webp を切り替える）
        春＝桜と青空 / 夏＝向日葵と海 / 秋＝紅葉と夕日 / 冬＝雪の針葉樹
   中 = 文字を読みやすくする幕（昼は明るく、夜は暗く）と、ゆっくり舞う花びら・紅葉・雪
   手前 = 粒子・周辺減光（CSS）
   機能には触れない。#main の data-month と App.route を見て、body の data-season / data-route を付け替えるだけ。 */
(function () {
  'use strict';
  var SEASON = { 12: 'winter', 1: 'winter', 2: 'winter', 3: 'spring', 4: 'spring', 5: 'spring', 6: 'summer', 7: 'summer', 8: 'summer', 9: 'autumn', 10: 'autumn', 11: 'autumn' };

  function seq(seed) { var s = seed; return function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }
  // もみじ：七つの葉先
  function maple(cls) {
    var A = [-122, -82, -41, 0, 41, 82, 122], R = [0.42, 0.74, 0.94, 1, 0.94, 0.74, 0.42], d = 'M0 6', r = 26;
    for (var i = 0; i < A.length; i++) {
      var a = (A[i] - 90) * Math.PI / 180, t = R[i] * r, h1 = a - 0.16, h2 = a + 0.16;
      var n0 = (A[i] - 20 - 90) * Math.PI / 180, n1 = (A[i] + 20 - 90) * Math.PI / 180, nr = r * 0.34;
      d += ' L' + (Math.cos(n0) * nr).toFixed(1) + ' ' + (Math.sin(n0) * nr).toFixed(1) +
        ' L' + (Math.cos(h1) * t * 0.7).toFixed(1) + ' ' + (Math.sin(h1) * t * 0.7).toFixed(1) +
        ' L' + (Math.cos(a) * t).toFixed(1) + ' ' + (Math.sin(a) * t).toFixed(1) +
        ' L' + (Math.cos(h2) * t * 0.7).toFixed(1) + ' ' + (Math.sin(h2) * t * 0.7).toFixed(1) +
        ' L' + (Math.cos(n1) * nr).toFixed(1) + ' ' + (Math.sin(n1) * nr).toFixed(1);
    }
    var veins = A.map(function (x, i) { var a = (x - 90) * Math.PI / 180, t = R[i] * r * 0.85; return 'M0 0 L' + (Math.cos(a) * t).toFixed(1) + ' ' + (Math.sin(a) * t).toFixed(1); }).join(' ');
    return '<path class="' + cls + '" d="' + d + ' Z"/><path class="f-mp-vein" d="' + veins + ' M0 0 L0 14"/>';
  }
  // 向日葵：細長い花びら二重、種の渦

  /* ---------- 舞うもの（花びら・もみじ・雪。夏は無し） ---------- */
  var FALL = {
    spring: function (i) { return '<svg viewBox="-12 -26 24 28" class="bd-p"><path class="' + (i % 3 ? 'f-sk' : 'f-sk2') + '" d="M0 0 C-9 -5 -12 -17 -6 -24 Q-3 -21 0 -19 Q3 -21 6 -24 C12 -17 9 -5 0 0Z"/></svg>'; },
    autumn: function (i) { return '<svg viewBox="-30 -30 60 60" class="bd-p">' + maple(['f-mp', 'f-mp2', 'f-mp3'][i % 3]) + '</svg>'; },
    winter: function () { return '<svg viewBox="-6 -6 12 12" class="bd-p"><circle class="f-flake" r="5"/></svg>'; },
    summer: null
  };
  function fallHtml(season) {
    var f = FALL[season]; if (!f) return '';
    var r = seq(season.length * 97), n = season === 'winter' ? 26 : 12, o = '';
    for (var i = 0; i < n; i++) {
      var size = season === 'winter' ? 3 + r() * 5 : season === 'autumn' ? 14 + r() * 10 : 9 + r() * 7;
      o += '<i style="left:' + (r() * 100).toFixed(1) + '%;width:' + size.toFixed(0) + 'px;height:' + size.toFixed(0) + 'px;--dur:' + (16 + r() * 16).toFixed(1) + 's;--delay:' + (-r() * 30).toFixed(1) + 's;--dx:' + ((r() - 0.5) * 160).toFixed(0) + 'px;--rot:' + (180 + r() * 540).toFixed(0) + 'deg;--y0:' + (r() * 100).toFixed(0) + 'vh">' + f(i) + '</i>';
    }
    return o;
  }

  // 版画の網点（風景の上にだけ重ねる）
  var host = document.createElement('div');
  host.className = 'bd'; host.setAttribute('aria-hidden', 'true');
  host.innerHTML = '<div class="bd-sky"></div><div class="bd-photo"></div><div class="bd-veil"></div><div class="bd-fall"></div><div class="bd-fiber"></div>';
  document.body.insertBefore(host, document.body.firstChild);
  var fall = host.querySelector('.bd-fall'), cur = '';

  function update() {
    var main = document.getElementById('main'), mo = main && Number(main.dataset.month);
    var season = SEASON[mo] || SEASON[new Date().getMonth() + 1];
    var route = (window.App && window.App.route) || (location.hash.slice(1) || 'today');
    if (document.body.dataset.route !== route) document.body.dataset.route = route;
    if (season !== cur) {
      cur = season; document.body.dataset.season = season;
      fall.innerHTML = fallHtml(season);
    }
  }
  update();
  var main = document.getElementById('main');
  if (main && window.MutationObserver) new MutationObserver(update).observe(main, { attributes: true, attributeFilter: ['data-month'], childList: true });
  window.addEventListener('hashchange', update);
})();
