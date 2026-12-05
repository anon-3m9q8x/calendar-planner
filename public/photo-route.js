/* photo-route.js — 乗換案内のスクリーンショット（写真）から移動枠を読み取る。
   文字認識（日本語 OCR）は端末の中で行い、画像はサーバーにも外部にも送らない。
   エンジン（tesseract.js）と日本語データは同じサーバーの /vendor から、ボタンを押したときに初めて読み込む（約 3MB）。
   読み取れるもの：所要時間・乗換回数・運賃・徒歩・手段。出発駅／到着駅も「A → B」の形で書かれていれば拾う。
   結果は入力欄に入れるだけで、保存は人が確認してから行う。 */
(function () {
  'use strict';
  var A = window.App; if (!A) return;
  var engine = null;

  function loadScript(src) {
    return new Promise(function (ok, ng) {
      if (window.Tesseract) return ok();
      var s = document.createElement('script'); s.src = src; s.onload = ok; s.onerror = function () { ng(new Error('読み取り機能を読み込めませんでした（通信を確認してください）')); };
      document.head.appendChild(s);
    });
  }
  function getEngine(progress) {
    if (engine) return engine;
    engine = loadScript('/vendor/tesseract/tesseract.min.js').then(function () {
      return window.Tesseract.createWorker('jpn', 1, {
        workerPath: '/vendor/tesseract/worker.min.js', corePath: '/vendor/tesseract-core/', langPath: '/vendor/tess-lang',
        workerBlobURL: false, gzip: true,
        logger: function (m) { if (progress && m && typeof m.progress === 'number') progress(m.status, m.progress); }
      });
    });
    engine.catch(function () { engine = null; });
    return engine;
  }

  // 画像を縮小・グレースケール化して認識しやすくする（大きすぎるスクショは時間がかかる）
  function prepare(file) {
    return new Promise(function (ok, ng) {
      var url = URL.createObjectURL(file), img = new Image();
      img.onload = function () {
        var w = img.naturalWidth, h = img.naturalHeight, k = Math.min(1, 1600 / Math.max(w, 1)), c = document.createElement('canvas');
        if (w * k < 900) k = Math.min(2, 900 / Math.max(w, 1));
        c.width = Math.round(w * k); c.height = Math.round(h * k);
        var g = c.getContext('2d'); g.drawImage(img, 0, 0, c.width, c.height);
        var d = g.getImageData(0, 0, c.width, c.height), p = d.data, sum = 0, i;
        for (i = 0; i < p.length; i += 4) { var y = 0.299 * p[i] + 0.587 * p[i + 1] + 0.114 * p[i + 2]; p[i] = p[i + 1] = p[i + 2] = y; sum += y; }
        if (sum / (p.length / 4) < 110) for (i = 0; i < p.length; i += 4) p[i] = p[i + 1] = p[i + 2] = 255 - p[i]; // ダークモードのスクショは反転
        g.putImageData(d, 0, 0); URL.revokeObjectURL(url); ok(c);
      };
      img.onerror = function () { URL.revokeObjectURL(url); ng(new Error('画像を開けませんでした')); };
      img.src = url;
    });
  }

  // OCR の文字列を整える：全角英数→半角、日本語の間の余計な空白を詰める
  function norm(t) {
    t = String(t || '').replace(/[！-～]/g, function (c) { return String.fromCharCode(c.charCodeAt(0) - 0xFEE0); })
      .replace(/　/g, ' ').replace(/[ー－―—–]>|=>|->/g, '→');
    for (var i = 0; i < 3; i++) t = t.replace(/([^\x00-\x7F]) +([^\x00-\x7F])/g, '$1$2').replace(/([^\x00-\x7F]) +(\d)/g, '$1$2').replace(/(\d) +([^\x00-\x7F])/g, '$1$2');
    return t.replace(/(\d) *[:;] *(\d\d)/g, '$1:$2');
  }
  function toMin(h, m) { return Number(h) * 60 + Number(m); }

  function parse(raw) {
    var t = norm(raw), out = { text: t }, m;
    // 発着時刻（例 13:05→13:42、13:05発 13:42着）
    m = t.match(/(\d{1,2}):(\d{2})\s*(?:発)?\s*[→~〜\-.・>ー]{1,3}\s*(\d{1,2}):(\d{2})(?!\s*[発着])/) || t.match(/(\d{1,2}):(\d{2})\s*発[\s\S]{0,40}?(\d{1,2}):(\d{2})\s*着/);
    if (m) { var a = toMin(m[1], m[2]), b = toMin(m[3], m[4]); if (b < a) b += 1440; if (b - a > 0 && b - a <= 600) { out.min = b - a; out.dep = m[1].padStart(2, '0') + ':' + m[2]; out.arr = m[3].padStart(2, '0') + ':' + m[4]; } }
    // 所要時間（例 所要37分、1時間5分）。発着時刻から求められなかったときに使う
    if (out.min == null) {
      m = t.match(/所要(?:時間)?[:\s]*(?:(\d+)時間)?\s*(\d+)分/) || t.match(/(?:(\d+)時間)?(\d+)分\s*[（(]?乗車/) || t.match(/(\d+)時間(\d+)分/);
      if (m) { var n = Number(m[1] || 0) * 60 + Number(m[2]); if (n > 0 && n <= 600) out.min = n; }
    }
    // 乗換
    if (/乗換(?:え)?\s*[:：]?\s*なし|乗り?換え?なし|直通/.test(t)) out.tr = 0;
    else if ((m = t.match(/乗り?換え?\s*[:：]?\s*(\d{1,2})\s*回/))) out.tr = Number(m[1]);
    // 運賃（IC優先・切符など。最初に出てくる金額）
    m = t.match(/(?:IC|ic|運賃|片道|切符|現金)[^\d\n]{0,8}([\d,]{2,7})\s*円/) || t.match(/([\d,]{2,7})\s*円/);
    if (m) { var y = Number(m[1].replace(/,/g, '')); if (y >= 0 && y <= 100000) out.fare = y; }
    // 徒歩（分の合計を、分速80mでメートルに換算）
    var w = 0, re = /徒歩\s*(\d{1,3})\s*分/g; while ((m = re.exec(t))) w += Number(m[1]);
    if (w) out.walk = Math.min(20000, w * 80);
    if ((m = t.match(/徒歩\s*([\d,]{2,5})\s*m/))) out.walk = Math.min(20000, Number(m[1].replace(/,/g, '')));
    // 手段
    var rail = /線|電車|新幹線|地下鉄|メトロ|JR|快速|急行|各駅/.test(t), bus = /バス/.test(t);
    out.mode = rail ? '電車' : bus ? 'バス' : (out.walk && !out.fare ? '徒歩' : '電車');
    // 出発地 → 到着地（検索条件の行）
    // 矢印は OCR で「っ」「ー」「>」などに化けることがあるので、画面上部の短い行だけで探す
    var lines = t.split('\n').map(function (x) { return x.trim(); }).filter(Boolean).slice(0, 6);
    for (var i = 0; i < lines.length; i++) {
      m = lines[i].match(/^([^\s\d:→]{1,15}?)\s*(?:→|⇒|->|=>|>|っ|ッ|ー|−|-)\s*([^\s\d:→]{1,15})$/);
      if (m) { out.from = m[1].replace(/駅$/, ''); out.to = m[2].replace(/駅$/, ''); break; }
    }
    legs(t, out);
    return out;
  }

  // 経路の区間（駅・発着時刻・路線）を拾う。乗換案内の「13:52発 新宿 / JR山手線 / 13:57着 代々木」のような並びを想定
  var LINE_RE = /線|ライン|ライナー|メトロ|地下鉄|新幹線|モノレール|バス|快速|急行|特急|各駅|各停|普通|直通|方面|行き?$/;
  function hm(h, mm) { return String(h).padStart(2, '0') + ':' + mm; }
  function clean(x) { return String(x || '').replace(/^[\s■□●○◆◇・|｜\[\]【】()（）]+|[\s■□●○◆◇・|｜\[\]【】]+$/g, '').replace(/駅$/, '').trim(); }
  function legs(t, out) {
    var L = t.split('\n').map(function (x) { return x.trim(); }).filter(Boolean), pts = [], line = null, walkNext = false, i, m;
    for (i = 0; i < L.length; i++) {
      var s = L[i];
      if (/\d{1,2}:\d{2}\s*(?:発)?\s*[→~〜\-.・>ー]{1,3}\s*\d{1,2}:\d{2}(?!\s*[発着])/.test(s)) continue; // 合計の行
      if (/円|乗換|所要|ルート|優先|着順|料金|運賃|\d+年\d+月/.test(s) && !/\d{1,2}:\d{2}\s*[発着]/.test(s)) continue;
      // 「13:57着 代々木 14:02発」（乗換駅）
      if ((m = s.match(/^(\d{1,2}):(\d{2})\s*着?\s*(\D{1,20}?)\s*(\d{1,2}):(\d{2})\s*発?$/))) {
        pts.push({ t: hm(m[1], m[2]), k: '着', st: clean(m[3]), line: line, walk: walkNext }); line = null; walkNext = false;
        pts.push({ t: hm(m[4], m[5]), k: '発', st: clean(m[3]) }); continue;
      }
      // 「13:52発 新宿」「13:52 新宿」「新宿 13:52発」
      m = s.match(/^(\d{1,2}):(\d{2})\s*(発|着)?\s*(.*)$/) || (function () { var x = s.match(/^(\D{1,20}?)\s*(\d{1,2}):(\d{2})\s*(発|着)?$/); return x ? [x[0], x[2], x[3], x[4], x[1]] : null; })();
      if (m) {
        var st = clean(m[4]);
        if (!st || LINE_RE.test(st) && st.length > 6) { var nx = L[i + 1] || ''; if (nx && !/\d{1,2}:\d{2}/.test(nx) && !LINE_RE.test(nx)) { st = clean(nx); i++; } }
        pts.push({ t: hm(m[1], m[2]), k: m[3] || '', st: st, line: line, walk: walkNext }); line = null; walkNext = false; continue;
      }
      if (/徒歩/.test(s)) { walkNext = true; continue; }
      if (LINE_RE.test(s) && s.length <= 40) { line = line ? line : s.replace(/\s*\d+番線(発|着)?/, '').trim(); continue; }
    }
    // 発→着 の順に組にする
    var lg = [];
    for (i = 0; i + 1 < pts.length; i++) {
      var a = pts[i], b = pts[i + 1];
      if (a.k === '着' || b.k === '発') continue;
      if (a.t === b.t && a.st === b.st) continue;
      lg.push({ k: b.walk && !b.line ? 'walk' : 'ride', dep: a.t, arr: b.t, from: a.st || null, to: b.st || null, line: b.line || (b.walk ? '徒歩' : null) });
      if (a.k === '' && b.k === '') i++; // 発着の区別がない並びは2つずつ
    }
    if (!lg.length) return;
    out.legs = lg.slice(0, 20);
    // 区間が読めたら、最初の発と最後の着を全体の発着にする（合計行の読み違いより確か）
    out.dep = lg[0].dep; out.arr = lg[lg.length - 1].arr;
    { var d = toMin.apply(null, out.arr.split(':')) - toMin.apply(null, out.dep.split(':')); if (d < 0) d += 1440; if (d > 0 && d <= 600) out.min = d; }
    if (!out.from && lg[0].from) out.from = lg[0].from;
    if (!out.to && lg[lg.length - 1].to) out.to = lg[lg.length - 1].to;
    if (out.tr == null) out.tr = Math.max(0, lg.filter(function (x) { return x.k === 'ride'; }).length - 1);
  }

  /** 写真（File）を読み取って { min, tr, fare, walk, mode, from, to, dep, arr, text } を返す */
  A.routeFromPhoto = function (file, progress) {
    if (!file || !/^image\//.test(file.type || 'image/')) return Promise.reject(new Error('画像ファイルを選んでください'));
    return Promise.all([getEngine(progress), prepare(file)]).then(function (r) {
      return r[0].recognize(r[1]);
    }).then(function (res) { return parse(res && res.data ? res.data.text : ''); });
  };
  A.parseRouteText = parse; // テスト・読み取り結果の手直し用
  A.tripSummary = function (o) { return summary(o); };

  function summary(o) {
    var s = [];
    if (o.from && o.to) s.push(o.from + ' → ' + o.to);
    if (o.min != null) s.push(o.min + '分'); if (o.tr != null) s.push('乗換' + o.tr + '回'); if (o.fare != null) s.push(o.fare + '円'); if (o.walk) s.push('徒歩' + o.walk + 'm');
    return s.join('・');
  }
  function setVal(el, v, onlyEmpty) { if (!el || v == null || v === '') return; if (onlyEmpty && el.value) return; el.value = v; el.dispatchEvent(new Event('input', { bubbles: true })); }

  // 「写真から読み取る」ボタン（<input type=file data-photo-route="settings|editor">）
  document.addEventListener('change', function (ev) {
    var inp = ev.target; if (!inp || !inp.matches || !inp.matches('input[data-photo-route]')) return;
    var file = inp.files && inp.files[0]; if (!file) return;
    var where = inp.getAttribute('data-photo-route'), box = inp.closest('[data-photo-box]') || inp.parentNode,
      st = box.querySelector('.pr-status');
    var say = function (h, cls) { if (st) { st.className = 'pr-status ' + (cls || 'sub'); st.innerHTML = h; } };
    var lab = { 'loading tesseract core': '準備中', 'initializing tesseract': '準備中', 'loading language traineddata': '日本語データを読み込み中', 'initializing api': '準備中', 'recognizing text': '文字を読み取り中' };
    say('写真を読み取っています…（初回は準備に少し時間がかかります）');
    A.routeFromPhoto(file, function (s, p) { say((lab[s] || '処理中') + '… ' + Math.round(p * 100) + '%'); }).then(function (o) {
      inp.value = '';
      if (o.min == null && o.fare == null && o.tr == null) {
        say('▲ 所要時間・乗換・運賃を読み取れませんでした。乗換案内の結果画面（発着時刻や「乗換○回」が写っている部分）のスクリーンショットで試すか、手で入力してください。', 'bad');
        return;
      }
      if (where === 'settings') {
        var f = box.closest('form') || document.querySelector('form[data-form="route"]');
        setVal(f.elements.a, o.from, true); setVal(f.elements.b, o.to, true);
        setVal(f.elements.mode, o.mode); setVal(f.elements.min, o.min); setVal(f.elements.tr, o.tr);
        setVal(f.elements.walk, o.walk); setVal(f.elements.fare, o.fare);
        say('✓ 読み取りました：' + A.util.esc(summary(o)) + '<br>内容を確かめて、違うところは直してから保存してください。', 'ok');
      } else if (A.onTripRead) A.onTripRead(o); // 予定の編集画面：その予定の移動経路として反映（表示は edit.js）
    }, function (e) { inp.value = ''; say('▲ ' + A.util.esc(e.message || '読み取れませんでした'), 'bad'); });
  });
})();
