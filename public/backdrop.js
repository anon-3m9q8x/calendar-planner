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

  /* ---------- 舞うもの（春＝花びら / 夏＝光の粒 / 秋＝もみじ / 冬＝雪）
     軽さのため、1粒は「画像を背景に貼った要素1つ」にして transform だけで動かす（SVG を粒ごとに描かない） ---------- */
  function svgUrl(vb, body) { return 'url("data:image/svg+xml,' + encodeURIComponent('<svg xmlns="http://www.w3.org/2000/svg" viewBox="' + vb + '">' + body + '</svg>') + '")'; }
  var PETAL = 'M0 0 C-9 -5 -12 -17 -6 -24 Q-3 -21 0 -19 Q3 -21 6 -24 C12 -17 9 -5 0 0Z';
  function mapleImg(fill) { return svgUrl('-30 -30 60 60', maple('x').replace('class="x"', 'fill="' + fill + '"').replace('class="f-mp-vein"', 'fill="none" stroke="rgba(60,20,10,.35)" stroke-width="1.2"')); }
  var IMG = {
    spring: [svgUrl('-12 -26 24 28', '<path fill="#F7C4D2" stroke="#E08FA8" stroke-width=".8" d="' + PETAL + '"/>'), svgUrl('-12 -26 24 28', '<path fill="#EFA3BA" stroke="#D27894" stroke-width=".8" d="' + PETAL + '"/>')],
    autumn: [mapleImg('#D2401F'), mapleImg('#E7822A'), mapleImg('#E9B238')]
  };
  // 季節ごとの数・大きさ・速さ。スマホは数を減らす
  var CONF = {
    winter: { n: 44, s0: 4, s1: 11, d0: 10, d1: 20 },
    spring: { n: 20, s0: 13, s1: 22, d0: 13, d1: 24 },
    autumn: { n: 16, s0: 24, s1: 40, d0: 13, d1: 24 },
    summer: { n: 22, s0: 7, s1: 15, d0: 14, d1: 26 }
  };
  function fallHtml(season) {
    var c = CONF[season]; if (!c) return '';
    var small = window.matchMedia && matchMedia('(max-width:720px)').matches;
    var r = seq(season.length * 97), n = small ? Math.round(c.n * 0.6) : c.n, o = '';
    for (var i = 0; i < n; i++) {
      var size = c.s0 + r() * (c.s1 - c.s0), imgs = IMG[season];
      o += '<i class="bd-' + season + '" style="left:' + (r() * 100).toFixed(1) + '%;width:' + size.toFixed(0) + 'px;height:' + size.toFixed(0) + 'px;--dur:' + (c.d0 + r() * (c.d1 - c.d0)).toFixed(1) + 's;--delay:' + (-r() * 30).toFixed(1) + 's;--dx:' + ((r() - 0.5) * 180).toFixed(0) + 'px;--rot:' + (180 + r() * 540).toFixed(0) + 'deg;--y0:' + (r() * 100).toFixed(0) + 'vh' +
        (imgs ? ';background-image:' + imgs[i % imgs.length].replace(/"/g, "'") : '') + '"></i>';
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
