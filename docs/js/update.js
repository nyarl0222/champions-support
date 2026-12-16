// 新しい版の確かめと切り替え
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 更新 ----------
// アプリは一度入れれば入れ直す必要はない。開いたとき・戻ってきたときに新しい版がないかを確かめ、
// あれば裏で受け取って、入力中でなければそのまま切り替える(対戦の記録やパーティは端末に残る)。
let REG=null,pendingUpdate=false,manualCheck=false;
function toast(html,ms){if(DRY)return;const old=$('toast');if(old)old.remove();document.body.insertAdjacentHTML('beforeend',`<div class="toast" id="toast" role="status">${html}</div>`);const t=$('toast');if(ms)setTimeout(()=>t.remove(),ms);}
// データの古さ(日)。更新が止まっていたら知らせる
const dataAgeDays=()=>{const u=D&&D.meta&&D.meta.updated;if(!u)return 0;const t=Date.parse(String(u).replace(' ','T'));return Number.isFinite(t)?(Date.now()-t)/864e5:0;};
let OLD_TOLD=false;
function showVersion(busy){
  const d=D&&D.meta&&D.meta.updated?D.meta.updated.slice(5,10).replace('-','/'):'',off=navigator.onLine===false,age=dataAgeDays(),old=age>7;
  $('fmt').textContent=busy?'更新を確認中…':(off?'オフライン ・ ':'')+(D&&D.meta&&D.meta.formatName?D.meta.formatName.replace('シングル ',''):'シングル')+(d?' ・ '+d:'');
  $('ver').classList.toggle('busy',!!busy);$('ver').classList.toggle('off',off);$('ver').classList.toggle('old',old&&!off);
  $('ver').setAttribute('aria-label',`${off?'電波がありません(この端末の中のデータで動いています)。':''}データの日付 ${d}${old?`(${Math.floor(age)}日前)`:''}。押すと更新を確かめます`);
  if(old&&!busy&&!OLD_TOLD&&S){OLD_TOLD=true;setTimeout(()=>toast(`データが${Math.floor(age)}日前のままです。${off?'電波のある所で開くと':'右上を押すと'}新しいデータを確かめます`,4500),1500);}
}
addEventListener('online',()=>{if(D)showVersion();});addEventListener('offline',()=>{if(D)showVersion();});
// 対戦の途中(両方にまだ動けるポケモンがいる)は切り替えない。終わってから、または別の画面に移ってから切り替える
const inBattleNow=()=>{const B=S&&S.battle;return !!B&&!B.sample&&(location.hash==='#battle'||!location.hash)&&B.op.active!=null&&B.me.mons.some(m=>m.hp>0)&&B.op.mons.some(m=>m.hp>0);};
const safeToReload=()=>!anyLayer()&&!inBattleNow()&&!(document.activeElement&&/INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName));
function applyUpdate(){try{sessionStorage.setItem('justUpdated','1');}catch(e){}try{flushSave();}catch(e){}location.reload();}
function applyPendingUpdate(){if(pendingUpdate&&safeToReload())applyUpdate();}
function onNewVersion(){
  pendingUpdate=true;showVersion(false);
  if(inBattleNow()&&!manualCheck)return;   // 対戦が終わってから切り替える(1分ごとに確かめる)
  if(safeToReload()&&document.visibilityState==='visible'&&!manualCheck)return applyUpdate();
  toast('新しい版を受け取りました<button data-act="updnow">今すぐ切り替える</button>');
}
async function checkUpdate(manual){
  if(!REG){if(manual)toast('この画面では更新を確かめられません',2500);return;}
  manualCheck=!!manual;if(manual)showVersion(true);
  try{await REG.update();}catch(e){if(manual){showVersion(false);toast('電波がないので確かめられませんでした',2500);}return;}
  if(manual&&!pendingUpdate&&!REG.installing&&!REG.waiting){showVersion(false);toast('最新の版です',2000);}
}
if('serviceWorker' in navigator){
  navigator.serviceWorker.register('sw.js',{updateViaCache:'none'}).then(r=>{REG=r;
    r.addEventListener('updatefound',()=>{if(navigator.serviceWorker.controller)showVersion(true);});
  }).catch(()=>{});
  // 新しい版の準備ができて切り替わった
  let had=!!navigator.serviceWorker.controller;
  navigator.serviceWorker.addEventListener('controllerchange',()=>{if(had)onNewVersion();had=true;});
  setInterval(()=>{if(pendingUpdate&&document.visibilityState==='visible')applyPendingUpdate();},60000);
  document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='visible'){checkUpdate(false);applyPendingUpdate();if(location.hash==='#battle'||(!location.hash&&S&&S.battle))keepAwake(!!(S&&S.battle));}});
}
try{if(sessionStorage.getItem('justUpdated')){sessionStorage.removeItem('justUpdated');setTimeout(()=>toast('最新の版に更新しました'+(D&&D.meta&&D.meta.updated?`(データ ${D.meta.updated.slice(5,10).replace('-','/')})`:''),3500),800);}}catch(e){}
