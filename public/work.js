/* 勤務時間。予定（終日を含む）とは別の枠で表示する。データは S.work = {months:{'YYYY-MM':{s,e,hol,co}}, days:{'YYYY-MM-DD':{off}|{on}|{s,e,co}}}。co は企業名。
   日ごとの指定 days が月の基本 months より優先。window.Work を index.html の各画面が呼ぶ */
(function () {
  'use strict';
  const all = () => S.work || (S.work = { months: {}, days: {} });
  const ymOf = d => d.slice(0, 7), ymL = k => `${+k.slice(0, 4)}年${+k.slice(5)}月`;
  const ymAdd = (k, n) => ds(new Date(+k.slice(0, 4), +k.slice(5) - 1 + n, 1)).slice(0, 7);
  const daysOf = k => Array.from({ length: new Date(+k.slice(0, 4), +k.slice(5), 0).getDate() }, (_, i) => `${k}-${String(i + 1).padStart(2, '0')}`);
  const rest = d => !!dayCls(d); /* 土日祝 */

  /* 月の基本だけで決まる勤務（個別指定は見ない） */
  function base(d) { const x = all().months[ymOf(d)]; return x && !(x.hol && rest(d)) ? { s: x.s, e: x.e, co: x.co || '' } : null; }
  /* その日の勤務。{s,e,co,ex} / {off:true}（個別に休み） / null（勤務なし） */
  function on(d) {
    const x = all().days[d], mo = all().months[ymOf(d)];
    if (!x) return base(d);
    if (x.off) return { off: true };
    if (x.s) return { s: x.s, e: x.e, co: x.co != null ? x.co : mo && mo.co || '', ex: true };
    return mo ? { s: mo.s, e: mo.e, co: mo.co || '', ex: true } : null;
  }
  const works = d => { const w = on(d); return w && w.s ? w : null; };
  const endL = w => (w.e < w.s ? '翌' : '') + w.e;
  const label = w => `${w.s}–${endL(w)}`;
  const sh = t => t.replace(/^0/, '').replace(/:00$/, '');
  const short = w => `${sh(w.s)}–${sh(w.e)}`;
  const full = w => `勤務 ${label(w)}${w.co ? ' ' + esc(w.co) : ''}`;
  /* 狭い所では「株式会社」などを省いて、名前そのものが見えるようにする */
  const coS = w => esc(w.co.replace(/株式会社|有限会社|合同会社|[（(][株有同][)）]|[㈱㈲]/g, '').trim() || w.co);
  const count = k => daysOf(k).filter(works).length;
  const tag = d => { const w = on(d); return !w ? '' : w.off ? '個別に休み' : rest(d) ? '休日出勤' : w.ex ? '個別に変更' : ''; };

  /* 変更：先に画面へ反映してから送る */
  function save(p) {
    const w = all(), ms = p.months || {}, dy = p.days || {};
    Object.keys(ms).forEach(k => { if (ms[k]) w.months[k] = ms[k]; else { delete w.months[k]; Object.keys(w.days).forEach(d => { if (ymOf(d) === k) delete w.days[d]; }); } });
    Object.keys(dy).forEach(d => { if (dy[d]) w.days[d] = dy[d]; else delete w.days[d]; });
    render(); send(() => Api.put('/work', p));
  }

  /* ---------- 各画面の表示 ---------- */
  /* 今日・一覧・日付の一覧に出す枠。always なら勤務がない日も「登録」ボタンのために出す */
  function box(d, always, list) {
    const w = on(d); if (!w && !always) return '';
    const t = tag(d);
    return `<div class="wk-box ${w && w.s ? '' : 'wk-none'}" role="group" aria-label="勤務時間"><span class="wk-h">勤務</span><span class="wk-t">${w && w.s ? label(w) : w ? '休み' : 'なし'}${t ? `<small>${t}</small>` : ''}${w && w.co ? `<span class="wk-co">${esc(w.co)}</span>` : ''}</span><button class="pill sm" data-wk="day" data-d="${d}" ${list ? `data-list="${d}"` : ''} aria-label="${jd(d)}の勤務を${w ? '変更' : '登録'}">${w ? '変更' : '登録'}</button></div>`;
  }
  /* 月表示のマス。勤務のある月は、休みの日も同じ高さを空けて予定の棒線の位置をそろえる。
     企業名のある月は2行（時間／企業名） */
  let memo = null;
  function cell(d) {
    const k = ymOf(d);
    if (!memo || memo.k !== k) { const ws = daysOf(k).map(on).filter(Boolean); memo = { k, any: ws.length > 0, two: ws.some(w => w.co) }; setTimeout(() => { memo = null; }, 0); }
    if (!memo.any) return '';
    const w = on(d), two = memo.two ? ' wk-two' : '';
    return !w ? `<div class="wk-c${two}" aria-hidden="true"></div>` : w.off ? `<div class="wk-c wk-off${two}">休み</div>`
      : `<div class="wk-c wk-on${two}" title="${full(w)}" aria-label="${full(w)}"><span class="wk-l">勤務 ${label(w)}</span><span class="wk-s">${short(w)}</span>${w.co ? `<span class="wk-cn">${coS(w)}</span>` : ''}</div>`;
  }
  /* 日・週表示：「終日」とは別の行 */
  function gridRow(days) {
    if (!days.some(on)) return '';
    return `<div class="tg-all tg-wk"><div>勤務</div>${days.map(d => { const w = on(d); return `<div>${w ? `<button data-wk="day" data-d="${d}" class="${w.off ? 'wk-off' : ''}" title="${w.off ? '' : full(w)}" aria-label="${jd(d)} ${w.off ? '勤務 休み' : full(w)}">${w.off ? '休み' : days.length > 1 ? short(w) + (w.co ? `<span class="wk-wco">${coS(w)}</span>` : '') : label(w) + (tag(d) ? '　' + tag(d) : '') + (w.co ? `<span class="wk-wco">${esc(w.co)}</span>` : '')}</button>` : ''}</div>`; }).join('')}</div>`;
  }
  /* 時間軸の背景に敷く帯（押せない）。日をまたぐ勤務は翌日の朝にも続きを出す */
  function band(d, H) {
    const seg = [], w = works(d), p = works(addD(d, -1));
    if (p && p.e < p.s) seg.push([0, m(p.e)]);
    if (w) seg.push([m(w.s), w.e < w.s ? 1440 : m(w.e)]);
    return seg.map(x => `<div class="wk-band" aria-hidden="true" style="top:${x[0] * H}px;height:${(x[1] - x[0]) * H}px"></div>`).join('');
  }
  function prefs() {
    const ks = Object.keys(all().months).sort(), now = ymOf(TODAY), cur = ks.filter(k => k >= now), old = ks.filter(k => k < now).reverse();
    const row = k => { const x = all().months[k]; return `<button class="row" data-wk="month" data-m="${k}" style="grid-template-columns:92px minmax(0,1fr) auto"><span>${ymL(k)}</span><span>${label(x)}${x.co ? `<span class="wk-co">${esc(x.co)}</span>` : ''}<span class="sub">　${x.hol ? '土日祝は休み' : '土日祝も勤務'}・${count(k)}日</span></span><span class="r sub">編集</span></button>`; };
    return `<section id="work">${head('勤務時間', ks.length ? ks.length + 'か月' : '')}<div class="rows">${cur.map(row).join('') || '<div class="row dim" style="grid-template-columns:1fr"><span>今月以降の勤務時間はまだ登録されていません。</span></div>'}</div>
      ${old.length ? `<details class="wk-old"><summary>過去の月（${old.length}か月）</summary><div class="rows">${old.map(row).join('')}</div></details>` : ''}
      <div class="btns" style="margin-top:10px"><button class="pill sm fill" data-wk="reg">＋ 月単位で登録</button><button class="pill sm" data-wk="month" data-m="${now}">日ごとに変更</button></div></section>`;
  }

  /* ---------- 入力 ---------- */
  const closeBtn = '<button type="button" class="pill sm" data-wk="close">閉じる</button>';
  const times = v => `<div class="ed-2"><div class="ed-f"><label for="wk-s">開始</label><input type="time" id="wk-s" name="s" value="${v.s}" required></div><div class="ed-f"><label for="wk-e">終了</label><input type="time" id="wk-e" name="e" value="${v.e}" required></div></div>`;
  /* 企業名。これまでに入れた名前を候補に出す */
  const coField = v => { const w = all(), ns = [...new Set(Object.values(w.months).concat(Object.values(w.days)).map(x => x.co).filter(Boolean))];
    return `<div class="ed-f"><label for="wk-co">企業名（空欄可）</label><input type="text" id="wk-co" name="co" maxlength="50" value="${esc(v.co || '')}" list="wk-cos" placeholder="例：株式会社〇〇" autocomplete="off"><datalist id="wk-cos">${ns.map(n => `<option value="${esc(n)}"></option>`).join('')}</datalist></div>`; };
  const lastTime = k => { const M = all().months, ks = Object.keys(M).sort(), x = M[k] || M[ks.filter(y => y <= k).pop()] || M[ks[0]]; return x || { s: '09:00', e: '18:00', hol: true }; };

  function regSheet(k) {
    const now = ymOf(TODAY), from = k || now, v = lastTime(from);
    const ks = [...new Set(Array.from({ length: 37 }, (_, i) => ymAdd(now, i - 12)).concat(from))].sort();
    const sel1 = (id, n, l) => `<div class="ed-f"><label for="${id}">${l}</label><select id="${id}" name="${n}">${ks.map(x => `<option value="${x}" ${x === from ? 'selected' : ''}>${ymL(x)}</option>`).join('')}</select></div>`;
    sheet(`<div class="phead"><h2>勤務時間を月単位で登録</h2>${closeBtn}</div>
    <form class="ed" data-wkform="reg">
      <div class="ed-2">${sel1('wk-from', 'from', '最初の月')}${sel1('wk-to', 'to', '最後の月')}</div>
      ${coField(v)}
      ${times(v)}
      <label class="ed-chk"><input type="checkbox" name="hol" ${v.hol ? 'checked' : ''}>土日祝をまとめて休みにする</label>
      <div class="bad ed-err" id="wk-err" role="alert"></div>
      <div class="btns" style="margin-top:8px"><button class="pill fill">登録</button><button type="button" class="pill" data-wk="close">やめる</button></div>
      <p class="note">登録したあと、休日出勤や平日の休みを日ごとに変えられます。登録済みの月は企業名と時間を上書きし、日ごとの変更は残します。</p>
    </form>`);
  }
  function monthSheet(k) {
    const x = all().months[k], ds0 = daysOf(k), sc = document.querySelector('#sheetHost .sheet'), keep = sc ? sc.scrollTop : 0;
    sheet(`<div class="phead"><h2>勤務日を日ごとに変更</h2>${closeBtn}</div>
    <div class="wk-nav"><button class="pill sm" data-wk="month" data-m="${ymAdd(k, -1)}" aria-label="前の月">←</button><b>${ymL(k)}</b><button class="pill sm" data-wk="month" data-m="${ymAdd(k, 1)}" aria-label="次の月">→</button></div>
    ${x ? `<p class="wk-sum">${x.co ? `<b>${esc(x.co)}</b>・` : ''}${label(x)}・${x.hol ? '土日祝は休み' : '土日祝も勤務'}・<b>勤務 ${count(k)}日</b></p>
    <p class="sub" style="margin:0 0 8px">日付を押すと、勤務と休みが切り替わります。</p>
    <div class="wk-cal">${WD.map((w, i) => `<div class="wk-wd ${i === 0 ? 'hol' : i === 6 ? 'sat' : ''}">${w}</div>`).join('')}${'<div></div>'.repeat(pd(ds0[0]).getDay())}${ds0.map(d => { const w = works(d), ex = all().days[d];
      return `<button type="button" class="wk-d ${w ? 'on' : ''} ${ex ? 'ex' : ''} ${dayCls(d)}" data-wk="toggle" data-d="${d}" aria-pressed="${!!w}" aria-label="${jd(d)}${holiday(d) ? ' ' + holiday(d) : ''} ${w ? '勤務' : '休み'}"><b>${+d.slice(8)}</b><small>${w ? (x.s === w.s && x.e === w.e ? '勤務' : short(w)) : '休み'}</small></button>`; }).join('')}</div>
    <p class="note">枠が太い日は、日ごとに変更した日です。その日だけ企業名や時間を変えるときは、カレンダーの日付を押して「勤務」の「変更」から。</p>
    <div class="btns"><button class="pill" data-wk="reg" data-m="${k}">企業名・時間・土日祝を変える</button><button class="pill" data-wk="del" data-m="${k}">この月を削除</button></div>`
      : `<p class="sub">この月の勤務時間はまだ登録されていません。</p><div class="btns"><button class="pill fill" data-wk="reg" data-m="${k}">${ymL(k)}を登録</button></div>`}`);
    const nx = document.querySelector('#sheetHost .sheet'); if (nx) nx.scrollTop = keep;
  }
  function daySheet(d) {
    const w = on(d), v = w && w.s ? w : lastTime(ymOf(d)), work = !w || !!w.s;
    const r = (k, l, c) => `<label class="mkb"><input type="radio" name="k" value="${k}" ${c ? 'checked' : ''}><span>${l}</span></label>`;
    sheet(`<div class="phead"><h2>${jd(d)}の勤務</h2>${closeBtn}</div>
    <form class="ed" data-wkform="day" data-d="${d}">
      ${holiday(d) ? `<p class="sub" style="margin:0">${esc(holiday(d))}</p>` : ''}
      <div class="ed-f" role="radiogroup" aria-label="勤務か休みか"><div class="mkpick">${r('work', '勤務', work)}${r('off', '休み', !work)}</div></div>
      <div id="wk-times" ${work ? '' : 'hidden'}>${coField(v)}${times(v)}</div>
      <div class="bad ed-err" id="wk-err" role="alert"></div>
      <div class="btns" style="margin-top:8px"><button class="pill fill">保存</button>${all().days[d] ? `<button type="button" class="pill" data-wk="reset" data-d="${d}">${all().months[ymOf(d)] ? '月の設定に戻す' : '削除'}</button>` : ''}<button type="button" class="pill" data-wk="close">やめる</button></div>
      <p class="note">この日だけに反映します。</p>
    </form>`);
  }
  const done = t => { closeAll(); toast(t); App.afterEdit(); };

  document.addEventListener('click', ev => {
    const b = ev.target.closest('[data-wk]'); if (!b) return;
    const a = b.dataset.wk, d = b.dataset.d, k = b.dataset.m;
    if (a === 'close') { closeAll(); App.afterEdit(); }
    else if (a === 'reg') regSheet(k);
    else if (a === 'month') monthSheet(k);
    else if (a === 'day') { LISTRET = b.dataset.list || null; daySheet(d); }
    else if (a === 'toggle') {
      const want = !works(d); /* 月の基本と同じになるなら個別指定を消す */
      save({ days: { [d]: want === !!base(d) ? null : want ? { on: true } : { off: true } } }); monthSheet(ymOf(d));
      const n = document.querySelector(`.wk-d[data-d="${d}"]`); if (n) n.focus({ preventScroll: true });
    }
    else if (a === 'reset') { save({ days: { [d]: null } }); done('元に戻しました'); }
    else if (a === 'del') { if (confirm(`${ymL(k)}の勤務時間を削除しますか？\n日ごとの変更も消えます。`)) { save({ months: { [k]: null } }); done('削除しました'); } }
  });
  document.addEventListener('change', ev => {
    const fm = ev.target.closest('[data-wkform]'); if (!fm) return;
    if (ev.target.name === 'k') $('wk-times').hidden = ev.target.value === 'off';
    if (ev.target.name === 'from' && fm.elements.to.value < ev.target.value) fm.elements.to.value = ev.target.value;
  });
  document.addEventListener('submit', ev => {
    const fm = ev.target.closest('[data-wkform]'); if (!fm) return; ev.preventDefault();
    const v = Object.fromEntries(new FormData(fm)), err = t => { $('wk-err').textContent = '▲ ' + t; };
    const off = v.k === 'off';
    if (!off && (!v.s || !v.e)) return err('開始と終了の時刻を入れてください。');
    if (!off && v.s === v.e) return err('開始と終了を別の時刻にしてください。');
    if (fm.dataset.wkform === 'reg') {
      if (v.to < v.from) return err('最後の月は、最初の月以降にしてください。');
      const months = {}; for (let k = v.from; k <= v.to; k = ymAdd(k, 1)) months[k] = { s: v.s, e: v.e, hol: !!v.hol, co: v.co.trim() };
      const n = Object.keys(months).length; if (n > 36) return err('一度に登録できるのは36か月までです。');
      save({ months }); toast(`${n}か月分の勤務時間を登録しました`); monthSheet(v.from); return;
    }
    const d = fm.dataset.d, bs = base(d), mo = all().months[ymOf(d)], same = mo && mo.s === v.s && mo.e === v.e && (mo.co || '') === v.co.trim();
    save({ days: { [d]: off ? (mo && !bs ? null : { off: true }) : same ? (bs ? null : { on: true }) : { s: v.s, e: v.e, co: v.co.trim() } } });
    done('勤務を保存しました');
  });

  window.Work = { on, box, cell, gridRow, band, prefs };
})();
