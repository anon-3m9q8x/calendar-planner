/* stats: 分析・実績の記録・空き時間の提案・順序最適化（Phase 3） */
(function(){
const A=window.App; if(!A) return;
const {m,f,esc,jd,addD}=A.util;
const st={mode:'week',anchor:null,act:{},key:null,loading:false,err:null,todos:null,todoErr:null,done:new Set(),opt:null};
const KN={sleep:'睡眠',event:'予定',move:'移動',na:'移動（未判定）',prep:'準備',wait:'待機',free:'自由時間'};
const KO=['sleep','event','move','na','prep','wait','free'];
const pd=d=>new Date(d+'T00:00:00');
const ds=dt=>dt.getFullYear()+'-'+String(dt.getMonth()+1).padStart(2,'0')+'-'+String(dt.getDate()).padStart(2,'0');
const H=x=>{x=Math.round(x);return Math.floor(x/60)+'時間'+(x%60?String(x%60).padStart(2,'0')+'分':'')};
const pct=(a,b)=>b?Math.round(a*1000/b)/10+'%':'—';
function range(){
  const a=st.anchor||A.TODAY, dt=pd(a);
  if(st.mode==='day') return [a,a];
  if(st.mode==='week'){const w=(dt.getDay()+6)%7, s=addD(a,-w); return [s,addD(s,6)]}
  const s=ds(new Date(dt.getFullYear(),dt.getMonth(),1)), e=ds(new Date(dt.getFullYear(),dt.getMonth()+1,0)); return [s,e];
}
function days(r){const o=[];for(let d=r[0];d<=r[1];d=addD(d,1))o.push(d);return o}
function shift(n){const a=st.anchor||A.TODAY, dt=pd(a);
  if(st.mode==='day') st.anchor=addD(a,n); else if(st.mode==='week') st.anchor=addD(a,7*n);
  else st.anchor=ds(new Date(dt.getFullYear(),dt.getMonth()+n,1));}
function load(r){
  const k=r.join('|'); if(st.key===k||st.loading) return; st.loading=true; st.err=null;
  Api.get('/actuals?from='+r[0]+'&to='+r[1]).then(res=>{st.act={};(res.items||[]).forEach(x=>st.act[x.eventKey]=x);st.key=k})
    .catch(e=>{st.err=(e&&e.message)||'読み込みに失敗しました';st.key=k}).finally(()=>{st.loading=false;A.render()});
}
function loadTodos(){
  if(st.todos||st.todoLoading) return; st.todoLoading=true;
  Api.get('/todos').then(r=>{st.todos=r.items||[];st.todoErr=null}).catch(e=>{st.todoErr=(e&&e.message)||'読み込みに失敗しました';st.todos=[]}).finally(()=>{st.todoLoading=false;A.render()});
}
const evDur=e=>e.allDay||!e.s||!e.e?0:Math.max(0,m(e.e)-m(e.s));
const actDur=a=>a&&a.s&&a.e?m(a.e)-m(a.s):null;
const due=(d,e)=>d<A.TODAY||(d===A.TODAY&&!e.allDay&&e.e&&m(e.e)<=A.NOW);
const bar=(parts,tot)=>`<div class="bar" role="img" aria-label="${parts.map(p=>KN[p[0]]+' '+H(p[1])).join('、')}">${parts.map(p=>`<i class="k-${p[0]==='na'?'wait':p[0]}" style="width:${(p[1]*100/tot).toFixed(3)}%"></i>`).join('')}</div>`;

/* ---------- 集計 ---------- */
function compute(r){
  const D=days(r), alloc={}, cats={}, cur={}, rows=[], per=[]; let mv=0, fareEst=0, fareUnk=0, dueN=0, doneN=0, missN=0;
  KO.forEach(k=>alloc[k]=0);
  D.forEach(d=>{
    const bl=A.blocks(d), day={}; KO.forEach(k=>day[k]=0);
    bl.forEach(b=>{day[b.k]=(day[b.k]||0)+(b.e-b.s); if(b.k==='event'&&b.ev){const c=b.ev.cat||'life';(cats[c]=cats[c]||{plan:0,act:0,rec:0,n:0}).plan+=b.e-b.s}
      if(b.k==='move'){mv+=b.e-b.s}});
    const fares={}; A.travel(d).forEach(t=>{if(t.pick){if(t.pick.fare==null)fareUnk++;else{fares[t.B.id]=t.pick.fare;fareEst+=t.pick.fare}}});
    KO.forEach(k=>alloc[k]+=day[k]); per.push({d,day,sum:KO.reduce((s,k)=>s+day[k],0)});
    A.evOn(d).forEach(e=>{
      const a=st.act[e.id], live=A.live(e), c=e.cat||'life';
      if(live){const C=(cats[c]=cats[c]||{plan:0,act:0,rec:0,n:0}); C.n++; if(actDur(a)!=null){C.act+=actDur(a);C.rec++}}
      if(live&&due(d,e)){dueN++; if(e.st==='done'||(a&&a.done))doneN++; if(!a)missN++}
      if(a&&a.cost!=null) cur[a.currency||'JPY']=(cur[a.currency||'JPY']||0)+a.cost;
      rows.push({d,e,a,live,fare:fares[e.id]});
    });
  });
  return {D,alloc,cats,cur,rows,per,mv,fareEst,fareUnk,dueN,doneN,missN};
}

/* ---------- 空き時間の提案 ---------- */
function routeMin(a,b){if(!a||!b||a===b)return 0;let best=null;(A.RLIST||[]).forEach(r=>{if((r.a===a&&r.b===b)||(r.a===b&&r.b===a)){if(best==null||r.min<best)best=r.min}});return best}
function suggest(){
  const out=[], used=new Set(), T=(st.todos||[]).filter(t=>!st.done.has(t.id)).slice().sort((x,y)=>y.priority-x.priority||String(x.due||'9').localeCompare(String(y.due||'9'))||x.minutes-y.minutes);
  [A.TODAY,addD(A.TODAY,1)].forEach(d=>{
    const bl=A.blocks(d), ev=A.evOn(d).filter(e=>A.live(e)&&!e.allDay&&e.s);
    bl.forEach(b=>{ if(b.k!=='free') return; let s=b.s; if(d===A.TODAY) s=Math.max(s,Math.ceil(A.NOW/5)*5); let left=b.e-s; if(left<30) return;
      const prev=ev.filter(e=>m(e.e)<=b.s).pop(), next=ev.find(e=>m(e.s)>=b.e);
      T.forEach(t=>{ if(used.has(t.id)||t.minutes>left) return; if(t.due&&t.due<d) return;
        let pre=0, post=0, why='';
        if(t.place){const pp=prev&&prev.p, np=next&&next.p;
          if(pp&&pp!==t.place){pre=routeMin(pp,t.place); if(pre==null) return}
          if(np&&np!==t.place){post=routeMin(t.place,np); if(post==null) return}
          why=pre||post?`移動 前${pre}分・後${post}分を確保`:'同じ場所';}
        if(pre+t.minutes+post>left) return;
        const s0=s+pre; out.push({t,d,s:s0,e:s0+t.minutes,why}); used.add(t.id); s=s0+t.minutes+post; left=b.e-s; });
    });
  });
  return out;
}

/* ---------- 順序最適化 ---------- */
function optimize(d){
  const ev=A.evOn(d).filter(e=>A.live(e)&&!e.allDay&&e.s&&e.e);
  const anc=ev.filter(e=>e.fixed!==false).map(e=>({id:e.id,s:m(e.s),e:m(e.e),p:e.p||''})).sort((a,b)=>a.s-b.s);
  const mov=ev.filter(e=>e.fixed===false&&(d!==A.TODAY||m(e.s)>=A.NOW)).map(e=>({id:e.id,t:e.t,s:m(e.s),e:m(e.e),dur:m(e.e)-m(e.s),p:e.p||''}));
  if(mov.length<2) return {msg:'今日これからの可動予定（固定でない時刻指定の予定）が2件未満のため、並べ替えの対象がありません。'};
  const start=Math.min(...mov.map(x=>x.s)), limit=1410;
  function sched(order){
    let t=start, prev=(anc.filter(a=>a.e<=start).pop()||{}).p||'', tr=0, unk=false, idle=0; const pos=[];
    for(const x of order){
      for(let guard=0;guard<50;guard++){
        const g=routeMin(prev,x.p); if(g==null){unk=true}
        const s=t+(g||0), A2=anc.find(a=>a.e>t&&a.s<s+x.dur+((routeMin(x.p,a.p))||0));
        if(A2&&A2.s<s+x.dur+(routeMin(x.p,A2.p)||0)){const g2=routeMin(prev,A2.p); if(g2==null)unk=true; tr+=g2||0; idle+=Math.max(0,A2.s-t-(g2||0)); t=Math.max(t,A2.e); prev=A2.p; continue}
        tr+=g||0; pos.push({x,s,e:s+x.dur}); t=s+x.dur; prev=x.p; break;
      }
    }
    const late=pos.reduce((q,p)=>q+Math.max(0,p.e-limit),0);
    return {pos,tr,unk,idle,late,cost:tr+idle+late*10};
  }
  const base=sched(mov.slice().sort((a,b)=>a.s-b.s)), t0=performance.now(); let best=null, cut=false, n=0;
  const better=c=>!c.unk&&(!best||c.cost<best.cost);
  if(mov.length<=8){
    const rec=(pref,rest)=>{ if(performance.now()-t0>50){cut=true;return} n++;
      if(!rest.length){const c=sched(pref); if(better(c))best=c; return}
      if(best&&pref.length){const p=sched(pref); if(p.unk||p.tr+p.idle>=best.cost) return}
      rest.forEach((x,i)=>rec(pref.concat([x]),rest.filter((_,j)=>j!==i))); };
    rec([],mov);
  } else {
    let order=[], rest=mov.slice(), prev=''; while(rest.length){rest.sort((a,b)=>((routeMin(prev,a.p)??999)-(routeMin(prev,b.p)??999))||a.s-b.s); const x=rest.shift(); order.push(x); prev=x.p}
    let cur=sched(order); let imp=true;
    while(imp&&performance.now()-t0<=50){imp=false;
      for(let i=0;i<order.length-1&&!imp;i++)for(let j=i+1;j<order.length&&!imp;j++){
        if(performance.now()-t0>50){cut=true;break}
        const o2=order.slice(0,i).concat(order.slice(i,j+1).reverse(),order.slice(j+1)), c=sched(o2); n++;
        if((!c.unk&&(cur.unk||c.cost<cur.cost))){order=o2;cur=c;imp=true}}}
    if(!cur.unk) best=cur;
  }
  const unkRoutes=[]; for(let i=0;i<mov.length;i++)for(let j=i+1;j<mov.length;j++)if(routeMin(mov[i].p,mov[j].p)==null)unkRoutes.push(mov[i].p+' ↔ '+mov[j].p);
  if(!best) return {msg:'移動枠が未登録の区間（'+[...new Set(unkRoutes)].slice(0,4).map(esc).join('、')+'）を含むため、確定できる提案がありません。設定の「移動枠」で所要時間を追加してください。',cut};
  const sameOrder=best.pos.every((p,i)=>p.x.id===base.pos[i].x.id);
  if(sameOrder||best.cost>=base.cost) return {msg:'✓ いまの順序がこの評価（移動＋待ち＋期限超過）で最良です。',cut,n};
  const diff=best.pos.map(p=>({id:p.x.id,t:p.x.t,from:f(p.x.s)+'–'+f(p.x.e),s:f(p.s),e:f(p.e),chg:p.s!==p.x.s}));
  return {diff,save:base.cost-best.cost,tr0:base.tr,tr1:best.tr,w0:base.idle,w1:best.idle,cut,n,unkRoutes};
}

/* ---------- 画面 ---------- */
function view(){
  const r=range(); load(r); loadTodos();
  const lbl=st.mode==='day'?jd(r[0]):r[0].replace(/-/g,'/')+' – '+r[1].slice(5).replace('-','/');
  const tabs=[['day','日'],['week','週'],['month','月']].map(t=>`<button class="pill sm ${st.mode===t[0]?'fill':''}" data-stats="mode" data-v="${t[0]}" aria-pressed="${st.mode===t[0]}">${t[1]}</button>`).join('');
  let h=`<p class="stmt">予定と実績の分析。<span class="sub">時間は重複を二重計上せず、睡眠→予定→移動→準備→待機→自由時間の優先で1日24時間に割り振っています。実績が未入力のものは0ではなく「未記録」です。</span></p>
  <div class="btns" style="flex-wrap:wrap">${tabs}<button class="pill sm" data-stats="prev" aria-label="前の期間">‹ 前</button><span class="em" style="align-self:center">${esc(lbl)}</span><button class="pill sm" data-stats="next" aria-label="次の期間">次 ›</button><button class="pill sm" data-stats="today">今日</button></div>`;
  if(st.loading&&st.key!==r.join('|')) return h+`<section><div class="rows"><div class="row dim" style="grid-template-columns:1fr"><span>実績を読み込み中…</span></div></div></section>`+sugView();
  const c=compute(r), tot=c.D.length*1440;
  if(st.err) h+=`<div class="rows"><div class="row bad" style="grid-template-columns:1fr"><span>▲ 実績を読み込めませんでした（${esc(st.err)}）。予定のみで集計しています。</span></div></div>`;
  // 時間配分
  h+=`<section>${A.head('時間配分',c.D.length+'日・合計 '+H(KO.reduce((s,k)=>s+c.alloc[k],0)))}${bar(KO.filter(k=>c.alloc[k]).map(k=>[k,c.alloc[k]]),tot)}<div class="rows">${KO.filter(k=>c.alloc[k]||k==='event').map(k=>`<div class="row" style="grid-template-columns:minmax(0,1fr) 96px 64px"><span>${KN[k]}</span><span class="r">${H(c.alloc[k])}</span><span class="r sub">${pct(c.alloc[k],tot)}</span></div>`).join('')}</div>
  ${c.D.length>1?`<div class="rows" style="margin-top:8px">${c.per.map(p=>`<div class="row" style="grid-template-columns:72px minmax(0,1fr) 64px"><span>${p.d.slice(5).replace('-','/')}</span>${bar(KO.filter(k=>p.day[k]).map(k=>[k,p.day[k]]),1440)}<span class="r ${p.sum===1440?'sub':'bad'}">${p.sum===1440?'24時間':'▲ '+H(p.sum)}</span></div>`).join('')}</div>`:`<p class="sub" data-stats-sum="${c.per[0].sum}">この日の合計 ${H(c.per[0].sum)}${c.per[0].sum===1440?' ✓':' ▲'}</p>`}</section>`;
  // カテゴリ
  const cs=Object.keys(c.cats), lsw={life:0,study:0,work:0};
  cs.forEach(k=>{const g=k==='meal'?'life':k; if(g in lsw) lsw[g]+=c.cats[k].plan});
  const lt=lsw.life+lsw.study+lsw.work;
  h+=`<section>${A.head('カテゴリ別','予定時間 / 実績時間')}<div class="rows">${cs.map(k=>{const x=c.cats[k];return `<div class="row" style="grid-template-columns:minmax(0,1fr) 88px minmax(0,1.2fr)"><span><i class="dot ${esc(k)}"></i>${esc(A.CAT[k]||k)}</span><span class="r">${H(x.plan)}</span><span class="r">${x.rec?H(x.act)+`<span class="sub">（${x.rec}/${x.n}件記録）</span>`:'<span class="sub">— 未記録</span>'}</span></div>`}).join('')||'<div class="row dim" style="grid-template-columns:1fr"><span>この期間に予定はありません。</span></div>'}</div>
  <p class="sub">生活・学習・仕事の比率（予定時間）：${lt?`生活 ${pct(lsw.life,lt)}・学習 ${pct(lsw.study,lt)}・仕事 ${pct(lsw.work,lt)}`:'対象なし'}</p></section>`;
  // 指標
  const curs=Object.keys(c.cur);
  h+=`<section>${A.head('達成と記録','')}<div class="kv"><span class="lbl">達成率</span><span class="em" data-stats-rate>${c.dueN?pct(c.doneN,c.dueN)+`<span class="sub">（${c.doneN}/${c.dueN}件、取消・延期を除く）</span>`:'対象なし'}</span>
  <span class="lbl">欠損率</span><span>${c.dueN?pct(c.missN,c.dueN)+`<span class="sub">（実績未記録 ${c.missN}件）</span>`:'対象なし'}</span>
  <span class="lbl">移動時間</span><span>${H(c.mv)}</span>
  <span class="lbl">交通費（実費）</span><span>${!curs.length?'<span class="sub">未記録</span>':curs.length===1?c.cur[curs[0]].toLocaleString()+' '+esc(curs[0]):'<span class="warn">▲ 通貨が混在：'+curs.map(k=>c.cur[k].toLocaleString()+' '+esc(k)).join(' / ')+'（換算せず別々に表示）</span>'}</span>
  <span class="lbl">運賃見積（予定）</span><span>${c.fareEst.toLocaleString()} 円${c.fareUnk?`<span class="sub">（運賃未入力 ${c.fareUnk}区間）</span>`:''}</span></div>
  <p><a class="pill sm" href="/api/v1/export.csv?from=${r[0]}&to=${r[1]}" download>この期間の予定を CSV で出力</a></p></section>`;
  // 比較表
  h+=`<section>${A.head('予定と実績','予定時間/実績時間・予定費用/実費')}<div class="rows">${c.rows.map(x=>{const e=x.e,a=x.a,ad=actDur(a);
    return `<div class="row ${x.live?'':'dim'}" style="grid-template-columns:minmax(0,1.4fr) minmax(0,1fr) minmax(0,1fr) 64px"><span>${x.d.slice(5).replace('-','/')} ${esc(e.t||'')}<br><span class="sub">${e.allDay?'終日':esc(e.s+'–'+e.e)}${x.live?'':'・'+(e.st==='cancelled'?'取消':'延期')+'（対象外）'}${a&&a.done||e.st==='done'?'・<span class="ok">✓ 完了</span>':''}</span></span><span class="r">${e.allDay?'—':H(evDur(e))}<br><span class="sub">${ad!=null?'実 '+H(ad):'未記録'}</span></span><span class="r">${x.fare!=null?x.fare+'円':'<span class="sub">見積なし</span>'}<br><span class="sub">${a&&a.cost!=null?'実 '+a.cost.toLocaleString()+' '+esc(a.currency):'実費 未記録'}</span></span><button class="pill sm" data-stats="act" data-d="${x.d}" data-id="${esc(e.id)}" aria-label="${esc(e.t||'')}の実績を記録">実績</button></div>`}).join('')||'<div class="row dim" style="grid-template-columns:1fr"><span>この期間に予定はありません。</span></div>'}</div></section>`;
  return h+sugView();
}
function sugView(){
  let h=`<section>${A.head('空き時間と提案','今日と明日・承認するまで予定は作りません')}`;
  if(!st.todos) return h+`<div class="rows"><div class="row dim" style="grid-template-columns:1fr"><span>TODO を読み込み中…</span></div></div></section>`;
  if(st.todoErr) h+=`<div class="rows"><div class="row bad" style="grid-template-columns:1fr"><span>▲ TODO を読み込めませんでした（${esc(st.todoErr)}）</span></div></div>`;
  h+=`<div class="rows">${st.todos.map(t=>`<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span>${'★'.repeat(t.priority)} ${esc(t.title)}<br><span class="sub">${t.minutes}分${t.due?'・期限 '+t.due.slice(5).replace('-','/'):''}${t.place?'・'+esc(t.place):''}</span></span><button class="pill sm" data-stats="tdel" data-id="${esc(t.id)}" aria-label="${esc(t.title)}を削除">削除</button></div>`).join('')||'<div class="row dim" style="grid-template-columns:1fr"><span>TODO はまだありません。下で追加すると空き時間に割り当てる候補を出します。</span></div>'}</div>
  <form class="fgrid" data-stats-form="todo"><input name="title" required maxlength="100" placeholder="TODO（例：読書）" aria-label="TODO名"><input name="minutes" type="number" min="5" max="1440" required placeholder="所要分" aria-label="所要分"><input name="due" type="date" aria-label="期限"><select name="priority" aria-label="優先度"><option value="3">優先度 高</option><option value="2" selected>優先度 中</option><option value="1">優先度 低</option></select><input name="place" maxlength="100" list="pf-places" placeholder="場所（任意）" aria-label="場所"><button class="pill sm fill">TODOを追加</button></form>`;
  const sg=suggest();
  h+=`<div class="rows" style="margin-top:8px">${sg.map((x,i)=>`<div class="row" style="grid-template-columns:minmax(0,1fr) auto"><span>${x.d===A.TODAY?'今日':'明日'} ${f(x.s)}–${f(x.e)}　${esc(x.t.title)}<br><span class="sub">空き時間に割当候補${x.why?'・'+esc(x.why):''}</span></span><button class="pill sm fill" data-stats="sok" data-i="${i}">承認</button></div>`).join('')||`<div class="row dim" style="grid-template-columns:1fr"><span>${st.todos.length?'条件（所要時間・期限・場所と移動）を満たす30分以上の空き時間がありません。':'割当候補はありません。'}</span></div>`}</div>`;
  st.sg=sg;
  const o=st.opt=optimize(A.TODAY);
  h+=`${A.head('順序の最適化','今日・固定予定は動かしません')}`;
  if(o.msg) h+=`<p class="note" data-stats-opt="none">${o.msg}${o.cut?'<span class="sub">（探索を50msで打ち切り）</span>':''}</p>`;
  else h+=`<p class="note" data-stats-opt="diff">移動＋待ちの見込み ${o.save}分 削減（移動 ${o.tr0}→${o.tr1}分、待ち ${o.w0}→${o.w1}分）${o.cut?'<span class="sub">（探索を50msで打ち切った暫定案）</span>':''}</p><div class="rows">${o.diff.map(x=>`<div class="row ${x.chg?'':'dim'}" style="grid-template-columns:minmax(0,1fr) auto"><span>${esc(x.t||'')}</span><span>${x.from} → <span class="${x.chg?'acc':''}">${x.s}–${x.e}</span></span></div>`).join('')}</div><div class="btns"><button class="pill sm fill" data-stats="optok">承認して並べ替え</button></div>`;
  return h+'</section>';
}
A.ext.stats=view;

function actSheet(d,id){
  const e=A.find(d,id); if(!e) return; const a=st.act[id]||{};
  A.sheet(`<h2 class="em">実績：${esc(e.t||'')}</h2><p class="sub">${jd(d)} 予定 ${e.allDay?'終日':esc(e.s+'–'+e.e)}</p>
  <form class="fgrid" data-stats-form="act" data-d="${d}" data-id="${esc(id)}">
  <label><input type="checkbox" name="done" ${a.done||(!a.eventKey&&e.st==='done')?'checked':''}> 完了した</label>
  <label class="lbl">実際の開始<input name="s" type="time" value="${esc(a.s||'')}"></label><label class="lbl">実際の終了<input name="e" type="time" value="${esc(a.e||'')}"></label>
  <label class="lbl">実費（円）<input name="cost" type="number" min="0" max="10000000" value="${a.cost??''}"></label>
  <label class="lbl">移動距離（m）<input name="distanceM" type="number" min="0" max="2000000" value="${a.distanceM??''}"></label>
  <label class="lbl">メモ<input name="note" maxlength="1000" value="${esc(a.note||'')}"></label>
  <p class="bad" data-stats-err hidden></p>
  <div class="btns"><button class="pill sm fill">保存</button>${a.eventKey?`<button type="button" class="pill sm" data-stats="adel" data-id="${esc(id)}">実績を削除</button>`:''}</div></form>`);
}
const num=v=>v===''||v==null?null:Number(v);
document.addEventListener('submit',ev=>{
  const fm=ev.target.closest&&ev.target.closest('[data-stats-form]'); if(!fm) return; ev.preventDefault();
  const v=Object.fromEntries(new FormData(fm)), k=fm.dataset.statsForm;
  if(k==='act'){const id=fm.dataset.id, d=fm.dataset.d, cur=st.act[id];
    const body={date:d,s:v.s||null,e:v.e||null,done:!!v.done,cost:num(v.cost),currency:'JPY',distanceM:num(v.distanceM),note:v.note||''};
    const er=fm.querySelector('[data-stats-err]');
    if(body.s&&body.e&&body.s>=body.e){er.hidden=false;er.textContent='▲ 終了は開始より後にしてください';return}
    Api.put('/actuals/'+encodeURIComponent(id),body,cur?{headers:{'If-Match':String(cur.version)}}:{}).then(res=>{st.act[id]=res;A.closeAll();A.toast('実績を保存しました');A.render()})
      .catch(e=>{er.hidden=false;er.textContent='▲ '+((e&&e.message)||'保存できませんでした')+(e&&e.fieldErrors?'：'+Object.values(e.fieldErrors).join('、'):'')});}
  if(k==='todo'){const t={id:'t'+Date.now().toString(36)+Math.random().toString(36).slice(2,6),title:v.title.trim(),minutes:Number(v.minutes),due:v.due||null,priority:Number(v.priority)||2,place:(v.place||'').trim()||null};
    saveTodos((st.todos||[]).concat([t]),'TODOを追加しました');}
});
function saveTodos(items,msg){Api.put('/todos',{items}).then(r=>{st.todos=r.items;A.toast(msg);A.render()}).catch(e=>A.toast('▲ '+((e&&e.message)||'保存できませんでした')))}
document.addEventListener('click',ev=>{
  const b=ev.target.closest&&ev.target.closest('[data-stats]'); if(!b) return; const k=b.dataset.stats;
  if(k==='mode'){st.mode=b.dataset.v;A.render()}
  else if(k==='prev'||k==='next'){shift(k==='prev'?-1:1);A.render()}
  else if(k==='today'){st.anchor=A.TODAY;A.render()}
  else if(k==='act') actSheet(b.dataset.d,b.dataset.id);
  else if(k==='adel'){const id=b.dataset.id,cur=st.act[id]; Api.del('/actuals/'+encodeURIComponent(id),cur?{headers:{'If-Match':String(cur.version)}}:{}).then(()=>{delete st.act[id];A.closeAll();A.toast('実績を削除しました');A.render()}).catch(e=>A.toast('▲ '+((e&&e.message)||'削除できませんでした')))}
  else if(k==='tdel') saveTodos((st.todos||[]).filter(t=>t.id!==b.dataset.id),'TODOを削除しました');
  else if(k==='sok'){const x=(st.sg||[])[+b.dataset.i]; if(!x) return;
    if(A.addEvent({d:x.d,t:x.t.title,s:f(x.s),e:f(x.e),p:x.t.place||'',cat:'life',st:'confirmed',fixed:false})){st.done.add(x.t.id);A.toast('予定に追加しました')}}
  else if(k==='optok'){const o=st.opt; if(!o||!o.diff) return; o.diff.filter(x=>x.chg).forEach(x=>A.updateEvent(A.TODAY,x.id,{s:x.s,e:x.e})); A.toast('並べ替えを反映しました')}
});
})();
