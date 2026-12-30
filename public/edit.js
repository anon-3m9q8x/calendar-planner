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
      '.ed-foot{display:grid;gap:12px;border-top:1px solid var(--line);padding-top:14px;position:relative}',
      '.ed-delmsg{position:absolute;left:0;right:0;bottom:100%;margin-bottom:8px;padding:10px 12px;border:1px solid var(--bad);border-radius:8px;background:var(--surface);color:var(--bad);font-weight:600;overflow-wrap:anywhere;box-shadow:0 4px 16px rgba(0,0,0,.2)}',
      '.ed-delmsg:empty{display:none}',
      '#ed-del.on{background:var(--bad);border-color:var(--bad);color:var(--surface)}',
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
    return { d: d, t: '', s: U().f(s), e: U().f(e), p: '', fp: '', rfp: '', url: '', mark: '', cat: 'life', st: 'tentative', fixed: false, allDay: false, open: false, tbs: '', tbe: '', tas: '', tae: '', notes: '', days: [], until: '', ed: '' };
  }
  function fromEvent(ev, d) {
    var v = defaults(d);
    v.t = ev.t || ''; v.p = ev.p || ''; v.fp = ev.fp || ''; v.rfp = ev.rfp || ''; v.url = ev.url || ''; v.mark = ev.mark || ''; v.cat = ev.cat || 'life'; v.st = ev.st || 'tentative';
    v.fixed = !!ev.fixed; v.gp = !!ev.gp; v.allDay = !!ev.allDay; v.notes = ev.notes || '';
    // 移動の時間帯。以前の「分」だけの登録は、開始・終了の時刻から時間帯に直して表示する
    v.tbs = ev.tbs || ''; v.tbe = ev.tbe || ''; v.tas = ev.tas || ''; v.tae = ev.tae || '';
    if (!v.tbs && ev.tb > 0 && ev.s) { var bs = U().m(ev.s); v.tbs = U().f(Math.max(0, bs - ev.tb)); v.tbe = ev.s; }
    if (!v.tas && ev.ta > 0 && ev.s) { var ae = ev.e ? U().m(ev.e) : U().m(ev.s) + 60; v.tas = U().f(Math.min(1439, ae)); v.tae = U().f(Math.min(1439, ae + ev.ta)); }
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
      '<div class="phead"><h2 id="ed-h">' + (ED.dup ? '予定を複製' : isNew ? '予定を作成' : '予定を編集') + '</h2><span class="phb">' +
      (isNew ? '' : '<button type="button" class="pill sm" data-ed="dup">複製</button>') +
      '<button type="button" class="pill sm" data-ed="close">閉じる</button></span></div>' +
      '<div class="ed" id="ed-form">' +
        (ED.dup ? '<p class="sub" style="margin:0">元の予定はそのままで、同じ内容の予定をもう1つ作ります。日付や時刻を変えて保存してください。</p>' : '') +
        '<div class="ed-f"><label for="ed-title">タイトル</label>' +
          '<input type="text" id="ed-title" value="' + esc(v.t) + '" autocomplete="off" aria-describedby="ed-err-title">' +
          '<div class="bad ed-err" id="ed-err-title" role="alert"></div></div>' +
        '<div class="ed-f"><label for="ed-date">日付</label>' +
          '<input type="date" id="ed-date" value="' + esc(v.d) + '" aria-describedby="ed-err-date">' +
          '<div class="bad ed-err" id="ed-err-date" role="alert"></div></div>' +
        (isNew ? '<div class="ed-f"><label for="ed-edate">終了日（複数日に続く予定のとき。空欄なら1日だけ）</label>' +
          '<input type="date" id="ed-edate" value="' + esc(v.ed) + '" aria-describedby="ed-err-edate">' +
          '<div class="sub ed-trv-note">開始時刻は初日、終了時刻は最終日の時刻になります。間の日は終日の予定として登録します。</div>' +
          '<div class="bad ed-err" id="ed-err-edate" role="alert"></div></div>' : '') +
        '<label class="ed-chk"><input type="checkbox" id="ed-allday" data-ed="allday"' + (v.allDay ? ' checked' : '') + '>終日（時刻を決めない）</label>' +
        '<div class="ed-f" id="ed-timerow"' + (v.allDay ? ' hidden' : '') + '><div class="ed-2">' +
          '<div class="ed-f"><label for="ed-start">開始</label><input type="time" id="ed-start" value="' + esc(v.s) + '" aria-describedby="ed-err-time"></div>' +
          '<div class="ed-f"><label for="ed-end">終了</label><input type="time" id="ed-end" value="' + esc(v.open ? '' : v.e) + '" aria-describedby="ed-err-time"' + (v.open ? ' disabled' : '') + '></div>' +
          '</div><label class="ed-chk"><input type="checkbox" id="ed-open" data-ed="open"' + (v.open ? ' checked' : '') + '>終了時刻を決めない（「' + esc(v.s || '10:00') + '〜」のように開始だけ登録）</label>' +
          '<div class="bad ed-err" id="ed-err-time" role="alert"></div></div>' +
        '<div class="ed-f"><label for="ed-place">場所（予定の場所）</label>' +
          '<input type="text" id="ed-place" list="ed-places" value="' + esc(v.p) + '" autocomplete="off" placeholder="例：本社"></div>' +
        /* 移動：行き・帰りそれぞれの出発場所と時間帯（どれも任意） */
        '<fieldset class="ed-move"><legend>移動（任意）</legend>' +
          '<div class="ed-leg"><div class="ed-leg-h">行き</div>' +
            '<div class="ed-f"><label for="ed-from">出発場所</label>' +
              '<input type="text" id="ed-from" list="ed-places" value="' + esc(v.fp) + '" autocomplete="off" placeholder="空欄＝直前の予定の場所"></div>' +
            trvRow('b', '移動する時間帯', v.tbs, v.tbe, v.allDay) + '</div>' +
          '<div class="ed-leg"><div class="ed-leg-h">帰り</div>' +
            '<div class="ed-f"><label for="ed-rfrom">出発場所</label>' +
              '<input type="text" id="ed-rfrom" list="ed-places" value="' + esc(v.rfp) + '" autocomplete="off" placeholder="空欄＝予定の場所から"></div>' +
            trvRow('a', '移動する時間帯', v.tas, v.tae, v.allDay) + '</div>' +
          '<div class="sub ed-trv-note">時間帯は「10:00〜11:00」のように入れます。空欄なら登録なし。ほかの予定と重なると警告を出します。</div>' +
          '<div class="bad ed-err" id="ed-err-trv" role="alert"></div>' +
        '</fieldset>' +
        '<datalist id="ed-places">' + (App.PLACES || []).map(function (p) { return '<option value="' + esc(p) + '"></option>'; }).join('') + '</datalist>' +
        '<div class="ed-2">' +
          '<div class="ed-f"><label for="ed-cat">カテゴリ</label><select id="ed-cat">' + opts(App.CAT || {}, v.cat) + '</select></div>' +
          '<div class="ed-f"><label for="ed-st">状態</label><select id="ed-st">' + opts(stChoices(v.st), v.st) + '</select></div>' +
        '</div>' +
        '<div class="ed-f"><label for="ed-fixed">時間の扱い</label><select id="ed-fixed">' +
          '<option value="0"' + (v.fixed ? '' : ' selected') + '>可動（都合で動かしてよい）</option>' +
          '<option value="1"' + (v.fixed ? ' selected' : '') + '>固定（動かさない）</option></select></div>' +
        (v.gp ? '<div class="ed-f"><label for="ed-gp">一覧での表示</label><select id="ed-gp"><option value="1" selected>空き時間の予定（空き時間○分：予定○○）</option><option value="0">ふつうの予定</option></select></div>' : '') +
        '<div class="ed-f" role="radiogroup" aria-labelledby="ed-mk-cap"><div class="ed-cap" id="ed-mk-cap">印</div><div class="mkpick">' +
          [['', '', 'なし', '']].concat(Object.keys(App.MK || {}).concat(v.mark && App.MKA && App.MKA[v.mark] && !(App.MK || {})[v.mark] ? [v.mark] : []).map(function (k) { var m = App.MKA[k]; return [k, m[0], m[1], m[2]]; })).map(function (x) {
            var st = x[3] ? ' style="--mk:' + x[3] + '"' : '';
            return '<label class="mkb' + (x[0] ? ' mk-' + x[0] : '') + '"' + st + '><input type="radio" name="ed-mark" value="' + x[0] + '"' + (v.mark === x[0] ? ' checked' : '') + '>' +
              (x[0] ? '<i class="mk mk-' + x[0] + '"' + st + '>' + (App.mkIn ? App.mkIn(x[0]) : esc(x[1])) + '</i>' : '') + '<span>' + esc(x[2]) + '</span></label>';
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
    foot('main');
  }

  /* 下部のボタン。削除の確認（mode='del'）でも、ボタンの位置と大きさは変えない。確認の文は上に重ねて出す */
  var delAt = 0;
  function foot(mode) {
    var el = $('ed-foot'); if (!el) return;
    if (!$('ed-save')) {
      el.innerHTML = '<div class="btns"><button type="button" class="pill fill" id="ed-save" data-ed="save">保存</button>' +
        '<button type="button" class="pill" id="ed-cancel" data-ed="close">やめる</button><span class="ed-sp"></span>' +
        (ED.isNew ? '' : '<button type="button" class="pill bad" id="ed-del" data-ed="del">削除</button>') + '</div>' +
        '<div class="ed-delmsg" id="ed-delmsg" role="alert"></div>';
    }
    var on = mode === 'del', d = $('ed-del');
    $('ed-save').style.visibility = on ? 'hidden' : '';
    $('ed-cancel').dataset.ed = on ? 'back' : 'close';
    $('ed-delmsg').textContent = on ? '「' + ED.orig.t + '」を削除しますか？ もう一度「削除」を押すと削除します（元に戻せません）。' : '';
    if (d) { d.dataset.ed = on ? 'del-yes' : 'del'; d.classList.toggle('on', on); d.setAttribute('aria-label', on ? '削除を確定' : '削除'); }
    if (on) delAt = Date.now();
  }

  /* ---------- read / validate ---------- */
  function read() {
    var v = {
      t: $('ed-title').value.trim(), d: $('ed-date').value, allDay: $('ed-allday').checked,
      s: $('ed-start').value, e: $('ed-end').value, p: $('ed-place').value.trim(), fp: $('ed-from').value.trim(), rfp: $('ed-rfrom').value.trim(), url: normUrl($('ed-url').value), mark: (document.querySelector('input[name="ed-mark"]:checked') || {}).value || '',
      cat: $('ed-cat').value, st: $('ed-st').value, fixed: $('ed-fixed').value === '1', gp: $('ed-gp') ? $('ed-gp').value === '1' : false,
      open: !!($('ed-open') && $('ed-open').checked), notes: $('ed-notes').value, days: [], until: '',
      tbs: $('ed-tbs').value, tbe: $('ed-tbe').value, tas: $('ed-tas').value, tae: $('ed-tae').value
    };
    if (v.open) v.e = '';
    if (ED.isNew) {
      for (var i = 0; i < 7; i++) if ($('ed-wd-' + i).checked) v.days.push(i);
      v.until = $('ed-until').value;
      v.ed = $('ed-edate').value;
    }
    return v;
  }
  // 移動の時間帯の行：開始〜終了（時刻）と、消すボタン
  function trvRow(k, label, a, b, hide) {
    return '<div class="ed-f ed-trv-row"' + (hide ? ' hidden' : '') + '><div class="ed-cap" id="ed-t' + k + '-cap">' + label + '</div><div class="ed-trv-in" role="group" aria-labelledby="ed-t' + k + '-cap">' +
      '<input type="time" id="ed-t' + k + 's" value="' + esc(a) + '" aria-label="' + label + 'の開始" aria-describedby="ed-err-trv"><span aria-hidden="true">〜</span>' +
      '<input type="time" id="ed-t' + k + 'e" value="' + esc(b) + '" aria-label="' + label + 'の終了" aria-describedby="ed-err-trv">' +
      '<button type="button" class="pill sm" data-ed="trvclear" data-k="' + k + '" aria-label="' + label + 'を消す">消す</button></div></div>';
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
    var multi = ED.isNew && v.ed && validDate(v.d) && v.ed > v.d;
    if (ED.isNew) {
      e = '';
      if (v.ed && !validDate(v.ed)) e = '終了日が正しくありません。選び直すか、空欄にしてください。';
      else if (v.ed && validDate(v.d) && v.ed < v.d) e = '終了日が開始の日付より前です。' + U().jd(v.d) + ' 以降の日にしてください。';
      else if (multi && dayCount(v.d, v.ed) > 62) e = '複数日の予定は62日までです。終了日を近づけてください。';
      else if (multi && v.days.length) e = '複数日の予定と繰り返しは同時に使えません。どちらかにしてください。';
      mark('edate', e, ['ed-edate']);
    }
    e = '';
    if (!v.allDay) {
      if (v.open) { if (!validTime(v.s)) e = '開始時刻を入れてください。'; }
      else if (!validTime(v.s) || !validTime(v.e)) e = '開始と終了の時刻を両方入れてください。終了を決めないなら「終了時刻を決めない」に、時刻を決めないなら「終日」にチェックを入れてください。';
      else if (!multi && U().m(v.s) >= U().m(v.e)) e = '終了（' + v.e + '）が開始（' + v.s + '）より前か同じです。終了を開始より後の時刻にしてください。';
    }
    mark('time', e, ['ed-start', 'ed-end']);
    e = '';
    if (!v.allDay) [['tbs', 'tbe', '前の移動'], ['tas', 'tae', '後の移動']].forEach(function (x) {
      var a = v[x[0]], b = v[x[1]];
      if (e) return;
      if (!!a !== !!b) e = x[2] + 'は開始と終了を両方入れてください。不要なら「消す」で空にしてください。';
      else if (a && (!validTime(a) || !validTime(b))) e = x[2] + 'の時刻が正しくありません。';
      else if (a && U().m(a) >= U().m(b)) e = x[2] + 'の終了（' + b + '）を開始（' + a + '）より後にしてください。';
    });
    mark('trv', e, ['ed-tbs', 'ed-tbe', 'ed-tas', 'ed-tae']);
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
    ['t', 'd', 'p', 'fp', 'rfp', 'url', 'mark', 'cat', 'st', 'fixed', 'gp', 'allDay', 'notes'].forEach(function (k) { if (v[k] !== o[k]) p[k] = v[k]; });
    var tv = v.allDay ? { tbs: '', tbe: '', tas: '', tae: '' } : v;
    if (['tbs', 'tbe', 'tas', 'tae'].some(function (k) { return tv[k] !== o[k]; })) {
      p.tbs = tv.tbs; p.tbe = tv.tbe; p.tas = tv.tas; p.tae = tv.tae; p.tb = 0; p.ta = 0; // 以前の「分」の登録は時間帯に置き換える
    }
    if (!v.allDay && (o.allDay || v.s !== o.s || v.e !== o.e || v.open !== o.open)) { p.s = v.s; p.e = v.open ? null : v.e; }
    return p;
  }

  /* ---------- actions ---------- */
  function save() {
    var v = read();
    if (!validate(v)) { foot('main'); ED.okKey = null; return; }
    if (ED.isNew) {
      var made = ED.dup ? '複製' : '作成';
      var ev = { d: v.d, t: v.t, p: v.p, fp: v.fp, rfp: v.rfp, url: v.url, mark: v.mark, cat: v.cat, st: v.st, fixed: v.fixed, gp: !!v.gp, allDay: v.allDay, notes: v.notes, tbs: v.allDay ? '' : v.tbs, tbe: v.allDay ? '' : v.tbe, tas: v.allDay ? '' : v.tas, tae: v.allDay ? '' : v.tae };
      if (!v.allDay) { ev.s = v.s; ev.e = v.open ? null : v.e; }
      var cw = App.trvCheck ? App.trvCheck(ev, v.d, null) : [];
      if (v.ed && v.ed > v.d) { addMulti(ev, v); done('予定を' + made + 'しました（' + U().jd(v.d) + '〜' + U().jd(v.ed) + '）' + (cw.length ? '（▲ ' + cw[0] + '）' : '')); return; }
      if (v.days.length) App.addEvent(ev, { days: v.days.slice(), until: v.until || null });
      else App.addEvent(ev);
      done((v.days.length ? '繰り返しの予定を作成しました' : '予定を' + made + 'しました') + (cw.length ? '（▲ ' + cw[0] + '）' : ''));
      return;
    }
    var patch = patchOf(v);
    if (!Object.keys(patch).length) { done('変更はありません'); return; }
    // 確認画面は挟まずに保存する。移動時間がほかの予定と重なるなら、保存後に知らせる
    var after = Object.assign({}, ED.orig, patch);
    var cw = App.trvCheck ? App.trvCheck(after, v.d, ED.id) : [];
    var msg = cw.length ? '保存しました（▲ ' + cw[0] + '）' : '保存しました';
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

  /* 複数日の予定：日ごとの予定に分けて登録する（初日は開始時刻から、最終日は終了時刻まで、間は終日） */
  function pdate(d) { var p = d.split('-'); return new Date(+p[0], +p[1] - 1, +p[2]); }
  function ymd(x) { return x.getFullYear() + '-' + ('0' + (x.getMonth() + 1)).slice(-2) + '-' + ('0' + x.getDate()).slice(-2); }
  function dayCount(a, b) { return Math.round((pdate(b) - pdate(a)) / 864e5) + 1; }
  function addMulti(base, v) {
    var n = dayCount(v.d, v.ed), x = pdate(v.d);
    for (var i = 0; i < n; i++) {
      var first = i === 0, last = i === n - 1;
      var ev = Object.assign({}, base, { d: ymd(x), t: v.t + '（' + (i + 1) + '/' + n + '日目）' });
      delete ev.s; delete ev.e;
      if (!first) { ev.fp = ''; ev.tbs = ''; ev.tbe = ''; }
      if (!last) { ev.rfp = ''; ev.tas = ''; ev.tae = ''; }
      if (v.allDay) ev.allDay = true;
      else if (first) { ev.allDay = false; ev.s = v.s; ev.e = v.open ? null : '23:59'; ev.tas = ''; ev.tae = ''; }
      else if (last && !v.open) { ev.allDay = false; ev.s = '00:00'; ev.e = v.e; ev.tbs = ''; ev.tbe = ''; }
      else { ev.allDay = true; ev.tbs = ev.tbe = ev.tas = ev.tae = ''; }
      App.addEvent(ev);
      x.setDate(x.getDate() + 1);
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
    if (App.afterEdit) App.afterEdit();
  }

  /* ---------- public ---------- */
  App.openEditor = function (d, id, opt) {
    d = d || App.TODAY;
    if (id == null) {
      ED = { d: d, id: null, isNew: true, series: false, orig: null, base: null, okKey: null };
      var v0 = defaults(d);
      // 時間帯をタップして作るときは、その時刻から1時間を初期値にする
      if (opt && validTime(opt.s)) { var sm = U().m(opt.s); v0.s = opt.s; v0.e = U().f(Math.min(sm + 60, 23 * 60 + 59)); }
      if (opt && opt.gp) v0.gp = true; // 空き時間から開いたときは空き時間の予定として登録
      render(v0);
      var t = $('ed-title'); if (t) t.focus();
      return;
    }
    var ev = App.find(d, id);
    if (!ev) { App.toast('この予定が見つかりません。画面を開き直してください。'); return; }
    var base = fromEvent(ev, d);
    ED = { d: d, id: id, isNew: false, series: !!App.isSeries(d, id), orig: ev, base: base, okKey: null };
    render(base);
  };

  /* 複製：同じ内容を入れた新規作成の画面を開く。cur は編集中の入力内容（あればそれを写す）。
     繰り返しの予定はその1回分だけ、複数日の予定（「（i/n日目）」）は全日程をまとめて写す */
  App.dupEvent = function (d, id, cur) {
    var ev = App.find(d, id);
    if (!ev) { App.toast('この予定が見つかりません。画面を開き直してください。'); return; }
    var v = Object.assign(fromEvent(ev, d), cur || {}, { days: [], until: '', ed: '' });
    var r = /^([\s\S]*)（(\d+)\/(\d+)日目）$/.exec(v.t);
    if (r && +r[3] > 1) {
      var i = +r[2], n = +r[3], from = U().addD(d, 1 - i), to = U().addD(d, n - i);
      var part = function (day, k) { return App.evOn(day).find(function (e) { return e.t === r[1] + '（' + k + '/' + n + '日目）'; }); };
      var a = part(from, 1), z = part(to, n);
      if (a && z) {
        var f = fromEvent(a, from), l = fromEvent(z, to);
        v = Object.assign(f, { ed: to, rfp: l.rfp, tas: l.tas, tae: l.tae });
        if (cur) ['p', 'url', 'mark', 'cat', 'st', 'fixed', 'notes'].forEach(function (k) { v[k] = cur[k]; }); // 編集中の内容（全日程に共通の項目）
        if (!f.allDay) { v.open = l.allDay || l.open; v.e = v.open ? '' : l.e; }
      }
      v.t = r[1];
    }
    if (v.st !== 'confirmed') v.st = v.st === 'done' || v.st === 'active' ? 'confirmed' : 'tentative'; // 完了・中止などは写さない
    ED = { d: v.d, id: null, isNew: true, dup: true, dupD: v.d || d, series: false, orig: null, base: null, okKey: null };
    render(v);
    var sh = document.querySelector('#sheetHost .sheet'); if (sh) sh.scrollTop = 0;
  };

  /* ---------- events (delegated) ---------- */
  // 印「予定」を選んだら、状態を未確定に寄せる（確定のままだと意味が食い違うため）
  document.addEventListener('change', function (ev) {
    var t = ev.target; if (!t || t.name !== 'ed-mark' || t.value !== 'plan') return;
    var st = $('ed-st'); if (st && st.value === 'confirmed' && [].some.call(st.options, function (o) { return o.value === 'tentative'; })) st.value = 'tentative';
  });
  document.addEventListener('click', function (ev) {
    var b = ev.target.closest && ev.target.closest('[data-ed]'); if (!b) return;
    var a = b.dataset.ed;
    if (a === 'close') { ED = null; App.closeAll(); if (App.afterEdit) App.afterEdit(); return; }
    if (!ED || !$('ed-form')) return;
    if (a === 'save') save();
    else if (a === 'dup') App.dupEvent(ED.d, ED.id, read());
    else if (a === 'del') foot('del');
    else if (a === 'del-yes') { if (Date.now() - delAt > 400) del(); } // 同じ位置なので、勢いの二度押し（ダブルタップ）では消さない
    else if (a === 'trvclear') { ['s', 'e'].forEach(function (x) { var i = $('ed-t' + b.dataset.k + x); if (i) i.value = ''; }); setErr('trv', ''); }
    else if (a === 'back') { ED.okKey = null; foot('main'); }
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
      [].forEach.call(document.querySelectorAll('#ed-form .ed-trv-row'), function (r) { r.hidden = t.checked; }); // 終日は移動の時間帯なし
      if (t.checked) setErr('time', '', ['ed-start', 'ed-end']);
    }
    // 複数日の予定の複製：日付を変えたら、日数を保って終了日も動かす
    if (t.id === 'ed-date' && ED.dup && validDate(t.value)) {
      var ee = $('ed-edate'); if (ee && validDate(ee.value)) ee.value = U().addD(t.value, dayCount(ED.dupD, ee.value) - 1);
      ED.dupD = t.value;
    }
    // 日時・場所を変えたら、確認し直す
    if (ED.okKey && ['ed-date', 'ed-allday', 'ed-start', 'ed-end', 'ed-place', 'ed-from'].indexOf(t.id) >= 0) { ED.okKey = null; foot('main'); }
  });
  document.addEventListener('input', function (ev) {
    var t = ev.target; if (!ED || !t || !t.id) return;
    if (t.id === 'ed-title' && t.value.trim()) setErr('title', '', ['ed-title']);
  });
})();
