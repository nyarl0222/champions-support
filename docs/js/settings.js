// 設定・画面が消えないようにする・画面の切り替え
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 設定(文字の大きさ・テーマ・画面・振動) ----------
const PKEY='champions-support-prefs';
let PREF={size:'n',theme:'auto',wake:true,buzz:true,hpTol:'exact',rl:'std',v:2};
// 自己対戦の勝率モデルを、おすすめの点数にどれだけ入れるか(標準 1・控えめ 1/4・使わない 0)
const rlScale=()=>PREF.rl==='low'?0.25:PREF.rl==='off'?0:1;
// チャンピオンズは相手のHPが%で見えるので、「ぴったり」を既定にする(前の版の既定「だいたい」から切り替える)
try{const saved=JSON.parse(localStorage.getItem(PKEY)||'{}');if(!saved.v){delete saved.hpTol;saved.v=2;}Object.assign(PREF,saved);}catch(e){}
function applyPrefs(){
  const r=document.documentElement;r.classList.toggle('big',PREF.size==='l');
  if(PREF.theme==='auto')delete r.dataset.theme;else r.dataset.theme=PREF.theme;
  document.querySelectorAll('meta[name=theme-color]').forEach(m=>{const dark=PREF.theme==='dark'||(PREF.theme==='auto'&&/dark/.test(m.media));m.content=PREF.theme==='light'?'#eef0f4':dark?'#08090b':'#eef0f4';});
}
applyPrefs();
// 学習の状態(上位勢まね・毎晩の自己対戦のモデルを、いま使っているか)
// 保存の使用量(この端末のブラウザの保存場所。戦績・「1つ戻す」の控え・設定)
function storageUse(){let n=0;try{for(let i=0;i<localStorage.length;i++){const k=localStorage.key(i);n+=(k.length+(localStorage.getItem(k)||'').length)*2;}}catch(e){}
  const kb=Math.round(n/1024);setTimeout(()=>{try{navigator.storage&&navigator.storage.estimate&&navigator.storage.estimate().then(x=>{const el=$('storageUse');if(el&&x&&x.usage)el.textContent=`このアプリのデータ 約${kb}KB(戦績${(S.records||[]).length}件・「1つ戻す」の控え${(S.hist||[]).length}個)。ブラウザ全体で ${Math.round(x.usage/1048576)}MB 使用中`;});}catch(e){}},50);
  return `このアプリのデータ 約${kb}KB(戦績${(S.records||[]).length}件・「1つ戻す」の控え${(S.hist||[]).length}個)`;}
function learnState(){const a=[],rl=D.rl,ad=D.adv,d=x=>x?String(x).slice(5,10).replace('-','/'):'';
  a.push(`上位勢まね: 同じ行動を当てた割合 ${Math.round((D.valTop1||0)*100)}%${D.meta&&D.meta.updated?`(${d(D.meta.updated)} 学習)`:''}`);
  if(rl)a.push(rl.w>0?`自己対戦の勝率モデル: 使っている(版${rl.version||'-'}${rl.updated?`・${d(rl.updated)}`:''})`:'自己対戦の勝率モデル: 使っていない(使わない方が勝てたため)');
  if(rl&&rl.vsBase&&rl.vsBase.games)a.push(`勝率モデルなしとの対戦: ${Math.round(rl.vsBase.winA*1000)/10}% ±${Math.round(rl.vsBase.se*1000)/10}(${rl.vsBase.games}戦)`);
  a.push(ad&&ad.w>0?`行動の差のモデル: 使っている${ad.updated?`(${d(ad.updated)})`:''}`:'行動の差のモデル: 使っていない');
  if(D.pick&&D.pick.team)a.push(`選出の勝率モデル: ${pickModelNote()?'夜の分析のパーティ用(いまのパーティとは違う)':'いまのパーティ用'}`);
  return a.map(esc).join('<br>');}
function openSettings(){
  formKind='settings';$('fmT').textContent='設定';
  const opt=(k,v,label)=>`<button class="chip ${PREF[k]===v?'on':''}" data-act="pref" data-k="${k}" data-v="${v}">${label}</button>`;
  $('fmB').innerHTML=`<div class="frm">
   <div class="optrow"><b>文字の大きさ</b><div class="chips">${opt('size','n','標準')}${opt('size','l','大きめ')}</div></div>
   <div class="optrow"><b>画面の色</b><div class="chips">${opt('theme','auto','スマホの設定に合わせる')}${opt('theme','light','ライト')}${opt('theme','dark','ダーク')}</div></div>
   <div class="optrow"><b>相手のHPの入れ方</b><div class="chips">${opt('hpTol','exact','ぴったり(%を見て入れる)')}${opt('hpTol','rough','だいたい')}</div><p class="note" style="margin:0">型の推定で、入れたHPにどれだけ幅を持たせるかです。「ぴったり」は±1%(%の切り捨て・四捨五入のずれ分)、「だいたい」は±3%。</p></div>
   <div class="optrow"><b>自己対戦の勝率モデル</b><div class="chips">${opt('rl','std','標準')}${opt('rl','low','控えめ')}${opt('rl','off','使わない')}</div><p class="note" style="margin:0">おすすめの点数に、毎晩の自己対戦で学んだ勝率の見込みをどれだけ入れるかです。「標準」は自己対戦でいちばん勝てた重み(いまは${D&&D.rl&&D.rl.w>0?D.rl.w:0})、「控えめ」はその4分の1。自己対戦の相手はボットなので、交代を読んで咎めてくる人間相手だと、交代を選びすぎることがあります。</p></div>
   <div class="optrow"><b>対戦の画面</b><div class="chips">${opt('wake',true,'画面を消さない')}${opt('wake',false,'ふつう')}</div></div>
   <div class="optrow"><b>押したときの振動</b><div class="chips">${opt('buzz',true,'あり')}${opt('buzz',false,'なし')}</div></div>
   <div class="optrow"><b>保存の使用量</b><p class="note" style="margin:0" id="storageUse">${storageUse()}</p></div>
   <div class="optrow"><b>学習の状態</b><p class="note" style="margin:0">${learnState()}</p></div>
   ${(S.errLog||[]).length?`<div class="optrow"><b>最近のエラー</b><p class="note" style="margin:0">${S.errLog.slice().reverse().map(x=>esc(new Date(x.at).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})+' '+(x.v||'')+': '+x.m)).join('<br>')}</p><div class="chips"><button class="chip" data-act="errclear">消す</button></div></div>`:''}
   <div class="optrow"><b>使い方の案内</b><div class="chips"><button class="chip" data-act="guideagain">選出・対戦・ターンの結果の案内を、もう一度出す</button></div></div>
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
  for(const a of $('tabs').querySelectorAll('a')){const on=a.getAttribute('href')==='#'+v;a.classList.toggle('on',on);if(on)a.setAttribute('aria-current','page');else a.removeAttribute('aria-current');}
  // 対戦中は「対戦」のタブに印をつける
  const live=!!S.battle&&!S.battle.sample&&!S.battle.over;$('tabs').querySelector('a[href="#battle"]').classList.toggle('live',live);
  // 描画で思わぬエラーが起きても白い画面にしない(エラーは記録して、戻す手段を出す)
  try{if(v==='party')renderParty();if(v==='pick')renderPick();if(v==='battle')renderBattle();}
  catch(e){console.error(e);try{onAppError({message:'画面の表示: '+(e&&e.message||e)});}catch(x){}const el=$('v-'+v);if(el)el.innerHTML=`<div class="empty"><h2>表示できませんでした</h2><p class="note">入力した内容は残っています。「1つ戻す」で直前の状態に戻すか、ほかのタブを開いてから戻ってください。</p><div class="row" style="justify-content:center"><button class="btn sm" data-act="undo">1つ戻す</button><button class="btn sm" data-act="reloadapp">読み込み直す</button></div></div>`;}
  keepAwake(v==='battle'&&!!S.battle);}
function rerender(){save();show();}
