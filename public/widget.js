/* widget.js — ホーム画面ウィジェットの設定（設定画面のセクション）。
   iPhone: 無料アプリ Scriptable のウィジェットに貼るスクリプトを発行。Android: Web ページを表示するウィジェット用の URL を発行。
   キーは読み取り専用で、作成直後の1回だけ表示する（サーバーにはハッシュのみ保存）。 */
(function () {
  'use strict';
  var A = window.App; if (!A) return;
  var esc = A.util.esc;
  var st = { loaded: false, loading: false, enabled: false, lastUsed: null, token: null, err: '', confirm: false };

  function load() {
    if (st.loading || !A.loaded) return; st.loading = true;
    Api.get('/widget').then(function (r) { st.enabled = !!r.enabled; st.lastUsed = r.lastUsed; st.err = ''; },
      function (e) { st.err = e.message || '読み込めませんでした'; })
      .then(function () { st.loaded = true; st.loading = false; A.render(); });
  }
  function script(tok) {
    var o = location.origin;
    return [
      '// カレンダー ウィジェット（Scriptable 用）',
      'const KEY = "' + tok + '";',
      'const ORIGIN = "' + o + '";',
      'const req = new Request(ORIGIN + "/api/v1/pub/widget");',
      'req.headers = { Authorization: "Bearer " + KEY };',
      'const w = new ListWidget();',
      'const C = (l, d) => Color.dynamic(new Color(l), new Color(d));',
      'const fg = C("#111111", "#EDEDED"), sub = C("#5E5E5E", "#A3A3A3"), acc = C("#1F4FD8", "#8FA8FF");',
      'w.backgroundColor = C("#F8F8F8", "#101010");',
      'w.url = ORIGIN + "/#today";',
      'w.refreshAfterDate = new Date(Date.now() + 15 * 60000);',
      'const line = (s, txt, size, color) => { const t = s.addText(txt); t.font = Font.systemFont(size); t.textColor = color; t.lineLimit = 1; return t; };',
      'try {',
      '  const d = await req.loadJSON();',
      '  if (!d.date) throw new Error(d.message || "読み込めませんでした");',
      '  const big = config.widgetFamily === "large", n = big ? 7 : 3;',
      '  const [, m, dd] = d.date.split("-");',
      '  const h = w.addText(Number(m) + "月" + Number(dd) + "日"); h.font = Font.boldSystemFont(14); h.textColor = fg;',
      '  w.addSpacer(4);',
      '  const now = new Date().toTimeString().slice(0, 5);',
      '  const ev = d.events.filter(e => e.allDay || !e.e || e.e > now).slice(0, n);',
      '  if (!ev.length) line(w, "この後の予定はありません", 12, sub);',
      '  for (const e of ev) {',
      '    const s = w.addStack(); s.centerAlignContent();',
      '    const a = s.addText(e.allDay ? "終日" : e.s); a.font = Font.mediumMonospacedSystemFont(12); a.textColor = acc;',
      '    s.addSpacer(6); line(s, e.t, 12, fg);',
      '  }',
      '  const todo = d.todos.filter(t => !t.done);',
      '  if (todo.length) {',
      '    w.addSpacer(6); line(w, "TODO " + todo.length + "件", 11, sub);',
      '    for (const t of todo.slice(0, big ? 6 : 2)) line(w, "□ " + t.title, 12, fg);',
      '  }',
      '} catch (e) { line(w, String(e.message || e), 12, sub); }',
      'w.addSpacer();',
      'Script.setWidget(w);',
      'if (config.runsInApp) await w.presentMedium();',
      'Script.complete();'
    ].join('\n');
  }

  function view() {
    if (!st.loaded) { load(); return '<section>' + A.head('ウィジェット', '読込中…') + '</section>'; }
    var h = '<section>' + A.head('ウィジェット', st.enabled ? '有効' : '未設定');
    if (st.err) return h + '<p class="bad">✕ ' + esc(st.err) + '</p></section>';
    h += '<p class="sub" style="margin:8px 0">ホーム画面に今日の予定と TODO を表示します。そのためのキー（読み取り専用）をここで作ります。' +
      (st.enabled && !st.token ? '<br>キーは作成時の1回だけ表示します。もう一度表示するには作り直してください（前のキーは使えなくなります）。' : '') +
      (st.lastUsed ? '<br>最終利用 ' + esc(new Date(st.lastUsed).toLocaleString('ja-JP')) : '') + '</p>';
    if (st.token) {
      var url = location.origin + '/api/v1/pub/widget.html?k=' + st.token;
      h += '<div class="lbl" style="margin-top:12px">iPhone（Scriptable）</div>' +
        '<ol class="sub" style="margin:4px 0 8px;padding-left:20px"><li>App Store で無料の「Scriptable」を入れる</li><li>下のスクリプトをコピーし、Scriptable の「＋」に貼って保存</li>' +
        '<li>ホーム画面を長押し →「＋」→ Scriptable のウィジェットを置き、長押しで「ウィジェットを編集」→ Script に保存したスクリプトを選ぶ</li></ol>' +
        '<textarea id="wgScript" readonly rows="6" style="width:100%;font:12px ui-monospace,monospace">' + esc(script(st.token)) + '</textarea>' +
        '<div class="btns" style="margin:6px 0 14px"><button class="pill sm" data-wg="copy" data-t="wgScript">スクリプトをコピー</button></div>' +
        '<div class="lbl">Android・その他</div>' +
        '<p class="sub" style="margin:4px 0">Web ページを表示するウィジェットアプリにこの URL を設定します。ブラウザで開いて内容を確認できます。</p>' +
        '<input id="wgUrl" readonly value="' + esc(url) + '" style="width:100%">' +
        '<div class="btns" style="margin:6px 0 14px"><button class="pill sm" data-wg="copy" data-t="wgUrl">URL をコピー</button><a class="pill sm" href="' + esc(url) + '" target="_blank" rel="noopener">開いて確認 ↗</a></div>' +
        '<p class="warn">⚠ このキーを知っている人は今日の予定と TODO を読めます。他人に渡さないでください。</p>';
    }
    h += '<div class="btns" style="margin-top:10px">' +
      (st.confirm
        ? '<span class="sub">前のキーで動いているウィジェットは表示されなくなります。</span><button class="pill fill sm" data-wg="create">作り直す</button><button class="pill sm" data-wg="cancel">やめる</button>'
        : '<button class="pill ' + (st.enabled ? '' : 'fill ') + 'sm" data-wg="' + (st.enabled ? 'ask' : 'create') + '">' + (st.enabled ? 'キーを作り直す' : 'ウィジェット用のキーを作る') + '</button>' +
          (st.enabled ? '<button class="pill sm" data-wg="off">ウィジェットを無効にする</button>' : '')) +
      '</div><p class="note">ホーム画面のアイコンを長押しすると「予定を追加」「今日」などのショートカットも使えます（Android）。</p></section>';
    return h;
  }
  A.ext.prefs.push(view);

  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-wg]'); if (!b) return;
    var a = b.dataset.wg;
    if (a === 'copy') {
      var el = document.getElementById(b.dataset.t); if (!el) return;
      (navigator.clipboard ? navigator.clipboard.writeText(el.value) : Promise.reject()).then(function () { A.toast('コピーしました'); },
        function () { el.select(); A.toast('選択しました。コピーしてください'); });
    } else if (a === 'ask') { st.confirm = true; A.render(); }
    else if (a === 'cancel') { st.confirm = false; A.render(); }
    else if (a === 'create') {
      st.confirm = false;
      Api.post('/widget', {}).then(function (r) { st.token = r.token; st.enabled = true; st.lastUsed = null; A.render(); A.toast('ウィジェット用のキーを作りました'); },
        function (e) { A.toast(e.message || '作成できませんでした'); });
    } else if (a === 'off') {
      Api.del('/widget').then(function () { st.token = null; st.enabled = false; st.lastUsed = null; A.render(); A.toast('ウィジェットを無効にしました'); },
        function (e) { A.toast(e.message || '無効にできませんでした'); });
    }
  });
})();
