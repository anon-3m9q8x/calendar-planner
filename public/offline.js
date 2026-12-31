/* オフライン中の変更の保存と再送（IndexedDB）＋ 設定画面の「パスキー」、メニューの「Google アカウント」。
   window.OfflineQ を公開する。index.html の send()/startApp()/doLogout() から使う。 */
(function () {
  'use strict';
  var DB = 'cal-offline', db = null, QUEUE = [], MAP = {}, draining = false, SEQ = 0, ready;

  function open() {
    if (db) return Promise.resolve(db);
    return new Promise(function (res, rej) {
      if (!window.indexedDB) return rej(new Error('no idb'));
      var r = indexedDB.open(DB, 1);
      r.onupgradeneeded = function () { var d = r.result; d.createObjectStore('q', { keyPath: 'id' }); d.createObjectStore('kv'); };
      r.onsuccess = function () { db = r.result; db.onversionchange = function () { db.close(); db = null; }; res(db); };
      r.onerror = function () { rej(r.error); };
    });
  }
  function tx(store, mode, fn) {
    return open().then(function (d) {
      return new Promise(function (res, rej) {
        var t = d.transaction(store, mode), out; out = fn(t.objectStore(store));
        t.oncomplete = function () { res(out && 'result' in out ? out.result : undefined); };
        t.onerror = t.onabort = function () { rej(t.error); };
      });
    });
  }
  var kvGet = function (k) { return tx('kv', 'readonly', function (s) { return s.get(k); }); };
  var kvPut = function (k, v) { return tx('kv', 'readwrite', function (s) { s.put(v, k); }).catch(function () {}); };
  var notify = function () { try { dispatchEvent(new CustomEvent('offlineq', { detail: { count: QUEUE.length } })); } catch (e) {} };

  ready = tx('q', 'readonly', function (s) { return s.getAll(); }).then(function (a) {
    QUEUE = (a || []).sort(function (x, y) { return x.id - y.id; });
    return kvGet('idmap');
  }).then(function (m) { MAP = m || {}; notify(); }).catch(function () {});

  var offline = function () { return !navigator.onLine; };
  var uuid = function () { return window.Api ? Api.uuid() : String(Date.now()) + Math.random(); };
  var CREATE = /^\/(events|series|places|routes)$/;

  /* 変更を送信待ちに積み、サーバーが返すはずの値（仮ID・次の version）を返す */
  function record(method, path, body, h) {
    var ifm = h['If-Match'] != null ? +h['If-Match'] : null, fake = null, res;
    if (method === 'POST' && CREATE.test(path)) { fake = 'off-' + uuid(); res = Object.assign({}, body, { id: fake, version: 1 }); }
    else if (method === 'POST' && /\/split$/.test(path)) { fake = 'off-' + uuid(); res = { old: { version: ifm + 1 }, new: { id: fake, version: 1 } }; }
    else if (method === 'DELETE') res = null;
    else res = Object.assign({}, body || {}, ifm != null ? { version: ifm + 1 } : {});
    var headers = {};
    if (h['If-Match'] != null) headers['If-Match'] = h['If-Match'];
    if (h['Idempotency-Key']) headers['Idempotency-Key'] = h['Idempotency-Key'];
    else if (method === 'POST') headers['Idempotency-Key'] = uuid(); // 再送で重複作成しない
    var item = { id: Date.now() * 1000 + (SEQ++ % 1000), method: method, path: path, body: body === undefined ? null : body, headers: headers, createdAt: new Date().toISOString(), fake: fake };
    QUEUE.push(item);
    tx('q', 'readwrite', function (s) { s.put(item); }).catch(function () {});
    notify();
    return Promise.resolve(res);
  }

  if (window.Api) Api.setInterceptor(function (method, path, body, h) {
    if (!offline() && !QUEUE.length && !draining) return null; // 通常送信
    return record(method, path, body, h);
  });

  function subst(s) { Object.keys(MAP).forEach(function (k) { s = s.split(k).join(MAP[k]); }); return s; }
  function drop(item) { QUEUE = QUEUE.filter(function (x) { return x !== item; }); notify(); return tx('q', 'readwrite', function (s) { s.delete(item.id); }).catch(function () {}); }
  var toast = function (t) { if (window.App) App.toast(t); };

  /* 順番に再送。5xx・通信失敗は中断して次の機会に再試行 */
  function drain() {
    return ready.then(function () {
      if (draining || offline() || !QUEUE.length) return false;
      draining = true; var did = false, notes = [];
      var step = function () {
        var it = QUEUE[0]; if (!it || offline()) return;
        var body = it.body == null ? undefined : JSON.parse(subst(JSON.stringify(it.body)));
        if (it.method !== 'DELETE' && body === undefined) body = {};
        return Api.raw(it.method, subst(it.path), body, it.headers).then(function (res) {
          did = true;
          if (it.fake) { var real = res && (res.new ? res.new.id : res.id); if (real) { MAP[it.fake] = real; kvPut('idmap', MAP); } }
          return drop(it).then(step);
        }, function (err) {
          var st = err && err.status || 0;
          if (st === 0 || st >= 500 || st === 401) return; // 後で再試行
          did = true;
          notes.push(st === 409 ? '別の端末で更新されていたため、この変更は反映されませんでした'
            : '送信できなかった変更を破棄しました（' + (err.message || st) + '）');
          return drop(it).then(step);
        });
      };
      return Promise.resolve(step()).then(function () {
        draining = false;
        if (!QUEUE.length) { MAP = {}; kvPut('idmap', MAP); }
        if (notes.length) toast(notes.join('。'));
        if (did && window.App) return App.reload().then(function () { return true; });
        return did;
      }, function () { draining = false; return false; });
    });
  }

  window.OfflineQ = {
    ready: ready,
    count: function () { return QUEUE.length; },
    drain: drain,
    saveSnap: function (b) { return kvPut('snap', JSON.parse(JSON.stringify(b))); },
    loadSnap: function () { return ready.then(function () { return kvGet('snap'); }).catch(function () { return null; }); },
    /* ログアウト時：送信待ちと保存データを消去 */
    wipe: function () {
      QUEUE = []; MAP = {}; notify();
      var d = db; db = null; if (d) d.close();
      return new Promise(function (res) {
        if (!window.indexedDB) return res();
        var r = indexedDB.deleteDatabase(DB); r.onsuccess = r.onerror = r.onblocked = function () { res(); };
      });
    }
  };
  addEventListener('online', function () { setTimeout(drain, 300); });

  /* ---------- メニュー：Google アカウント ---------- */
  var G = null, gLoading = false;
  function loadG() {
    if (gLoading) return; gLoading = true;
    Api.get('/auth/google/status', { noAuthRedirect: true }).then(function (s) { G = s; }, function (e) { G = { error: e.message }; })
      .then(function () { gLoading = false; drawG(); });
  }
  function drawG() { document.querySelectorAll('[data-gacct-box]').forEach(function (x) { x.innerHTML = App.ext.gAcct(); }); }
  /* メニューに入る行（Google アカウントの連携状態）。枠 data-gacct-box は index.html 側。開いたとき（open）は、前回失敗していれば読み直す */
  if (window.App && App.ext) App.ext.gAcct = (function (open) {
    var esc = App.util.esc, body;
    if (open && G && G.error) G = null;
    if (!G) { loadG(); body = '<p class="sub">確認しています…</p>'; }
    else if (G.error) body = '<p class="bad">✕ ' + esc(G.error) + '</p>';
    else if (!G.enabled) body = '<p class="sub">— Google ログインはサーバーで未設定です（GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET）。</p>';
    else if (G.linked) body = '<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span class="ok">Google アカウント ✓ 連携中: ' + esc(G.email || '') + '</span>' +
      '<button class="pill sm" data-gacct="unlink">連携を解除</button></div>';
    else body = '<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span>Google アカウント：未連携</span>' +
      '<button class="pill sm" data-gacct="link">連携する</button></div>';
    return body.indexOf('<div class="row"') === 0 ? body : '<div class="row" style="grid-template-columns:1fr"><span>Google アカウント</span>' + body + '</div>';
  });
  /* ---------- 設定：パスキー（Face ID・指紋・画面ロックでログイン）---------- */
  var PK = null, pkLoading = false;
  function loadPK() {
    if (pkLoading) return; pkLoading = true;
    Api.get('/auth/passkeys', { noAuthRedirect: true }).then(function (r) { PK = r.items; }, function (e) { PK = { error: e.message }; })
      .then(function () { pkLoading = false; if (window.App && App.route === 'prefs') App.render(); });
  }
  if (window.App && App.ext) App.ext.pkAcct = (function () {
    var esc = App.util.esc, rows;
    var fmt = function (s) { var d = new Date(s); return d.getFullYear() + '/' + (d.getMonth() + 1) + '/' + d.getDate(); };
    if (!PK) { loadPK(); rows = '<div class="row" style="grid-template-columns:1fr"><span class="sub">パスキーを確認しています…</span></div>'; }
    else if (PK.error) rows = '<div class="row" style="grid-template-columns:1fr"><span class="bad">✕ ' + esc(PK.error) + '</span></div>';
    else rows = PK.map(function (p, i) {
      var where = p.transports.indexOf('internal') >= 0 ? 'この端末など' : p.transports.indexOf('hybrid') >= 0 ? '別の端末' : '';
      return '<div class="row pk-row" style="grid-template-columns:minmax(0,1fr) auto"><span>パスキー ' + (i + 1) + ' <span class="sub">' + fmt(p.createdAt) + ' 登録' + (where ? '・' + where : '') + '</span></span>' +
        '<button class="pill sm" data-pk="del" data-id="' + esc(p.id) + '" aria-label="パスキー ' + (i + 1) + ' を削除">削除</button></div>';
    }).join('') || '<div class="row" style="grid-template-columns:1fr"><span class="sub">パスキーはまだありません。</span></div>';
    return rows + '<div class="row" style="grid-template-columns:1fr"><button class="pill sm fill pk-add" data-pk="add">＋ この端末のパスキーを追加</button></div>';
  });

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-pk]'); if (!b) return;
    if (offline()) return toast('オフラインのため操作できません');
    if (b.dataset.pk === 'add') {
      b.disabled = true;
      Api.register('').then(function () { toast('パスキーを追加しました。次からパスキーでログインできます'); PK = null; App.render(); },
        function (e) { toast(e.message); }).then(function () { b.disabled = false; });
    } else if (b.dataset.pk === 'del') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'もう一度押すと削除'; return; }
      Api.del('/auth/passkeys/' + encodeURIComponent(b.dataset.id), { noAuthRedirect: true })
        .then(function () { toast('パスキーを削除しました'); PK = null; App.render(); }, function (e) { toast(e.message); });
    }
  });

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-gacct]'); if (!b) return;
    var a = b.dataset.gacct;
    if (a === 'link') { if (offline()) return toast('オフラインのため連携できません'); location.href = '/api/v1/pub/google/start?mode=link'; }
    else if (a === 'unlink') {
      if (b.dataset.sure !== '1') { b.dataset.sure = '1'; b.textContent = 'もう一度押すと解除'; return; }
      Api.del('/auth/google/link').then(function () { toast('Google アカウントの連携を解除しました'); G = null; drawG(); }, function (e) { toast(e.message); });
    }
  });
})();
