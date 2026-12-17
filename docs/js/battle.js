// 対戦の場面: 判断モデルに渡す形・正確なダメージ計算に渡す場面・相手の行動の予測・状況で変わる威力・先制技の危険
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
  proteanUsed:!!m.proteanUsed,flashFire:(m.vol||[]).includes('flashfire'),unburden:m.ability==='unburden'&&!!m.itemGone,charged:(m.vol||[]).includes('charge')||undefined,toxN:m.toxN||undefined,transformInto:m.transformInto||undefined,tfSet:m.tfSet||undefined,disguiseBroken:m.disguiseBroken||undefined,glaiveRush:(m.vol||[]).includes('glaiverush')||undefined,slowStart:(m.abilityNow||m.ability)==='slowstart'&&(m.turns_in||1)<=5||undefined});
// このターンに動くときの相手の姿(メガシンカしそうならメガシンカ後)
function oppFormLite(m){const l=oppSpecLite(m),to=oppPlan(m);if(to){l.species=to;l.ability=null;l.abilityNow=null;l.types=undefined;l.item=sp(to).stone||K.stoneOf(to);l.itemGone=false;if(sp(to).ab[0]==='specialorder')l.boosts=Object.assign({},l.boosts,{spa:Math.min(6,((l.boosts||{}).spa||0)+1)});}return l;}

// 相手の型の推定(記録が変わったときだけ計算し直す)
const inferCache=new Map();
function inferOf(m){
  if(!m||!m.obs||!m.obs.length)return null;
  const key=JSON.stringify([m.species,m.item,m.ability,!!m.notChoice,!!m.notAV,m.notItems||[],m.obs]);
  if(!inferCache.has(key)){if(inferCache.size>40)inferCache.clear();
    const run=obs=>K.infer({species:m.species,item:m.item,ability:m.ability,notChoice:!!m.notChoice,notAV:!!m.notAV,notItems:m.notItems||[]},obs.map(o=>Object.assign({},o)));
    let r=run(m.obs);
    // どの型とも合わないときは、合わない記録を1つ外して推定し直す(新しい記録から試す)
    if(!r.combos.length&&m.obs.length>1){for(let i=m.obs.length-1;i>=0;i--){const r2=run(m.obs.filter((_,j)=>j!==i));if(r2.combos.length){r=r2;r.dropped=i;break;}}}
    // 1つ外しても合わなければ、2つ外す(新しい記録から、最近の8件まで)
    if(!r.combos.length&&m.obs.length>2){const n=m.obs.length,lo=Math.max(0,n-8);
      out:for(let i=n-1;i>=lo;i--)for(let j=i-1;j>=lo;j--){const r2=run(m.obs.filter((_,k)=>k!==i&&k!==j));if(r2.combos.length){r=r2;r.dropped=i;r.dropped2=j;break out;}}}
    // それでも合わなければ、記録のずれ(HPの%の丸め・読みまちがい)を広げて、いちばん近い型を使う
    if(!r.combos.length){const wide=m.obs.map(o=>o.kind==='def'?Object.assign({},o,{tol:(o.tol||1)+3}):o.kind==='off'?Object.assign({},o,{tolHP:(o.tolHP||1)+4}):o.kind==='hp'?Object.assign({},o,{tol:(o.tol||1)+2}):o);
      const r3=run(wide);if(r3.combos.length){r=r3;r.widened=true;}}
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
  const mine=(m,act)=>{const t=S.team[m.slot],s=sp(m.species);return{species:m.species,hp:m.hp,status:m.status||null,boosts:Object.assign({},m.boosts),moves:t.moves.filter(Boolean),item:myItem(m),itemGone:false,ability:s.mega?s.ab[0]:t.ability,abilityNow:m.abilityNow||null,typesNow:m.typesNow||null,alliesDown:fainted('me'),set:{nature:t.nature||'serious',sp:Object.assign({},t.sp)},metroLast:m.last_move||null,metronomeN:m.metronomeN||1,disguiseBroken:!!m.disguiseBroken,turns_in:m.turns_in,transformInto:m.transformInto||null,tfSet:m.tfSet||null,
    vol:(m.vol||[]).slice(),proteanUsed:!!m.proteanUsed,toxN:m.toxN||0,unburden:!!act&&t.ability==='unburden'&&!!t.item&&myItem(m)===null,
    canMega:!!t.mega&&!m.mega&&!megaUsed('me')&&!(act&&B.noMega),megaTo:t.mega||null};};
  // 計算に使う型: 記録からの絞り込みがあればそれ、なければ型の見込みのいちばん高い型の振り方
  const rep=oppRepSet(op,inf);
  const repIt=rep&&rep.item&&!(op.notChoice&&CHOICE.has(rep.item))?rep.item:null;
  const o={species:op.species,hp:op.hp,status:op.status||null,vol:(op.vol||[]).slice(),disguiseBroken:!!op.disguiseBroken,turns_in:op.turns_in,transformInto:op.transformInto||null,tfSet:op.tfSet||null,metroLast:op.last_move||null,metronomeN:op.metronomeN||1,boosts:Object.assign({},op.boosts),moves:op.moves.slice(),item:op.item||repIt,abilityNow:op.abilityNow||null,typesNow:op.typesNow||null,alliesDown:fainted('op'),itemGone:!!op.itemGone,ability:op.ability||(rep&&rep.ability)||null,
    proteanUsed:!!op.proteanUsed,toxN:op.toxN||0,itemUnknown:!op.item&&!op.itemGone&&!repIt,unburden:op.ability==='unburden'&&!!op.itemGone,set:rep?{nature:rep.nature,sp:rep.sp}:null,canMega:!op.mega&&!megaUsed('op'),blocked:oppBlocked(op),locked:op.lock?op.lock.move:(CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&op.moves.includes(op.last_move)?op.last_move:null)};
  if(op.recharge)o.blocked=Object.keys(D.moves);
  const cands=[];if(!forced)lim.moves.forEach(id=>cands.push({kind:'move',id}));switchIdx.forEach((_,j)=>cands.push({kind:'switch',b:j}));
  // 相手の、これから出てきうるポケモン(見えている控え + まだ見えていない数。3匹選出)
  const shown=opShown(B),rest={seen:shown.filter(m=>m!==op&&m.hp>0).map(m=>m.species),unseen:Math.max(0,BRING-shown.length)};
  return{field:fieldNow(),me:{active:mine(me,true),bench:switchIdx.map(i=>mine(B.me.mons[i],false))},op:{active:o,rest},cands,forced,cv:calcVer()};
}
// アナライズ(後に動くと1.3倍)・フォーカスレンズ(後に動くと命中1.2倍)に、分かっている行動順を渡す。ord: 'first'/'last'/null
function ordSpec(spec,ord){if(!spec||!ord||!(spec.ability==='analytic'||spec.item==='zoomlens'))return spec;return Object.assign({},spec,{movesFirst:ord==='first'});}
// ---------- 何発で倒せるか(画面に出す見立て) ----------
// 相手の持ち物の見込み(倒せるかに関わる持ち物: タスキ・オボン・たべのこし・半減きのみなど)
function oppItemOdds(op){if(!op)return null;try{return CF.itemOddsOf(oppEvidence(op));}catch(e){return null;}}
// A → O の技 mid で何発か。A/O: CF.spec の形。odds: 受ける側の持ち物の見込み(相手のときだけ)
// 返り値: nhko の結果 + label(「確定2発」など)。同じ場面では計算し直さない
let KO_CACHE=new Map();
function koInfo(A,O,mid,fld,isMe,odds,bp){
  const key=JSON.stringify([A.spec,A.cur,A.vol,O.spec,O.cur,O.mx,O.vol,mid,fld,isMe,odds,bp||0]);if(KO_CACHE.has(key))return KO_CACHE.get(key);
  let r=null;try{r=odds&&odds.length>1?CF.nhkoMix(A,O,mid,fld,isMe,{bp},odds):CF.nhko(A,O,mid,fld,isMe,{bp});if(r)r.label=CalcFeat.koLabel(r);}catch(e){console.warn('nhko',e);r=null;}
  if(KO_CACHE.size>400)KO_CACHE.clear();KO_CACHE.set(key,r);return r;}
// 「急所・命中も入れると 1発 4%・2発まで 95%」の一言
function koMore(r){if(!r)return '';const p=r.p,b=r.base,parts=[];
  for(let k=0;k<p.length&&parts.length<2;k++){if(p[k]<0.005)continue;parts.push(`${k+1}発${k?'まで':''}で <b>${CalcFeat.pctKo(p[k])}</b>`);if(p[k]>=0.995)break;}
  const inc=[r.acc<1?'命中':'',r.pc>0?'急所':''].filter(Boolean).join('・');
  return parts.length?`倒せる確率${inc?`(${inc}も入れて)`:''}: ${parts.join('・')}`:'';}
// 計算に入れたもの(タスキ・たべのこし・すなあらし など)
function koNotes(r){if(!r||!r.notes)return '';const n=r.notes.filter(x=>x!=='命中'&&x!=='急所');return n.length?n.join('・')+'込み':'';}
// 持ち物の見込みのうち、倒せるかを変えるもの(「きあいのタスキの見込み 29%」)
// (持ち物なし・関係ない持ち物のときより、1発で倒せる確率が下がる持ち物だけ)
function koItemNote(r){if(!r||!r.per||r.per.length<2)return '';const p0=r.per.map(x=>({it:x.item,w:x.w,k:x.r.base[0]}));const nul=p0.find(x=>!x.it),base=nul?nul.k:r.base[0];
  const diff=p0.filter(x=>x.it&&x.k<=base-0.1).sort((a,b)=>b.w-a.w).slice(0,2);
  return diff.length?diff.map(x=>`${itn(x.it)}の見込み ${pctTxt(x.w)}(${x.k>=0.995?'1発で倒せる':x.k<0.005?'1発では倒せない':'1発で倒せる確率 '+pctTxt(x.k)})`).join('、'):'';}
// 相手の行動の予測: 上位勢をまねたモデルを、相手の立場で動かす
// 同じ場面なら計算し直さない(画面の描き直しのたびに、モデルを何回も動かさないように)。場面の鍵は、流れ・振り返り以外の対戦の状態
let BKEY_CACHE=new Map();
function battleKey(){const B=S.battle;return B?JSON.stringify(B,(k,v)=>k==='log'||k==='dec'||k==='recId'?undefined:v)+(S.team.map(t=>t.item+t.ability).join()):'';}
// 計算の版(D.look.cv。なければ今の標準)
const CV_DEFAULT=5;function calcVer(){return (D.look||{}).cv||CV_DEFAULT;}
function cachedByBattle(name,fn){const k=name+battleKey();if(BKEY_CACHE.has(k))return BKEY_CACHE.get(k);if(BKEY_CACHE.size>12)BKEY_CACHE.clear();const v=fn();BKEY_CACHE.set(k,v);return v;}
function oppPredict(){return cachedByBattle('pred',oppPredict0);}
function oppPredict0(){
  const B=S.battle,op=oppActive(),me=myActive();if(!op||!me||op.hp<=0||me.hp<=0)return null;
  try{
    const st=engineState();
    let moves=op.moves.slice();const u=usageOf(op.species);
    // 見えていない技: 型の見込みがあれば、その型で持っていそうな順(なければ使用率の順)
    const odds=CF.moveOdds({species:op.species,item:op.item,itemGone:op.itemGone,moves:op.moves,ability:op.ability,canMega:!op.mega&&!megaUsed('op')});
    const fill=odds?Object.keys(odds).sort((a,b)=>odds[b]-odds[a]):u?u.moves.map(x=>x[0]):[];
    for(const k of fill){if(moves.length>=4)break;if(!moves.includes(k)&&D.moves[k])moves.push(k);}
    if(op.recharge)return{list:[{kind:'none',name:'反動で動けない',p:1}],pSwitch:0,locked:null};
    // 技がしばられている: あばれる・溜め、こだわり、アンコール(前の技)、ちょうはつ・とつげきチョッキ(変化技なし)
    const enc=op.vol.includes('encore')&&op.last_move&&D.moves[op.last_move]?op.last_move:null;
    const lockM=op.lock?op.lock.move:CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&op.moves.includes(op.last_move)?op.last_move:enc;
    const lockWhy=op.lock?(op.lock.charge?'溜めている技':'あばれている技'):CHOICE.has(op.item)&&!op.itemGone&&lockM?itn(op.item)+'で固定':enc?'アンコールで固定':null;
    const bl=new Set(oppBlocked(op));moves=moves.filter(x=>!bl.has(x));
    if(lockM)moves=[lockM];
    const noSt=op.vol.includes('taunt')?'ちょうはつで変化技なし':op.item==='assaultvest'&&!op.itemGone?'とつげきチョッキで変化技なし':null;
    if(noSt)moves=moves.filter(x=>D.moves[x].cat!=='Status');
    if(!moves.length)return null;
    // 相手から見たこちら: 使った技だけが見えている
    st.op.active.moves=moves;
    st.me.mons.forEach((m,i)=>{m.moves=(B.me.mons[i].used||[]).slice();});
    const st2={turn:st.turn,weather:st.weather,terrain:st.terrain,trickroom:st.trickroom,me:st.op,op:st.me};
    // 交代先: 見えた控えと、まだ見えていない(選出に入っていそうな)ポケモン。まだ見えていないものは、あとで選出に入っている見込みを掛ける
    const canSw=canSwitchNow('op').ok,slots=Math.max(0,BRING-opShown(B).length);
    const bench=canSw?st.op.mons.filter((m,i)=>m!==st.op.active&&!m.fainted&&(m.seen||slots>0&&B.opPred&&B.opPred[i]&&B.op.mons[i].hp>0)):[],benchIdx=bench.map(m=>st.op.mons.indexOf(m));
    const inf=inferOf(op),rep=oppRepSet(op,inf);
    const oM=(m,act)=>({disguiseBroken:!!m.disguiseBroken,turns_in:m.turns_in,transformInto:m.transformInto||null,tfSet:m.tfSet||null,species:m.species,hp:m.hp,status:m.status||null,boosts:Object.assign({},m.boosts),moves:act?moves:m.moves.slice(),item:m.item||(act&&rep&&rep.item&&!(m.notChoice&&CHOICE.has(rep.item))?rep.item:null)||null,abilityNow:m.abilityNow||null,typesNow:m.typesNow||null,alliesDown:fainted('op'),itemGone:!!m.itemGone,ability:m.ability||(act&&rep&&rep.ability)||null,set:act&&rep?{nature:rep.nature,sp:rep.sp}:null,canMega:!m.mega&&!megaUsed('op'),locked:act?lockM:null,
      vol:(m.vol||[]).slice(),proteanUsed:!!m.proteanUsed});
    const myM={disguiseBroken:!!me.disguiseBroken,turns_in:me.turns_in,transformInto:me.transformInto||null,tfSet:me.tfSet||null,species:me.species,hp:me.hp,status:me.status||null,boosts:Object.assign({},me.boosts),moves:(me.used||[]).slice(),item:null,itemGone:false,ability:null,typesNow:me.typesNow||null,alliesDown:fainted('me'),set:null,canMega:!me.mega&&!megaUsed('me'),
      itemUnknown:!!myItem(me),proteanUsed:!!me.proteanUsed,vol:(me.vol||[]).slice()};
    const f=fieldNow();
    const scn={field:{weather:f.weather,terrain:f.terrain,trickroom:f.trickroom,meConds:f.opConds,opConds:f.meConds},me:{active:oM(op,true),bench:benchIdx.map(i=>oM(B.op.mons[i],false))},op:{active:myM},
      cands:moves.map(id=>({kind:'move',id})).concat(benchIdx.map((_,j)=>({kind:'switch',b:j}))),forced:false,cv:calcVer()};
    let extra=null;try{const c=CF.features(scn);extra=c.cands.map(x=>Object.assign({},c.state,x));}catch(e){}
    const res=E.rankActions(st2,{forced:false,moves,switches:bench},extra);
    if(!res.length)return null;
    const mx=Math.max(...res.map(r=>r.score)),ex=res.map(r=>Math.exp(r.score-mx)),z=ex.reduce((a,b)=>a+b,0);
    let list=res.map((r,i)=>r.kind==='move'?{kind:'move',id:r.id,name:mvn(r.id),p:ex[i]/z}:{kind:'switch',species:r.mon.species,hp:r.mon.hp,unseen:!r.mon.seen,name:'交代 → '+nm(r.mon.species)+(r.mon.seen?'':'(まだ見ていない)'),p:ex[i]/z});
    // まだ見えていない交代先: 残りの枠に入っている見込み(選出の予想の割合)を掛けて、全体を1に戻す
    const un=list.filter(x=>x.unseen);
    if(un.length){const bw=x=>{const i=B.op.mons.findIndex(m=>m.species===x.species&&!m.seen);return i>=0&&B.opPred&&B.opPred[i]?B.opPred[i].bring:0;},tot=un.reduce((a,x)=>a+bw(x),0)||1;
      un.forEach(x=>{x.p*=Math.min(1,slots*bw(x)/tot);});const zz=list.reduce((a,x)=>a+x.p,0)||1;list.forEach(x=>{x.p/=zz;});}
    let choiceP=null;
    // こだわりの見込み: 持ち物が分からない相手が前のターンに技を出していたら、こだわりで固定されている見込みの分だけ、その技に寄せる
    if(!lockM&&!op.item&&!op.itemGone&&!op.notChoice&&op.last_move&&moves.includes(op.last_move)&&u&&u.items){
      // こだわりの見込み: 型の見込み(使った技・メガシンカなどで絞ったもの)の持ち物の割合。なければ使用率
      const post=oppSetGuess(op),chShare=k=>k&&k.nItem?(k.items||[]).filter(([x])=>CHOICE.has(x)).reduce((a,[,v])=>a+v,0)/k.nItem:0;
      const pc=post&&post.length?post.reduce((a,x)=>a+x.p*chShare(x.set),0):u.items.filter(([k])=>CHOICE.has(k)).reduce((a,[,v])=>a+v,0)/(u.nItem||u.n||1);
      choiceP=pc;
      if(pc>=0.05){list=list.map(x=>x.kind==='move'?Object.assign({},x,{p:x.p*(1-pc)+(x.id===op.last_move?pc*list.filter(y=>y.kind==='move').reduce((a,y)=>a+y.p,0):0)}):x);}}
    list=sanePred(list,scn,myM,oM(op,true),f,slots,bench.length);
    list.sort((a,b)=>b.p-a.p);
    // ねむり・こおり・まひで動けない見込み(技を選んでも出ない。交代はできる)
    const si=RU.sleepInfo(op),stuck=si&&!moves.some(x=>x==='sleeptalk'||x==='snore')?{p:1-si.pWake,name:'ねむっていて動けない'}:op.status==='frz'?{p:0.75,name:'こおっていて動けない'}:op.status==='par'?{p:1/8,name:'まひで動けない'}:null;
    if(stuck&&stuck.p>0){const k=stuck.p;list=list.map(x=>x.kind==='move'?Object.assign({},x,{p:x.p*(1-k)}):x);
      const pm=list.filter(x=>x.kind==='move').reduce((a,x)=>a+x.p,0)/(1-k)*k;if(pm>0)list.push({kind:'none',name:stuck.name,p:pm});list.sort((a,b)=>b.p-a.p);}
    return{list,pSwitch:list.filter(x=>x.kind==='switch').reduce((a,x)=>a+x.p,0),pNone:list.filter(x=>x.kind==='none').reduce((a,x)=>a+x.p,0),locked:lockM?{item:op.item,move:lockM,why:lockWhy}:null,noStatus:noSt,choiceP,lastMove:op.last_move};
  }catch(e){console.warn('oppPredict',e);return null;}
}
// 相手の行動の予想の見直し(上位勢まねのモデルは、技が効くかと残りの数を知らないので):
//  - 状態異常・ねむけ・やどりぎの技が、いまのこちらに効かない(はがねにどくどく・もう状態異常・みがわり など)なら、ほぼ使わない
//  - 設置技は、もう置けない・こちらに控えがいないなら、ほぼ使わない。相手が最後の1匹なら、よほどでないと使わない
// 下げた分は、ほかの行動に割り振りなおす
function sanePred(list,scn,myM,opM,f,slots,nBench){
  try{
    const X=CF.spec(CF.form(myM)),Y=CF.spec(CF.form(opM)),B=S.battle,meConds=f.meConds||{};
    const myBench=B.me.mons.filter((m,i)=>i!==B.me.active&&m.hp>0).map(m=>({species:m.species,hp:m.hp,status:m.status||null,item:myItem(m),ability:S.team[m.slot]?S.team[m.slot].ability:null}));
    const opLast=!nBench&&!slots;
    let cut=0;
    const out=list.map(x=>{
      if(x.kind!=='move')return x;const m=D.moves[x.id];if(!m||m.cat!=='Status')return x;
      let k=1;
      if(CF_ST.has(m.status)||m.vol==='yawn'||m.vol==='leechseed'){if(CF.statusCost(X,Y,x.id,f,meConds)<=0)k=0.03;}
      else if(['stealthrock','spikes','toxicspikes','stickyweb'].includes(m.side)){if(CF.hazardCost(x.id,myBench,meConds)<=0)k=0.03;else if(opLast)k=0.15;}
      if(k<1){cut+=x.p*(1-k);return Object.assign({},x,{p:x.p*k,why:k<=0.03?'効かない・意味がない':'最後の1匹'});}
      return x;});
    const rest=out.filter(x=>!x.why).reduce((a,x)=>a+x.p,0);
    if(cut>0&&rest>0)out.forEach(x=>{if(!x.why)x.p+=cut*x.p/rest;});
    return out;
  }catch(e){console.warn('sanePred',e);return list;}
}
const CF_ST=new Set(['tox','psn','brn','par','slp']);
// 状況で威力が変わる技(アプリで分かる分だけ)。order: その技を出す側が先に動くか('first'/'last'/null)
// x.obs: ターンの結果の記録(このターンに能力を下げられた・先に攻撃を受けた、が分かる)
function bpFor(side,m,mid,order,x){
  x=x||{};const B=S.battle,mv=D.moves[mid];if(!mv||!m||!B)return 0;
  switch(mid){
    case 'ragefist':return m.hitN?Math.min(350,50+50*m.hitN):0;
    case 'lastrespects':{const f=fainted(side);return f?Math.min(300,50+50*f):0;}
    case 'stompingtantrum':case 'temperflare':return m.lastFailed?mv.bp*2:0;
    // やつあたり: このターンに能力を下げられていると2倍。1ターン目は、先発の いかくなど場に出たときに下げられた分も入る(Showdownも1ターン目は持ち越す)
    case 'lashout':return (x.obs||B.turn===1)&&m.droppedTurn===B.turn?mv.bp*2:0;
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
function prioWarnOf(){return cachedByBattle('prio',prioWarnOf0);}
function prioWarnOf0(){
  const me=myActive(),op=oppActive();if(!op||!me||me.hp<=0||op.hp<=0)return[];
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),cur=Math.round(me.hp*mx),L=oppFormLite(op),inf=inferOf(op),fld=fieldNow(),u=usageOf(op.species);
  // きあいのタスキ・がんじょう(満タン)なら1回は耐える(連続技は別)。サイコフィールド・先制を防ぐ特性は oppBlocked(rules.js)で外れる
  const keep=me.hp>=1&&(myItem(me)==='focussash'||knownAbility('me',me)==='sturdy');
  const cand=new Map();op.moves.forEach(m=>cand.set(m,{seen:true,share:1}));
  if(u&&op.moves.length<4)u.moves.forEach(([k,v])=>{if(!cand.has(k)&&v/u.n>=0.15)cand.set(k,{seen:false,share:v/u.n});});
  const lock=CHOICE.has(op.item)&&!op.itemGone&&op.last_move,bl=new Set(oppBlocked(op));
  const out=[];if(op.recharge)return out;
  for(const [m,x] of cand){const mv=D.moves[m];if(!mv||mv.cat==='Status'||!(RU.priority('op',op,m,S.battle)>0)||bl.has(m))continue;if(lock&&op.last_move!==m)continue;if(keep&&!K.multiHit(m,L))continue;
    const rg=K.rangeFromOpp(L,spec,m,fld,inf,bpFor('op',op,m,opOrder()));if(rg&&rg[1]>0&&rg[1]>=cur)out.push({move:m,lo:rg[0],hi:rg[1],seen:x.seen,share:x.share});}
  return out;
}
