// 対戦の開始・進行・結果と戦績
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 対戦の開始・進行 ----------
function startBattle(sample){
  const p=S.pick,order=[p.lead].concat(p.sel.filter(i=>i!==p.lead));
  S.battle={turn:1,durV:2,weather:null,terrain:null,trickroom:false,sample:!!sample,
    me:{mons:order.map((slot,i)=>Object.assign(freshMon(S.team[slot].species),{slot,seen:i===0})),active:0,conds:{}},
    op:{mons:S.opp6.filter(Boolean).map(s=>freshMon(s)),active:null,conds:{}}};
  // 相手の選出の予想(先発・控えを選ぶときに、ありそうな順に並べる)。並びは S.opp6 の入っている順と同じ
  try{const r=oppPickResult();if(r)S.battle.opPred=S.battle.op.mons.map((m,i)=>({lead:r.lead[i]||0,bring:r.bring[i]||0}));}catch(e){}
  S.battle.turnAt=S.battle.startAt=Date.now();S.turnDraft=null;
}
function sampleBattle(){
  startBattle(true);const B=S.battle;B.turn=3;
  const oi=B.op.mons.findIndex(m=>m.species==='garchomp');
  if(oi>=0){B.op.active=oi;Object.assign(B.op.mons[oi],{seen:true,hp:.55,turns_in:3,moves:['earthquake'],last_move:'earthquake'});}
  Object.assign(B.me.mons[0],{hp:.62,turns_in:3});
}
// 「1つ戻す」の控え。tag をつけた手直し(能力変化のボタンを続けて押すなど)は、4秒以内なら1つにまとめる
function pushHist(tag){const B=S.battle;if(!B)return;const now=Date.now();
  if(tag&&S.histTag===tag&&now-(S.histAt||0)<4000){S.histAt=now;return;}
  S.histTag=tag||null;S.histAt=now;S.hist=(S.hist||[]).concat(JSON.stringify(B)).slice(-20);REDO=[];}
// 1つ戻す。戻した分は「やり直す」(redo)で戻せる(対戦の結果を記録したあとの状態は、戻すと記録を消すので、やり直せない)。
// やり直しの控えは端末に保存しない
let REDO=[];
function undo(){if(!S.hist||!S.hist.length)return null;S.histTag=null;const B=S.battle;
  if(B&&B.recId)S.records=(S.records||[]).filter(r=>r.id!==B.recId);
  REDO=B&&!B.recId?REDO.concat(JSON.stringify(B)).slice(-20):[];
  S.battle=JSON.parse(S.hist.pop());return{from:B?B.turn:null,to:S.battle.turn};}
function redo(){if(!REDO.length||!S.battle)return false;S.hist=(S.hist||[]).concat(JSON.stringify(S.battle)).slice(-20);S.battle=JSON.parse(REDO.pop());S.histTag=null;return true;}

// ---------- 対戦の結果(シングルは3対3: どちらかの3匹が全部倒れたら終わり) ----------
const BRING=3;
const opShown=B=>B.op.mons.filter(m=>m.seen);
// 相手が次に出せるポケモン: 3匹がもう見えていれば、その中で倒れていないものだけ
const opCanCome=(B,m)=>m.hp>0&&(m.seen||opShown(B).length<BRING);
function battleOver(B){
  if(!B||B.sample)return null;
  const opDown=B.op.mons.filter(m=>m.seen&&m.hp<=0).length,meDown=B.me.mons.filter(m=>m.hp<=0).length;
  if(meDown>=BRING&&opDown>=BRING)return 'draw';
  return opDown>=BRING?'win':meDown>=BRING?'lose':null;
}
function makeRecord(B,result,auto){
  const r2=x=>Math.round(x*100)/100;
  return {id:B.recId||('r'+Date.now().toString(36)+Math.random().toString(36).slice(2,5)),at:new Date().toISOString(),result,auto:!!auto,turns:B.turn,
    fmt:(D.meta||{}).formatName||'',data:(D.meta||{}).updated||'',rl:D.rl?D.rl.version:null,
    team:S.team.map(t=>t.species),
    my:B.me.mons.map(m=>({s:S.team[m.slot].species,mega:m.mega?m.species:null,hp:r2(m.hp),out:!!m.seen})),
    op6:S.opp6.filter(Boolean),opLead:B.opLead||null,
    op:opShown(B).map(m=>({s:m.base||m.species,mega:m.mega?m.species:null,hp:r2(m.hp),moves:m.moves.slice(),item:m.item||null,ability:m.ability||null})),
    kos:B.op.mons.filter(m=>m.seen&&m.hp<=0).length,lost:B.me.mons.filter(m=>m.hp<=0).length,dec:(B.dec||[]).slice(-40),first:firstKO(B),pred:predScore(B),
    // 対戦の時間(秒)と、流れ(あとで見返せるように、短い文で最後の60行)
    dur:B.startAt?Math.round((Date.now()-B.startAt)/1000):null,log:(B.log||[]).slice(-60).map(e=>[e.t,String(e.s||'').slice(0,120)]),memo:(((S.records||[]).find(x=>x.id===B.recId))||{}).memo||''};
}
// 相手の予想が当たったか: 先発(いちばんありそうなもの)、選出(上位3匹のうち出てきた数)、行動(ターンごとの1位)
function predScore(B){const pr=B.opPred;if(!pr)return B.predAct?{act:B.predAct}:null;const ix=B.op.mons.map((_,i)=>i);
  const lead=ix.reduce((a,i)=>(pr[i]&&pr[i].lead)>(pr[a]&&pr[a].lead)?i:a,0),top3=ix.slice().sort((a,b)=>(pr[b]?pr[b].bring:0)-(pr[a]?pr[a].bring:0)).slice(0,3);
  return{lead:B.opLead?B.op.mons[lead].species===B.opLead:null,bring:opShown(B).length>=3?top3.filter(i=>B.op.mons[i].seen).length:null,act:B.predAct||null};}
// 先に1匹倒したのはどちらか('me' = 自分が先に倒した、'op' = 先に倒された)。対戦の流れの記録から
function firstKO(B){for(const e of B.log||[]){const t=e.s||'';if(/たおされた/.test(t))return 'op';if(/たおした/.test(t))return 'me';}return null;}
function saveRecord(result,auto){const B=S.battle;const r=makeRecord(B,result,auto);B.recId=r.id;B.recDeleted=false;S.records=(S.records||[]).filter(x=>x.id!==r.id).concat(r).slice(-300);askPersist();return r;}
// 戦績はこの端末の中だけにあるので、ブラウザに「消さないで」と頼む(空き容量が少ないときに、ブラウザが勝手に消さないように)
function askPersist(){try{if(navigator.storage&&navigator.storage.persist&&!S.persistAsked){S.persistAsked=true;navigator.storage.persist().then(ok=>{S.persisted=!!ok;save();}).catch(()=>{});}}catch(e){}}
// 書き出していない戦績が10戦以上たまったら、控えを書き出すように知らせる
function backupNote(){const n=(S.records||[]).length,last=S.backupAt||0,since=(S.records||[]).filter(r=>String(r.at||'')>(S.backupAtIso||'')).length;
  if(n<10||since<10)return '';
  return `<p class="warn">書き出していない戦績が${since}戦あります。戦績はこの端末の中だけにあるので、ブラウザのデータを消すと消えます。「夜の分析用に書き出す」で控えをとっておくと安心です。</p>`;}
const RES_JA={win:'勝ち',lose:'負け',draw:'引き分け'};
function renderResult(B){
  const r=(S.records||[]).find(x=>x.id===B.recId),res=B.over,w=res==='win';
  const mine=B.me.mons.map(m=>`<span class="chip ${m.hp<=0?'dead':''}">${esc(nm(m.species))}${m.hp<=0?' ✕':''}</span>`).join('');
  const ops=opShown(B).map(m=>`<span class="chip ${m.hp<=0?'dead':''}">${esc(nm(m.species))}${m.hp<=0?' ✕':''}</span>`).join('')||'<span class="note">-</span>';
  const why=B.overManual?'(手で終えた対戦)':res==='win'?'相手の3匹をすべて倒しました。':res==='lose'?'自分の3匹がすべて倒れました。':'';
  $('mbar').innerHTML='';
  $('recs').innerHTML=`<div class="hero" style="--tc:${w?'var(--ok)':res==='lose'?'var(--acc)':'var(--sub)'}"><div class="hrow"><span>対戦終了</span><span>ターン ${B.turn}</span></div>
    <div class="hn">${RES_JA[res]||res}${w?'!':''}</div><p class="note" style="margin:4px 0 8px">${why}</p>
    <div class="note" style="margin:0 0 4px">自分</div><div class="chips">${mine}</div>
    <div class="note" style="margin:8px 0 4px">相手</div><div class="chips">${ops}</div>
    ${resultExtras(B,r)}
    <p class="note" style="margin:10px 0 0">${r?'この対戦を戦績に記録しました。':'この対戦は記録していません。'}</p>
    <div class="ha"><button class="btn pri big" data-act="nextgame">次の対戦へ</button></div>
    <div class="row" style="margin-top:8px">${res!=='draw'?`<button class="btn sm" data-act="flipres">${w?'負け':'勝ち'}に直す</button>`:`<button class="btn sm" data-act="setres" data-v="win">勝ちにする</button><button class="btn sm" data-act="setres" data-v="lose">負けにする</button>`}
    <button class="btn sm" data-act="undo" ${(S.hist||[]).length?'':'disabled'}>1つ戻す</button>${r?'<button class="btn sm" data-act="delrec">記録を消す</button>':'<button class="btn sm" data-act="saverec">記録する</button>'}</div></div>${reviewBox(B)}${recordsBox()}`;
}
// 対戦の結果の画面に足すもの: 時間・倒した/倒された順・相手の予想の当たり・前にも当たった相手
const durTxt=s=>s==null?'':s>=60?`${Math.floor(s/60)}分${s%60?String(s%60).padStart(2,'0')+'秒':''}`:`${s}秒`;
function resultExtras(B,r){const L=[];
  if(B.startAt)L.push(`対戦の時間: ${durTxt(Math.round((Date.now()-B.startAt)/1000))}`);
  const ko=(B.log||[]).filter(e=>/たおした|たおされた/.test(e.s||'')).map(e=>`ターン${e.t}: ${String(e.s).slice(0,80)}`).slice(0,8);
  const ps=predScore(B);if(ps){const a=[];if(ps.lead!=null)a.push(`先発 ${ps.lead?'当たり':'はずれ'}`);if(ps.act&&ps.act[1])a.push(`行動 ${ps.act[0]}/${ps.act[1]}ターン`);if(a.length)L.push('相手の予想: '+a.join('・'));}
  const same=(S.records||[]).filter(x=>x.id!==(r&&r.id)&&x.op6&&S.opp6.filter(Boolean).filter(s=>x.op6.includes(s)).length>=5);
  if(same.length){const w=same.filter(x=>x.result==='win').length;L.push(`ほぼ同じ相手の6匹と前にも ${same.length}回 当たっています(${w}勝${same.length-w}敗)`);}
  return (L.length?`<p class="note" style="margin:8px 0 0">${L.map(esc).join('<br>')}</p>`:'')+(ko.length?`<details class="info" style="margin-top:6px"><summary>倒した・倒された順</summary><p class="note" style="margin:4px 0 0">${ko.map(esc).join('<br>')}</p></details>`:'');}
// 振り返り: この対戦で、おすすめ1位と違う行動をしたターン
function reviewBox(B){
  const dec=(B.dec||[]).filter(d=>!d.forced||d.rank>1);if(!dec.length)return '';
  const diff=dec.filter(d=>d.rank>1),n=dec.length;
  return `<div class="box"><h3>振り返り</h3><p style="margin:0 0 6px;font-size:14px">おすすめ1位を選んだターン <b>${n-diff.length}/${n}</b></p>
    ${diff.length?diff.map(d=>`<div class="thr"><span>ターン${d.t}${d.forced?'(交代先)':''}</span><span>おすすめ <b>${esc(d.top)}</b> → 選んだのは <b>${esc(d.pick)}</b> <small class="note">${d.rank}番目・${Math.round(d.p*100)}%</small></span></div>`).join('')+'<p class="note">おすすめと違う行動が悪いとは限りません(相手の型や読みは、あなたの方がよく分かっていることもあります)。負けた対戦で、ここに分かれ目がなかったかを見てください。</p>':'<p class="note">すべてのターンで、おすすめ1位を選びました。</p>'}</div>`;
}
// 戦績を書き出す(クリップボードへ。できなければファイル)
function exportRecords(){
  const txt=JSON.stringify({app:'champions-support',exported:new Date().toISOString(),format:(D.meta||{}).formatName||'',records:S.records||[]});
  const file=()=>{try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download='champions-records.json';document.body.appendChild(a);a.click();a.remove();toast('戦績をファイルに書き出しました',3000);}catch(e){toast('書き出せませんでした',3000);}};
  if(navigator.clipboard&&navigator.clipboard.writeText)navigator.clipboard.writeText(txt).then(()=>toast('戦績をコピーしました。Claude に貼り付けると分析できます',3500),file);else file();
}
// 戦績: 勝率(目標70%)、先発別・選んだポケモン別・相手のポケモン別、おすすめ1位を選んだ割合
const GOAL=0.7;
function recordsBox(){
  const all=S.records||[],R=all.filter(r=>r.result==='win'||r.result==='lose');
  if(!R.length)return `<div class="box"><h3>戦績</h3><p class="note">対戦が終わると(どちらかの3匹がすべて倒れたら)、ここに自動で記録されます。降参・時間切れのときは、対戦画面の「終える」から記録できます。</p></div>`;
  const W=x=>x.filter(r=>r.result==='win').length,n=R.length,w=W(R),last=R.slice(-20);
  const agg=keyFn=>{const m={};for(const r of R)for(const k of new Set(keyFn(r).filter(Boolean))){m[k]=m[k]||{n:0,w:0};m[k].n++;if(r.result==='win')m[k].w++;}return Object.entries(m).map(([k,v])=>({k,n:v.n,r:v.w/v.n}));};
  const tbl=(title,rows,fl)=>rows.length?`<h4>${title}</h4>${rows.map(x=>`<div class="thr"><span>${fl?`<button class="tl" data-act="recfilter" data-v="${esc(x.k)}">${esc(nm(x.k))}</button>`:esc(nm(x.k))}</span><b>${pctTxt(x.r)} <small class="note" style="margin:0">${x.n}戦</small></b></div>`).join('')}`:'';
  const mine=agg(r=>r.my.map(x=>x.s)).sort((a,b)=>b.n-a.n);
  const lead=agg(r=>[r.my[0]&&r.my[0].s]).sort((a,b)=>b.n-a.n);
  const tough=agg(r=>r.op.map(x=>x.s)).filter(x=>x.n>=3).sort((a,b)=>a.r-b.r).slice(0,6);
  const dec=R.flatMap(r=>r.dec||[]).filter(d=>!d.forced),follow=dec.length?dec.filter(d=>d.rank===1).length/dec.length:null;
  const rate=w/n,bar=`<div class="meter" style="position:relative;height:12px;margin:6px 0 2px"><i style="width:${(rate*100).toFixed(0)}%;background:${rate>=GOAL?'var(--ok)':'var(--acc)'}"></i><span style="position:absolute;left:${GOAL*100}%;top:-3px;bottom:-3px;border-left:2px dashed var(--ink)"></span></div>`;
  const flt=REC_FILTER?all.filter(r=>(r.op||[]).some(x=>x.s===REC_FILTER)||(r.op6||[]).includes(REC_FILTER)):all;
  const recent=flt.slice(-(REC_ALL?200:10)).reverse().map(r=>`<div class="obs"><button class="recrow" data-act="recopen" data-id="${esc(r.id)}"><b>${RES_JA[r.result]||r.result}</b> ${esc(r.my.map(x=>nm(x.s)).join('・'))} vs ${esc(r.op.map(x=>nm(x.s)).join('・')||'-')} <small class="note" style="margin:0">${r.turns}ターン${r.dur?' ・ '+durTxt(r.dur):''} ・ ${esc(new Date(r.at).toLocaleDateString('ja-JP',{month:'numeric',day:'numeric'}))}${r.memo?' ・ メモあり':''}</small></button><button class="btn sm" data-act="delrecid" data-id="${esc(r.id)}" aria-label="この記録を消す">消す</button></div>`).join('');
  return `<div class="box"><h3>戦績</h3>
    <div class="row" style="justify-content:space-between"><b style="font-size:22px">${pctTxt(rate)}</b><span class="note" style="margin:0">${n}戦 ${w}勝${n-w}敗 ・ 目標 ${pctTxt(GOAL)}${(()=>{let k=0;const e=R[R.length-1].result;for(let i=R.length-1;i>=0&&R[i].result===e;i--)k++;return k>=2?` ・ いま${k}${e==='win'?'連勝':'連敗'}`:'';})()}</span></div>${bar}
    <p class="note" style="margin:4px 0">最近${last.length}戦: ${pctTxt(W(last)/last.length)}${follow!=null?` ・ おすすめ1位を選んだ割合 ${pctTxt(follow)}(${dec.length}回)`:''}</p>
    ${tbl('先発ごとの勝率',lead)}${tbl('選出したポケモンごとの勝率',mine)}${tbl('相手が出してきたポケモン(勝率が低い順・3戦以上。押すと、その対戦だけ出す)',tough,true)}${tbl('相手の先発ごとの勝率(2戦以上)',agg(r=>[r.opLead]).filter(x=>x.n>=2).sort((a,b)=>b.n-a.n).slice(0,6))}${tbl('メガシンカしたポケモンごとの勝率',agg(r=>r.my.filter(x=>x.mega).map(x=>x.s)).sort((a,b)=>b.n-a.n))}${trioBox(R)}${tbl('相手の6匹にいたポケモン(勝率が低い順・3戦以上)',agg(r=>r.op6||[]).filter(x=>x.n>=3).sort((a,b)=>a.r-b.r).slice(0,6),true)}${recStats(R)}
    ${rangeLine(n,w)}${trendBox(R)}${backupNote()}${recDetails(R,tough)}
    <h4>最近の対戦${REC_FILTER?`(${esc(nm(REC_FILTER))}と当たった対戦)`:''}</h4>${REC_FILTER?`<div class="chips"><button class="chip" data-act="recfilter" data-v="">絞り込みをやめる</button></div>`:''}${recent}${flt.length>10?`<div class="chips"><button class="chip" data-act="recall">${REC_ALL?'10件だけ出す':`全部出す(${flt.length}件)`}</button></div>`:''}
    <div class="row" style="margin-top:10px"><button class="btn sm" data-act="exportrec">記録を書き出す</button><button class="btn sm" data-act="exportrecgh">夜の分析用に書き出す</button><button class="btn sm" data-act="exportcsv">表計算用(CSV)</button><button class="btn sm" data-act="importrec">取り込む</button><button class="btn sm" data-act="clearrec">全部消す</button></div>
    <p class="note">記録はこの端末にだけ保存されます。「書き出す」でコピーしたものを貼れば、Claude と一緒に分析できます。「夜の分析用に書き出す」でダウンロードしたファイルを GitHub の pipeline/records に置くと、実際に当たった相手で、夜の自己対戦・パーティの分析・選出の学習をします。「取り込む」で、ほかの端末で書き出した記録をまとめられます。</p></div>`;
}
// 戦績のこまかい数字: 直近の並び・平均ターン数・平均時間・おすすめどおりに選んだ対戦の勝率
let REC_FILTER=null,REC_ALL=false;
function recStats(R){const L=[],avg=a=>a.length?a.reduce((x,y)=>x+y,0)/a.length:null,win=R.filter(r=>r.result==='win'),lose=R.filter(r=>r.result==='lose');
  L.push(`<div class="thr"><span>直近の勝ち負け(右が新しい)</span><b style="letter-spacing:1px">${R.slice(-15).map(r=>r.result==='win'?'○':'●').join('')}</b></div>`);
  const tw=avg(win.map(r=>r.turns)),tl=avg(lose.map(r=>r.turns));if(tw!=null||tl!=null)L.push(`<div class="thr"><span>平均のターン数</span><b>勝ち ${tw!=null?tw.toFixed(1):'-'} ・ 負け ${tl!=null?tl.toFixed(1):'-'}</b></div>`);
  const d=R.map(r=>r.dur).filter(x=>x>0);if(d.length)L.push(`<div class="thr"><span>平均の対戦時間</span><b>${durTxt(Math.round(avg(d)))} <small class="note" style="margin:0">${d.length}戦</small></b></div>`);
  const fol=R.filter(r=>(r.dec||[]).filter(x=>!x.forced).length>=3),all1=fol.filter(r=>(r.dec||[]).filter(x=>!x.forced).every(x=>x.rank===1)),oth=fol.filter(r=>!all1.includes(r));
  if(all1.length>=3&&oth.length>=3)L.push(`<div class="thr"><span>おすすめ1位だけを選んだ対戦 / そうでない対戦</span><b>${pctTxt(all1.filter(r=>r.result==='win').length/all1.length)} / ${pctTxt(oth.filter(r=>r.result==='win').length/oth.length)}</b></div>`);
  return `<h4>こまかい数字</h4>${L.join('')}`;}
// 選出(3匹の組)ごとの勝率(2戦以上)
function trioBox(R){const m={};for(const r of R){const k=r.my.map(x=>x.s).slice().sort().join(',');if(r.my.length!==3)continue;m[k]=m[k]||{n:0,w:0,lead:{}};m[k].n++;if(r.result==='win')m[k].w++;}
  const L=Object.entries(m).filter(([,v])=>v.n>=2).sort((a,b)=>b[1].n-a[1].n).slice(0,6);if(!L.length)return '';
  return `<h4>選出(3匹の組)ごとの勝率</h4>${L.map(([k,v])=>`<div class="thr"><span>${esc(k.split(',').map(nm).join('・'))}</span><b>${pctTxt(v.w/v.n)} <small class="note" style="margin:0">${v.n}戦</small></b></div>`).join('')}`;}
// 1つの対戦の記録を開く(選出・相手・時間・予想の当たり・メモ・流れ)
function openRecord(id){const r=(S.records||[]).find(x=>x.id===id);if(!r)return;formKind='rec';formCtx={recId:id};$('fmT').textContent=`${RES_JA[r.result]||r.result} ・ ${new Date(r.at).toLocaleString('ja-JP',{month:'numeric',day:'numeric',hour:'2-digit',minute:'2-digit'})}`;
  const ps=r.pred||{},line=(a,b)=>`<div class="thr"><span>${a}</span><b>${b}</b></div>`;
  $('fmB').innerHTML=`<div class="frm">${line('自分の選出',esc(r.my.map(x=>nm(x.s)+(x.mega?'(メガ)':'')+(x.hp<=0?' ✕':'')).join('・')))}${line('相手',esc(r.op.map(x=>nm(x.s)+(x.hp<=0?' ✕':'')).join('・')||'-'))}${r.op6&&r.op6.length?line('相手の6匹',esc(r.op6.map(nm).join('・'))):''}
    ${line('ターン数',r.turns)}${r.dur?line('時間',durTxt(r.dur)):''}${ps.lead!=null?line('相手の先発の予想',ps.lead?'当たり':'はずれ'):''}${ps.act&&ps.act[1]?line('相手の行動の予想',`${ps.act[0]}/${ps.act[1]}ターン`):''}
    ${(r.dec||[]).length?line('おすすめ1位を選んだターン',`${r.dec.filter(d=>d.rank===1).length}/${r.dec.length}`):''}
    <label class="note" style="display:block;margin-top:10px">メモ(相手の特徴・反省など)<textarea id="recMemo" rows="3" style="width:100%;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px;font:inherit">${esc(r.memo||'')}</textarea></label>
    <div class="row" style="margin-top:6px"><button class="btn pri sm" data-act="recmemo">メモを保存</button></div>
    ${(r.log||[]).length?`<details class="info" style="margin-top:10px"><summary>この対戦の流れ</summary><p class="note" style="margin:4px 0 0">${r.log.map(([t,s])=>`ターン${t}: ${esc(s)}`).join('<br>')}</p></details>`:'<p class="note">この記録には流れが残っていません(このアプリの前の版の記録)。</p>'}</div>`;
  openLayer('form');}
// 表計算用に書き出す(1行1対戦)
function exportRecordsCSV(){const q=v=>`"${String(v==null?'':v).replace(/"/g,'""')}"`;
  const rows=[['日時','結果','ターン数','時間(秒)','自分の選出','相手','相手の6匹','相手の先発','メモ']].concat((S.records||[]).map(r=>[r.at,RES_JA[r.result]||r.result,r.turns,r.dur||'',r.my.map(x=>nm(x.s)).join('・'),r.op.map(x=>nm(x.s)).join('・'),(r.op6||[]).map(nm).join('・'),r.opLead?nm(r.opLead):'',r.memo||'']));
  const txt='\ufeff'+rows.map(x=>x.map(q).join(',')).join('\n');
  try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'text/csv'}));a.download='champions-records.csv';document.body.appendChild(a);a.click();a.remove();toast('戦績を表計算用(CSV)で書き出しました',3000);}catch(e){toast('書き出せませんでした',2500);}}
// 勝率の幅: 戦数が少ないうちは勝率が大きくぶれるので、95%の幅と、目標以上の見込み(一様な事前分布のベータ分布)
function rangeLine(n,w){
  if(n<3)return '';
  const z=1.96,ph=w/n,den=1+z*z/n,c=(ph+z*z/(2*n))/den,h=z*Math.sqrt(ph*(1-ph)/n+z*z/(4*n*n))/den;
  const lf=[];for(let i=1;i<1000;i++){const x=i/1000;lf.push([x,w*Math.log(x)+(n-w)*Math.log(1-x)]);}
  const mx=Math.max(...lf.map(v=>v[1]));let a=0,t=0;for(const [x,l] of lf){const f=Math.exp(l-mx);t+=f;if(x>=GOAL)a+=f;}
  return `<p class="note" style="margin:2px 0">${tl('本当の勝率の幅')}(95%): ${pctTxt(Math.max(0,c-h))}〜${pctTxt(Math.min(1,c+h))} ・ 目標(${pctTxt(GOAL)})以上の見込み ${pctTxt(t?a/t:0)}</p>`;
}
// くわしい戦績: おすすめどおりの試合とそうでない試合、勝ち方・負け方、パーティ別・月別、苦手な相手への先発
function recDetails(R,tough){
  if(R.length<3)return '';
  const W=L=>L.filter(r=>r.result==='win').length,wl=L=>L.length?`${pctTxt(W(L)/L.length)} <small class="note" style="margin:0">${W(L)}勝${L.length-W(L)}敗</small>`:'-';
  const row=(k,L)=>`<div class="thr"><span>${k}</span><b>${wl(L)}</b></div>`;
  let h='';
  // おすすめ1位どおりに動いた試合と、1回でも1位以外を選んだ試合
  const dv=r=>(r.dec||[]).filter(d=>!d.forced&&d.rank>1).length,withDec=R.filter(r=>(r.dec||[]).some(d=>!d.forced));
  if(withDec.length>=2){const fol=withDec.filter(r=>!dv(r)),dev=withDec.filter(r=>dv(r));
    h+=`<h4>おすすめどおりに動いたか</h4>${row('全部おすすめ1位',fol)}${row('1位以外も選んだ',dev)}`;
    const dl=R.filter(r=>r.result==='lose').flatMap(r=>(r.dec||[]).filter(d=>!d.forced&&d.rank>1));
    if(dl.length)h+=`<p class="note">負けた試合で1位以外を選んだターン: ${dl.slice(-5).map(d=>`${esc(d.pick)}(1位は${esc(d.top)})`).join('、')}</p>`;}
  // 相手の予想が当たった割合(先発・選出・行動)
  const P=R.map(r=>r.pred).filter(Boolean),ld=P.filter(p=>p.lead!=null),br=P.filter(p=>p.bring!=null),ac=P.filter(p=>p.act&&p.act[1]);
  if(ld.length>=2||ac.length>=2){const a=ac.reduce((x,p)=>[x[0]+p.act[0],x[1]+p.act[1]],[0,0]);
    h+=`<h4>相手の予想が当たった割合</h4>${ld.length?`<div class="thr"><span>先発(いちばんありそう)</span><b>${pctTxt(ld.filter(p=>p.lead).length/ld.length)} <small class="note" style="margin:0">${ld.length}戦</small></b></div>`:''}${br.length?`<div class="thr"><span>選出(上位3匹のうち)</span><b>${(br.reduce((x,p)=>x+p.bring,0)/br.length).toFixed(1)}匹 <small class="note" style="margin:0">${br.length}戦</small></b></div>`:''}${a[1]?`<div class="thr"><span>次の行動(1位)</span><b>${pctTxt(a[0]/a[1])} <small class="note" style="margin:0">${a[1]}ターン</small></b></div>`:''}`;}
  // 先に倒したか・倒されたか、負けたときに倒せた数
  const fk=R.filter(r=>r.first);
  if(fk.length>=2)h+=`<h4>勝ち方・負け方</h4>${row('先に1匹倒した試合',fk.filter(r=>r.first==='me'))}${row('先に1匹倒された試合',fk.filter(r=>r.first==='op'))}`;
  const lost=R.filter(r=>r.result==='lose');
  if(lost.length>=2){const c=[0,1,2].map(k=>lost.filter(r=>(r.kos||0)===k).length);h+=`${fk.length>=2?'':'<h4>負け方</h4>'}<p class="note">負けた${lost.length}戦で倒せた数: 0匹 ${c[0]}戦 ・ 1匹 ${c[1]}戦 ・ 2匹(あと1匹) ${c[2]}戦</p>`;}
  // パーティ別・月別
  const grp=f=>{const m=new Map();for(const r of R){const k=f(r);if(!k)continue;if(!m.has(k))m.set(k,[]);m.get(k).push(r);}return [...m.entries()];};
  const teams=grp(r=>(r.team||[]).slice().sort().join());
  if(teams.length>=2)h+=`<h4>パーティ別</h4>${teams.sort((a,b)=>b[1].length-a[1].length).slice(0,5).map(([k,L])=>row(esc(k.split(',').map(nm).join('・')),L)).join('')}`;
  const months=grp(r=>String(r.at||'').slice(0,7));
  if(months.length>=2)h+=`<h4>月別</h4>${months.sort().reverse().slice(0,6).map(([k,L])=>row(esc(k.replace('-','年')+'月'),L)).join('')}`;
  // 苦手な相手に、どの先発で勝てているか
  const tips=tough.slice(0,3).map(t=>{const L=R.filter(r=>(r.op||[]).some(x=>x.s===t.k)),m=new Map();for(const r of L){const k=r.my[0]&&r.my[0].s;if(!k)continue;if(!m.has(k))m.set(k,[]);m.get(k).push(r);}
    const best=[...m.entries()].filter(([,x])=>x.length>=2).sort((a,b)=>W(b[1])/b[1].length-W(a[1])/a[1].length)[0];
    return best&&W(best[1])>0?`<div class="thr"><span>${esc(nm(t.k))}には</span><b>${esc(nm(best[0]))}先発 ${W(best[1])}勝${best[1].length-W(best[1])}敗</b></div>`:'';}).join('');
  if(tips)h+=`<h4>苦手な相手に勝てている先発</h4>${tips}`;
  return h?`<details data-keep="recmore" ${kopen('recmore')}><summary>くわしい戦績</summary>${h}</details>`:'';
}
// 勝率の移り変わり(10戦ごと)。目標の70%に近づいているか
function trendBox(R){
  if(R.length<10)return '';
  const out=[];for(let i=0;i+10<=R.length;i+=10){const L=R.slice(i,i+10);out.push({from:i+1,to:i+10,r:L.filter(x=>x.result==='win').length/10});}
  const rest=R.length%10;if(rest>=5){const L=R.slice(-rest);out.push({from:R.length-rest+1,to:R.length,r:L.filter(x=>x.result==='win').length/rest});}
  const bars=out.slice(-8).map(o=>`<div style="display:flex;align-items:center;gap:6px;font-size:13px"><span class="note" style="margin:0;width:62px">${o.from}〜${o.to}戦</span><span class="meter" style="flex:1;height:8px;position:relative"><i style="width:${Math.round(o.r*100)}%;background:${o.r>=GOAL?'var(--ok)':'var(--acc)'}"></i><span style="position:absolute;left:${GOAL*100}%;top:-2px;bottom:-2px;border-left:2px dashed var(--ink)"></span></span><b style="width:38px;text-align:right">${Math.round(o.r*100)}%</b></div>`).join('');
  return `<h4>10戦ごとの勝率</h4>${bars}`;
}
// 戦績を、夜の分析(GitHub の pipeline/records)に置く形で書き出す
function exportRecordsGH(){
  const d=new Date(),ymd=d.getFullYear()+String(d.getMonth()+1).padStart(2,'0')+String(d.getDate()).padStart(2,'0');
  const recs=(S.records||[]).filter(r=>(r.op6||[]).length===6).map(r=>({id:r.id,at:r.at,result:r.result,team:r.team,my:r.my,op6:r.op6,opLead:r.opLead,op:r.op,turns:r.turns}));
  if(!recs.length){toast('相手の6匹が入っている記録がまだありません',3000);return;}
  const txt=JSON.stringify({app:'champions-support',kind:'records',exported:d.toISOString(),format:(D.meta||{}).formatName||'',records:recs});
  try{const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([txt],{type:'application/json'}));a.download=`records-${ymd}.json`;document.body.appendChild(a);a.click();a.remove();
    S.backupAtIso=new Date().toISOString();save();rerender();
    toast(`${recs.length}戦の記録をダウンロードしました。GitHub の pipeline/records に置いてください`,4000);}catch(e){toast('書き出せませんでした',3000);}
}
// ほかの端末で書き出した戦績を取り込む(同じ対戦は1つにまとめる)
function openRecordsImport(){formKind='recimp';$('fmT').textContent='戦績を取り込む';
  $('fmB').innerHTML=`<div class="frm"><p class="note">「記録を書き出す」「夜の分析用に書き出す」で書き出したものを、貼り付けるか、ファイルを選んでください。同じ対戦は1つにまとめます。</p>
   <input type="file" id="fRecFile" accept=".json,application/json,text/plain">
   <textarea id="fTxt" rows="8" style="width:100%;font:13px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px" placeholder='{"app":"champions-support","records":[...]}'></textarea>
   <p class="warn" id="fErr" role="alert"></p><div class="two"><button class="btn" data-act="fclose">やめる</button><button class="btn pri" data-act="recimpok">取り込む</button></div></div>`;
  openLayer('form');
  $('fRecFile').addEventListener('change',ev=>{const f=ev.target.files&&ev.target.files[0];if(!f)return;const rd=new FileReader();rd.onload=()=>{$('fTxt').value=String(rd.result||'');};rd.readAsText(f);});}
function importRecords(txt){
  let j;try{j=JSON.parse(txt);}catch(e){return '読み込めませんでした(JSONの形ではありません)';}
  const recs=Array.isArray(j)?j:(j&&j.records)||[];
  const ok=recs.filter(r=>r&&r.id&&(r.result==='win'||r.result==='lose'||r.result==='draw')&&Array.isArray(r.my));
  if(!ok.length)return '戦績が入っていません';
  const have=new Map((S.records||[]).map(r=>[r.id,r]));let add=0;
  for(const r of ok){if(!have.has(r.id)){have.set(r.id,Object.assign({op:[],op6:[],dec:[]},r));add++;}}
  S.records=[...have.values()].sort((a,b)=>String(a.at||'').localeCompare(String(b.at||''))).slice(-300);
  return {add,total:S.records.length};
}
// 引っ込めたときに消えるもの(能力変化・状態変化・タイプや特性の変化・もうどくのカウント・ふんどのこぶしの回数など。チャンピオンズでは引っ込むと回数も0に戻る)。ねむりのカウントは残る
function resetMon(m){m.transformInto=null;m.tfSet=null;m.tfFrom=null;m.boosts={};m.vol=[];m.last_move=null;m.turns_in=1;m.typesNow=null;m.abilityNow=null;m.proteanUsed=false;m.roosted=false;m.roostPrev=null;m.toxN=0;m.trapN=0;m.stockpile=0;m.lastIn=null;m.droppedTurn=null;m.lock=null;m.recharge=false;
  m.hitN=0;m.metronomeN=0;m.disableMove=null;m.encoreMove=null;m.choiceFree=false;m.movedTurn=null;m.lastFailed=false;m.perishN=0;m.subHP=null;m.confN=0;m.justIn=false;m.ubOff=!!m.itemGone||m.itemNow===null; // かるわざ: 引っ込むと終わる(持ち物がないまま出ても 速くならない)
  // ギルガルドは シールドフォルム、モルペコは まんぷくもように戻る
  if(m.species==='aegislashblade')m.species='aegislash';if(m.species==='morpekohangry')m.species='morpeko';
  for(const k of['taunt','encore','disable','throatchop','syrupbomb','magnetrise','yawn'])m[k+'N']=0;m.hbN=0;}
// バインド・にげられない状態は、かけた側が引っ込んだり倒れたりすると解ける
function releaseTraps(side){
  const B=S.battle,fs=side==='me'?'op':'me',P=B[fs];if(P.active==null)return;const f=P.mons[P.active];
  const had=(f.vol||[]).some(v=>v==='partiallytrapped'||v==='trapped'||v==='octolock');
  f.vol=(f.vol||[]).filter(v=>v!=='partiallytrapped'&&v!=='trapped'&&v!=='octolock'&&v!=='syrupbomb');
  if(had)addLog(`${fs==='me'?'自分':'相手'}の${nm(f.species)}: バインド・にげられない状態が解けた`);
}
// 交代できるか(交代はメガシンカより先なので、相手がこのターンにメガシンカしても、かげふみは次のターンから)
const canSwitchNow=side=>{const B=S.battle,fs=side==='me'?'op':'me',m=B[side].active==null?null:B[side].mons[B[side].active],f=B[fs].active==null?null:B[fs].mons[B[fs].active];
  return RU.canSwitch(side,m,fs,f);};
// 引っ込めたときの特性: さいせいりょく(HPが1/3回復)・しぜんかいふく(状態異常が治る)。toEv: HPの変化を渡す先(ターンの流れの計算用)
function switchOutFx(side,m,toEv){
  if(!m||m.hp<=0)return;
  const ab=knownAbility(side,m)||(side==='op'?likelyAbility('op',m):null),who=`${side==='me'?'自分':'相手'}の${nm(m.species)}`;
  if(ab==='regenerator'&&m.hp<1){if(toEv)toEv(1/3);else m.hp=Math.min(1,m.hp+1/3);addLog(`${who}: さいせいりょくで回復`);}
  if(ab==='naturalcure'&&m.status){m.status=null;addLog(`${who}: しぜんかいふくで状態異常が治った`);}
  // マイティチェンジ(イルカマン): 1回引っ込むと マイティフォルムになる(対戦の終わりまで)
  if(ab==='zerotohero'&&m.species==='palafin'&&sp('palafinhero')){m.species='palafinhero';addLog(`${who}: マイティチェンジで マイティフォルムに`);}
}
function useAction(kind,id){
  pushHist();
  const B=S.battle,me=B.me,a=me.mons[me.active],pv=B.pivot,forced=a.hp<=0||!!pv;B.sample=false;B.preMega=null;B.preSw=null;
  finishMyMove();
  if(kind==='recharge'){a.recharge=false;addLog(`自分: ${nm(a.species)}は反動で動けない`);advance();return {myKind:'none'};}
  if(kind==='move'){
    const pl=myPlan(a),fast=pl?fasterSide():null;addLog(`自分: ${nm(a.species)}の${mvn(id)}${pl?`(${nm(pl)}にメガシンカ)`:''}`);
    // メガシンカの前の状態を残しておく(相手がこのターンに交代していたら、相手が出てきたあとにメガシンカするので、入れ直すため: redoMyMega)
    if(pl){const n0=(B.log||[]).length,pre={mi:me.active,to:pl,fast,m:JSON.stringify(a),w:[B.weather,B.weatherUntil,B.terrain,B.terrainUntil]};
      a.species=pl;a.mega=true;a.typesNow=null;a.abilityNow=null;a.proteanUsed=false;entryEffects('me',a,true);pre.logs=(B.log||[]).slice(n0).map(x=>x.s);B.preMega=pre;}
    // 溜める技: パワフルハーブがあればすぐ攻撃(ハーブはなくなる)
    const charged=RU.needsCharge(id,'me',a,B),noHerb=RU.needsCharge(id,'me',Object.assign({},a,{itemNow:null}),B);
    if(noHerb&&!charged&&myItem(a)==='powerherb'){a.itemNow=null;addLog('自分: パワフルハーブで すぐに攻撃');}
    a.used=a.used||[];if(!a.used.includes(id))a.used.push(id);B.pendingMove={mi:me.active,id,charged};
    advance();return {myKind:'move',myMove:id,charged};
  }
  const i=+id,n=me.mons[i];
  addLog(pv?(pv.forced?`自分: ${nm(n.species)}が引きずり出された`:`自分: ${nm(a.species)} → ${nm(n.species)}(${mvn(pv.move)}のあと)`):forced?`自分: ${nm(n.species)}を出した`:`自分: ${nm(a.species)} → ${nm(n.species)}に交代`);
  const pass=pv&&pv.move?RU.passOn(a,RU.fx(pv.move).pivot):null;
  // おたがいに交代して相手が先だったときに入れ直すための控え(turn.js の simTurn0)
  const sw0=forced?null:{oi:me.active,ni:i,old:JSON.stringify(a)},swFast=sw0?fasterSide():null;
  if(a.hp>0)switchOutFx('me',a);releaseTraps('me');resetMon(a);me.active=i;n.seen=true;n.turns_in=forced?1:0;n.justIn=!forced;n.boosts={};n.vol=[];n.last_move=null;if(pass)Object.assign(n,pass);
  hazardsOnEntry('me',n);
  if(sw0){sw0.n=JSON.stringify(n);sw0.w=[B.weather,B.weatherUntil,B.terrain,B.terrainUntil];}
  const n0=(B.log||[]).length;
  // おたがいのポケモンが倒れて、両方が新しく出てきたとき: 出たときの特性は、2匹がそろってから素早さの順に働く
  if(B.entryPend&&oppActive()&&oppActive().hp>0){B.entryPend=false;const o=oppActive();for(const s of fasterSide()==='me'?['me','op']:['op','me'])entryEffects(s,s==='me'?n:o);}
  else{const late=!!pv&&!!(B.lateEot||{}).me;B.resolving=late;entryEffects('me',n);B.resolving=false;}
  if(sw0){sw0.logs=(B.log||[]).slice(n0).map(x=>x.s);B.preSw=sw0;}
  if(pv){B.pivot=null;lateEot('me',n);return null;}
  if(forced)return null;advance();return {myKind:'switch',swFast};
}
function advance(){const B=S.battle;B.turn++;B.noMega=false;for(const s of['me','op']){const P=B[s];if(P.active!=null){const m=P.mons[P.active];if(m.hp>0)m.turns_in++;}}}
