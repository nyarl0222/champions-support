// 対戦の画面: 判断モデルに渡す形・おすすめ・相手の予想・表示
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 対戦: 判断モデルに渡す形にする ----------
function engineState(){
  const B=S.battle,tm=S.team;
  const me=B.me.mons.map((m,i)=>({nick:'m'+i,species:m.species,hp:m.hp,status:m.status,boosts:Object.assign({},m.boosts),moves:tm[m.slot].moves.filter(Boolean),ability:tm[m.slot].ability,mega:m.mega,vol:m.vol.slice(),turns_in:m.turns_in,last_move:m.last_move,fainted:m.hp<=0,seen:m.seen||i===B.me.active}));
  const op=B.op.mons.map((m,i)=>({nick:'o'+i,species:m.species,hp:m.hp,status:m.status,boosts:Object.assign({},m.boosts),moves:m.moves.slice(),ability:m.ability,mega:m.mega,vol:m.vol.slice(),turns_in:m.turns_in,last_move:m.last_move,fainted:m.hp<=0,seen:m.seen||i===B.op.active}));
  return{turn:B.turn,weather:B.weather,terrain:B.terrain,trickroom:B.trickroom,
    me:{mons:me,active:me[B.me.active],conds:Object.assign({},B.me.conds),teamsize:3},
    op:{mons:op,active:B.op.active==null?null:op[B.op.active],conds:Object.assign({},B.op.conds),teamsize:3}};
}
const fieldNow=()=>{const B=S.battle;return{weather:B.weather,terrain:B.terrain,trickroom:!!B.trickroom,meConds:Object.assign({},B.me.conds),opConds:Object.assign({},B.op.conds)};};
const myActive=()=>{const B=S.battle;return B.me.mons[B.me.active];};
const oppActive=()=>{const B=S.battle;return B.op.active==null?null:B.op.mons[B.op.active];};
// 相手の計算用の姿。types/abilityNow: 対戦中に変わったタイプ・特性、alliesDown: 倒れた味方の数、notChoice/notAV: 持っていないと分かった持ち物
const oppSpecLite=m=>({species:m.species,boosts:Object.assign({},m.boosts),status:m.status||'',hp:m.hp,item:m.item,itemGone:!!m.itemGone,ability:m.ability,abilityNow:m.abilityNow||null,types:m.typesNow||undefined,alliesDown:fainted('op'),notChoice:!!m.notChoice,notAV:!!m.notAV,
  proteanUsed:!!m.proteanUsed,flashFire:(m.vol||[]).includes('flashfire'),unburden:m.ability==='unburden'&&!!m.itemGone});
// このターンに動くときの相手の姿(メガシンカしそうならメガシンカ後)
function oppFormLite(m){const l=oppSpecLite(m),to=oppPlan(m);if(to){l.species=to;l.ability=null;l.abilityNow=null;l.types=undefined;l.item=sp(to).stone||K.stoneOf(to);l.itemGone=false;}return l;}

// 相手の型の推定(記録が変わったときだけ計算し直す)
const inferCache=new Map();
function inferOf(m){
  if(!m||!m.obs||!m.obs.length)return null;
  const key=JSON.stringify([m.species,m.item,m.ability,!!m.notChoice,!!m.notAV,m.obs]);
  if(!inferCache.has(key)){if(inferCache.size>40)inferCache.clear();
    const run=obs=>K.infer({species:m.species,item:m.item,ability:m.ability,notChoice:!!m.notChoice,notAV:!!m.notAV},obs.map(o=>Object.assign({},o)));
    let r=run(m.obs);
    // どの型とも合わないときは、合わない記録を1つ外して推定し直す(新しい記録から試す)
    if(!r.combos.length&&m.obs.length>1){for(let i=m.obs.length-1;i>=0;i--){const r2=run(m.obs.filter((_,j)=>j!==i));if(r2.combos.length){r=r2;r.dropped=i;break;}}}
    inferCache.set(key,r);}
  return inferCache.get(key);
}

// 特性・持ち物・技の条件(rules.js)に渡す、対戦の中の情報
const knownAbility=(side,m)=>{if(m.abilityNow)return m.abilityNow;const s=sp(m.species);if(side==='me'){const t=S.team[m.slot];return s.mega?s.ab[0]:(t&&t.ability)||null;}
  return m.ability||(s.mega||new Set(s.ab).size===1?s.ab[0]:null);};
const RULE_HOOKS={
  abilityOf:knownAbility,
  guessAbility:(side,m)=>likelyAbility(side,m)||sp(m.species).ab[0],
  itemOf:(side,m)=>side==='me'?myItem(m):(m.itemGone?null:m.item||null),
  setItem:(side,m,it)=>{if(side==='me')m.itemNow=it;else{m.item=it;m.itemGone=!it;}},
  swapItems:side=>{const me=myActive(),op=oppActive();if(!me||!op)return;const a=myItem(me),b=op.itemGone?null:op.item||null;me.itemNow=b;op.item=a;op.itemGone=!a;},
  log:t=>{if(t)addLog(t);}
};
const ruleCtx=(side)=>({user:side==='me'?myActive():oppActive(),foe:side==='me'?oppActive():myActive(),who:side==='me'?'あなた':'相手',foeWho:side==='me'?'相手':'あなた',condName:k=>CO[k]||k});
// 相手が今使えない技(であいがしら・ねこだましは出てすぐだけ、など)
function oppBlocked(op){
  const me=myActive();if(!op||!me)return[];
  const u=usageOf(op.species),list=[...new Set(op.moves.concat(u?u.moves.map(([k])=>k):[]))];
  const mv=Object.assign({},op,{moves:op.moves});
  return list.filter(k=>D.moves[k]&&!RU.check(k,'op',mv,me,S.battle).ok);
}
function myMoveLimits(){
  // 持ち物・状態・技の条件で、選べる技がしぼられる場合
  const me=myActive(),t=S.team[me.slot],it=myItem(me);let moves=t.moves.filter(Boolean);const why=[],notes={};
  const mm=Object.assign({},me,{moves:t.moves.filter(Boolean)});
  if(me.recharge)return{moves:[],why:['反動で動けないターン'],notes,recharge:true};
  const si=RU.sleepInfo(me);if(si)why.push(si.pWake>=1?'ねむり: このターンは必ず起きる':si.pWake>0?`ねむり: このターンに起きる確率 ${pctTxt(si.pWake)}(ねごと・いびき以外は起きたときだけ出る)`:'ねむり: このターンは起きない(ねごと・いびきだけ出る)');
  if(me.status==='frz')why.push('こおり: 1ターンに25%で溶ける(3ターン目には必ず溶ける)');
  if(me.lock&&moves.includes(me.lock.move)){moves=[me.lock.move];why.push(`${mvn(me.lock.move)}${me.lock.charge?'を溜めている':'で あばれている'}`);}
  if(CHOICE.has(it)&&me.last_move&&moves.includes(me.last_move)&&!me.lock){moves=[me.last_move];why.push(itn(it)+'で'+mvn(me.last_move)+'に固定');}
  if(me.vol.includes('encore')&&me.last_move&&moves.includes(me.last_move)){moves=[me.last_move];why.push('アンコールで'+mvn(me.last_move)+'に固定');}
  const nonStatus=x=>D.moves[x]&&D.moves[x].cat!=='Status';
  if(me.vol.includes('taunt')&&moves.some(x=>!nonStatus(x))){moves=moves.filter(nonStatus);why.push('ちょうはつで変化技なし');}
  if(it==='assaultvest'&&moves.some(x=>!nonStatus(x))){moves=moves.filter(nonStatus);why.push('とつげきチョッキで変化技なし');}
  const op=oppActive();
  moves=moves.filter(k=>{const r=RU.check(k,'me',mm,op,S.battle);if(!r.ok){why.push(`${mvn(k)}: ${r.why}`);return false;}if(r.note)notes[k]=r.note;return true;});
  return{moves,why,notes};
}
// 正確なダメージ計算に渡す場面。自分は正確な型、相手は見えた技・持ち物・特性と、記録から絞り込んだ型
function scenarioNow(lim,forced,switchIdx){
  const B=S.battle,me=myActive(),op=oppActive(),inf=inferOf(op);
  const mine=(m,act)=>{const t=S.team[m.slot],s=sp(m.species);return{species:m.species,hp:m.hp,status:m.status||null,boosts:Object.assign({},m.boosts),moves:t.moves.filter(Boolean),item:myItem(m),itemGone:false,ability:s.mega?s.ab[0]:t.ability,abilityNow:m.abilityNow||null,typesNow:m.typesNow||null,alliesDown:fainted('me'),set:{nature:t.nature||'serious',sp:Object.assign({},t.sp)},
    vol:(m.vol||[]).slice(),proteanUsed:!!m.proteanUsed,toxN:m.toxN||0,unburden:!!act&&t.ability==='unburden'&&!!t.item&&myItem(m)===null,
    canMega:!!t.mega&&!m.mega&&!megaUsed('me')&&!(act&&B.noMega),megaTo:t.mega||null};};
  // 計算に使う型: 記録からの絞り込みがあればそれ、なければ型の見込みのいちばん高い型の振り方
  const rep=oppRepSet(op,inf);
  const repIt=rep&&rep.item&&!(op.notChoice&&CHOICE.has(rep.item))?rep.item:null;
  const o={species:op.species,hp:op.hp,status:op.status||null,vol:(op.vol||[]).slice(),boosts:Object.assign({},op.boosts),moves:op.moves.slice(),item:op.item||repIt,abilityNow:op.abilityNow||null,typesNow:op.typesNow||null,alliesDown:fainted('op'),itemGone:!!op.itemGone,ability:op.ability||(rep&&rep.ability)||null,
    proteanUsed:!!op.proteanUsed,toxN:op.toxN||0,itemUnknown:!op.item&&!op.itemGone&&!repIt,unburden:op.ability==='unburden'&&!!op.itemGone,set:rep?{nature:rep.nature,sp:rep.sp}:null,canMega:!op.mega&&!megaUsed('op'),blocked:oppBlocked(op),locked:op.lock?op.lock.move:(CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&op.moves.includes(op.last_move)?op.last_move:null)};
  if(op.recharge)o.blocked=Object.keys(D.moves);
  const cands=[];if(!forced)lim.moves.forEach(id=>cands.push({kind:'move',id}));switchIdx.forEach((_,j)=>cands.push({kind:'switch',b:j}));
  // 相手の、これから出てきうるポケモン(見えている控え + まだ見えていない数。3匹選出)
  const shown=opShown(B),rest={seen:shown.filter(m=>m!==op&&m.hp>0).map(m=>m.species),unseen:Math.max(0,BRING-shown.length)};
  return{field:fieldNow(),me:{active:mine(me,true),bench:switchIdx.map(i=>mine(B.me.mons[i],false))},op:{active:o,rest},cands,forced,cv:(D.look||{}).cv||3};
}
// 相手の行動の予測: 上位勢をまねたモデルを、相手の立場で動かす
function oppPredict(){
  const B=S.battle,op=oppActive(),me=myActive();if(!op||!me||op.hp<=0||me.hp<=0)return null;
  try{
    const st=engineState();
    let moves=op.moves.slice();const u=usageOf(op.species);
    // 見えていない技: 型の見込みがあれば、その型で持っていそうな順(なければ使用率の順)
    const odds=CF.moveOdds({species:op.species,item:op.item,itemGone:op.itemGone,moves:op.moves,ability:op.ability,canMega:!op.mega&&!megaUsed('op')});
    const fill=odds?Object.keys(odds).sort((a,b)=>odds[b]-odds[a]):u?u.moves.map(x=>x[0]):[];
    for(const k of fill){if(moves.length>=4)break;if(!moves.includes(k)&&D.moves[k])moves.push(k);}
    if(op.recharge)return{list:[{kind:'none',name:'反動で動けない',p:1}],pSwitch:0,locked:null};
    const lockM=op.lock?op.lock.move:CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&op.moves.includes(op.last_move)?op.last_move:null;
    const bl=new Set(oppBlocked(op));moves=moves.filter(x=>!bl.has(x));
    if(lockM)moves=[lockM];
    if(op.vol.includes('taunt'))moves=moves.filter(x=>D.moves[x].cat!=='Status');
    if(!moves.length)return null;
    // 相手から見たこちら: 使った技だけが見えている
    st.op.active.moves=moves;
    st.me.mons.forEach((m,i)=>{m.moves=(B.me.mons[i].used||[]).slice();});
    const st2={turn:st.turn,weather:st.weather,terrain:st.terrain,trickroom:st.trickroom,me:st.op,op:st.me};
    const bench=canSwitchNow('op').ok?st.op.mons.filter(m=>m!==st.op.active&&!m.fainted&&m.seen):[],benchIdx=bench.map(m=>st.op.mons.indexOf(m));
    const inf=inferOf(op),rep=oppRepSet(op,inf);
    const oM=(m,act)=>({species:m.species,hp:m.hp,status:m.status||null,boosts:Object.assign({},m.boosts),moves:act?moves:m.moves.slice(),item:m.item||(act&&rep&&rep.item&&!(m.notChoice&&CHOICE.has(rep.item))?rep.item:null)||null,abilityNow:m.abilityNow||null,typesNow:m.typesNow||null,alliesDown:fainted('op'),itemGone:!!m.itemGone,ability:m.ability||(act&&rep&&rep.ability)||null,set:act&&rep?{nature:rep.nature,sp:rep.sp}:null,canMega:!m.mega&&!megaUsed('op'),locked:act?lockM:null,
      vol:(m.vol||[]).slice(),proteanUsed:!!m.proteanUsed});
    const myM={species:me.species,hp:me.hp,status:me.status||null,boosts:Object.assign({},me.boosts),moves:(me.used||[]).slice(),item:null,itemGone:false,ability:null,typesNow:me.typesNow||null,alliesDown:fainted('me'),set:null,canMega:!me.mega&&!megaUsed('me'),
      itemUnknown:!!myItem(me),proteanUsed:!!me.proteanUsed,vol:(me.vol||[]).slice()};
    const f=fieldNow();
    const scn={field:{weather:f.weather,terrain:f.terrain,trickroom:f.trickroom,meConds:f.opConds,opConds:f.meConds},me:{active:oM(op,true),bench:benchIdx.map(i=>oM(B.op.mons[i],false))},op:{active:myM},
      cands:moves.map(id=>({kind:'move',id})).concat(benchIdx.map((_,j)=>({kind:'switch',b:j}))),forced:false,cv:(D.look||{}).cv||3};
    let extra=null;try{const c=CF.features(scn);extra=c.cands.map(x=>Object.assign({},c.state,x));}catch(e){}
    const res=E.rankActions(st2,{forced:false,moves,switches:bench},extra);
    if(!res.length)return null;
    const mx=Math.max(...res.map(r=>r.score)),ex=res.map(r=>Math.exp(r.score-mx)),z=ex.reduce((a,b)=>a+b,0);
    const list=res.map((r,i)=>r.kind==='move'?{kind:'move',id:r.id,name:mvn(r.id),p:ex[i]/z}:{kind:'switch',species:r.mon.species,hp:r.mon.hp,name:'交代 → '+nm(r.mon.species),p:ex[i]/z}).sort((a,b)=>b.p-a.p);
    return{list,pSwitch:list.filter(x=>x.kind==='switch').reduce((a,x)=>a+x.p,0),locked:lockM?{item:op.item,move:lockM}:null};
  }catch(e){console.warn('oppPredict',e);return null;}
}
// 状況で威力が変わる技(アプリで分かる分だけ)。order: その技を出す側が先に動くか('first'/'last'/null)
// x.obs: ターンの結果の記録(このターンに能力を下げられた・先に攻撃を受けた、が分かる)
function bpFor(side,m,mid,order,x){
  x=x||{};const B=S.battle,mv=D.moves[mid];if(!mv||!m||!B)return 0;
  switch(mid){
    case 'ragefist':return m.hitN?Math.min(350,50+50*m.hitN):0;
    case 'lastrespects':{const f=fainted(side);return f?Math.min(300,50+50*f):0;}
    case 'stompingtantrum':case 'temperflare':return m.lastFailed?mv.bp*2:0;
    case 'lashout':return x.obs&&m.droppedTurn===B.turn?mv.bp*2:0;
    case 'payback':return order==='last'?mv.bp*2:order==='first'?mv.bp:0;
    case 'boltbeak':case 'fishiousrend':return order==='first'?mv.bp*2:order==='last'?mv.bp:0;
    case 'avalanche':case 'revenge':return x.obs?(x.hitFirst?mv.bp*2:mv.bp):0;
    case 'assurance':return x.obs&&x.foeHurt?mv.bp*2:0;
    case 'spitup':return m.stockpile?100*m.stockpile:0;
  }
  return 0;
}
// 相手が先に動くか(素早さで決まっているときだけ)
const opOrder=()=>{const s=LAST&&LAST.speed;if(!s)return null;const tr=s.trickroom;const mef=tr?(s.me<s.lo?1:s.me>s.hi?0:null):(s.me>s.hi?1:s.me<s.lo?0:null);return mef===1?'last':mef===0?'first':null;};
// 相手の先制技で倒される危険(見えた技と、使用率15%以上の先制技)
function prioWarnOf(){
  const me=myActive(),op=oppActive();if(!op||!me||me.hp<=0||op.hp<=0)return[];
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),cur=Math.round(me.hp*mx),L=oppFormLite(op),inf=inferOf(op),fld=fieldNow(),u=usageOf(op.species);
  if(fld.terrain==='psychicterrain'&&!sp(spec.species).types.includes('Flying'))return[];
  const cand=new Map();op.moves.forEach(m=>cand.set(m,{seen:true,share:1}));
  if(u&&op.moves.length<4)u.moves.forEach(([k,v])=>{if(!cand.has(k)&&v/u.n>=0.15)cand.set(k,{seen:false,share:v/u.n});});
  const lock=CHOICE.has(op.item)&&!op.itemGone&&op.last_move,bl=new Set(oppBlocked(op));
  const out=[];if(op.recharge)return out;
  for(const [m,x] of cand){const mv=D.moves[m];if(!mv||mv.cat==='Status'||!(mv.pri>0)||bl.has(m))continue;if(lock&&op.last_move!==m)continue;
    const rg=K.rangeFromOpp(L,spec,m,fld,inf,bpFor('op',op,m,opOrder()));if(rg&&rg[1]>0&&rg[1]>=cur)out.push({move:m,lo:rg[0],hi:rg[1],seen:x.seen,share:x.share});}
  return out;
}
const bd=(t,c)=>`<span class="bd ${c||''}">${t}</span>`;
function matchBar(L){
  const B=S.battle;if(!B)return '';
  let ord='';
  if(L&&L.speed){const s=L.speed,tr=s.trickroom;const f=tr?(s.me<s.lo?'me':s.me>s.hi?'op':null):(s.me>s.hi?'me':s.me<s.lo?'op':null);ord=f==='me'?'<span class="ord">先手</span>':f==='op'?'<span class="ord l">後手</span>':'<span class="ord u">先手?</span>';}
  const side=(x,isOp)=>{
    if(!x)return `<div class="ms"><span class="who2">${isOp?'相手':'自分'}</span><span class="note" style="margin:0">場のポケモンを選ぶ</span></div>`;
    const pl=isOp?oppPlan(x):myPlan(x),form=pl||x.species,mx=isOp?100:maxHPOf(S.team[x.slot],x.species);
    const pred=isOp&&L&&L.oppPred&&L.oppPred.list[0]?`<span class="mp">予想 ${esc(L.oppPred.list[0].name)} ${pctTxt(L.oppPred.list[0].p)}</span>`:'';
    const tags=stateTags(x);
    return `<button class="ms" data-act="panel" data-k="${isOp?'op':'me'}" data-scroll="1"><span class="who2">${isOp?'相手':'自分'} ${!isOp?ord:''}</span><span class="mn">${esc(nm(x.species))}${pl?` <small>→メガ</small>`:''}</span><span class="mt">${pl?types(form):typesNowHtml(x)}</span><span class="hpbar"><i style="width:${x.hp*100}%;background:${hpCol(x.hp)}"></i></span><span class="mh">${x.hp<=0?'ひんし':isOp?Math.round(x.hp*100)+'%':Math.round(x.hp*mx)+'/'+mx}</span>${tags.length?`<span class="mst">${esc(tags.join('・'))}</span>`:''}${pred}</button>`;};
  return side(oppActive(),true)+'<b class="vs">vs</b>'+side(myActive(),false);
}
function renderRecs(){
  const B=S.battle;
  if(!B){$('mbar').innerHTML='';$('recs').innerHTML='<div class="empty"><h2>対戦</h2><p class="note">「選出」で3匹を決めると始められます。</p><a class="btn pri" style="display:inline-flex;align-items:center;text-decoration:none" href="#pick">選出へ</a></div>'+recordsBox();return;}
  // どちらかの3匹がすべて倒れたら終わり。結果を自動で記録する(「1つ戻す」で取り消せる)
  if(!B.over){const o=battleOver(B);if(o){B.over=o;if(o!=='draw')saveRecord(o,true);save();}}
  if(B.over){renderResult(B);return;}
  if(B.op.active==null){$('mbar').innerHTML=matchBar(null);
    $('recs').innerHTML=`<div class="empty"><h2>相手の先発は?</h2><p class="note">場に出てきた相手のポケモンをタップしてください。</p><div class="chips">${B.op.mons.map((m,i)=>`<button class="chip pulse" data-act="act" data-s="op" data-i="${i}">${esc(nm(m.species))} ${types(m.species)}</button>`).join('')}</div></div>`;return;}
  if(B.op.mons[B.op.active].hp<=0){$('mbar').innerHTML=matchBar(null);
    $('recs').innerHTML=`<div class="empty"><h2>相手をたおしました</h2><p class="note">次に出てきた相手のポケモンをタップしてください。${opShown(B).length>=BRING?'(相手が出せるのは、もう見えた3匹だけです)':''}</p><div class="chips">${B.op.mons.map((m,i)=>opCanCome(B,m)?`<button class="chip pulse" data-act="act" data-s="op" data-i="${i}">${esc(nm(m.species))} ${types(m.species)}${m.seen?` <small>${Math.round(m.hp*100)}%</small>`:''}</button>`:'').join('')}</div><div class="row" style="margin-top:10px"><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button></div></div>`;return;}
  const st=engineState(),a=st.me.active,pivot=!!B.pivot&&!a.fainted,forced=a.fainted||pivot,lim=forced?{moves:[],why:[],notes:{}}:myMoveLimits();
  if(lim.recharge){$('mbar').innerHTML=matchBar(null);
    $('recs').innerHTML=`<div class="rhead"><h2>おすすめ</h2><div class="row"><span class="tn">ターン ${B.turn}</span><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button></div></div><div class="hero" style="--tc:var(--sub)"><div class="hn">反動で動けない</div><p class="note" style="margin:0">前のターンの${esc(mvn(myActive().last_move))}の反動で、このターンは動けません。相手の行動だけ入れてください。</p><div class="ha"><button class="btn pri big" data-act="use" data-k="recharge" data-id="">次へ(相手の行動を入れる)</button></div></div>`;return;}
  const cs=forced?{ok:true}:canSwitchNow('me');
  if(!cs.ok)lim.why.push(`交代できない(${cs.why})`);
  const cands={forced,moves:lim.moves,switches:cs.ok?st.me.mons.filter(m=>m!==a&&!m.fainted):[]};
  const swIdx=cands.switches.map(m=>st.me.mons.indexOf(m));
  let extra=null,cfs=null;
  try{cfs=CF.features(scenarioNow(lim,forced,swIdx));extra=cfs.cands.map(c=>Object.assign({},cfs.state,c));}catch(e){console.warn('calcfeat',e);extra=null;}
  let res=E.rankActions(st,cands,extra);
  // 1ターン先の試算(相手の技の選び方を見込んだ、1ターン後のHP差の期待値)を足す
  let look=null,det=null;
  try{det=CF.lookahead(scenarioNow(lim,forced,swIdx),(D.look||{}).tau||30,true);look=det.values;}catch(e){console.warn('lookahead',e);}
  const lw=(D.look||{}).w||0;
  res.forEach((r,i)=>{r.oi=i;r.cf=extra?extra[i]:null;r.look=look?look[i]:null;r.lookTerm=look&&lw?lw*look[i]/100:0;r.score+=r.lookTerm;});
  // 2ターン目の見込み(交代先が次のターンに有利か。ひんしのあとは、出てすぐの1ターンを戦ったときの見込み)
  const w2=(D.look||{}).w2||0;let look2=null;
  if(w2){try{look2=CF.lookahead2(scenarioNow(lim,forced,swIdx),(D.look||{}).tau||30,{v:(D.look||{}).l2v||1});}catch(e){console.warn('lookahead2',e);}}
  if(look2)res.forEach((r,i)=>{r.look2=look2[i];r.look2Term=w2*look2[i]/100;r.score+=r.look2Term;});
  // 自己対戦で学んだ勝率モデル(毎晩、今の方針に勝ち越したときだけ入れ替わる)
  // ふいうちの失敗・設置技の価値と、最後の1匹どうしの勝率(重みが0でも、見込みとして表示する)
  const scn0=scenarioNow(lim,forced,swIdx);
  try{let pFail=null;if(lim.moves.some(x=>x==='suckerpunch')){const pr=oppPredict();if(pr)pFail=pr.pSwitch+pr.list.filter(x=>x.kind==='move'&&D.moves[x.id]&&D.moves[x.id].cat==='Status').reduce((a,x)=>a+x.p,0);}
    const tc=CF.tactics(scn0,{pFail}),tw=(D.look||{}).wt||0;res.forEach((r,i)=>{r.tac=tc.why[i];r.tacTerm=tw*tc.values[i]/100;r.score+=r.tacTerm;});}catch(e){console.warn('tactics',e);}
  try{const eg=CF.endgame(scn0);if(eg){const terms=CF.endgameTerms(eg,(D.look||{}).we||0);res.forEach((r,i)=>{r.egP=eg.p[i];r.egTerm=terms?terms[i]:0;r.score+=r.egTerm;});}}catch(e){console.warn('endgame',e);}
  // 一撃で倒せる確率(相手の型の見込みの、いちばん多い振り方で)
  let koA=null,koO=null;try{koA=CF.spec(CF.form(scn0.me.active));koO=CF.spec(CF.form(scn0.op.active));}catch(e){}
  res.forEach(r=>{if(r.kind!=='move'||!koA||!koO)return;const m=D.moves[r.id];if(!m||m.cat==='Status')return;try{const h=CF.hit(koA,koO,r.id,scn0.field,true);if(h)r.koP=h.ko;}catch(e){}});
  let wt=null;try{wt=E.winTerms(res,look);}catch(e){console.warn('winTerms',e);}
  // 勝率モデルの重みが0の夜(毎晩の自己対戦で「使わない方が勝てる」と決めたとき)は、勝率の見込みも出さない
  if(wt&&D.rl&&D.rl.w>0)res.forEach((r,i)=>{r.winP=wt[i].p;r.winTerm=wt[i].term;r.score+=r.winTerm;});
  // 行動の差のモデル(候補ごとに最後まで打って測った勝ちやすさの差を学んだもの)
  let at=null;try{at=E.advTerms?E.advTerms(res,look):null;}catch(e){console.warn('advTerms',e);}
  if(at)res.forEach((r,i)=>{r.adv=at[i].adv;r.advTerm=at[i].term;r.score+=r.advTerm;});
  if(!res.length){$('recs').innerHTML='<h2>おすすめ</h2><p class="note">選べる行動がありません。</p>';return;}
  const mx=Math.max(...res.map(r=>r.score));
  const ex=res.map(r=>Math.exp(r.score-mx)),z=ex.reduce((x,y)=>x+y,0);
  res=res.map((r,i)=>Object.assign(r,{p:ex[i]/z})).sort((x,y)=>y.score-x.score);
  const me=myActive(),op=oppActive(),inf=inferOf(op),fld=fieldNow(),mySpec=myFormSpec(me),opLite=oppFormLite(op),myPl=myPlan(me),opPl=oppPlan(op);
  const opS=sp(opLite.species),opAb=opLite.abilityNow||(opS.mega?opS.ab[0]:op.ability),opT=(opLite.types||opS.types).filter(t=>t!=='???');
  const close=res[1]&&res[0].p-res[1].p<0.12;
  // 候補ごとの表示
  const info=res.map((r,i)=>{
    const o={col:'var(--sub)',name:'',badges:[],meta:[]};
    if(r.kind==='move'){const m=D.moves[r.id];o.col=TC[m.type]||o.col;o.name=`${esc(mvn(r.id))} ${tchip(m.type)}`;
      if(m.cat!=='Status'){
        const rg=K.rangeVsOpp(mySpec,opLite,r.id,fld,inf,bpFor('me',me,r.id,r.cf?(r.cf.cf_first===1?'first':r.cf.cf_first===0?'last':null):null)),hpP=op.hp*100,n=(rg&&rg.notes)||[];
        if(rg&&rg.hi>0){r.range=[rg.lo,rg.hi];r.notes=n.map(x=>x==='balloon'?'ふうせんを持っていれば地面技は効きません':x==='sash'?'きあいのタスキなら満タンから1回は耐えられます':'がんじょうなら満タンから1回は耐えられます');}
        const e=X.eff(m.type,opT,opAb);
        if(rg&&rg.hi<=0&&!n.includes('balloon'))o.badges.push(bd('効果なし','nv'));
        else{
          if(e>=4)o.badges.push(bd('4倍','se'));else if(e>=2)o.badges.push(bd('抜群','se'));else if(e>0&&e<1)o.badges.push(bd('いまひとつ','nv'));
          if(rg&&rg.hi>0){const hl=Explainer.hitsLabel(rg.lo,rg.hi,hpP);if(hl)o.badges.push(bd(hl,/1発/.test(hl)?'ko':''));
            o.meta.push(`相手のHP <b>${Math.floor(rg.lo)}〜${Math.ceil(rg.hi)}%</b>`);
            // 吸収(回復する攻撃技)・反動・バインド
            const fx=RU.fx(r.id),myMx=maxHPOf(S.team[me.slot],me.species),opMx=opMaxEst(op),myCur=Math.round(me.hp*myMx);
            const hpOf=pct=>Math.min(pct,hpP)/100*opMx;
            // 吸収技・かいがらのすず: 与えたダメージから回復(吸収は四捨五入、おおきなねっこはそのあと1.3倍。ヘドロえきなら逆にダメージ)
            const sbell=myItem(me)==='shellbell';
            if(fx.drain||sbell){const ooze=fx.drain&&knownAbility('op',op)==='liquidooze',big=myItem(me)==='bigroot',hb=(me.vol||[]).includes('healblock');
              const dr=x=>{if(!fx.drain)return 0;let a=Math.max(1,Math.round(hpOf(x)*fx.drain));if(big)a=pkr(a*5324/4096);return a;},sbv=x=>sbell?Math.max(1,Math.floor(hpOf(x)/8)):0;
              const tag=fx.drain?'回復':'かいがらのすず';
              if(hb)o.meta.push('かいふくふうじで回復しない');
              else if(ooze){o.meta.push(`ヘドロえきで <b>−${dr(rg.lo)}〜${dr(rg.hi)}</b>`);if(sbell)o.meta.push(`かいがらのすず +${sbv(rg.lo)}〜${sbv(rg.hi)}`);}
              else{const miss=myMx-myCur,l0=dr(rg.lo)+sbv(rg.lo),h0=dr(rg.hi)+sbv(rg.hi),lo=Math.min(miss,l0),hi=Math.min(miss,h0);
                // 回復はHPが減った分まで。相手より後に動いて攻撃を受けていれば、受けた分だけ多く回復できる
                const late=!(r.cf&&r.cf.cf_first===1)&&h0>hi?`(後に動いて攻撃を受けていれば 最大 +${h0})`:'';
                o.meta.push(miss<=0?`${tag} なし(HPが満タン)${late}`:`${tag} <b>+${lo===hi?lo:lo+'〜'+hi}</b>${late}`);if(fx.drain&&(miss>0||late))o.badges.push(bd('回復'));}}
            if(fx.recoil&&knownAbility('me',me)!=='rockhead'&&knownAbility('me',me)!=='magicguard'){const h=x=>Math.max(1,Math.round(hpOf(x)*fx.recoil));o.meta.push(`反動 −${h(rg.lo)}〜${h(rg.hi)}`);}
            if(m.vol==='partiallytrapped'&&!(op.vol||[]).includes('partiallytrapped'))o.meta.push(`バインド: 4〜5ターン 毎ターン${myItem(me)==='bindingband'?'1/6':'1/8'}・交代できなくする${RU.types(op).includes('Ghost')?'(ゴーストは交代できる)':''}`);
            if((n.includes('sash')||n.includes('sturdy'))&&rg.lo>=hpP)o.badges.push(bd(n.includes('sash')?'タスキなら耐える':'がんじょうなら耐える','warn'));}
          else if(!rg)o.meta.push(`相手のHP 約<b>${Math.round(r.row.mv_dmg*100)}%</b>`);
          if(n.includes('balloon'))o.badges.push(bd('ふうせんなら無効','warn'));
        }
      }else o.meta.push('変化技');
      if(m.pri>0)o.badges.push(bd('先制'));
      if(lim.notes&&lim.notes[r.id]){o.badges.push(bd('条件つき','warn'));o.meta.push(esc(lim.notes[r.id]));}
      if(r.cf&&r.cf.cf_first===1&&!(m.pri>0))o.meta.push('先に動ける');else if(r.cf&&r.cf.cf_first===0)o.meta.push('相手が先');else if(r.cf&&r.cf.cf_first===0.5)o.meta.push('同じ速さ');
      if(r.row.mv_redundant)o.badges.push(bd('効果が薄い','nv'));
    }else{const mi=st.me.mons.indexOf(r.mon);o.name=`${forced?'':'交代 → '}${esc(nm(r.mon.species))}`;r.mi=mi;
      const c=r.cf;
      if(c&&!Number.isNaN(c.cf_sw_in)){
        o.meta.push(`受ける 最大<b>${Math.round(c.cf_sw_in)}%</b>`,`与える 最大<b>${Math.round(c.cf_sw_out)}%</b>`,c.cf_sw_first===1?'先に動ける':c.cf_sw_first===0?'相手が先':'同じ速さ');
        if(c.cf_sw_in_ko>=1)o.badges.push(bd('出た直後に倒される','warn'));else if(c.cf_sw_in_ko>0)o.badges.push(bd(`倒される確率 ${Math.round(c.cf_sw_in_ko*100)}%`,'warn'));
        if(c.cf_sw_out_ko>=1)o.badges.push(bd('次に倒せる','se'));
      }else o.meta.push(`受ける 約<b>${Math.round(r.row.sw_threat_in*100)}%</b>`,`与える 約<b>${Math.round(r.row.sw_offense*100)}%</b>`);
    }
    if(r.look!=null&&Number.isFinite(r.look))o.meta.push(`1ターン後 <b>${r.look>=0?'+':''}${Math.round(r.look)}</b>`);
    if(r.kind==='switch'&&r.look2!=null&&Number.isFinite(r.look2))o.meta.push(`次のターン <b>${r.look2>=0?'+':''}${Math.round(r.look2)}</b>`);
    // 一撃で倒せる確率: 乱数のとき(相手の振り方の幅で、倒せるかどうかが分かれるときも)
    if(r.koP!=null&&(r.koP>0&&r.koP<1||r.range&&r.range[0]<op.hp*100&&r.range[1]>=op.hp*100))o.meta.push(`一撃で倒せる確率 <b>${Math.round(r.koP*100)}%</b>${r.koP>0&&r.koP<1?'':'(いちばん多い振り方なら)'}`);
    if(r.tac&&r.tac.kind==='sucker')o.meta.push(`失敗する見込み <b>${Math.round(r.tac.pFail*100)}%</b>(相手が交代・変化技)`);
    if(r.tac&&r.tac.kind==='hazard')o.meta.push(`これから出てくる相手${r.tac.n}匹に 合計 約<b>${Math.round(r.tac.v/0.7)}%</b>`);
    if(r.egP!=null&&Number.isFinite(r.egP))o.meta.push(`最後の1匹どうしの勝率 <b>${Math.round(r.egP*100)}%</b>`);
    if(r.winP!=null&&Number.isFinite(r.winP))o.meta.push(`自己対戦の勝率 <b>${Math.round(r.winP*100)}%</b>`);
    if(r.adv!=null&&Number.isFinite(r.adv)&&Math.abs(r.adv)>=0.01)o.meta.push(`最後まで打った試しでの差 <b>${r.adv>=0?'+':''}${Math.round(r.adv*100)}%</b>`);
    return o;
  });
  const useBtn=(r,cls,label)=>`<button class="btn ${cls}" data-act="use" data-k="${r.kind}" data-id="${r.kind==='move'?esc(r.id):r.mi}">${label}</button>`;
  const t0=res[0],i0=info[0];
  if(close)i0.badges.push(bd('迷いどころ','warn'));
  const megaChip=!forced&&S.team[me.slot].mega&&!me.mega&&!megaUsed('me')?`<button class="chip ${B.noMega?'':'on'}" data-act="nomega">${B.noMega?'メガシンカしない':'メガシンカする'}</button>`:'';
  const hero=`<div class="hero" style="--tc:${i0.col}"><div class="hrow"><span>${forced?'次に出すなら':'おすすめ'}</span><span>おすすめ度 <b>${Math.round(t0.p*100)}%</b></span></div>
    <div class="hn">${i0.name}</div>${i0.badges.length?`<div class="hb">${i0.badges.join('')}</div>`:''}<div class="hm">${i0.meta.map(x=>`<span>${x}</span>`).join('')}</div>
    <div class="hm"><button class="setline" data-act="panel" data-k="op" data-scroll="1">相手の型: <b>${inf&&inf.combos.length?`記録${op.obs.length}件から推定して計算中`:inf?'記録と合わない(幅で計算中)':'まだ記録なし(無振り〜特化の幅で計算中)'}</b>${opPl?`・${esc(nm(opPl))}の見込み`:''}</button></div>
    <div class="ha">${useBtn(t0,'pri big',forced?'これを出した':'これにした')}<button class="btn big" data-act="why" data-i="0">なぜ?</button></div>${megaChip?`<div class="chips">${megaChip}<span class="note" style="margin:0">${B.noMega?'このターンはメガシンカしない計算':'メガシンカ後の姿で計算'}</span></div>`:''}</div>`;
  const alts=res.slice(1).map((r,j)=>{const o=info[j+1];return `<div class="alt" style="--tc:${o.col}"><div class="ak">${j+2}</div><div class="am"><div class="an">${o.name} <small>${Math.round(r.p*100)}%</small></div><div class="ab">${o.badges.join('')}${o.meta.map(x=>`<span>${x}</span>`).join('')}</div></div>${useBtn(r,'sm','これ')}<button class="why" data-act="why" data-i="${j+1}" aria-label="なぜ?">?</button></div>`;}).join('');
  // 「AIに聞く」用に、今の判断の中身を残しておく
  res.forEach(r=>{r.name=r.kind==='move'?mvn(r.id):(forced?'':'交代 → ')+nm(r.mon.species);r.key=Explainer.kata(r.kind==='move'?mvn(r.id):nm(r.mon.species));});
  const myT=S.team[me.slot],mxHP=maxHPOf(myT,me.species),bm=B.me.mons.find(m=>m!==me&&m.hp>0&&S.team[m.slot].mega);
  const pw=forced?[]:prioWarnOf(),pred=oppPredict();
  LAST={cands:res,detail:det,forced,fld,valTop1:D.valTop1,oppPred:pred,prioWarn:pw,
    me:{name:nm(myPl||me.species),base:me.species,species:myPl||me.species,plan:myPl,isMega:!!me.mega,teamMega:myT.mega||null,megaUsed:megaUsed('me'),noMega:!!B.noMega,benchMega:bm&&!megaUsed('me')?S.team[bm.slot].mega:null,
      ability:myT.ability,spec:mySpec,specBase:slotSpec(myT,me),cur:Math.round(me.hp*mxHP),mx:mxHP,moves:myT.moves.filter(Boolean)},
    op:{name:nm(op.species),formName:nm(opPl||op.species),species:op.species,plan:opPl,planP:oppMegaP(op),isMega:!!op.mega,megaUsed:megaUsed('op'),
      benchMega:megaUsed('op')?null:B.op.mons.filter(m=>m!==op&&m.hp>0&&oppPlan(m)).map(m=>oppPlan(m)),
      ability:op.ability,lite:opLite,liteBase:oppSpecLite(op),inf,infSummary:inf?K.summarize(inf):null,obs:op.obs||[],moves:op.moves.slice(),hp:op.hp},
    opOthers:B.op.mons.filter(m=>m!==op).map(m=>({species:m.species,hp:m.hp,seen:!!m.seen,fainted:m.hp<=0})),
    speed:speedInfo(mySpec,op,inf,fld),threats:threatsData(),inferHtml:inferSummary(op),sash:me.hp>=1&&(myItem(me)==='focussash'||mySpec.ability==='sturdy')};
  $('mbar').innerHTML=matchBar(LAST);
  const banners=[];
  if(B.intimAsk&&B.intimAsk===op.species&&!op.ability)banners.push(`<div class="banner">相手の${esc(nm(op.species))}の特性は「いかく」だった?<div class="chips" style="margin-top:6px"><button class="chip" data-act="intim" data-v="1">いかくされた(こうげき−1)</button><button class="chip" data-act="intim" data-v="0">されていない</button></div></div>`);
  if(inf&&inf.combos&&!inf.combos.length)banners.push('<div class="banner">記録に合う相手の型が見つかりません。「相手」の「型の推定」から、入れまちがいの記録を消してください(それまでは型が分からない前提で計算します)。</div>');
  if(pw.length)banners.push(`<div class="banner">相手の先制技に注意: ${pw.map(x=>`${esc(mvn(x.move))} ${x.lo}〜${x.hi}`).join('、')}(残りHP ${Math.round(me.hp*mxHP)})</div>`);
  $('recs').innerHTML=`<div class="rhead"><h2>${pivot?(B.pivot.forced?'入れ替わって出てきたポケモン':'交代先'):forced?'次に出すポケモン':'おすすめ'}</h2><div class="row"><span class="tn">ターン ${B.turn}</span><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button><button class="btn sm" data-act="endgame">終える</button></div></div>${B.sample?'<p class="note">見本の場面です。「新しい対戦」か選出から始めると消えます。</p>':''}${pivot?`<p class="note"><b>${esc(B.pivot.forced?'相手の技で入れ替えられました。出てきたポケモンを選んでください。':mvn(B.pivot.move||'')+'のあとに交代するポケモンを選んでください。')}</b></p>`:''}${lim.why.length?`<p class="note"><b>${esc(lim.why.join(' ・ '))}</b></p>`:''}${banners.join('')}${hero}<div class="alts">${alts}</div>
   <details class="about"><summary>このおすすめの見方</summary><p class="note">「これにした」を押すと、そのターンの結果を入れる画面が出ます(入れると相手の型を絞り込みます)。メガシンカできるポケモンは、技を選んだターンにメガシンカする前提で、メガシンカ後のタイプ・特性・素早さで計算します。技のダメージ範囲は${inf&&inf.combos.length?'記録から絞り込んだ相手の型':'相手が「無振り〜特化」のどれでも、よく使われる持ち物も含めて'}計算しています。「確定2発」などは、今の相手の残りHPを何回で削りきれるかです。交代先の「受ける」は、相手の見えた技(足りない分は上位勢がよく使う技)で一番大きいもので、設置技のダメージも含みます。おすすめ度は、上位勢(レート${D.meta&&D.meta.minRating||1250}以上)のリプレイから学んだモデルが、正確なダメージ計算・行動順・交代先の被ダメージと、判明した相手の技・持ち物・特性・型をすべて使って出した点数に、1ターン先の試算を足したものです。検証では${Math.round(D.valTop1*100)}%の場面で上位勢と同じ行動を選びました。上の「予想」は、同じモデルを相手の立場で動かした、相手の行動の見込みです。</p></details>`;
}
function stepper(side,k,v){return `<div class="stp"><span>${BO[k]}</span><button data-act="boost" data-s="${side}" data-k="${k}" data-d="-1" aria-label="${BO[k]}を下げる">−</button><b>${v>0?'+'+v:v}</b><button data-act="boost" data-s="${side}" data-k="${k}" data-d="1" aria-label="${BO[k]}を上げる">＋</button></div>`;}

// 会話用: 素早さの比較
function speedInfo(mySpec,op,inf,fld){
  try{
    const B=S.battle,me=K.speed(mySpec,fld,B.me.conds),L=oppFormLite(op),Ls=sp(L.species);
    const sm=inf&&inf.combos.length?K.summarize(inf).stats.spe:null;
    const mk=(spv,nat,item)=>K.speed({species:L.species,nature:nat,sp:{spe:spv},item:item||null,ability:Ls.mega?Ls.ab[0]:op.ability,boosts:op.boosts,status:op.status||''},fld,B.op.conds);
    const eff=sm?[...sm.eff]:['0','+'];
    const lo=mk(sm?sm.min:0,eff.includes('-')?'brave':'serious',L.itemGone?null:L.item),hi=mk(sm?sm.max:32,eff.includes('+')?'timid':'serious',L.itemGone?null:L.item);
    const scarf=!L.item&&!Ls.mega?mk(sm?sm.max:32,eff.includes('+')?'timid':'serious','choicescarf'):null;
    const notes=[];if(sp(mySpec.species).mega&&!myActive().mega)notes.push('メガシンカ後');if(mySpec.item==='choicescarf')notes.push('こだわりスカーフ込み');if(B.me.conds.tailwind)notes.push('おいかぜ込み');if((mySpec.boosts||{}).spe)notes.push('能力変化込み');
    return{me,lo,hi,scarf,known:!!sm,trickroom:!!B.trickroom,meNote:notes.join('・'),note:'特性(すいすい等)は、分かっているときだけ反映しています。'};
  }catch(e){return null;}
}
// 会話用: 相手の技で受けるダメージ
function threatsData(){
  const me=myActive(),op=oppActive();if(!op||me.hp<=0)return [];
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),inf=inferOf(op),fld=fieldNow(),L=oppFormLite(op);
  const bl=new Set(oppBlocked(op));if(op.recharge)return[];
  return op.moves.filter(id=>D.moves[id]&&D.moves[id].cat!=='Status'&&!bl.has(id)).map(id=>{const rg=K.rangeFromOpp(L,spec,id,fld,inf,bpFor('op',op,id,opOrder()));return rg?{name:mvn(id),lo:rg[0],hi:rg[1],loP:Math.floor(rg[0]/mx*100),hiP:Math.ceil(rg[1]/mx*100)}:null;}).filter(Boolean);
}
// 会話用: 相手の型のまとめ
function inferSummary(m){
  const post=oppSetGuess(m),g=post?`<p>型の見込み: ${post.filter((x,i)=>i===0||x.p>=0.05).slice(0,3).map(x=>`${esc(setLabel(x.set))} ${pctTxt(x.p)}`).join('、')}(上位勢の持ち物と技の組み合わせから)</p>`:'';
  return g+inferSummary0(m);
}
function inferSummary0(m){
  const inf=inferOf(m),u=usageOf(m.species);
  if(!inf){const it=u&&u.nItem?u.items.slice(0,3).map(([k,v])=>`${itn(k)} ${pctTxt(v/u.nItem)}`).join('、'):'';
    const sd=CF.stdSet(m.species),N=D.natures[sd.nature],sdTxt=`${N?N.ja:sd.nature}・${['hp','atk','def','spa','spd','spe'].filter(k=>sd.sp[k]).map(k=>({hp:'H',atk:'A',def:'B',spa:'C',spd:'D',spe:'S'})[k]+sd.sp[k]).join(' ')}`;
    return `<p>${esc(nm(m.species))}の記録がまだないので、よくある振り方(${esc(sdTxt)})として計算しています。「これにした」のあとにターンの結果を入れると、型を絞り込みます。</p>${it?`<p>よく持たせている持ち物: ${esc(it)}</p>`:''}`;}
  const sm=K.summarize(inf);
  if(!sm.ok)return '<p>記録に当てはまる型が見つかりません。記録のまちがいや、計算に入っていない効果の可能性があります。</p>';
  const lines=['hp','atk','def','spa','spd','spe'].filter(k=>sm.stats[k]).map(k=>{const o=sm.stats[k];const eff=k==='hp'?'':'(性格 '+[...o.eff].map(e=>e==='+'?'↑':e==='-'?'↓':'補正なし').join('/')+')';return `<li>${SLN[k]}: 能力ポイント ${o.min}〜${o.max}${eff}</li>`;}).join('');
  return `<p>${esc(nm(m.species))}の型(記録 ${sm.n}件から):</p><ul>${lines}<li>持ち物: ${esc(sm.items.map(x=>x==='_none'?'補正のない持ち物':itn(x)).join(' / '))}</li></ul>`;
}
// 相手の型の推定の表示
function inferBox(m){
  const inf=inferOf(m),u=usageOf(m.species);
  const share=it=>{if(!u||!u.nItem)return '';const f=u.items.find(([k])=>k===it);return f?` <small>(使用率 ${pctTxt(f[1]/u.nItem)})</small>`:'';};
  const inf0=inferOf(m);
  const obs=(m.obs||[]).map((o,i)=>{let t;
    if(o.kind==='def')t=`自分の${esc(mvn(o.move))}: 相手 ${o.before}% → ${o.after}%`;
    else if(o.kind==='off')t=`相手の${esc(mvn(o.move))}: 自分 ${o.before} → ${o.after}`;
    else t=o.first==='op'?'相手が先に動いた':'自分が先に動いた';
    if(o.crit)t+='(急所)';if(o.opItem&&o.opItem!=='_none')t+=`(${esc(itn(o.opItem))})`;if(o.endured)t+='(耐えた)';
    if(inf0&&inf0.dropped===i)t=`<s>${t}</s> <b class="warn" style="font-size:12px">ほかの記録と合わないので使っていません</b>`;
    return `<div class="obs"><span>${t}</span><button class="btn sm" data-act="delobs" data-i="${i}" aria-label="この記録を消す">消す</button></div>`;}).join('');
  let body='<p class="note">「これにした」のあとにターンの結果を入れるか、下のボタンで記録すると、性格・能力ポイント・持ち物を絞り込みます。</p>';
  if(inf){
    const sm=K.summarize(inf);
    if(!sm.ok)body='<p class="warn">当てはまる型が見つかりません。記録のまちがい、天気や壁・能力変化の入れ忘れ、計算に入っていない効果の可能性があります。記録を1つずつ消して確かめてください。</p>';
    else{
      // 能力ごとに「どう振っていそうか」をひとことで。まだ絞れていない能力は薄く出す
      const lines=['hp','atk','def','spa','spd','spe'].filter(k=>sm.stats[k]).map(k=>{const o=sm.stats[k];
        const tags=[];
        if(k==='hp'){if(o.pts.has('0:32'))tags.push('振り切り');if(o.pts.has('0:0'))tags.push('無振り');}
        else{if(o.pts.has('+:32'))tags.push('特化');if(o.pts.has('0:32'))tags.push('準特化');if(o.pts.has('0:0')||o.pts.has('+:0')||o.pts.has('-:0'))tags.push('無振り');}
        const open=o.min===0&&o.max===32&&(k==='hp'||o.eff.size>=2);
        const head=open?'まだ分からない':tags.length&&tags.length<=2&&o.max-o.min<=8?tags.join('か'):`能力ポイント ${o.min}〜${o.max}`;
        const eff=k==='hp'?'':[...o.eff].map(e=>e==='+'?'上がる':e==='-'?'下がる':'補正なし');
        const sub=[open||head.startsWith('能力ポイント')?'':`能力ポイント ${o.min}〜${o.max}`,eff.length?`性格: ${eff.join('か')}`:''].filter(Boolean).join('・');
        return `<div class="infr${open?' dim':''}"><span>${SLN[k]}</span><b>${head}</b>${sub?`<small>${sub}</small>`:''}</div>`;}).join('');
      const items=sm.items.slice().sort((a,b)=>{const g=x=>{if(!u||!u.nItem)return 0;const f=u.items.find(([k])=>k===x);return f?f[1]:0;};return g(b)-g(a);}).map(x=>x==='_none'?'補正のない持ち物':esc(itn(x))+share(x));
      const ab=sm.abil.length>1?`<div class="infr"><span>特性</span><b>${sm.abil.map(a=>esc(D.abilityJa[a]||a)).join(' か ')}</b></div>`:'';
      const rep=CF.repSet(m.species,inf),N=rep&&D.natures[rep.nature];
      const repTxt=rep?`${esc(N?N.ja:rep.nature)}・${['hp','atk','def','spa','spd','spe'].filter(k=>rep.sp[k]).map(k=>({hp:'H',atk:'A',def:'B',spa:'C',spd:'D',spe:'S'})[k]+rep.sp[k]).join(' ')}${rep.item?`・${esc(itn(rep.item))}`:''}`:'';
      body=`${repTxt?`<p style="margin:4px 0 8px">計算に使っている型: <b>${repTxt}</b></p>`:''}${lines}<div class="infr"><span>持ち物</span><b>${items.join(' / ')}</b></div>${ab}<p class="note">記録に合う型の範囲です。「特化」は32振り+性格で上昇、「準特化」は32振りで補正なし。計算には、この中で標準にいちばん近い型を使っています。</p>`;
    }
  }
  return `<h4>能力の絞り込み${m.obs&&m.obs.length?`(記録 ${m.obs.length}件)`:''}</h4>${body}
   <div class="chips" style="margin:6px 0"><button class="chip" data-act="rec" data-k="def">自分の攻撃を記録</button><button class="chip" data-act="rec" data-k="off">相手の攻撃を記録</button><button class="chip" data-act="rec" data-k="spe">行動順を記録</button></div>${obs}`;
}
// 相手の型の見込み: 型(メガ・物理・特殊…)ごとに、どれくらいありそうか、持ち物・技・振り方(全プレイヤーの使用率の統計か、対戦の記録から)
const SET_KIND={phys:'物理型',spec:'特殊型',mixed:'両刀型(物理と特殊)',support:'補助技中心'};
const setLabel=k=>k.mega?`${nm(k.mega)}`:(SET_KIND[k.key]||k.key);
function setBox(m){
  const post=oppSetGuess(m);if(!post)return usageBox(m);
  const seen=new Set(m.moves),tot=post.reduce((a,x)=>a+x.set.n,0);
  const top=post.filter((x,i)=>i===0||x.p>=0.05).slice(0,3);
  const cards=top.map((x,i)=>{const k=x.set;
    // 使い方から持っていないと分かった持ち物(違う技を続けて使った → こだわりではない、など)は消し線
    const gone=it=>(m.notChoice&&CHOICE.has(it))||(m.notAV&&it==='assaultvest');
    const items=k.nItem?k.items.slice(0,3).map(([it,c])=>gone(it)?`<s>${esc(itn(it))} ${pctTxt(c/k.nItem)}</s>`:`${esc(itn(it))} ${pctTxt(c/k.nItem)}`).join(' / '):'まだ見えていない';
    const spr=(k.spreads||[]).slice(0,2).map(([nat,v,c])=>{const N=D.natures[nat];return `${esc(N?N.ja:nat)} ${['H','A','B','C','D','S'].map((l,j)=>v[j]?l+v[j]:'').filter(Boolean).join(' ')} ${pctTxt(c/k.n)}`;}).join(' / ');
    const mv=k.moves.map(([id,c])=>{const f=c/k.n;if(!D.moves[id])return '';if(seen.has(id))return `<span class="chip on">✓ ${esc(mvn(id))}</span>`;
      return f>=0.08?`<button class="chip" data-act="umove" data-id="${esc(id)}">${esc(mvn(id))} <small>${pctTxt(f)}</small></button>`:'';}).join('');
    return `<div class="setc${i===0?' best':''}"><div class="sh"><b>${esc(setLabel(k))}</b><span>${pctTxt(x.p)}</span></div>
      <div class="meter"><i style="width:${(x.p*100).toFixed(0)}%;background:${i===0?'var(--acc)':'var(--sub)'}"></i></div>
      <p class="note" style="margin:6px 0 4px">持ち物${k.src==='stats'||k.src==='ingame'?'':'(見えた分)'}: ${items}</p>${spr?`<p class="note" style="margin:0 0 4px">振り方: ${spr}</p>`:''}<div class="chips">${mv}</div></div>`;}).join('');
  const why=[];if(m.moves.length)why.push('使ってきた技');if(m.item)why.push('持ち物');
  if(!m.mega&&!megaUsed('op')&&m.moves.length&&!m.item&&post.some(x=>x.set.mega))why.push('メガシンカせずに攻撃したこと');
  const s0=post[0].set.src;
  const src=s0==='ingame'?`${esc(usageSrcTxt())}のバトルデータ(メガシンカの割合は、メガストーンを持たせている割合)`
    :s0==='stats'?`Showdownの全プレイヤーの使用率(${esc(usageSrcTxt0(D.usageSource&&D.usageSource.fallback||D.usageSource))}・${tot}匹分)`
    :`対戦の記録${tot}匹分の「同じポケモンが持っていた持ち物と使った技」の組み合わせ`;
  if(m.notChoice)why.push('こだわりではない');if(m.notAV)why.push('チョッキではない');if((m.obs||[]).some(o=>o.kind==='spe'))why.push('行動順');if(!m.mega&&megaUsed('op'))why.push('相手がほかのポケモンでメガシンカ済み');
  return `<h4>この型っぽい</h4>${cards}${setExtras(m,post)}<p class="note">${src}から${why.length?`、${why.join('・')}で絞り込んでいます`:'の割合です'}。✓は使ってきた技、数字はその型で使われていた割合。タップすると「使ってきた技」に入ります。</p>`;
}
// 型の見込みの追加の表示: 特性の見込み・自分より先に動く見込み・見込みの移り変わり・自分の対戦で見たもの
function setExtras(m,post){
  let h='';const s=sp(m.species),ev=oppEvidence(m);
  // 特性(2つ以上あって、まだ分かっていないとき)
  if(!s.mega&&!m.ability&&new Set(s.ab).size>1){const o={};for(const {set:k,p} of post)for(const [a,c] of k.abil||[])o[a]=(o[a]||0)+p*c/Math.max(1,k.nAbil);
    const L=Object.entries(o).sort((a,b)=>b[1]-a[1]).filter(x=>x[1]>=0.01);if(L.length)h+=`<div class="infr"><span>特性</span><b>${L.map(([a,p])=>`${esc(abName(a))} ${pctTxt(p)}`).join(' / ')}</b></div>`;}
  // 自分の場のポケモンより先に動く見込み(型・振り方・スカーフの割合から)
  const me=S.battle&&myActive();
  if(me&&me.hp>0){let so=null;try{so=CF.speedOdds(ev,myFormSpec(me),fieldNow(),post);}catch(e){}
    if(so)h+=`<div class="infr"><span>素早さ</span><b>${esc(nm(me.species))}(${so.my})より先に動く見込み ${pctTxt(so.p)}</b><small>${so.tie>=0.01?`同じ速さ ${pctTxt(so.tie)}・`:''}${so.scarf>=0.01?`こだわりスカーフの見込み ${pctTxt(so.scarf)}・`:''}優先度のない技どうしのとき</small></div>`;}
  // 見込みの移り変わり(いちばんありそうな型が、何を見て上がったか)
  try{const top=post[0].set,steps=[];const pOf=e=>{const q=CF.setPosterior(e);const f=q&&q.find(x=>x.set===top);return f?f.p:0;};
    const e={species:ev.species,canMega:ev.canMega,moves:[],boosts:ev.boosts,status:ev.status};let prev=pOf(e);steps.push(['使用率だけ',prev]);
    const add=(label,fn)=>{fn(e);const p=pOf(e);if(Math.abs(p-prev)>=0.04)steps.push([label,p]);prev=p;};
    for(const mv of ev.moves)add(mvn(mv),x=>{x.moves=x.moves.concat(mv);});
    if(ev.item)add(itn(ev.item),x=>{x.item=ev.item;x.itemGone=ev.itemGone;});
    if(ev.ability)add(abName(ev.ability),x=>{x.ability=ev.ability;});
    if(ev.notChoice)add('こだわりではない',x=>{x.notChoice=true;});
    if(ev.notAV)add('チョッキではない',x=>{x.notAV=true;});
    if(ev.speObs.length)add('行動順',x=>{x.speObs=ev.speObs;});
    if(ev.acts>=2)add(`技を${ev.acts}回使った`,x=>{x.acts=ev.acts;});
    if(ev.sideMega)add('ほかでメガシンカ済み',x=>{x.sideMega=true;});
    if(steps.length>=2&&Math.abs(prev-steps[steps.length-1][1])>=0.02)steps.push(['ほかも合わせて',prev]);
    if(steps.length>=2)h+=`<p class="note" style="margin:6px 0 2px">「${esc(setLabel(top))}」の見込み: ${steps.map(([l,p])=>`${esc(l)} <b>${pctTxt(p)}</b>`).join(' → ')}</p>`;}catch(e){console.warn('steps',e);}
  // あなたの対戦で見た、このポケモン
  const base=s.base||m.species,R=(S.records||[]).flatMap(r=>(r.op||[]).filter(o=>((sp(o.s)||{}).base||o.s)===base));
  if(R.length){const it={},mv={};for(const o of R){if(o.item)it[o.item]=(it[o.item]||0)+1;for(const x of o.moves||[])mv[x]=(mv[x]||0)+1;}
    const top=(o,f)=>Object.entries(o).sort((a,b)=>b[1]-a[1]).slice(0,4).map(([k,c])=>`${esc(f(k))} ${c}`).join('・');
    h+=`<p class="note" style="margin:4px 0">あなたの対戦で見た${esc(nm(base))}(${R.length}回): ${Object.keys(it).length?'持ち物 '+top(it,itn)+' / ':''}${Object.keys(mv).length?'技 '+top(mv,mvn):''}</p>`;}
  return h;
}
// よくある型(型のデータがないときの表示)
function usageBox(m){
  const u=usageOf(m.species);if(!u)return '<p class="note">対戦ではまだあまり見ないポケモンです。</p>';
  const it=u.nItem?u.items.slice(0,4).map(([k,v])=>`${esc(itn(k))} ${pctTxt(v/u.nItem)}`).join(' / '):'まだ見えていません';
  const mv=u.moves.slice(0,6).map(([k,v])=>`<button class="chip" data-act="umove" data-id="${esc(k)}">${esc(mvn(k))} <small>${pctTxt(v/u.n)}</small></button>`).join('');
  const ab=u.abil.length?u.abil.map(([k])=>esc(D.abilityJa[k]||k)).join(' / '):'';
  return `<details><summary>よくある型${u.src==='ingame'?'(ゲーム内のバトルデータ)':`(${u.n}匹分)`}</summary><dl class="dl"><dt>持ち物</dt><dd>${it}</dd>${ab?`<dt>特性</dt><dd>${ab}</dd>`:''}</dl><div class="chips">${mv}</div><p class="note">対戦中に見えた範囲の集計です。技をタップすると「使ってきた技」に入ります。</p></details>`;
}
// 相手の技で自分が受けるダメージ
function threatList(){
  const me=myActive(),op=oppActive();if(!op||!op.moves.length||me.hp<=0)return '';
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),cur=Math.round(me.hp*mx),inf=inferOf(op),fld=fieldNow(),L=oppFormLite(op);
  const bl=new Set(oppBlocked(op));
  let list=op.recharge?[]:op.moves.filter(id=>D.moves[id]&&D.moves[id].cat!=='Status'&&!bl.has(id));
  const lock=CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&list.includes(op.last_move);
  if(lock)list=[op.last_move];
  const rows=list.map(id=>{
    const rg=K.rangeFromOpp(L,spec,id,fld,inf,bpFor('op',op,id,opOrder()));if(!rg)return '';
    const sash=me.hp>=1&&(myItem(me)==='focussash'||spec.ability==='sturdy');
    let tag=rg[0]>=cur?'<span class="badge">確定で倒される</span>':rg[1]>=cur?'<span class="badge">倒されるかも</span>':'';
    if(tag&&sash)tag+=' <span class="badge g">'+(t.item==='focussash'?'タスキ':'がんじょう')+'で耐える</span>';
    // 相手の吸収技: 相手の回復(HPの%。回復は相手のHPが減った分まで)。おおきなねっこ(分かっていれば)は1.3倍、こちらがヘドロえきなら相手がダメージ
    const fx=RU.fx(id),opMx=opMaxEst(op),ooze=knownAbility('me',me)==='liquidooze',big=op.item==='bigroot'&&!op.itemGone;
    const amt=x=>{let a=Math.max(1,Math.round(Math.min(x,cur)*fx.drain));if(big)a=pkr(a*5324/4096);return Math.round(a/opMx*100);};
    const dr=fx.drain&&!(op.vol||[]).includes('healblock')?[rg[0],rg[1]].map(x=>ooze?amt(x):Math.min(amt(x),Math.round((1-op.hp)*100))):null;
    const extra=dr&&dr[1]>0?` <small>${ooze?'相手がヘドロえきで −':'相手が回復 +'}${dr[0]===dr[1]?dr[1]:dr[0]+'〜'+dr[1]}%</small>`:'';
    return `<div class="thr"><span>${esc(mvn(id))} ${tag}${extra}</span><b>${rg[0]}〜${rg[1]}(${Math.floor(rg[0]/mx*100)}〜${Math.ceil(rg[1]/mx*100)}%)</b></div>`;}).join('');
  return rows?`<h4>相手の技で受けるダメージ${lock?'(こだわり中)':''}</h4>${rows}`:'';
}
function sideBox(side){
  const B=S.battle,P=B[side],isOp=side==='op',a=P.active==null?null:P.mons[P.active];
  const pct=m=>{if(isOp)return Math.round(m.hp*100)+'%';const t=S.team[m.slot];return Math.round(m.hp*maxHPOf(t,m.species))+'';};
  const chips=P.mons.map((m,i)=>`<button class="chip ${i===P.active?'on':''} ${m.hp<=0?'dead':''}" data-act="act" data-s="${side}" data-i="${i}">${esc(nm(m.species))}${m.seen||i===P.active?` <small>${pct(m)}</small>`:''}</button>`).join('');
  let body='';
  if(a){
    const megaOpts=isOp?megasOf(a.base):(S.team[a.slot].mega?[S.team[a.slot].mega]:[]);
    const mx=isOp?100:maxHPOf(S.team[a.slot],a.species),cur=Math.round(a.hp*mx);
    const anyBoost=Object.values(a.boosts).some(v=>v);
    const myItem=isOp?'':S.team[a.slot].item;
    const lock=isOp&&CHOICE.has(a.item)&&!a.itemGone&&a.last_move?`<p class="note"><b>${esc(itn(a.item))}で${esc(mvn(a.last_move))}に固定中</b></p>`:'';
    const pl=isOp?oppPlan(a):myPlan(a);
    let megaLine='';
    if(pl)megaLine=`<div class="mega"><span>${isOp?`このターンに<b>${esc(nm(pl))}</b>にメガシンカする見込み(メガシンカする型の見込み ${pctTxt(oppMegaP(a))})`:`このターンに<b>${esc(nm(pl))}</b>にメガシンカする前提`}</span><span class="row" style="gap:4px">${types(pl)}<span class="badge">特性 ${esc(abName(sp(pl).ab[0]))}</span></span><span class="note" style="margin:0">ダメージ・素早さはメガシンカ後で計算しています</span></div>`;
    else if(a.mega)megaLine=`<div class="mega"><span>メガシンカ済み・特性 <b>${esc(abName(sp(a.species).ab[0]))}</b></span></div>`;
    else if(isOp&&!megaUsed('op')&&megasOf(a.base).length)megaLine=`<div class="mega dim"><span>メガシンカできる種族(メガシンカする型の見込み ${pctTxt(oppMegaP(a))})。メガシンカしない前提で計算しています</span></div>`;
    const megaToggle=!isOp&&S.team[a.slot].mega&&!a.mega&&!megaUsed('me')&&a.hp>0?`<button class="chip ${B.noMega?'':'on'}" data-act="nomega">${B.noMega?'このターンはメガシンカしない':'このターンにメガシンカする'}</button>`:'';
    const tags=stateTags(a),known=[];
    if(isOp&&a.notChoice&&!a.item)known.push('こだわりアイテムではない(違う技を続けて使った)');
    if(isOp&&a.notAV&&!a.item)known.push('とつげきチョッキではない(変化技を使った)');
    if(a.hitN)known.push(`攻撃を受けた回数 ${a.hitN}回(ふんどのこぶしの威力 ${Math.min(350,50+50*a.hitN)})`);
    if(a.lastFailed)known.push('前のターンの技は失敗(じだんだ・やけっぱちは威力2倍)');
    body=`<div class="who"><span class="nm">${esc(nm(a.species))}</span><span>${typesNowHtml(a)}</span></div>${tags.length?`<p class="note" style="margin:2px 0">${esc(tags.join('・'))}</p>`:''}${known.map(k=>`<p class="note" style="margin:2px 0">${esc(k)}</p>`).join('')}${megaLine}${megaToggle?`<div class="chips" style="margin-top:6px">${megaToggle}</div>`:''}
    <div class="hpbar"><i id="hpb-${side}" style="width:${a.hp*100}%;background:${hpCol(a.hp)}"></i></div>
    <div class="hp"><input type="range" min="0" max="${mx}" step="1" value="${cur}" data-hp="${side}" aria-label="HP"><span class="hpn"><input type="number" inputmode="numeric" min="0" max="${mx}" value="${cur}" data-hpn="${side}" aria-label="HPを数字で入れる">${isOp?'%':'/'+mx}</span></div>
    <div class="grid2"><label class="f">状態異常<select data-sel="status" data-s="${side}"><option value="">なし</option>${Object.entries(ST).map(([k,v])=>`<option value="${k}" ${a.status===k?'selected':''}>${v}</option>`).join('')}</select></label>
    ${megaOpts.length?`<label class="f">メガシンカ<select data-sel="mega" data-s="${side}"><option value="">していない</option>${megaOpts.map(k=>`<option value="${k}" ${a.species===k?'selected':''}>${esc(nm(k))}</option>`).join('')}</select></label>`:''}
    ${isOp?`<label class="f">特性(分かれば)<select data-sel="ability" data-s="op"><option value="">不明</option>${[...new Set(sp(a.species).ab)].map(x=>`<option value="${x}" ${a.ability===x?'selected':''}>${esc(D.abilityJa[x]||x)}</option>`).join('')}</select></label>
    <label class="f">持ち物(分かれば)<button class="pickbtn" data-act="oitem">${a.item?esc(itn(a.item))+(a.itemGone?'(使用済み)':''):'不明'}</button></label>`:`<label class="f">持ち物<span class="pickbtn" style="border-style:dashed">${esc(itn(myItem))}</span></label>`}</div>
    ${isOp&&a.item&&isConsumable(a.item)?`<label class="ck"><input type="checkbox" data-sel="gone" ${a.itemGone?'checked':''}>持ち物はもう使った・なくなった</label>`:''}
    <details ${anyBoost?'open':''}><summary>能力変化${anyBoost?'':'(なし)'}</summary><div class="grid2">${Object.keys(BO).map(k=>stepper(side,k,a.boosts[k]||0)).join('')}</div></details>
    ${isOp?`${lock}<h4>使ってきた技</h4><div class="chips">${a.moves.map(m=>`<button class="chip" data-act="unmove" data-id="${esc(m)}">${esc(mvn(m))} <small>×</small></button>`).join('')}<button class="chip" data-act="addmove">＋ 技を追加</button></div>${setBox(a)}${inferBox(a)}`:threatList()}
    <details><summary>状態変化</summary><div class="chips">${Object.entries(VO).map(([k,v])=>`<button class="chip ${a.vol.includes(k)?'on':''}" data-act="vol" data-s="${side}" data-k="${k}">${v}</button>`).join('')}</div></details>`;
  }else body='<p class="note">場に出ているポケモンをタップ</p>';
  const faint=isOp&&a&&a.hp<=0;
  return `<div class="box" id="box-${side}">${faint?'<p class="warn" style="margin-top:0">次に出てきた相手をタップしてください</p>':''}<div class="chips ${faint?'pulse':''}">${chips}</div>${body}</div>`;
}
function fieldBox(){
  const B=S.battle;
  const cond=side=>Object.entries(CO).map(([k,v])=>{const n=B[side].conds[k]||0;return `<button class="chip ${n?'on':''}" data-act="cond" data-s="${side}" data-k="${k}">${v}${k==='spikes'&&n?' ×'+n:''}</button>`;}).join('');
  return `<div class="box"><div class="grid2" style="margin-top:0"><label class="f">天気<select data-sel="weather"><option value="">なし</option>${Object.entries(WE).map(([k,v])=>`<option value="${k}" ${B.weather===k?'selected':''}>${v}</option>`).join('')}</select></label>
   <label class="f">フィールド<select data-sel="terrain"><option value="">なし</option>${Object.entries(TE).map(([k,v])=>`<option value="${k}" ${B.terrain===k?'selected':''}>${v}</option>`).join('')}</select></label></div>
   <div class="chips" style="margin-top:8px"><button class="chip ${B.trickroom?'on':''}" data-act="tr">トリックルーム</button></div>
   <h4>自分の側(壁・設置技)</h4><div class="chips">${cond('me')}</div>
   <h4>相手の側(壁・設置技)</h4><div class="chips">${cond('op')}</div>
   <h4>ターン</h4><div class="row"><button class="btn sm" data-act="turn" data-d="-1" aria-label="ターンを戻す">−</button><b>ターン ${B.turn}</b><button class="btn sm" data-act="turn" data-d="1" aria-label="ターンを進める">＋</button><span style="flex:1"></span><button class="btn sm" data-act="newgame">新しい対戦</button></div></div>`;
}
// LOGT: ターンの結果を入れている間は、そのターンの番号で残す
let LOGT=null;
function addLog(text){const B=S.battle;if(!B)return;B.log=(B.log||[]).concat({t:LOGT!=null?LOGT:B.turn,s:text}).slice(-120);}
function logBox(){
  const L=(S.battle.log||[]);
  if(!L.length)return '<div class="box"><p class="note">「これにした」とターンの結果を入れると、ここに対戦の流れが残ります。</p></div>';
  let h='',cur=null;
  for(const x of L.slice().reverse()){if(x.t!==cur){cur=x.t;h+=`<div class="lt">ターン ${x.t}</div>`;}h+=`<div>${esc(x.s)}</div>`;}
  return `<div class="box"><div class="log">${h}</div></div>`;
}
function renderBattle(){
  const B=S.battle;
  if(!B){$('bctl').innerHTML='';renderRecs();return;}
  // 終わった対戦は、この対戦の流れ(記録)だけ出す
  if(B.over||battleOver(B)){$('bctl').innerHTML=(B.log||[]).length?`<h3 style="margin:14px 0 0;font-size:15px;color:var(--sub)">この対戦の流れ</h3>${logBox()}`:'';renderRecs();return;}
  S.ui=S.ui||{};const tab=S.ui.panel||'op';
  const tabs=[['op','相手'],['me','自分'],['field','場'],['log','記録']];
  const body=tab==='op'?sideBox('op'):tab==='me'?sideBox('me'):tab==='field'?fieldBox():logBox();
  $('bctl').innerHTML=`<div class="seg" role="tablist">${tabs.map(([k,v])=>`<button role="tab" aria-selected="${k===tab}" class="${k===tab?'on':''}" data-act="panel" data-k="${k}">${v}${k==='log'&&(B.log||[]).length?` <small>${B.log.length}</small>`:''}</button>`).join('')}</div>${body}`;
  renderRecs();
}
