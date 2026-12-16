// 対戦のおすすめの表示(上の対面の表示・おすすめの候補と内訳)
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// 押すと説明が出る言葉(「くわしい数字」などの見出し)
const tl=t=>`<button class="tl" data-act="term" data-q="${esc(t)}">${esc(t)}</button>`;
const bd=(t,c)=>{const q=String(t).replace(/<[^>]+>/g,'');return X&&X.term&&X.term(q)?`<button class="bd ${c||''}" data-act="term" data-q="${esc(q)}">${t}</button>`:`<span class="bd ${c||''}">${t}</span>`;};
// 場の状態(天気・フィールド・トリックルーム・壁・設置技)と、残りのターン
function fieldTags(){
  // 残りのターン(このターンを入れて)。B.durV: 「何ターン目まで続くか」で持っている
  const B=S.battle;if(!B)return [];const a=[],left=(u,k)=>{if(!u)return '';const n=Math.max(1,B.durV?u-B.turn+1:u-B.turn),x=k&&(B.longBy||{})[k],m=x&&B.op.mons[x.i];return ` あと${n}${m&&!m.item&&!m.itemGone?'〜'+(n+3):''}`;};
  if(B.weather)a.push(WE[B.weather]+left(B.weatherUntil,'weather'));if(B.terrain)a.push(TE[B.terrain]+left(B.terrainUntil,'terrain'));if(B.trickroom)a.push('トリックルーム'+left(B.trUntil));if(B.gravity)a.push('じゅうりょく'+left(B.gravityUntil));
  for(const side of['op','me']){const P=B[side],u=P.condUntil||{};for(const [k,n] of Object.entries(P.conds||{}))if(n&&CO[k])a.push(`${side==='me'?'自分':'相手'}側 ${CO[k]}${(k==='spikes'||k==='toxicspikes')&&n>1?'×'+n:''}${left(u[k],side==='op'?'op:'+k:null)}`);}
  return a;
}
// ダメージ計算では0になる攻撃技(受けたダメージを返す技・HPで決まる技)の説明
const RETURN_MV={counter:['物理技','2倍'],mirrorcoat:['特殊技','2倍'],metalburst:['攻撃','1.5倍'],comeuppance:['攻撃','1.5倍']};
// 攻撃したときに、自分に返ってくること(相手の特性・みちづれ)。[{t: 文, b: バッジ}]。f: このターンに動くときの相手の姿、can: 倒せることがあるか、first: 先に動くか(1/0/0.5)
function hitBack(me,op,f,id,can,first){
  const out=[],m=D.moves[id],fs=sp(f.species),ab=f.abilityNow||(fs.mega?fs.ab[0]:f.ability||likelyAbility('op',op)),mx=maxHPOf(S.team[me.slot],me.species),cur=Math.round(me.hp*mx),mg=knownAbility('me',me)==='magicguard';
  if(!m||m.cat==='Status'||RU.hitsSub('me',me,op,id))return out;
  const con=RU.contact('me',me,id);
  if((op.vol||[]).includes('destinybond')&&can&&first!==0)out.push({t:'相手は <b>みちづれ</b> の状態。先に動いて たおすと 自分も倒れる',b:'みちづれ注意'});
  if(ab==='innardsout'&&can&&!mg){const n=Math.round(op.hp*opMaxEst(op));out.push({t:`とびだすなかみ: たおすと 自分が約<b>${n}</b>受ける(今のHP ${cur})`,b:n>=cur?'たおすと相打ち':null});}
  if(ab==='aftermath'&&can&&con&&!mg)out.push({t:'ゆうばく: 接触技で たおすと 自分のHPが1/4減る'});
  if(ab==='roughskin'&&con&&!mg)out.push({t:`さめはだ: 自分のHPが <b>${Math.floor(mx/8)}</b> 減る`,b:Math.floor(mx/8)>=cur?'さめはだで倒れる':null});
  if(op.item==='rockyhelmet'&&!op.itemGone&&con&&!mg)out.push({t:`ゴツゴツメット: 自分のHPが <b>${Math.floor(mx/6)}</b> 減る`,b:Math.floor(mx/6)>=cur?'ゴツゴツメットで倒れる':null});
  if(ab==='spicyspray'&&!RU.statusBlocked('brn','me',me,null,S.battle))out.push({t:'スパイシースプレー: 攻撃すると 自分が やけどになる',b:'やけどになる'});
  if(ab==='toxicdebris'&&m.cat==='Physical'&&(S.battle.me.conds.toxicspikes||0)<2)out.push({t:'どくげしょう: 物理技を当てると 自分の側に どくびし'});
  return out;
}
// 何発で倒せるか(Explainer の「確定2発」などの短い言い方)
const hitsTxt=(lo,hi,hpP)=>{try{return Explainer.hitsLabel(lo,hi,hpP)||'';}catch(e){return '';}};
function matchBar(L){
  const B=S.battle;if(!B)return '';
  let ord='';
  if(L&&L.speed){const s=L.speed,tr=s.trickroom;const f=tr?(s.me<s.lo?'me':s.me>s.hi?'op':null):(s.me>s.hi?'me':s.me<s.lo?'op':null);const sc=!tr&&f==='me'&&s.max>=s.me;ord=f==='me'?`<span class="ord">先に動ける${sc?'(スカーフなどでなければ)':''}</span>`:f==='op'?'<span class="ord l">相手が先</span>':'<span class="ord u">速さ不明</span>';}
  const side=(x,isOp)=>{
    if(!x)return `<div class="ms ${isOp?'op':'me'}"><span class="who2">${isOp?'相手':'自分'}</span><span class="note" style="margin:0">場のポケモンを選ぶ</span></div>`;
    const pl=isOp?oppPlan(x):myPlan(x),form=pl||x.species,mx=isOp?100:maxHPOf(S.team[x.slot],x.species);
    const pred=isOp&&L&&L.oppPred&&L.oppPred.list[0]?`<span class="mp">予想 ${esc(L.oppPred.list[0].name)} ${pctTxt(L.oppPred.list[0].p)}</span>`:'';
    const tags=stateTags(x),hp=x.hp*100;
    // 相手のHPバーに、おすすめの技で削れる幅を重ねる(しま: 乱数しだいで削れる分、薄い色: 必ず削れる分)
    let cut='',hits='';
    const t0=L&&L.cands&&L.cands[0];
    if(isOp&&t0&&t0.kind==='move'&&t0.range&&x.hp>0){const lo=Math.min(hp,t0.range[0]),hi=Math.min(hp,t0.range[1]);
      cut=`<b class="cut" style="left:${Math.max(0,hp-hi)}%;width:${hi-lo}%"></b><b class="cut2" style="left:${hp-lo}%;width:${lo}%"></b>`;
      const h=(t0.ko&&t0.ko.label)||hitsTxt(t0.range[0],t0.range[1],hp);if(h)hits=`<span class="mx2">${esc(t0.name||mvn(t0.id))}で ${esc(h)}</span>`;}
    if(!isOp&&L&&L.threats&&L.threats.length&&x.hp>0){const sn=L.threats.filter(t=>t.seen!==false),th=(sn.length?sn:L.threats).reduce((a,b)=>b.hiP>a.hiP?b:a),h=th.label||hitsTxt(th.loP,th.hiP,hp);if(h)hits=`<span class="mx2 bad">相手の${esc(th.name)}で ${esc(h)}</span>`;}
    const spe=!isOp&&L&&L.speed&&Number.isFinite(L.speed.me)?`<span class="mst">素早さ ${L.speed.me} ・ 相手 ${L.speed.lo===L.speed.hi?L.speed.lo:L.speed.lo+'〜'+L.speed.hi}</span>`:'';
    return `<button class="ms ${isOp?'op':'me'}" data-act="panel" data-k="${isOp?'op':'me'}" data-scroll="1" aria-label="${isOp?'相手':'自分'} ${esc(nm(x.species))} ${x.hp<=0?'ひんし':isOp?'HP '+Math.round(hp)+'%':'HP '+Math.round(x.hp*mx)+'/'+mx}。${isOp?'相手':'自分'}の欄を開く"><span class="who2"><span>${isOp?'相手':'自分'}</span>${!isOp?ord:''}</span><span class="mn">${esc(nm(x.species))}${pl?` <small>→メガ</small>`:''}</span><span class="mt">${pl?types(form):typesNowHtml(x)}</span><span class="hpbar"><i style="width:${hp}%;background:${hpCol(x.hp)}"></i>${cut}</span><span class="mh">${x.hp<=0?'ひんし':isOp?Math.round(hp)+'%':Math.round(x.hp*mx)+'/'+mx}</span>${hits}${tags.length?`<span class="mst">${esc(tags.join('・'))}</span>`:''}${spe}${pred}</button>`;};
  const ft=fieldTags();
  return side(oppActive(),true)+side(myActive(),false)+(ft.length?`<div class="fbar">${ft.map(t=>`<span>${esc(t)}</span>`).join('')}</div>`:'');
}
// 相手のポケモンを、出てきそうな順に並べる(選出の予想。k: 'lead' 先発 / 'bring' 選ばれやすさ)。見えたポケモンは先に
function opOrder2(B,k){const pr=B.opPred,ix=B.op.mons.map((_,i)=>i);if(!pr)return ix;
  return ix.sort((a,b)=>(k==='bring'?(B.op.mons[b].seen-B.op.mons[a].seen):0)||((pr[b]?pr[b][k]:0)-(pr[a]?pr[a][k]:0)));}
function renderRecs(){
  const B=S.battle;
  if(!B){$('mbar').innerHTML='';$('recs').innerHTML='<div class="empty"><h2>対戦はまだ始まっていません</h2><p class="note">「選出」で相手の6匹を入れて、3匹を決めると始められます。</p><a class="btn pri big wide" href="#pick">選出へ</a></div>'+recordsBox();return;}
  // どちらかの3匹がすべて倒れたら終わり。結果を自動で記録する(「1つ戻す」で取り消せる)
  if(!B.over){const o=battleOver(B);if(o){B.over=o;if(o!=='draw')saveRecord(o,true);save();}}
  if(B.over){renderResult(B);return;}
  if(B.op.active==null){$('mbar').innerHTML=matchBar(null);
    const pr=B.opPred,tot=pr?pr.reduce((a,x)=>a+(x?x.lead:0),0)||1:1;
    $('recs').innerHTML=`<div class="empty"><h2>${B.opExit?`相手が${esc(B.opExit)}で交代`:'相手の先発は?'}</h2><p class="note">場に出てきた相手のポケモンを押してください。${pr&&!B.opExit?'先発に出てきそうな順です。':''}</p><div class="chips">${opOrder2(B,'lead').map(i=>{const m=B.op.mons[i];if(B.opExit&&(i===B.opExitIdx||!opCanCome(B,m)))return '';return `<button class="chip pulse" data-act="act" data-s="op" data-i="${i}">${esc(nm(m.species))} ${types(m.species)}${pr&&pr[i]?` <small>${pctTxt(pr[i].lead/tot)}</small>`:''}${pr&&pr[i]&&i===opOrder2(B,'lead')[0]?' <span class="badge">いちばんありそう</span>':''}</button>`;}).join('')}</div></div>`;autoOnlyOpp();return;}
  if(B.op.mons[B.op.active].hp<=0){$('mbar').innerHTML=matchBar(null);
    $('recs').innerHTML=`<div class="empty"><h2>相手をたおしました</h2><p class="note">次に出てきた相手のポケモンを押してください。${opShown(B).length>=BRING?'(相手が出せるのは、もう見えた3匹だけです)':''}</p><div class="chips">${opOrder2(B,'bring').map(i=>{const m=B.op.mons[i];return opCanCome(B,m)?`<button class="chip pulse" data-act="act" data-s="op" data-i="${i}">${esc(nm(m.species))} ${types(m.species)}${m.seen?` <small>${Math.round(m.hp*100)}%</small>`:B.opPred&&B.opPred[i]?` <small>選出 ${pctTxt(B.opPred[i].bring)}</small>`:''}${!m.seen&&B.opPred&&B.opPred[i]&&i===opOrder2(B,'bring').find(j=>!B.op.mons[j].seen&&opCanCome(B,B.op.mons[j]))?' <span class="badge">いちばんありそう</span>':''}</button>`:'';}).join('')}</div><div class="row" style="margin-top:10px"><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button></div></div>`;autoOnlyOpp();return;}
  const st=engineState(),a=st.me.active,pivot=!!B.pivot&&!a.fainted,forced=a.fainted||pivot,lim=forced?{moves:[],why:[],notes:{}}:myMoveLimits();
  if(lim.recharge){$('mbar').innerHTML=matchBar(null);
    $('recs').innerHTML=`<div class="rhead"><div class="rtl"><span class="tn">ターン ${B.turn}</span><h2>このターン</h2></div><div class="row"><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button></div></div><div class="hero" style="--tc:var(--sub)"><div class="hrow"><span>次の行動</span></div><div class="hn">反動で動けない</div><p class="note" style="margin:0">前のターンの${esc(mvn(myActive().last_move))}の反動で、このターンは動けません。相手の行動だけ入れてください。</p><div class="ha"><button class="btn pri big" data-act="use" data-k="recharge" data-id="">次へ(相手の行動を入れる)</button></div></div>`;return;}
  const cs=forced?{ok:true}:canSwitchNow('me');
  if(!cs.ok)lim.why.push(`交代できない(${cs.why})`);
  const cands={forced,moves:lim.moves,switches:cs.ok?st.me.mons.filter(m=>m!==a&&!m.fainted):[]};
  const swIdx=cands.switches.map(m=>st.me.mons.indexOf(m));
  // 正確なダメージ計算に渡す場面は1回だけ作る(計算の関数は場面を書きかえないので、同じものを使い回す)
  const scn0=scenarioNow(lim,forced,swIdx);
  let extra=null,cfs=null;
  try{cfs=CF.features(scn0);extra=cfs.cands.map(c=>Object.assign({},cfs.state,c));}catch(e){console.warn('calcfeat',e);extra=null;}
  // 点数(上位勢まね + 1ターン先の試算 + 2ターン目の見込み + ふいうち・設置技 + 最後の1匹どうし + 勝率モデル + 行動の差。engine.js の scoreActions。自己対戦のボットと同じ計算)
  // ふいうち・かみなりのまえば: 相手が攻撃しないと失敗(交代・変化技・ねむりなどで動けない)。相手の行動の予想は1回だけ計算して下でも使う
  let pFail=null,pred=null;
  try{pred=oppPredict();if(pred&&lim.moves.some(x=>x==='suckerpunch'||x==='thunderclap'))pFail=pred.pSwitch+(pred.pNone||0)+pred.list.filter(x=>x.kind==='move'&&D.moves[x.id]&&D.moves[x.id].cat==='Status').reduce((a,x)=>a+x.p,0);}catch(e){console.warn('tactics',e);}
  const lk=D.look||{};
  const sc=E.scoreActions(st,cands,{CF,extra,scn:scn0,w:{lw:lk.w||0,w2:lk.w2||0,l2v:lk.l2v||1,tw:lk.wt||0,we:lk.we||0,tau:lk.tau||30},pFail,all:true,detail:true,warn:(k,e)=>console.warn(k,e)});
  let res=sc.res;const look=sc.look,det=sc.det;
  res.forEach((r,i)=>{r.oi=i;r.cf=extra?extra[i]:null;});
  // 勝率モデルの重みが0の夜(毎晩の自己対戦で「使わない方が勝てる」と決めたとき)は、勝率の見込みも出さない
  if(!(D.rl&&D.rl.w>0))res.forEach(r=>{delete r.winP;});
  // 一撃で倒せる確率(相手の型の見込みの、いちばん多い振り方で)
  let koA=null,koO=null;try{koA=CF.spec(CF.form(scn0.me.active));koO=CF.spec(CF.form(scn0.op.active));}catch(e){}
  // 何発で倒せるか: 16通りの乱数・急所・命中・相手の持ち物の見込み(タスキ・オボンなど)・ターンの終わりまで入れる
  {const opA=oppActive(),meA=myActive(),odds=koO&&!sp(koO.spec.species).mega?oppItemOdds(opA):null;
   res.forEach(r=>{if(r.kind!=='move'||!koA||!koO)return;const m=D.moves[r.id];if(!m||m.cat==='Status'||RETURN_MV[r.id])return;
     const ord=r.cf?(r.cf.cf_first===1?'first':r.cf.cf_first===0?'last':null):null,A=Object.assign({},koA,{spec:ordSpec(koA.spec,ord)});
     const ki=koInfo(A,koO,r.id,scn0.field,true,odds,bpFor('me',meA,r.id,ord));if(ki){r.ko=ki;r.koP=ki.p[0];}});}
  if(!res.length){$('recs').innerHTML='<h2>おすすめ</h2><p class="note">選べる行動がありません。</p>';return;}
  const mx=Math.max(...res.map(r=>r.score));
  const ex=res.map(r=>Math.exp(r.score-mx)),z=ex.reduce((x,y)=>x+y,0);
  res=res.map((r,i)=>Object.assign(r,{p:ex[i]/z})).sort((x,y)=>y.score-x.score);
  {const bs=res.map(r=>r.score-['lookTerm','look2Term','tacTerm','egTerm','winTerm','advTerm'].reduce((a,k)=>a+(Number.isFinite(r[k])?r[k]:0),0)),bm=Math.max(...bs),be=bs.map(v=>Math.exp(v-bm)),bz=be.reduce((a,b)=>a+b,0);res.forEach((r,i)=>{r.baseP=be[i]/bz;});}
  const me=myActive(),op=oppActive(),inf=inferOf(op),fld=fieldNow(),mySpec=myFormSpec(me),opLite=oppFormLite(op),myPl=myPlan(me),opPl=oppPlan(op);
  const opU=usageOf(op.species),opS=sp(opLite.species),opAb=opLite.abilityNow||(opS.mega?opS.ab[0]:op.ability),opT=(opLite.types||opS.types).filter(t=>t!=='???');
  const close=res[1]&&res[0].p-res[1].p<0.12;
  // 迷いどころのとき: 1位が2位より上になった、いちばん大きな理由(点数の内訳の差)
  let diffTxt='';
  if(close){const T=[['base','上位勢がよく選ぶ行動'],['lookTerm','1ターン先の形勢'],['look2Term','2ターン先の形勢'],['tacTerm','ふいうち・設置技の見込み'],['egTerm','最後の1匹どうしの勝率'],['winTerm','自己対戦の勝率'],['advTerm','最後まで打った試し']];
    const parts=r=>{const o={};let t=0;for(const [k] of T.slice(1)){o[k]=Number.isFinite(r[k])?r[k]:0;t+=o[k];}o.base=r.score-t;return o;};
    const a=parts(res[0]),b=parts(res[1]),d=T.map(([k,n])=>[n,a[k]-b[k]]).sort((x,y)=>y[1]-x[1]),n2=res[1].kind==='move'?mvn(res[1].id):nm(res[1].mon.species);
    if(d[0][1]>0)diffTxt=`2番目の${n2}との差は小さく、上にしたのは ${d[0][0]}${d[1][1]>0.05?`・${d[1][0]}`:''} の分です。`;}
  // 候補ごとの表示。key: いつも見せる理由(ダメージ・倒せるか・先に動けるか)、more: 点数の内訳(「くわしい数字」に畳む)
  const info=res.map((r,i)=>{
    const o={col:'var(--sub)',name:'',badges:[],key:[],more:[]};
    if(r.kind==='move'){const m=D.moves[r.id];o.col=TC[m.type]||o.col;o.name=`${esc(mvn(r.id))} ${tchip(m.type)}`;
      if(RETURN_MV[r.id]){const [k,x]=RETURN_MV[r.id];o.badges.push(bd('受けて返す'));o.key.push(`先に${k}を受けたときだけ、受けたダメージの<b>${x}</b>を返す`);
        // 返すダメージの見込み: 相手の予想の技のうち、返せる種類でいちばん出しそうな技を受けたとき
        try{const cat=r.id==='counter'?'Physical':r.id==='mirrorcoat'?'Special':null,mul=r.id==='metalburst'||r.id==='comeuppance'?1.5:2;
          const mv=pred&&pred.list.filter(y=>y.kind==='move'&&D.moves[y.id]&&D.moves[y.id].cat!=='Status'&&(!cat||D.moves[y.id].cat===cat)).sort((a,b)=>b.p-a.p)[0];
          if(mv){const myMx=maxHPOf(S.team[me.slot],me.species),myCur=Math.round(me.hp*myMx),rg2=K.rangeFromOpp(opLite,mySpec,mv.id,fld,inf,bpFor('op',op,mv.id,'first')),om=opMaxEst(op);
            if(rg2&&rg2[1]>0){const tk=v=>Math.min(v,myCur),back=v=>Math.min(100*op.hp,Math.floor(tk(v)*mul)/om*100),lo=back(rg2[0]),hi=back(rg2[1]);
              o.key.push(rg2[0]>=myCur?`相手の${esc(mvn(mv.id))}(予想 ${pctTxt(mv.p)})では先に倒されて返せない`:`相手の${esc(mvn(mv.id))}(予想 ${pctTxt(mv.p)})を受けたら 相手のHPを <b>${Math.floor(lo)}〜${Math.ceil(hi)}%</b> 削る`);
              if(rg2[0]<myCur&&hi>=op.hp*100)o.badges.push(bd(lo>=op.hp*100?'返せば倒せる':'返せば倒せるかも','ko'));}}
          else o.key.push('相手が返せる種類の技を出す予想がありません');}catch(e){console.warn('return',e);}}
      else if(r.id==='endeavor'){const myMx=maxHPOf(S.team[me.slot],me.species),c=Math.round(me.hp*myMx);o.key.push(`相手のHPを 自分のHP(<b>${c}</b>)まで減らす`);}
      else if(m.cat!=='Status'){
        const ord=r.cf?(r.cf.cf_first===1?'first':r.cf.cf_first===0?'last':null):null;
        const rg=K.rangeVsOpp(ordSpec(mySpec,ord),opLite,r.id,fld,inf,bpFor('me',me,r.id,ord)),hpP=op.hp*100,n=(rg&&rg.notes)||[];
        if(rg&&rg.hi>0){r.range=[rg.lo,rg.hi];r.notes=n.map(x=>x==='balloon'?'ふうせんを持っていれば地面技は効きません':x==='sash'?'きあいのタスキなら満タンから1回は耐えられます':'がんじょうなら満タンから1回は耐えられます');}
        const e=X.eff(m.type,opT,opAb);
        if(rg&&rg.hi<=0&&!n.includes('balloon'))o.badges.push(bd('効果なし','nv'));
        else{
          if(e>=4)o.badges.push(bd('4倍','se'));else if(e>=2)o.badges.push(bd('抜群','se'));else if(e>0&&e<1)o.badges.push(bd('いまひとつ','nv'));
          if(rg&&rg.hi>0&&(m.fx||{}).ohko){o.badges.push(bd('一撃必殺','ko'));}
          else if(rg&&rg.hi>0){const hl=(r.ko&&r.ko.label)||Explainer.hitsLabel(rg.lo,rg.hi,hpP);if(hl)o.badges.push(bd(hl,/確定1発|乱数1発/.test(hl)?'ko':''));
            o.key.push(`相手のHPを <button class="lnk" data-act="dcalc" data-dir="me" data-id="${esc(r.id)}" aria-label="${esc(mvn(r.id))}のダメージ計算を開く"><b>${Math.floor(rg.lo)}〜${Math.ceil(rg.hi)}%</b></button> 削る`);
            // 連続技: 1発あたりと回数の割合
            if(r.ko&&koA&&koO){try{const rr=K.rolls(ordSpec(koA.spec,ord),koO.spec,r.id,false,scn0.field,true,bpFor('me',me,r.id,ord));if(rr&&rr.per){const one=rr.per[0],hp2=rr.hitProbs||{};
              o.key.push(`1発あたり 約${Math.floor(Math.min(...one)/koO.mx*100)}〜${Math.ceil(Math.max(...one)/koO.mx*100)}%・${Object.entries(hp2).filter(([,v])=>v>0).map(([k2,v])=>`${k2}回 ${pctTxt(v)}`).join(' / ')}`);}}catch(e){}}
            // 吸収(回復する攻撃技)・反動・バインド
            const fx=RU.fx(r.id),myMx=maxHPOf(S.team[me.slot],me.species),opMx=opMaxEst(op),myCur=Math.round(me.hp*myMx);
            const hpOf=pct=>Math.min(pct,hpP)/100*opMx;
            // 吸収技・かいがらのすず: 与えたダメージから回復(吸収は四捨五入、おおきなねっこはそのあと1.3倍。ヘドロえきなら逆にダメージ)
            const sbell=myItem(me)==='shellbell';
            if(fx.drain||sbell){const ooze=fx.drain&&knownAbility('op',op)==='liquidooze',big=myItem(me)==='bigroot',hb=(me.vol||[]).includes('healblock');
              const dr=x=>{if(!fx.drain)return 0;let a=Math.max(1,Math.round(hpOf(x)*fx.drain));if(big)a=pkr(a*5324/4096);return a;},sbv=x=>sbell?Math.max(1,Math.floor(hpOf(x)/8)):0;
              const tag=fx.drain?'回復':'かいがらのすず';
              if(hb)o.key.push('かいふくふうじで回復しない');
              else if(ooze){o.key.push(`ヘドロえきで <b>−${dr(rg.lo)}〜${dr(rg.hi)}</b>`);if(sbell)o.key.push(`かいがらのすず +${sbv(rg.lo)}〜${sbv(rg.hi)}`);}
              else{const miss=myMx-myCur,l0=dr(rg.lo)+sbv(rg.lo),h0=dr(rg.hi)+sbv(rg.hi),lo=Math.min(miss,l0),hi=Math.min(miss,h0);
                // 回復はHPが減った分まで。相手より後に動いて攻撃を受けていれば、受けた分だけ多く回復できる
                const late=!(r.cf&&r.cf.cf_first===1)&&h0>hi?`(後に動いて攻撃を受けていれば 最大 +${h0})`:'';
                o.key.push(miss<=0?`${tag} なし(HPが満タン)${late}`:`${tag} <b>+${lo===hi?lo:lo+'〜'+hi}</b>${late}`);if(fx.drain&&(miss>0||late))o.badges.push(bd('回復'));}}
            if(fx.recoil&&knownAbility('me',me)!=='rockhead'&&knownAbility('me',me)!=='magicguard'){const h=x=>Math.max(1,Math.round(hpOf(x)*fx.recoil));o.key.push(`反動 −${h(rg.lo)}〜${h(rg.hi)}`);}
            if(m.vol==='partiallytrapped'&&!(op.vol||[]).includes('partiallytrapped'))o.key.push(`バインド: 4〜5ターン 毎ターン${myItem(me)==='bindingband'?'1/6':'1/8'}・交代できなくする${RU.types(op).includes('Ghost')?'(ゴーストは交代できる)':''}`);
            if((n.includes('sash')||n.includes('sturdy'))&&rg.lo>=hpP)o.badges.push(bd(n.includes('sash')?'タスキなら耐える':'がんじょうなら耐える','warn'));}
          else if(!rg)o.key.push(`相手のHPを 約<b>${Math.round(r.row.mv_dmg*100)}%</b> 削る`);
          if(rg&&rg.hi>0)hitBack(me,op,opLite,r.id,rg.hi>=hpP,r.cf?r.cf.cf_first:null).forEach(x=>{o.key.push(x.t);if(x.b)o.badges.push(bd(x.b,'warn'));});
          if(n.includes('balloon'))o.badges.push(bd('ふうせんなら無効','warn'));
        }
      }else o.key.push('変化技');
      if(m.pri>0)o.badges.push(bd('先制'));
      // 命中が100%でない技(特性・持ち物・天気・能力変化も入れた命中)
      if(m.cat!=='Status'||m.acc!==true&&m.acc<101){let ac=null;try{ac=koA&&koO?CF.accOf(koA,koO,r.id,scn0.field):null;}catch(e){}if(ac==null&&m.acc>0&&m.acc<101)ac=m.acc/100;if(ac!=null&&ac<0.995)o.badges.push(bd(`命中${Math.round(ac*100)}%`));}
      if(lim.notes&&lim.notes[r.id]&&!RETURN_MV[r.id]&&r.id!=='endeavor'){o.badges.push(bd('条件つき','warn'));o.key.push(esc(lim.notes[r.id]));}
      if(r.cf&&r.cf.cf_first===1&&!(m.pri>0))o.key.push('相手より先に動ける');else if(r.cf&&r.cf.cf_first===0)o.key.push('相手が先に動く');else if(r.cf&&r.cf.cf_first===0.5)o.key.push('相手と同じ速さ(どちらが先かは運)');
      if(r.row.mv_redundant)o.badges.push(bd('効果が薄い','nv'));
      // 相手の持ち物の注意(持ち物が分からないとき、上位勢が持たせている割合から): じゃくてんほけん(抜群で倒しきれない)・ゴツゴツメット(接触技)
      if(m.cat!=='Status'&&!op.item&&!op.itemGone&&opU&&opU.items){const sh=k=>(opU.items.find(([x])=>x===k)||[,0])[1]/(opU.nItem||opU.n||1);
        const e2=X.eff(m.type,opT,opAb);if(e2>=2&&!(r.koP>=0.99)&&sh('weaknesspolicy')>=0.1)o.key.push(`じゃくてんほけんなら 相手のこうげき・とくこう+2(持っている割合 ${pctTxt(sh('weaknesspolicy'))})`);
        if((m.flags||[]).includes('contact')&&knownAbility('me',me)!=='longreach'&&myItem(me)!=='protectivepads'&&sh('rockyhelmet')>=0.1)o.key.push(`ゴツゴツメットなら 自分のHPが1/6減る(持っている割合 ${pctTxt(sh('rockyhelmet'))})`);}
    }else{const mi=st.me.mons.indexOf(r.mon);o.name=`${forced?'':'交代 → '}${esc(nm(r.mon.species))}`;r.mi=mi;
      const c=r.cf;
      if(c&&!Number.isNaN(c.cf_sw_in)){
        o.key.push(`出たときに受ける 最大<b>${Math.round(c.cf_sw_in)}%</b>`,`次のターンに与える 最大<b>${Math.round(c.cf_sw_out)}%</b>`,c.cf_sw_first===1?'相手より先に動ける':c.cf_sw_first===0?'相手が先に動く':'相手と同じ速さ');
        if(c.cf_sw_in_ko>=1)o.badges.push(bd('出た直後に倒される','warn'));else if(c.cf_sw_in_ko>0)o.badges.push(bd(`倒される確率 ${Math.round(c.cf_sw_in_ko*100)}%`,'warn'));
        if(c.cf_sw_out_ko>=1)o.badges.push(bd('次に倒せる','se'));
        // 相手のいちばん出しそうな攻撃技で、出てきたあと何発で倒されるか(設置技のダメージを引いたHPから)
        try{const j=swIdx.indexOf(mi),bm=j>=0?scn0.me.bench[j]:null,pm=pred&&pred.list.filter(y=>y.kind==='move'&&D.moves[y.id]&&D.moves[y.id].cat!=='Status').sort((a,b)=>b.p-a.p)[0];
          if(bm&&pm&&koO){const Bs=CF.switchIn(bm,scn0.field.meConds),O2=CF.spec(CF.form(scn0.op.active));if(Bs.cur>0){const k2=koInfo(O2,Bs,pm.id,scn0.field,false,null,bpFor('op',op,pm.id,null));
            if(k2&&k2.label)o.key.push(`相手の${esc(mvn(pm.id))}(予想 ${pctTxt(pm.p)})で <b>${esc(k2.label)}</b>`);
            else if(k2){const rr=K.rolls(O2.spec,Bs.spec,pm.id,false,scn0.field,false);o.key.push(rr&&rr.max<=0?`相手の${esc(mvn(pm.id))}(予想 ${pctTxt(pm.p)})は効かない`:`相手の${esc(mvn(pm.id))}(予想 ${pctTxt(pm.p)})では4回まで倒されない`);}}}}catch(e){console.warn('swko',e);}
      }else o.key.push(`出たときに受ける 約<b>${Math.round(r.row.sw_threat_in*100)}%</b>`,`次のターンに与える 約<b>${Math.round(r.row.sw_offense*100)}%</b>`);
    }
    // 一撃で倒せる確率: 乱数のとき(相手の振り方の幅で、倒せるかどうかが分かれるときも)
    if(r.ko){const k=r.ko,unsure=k.p.some(v=>v>0.005&&v<0.995)||(r.range&&r.range[0]<op.hp*100&&r.range[1]>=op.hp*100);
      if(unsure){const mm=koMore(k);if(mm)o.key.push(mm+(inf?'':'(いちばん多い振り方なら)'));}
      const it=koItemNote(k);if(it)o.key.push(it);
      const nt=koNotes(k);if(nt&&k.label)o.more.push(`何発かの計算: ${esc(nt)}`);
      // 計算に使った相手の型(記録からの絞り込み、なければよくある型)
      if(koO){const sv=koO.spec,N=D.natures[sv.nature],L=STATS.map(t=>(sv.sp||{})[t]?SL[t]+sv.sp[t]:'').filter(Boolean).join(' ');
        o.more.push(`計算した相手の型: ${esc(N?N.ja:'')} ${esc(L)}${inf?'(記録から)':'(よくある型)'}・持ち物 ${k.per&&k.per.length>1?'見込みで':esc(sv.item?itn(sv.item):'なし')}`);}}
    else if(r.koP!=null&&(r.koP>0&&r.koP<1))o.key.push(`一撃で倒せる確率 <b>${Math.round(r.koP*100)}%</b>`);
    if(r.tac&&r.tac.kind==='sucker')o.key.push(`失敗する見込み <b>${Math.round(r.tac.pFail*100)}%</b>(相手が交代・変化技)`);
    if(r.tac&&r.tac.kind==='hazard')o.key.push(`これから出てくる相手${r.tac.n}匹に 合計 約<b>${Math.round(r.tac.v/0.7)}%</b>`);
    if(r.egP!=null&&Number.isFinite(r.egP))o.key.push(`最後の1匹どうしの勝率 <b>${Math.round(r.egP*100)}%</b>`);
    // 点数の内訳(プラスほど、その行動のあとの形が良い見込み)。上位勢まねのモデルだけで選んだときの割合も出す
    if(r.baseP!=null)o.more.push(`${tl('上位勢なら選ぶ割合')} <b>${pctTxt(r.baseP)}</b>`);
    if(r.look!=null&&Number.isFinite(r.look))o.more.push(`${tl('1ターン先の形勢')} <b>${r.look>=0?'+':''}${Math.round(r.look)}</b>`);
    if(r.kind==='switch'&&r.look2!=null&&Number.isFinite(r.look2))o.more.push(`${tl('2ターン先の形勢')} <b>${r.look2>=0?'+':''}${Math.round(r.look2)}</b>`);
    if(r.winP!=null&&Number.isFinite(r.winP))o.more.push(`${tl('自己対戦での勝率')} <b>${Math.round(r.winP*100)}%</b>`);
    if(r.adv!=null&&Number.isFinite(r.adv)&&Math.abs(r.adv)>=0.01)o.more.push(`${tl('最後まで打った試しでの差')} <b>${r.adv>=0?'+':''}${Math.round(r.adv*100)}%</b>`);
    return o;
  });
  const useBtn=(r,cls,label)=>`<button class="btn ${cls}" data-act="use" data-k="${r.kind}" data-id="${r.kind==='move'?esc(r.id):r.mi}">${label}</button>`;
  const t0=res[0],i0=info[0];
  // 自信の度合い: 2番目と近ければ「迷いどころ」、6割以上なら「自信あり」
  const pc0=Math.round(t0.p*100),conf=`<button class="conf ${close?'lo':t0.p>=0.6?'hi':''}" data-act="term" data-q="おすすめ度">${close?'迷いどころ':t0.p>=0.6?'自信あり':'おすすめ度'} ${pc0}%</button>`;
  const megaChip=!forced&&S.team[me.slot].mega&&!me.mega&&!megaUsed('me')?`<button class="chip ${B.noMega?'':'on'}" data-act="nomega">${B.noMega?'メガシンカしない':'メガシンカする'}</button>`:'';
  const setTxt=inf&&inf.combos.length?`記録${op.obs.length}件から推定`:inf?'記録と合わない(幅で計算)':'まだ記録なし(無振り〜特化の幅で計算)';
  const hero=`<div class="hero" style="--tc:${i0.col}"><div class="hrow"><span>${forced?'次に出すなら':'次の行動'}</span>${conf}</div>
    <div class="hn" role="heading" aria-level="2">${i0.name}</div>${i0.badges.length?`<div class="hb">${i0.badges.join('')}</div>`:''}${i0.key.length?`<ul class="hk">${i0.key.map(x=>`<li><span>${x}</span></li>`).join('')}</ul>`:''}
    <div class="ha">${useBtn(t0,'pri big',forced?'これを出した':'これにした')}<button class="btn big" data-act="why" data-i="0">なぜ?</button></div>${megaChip?`<div class="hx">${megaChip}<span class="note">${B.noMega?'このターンはメガシンカしない計算':'メガシンカ後の姿で計算'}</span></div>`:''}
    ${diffTxt?`<p class="note" style="margin:6px 0 0">${esc(diffTxt)}</p>`:''}${!forced&&pred&&pred.pSwitch>=0.35?`<p class="note" style="margin:6px 0 0">相手は交代しそうです(${pctTxt(pred.pSwitch)})。交代先: ${esc(pred.list.filter(x=>x.kind==='switch').slice(0,2).map(x=>nm(x.species)+' '+pctTxt(x.p)).join('、'))}</p>`:''}<div class="hx"><button class="setline" data-act="panel" data-k="op" data-scroll="1">相手の型: <b>${setTxt}</b>${opPl?`・${esc(nm(opPl))}の見込み`:''}</button></div>
    ${i0.more.length?`<details class="more" data-keep="more" ${kopen('more')}><summary>くわしい数字</summary><div class="hm">${i0.more.map(x=>`<span>${x}</span>`).join('')}</div></details>`:''}</div>
    <div class="usebar" id="usebar" hidden><div class="in"><span class="ub">おすすめ <b>${String(i0.name).replace(/<span class="t".*$/,'')}</b></span>${useBtn(t0,'pri',forced?'これを出した':'これにした')}</div></div>`;
  const altRow=(r,j)=>{const o=info[j+1],pc=Math.round(r.p*100);return `<div class="alt" style="--tc:${o.col}"><div class="am"><div class="an"><span class="ak">${j+2}</span>${o.name}${pc>=1?` <small>${pc}%</small>`:''}</div><div class="ab">${o.badges.join('')}${o.key.map(x=>`<span>${x}</span>`).join('')}</div></div><div class="aa">${useBtn(r,'','これ')}<button class="why" data-act="why" data-i="${j+1}" aria-label="${esc(r.kind==='move'?mvn(r.id):nm(r.mon.species))}はなぜ?">?</button></div></div>`;};
  const rest=res.slice(1),SHOW=3;
  const alts=rest.length?`<div class="lbl">ほかの候補</div>${rest.slice(0,SHOW).map((r,j)=>altRow(r,j)).join('')}${rest.length>SHOW?`<details class="morealts" data-keep="morealts" ${kopen('morealts')}><summary>さらにほかの候補(${rest.length-SHOW})</summary>${rest.slice(SHOW).map((r,j)=>altRow(r,j+SHOW)).join('')}</details>`:''}`:'';
  // 「AIに聞く」用に、今の判断の中身を残しておく
  res.forEach(r=>{r.name=r.kind==='move'?mvn(r.id):(forced?'':'交代 → ')+nm(r.mon.species);r.key=Explainer.kata(r.kind==='move'?mvn(r.id):nm(r.mon.species));});
  const myT=S.team[me.slot],mxHP=maxHPOf(myT,me.species),bm=B.me.mons.find(m=>m!==me&&m.hp>0&&S.team[m.slot].mega);
  const pw=forced?[]:prioWarnOf();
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
  if(B.abAsk&&B.op.mons[B.abAsk.i]===op&&!op.ability)banners.push(`<div class="banner">相手の${esc(nm(op.species))}が出たとき、特性の名前が出た?<div class="chips" style="margin-top:6px">${B.abAsk.abs.map(a=>`<button class="chip" data-act="abask" data-v="${a}">${esc(abName(a))}</button>`).join('')}<button class="chip" data-act="abask" data-v="">出ていない</button></div></div>`);
  if(draftOk()&&!S.turnDraft.saved&&!S.turnDraft.dismissed&&formKind!=='turn')banners.push(`<div class="banner">ターン${S.turnDraft.turn-1}の結果が入れかけです<div class="chips" style="margin-top:6px"><button class="chip" data-act="reform">続きから入れる</button><button class="chip" data-act="draftdel">入れないでおく</button></div></div>`);
  if(inf&&inf.combos&&!inf.combos.length)banners.push('<div class="banner">記録に合う相手の型が見つかりません。「相手」の「型の推定」から、入れまちがいの記録を消してください(それまでは型が分からない前提で計算します)。</div>');
  // はじめての対戦: 使い方を1回だけ出す
  if(!S.guideBattle&&!B.sample)banners.push(`<div class="info"><b>使い方:</b> いちばん上の「次の行動」がおすすめです。ゲームで行動したら「これにした」を押し、ターンの結果(相手の行動と、ターンの終わりのHP)を入れてください。入れるほど相手の型が絞れて、計算が正確になります。<div class="chips" style="margin-top:6px"><button class="chip" data-act="guidebattle">わかった</button></div></div>`);
  // おみとおし: 出たときに相手の持ち物が見える(画面に出た持ち物を入れると、計算と型の推定に使う)
  if(knownAbility('me',me)==='frisk'&&!op.item&&!op.itemGone&&me.turns_in<=1)banners.push(`<div class="banner">おみとおしで相手の持ち物が見えたら、「相手」の「状態・持ち物・特性を直す」で入れてください<div class="chips" style="margin-top:6px"><button class="chip" data-act="panel" data-k="op" data-scroll="1">相手の欄を開く</button></div></div>`);
  if(pw.length)banners.push(`<div class="banner">相手の先制技に注意: ${pw.map(x=>`${esc(mvn(x.move))} ${x.lo}〜${x.hi}`).join('、')}(残りHP ${Math.round(me.hp*mxHP)})</div>`);
  $('recs').innerHTML=`<div class="rhead"><div class="rtl"><span class="tn">ターン ${B.turn}</span><span class="tmr" data-since="${B.turnAt||''}" aria-label="このターンの経過時間"></span><h2>${pivot?(B.pivot.forced?'入れ替わって出てきたポケモン':'交代先'):forced?'次に出すポケモン':'おすすめ'}</h2></div><div class="row"><button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button><button class="btn sm" data-act="endgame">終える</button></div></div>${B.sample?'<p class="info">見本の場面です。選出から対戦を始めると消えます。</p>':''}${pivot?`<p class="banner">${esc(B.pivot.ee?`${B.pivot.ee}で引っ込みました。出てきたポケモンを選んでください。`:B.pivot.forced?'相手の技で入れ替えられました。出てきたポケモンを選んでください。':mvn(B.pivot.move||'')+'のあとに交代するポケモンを選んでください。')}</p>`:''}${lim.why.length?`<p class="info"><b>${esc(lim.why.join(' ・ '))}</b></p>`:''}${banners.join('')}${hero}<div class="alts">${alts}</div>
   <details class="about"><summary>このおすすめの見方</summary><p class="note">「これにした」を押すと、そのターンの結果を入れる画面が出ます(入れると相手の型を絞り込みます)。メガシンカできるポケモンは、技を選んだターンにメガシンカする前提で、メガシンカ後のタイプ・特性・素早さで計算します。技のダメージ範囲は${inf&&inf.combos.length?'記録から絞り込んだ相手の型':'相手が「無振り〜特化」のどれでも、よく使われる持ち物も含めて'}計算しています。「確定2発」などは、今の相手の残りHPを何回で削りきれるかです。交代先の「出たときに受ける」は、相手の見えた技(足りない分は上位勢がよく使う技)で一番大きいもので、設置技のダメージも含みます。おすすめ度は、上位勢(レート${D.meta&&D.meta.minRating||1250}以上)のリプレイから学んだモデルが、正確なダメージ計算・行動順・交代先の被ダメージと、判明した相手の技・持ち物・特性・型をすべて使って出した点数に、1ターン先の試算(「くわしい数字」の「形勢」)を足したものです。検証では${Math.round(D.valTop1*100)}%の場面で上位勢と同じ行動を選びました。上の「予想」は、同じモデルを相手の立場で動かした、相手の行動の見込みです。</p></details>`;
  setupUsebar();tickTimer();
}
// 次に出てくる相手が1匹しかありえないときは、選ぶ手間を省いて入れる(「1つ戻す」で取り消せる)
function autoOnlyOpp(){const B=S.battle;if(!B||B.over||B.sample||REDO.length)return;const op=B.op.active==null?null:B.op.mons[B.op.active];
  if(!(B.op.active==null&&B.opExit)&&!(op&&op.hp<=0))return;
  const ch=document.querySelectorAll('#recs [data-act="act"][data-s="op"]');if(ch.length!==1)return;
  setTimeout(()=>{const b=document.querySelector('#recs [data-act="act"][data-s="op"]');if(!b)return;const n=b.textContent.trim().split(/\s/)[0];b.click();toast(`相手が出せるのは ${esc(n)} だけなので、入れました`,3000);},30);}
// おすすめのカードが画面の外に出たら、下に「これにした」を出す(片手で押せるように)
let USE_IO=null;
function setupUsebar(){
  const ha=document.querySelector('#recs .hero .ha'),bar=$('usebar');if(!ha||!bar||!('IntersectionObserver' in window))return;
  if(USE_IO)USE_IO.disconnect();
  // 上は場の2匹(固定)、下はタブの分だけ狭くして見る。広い画面・横向きでは、おすすめが固定されているので出さない
  const top=($('mbar')&&getComputedStyle($('mbar')).position==='sticky')?$('mbar').offsetHeight:0;
  USE_IO=new IntersectionObserver(es=>{const e=es[es.length-1],b=$('usebar');if(!b)return;
    b.hidden=e.isIntersecting||innerWidth>=860||matchMedia('(orientation:landscape) and (max-height:540px)').matches||formKind!=null;},{threshold:0,rootMargin:`-${top}px 0px -80px 0px`});
  USE_IO.observe(ha);
}
// このターンの経過時間(ターンの結果を記録したとき・対戦を始めたときから)
let TMR=0;
function tickTimer(){
  const upd=()=>{for(const el of document.querySelectorAll('.tmr[data-since]')){const t0=+el.dataset.since;if(!t0){el.textContent='';continue;}
    const sec=Math.max(0,Math.floor((Date.now()-t0)/1000));if(sec>=3600){el.textContent='';continue;}el.textContent=`${Math.floor(sec/60)}:${String(sec%60).padStart(2,'0')}`;if(!el.classList.contains('all'))el.classList.toggle('long',sec>=60);}};
  // 数えるものがない(対戦の画面でない)ときは止める(電池のため)。画面を描き直すと、また動く
  upd();if(!TMR)TMR=setInterval(()=>{if(document.hidden)return;if(!document.querySelector('.tmr[data-since]:not([data-since=""])')){clearInterval(TMR);TMR=0;return;}upd();},1000);
}
function stepper(side,k,v){return `<div class="stp"><span>${BO[k]}</span><button data-act="boost" data-s="${side}" data-k="${k}" data-d="-1" aria-label="${BO[k]}を下げる">−</button><b>${v>0?'+'+v:v}</b><button data-act="boost" data-s="${side}" data-k="${k}" data-d="1" aria-label="${BO[k]}を上げる">＋</button></div>`;}
