// 対戦の画面の部品: 自分・相手・場の欄、記録(ログ)、画面全体の組み立て
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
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
    const lk=isOp?lockedOf('op',a):null,lock=lk?`<p class="note"><b>${esc(lk.text)}: ${esc(mvn(lk.move))}</b></p>`:'';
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
    const fixSum=[isOp?`持ち物 ${a.item?esc(itn(a.item))+(a.itemGone?'(使用済み)':''):'不明'}`:'',isOp?`特性 ${a.ability?esc(abName(a.ability)):'不明'}`:'',a.status?ST[a.status]:'',anyBoost?'能力変化あり':''].filter(Boolean).join('・');
    body=`<div class="who"><span class="nm">${esc(nm(a.species))}</span><span>${typesNowHtml(a)}</span></div>${tags.length?`<p class="note" style="margin:2px 0">${esc(tags.join('・'))}</p>`:''}${known.map(k=>`<p class="note" style="margin:2px 0">${esc(k)}</p>`).join('')}${megaLine}${megaToggle?`<div class="chips" style="margin-top:6px">${megaToggle}</div>`:''}
    <div class="hpbar"><i id="hpb-${side}" style="width:${a.hp*100}%;background:${hpCol(a.hp)}"></i></div>
    <div class="hp"><input type="range" min="0" max="${mx}" step="1" value="${cur}" data-hp="${side}" aria-label="HP"><span class="hpn"><input type="number" inputmode="numeric" min="0" max="${mx}" value="${cur}" data-hpn="${side}" aria-label="HPを数字で入れる">${isOp?'%':'/'+mx}</span></div>
    ${isOp?`${predBox()}${lock}<h4>使ってきた技</h4><div class="chips">${a.moves.map(m=>`<button class="chip" data-act="unmove" data-id="${esc(m)}" aria-label="${esc(mvn(m))}を外す">${esc(mvn(m))} <small>×</small></button>`).join('')}<button class="chip" data-act="addmove">＋ 技を追加</button></div>${setBox(a)}${inferBox(a)}`:threatList()}
    <details class="fix" data-keep="fix-${side}" ${kopen('fix-'+side)}><summary>状態・持ち物・特性を直す${fixSum?` <small>${fixSum}</small>`:''}</summary>
    <p class="note" style="margin-top:0">ふつうはターンの結果から自動で入ります。違っていたときだけ直してください。</p>
    <div class="grid2"><label class="f">状態異常<select data-sel="status" data-s="${side}"><option value="">なし</option>${Object.entries(ST).map(([k,v])=>`<option value="${k}" ${a.status===k?'selected':''}>${v}</option>`).join('')}</select></label>
    ${megaOpts.length?`<label class="f">メガシンカ<select data-sel="mega" data-s="${side}"><option value="">していない</option>${megaOpts.map(k=>`<option value="${k}" ${a.species===k?'selected':''}>${esc(nm(k))}</option>`).join('')}</select></label>`:''}
    ${isOp?`<label class="f">特性(分かれば)<select data-sel="ability" data-s="op"><option value="">不明</option>${[...new Set(sp(a.species).ab)].map(x=>`<option value="${x}" ${a.ability===x?'selected':''}>${esc(D.abilityJa[x]||x)}</option>`).join('')}</select></label>
    <label class="f">持ち物(分かれば)<button class="pickbtn" data-act="oitem">${a.item?esc(itn(a.item))+(a.itemGone?'(使用済み)':''):'不明'}</button></label>`:`<label class="f">持ち物<span class="pickbtn" style="border-style:dashed">${esc(itn(myItem))}</span></label>`}</div>
    ${isOp&&a.item&&isConsumable(a.item)?`<label class="ck"><input type="checkbox" data-sel="gone" ${a.itemGone?'checked':''}>持ち物はもう使った・なくなった</label>`:''}
    <h4>能力変化</h4><div class="grid2" style="margin-top:0">${Object.keys(BO).map(k=>stepper(side,k,a.boosts[k]||0)).join('')}</div>
    <h4>状態変化</h4><div class="chips">${Object.entries(VO).map(([k,v])=>`<button class="chip ${a.vol.includes(k)?'on':''}" data-act="vol" data-s="${side}" data-k="${k}">${v}</button>`).join('')}</div></details>`;
  }else body='<p class="note">場に出ているポケモンを押してください</p>';
  const faint=isOp&&a&&a.hp<=0;
  return `<div class="box panel" id="box-${side}">${faint?'<p class="warn" style="margin-top:0">次に出てきた相手を押してください</p>':''}<div class="lab">場に出ている${isOp?'相手':'自分'}(押すと入れ替え)</div><div class="chips ${faint?'pulse':''}">${chips}</div>${body}</div>`;
}
// 相手の次の行動の予想(上位3つ)と、この対戦で相手がしてきたこと(攻撃・変化技・交代の回数)
function predBox(){
  const P=LAST&&LAST.oppPred,B=S.battle,os=B&&B.opStyle;
  const L=P&&P.list?P.list.slice(0,3):[];
  const st=os&&(os.atk+os.st+os.sw)?`<p class="note" style="margin:4px 0 0">この対戦の相手: 攻撃 ${os.atk}回・変化技 ${os.st}回・交代 ${os.sw}回${os.sw>=2&&os.sw>=os.atk?'(交代が多い相手)':''}</p>`:'';
  // 技がしばられている理由・ねむりの起きる見込み
  const op=B&&B.op.active!=null?B.op.mons[B.op.active]:null,si=op?RU.sleepInfo(op):null,why=[];
  if(P&&P.locked&&P.locked.why)why.push(`${P.locked.why}: ${mvn(P.locked.move)}`);if(P&&P.noStatus)why.push(P.noStatus);
  if(P&&P.choiceP>=0.05&&P.lastMove)why.push(`こだわりの見込み ${pctTxt(P.choiceP)}(その分 ${mvn(P.lastMove)}に寄せています)`);
  const swT=P&&P.list?P.list.filter(x=>x.kind==='switch').reduce((a,x)=>a+x.p,0):0;if(swT>=0.1&&P.list.filter(x=>x.kind==='switch').length>1)why.push(`交代の見込み 合計 ${pctTxt(swT)}`);
  if(si)why.push(si.pWake>=1?'ねむり: このターンは必ず起きる':si.pWake>0?`ねむり: このターンに起きる確率 ${pctTxt(si.pWake)}`:'ねむり: このターンは起きない');
  const wl=why.length?`<p class="note" style="margin:0 0 4px">${esc(why.join(' ・ '))}</p>`:'';
  if(!L.length&&!st&&!wl)return '';
  const acc=D.valTop1?`<p class="note" style="margin:4px 0 0">上位勢の行動をまねたモデルを相手の立場で動かした予想です(上位勢と同じ行動を当てた割合 ${Math.round(D.valTop1*100)}%)。</p>`:'';
  return `<h4>次の行動の予想</h4>${wl}${L.map(x=>`<div class="prd"><span>${esc(x.name)}</span><span class="meter"><i style="width:${Math.round(x.p*100)}%;background:var(--acc)"></i></span><b>${pctTxt(x.p)}</b></div>`).join('')}${st}${acc}`;
}
function fieldBox(){
  const B=S.battle;
  const cond=side=>Object.entries(CO).map(([k,v])=>{const n=B[side].conds[k]||0;return `<button class="chip ${n?'on':''}" data-act="cond" data-s="${side}" data-k="${k}">${v}${(k==='spikes'||k==='toxicspikes')&&n?' ×'+n:''}</button>`;}).join('');
  return `<div class="box panel"><div class="grid2" style="margin-top:0"><label class="f">天気<select data-sel="weather"><option value="">なし</option>${Object.entries(WE).map(([k,v])=>`<option value="${k}" ${B.weather===k?'selected':''}>${v}</option>`).join('')}</select></label>
   <label class="f">フィールド<select data-sel="terrain"><option value="">なし</option>${Object.entries(TE).map(([k,v])=>`<option value="${k}" ${B.terrain===k?'selected':''}>${v}</option>`).join('')}</select></label></div>
   <div class="chips" style="margin-top:8px"><button class="chip ${B.trickroom?'on':''}" data-act="tr">トリックルーム</button><button class="chip ${B.gravity?'on':''}" data-act="grav">じゅうりょく</button></div>
   <h4>自分の側(壁・設置技)</h4><div class="chips">${cond('me')}</div>
   <h4>相手の側(壁・設置技)</h4><div class="chips">${cond('op')}</div>
   <h4>ターン</h4><div class="row"><button class="btn sm" data-act="turn" data-d="-1" aria-label="ターンを戻す">−</button><b>ターン ${B.turn}</b><button class="btn sm" data-act="turn" data-d="1" aria-label="ターンを進める">＋</button><span style="flex:1"></span><button class="btn sm" data-act="newgame">この対戦をやめて新しく始める</button></div></div>`;
}
// LOGT: ターンの結果を入れている間は、そのターンの番号で残す
let LOGT=null;
function addLog(text){const B=S.battle;if(!B)return;B.log=(B.log||[]).concat({t:LOGT!=null?LOGT:B.turn,s:text}).slice(-120);}
function logBox(){
  const L=(S.battle.log||[]);
  if(!L.length)return '<div class="box panel"><p class="note">「これにした」とターンの結果を入れると、ここに対戦の流れが残ります。</p></div>';
  // 対戦の経過時間(ターンの時間とは別に。毎秒ふえる)
  let h=S.battle.startAt&&!S.battle.sample?`<p class="note" style="margin:0 0 6px">対戦の経過時間 <span class="tmr all" data-since="${S.battle.startAt}" aria-label="対戦の経過時間"></span></p>`:'',cur=null;
  for(const x of L.slice().reverse()){if(x.t!==cur){cur=x.t;h+=`<div class="lt">ターン ${x.t}</div>`;}h+=`<div>${esc(x.s)}</div>`;}
  return `<div class="box panel"><div class="log">${h}</div></div>`;
}
function renderBattle(){
  const B=S.battle;
  if(!B){$('bctl').innerHTML='';renderRecs();return;}
  // 終わった対戦は、この対戦の流れ(記録)だけ出す
  if(B.over||battleOver(B)){$('bctl').innerHTML=(B.log||[]).length?`<h2>この対戦の流れ</h2>${logBox()}`:'';renderRecs();return;}
  // おすすめを先に計算する(相手の欄の「次の行動の予想」は、その結果を使う)
  renderRecs();
  renderPanel();
}
// 下の欄(相手・自分・天気と場・流れ)だけを描き直す。タブを切り替えるだけなら、おすすめは計算し直さない
function renderPanel(){
  const B=S.battle;if(!B||B.over||battleOver(B))return renderBattle();
  S.ui=S.ui||{};const tab=S.ui.panel||'op';
  const tabs=[['op','相手'],['me','自分'],['field','天気・場'],['log','流れ']];
  const body=tab==='op'?sideBox('op'):tab==='me'?sideBox('me'):tab==='field'?fieldBox():logBox();
  $('bctl').innerHTML=`<div class="seg" role="tablist">${tabs.map(([k,v])=>`<button role="tab" aria-selected="${k===tab}" class="${k===tab?'on':''}" data-act="panel" data-k="${k}">${v}${k==='log'&&(B.log||[]).length?` <small>${B.log.length}</small>`:''}</button>`).join('')}</div>${body}`;
}
