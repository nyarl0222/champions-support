// 対戦の開始・進行・結果と戦績
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 対戦の開始・進行 ----------
function startBattle(sample){
  const p=S.pick,order=[p.lead].concat(p.sel.filter(i=>i!==p.lead));
  S.battle={turn:1,weather:null,terrain:null,trickroom:false,sample:!!sample,
    me:{mons:order.map((slot,i)=>Object.assign(freshMon(S.team[slot].species),{slot,seen:i===0})),active:0,conds:{}},
    op:{mons:S.opp6.filter(Boolean).map(s=>freshMon(s)),active:null,conds:{}}};
}
function sampleBattle(){
  startBattle(true);const B=S.battle;B.turn=3;
  const oi=B.op.mons.findIndex(m=>m.species==='garchomp');
  if(oi>=0){B.op.active=oi;Object.assign(B.op.mons[oi],{seen:true,hp:.55,turns_in:3,moves:['earthquake'],last_move:'earthquake'});}
  Object.assign(B.me.mons[0],{hp:.62,turns_in:3});
}
function pushHist(){const B=S.battle;if(!B)return;S.hist=(S.hist||[]).concat(JSON.stringify(B)).slice(-15);}
function undo(){if(!S.hist||!S.hist.length)return;const B=S.battle;if(B&&B.recId)S.records=(S.records||[]).filter(r=>r.id!==B.recId);S.battle=JSON.parse(S.hist.pop());}

// ---------- 対戦の結果(シングルは3対3: どちらかの3匹が全部倒れたら終わり) ----------
const BRING=3;
const opShown=B=>B.op.mons.filter(m=>m.seen);
// 相手が次に出せるポケモン: 3匹がもう見えていれば、その中で倒れていないものだけ
const opCanCome=(B,m)=>m.hp>0&&(m.seen||opShown(B).length<BRING);
function battleOver(B){
  if(!B||B.sample)return null;
  const opDown=B.op.mons.filter(m=>m.seen&&m.hp<=0).length,meDown=B.me.mons.filter(m=>m.hp<=0).length;
  if(meDown>=BRING&&opDown>=BRING)return 'draw';
  return opDown>=BRING?'win':meDown>=BRING?'lose':null;
}
function makeRecord(B,result,auto){
  const r2=x=>Math.round(x*100)/100;
  return {id:B.recId||('r'+Date.now().toString(36)+Math.random().toString(36).slice(2,5)),at:new Date().toISOString(),result,auto:!!auto,turns:B.turn,
    fmt:(D.meta||{}).formatName||'',data:(D.meta||{}).updated||'',rl:D.rl?D.rl.version:null,
    team:S.team.map(t=>t.species),
    my:B.me.mons.map(m=>({s:S.team[m.slot].species,mega:m.mega?m.species:null,hp:r2(m.hp),out:!!m.seen})),
    op6:S.opp6.filter(Boolean),opLead:B.opLead||null,
    op:opShown(B).map(m=>({s:m.base||m.species,mega:m.mega?m.species:null,hp:r2(m.hp),moves:m.moves.slice(),item:m.item||null,ability:m.ability||null})),
    kos:B.op.mons.filter(m=>m.seen&&m.hp<=0).length,lost:B.me.mons.filter(m=>m.hp<=0).length,dec:(B.dec||[]).slice(-40)};
}
function saveRecord(result,auto){const B=S.battle;const r=makeRecord(B,result,auto);B.recId=r.id;B.recDeleted=false;S.records=(S.records||[]).filter(x=>x.id!==r.id).concat(r).slice(-300);askPersist();return r;}
// 戦績はこの端末の中だけにあるので、ブラウザに「消さないで」と頼む(空き容量が少ないときに、ブラウザが勝手に消さないように)
function askPersist(){try{if(navigator.storage&&navigator.storage.persist&&!S.persistAsked){S.persistAsked=true;navigator.storage.persist().then(ok=>{S.persisted=!!ok;save();}).catch(()=>{});}}catch(e){}}
// 書き出していない戦績が10戦以上たまったら、控えを書き出すように知らせる
function backupNote(){const n=(S.records||[]).length,last=S.backupAt||0,since=(S.records||[]).filter(r=>String(r.at||'')>(S.backupAtIso||'')).length;
  if(n<10||since<10)return '';
  return `<p class="warn">書き出していない戦績が${since}戦あります。戦績はこの端末の中だけにあるので、ブラウザのデータを消すと消えます。「夜の分析用に書き出す」で控えをとっておくと安心です。</p>`;}
const RES_JA={win:'勝ち',lose:'負け',draw:'引き分け'};
function renderResult(B){
  const r=(S.records||[]).find(x=>x.id===B.recId),res=B.over,w=res==='win';
  const mine=B.me.mons.map(m=>`<span class="chip ${m.hp<=0?'dead':''}">${esc(nm(m.species))}${m.hp<=0?' ✕':''}</span>`).join('');
  const ops=opShown(B).map(m=>`<span class="chip ${m.hp<=0?'dead':''}">${esc(nm(m.species))}${m.hp<=0?' ✕':''}</span>`).join('')||'<span class="note">-</span>';
  const why=B.overManual?'(手で終えた対戦)':res==='win'?'相手の3匹をすべて倒しました。':res==='lose'?'自分の3匹がすべて倒れました。':'';
  $('mbar').innerHTML='';
  $('recs').innerHTML=`<div class="hero" style="--tc:${w?'var(--ok)':res==='lose'?'var(--acc)':'var(--sub)'}"><div class="hrow"><span>対戦終了</span><span>ターン ${B.turn}</span></div>
    <div class="hn">${RES_JA[res]||res}${w?'!':''}</div><p class="note" style="margin:4px 0 8px">${why}</p>
    <div class="note" style="margin:0 0 4px">自分</div><div class="chips">${mine}</div>
    <div class="note" style="margin:8px 0 4px">相手</div><div class="chips">${ops}</div>
    <p class="note" style="margin:10px 0 0">${r?'この対戦を戦績に記録しました。':'この対戦は記録していません。'}</p>
    <div class="ha"><button class="btn pri big" data-act="nextgame">次の対戦へ</button></div>
    <div class="row" style="margin-top:8px">${res!=='draw'?`<button class="btn sm" data-act="flipres">${w?'負け':'勝ち'}に直す</button>`:`<button class="btn sm" data-act="setres" data-v="win">勝ちにする</button><button class="btn sm" data-act="setres" data-v="lose">負けにする</button>`}
    <button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button>${r?'<button class="btn sm" data-act="delrec">記録を消す</button>':'<button class="btn sm" data-act="saverec">記録する</button>'}</div></div>${reviewBox(B)}${recordsBox()}`;
}
// 振り返り: この対戦で、おすすめ1位と違う行動をしたターン
function reviewBox(B){
  const dec=(B.dec||[]).filter(d=>!d.forced||d.rank>1);if(!dec.length)return '';
  const diff=dec.filter(d=>d.rank>1),n=dec.length;
  return `<div class="box"><h3>振り返り</h3><p style="margin:0 0 6px;font-size:14px">おすすめ1位を選んだターン <b>${n-diff.length}/${n}</b></p>
    ${diff.length?diff.map(d=>`<div class="thr"><span>ターン${d.t}${d.forced?'(交代先)':''}</span><span>おすすめ <b>${esc(d.top)}</b> → 選んだのは <b>${esc(d.pick)}</b> <small class="note">${d.rank}番目・${Math.round(d.p*100)}%</small></span></div>`).join('')+'<p class="note">おすすめと違う行動が悪いとは限りません(相手の型や読みは、あなたの方がよく分かっていることもあります)。負けた対戦で、ここに分かれ目がなかったかを見てください。</p>':'<p class="note">すべてのターンで、おすすめ1位を選びました。</p>'}</div>`;
}
// 戦績を書き出す(クリップボードへ。できなければファイル)
function exportRecords(){
  const txt=JSON.stringify({app:'champions-support',exported:new Date().toISOString(),format:(D.meta||{}).formatName||'',records:S.records||[]});
  const file=()=>{try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download='champions-records.json';document.body.appendChild(a);a.click();a.remove();toast('戦績をファイルに書き出しました',3000);}catch(e){toast('書き出せませんでした',3000);}};
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(txt).then(()=>toast('戦績をコピーしました。Claude に貼り付けると分析できます',3500),file);else file();
}
// 戦績: 勝率(目標70%)、先発別・選んだポケモン別・相手のポケモン別、おすすめ1位を選んだ割合
const GOAL=0.7;
function recordsBox(){
  const all=S.records||[],R=all.filter(r=>r.result==='win'||r.result==='lose');
  if(!R.length)return `<div class="box"><h3>戦績</h3><p class="note">対戦が終わると(どちらかの3匹がすべて倒れたら)、ここに自動で記録されます。降参・時間切れのときは、対戦画面の「終える」から記録できます。</p></div>`;
  const W=x=>x.filter(r=>r.result==='win').length,n=R.length,w=W(R),last=R.slice(-20);
  const agg=keyFn=>{const m={};for(const r of R)for(const k of new Set(keyFn(r).filter(Boolean))){m[k]=m[k]||{n:0,w:0};m[k].n++;if(r.result==='win')m[k].w++;}return Object.entries(m).map(([k,v])=>({k,n:v.n,r:v.w/v.n}));};
  const tbl=(title,rows)=>rows.length?`<h4>${title}</h4>${rows.map(x=>`<div class="thr"><span>${esc(nm(x.k))}</span><b>${pctTxt(x.r)} <small class="note" style="margin:0">${x.n}戦</small></b></div>`).join('')}`:'';
  const mine=agg(r=>r.my.map(x=>x.s)).sort((a,b)=>b.n-a.n);
  const lead=agg(r=>[r.my[0]&&r.my[0].s]).sort((a,b)=>b.n-a.n);
  const tough=agg(r=>r.op.map(x=>x.s)).filter(x=>x.n>=3).sort((a,b)=>a.r-b.r).slice(0,6);
  const dec=R.flatMap(r=>r.dec||[]).filter(d=>!d.forced),follow=dec.length?dec.filter(d=>d.rank===1).length/dec.length:null;
  const rate=w/n,bar=`<div class="meter" style="position:relative;height:12px;margin:6px 0 2px"><i style="width:${(rate*100).toFixed(0)}%;background:${rate>=GOAL?'var(--ok)':'var(--acc)'}"></i><span style="position:absolute;left:${GOAL*100}%;top:-3px;bottom:-3px;border-left:2px dashed var(--ink)"></span></div>`;
  const recent=all.slice(-10).reverse().map(r=>`<div class="obs"><span><b>${RES_JA[r.result]||r.result}</b> ${esc(r.my.map(x=>nm(x.s)).join('・'))} vs ${esc(r.op.map(x=>nm(x.s)).join('・')||'-')} <small class="note" style="margin:0">${r.turns}ターン ・ ${esc(new Date(r.at).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'}))}</small></span><button class="btn sm" data-act="delrecid" data-id="${esc(r.id)}" aria-label="この記録を消す">消す</button></div>`).join('');
  return `<div class="box"><h3>戦績</h3>
    <div class="row" style="justify-content:space-between"><b style="font-size:22px">${pctTxt(rate)}</b><span class="note" style="margin:0">${n}戦 ${w}勝${n-w}敗 ・ 目標 ${pctTxt(GOAL)}</span></div>${bar}
    <p class="note" style="margin:4px 0">最近${last.length}戦: ${pctTxt(W(last)/last.length)}${follow!=null?` ・ おすすめ1位を選んだ割合 ${pctTxt(follow)}(${dec.length}回)`:''}</p>
    ${tbl('先発ごとの勝率',lead)}${tbl('選出したポケモンごとの勝率',mine)}${tbl('相手が出してきたポケモン(勝率が低い順・3戦以上)',tough)}
    ${trendBox(R)}${backupNote()}
    <h4>最近の対戦</h4>${recent}
    <div class="row" style="margin-top:10px"><button class="btn sm" data-act="exportrec">記録を書き出す</button><button class="btn sm" data-act="exportrecgh">夜の分析用に書き出す</button><button class="btn sm" data-act="importrec">取り込む</button><button class="btn sm" data-act="clearrec">全部消す</button></div>
    <p class="note">記録はこの端末にだけ保存されます。「書き出す」でコピーしたものを貼れば、Claude と一緒に分析できます。「夜の分析用に書き出す」でダウンロードしたファイルを GitHub の pipeline/records に置くと、実際に当たった相手で、夜の自己対戦・パーティの分析・選出の学習をします。「取り込む」で、ほかの端末で書き出した記録をまとめられます。</p></div>`;
}
// 勝率の移り変わり(10戦ごと)。目標の70%に近づいているか
function trendBox(R){
  if(R.length<10)return '';
  const out=[];for(let i=0;i+10<=R.length;i+=10){const L=R.slice(i,i+10);out.push({from:i+1,to:i+10,r:L.filter(x=>x.result==='win').length/10});}
  const rest=R.length%10;if(rest>=5){const L=R.slice(-rest);out.push({from:R.length-rest+1,to:R.length,r:L.filter(x=>x.result==='win').length/rest});}
  const bars=out.slice(-8).map(o=>`<div style="display:flex;align-items:center;gap:6px;font-size:13px"><span class="note" style="margin:0;width:62px">${o.from}〜${o.to}戦</span><span class="meter" style="flex:1;height:8px;position:relative"><i style="width:${Math.round(o.r*100)}%;background:${o.r>=GOAL?'var(--ok)':'var(--acc)'}"></i><span style="position:absolute;left:${GOAL*100}%;top:-2px;bottom:-2px;border-left:2px dashed var(--ink)"></span></span><b style="width:38px;text-align:right">${Math.round(o.r*100)}%</b></div>`).join('');
  return `<h4>10戦ごとの勝率</h4>${bars}`;
}
// 戦績を、夜の分析(GitHub の pipeline/records)に置く形で書き出す
function exportRecordsGH(){
  const d=new Date(),ymd=d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0');
  const recs=(S.records||[]).filter(r=>(r.op6||[]).length===6).map(r=>({id:r.id,at:r.at,result:r.result,team:r.team,my:r.my,op6:r.op6,opLead:r.opLead,op:r.op,turns:r.turns}));
  if(!recs.length){toast('相手の6匹が入っている記録がまだありません',3000);return;}
  const txt=JSON.stringify({app:'champions-support',kind:'records',exported:d.toISOString(),format:(D.meta||{}).formatName||'',records:recs});
  try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download=`records-${ymd}.json`;document.body.appendChild(a);a.click();a.remove();
    S.backupAtIso=new Date().toISOString();save();rerender();
    toast(`${recs.length}戦の記録をダウンロードしました。GitHub の pipeline/records に置いてください`,4000);}catch(e){toast('書き出せませんでした',3000);}
}
// ほかの端末で書き出した戦績を取り込む(同じ対戦は1つにまとめる)
function openRecordsImport(){formKind='recimp';$('fmT').textContent='戦績を取り込む';
  $('fmB').innerHTML=`<div class="frm"><p class="note">「記録を書き出す」「夜の分析用に書き出す」で書き出したものを、貼り付けるか、ファイルを選んでください。同じ対戦は1つにまとめます。</p>
   <input type="file" id="fRecFile" accept=".json,application/json,text/plain">
   <textarea id="fTxt" rows="8" style="width:100%;font:13px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px" placeholder='{"app":"champions-support","records":[...]}'></textarea>
   <p class="warn" id="fErr"></p><div class="two"><button class="btn" data-act="fclose">やめる</button><button class="btn pri" data-act="recimpok">取り込む</button></div></div>`;
  openLayer('form');
  $('fRecFile').addEventListener('change',ev=>{const f=ev.target.files&&ev.target.files[0];if(!f)return;const rd=new FileReader();rd.onload=()=>{$('fTxt').value=String(rd.result||'');};rd.readAsText(f);});}
function importRecords(txt){
  let j;try{j=JSON.parse(txt);}catch(e){return '読み込めませんでした(JSONの形ではありません)';}
  const recs=Array.isArray(j)?j:(j&&j.records)||[];
  const ok=recs.filter(r=>r&&r.id&&(r.result==='win'||r.result==='lose'||r.result==='draw')&&Array.isArray(r.my));
  if(!ok.length)return '戦績が入っていません';
  const have=new Map((S.records||[]).map(r=>[r.id,r]));let add=0;
  for(const r of ok){if(!have.has(r.id)){have.set(r.id,Object.assign({op:[],op6:[],dec:[]},r));add++;}}
  S.records=[...have.values()].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||''))).slice(-300);
  return {add,total:S.records.length};
}
// 引っ込めたときに消えるもの(能力変化・状態変化・タイプや特性の変化・もうどくのカウントなど)。ねむりのカウントと、ふんどのこぶしの回数は残る
function resetMon(m){m.boosts={};m.vol=[];m.last_move=null;m.turns_in=1;m.typesNow=null;m.abilityNow=null;m.proteanUsed=false;m.roosted=false;m.roostPrev=null;m.toxN=0;m.trapN=0;m.stockpile=0;m.lastIn=null;m.droppedTurn=null;m.lock=null;m.recharge=false;}
// バインド・にげられない状態は、かけた側が引っ込んだり倒れたりすると解ける
function releaseTraps(side){
  const B=S.battle,fs=side==='me'?'op':'me',P=B[fs];if(P.active==null)return;const f=P.mons[P.active];
  const had=(f.vol||[]).some(v=>v==='partiallytrapped'||v==='trapped'||v==='octolock');
  f.vol=(f.vol||[]).filter(v=>v!=='partiallytrapped'&&v!=='trapped'&&v!=='octolock');
  if(had)addLog(`${fs==='me'?'自分':'相手'}の${nm(f.species)}: バインド・にげられない状態が解けた`);
}
// 交代できるか(交代はメガシンカより先なので、相手がこのターンにメガシンカしても、かげふみは次のターンから)
const canSwitchNow=side=>{const B=S.battle,fs=side==='me'?'op':'me',m=B[side].active==null?null:B[side].mons[B[side].active],f=B[fs].active==null?null:B[fs].mons[B[fs].active];
  return RU.canSwitch(side,m,fs,f);};
// 引っ込めたときの特性: さいせいりょく(HPが1/3回復)・しぜんかいふく(状態異常が治る)。toEv: HPの変化を渡す先(ターンの流れの計算用)
function switchOutFx(side,m,toEv){
  if(!m||m.hp<=0)return;
  const ab=knownAbility(side,m)||(side==='op'?likelyAbility('op',m):null),who=`${side==='me'?'自分':'相手'}の${nm(m.species)}`;
  if(ab==='regenerator'&&m.hp<1){if(toEv)toEv(1/3);else m.hp=Math.min(1,m.hp+1/3);addLog(`${who}: さいせいりょくで回復`);}
  if(ab==='naturalcure'&&m.status){m.status=null;addLog(`${who}: しぜんかいふくで状態異常が治った`);}
}
function useAction(kind,id){
  pushHist();
  const B=S.battle,me=B.me,a=me.mons[me.active],pv=B.pivot,forced=a.hp<=0||!!pv;B.sample=false;
  finishMyMove();
  if(kind==='recharge'){a.recharge=false;addLog(`自分: ${nm(a.species)}は反動で動けない`);advance();return {myKind:'none'};}
  if(kind==='move'){
    const pl=myPlan(a);addLog(`自分: ${nm(a.species)}の${mvn(id)}${pl?`(${nm(pl)}にメガシンカ)`:''}`);
    if(pl){a.species=pl;a.mega=true;a.typesNow=null;a.abilityNow=null;entryEffects('me',a,true);}
    // 溜める技: パワフルハーブがあればすぐ攻撃(ハーブはなくなる)
    const charged=RU.needsCharge(id,'me',a,B),noHerb=RU.needsCharge(id,'me',Object.assign({},a,{itemNow:null}),B);
    if(noHerb&&!charged&&myItem(a)==='powerherb'){a.itemNow=null;addLog('自分: パワフルハーブで すぐに攻撃');}
    a.used=a.used||[];if(!a.used.includes(id))a.used.push(id);a.last_move=id;B.pendingMove={mi:me.active,id,charged};
    advance();return {myKind:'move',myMove:id,charged};
  }
  const i=+id,n=me.mons[i];
  addLog(pv?(pv.forced?`自分: ${nm(n.species)}が引きずり出された`:`自分: ${nm(a.species)} → ${nm(n.species)}(${mvn(pv.move)}のあと)`):forced?`自分: ${nm(n.species)}を出した`:`自分: ${nm(a.species)} → ${nm(n.species)}に交代`);
  const pass=pv&&pv.move==='batonpass'?Object.assign({},a.boosts):null,sub=pv&&pv.move==='shedtail';
  if(a.hp>0)switchOutFx('me',a);releaseTraps('me');resetMon(a);me.active=i;n.seen=true;n.turns_in=forced?1:0;n.boosts=pass||{};n.vol=sub?['substitute']:[];n.last_move=null;
  hazardsOnEntry('me',n);entryEffects('me',n);
  if(pv){B.pivot=null;return null;}
  if(forced)return null;advance();return {myKind:'switch'};
}
function advance(){const B=S.battle;B.turn++;B.noMega=false;for(const s of['me','op']){const P=B[s];if(P.active!=null){const m=P.mons[P.active];if(m.hp>0)m.turns_in++;}}}
