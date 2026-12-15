// 設定・画面が消えないようにする・画面の切り替え
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 設定(文字の大きさ・テーマ・画面・振動) ----------
const PKEY='champions-support-prefs';
let PREF={size:'n',theme:'auto',wake:true,buzz:true,hpTol:'exact',v:2};
// チャンピオンズは相手のHPが%で見えるので、「ぴったり」を既定にする(前の版の既定「だいたい」から切り替える)
try{const saved=JSON.parse(localStorage.getItem(PKEY)||'{}');if(!saved.v){delete saved.hpTol;saved.v=2;}Object.assign(PREF,saved);}catch(e){}
function applyPrefs(){
  const r=document.documentElement;r.classList.toggle('big',PREF.size==='l');
  if(PREF.theme==='auto')delete r.dataset.theme;else r.dataset.theme=PREF.theme;
  document.querySelectorAll('meta[name=theme-color]').forEach(m=>{const dark=PREF.theme==='dark'||(PREF.theme==='auto'&&/dark/.test(m.media));m.content=PREF.theme==='light'?'#eef0f4':dark?'#08090b':'#eef0f4';});
}
applyPrefs();
function openSettings(){
  formKind='settings';$('fmT').textContent='設定';
  const opt=(k,v,label)=>`<button class="chip ${PREF[k]===v?'on':''}" data-act="pref" data-k="${k}" data-v="${v}">${label}</button>`;
  $('fmB').innerHTML=`<div class="frm">
   <div class="optrow"><b>文字の大きさ</b><div class="chips">${opt('size','n','標準')}${opt('size','l','大きめ')}</div></div>
   <div class="optrow"><b>画面の色</b><div class="chips">${opt('theme','auto','スマホの設定に合わせる')}${opt('theme','light','ライト')}${opt('theme','dark','ダーク')}</div></div>
   <div class="optrow"><b>相手のHPの入れ方</b><div class="chips">${opt('hpTol','exact','ぴったり(%を見て入れる)')}${opt('hpTol','rough','だいたい')}</div><p class="note" style="margin:0">型の推定で、入れたHPにどれだけ幅を持たせるかです。「ぴったり」は±1%(%の切り捨て・四捨五入のずれ分)、「だいたい」は±3%。</p></div>
   <div class="optrow"><b>対戦の画面</b><div class="chips">${opt('wake',true,'画面を消さない')}${opt('wake',false,'ふつう')}</div></div>
   <div class="optrow"><b>押したときの振動</b><div class="chips">${opt('buzz',true,'あり')}${opt('buzz',false,'なし')}</div></div>
   <p class="note">版: ${esc((D.meta&&D.meta.updated||'').slice(0,10))} のデータ ・ 上位勢と同じ行動を選べた割合 ${Math.round(D.valTop1*100)}%</p></div>`;
  openLayer('form');
}
// ---------- 対戦の画面では画面が消えないようにする ----------
let wake=null;
async function keepAwake(on){on=on&&PREF.wake;try{if(on&&!wake&&'wakeLock' in navigator&&document.visibilityState==='visible'){wake=await navigator.wakeLock.request('screen');wake.addEventListener('release',()=>{wake=null;});}else if(!on&&wake){const w=wake;wake=null;await w.release();}}catch(e){wake=null;}}
// ---------- 画面の切り替え ----------
const VIEWS=['party','pick','battle'];
function show(){const h=location.hash.slice(1),v=VIEWS.includes(h)?h:(S.battle?'battle':'pick');
  for(const x of VIEWS)$('v-'+x).classList.toggle('on',x===v);
  for(const a of $('tabs').querySelectorAll('a'))a.classList.toggle('on',a.getAttribute('href')==='#'+v);
  // 対戦中は「対戦」のタブに印をつける
  const live=!!S.battle&&!S.battle.sample&&!S.battle.over;$('tabs').querySelector('a[href="#battle"]').classList.toggle('live',live);
  if(v==='party')renderParty();if(v==='pick')renderPick();if(v==='battle')renderBattle();
  keepAwake(v==='battle'&&!!S.battle);}
function rerender(){save();show();}
