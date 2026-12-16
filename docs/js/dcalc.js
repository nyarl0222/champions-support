// ダメージ計算の画面: 攻撃する側・受ける側・技・場を選んで、ダメージと「何発で倒せるか」を出す。
// 対戦中なら、場の2匹・HP・能力変化・状態・天気・フィールド・壁をそのまま入れて開く。入れたものはタブを閉じるまで覚えておく。
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う)
let DC=null;
const DC_KEY='dcalc_v1';
const DC_WEATHER=[['','なし'],['sunnyday','はれ'],['raindance','あめ'],['sandstorm','すなあらし'],['snowscape','ゆき']];
const DC_TERRAIN=[['','なし'],['electricterrain','エレキフィールド'],['grassyterrain','グラスフィールド'],['mistyterrain','ミストフィールド'],['psychicterrain','サイコフィールド']];
const DC_ST=[['','なし'],['brn','やけど'],['par','まひ'],['psn','どく'],['tox','もうどく'],['slp','ねむり'],['frz','こおり']];
const dcName=(L,v)=>(L.find(w=>w[0]===(v||''))||['',''])[1];
const dcSave=()=>{try{sessionStorage.setItem(DC_KEY,JSON.stringify(DC));}catch(e){}};
const dcLoad=()=>{try{const v=JSON.parse(sessionStorage.getItem(DC_KEY)||'null');if(v&&v.a&&v.d&&sp(v.a.species)&&sp(v.d.species))return v;}catch(e){}return null;};
const dcZero=()=>({hp:0,atk:0,def:0,spa:0,spd:0,spe:0});
// 使う側がよく使う攻撃技(見えた技 → 型の見込み → 使用率の順)
function dcOppMoves(species,bm){const out=bm?bm.moves.slice():[],u=usageOf(species);
  if(u)u.moves.forEach(([k])=>{if(out.length<8&&!out.includes(k)&&D.moves[k])out.push(k);});
  return out;}
// 自分のパーティの i 匹目(対戦で出ていれば、今の姿・HP・能力変化・状態)
function dcMine(i){const t=S.team[i];if(!t||!sp(t.species))return null;const B=S.battle,bm=B?B.me.mons.find(m=>m.slot===i):null;
  const species=bm?bm.species:t.species,s=sp(species);
  return{who:'me',slot:i,species,base:s.base||t.species,nature:t.nature||'serious',sp:Object.assign(dcZero(),t.sp||{}),item:bm?myItem(bm):(t.item||null),ability:s.mega?s.ab[0]:t.ability,
    boosts:bm?Object.assign({},bm.boosts):{},status:bm?bm.status||'':'',hp:bm?bm.hp:1,moves:t.moves.filter(Boolean),megaTo:t.mega&&!(bm&&bm.mega)?t.mega:null,vol:bm?(bm.vol||[]).slice():[]};}
// 相手の i 匹目(対戦中ならその様子と型の推定。持ち物が分からなければ「見込み」)
function dcOpp(i){const B=S.battle,bm=B&&B.op.mons[i]?B.op.mons[i]:null,species=bm?bm.species:(S.opp6||[])[i];if(!species||!sp(species))return null;
  const s=sp(species),inf=bm?inferOf(bm):null,rep=bm?oppRepSet(bm,inf):null,std=rep||CF.stdSet(species);
  return{who:'op',slot:i,species,base:s.base||species,nature:std.nature,sp:Object.assign(dcZero(),std.sp||{}),item:bm&&bm.item&&!bm.itemGone?bm.item:bm&&bm.itemGone?null:s.mega?(s.stone||K.stoneOf(species)):'?',
    ability:(bm&&(bm.abilityNow||bm.ability))||(rep&&rep.ability)||s.ab[0],boosts:bm?Object.assign({},bm.boosts):{},status:bm?bm.status||'':'',hp:bm?bm.hp:1,moves:dcOppMoves(species,bm),preset:'rep',known:!!inf,vol:bm?(bm.vol||[]).slice():[]};}
// パーティ・相手の6匹にいないポケモン(よくある振り方)
function dcFree(species){const s=sp(species),std=CF.stdSet(species),u=usageOf(species);
  return{who:'free',species,base:s.base||species,nature:std.nature,sp:Object.assign(dcZero(),std.sp||{}),item:s.mega?(s.stone||K.stoneOf(species)):null,ability:s.ab[0],boosts:{},status:'',hp:1,
    moves:u?u.moves.slice(0,8).map(x=>x[0]).filter(k=>D.moves[k]):[],preset:'rep',vol:[]};}
const dcFieldNow=()=>{const B=S.battle;if(!B)return{weather:'',terrain:'',gravity:false,crit:false,scr:{}};
  const w=B.weather==='snow'||B.weather==='hail'?'snowscape':B.weather||'';return{weather:w,terrain:B.terrain||'',gravity:!!B.gravity,crit:false,scr:{}};};
// 対戦の場面から: dir 'me'(自分 → 相手)/ 'op'(相手 → 自分)
function dcFromBattle(dir,mid){const B=S.battle;if(!B||B.op.active==null)return null;const me=myActive(),a=dcMine(me.slot),d=dcOpp(B.op.active);if(!a||!d)return null;
  const f=dcFieldNow(),c=dir==='op'?B.me.conds:B.op.conds;f.scr={reflect:!!c.reflect,lightscreen:!!c.lightscreen,auroraveil:!!c.auroraveil};
  const att=dir==='op'?d:a,def=dir==='op'?a:d;
  return{a:att,d:def,mid:mid&&att.moves.includes(mid)?mid:(mid||att.moves.find(k=>D.moves[k]&&D.moves[k].cat!=='Status')||att.moves[0]||null),f,ctx:'battle'};}
function dcDefault(){
  const b=dcFromBattle('me');if(b)return b;
  const a=dcMine(0),oi=(S.opp6||[]).findIndex(Boolean),d=oi>=0?dcOpp(oi):dcMine(1)||dcMine(0);
  if(!a||!d)return null;
  return{a,d,mid:a.moves.find(k=>D.moves[k]&&D.moves[k].cat!=='Status')||a.moves[0]||null,f:{weather:'',terrain:'',gravity:false,crit:false,scr:{}}};}
// 開く。opt: {dir, id}(対戦中のその向き・技で開く)
function openDcalc(opt){opt=opt||{};
  let st=null;if(opt.dir&&S.battle)st=dcFromBattle(opt.dir,opt.id);
  if(!st)st=dcLoad();if(!st)st=dcDefault();
  if(!st){toast('パーティを入れると、ダメージ計算ができます');return;}
  DC=st;if(opt.id&&!opt.dir)DC.mid=opt.id;dcSave();dcRender();openLayer('dcalc');}

// ---------- 計算 ----------
// 画面の入力 → 計算に渡す形({spec, mx, cur, vol})
function dcSpec(x){const s=sp(x.species),mega=!!s.mega;
  const spec={species:x.species,nature:x.nature||'serious',sp:Object.assign(dcZero(),x.sp||{}),item:mega?(s.stone||K.stoneOf(x.species)):x.item==='?'?null:(x.item||null),ability:mega?s.ab[0]:(x.ability||s.ab[0]),
    boosts:Object.assign({},x.boosts||{}),status:x.status||''};
  if(x.item==='?'&&!mega)spec.itemUnknown=true;
  const vol=x.vol||[];if(vol.includes('charge'))spec.charged=true;if(vol.includes('flashfire'))spec.flashFire=true;
  const mx=K.maxHP(x.species,spec.sp.hp||0),cur=Math.max(0,Math.min(mx,Math.round((x.hp==null?1:x.hp)*mx)));spec.curHP=Math.max(1,cur);
  return{spec,mx,cur,vol};}
const dcField=()=>{const f=DC.f||{},sc=f.scr||{};return{weather:f.weather||null,terrain:f.terrain||null,gravity:!!f.gravity,trickroom:false,meConds:{},opConds:{reflect:!!sc.reflect,lightscreen:!!sc.lightscreen,auroraveil:!!sc.auroraveil}};};
// 受ける側の持ち物の見込み(「?」のとき)
function dcOdds(x){if(x.item!=='?'||sp(x.species).mega)return null;const B=S.battle,bm=x.who==='op'&&B?B.op.mons[x.slot]:null;
  try{return CF.itemOddsOf(bm&&bm.species===x.species?oppEvidence(bm):{species:x.species,moves:[]});}catch(e){return null;}}
function dcKo(A,O,mid,f,odds){try{const r=odds&&odds.length>1?CF.nhkoMix(A,O,mid,f,true,{},odds):CF.nhko(A,O,mid,f,true,{});if(r)r.label=CalcFeat.koLabel(r);return r;}catch(e){console.warn('dcalc',e);return null;}}
const dcPct=(v,mx)=>Math.round(v/mx*1000)/10;

// ---------- 画面 ----------
function dcSel(path,opts,val){return `<select data-dc="${path}">${opts.map(([v,l])=>`<option value="${esc(v)}"${String(v)===String(val==null?'':val)?' selected':''}>${esc(l)}</option>`).join('')}</select>`;}
function dcItemOpts(x){const u=usageOf(x.species),top=u&&u.items?u.items.slice(0,8).map(([k])=>k).filter(k=>D.items[k]&&!D.items[k].mega):[];
  const rest=Object.keys(D.items).filter(k=>!D.items[k].mega&&!top.includes(k)).sort((a,b)=>itn(a).localeCompare(itn(b),'ja'));
  const o=[];if(x.who!=='me')o.push(['?','分からない(見込みで計算)']);o.push(['','なし']);
  top.forEach(k=>o.push([k,itn(k)+'(よく持つ)']));rest.forEach(k=>o.push([k,itn(k)]));return o;}
function dcStepper(k,st,v){return `<div class="stp"><span>${BO[st]}の能力変化</span><button data-act="dcboost" data-k="${k}" data-s="${st}" data-d="-1" aria-label="${BO[st]}を下げる">−</button><b>${v>0?'+':''}${v||0}</b><button data-act="dcboost" data-k="${k}" data-s="${st}" data-d="1" aria-label="${BO[st]}を上げる">＋</button></div>`;}
function dcSide(k){
  const x=DC[k],s=sp(x.species),isA=k==='a',m=D.moves[DC.mid]||{},who=x.who==='me'?'自分':x.who==='op'?'相手':'ほか';
  const offSt=K.offStat(DC.mid)||'atk',defSt=K.defStat(DC.mid)||'def',st=isA?offSt:defSt;
  // メガシンカ: 自分はパーティのメガシンカ先、相手・ほかは種族のメガシンカ先
  const forms=[x.base].concat(x.who==='me'?(x.megaTo?[x.megaTo]:s.mega?[x.species]:[]):megasOf(x.base)).filter((v,i,a)=>v&&a.indexOf(v)===i&&sp(v));
  const megaSel=forms.length>1?`<label class="f">姿${dcSel(k+'.species',forms.map(f=>[f,sp(f).mega?nm(f)+'(メガシンカ)':nm(f)]),x.species)}</label>`:'';
  const ab=[...new Set(s.ab)];
  const natOpts=Object.keys(D.natures).map(n=>[n,natLabel(n)]);
  const spTot=STATS.reduce((a,t)=>a+(+x.sp[t]||0),0);
  const pre=x.who!=='me'?`<div class="chips dcpre">${[['min','無振り'],['rep',x.known?'記録からの型':'よくある型'],['max','特化']].map(([v,l])=>`<button class="chip${x.preset===v?' on':''}" data-act="dcpreset" data-k="${k}" data-v="${v}">${l}</button>`).join('')}</div>`:'';
  const spIn=STATS.map(t=>`<label class="f dcsp">${SL[t]}<input type="number" inputmode="numeric" min="0" max="32" data-dc="${k}.sp.${t}" value="${+x.sp[t]||0}"></label>`).join('');
  const mx=K.maxHP(x.species,+x.sp.hp||0),hpNow=Math.round((x.hp==null?1:x.hp)*mx);
  return `<div class="box dcside">
   <div class="row" style="justify-content:space-between;align-items:flex-start;gap:8px"><div><small class="note" style="margin:0">${isA?'攻撃する側':'受ける側'}・${who}</small><div class="dcnm"><button class="chip" data-act="dcpick" data-k="${k}" aria-label="${isA?'攻撃する側':'受ける側'}のポケモンを選ぶ">${esc(nm(x.species))} ▾</button> ${types(x.species)}</div></div></div>
   ${megaSel}${pre}
   <div class="two"><label class="f">性格${dcSel(k+'.nature',natOpts,x.nature)}</label><label class="f">特性${s.mega?`<select disabled><option>${esc(abName(s.ab[0]))}</option></select>`:dcSel(k+'.ability',ab.map(a=>[a,abName(a)]),x.ability)}</label></div>
   <label class="f">持ち物${s.mega?`<select disabled><option>${esc(itn(s.stone||K.stoneOf(x.species)))}</option></select>`:dcSel(k+'.item',dcItemOpts(x),x.item==null?'':x.item)}</label>
   <div class="dcsps">${spIn}</div><small class="note" style="margin:0">能力ポイント 合計 ${spTot}/66${spTot>66?' <b class="warn">(多すぎます)</b>':''}</small>
   <div style="margin-top:8px">${dcStepper(k,st,(x.boosts||{})[st]||0)}</div><label class="f" style="margin-top:6px">状態${dcSel(k+'.status',DC_ST,x.status||'')}</label>
   <label class="f">今のHP(最大 ${mx})<div class="row" style="gap:6px;flex-wrap:nowrap"><input type="number" inputmode="numeric" min="1" max="100" data-dc="${k}.hpP" value="${Math.max(1,Math.round((x.hp==null?1:x.hp)*100))}" style="max-width:96px"><span>%(${hpNow}/${mx})</span><button class="btn sm" data-act="dchpfull" data-k="${k}">満タン</button></div></label>
  </div>`;}
function dcMovesBox(){const x=DC.a,list=[...new Set(x.moves.filter(k=>D.moves[k]).concat(DC.mid&&D.moves[DC.mid]?[DC.mid]:[]))];
  return `<div class="box"><h4 style="margin-top:0">技</h4><div class="chips">${list.map(k=>{const m=D.moves[k];return `<button class="chip${k===DC.mid?' on':''}" data-act="dcmove" data-id="${esc(k)}">${esc(mvn(k))} ${tchip(m.type)}${m.cat==='Status'?' <small>変化</small>':m.bp?` <small>${m.bp}</small>`:''}</button>`;}).join('')}<button class="chip" data-act="dcmoves">ほかの技…</button></div></div>`;}
function dcFieldBox(){const f=DC.f,sc=f.scr||{};
  return `<details class="box dcfield"${f.weather||f.terrain||sc.reflect||sc.lightscreen||sc.auroraveil||f.gravity||f.crit?' open':''}><summary><b>天気・フィールド・壁・急所</b> <small class="note" style="margin:0">${esc([f.weather?dcName(DC_WEATHER,f.weather):'',f.terrain?dcName(DC_TERRAIN,f.terrain):'',sc.reflect?'リフレクター':'',sc.lightscreen?'ひかりのかべ':'',sc.auroraveil?'オーロラベール':'',f.gravity?'じゅうりょく':'',f.crit?'急所':''].filter(Boolean).join('・')||'なし')}</small></summary>
   <div class="two" style="margin-top:8px"><label class="f">天気${dcSel('f.weather',DC_WEATHER,f.weather||'')}</label><label class="f">フィールド${dcSel('f.terrain',DC_TERRAIN,f.terrain||'')}</label></div>
   <p class="note" style="margin:6px 0 0">受ける側の壁</p>
   <label class="ck"><input type="checkbox" data-dc="f.scr.reflect"${sc.reflect?' checked':''}>リフレクター(物理技が半分)</label>
   <label class="ck"><input type="checkbox" data-dc="f.scr.lightscreen"${sc.lightscreen?' checked':''}>ひかりのかべ(特殊技が半分)</label>
   <label class="ck"><input type="checkbox" data-dc="f.scr.auroraveil"${sc.auroraveil?' checked':''}>オーロラベール(どちらも半分)</label>
   <label class="ck"><input type="checkbox" data-dc="f.gravity"${f.gravity?' checked':''}>じゅうりょく(命中が上がる・浮いていても地面技が当たる)</label>
   <label class="ck"><input type="checkbox" data-dc="f.crit"${f.crit?' checked':''}>急所に当たったときのダメージを見る</label></details>`;}
// HPバー: 今のHP、乱数しだいで削れる分(しま)、必ず削れる分(薄い色)
function dcBar(cur,mx,lo,hi){const c=cur/mx*100,l=Math.min(c,lo/mx*100),h=Math.min(c,hi/mx*100);
  return `<div class="hpbar dcbar" aria-hidden="true"><i style="width:${c}%;background:${hpCol(cur/mx)}"></i><b class="cut" style="left:${Math.max(0,c-h)}%;width:${h-l}%"></b><b class="cut2" style="left:${c-l}%;width:${l}%"></b></div>`;}
function dcResult(){
  const mid=DC.mid,m=D.moves[mid];
  if(!m)return '<div class="box dcres"><p class="note">技を選んでください。</p></div>';
  if(m.cat==='Status')return `<div class="box dcres"><p class="note">${esc(mvn(mid))}は変化技です(ダメージはありません)。</p></div>`;
  const A=dcSpec(DC.a),O=dcSpec(DC.d),f=dcField(),odds=dcOdds(DC.d);
  let r=null;try{r=K.rolls(A.spec,O.spec,mid,!!DC.f.crit,f,true);}catch(e){}
  if(!r)return '<div class="box dcres"><p class="note">この組み合わせは計算できません。</p></div>';
  const mx=O.mx,cur=O.cur;
  if(r.max<=0)return `<div class="box dcres"><h3>${esc(mvn(mid))}: 効果なし</h3><p class="note">${esc(nm(DC.d.species))}には効きません(タイプ・特性・持ち物・フィールドなど)。</p></div>`;
  const ko=dcKo(A,O,mid,f,odds);
  const h=[];
  h.push(`<h3>${esc(mvn(mid))} → ${esc(nm(DC.d.species))}${DC.f.crit?' <span class="bd warn">急所</span>':''}</h3>`);
  h.push(`<div class="dcbig"><b>${r.min}〜${r.max}</b> <span>(${dcPct(r.min,mx)}〜${dcPct(r.max,mx)}%)</span></div>`);
  h.push(dcBar(cur,mx,r.min,r.max));
  h.push(`<p class="note" style="margin:2px 0 6px">受ける側のHP ${cur}/${mx}${cur<mx?`(残り ${dcPct(cur,mx)}%)`:''}</p>`);
  if(ko&&ko.label)h.push(`<div class="chips" style="margin:4px 0"><span class="bd ${/確定1発|乱数1発/.test(ko.label)?'ko':''}">${esc(ko.label)}</span>${ko.ohko?` <span class="bd">命中 ${pctTxt(ko.acc)}</span>`:''}</div>`);
  else if(ko)h.push(`<p class="note">4回では倒せません(1回 最大 ${dcPct(r.max,mx)}%)。</p>`);
  if(ko){const mm=koMore(ko);if(mm)h.push(`<p class="note" style="margin:2px 0">${mm}</p>`);const nt=koNotes(ko);if(nt)h.push(`<p class="note" style="margin:2px 0">計算に入れたもの: ${esc(nt)}</p>`);
    const itn2=koItemNote(ko);if(itn2)h.push(`<p class="note" style="margin:2px 0">持ち物の見込み: ${esc(itn2)}</p>`);
    if(ko.per&&ko.per.length>1)h.push(`<p class="note" style="margin:2px 0">持ち物の見込み(上位勢から): ${ko.per.map(x=>`${x.item?esc(itn(x.item)):'ほか・なし'} ${pctTxt(x.w)}`).join(' / ')}</p>`);}
  // 連続技: 1発ごとの幅と回数の割合
  if(r.per){const hp=r.hitProbs||{};h.push(`<p class="note" style="margin:4px 0 0">1発ごと: ${r.per.map((x,i)=>`${i+1}発目 ${Math.min(...x)}〜${Math.max(...x)}`).join(' / ')}</p><p class="note" style="margin:2px 0">当たる回数: ${Object.entries(hp).filter(([,v])=>v>0).map(([k,v])=>`${k}回 ${pctTxt(v)}`).join(' / ')}</p>`);}
  if(r.disguise)h.push('<p class="note">ばけのかわ: 1回目は防いで、最大HPの1/8だけ減ります。</p>');
  if(r.ohko)h.push('<p class="note">一撃必殺: 当たれば倒します(がんじょうは防ぎます)。</p>');
  if(r.halfCur)h.push('<p class="note">今のHPの半分を減らす技です。</p>');
  if(r.exact&&r.list&&r.list.length>1)h.push(`<details><summary class="note">16通りの乱数</summary><p class="note dcrolls">${r.list.join(', ')}</p></details>`);
  // 使う側のHPの増減: 吸収・反動・いのちのたま・ゴツゴツメット/さめはだ(接触技)
  {const fx=m.fx||{},am=A.mx,aab=K.abilityId(A.spec),dab=K.abilityId(O.spec),it=A.spec.item,dl=Math.min(r.min,cur),dh=Math.min(r.max,cur),parts=[];
   if(fx.drain&&dab!=='liquidooze'){const big=it==='bigroot',f2=v=>{let a=Math.max(1,Math.round(v*fx.drain));if(big)a=pkr(a*5324/4096);return a;};parts.push(`回復 +${f2(dl)}〜${f2(dh)}`);}
   else if(fx.drain)parts.push(`ヘドロえきで −${Math.max(1,Math.round(dl*fx.drain))}〜${Math.max(1,Math.round(dh*fx.drain))}`);
   if(fx.recoil&&aab!=='rockhead'&&aab!=='magicguard')parts.push(`反動 −${Math.max(1,Math.round(dl*fx.recoil))}〜${Math.max(1,Math.round(dh*fx.recoil))}`);
   if(it==='lifeorb'&&aab!=='magicguard'&&!(aab==='sheerforce'&&(fx.sec||[]).length))parts.push(`いのちのたま −${Math.floor(am/10)}`);
   const contact=(m.flags||[]).includes('contact')&&aab!=='longreach'&&it!=='protectivepads'&&aab!=='magicguard';
   if(contact&&O.spec.item==='rockyhelmet')parts.push(`ゴツゴツメット −${Math.floor(am/6)}`);
   if(contact&&(dab==='roughskin'||dab==='ironbarbs'))parts.push(`${abName(dab)} −${Math.floor(am/8)}`);
   if(parts.length)h.push(`<p class="note" style="margin:4px 0 0">攻撃する側のHP(最大 ${am}): ${esc(parts.join(' ・ '))}</p>`);}
  // 素早さ(この画面の天気・まひ・能力変化・持ち物で)
  try{const sa=K.speed(A.spec,f,{}),sd=K.speed(O.spec,f,{}),pa=m.pri||0;
    h.push(`<p class="note" style="margin:2px 0">素早さ ${sa} 対 ${sd}(${pa>0?'先制技なので 攻撃する側が先':pa<0?'後攻の技なので 受ける側が先(同じ優先度の技なら)':sa===sd?'同じ速さ':sa>sd?'攻撃する側が先':'受ける側が先'})</p>`);}catch(e){}
  // 相手の振り方の幅(無振り・特化)
  if(DC.d.who!=='me'){const st=K.defStat(mid),mk=(nat,spv)=>{const d=Object.assign({},DC.d,{nature:nat,sp:Object.assign(dcZero(),spv)});const Ox=dcSpec(d);let rr=null;try{rr=K.rolls(A.spec,Ox.spec,mid,!!DC.f.crit,f,true);}catch(e){}return rr?`${dcPct(rr.min,Ox.mx)}〜${dcPct(rr.max,Ox.mx)}%`:'-';};
    const plus=(Object.entries(D.natures).find(([,n])=>n.plus===st&&n.minus!==st)||['serious'])[0];
    const sp0={},sp1={hp:32};if(st)sp1[st]=32;
    h.push(`<p class="note" style="margin:6px 0 0">受ける側の振り方の幅: 無振り ${mk('serious',sp0)} ・ H32・${SL[st]||''}32${D.natures[plus]?'・'+D.natures[plus].ja:''} ${mk(plus,sp1)}</p>`);}
  if(DC.a.who!=='me'){const st=K.offStat(mid);if(st){const plus=(Object.entries(D.natures).find(([,n])=>n.plus===st&&n.minus!==st)||['serious'])[0];
    const mk=(nat,spv)=>{const a=Object.assign({},DC.a,{nature:nat,sp:Object.assign(dcZero(),DC.a.sp,{[st]:spv})});const Ax=dcSpec(a);let rr=null;try{rr=K.rolls(Ax.spec,O.spec,mid,!!DC.f.crit,f,true);}catch(e){}return rr?`${dcPct(rr.min,mx)}〜${dcPct(rr.max,mx)}%`:'-';};
    h.push(`<p class="note" style="margin:2px 0">攻撃する側の振り方の幅: ${SL[st]}0 ${mk('serious',0)} ・ ${SL[st]}32・${D.natures[plus]?D.natures[plus].ja:''} ${mk(plus,32)}</p>`);}}
  return `<div class="box dcres">${h.join('')}</div>`;}
// 攻撃する側の技を全部くらべる
function dcCompare(){const x=DC.a,list=[...new Set(x.moves)].filter(k=>D.moves[k]&&D.moves[k].cat!=='Status');if(list.length<2)return '';
  const A=dcSpec(DC.a),O=dcSpec(DC.d),f=dcField(),odds=dcOdds(DC.d);
  const rows=list.map(k=>{let r=null;try{r=K.rolls(A.spec,O.spec,k,!!DC.f.crit,f,true);}catch(e){}if(!r)return null;const ko=r.max>0?dcKo(A,O,k,f,odds):null;return{k,r,ko};}).filter(Boolean).sort((a,b)=>b.r.max-a.r.max);
  return `<div class="box"><h4 style="margin-top:0">技をくらべる</h4>${rows.map(({k,r,ko})=>`<button class="dcrow${k===DC.mid?' on':''}" data-act="dcmove" data-id="${esc(k)}"><span>${esc(mvn(k))} ${tchip(D.moves[k].type)}</span><span>${r.max<=0?'効果なし':`${dcPct(r.min,O.mx)}〜${dcPct(r.max,O.mx)}%`}${ko&&ko.label?` <small>${esc(ko.label)}</small>`:''}</span></button>`).join('')}</div>`;}
function dcRender(){if(!DC)return;
  const bt=S.battle&&S.battle.op.active!=null?`<button class="btn sm" data-act="dcreset">対戦の場面に戻す</button>`:'';
  $('dcB').innerHTML=`<div class="row" style="justify-content:space-between;gap:6px;margin-bottom:4px"><button class="btn sm" data-act="dcswap" aria-label="攻撃する側と受ける側を入れ替える">⇅ 向きを入れ替え</button>${bt}</div>
   <div id="dcRes">${dcResult()}</div>${dcSide('a')}${dcMovesBox()}${dcSide('d')}${dcFieldBox()}<div id="dcCmp">${dcCompare()}</div>
   <p class="note">計算はShowdownと同じ式(乱数16通り)です。「何発」は、乱数の組み合わせ・持ち物・特性・ターンの終わりの回復やダメージを入れています(急所・命中は「倒せる確率」の行だけに入れています)。</p>`;}
function dcRenderResult(){if(!DC)return;const r=$('dcRes'),c=$('dcCmp');if(r)r.innerHTML=dcResult();if(c)c.innerHTML=dcCompare();
  for(const k of ['a','d']){const x=DC[k],t=STATS.reduce((a,s)=>a+(+x.sp[s]||0),0);const el=document.querySelector(`#dcB [data-dc="${k}.sp.hp"]`);if(el){const n=el.closest('.dcside').querySelector('.dcsps+small');if(n)n.innerHTML=`能力ポイント 合計 ${t}/66${t>66?' <b class="warn">(多すぎます)</b>':''}`;}}}
// 入力の変更: data-dc="a.sp.atk" などのところに値を入れる
function dcSet(path,v){const ks=path.split('.');let o=DC;for(let i=0;i<ks.length-1;i++){if(o[ks[i]]==null||typeof o[ks[i]]!=='object')o[ks[i]]={};o=o[ks[i]];}o[ks[ks.length-1]]=v;}
function dcInput(el,final){const p=el.dataset.dc;if(!p||!DC)return;
  let v=el.type==='checkbox'?el.checked:el.value;
  if(/\.sp\./.test(p)){v=Math.max(0,Math.min(32,Math.round(+v||0)));if(final)el.value=v;const k=p[0];if(DC[k].preset)DC[k].preset=null;}
  if(/\.hpP$/.test(p)){const n=Math.max(1,Math.min(100,Math.round(+v||1)));if(final)el.value=n;DC[p[0]].hp=n/100;dcSave();dcRenderResult();return;}
  if(/\.species$/.test(p)){const k=p[0],s=sp(v);DC[k].species=v;if(s.mega){DC[k].ability=s.ab[0];}else{DC[k].ability=sp(v).ab.includes(DC[k].ability)?DC[k].ability:sp(v).ab[0];}dcSave();dcRender();return;}
  dcSet(p,v);dcSave();
  if(el.tagName==='SELECT'||el.type==='checkbox'){if(/^f\./.test(p))dcRender();else dcRenderResult();}else dcRenderResult();}
let DC_T=null;
document.addEventListener('input',ev=>{const el=ev.target.closest&&ev.target.closest('#dcB [data-dc]');if(!el||el.tagName==='SELECT'||el.type==='checkbox')return;clearTimeout(DC_T);DC_T=setTimeout(()=>dcInput(el,false),180);});
document.addEventListener('change',ev=>{const el=ev.target.closest&&ev.target.closest('#dcB [data-dc]');if(!el)return;clearTimeout(DC_T);dcInput(el,true);});
// ポケモンを選ぶ: 自分のパーティ・相手の6匹・ほかのすべて
function dcPick(k){
  const items=[];S.team.forEach((t,i)=>{if(t&&sp(t.species))items.push({id:'me:'+i,label:'自分: '+nm(t.species),right:types(t.species),key:kata(nm(t.species))+' '+t.species});});
  const B=S.battle,ops=B?B.op.mons.map(m=>m.species):(S.opp6||[]);ops.forEach((x,i)=>{if(x&&sp(x))items.push({id:'op:'+i,label:'相手: '+nm(x),right:types(x),key:kata(nm(x))+' '+x});});
  oppItems().forEach(it=>items.push(Object.assign({},it,{id:'sp:'+it.id})));
  openSheet(k==='a'?'攻撃する側':'受ける側',items,v=>{const [w,x]=v.split(':');const n=w==='me'?dcMine(+x):w==='op'?dcOpp(+x):dcFree(x);if(!n)return;
    DC[k]=n;if(k==='a'&&!(n.moves.includes(DC.mid)))DC.mid=n.moves.find(m=>D.moves[m]&&D.moves[m].cat!=='Status')||n.moves[0]||DC.mid;DC.ctx=null;dcSave();dcRender();});}
// 型の早見(相手・ほか): 無振り・よくある型(記録があればその型)・特化
function dcPreset(k,v){const x=DC[k],B=S.battle,bm=x.who==='op'&&B?B.op.mons[x.slot]:null;
  const st=k==='a'?(K.offStat(DC.mid)||'atk'):(K.defStat(DC.mid)||'def');
  if(v==='min'){x.nature='serious';x.sp=dcZero();}
  else if(v==='max'){const plus=(Object.entries(D.natures).find(([,n])=>n.plus===st&&n.minus!==st)||['serious'])[0];x.nature=plus;x.sp=dcZero();x.sp[st]=32;if(k==='d')x.sp.hp=32;else x.sp.spe=32;}
  else{const rep=bm?oppRepSet(bm,inferOf(bm)):null,std=rep||CF.stdSet(x.species);x.nature=std.nature;x.sp=Object.assign(dcZero(),std.sp||{});}
  x.preset=v;dcSave();dcRender();}
document.addEventListener('click',ev=>{
  if(ev.target===$('dcalc')){closeLayer('dcalc');return;}
  const el=ev.target.closest('[data-act]');if(!el)return;const a=el.dataset.act;if(!/^dc/.test(a))return;
  if(a==='dcalc'){openDcalc({dir:el.dataset.dir||null,id:el.dataset.id||null});return;}
  if(a==='dcclose'){closeLayer('dcalc');return;}
  // AIに聞くの答えから: 2匹と技で開く(自分のパーティ・相手の6匹にいればその型、いなければよくある型)
  if(a==='dcalcq'){const sideOf=sid=>{const i=S.team.findIndex(t=>t&&(t.species===sid||t.mega===sid));if(i>=0){const x=dcMine(i);if(x&&sp(sid).mega&&x.species!==sid){x.species=sid;x.ability=sp(sid).ab[0];}return x;}
      const B=S.battle,ops=B?B.op.mons.map(m=>m.species):(S.opp6||[]),j=ops.findIndex(x=>x===sid||(sp(x)||{}).base===(sp(sid)||{}).base);if(j>=0){const x=dcOpp(j);if(x&&x.species!==sid&&sp(sid)){x.species=sid;}return x;}return dcFree(sid);};
    const A0=sideOf(el.dataset.a),B0=sideOf(el.dataset.b);if(!A0||!B0)return;const mid=el.dataset.id||A0.moves.find(m=>D.moves[m]&&D.moves[m].cat!=='Status');if(mid&&!A0.moves.includes(mid))A0.moves.push(mid);
    DC={a:A0,d:B0,mid,f:{weather:'',terrain:'',gravity:false,crit:false,scr:{}}};dcSave();dcRender();closeLayer('chat');openLayer('dcalc');return;}
  if(!DC)return;
  const k=el.dataset.k;
  if(a==='dcswap'){const t=DC.a;DC.a=DC.d;DC.d=t;if(!DC.a.moves.includes(DC.mid))DC.mid=DC.a.moves.find(m=>D.moves[m]&&D.moves[m].cat!=='Status')||DC.a.moves[0]||DC.mid;
    const sc=DC.f.scr||{};if(S.battle&&DC.ctx==='battle'){const c=DC.d.who==='me'?S.battle.me.conds:S.battle.op.conds;DC.f.scr={reflect:!!c.reflect,lightscreen:!!c.lightscreen,auroraveil:!!c.auroraveil};}else DC.f.scr=sc;
    dcSave();dcRender();}
  else if(a==='dcreset'){const b=dcFromBattle(DC.a.who==='op'?'op':'me',DC.mid);if(b){DC=b;dcSave();dcRender();}}
  else if(a==='dcmove'){DC.mid=el.dataset.id;dcSave();dcRender();}
  else if(a==='dcmoves'){const x=DC.a;openSheet('技を選ぶ',moveItems(sp(x.base).pool||[],x.species),m=>{if(!x.moves.includes(m))x.moves.push(m);DC.mid=m;dcSave();dcRender();});}
  else if(a==='dcpick')dcPick(k);
  else if(a==='dcpreset')dcPreset(k,el.dataset.v);
  else if(a==='dcboost'){const x=DC[k],s=el.dataset.s;x.boosts=x.boosts||{};x.boosts[s]=Math.max(-6,Math.min(6,(x.boosts[s]||0)+(+el.dataset.d)));dcSave();dcRender();}
  else if(a==='dchpfull'){DC[k].hp=1;dcSave();dcRender();}
});
