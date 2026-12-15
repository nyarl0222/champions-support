// パーティの画面とパーティの分析
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- パーティ ----------
let PARTY_OPEN=null;
function renderParty(){
  const card=(t,i)=>{const s=sp(t.species),megas=megasOf(t.species),tot=spTotal(t),bad=tot>66||STATS.some(k=>(t.sp[k]||0)>32),form=t.mega||t.species,open=PARTY_OPEN===i;
    const head=`<div class="row" style="justify-content:space-between;flex-wrap:nowrap"><span class="nm">${esc(nm(t.species))}</span><span class="row" style="gap:6px;flex-wrap:nowrap">${open?`<button class="btn sm" data-act="tsp" data-i="${i}">ポケモンを変更</button>`:''}<button class="btn sm ${open?'pri':''}" data-act="pedit" data-i="${i}">${open?'閉じる':'編集'}</button></span></div>
     <div class="row" style="gap:4px">${types(t.species)}${t.mega?`<span class="badge g">メガ→ ${esc(nm(t.mega))}</span>`:''}</div>`;
    if(!open)return `<div class="card pc" data-act="pedit" data-i="${i}" role="button" tabindex="0" aria-label="${esc(nm(t.species))}を編集">${head}${(t.fix||[]).length||t.note?`<div class="note" style="margin:0">${t.note?esc(t.note):''}${(t.fix||[]).length?` <span class="badge">固定: ${(t.fix||[]).map(k=>esc(D.moves[k]?mvn(k):itn(k))).join('・')}</span>`:''}</div>`:''}<div class="pcs"><span>${esc(itn(t.item))}</span><span>${esc(D.abilityJa[t.ability]||'')}</span><span>${esc((D.natures[t.nature]||{}).ja||'')}</span><span>${STATS.filter(k=>t.sp[k]).map(k=>SL[k]+t.sp[k]).join(' ')||'能力ポイントなし'}</span></div>
      <div class="pcm">${[0,1,2,3].map(j=>t.moves[j]?`<span><i class="mdot" style="background:${TCC[(D.moves[t.moves[j]]||{}).type]||'#888'}" aria-hidden="true"></i>${esc(mvn(t.moves[j]))}</span>`:'<span class="note" style="margin:0">技なし</span>').join('')}</div>${bad?'<p class="warn">能力ポイントは1つ32まで、合計66までです。</p>':''}</div>`;
    return `<div class="card">${head}
   <div class="grid2" style="margin:0"><label class="f">特性<select data-sel="tab" data-i="${i}">${[...new Set(s.ab)].map(x=>`<option value="${x}" ${t.ability===x?'selected':''}>${esc(D.abilityJa[x]||x)}</option>`).join('')}</select></label>
   <label class="f">性格<select data-sel="tnat" data-i="${i}">${Object.keys(D.natures).map(k=>`<option value="${k}" ${t.nature===k?'selected':''}>${esc(natLabel(k))}</option>`).join('')}</select></label>
   <label class="f">持ち物<button class="pickbtn" data-act="titem" data-i="${i}">${esc(itn(t.item))}</button></label>
   ${megas.length?`<label class="f">メガシンカ<select data-sel="tmega" data-i="${i}"><option value="">しない</option>${megas.map(k=>`<option value="${k}" ${t.mega===k?'selected':''}>${esc(nm(k))}</option>`).join('')}</select></label>`:''}</div>
   <p class="note" style="margin:4px 0 0">能力ポイント: 1つの能力に0〜32、合計66まで。カードでは H=HP・A=こうげき・B=ぼうぎょ・C=とくこう・D=とくぼう・S=すばやさ の後ろに数字で出します。</p>
   <div class="sps">${STATS.map(k=>`<label>${SL[k]}<input type="number" inputmode="numeric" min="0" max="32" value="${t.sp[k]||0}" data-spi="${i}" data-k="${k}" aria-label="${SLN[k]}の能力ポイント"></label>`).join('')}</div>
   ${t.mega?`<div class="mega"><span>メガシンカ後: <b>${esc(nm(t.mega))}</b></span><span class="row" style="gap:4px">${types(t.mega)}<span class="badge">特性 ${esc(abName(sp(t.mega).ab[0]))}</span></span></div>`:''}
   <div class="stats" id="stats-${i}">能力ポイント 合計 ${tot}/66 ・ 実数値${t.mega?'(メガシンカ後)':''} ${STATS.map(k=>SL[k]+statOf(t,form,k)).join(' ')}</div>${bad?'<p class="warn">能力ポイントは1つ32まで、合計66までです。</p>':''}
   <div class="mv">${[0,1,2,3].map(j=>{const m=t.moves[j];return `<button data-act="tmv" data-i="${i}" data-j="${j}">${m?`${esc(mvn(m))}`:'<span class="note">技を選ぶ</span>'}</button>`;}).join('')}</div>
   <label class="f">役割のメモ(夜の分析で変えない理由など)<textarea data-note="${i}" rows="2" style="width:100%;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:6px 8px;font:inherit;font-size:14px">${esc(t.note||'')}</textarea></label>
   <div><span class="note" style="margin:0">夜の分析で変えないもの(タップで切り替え)</span><div class="chips" style="margin-top:4px">${[t.item].concat(t.moves).filter(Boolean).map(k=>{const on=(t.fix||[]).includes(k);return `<button class="chip ${on?'on':''}" data-act="tfix" data-i="${i}" data-k="${k}">${on?'固定 ':''}${esc(D.moves[k]?mvn(k):itn(k))}</button>`;}).join('')}</div></div>
   ${partyIssues(i)}</div>`;};
  // 見本のパーティのままなら、自分のパーティの入れ方を知らせる
  const isSample=(()=>{try{const a=sampleTeam().map(t=>t.species).join(),b=S.team.map(t=>t.species).join();return a===b;}catch(e){return false;}})();
  $('v-party').innerHTML=`<div class="sec"><h2>自分のパーティ</h2></div>${isSample?'<p class="info"><b>いまは見本のパーティです。</b>下の「パーティの管理」→「読み込む」に、ゲームやShowdownのパーティの文(Showdown形式)を貼ると、まとめて入ります。1匹ずつなら、カードを押して変えられます。</p>':''}<p class="note" style="margin-top:0">カードを押すと、技・性格・持ち物・能力ポイントを変えられます(この端末に保存されます)。実数値はメガシンカ後の姿です。</p>
  ${partyIssues(null)}
  <div class="cards">${S.team.map(card).join('')}</div>
  <details class="box" data-keep="pmanage" ${kopen('pmanage')}><summary>パーティの管理 <small class="note" style="margin:0">読み込み・書き出し・保存</small></summary>
   <div class="tools">
    <h4 style="margin-top:4px">Showdown形式</h4><div class="row"><button class="btn sm" data-act="imp">読み込む</button><button class="btn sm" data-act="exp">書き出す</button><button class="btn sm" data-act="shareurl">URLで共有</button></div>
    ${savedTeamsBox()}
    <h4>夜の分析(GitHub の pipeline/teams)</h4><div class="row"><button class="btn sm" data-act="expnotes">夜の分析用に書き出す</button><button class="btn sm" data-act="impnotes">メモを取り込む</button></div>
    <h4>そのほか</h4><label class="ck"><input type="checkbox" data-sel="onemega" ${oneMegaOn()?'checked':''}>選出でメガストーン持ちは1匹まで(メガシンカは1回の対戦で1匹だけ)</label>
    <div class="row"><button class="btn sm" data-act="resetteam">見本のパーティに戻す</button></div>
   </div></details>
  <h2>パーティの分析</h2>${partyAnalysis()}`;
}
// ---------- パーティの分析(analysis.js の計算を表にする) ----------
const oneMegaOn=()=>!S||S.oneMega!==false;
// ルールのチェック(i: そのポケモンの分、null: パーティ全体の分)
function partyIssues(i){
  let L=[];try{L=AN.ruleCheck(S.team);}catch(e){console.warn('rule',e);}
  L=L.filter(x=>i==null?(x.i==null||x.lv==='err'):x.i===i&&x.lv!=='err');
  if(!L.length)return '';
  return L.map(x=>`<p class="${x.lv==='info'?'note':'warn'}">${i==null&&x.i!=null?esc(nm(S.team[x.i].species))+': ':''}${esc(x.text)}</p>`).join('');
}
// 保存したパーティ(この端末に10個まで)
function savedTeamsBox(){
  const L=S.teams||[];
  return `<h4>保存したパーティ</h4>${L.length?L.map((x,j)=>`<div class="obs"><span><b>${esc(x.name)}</b> <small class="note">${esc(x.team.map(t=>nm(t.species)).join('・'))}</small></span><span class="row" style="gap:4px;flex-wrap:nowrap"><button class="btn sm" data-act="teamload" data-i="${j}">呼び出す</button><button class="btn sm" data-act="teamdel" data-i="${j}" aria-label="消す">×</button></span></div>`).join(''):'<p class="note" style="margin-top:0">いまのパーティを、名前をつけて10個まで保存しておけます。</p>'}
   <div class="row"><button class="btn sm" data-act="teamsave">いまのパーティを保存</button></div>`;
}
const AN_CACHE=new Map();
function anCached(kind,fn){const key=kind+JSON.stringify(S.team.map(t=>[t.species,t.item,t.ability,t.nature,t.sp,t.moves,t.mega]));
  if(!AN_CACHE.has(key)){if(AN_CACHE.size>20)AN_CACHE.clear();let v=null;try{v=fn();}catch(e){console.warn('analysis',kind,e);}AN_CACHE.set(key,v);}return AN_CACHE.get(key);}
// 夜の自己対戦の分析(pipeline/teams のパーティ。種族が同じときだけ出す)
function teamReportBox(){
  const R=D.teamReport;if(!R)return '';
  const same=R.species&&R.species.length===6&&R.species.every(x=>S.team.some(t=>t.species===x));
  if(!same)return `<div class="box"><h3>夜の自己対戦</h3><p class="note">夜の分析は、GitHubに置いたパーティ(${esc((R.species||[]).map(nm).join('・'))})で動いています。いまのパーティとは違うので、結果は出していません。上の「パーティの管理」→「夜の分析用に書き出す」で書き出した2つを pipeline/teams に置くと、次の夜から このパーティで分析します。</p></div>`;
  const pc=x=>(x*100).toFixed(1)+'%';
  const hist=(R.history||[]).slice(-8).map(h=>`${esc(h.date.slice(5,10))} ${pc(h.win)}`).join(' → ');
  const mons=S.team.map(t=>{const m=(R.mons||{})[t.species];if(!m)return '';return `<div class="thr"><b>${esc(nm(t.species))}</b><span class="note" style="margin:0">選出 ${pc(m.brought)}・先発 ${pc(m.lead)}・選んだときの勝率 ${m.win!=null?pc(m.win):'-'}${m.kos!=null?`・1戦で倒す数 ${m.kos.toFixed(2)}`:''}</span></div>`;}).join('');
  const th=(R.threats||[]).map(x=>`<span class="chip">${esc(nm(x.species))} <small>勝率 ${pc(x.win)}(${x.n}戦)</small></span>`).join('');
  const cand=(R.cands||[]).map(c=>{const z=c.se>0?c.diff/c.se:0;return `<div class="thr"><span>${esc(c.label)}</span><b style="color:${c.diff>0&&z>=(R.zGood||1.96)?'var(--ok)':'var(--sub)'}">${c.diff>=0?'+':''}${(c.diff*100).toFixed(1)}% <small class="note">±${(c.se*196).toFixed(1)}</small></b></div>`;}).join('');
  const pooled=(R.pooled||[]).filter(c=>c.diff>0).slice(0,4).map(c=>{const sure=c.diff-(R.zPooled||1.96)*c.se>0;return `<div class="thr"><span>${esc(c.label)} <small class="note">${c.nights}晩・${c.n}戦</small></span><b style="color:${sure?'var(--ok)':'var(--sub)'}">+${(c.diff*100).toFixed(1)}% <small class="note">±${(c.se*196).toFixed(1)}</small>${sure?' <span class="bd se">続けて良い</span>':''}</b></div>`;}).join('');
  return `<div class="box"><h3>夜の自己対戦(${esc(R.date||'')}・${R.games||0}戦)</h3>
   <p style="margin:0 0 6px;font-size:15px">よく使われる相手のパーティとの勝率 <b style="font-size:20px">${pc(R.win)}</b></p>${hist?`<p class="note">移り変わり: ${hist}</p>`:''}
   ${R.rec?`<p class="note">実際に当たった相手(戦績の${R.rec.teams}パーティ)との勝率 <b>${pc(R.rec.win)}</b>(${R.rec.n}戦)</p>`:''}
   ${R.pickModel?`<p class="note">アプリの選出(選出の勝率モデル)で選んだときの勝率 <b>${pc(R.pickModel.win)}</b></p>`:''}
   ${pooled?`<h4>これまでの夜を合わせると</h4>${pooled}<p class="note">同じ変更を2晩以上試したものを合わせた差です。「続けて良い」は、いくつも比べたぶん線を上げても(${(R.zPooled||1.96).toFixed(1)}標準誤差)プラスのもの。</p>`:''}
   ${mons}${th?`<h4>苦手な相手(3つ以上のパーティで40戦以上)</h4><div class="chips">${th}</div>`:''}
   ${cand?`<h4>1か所だけ変えたときの勝率の差</h4>${cand}<p class="note">±は95%の幅。緑は、いくつも比べたぶん線を上げても(${(R.zGood||1.96).toFixed(1)}標準誤差)プラスのもの。プラスでも幅が大きいものは、たまたまかもしれません。実際に変えるかは、役割と合わせて決めてください。</p>`:''}</div>`;
}
function partyAnalysis(){
  const T=S.team;
  const lazy=(k,title,sub)=>`<details class="box anl" data-an="${k}" ${AN_OPEN.has(k)?'open':''}><summary>${title}${sub?` <small class="note" style="margin:0 0 0 6px">${sub}</small>`:''}</summary><div class="anb">${AN_OPEN.has(k)?anBody(k):''}</div></details>`;
  return teamReportBox()+lazy('types','タイプ相性','弱点が重なっていないか')+lazy('speed','素早さ','使用率の上位30匹と比べて')+lazy('mu','よく使われる相手との1対1','上位20匹')+lazy('cov','技の範囲','上位50匹に、ばつぐんを取れるか');
}
function anBody(k){
  const T=S.team,pc=x=>Math.round(x*100)+'%';
  if(k==='types'){const R=anCached('types',()=>AN.typeTable(T));if(!R)return '';
    const cell=x=>x===0?'<b style="color:var(--ok)">0</b>':x>=4?'<b style="color:var(--low)">4</b>':x>1?'<b style="color:var(--acc)">2</b>':x<=0.25?'<span style="color:var(--ok)">¼</span>':x<1?'<span style="color:var(--ok)">½</span>':'<span class="note" style="margin:0">・</span>';
    const holes=R.filter(r=>r.hole);
    return `${holes.length?`<p class="warn">弱点が3匹以上で、半減以下がいないタイプ: ${holes.map(r=>tchip(r.type)).join(' ')}</p>`:'<p class="note">3匹以上が弱点で、受けられるポケモンがいないタイプはありません。</p>'}
     <div style="overflow-x:auto"><table class="tt"><thead><tr><th></th>${T.map(t=>`<th title="${esc(nm(t.mega||t.species))}">${esc(nm(t.mega||t.species).replace('メガ','').slice(0,4))}</th>`).join('')}<th>弱</th><th>耐</th></tr></thead><tbody>${R.map(r=>`<tr class="${r.hole?'hole':''}"><td>${tchip(r.type)}</td>${r.per.map(x=>`<td>${cell(x)}</td>`).join('')}<td>${r.weak||''}</td><td>${r.res||''}</td></tr>`).join('')}</tbody></table></div>
     <p class="note">受けるダメージの倍率。メガシンカするポケモンはメガシンカ後の姿、特性(ふゆう・もらいびなど)と、ふうせんも入れています。</p>`;}
  if(k==='speed'){const R=anCached('speed',()=>AN.speedTable(T,30));if(!R)return '';
    return R.map(r=>`<div class="thr" style="display:block"><div class="row" style="justify-content:space-between"><b>${esc(nm(r.form))} <span class="note" style="margin:0">すばやさ ${r.speed}</span></b><span>上位30匹より速い <b>${pc(r.faster)}</b>${r.tie>0.02?` ・同じ速さ ${pc(r.tie)}`:''}</span></div>
      ${r.lose.length?`<div class="note" style="margin:2px 0 0">抜かれやすい: ${r.lose.slice(0,6).map(x=>esc(nm(x.species))+' '+pc(x.p)).join('、')}</div>`:''}
      ${r.near.filter(x=>x.form!==r.form).length?`<div class="note" style="margin:2px 0 0">すぐ近くのライン: ${r.near.filter(x=>x.form!==r.form).slice(0,4).map(x=>`${esc(nm(x.form))} ${x.v}`).join('、')}(能力ポイント数点で前後が変わります)</div>`:''}</div>`).join('')+'<p class="note">相手は、ゲーム内の使用率の上位30匹の型ごとの振り方と、こだわりスカーフの割合から。同じ速さは半々です。</p>';}
  if(k==='mu'){const R=anCached('mu',()=>AN.matchups(T,20));if(!R)return '';
    const none=R.filter(r=>r.none);
    return `${none.length?`<p class="warn">1対1で勝てるポケモンがいない相手: ${none.map(r=>esc(nm(r.form))).join('・')}</p>`:'<p class="note">上位20匹のどの相手にも、1対1で勝てるポケモンが1匹以上います。</p>'}
     ${R.map(r=>`<div class="thr"><span><b>${esc(nm(r.form))}</b>${r.scared?` <span class="bd warn">先に一撃で倒されうる ${r.scared}匹</span>`:''}</span><span class="note" style="margin:0">${r.wins.length?'勝てる: '+r.wins.map(i=>esc(nm(T[i].species))+(r.koFirst.includes(i)?'(先に一撃)':'')).join('・'):'勝てるポケモンなし'}</span></div>`).join('')}
     <p class="note">相手はいちばん多い型(メガシンカしそうならメガシンカ後)。お互いいちばん効く技を打ち合い、平均のダメージで先に倒しきれる方の勝ち、という簡単な見方です。交代や積み技は入れていません。</p>`;}
  if(k==='cov'){const R=anCached('cov',()=>AN.coverage(T,50));if(!R)return '';
    const no=R.filter(r=>r.best<2),bad=R.filter(r=>r.best<1);
    return `${bad.length?`<p class="warn">等倍以上で打てる技がない相手: ${bad.map(r=>esc(nm(r.form))).join('・')}</p>`:''}
     ${no.length?`<p class="note">ばつぐんを取れない相手(上位50匹のうち ${no.length}匹):</p><div class="chips">${no.map(r=>`<span class="chip">${esc(nm(r.form))} <small>${r.best===1?'等倍まで':'いまひとつ以下'}</small></span>`).join('')}</div>`:'<p class="note">上位50匹のすべてに、ばつぐんを取れる技があります。</p>'}
     <p class="note">相手の特性(ふゆう・ちょすいなど)は、いちばん多いものを入れています。</p>`;}
  return '';
}
