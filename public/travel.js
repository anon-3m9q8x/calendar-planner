/* travel: Google 経路検索（Phase 2）。結果はメモリにだけ保持し、保存しない（§7） */
(function () {
  const App = window.App; if (!App) return;
  const { m, f, esc } = App.util;
  const RES = {};       // key -> {st:'loading'|'ok'|'err', code, cands, fetchedAt, pick, q}
  let BUD = null, budSt = 'idle';
  const keyOf = (d, to) => d + '|' + to;
  const NA = '<span class="sub">未取得（Google の経路検索では提供されません）</span>';
  const yen = (x) => x.toLocaleString('ja-JP', { maximumFractionDigits: 1 });
  const hhmm = (n) => f(((n % 1440) + 1440) % 1440);
  const addMin = (d, t, n) => { const x = new Date(`${d}T${t}:00+09:00`).getTime() + n * 60e3; const s = new Date(x + 9 * 3600e3).toISOString(); return s.slice(0, 16); };
  const tm = (iso) => { try { return new Date(iso).toLocaleTimeString('ja-JP', { hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Tokyo' }); } catch { return ''; } };

  function deadlineOf(r, d, toId) {
    if (r && r.deadline != null) return r.deadline;
    const B = App.find(d, toId), S = App.S || {};
    return B ? m(B.s) - (S.arrPrep || 0) - (S.buffer || 0) : null;
  }
  function judge(r, c) {
    const dl = r && r.deadline, rd = r && r.ready;
    if (dl == null) return '<span class="sub">？ 未判定</span>';
    const as = Math.max(0, m(c.arr) - dl), ds = rd == null ? 0 : Math.max(0, rd - m(c.dep));
    return as || ds ? `<span class="bad">▲ ${as ? '到着' + as + '分超過' : '準備' + ds + '分不足'}</span>` : '<span class="ok">✓ 間に合う</span>';
  }
  const fareTxt = (fa) => fa ? (fa.currency === 'JPY' ? yen(fa.amount) + '円' : yen(fa.amount) + ' ' + esc(fa.currency)) : '<span class="sub">未取得</span>';

  function legs(c) {
    const L = c.legs, out = [];
    L.forEach((l, i) => {
      const pv = L[i - 1];
      if (pv && pv.arr && l.dep && m(l.dep) > m(pv.arr)) out.push(`<div class="lg wt"><span></span><span class="sub">${pv.k === 'ride' && l.k === 'ride' ? '乗換 ' : ''}待ち ${m(l.dep) - m(pv.arr)}分（${esc(l.from)}）</span></div>`);
      if (l.k === 'walk') out.push(`${pv && pv.k === 'ride' ? '' : `<div class="lg"><span class="lg-t">${l.dep}</span><span>${esc(l.from)} を出発</span></div>`}<div class="lg wk"><span></span><span class="sub">${esc(l.mode || '徒歩')} ${m(l.arr) - m(l.dep)}分${l.m ? '・' + l.m + 'm' : ''}　→ ${esc(l.to)}${i === L.length - 1 ? ' に ' + l.arr + ' 着' : ''}</span></div>`);
      else out.push(`<div class="lg"><span class="lg-t em">${l.dep}</span><span><span class="em">${esc(l.from)}</span><br><span class="sub">番線 </span>${NA}</span></div>
        <div class="lg rd2"><span></span><span><span class="em">${esc(l.line || '路線 未取得')}</span>${l.kind ? '（' + esc(l.kind) + '）' : ''}${l.dest ? ' ' + esc(l.dest) + ' 行' : ''}<br><span class="sub">${esc(l.mode)}・${m(l.arr) - m(l.dep)}分${l.stops != null ? '・' + l.stops + (l.mode === 'バス' ? '停留所' : '駅') : ''}</span><br><span class="sub">乗車位置 </span>${NA}</span></div>
        <div class="lg"><span class="lg-t em">${l.arr}</span><span><span class="em">${esc(l.to)}</span>${l.mode === 'バス' ? ' 下車' : ''}<br><span class="sub">番線・出口 </span>${NA}</span></div>`);
    });
    return `<div class="lgs">${out.join('')}</div>`;
  }

  function yahoo(r, d, toId) {
    const dl = deadlineOf(r, d, toId), txt = `出発地: ${r.A.p}\n到着地: ${r.B.p}\n到着期限: ${d} ${dl != null ? hhmm(dl) : '未計算'}`;
    return `<div class="btns" style="margin-top:8px"><a class="pill sm" href="https://transit.yahoo.co.jp/" target="_blank" rel="noopener">Yahoo!乗換案内を開く ↗</a><button class="pill sm" data-travel="copy" data-t="${esc(txt)}">出発地・到着地・到着期限をコピー</button></div><div data-travel-copybox></div>`;
  }

  App.ext.travel = (r, d, toId) => {
    if (!r || !r.A || !r.B) return '';
    const k = keyOf(d, toId), s = RES[k];
    let body = '';
    if (!navigator.onLine) body = '<p class="warn">？ 経路未確認（オフラインのため検索できません）</p>';
    else if (!s) body = '';
    else if (s.st === 'loading') body = '<p class="sub">検索中…</p>';
    else if (s.st === 'err') body = s.code === 'not_configured' ? '<p class="warn">？ Google の API キーが未設定のため経路検索は使えません。Yahoo!乗換案内で確認してください</p>'
      : s.code === 'budget_exceeded' ? '<p class="warn">■ 今月の検索予算に達したため停止中です。Yahoo!乗換案内で確認してください</p>'
      : s.code === 'offline' ? '<p class="warn">？ 経路未確認（オフライン）</p>'
      : `<p class="bad">▲ 経路検索に失敗しました（${esc(s.msg || s.code || '')}）。Yahoo!乗換案内で確認してください</p>`;
    else if (!s.cands.length) body = '<p class="sub">候補が見つかりませんでした。</p>';
    else {
      body = `<p class="sub" style="margin:8px 0 4px">出典: Google（${tm(s.fetchedAt)} 取得・保存しません）・運行状況未確認</p><div class="rows">` + s.cands.map((c, i) =>
        `<button class="row ${s.pick === i ? 'sel' : ''}" data-travel="pick" data-k="${esc(k)}" data-i="${i}" aria-pressed="${s.pick === i}" style="grid-template-columns:minmax(0,1fr) auto"><span><span class="em">${c.dep} → ${c.arr}</span>　${esc(c.mode)} ${c.min}分<br><span class="sub">乗換${c.tr}回・徒歩${c.walk}m・${c.distance ? (c.distance / 1000).toFixed(1) + 'km' : ''}・運賃 </span>${fareTxt(c.fare)}</span><span class="r">${judge(r, c)}</span></button>`).join('') + '</div>';
      const c = s.cands[s.pick];
      if (c) body += `<div class="btns" style="justify-content:space-between;margin:12px 0 6px"><span class="lbl">${c.dep} 発 → ${c.arr} 着の詳細</span><span class="btns"><button class="pill sm" data-travel="prev" data-k="${esc(k)}" data-d="${d}" data-to="${esc(toId)}">← 1本前</button><button class="pill sm" data-travel="next" data-k="${esc(k)}" data-d="${d}" data-to="${esc(toId)}">1本後 →</button></span></div>${legs(c)}`;
    }
    return `<section style="margin-top:12px"><p class="lbl" style="margin:0 0 6px">Google の経路検索</p><div class="btns"><button class="pill sm fill" data-travel="search" data-d="${d}" data-to="${esc(toId)}" ${navigator.onLine ? '' : 'disabled'}>Google で経路を検索</button></div>${body}${yahoo(r, d, toId)}</section>`;
  };

  async function search(d, toId, q) {
    const r = App.calc(d, toId), k = keyOf(d, toId);
    if (!r) return;
    if (!navigator.onLine) { RES[k] = { st: 'err', code: 'offline' }; App.render(); return; }
    if (!q) { const dl = deadlineOf(r, d, toId); if (dl == null) return App.toast('到着期限を計算できません'); q = { arriveBy: `${d}T${hhmm(dl)}` }; }
    RES[k] = { st: 'loading' }; App.render();
    try {
      const res = await window.Api.post('/travel/search', Object.assign({ from: r.A.p, to: r.B.p, modes: ['TRANSIT', 'WALK'] }, q));
      RES[k] = { st: 'ok', cands: res.candidates || [], fetchedAt: res.fetchedAt, pick: (res.candidates || []).length ? 0 : -1 };
    } catch (e) { RES[k] = { st: 'err', code: e && e.code, msg: e && e.message }; }
    App.render();
  }

  document.addEventListener('click', (ev) => {
    const b = ev.target.closest('[data-travel]'); if (!b) return;
    const a = b.dataset.travel, ds = b.dataset;
    if (a === 'search') search(ds.d, ds.to);
    else if (a === 'pick') { const s = RES[ds.k]; if (s) { s.pick = +ds.i; App.render(); } }
    else if (a === 'prev' || a === 'next') {
      const s = RES[ds.k], c = s && s.cands[s.pick]; if (!c) return;
      search(ds.d, ds.to, a === 'next' ? { departAt: addMin(ds.d, c.dep, 1) } : { arriveBy: addMin(ds.d, c.arr, -1) });
    } else if (a === 'copy') {
      const t = ds.t, box = b.parentElement.nextElementSibling;
      const fallback = () => { if (box) box.innerHTML = `<p class="sub" style="margin:6px 0 2px">コピーできませんでした。下のテキストを選択してコピーしてください。</p><textarea readonly rows="3" style="width:100%;font:inherit;font-size:14px">${esc(t)}</textarea>`; };
      (navigator.clipboard ? navigator.clipboard.writeText(t) : Promise.reject()).then(() => App.toast('コピーしました'), fallback);
    } else if (a === 'budget-save') {
      const inp = document.getElementById('travel-budget'), v = Number(inp && inp.value);
      window.Api.put('/budget', { monthlyYen: v }).then((r) => { BUD = r; App.toast('月額上限を保存しました'); App.render(); }, (e) => App.toast((e && e.message) || '保存できませんでした'));
    }
  });

  function loadBudget() {
    if (budSt !== 'idle') return; budSt = 'loading';
    window.Api.get('/budget').then((r) => { BUD = r; budSt = 'ok'; App.render(); }, () => { budSt = 'err'; App.render(); });
  }
  const level = (p) => p >= 100 ? '<span class="bad">■ 100% 到達：新しい検索を停止中（手動リンクに切替）</span>'
    : p >= 80 ? '<span class="warn">▲ 80% 超：残りわずか</span>'
    : p >= 50 ? '<span class="warn">△ 50% 超</span>' : '<span class="ok">○ 余裕あり</span>';

  App.ext.prefs = App.ext.prefs || [];
  App.ext.prefs.push(() => {
    loadBudget();
    const h = App.head ? App.head('経路検索と予算', 'Google 経路・場所検索') : '<p class="lbl">経路検索と予算</p>';
    if (!BUD) return `<section>${h}<p class="sub">${budSt === 'err' ? '予算情報を取得できませんでした' : '読み込み中…'}</p></section>`;
    const sku = Object.entries(BUD.bySku || {}).map(([k, v]) => `${k === 'routes' ? '経路' : k === 'places' ? '場所' : esc(k)} ${v.count}回・約${yen(v.estYen)}円`).join(' / ') || 'まだ使っていません';
    return `<section>${h}<dl class="kv">
      <dt>API キー</dt><dd>${BUD.configured ? '<span class="ok">✓ 設定済み</span>' : '<span class="warn">？ 未設定（経路検索は使えません。Yahoo!乗換案内を使ってください）</span>'}</dd>
      <dt>今月の使用見積</dt><dd>約${yen(BUD.usedYen)}円 / ${yen(BUD.monthlyYen)}円（${BUD.pct}%）<br>${level(BUD.pct)}<br><span class="sub">${sku}。アプリ内の見積で、実際の請求とは異なります。</span></dd>
      <dt>月額上限（円）</dt><dd><span class="btns"><input id="travel-budget" type="number" min="0" step="100" inputmode="numeric" value="${BUD.monthlyYen}" style="width:120px;min-height:44px;font:inherit;font-size:14px"><button class="pill sm" data-travel="budget-save">保存</button></span></dd>
    </dl></section>`;
  });
})();
