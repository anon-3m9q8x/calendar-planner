/* edit.js — 予定の編集・新規作成・削除・繰り返し設定フォーム
   window.App（calendar-ui.html 本体）に App.openEditor(d, id) を追加する。
   自前の属性は data-ed、要素 id は ed- で始める。 */
(function () {
  'use strict';
  var App = (window.App = window.App || {});
  var WD = ['日', '月', '火', '水', '木', '金', '土'];
  var ED = null; // {d, id, isNew, orig, okKey}

  /* ---------- style ---------- */
  if (!document.getElementById('ed-style')) {
    var st = document.createElement('style');
    st.id = 'ed-style';
    st.textContent = [
      '.ed{display:grid;gap:14px;min-width:0;font-size:14px}',
      '.ed-f{display:grid;gap:4px;min-width:0}',
      '.ed-f>label,.ed-f>.ed-cap{font-size:12px;color:var(--sub)}',
      '.ed-2{display:grid;grid-template-columns:minmax(0,1fr) minmax(0,1fr);gap:12px}',
      '.ed input[type=text],.ed select,.ed input[type=date],.ed input[type=time],.ed textarea{width:100%;min-width:0;max-width:100%;min-height:36px;box-sizing:border-box;font:inherit;font-size:14px;color:var(--fg);background:var(--surface);border:1px solid var(--line);border-radius:6px;padding:6px 8px}',
      '.ed input[type=date],.ed input[type=time]{-webkit-appearance:none;appearance:none;display:block}',
      '.ed textarea{min-height:72px;resize:vertical;line-height:1.5}',
      '.ed [aria-invalid="true"]{border-color:var(--bad)}',
      '.ed-chk{display:inline-flex;align-items:center;gap:8px;min-height:44px;cursor:pointer;font-size:14px}',
      '.ed input[type=checkbox]{width:20px;height:20px;margin:0;flex:none;accent-color:var(--accent)}',
      '.ed-wd{display:grid;grid-template-columns:repeat(7,minmax(0,1fr));gap:4px}',
      '.ed-wd label{display:flex;flex-direction:column;align-items:center;justify-content:center;gap:4px;min-height:44px;border:1px solid var(--line);border-radius:6px;cursor:pointer;font-size:14px}',
      '.ed-wd label:has(input:checked){border-color:var(--accent);background:var(--mute)}',
      '.ed-box{border:1px solid var(--line);border-radius:6px;padding:12px;display:grid;gap:10px;background:var(--bg);min-width:0}',
      '.ed-box ul{margin:0;padding-left:18px}',
      '.ed-box .kv{grid-template-columns:64px minmax(0,1fr)}',
      '.ed-err{font-size:14px}',
      '.ed-err:empty{display:none}',
      '.ed-foot{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px}',
      '.ed .btns .ed-sp{flex:1}',
      '.ed [hidden]{display:none!important}'
    ].join('\n');
    document.head.appendChild(st);
  }

  /* ---------- helpers ---------- */
  function U() { return App.util; }
  function $(id) { return document.getElementById(id); }
  function esc(s) { return U().esc(s == null ? '' : String(s)); }
  // 登録時に選べる状態は「未確定」「確定」だけ（進行中・完了は時刻で自動。延期・取消は詳細画面から）
  function stChoices(cur) {
    var S = App.ST || {}, o = { tentative: S.tentative, confirmed: S.confirmed };
    if (cur && !o[cur] && S[cur]) o[cur] = S[cur];
    return o;
  }
  function opts(map, cur) {
    return Object.keys(map).map(function (k) {
      return '<option value="' + esc(k) + '"' + (k === cur ? ' selected' : '') + '>' + esc(map[k]) + '</option>';
    }).join('');
  }
  function validDate(d) {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(d || '')) return false;
    var p = d.split('-'), x = new Date(+p[0], +p[1] - 1, +p[2]);
    return x.getFullYear() === +p[0] && x.getMonth() === +p[1] - 1 && x.getDate() === +p[2];
  }
  function validTime(t) { return /^([01]\d|2[0-3]):[0-5]\d$/.test(t || ''); }
  function defaults(d) {
    var s = Math.min((Math.floor((App.NOW == null ? new Date().getHours() * 60 : App.NOW) / 60) + 1) * 60, 23 * 60), e = Math.min(s + 60, 23 * 60 + 59);
    return { d: d, t: '', s: U().f(s), e: U().f(e), p: '', fp: '', url: '', mark: '', cat: 'life', st: 'tentative', fixed: false, allDay: false, open: false, notes: '', days: [], until: '' };
  }
  function fromEvent(ev, d) {
    var v = defaults(d);
    v.t = ev.t || ''; v.p = ev.p || ''; v.fp = ev.fp || ''; v.url = ev.url || ''; v.mark = ev.mark || ''; v.cat = ev.cat || 'life'; v.st = ev.st || 'tentative';
    v.fixed = !!ev.fixed; v.allDay = !!ev.allDay; v.notes = ev.notes || '';
    if (!v.allDay && ev.s && ev.e) { v.s = ev.s; v.e = ev.e; }
    else if (!v.allDay && ev.s) { v.s = ev.s; v.e = ''; v.open = true; } // 終了時刻なし（「10:00〜」）
    return v;
  }
  function when(v) { return U().jd(v.d) + ' ' + (v.allDay ? '終日' : v.open ? v.s + '〜' : v.s + '–' + v.e) + (v.fp ? '・' + v.fp + ' →' : '') + (v.p ? (v.fp ? ' ' : '・') + v.p : ''); }
  function moveKey(v) { return [v.d, v.allDay ? 'A' : v.s + '-' + v.e, v.p, v.fp].join('|'); }

  /* ---------- render ---------- */
  function render(v) {
    var isNew = ED.isNew;
    var html =
      '<div class="btns" style="justify-content:space-between"><h2 id="ed-h">' + (isNew ? '予定を作成' : '予定を編集') + '</h2>' +
      '<button type="button" class="pill sm" data-ed="close">閉じる</button></div>' +
      '<div class="ed" id="ed-form">' +
        '<div class="ed-f"><label for="ed-title">タイトル</label>' +
          '<input type="text" id="ed-title" value="' + esc(v.t) + '" autocomplete="off" aria-describedby="ed-err-title">' +
          '<div class="bad ed-err" id="ed-err-title" role="alert"></div></div>' +
        '<div class="ed-f"><label for="ed-date">日付</label>' +
          '<input type="date" id="ed-date" value="' + esc(v.d) + '" aria-describedby="ed-err-date">' +
          '<div class="bad ed-err" id="ed-err-date" role="alert"></div></div>' +
        '<label class="ed-chk"><input type="checkbox" id="ed-allday" data-ed="allday"' + (v.allDay ? ' checked' : '') + '>終日（時刻を決めない）</label>' +
        '<div class="ed-f" id="ed-timerow"' + (v.allDay ? ' hidden' : '') + '><div class="ed-2">' +
          '<div class="ed-f"><label for="ed-start">開始</label><input type="time" id="ed-start" value="' + esc(v.s) + '" aria-describedby="ed-err-time"></div>' +
          '<div class="ed-f"><label for="ed-end">終了</label><input type="time" id="ed-end" value="' + esc(v.open ? '' : v.e) + '" aria-describedby="ed-err-time"' + (v.open ? ' disabled' : '') + '></div>' +
          '</div><label class="ed-chk"><input type="checkbox" id="ed-open" data-ed="open"' + (v.open ? ' checked' : '') + '>終了時刻を決めない（「' + esc(v.s || '10:00') + '〜」のように開始だけ登録）</label>' +
          '<div class="bad ed-err" id="ed-err-time" role="alert"></div></div>' +
        '<div class="ed-2">' +
          '<div class="ed-f"><label for="ed-from">出発場所</label>' +
            '<input type="text" id="ed-from" list="ed-places" value="' + esc(v.fp) + '" autocomplete="off" placeholder="空欄＝直前の予定の場所"></div>' +
          '<div class="ed-f"><label for="ed-place">到着場所（予定の場所）</label>' +
            '<input type="text" id="ed-place" list="ed-places" value="' + esc(v.p) + '" autocomplete="off" placeholder="例：本社"></div>' +
        '</div>' +
        '<datalist id="ed-places">' + (App.PLACES || []).map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join('') + '</datalist>' +
        '<div class="ed-box" id="ed-route" aria-live="polite"></div>' +
        '<div class="ed-2">' +
          '<div class="ed-f"><label for="ed-cat">カテゴリ</label><select id="ed-cat">' + opts(App.CAT || {}, v.cat) + '</select></div>' +
          '<div class="ed-f"><label for="ed-st">状態</label><select id="ed-st">' + opts(stChoices(v.st), v.st) + '</select></div>' +
        '</div>' +
        '<div class="ed-f"><label for="ed-fixed">時間の扱い</label><select id="ed-fixed">' +
          '<option value="0"' + (v.fixed ? '' : ' selected') + '>可動（都合で動かしてよい）</option>' +
          '<option value="1"' + (v.fixed ? ' selected' : '') + '>固定（動かさない）</option></select></div>' +
        '<div class="ed-f" role="radiogroup" aria-labelledby="ed-mk-cap"><div class="ed-cap" id="ed-mk-cap">印</div><div class="mkpick">' +
          [['', '', 'なし']].concat(Object.keys(App.MK || {}).map(function (k) { return [k, App.MK[k][0], App.MK[k][1]]; })).map(function (x) {
            return '<label class="mkb' + (x[0] ? ' mk-' + x[0] : '') + '"><input type="radio" name="ed-mark" value="' + x[0] + '"' + (v.mark === x[0] ? ' checked' : '') + '>' +
              (x[0] ? '<i class="mk mk-' + x[0] + '">' + esc(x[1]) + '</i>' : '') + '<span>' + esc(x[2]) + '</span></label>';
          }).join('') + '</div></div>' +
        '<div class="ed-f"><label for="ed-url">URL（会議・予約・地図など）</label>' +
          '<input type="url" id="ed-url" inputmode="url" value="' + esc(v.url) + '" autocomplete="off" autocapitalize="off" spellcheck="false" placeholder="https://" aria-describedby="ed-err-url">' +
          '<div class="bad ed-err" id="ed-err-url" role="alert"></div></div>' +
        '<div class="ed-f"><label for="ed-notes">メモ</label><textarea id="ed-notes" rows="3">' + esc(v.notes) + '</textarea></div>' +
        (isNew ?
          '<div class="ed-f" role="group" aria-labelledby="ed-rep-cap"><div class="ed-cap" id="ed-rep-cap">繰り返し（繰り返す曜日を選ぶ。選ばなければ1回だけ）</div>' +
            '<div class="ed-wd">' + WD.map(function (w, i) {
              return '<label><input type="checkbox" id="ed-wd-' + i + '" value="' + i + '"' + (v.days.indexOf(i) >= 0 ? ' checked' : '') + '><span>' + w + '</span></label>';
            }).join('') + '</div>' +
            '<div class="ed-f" style="margin-top:8px"><label for="ed-until">繰り返しの終了日（空欄なら終わりなし）</label>' +
            '<input type="date" id="ed-until" value="' + esc(v.until) + '" aria-describedby="ed-err-rep"></div>' +
            '<div class="bad ed-err" id="ed-err-rep" role="alert"></div></div>'
          : (ED.series ? '<div class="sub">この予定は繰り返しの1回です。保存・削除のときに、どの回まで反映するかを選べます。</div>' : '')) +
        '<div class="ed-foot" id="ed-foot"></div>' +
      '</div>';
    App.sheet(html);
    routeBox();
    foot('main');
  }

  function foot(mode, extra) {
    var el = $('ed-foot'); if (!el) return;
    var h = '';
    if (mode === 'main') {
      h = '<div class="btns"><button type="button" class="pill fill" id="ed-save" data-ed="save">保存</button>' +
          '<button type="button" class="pill" data-ed="close">やめる</button><span class="ed-sp"></span>' +
          (ED.isNew ? '' : '<button type="button" class="pill bad" id="ed-del" data-ed="del">削除</button>') + '</div>';
    } else if (mode === 'del') {
      h = '<div class="ed-box" id="ed-delbox" role="alertdialog" aria-labelledby="ed-delmsg">' +
          '<div id="ed-delmsg">「' + esc(ED.orig.t) + '」を削除しますか？ 削除すると元に戻せません。</div>' +
          '<div class="btns"><button type="button" class="pill bad" id="ed-del-yes" data-ed="del-yes">削除する</button>' +
          '<button type="button" class="pill" id="ed-del-no" data-ed="back">やめる</button></div></div>';
    }
    el.innerHTML = h;
    if (mode !== 'main') {
      el.scrollIntoView({ block: 'end' });
      var b = el.querySelector(mode === 'del' ? '#ed-del-no' : '#ed-confirm'); if (b) b.focus();
    }
  }

  /* ---------- read / validate ---------- */
  function read() {
    var v = {
      t: $('ed-title').value.trim(), d: $('ed-date').value, allDay: $('ed-allday').checked,
      s: $('ed-start').value, e: $('ed-end').value, p: $('ed-place').value.trim(), fp: $('ed-from').value.trim(), url: normUrl($('ed-url').value), mark: (document.querySelector('input[name="ed-mark"]:checked') || {}).value || '', trip: ED ? ED.trip || null : null,
      cat: $('ed-cat').value, st: $('ed-st').value, fixed: $('ed-fixed').value === '1',
      open: !!($('ed-open') && $('ed-open').checked), notes: $('ed-notes').value, days: [], until: ''
    };
    if (v.open) v.e = '';
    if (ED.isNew) {
      for (var i = 0; i < 7; i++) if ($('ed-wd-' + i).checked) v.days.push(i);
      v.until = $('ed-until').value;
    }
    return v;
  }
  // 「example.com」のように省略された URL は https:// を補う
  function normUrl(x) {
    x = String(x || '').trim(); if (!x) return '';
    if (!/^[a-z][a-z0-9+.-]*:/i.test(x)) x = 'https://' + x.replace(/^\/+/, '');
    return x;
  }
  function setErr(key, msg, inputs) {
    var el = $('ed-err-' + key); if (!el) return;
    el.textContent = msg ? '▲ ' + msg : '';
    (inputs || []).forEach(function (id) { var i = $(id); if (i) { if (msg) i.setAttribute('aria-invalid', 'true'); else i.removeAttribute('aria-invalid'); } });
  }
  function validate(v) {
    var first = null, e;
    function mark(key, msg, inputs) { setErr(key, msg, inputs); if (msg && !first) first = inputs[0]; }
    mark('title', v.t ? '' : 'タイトルが空です。予定の名前を入力してください。', ['ed-title']);
    mark('date', validDate(v.d) ? '' : '日付が入っていません。予定の日を選んでください。', ['ed-date']);
    e = '';
    if (!v.allDay) {
      if (v.open) { if (!validTime(v.s)) e = '開始時刻を入れてください。'; }
      else if (!validTime(v.s) || !validTime(v.e)) e = '開始と終了の時刻を両方入れてください。終了を決めないなら「終了時刻を決めない」に、時刻を決めないなら「終日」にチェックを入れてください。';
      else if (U().m(v.s) >= U().m(v.e)) e = '終了（' + v.e + '）が開始（' + v.s + '）より前か同じです。終了を開始より後の時刻にしてください。';
    }
    mark('time', e, ['ed-start', 'ed-end']);
    mark('url', !v.url || /^https?:\/\/[^\s\/]+\.[^\s]*$|^https?:\/\/localhost/i.test(v.url) ? '' : 'URL の形式が正しくありません。https:// から始まるアドレスを入れてください。', ['ed-url']);
    if (ED.isNew) {
      e = '';
      if (v.until && !validDate(v.until)) e = '終了日が正しくありません。選び直すか、空欄にしてください。';
      else if (v.until && !v.days.length) e = '終了日だけが入っています。繰り返す曜日を1つ以上選ぶか、終了日を空欄にしてください。';
      else if (v.until && validDate(v.d) && v.until < v.d) e = '終了日が予定の日付より前です。' + U().jd(v.d) + ' 以降の日にしてください。';
      mark('rep', e, ['ed-until']);
    }
    if (first) { var f = $(first); if (f) f.focus(); }
    return !first;
  }
  function patchOf(v) {
    var o = ED.base, p = {};
    ['t', 'd', 'p', 'fp', 'url', 'mark', 'cat', 'st', 'fixed', 'allDay', 'notes'].forEach(function (k) { if (v[k] !== o[k]) p[k] = v[k]; });
    if (JSON.stringify(v.trip || null) !== JSON.stringify(ED.orig && ED.orig.trip || null)) p.trip = v.trip || null;
    if (!v.allDay && (o.allDay || v.s !== o.s || v.e !== o.e || v.open !== o.open)) { p.s = v.s; p.e = v.open ? null : v.e; }
    return p;
  }

  /* ---------- 出発→到着の移動時間 ---------- */
  // 実際の出発地：入力があればそれ、なければその日の直前の予定の場所
  function originOf(v) {
    if (v.fp) return { p: v.fp, auto: false };
    if (v.allDay) return null;
    var prev = App.evOn(v.d).filter(function (e) { return !e.allDay && e.p && e.id !== ED.id && e.st !== 'cancelled' && e.st !== 'postponed' && App.endM(e) <= U().m(v.s); }).pop();
    return prev ? { p: prev.p, auto: true, t: prev.t } : null;
  }
  /* ---------- 移動経路（写真から読み取ったもの）---------- */
  // 送る前に形を整える（サーバーの検査に合わせて、空の項目は落とす）
  function tripClean(o) {
    if (!o) return null;
    var hmOk = function (x) { return typeof x === 'string' && /^\d\d:\d\d$/.test(x) ? x : undefined; };
    var str = function (x, n) { return typeof x === 'string' && x ? x.slice(0, n) : undefined; };
    var int = function (x, hi) { return Number.isInteger(x) && x >= 0 && x <= hi ? x : undefined; };
    var t = { from: str(o.from, 100), to: str(o.to, 100), dep: hmOk(o.dep), arr: hmOk(o.arr), min: int(o.min, 1440), tr: int(o.tr, 20),
      fare: int(o.fare, 1000000), walk: int(o.walk, 100000), mode: str(o.mode, 20), text: str(o.text, 4000) };
    if (Array.isArray(o.legs) && o.legs.length) t.legs = o.legs.slice(0, 20).map(function (l) {
      var x = { k: l.k === 'walk' ? 'walk' : 'ride', dep: hmOk(l.dep), arr: hmOk(l.arr), from: str(l.from, 100), to: str(l.to, 100), line: str(l.line, 100) };
      Object.keys(x).forEach(function (k) { if (x[k] === undefined) delete x[k]; }); return x;
    });
    Object.keys(t).forEach(function (k) { if (t[k] === undefined) delete t[k]; });
    return Object.keys(t).length ? t : null;
  }
  function routeBox() {
    var el = $('ed-route'); if (!el || !ED) return;
    var v = read(), o = originOf(v), to = v.p || (ED.trip && ED.trip.to) || '', from = o ? o.p : (ED.trip && ED.trip.from) || '';
    // 内容が同じなら描き直さない（入力中の文字欄が作り直されてフォーカスが外れるのを防ぐ）
    var key = [from, to, v.d, v.allDay, v.s, ED.tripVer || 0].join('|');
    if (el.dataset.key === key && el.innerHTML) return;
    el.dataset.key = key;
    var arrBy = !v.allDay && /^\d\d:\d\d$/.test(v.s) ? U().m(v.s) - App.S.arrPrep - App.S.buffer : null;
    var ya = App.yahooUrl && from && to && from !== to ? '<a class="pill sm" id="ed-yahoo" href="' + esc(App.yahooUrl(from, to, validDate(v.d) ? v.d : '', arrBy, 4)) + '" target="_blank" rel="noopener noreferrer">Yahoo!乗換案内で探す ↗</a>' : '';
    var h = '<div class="lbl">移動経路</div>' +
      '<div class="prbox" data-photo-box><label class="pill sm fill">写真から読み取る<input type="file" accept="image/*" data-photo-route="editor" hidden></label>' + ya +
      '<span class="pr-status sub">' + (ED.trip ? '読み取った経路をこの予定に付けています。写真を選び直すと置き換わります。'
        : '乗換案内の結果画面のスクリーンショットを選ぶと、駅・路線・発着時刻・乗換・運賃をこの予定の移動経路として登録します。') + '</span></div>';
    if (ED.trip) {
      h += '<div id="ed-trip-view">' + (App.tripHtml ? App.tripHtml(ED.trip) : '') + '</div>' +
        '<details class="trip-raw"><summary>読み取った文字を直す</summary><textarea id="ed-trip-text" rows="6" spellcheck="false">' + esc(ED.trip.text || '') + '</textarea>' +
        '<p class="note">誤って読み取った駅名・時刻を直すと、上の経路もすぐ直ります。</p></details>' +
        '<div class="btns"><button type="button" class="pill sm" data-ed="trip-clear">移動経路を外す</button></div>';
    }
    el.innerHTML = h;
  }
  App.onTripRead = function (o) {
    if (!ED || !$('ed-form')) return;
    ED.trip = tripClean(o); ED.tripVer = (ED.tripVer || 0) + 1;
    // 予定の場所が空なら、読み取った到着駅を入れる
    var pl = $('ed-place'); if (pl && !pl.value.trim() && ED.trip && ED.trip.to) pl.value = ED.trip.to;
    routeBox();
    var st = document.querySelector('#ed-route .pr-status');
    if (st) { st.className = 'pr-status ok'; st.textContent = '✓ 読み取った経路をこの予定の移動経路にしました。内容を確かめて「保存」してください。'; }
  };
  function tripFromText() {
    var ta = $('ed-trip-text'); if (!ta || !ED || !App.parseRouteText) return;
    ED.trip = tripClean(App.parseRouteText(ta.value)) || { text: ta.value.slice(0, 4000) };
    var vw = $('ed-trip-view'); if (vw && App.tripHtml) vw.innerHTML = App.tripHtml(ED.trip);
  }
  function saveRoute() { return true; }

  /* ---------- actions ---------- */
  function save() {
    var v = read();
    if (!validate(v)) { foot('main'); ED.okKey = null; return; }
    if (!saveRoute(v)) return;
    if (ED.isNew) {
      var ev = { d: v.d, t: v.t, p: v.p, fp: v.fp, url: v.url, mark: v.mark, trip: v.trip || null, cat: v.cat, st: v.st, fixed: v.fixed, allDay: v.allDay, notes: v.notes };
      if (!v.allDay) { ev.s = v.s; ev.e = v.open ? null : v.e; }
      if (v.days.length) App.addEvent(ev, { days: v.days.slice(), until: v.until || null });
      else App.addEvent(ev);
      done(v.days.length ? '繰り返しの予定を作成しました' : '予定を作成しました');
      return;
    }
    var patch = patchOf(v);
    if (!Object.keys(patch).length) { done('変更はありません'); return; }
    // 確認画面は挟まずに保存する。移動の警告が新しく出る場合だけ、保存後に件数を知らせる
    var newWarn = 0;
    if (moveKey(v) !== moveKey(ED.base)) {
      try { var pv = App.preview(ED.d, ED.id, patch); newWarn = pv.after.filter(function (w) { return pv.before.indexOf(w) < 0; }).length; } catch (err) { newWarn = 0; }
    }
    var msg = newWarn ? '保存しました（移動の警告 ' + newWarn + '件。今日・1日プランで確認できます）' : '保存しました';
    var ed = ED;
    if (ed.series) {
      App.askScope('どの回まで変更しますか？').then(function (scope) {
        if (!scope) { ED = ed; render(v); return; }
        App.updateEvent(ed.d, ed.id, patch, scope);
        done(msg);
      });
    } else {
      App.updateEvent(ed.d, ed.id, patch, 'one');
      done(msg);
    }
  }

  function del() {
    var ed = ED, v = read();
    if (ed.series) {
      App.askScope('どの回まで削除しますか？').then(function (scope) {
        if (!scope) { ED = ed; render(v); return; }
        App.deleteEvent(ed.d, ed.id, scope);
        done('削除しました');
      });
    } else {
      App.deleteEvent(ed.d, ed.id, 'one');
      done('削除しました');
    }
  }

  function done(msg) {
    ED = null;
    App.closeAll();
    App.toast(msg);
  }

  /* ---------- public ---------- */
  App.openEditor = function (d, id, opt) {
    d = d || App.TODAY;
    if (id == null) {
      ED = { d: d, id: null, isNew: true, series: false, orig: null, base: null, okKey: null, trip: null, tripVer: 0 };
      var v0 = defaults(d);
      // 時間帯をタップして作るときは、その時刻から1時間を初期値にする
      if (opt && validTime(opt.s)) { var sm = U().m(opt.s); v0.s = opt.s; v0.e = U().f(Math.min(sm + 60, 23 * 60 + 59)); }
      render(v0);
      var t = $('ed-title'); if (t) t.focus();
      return;
    }
    var ev = App.find(d, id);
    if (!ev) { App.toast('この予定が見つかりません。画面を開き直してください。'); return; }
    var base = fromEvent(ev, d);
    ED = { d: d, id: id, isNew: false, series: !!App.isSeries(d, id), orig: ev, base: base, okKey: null, trip: ev.trip || null, tripVer: 0 };
    render(base);
  };

  /* ---------- events (delegated) ---------- */
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-ed]'); if (!b) return;
    var a = b.dataset.ed;
    if (a === 'close') { ED = null; App.closeAll(); return; }
    if (!ED || !$('ed-form')) return;
    if (a === 'save') save();
    else if (a === 'del') foot('del');
    else if (a === 'del-yes') del();
    else if (a === 'back') { ED.okKey = null; foot('main'); }
    else if (a === 'trip-clear') { ED.trip = null; ED.tripVer++; routeBox(); }
  });
  // 保存ボタンを押した瞬間に入力欄のフォーカスが外れ、その変更で画面が描き直されてクリックが失われるのを防ぐ
  document.addEventListener('mousedown', function (ev) {
    if (ev.target.closest && ev.target.closest('#ed-foot [data-ed="save"]')) ev.preventDefault();
  });
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (!ED || !t || !t.id || t.id.indexOf('ed-') !== 0) return;
    if (t.dataset.ed === 'open') {
      var en = $('ed-end'); en.disabled = t.checked;
      if (t.checked) { en.dataset.prev = en.value; en.value = ''; setErr('time', '', ['ed-start', 'ed-end']); }
      else { var st = $('ed-start').value; en.value = en.dataset.prev || (validTime(st) ? U().f(Math.min(U().m(st) + 60, 23 * 60 + 59)) : ''); }
    }
    if (t.dataset.ed === 'allday') {
      $('ed-timerow').hidden = t.checked;
      if (t.checked) setErr('time', '', ['ed-start', 'ed-end']);
    }
    // 日時・場所を変えたら、確認し直す
    if (ED.okKey && ['ed-date', 'ed-allday', 'ed-start', 'ed-end', 'ed-place', 'ed-from'].indexOf(t.id) >= 0) { ED.okKey = null; foot('main'); }
    if (['ed-place', 'ed-from', 'ed-date', 'ed-start', 'ed-allday'].indexOf(t.id) >= 0) routeBox();
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!ED || !t || !t.id) return;
    if (t.id === 'ed-title' && t.value.trim()) setErr('title', '', ['ed-title']);
    if (t.id === 'ed-place' || t.id === 'ed-from') { clearTimeout(routeBox.h); routeBox.h = setTimeout(routeBox, 250); }
    if (t.id === 'ed-trip-text') { clearTimeout(tripFromText.h); tripFromText.h = setTimeout(tripFromText, 300); }
  });
})();
