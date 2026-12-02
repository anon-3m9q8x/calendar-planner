/* integrations: 外部アプリ連携・候補の受信箱・ICS/CSV */
(function () {
  'use strict';
  var A = window.App; if (!A) return;
  var esc = A.util.esc;
  var ST = { loading: true, error: '', props: [], conns: [], unsupported: [], secret: null, logs: {}, confirm: null, busy: false, imp: '' };
  var STATUS = { disconnected: '○ 未接続', verifying: '◐ 検証中', active: '● 稼働', error: '✕ 障害', paused: '‖ 停止' };
  var STCLS = { disconnected: 'sub', verifying: 'warn', active: 'ok', error: 'bad', paused: 'sub' };
  var KIND = { create: '＋ 新規', update: '✎ 変更', cancel: '✕ 取消', actual: '✓ 実績' };
  var PROVIDERS = [['custom', '自作アプリ'], ['aws-study', '学習サイト'], ['kakeibo', '家計簿'], ['movie', '映画'], ['memo', 'メモ/TODO'], ['work', '業務管理']];
  var SCOPES = [['proposals:write', '予定の候補を送る'], ['events:read', '予定を読む'], ['actuals:write', '実績を送る']];
  var loadedOnce = false;

  function load() {
    ST.loading = true; ST.error = '';
    Promise.all([Api.get('/proposals?state=pending'), Api.get('/integrations')]).then(function (r) {
      ST.props = r[0].proposals || []; ST.conns = r[1].connections || []; ST.unsupported = r[1].unsupported || [];
      ST.loading = false; A.render();
    }, function (e) { ST.loading = false; ST.error = e.message || '読み込めませんでした'; A.render(); });
  }
  function when(p) {
    if (!p) return '';
    if (p.series) return esc(p.d) + ' から毎週（' + p.series.days.map(function (d) { return '日月火水木金土'[d]; }).join('') + '）' + (p.series.until ? '〜' + esc(p.series.until) : '') + (p.allDay ? ' 終日' : ' ' + esc(p.s) + '–' + esc(p.e));
    if (p.d) return esc(p.d) + (p.allDay ? ' 終日' : ' ' + esc(p.s) + '–' + esc(p.e));
    if (p.date) return esc(p.date);
    return '';
  }
  function diff(pr) {
    var c = pr.current, p = pr.payload || {};
    if (pr.kind === 'cancel') return c ? '<p class="sub">現状: ' + esc(c.t) + ' ' + esc(c.d) + ' ' + esc(c.s || '終日') + ' → <span class="bad">取消</span></p>' : '<p class="warn">⚠ 対象の予定が見つかりません</p>';
    if (pr.kind !== 'update') return '';
    if (!c) return '<p class="warn">⚠ 対象の予定が見つかりません</p>';
    var rows = [['t', 'タイトル'], ['d', '日付'], ['s', '開始'], ['e', '終了'], ['p', '場所'], ['cat', '分類']].filter(function (k) { return k[0] in p && String(p[k[0]] == null ? '' : p[k[0]]) !== String(c[k[0]] == null ? '' : c[k[0]]); });
    if (!rows.length) return '<p class="sub">内容の変更はありません</p>';
    return '<div class="kv">' + rows.map(function (k) { return '<span class="lbl">' + k[1] + '</span><span>' + esc(c[k[0]] || '—') + ' → <b class="em">' + esc(p[k[0]] || '—') + '</b></span>'; }).join('<br>') + '</div>';
  }
  function inbox() {
    var h = A.head('候補の受信箱', '外部アプリや ICS から届いた候補。承認すると予定になります');
    if (!ST.props.length) return h + '<p class="sub">承認待ちの候補はありません。</p>';
    return h + '<div class="rows">' + ST.props.map(function (pr) {
      var p = pr.payload || {};
      return '<div class="row" style="display:block">' +
        '<div><span class="pill sm">' + (KIND[pr.kind] || esc(pr.kind)) + '</span> <span class="sub">出典: ' + esc(pr.connectionName || pr.source) + '</span></div>' +
        '<div style="margin:4px 0"><b>' + esc(p.t || p.title || (pr.current && pr.current.t) || pr.externalId) + '</b></div>' +
        '<div class="sub">' + when(p) + (p.p ? ' ・ ' + esc(p.p) : '') + (p.cost != null ? ' ・ ' + esc(p.cost) + '円' : '') + '</div>' +
        (p.importNotes ? '<p class="warn">⚠ ' + p.importNotes.map(esc).join(' / ') + '</p>' : '') + diff(pr) +
        '<div class="btns"><button class="pill fill" data-int="approve" data-id="' + esc(pr.id) + '" ' + (ST.busy ? 'disabled' : '') + '>承認</button>' +
        '<button class="pill" data-int="reject" data-id="' + esc(pr.id) + '" ' + (ST.busy ? 'disabled' : '') + '>却下</button></div></div>';
    }).join('') + '</div>';
  }
  function connList() {
    var h = A.head('接続', '自作の学習サイトなど、外部アプリとの接続');
    var sec = '';
    if (ST.secret) {
      sec = '<div class="note" role="status"><p class="warn">⚠ トークンと署名鍵はこの時だけ表示されます。外部アプリのサーバー側に保存してください（静的サイトには埋め込まない）。</p>' +
        '<label class="lbl">API トークン</label><input readonly id="intTok" value="' + esc(ST.secret.token) + '" style="width:100%"><button class="pill sm" data-int="copy" data-t="intTok">トークンをコピー</button>' +
        '<label class="lbl">Webhook 署名鍵</label><input readonly id="intSec" value="' + esc(ST.secret.webhookSecret) + '" style="width:100%"><button class="pill sm" data-int="copy" data-t="intSec">署名鍵をコピー</button>' +
        '<p class="sub">Webhook 送信先: ' + esc(location.origin + '/api/v1/pub/webhooks/' + ST.secret.id) + '</p>' +
        '<div class="btns"><button class="pill" data-int="hideSecret">保存したので閉じる</button></div></div>';
    }
    var list = ST.conns.length ? '<div class="rows">' + ST.conns.map(function (c) {
      var cf = ST.confirm === c.id, log = ST.logs[c.id];
      return '<div class="row" style="display:block"><div><b>' + esc(c.name) + '</b> <span class="sub">(' + esc(c.provider) + ')</span> <span class="' + (STCLS[c.status] || 'sub') + '">' + (STATUS[c.status] || esc(c.status)) + '</span></div>' +
        '<div class="sub">権限: ' + c.scopes.map(esc).join(', ') + ' ・ 最終成功: ' + (c.lastSuccessAt ? esc(c.lastSuccessAt.slice(0, 16).replace('T', ' ')) : 'なし') + '</div>' +
        (c.lastError ? '<div class="bad">✕ 直近のエラー: ' + esc(c.lastError) + '</div>' : '') +
        (c.status === 'disconnected' ? '<div class="btns"><button class="pill" data-int="del" data-id="' + c.id + '">記録を削除</button></div>' :
          '<div class="btns">' + (c.status === 'paused' ? '<button class="pill" data-int="resume" data-id="' + c.id + '">再開</button>' : '<button class="pill" data-int="pause" data-id="' + c.id + '">停止</button>') +
          '<button class="pill" data-int="rotate" data-id="' + c.id + '">鍵の再発行</button><button class="pill" data-int="logs" data-id="' + c.id + '">Webhook ログ</button>' +
          (cf ? '' : '<button class="pill" data-int="ask" data-id="' + c.id + '">解除…</button>') + '</div>') +
        (cf ? '<div class="note"><p class="warn">⚠ 解除するとトークンが無効になり、承認待ちの候補は却下されます。</p><label><input type="checkbox" id="intDelMap"> 外部IDとの対応表も削除する</label>' +
          '<div class="btns"><button class="pill" data-int="cancelAsk">やめる</button><button class="pill fill" data-int="del" data-id="' + c.id + '">解除する</button></div></div>' : '') +
        (log ? '<div class="note">' + (log === 'loading' ? '<p class="sub">読み込み中…</p>' : !log.length ? '<p class="sub">記録はありません</p>' :
          log.map(function (d) { return '<div class="sub">' + esc(d.createdAt.slice(0, 19).replace('T', ' ')) + ' ' + esc(d.type) + ' ' + ({ accepted: '✓ 受理', duplicate: '＝ 重複', stale: '↺ 古い通知', rejected: '✕ 拒否' }[d.status] || esc(d.status)) + (d.detail ? ' (' + esc(d.detail) + ')' : '') + '</div>'; }).join('')) + '</div>' : '') +
        '</div>';
    }).join('') + '</div>' : '<p class="sub">接続はまだありません。</p>';
    var form = '<details><summary class="pill">＋ 接続を追加</summary><div style="margin-top:8px">' +
      '<label class="lbl" for="intName">名前</label><input id="intName" maxlength="100" style="width:100%" placeholder="例: AWS 学習サイト">' +
      '<label class="lbl" for="intProv">種類</label><select id="intProv" style="width:100%">' + PROVIDERS.map(function (p) { return '<option value="' + p[0] + '">' + p[1] + '</option>'; }).join('') + '</select>' +
      '<div class="lbl">権限</div>' + SCOPES.map(function (s, i) { return '<label style="display:block;min-height:44px"><input type="checkbox" class="intScope" value="' + s[0] + '" ' + (i === 0 ? 'checked' : '') + '> ' + s[1] + '</label>'; }).join('') +
      '<label class="lbl" for="intOrig">ブラウザから呼ぶ場合の origin（任意・カンマ区切り）</label><input id="intOrig" style="width:100%" placeholder="https://example.github.io">' +
      '<div class="btns"><button class="pill fill" data-int="create">作成</button></div></div></details>';
    return h + sec + list + form;
  }
  function others() {
    return A.head('Google Calendar / Outlook / Apple', '') + '<div class="rows">' + (ST.unsupported.length ? ST.unsupported : [{ name: 'Google Calendar' }, { name: 'Outlook' }, { name: 'Apple Calendar' }]).map(function (u) {
      return '<div class="row"><span>' + esc(u.name) + '</span><span class="sub">○ 未接続・未実装</span></div>';
    }).join('') + '</div><p class="sub">双方向同期は OAuth アプリの登録が必要なため未実装です。Apple は下の ICS 書き出し・取込を使ってください。</p>';
  }
  function files() {
    return A.head('ファイル', 'ICS / CSV') + '<div class="btns"><a class="pill" href="/api/v1/export.ics" download>ICS を書き出す</a><a class="pill" href="/api/v1/export.csv" download>CSV を書き出す</a></div>' +
      '<label class="lbl" for="intIcs">ICS を取り込む（候補として受信箱に入ります）</label><input type="file" id="intIcs" accept=".ics,text/calendar">' +
      (ST.imp ? '<p class="sub" role="status">' + esc(ST.imp) + '</p>' : '');
  }
  A.ext.connect = function () {
    if (!loadedOnce) { loadedOnce = true; load(); }
    if (ST.loading) return A.head('連携・候補', '') + '<p class="sub">読み込み中…</p>';
    if (ST.error) return A.head('連携・候補', '') + '<p class="bad">✕ ' + esc(ST.error) + '</p><button class="pill" data-int="retry">再試行</button>';
    return '<section>' + inbox() + '</section><section>' + connList() + '</section><section>' + others() + '</section><section>' + files() + '</section>';
  };
  // 画面を離れて戻ったら取り直す
  addEventListener('hashchange', function () { loadedOnce = false; });

  function fail(e) { ST.busy = false; A.toast((e && e.message) || '失敗しました'); A.render(); }
  function act(p) { ST.busy = true; A.render(); return p.then(function (x) { ST.busy = false; return x; }, fail); }
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest('[data-int]'); if (!b) return;
    var k = b.getAttribute('data-int'), id = b.getAttribute('data-id');
    if (k === 'retry') return load();
    if (k === 'approve') return act(Api.post('/proposals/' + id + '/approve')).then(function (r) { if (!r) return; A.toast('承認しました'); A.reload(); load(); });
    if (k === 'reject') return act(Api.post('/proposals/' + id + '/reject')).then(function (r) { if (!r) return; A.toast('却下しました'); load(); });
    if (k === 'copy') { var el = document.getElementById(b.getAttribute('data-t')); if (navigator.clipboard) navigator.clipboard.writeText(el.value).then(function () { A.toast('コピーしました'); }, function () { el.select(); }); else el.select(); return; }
    if (k === 'hideSecret') { ST.secret = null; return A.render(); }
    if (k === 'create') {
      var name = document.getElementById('intName').value.trim();
      var scopes = Array.prototype.map.call(document.querySelectorAll('.intScope:checked'), function (x) { return x.value; });
      var orig = document.getElementById('intOrig').value.split(',').map(function (s) { return s.trim(); }).filter(Boolean);
      if (!name) return A.toast('名前を入力してください');
      if (!scopes.length) return A.toast('権限を1つ以上選んでください');
      return act(Api.post('/integrations', { name: name, provider: document.getElementById('intProv').value, scopes: scopes, direction: 'inbound', origins: orig })).then(function (r) {
        if (!r) return; ST.secret = { id: r.connection.id, token: r.token, webhookSecret: r.webhookSecret }; load();
      });
    }
    if (k === 'pause' || k === 'resume') return act(Api.patch('/integrations/' + id, { status: k === 'pause' ? 'paused' : 'active' })).then(function (r) { if (r) load(); });
    if (k === 'rotate') return act(Api.post('/integrations/' + id + '/rotate')).then(function (r) { if (!r) return; ST.secret = { id: id, token: r.token, webhookSecret: r.webhookSecret }; load(); });
    if (k === 'ask') { ST.confirm = id; return A.render(); }
    if (k === 'cancelAsk') { ST.confirm = null; return A.render(); }
    if (k === 'del') {
      var dm = document.getElementById('intDelMap');
      ST.confirm = null;
      return act(Api.del('/integrations/' + id + (dm && dm.checked ? '?deleteMappings=1' : ''))).then(function () { A.toast('解除しました'); load(); });
    }
    if (k === 'logs') {
      if (ST.logs[id]) { delete ST.logs[id]; return A.render(); }
      ST.logs[id] = 'loading'; A.render();
      return Api.get('/integrations/' + id + '/deliveries').then(function (r) { ST.logs[id] = r.deliveries; A.render(); }, function (e) { delete ST.logs[id]; fail(e); });
    }
  });
  document.addEventListener('change', function (ev) {
    if (ev.target.id !== 'intIcs' || !ev.target.files[0]) return;
    var f = ev.target.files[0];
    if (f.size > 1024 * 1024) { ST.imp = '✕ 1MB までのファイルにしてください'; return A.render(); }
    ST.imp = '取り込み中…'; A.render();
    f.text().then(function (t) {
      return fetch('/api/v1/import/ics', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'text/calendar', 'X-Requested-With': 'fetch' }, body: t });
    }).then(function (r) { return r.json().then(function (j) { if (!r.ok) throw j; return j; }); }).then(function (j) {
      ST.imp = '✓ 候補 ' + j.created + ' 件を受信箱に追加（重複 ' + j.duplicate + ' 件、対象外 ' + j.skipped.length + ' 件）';
      load();
    }, function (e) { ST.imp = '✕ ' + ((e && e.message) || '取り込めませんでした'); A.render(); });
  });
})();
