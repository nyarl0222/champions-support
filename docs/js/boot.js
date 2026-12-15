// 起動(データとモデルを読み込んで、最初の画面を出す。いちばん最後に読む)
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 起動 ----------
(async()=>{
  try{
    D=await getJSON('data.json','ポケモンのデータ');
    const M=await getJSON('models.json','学習済みモデル');
    E=new Engine(D,M);K=new DmgCalc(SmogonCalc,D);CF=new CalcFeat(K,D);X=new Explainer(D,E,K,CF);RU=new Rules(D,RULE_HOOKS);AN=new Analysis(D,CF,K);
  }catch(e){$('load').textContent='読み込みに失敗しました。ページを開き直してください。('+e.message+')';return;}
  $('load').remove();
  showVersion();
  S=load();
  if(!S){S={team:sampleTeam(),opp6:SAMPLE_OPP.slice(),sampleOpp:true,pick:null,battle:null};const r=pickResult();S.pick={sel:r.top,lead:r.lead,auto:true};sampleBattle();save();}
  readTeamHash();
  show();showVersion();
})();
// 選んである印(.on)のついたボタンは、読み上げでも「選択中」と分かるようにする(画面を描き直すたびに合わせる)
const syncPressed=root=>{for(const b of (root||document).querySelectorAll('button.chip,button.pk'))b.setAttribute('aria-pressed',b.classList.contains('on')||b.classList.contains('sel')?'true':'false');};
try{new MutationObserver(ms=>{let t=false;for(const m of ms)if(m.addedNodes.length&&!(m.target.classList&&m.target.classList.contains('tmr'))){t=true;break;}if(t)syncPressed();}).observe(document.body,{childList:true,subtree:true});}catch(e){}
// 思わぬエラーが起きても、入力を保存して知らせる(10秒に1回まで)
let ERR_AT=0;
function onAppError(e){try{if(S){
    // 最近のエラーを5件まで残す(設定の画面に出して、知らせるときに使えるように)
    const m=e&&(e.message||(e.reason&&(e.reason.message||String(e.reason))))||'不明';S.errLog=(S.errLog||[]).concat({at:Date.now(),m:String(m).slice(0,160),v:view&&view()}).slice(-5);save();}}catch(x){}
  const now=Date.now();if(now-ERR_AT<10000||!D||!S)return;ERR_AT=now;
  try{toast('うまく動かないところがありました。入力は保存してあります。おかしいときは「1つ戻す」か、開き直してください',5000);}catch(x){}}
addEventListener('error',e=>onAppError(e));addEventListener('unhandledrejection',e=>onAppError(e));
