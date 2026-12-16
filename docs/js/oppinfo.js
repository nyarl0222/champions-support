// 相手の情報の表示: 型の推定・型の見込み・よくある型・相手の技で受けるダメージ(「AIに聞く」用のまとめも)
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// 会話用: 素早さの比較
// すばやさが下がる性格(のんき・ゆうかん など)で使われることがあるか(使用率の統計で3%以上。統計がなければ、もともと遅いポケモン)
function minusSpe(id){
  const b=(sp(id)||{}).base||id,L=((D.sets||{})[b]||[]).flatMap(k=>k.spreads||[]);if(!L.length)return((sp(b)||{}).bs||{}).spe<=60;
  let n=0,m=0;for(const [nat,,c] of L){n+=c;if((D.natures[nat]||{}).minus==='spe'&&D.natures[nat].plus!=='spe')m+=c;}return m/Math.max(1,n)>=0.03;
}
function speedInfo(mySpec,op,inf,fld){
  try{
    const B=S.battle,me=K.speed(mySpec,fld,B.me.conds),L=oppFormLite(op),Ls=sp(L.species);
    const sm=inf&&inf.combos.length?K.summarize(inf).stats.spe:null;
    const mk=(spv,nat,item)=>K.speed({species:L.species,nature:nat,sp:{spe:spv},item:item||null,ability:L.abilityNow||(Ls.mega?Ls.ab[0]:op.ability),boosts:op.boosts,status:op.status||'',unburden:L.unburden,slowStart:L.slowStart},fld,B.op.conds);
    // へんしんした相手(メタモン): うつした姿・型の素早さ(こだわりスカーフなら1.5倍)
    if(L.transformInto&&L.tfSet){const tm=it=>K.speed({species:L.transformInto,nature:L.tfSet.nature,sp:{spe:(L.tfSet.sp||{}).spe||0},item:it||null,ability:L.abilityNow,boosts:op.boosts,status:op.status||''},fld,B.op.conds),it=L.itemGone?null:L.item,v=tm(it),sc=!L.item&&!L.itemGone?tm('choicescarf'):null;
      return{me,lo:v,hi:sc||v,scarf:sc,known:!!L.item,trickroom:!!B.trickroom,meNote:'',note:'へんしんした相手は、うつした姿の素早さです。'};}
    const eff=sm?[...sm.eff]:minusSpe(op.species)?['-','0','+']:['0','+'];
    const lo=mk(sm?sm.min:0,eff.includes('-')?'brave':'serious',L.itemGone?null:L.item),hi=mk(sm?sm.max:32,eff.includes('+')?'timid':'serious',L.itemGone?null:L.item);
    const scarf=!L.item&&!Ls.mega?mk(sm?sm.max:32,eff.includes('+')?'timid':'serious','choicescarf'):null;
    // いちばん速い場合: こだわりスカーフ(持っていないと分かっていない・使用率3%以上)、まだ分からない すいすい・ようりょくそ など
    let max=hi;const maybe=scarf!=null&&!op.itemGone&&!op.notChoice&&!(op.notItems||[]).includes('choicescarf')&&shareOf(op,'choicescarf')>=0.03;if(maybe)max=Math.max(max,scarf);
    const WX={swiftswim:'raindance',chlorophyll:'sunnyday',sandrush:'sandstorm',slushrush:'snowscape',surgesurfer:'electricterrain'};
    if(!Ls.mega&&!L.abilityNow&&!op.ability&&!(op.abNot||[]).length&&Ls.ab.some(a=>WX[a]&&(WX[a]===fld.weather||WX[a]===fld.terrain)))max=Math.max(max,hi*2);
    const notes=[];if(sp(mySpec.species).mega&&!myActive().mega)notes.push('メガシンカ後');if(mySpec.item==='choicescarf')notes.push('こだわりスカーフ込み');if(B.me.conds.tailwind)notes.push('おいかぜ込み');if((mySpec.boosts||{}).spe)notes.push('能力変化込み');
    return{me,lo,hi,scarf,max,known:!!sm,trickroom:!!B.trickroom,meNote:notes.join('・'),note:'特性(すいすい等)は、分かっているときだけ反映しています。'};
  }catch(e){return null;}
}
// 場の2匹のうち、どちらが速いか(トリックルームなら逆)。相手は、記録や型の見込みの素早さ。同じ・分からないなら null
function fasterSide(){
  try{const B=S.battle,me=myActive(),op=oppActive();if(!me||!op)return null;const f=fieldNow(),L=oppSpecLite(op),set=oppRepSet(op,inferOf(op))||CF.stdSet(op.species),tf=L.transformInto&&L.tfSet;
    const a=K.speed(slotSpec(S.team[me.slot],me),f,B.me.conds),b=K.speed({species:tf?L.transformInto:op.species,nature:tf?L.tfSet.nature:set.nature,sp:(tf?L.tfSet.sp:set.sp)||{},item:L.itemGone?null:L.item||set.item||null,ability:knownAbility('op',op),boosts:op.boosts,status:op.status||'',unburden:L.unburden,slowStart:L.slowStart},f,B.op.conds);
    if(a===b)return null;return (a>b)!==!!B.trickroom?'me':'op';}catch(e){return null;}
}
// 相手が使いそうな攻撃技: 見えた技 + まだ見えていない技(型の見込みで30%以上。全部で4つまで)。[{id, seen, share}]
function oppAttackMoves(op){
  const bl=new Set(oppBlocked(op)),dm=id=>D.moves[id]&&D.moves[id].cat!=='Status'&&!bl.has(id);
  if(op.recharge)return[];
  const lock=(lockedOf('op',op)||{}).move||null;
  if(lock)return dm(lock)?[{id:lock,seen:true,share:1}]:[];
  const out=op.moves.filter(dm).map(id=>({id,seen:true,share:1}));
  if(op.moves.length<4){let odds=null;try{odds=CF.moveOdds(Object.assign(oppEvidence(op),{canMega:!op.mega&&!megaUsed('op')}));}catch(e){}
    if(odds)Object.keys(odds).filter(k=>!op.moves.includes(k)&&dm(k)&&odds[k]>=0.3).sort((a,b)=>odds[b]-odds[a]).slice(0,Math.max(0,4-op.moves.length)).forEach(k=>out.push({id:k,seen:false,share:odds[k]}));}
  return out;
}
// 相手 → 自分の、何発で倒されるかの見立て(相手は型の見込みのいちばん多い型、自分は正確な型)
function threatKo(id){
  try{const sc=cachedByBattle('koscn',()=>{const scn=scenarioNow({moves:[]},true,[]);return{O:CF.spec(CF.form(scn.op.active)),Me:CF.spec(CF.form(scn.me.active)),f:scn.field};});
    const op=oppActive(),ord=opOrder();return koInfo(Object.assign({},sc.O,{spec:ordSpec(sc.O.spec,ord)}),sc.Me,id,sc.f,false,null,bpFor('op',op,id,ord));}
  catch(e){console.warn('threatKo',e);return null;}
}
// 会話用: 相手の技で受けるダメージ
function threatsData(){
  const me=myActive(),op=oppActive();if(!op||me.hp<=0)return [];
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),inf=inferOf(op),fld=fieldNow(),L=oppFormLite(op);
  if(op.recharge)return[];
  return oppAttackMoves(op).map(({id,seen,share})=>{const rg=K.rangeFromOpp(L,spec,id,fld,inf,bpFor('op',op,id,opOrder()));if(!rg)return null;const ko=threatKo(id);
    return{id,name:mvn(id)+(seen?'':'(まだ見ていない)'),seen,share,lo:rg[0],hi:rg[1],loP:Math.floor(rg[0]/mx*100),hiP:Math.ceil(rg[1]/mx*100),ko,label:ko&&ko.label||''};}).filter(Boolean);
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
    else if(o.kind==='hp')t=`相手の${esc(mvn(o.move))}の${o.amt[0]>0?'回復':'反動'}: 相手のHP ${o.pct>0?'+':''}${o.pct}%(最大HPが分かる)`;
    else t=o.first==='op'?'相手が先に動いた':'自分が先に動いた';
    if(o.crit)t+='(急所)';if(o.opItem&&o.opItem!=='_none')t+=`(${esc(itn(o.opItem))})`;if(o.endured)t+='(耐えた)';
    if(o.dHP)t+=`(回復・反動の量から ${o.dHP[0]}${o.dHP[1]>=9999?'以上':o.dHP[1]!==o.dHP[0]?'〜'+o.dHP[1]:''} ダメージ)`;
    if(inf0&&(inf0.dropped===i||inf0.dropped2===i))t=`<s>${t}</s> <b class="warn" style="font-size:12px">ほかの記録と合わないので使っていません(入れまちがい・急所の入れ忘れかも)</b>`;
    return `<div class="obs"><span>${t}</span><button class="btn sm" data-act="delobs" data-i="${i}" aria-label="この記録を消す">消す</button></div>`;}).join('');
  const wnote=inf0&&inf0.widened?'<p class="info">記録がどの型ともぴったり合わないので、記録のずれを少し広げて、いちばん近い型で計算しています。入れまちがいの記録があれば消してください。</p>':'';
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
  return `<h4>ダメージから分かった能力${m.obs&&m.obs.length?`(記録 ${m.obs.length}件)`:''}</h4>${wnote}${body}
   <div class="chips" style="margin:6px 0"><button class="chip" data-act="rec" data-k="def">自分の攻撃を記録</button><button class="chip" data-act="rec" data-k="off">相手の攻撃を記録</button><button class="chip" data-act="rec" data-k="spe">行動順を記録</button></div>${obs}`;
}
// 相手の型の見込み: 型(メガ・物理・特殊…)ごとに、どれくらいありそうか、持ち物・技・振り方(全プレイヤーの使用率の統計か、対戦の記録から)
const SET_KIND={phys:'物理型',spec:'特殊型',mixed:'両刀型(物理と特殊)',support:'補助技中心'};
const setLabel=k=>k.mega?`${nm(k.mega)}`:(SET_KIND[k.key]||k.key);
function setBox(m){
  const post=oppSetGuess(m);if(!post)return usageBox(m);
  const seen=new Set(m.moves),tot=post.reduce((a,x)=>a+x.set.n,0);
  const top=post.filter((x,i)=>i===0||x.p>=0.05).slice(0,3);
  const card=(x,i)=>{const k=x.set;
    // 使い方から持っていないと分かった持ち物(違う技を続けて使った → こだわりではない、など)は消し線
    const gone=it=>(m.notChoice&&CHOICE.has(it))||(m.notAV&&it==='assaultvest')||(m.notItems||[]).includes(it);
    const items=k.nItem?k.items.slice(0,3).map(([it,c])=>gone(it)?`<s>${esc(itn(it))} ${pctTxt(c/k.nItem)}</s>`:`${esc(itn(it))} ${pctTxt(c/k.nItem)}`).join(' / '):'まだ見えていない';
    const spr=(k.spreads||[]).slice(0,2).map(([nat,v,c])=>{const N=D.natures[nat];return `${esc(N?N.ja:nat)} ${['H','A','B','C','D','S'].map((l,j)=>v[j]?l+v[j]:'').filter(Boolean).join(' ')} ${pctTxt(c/k.n)}`;}).join(' / ');
    const mv=k.moves.map(([id,c])=>{const f=c/k.n;if(!D.moves[id])return '';if(seen.has(id))return `<span class="chip on">✓ ${esc(mvn(id))}</span>`;
      return f>=0.08?`<button class="chip" data-act="umove" data-id="${esc(id)}">${esc(mvn(id))} <small>${pctTxt(f)}</small></button>`:'';}).join('');
    return `<div class="setc${i===0?' best':''}"><div class="sh"><b>${esc(setLabel(k))}</b><span>${pctTxt(x.p)}</span></div>
      <div class="meter"><i style="width:${(x.p*100).toFixed(0)}%;background:${i===0?'var(--acc)':'var(--sub)'}"></i></div>
      <p class="note" style="margin:6px 0 4px">持ち物${k.src==='stats'||k.src==='ingame'?'':'(見えた分)'}: ${items}</p>${spr?`<p class="note" style="margin:0 0 4px">振り方: ${spr}</p>`:''}<div class="chips">${mv}</div></div>`;};
  // いちばんありそうな型だけ開いて出す。ほかの型は畳む
  const cards=card(top[0],0)+(top.length>1?`<details class="osets" data-keep="osets" ${kopen('osets')}><summary>ほかの型(${top.slice(1).map(x=>`${esc(setLabel(x.set))} ${pctTxt(x.p)}`).join('・')})</summary>${top.slice(1).map((x,j)=>card(x,j+1)).join('')}</details>`:'');
  const why=[];if(m.moves.length)why.push('使ってきた技');if(m.item)why.push('持ち物');
  if(!m.mega&&!megaUsed('op')&&m.moves.length&&!m.item&&post.some(x=>x.set.mega))why.push('メガシンカせずに攻撃したこと');
  const s0=post[0].set.src;
  const src=s0==='ingame'?`${esc(usageSrcTxt())}のバトルデータ(メガシンカの割合は、メガストーンを持たせている割合)`
    :s0==='stats'?`Showdownの全プレイヤーの使用率(${esc(usageSrcTxt0(D.usageSource&&D.usageSource.fallback||D.usageSource))}・${tot}匹分)`
    :`対戦の記録${tot}匹分の「同じポケモンが持っていた持ち物と使った技」の組み合わせ`;
  if(m.notChoice)why.push('こだわりではない');if(m.notAV)why.push('チョッキではない');if((m.notItems||[]).length)why.push((m.notItems||[]).filter(k=>k!=='blacksludge').map(itn).join('・')+'ではない');if((m.obs||[]).some(o=>o.kind==='spe'))why.push('行動順');if(!m.mega&&megaUsed('op'))why.push('相手がほかのポケモンでメガシンカ済み');
  return `<h4>型の見込み</h4>${cards}${setExtras(m,post)}<p class="note">${src}から${why.length?`、${why.join('・')}で絞り込んでいます`:'の割合です'}。✓は使ってきた技、数字はその型で使われていた割合。タップすると「使ってきた技」に入ります。</p>`;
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
    if((ev.notItems||[]).length)add(ev.notItems.filter(k=>k!=='blacksludge').map(itn).join('・')+'ではない',x=>{x.notItems=ev.notItems;});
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
  const me=myActive(),op=oppActive();if(!op||me.hp<=0)return '';
  const t=S.team[me.slot],spec=myFormSpec(me),mx=maxHPOf(t,me.species),cur=Math.round(me.hp*mx),inf=inferOf(op),fld=fieldNow(),L=oppFormLite(op);
  const am=oppAttackMoves(op),seenOf=new Map(am.map(x=>[x.id,x]));
  const lk=lockedOf('op',op),lock=lk&&lk.why==='choice'&&am.length===1&&am[0].id===lk.move;
  const list=am.map(x=>x.id);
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
    // 何発で倒されるか(16通りの乱数・急所・命中・自分の持ち物・ターンの終わりまで入れる)
    const ko=threatKo(id),x=seenOf.get(id)||{seen:true};
    const kl=ko&&ko.label?` <span class="badge${/1発/.test(ko.label)?'':' g'}">${esc(ko.label)}</span>`:'';
    const km=ko&&ko.p.some(v=>v>0.005&&v<0.995)?`<small class="note" style="margin:0;display:block">${koMore(ko)}</small>`:'';
    const un=x.seen?'':` <small class="note" style="margin:0">まだ見ていない・持っている見込み ${pctTxt(x.share)}</small>`;
    return `<div class="thr"><span>${esc(mvn(id))}${un} ${kl||tag}${extra}${km}</span><b><button class="lnk" data-act="dcalc" data-dir="op" data-id="${esc(id)}" aria-label="${esc(mvn(id))}のダメージ計算を開く">${rg[0]}〜${rg[1]}(${Math.floor(rg[0]/mx*100)}〜${Math.ceil(rg[1]/mx*100)}%)</button></b></div>`;}).join('');
  return rows?`<h4>相手の技で受けるダメージ${lock?'(こだわり中)':''}</h4>${rows}<p class="note">数字を押すと、ダメージ計算の画面で条件を変えて確かめられます。</p>`:'';
}
