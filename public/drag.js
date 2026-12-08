/* drag.js — 時間グリッドの予定をドラッグで移動／下端でリサイズ。保存前に確認シートを出す。 */
(function () {
  'use strict';
  if (window.__dgLoaded) return;
  window.__dgLoaded = true;

  var SNAP = 15, MIN_LEN = 15, DAY = 1440, THRESH = 6, HOLD = 350, EDGE = 8, AUTO = 36;
  var SEL = '.b[data-ev="1"]';

  var css = [
    '.b[data-ev="1"]{-webkit-touch-callout:none;-webkit-user-select:none;user-select:none}',
    '.b[data-dg="rs"]{cursor:ns-resize}',
    '.b[data-dg="src"]{opacity:.35;touch-action:none}',
    '.dg-ghost{position:absolute;left:2px;right:2px;z-index:6;box-sizing:border-box;pointer-events:none;',
    'border:2px dashed var(--accent);background:var(--surface);color:var(--fg);opacity:.9;overflow:visible}',
    '.dg-ghost span{position:absolute;left:0;top:0;font-size:12px;line-height:1.3;padding:1px 4px;white-space:nowrap;',
    'background:var(--accent);color:var(--bg)}',
    'html[data-dg="move"],html[data-dg="move"] *{cursor:grabbing !important;user-select:none;-webkit-user-select:none}',
    'html[data-dg="resize"],html[data-dg="resize"] *{cursor:ns-resize !important;user-select:none;-webkit-user-select:none}',
    '.dg-conf{font-size:14px;color:var(--fg)}',
    '.dg-conf .dg-t{font-size:14px;font-weight:700;margin:0 0 8px}',
    '.dg-conf .dg-row{display:flex;gap:8px;align-items:baseline;margin:4px 0;font-size:14px}',
    '.dg-conf .dg-row .lbl{flex:0 0 5em;font-size:12px;color:var(--sub)}',
    '.dg-conf .dg-new{font-weight:700}',
    '.dg-conf ul{list-style:none;margin:8px 0;padding:8px 0;border-top:1px solid var(--line);border-bottom:1px solid var(--line)}',
    '.dg-conf li{font-size:12px;margin:2px 0}',
    '.dg-conf .dg-fx{font-size:12px;color:var(--warn);margin:6px 0}',
    '.dg-conf .btns{margin-top:12px}'
  ].join('');
  var st = document.createElement('style');
  st.setAttribute('data-dg', 'style');
  st.textContent = css;
  (document.head || document.documentElement).appendChild(st);

  var A = function () { return window.App; };
  function toM(s) { var u = A() && A().util; if (u && u.m) return u.m(s); var p = String(s).split(':'); return (+p[0]) * 60 + (+p[1] || 0); }
  function toF(n) { var u = A() && A().util; if (u && u.f) return u.f(n); return ('0' + Math.floor(n / 60)).slice(-2) + ':' + ('0' + (n % 60)).slice(-2); }
  function esc(s) { var u = A() && A().util; if (u && u.esc) return u.esc(s); return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function jd(d) { var u = A() && A().util; return (u && u.jd) ? u.jd(d) : d; }
  function snap(n) { return Math.round(n / SNAP) * SNAP; }
  function clamp(n, a, b) { return Math.max(a, Math.min(b, n)); }

  var P = null;        // 進行中のポインタ操作
  var pending = null;  // 確認待ちの変更
  var suppress = 0;    // ドラッグ直後の click を抑止する期限(ms)
  var hoverEl = null;

  function scroller() { return document.getElementById('tgs'); }
  function colAt(x) {
    var sc = scroller(); if (!sc) return null;
    var cols = sc.querySelectorAll('.col[data-d]'), best = null, bd = Infinity;
    for (var i = 0; i < cols.length; i++) {
      var r = cols[i].getBoundingClientRect();
      if (x >= r.left && x < r.right) return cols[i];
      var d = Math.min(Math.abs(x - r.left), Math.abs(x - r.right));
      if (d < bd) { bd = d; best = cols[i]; }
    }
    return best;
  }
  function colOf(d) {
    var sc = scroller(); if (!sc) return null;
    var cols = sc.querySelectorAll('.col[data-d]');
    for (var i = 0; i < cols.length; i++) if (cols[i].getAttribute('data-d') === d) return cols[i];
    return null;
  }
  function minAt(col, y) {
    var r = col.getBoundingClientRect();
    var h = r.height || 960;
    return (y - r.top) * DAY / h;
  }

  function onDown(e) {
    if (P) return;
    if (e.pointerType === 'mouse' && e.button !== 0) return;
    if (e.isPrimary === false) return;
    var t = e.target && e.target.closest ? e.target.closest(SEL) : null;
    if (!t || !A()) return;
    var col = t.closest('.col[data-d]');
    if (!col || !scroller() || !scroller().contains(col)) return;
    var d = t.getAttribute('data-d') || col.getAttribute('data-d'), id = t.getAttribute('data-id');
    var ev = A().find(d, id);
    if (!ev || ev.allDay) return;
    var s = toM(ev.s), en = toM(ev.e);
    var r = t.getBoundingClientRect();
    if (!(en > s)) { en = Math.min(DAY, s + Math.max(MIN_LEN, snap(r.height * DAY / (col.getBoundingClientRect().height || 960)))); }
    var open = !ev.e; // 終了時刻なしの予定は移動だけ（伸縮しない）
    var mode = (!open && r.bottom - e.clientY <= EDGE && r.height > EDGE * 2) ? 'resize' : 'move';
    var pm = minAt(col, e.clientY);
    P = {
      pid: e.pointerId, type: e.pointerType, el: t, d: d, id: id, ev: ev, s: s, e: en, mode: mode, open: open,
      x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY,
      off: mode === 'move' ? pm - s : pm - en,
      active: false, timer: 0, raf: 0, ghost: null, nd: d, ns: s, ne: en
    };
    if (e.pointerType === 'touch') {
      P.timer = setTimeout(function () { if (P && !P.active) begin(); }, HOLD);
    }
  }

  function begin() {
    if (!P || P.active) return;
    clearTimeout(P.timer);
    P.active = true;
    var el = P.el;
    if (!el.isConnected) { // 再描画で差し替わった場合は取り直す
      var c = colOf(P.d), q = c && c.querySelectorAll(SEL);
      el = null;
      for (var i = 0; q && i < q.length; i++) if (q[i].getAttribute('data-id') === String(P.id)) el = q[i];
      if (!el) { cancel(); return; }
      P.el = el;
    }
    el.setAttribute('data-dg', 'src');
    el.style.touchAction = 'none';
    try { el.setPointerCapture(P.pid); } catch (_) {}
    document.documentElement.setAttribute('data-dg', P.mode);
    var g = document.createElement('div');
    g.className = 'dg-ghost';
    g.setAttribute('data-dg', 'ghost');
    g.setAttribute('aria-hidden', 'true');
    g.innerHTML = '<span></span>';
    P.ghost = g;
    if (P.type === 'touch' && navigator.vibrate) { try { navigator.vibrate(10); } catch (_) {} }
    update();
    P.raf = requestAnimationFrame(tick);
  }

  function update() {
    if (!P || !P.active) return;
    var col = P.mode === 'move' ? (colAt(P.x) || colOf(P.d)) : colOf(P.d);
    if (!col) return;
    var pm = minAt(col, P.y), len = P.e - P.s;
    if (P.mode === 'move') {
      P.ns = clamp(snap(pm - P.off), 0, DAY - len);
      // 元の開始が15分刻みでない場合でも端に収める
      P.ne = P.ns + len;
      P.nd = col.getAttribute('data-d');
    } else {
      P.ns = P.s;
      P.ne = clamp(snap(pm - P.off), P.s + MIN_LEN, DAY);
      P.nd = P.d;
    }
    var h = col.getBoundingClientRect().height || 960, k = h / DAY, g = P.ghost;
    if (g.parentNode !== col) col.appendChild(g);
    g.style.top = (P.ns * k) + 'px';
    g.style.height = Math.max(8, (P.ne - P.ns) * k) + 'px';
    g.firstChild.textContent = toF(P.ns) + '–' + toF(P.ne);
  }

  function tick() {
    if (!P || !P.active) return;
    var sc = scroller();
    if (sc) {
      var r = sc.getBoundingClientRect(), dy = 0;
      if (P.y < r.top + AUTO) dy = -Math.ceil((r.top + AUTO - P.y) / 3);
      else if (P.y > r.bottom - AUTO) dy = Math.ceil((P.y - (r.bottom - AUTO)) / 3);
      if (dy) {
        var before = sc.scrollTop;
        sc.scrollTop = before + clamp(dy, -18, 18);
        if (sc.scrollTop !== before) update();
      }
    }
    P.raf = requestAnimationFrame(tick);
  }

  function onMove(e) {
    if (!P) { hover(e); return; }
    if (e.pointerId !== P.pid) return;
    P.x = e.clientX; P.y = e.clientY;
    if (!P.active) {
      var far = Math.abs(P.x - P.x0) > THRESH || Math.abs(P.y - P.y0) > THRESH;
      if (!far) return;
      if (P.type === 'touch') { cleanup(); return; } // 長押し前に動いた → スクロールに譲る
      begin();
      return;
    }
    e.preventDefault();
    update();
  }

  function hover(e) {
    if (e.pointerType !== 'mouse') return;
    var t = e.target && e.target.closest ? e.target.closest(SEL) : null, on = false;
    if (t) { var r = t.getBoundingClientRect(); on = !t.hasAttribute('data-open') && r.bottom - e.clientY <= EDGE && r.height > EDGE * 2; }
    if (hoverEl && (hoverEl !== t || !on)) { if (hoverEl.getAttribute('data-dg') === 'rs') hoverEl.removeAttribute('data-dg'); hoverEl = null; }
    if (t && on && t.getAttribute('data-dg') !== 'rs') { t.setAttribute('data-dg', 'rs'); hoverEl = t; }
  }

  function cleanup() {
    if (!P) return null;
    var p = P; P = null;
    clearTimeout(p.timer);
    if (p.raf) cancelAnimationFrame(p.raf);
    if (p.ghost && p.ghost.parentNode) p.ghost.parentNode.removeChild(p.ghost);
    if (p.el) {
      if (p.el.getAttribute('data-dg') === 'src') p.el.removeAttribute('data-dg');
      p.el.style.touchAction = '';
      try { p.el.releasePointerCapture(p.pid); } catch (_) {}
    }
    document.documentElement.removeAttribute('data-dg');
    return p;
  }
  function cancel() {
    var was = P && P.active;
    cleanup();
    if (was) suppress = Date.now() + 400;
  }

  function onUp(e) {
    if (!P || e.pointerId !== P.pid) return;
    if (!P.active) { cleanup(); return; } // 動かさず離した → 通常のクリック
    P.x = e.clientX; P.y = e.clientY;
    update();
    var p = cleanup();
    suppress = Date.now() + 400;
    if (p.nd === p.d && p.ns === p.s && p.ne === p.e) return;
    confirmChange(p);
  }

  function confirmChange(p) {
    var app = A(); if (!app) return;
    var patch = p.open ? { d: p.nd, s: toF(p.ns) } : { d: p.nd, s: toF(p.ns), e: toF(p.ne) };
    // 移動の時間帯も一緒にずらす（前の移動は開始のずれ、後の移動は終了のずれの分）
    var ev = p.ev || {};
    [['tbs', 'tbe', p.ns - p.s], ['tas', 'tae', p.open ? p.ns - p.s : p.ne - p.e]].forEach(function (x) {
      var a = ev[x[0]], b = ev[x[1]], dd = x[2];
      if (!a || !b || !dd) return;
      var na = toM(a) + dd, nb = toM(b) + dd;
      if (na >= 0 && nb <= 1439) { patch[x[0]] = toF(na); patch[x[1]] = toF(nb); }
    });
    var warn = [];
    try { var pv = app.preview(p.d, p.id, patch); warn = (pv && pv.after) || []; } catch (_) {}
    pending = { d: p.d, id: p.id, patch: patch, title: p.ev.t || '' };
    var h = '<div class="dg-conf" data-dg="conf">' +
      '<h2>変更の確認</h2>' +
      '<p class="dg-t">' + esc(p.ev.t || '（無題）') + '</p>' +
      '<div class="dg-row"><span class="lbl">変更前</span><span class="sub">' + esc(jd(p.d)) + ' ' + toF(p.s) + (p.open ? '〜' : '–' + toF(p.e)) + '</span></div>' +
      '<div class="dg-row"><span class="lbl">変更後</span><span class="dg-new">' + esc(jd(p.nd)) + ' ' + patch.s + (p.open ? '〜' : '–' + patch.e) + '</span></div>' +
      (p.ev.fixed ? '<p class="dg-fx">固定の予定です。動かしてよいか確認してください。</p>' : '') +
      '<ul>' + (warn.length ? warn.map(function (w) { return '<li class="bad">' + esc(w) + '</li>'; }).join('') : '<li class="sub">移動の警告なし</li>') + '</ul>' +
      '<div class="btns"><button type="button" class="pill fill" data-dg="save">保存</button>' +
      '<button type="button" class="pill" data-dg="cancel">やめる</button></div></div>';
    app.sheet(h);
  }

  function save() {
    var c = pending, app = A();
    pending = null;
    if (!c || !app) return;
    var done = function (scope) {
      if (scope === null) { app.closeAll(); return; }
      app.updateEvent(c.d, c.id, c.patch, scope);
      app.closeAll();
      app.toast('時刻を変更しました');
    };
    var series = false;
    try { series = !!app.isSeries(c.d, c.id); } catch (_) {}
    if (series) {
      Promise.resolve(app.askScope(c.title)).then(function (sc) { done(sc == null ? null : sc); },
        function () { done(null); });
    } else done('one');
  }

  function onClick(e) {
    if (suppress) {
      var live = Date.now() < suppress;
      suppress = 0;
      if (live && e.target && e.target.closest && e.target.closest(SEL + ',.col[data-d]')) {
        e.stopPropagation(); e.preventDefault();
        return;
      }
    }
    var b = e.target && e.target.closest ? e.target.closest('[data-dg="save"],[data-dg="cancel"]') : null;
    if (!b) return;
    e.preventDefault();
    if (b.getAttribute('data-dg') === 'save') save();
    else { pending = null; if (A()) A().closeAll(); }
  }

  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, { capture: true, passive: false });
  document.addEventListener('pointerup', onUp, true);
  document.addEventListener('pointercancel', function (e) { if (P && e.pointerId === P.pid) cancel(); }, true);
  document.addEventListener('click', onClick, true);
  document.addEventListener('keydown', function (e) {
    if (e.key === 'Escape' && P) { var act = P.active; cancel(); if (act) { e.preventDefault(); e.stopPropagation(); } }
  }, true);
  // タッチ: 長押しでドラッグ開始した後はスクロールさせない
  document.addEventListener('touchmove', function (e) { if (P && P.active && e.cancelable) e.preventDefault(); }, { capture: true, passive: false });
  document.addEventListener('contextmenu', function (e) {
    if (P && P.type === 'touch') e.preventDefault();
  }, true);
  document.addEventListener('dragstart', function (e) { if (P) e.preventDefault(); }, true);
  window.addEventListener('blur', function () { if (P) cancel(); });
})();
