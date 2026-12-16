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
  dryskin:'かんそうはだ',solarpower:'サンパワー',raindish:'あめうけざら',icebody:'アイスボディ'};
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
// 1ターンをたどる。A: 技を受けた直後のHP({v}/'probe'(仮に当たったことにする)/null(当たっていない))
function simTurn(c,A){
  const B=S.battle,R={T:{},obs:[],myRes:{},opRes:{},forcedMe:false,hitMe:false,hitOp:false};
  // ターンの結果を入れている最中(天気などの続くターンの数え方に使う)
  B.resolving=true;try{return simTurn0(c,A,B,R);}finally{B.resolving=false;}
}
function simTurn0(c,A,B,R){
  const tg=turnTargets(c),me0=myActive(),op0=oppActive();
  const opMove=c.opAct&&!c.opAct.startsWith('__')?c.opAct:null,myMove=c.myKind==='move'?c.myMove:null,myAct=!!myMove&&!c.myNoAct;
  // 素早さの記録: 優先度(はやてのつばさ・いたずらごころなども入れる)が同じで、せんせいのツメ・クイックドロウで先に動いたかもしれないときは取らない
  const qc=(side,m)=>{const it=side==='me'?myItem(m):(m.itemGone?null:m.item);return it==='quickclaw'||knownAbility(side,m)==='quickdraw';};
  if(!DRY&&c.first&&c.firstManual&&opMove&&myMove&&RU.priority('me',me0,myMove,B)===RU.priority('op',op0,opMove,B)&&!qc('me',me0)&&!qc('op',op0))op0.obs.push(snapshot('spe',{first:c.first}));
  const H=new Map();
  const hs=(side,m)=>{if(!H.has(m)){const mx=hpMx(side,m);let hp=m.hp*mx;
      if(side==='me'&&m===tg.me&&c.vals.mb>=0)hp=c.vals.mb;else if(side==='op'&&m===tg.op&&c.vals.ob>=0)hp=c.vals.ob/100*mx;
      const mode=m===tg[side]&&c.berryMode?c.berryMode[side]:undefined;
      H.set(m,{side,m,mx,hp,start:hp,hit:false,before:null,pre:[],post:[],ate:false,ateBefore:false,berry:mode===false?null:RU.berryOf(side,m,mx)});}
    return H.get(m);};
  const sync=h=>{h.m.hp=h.hp/h.mx;};
  const berryCheck=h=>{if(!h.berry||h.ate||h.hp<=0||h.hp>h.mx/2)return;h.hp=Math.min(h.mx,h.hp+h.berry.d);h.ate=true;sync(h);
    RU.useItem(h.side,h.m,`${h.side==='me'?'自分':'相手'}の${nm(h.m.species)}: ${itn(h.berry.k)}で回復`);};
  const ev=(side,m,e)=>{const h=hs(side,m);if(h.hp<=0)return;
    if(e.maybe){e=Object.assign({},e);const br=c.trapBranch?c.trapBranch[side]:null;e.use=br!==false;m.trapStill=e.use;}
    (h.hit?h.post:h.pre).push(e);
    if(!e.unknown&&!(e.maybe&&e.use===false)){h.hp=Math.max(0,Math.min(h.mx,e.set!=null?e.set:h.hp+e.d));sync(h);}berryCheck(h);};
  const hitOn=(side,m,a)=>{const h=hs(side,m),before=h.hp;if(a==null||before<=0)return null;
    const v=a==='probe'?Math.max(0,before-1):a.v;if(!(v<before-0.25))return null;
    h.hit=true;h.before=before;h.ateBefore=h.ate;h.hp=Math.max(0,v);sync(h);return{before,after:h.hp,dealt:before-h.hp};};
  const doSwitch=(side,n,text)=>{const P=B[side],out=P.active==null?null:P.mons[P.active];
    if(out&&out.hp>0)switchOutFx(side,out,f=>ev(side,out,{k:'regenerator',d:Math.floor(f*hs(side,out).mx)}));
    releaseTraps(side);if(out)resetMon(out);P.active=P.mons.indexOf(n);n.seen=true;n.turns_in=1;n.boosts={};n.vol=[];n.last_move=null;addLog(text);
    hs(side,n);hazardsOnEntry(side,n,f=>ev(side,n,{k:'hazards',d:Math.round(f*hs(side,n).mx)}));entryEffects(side,n);};
  const order=c.first==='op'?['op','me']:['me','op'];
  const actMove=(side,m,mid,o)=>{
    const fs=side==='me'?'op':'me',who=side==='me'?'あなた':'相手',foeWho=side==='me'?'相手':'あなた',mv=D.moves[mid],name=`${side==='me'?'自分':'相手'}の${nm(m.species)}`;
    if(side==='op'){if(!m.moves.includes(mid))m.moves.push(mid);addLog(`相手: ${nm(m.species)}の${mvn(mid)}${o.crit?'(急所)':''}`);
      // 違う技を続けて出した → こだわりではない。変化技を出した → とつげきチョッキではない
      if(m.lastIn&&m.lastIn!==mid&&!m.lock&&!(m.vol||[]).includes('encore')&&!m.itemGone)m.notChoice=true;
      if(mv.cat==='Status')m.notAV=true;
      m.acts=(m.acts||0)+1;}
    m.movedTurn=B.turn;
    m.lastIn=mid;
    // 技を出せたなら、ねむり・こおりは治っている(ねごと・いびきを除く)
    if(m.status==='slp'){if(mid==='sleeptalk'||mid==='snore')m.slpN=(m.slpN||0)+1;else{m.status=null;addLog(`${name}は目を覚ました`);}}
    if(m.status==='frz'){m.status=null;addLog(`${name}の こおりが溶けた`);}
    const pm=RU.preMove(side,m,mid,B,who);if(pm.length)addLog(pm.join('、'));
    const dmg=mv.cat!=='Status',foe=side==='me'?oppActive():myActive();
    // みがわりに当たる攻撃は、受けた側の特性・持ち物・接触の効果・相手への追加効果が起きない
    const subHit=!!(foe&&RU.hitsSub(side,m,foe,mid));
    let hr=null,draft=null;
    if(dmg&&foe&&!o.charged){
      const fh=hs(fs,foe),tgt=foe===tg[fs];
      // へんしんした相手(メタモン)は、能力値がうつした相手のものなので、型の推定には使わない
      if(tgt&&!fh.pre.some(e=>e.unknown)&&!(side==='me'?foe:m).transformInto){
        draft=snapshot(side==='me'?'def':'off',{move:mid,crit:!!o.crit});draft.opIdx=B.op.mons.indexOf(oppActive());
        const bp=bpFor(side,m,mid,order[0]===side?'first':'last',{obs:true,hitFirst:side==='me'?R.hitMe:R.hitOp,foeHurt:fh.pre.some(e=>e.d<0)});if(bp)draft.bp=bp;
        if(side==='me')draft.me.curHP=Math.round(hs('me',m).hp);}
      hr=hitOn(fs,foe,tgt?A[fs]:null);
      if(hr){if(side==='me')R.hitOp=true;else R.hitMe=true;if(draft){draft.before=hr.before;draft.after=hr.after;if(side==='op')draft.me.curHP=Math.round(hr.before);R.obs.push(draft);}}
    }
    const charged=side==='op'?(RU.needsCharge(mid,'op',m,B)&&!hr):!!o.charged;
    const hit=charged?false:dmg?!!hr:!o.miss,ko=!!(hr&&hr.after<=0);
    if(hr){const fh=hs(fs,foe);
      // 発動した持ち物は先に入れる(じゃくてんほけんの能力の上がり方などを、受けたときの効果で入れるため)
      if(draft&&o.item)applyOpItem(draft,foe,o.item,mid);
      const t2=subHit?[]:RU.onHit(fs,foe,{mid,before:hr.before/fh.mx,after:hr.after/fh.mx,attackerSide:side,attacker:m,noBerry:true,hits:Array.isArray(mv.multihit)?(o.hits||1):(mv.multihit>1?mv.multihit:1)},B,foeWho,who);if(t2.length)addLog(t2.join('、'));
      // レッドカード: 攻撃を受けた側が倒れていなければ、攻撃した側を入れ替える
      // 接触して相手の特性で状態異常になった(ターンの結果で押したもの)。相手の特性も分かる
      if(side==='me'&&c.myAbSt&&CONTACT_ST[c.myAbSt]&&m.hp>0){if(!foe.ability)foe.ability=c.myAbSt;if(RU.setStatus('me',m,CONTACT_ST[c.myAbSt],null,B,'あなた'))addLog(`相手の${abName(c.myAbSt)}で 自分が${ST[CONTACT_ST[c.myAbSt]]||''}`);}
      if(hr.after>0){if(side==='me'&&o.item==='redcard')R.redCardMe=true;
        if(side==='op'&&myItem(foe)==='redcard'){R.redCardOp=true;foe.itemNow=null;addLog('自分のレッドカードが発動');}}
      berryCheck(fh);
      if(ko){const t3=RU.onKO(side,m,B,who);if(t3.length)addLog(t3.join('、'));}}
    // 吸収・反動・かいがらのすず: 相手の最大HPがはっきりしないと、量にも幅が出る(自分の技: 与えたダメージの幅、相手の技: 相手の最大HPの幅)
    // 連続技の回数(回数が決まっている技。ゴツゴツメット・さめはだは1回ごと)
    const so={hit,sub:subHit,dealt:hr?hr.dealt:0,mx:hs(side,m).mx,foe,foeSide:fs,B,hits:Array.isArray(mv.multihit)?(o.hits||1):(mv.multihit>1?mv.multihit:1)};
    if(hr&&side==='me'){const fr=opMaxRange(foe),fm=hs(fs,foe).mx;so.dealtLo=hr.dealt*fr[0]/fm;so.dealtHi=hr.dealt*fr[1]/fm;}
    if(side==='op'){const mr=opMaxRange(m);so.mxLo=mr[0];so.mxHi=mr[1];}
    RU.selfHP(side,m,mid,so).forEach(e=>ev(side,m,Object.assign(e,{by:mid})));
    const nh=mv.multihit>1&&mv.multihit<5?mv.multihit:1;
    const foeProt=RU.isProtect(side==='me'?c.opAct:c.myMove)||!!(foe&&foe.lock&&foe.lock.charge);
    const res=applyMove(side,mid,{hit,ko,chances:o.ch,continueLock:o.cont,charged,hits:nh,blocked:!!o.miss||foeProt});res.hit=hit;return res;
  };
  // 見えた持ち物・特性(このターンの計算に使う)
  if(c.rev){if(c.rev.item){tg.op.item=c.rev.item;tg.op.itemGone=false;}if(c.rev.ab)tg.op.ability=c.rev.ab;}
  hs('me',tg.me);hs('op',tg.op);
  // メガシンカ・交代(技より先)・動けなかった
  if(c.canMega&&c.mega&&c.opAct!=='__switch'){const n0=nm(op0.species);applyOppMega(op0,c.mega);addLog(`相手: ${n0}が${nm(op0.species)}にメガシンカ`);entryEffects('op',op0,true);}
  if(c.opAct==='__switch'&&c.swTo!=null)doSwitch('op',B.op.mons[c.swTo],`相手: ${nm(op0.species)} → ${nm(B.op.mons[c.swTo].species)}に交代`);
  else if(c.opAct==='__status'){if(op0.status==='slp')op0.slpN=(op0.slpN||0)+1;addLog(op0.recharge?'相手: 反動で動けなかった':'相手: 動けなかった');op0.recharge=false;}
  if(myMove&&c.myNoAct){if(me0.status==='slp')me0.slpN=(me0.slpN||0)+1;me0.lastFailed=true;addLog(`自分: ${nm(me0.species)}は動けなかった`);}
  for(const side of order){
    if(side==='me'&&myAct){
      const me=myActive();if(me!==me0||hs('me',me).hp<=0||R.forcedMe)continue;
      R.myRes=actMove('me',me,myMove,{charged:c.charged,ch:c.myCh,miss:c.myMiss,cont:c.myCont,crit:c.myCrit,item:c.itemTip});
      if(R.myRes.pivot&&hs('me',me).hp>0&&c.myPivotTo!=null&&B.me.mons[c.myPivotTo].hp>0){const n=B.me.mons[c.myPivotTo];doSwitch('me',n,`自分: ${nm(me.species)} → ${nm(n.species)}(${mvn(myMove)}のあと)`);R.myPivoted=true;}
      if(R.myRes.force&&c.forceTo!=null){const o=oppActive();if(o&&hs('op',o).hp>0){const n=B.op.mons[c.forceTo];doSwitch('op',n,`相手: ${nm(n.species)}が引きずり出された`);}}
    }
    if(side==='op'&&opMove){
      const op=oppActive();if(op!==op0||hs('op',op).hp<=0)continue;
      R.opRes=actMove('op',op,opMove,{ch:c.opCh,miss:c.opMiss,cont:c.opCont,crit:c.opCrit});
      if(R.opRes.pivot&&c.swTo!=null&&hs('op',op).hp>0&&B.op.mons[c.swTo].hp>0){const n=B.op.mons[c.swTo];doSwitch('op',n,`相手: ${nm(n.species)}に交代(${mvn(opMove)}のあと)`);}
      if(R.opRes.force&&R.opRes.hit&&hs('me',myActive()).hp>0)R.forcedMe=true;
    }
  }
  // ターンの終わり: HP(天気・たべのこし・どく・やどりぎなど)と、そのほか(かそく・あくび・場の残りターン)。切れる天気は先に終わる
  if(B.durV)endWeather();
  for(const side of['me','op']){const P=B[side];if(P.active==null)continue;const m=P.mons[P.active],h=hs(side,m);if(h.hp<=0)continue;
    const fs=side==='me'?'op':'me',fm=B[fs].active==null?null:B[fs].mons[B[fs].active];
    RU.eotHP(side,m,B,h.mx,fs,fm,fm?hs(fs,fm).mx:0).forEach(e=>ev(side,m,e));}
  endOfTurn();
  for(const side of['me','op']){const P=B[side];if(P.active!=null&&hs(side,P.mons[P.active]).hp<=0)releaseTraps(side);}
  for(const side of['me','op']){const m=tg[side],h=hs(side,m);
    R.T[side]={idx:B[side].mons.indexOf(m),mx:h.mx,hit:h.hit,before:h.before,start:h.start,end:h.hp,pre:h.pre.slice(),post:h.post.slice(),berry:h.hit&&!h.ateBefore?h.berry:null,ate:h.ate};}
  R.H=[...H.values()].map(h=>({side:h.side,idx:B[h.side].mons.indexOf(h.m),hp:h.hp,mx:h.mx,tgt:h.m===tg[h.side],pre:h.pre,post:h.post}));
  return R;
}
// 状態を写したもので試しにたどる(本物の状態は変えない)
function dryTurn(c,A){const real=S.battle,lt=LOGT;S.battle=JSON.parse(JSON.stringify(real));DRY=true;
  try{return simTurn(c,A);}catch(e){console.warn('turn sim',e);return null;}finally{S.battle=real;DRY=false;LOGT=lt;}}
// 吸収技・反動技・かいがらのすずの量から分かること。{dHP: 自分の技で与えたダメージ(HPの実数)の範囲, hpObs: 相手の最大HPの記録}
//  ・自分の技: 自分のHPは正確なので、このターンに相手の攻撃を受けていなければ、回復(反動)の量 → 与えたダメージが分かる
//  ・相手の技: こちらが受けたダメージは正確なので、このターンに相手がこちらの攻撃を受けていなければ、相手の回復(反動)の%から最大HPが分かる
function drainInfo(c,R,sol){
  const out={},B=S.battle,me=B.me.mons[R.T.me.idx],op=B.op.mons[R.T.op.idx];
  const only=(T,mid)=>{const ev=T.pre.concat(T.post),fx=ev.filter(e=>e.dfx&&e.by===mid);
    return fx.length&&!T.hit&&!T.ate&&ev.every(e=>!e.unknown&&!e.maybe&&(fx.includes(e)||!e.w))?{ev,fx}:null;};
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
        const o=snapshot('hp',{move:c.opAct,amt:A,amtAlt:alt,pct:Math.round((oa-ob-oth)*10)/10,full:oa>=100,ko:oa<=0});o.opIdx=R.T.op.idx;o.tol+=other.length*100/mxE;
        if(Math.abs(o.pct)>0||o.full||o.ko)out.hpObs=o;}
    }
  }
  return out;
}
// 技を受けた直後のHPを、入れた今のHPから逆算する(反動・吸収は与えたダメージで変わるので、数回くり返す)
function solveTurn(c){
  c.trapBranch=Object.assign({},c.trapChip||{});
  let A={me:'probe',op:'probe'},r=null;const sv={me:null,op:null},F={me:c.vals.ma,op:null};
  for(let i=0;i<5;i++){
    r=dryTurn(c,A);if(!r)return null;
    F.op=c.vals.oa/100*r.T.op.mx;
    const nA={};
    for(const side of['me','op']){const T=r.T[side];sv[side]=null;
      if(!T.hit){nA[side]=null;continue;}
      const s=RU.solveHP(F[side],T.post,T.mx,T.berry,1,c.berry&&c.berry[side]?true:undefined);
      let a=(s.lo+s.hi)/2;if(F[side]<=0&&s.lo===0)a=0; // 0なら技で倒れたものとする
      if(a>=T.before-0.5){nA[side]=null;continue;}      // 当たっていない(外れ・まもる・効果なし)
      nA[side]={v:a};sv[side]=Object.assign(s,{before:T.before,mx:T.mx,a});
    }
    const same=['me','op'].every(k=>JSON.stringify(nA[k])===JSON.stringify(A[k]));
    A=nA;if(same)break;
  }
  // バインドの5ターン目: 押されていなければ、HPの差で決める(攻撃を受けていないとき)
  const mb=side=>{const T=r.T[side];return T.pre.concat(T.post).find(e=>e.maybe);};
  let redo=false;c.trapBranch=Object.assign({},c.trapChip||{});
  for(const side of['me','op']){const e=mb(side);if(!e||c.trapBranch[side]!=null)continue;const T=r.T[side];
    if(!T.hit){const evs=x=>T.pre.map(q=>q.maybe?Object.assign({},q,{use:x}):q);
      const d1=Math.abs(RU.runHP(T.start,evs(true),T.mx,T.berry).hp-F[side]),d0=Math.abs(RU.runHP(T.start,evs(false),T.mx,T.berry).hp-F[side]);
      if(d0<d1){c.trapBranch[side]=false;redo=true;}}
    else if(sv[side])sv[side].unknown=true;}
  if(redo){r=dryTurn(c,A);for(const side of['me','op'])if(sv[side]&&r.T[side].hit){const T=r.T[side];const s=RU.solveHP(F[side],T.post,T.mx,T.berry,1,c.berry&&c.berry[side]?true:undefined);sv[side]=Object.assign(s,{before:T.before,mx:T.mx,a:(s.lo+s.hi)/2});A[side]={v:sv[side].a};}}
  return{A,sv,F,r};
}
const readVals=()=>({ob:num('tOB'),oa:num('tOA'),mb:num('tMB'),ma:num('tMA')});
// 自動で入れたHPの変化の一覧
function hpEvText(evs,mx,pct){const u=x=>pct?Math.round(x/mx*100)+'%':Math.round(x);
  return evs.filter(e=>!e.unknown&&!(e.maybe&&e.use===false)&&(e.set!=null||e.d)).map(e=>`${hpkName(e.k)} ${e.set!=null?'→'+u(e.set):(e.d>0?'+':'−')+u(Math.abs(e.d))}`).join('、');}
function drawTurnForm(){
  const c=formCtx,B=S.battle,me=myActive(),op=oppActive();
  const on=(x,v)=>x===v?'on':'';
  // メガシンカ
  if($('tMegaC'))$('tMegaC').innerHTML=[...megasOf(op.base)].map(k=>`<button class="chip ${on(c.mega,k)}" data-act="tmega" data-v="${k}">${esc(nm(k))}にメガシンカした</button>`).join('')+`<button class="chip ${on(c.mega,null)}" data-act="tmega" data-v="">していない</button>`;
  // 相手の行動(今使えない技は出さない。「ほかの技…」からは選べる)
  // 今は出せない技(ちょうはつ中の変化技・こだわりやアンコールで固定・出てすぐの技など)は薄く出す(押せば選べる)
  const blk=new Set(oppBlocked(op)),lk=op.lock?op.lock.move:(CHOICE.has(op.item)&&!op.itemGone&&op.last_move)||((op.vol||[]).includes('encore')&&op.last_move)?op.last_move:null;
  const dimOf=k=>blk.has(k)||(lk&&k!==lk)||((op.vol||[]).includes('taunt')&&D.moves[k]&&D.moves[k].cat==='Status');
  $('tActC').innerHTML=(op.recharge?`<button class="chip ${on(c.opAct,'__status')}" data-act="tact" data-v="__status">反動で動けなかった</button>`:'')+c.moveList.map(k=>`<button class="chip ${on(c.opAct,k)}${dimOf(k)?' dim':''}" data-act="tact" data-v="${k}">${esc(mvn(k))}${c.predP[k]?` <small>${pctTxt(c.predP[k])}</small>`:''}</button>`).join('')+
    `<button class="chip ${on(c.opAct,'__switch')}" data-act="tact" data-v="__switch">交代した</button>${op.recharge?'':`<button class="chip ${on(c.opAct,'__status')}" data-act="tact" data-v="__status">${op.status==='slp'?'ねむっていて動けなかった':'動けなかった'}</button>`}<button class="chip" data-act="tact" data-v="__other">ほかの技…</button>`;
  const opFx=c.opAct&&!c.opAct.startsWith('__')?RU.fx(c.opAct):{};
  const showSw=c.opAct==='__switch'||!!opFx.pivot;
  $('tSwC').hidden=!showSw;
  $('tSwC').innerHTML=`<span class="note" style="margin:0">${c.opAct==='__switch'?'交代先':`${esc(mvn(c.opAct||''))}のあとの交代先`}:</span>`+opOrder2(B,'bring').map(i=>{const m=B.op.mons[i];return i===B.op.active||m.hp<=0||!opCanCome(B,m)?'':`<button class="chip ${on(c.swTo,i)}" data-act="tsw" data-v="${i}">${esc(nm(m.species))}${m.seen?` <small>${Math.round(m.hp*100)}%</small>`:''}</button>`;}).join('');
  // 自分の技で相手が入れ替わる(ほえる・ドラゴンテールなど)
  const myFx=c.myKind==='move'&&!c.myNoAct?RU.fx(c.myMove):{};
  if($('tForceQ')){$('tForceQ').hidden=!myFx.force;$('tForceC').innerHTML=B.op.mons.map((m,i)=>i===B.op.active||m.hp<=0?'':`<button class="chip ${on(c.forceTo,i)}" data-act="tforce" data-v="${i}">${esc(nm(m.species))}</button>`).join('');}
  // 自分の交代技(とんぼがえり・ボルトチェンジなど)の交代先
  const bench=B.me.mons.map((m,i)=>i!==B.me.active&&m.hp>0?i:-1).filter(i=>i>=0);
  if($('tPvQ')){$('tPvQ').hidden=!(myFx.pivot&&bench.length);$('tPvC').innerHTML=bench.map(i=>{const m=B.me.mons[i];return `<button class="chip ${on(c.myPivotTo,i)}" data-act="tpv" data-v="${i}">${esc(nm(m.species))} <small>${Math.round(m.hp*maxHPOf(S.team[m.slot],m.species))}</small></button>`;}).join('');}
  // 先に動いた側
  const showFirst=c.myKind==='move'&&!c.myNoAct&&c.opAct&&!c.opAct.startsWith('__');
  $('tFirstQ').hidden=!showFirst;
  if(showFirst){const auto=turnFirstAuto(c);if(!c.firstManual)c.first=auto;
    $('tFirstC').innerHTML=`<button class="chip ${on(c.first,'me')}" data-act="tfirst" data-v="me">自分が先</button><button class="chip ${on(c.first,'op')}" data-act="tfirst" data-v="op">相手が先</button>${auto&&!c.firstManual?'<span class="note" style="margin:0">素早さ・優先度から決まっています</span>':''}`;}
  // HPを入れる相手(技を受けた側)。変わったら「前」と「今」を入れ直す
  const tg=turnTargets(c);
  if(c.hpFor!==tg.op){c.hpFor=tg.op;const ob=Math.round(tg.op.hp*100);$('tOB').value=ob;$('tOA').value=ob;$('tOR').value=ob;c.touched.op=false;}
  if(c.hpForMe!==tg.me){c.hpForMe=tg.me;const mx=maxHPOf(S.team[tg.me.slot],tg.me.species),cur=Math.round(tg.me.hp*mx);
    $('tMB').value=cur;$('tMB').max=mx;$('tMA').value=cur;$('tMA').max=mx;$('tMR').max=mx;$('tMR').value=cur;$('tMX').textContent=$('tMX2').textContent='/'+mx;c.touched.me=false;}
  $('tOName').textContent=nm(tg.op.species);$('tMName').textContent=nm(tg.me.species);
  // 見えた持ち物・特性(相手)と、回復するきのみ
  const ot=tg.op,u=usageOf(ot.species),share=k=>{if(!u||!u.nItem)return 0;const f=u.items.find(([x])=>x===k);return f?f[1]/u.nItem:0;};
  let rv='';
  if(!ot.item&&!sp(ot.species).mega){
    const cand=['leftovers','lifeorb','rockyhelmet','sitrusberry','focussash','shellbell','weaknesspolicy','airballoon'].filter(k=>D.items[k]).sort((a,b)=>share(b)-share(a)).slice(0,6);
    if(c.rev.item&&!cand.includes(c.rev.item))cand.unshift(c.rev.item);
    rv+=cand.map(k=>`<button class="chip ${on(c.rev.item,k)}" data-act="trev" data-k="item" data-v="${k}">${esc(itn(k))}${share(k)>=0.01?` <small>${pctTxt(share(k))}</small>`:''}</button>`).join('')+`<button class="chip" data-act="trev" data-k="item" data-v="__other">ほかの持ち物…</button>`;}
  const abs=[...new Set(sp(ot.species).ab)];
  if(!ot.ability&&!ot.abilityNow&&abs.length>1&&!sp(ot.species).mega)rv+=abs.map(a=>`<button class="chip ${on(c.rev.ab,a)}" data-act="trev" data-k="ab" data-v="${a}">特性 ${esc(abName(a))}</button>`).join('');
  const opIt=c.rev.item||(!ot.itemGone&&ot.item),myIt=myItem(tg.me);
  if(HEAL_BERRIES.has(opIt))rv+=`<button class="chip ${c.berry.op?'on':''}" data-act="tberry" data-s="op">相手の${esc(itn(opIt))}が発動した</button>`;
  if(HEAL_BERRIES.has(myIt))rv+=`<button class="chip ${c.berry.me?'on':''}" data-act="tberry" data-s="me">自分の${esc(itn(myIt))}が発動した</button>`;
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
      if((mv.flags||[]).includes('contact')&&!me.status){const ab=op.ability||null,cand=(ab?[ab]:[...new Set(sp(op.species).ab)]).filter(a=>CONTACT_ST[a]);
        cand.forEach(a=>{const st=CONTACT_ST[a];fxs.push(`<button class="chip ${c.myAbSt===a?'on':''}" data-act="tabst" data-v="${a}">相手の${esc(abName(a))}で自分が${ST[st]||st}</button>`);});}
      if(mv.cat==='Status'&&mv.target!=='self'&&mv.acc!==101&&mv.acc<100||mv.cat==='Status'&&(mv.status||mv.vol)&&mv.target!=='self')fxs.push(`<button class="chip ${c.myMiss?'on':''}" data-act="tmiss" data-s="me">自分の${esc(mvn(c.myMove))}は外れた・効かなかった</button>`);
      if(me.lock&&!me.lock.charge&&me.lock.move===c.myMove&&me.lock.n===1)fxs.push(`<button class="chip ${c.myCont?'on':''}" data-act="tcont" data-s="me">${esc(mvn(c.myMove))}がまだ続く(3ターン目へ)</button>`);
    }
  }
  if(c.opAct&&!c.opAct.startsWith('__')){
    const mv=D.moves[c.opAct]||{};
    RU.chances(c.opAct,'相手','あなた').forEach(x=>fxs.push(`<button class="chip ${c.opCh.includes(x.i)?'on':''}" data-act="tch" data-s="op" data-i="${x.i}">${esc(x.label)}</button>`));
    if(mv.cat==='Status'&&(mv.status||mv.vol||mv.boosts)&&mv.target!=='self'&&mv.target!=='allySide')fxs.push(`<button class="chip ${c.opMiss?'on':''}" data-act="tmiss" data-s="op">相手の${esc(mvn(c.opAct))}は外れた・効かなかった</button>`);
    if(op.lock&&!op.lock.charge&&op.lock.move===c.opAct&&op.lock.n===1)fxs.push(`<button class="chip ${c.opCont?'on':''}" data-act="tcont" data-s="op">相手の${esc(mvn(c.opAct))}がまだ続く</button>`);
  }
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
const DRAFT_SEL=['opAct','myAbSt','swTo','forceTo','myPivotTo','first','firstManual','mega','myCh','opCh','myMiss','opMiss','myCont','opCont','myNoAct','rev','berry','trapChip','trapBranch','moveList'];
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
  const opR=P&&myDmg&&cand&&cand.range&&tg.op===op&&P.T.op.hit?[cand.range[0]/100*P.T.op.mx,cand.range[1]/100*P.T.op.mx]:null;
  let meR=null,noEff=false;
  if(P&&c.opAct&&!c.opAct.startsWith('__')&&D.moves[c.opAct]&&D.moves[c.opAct].cat!=='Status'&&tg.me===me){
    const rg=K.rangeFromOpp(oppAfterForm(c),myFormSpec(me),c.opAct,fieldNow(),inferOf(op),bpFor('op',op,c.opAct,c.first==='op'?'first':c.first==='me'?'last':null));
    if(rg&&rg[1]>0&&P.T.me.hit)meR=rg;else if(rg&&rg[1]<=0)noEff=true;}
  // ダメージの真ん中で当たったとして、もう一度たどる(反動・吸収の量を合わせる)
  if(opR||meR){const A={me:meR?{v:Math.max(0,P.T.me.before-(meR[0]+meR[1])/2)}:'probe',op:opR?{v:Math.max(0,P.T.op.before-(opR[0]+opR[1])/2)}:'probe'};const P2=dryTurn(c,A);if(P2)P=P2;}
  const endOf=(T,d)=>RU.runHP(T.before-d,T.post,T.mx,T.berry).hp;
  let q=`<button class="chip" data-act="qfill" data-t="tOA" data-v="0">たおした</button>`;
  if(opR&&P.T.op.hit){const T=P.T.op,lo=Math.round(endOf(T,opR[1])/T.mx*100),hi=Math.round(endOf(T,opR[0])/T.mx*100);if(hi>0)q+=lo===hi?`<button class="chip" data-act="qfill" data-t="tOA" data-v="${lo}">計算どおり ${lo}%</button>`:`<span class="hint">計算では 今${lo+'〜'+hi}%</span>`;}
  // 「だいたい」で入れる設定なら、よく使う目安のボタンも出す
  // 倒せる確率(16通りの乱数・急所・命中・持ち物の見込み)が五分五分に近いとき
  if(myDmg&&cand&&cand.ko&&cand.ko.p[0]>0.005&&cand.ko.p[0]<0.995&&tg.op===op)q+=`<span class="hint">倒せる確率 ${CalcFeat.pctKo(cand.ko.p[0])}</span>`;
  if(PREF.hpTol==='rough')q+=[75,50,25].map(v=>`<button class="chip" data-act="qfill" data-t="tOA" data-v="${v}">約${v}%</button>`).join('');
  if(c.nohitVals)q+=`<button class="chip" data-act="qfill" data-t="tOA" data-v="${c.nohitVals.op}">ダメージなし</button>`;
  $('tOQ').innerHTML=q;
  let q2=`<button class="chip" data-act="qfill" data-t="tMA" data-v="0">たおされた</button>`;
  if(meR&&P.T.me.hit){const T=P.T.me,lo=Math.round(endOf(T,meR[1])),hi=Math.round(endOf(T,meR[0]));if(hi>0)q2+=lo===hi?`<button class="chip" data-act="qfill" data-t="tMA" data-v="${lo}">計算どおり ${lo}</button>`:`<span class="hint">計算では 今${lo+'〜'+hi}</span>`;}
  else if(noEff)q2+='<span class="hint">この技は効かない計算です</span>';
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
  c.vals=v;const sol=solveTurn(c);if(!sol)return;c.sol=sol;
  const line=side=>{const T=sol.r.T[side],s=sol.sv[side],pct=side==='op',u=x=>pct?Math.round(x/T.mx*100)+'%':Math.round(x)+'';
    const out=[];
    if(s){let t=`技を受けた直後 <b>${s.hi-s.lo>2?u(s.lo)+'〜'+u(s.hi):u(s.a)}</b>`;if(s.unknown||s.hi-s.lo>0.15*s.mx||(sol.F[side]<=0&&s.hi>0.5))t+='(はっきりしないので型の推定には使いません)';out.push(t);}
    const evs=hpEvText(T.pre.concat(T.post),T.mx,pct);if(evs)out.push('自動で入れる効果: '+esc(evs));
    return out.join('<br>');};
  $('tOP').innerHTML=line('op');$('tMP').innerHTML=line('me');
}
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
  const fixedMv=op.recharge?'__status':op.lock?op.lock.move:(CHOICE.has(op.item)&&!op.itemGone&&op.last_move&&op.moves.includes(op.last_move))||((op.vol||[]).includes('encore')&&op.last_move)?op.last_move:null;
  formKind='turn';formCtx=Object.assign({},ctx,{opAct:fixedMv,swTo:null,forceTo:null,myPivotTo:null,first:null,firstManual:false,mega:oppPlan(op)||null,canMega:!op.mega&&!megaUsed('op')&&megasOf(op.base).length>0&&!(op.item&&!op.itemGone&&!(D.items[op.item]||{}).mega),moveList,predP,hpFor:null,hpForMe:null,
    myCh:[],opCh:[],myMiss:false,opMiss:false,myCont:false,opCont:false,myNoAct:!!sleepy,rev:{item:null,ab:null},berry:{me:false,op:false},trapChip:{},trapBranch:{},touched:{op:false,me:false}});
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
   <div class="q" id="tFirstQ" hidden><b>先に動いたのは</b><div class="chips" id="tFirstC"></div></div>
   <div class="q" id="tPvQ" hidden><b>${esc(mvn(ctx.myMove||''))}のあとの自分の交代先</b><div class="chips" id="tPvC"></div></div>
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
// 天気の終わり: Showdownでは、ターンの終わりのはじめに天気が切れる(最後のターンは すなあらしのダメージ・あめうけざら などがない)
function endWeather(){const B=S.battle,ended=u=>B.durV?B.turn-1>=u:B.turn>=u;if(B.weatherUntil&&ended(B.weatherUntil)&&B.weather){addLog(`${WE[B.weather]}が終わった`);B.weather=null;B.weatherUntil=null;}}
// ターンの終わり: かそく・あくび・もうどくのカウント、天気・フィールド・壁・トリックルーム・おいかぜの終わり
function endOfTurn(){
  const B=S.battle,ended=u=>B.durV?B.turn-1>=u:B.turn>=u;
  for(const side of['me','op']){const P=B[side];if(P.active==null)continue;const m=P.mons[P.active];const t=RU.endTurn(side,m,B,side==='me'?'あなた':'相手');if(t.length)addLog(t.join('、'));}
  endWeather();
  if(B.terrainUntil&&ended(B.terrainUntil)&&B.terrain){addLog(`${TE[B.terrain]}が終わった`);B.terrain=null;B.terrainUntil=null;}
  if(B.trUntil&&ended(B.trUntil)&&B.trickroom){addLog('トリックルームが終わった');B.trickroom=false;B.trUntil=null;}
  for(const side of['me','op']){const P=B[side];const u=P.condUntil||{};for(const k of Object.keys(u)){if(ended(u[k])&&P.conds[k]){delete P.conds[k];delete u[k];addLog(`${side==='me'?'自分':'相手'}の側の${CO[k]||k}が終わった`);}}}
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
  if(!(v.ob>0&&v.ob<=100)||!(v.mb>0&&v.mb<=mx))return err('「前」のHPを入れてください');
  pushHist();
  B.pendingMove=null;
  c.vals=v;c.myCrit=!!($('tMC')&&$('tMC').checked);c.opCrit=!!($('tOC')&&$('tOC').checked);c.itemTip=$('tItem')?$('tItem').value:'';
  const sol=solveTurn(c);if(!sol){undo();return err('計算できませんでした。「はじめ」と終わりのHPの数字(はじめより増えすぎていないか、0〜100%か)と、相手の行動を見直してください');}
  c.berryMode={me:sol.sv.me?sol.sv.me.ate:undefined,op:sol.sv.op?sol.sv.op.ate:undefined};
  const t0=B.turn-1;LOGT=t0;
  let R;
  try{
    // 見えた持ち物・特性(simTurn の中でも入れる)
    if(c.rev.item)addLog(`相手の${nm(tg.op.species)}の持ち物: ${itn(c.rev.item)}`);
    if(c.rev.ab)addLog(`相手の${nm(tg.op.species)}の特性: ${abName(c.rev.ab)}`);
    R=simTurn(c,sol.A);
    // 入れた今のHPを最後に入れる(技を受けた側)。ほかのポケモンは、たどった値
    for(const h of R.H){const m=B[h.side].mons[h.idx];if(!m)continue;
      if(h.tgt)m.hp=h.side==='me'?v.ma/h.mx:v.oa/100;else m.hp=Math.max(0,Math.min(1,h.hp/h.mx));}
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
      const half=(s.hi-s.lo)/2;
      if(d.kind==='def'){d.before=Math.round(d.before/s.mx*1000)/10;d.after=Math.round(s.a/s.mx*1000)/10;if(half||W)d.tol=(d.tol||1)+(half+W)/s.mx*100;
        if(dx.dHP&&d.move===c.myMove)d.dHP=dx.dHP;}
      else{d.before=Math.round(d.before);d.after=Math.round(s.a);d.me.curHP=d.before;if(half||W)d.tolHP=(d.tolHP||1)+Math.ceil(half+W);
        const t=S.team[meT.slot];if(d.after===1&&d.before===mx&&(t.item==='focussash'||d.me.ability==='sturdy'))d.endured=true;}
      const o=B.op.mons[d.opIdx];delete d.opIdx;if(o)o.obs.push(d);
    }
    if(dx.hpObs){const o=B.op.mons[dx.hpObs.opIdx];delete dx.hpObs.opIdx;if(o)o.obs.push(dx.hpObs);}
  }finally{LOGT=null;}
  const bench=B.me.mons.some((m,i)=>i!==B.me.active&&m.hp>0);
  if(R.myRes.pivot&&!R.myPivoted&&myActive().hp>0&&bench)B.pivot={move:c.myMove};
  else if(R.forcedMe&&myActive().hp>0&&bench)B.pivot={forced:true,move:c.opAct};
  // 相手の行動の予想(1位)が当たったか(戦績の「相手の予想が当たった割合」に使う)
  try{const PL=LAST&&LAST.oppPred&&LAST.oppPred.list,pr=PL&&PL[0],same=x=>x.kind==='move'?x.id===c.opAct:x.kind==='switch'?c.opAct==='__switch':false;
    if(pr&&c.opAct&&op0){const hit=same(pr);B.predAct=[(B.predAct||[0,0])[0]+(hit?1:0),(B.predAct||[0,0])[1]+1];
      // 予想の上位3つに入っていなかった行動は「流れ」に残す(相手の癖を見返せるように)
      if(!PL.slice(0,3).some(same)&&D.moves[c.opAct])addLog(`相手の${mvn(c.opAct)}は 予想の上位3つの外でした`);}}catch(e){}
  // 持っていないと分かる持ち物(相手): HPの動きから決める。はっきり言えるときだけ
  try{const o=op0;if(o&&o.hp>0&&!o.item&&!o.itemGone){const no=new Set(o.notItems||[]),opMv=c.opAct&&D.moves[c.opAct],myMv=c.myKind==='move'&&D.moves[c.myMove];
    const sab=new Set(sp(o.species).ab),kab=knownAbility('op',o),may=a=>kab?kab===a:sab.has(a),still=oppActive()===o;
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
  {const m=myActive(),ab=m&&knownAbility('me',m);if(!B.pivot&&m===me0&&EE[ab]&&m.hp>0&&m.hp<=0.5&&meH0>0.5&&bench)B.pivot={forced:true,ee:EE[ab]};
    else if(!B.pivot&&R.redCardMe&&m&&m.hp>0&&bench)B.pivot={forced:true,ee:'相手のレッドカード'};}
  {const o=oppActive(),ab=o&&knownAbility('op',o),why=o&&o===op0&&o.hp>0&&(EE[ab]&&o.hp<=0.5&&opH0>0.5?EE[ab]:R.redCardOp?'自分のレッドカード':null);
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
    let chg='';try{if(seen0&&op0===oppActive()){const g1=(oppSetGuess(op0)||[])[0],inf1=inferOf(op0);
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
  const c=B[side].conds,t=sp(m.species).types,it=side==='me'?myItem(m):(m.itemGone?null:m.item),ab=knownAbility(side,m),who=side==='me'?'あなたの':'相手の';
  if(it==='heavydutyboots'||ab==='magicguard')return;
  const gr=RU.grounded(side,m),msg=[];let dmg=0;
  if(c.stealthrock)dmg+=0.125*RU.eff('Rock',t);
  if(c.spikes&&gr)dmg+=[0,1/8,1/6,1/4][Math.min(3,c.spikes)];
  if(dmg>0){if(toEv)toEv(-dmg);else m.hp=Math.max(0,+(m.hp-dmg).toFixed(4));msg.push(`設置技で${Math.round(dmg*100)}%のダメージ`);}
  if(c.toxicspikes&&gr){if(t.includes('Poison')){delete c.toxicspikes;msg.push('どくびしを吸収');}else if(!m.status&&!t.includes('Steel')){m.status=c.toxicspikes>=2?'tox':'psn';msg.push(c.toxicspikes>=2?'もうどく':'どく');}}
  if(c.stickyweb&&gr)msg.push(...RU.boost(side,m,{spe:-1},true,side==='me'?'あなた':'相手',B));
  if(msg.length)addLog(`${who}${nm(m.species)}: ${msg.join('、')}`);
}
// ---------- 場に出たときの特性(天気・フィールド・いかく)を自動で入れる ----------
const WEATHER_AB={drought:'sunnyday',drizzle:'raindance',sandstream:'sandstorm',snowwarning:'snowscape'};
const TERRAIN_AB={electricsurge:'electricterrain',grassysurge:'grassyterrain',mistysurge:'mistyterrain',psychicsurge:'psychicterrain'};
function likelyAbility(side,m){
  const s=sp(m.species);
  if(side==='me'){const t=S.team[m.slot];return s.mega?s.ab[0]:(t&&t.ability)||s.ab[0];}
  if(m.ability)return m.ability;
  if(s.mega||new Set(s.ab).size===1)return s.ab[0];
  const u=usageOf(m.species);
  if(u&&u.abil&&u.abil.length){const tot=u.abil.reduce((a,[,c])=>a+c,0),[k,c]=u.abil[0];if(tot>=5&&c/tot>=0.8)return k;}
  return null;
}
function entryEffects(side,m,mega){
  const B=S.battle;if(!B||!m||m.hp<=0)return;
  const ab=likelyAbility(side,m),msgs=[];
  if(ab&&WEATHER_AB[ab]&&B.weather!==WEATHER_AB[ab]){const n=RU.weatherTurns(side,m,WEATHER_AB[ab]);B.weather=WEATHER_AB[ab];B.weatherUntil=RU.untilOf(B,n);msgs.push(`${abName(ab)}で${WE[B.weather]}(${n}ターン)`);}
  if(ab&&TERRAIN_AB[ab]&&B.terrain!==TERRAIN_AB[ab]){const n=RU.item(side,m)==='terrainextender'?8:5;B.terrain=TERRAIN_AB[ab];B.terrainUntil=RU.untilOf(B,n);msgs.push(`${abName(ab)}で${TE[B.terrain]}(${n}ターン)`);}
  const foe=side==='me'?oppActive():myActive(),who=side==='me'?'あなた':'相手',foeWho=side==='me'?'相手':'あなた';
  // いかく・ダウンロードなど(特性が分かっているときは rules.js、相手の特性が分からないときは上位勢の9割以上がいかくなら、いかくとみなす)
  if(knownAbility(side,m))msgs.push(...RU.onEntry(side,m,foe,B,mega,who,foeWho));
  // メタモン: 特性が分からなくても、上位勢の9割以上が かわりもの なら、かわりものとみなす
  else if(!mega&&ab==='imposter'&&foe&&foe.hp>0){const a0=m.abilityNow||null;m.abilityNow='imposter';const t=RU.onEntry(side,m,foe,B,mega,who,foeWho);if(!m.transformInto)m.abilityNow=a0;msgs.push(...t.map(x=>x+'(使用率から)'));}
  // へんしんした: うつした相手の性格・能力ポイント(自分のポケモンをうつしたなら正確な値、相手をうつしたなら型の見込み)
  if(m.transformInto&&!m.tfSet&&foe){if(side==='op'){const t=S.team[foe.slot];m.tfSet={nature:t.nature||'serious',sp:Object.assign({},t.sp||{})};}
    else{const rep=oppRepSet(foe,inferOf(foe))||CF.stdSet(foe.species);m.tfSet={nature:rep.nature,sp:Object.assign({},rep.sp||{})};}}
  else if(!mega&&ab==='intimidate'&&foe&&foe.hp>0){msgs.push('いかく(使用率9割以上)');msgs.push(...RU.boost(side==='me'?'op':'me',foe,{atk:-1},true,foeWho,B,side,m));}
  if(side==='op')B.intimAsk=!mega&&!ab&&sp(m.species).ab.includes('intimidate')&&!m.ability?m.species:null;
  if(msgs.length){addLog(`${side==='me'?'自分':'相手'}の${nm(m.species)}: ${msgs.join('、')}`);setTimeout(()=>toast(msgs.join('、')+'を入れました',2600),200);}
}
