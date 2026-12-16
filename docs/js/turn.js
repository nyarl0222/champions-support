// 1ターンの流れ(結果の入力から、技・特性・持ち物・HPの変化をたどる)・設置技・場に出たときの特性
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 1ターンの流れ ----------
// HPは「ターンの終わりの、今のHP」を入れてもらう。行動順に、技・特性・持ち物・ターンの終わりの効果をたどり、
// 反動・回復・ダメージを戻して「技を受けた直後のHP」を出す(型の推定の記録に使う)。入れた今のHPがいちばん正しいので、最後はその値にする。
let DRY=false;
// 接触した相手を状態異常にする特性(ほうしは、どく・まひ・ねむりのどれか。いちばん多い まひ として入れる)
const CONTACT_ST={flamebody:'brn',static:'par',poisonpoint:'psn',effectspore:'par'};
const HPK={lifeorb:'いのちのたま',recoil:'反動',drain:'吸収',rockyhelmet:'ゴツゴツメット',roughskin:'さめはだ',ironbarbs:'てつのトゲ',shellbell:'かいがらのすず',mindblown:'反動',crash:'外れた反動',faint:'ひんし',
  leftovers:'たべのこし',blacksludge:'くろいヘドロ',grassyterrain:'グラスフィールド',sandstorm:'すなあらし',psn:'どく',tox:'もうどく',brn:'やけど',leechseed:'やどりぎ',leechseedgain:'やどりぎで回復',curse:'のろい',
  partiallytrapped:'バインド',liquidooze:'ヘドロえき',saltcure:'しおづけ',aquaring:'アクアリング',ingrain:'ねをはる',poisonheal:'ポイズンヒール',sitrusberry:'オボンのみ',oranberry:'オレンのみ',hazards:'設置技',regenerator:'さいせいりょく',
  stealthrock:'ステルスロック',spikes:'まきびし',innardsout:'とびだすなかみ',aftermath:'ゆうばく',spikyshield:'ニードルガード',perishsong:'ほろびのうた',
  wish:'ねがいごと',confusion:'こんらんの自傷',dryskin:'かんそうはだ',solarpower:'サンパワー',raindish:'あめうけざら',icebody:'アイスボディ'};
const hpkName=k=>HPK[k]||(D.moves[k]?mvn(k):D.abilityJa[k]?abName(k):k);
const HEAL_BERRIES=new Set(['sitrusberry','oranberry']);
function opMaxEst(m){const rep=oppRepSet(m,inferOf(m))||CF.stdSet(m.species);return K.maxHP(m.species,(rep.sp||{}).hp||0);}
// 相手の最大HPがとりうる範囲(型の推定でHPが絞れていればその範囲、なければ無振り〜HP特化)
function opMaxRange(m){let lo=0,hi=32;const inf=inferOf(m);if(inf&&inf.combos.length){const sm=K.summarize(inf);if(sm.ok&&sm.stats.hp){lo=sm.stats.hp.min;hi=sm.stats.hp.max;}}return[K.maxHP(m.species,lo),K.maxHP(m.species,hi)];}
const hpMx=(side,m)=>side==='me'?maxHPOf(S.team[m.slot],m.species):opMaxEst(m);
// HPを入れてもらう側: 技を受けたポケモン(交代・とんぼがえりで入れ替わったら、技を受けたほう)
function turnTargets(c){
  const B=S.battle,opFx=c.opAct&&!c.opAct.startsWith('__')?RU.fx(c.opAct):{},myFx=c.myKind==='move'&&!c.myNoAct?RU.fx(c.myMove):{};
  const op=(c.opAct==='__switch'||(opFx.pivot&&c.first==='op'))&&c.swTo!=null?B.op.mons[c.swTo]:oppActive();
  const me=myFx.pivot&&c.first!=='op'&&c.myPivotTo!=null?B.me.mons[c.myPivotTo]:myActive();
  return{op,me};
}
// 連続技が当たった回数(結果の画面で選んだもの。選んでいなければ、回数が決まっている技はその回数、2〜5回の技は3回とみなす)
function hitsOf(c,side,m,mid){const v=c[side==='me'?'myHits':'opHits'];if(v)return v;const mv=D.moves[mid];if(!mv||mv.cat==='Status')return 1;
  const mh=K.multiHit(mid,{species:m.species,ability:knownAbility(side,m)});return !mh?1:mh.skill?mh.max:mh.max===5&&mh.probs[2]?3:mh.max;}
// さいきのいのりで復活させるポケモン(結果の画面で選んだもの。たおれた味方が1匹だけなら、それ)
function reviveIdx(c,side){const L=S.battle[side].mons.map((m,i)=>m.hp<=0&&(side==='me'||m.seen)?i:-1).filter(i=>i>=0),v=(c.revive||{})[side];return v!=null&&L.includes(v)?v:L.length===1?L[0]:null;}
// 行動を決めたあとの、自分の今の姿(メガシンカは、もう入っている。「メガシンカしない」にしたターンは、しないまま)
const nowSpec=m=>slotSpec(S.team[m.slot],m);
// みがわりに当たった攻撃のダメージ(みがわりを出している側の最大HPに対する割合 [小さいとき, 大きいとき])。on: みがわりの側、L: 相手の計算用の姿
function subDmg(on,mid,L){
  try{const me=myActive(),op=oppActive(),f=fieldNow(),inf=inferOf(op);
    if(on==='op'){const r=K.rangeVsOpp(nowSpec(me),L,mid,f,inf,bpFor('me',me,mid,null));return r?[r.lo/100,r.hi/100]:null;}
    const r=K.rangeFromOpp(L,nowSpec(me),mid,f,inf,bpFor('op',op,mid,null)),mx=hpMx('me',me);return r?[r[0]/mx,r[1]/mx]:null;}catch(e){return null;}}
// みがわりが消えたか: 結果の画面で選んだもの。選んでいなければ、ダメージの小さいときでも みがわりのHP(最大HPの1/4)を超えるなら「消えた」
function subBreaks(c,on,mid,r){const v=(c.subBroke||{})[on];if(v!=null)return v;const m=on==='op'?oppActive():myActive();return !!(r&&m&&r[0]>=(m.subHP||0.25)-1e-9);}
// 運で起きる特性: 攻撃した側(side)・受けた側で、起きたら押してもらうもの。[{key, ab, owner: 特性の持ち主, on: 影響を受ける側, st|vol, label}]
// (自分の攻撃で、相手の ほのおのからだ などを受けるのは、前からある「tabst」のボタン)
function abLuck(side,m,mid,foe){
  const mv=D.moves[mid],out=[];if(!mv||mv.cat==='Status'||!foe||!m)return out;
  const fs=side==='me'?'op':'me',con=RU.contact(side,m,mid),U=side==='me'?'自分':'相手',F=side==='me'?'相手':'自分',cand=(s,x)=>{const k=sureAbility(s,x);return k?[k]:[...new Set(sp(x.species).ab)];};
  for(const a of cand(fs,foe)){
    if(con&&side==='op'&&CONTACT_ST[a]&&!RU.statusBlocked(CONTACT_ST[a],side,m,null,S.battle))out.push({key:side+':'+a,ab:a,owner:'foe',on:'user',st:CONTACT_ST[a],label:`自分の${abName(a)}で 相手が${ST[CONTACT_ST[a]]}`});
    if(a==='cursedbody'&&!(m.vol||[]).includes('disable'))out.push({key:side+':'+a,ab:a,owner:'foe',on:'user',vol:'disable',label:`${F}の${abName(a)}で ${U}の${mvn(mid)}が かなしばり`});}
  for(const a of cand(side,m))if(con&&a==='poisontouch'&&!RU.statusBlocked('psn',fs,foe,null,S.battle))out.push({key:side+':'+a,ab:a,owner:'user',on:'foe',st:'psn',label:`${U}の${abName(a)}で ${F}が どく`});
  return out;
}
// ふいうち・かみなりのまえばが失敗したか: 相手がもう動いたあと・相手が交代した・相手の技が変化技(相手が何を選んだか分からないときは false)
function suckerFails(c,side,order){
  const foe=side==='me'?'op':'me',mid=foe==='me'?(c.myKind==='move'?c.myMove:null):(c.opAct&&!c.opAct.startsWith('__')?c.opAct:null);
  if(foe==='me'?c.myKind==='switch':c.opAct==='__switch')return true;
  if(!mid)return false;if(order[1]===side&&!(foe==='me'&&c.myNoAct))return true;
  return (D.moves[mid]||{}).cat==='Status'&&mid!=='mefirst';
}
// 技が当たったとしたときのダメージの見込み(HPの実数 [小さいとき, 大きいとき])。分からなければ null。side: 技を受けた側、T: 受けたポケモンの流れ
// 技を受けるときの状態で計算したダメージの幅 [相手: HPの実数(見込みの最大HPで), 自分: HP]。先に動いた側の技で変わった能力・姿・タイプ・持ち物・天気なども入れる
// (インファイトのあとに受ける技は ぼうぎょ-1 で、ギルガルドが攻撃したあとに当てる技は ブレードフォルムで)。T: dryTurn の R.T の片側(T.ob: そのときの記録)
function rangeAt(c,side,T){
  const o=T&&T.ob,B=S.battle,m=o?B.op.mons[o.opIdx]:null;if(!m)return null;
  const L=c.mega&&m===oppActive()?oppAfterForm(c):oppSpecLite(m);
  Object.assign(L,{species:o.opSpecies,boosts:o.opBoosts,status:o.opStatus,proteanUsed:!!o.opProteanUsed,flashFire:!!o.opFlashFire,disguiseBroken:!!o.opBusted||undefined,
    glaiveRush:undefined,charged:undefined}); // (ブレイブチャージのあと・じゅうでん中の攻撃は記録しないので、記録があれば もう解けている)
  if(o.opTypes)L.types=o.opTypes;if(o.opAbility)L.abilityNow=o.opAbility;if(o.opItem==='_none'){L.item=null;L.itemGone=true;}
  if(side==='op'){L.hp=Math.min(1,T.before/T.mx);const g=K.rangeVsOpp(o.me,L,o.move,o.field,inferOf(m),o.bp||null);return g?[g.lo/100*T.mx,g.hi/100*T.mx]:null;}
  L.hp=o.opHP;const g=K.rangeFromOpp(L,o.me,o.move,o.field,inferOf(m),o.bp||null);return g?[g[0],g[1]]:null;
}
function hitEst(c,side,T){
  const ob=T.ob,key=side+(c.mega||'')+(c.opAct||'')+T.idx+(c.first||'')+(ob?JSON.stringify([ob.opIdx,ob.opSpecies,ob.opBoosts,ob.opStatus,ob.opTypes,ob.opItem,ob.opAbility,ob.me.species,ob.me.boosts,ob.me.item,ob.me.ability,ob.me.types,ob.me.status,ob.field,ob.bp,T.before>=T.mx-0.5]):'');c.estC=c.estC||{};if(key in c.estC)return c.estC[key];let r=null;
  try{const B=S.battle,m=B[side].mons[T.idx],op=oppActive(),me=myActive(),f=fieldNow();
    if(ob)r=rangeAt(c,side,T);
    if(r);else if(side==='op'){const g=K.rangeVsOpp(nowSpec(me),m===op?oppAfterForm(c):oppSpecLite(m),c.myMove,f,inferOf(m),bpFor('me',me,c.myMove,null));if(g)r=[g.lo/100*T.mx,g.hi/100*T.mx];}
    else{const g=K.rangeFromOpp(oppAfterForm(c),m===me?nowSpec(m):slotSpec(S.team[m.slot],m),c.opAct,f,inferOf(op),bpFor('op',op,c.opAct,null));if(g)r=[g[0],g[1]];}}catch(e){r=null;}
  // 受けたダメージで決まる技(カウンター・ミラーコート など)は、計算では0になるだけなので「分からない」にする
  if(r&&r[1]<=0&&!((D.moves[side==='op'?c.myMove:c.opAct]||{}).bp>0))r=null;
  // へんげんじざい・リベロで、先に動いてタイプが変わっているとき: 変わったあとのタイプで効くかどうかを見る
  if(r&&r[1]<=0){const first=c.first===side,m=S.battle[side].mons[T.idx],mv=side==='me'?c.myMove:c.opAct,ab=m&&knownAbility(side,m);if(first&&(ab==='protean'||ab==='libero')&&!m.proteanUsed&&mv&&D.moves[mv])r=null;}
  return c.estC[key]=r;
}
// 終わりのHPが「当たっていない」ときとも合うとき(じこさいせい・たべのこし・吸収などで戻る、どくなどで どちらにしても倒れる): 当たったとみなすか。
// 追加効果・急所・とんぼがえりの交代先を押してあれば当たっている。守る技・効かないタイプや特性・見込みのダメージと合わない → 当たっていない。
// c.hitSel: 画面で選んだもの(true: 当たった / false: 当たっていない)。HPの欄にまだ触っていなければ null(はっきりしない)
function hitGuess(c,side,T,s){
  const mine=side==='op',mid=mine?c.myMove:c.opAct,mv=D.moves[mid],dm=mine?c.opAct:c.myMove;if(!mv)return null;
  const sel=(c.hitSel||{})[side];if(sel!=null)return sel;
  if((mid==='suckerpunch'||mid==='thunderclap')&&suckerFails(c,mine?'me':'op',c.first==='op'?['op','me']:['me','op']))return false;
  if((mine?c.myCh:c.opCh).length||(mine?c.myCrit:c.opCrit)||(mine?c.itemTip:false)||(RU.fx(mid).pivot&&(mine?c.myPivotTo:c.swTo)!=null&&mv.cat!=='Status'))return true;
  if(dm&&RU.isProtect(dm)&&dm!=='endure'&&!(mine?c.opMiss:c.myMiss)&&(mv.flags||[]).includes('protect'))return false;
  const at=mine?myActive():oppActive(),as=mine?'me':'op',tm=S.battle[side].mons[T.idx];
  // 溜めるターン・失敗すると決まっている技(でんきを失った でんこうそうげき など)
  if(at&&(mine?c.charged:RU.needsCharge(mid,as,at,S.battle)))return false;
  if(at&&!RU.check(mid,as,Object.assign({},at,{lock:null,recharge:false,vol:[],turns_in:Math.max(1,(at.turns_in||1)-1)}),tm,S.battle).ok)return false;
  // 倒れたなら、見込みのダメージはいくら大きくてもよい
  const e=hitEst(c,side,T);if(!e)return null;if(e[1]<=0)return false;
  return s.lo<=0||e[0]<=T.before-s.lo+T.mx*0.011?((c.touched||{})[side]?true:null):false;
}
// 1ターンをたどる。A: 技を受けた直後のHP({v}/'probe'(仮に当たったことにする)/null(当たっていない))
function simTurn(c,A){
  const B=S.battle,R={exit:{},T:{},obs:[],myRes:{},opRes:{},forcedMe:false,hitMe:false,hitOp:false};
  // ターンの結果を入れている最中(天気などの続くターンの数え方に使う)
  B.resolving=true;try{return simTurn0(c,A,B,R);}finally{B.resolving=false;}
}
function simTurn0(c,A,B,R){
  const tg=turnTargets(c),me0=myActive(),op0=oppActive();
  const opMove=c.opAct&&!c.opAct.startsWith('__')?c.opAct:null,myMove=c.myKind==='move'?c.myMove:null,myAct=!!myMove&&!c.myNoAct;
  // 素早さの記録: 優先度(はやてのつばさ・いたずらごころなども入れる)が同じで、せんせいのツメ・クイックドロウで先に動いたかもしれないときは取らない
  const qc=(side,m)=>{const it=side==='me'?myItem(m):(m.itemGone?null:m.item);return it==='quickclaw'||knownAbility(side,m)==='quickdraw';};
  const H=new Map();
  const hs=(side,m)=>{if(!H.has(m)){const mx=hpMx(side,m);let hp=m.hp*mx;
      if(side==='me'&&m===tg.me&&c.vals.mb>=0)hp=c.vals.mb;else if(side==='op'&&m===tg.op&&c.vals.ob>=0)hp=c.vals.ob/100*mx;
      const mode=m===tg[side]&&c.berryMode?c.berryMode[side]:undefined;
      H.set(m,{side,m,mx,hp,start:hp,hit:false,before:null,pre:[],post:[],ate:false,ateBefore:false,berry:mode===false?null:RU.berryOf(side,m,mx)});}
    return H.get(m);};
  const sync=h=>{h.m.hp=h.hp/h.mx;};
  const berryCheck=h=>{if(!h.berry||h.ate||h.hp<=0||h.hp>h.mx/2||RU.noEat(h.side,B))return;h.hp=Math.min(h.mx,h.hp+h.berry.d);h.ate=true;sync(h);
    RU.useItem(h.side,h.m,`${h.side==='me'?'自分':'相手'}の${nm(h.m.species)}: ${itn(h.berry.k)}で回復`);};
  const ev=(side,m,e)=>{const h=hs(side,m);if(h.hp<=0)return;
    if(e.maybe){e=Object.assign({},e);const br=c.trapBranch?c.trapBranch[side]:null;e.use=br!==false;m.trapStill=e.use;}
    (h.hit?h.post:h.pre).push(e);
    if(!e.unknown&&!(e.maybe&&e.use===false)){h.hp=Math.max(0,Math.min(h.mx,e.set!=null?e.set:h.hp+e.d));sync(h);}berryCheck(h);};
  const hitOn=(side,m,a)=>{const h=hs(side,m),before=h.hp;if(a==null||before<=0)return null;
    const v=a==='probe'?Math.max(0,before-1):a.v;if(!(v<before-0.25))return null;
    h.hit=true;h.before=before;h.ateBefore=h.ate;h.hp=Math.max(0,v);sync(h);return{before,after:h.hp,dealt:before-h.hp};};
  const doSwitch=(side,n,text,kind)=>{const P=B[side],out=P.active==null?null:P.mons[P.active],pass=out&&kind?RU.passOn(out,kind):null;
    // さいせいりょくの回復は、引っ込んだあと(画面では見えない)なので、HPの流れには入れず、最後に足す(regen)
    if(out&&out.hp>0)switchOutFx(side,out,f=>{const h=hs(side,out);h.regen=Math.floor(f*h.mx);h.left=true;});else if(out)hs(side,out).left=true;
    releaseTraps(side);if(out)resetMon(out);P.active=P.mons.indexOf(n);n.seen=true;n.turns_in=1;n.justIn=true;n.boosts={};n.vol=[];n.last_move=null;if(pass)Object.assign(n,pass);addLog(text);
    hs(side,n);hazardsOnEntry(side,n,e=>ev(side,n,e));berryCheck(hs(side,n));entryEffects(side,n);};
  const order=c.first==='op'?['op','me']:['me','op'];
  const actMove=(side,m,mid,o)=>{
    const fs=side==='me'?'op':'me',who=side==='me'?'あなた':'相手',foeWho=side==='me'?'相手':'あなた',mv=D.moves[mid],name=`${side==='me'?'自分':'相手'}の${nm(m.species)}`;
    if(side==='op'){if(!m.moves.includes(mid))m.moves.push(mid);addLog(`相手: ${nm(m.species)}の${mvn(mid)}${o.crit?'(急所)':''}`);
      // 違う技を続けて出した → こだわりではない。変化技を出した → とつげきチョッキではない
      if(m.lastIn&&m.lastIn!==mid&&!m.lock&&!(m.vol||[]).includes('encore')&&!m.itemGone)m.notChoice=true;
      if(mv.cat==='Status')m.notAV=true;
      m.acts=(m.acts||0)+1;}
    m.movedTurn=B.turn;
    // ほかの技を出せたなら、あばれる・溜め・アンコールなどのしばりは、もう解けている
    if(m.lock&&m.lock.move!==mid)m.lock=null;m.recharge=false;
    if((m.vol||[]).includes('encore')&&m.encoreMove&&m.encoreMove!==mid)m.vol=m.vol.filter(v=>v!=='encore');if((m.vol||[]).includes('taunt')&&mv.cat==='Status')m.vol=m.vol.filter(v=>v!=='taunt');
    if(RU.confTurn(m,(c.confEnd||{})[side]))addLog(`${name}の こんらんが解けた`);
    m.lastIn=mid;const hp0=m.hp,st0=m.status,nHit=hitsOf(c,side,m,mid);
    // 技を出せたなら、ねむり・こおりは治っている(ねごと・いびきを除く)
    if(m.status==='slp'){if(mid==='sleeptalk'||mid==='snore')m.slpN=(m.slpN||0)+1;else{m.status=null;addLog(`${name}は目を覚ました`);}}
    if(m.status==='frz'){m.status=null;addLog(`${name}の こおりが溶けた`);}
    const foeMv=side==='me'?c.opAct:c.myMove,foeProt=RU.isProtect(foeMv)&&foeMv!=='endure'&&!(side==='me'?c.opMiss:c.myMiss);
    const dmg=mv.cat!=='Status',foe=side==='me'?oppActive():myActive();
    // 失敗すると分かっている技: 場面から決まるもの(もうみがわりがある など)、ふいうち(相手が攻撃技でない・もう動いた)
    let why=!dmg&&!o.miss?RU.willFail(side,mid,m,foe,B,Math.max(1,(m.turns_in||1)-1)):'',sucker=(mid==='suckerpunch'||mid==='thunderclap')&&suckerFails(c,side,order);
    if(!why&&!dmg&&!o.miss&&side==='op'&&RU.hpCost(mid)&&m===tg.op&&(c.touched||{}).op&&c.vals.oa>=hs(side,m).hp/hs(side,m).mx*100-2)why='HPが減っていない';
    // 相手が先に反動などで倒れていて、技を向ける相手がいない
    const none=RU.toFoe(mv)&&!(mid==='curse'&&!RU.types(m).includes('Ghost'))&&(!foe||hs(fs,foe).hp<=0);if(none&&!why)why='相手がいない';
    if(why){o=Object.assign({},o,{miss:true});addLog(`${name}の${mvn(mid)}は失敗した(${why})`);}
    if(!why&&!sucker){const pm=RU.preMove(side,m,mid,B,who);if(pm.length)addLog(pm.join('、'));}
    // みがわりに当たる攻撃は、受けた側の特性・持ち物・接触の効果・相手への追加効果が起きない
    const subHit=!!(foe&&RU.hitsSub(side,m,foe,mid));
    let hr=null,draft=null,red=false;
    if(dmg&&foe&&!o.charged){
      const fh=hs(fs,foe),tgt=foe===tg[fs];
      // へんしんした相手(メタモン)は、能力値がうつした相手のものなので、型の推定には使わない
      // 一撃必殺・受けたダメージを返す技・HPで決まる技、ばけのかわ が受けた攻撃、じゅうでん中・ブレイブチャージのあと も使わない
      if(foe.species==='mimikyu'&&!foe.disguiseBroken&&knownAbility(fs,foe)==='disguise'&&!['moldbreaker','teravolt','turboblaze'].includes(knownAbility(side,m)))R.busted=side;
      const odd=(mv.fx||{}).ohko||['counter','mirrorcoat','metalburst','comeuppance','finalgambit','endeavor','superfang','naturesmadness','ruination','seismictoss','nightshade'].includes(mid)||(foe.species==='mimikyu'&&!foe.disguiseBroken&&knownAbility(fs,foe)==='disguise')||((side==='me'?foe:m).vol||[]).some(v=>v==='charge'||v==='glaiverush');
      if(tgt&&!odd&&!fh.pre.some(e=>e.unknown||e.soft)&&!(side==='me'?foe:m).transformInto){
        draft=snapshot(side==='me'?'def':'off',{move:mid,crit:!!o.crit});draft.opIdx=B.op.mons.indexOf(oppActive());
        const bp=bpFor(side,m,mid,order[0]===side?'first':'last',{obs:true,hitFirst:(R.hitBy||{})[side]===foe,foeHurt:fh.pre.some(e=>e.d<0)});if(bp)draft.bp=bp;
        if(side==='me')draft.me.curHP=Math.round(hs('me',m).hp);
        if(c[side==='me'?'myHits':'opHits'])draft.hits=nHit;}
      // みがわりが受けるときは、HPが減ったと入れてあるときだけ本体に当たったことにする(連続技で、途中で みがわりが消えたとき など)
      const seenDrop=c.nohitVals&&(fs==='op'?c.vals.oa<c.nohitVals.op-0.5:c.vals.ma<c.nohitVals.me-0.5);
      hr=hitOn(fs,foe,tgt&&!(subHit&&A[fs]==='probe'&&!seenDrop)?A[fs]:null);
      // はたきおとす: オボンのみは、HPが半分以下になっても食べる前に落とされる
      if(hr&&mid==='knockoff'&&!subHit&&o.knock!==false&&m.hp>0&&knownAbility(fs,foe)!=='stickyhold')fh.berry=null;
      if(hr){(R.hitBy=R.hitBy||{})[fs]=m;if(side==='me')R.hitOp=true;else R.hitMe=true;if(draft){draft.before=hr.before;draft.after=hr.after;if(side==='op')draft.me.curHP=Math.round(hr.before);R.obs.push(draft);}}
    }
    const charged=side==='op'?(RU.needsCharge(mid,'op',m,B)&&!hr):!!o.charged;
    // みがわりに当たった攻撃: 受けた側のHPは減らないが、当たっている(りゅうせいぐんの とくこう-2 など、使った側の効果は起きる)
    const onSub=dmg&&subHit&&!hr&&!charged&&!o.miss&&!foeProt;
    const hit=charged?false:dmg?!!hr||onSub:!o.miss,ko=!!(hr&&hr.after<=0);
    if(onSub||(subHit&&hr)){const noSub=()=>{foe.vol=(foe.vol||[]).filter(v=>v!=='substitute');foe.subHP=null;addLog(`${side==='me'?'相手':'自分'}の${nm(foe.species)}の みがわりが消えた`);};
      const r=subDmg(fs,mid,side==='op'?oppSpecLite(m):oppSpecLite(foe));
      if(hr||subBreaks(c,fs,mid,r))noSub();else if(r)foe.subHP=Math.max(0.01,(foe.subHP||0.25)-(r[0]+r[1])/2);}
    // 守る技(キングシールド・ニードルガード・トーチカ など)に接触技を当てた
    if(dmg&&foe&&foeProt&&!hr&&!charged&&!o.miss&&!sucker){const b=RU.onBlocked(side,m,mid,foeMv,B,who,fs,foe,hs(side,m).mx);b.ev.forEach(e=>ev(side,m,e));if(b.texts.length)addLog(`${name}: ${mvn(foeMv)}に触れて ${b.texts.join('、')}`);}
    if(hr){const fh=hs(fs,foe);
      // 発動した持ち物は先に入れる(じゃくてんほけんの能力の上がり方などを、受けたときの効果で入れるため)
      if(draft&&o.item)applyOpItem(draft,foe,o.item,mid);
      // がんじょうで耐えた記録(満タンから1%くらい残った): 与えたダメージは「それ以上」として型の推定に使う
      if(draft&&side==='me'&&!draft.endured&&hr.before>=fh.mx*0.995&&hr.after>0&&hr.after<=Math.max(1.5,fh.mx*0.0145)&&(knownAbility('op',foe)==='sturdy'||!foe.itemGone&&foe.item==='focussash'))draft.endured=true;
      const t2=subHit?[]:RU.onHit(fs,foe,{mid,mx:fs==='me'?fh.mx:undefined,before:hr.before/fh.mx,after:hr.after/fh.mx,attackerSide:side,attacker:m,noBerry:true,hits:nHit},B,foeWho,who);if(t2.length)addLog(t2.join('、'));
      // レッドカード: 攻撃を受けた側が倒れていなければ、攻撃した側を入れ替える
      // 接触して相手の特性で状態異常になった(ターンの結果で押したもの)。相手の特性も分かる
      if(side==='me'&&c.myAbSt&&CONTACT_ST[c.myAbSt]&&m.hp>0){if(!foe.ability)foe.ability=c.myAbSt;if(RU.setStatus('me',m,CONTACT_ST[c.myAbSt],null,B,'あなた'))addLog(`相手の${abName(c.myAbSt)}で 自分が${ST[CONTACT_ST[c.myAbSt]]||''}`);}
      // 運で起きる特性(自分の ほのおのからだ・どくしゅ・のろわれボディ など。ターンの結果で押したもの。相手の特性も分かる)
      if(!subHit)abLuck(side,m,mid,foe).filter(x=>(c.abEv||[]).includes(x.key)).forEach(x=>{const own=x.owner==='foe'?foe:m,ownS=x.owner==='foe'?fs:side;if(ownS==='op'&&!own.ability&&!own.abilityNow)own.ability=x.ab;
        const T=x.on==='user'?m:foe,Ts=x.on==='user'?side:fs;if(T.hp<=0)return;
        if(x.st)RU.setStatus(Ts,T,x.st,null,B,Ts==='me'?'あなた':'相手');else{T.last_move=mid;RU.startVol(Ts,T,x.vol,B,true);}addLog(x.label);});
      // 連続技の途中で ほのおのからだ などで やけどになった: 残りの回のダメージが半分になり、何回目からか分からないので、型の推定には使わない
      if(draft&&m.status&&!st0&&K.multiHit(mid,null)&&R.obs.includes(draft))R.obs.splice(R.obs.indexOf(draft),1);
      if(hr.after>0){if(side==='me'&&o.item==='redcard')R.redCardMe=true;
        if(side==='op'&&myItem(foe)==='redcard'&&B.op.mons.some(x=>x!==m&&opCanCome(B,x)))red=true;}
      berryCheck(fh);
      if(ko){const t3=RU.onKO(side,m,B,who);if(t3.length)addLog(t3.join('、'));}}
    // 吸収・反動・かいがらのすず: 相手の最大HPがはっきりしないと、量にも幅が出る(自分の技: 与えたダメージの幅、相手の技: 相手の最大HPの幅)
    // 連続技の回数(回数が決まっている技。ゴツゴツメット・さめはだは1回ごと)
    const so={hit,ko,sub:subHit,dealt:hr&&R.busted!==side?hr.dealt:0,mx:hs(side,m).mx,foe,foeSide:fs,B,hits:nHit};
    if(hr&&side==='me'&&R.busted!==side){const fr=opMaxRange(foe),fm=hs(fs,foe).mx;so.dealtLo=hr.dealt*fr[0]/fm;so.dealtHi=hr.dealt*fr[1]/fm;}
    if(side==='op'){const mr=opMaxRange(m);so.mxLo=mr[0];so.mxHi=mr[1];}
    RU.selfHP(side,m,mid,so).forEach(e=>{e.by=mid;
      // いたみわけ・ちからをすいとる: 相手のHP・こうげきの見込みから、だいたいの量を出す(soft: 量がはっきりしないので、型の推定には使わない)
      if(e.unknown&&hit&&foe&&mid==='painsplit'&&!subHit){const fh=hs(fs,foe),v=Math.floor((hs(side,m).hp+fh.hp)/2);ev(side,m,{k:e.k,set:Math.max(1,Math.min(hs(side,m).mx,v)),soft:true,by:mid});ev(fs,foe,{k:e.k,set:Math.max(1,Math.min(fh.mx,v)),soft:true,by:mid});return;}
      if(e.unknown&&hit&&foe&&mid==='strengthsap'&&!subHit){const st=RULE_HOOKS.statsOf(fs,foe),b=(foe.boosts||{}).atk||0;if(st){ev(side,m,{k:e.k,d:Math.floor(b>=0?st.atk*(2+b)/2:st.atk*2/(2-b)),soft:true,by:mid});return;}}
      ev(side,m,e);});
    if(red&&m.hp>0){R.redCardOp=true;foe.itemNow=null;addLog('自分のレッドカードが発動');}
    const foeHid=!!(foe&&foe.lock&&foe.lock.charge);
    if(mid==='revivalblessing'&&hit){const ri=reviveIdx(c,side);if(ri!=null){const x=B[side].mons[ri],xm=hpMx(side,x);x.hp=side==='me'?Math.max(1,Math.floor(xm/2))/xm:0.5;x.status=null;resetMon(x);B[side].revived=(B[side].revived||0)+1;addLog(`${side==='me'?'自分':'相手'}の${nm(x.species)}が 復活した(HP半分)`);}}
    const res=applyMove(side,mid,{hit,ko,chances:o.ch,continueLock:o.cont,fatigue:(c.fat||{})[side],charged,hits:nHit,hp0,knock:o.knock,sub:onSub||undefined,blocked:!!o.miss||foeProt||foeHid});res.hit=hit;if(mid==='transform')fillTransform(side,m,foe);return res;
  };
  // 見えた持ち物・特性(このターンの計算に使う)
  if(c.rev){if(c.rev.item){tg.op.item=c.rev.item;tg.op.itemGone=false;}if(c.rev.ab)tg.op.ability=c.rev.ab;}
  hs('me',tg.me);hs('op',tg.op);
  // メガシンカ・交代(技より先)・動けなかった
  if(c.canMega&&c.mega&&c.opAct!=='__switch'){const n0=nm(op0.species);applyOppMega(op0,c.mega);addLog(`相手: ${n0}が${nm(op0.species)}にメガシンカ`);entryEffects('op',op0,true);
    // おたがいにメガシンカして、相手の方が速いとき: 自分があとなので、天気・フィールドは自分の特性のものになる
    if(c.myKind==='move'&&B.preMega&&B.preMega.fast==='op'&&B.me.mons[B.preMega.mi]===me0){const f=RU.fieldAbility('me',me0,knownAbility('me',me0),B);if(f)addLog(`自分の${nm(me0.species)}が あとからメガシンカ: ${f.weather?WE[B.weather]:TE[B.terrain]}(${f.turns}ターン)`);}}
  const noAct=(side,m)=>{if(RU.confTurn(m,(c.confEnd||{})[side]))addLog(`${side==='me'?'自分':'相手'}の${nm(m.species)}の こんらんが解けた`);m.vol=(m.vol||[]).filter(v=>v!=='glaiverush'&&v!=='destinybond');
    // こんらんしていて動けなかった: 自分を攻撃したことが多い(ねむり・こおり・まひでないとき)。量は こうげき・ぼうぎょ から出す見込みなので、型の推定には使わない
    if((m.vol||[]).includes('confusion')&&!['slp','frz','par'].includes(m.status)&&m.hp>0){const st=RULE_HOOKS.statsOf(side,m),bo=m.boosts||{},v=k=>{const b=bo[k]||0;return b>=0?st[k]*(2+b)/2:st[k]*2/(2-b);};if(st)ev(side,m,{k:'confusion',d:-Math.floor((Math.floor(Math.floor(22*40*Math.floor(v('atk'))/Math.floor(v('def')))/50)+2)*0.925),soft:true});}
    const t=RU.cantAct(side,m,B,side==='me'?'あなた':'相手',(c.fat||{})[side]);if(t.length)addLog(t.join('、'));};
  // (メガシンカしたターンは、メガシンカしたあとの素早さで決まるので、下のメガシンカのあとに残す)
  const speObs=()=>{if(!DRY&&!op0.transformInto&&c.first&&c.firstManual&&opMove&&myMove&&!c.myNoAct&&!['encore'].includes(myMove)&&opMove!=='encore'&&RU.priority('me',me0,myMove,B)===RU.priority('op',op0,opMove,B)&&!qc('me',me0)&&!qc('op',op0))op0.obs.push(snapshot('spe',{first:c.first}));};
  // 交代はメガシンカより先: 相手が交代したターンに自分がメガシンカしていたら、相手が出てきたあとにメガシンカしたことにして入れ直す
  const pre=c.opAct==='__switch'&&c.swTo!=null&&c.myKind==='move'&&B.preMega&&B.me.mons[B.preMega.mi]===me0?B.preMega:null;
  if(pre){const keep={turns_in:me0.turns_in,used:me0.used};for(const k of Object.keys(me0))delete me0[k];Object.assign(me0,JSON.parse(pre.m),keep);[B.weather,B.weatherUntil,B.terrain,B.terrainUntil]=pre.w;const ls=pre.logs.slice();B.log=(B.log||[]).filter(x=>{const i=ls.indexOf(x.s);if(i<0)return true;ls.splice(i,1);return false;});}
  const ps=c.opAct==='__switch'&&c.swTo!=null&&c.myKind==='switch'&&c.first==='op'&&B.preSw&&B.me.mons[B.preSw.ni]===me0?B.preSw:null,dropLogs=L=>{const ls=L.slice();B.log=(B.log||[]).filter(x=>{const i=ls.indexOf(x.s);if(i<0)return true;ls.splice(i,1);return false;});};
  if(ps){dropLogs(ps.logs);[B.weather,B.weatherUntil,B.terrain,B.terrainUntil]=ps.w;const cur=B.me.mons[ps.oi];B.me.mons[ps.oi]=JSON.parse(ps.old);B.me.active=ps.oi;
    doSwitch('op',B.op.mons[c.swTo],`相手: ${nm(op0.species)} → ${nm(B.op.mons[c.swTo].species)}に交代`);
    B.me.mons[ps.oi]=cur;B.me.active=ps.ni;const keep={hp:me0.hp,turns_in:me0.turns_in,justIn:me0.justIn};for(const k of Object.keys(me0))delete me0[k];Object.assign(me0,JSON.parse(ps.n),keep);entryEffects('me',me0);}
  else if(c.opAct==='__switch'&&c.swTo!=null)doSwitch('op',B.op.mons[c.swTo],`相手: ${nm(op0.species)} → ${nm(B.op.mons[c.swTo].species)}に交代`);
  // おたがいに交代して、相手が先だったとき: 相手のポケモンは「引っ込む前の自分のポケモン」に向かって出てくる(いかく・ダウンロード・かわりもの など)。自分のポケモンは、そのあとに出る
  if(pre){me0.species=pre.to;me0.mega=true;me0.typesNow=null;me0.abilityNow=null;me0.proteanUsed=false;entryEffects('me',me0,true);}
  // ききかいひ・にげごし: 技のダメージ(反動なども)で半分以下になると、その場で引っ込む(そのターンにまだ動いていなければ動けない。ターンの終わりの効果は、次に出たほうが受ける)
  const half=side=>{const P=B[side],m=P.active==null?null:P.mons[P.active];return m&&m.hp>0?{m,hp:hs(side,m).hp}:null;};
  const exitCheck=(side,b)=>{const a=half(side);if(!a||!b||a.m!==b.m||R.exit[side])return;const h=hs(side,a.m),ab=knownAbility(side,a.m);
    if((ab==='emergencyexit'||ab==='wimpout')&&b.hp>h.mx/2&&h.hp<=h.mx/2&&(side==='me'?B.me.mons.some(x=>x!==a.m&&x.hp>0):B.op.mons.some(x=>x!==a.m&&opCanCome(B,x)))){R.exit[side]=true;h.left=true;}};
  speObs();
  for(const side of order){
    if(R.exit[side])continue;
    const h0={me:half('me'),op:half('op')};
    if(side==='me'&&myAct){
      const me=myActive();if(me!==me0||hs('me',me).hp<=0||R.forcedMe)continue;
      R.myRes=actMove('me',me,myMove,{charged:c.charged,ch:c.myCh,miss:c.myMiss,cont:c.myCont,crit:c.myCrit,item:c.itemTip,knock:c.rev&&c.rev.gone!=null?c.rev.gone:undefined});
      if(R.myRes.pivot&&hs('me',me).hp>0&&c.myPivotTo!=null&&B.me.mons[c.myPivotTo].hp>0){const n=B.me.mons[c.myPivotTo];doSwitch('me',n,`自分: ${nm(me.species)} → ${nm(n.species)}(${mvn(myMove)}のあと)`,R.myRes.pivot);R.myPivoted=true;}
      if(R.myRes.force&&c.forceTo!=null){const o=oppActive();if(o&&hs('op',o).hp>0){const n=B.op.mons[c.forceTo];doSwitch('op',n,`相手: ${nm(n.species)}が引きずり出された`);}}
    }
    if(side==='op'&&opMove){
      const op=oppActive();if(op!==op0||hs('op',op).hp<=0)continue;
      R.opRes=actMove('op',op,opMove,{ch:c.opCh,miss:c.opMiss,cont:c.opCont,crit:c.opCrit});
      if(R.opRes.pivot&&c.swTo!=null&&hs('op',op).hp>0&&B.op.mons[c.swTo].hp>0){const n=B.op.mons[c.swTo];doSwitch('op',n,`相手: ${nm(n.species)}に交代(${mvn(opMove)}のあと)`,R.opRes.pivot);}
      // ほえる・ドラゴンテールなど: 引きずり出されたポケモン(結果の画面で選んだもの)に入れ替える。ターンの終わりの効果は、出てきたほうが受ける
      if(R.opRes.force&&R.opRes.hit&&hs('me',myActive()).hp>0&&B.me.mons.some((x,i)=>i!==B.me.active&&x.hp>0)){R.forcedMe=true;
        const n=c.myForceTo!=null?B.me.mons[c.myForceTo]:null;if(n&&n!==myActive()&&n.hp>0){doSwitch('me',n,`自分: ${nm(n.species)}が引きずり出された`);R.myForced=true;}}
    }
    exitCheck('me',h0.me);exitCheck('op',h0.op);
    if(R.redCardMe)R.exit.me=true;if(R.redCardOp)R.exit.op=true;
  }
  // 動けなかった: 技のあとに数える(このターンの相手の技で ねむった・こおったときも、1回目として数えるため)
  if(c.opAct==='__status'&&op0.hp>0){if(op0.status==='slp')op0.slpN=(op0.slpN||0)+1;addLog(op0.recharge?'相手: 反動で動けなかった':'相手: 動けなかった');op0.recharge=false;noAct('op',op0);}
  if(myMove&&c.myNoAct&&me0.hp>0){if(me0.status==='slp')me0.slpN=(me0.slpN||0)+1;me0.lastFailed=true;addLog(`自分: ${nm(me0.species)}は動けなかった`);noAct('me',me0);}
  // ターンの終わり: HP(天気・たべのこし・どく・やどりぎなど)と、そのほか(かそく・あくび・場の残りターン)。切れる天気は先に終わる
  for(const [k,x] of longEnds())if((c.long||{})[k]!=null?c.long[k]:x.p>=0.5){const q=B.op.mons[x.i];q.item=x.it;q.itemGone=false;if(k==='weather')B.weatherUntil+=3;else if(k==='terrain')B.terrainUntil+=3;else B.op.condUntil[k.slice(3)]+=3;B.longBy[k]=null;
    addLog(`${x.name}が まだ続いているので、相手の${nm(q.species)}の持ち物は ${itn(x.it)}${(c.long||{})[k]!=null?'':'(使用率から)'}`);}
  if(B.durV)endWeather();
  // (どちらかの3匹がすべて倒れたら、その場で終わり。ターンの終わりの効果は起きない)
  const ended=B.me.mons.every(m=>m.hp<=0)||B.op.mons.filter(m=>m.seen&&m.hp<=0).length>=BRING;
  // 量は、おたがいの分を先に出してから入れる(やどりぎで吸い取ったあとに どくなどで倒れても、相手は回復している)
  // (ききかいひ・にげごし: ターンの終わりの効果の前に半分より多かったか。吸収技で半分より上に戻ってから、すなあらしなどで半分以下になることもある)
  R.preEot={me:(x=>x?x.hp/hs('me',x.m).mx:0)(half('me')),op:(x=>x?x.hp/hs('op',x.m).mx:0)(half('op'))};
  if(!ended){const L2=['me','op'].map(side=>{const P=B[side];if(P.active==null||R.exit[side])return null;const m=P.mons[P.active],h=hs(side,m);if(h.hp<=0)return null;
    const fs=side==='me'?'op':'me',fm=B[fs].active==null?null:B[fs].mons[B[fs].active];
    return{side,m,hp:h.hp,mx:h.mx,berry:h.ate||RU.noEat(side,B)?null:h.berry,L:RU.eotHP(side,m,B,h.mx,fs,fm,fm?hs(fs,fm).mx:0)};});
    RU.eotPair(L2[0],L2[1]);L2.forEach(x=>{if(x)x.L.forEach(e=>ev(x.side,x.m,e));});}
  endOfTurn(R.exit);
  // ムラっけ: ターンの終わりに、どれか1つが+2、別の1つが−1(画面で見えたものを押してもらう)
  for(const side of['me','op']){const q=(c.moody||{})[side],P=B[side],m=P.active==null?null:P.mons[P.active];if(!q||!(q.up||q.dn)||!m||hs(side,m).hp<=0)continue;if(side==='op'&&!sureAbility(side,m))m.ability='moody';
    const b={};if(q.up)b[q.up]=2;if(q.dn&&q.dn!==q.up)b[q.dn]=-1;const t=RU.boost(side,m,b,false,side==='me'?'あなた':'相手',B);if(t.length)addLog('ムラっけ: '+t.join('、'));}
  for(const side of['me','op']){const P=B[side];if(P.active!=null&&hs(side,P.mons[P.active]).hp<=0)releaseTraps(side);}
  for(const side of['me','op']){const m=tg[side],h=hs(side,m);
    R.T[side]={idx:B[side].mons.indexOf(m),mx:h.mx,hit:h.hit,before:h.before,start:h.start,end:h.hp,pre:h.pre.slice(),post:h.post.slice(),berry:h.hit&&!h.ateBefore&&!RU.noEat(side,B)?h.berry:null,ate:h.ate,ateB:h.ateBefore,left:!!h.left,ob:R.obs.find(o=>o.kind===(side==='op'?'def':'off'))||null};}
  B.preMega=null;B.preSw=null;
  R.H=[...H.values()].map(h=>({side:h.side,idx:B[h.side].mons.indexOf(h.m),hp:h.hp+(h.hp>0?h.regen||0:0),regen:h.regen||0,mx:h.mx,tgt:h.m===tg[h.side],pre:h.pre,post:h.post}));
  return R;
}
// 状態を写したもので試しにたどる(本物の状態は変えない)
function dryTurn(c,A){const real=S.battle,lt=LOGT;S.battle=JSON.parse(JSON.stringify(real));DRY=true;
  try{return simTurn(c,A);}catch(e){console.warn('turn sim',e);return null;}finally{S.battle=real;DRY=false;LOGT=lt;}}
// 吸収技・反動技・かいがらのすずの量から分かること。{dHP: 自分の技で与えたダメージ(HPの実数)の範囲, hpObs: 相手の最大HPの記録}
//  ・自分の技: 自分のHPは正確なので、このターンに相手の攻撃を受けていなければ、回復(反動)の量 → 与えたダメージが分かる
//  ・相手の技: こちらが受けたダメージは正確なので、このターンに相手がこちらの攻撃を受けていなければ、相手の回復(反動)の%から最大HPが分かる
function drainInfo(c,R,sol){
  const out={},B=S.battle,me=B.me.mons[R.T.me.idx],op=B.op.mons[R.T.op.idx];if(R.busted)return out;
  const only=(T,mid)=>{const ev=T.pre.concat(T.post),fx=ev.filter(e=>e.dfx&&e.by===mid);
    return fx.length&&!T.hit&&!T.ate&&ev.every(e=>!e.unknown&&!e.soft&&!e.maybe&&(fx.includes(e)||!e.w))?{ev,fx}:null;};
  // 自分の技
  if(c.myKind==='move'&&c.myMove&&R.myRes&&R.myRes.hit&&me&&me===B.me.mons[B.me.active]){
    const x=only(R.T.me,c.myMove),op0=B.op.mons[R.T.op.idx];
    if(x&&op0){
      const fns=RU.dealtFx('me',me,c.myMove,{foe:op0,foeSide:'op'}),T=R.T.me,end=sol.F.me,tol=PREF.hpTol==='exact'?0.5:1.5,lim=K.maxHP(op0.species,32);
      const fit=[];
      for(let d=1;d<=lim;d++){const ev=T.pre.map(e=>{if(!x.fx.includes(e))return e;const f=fns.find(q=>q.k===e.k);return f?Object.assign({},e,{d:f.of(d)}):e;});
        if(Math.abs(RU.runHP(T.start,ev,T.mx,null).hp-end)<=tol)fit.push(d);}
      if(fit.length&&fit.length<lim)out.dHP=[fit[0],fit[fit.length-1]>=lim?9999:fit[fit.length-1]];
    }
  }
  // 相手の技
  if(c.opAct&&!c.opAct.startsWith('__')&&R.opRes&&R.opRes.hit&&op&&sol.sv.me&&!sol.sv.me.unknown){
    const x=only(R.T.op,c.opAct),s=sol.sv.me;
    // ほかに入ったHPの変化(たべのこし・どくなど、相手の最大HPに比例するもの)は%で引く(端数の分だけ、許すずれを広げる)
    const other=x?x.ev.filter(e=>!x.fx.includes(e)):[],mxE=R.T.op.mx;
    if(x&&other.every(e=>e.set==null&&e.d)){
      const lost=[Math.max(1,s.before-s.hi),Math.max(1,s.before-s.lo)],sum=(fns,d)=>fns.reduce((a,f)=>a+f.of(d),0);
      const fns=RU.dealtFx('op',op,c.opAct,{foe:me,foeSide:'me'}),A=[sum(fns,Math.round(lost[0])),sum(fns,Math.round(lost[1]))].sort((a,b)=>a-b);
      // 持ち物が分からなければ、おおきなねっこも考える
      let alt=null;if(!op.item&&!op.itemGone&&RU.fx(c.opAct).drain){const f2=RU.dealtFx('op',op,c.opAct,{foe:me,foeSide:'me',item:'bigroot'});alt=[sum(f2,Math.round(lost[0])),sum(f2,Math.round(lost[1]))].sort((a,b)=>a-b);}
      const ob=c.vals.ob,oa=c.vals.oa;
      if(ob>=0&&oa>=0&&A[1]!==0){
        const oth=other.reduce((a,e)=>a+e.d,0)/mxE*100;
        const o=snapshot('hp',{move:c.opAct,amt:A,amtAlt:alt,pct:Math.round((oa-ob-oth)*10)/10,full:oa>=100,ko:oa<=0});o.opIdx=R.T.op.idx;o.opSpecies=op.species;o.tol+=other.length*100/mxE;
        // 途中で満タンになって 回復があふれたとき・倒れたとき(みちづれ などのこともある)は、量が分からないので使わない
        const capped=RU.runHP(R.T.op.start,x.ev,mxE,null).steps.some(q=>q.a>=mxE-0.5)||R.T.op.start>=mxE-0.5&&A[1]>0;
        if(!o.ko&&!(capped&&!o.full)&&(Math.abs(o.pct)>0||o.full))out.hpObs=o;}
    }
  }
  return out;
}
// 技を受けた直後のHPを、入れた今のHPから逆算する(反動・吸収は与えたダメージで変わるので、数回くり返す)
function solveTurn(c){
  c.trapBranch=Object.assign({},c.trapChip||{});
  let A={me:'probe',op:'probe'},r=null;const sv={me:null,op:null},F={me:c.vals.ma,op:null},amb={};
  // 先に技を受けた側から順に、片方ずつ決める。「当たっていない」とした側も、毎回 仮に当たったことにして見直す(もう片方のダメージが決まると、吸収・反動・いのちのたまの量が変わるため)
  const sides=c.first==='op'?['me','op']:['op','me'],tryA=(a,side)=>Object.assign({},a,{[side]:a[side]&&a[side].v>0?a[side]:'probe'}); // (0にすると、そのあとの どく・天気などが出てこないので、仮に当たったことにして見る)
  for(let i=0;i<6;i++){
    const A0=JSON.stringify(A);
    // ききかいひ・にげごし: 入れたHPが、そのまま半分以下なら、技を受けてすぐ引っ込んだ(ターンの終わりの どく・たべのこし などは受けていない)
    for(const side of sides){r=dryTurn(c,tryA(A,side));if(!r)return null;F.op=c.vals.oa/100*r.T.op.mx;let T=r.T[side];const nA={};sv[side]=null;amb[side]=null;amb[side+'Act']=null;
      // (あとから動く側が、そのあと技を出しているなら、ここでは引っ込んでいない)
      const acted2=side==='op'?c.first==='me'&&!!c.opAct&&!c.opAct.startsWith('__'):c.first==='op'&&c.myKind==='move'&&!c.myNoAct&&c.vals.oa<c.vals.ob-1;
      if(i===0&&!acted2&&T.hit&&!T.left&&F[side]>0&&F[side]<=T.mx/2&&T.before>T.mx/2&&!(e=>{ // 見込みのダメージに合わない(すぐ引っ込んだのではなく、ターンの終わりの効果で半分以下になった)
        if(!e)return false;const d=T.before-F[side],alt=d+T.post.reduce((a,x)=>a+(x.d||0),0),tl=T.mx*0.015;return d>e[1]*1.25+T.mx*0.03||d>e[1]+tl&&alt>=e[0]-tl&&alt<=e[1]+tl;})(hitEst(c,side,T))){const t=dryTurn(c,Object.assign({},A,{[side]:{v:F[side]}}));if(t&&t.exit&&t.exit[side]){r=t;T=t.T[side];}}
      const one=()=>{
      if(!T.hit){nA[side]=null;return;}
      // タイプ・特性で効かない技は、当たっていない(とびひざげりの反動などで、HPだけ動くことがある)
      if((c.hitSel||{})[side]!==true){const e0=hitEst(c,side,T);if(e0&&e0[1]<=0){nA[side]=null;return;}}
      const s=RU.solveHP(F[side],T.post,T.mx,T.berry,1,c.berry&&c.berry[side]?true:undefined);
      let a=(s.lo+s.hi)/2;if(F[side]<=0&&s.lo===0){a=0; // 0なら技で倒れたものとする
        // あとから動いた側が、そのあとに動いている(技を受けた相手のHPが減っている): 技では倒れず、反動・さめはだ・どくなどで倒れた
        const ot=side==='op'?'me':'op',second=c.first===ot&&(side==='op'?c.opAct&&!c.opAct.startsWith('__'):c.myKind==='move'&&!c.myNoAct),seen=()=>{const t=dryTurn(c,{[side]:{v:0},[ot]:null});return !!t&&F[ot]<t.T[ot].end-Math.max(0.5,t.T[ot].mx*0.015);};
        // (相手は、行動を自分で押して選んだなら動いた。自分は、相手のHPが減っていれば動いた。分からなければ画面で選べる: acted)
        const did=(c.actedSel||{})[side]!=null?c.actedSel[side]:(side==='op'&&!c.opAuto)||(e=>!!e&&e[1]<T.before-1)(hitEst(c,side,T))||seen();
        if(second&&s.hi>=1)amb[side+'Act']=did;
        if(s.hi>=1&&(second?did:(e=>!!e&&e[1]<T.before-1)(hitEst(c,side,T)))){s.lo=1;s.hi=Math.min(s.hi,T.before-1);const e=hitEst(c,side,T);a=Math.max(s.lo,Math.min(s.hi,e?T.before-(e[0]+e[1])/2:(s.lo+s.hi)/2));}}
      // 相手のHPは%でしか分からないので、1%くらいのずれは「変わっていない」とみる
      // (自分のHPも、吸収・反動の量は相手のHPの%から出すので、2くらいずれる)
      if(s.hi>=T.before-(side==='op'?T.mx*0.0101:T.pre.concat(T.post).some(e=>e.dfx)?2.5:0.5)){const g=hitGuess(c,side,T,s);amb[side]=g;
        if(g===false||(g==null&&a>=T.before-0.5)||T.before<=1){nA[side]=null;return;}      // 当たっていない(外れ・まもる・効果なし)
        if(g){s.hi=T.before-1;s.lo=Math.min(s.lo,s.hi);const e=hitEst(c,side,T);if(!(F[side]<=0&&s.lo===0&&e&&e[0]>=T.before))a=Math.max(s.lo,Math.min(s.hi,e?T.before-(e[0]+e[1])/2:(s.lo+s.hi)/2));else a=0;}
      }else if(a>=T.before-0.5){nA[side]=null;return;}
      // 見込みのダメージより ずっと小さいとき(反動・どくなどの量のずれが、少しだけ減ったように見える)は、当たっていない
      else if((c.hitSel||{})[side]==null&&T.before-s.lo<T.mx*0.08&&(e=>!!e&&T.before-s.lo<e[0]*0.25)(hitEst(c,side,T))&&hitGuess(c,side,T,s)===false){nA[side]=null;amb[side]=false;return;}
      nA[side]={v:a};sv[side]=Object.assign(s,{before:T.before,mx:T.mx,a});
      };one();A=Object.assign({},A,nA);
    }
    if(JSON.stringify(A)===A0)break;
  }
  r=dryTurn(c,A);if(!r)return null;
  // 「当たっていない」では入れたHPと合わないとき(1だけのダメージ・量のずれ など): 当たったことにした方が合えば、そちらにする
  for(const side of['me','op']){const T=r.T[side],mv=side==='op'?(c.myKind==='move'&&!c.myNoAct?c.myMove:null):(c.opAct&&!c.opAct.startsWith('__')?c.opAct:null);
    if(A[side]||T.before!=null||T.left||!mv||(D.moves[mv]||{}).cat==='Status'||(c.hitSel||{})[side]===false||amb[side]===false||(e=>e&&e[1]<=0)(hitEst(c,side,T)))continue;const g0=Math.abs(T.end-F[side]);if(g0<=Math.max(2,T.mx*0.015))continue;
    const r2=dryTurn(c,Object.assign({},A,{[side]:'probe'})),T2=r2&&r2.T[side];if(!T2||!T2.hit)continue;
    const s=RU.solveHP(F[side],T2.post,T2.mx,T2.berry,1,c.berry&&c.berry[side]?true:undefined),a=Math.min((s.lo+s.hi)/2,T2.before-1);if(s.gap<g0-1&&a>=0){A=Object.assign({},A,{[side]:{v:a}});r=dryTurn(c,A);sv[side]=Object.assign(s,{unknown:s.unknown||T2.before-a<=1.5,before:T2.before,mx:T2.mx,a});}}
  // バインドの5ターン目: 押されていなければ、HPの差で決める(攻撃を受けていないとき)
  const mb=side=>{const T=r.T[side];return T.pre.concat(T.post).find(e=>e.maybe);};
  let redo=false;c.trapBranch=Object.assign({},c.trapChip||{});
  for(const side of['me','op']){const e=mb(side);if(!e||c.trapBranch[side]!=null)continue;const T=r.T[side];
    if(!T.hit){const evs=x=>T.pre.map(q=>q.maybe?Object.assign({},q,{use:x}):q);
      const d1=Math.abs(RU.runHP(T.start,evs(true),T.mx,T.berry).hp-F[side]),d0=Math.abs(RU.runHP(T.start,evs(false),T.mx,T.berry).hp-F[side]);
      if(d0<d1){c.trapBranch[side]=false;redo=true;}}
    else if(sv[side])sv[side].unknown=true;}
  if(redo){r=dryTurn(c,A);for(const side of['me','op'])if(sv[side]&&r.T[side].hit){const T=r.T[side];const s=RU.solveHP(F[side],T.post,T.mx,T.berry,1,c.berry&&c.berry[side]?true:undefined);sv[side]=Object.assign(s,{before:T.before,mx:T.mx,a:(s.lo+s.hi)/2});A[side]={v:sv[side].a};}}
  return{A,sv,F,r,amb};
}
const readVals=()=>({ob:num('tOB'),oa:num('tOA'),mb:num('tMB'),ma:num('tMA')});
// 自動で入れたHPの変化の一覧
function hpEvText(evs,mx,pct){const u=x=>pct?Math.round(x/mx*100)+'%':Math.round(x);
  return evs.filter(e=>!e.unknown&&!(e.maybe&&e.use===false)&&(e.set!=null||e.d)).map(e=>`${hpkName(e.k)} ${e.set!=null?'→'+u(e.set):(e.d>0?'+':'−')+u(Math.abs(e.d))}`).join('、');}
// 失敗・外れ・効かないことがある変化技(相手に向けた技)。自分に使う技・壁・天気などは、失敗するときが決まっているので出さない
// (まもる などを続けて使ったときは、失敗しやすいので出す)
const canFail=(mv,m,mid)=>RU.toFoe(mv)||!!RU.hpCost(mid)||(RU.isProtect(mid)&&RU.isProtect(m.last_move));
function drawTurnForm(){
  const c=formCtx,B=S.battle,me=myActive(),op=oppActive();
  const on=(x,v)=>x===v?'on':'';
  // メガシンカ
  if($('tMegaC'))$('tMegaC').innerHTML=[...megasOf(op.base)].map(k=>`<button class="chip ${on(c.mega,k)}" data-act="tmega" data-v="${k}">${esc(nm(k))}にメガシンカした</button>`).join('')+`<button class="chip ${on(c.mega,null)}" data-act="tmega" data-v="">していない</button>`;
  // 相手の行動(今使えない技は出さない。「ほかの技…」からは選べる)
  // 今は出せない技(ちょうはつ中の変化技・こだわりやアンコールで固定・出てすぐの技など)は薄く出す(押せば選べる)
  const blk=new Set(oppBlocked(op)),lk=(lockedOf('op',op)||{}).move||null;
  const dimOf=k=>blk.has(k)||(lk&&k!==lk)||((op.vol||[]).includes('taunt')&&D.moves[k]&&D.moves[k].cat==='Status');
  $('tActC').innerHTML=(op.recharge?`<button class="chip ${on(c.opAct,'__status')}" data-act="tact" data-v="__status">反動で動けなかった</button>`:'')+c.moveList.map(k=>`<button class="chip ${on(c.opAct,k)}${dimOf(k)?' dim':''}" data-act="tact" data-v="${k}">${esc(mvn(k))}${c.predP[k]?` <small>${pctTxt(c.predP[k])}</small>`:''}</button>`).join('')+
    `<button class="chip ${on(c.opAct,'__switch')}" data-act="tact" data-v="__switch">交代した</button>${op.recharge?'':`<button class="chip ${on(c.opAct,'__status')}" data-act="tact" data-v="__status">${op.status==='slp'?'ねむっていて動けなかった':'動けなかった'}</button>`}<button class="chip" data-act="tact" data-v="__other">ほかの技…</button>`;
  const opFx=c.opAct&&!c.opAct.startsWith('__')?RU.fx(c.opAct):{};
  const showSw=c.opAct==='__switch'||!!opFx.pivot;
  $('tSwC').hidden=!showSw;
  $('tSwC').innerHTML=`<span class="note" style="margin:0">${c.opAct==='__switch'?'交代先':`${esc(mvn(c.opAct||''))}のあとの交代先`}:</span>`+opOrder2(B,'bring').map(i=>{const m=B.op.mons[i];return i===B.op.active||m.hp<=0||!opCanCome(B,m)?'':`<button class="chip ${on(c.swTo,i)}" data-act="tsw" data-v="${i}">${esc(nm(m.species))}${m.seen?` <small>${Math.round(m.hp*100)}%</small>`:''}</button>`;}).join('');
  // 自分の技で相手が入れ替わる(ほえる・ドラゴンテールなど)
  const myFx=c.myKind==='move'&&!c.myNoAct?RU.fx(c.myMove):{};
  if($('tForceQ')){$('tForceQ').hidden=!myFx.force;$('tForceC').innerHTML=B.op.mons.map((m,i)=>i===((c.opAct==='__switch'||opFx.pivot&&c.first==='op')&&c.swTo!=null?c.swTo:B.op.active)||m.hp<=0||!opCanCome(B,m)?'':`<button class="chip ${on(c.forceTo,i)}" data-act="tforce" data-v="${i}">${esc(nm(m.species))}</button>`).join('');}
  // 自分の交代技(とんぼがえり・ボルトチェンジなど)の交代先
  const bench=B.me.mons.map((m,i)=>i!==B.me.active&&m.hp>0?i:-1).filter(i=>i>=0);
  if($('tFdQ')){$('tFdQ').hidden=!(opFx.force&&bench.length);$('tFdC').innerHTML=B.me.mons.map((m,i)=>i).filter(i=>B.me.mons[i].hp>0&&i!==(myFx.pivot&&c.myPivotTo!=null?c.myPivotTo:B.me.active)).map(i=>`<button class="chip ${on(c.myForceTo,i)}" data-act="tfd" data-v="${i}">${esc(nm(B.me.mons[i].species))} <small>${Math.round(B.me.mons[i].hp*maxHPOf(S.team[B.me.mons[i].slot],B.me.mons[i].species))}</small></button>`).join('');}
  if($('tPvQ')){$('tPvQ').hidden=!(myFx.pivot&&bench.length);$('tPvC').innerHTML=bench.map(i=>{const m=B.me.mons[i];return `<button class="chip ${on(c.myPivotTo,i)}" data-act="tpv" data-v="${i}">${esc(nm(m.species))} <small>${Math.round(m.hp*maxHPOf(S.team[m.slot],m.species))}</small></button>`;}).join('');}
  // 先に動いた側
  // (おたがいに交代したときは、出たときの特性があれば、先に交代した側を出す。素早さの見込みで選んでおく)
  const IN_AB=['intimidate','download','trace','imposter','drizzle','drought','sandstream','snowwarning','electricsurge','grassysurge','mistysurge','psychicsurge','supersweetsyrup'],swB=c.opAct==='__switch'&&c.swTo!=null?B.op.mons[c.swTo]:null;
  const bothSw=c.myKind==='switch'&&!!swB&&(IN_AB.includes(knownAbility('me',me))||sp(swB.species).ab.some(a=>IN_AB.includes(a)));
  const showFirst=bothSw||(c.myKind==='move'&&!c.myNoAct&&c.opAct&&!c.opAct.startsWith('__'));
  $('tFirstQ').hidden=!showFirst;$('tFirstT').textContent=bothSw?'先に交代したのは':'先に動いたのは';
  if(showFirst){const auto=bothSw?c.swFast||null:turnFirstAuto(c);if(!c.firstManual)c.first=auto;
    $('tFirstC').innerHTML=`<button class="chip ${on(c.first,'me')}" data-act="tfirst" data-v="me">自分が先</button><button class="chip ${on(c.first,'op')}" data-act="tfirst" data-v="op">相手が先</button>${auto&&!c.firstManual?'<span class="note" style="margin:0">素早さ・優先度から決まっています</span>':''}`;}
  // HPを入れる相手(技を受けた側)。変わったら「前」と「今」を入れ直す
  const tg=turnTargets(c);
  if(c.hpFor!==tg.op){c.hpFor=tg.op;const ob=tg.op.hp>0?Math.max(1,Math.round(tg.op.hp*100)):0;$('tOB').value=ob;$('tOA').value=ob;$('tOR').value=ob;c.touched.op=false;}
  if(c.hpForMe!==tg.me){c.hpForMe=tg.me;const mx=maxHPOf(S.team[tg.me.slot],tg.me.species),cur=Math.round(tg.me.hp*mx);
    $('tMB').value=cur;$('tMB').max=mx;$('tMA').value=cur;$('tMA').max=mx;$('tMR').max=mx;$('tMR').value=cur;$('tMX').textContent=$('tMX2').textContent='/'+mx;c.touched.me=false;}
  $('tOName').textContent=nm(tg.op.species);$('tMName').textContent=nm(tg.me.species);
  // 見えた持ち物・特性(相手)と、回復するきのみ
  const ot=tg.op,u=usageOf(ot.species),share=k=>{if(!u||!u.nItem)return 0;const f=u.items.find(([x])=>x===k);return f?f[1]/u.nItem:0;};
  let rv='';
  if(!ot.item&&!sp(ot.species).mega){
    const cand=['leftovers','lifeorb','rockyhelmet','sitrusberry','focussash','shellbell','weaknesspolicy','airballoon'].concat(['flameorb','toxicorb','whiteherb','mentalherb','blacksludge','lumberry'].filter(k=>share(k)>=0.03)).filter(k=>D.items[k]).sort((a,b)=>share(b)-share(a)).slice(0,6);
    if(c.rev.item&&!cand.includes(c.rev.item))cand.unshift(c.rev.item);
    rv+=cand.map(k=>`<button class="chip ${on(c.rev.item,k)}" data-act="trev" data-k="item" data-v="${k}">${esc(itn(k))}${share(k)>=0.01?` <small>${pctTxt(share(k))}</small>`:''}</button>`).join('')+`<button class="chip" data-act="trev" data-k="item" data-v="__other">ほかの持ち物…</button>`;}
  const abs=[...new Set(sp(ot.species).ab)];
  if(!ot.ability&&!ot.abilityNow&&abs.length>1&&!sp(ot.species).mega)rv+=abs.map(a=>`<button class="chip ${on(c.rev.ab,a)}" data-act="trev" data-k="ab" data-v="${a}">特性 ${esc(abName(a))}</button>`).join('');
  const opIt=c.rev.item||(!ot.itemGone&&ot.item),myIt=myItem(tg.me);
  if(HEAL_BERRIES.has(opIt))rv+=`<button class="chip ${c.berry.op?'on':''}" data-act="tberry" data-s="op">相手の${esc(itn(opIt))}が発動した</button>`;
  if(HEAL_BERRIES.has(myIt))rv+=`<button class="chip ${c.berry.me?'on':''}" data-act="tberry" data-s="me">自分の${esc(itn(myIt))}が発動した</button>`;
  // はたきおとす: 相手の持ち物がなくなったか(メガストーンは落とせないので、メガシンカしそうな相手では押していないことにする)
  if(c.myKind==='move'&&!c.myNoAct&&c.myMove==='knockoff'&&tg.op===op&&!ot.itemGone&&!RU.stoneFixed(ot,c.rev.item||ot.item)){const g=c.rev.gone!=null?c.rev.gone:!RULE_HOOKS.likelyStone('op',ot);
    rv+=`<button class="chip ${g?'on':''}" data-act="tgone" data-v="${g?0:1}">持ち物を はたきおとした</button>`;}
  // バインドの5ターン目(4〜5ターンのどちらか)
  for(const [side,m] of [['op',tg.op],['me',tg.me]])if((m.vol||[]).includes('partiallytrapped')&&!m.trapGrip&&(m.trapN||0)===4)
    rv+=`<button class="chip ${c.trapChip[side]===false?'on':''}" data-act="ttrap" data-s="${side}">${side==='op'?'相手':'自分'}のバインドが解けた(このターンのダメージなし)</button>`;
  $('tRevQ').hidden=!rv;$('tRevC').innerHTML=rv;$('tRevQ').querySelector('b').textContent=/バインド/.test(rv)&&!/data-k=/.test(rv)?'起きたこと(持ち物・特性・バインド)':'見えた持ち物・特性';
  // 追加効果など(運で起きるもの・外れたか・あばれ続けるか・動けなかったか)
  const fxs=[];
  if(c.myKind==='move'&&!c.charged){
    const mv=D.moves[c.myMove]||{},si=RU.sleepInfo(me);
    fxs.push(`<button class="chip ${c.myNoAct?'on':''}" data-act="tnoact">${me.status==='slp'?`ねむっていて動けなかった${si?`(起きる確率 ${pctTxt(si.pWake)})`:''}`:me.status==='frz'?'こおっていて動けなかった':'自分は動けなかった(まひ・ひるみ・こんらんなど)'}</button>`);
    if(!c.myNoAct){
      RU.chances(c.myMove,'あなた','相手').forEach(x=>fxs.push(`<button class="chip ${c.myCh.includes(x.i)?'on':''}" data-act="tch" data-s="me" data-i="${x.i}">${esc(x.label)}</button>`));
      // 接触技: 相手の特性(ほのおのからだ・せいでんき・どくのトゲ・ほうし)で状態異常になったか(押すと、相手の特性も分かる)
      if(RU.contact('me',me,c.myMove)&&!me.status){const fo=tg.op===op&&c.mega&&!op.mega?{species:c.mega}:tg.op,ab=fo.abilityNow||fo.ability||null,cand=(ab?[ab]:[...new Set(sp(fo.species).ab)]).filter(a=>CONTACT_ST[a]);
        cand.forEach(a=>{const st=CONTACT_ST[a];fxs.push(`<button class="chip ${c.myAbSt===a?'on':''}" data-act="tabst" data-v="${a}">相手の${esc(abName(a))}で自分が${ST[st]||st}</button>`);});}
      if(mv.cat==='Status'&&canFail(mv,me,c.myMove))fxs.push(`<button class="chip ${c.myMiss?'on':''}" data-act="tmiss" data-s="me">自分の${esc(mvn(c.myMove))}は外れた・効かなかった</button>`);
    }
  }
  if(c.opAct&&!c.opAct.startsWith('__')){
    const mv=D.moves[c.opAct]||{};
    RU.chances(c.opAct,'相手','あなた').forEach(x=>fxs.push(`<button class="chip ${c.opCh.includes(x.i)?'on':''}" data-act="tch" data-s="op" data-i="${x.i}">${esc(x.label)}</button>`));
    if(mv.cat==='Status'&&canFail(mv,op,c.opAct))fxs.push(`<button class="chip ${c.opMiss?'on':''}" data-act="tmiss" data-s="op">相手の${esc(mvn(c.opAct))}は外れた・効かなかった</button>`);
  }
  // 連続技の回数・みがわりが消えたか・運で起きる特性(自分の技と相手の技)
  const opF=c.mega&&!op.mega?Object.assign({},op,{species:c.mega,ability:null,abilityNow:null}):op,atk=[];
  if(c.myKind==='move'&&!c.charged&&!c.myNoAct)atk.push(['me',me,c.myMove,tg.op===op?opF:tg.op]);if(c.opAct&&!c.opAct.startsWith('__')&&!RU.needsCharge(c.opAct,'op',op,B))atk.push(['op',opF,c.opAct,tg.me]);
  for(let [sd,m,mid,foe] of atk){const who=sd==='me'?'自分':'相手',mh=D.moves[mid]&&D.moves[mid].cat!=='Status'?K.multiHit(mid,{species:m.species,ability:knownAbility(sd,m)}):null;
    if(mh&&!mh.skill&&Object.keys(mh.probs).length>1){const v=c[sd==='me'?'myHits':'opHits'];fxs.push(`<span class="note" style="margin:0">${who}の${esc(mvn(mid))}が当たった回数:</span>`+Object.keys(mh.probs).map(n=>`<button class="chip ${v===+n?'on':''}" data-act="thits" data-s="${sd}" data-v="${n}">${n}回</button>`).join(''));}
    // このターンに、先に動いて みがわりを出した
    const fmv=sd==='me'?c.opAct:c.myMove;if(foe&&fmv==='substitute'&&c.first&&c.first!==sd&&!(sd==='me'?c.opMiss:c.myMiss)&&!(foe.vol||[]).includes('substitute'))foe=Object.assign({},foe,{vol:(foe.vol||[]).concat('substitute'),subHP:0.25});
    if(foe&&RU.hitsSub(sd,m,foe,mid)){const on2=sd==='me'?'op':'me',br=subBreaks(c,on2,mid,subDmg(on2,mid,oppAfterForm(c)));fxs.push(`<button class="chip ${br?'on':''}" data-act="tsub" data-s="${on2}" data-v="${br?0:1}">${on2==='op'?'相手':'自分'}の みがわりが消えた</button><button class="chip ${c[sd==='me'?'myMiss':'opMiss']?'on':''}" data-act="tmiss" data-s="${sd}">${who}の${esc(mvn(mid))}は みがわりにも当たらなかった</button>`);}
    else abLuck(sd,m,mid,foe).forEach(x=>fxs.push(`<button class="chip ${(c.abEv||[]).includes(x.key)?'on':''}" data-act="tabev" data-v="${x.key}">${esc(x.label)}</button>`));}
  // あばれる技が続くか・つかれはてて こんらんしたか、こんらんが解けたか、ムラっけで変わった能力
  for(const [sd,m] of [['me',c.myKind==='move'&&!c.charged?me:null],['op',c.opAct&&c.opAct!=='__switch'?op:null]]){if(!m)continue;const who=sd==='me'?'自分':'相手',L=m.lock&&!m.lock.charge?m.lock:null,act=sd==='me'?!c.myNoAct:!c.opAct.startsWith('__');
    if(L){const cont=c[sd==='me'?'myCont':'opCont'],f0=(c.fat||{})[sd];if((L.n||1)===1&&act)fxs.push(`<button class="chip ${cont?'on':''}" data-act="tcont" data-s="${sd}">${who}の${esc(mvn(L.move))}がまだ続く(3ターン目へ)</button>`);
      if(!cont)fxs.push(`<button class="chip ${f0===false?'on':''}" data-act="tfat" data-s="${sd}" data-v="0">${who}は こんらんしなかった</button><button class="chip ${f0?'on':''}" data-act="tfat" data-s="${sd}" data-v="1">つかれはてて こんらんした</button>`);}
    if((m.vol||[]).includes('confusion'))fxs.push(`<button class="chip ${(c.confEnd||{})[sd]?'on':''}" data-act="tconf" data-s="${sd}">${who}の こんらんが解けた</button>`);}
  const em={me:opFx.force&&c.myForceTo!=null?B.me.mons[c.myForceTo]:myFx.pivot&&c.myPivotTo!=null?B.me.mons[c.myPivotTo]:me,
    op:myFx.force&&c.forceTo!=null?B.op.mons[c.forceTo]:(c.opAct==='__switch'||opFx.pivot)&&c.swTo!=null?B.op.mons[c.swTo]:c.mega&&!op.mega?{species:c.mega}:op};
  for(const [sd,m] of [['me',em.me],['op',em.op]]){const s0=sp(m.species),u0=usageOf(m.species),may=sd==='op'&&!s0.mega&&!m.ability&&!m.abilityNow&&s0.ab.includes('moody')&&!(m.abNot||[]).includes('moody')&&u0&&(u0.abil||[]).some(([a,n])=>a==='moody'&&n/Math.max(1,u0.abil.reduce((x,[,y])=>x+y,0))>=0.1),ab=m.hp===0?null:knownAbility(sd,m)||(may?'moody':null);if(ab!=='moody')continue;const q=(c.moody||{})[sd]||{};
    for(const [k,t] of [['up','上がった(+2)'],['dn','下がった(−1)']])fxs.push(`<span class="note" style="margin:0">${sd==='me'?'自分':'相手'}の ムラっけで${t}:</span>`+Object.keys(BO).map(s=>`<button class="chip ${q[k]===s?'on':''}" data-act="tmoody" data-s="${sd}" data-k="${k}" data-v="${s}">${BO[s]}</button>`).join(''));}
  // 天気・フィールド・壁が、ふつうより長く続いているか(相手の持ち物が分からないとき。このターンで終わるはずのものだけ)
  for(const [k,x] of longEnds()){const on2=(c.long||{})[k]!=null?c.long[k]:x.p>=0.5;fxs.push(`<button class="chip ${on2?'on':''}" data-act="tlong" data-k="${k}" data-v="${on2?0:1}">${esc(x.name)}が まだ続いている(${esc(itn(x.it))})</button>`);}
  // さいきのいのり: 復活したポケモン
  for(const [sd,mid] of [['me',c.myKind==='move'&&!c.myNoAct?c.myMove:null],['op',c.opAct]])if(mid==='revivalblessing'){const L=B[sd].mons.map((m,i)=>m.hp<=0&&(sd==='me'||m.seen)?i:-1).filter(i=>i>=0),cur=reviveIdx(c,sd);
    fxs.push(`<span class="note" style="margin:0">${sd==='me'?'自分':'相手'}の 復活したポケモン:</span>`+(L.length?L.map(i=>`<button class="chip ${cur===i?'on':''}" data-act="trevive" data-s="${sd}" data-v="${i}">${esc(nm(B[sd].mons[i].species))}</button>`).join(''):'<span class="note" style="margin:0">たおれた味方がいないので失敗</span>'));}
  $('tFxQ').hidden=!fxs.length;$('tFxC').innerHTML=fxs.join('');
  // 当たらなかったときの今のHP(入れていなければ、これを入れておく)と、計算の目安
  c.vals=readVals();
  c.nohit=dryTurn(c,{me:null,op:null});c.probe=dryTurn(c,{me:'probe',op:'probe'});
  if(c.nohit){
    const eo=Math.round(c.nohit.T.op.end/c.nohit.T.op.mx*100),em=Math.round(c.nohit.T.me.end);
    if(!c.touched.op){$('tOA').value=eo;$('tOR').value=eo;}
    if(!c.touched.me){$('tMA').value=em;$('tMR').value=em;}
    c.nohitVals={op:eo,me:em};
  }
  drawTurnHints();
  drawTurnPreview();
  saveTurnDraft();
}
// ---------- 入れかけのターンの結果を残す(閉じてしまった・アプリが落ちたときに、続きから入れ直す) ----------
const DRAFT_SEL=['long','hitSel','actedSel','myForceTo','opAuto','confEnd','fat','moody','opAct','myAbSt','abEv','revive','subBroke','myHits','opHits','swTo','forceTo','myPivotTo','first','firstManual','mega','myCh','opCh','myMiss','opMiss','myCont','opCont','myNoAct','rev','berry','trapChip','trapBranch','moveList'];
let DRAFT_T=0;
function saveTurnDraft(now){
  const d=S.turnDraft;if(!d||formKind!=='turn'||!formCtx||!$('tOA'))return;
  const c=formCtx;d.sel={};for(const k of DRAFT_SEL)if(c[k]!==undefined)d.sel[k]=JSON.parse(JSON.stringify(c[k]));
  d.vals={tOB:$('tOB').value,tOA:$('tOA').value,tMB:$('tMB').value,tMA:$('tMA').value,tMC:!!($('tMC')&&$('tMC').checked),tOC:!!($('tOC')&&$('tOC').checked),tItem:$('tItem')?$('tItem').value:''};
  d.touched=Object.assign({},c.touched);
  clearTimeout(DRAFT_T);if(now)save();else DRAFT_T=setTimeout(save,600);
}
// 入れ直せるか: 同じターンで、そのあとに「1つ戻す」の控えが増えていない(ほかの操作をしていない)
function draftOk(){const d=S.turnDraft,B=S.battle;return !!(d&&d.ctx&&B&&!B.over&&d.turn===B.turn&&d.histLen===(S.hist||[]).length);}
function restoreDraft(d){
  if(formKind!=='turn'||!formCtx)return;
  if(d.sel)Object.assign(formCtx,JSON.parse(JSON.stringify(d.sel)));
  drawTurnForm();
  if(d.vals){for(const k of['tOB','tOA','tMB','tMA'])if($(k)&&d.vals[k]!=null&&d.vals[k]!=='')$(k).value=d.vals[k];
    if($('tOR'))$('tOR').value=$('tOA').value;if($('tMR'))$('tMR').value=$('tMA').value;
    if($('tMC'))$('tMC').checked=!!d.vals.tMC;if($('tOC'))$('tOC').checked=!!d.vals.tOC;if($('tItem')&&d.vals.tItem)$('tItem').value=d.vals.tItem;}
  formCtx.touched=Object.assign({op:false,me:false},d.touched||{});
  drawTurnHints();drawTurnPreview();
}
// 入れ直す: 記録したターンなら、その記録を取り消して入れ直す。閉じたときに入った技の効果は、戻してから入れ直す
function reopenTurn(){
  const d=S.turnDraft;if(!draftOk())return false;
  // 開くと控えが新しい画面の中身で上書きされるので、先に写しをとっておく
  const snap=JSON.parse(JSON.stringify(d)),B=S.battle;
  if(d.saved){undo();}
  else if(d.ctx.myKind==='move'&&!B.pendingMove){undo();const ctx=doUse(d.k,d.id);if(!ctx)return false;restoreDraft(snap);if(S.turnDraft)S.turnDraft.dismissed=false;saveTurnDraft(true);return true;}
  Object.assign(d,{saved:false,dismissed:false,histLen:(S.hist||[]).length,turn:S.battle.turn});
  rerender();openTurnForm(d.ctx);restoreDraft(snap);saveTurnDraft(true);return true;
}
// 計算の目安(ダメージ計算 → 反動・ターンの終わりの効果まで入れた、今のHPの範囲)
function drawTurnHints(){
  const c=formCtx,me=myActive(),op=oppActive(),tg=turnTargets(c);
  let P=c.probe;
  // ダメージ計算の幅(相手: %、自分: HP)
  const myDmg=c.myKind==='move'&&!c.myNoAct&&!c.charged&&D.moves[c.myMove]&&D.moves[c.myMove].cat!=='Status';
  const cand=LAST&&LAST.cands.find(x=>x.kind==='move'&&x.id===c.myMove);
  const at=(side,T)=>{try{return rangeAt(c,side,T);}catch(e){return null;}};
  const opC=P&&myDmg&&cand&&cand.range&&tg.op===op&&P.T.op.hit?[cand.range[0]/100*P.T.op.mx,cand.range[1]/100*P.T.op.mx]:null,opA=P&&myDmg&&P.T.op.hit?at('op',P.T.op):null,opR=opA&&opA[1]>0?opA:opC;
  // 相手が先に動いて、ダメージが「これにした」を押したときの計算と変わったとき(倒せる確率は出さない)
  const opMoved=!!(opA&&opC&&Math.abs(opA[0]-opC[0])+Math.abs(opA[1]-opC[1])>P.T.op.mx*0.02);
  let meR=P&&P.T.me.hit?at('me',P.T.me):null,noEff=false;if(meR&&!(meR[1]>0))meR=null;
  if(!meR&&P&&c.opAct&&!c.opAct.startsWith('__')&&D.moves[c.opAct]&&D.moves[c.opAct].cat!=='Status'&&tg.me===me){
    const rg=K.rangeFromOpp(oppAfterForm(c),nowSpec(me),c.opAct,fieldNow(),inferOf(op),bpFor('op',op,c.opAct,c.first==='op'?'first':c.first==='me'?'last':null));
    if(rg&&rg[1]>0&&P.T.me.hit)meR=rg;else if(rg&&rg[1]<=0)noEff=true;}
  // ダメージの真ん中で当たったとして、もう一度たどる(反動・吸収の量を合わせる)
  if(opR||meR){const A={me:meR?{v:Math.max(0,P.T.me.before-(meR[0]+meR[1])/2)}:'probe',op:opR?{v:Math.max(0,P.T.op.before-(opR[0]+opR[1])/2)}:'probe'};const P2=dryTurn(c,A);if(P2)P=P2;}
  const endOf=(T,d)=>RU.runHP(T.before-d,T.post,T.mx,T.berry).hp;
  let q=`<button class="chip" data-act="qfill" data-t="tOA" data-v="0">たおした</button>`;
  if(opR&&P.T.op.hit){const T=P.T.op,lo=Math.round(endOf(T,opR[1])/T.mx*100),hi=Math.round(endOf(T,opR[0])/T.mx*100);if(hi>0)q+=lo===hi?`<button class="chip" data-act="qfill" data-t="tOA" data-v="${lo}">計算どおり ${lo}%</button>`:`<span class="hint">計算では 今${lo+'〜'+hi}%</span>`;}
  // 「だいたい」で入れる設定なら、よく使う目安のボタンも出す
  // 倒せる確率(16通りの乱数・急所・命中・持ち物の見込み)が五分五分に近いとき
  const subOp=myDmg&&RU.hitsSub('me',me,op,c.myMove);if(subOp)q+='<span class="hint">みがわりが受けるので、HPは減りません</span>';
  if(!subOp&&!opMoved&&myDmg&&cand&&cand.ko&&cand.ko.p[0]>0.005&&cand.ko.p[0]<0.995&&tg.op===op)q+=`<span class="hint">倒せる確率 ${CalcFeat.pctKo(cand.ko.p[0])}</span>`;
  if(PREF.hpTol==='rough')q+=[75,50,25].map(v=>`<button class="chip" data-act="qfill" data-t="tOA" data-v="${v}">約${v}%</button>`).join('');
  if(c.nohitVals)q+=`<button class="chip" data-act="qfill" data-t="tOA" data-v="${c.nohitVals.op}">ダメージなし</button>`;
  $('tOQ').innerHTML=q;
  let q2=`<button class="chip" data-act="qfill" data-t="tMA" data-v="0">たおされた</button>`;
  if(meR&&P.T.me.hit){const T=P.T.me,lo=Math.round(endOf(T,meR[1])),hi=Math.round(endOf(T,meR[0]));if(hi>0)q2+=lo===hi?`<button class="chip" data-act="qfill" data-t="tMA" data-v="${lo}">計算どおり ${lo}</button>`:`<span class="hint">計算では 今${lo+'〜'+hi}</span>`;}
  else if(noEff)q2+='<span class="hint">この技は効かない計算です</span>';
  if(c.opAct&&D.moves[c.opAct]&&RU.hitsSub('op',op,tg.me,c.opAct))q2+='<span class="hint">みがわりが受けるので、HPは減りません</span>';
  if(meR&&P.T.me.hit){const tk=threatKo(c.opAct);if(tk&&tk.p[0]>0.005&&tk.p[0]<0.995)q2+=`<span class="hint">倒される確率 ${CalcFeat.pctKo(tk.p[0])}</span>`;}
  if(c.nohitVals)q2+=`<button class="chip" data-act="qfill" data-t="tMA" data-v="${c.nohitVals.me}">ダメージなし</button>`;
  $('tMQ').innerHTML=q2;
}
// 入れたHPから逆算した「技を受けた直後のHP」と、自動で入れる効果
let PREV_RAF=0;
function schedTurnPreview(){if(PREV_RAF)return;PREV_RAF=requestAnimationFrame(()=>{PREV_RAF=0;drawTurnPreview();});}
function drawTurnPreview(){
  const c=formCtx;if(!c||formKind!=='turn'||!$('tOP'))return;
  const v=readVals();if([v.ob,v.oa,v.mb,v.ma].some(x=>!(x>=0)))return;
  c.vals=v;autoFill(c);const sol=solveTurn(c);if(!sol)return;c.sol=sol;
  const line=side=>{const T=sol.r.T[side],s=sol.sv[side],pct=side==='op',u=x=>pct?Math.round(x/T.mx*100)+'%':Math.round(x)+'';
    const out=[];
    if(s){let t=`技を受けた直後 <b>${s.hi-s.lo>2?u(s.lo)+'〜'+u(s.hi):u(s.a)}</b>`;if(s.unknown||s.hi-s.lo>0.15*s.mx||(sol.F[side]<=0&&s.hi>0.5))t+='(はっきりしないので型の推定には使いません)';out.push(t);}
    const evs=hpEvText(T.pre.concat(T.post),T.mx,pct);if(evs)out.push('自動で入れる効果: '+esc(evs));
    // 回復などで、当たったのか当たっていないのかHPだけでは分からないとき: どちらとみているかを出して、直せるようにする
    const am=(sol.amb||{})[side],mv=side==='op'?c.myMove:c.opAct;if(am!=null&&D.moves[mv])out.push(`${esc(mvn(mv))}は ${am?'当たった':'当たっていない'}とみています <button class="chip" data-act="thitsel" data-s="${side}" data-v="${am?0:1}">${am?'当たっていない(外れた・効かなかった)':'当たった'}</button>`);
    const ac=(sol.amb||{})[side+'Act'],am2=side==='op'?c.opAct:c.myMove;if(ac!=null&&D.moves[am2])out.push(`倒れる前に ${esc(mvn(am2))}を ${ac?'出した':'出していない'}とみています <button class="chip" data-act="tacted" data-s="${side}" data-v="${ac?0:1}">${ac?'出していない':'出した'}</button>`);
    if(T.left)out.push('引っ込む前に見えていたHPを入れてください');
    return out.join('<br>');};
  $('tOP').innerHTML=line('op');$('tMP').innerHTML=line('me');
}
// 片方のHPだけ入れたとき: もう片方のHPを、入れたHPから分かる分(反動・いのちのたま・吸収・ゴツゴツメット・さめはだ・とびだすなかみ など)で入れておく。
// (攻撃を受けたかは分からないので、受けていないときのHP。自分で入れたら、そのまま使う)
function autoFill(c){
  const t=c.touched||{};if(!!t.op===!!t.me||!c.nohit)return;
  const from=t.op?'op':'me',to=t.op?'me':'op',pr=dryTurn(c,{[from]:'probe',[to]:null});if(!pr)return;
  const T=pr.T[from],F=from==='op'?c.vals.oa/100*T.mx:c.vals.ma;let a=null;
  if(T.hit){const s=RU.solveHP(F,T.post,T.mx,T.berry),x=F<=0&&s.lo===0?0:(s.lo+s.hi)/2;if(x<T.before-0.5)a={v:x};}
  const r=a?dryTurn(c,{[from]:a,[to]:null}):c.nohit;if(!r)return;
  const e=r.T[to].end;
  if(to==='me'){const v=Math.round(e);$('tMA').value=v;$('tMR').value=v;c.vals.ma=v;}
  else{const v=Math.round(e/r.T.op.mx*100);$('tOA').value=v;$('tOR').value=v;c.vals.oa=v;}
}
// HPの変化から、相手の持ち物・特性が分かるとき(はっきり言えるときだけ)。{rev: {item|ab}, tip: 受けたときに発動した持ち物, why}
function revealFromHP(c,sol){
  const B=S.battle,op=oppActive(),me=myActive(),R=sol.r,T=R.T;if(!op||!me||B.op.mons[T.op.idx]!==op&&!c.mega)return null;
  const opT=B.op.mons[T.op.idx],meT=B.me.mons[T.me.idx],noItem=!opT.item&&!opT.itemGone&&!c.rev.item&&!c.itemTip&&!sp(c.mega||opT.species).mega,
    abs=[...new Set(sp(c.mega||opT.species).ab)],noAb=!c.mega&&!opT.ability&&!opT.abilityNow&&!c.rev.ab&&abs.length>1;
  const myMv=c.myKind==='move'&&!c.myNoAct&&!c.charged?c.myMove:null,opMv=c.opAct&&!c.opAct.startsWith('__')?c.opAct:null,clean=x=>!x.pre.concat(x.post).some(e=>e.unknown||e.soft||e.maybe);
  const isDmg=k=>k&&D.moves[k]&&D.moves[k].cat!=='Status';
  // さめはだ・ゴツゴツメット: 自分の接触技を当てて、相手の攻撃は受けていないのに、自分のHPがちょうど1/8(1/6)減った
  if(myMv&&isDmg(myMv)&&T.op.hit&&!T.me.hit&&meT===me&&!isDmg(opMv)&&clean(T.me)&&RU.contact('me',me,myMv)){
    const mx=T.me.mx,n=hitsOf(c,'me',me,myMv),d=Math.round(T.me.end)-c.vals.ma;
    if(d>0&&d===Math.floor(mx/8)*n&&noAb&&abs.includes('roughskin'))return{rev:{ab:'roughskin'},why:'接触したときのダメージから'};
    if(d>0&&d===Math.floor(mx/6)*n&&noItem)return{rev:{item:'rockyhelmet'},why:'接触したときのダメージから'};
  }
  // 相手のHPを「だいたい」で入れる設定のときは、相手のHPの差からは決めない
  if(PREF.hpTol==='rough')return null;
  if(opT===op&&noItem&&!T.op.hit&&clean(T.op)&&!T.op.ate&&!c.mega){
    const d=c.vals.oa-T.op.end/T.op.mx*100,quiet=!(op.vol||[]).some(v=>['leechseed','partiallytrapped','curse','saltcure','aquaring','ingrain'].includes(v)),heal=opMv&&(((D.moves[opMv]||{}).flags||[]).includes('heal')||RU.fx(opMv).drain);
    // たべのこし: 攻撃を受けず、回復する技も使っていないのに、1/16(6%くらい)回復した
    if(quiet&&!heal&&d>=4.9&&d<=7.6&&c.vals.oa<100)return{rev:{item:sp(op.species).types.includes('Poison')&&shareOf(op,'blacksludge')>shareOf(op,'leftovers')?'blacksludge':'leftovers'},why:'ターンの終わりの回復から'};
    // いのちのたま: 相手の攻撃を受けて、こちらは攻撃を当てていないのに、相手のHPが1/10減った
    if(quiet&&!heal&&isDmg(opMv)&&(T.me.hit)&&!RU.fx(opMv).recoil&&!RU.fx(opMv).mindblown&&d<=-8.9&&d>=-11.1&&c.vals.oa>0)return{rev:{item:'lifeorb'},why:'攻撃したあとのHPの減り方から'};
  }
  // きあいのタスキ: 満タンから、いちばん小さいダメージでも倒れるはずの技(連続技でない)を受けて、1%だけ残った
  if(myMv&&isDmg(myMv)&&opT===op&&noItem&&T.op.hit&&c.vals.ob>=100&&c.vals.oa===1&&!abs.includes('sturdy')&&!K.multiHit(myMv,nowSpec(me))){
    const g=K.rangeVsOpp(nowSpec(me),oppAfterForm(c),myMv,fieldNow(),inferOf(op),bpFor('me',me,myMv,null));if(g&&g.lo>=101)return{tip:'focussash',why:'倒れるはずの攻撃で1%残ったので'};}
  return null;
}
const shareOf=(m,k)=>{const u=usageOf(m.species);if(!u||!u.nItem)return 0;const f=u.items.find(([x])=>x===k);return f?f[1]/u.nItem:0;};
function openTurnForm(ctx){
  const me=myActive(),op=oppActive();if(!op||!me)return;
  const B=S.battle,t=S.team[me.slot],mx=maxHPOf(t,me.species);
  // 相手の行動の候補: 予想の高い順、見えた技、上位勢がよく使う技(今使えない技は外す)
  const pred=LAST&&LAST.oppPred?LAST.oppPred.list.filter(x=>x.kind==='move'):[],predP={};pred.forEach(x=>{predP[x.id]=x.p;});
  // 結果を入れるターンの状態で判定する(「これにした」でターンが1つ進んでいるので、場に出てからのターン数は1つ前)
  const opThen=Object.assign({},op,{turns_in:Math.max(1,(op.turns_in||1)-1)});
  const u=usageOf(op.species),bl=new Set(oppBlocked(opThen));
  let moveList=[...new Set(pred.map(x=>x.id).concat(op.moves).concat(u?u.moves.map(([k])=>k):[]))].filter(x=>D.moves[x]&&!bl.has(x)).slice(0,6);
  if(op.lock&&D.moves[op.lock.move])moveList=[op.lock.move].concat(moveList.filter(x=>x!==op.lock.move));
  // ねむり・こおり: 起きる見込みが半分より低ければ「動けなかった」を先に選んでおく
  const si=RU.sleepInfo(me),sleepy=ctx.myKind==='move'&&!['sleeptalk','snore'].includes(ctx.myMove)&&((si&&si.pWake<0.5)||me.status==='frz');
  // 相手の技が決まっているとき(反動・あばれる・溜め・持ち物が分かっているこだわり・アンコール)は、その技を先に選んでおく(違えば押し直せる)
  const fixedMv=op.recharge?'__status':(lockedOf('op',op)||{}).move||null;
  formKind='turn';formCtx=Object.assign({},ctx,{hitSel:{},opAuto:!!fixedMv,opAct:fixedMv,swTo:null,forceTo:null,myPivotTo:null,first:null,firstManual:false,mega:oppPlan(op)||null,canMega:!op.mega&&!megaUsed('op')&&megasOf(op.base).length>0&&!(op.item&&!op.itemGone&&!(D.items[op.item]||{}).mega),moveList,predP,hpFor:null,hpForMe:null,
    myCh:[],opCh:[],myMiss:false,opMiss:false,myCont:false,opCont:false,myNoAct:!!sleepy,rev:{item:null,ab:null},abEv:[],revive:{},subBroke:{},myHits:null,opHits:null,berry:{me:false,op:false},trapChip:{},trapBranch:{},touched:{op:false,me:false}});
  const myCur=Math.round(me.hp*mx),myDmg=ctx.myKind==='move'&&!ctx.charged&&D.moves[ctx.myMove]&&D.moves[ctx.myMove].cat!=='Status';
  $('fmT').textContent=`ターン${B.turn-1}の結果`;
  // このターンに自分がしたこと(フォームの上に出す)
  const myTxt=ctx.myKind==='move'?`${esc(nm(me.species))}の <b>${esc(mvn(ctx.myMove))}</b>`:ctx.myKind==='switch'?`<b>${esc(nm(me.species))}</b> に交代`:'反動で動けない';
  $('fmB').innerHTML=`<div class="frm tf">${S.guideTurn?'':'<p class="info" style="margin-top:0">番号の順に押すだけです。HPは、ゲームの画面に出ている相手の%と、自分の数字を入れます(わからなければ、そのままでも記録できます)。 <button class="chip" data-act="guideturn">わかった</button></p>'}
   <div class="tctx"><span class="note" style="margin:0">自分</span><span>${myTxt}</span><span class="note" style="margin:0">→ 相手はどうした?</span></div>
   ${ctx.charged?`<p class="info" style="margin:0"><b>${esc(mvn(ctx.myMove))}は溜めのターン</b>(ダメージは次のターン)</p>`:''}
   ${formCtx.canMega?`<div class="q"><b><span class="step">1</span>相手はメガシンカした?</b><div class="chips" id="tMegaC"></div></div>`:''}
   <div class="q"><b><span class="step">${formCtx.canMega?2:1}</span>相手の行動</b><div class="chips" id="tActC"></div><div class="chips" id="tSwC" hidden></div></div>
   <div class="q" id="tForceQ" hidden><b>入れ替わって出てきた相手</b><div class="chips" id="tForceC"></div></div>
   <div class="q" id="tFirstQ" hidden><b id="tFirstT">先に動いたのは</b><div class="chips" id="tFirstC"></div></div>
   <div class="q" id="tPvQ" hidden><b>${esc(mvn(ctx.myMove||''))}のあとの自分の交代先</b><div class="chips" id="tPvC"></div></div>
   <div class="q" id="tFdQ" hidden><b>引きずり出された自分のポケモン</b><div class="chips" id="tFdC"></div></div>
   <div class="q" id="tHPq"><b><span class="step">${formCtx.canMega?3:2}</span>ターンの終わりのHP</b>
   <div class="hpq"><div class="qh"><span><b>相手</b> <span class="note" id="tOName"></span></span>
    <span class="note">はじめ <input type="number" inputmode="numeric" class="mini-in" id="tOB" min="1" max="100" aria-label="相手のHP(ターンのはじめ)">%</span></div><div class="hp"><input type="range" id="tOR" min="0" max="100" step="1" aria-label="相手のHP"><span class="hpn"><input type="number" inputmode="numeric" id="tOA" enterkeyhint="next" min="0" max="100" aria-label="相手のHP %">%</span></div><div class="chips qk" id="tOQ"></div><p class="note tpv" id="tOP"></p></div>
   <div class="hpq"><div class="qh"><span><b>自分</b> <span class="note" id="tMName"></span></span><span class="note">はじめ <input type="number" inputmode="numeric" class="mini-in" id="tMB" value="${myCur}" min="1" max="${mx}" aria-label="自分のHP(ターンのはじめ)"><span id="tMX">/${mx}</span></span></div>
    <div class="hp"><input type="range" id="tMR" min="0" max="${mx}" step="1" value="${myCur}" aria-label="自分のHP"><span class="hpn"><input type="number" inputmode="numeric" id="tMA" enterkeyhint="done" min="0" max="${mx}" value="${myCur}" aria-label="自分のHP"><span id="tMX2">/${mx}</span></span></div><div class="chips qk" id="tMQ"></div><p class="note tpv" id="tMP"></p></div></div>
   <div class="q" id="tFxQ" hidden><b>起きたこと(あれば押す)</b><div class="chips" id="tFxC"></div></div>
   <div class="q" id="tRevQ" hidden><b>見えた持ち物・特性</b><div class="chips" id="tRevC"></div></div>
   <details><summary>急所・持ち物(あれば)</summary>${myDmg?'<label class="ck"><input type="checkbox" id="tMC">自分の技が急所に当たった</label>':''}<label class="ck"><input type="checkbox" id="tOC">相手の技が急所に当たった</label>${myDmg?opItemSelect('tItem',ctx.myMove):''}</details>
   <details><summary>HPの入れ方</summary><p class="note" style="margin-top:0">HPはターンの終わりの、今の画面の数字を入れます。反動・いのちのたま・たべのこし・天気・どくなどは自動で戻して「技を受けた直後」を出します。能力変化・状態異常・設置技なども、技の効果から自動で入れます。</p></details>
   <p class="warn" id="fErr" role="alert"></p>
   <div class="two tfa"><button class="btn" data-act="fclose">入れない</button><button class="btn pri" data-act="tsave">記録する</button></div></div>`;
  if(!S.turnDraft||S.turnDraft.turn!==B.turn||S.turnDraft.histLen!==(S.hist||[]).length)S.turnDraft={k:ctx.k,id:ctx.id,ctx:Object.assign({},ctx),turn:B.turn,histLen:(S.hist||[]).length,sel:null,vals:null,touched:null,saved:false};
  drawTurnForm();
  openLayer('form');
}
// 技の効果を入れる(能力変化・状態異常・場・持ち物・特性)。r: rules.js の afterMove に渡す結果
function applyMove(side,mid,r){
  const B=S.battle,ctx=ruleCtx(side);if(!ctx.user||!mid)return{};
  const res=RU.afterMove(side,mid,r,B,ctx);
  if(res.texts&&res.texts.length)addLog(`${side==='me'?'自分':'相手'}の${mvn(mid)}: ${res.texts.join('、')}`);
  return res;
}
function finishMyMove(){
  // 結果を入れずに閉じたときは、自分の技は当たったものとして効果を入れる(HPは変えない)
  const B=S.battle;if(!B||!B.pendingMove)return;
  const pm=B.pendingMove;B.pendingMove=null;
  const me=B.me.mons[pm.mi];if(!me||me.hp<=0||B.me.mons[B.me.active]!==me)return;
  const t=RU.preMove('me',me,pm.id,B,'あなた');if(t.length)addLog(t.join('、'));
  applyMove('me',pm.id,{hit:true,charged:pm.charged});
  endOfTurn();
}
// このターンの終わりで切れるはずの、相手が出した天気・フィールド・壁(持ち物が分からず、8ターン続くかもしれないもの)。[[鍵, {name, it, i, p: その持ち物の見込み}]]
function longEnds(){
  const B=S.battle,out=[],R=B.turn-1;if(!B.durV)return out;
  for(const [k,x] of Object.entries(B.longBy||{})){if(!x)continue;const m=B.op.mons[x.i];if(!m||m.item||m.itemGone)continue;
    const c=k.startsWith('op:')?k.slice(3):null,until=k==='weather'?B.weather&&B.weatherUntil:k==='terrain'?B.terrain&&B.terrainUntil:B.op.conds[c]&&(B.op.condUntil||{})[c];
    if(until===R)out.push([k,{name:k==='weather'?WE[B.weather]:k==='terrain'?TE[B.terrain]:CO[c],it:x.it,i:x.i,p:shareOf(m,x.it)}]);}
  return out;
}
// 天気の終わり: Showdownでは、ターンの終わりのはじめに天気が切れる(最後のターンは すなあらしのダメージ・あめうけざら などがない)
function endWeather(){const B=S.battle,ended=u=>B.durV?B.turn-1>=u:B.turn>=u;if(B.weatherUntil&&ended(B.weatherUntil)&&B.weather){addLog(`${WE[B.weather]}が終わった`);B.weather=null;B.weatherUntil=null;}}
// ターンの終わり: かそく・あくび・もうどくのカウント、天気・フィールド・壁・トリックルーム・おいかぜの終わり
// skip: {me|op: true} その側は、ターンの途中で引っ込んだ(次に出てきたポケモンに、あとで入れる: lateEot)
function endOfTurn(skip){
  const B=S.battle,ended=u=>B.durV?B.turn-1>=u:B.turn>=u;
  for(const side of['me','op']){const P=B[side];if(P.active==null||(skip||{})[side])continue;const m=P.mons[P.active];const t=RU.endTurn(side,m,B,side==='me'?'あなた':'相手');if(t.length)addLog(t.join('、'));}
  // ねがいごと: 次のターンの終わりに回復する(回復したら消す)
  for(const side of['me','op']){const w=B[side].wish;if(w&&!(skip||{})[side]&&(B.resolving?B.turn-1:B.turn)>=w.until)B[side].wish=null;}
  endWeather();
  if(B.terrainUntil&&ended(B.terrainUntil)&&B.terrain){addLog(`${TE[B.terrain]}が終わった`);B.terrain=null;B.terrainUntil=null;}
  if(B.gravity&&B.gravityUntil&&ended(B.gravityUntil)){addLog('じゅうりょくが終わった');B.gravity=false;B.gravityUntil=null;}
  if(B.trUntil&&ended(B.trUntil)&&B.trickroom){addLog('トリックルームが終わった');B.trickroom=false;B.trUntil=null;}
  for(const side of['me','op']){const P=B[side];const u=P.condUntil||{};for(const k of Object.keys(u)){if(ended(u[k])&&P.conds[k]){delete P.conds[k];delete u[k];addLog(`${side==='me'?'自分':'相手'}の側の${CO[k]||k}が終わった`);}}}
}
// ターンの途中で入れ替わって出てきたポケモン(ききかいひ・レッドカード)が受ける、ターンの終わりの効果(たべのこし・天気・どく・どくどくだま など)
function lateEot(side,m){
  const B=S.battle,L=B.lateEot;if(!L||!L[side])return;L[side]=false;if(!m||m.hp<=0)return;
  const fs=side==='me'?'op':'me',fm=B[fs].active==null?null:B[fs].mons[B[fs].active],mx=hpMx(side,m),r0=B.resolving;B.resolving=true;
  try{const ev=RU.eotHP(side,m,B,mx,fs,fm,fm?hpMx(fs,fm):0),r=RU.runHP(side==='me'?Math.round(m.hp*mx):m.hp*mx,ev,mx,RU.noEat(side,B)?null:RU.berryOf(side,m,mx));
    if(r.ate)RU.useItem(side,m,`${side==='me'?'自分':'相手'}の${nm(m.species)}: きのみで回復`);m.hp=r.hp/mx;const t=hpEvText(ev,mx,side==='op');if(t)addLog(`${side==='me'?'自分':'相手'}の${nm(m.species)}(ターンの終わり): ${t}`);
    B[side].wish=B[side].wish&&B.turn-1>=B[side].wish.until?null:B[side].wish;m.justIn=true;const q=RU.endTurn(side,m,B,side==='me'?'あなた':'相手');if(q.length)addLog(q.join('、'));}finally{B.resolving=r0;}
}
function saveTurn(){
  // 入力が足りないときは、知らせる文と、その欄を見えるところへ送る
  const B=S.battle,c=formCtx,err=(m,id)=>{$('fErr').textContent=m;const t=$(id||'fErr');if(t&&t.scrollIntoView)t.scrollIntoView({behavior:SMOOTH(),block:'center'});if(id&&t&&t.focus)t.focus({preventScroll:true});};
  if(c.opAct==='__switch'&&c.swTo==null)return err('相手の交代先を選んでください');
  // 記録の前の、相手の型の見込み(記録したあとに、どう変わったかを知らせる)
  const op0=oppActive(),seen0=op0?{g:(oppSetGuess(op0)||[])[0],n:(inferOf(op0)||{combos:null}).combos}:null;
  const me0=myActive(),meH0=me0?me0.hp:0,opH0=op0?op0.hp:0;
  const tg=turnTargets(c),mx=maxHPOf(S.team[tg.me.slot],tg.me.species);
  const v=readVals();
  if(!(v.oa>=0&&v.oa<=100))return err('相手のHPは0〜100%で入れてください','tOA');
  if(!(v.ma>=0&&v.ma<=mx))return err('自分のHPは0〜'+mx+'で入れてください','tMA');
  // 自分の交代先が、出てすぐ設置技で倒れたときは、はじめから0
  if(!(v.ob>0&&v.ob<=100)||!((v.mb>0||tg.me.hp<=0)&&v.mb<=mx))return err('「はじめ」のHPを入れてください');
  pushHist();
  B.pendingMove=null;
  c.vals=v;c.myCrit=!!($('tMC')&&$('tMC').checked);c.opCrit=!!($('tOC')&&$('tOC').checked);c.itemTip=$('tItem')?$('tItem').value:'';
  let sol=solveTurn(c);
  // HPの変化から、相手の持ち物・特性が分かるときは、入れてから計算し直す
  let found=null;try{found=sol?revealFromHP(c,sol):null;if(found){if(found.rev)Object.assign(c.rev,found.rev);if(found.tip)c.itemTip=found.tip;sol=solveTurn(c)||sol;}}catch(e){console.warn('reveal',e);}
  if(!sol){undo();return err('計算できませんでした。「はじめ」と終わりのHPの数字(はじめより増えすぎていないか、0〜100%か)と、相手の行動を見直してください');}
  // 入れ替わるポケモンが選ばれていないとき(ターンの終わりの たべのこし・天気・どくなどは、出てきたほうが受けるので、先に選んでもらう)
  // (相手の3匹目をたおして終わったときは、選ぶことがない)
  const won=sol.r.T.op.end<=0&&B.op.mons.filter((m,i)=>m.seen&&(m.hp<=0||i===sol.r.T.op.idx)).length>=BRING;
  const lost=sol.r.T.me.end<=0&&B.me.mons.filter((m,i)=>m.hp<=0||i===sol.r.T.me.idx).length>=BRING;
  if(!won&&!lost){const r=sol.r,miss=r.exit.me?null:r.myRes.pivot&&c.myPivotTo==null&&B.me.mons.some((m,i)=>i!==B.me.active&&m.hp>0)&&r.T.me.end>0?['自分の交代先を選んでください','tPvQ']:r.forcedMe&&c.myForceTo==null?['引きずり出された自分のポケモンを選んでください','tFdQ']
      :r.opRes.pivot&&c.swTo==null&&B.op.mons.some((m,i)=>i!==B.op.active&&opCanCome(B,m))&&r.T.op.end>0?['相手の交代先を選んでください','tSwC']:r.myRes.force&&r.myRes.hit&&c.forceTo==null&&B.op.mons.some((m,i)=>i!==B.op.active&&opCanCome(B,m))&&r.T.op.end>0?['入れ替わって出てきた相手を選んでください','tForceQ']:null;
    if(miss){undo();return err(miss[0],miss[1]);}}
  c.berryMode={me:sol.sv.me?sol.sv.me.ate||sol.r.T.me.ateB:undefined,op:sol.sv.op?sol.sv.op.ate||sol.r.T.op.ateB:undefined};
  const t0=B.turn-1;LOGT=t0;
  let R;
  try{
    // 見えた持ち物・特性(simTurn の中でも入れる)
    if(c.rev.item)addLog(`相手の${nm(tg.op.species)}の持ち物: ${itn(c.rev.item)}`);
    if(c.rev.ab)addLog(`相手の${nm(tg.op.species)}の特性: ${abName(c.rev.ab)}`);
    if(found)addLog(`${found.why}、相手の${nm(tg.op.species)}の${found.rev&&found.rev.ab?`特性は ${abName(found.rev.ab)}`:`持ち物は ${itn(found.tip||found.rev.item)}`} と分かりました`);
    R=simTurn(c,sol.A);
    // 入れた今のHPを最後に入れる(技を受けた側)。ほかのポケモンは、たどった値
    for(const h of R.H){const m=B[h.side].mons[h.idx];if(!m)continue;
      if(h.tgt){m.hp=h.side==='me'?v.ma/h.mx:v.oa/100;if(m.hp>0&&h.regen)m.hp=Math.min(1,m.hp+h.regen/h.mx);}else m.hp=Math.max(0,Math.min(1,h.hp/h.mx));}
    const opT=B.op.mons[R.T.op.idx],meT=B.me.mons[R.T.me.idx];
    if(v.oa!==v.ob)addLog(`相手の${nm(opT.species)}: ${v.ob}% → ${v.oa}%${v.oa<=0?'(たおした)':''}`);
    if(v.ma!==v.mb)addLog(`自分の${nm(meT.species)}: ${v.mb} → ${v.ma}${v.ma<=0?'(たおされた)':''}`);
    for(const h of R.H){const e=hpEvText(h.pre.concat(h.post),h.mx,h.side==='op');if(e)addLog(`${h.side==='me'?'自分':'相手'}の${nm(B[h.side].mons[h.idx].species)}(自動): ${e}`);}
    // 型の推定の記録: 逆算した「技を受けた直後のHP」で入れる。幅が大きい・量の分からない効果があるときは入れない
    // 吸収技・反動技・かいがらのすずで、相手の最大HPと、与えたダメージ(HPの実数)が分かるとき
    const dx=drainInfo(c,R,sol);
    for(const d of R.obs){
      const side=d.kind==='def'?'op':'me',s=sol.sv[side];
      if(!s||s.unknown||s.hi-s.lo>0.15*s.mx||(sol.F[side]<=0&&s.hi>0.5))continue;
      // 量に幅がある効果(相手の最大HPで量が変わる吸収・反動など)の分だけ、許すずれを広げる(前は見込みの量で決めていて、正しい型を外すことがあった)
      const T=R.T[side],W=T.pre.concat(T.post).reduce((a,e)=>a+(e.w||0),0);
      const half=Math.max(s.hi-s.a,s.a-s.lo);
      if(d.kind==='def'){d.before=Math.round(d.before/s.mx*1000)/10;d.after=Math.round(s.a/s.mx*1000)/10;if(half||W)d.tol=(d.tol||1)+(half+W)/s.mx*100;
        if(dx.dHP&&d.move===c.myMove)d.dHP=dx.dHP;}
      else{d.before=Math.round(d.before);d.after=Math.round(s.a);d.me.curHP=d.before;if(half||W)d.tolHP=(d.tolHP||1)+Math.ceil(half+W);
        const t=S.team[meT.slot];if(d.after===1&&d.before===mx&&(t.item==='focussash'||d.me.ability==='sturdy'))d.endured=true;}
      const o=B.op.mons[d.opIdx];delete d.opIdx;if(o)o.obs.push(d);
    }
    if(dx.hpObs){const o=B.op.mons[dx.hpObs.opIdx];delete dx.hpObs.opIdx;if(o)o.obs.push(dx.hpObs);}
  }finally{LOGT=null;}
  const bench=B.me.mons.some((m,i)=>i!==B.me.active&&m.hp>0);
  B.lateEot=R.exit.me||R.exit.op?{me:!!R.exit.me,op:!!R.exit.op}:null;
  if(R.myRes.pivot&&!R.myPivoted&&myActive().hp>0&&bench)B.pivot={move:c.myMove};
  else if(R.forcedMe&&!R.myForced&&myActive().hp>0&&bench)B.pivot={forced:true,move:c.opAct};
  // 相手の行動の予想(1位)が当たったか(戦績の「相手の予想が当たった割合」に使う)
  try{const PL=LAST&&LAST.oppPred&&LAST.oppPred.list,pr=PL&&PL[0],same=x=>x.kind==='move'?x.id===c.opAct:x.kind==='switch'?c.opAct==='__switch':false;
    if(pr&&c.opAct&&op0){const hit=same(pr);B.predAct=[(B.predAct||[0,0])[0]+(hit?1:0),(B.predAct||[0,0])[1]+1];
      // 予想の上位3つに入っていなかった行動は「流れ」に残す(相手の癖を見返せるように)
      if(!PL.slice(0,3).some(same)&&D.moves[c.opAct])addLog(`相手の${mvn(c.opAct)}は 予想の上位3つの外でした`);}}catch(e){}
  // 持っていないと分かる持ち物(相手): HPの動きから決める。はっきり言えるときだけ
  try{const o=op0;if(o&&o.hp>0&&!o.item&&!o.itemGone){const no=new Set(o.notItems||[]),opMv=c.opAct&&D.moves[c.opAct],myMv=c.myKind==='move'&&D.moves[c.myMove];
    const sab=new Set(sp(o.species).ab),kab=sureAbility('op',o),may=a=>kab?kab===a:sab.has(a),still=oppActive()===o;
    // いのちのたま: 攻撃技を当てたのに、こちらの攻撃を受けずにHPが減っていない(吸収技・マジックガード・ちからずくの見込みは除く)
    if(still&&opMv&&opMv.cat!=='Status'&&R.hitMe&&!R.hitOp&&!(opMv.drain||(opMv.fx||{}).drain)&&!may('magicguard')&&!may('sheerforce')&&o.hp>=opH0-0.004)no.add('lifeorb');
    // たべのこし・くろいヘドロ: 攻撃を受けず、HPが減っていたのに増えていない(天気・状態異常・やどりぎなどで減る分がないとき)
    if(still&&!R.hitOp&&opH0<0.995&&o.hp<=opH0+0.004&&!o.status&&B.weather!=='sandstorm'&&B.terrain!=='grassyterrain'&&!(o.vol||[]).some(v=>['leechseed','partiallytrapped','curse','saltcure'].includes(v))&&!(opMv&&opMv.cat!=='Status')&&!(opMv&&(opMv.heal||(opMv.flags||[]).includes('heal')))){no.add('leftovers');no.add('blacksludge');}
    // ふうせん: じめん技が当たった
    if(myMv&&myMv.type==='Ground'&&R.hitOp)no.add('airballoon');
    // おんみつマント: 自分の技の追加効果が起きた(相手に向けたもの)
    if(myMv&&R.hitOp&&(c.myCh||[]).length&&!may('shielddust'))no.add('covertcloak');
    // じゃくてんほけん: 抜群の技を受けて倒れず、じゃくてんほけんと入れなかった(発動すると画面に出る)
    if(myMv&&myMv.cat!=='Status'&&R.hitOp&&o.hp>0&&c.itemTip!=='weaknesspolicy'&&RU.eff(myMv.type,RU.types(o))>=2&&!(o.vol||[]).includes('substitute'))no.add('weaknesspolicy');
    // ゴツゴツメット: 接触技を当てたのに、自分のHPが減っていない
    const meN=myActive();if(myMv&&(myMv.flags||[]).includes('contact')&&R.hitOp&&meN===me0&&meN.hp>0&&meN.hp>=meH0-1e-9)no.add('rockyhelmet');
    if(no.size)o.notItems=[...no];}}catch(e){console.warn('notItems',e);}
  // ききかいひ・にげごし: HPが半分以下になったら(倒れていなければ)引っ込む
  const EE={emergencyexit:'ききかいひ',wimpout:'にげごし'};let opExit=null;
  {const m=myActive(),ab=m&&knownAbility('me',m);if(!B.pivot&&EE[ab]&&m.hp>0&&(R.exit.me&&!R.redCardMe||m===me0&&m.hp<=0.5&&(meH0>0.5||R.preEot.me>0.5))&&bench)B.pivot={forced:true,ee:EE[ab]};
    else if(!B.pivot&&R.redCardMe&&m&&m.hp>0&&bench)B.pivot={forced:true,ee:'相手のレッドカード'};}
  {const o=oppActive(),ab=o&&knownAbility('op',o),why=o&&o.hp>0&&(EE[ab]&&(R.exit.op&&!R.redCardOp||o===op0&&o.hp<=0.5&&(opH0>0.5||R.preEot.op>0.505))?EE[ab]:R.redCardOp?'自分のレッドカード':null);
    if(why&&B.op.mons.some(x=>x!==o&&opCanCome(B,x))){
      opExit=`相手の${nm(o.species)}は ${why}で引っ込みました。出てきた相手のポケモンを押してください`;addLog(opExit.replace(/。.*$/,''));
      switchOutFx('op',o);releaseTraps('op');resetMon(o);B.opExitIdx=B.op.active;B.op.active=null;B.opExit=why;}}
  B.sample=false;
  // この対戦の相手の動き(攻撃・変化技・交代の回数)
  const os=B.opStyle||(B.opStyle={atk:0,st:0,sw:0});
  if(c.opAct==='__switch')os.sw++;else if(D.moves[c.opAct]){if(D.moves[c.opAct].cat==='Status')os.st++;else os.atk++;}
  B.turnAt=Date.now();
  // 入れ直し用の控え: 記録したあとも、すぐなら「入れ直す」で直せる
  saveTurnDraft(true);if(S.turnDraft)Object.assign(S.turnDraft,{saved:true,turn:B.turn,histLen:(S.hist||[]).length});
  const fix=' <button data-act="reform">入れ直す</button>';
  if(opExit)setTimeout(()=>toast(opExit+fix,4500),250);
  else if(oppActive()&&oppActive().hp<=0&&!battleOver(S.battle)){S.ui=S.ui||{};S.ui.panel='op';setTimeout(()=>toast('相手をたおしました。次に出てきた相手を押してください'+fix,4000),350);}
  else if(!B.pivot){
    // 型の見込みが変わったら一言(記録がその場で型の推定に入ったと分かるように)
    let chg=found?`。${found.why}、相手の${found.rev&&found.rev.ab?`特性は ${abName(found.rev.ab)}`:`持ち物は ${itn(found.tip||found.rev.item)}`}と分かりました`:'';if(!chg)try{if(seen0&&op0===oppActive()){const g1=(oppSetGuess(op0)||[])[0],inf1=inferOf(op0);
      if(inf1&&inf1.combos&&inf1.combos.length&&(!seen0.n||inf1.combos.length<seen0.n.length))chg='。ダメージから相手の型を絞り込みました';
      else if(seen0.g&&g1&&setLabel(g1.set)===setLabel(seen0.g.set)&&Math.abs(g1.p-seen0.g.p)>=0.05)chg=`。相手の型: ${setLabel(g1.set)} ${pctTxt(seen0.g.p)}→${pctTxt(g1.p)}`;
      else if(seen0.g&&g1&&setLabel(g1.set)!==setLabel(seen0.g.set))chg=`。相手の型の見込みが ${setLabel(g1.set)} ${pctTxt(g1.p)} に変わりました`;}}catch(e){}
    setTimeout(()=>toast(`ターン${t0}を記録しました${esc(chg)}`+fix,chg?4500:3500),200);}
  formKind=null;closeForm();rerender();buzz();
  // 次のおすすめが見えるところへ戻す
  setTimeout(()=>{const r=$('recs');if(r&&r.scrollIntoView&&r.getBoundingClientRect().top<0)r.scrollIntoView({behavior:SMOOTH(),block:'start'});},120);
  if(B.pivot)setTimeout(()=>toast((B.pivot.forced?'入れ替わって出てきたポケモンを選んでください':'交代先を選んでください')+fix,3500),300);
}

// ---------- 交代で出てきたときの設置技(ステルスロック・まきびし・どくびし・ねばねばネット) ----------
function hazardsOnEntry(side,m,toEv){
  const B=S.battle;if(!B||!m||m.hp<=0)return;
  // 量と決まりは rules.js(Showdownと同じ: それぞれ切り捨て)。自分は正確な最大HP、相手は型の見込みの最大HP
  const who=side==='me'?'あなた':'相手',mx=hpMx(side,m),hp=side==='me'?Math.round(m.hp*mx):m.hp*mx;
  const r=RU.hazards(side,m,B,{mx,hp,who,foe:side==='me'?oppActive():myActive()}),msg=r.texts.slice(),tot=r.ev.reduce((a,e)=>a-e.d,0);
  // HPが半分以下で出てきたとき(さいきのいのりで復活したあと など): オボンのみをすぐ食べる
  if(!toEv&&tot<=0&&m.hp>0){const b=RU.noEat(side,B)?null:RU.berryOf(side,m,mx);if(b&&hp<=mx/2&&!m.itemGone){m.hp=Math.min(mx,hp+b.d)/mx;RU.useItem(side,m,`${side==='me'?'自分':'相手'}の${nm(m.species)}: ${itn(b.k)}で回復`);}}
  if(tot>0){if(toEv)r.ev.forEach(toEv);
    else{let h=Math.max(0,hp-tot);const b=RU.noEat(side,B)?null:RU.berryOf(side,m,mx);m.hp=h/mx;
      // オボンのみ: 設置技で半分以下になったら、出てすぐに食べる
      if(h>0&&b&&h<=mx/2){h=Math.min(mx,h+b.d);m.hp=h/mx;RU.useItem(side,m,`${side==='me'?'自分':'相手'}の${nm(m.species)}: ${itn(b.k)}で回復`);}}
    msg.unshift(`${r.ev.map(e=>hpkName(e.k)).join('・')}で ${side==='me'?Math.round(tot):Math.round(tot/mx*100)+'%'}のダメージ`);}
  if(msg.length)addLog(`${who}の${nm(m.species)}: ${msg.join('、')}`);
}
// ---------- 場に出たときの特性(天気・フィールド・いかく)を自動で入れる ----------
// 出たときに、必ず画面に名前が出る特性
const SHOWN_AB=new Set(['intimidate','download','drizzle','drought','sandstream','snowwarning','electricsurge','grassysurge','mistysurge','psychicsurge','moldbreaker','teravolt','turboblaze','pressure','unnerve','airlock','cloudnine','supersweetsyrup','intrepidsword','dauntlessshield','slowstart','neutralizinggas','auraguard','fairyaura','darkaura']);
function likelyAbility(side,m){
  const s=sp(m.species);
  if(side==='me'){const t=S.team[m.slot];return s.mega?s.ab[0]:(t&&t.ability)||s.ab[0];}
  if(m.ability)return m.ability;
  if(s.mega||new Set(s.ab).size===1)return s.ab[0];
  const u=usageOf(m.species);if((m.abNot||[]).length)return abGuess(m);
  // (使用率は、姿ちがいを分けずに数えている。この姿にない特性は除く)
  if(u&&u.abil&&u.abil.length&&formShare(m.species)>=0.05){const L=u.abil.filter(([a])=>s.ab.includes(a)),tot=L.reduce((a,[,c])=>a+c,0);if(tot>=5&&L[0][1]/tot>=0.8)return L[0][0];}
  return null;
}
// へんしんした: うつした相手の性格・能力ポイント(自分のポケモンをうつしたなら正確な値、相手をうつしたなら型の見込み)
function fillTransform(side,m,foe){
  if(!m||!m.transformInto||m.tfSet||!foe)return;if(side==='op'){const t=S.team[foe.slot];m.tfSet={nature:t.nature||'serious',sp:Object.assign({},t.sp||{})};}
  else{const rep=oppRepSet(foe,inferOf(foe))||CF.stdSet(foe.species);m.tfSet={nature:rep.nature,sp:Object.assign({},rep.sp||{})};}
}
function entryEffects(side,m,mega){
  const B=S.battle;if(!B||!m||m.hp<=0)return;
  const ab=likelyAbility(side,m),msgs=[];
  const fa=ab?RU.fieldAbility(side,m,ab,B):null;if(fa)msgs.push(`${abName(ab)}で${fa.weather?WE[B.weather]:TE[B.terrain]}(${fa.turns}ターン)`);
  const foe=side==='me'?oppActive():myActive(),who=side==='me'?'あなた':'相手',foeWho=side==='me'?'相手':'あなた';
  // いかく・ダウンロードなど(特性が分かっているときは rules.js、相手の特性が分からないときは上位勢の9割以上がいかくなら、いかくとみなす)
  if(knownAbility(side,m)){const t=RU.onEntry(side,m,foe,B,mega,who,foeWho);if(t.length&&!sureAbility(side,m))t[0]=`${abName(abGuess(m))}(使用率9割以上): ${t[0]}`;msgs.push(...t);}
  // メタモン: 特性が分からなくても、上位勢の9割以上が かわりもの なら、かわりものとみなす
  else if(!mega&&ab==='intimidate'&&foe&&foe.hp>0){msgs.push('いかく(使用率9割以上)');msgs.push(...RU.boost(side==='me'?'op':'me',foe,{atk:-1},true,foeWho,B,side,m));}
  else if(!mega&&ab==='imposter'&&foe&&foe.hp>0){const a0=m.abilityNow||null;m.abilityNow='imposter';const t=RU.onEntry(side,m,foe,B,mega,who,foeWho);if(!m.transformInto)m.abilityNow=a0;msgs.push(...t.map(x=>x+'(使用率から)'));}
  fillTransform(side,m,foe);
  // 出たあと: 〜シード・しろいハーブ(分かっている持ち物だけ)
  msgs.push(...RU.afterEntry(side,m,foe,B,who,foeWho));
  // 出たときに画面に出る特性(いかく・ダウンロード・かたやぶり など)があって、まだ分かっていない相手: 出たかどうかを聞く
  if(side==='op'){const abs=!mega&&!ab&&!m.ability&&!m.abilityNow?[...new Set(sp(m.species).ab)].filter(a=>SHOWN_AB.has(a)&&!(m.abNot||[]).includes(a)):[];B.abAsk=abs.length?{i:B.op.mons.indexOf(m),abs}:null;}
  if(msgs.length){addLog(`${side==='me'?'自分':'相手'}の${nm(m.species)}: ${msgs.join('、')}`);setTimeout(()=>toast(msgs.join('、')+'を入れました',2600),200);}
}
