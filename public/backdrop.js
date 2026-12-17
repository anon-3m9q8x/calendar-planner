/* backdrop.js — 背景の3層。
   奥 = 季節の光（色相の違う2色）＋画面ごとの光（body[data-season] / body[data-route] で CSS が切り替える）
   中 = その月の季節の絵。下に風景、右上から季節の枝（掛軸のように）、ゆっくり舞う花びら・紅葉・雪
        春＝桜 / 夏＝向日葵と入道雲 / 秋＝紅葉とすすき / 冬＝雪と椿
   手前 = 和紙の繊維・網点・周辺減光（CSS）
   機能には触れない。#main の data-month と App.route を見て、body の data-season / data-route を付け替えるだけ。 */
(function () {
  'use strict';
  var SEASON = { 12: 'winter', 1: 'winter', 2: 'winter', 3: 'spring', 4: 'spring', 5: 'spring', 6: 'summer', 7: 'summer', 8: 'summer', 9: 'autumn', 10: 'autumn', 11: 'autumn' };

  function seq(seed) { var s = seed; return function () { s = (s * 9301 + 49297) % 233280; return s / 233280; }; }
  function scatter(n, seed, x0, x1, y0, y1, r0, r1) { // 決まった並びの散らし（毎回同じ絵になるよう擬似乱数）
    var r = seq(seed), out = [];
    for (var i = 0; i < n; i++) out.push([Math.round(x0 + r() * (x1 - x0)), Math.round(y0 + r() * (y1 - y0)), +(r0 + r() * (r1 - r0)).toFixed(1)]);
    return out;
  }
  function circles(list, cls) { return list.map(function (c) { return '<circle' + (cls ? ' class="' + cls + '"' : '') + ' cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '"/>'; }).join(''); }
  function at(x, y, rot, sc, inner) { return '<g transform="translate(' + x + ' ' + y + ')' + (rot ? ' rotate(' + rot + ')' : '') + (sc && sc !== 1 ? ' scale(' + sc + ')' : '') + '">' + inner + '</g>'; }
  function ring(n, f) { var o = ''; for (var i = 0; i < n; i++) o += f(i, 360 / n * i); return o; }

  /* ---------- 季節の主役（形は実物に寄せる。丸の寄せ集めにしない） ---------- */
  // 葉：先のとがった葉（長さ L・幅 w）と葉脈
  function leaf(L, w, cls, vein) {
    return '<path class="' + cls + '" d="M0 0 C' + w + ' ' + (-L * 0.25) + ' ' + w * 0.9 + ' ' + (-L * 0.7) + ' 0 ' + (-L) + ' C' + (-w * 0.9) + ' ' + (-L * 0.7) + ' ' + (-w) + ' ' + (-L * 0.25) + ' 0 0Z"/>' +
      (vein ? '<path class="' + vein + '" d="M0 -2 L0 ' + (-L * 0.9) + '"/>' : '');
  }
  // 桜：先に切れ込みのある花びら5枚、しべ
  function sakura(cls, cls2) {
    var petal = '<path class="' + cls + '" d="M0 0 C-9 -5 -12 -17 -6 -24 Q-3 -21 0 -19 Q3 -21 6 -24 C12 -17 9 -5 0 0Z"/>';
    return ring(5, function (i, a) { return '<g transform="rotate(' + a + ')">' + petal + '</g>'; }) +
      '<circle class="' + cls2 + '" r="4.5"/>' + ring(8, function (i, a) { return '<g transform="rotate(' + (a + 20) + ')"><path class="f-sk-st" d="M0 -3 L0 -10"/><circle class="f-sk-dot" cy="-11" r="1.3"/></g>'; });
  }
  function bud(cls) { return '<path class="' + cls + '" d="M0 0 C-6 -6 -5 -14 0 -18 C5 -14 6 -6 0 0Z"/><path class="f-sk-cal" d="M-3 0 Q0 -6 3 0Z"/>'; }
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
  function sunflower(r) {
    var p = function (len, w, cls) { return '<path class="' + cls + '" d="M0 ' + (-r * 0.62) + ' C' + w + ' ' + (-r * 0.62 - len * 0.35) + ' ' + w * 0.5 + ' ' + (-r * 0.62 - len * 0.85) + ' 0 ' + (-r * 0.62 - len) + ' C' + (-w * 0.5) + ' ' + (-r * 0.62 - len * 0.85) + ' ' + (-w) + ' ' + (-r * 0.62 - len * 0.35) + ' 0 ' + (-r * 0.62) + 'Z"/>'; };
    var seeds = '', g = 137.508 * Math.PI / 180;
    for (var i = 1; i < 90; i++) { var rr = r * 0.6 * Math.sqrt(i / 90), a = i * g; seeds += '<circle cx="' + (Math.cos(a) * rr).toFixed(1) + '" cy="' + (Math.sin(a) * rr).toFixed(1) + '" r="' + (0.7 + i / 90 * 1.2).toFixed(1) + '"/>'; }
    return ring(21, function (i, a) { return '<g transform="rotate(' + (a + 8) + ')">' + p(r * 0.95, r * 0.17, 'f-sf-p2') + '</g>'; }) +
      ring(21, function (i, a) { return '<g transform="rotate(' + a + ')">' + p(r * 1.05, r * 0.19, 'f-sf-p') + '</g>'; }) +
      '<circle class="f-sf-disk" r="' + (r * 0.66) + '"/><g class="f-sf-seed">' + seeds + '</g>';
  }
  // 向日葵の葉（ハート形・葉脈）
  function sfLeaf(L) {
    return '<path class="f-sf-leaf" d="M0 0 C' + L * 0.55 + ' ' + (-L * 0.1) + ' ' + L * 0.62 + ' ' + (-L * 0.72) + ' 0 ' + (-L) + ' C' + (-L * 0.62) + ' ' + (-L * 0.72) + ' ' + (-L * 0.55) + ' ' + (-L * 0.1) + ' 0 0Z"/>' +
      '<path class="f-sf-vein" d="M0 -2 L0 ' + (-L * 0.92) + ' M0 ' + (-L * 0.3) + ' L' + L * 0.32 + ' ' + (-L * 0.52) + ' M0 ' + (-L * 0.3) + ' L' + (-L * 0.32) + ' ' + (-L * 0.52) + ' M0 ' + (-L * 0.55) + ' L' + L * 0.24 + ' ' + (-L * 0.76) + ' M0 ' + (-L * 0.55) + ' L' + (-L * 0.24) + ' ' + (-L * 0.76) + '"/>';
  }
  // 椿：丸い花びら5枚の重なり、黄色いしべの筒、上に雪
  function camellia(r) {
    return ring(5, function (i, a) { return '<g transform="rotate(' + (a + 10) + ')"><ellipse class="' + (i % 2 ? 'f-cm2' : 'f-cm') + '" cx="0" cy="' + (-r * 0.5) + '" rx="' + (r * 0.55) + '" ry="' + (r * 0.6) + '"/></g>'; }) +
      '<circle class="f-cm-in" r="' + (r * 0.42) + '"/><ellipse class="f-cm-st" cx="0" cy="' + (-r * 0.05) + '" rx="' + (r * 0.26) + '" ry="' + (r * 0.3) + '"/>' +
      ring(10, function (i, a) { return '<g transform="rotate(' + a + ')"><circle class="f-cm-dot" cy="' + (-r * 0.25) + '" r="' + (r * 0.06) + '"/></g>'; });
  }
  function snowcap(w) { return '<path class="f-snowcap" d="M' + (-w / 2) + ' 2 Q' + (-w * 0.35) + ' ' + (-w * 0.22) + ' 0 ' + (-w * 0.2) + ' Q' + (w * 0.35) + ' ' + (-w * 0.24) + ' ' + (w / 2) + ' 1 Q0 ' + (w * 0.08) + ' ' + (-w / 2) + ' 2Z"/>'; }

  /* ---------- 右上から差し込む枝（viewBox 0 0 400 400、右上が付け根） ---------- */
  var SPRIG = {
    spring:
      '<path class="f-br" d="M410 -10 C360 30 330 50 290 100 C262 136 236 150 196 168 M330 52 C320 90 324 120 312 160 M290 100 C250 96 214 112 170 104 M262 136 C258 176 244 208 220 236"/>' +
      at(236, 150, 30, 1, leaf(26, 9, 'f-sk-leaf', 'f-vein')) + at(318, 128, -20, 0.9, leaf(24, 8, 'f-sk-leaf', 'f-vein')) +
      at(196, 168, 0, 1.25, sakura('f-sk', 'f-sk-c')) + at(170, 104, 25, 1.05, sakura('f-sk2', 'f-sk-c')) + at(250, 120, 50, 1.15, sakura('f-sk', 'f-sk-c')) +
      at(312, 160, 10, 1.1, sakura('f-sk2', 'f-sk-c')) + at(220, 236, -15, 1.2, sakura('f-sk', 'f-sk-c')) + at(286, 196, 30, 0.95, sakura('f-sk', 'f-sk-c')) +
      at(344, 92, 0, 0.9, sakura('f-sk2', 'f-sk-c')) + at(146, 128, 200, 0.9, bud('f-sk-bud')) + at(236, 262, 160, 0.9, bud('f-sk-bud')) + at(300, 64, -30, 0.8, bud('f-sk-bud')),
    summer:
      '<path class="f-sf-stem" d="M420 40 C360 70 320 110 270 150 M396 210 C360 190 330 180 300 186"/>' +
      at(330, 108, 210, 1, sfLeaf(70)) + at(352, 196, 120, 1, sfLeaf(56)) + at(300, 150, 300, 1, sfLeaf(48)) +
      at(250, 162, -10, 1, sunflower(54)) + at(304, 196, 15, 1, sunflower(34)),
    autumn:
      '<path class="f-br" d="M410 -10 C350 40 316 60 270 96 C236 122 214 150 196 196 M316 60 C300 104 302 140 290 176 M270 96 C236 92 204 98 172 86"/>' +
      at(196, 196, 10, 1.35, maple('f-mp')) + at(172, 86, -40, 1.2, maple('f-mp2')) + at(232, 130, 30, 1.25, maple('f-mp3')) +
      at(290, 176, -10, 1.3, maple('f-mp')) + at(254, 214, 25, 1.05, maple('f-mp2')) + at(336, 120, 15, 1.1, maple('f-mp3')) +
      at(214, 72, 40, 0.95, maple('f-mp')) + at(320, 40, -15, 1, maple('f-mp2')),
    winter:
      '<path class="f-br" d="M410 -10 C356 30 330 66 296 100 C266 130 236 140 200 170 M330 66 C340 110 330 140 316 170 M296 100 C262 92 232 96 200 82"/>' +
      at(250, 136, 40, 1, leaf(46, 16, 'f-cm-leaf', 'f-vein')) + at(228, 168, 120, 1, leaf(42, 15, 'f-cm-leaf2', 'f-vein')) + at(320, 150, -30, 1, leaf(44, 16, 'f-cm-leaf', 'f-vein')) +
      at(206, 80, -60, 1, leaf(40, 14, 'f-cm-leaf2', 'f-vein')) + at(300, 196, 170, 1, leaf(40, 14, 'f-cm-leaf', 'f-vein')) +
      at(200, 170, 0, 1, camellia(34)) + at(316, 170, 0, 1, camellia(26)) + at(232, 86, 0, 1, camellia(22)) +
      at(200, 148, 0, 1, snowcap(56)) + at(316, 152, 0, 1, snowcap(44)) + at(232, 70, 0, 1, snowcap(36)) + at(300, 98, -35, 1, snowcap(40)) + at(352, 50, -40, 1, snowcap(34))
  };

  /* ---------- 下の風景（viewBox 0 0 1200 400） ---------- */
  function ridge(cls, y, amp, seed, step) { // 山並み
    var r = seq(seed), d = 'M0 400 L0 ' + y;
    for (var x = 0; x <= 1200; x += step) d += ' L' + x + ' ' + Math.round(y - r() * amp);
    return '<path class="' + cls + '" d="' + d + ' L1200 400Z"/>';
  }
  function hill(cls, y, a) { return '<path class="' + cls + '" d="M0 ' + y + ' Q300 ' + (y - a) + ' 600 ' + (y - a * 0.2) + ' T1200 ' + (y - a * 0.5) + ' L1200 400 L0 400Z"/>'; }
  function grove(cls, y, r0, r1, seed, dy) { // 遠くの木々の並び（こんもりした稜線）
    var r = seq(seed), x = -20, d = 'M-20 400 L-20 ' + y;
    while (x < 1220) { var rr = r0 + r() * (r1 - r0), y2 = y + Math.round((r() - 0.5) * (dy || 8)); d += ' A' + rr + ' ' + (rr * 0.8).toFixed(1) + ' 0 0 1 ' + (x + rr * 2).toFixed(0) + ' ' + y2; x += rr * 2; }
    return '<path class="' + cls + '" d="' + d + ' L1220 400Z"/>';
  }
  function cumulus(x, y, s) { // 入道雲：明るい面と影の面
    var top = [[0, -60, 60], [-70, -20, 52], [70, -24, 56], [-30, -100, 46], [36, -110, 50], [0, -150, 38], [-120, 16, 40], [120, 12, 44]];
    return at(x, y, 0, s, circles(top.map(function (c) { return [c[0], c[1] + 14, c[2]]; }), 'f-cloud-sh') + circles(top, 'f-cloud') + '<rect class="f-cloud-sh" x="-170" y="30" width="340" height="24" rx="12"/>');
  }
  function pine(x, y, s) { // 雪をかぶった松（段々の三角）
    return at(x, y, 0, s, '<rect class="f-trunk2" x="-3" y="-6" width="6" height="16"/>' +
      [[0, 40, 26], [-18, 32, 22], [-34, 24, 16]].map(function (t) { return '<path class="f-pine" d="M' + (-t[1]) + ' ' + t[0] + ' L0 ' + (t[0] - t[2]) + ' L' + t[1] + ' ' + t[0] + 'Z"/><path class="f-snow" d="M' + (-t[1] * 0.55) + ' ' + (t[0] - t[2] * 0.45) + ' L0 ' + (t[0] - t[2]) + ' L' + t[1] * 0.55 + ' ' + (t[0] - t[2] * 0.45) + ' Q0 ' + (t[0] - t[2] * 0.3) + ' ' + (-t[1] * 0.55) + ' ' + (t[0] - t[2] * 0.45) + 'Z"/>'; }).map(function (s, i) { return '<g transform="translate(0 ' + (-i * 4) + ')">' + s + '</g>'; }).reverse().join(''));
  }

  var SCENES = {
    spring:
      ridge('f-far', 230, 50, 3, 60) +
      hill('f-mid', 290, 40) +
      grove('f-bloom', 276, 10, 34, 21, 26) + grove('f-bloom2', 292, 8, 24, 23, 18) +
      '<path class="f-field" d="M0 322 Q300 300 640 318 T1200 308 L1200 352 Q900 362 600 350 T0 358Z"/>' +
      '<g class="f-dot">' + circles(scatter(90, 3, 0, 1200, 312, 350, 1.8, 3.6)) + '</g>' +
      hill('f-near', 366, 18),
    summer:
      cumulus(860, 190, 1.15) + cumulus(330, 214, 0.7) +
      '<path class="f-sea" d="M0 236 L1200 236 L1200 286 L0 286Z"/>' +
      '<path class="f-wave" d="M40 252 h60 M220 264 h80 M420 248 h50 M640 268 h70 M880 254 h60 M1060 266 h70"/>' +
      hill('f-mid', 292, 18) +
      // 遠くの向日葵畑（小さな花の列）
      scatter(120, 31, 0, 1200, 300, 344, 3, 6).map(function (c) { return '<circle class="f-sf-p" cx="' + c[0] + '" cy="' + c[1] + '" r="' + c[2] + '"/><circle class="f-sf-disk" cx="' + c[0] + '" cy="' + c[1] + '" r="' + (c[2] * 0.42).toFixed(1) + '"/>'; }).join('') +
      hill('f-near', 368, 14),
    autumn:
      '<circle class="f-moon" cx="820" cy="96" r="50"/>' +
      ridge('f-far', 236, 60, 7, 50) +
      ridge('f-mid', 284, 36, 9, 40) +
      grove('f-forest', 280, 10, 30, 47, 26) + grove('f-maple', 294, 9, 28, 41, 20) + grove('f-maple2', 308, 8, 22, 43, 16) +
      hill('f-near', 350, 16) +
      // すすき（穂のしなる線）
      '<g class="f-ear">' + scatter(46, 17, 0, 1200, 316, 352, 3, 6).map(function (c) {
        return '<path d="M' + c[0] + ' 400 Q' + (c[0] + 4) + ' ' + (c[1] + 10) + ' ' + (c[0] + 16) + ' ' + (c[1] - 14) + '" stroke-width="' + (c[2] / 3).toFixed(1) + '"/><path class="f-ear-h" d="M' + (c[0] + 12) + ' ' + (c[1] - 6) + ' Q' + (c[0] + 22) + ' ' + (c[1] - 22) + ' ' + (c[0] + 34) + ' ' + (c[1] - 24) + '" stroke-width="' + (c[2] * 0.9).toFixed(1) + '"/>';
      }).join('') + '</g>',
    winter:
      ridge('f-far', 226, 90, 5, 70) +
      '<g class="f-snow">' + (function () { var r = seq(5), o = '', prev = 226; for (var x = 0; x <= 1200; x += 70) { var y = Math.round(226 - r() * 90); if (y < 180) o += '<path d="M' + (x - 22) + ' ' + (y + 22) + ' L' + x + ' ' + y + ' L' + (x + 22) + ' ' + (y + 20) + ' Q' + x + ' ' + (y + 12) + ' ' + (x - 22) + ' ' + (y + 22) + 'Z"/>'; prev = y; } return o; })() + '</g>' +
      hill('f-mid', 300, 26) +
      [[90, 300, 1.2], [170, 306, 0.9], [980, 296, 1.1], [1060, 302, 1.4], [1130, 308, 0.9], [560, 302, 0.8]].map(function (p) { return pine(p[0], p[1], p[2]); }).join('') +
      '<g class="f-roof">' + [640, 700, 770, 836].map(function (x, i) { var w = 50 + (i % 2) * 12, y = 314; return '<path d="M' + x + ' ' + y + ' L' + (x + w / 2) + ' ' + (y - 22) + ' L' + (x + w) + ' ' + y + 'Z"/><rect x="' + (x + 6) + '" y="' + y + '" width="' + (w - 12) + '" height="26"/>'; }).join('') + '</g>' +
      '<g class="f-snow">' + [640, 700, 770, 836].map(function (x, i) { var w = 50 + (i % 2) * 12, y = 314; return '<path d="M' + (x + 4) + ' ' + (y - 3) + ' L' + (x + w / 2) + ' ' + (y - 24) + ' L' + (x + w - 4) + ' ' + (y - 3) + 'Z"/>'; }).join('') + '</g>' +
      '<g class="f-win">' + [652, 714, 784, 852].map(function (x) { return '<rect x="' + x + '" y="322" width="9" height="10"/>'; }).join('') + '</g>' +
      hill('f-near', 360, 16)
  };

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
  var HALFTONE = '<defs><pattern id="bd-ht" width="6" height="6" patternUnits="userSpaceOnUse"><circle cx="3" cy="3" r="1.1" class="f-ht"/></pattern></defs>';
  var host = document.createElement('div');
  host.className = 'bd'; host.setAttribute('aria-hidden', 'true');
  host.innerHTML = '<div class="bd-sky"></div><svg class="bd-scene" viewBox="0 0 1200 400" preserveAspectRatio="xMidYMax slice"></svg>' +
    '<svg class="bd-sprig" viewBox="120 -10 290 290" preserveAspectRatio="xMaxYMin meet"></svg><div class="bd-fall"></div><div class="bd-fiber"></div>';
  document.body.insertBefore(host, document.body.firstChild);
  var svg = host.querySelector('.bd-scene'), sprig = host.querySelector('.bd-sprig'), fall = host.querySelector('.bd-fall'), cur = '';

  function update() {
    var main = document.getElementById('main'), mo = main && Number(main.dataset.month);
    var season = SEASON[mo] || SEASON[new Date().getMonth() + 1];
    var route = (window.App && window.App.route) || (location.hash.slice(1) || 'today');
    if (document.body.dataset.route !== route) document.body.dataset.route = route;
    if (season !== cur) {
      cur = season; document.body.dataset.season = season;
      svg.innerHTML = HALFTONE + SCENES[season] + '<rect width="1200" height="400" fill="url(#bd-ht)"/>';
      sprig.innerHTML = SPRIG[season];
      fall.innerHTML = fallHtml(season);
    }
  }
  update();
  var main = document.getElementById('main');
  if (main && window.MutationObserver) new MutationObserver(update).observe(main, { attributes: true, attributeFilter: ['data-month'], childList: true });
  window.addEventListener('hashchange', update);
})();
