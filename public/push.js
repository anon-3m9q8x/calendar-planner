/* push: 通知設定・購読・アプリ内通知（§12） */
(function () {
  'use strict';
  if (!window.App || !window.Api) return;
  var esc = App.util.esc;
  var st = { cfg: null, loaded: false, err: null, list: [], seen: {}, first: true, busy: false };
  var isIOS = /iPhone|iPad|iPod/.test(navigator.userAgent);
  var standalone = (window.matchMedia && matchMedia('(display-mode: standalone)').matches) || navigator.standalone === true;
  var supported = 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

  function b64u(s) { var p = '='.repeat((4 - s.length % 4) % 4), r = atob((s + p).replace(/-/g, '+').replace(/_/g, '/')), a = new Uint8Array(r.length); for (var i = 0; i < r.length; i++) a[i] = r.charCodeAt(i); return a; }
  function load() {
    return Api.get('/notifications/config').then(function (c) { st.cfg = c; st.loaded = true; st.err = null; })
      .catch(function (e) { st.loaded = true; st.err = e.status === 401 ? null : e.message; })
      .then(function () { return list(); }).then(function () { if (location.hash.indexOf('prefs') >= 0 || document.querySelector('[data-notify-sec]')) App.render(); });
  }
  function list() {
    return Api.get('/notifications?limit=30').then(function (r) {
      st.list = r.items || [];
      var fresh = st.list.filter(function (n) { return !n.read && !st.seen[n.id]; });
      st.list.forEach(function (n) { st.seen[n.id] = 1; });
      if (!st.first && fresh.length) App.toast('通知: ' + fresh[0].title + (fresh.length > 1 ? '（ほか' + (fresh.length - 1) + '件）' : ''));
      st.first = false;
    }).catch(function () { /* 401・オフラインは無視 */ });
  }
  function permText() {
    if (!supported) return isIOS && !standalone ? '× この端末では通知できません。iPhone/iPad はホーム画面に追加したアプリから開くと通知を使えます。いまはアプリ内通知のみです。' : '× このブラウザは通知に対応していません。アプリ内通知のみです。';
    if (Notification.permission === 'denied') return '× 通知が拒否されています。ブラウザの設定で許可するまで、アプリ内通知のみです。';
    if (Notification.permission === 'granted') return '✓ この端末で通知を許可済みです。';
    return '— まだ許可していません。「この端末で通知を受け取る」を押してください。';
  }
  function enable() {
    if (!st.cfg || !st.cfg.vapidPublicKey) return App.toast('サーバーの Web Push が未設定です。アプリ内通知のみ使えます。');
    if (!supported) return App.toast('この端末では通知を使えません。アプリ内通知のみです。');
    Notification.requestPermission().then(function (p) {
      if (p !== 'granted') { App.toast('通知が許可されませんでした。アプリ内通知のみになります。'); App.render(); return; }
      return navigator.serviceWorker.ready.then(function (reg) {
        return reg.pushManager.getSubscription().then(function (s) { return s || reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64u(st.cfg.vapidPublicKey) }); });
      }).then(function (s) { var j = s.toJSON(); return Api.post('/push/subscribe', { endpoint: j.endpoint, keys: { p256dh: j.keys.p256dh, auth: j.keys.auth } }); })
        .then(function () { App.toast('✓ この端末で通知を受け取ります'); App.render(); });
    }).catch(function (e) { App.toast('通知を有効にできませんでした: ' + (e.message || e)); });
  }
  function disable() {
    if (!supported) return;
    navigator.serviceWorker.ready.then(function (reg) { return reg.pushManager.getSubscription(); }).then(function (s) {
      if (!s) return; var ep = s.endpoint; return s.unsubscribe().then(function () { return Api.del('/push/subscribe', { endpoint: ep }); });
    }).then(function () { App.toast('この端末の通知を止めました'); App.render(); }).catch(function (e) { App.toast(e.message || '解除できませんでした'); });
  }
  function save() {
    var root = document.querySelector('[data-notify-sec]'); if (!root) return;
    var b = {}, bad = false;
    root.querySelectorAll('[data-nf]').forEach(function (el) {
      var k = el.getAttribute('data-nf');
      if (el.type === 'checkbox') b[k] = el.checked;
      else if (el.type === 'number') { var v = parseInt(el.value, 10); if (isNaN(v)) bad = true; b[k] = v; }
      else b[k] = el.value;
    });
    if (bad) return App.toast('分数を入力してください');
    Api.put('/notifications/prefs', b).then(function (p) { st.cfg.prefs = p; App.toast('✓ 通知設定を保存しました'); })
      .catch(function (e) { App.toast('保存できませんでした: ' + (e.fieldErrors ? Object.values(e.fieldErrors).join(' / ') : e.message)); });
  }
  function test() {
    Api.post('/notifications/test', {}).then(function (r) {
      App.toast(r.state === 'sent' ? '✓ テスト通知を送りました' : 'テスト通知をアプリ内に追加しました（Web Push は' + (r.pushConfigured ? 'この端末で未購読' : '未設定') + '）');
      return list();
    }).then(function () { App.render(); }).catch(function (e) { App.toast(e.message); });
  }
  function read(id) {
    Api.post('/notifications/' + encodeURIComponent(id) + '/read', {}).then(function () {
      st.list.forEach(function (n) { if (n.id === id) n.read = true; }); App.render();
    }).catch(function () {});
  }

  App.ext.prefs.push(function () {
    if (!st.loaded) return '<section data-notify-sec>' + App.head('通知', '読込中…') + '</section>';
    if (st.err) return '<section data-notify-sec>' + App.head('通知', '') + '<p class="note bad">⚠ 通知設定を読み込めませんでした: ' + esc(st.err) + '</p></section>';
    if (!st.cfg) return '';
    var p = st.cfg.prefs, push = !!st.cfg.vapidPublicKey;
    var num = function (k, l) { return '<label class="row"><span class="lbl">' + l + '</span><span><input type="number" min="0" max="240" inputmode="numeric" data-nf="' + k + '" value="' + esc(String(p[k])) + '" style="width:5em"> 分前</span></label>'; };
    var tm = function (k, l) { return '<label class="row"><span class="lbl">' + l + '</span><input type="time" data-nf="' + k + '" value="' + esc(p[k]) + '"></label>'; };
    var chk = function (k, l) { return '<label class="row"><span>' + l + '</span><input type="checkbox" data-nf="' + k + '"' + (p[k] ? ' checked' : '') + ' style="width:24px;height:24px"></label>'; };
    var items = st.list.map(function (n) {
      return '<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span' + (n.read ? '' : ' style="font-weight:700"') + '>' + (n.read ? '' : '● ') + esc(n.title) +
        '<br><span class="sub">' + esc(n.body) + '・' + esc(new Date(n.sentAt || n.scheduleAt).toLocaleString('ja-JP', { timeZone: 'Asia/Tokyo', month: 'numeric', day: 'numeric', hour: '2-digit', minute: '2-digit' })) + (n.state === 'inapp' ? '・アプリ内' : '') + '</span></span>' +
        (n.read ? '<span class="sub">既読</span>' : '<button class="pill sm" data-notify="read" data-nid="' + esc(n.id) + '" aria-label="' + esc(n.title) + 'を既読にする">既読</button>') + '</div>';
    }).join('') || '<div class="row dim" style="grid-template-columns:1fr"><span>通知はまだありません。</span></div>';
    var unread = st.list.filter(function (n) { return !n.read; }).length;
    return '<section data-notify-sec>' + App.head('通知', push ? 'Web Push 利用可' : 'Web Push 未設定（アプリ内通知のみ）') +
      '<p class="note">' + esc(permText()) + '</p>' +
      (isIOS ? '<p class="note">iPhone/iPad では、Safari の共有メニューから「ホーム画面に追加」したアプリで開いたときだけ通知を受け取れます。</p>' : '') +
      '<p class="note sub">通知を使えない・拒否した端末では、アプリを開いている間のアプリ内通知だけになります。Web Push は届く時刻を厳密には保証しません。</p>' +
      '<div class="btns"><button class="pill fill" data-notify="enable"' + (push && supported ? '' : ' disabled') + '>この端末で通知を受け取る</button><button class="pill" data-notify="disable">この端末の通知を止める</button><button class="pill" data-notify="test">テスト通知</button></div>' +
      '<div class="rows">' + chk('enabled', '通知を使う') + num('startBefore', '予定の開始') + num('departBefore', '出発') + num('boardBefore', '乗車（参考）') +
      tm('morning', '朝のまとめ') + tm('evening', '翌日のまとめ') + tm('quietFrom', '静音 開始') + tm('quietTo', '静音 終了') + chk('hideDetails', 'ロック画面で詳細を隠す（タイトルを「予定の通知」にする）') + '</div>' +
      '<div class="btns"><button class="pill fill" data-notify="save">通知設定を保存</button></div>' +
      '<details class="nf-recent"' + (st.recentOpen ? ' open' : '') + ' data-nf-recent><summary>' + App.head('最近の通知', (unread ? '未読 ' + unread + '件' : 'すべて既読') + '・' + st.list.length + '件') + '</summary><div class="rows">' + items + '</div></details></section>';
  });

  // 「最近の通知」の開閉を覚えておく（画面を描き直しても閉じない）
  document.addEventListener('toggle', function (e) { if (e.target && e.target.matches && e.target.matches('[data-nf-recent]')) st.recentOpen = e.target.open; }, true);
  document.addEventListener('click', function (e) {
    var t = e.target.closest('[data-notify]'); if (!t) return;
    var a = t.getAttribute('data-notify');
    if (a === 'enable') enable(); else if (a === 'disable') disable(); else if (a === 'save') save(); else if (a === 'test') test(); else if (a === 'read') read(t.getAttribute('data-nid'));
  });
  // ログインして予定を読み込むまで通知 API は呼ばない（未ログインの 401 を出さない）
  var started = false;
  setInterval(function () { if (!started && App.loaded) { started = true; load(); } }, 1000);
  setInterval(function () { if (App.loaded && document.visibilityState === 'visible') list().then(function () { if (document.querySelector('[data-notify-sec]')) App.render(); }); }, 60000);
})();
