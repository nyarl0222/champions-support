// 下から出る画面・選ぶシート・記録のフォーム・ターンの結果のフォームの入り口
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 下から出る画面: Androidの「戻る」で閉じられるように、開くたびに履歴を1つ積む ----------
const layers=[];let skipPop=0;
// 開いたら、その中の見出しへ読み上げ・キーボードの位置を移し、閉じたら開く前のボタンへ戻す
const LAYER_FROM={};
function openLayer(id){const el=$(id);if(el.classList.contains('on'))return;LAYER_FROM[id]=document.activeElement;el.classList.add('on');layers.push(id);try{history.pushState({layer:id},'',location.href);}catch(e){}
  setTimeout(()=>{const h=el.querySelector('h3');if(h&&el.classList.contains('on')&&!el.contains(document.activeElement)){h.setAttribute('tabindex','-1');try{h.focus({preventScroll:true});}catch(e){}}},80);}
function closeLayer(id,fromPop){const el=$(id);if(!el.classList.contains('on'))return;el.classList.remove('on');{const f=LAYER_FROM[id];LAYER_FROM[id]=null;if(f&&f.isConnected&&f.focus)try{f.focus({preventScroll:true});}catch(e){}}const i=layers.lastIndexOf(id);if(i>=0)layers.splice(i,1);
  if(!fromPop){skipPop++;try{history.back();}catch(e){skipPop--;}}
  if(id==='chat'||id==='form')setTimeout(applyPendingUpdate,300);}
window.addEventListener('popstate',()=>{if(skipPop>0){skipPop--;return;}const id=layers[layers.length-1];if(id){closeLayer(id,true);if(id==='sheet')pickCb=null;if(id==='form'){if(formKind==='turn'){finishMyMove();save();rerender();}formKind=null;formCtx=null;}}});
const anyLayer=()=>layers.length>0;
const buzz=()=>{try{if(PREF.buzz&&navigator.vibrate)navigator.vibrate(8);}catch(e){}};
// ---------- 選ぶ画面(下から出るシート) ----------
let pickCb=null,pickItems=[];
function openSheet(title,items,cb){pickItems=items;pickCb=cb;$('shT').textContent=title;$('shQ').value='';drawSheet();openLayer('sheet');setTimeout(()=>$('shQ').focus(),50);}
function drawSheet(){const q=kata($('shQ').value.trim());
  const hits=(q?pickItems.filter(it=>it.key.includes(q)):pickItems).slice(0,100);
  $('shL').innerHTML=hits.map(it=>`<button data-pick="${esc(it.id)}"><span>${esc(it.label)}</span><span>${it.right||''}</span></button>`).join('')||'<p class="note">見つかりません</p>';}
function closeSheet(){closeLayer('sheet');pickCb=null;}
// 相手のポケモンを選ぶ: 使用率の高い順。選んだら、空いている次の枠をそのまま続けて選べる
// 相手のポケモンの候補: あなたが最近の対戦(戦績の直近30戦)で当たったポケモンを先に、そのあと使用率の順
const recentOpp=()=>{const c={};(S.records||[]).slice(-30).forEach((r,i,L)=>{for(const x of r.op6||[]){const b=(sp(x)||{}).base||x;c[b]=(c[b]||0)+1+i/L.length;}});return c;};
const oppItems=()=>{const rc=recentOpp();return Object.keys(D.species).filter(k=>!D.species[k].mega&&!D.species[k].battleOnly).map(k=>{const u=usageOf(k),r=rc[k]||0;
  return{id:k,label:nm(k),right:(r?`<small class="note" style="margin:0">最近当たった</small> `:u&&u.n&&formShare(k)>=0.1?`<small class="note" style="margin:0">よく見る</small> `:'')+types(k),key:kata(nm(k))+' '+k,w:(u?u.n*formShare(k):0)+(r?1e9*r:0),num:sp(k).num};}).sort((a,b)=>b.w-a.w||a.num-b.num);};
function openOppSlot(i){
  openSheet(`相手の${i+1}匹目(最近当たった・よく見る順)`,oppItems(),k=>{
    if(S.sampleOpp){S.opp6=Array(6).fill(null);S.sampleOpp=false;}
    if(!S.opp6.some(Boolean))S.pickAt=Date.now();S.opp6[i]=k;S.pick=null;rerender();
    const nx=S.opp6.findIndex((x,j)=>!x&&j>i),nx2=nx>=0?nx:S.opp6.findIndex(x=>!x);
    if(nx2>=0)setTimeout(()=>openOppSlot(nx2),320);
  });
}
// 名前をまとめて入れる(「ガブリアス カイリュー …」「ガブ、カイリュ」など。名前の前半だけでもよい)
// 読み取れなかった名前に近いポケモン(打ちまちがい用。カタカナで2文字までの違い)
// 名前の候補探しに使う読みの一覧(データが変わるまで使い回す)
let NEAR_IX=null;
function nearName(tok){const a=Explainer.kata(tok);if(a.length<2)return null;let best=null,bd=99;
  const dist=(x,y)=>{const m=x.length,n=y.length;if(Math.abs(m-n)>2)return 99;let p=[...Array(n+1).keys()];for(let i=1;i<=m;i++){const c=[i];for(let j=1;j<=n;j++)c[j]=Math.min(p[j]+1,c[j-1]+1,p[j-1]+(x[i-1]===y[j-1]?0:1));p=c;}return p[n];};
  if(!NEAR_IX||NEAR_IX.d!==D)NEAR_IX={d:D,rows:Object.entries(D.species).filter(([k,s])=>!s.mega&&!s.battleOnly).map(([k,s])=>[k,Explainer.kata(s.ja)])};
  for(const [k,y] of NEAR_IX.rows){const d=dist(a,y);if(d<bd){bd=d;best=k;}}
  return bd<=Math.min(2,Math.ceil(a.length/3))?best:null;}
const formText=f=>f&&f.length?`${f.map(x=>esc(nm(x))).join('、')} として入れました(よく使われる姿。違うときは、そのポケモンを押すと選び直せます)`:'';
const badText=bad=>bad.map(x=>{const n=nearName(x);return n?`${x}(もしかして ${nm(n)}?)`:x;}).join('、');
function bulkParse(txt){
  const toks=String(txt||'').split(/[\s,、，・\/／\n]+/).map(x=>x.trim()).filter(Boolean),out=[],bad=[],forms=[];
  for(const tk of toks){let id=X.entities(tk).species[0]||X.speciesPrefix(Explainer.kata(tk));
    if(id&&sp(id)&&sp(id).mega)id=sp(id).base;
    // 「キュウコン」「ダイケンキ」など、姿ちがいがあるポケモンは、いちばん使われている姿にする(姿の名前まで入れてあれば、その姿)
    if(id){const f=bestForm(id);if(f!==id&&!/アローラ|ガラル|ヒスイ|パルデア|カントー|ジョウト|ホウエン|シンオウ|イッシュ/.test(tk)){forms.push(f);id=f;}}
    if(id&&!out.includes(id))out.push(id);else if(!id)bad.push(tk);}
  return{list:out.slice(0,6),bad,forms};
}
function openBulk(){formKind='bulk';$('fmT').textContent='相手の6匹をまとめて入れる';
  $('fmB').innerHTML=`<div class="frm"><p class="note">名前を空白か「、」で区切って入れます。名前の前半だけ(ガブ、カイリュ など)でも、ひとつに決まれば読み取ります。</p><textarea id="bulkT" rows="4" style="width:100%;font-size:16px;line-height:1.5;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px" placeholder="例: ガブリアス カイリュー サーフゴー ヒードラン アシレーヌ グソクムシャ"></textarea><div id="bulkP" class="chips"></div><p class="warn" id="fErr" role="alert"></p><button class="btn pri" data-act="bulkgo">この6匹にする</button></div>`;
  // 最近の対戦で当たった6匹(同じ組は1つに)。押すと、そのまま入れる
  const seen=new Set(),recent=[];for(const r of (S.records||[]).slice().reverse()){const o=(r.op6||[]).filter(x=>sp(x));if(o.length<6)continue;const k=o.slice().sort().join();if(seen.has(k))continue;seen.add(k);recent.push(o);if(recent.length>=5)break;}
  RECENT6=recent;
  if(recent.length)$('fmB').querySelector('.frm').insertAdjacentHTML('beforeend',`<h4 style="margin:6px 0 0">最近当たった6匹</h4>${recent.map((o,j)=>`<button class="pickbtn" data-act="opp6set" data-i="${j}" style="width:100%">${esc(o.map(nm).join('・'))}</button>`).join('')}`);
  openLayer('form');setTimeout(()=>$('bulkT').focus(),80);}
let RECENT6=[];
function bulkPreview(){const r=bulkParse($('bulkT').value);$('bulkP').innerHTML=r.list.map(x=>`<span class="chip">${esc(nm(x))}</span>`).join('')+(r.bad.length?`<span class="note" style="margin:0">わからない: ${esc(r.bad.join(' '))}</span>`:'');}
function saveBulk(){const r=bulkParse($('bulkT').value);if(!r.list.length){$('fErr').textContent='ポケモンの名前を読み取れませんでした'+(r.bad.length?`: ${badText(r.bad)}`:'');return;}
  if(r.bad.length)setTimeout(()=>toast(`読み取れなかった名前: ${esc(badText(r.bad))}`,4500),300);
  if(!r.bad.length&&r.forms.length)setTimeout(()=>toast(formText(r.forms),5000),300);
  S.opp6=r.list.concat(Array(6-r.list.length).fill(null));S.sampleOpp=false;S.pick=null;S.pickAt=Date.now();closeForm();rerender();buzz();if(typeof scrollToPick==='function')scrollToPick();}
const speciesItems=()=>Object.keys(D.species).filter(k=>!D.species[k].mega&&!D.species[k].battleOnly).sort((a,b)=>D.species[a].num-D.species[b].num).map(k=>({id:k,label:nm(k),right:types(k),key:kata(nm(k))+' '+k}));
const moveItems=(pool,species)=>{const u=species?usageOf(species):null,sh={};if(u)u.moves.forEach(([k,v])=>{sh[k]=v/u.n;});
  return pool.map(k=>({id:k,label:mvn(k),right:(sh[k]?`<small class="note" style="margin:0">使用率 ${pctTxt(sh[k])}</small> `:'')+tchip(D.moves[k].type),key:kata(mvn(k))+' '+k,w:sh[k]||0})).sort((a,b)=>b.w-a.w||a.label.localeCompare(b.label,'ja'));};
const itemItems=()=>[{id:'_none',label:'なし・分からない',key:'なし'}].concat(Object.keys(D.items).map(k=>({id:k,label:itn(k),key:kata(itn(k))+' '+k})).sort((a,b)=>a.label.localeCompare(b.label,'ja')));

// ---------- 記録のフォーム ----------
let formKind=null,formCtx=null;
const num=id=>{const v=$(id)&&$(id).value;return v===''||v==null?NaN:+v;};
function opItemSelect(id,mid){
  const m=D.moves[mid]||{},berry=RESIST[m.type];
  return `<label class="f">相手の持ち物が発動した<select id="${id}"><option value="">なし・わからない</option><option value="focussash">きあいのタスキで耐えた</option><option value="airballoon">ふうせん(効かなかった・割れた)</option><option value="redcard">レッドカード(自分が入れ替えられた)</option><option value="weaknesspolicy">じゃくてんほけん(相手のこうげき・とくこう+2)</option><option value="rockyhelmet">ゴツゴツメット(自分が削れた)</option>${berry&&D.items[berry]?`<option value="${berry}">${esc(itn(berry))}でダメージが減った</option>`:''}</select></label>`;
}
function oppMoveOptions(op){
  const u=usageOf(op.species),dmg=x=>D.moves[x]&&D.moves[x].cat!=='Status';
  const seen=op.moves.filter(dmg),more=(u?u.moves.map(([k])=>k):[]).filter(x=>dmg(x)&&!seen.includes(x));
  return `${seen.length?`<optgroup label="使ってきた技">${seen.map(x=>`<option value="${x}">${esc(mvn(x))}</option>`).join('')}</optgroup>`:''}${more.length?`<optgroup label="よく使われる技">${more.map(x=>`<option value="${x}">${esc(mvn(x))}</option>`).join('')}</optgroup>`:''}<option value="__other">ほかの技を選ぶ…</option>`;
}
// 相手がそのターンにメガシンカしたか(まだメガシンカしておらず、メガシンカできる種族のときだけ)
function oppMegaSel(id,op,label){
  if(!op||op.mega||megaUsed('op')||!megasOf(op.base).length)return '';
  const pl=oppPlan(op);
  return `<label class="f" id="${id}W">${label}<select id="${id}"><option value="">メガシンカしていない</option>${megasOf(op.base).map(k=>`<option value="${k}" ${pl===k?'selected':''}>${esc(nm(k))}にメガシンカした</option>`).join('')}</select></label>${pl?'<p class="note" style="margin:-4px 0 0">上位勢の多くがメガシンカさせるので、最初から「メガシンカした」にしています。違っていたら直してください。</p>':''}`;
}
function openForm(kind){
  const me=myActive(),op=oppActive();if(!op||!me)return;
  formKind=kind;const t=S.team[me.slot],mx=maxHPOf(t,me.species);
  let h='';
  if(kind==='def'){
    const mv=t.moves.filter(x=>x&&D.moves[x]&&D.moves[x].cat!=='Status');
    h=`<p class="note">${esc(nm(me.species))}の攻撃で、${esc(nm(op.species))}のHPがどれだけ減ったかを入れます。天気・壁・能力変化は今の画面の状態で計算します。</p>
     <label class="f">技<select id="fMove">${mv.map(x=>`<option value="${x}">${esc(mvn(x))}</option>`).join('')}</select></label>
     <div class="two"><label class="f">相手のHP(前) %<input type="number" inputmode="numeric" id="fB" min="1" max="100" value="${Math.round(op.hp*100)}"></label><label class="f">相手のHP(後) %<input type="number" inputmode="numeric" id="fA" min="0" max="100" value=""></label></div>
     ${opItemSelect('fItem',mv[0])}${oppMegaSel('fMega',op,'このときの相手')}`;
  }else if(kind==='off'){
    h=`<p class="note">${esc(nm(op.species))}の攻撃で、${esc(nm(me.species))}のHPがいくつ減ったかを入れます(きのみ・たべのこしで回復する前の数字)。</p>
     <label class="f">相手の技<select id="fMove">${oppMoveOptions(op)}</select></label>
     <div class="two"><label class="f">自分のHP(前)<input type="number" inputmode="numeric" id="fB" min="1" max="${mx}" value="${Math.round(me.hp*mx)}"></label><label class="f">自分のHP(後)<input type="number" inputmode="numeric" id="fA" min="0" max="${mx}" value=""></label></div>${oppMegaSel('fMega',op,'このときの相手')}`;
  }else{
    h=`<p class="note">おたがいに同じ優先度の技(でんこうせっかなどではない技)を使ったターンに、どちらが先に動いたかを入れます。</p>
     <div class="two"><button class="btn" data-act="fspe" data-k="me">自分が先</button><button class="btn" data-act="fspe" data-k="op">相手が先</button></div>`;
  }
  if(kind!=='spe')h+=`<label class="ck"><input type="checkbox" id="fC">急所に当たった</label><p class="warn" id="fErr" role="alert"></p><button class="btn pri" data-act="fsave">記録する</button>`;
  $('fmT').textContent=kind==='def'?'自分の攻撃を記録':kind==='off'?'相手の攻撃を記録':'行動順を記録';
  $('fmB').innerHTML=`<div class="frm">${h}</div>`;openLayer('form');
}
function closeForm(){const wasTurn=formKind==='turn';if(wasTurn){saveTurnDraft(true);finishMyMove();}closeLayer('form');formKind=null;formCtx=null;
  if(wasTurn){rerender();if(draftOk())toast('ターンの結果を入れずに閉じました <button data-act="reform">入れ直す</button>',4000);}}
function snapshot(kind,extra){
  const me=myActive(),op=oppActive();
  const o=Object.assign({kind,tol:PREF.hpTol==='exact'?1:3,tolHP:PREF.hpTol==='exact'?1:2,me:slotSpec(S.team[me.slot],me),opSpecies:op.species,opBoosts:Object.assign({},op.boosts),opStatus:op.status||'',opHP:Math.round(op.hp*1000)/1000,field:fieldNow()},extra);
  // 記録したときに変わっていたタイプ・特性と、倒れた味方の数(そうだいしょう)
  if(op.proteanUsed)o.opProteanUsed=true;if((op.vol||[]).includes('flashfire'))o.opFlashFire=true;if(op.disguiseBroken)o.opBusted=true;if(op.itemGone&&!op.ubOff)o.opUnburden=true; // 場にいるあいだに持ち物がなくなった(特性が かるわざ なら素早さ2倍)
  if(op.typesNow)o.opTypes=op.typesNow.slice();if(op.abilityNow)o.opAbility=op.abilityNow;const f=fainted('op');if(f)o.opFainted=f;
  if(op.itemGone&&!o.opItem)o.opItem='_none';
  return o;
}
// 相手の持ち物が発動した記録の扱い
function applyOpItem(o,op,it,mid){
  if(!it)return;
  o.opItem=it;op.item=it;
  if(it==='focussash')o.endured=true;
  const ground=D.moves[mid]&&D.moves[mid].type==='Ground';
  // じゃくてんほけんは、受けたときの効果(rules.js の onHit)で能力を上げてから使い切る
  if(isConsumable(it)&&!(it==='airballoon'&&ground)&&it!=='weaknesspolicy')op.itemGone=true;
}
function addDefObs(op,mid,b,a,crit,it){
  const o=snapshot('def',{move:mid,crit,before:b,after:a});
  applyOpItem(o,op,it,mid);op.obs.push(o);op.hp=a/100;
}
function addOffObs(op,me,mid,b,a,crit){
  const t=S.team[me.slot],mx=maxHPOf(t,me.species);
  const o=snapshot('off',{move:mid,crit,before:b,after:a});o.me.curHP=b;
  if(a===1&&b===mx&&(t.item==='focussash'||o.me.ability==='sturdy'))o.endured=true;
  op.obs.push(o);if(!op.moves.includes(mid))op.moves.push(mid);op.last_move=mid;me.hp=a/mx;
}
function saveForm(){
  const me=myActive(),op=oppActive(),t=S.team[me.slot],mx=maxHPOf(t,me.species);
  const mv=$('fMove').value,b=num('fB'),a=num('fA'),crit=$('fC').checked;
  const err=m=>{$('fErr').textContent=m;};
  if(!mv||mv==='__other')return err('技を選んでください');
  if(!(a>=0)||!(b>0)||a>b)return err('HPの前と後を入れてください(後は前以下)');
  pushHist();
  if($('fMega')&&$('fMega').value)applyOppMega(op,$('fMega').value);
  if(formKind==='def'){if(b>100)return err('相手のHPは%で入れてください');addDefObs(op,mv,b,a,crit,$('fItem').value);}
  else{if(b>mx)return err('自分の最大HPは'+mx+'です');addOffObs(op,me,mv,b,a,crit);}
  S.battle.sample=false;closeForm();rerender();
}
// ---------- 1ターンの結果をまとめて入れる(タップ中心) ----------
// 相手の行動・メガシンカ・先に動いた側はボタンで選び、HPはスライダーで動かす。HPが変わらなければ記録しない。
function turnFirstAuto(c){
  // 技の優先度か素早さで、どちらが先かが決まっているなら、その答えを先に選んでおく
  const op=oppActive(),me=myActive();if(!op||!me||c.myKind!=='move'||!c.opAct||c.opAct.startsWith('__'))return null;
  // アンコールで技が変わったかもしれないターンは、決めない
  if(c.myMove==='encore'||c.opAct==='encore'||(me.vol||[]).includes('encore')||(op.vol||[]).includes('encore'))return null;
  // 優先度: いたずらごころ・はやてのつばさ・グラススライダー・ヒーリングシフト なども入れる(相手がこのターンにメガシンカしたなら、その特性で)
  const o2=op.mega?op:Object.assign({},op,{mega:true},c.mega?{species:c.mega,ability:null,abilityNow:null,typesNow:null}:{});
  const a=RU.priority('me',me,c.myMove,S.battle),b=RU.priority('op',o2,c.opAct,S.battle);
  if(a!==b)return a>b?'me':'op';
  // せんせいのツメ・クイックドロウ・イバンのみ は、運で先に動くことがあるので決めない
  const q=(side,m)=>{const it=side==='me'?myItem(m):(m.itemGone?null:m.item);return it==='quickclaw'||it==='custapberry'||knownAbility(side,m)==='quickdraw';};if(q('me',me)||q('op',o2))return null;
  // このターンのメガシンカで素早さが変わったときは、その姿で計算し直す
  const s=speedInfo(nowSpec(me),o2,inferOf(op),fieldNow());if(!s)return null;
  const top=Math.max(s.hi,s.max||0);
  if(s.trickroom)return s.me<s.lo?'me':s.me>top?'op':null;
  return s.me>top?'me':s.me<s.lo?'op':null;
}
function oppAfterForm(c){
  // 相手の姿(メガシンカを選んだらメガシンカ後)で、自分が受けるダメージの予想
  const op=oppActive(),L=oppSpecLite(op);
  if(c.mega){L.species=c.mega;L.ability=null;L.abilityNow=null;L.types=undefined;L.item=sp(c.mega).stone||K.stoneOf(c.mega);}
  return L;
}
