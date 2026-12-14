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
  show();
})();
