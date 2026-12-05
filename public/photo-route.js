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
    m = t.match(/(\d{1,2}):(\d{2})\s*(?:発)?\s*[→~〜\-]\s*(\d{1,2}):(\d{2})/) || t.match(/(\d{1,2}):(\d{2})\s*発[\s\S]{0,40}?(\d{1,2}):(\d{2})\s*着/);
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
    return out;
  }

  /** 写真（File）を読み取って { min, tr, fare, walk, mode, from, to, dep, arr, text } を返す */
  A.routeFromPhoto = function (file, progress) {
    if (!file || !/^image\//.test(file.type || 'image/')) return Promise.reject(new Error('画像ファイルを選んでください'));
    return Promise.all([getEngine(progress), prepare(file)]).then(function (r) {
      return r[0].recognize(r[1]);
    }).then(function (res) { return parse(res && res.data ? res.data.text : ''); });
  };
  A.parseRouteText = parse; // テスト・手入力の貼り付け用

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
      } else {
        setVal(document.getElementById('ed-rmode'), o.mode); setVal(document.getElementById('ed-rmin'), o.min);
        var r = document.getElementById('ed-route');
        if (r) { r.dataset.ptr = o.tr == null ? '' : o.tr; r.dataset.pfare = o.fare == null ? '' : o.fare; r.dataset.pwalk = o.walk || ''; }
      }
      say('✓ 読み取りました：' + A.util.esc(summary(o)) + '<br>内容を確かめて、違うところは直してから保存してください。', 'ok');
    }, function (e) { inp.value = ''; say('▲ ' + A.util.esc(e.message || '読み取れませんでした'), 'bad'); });
  });
})();
