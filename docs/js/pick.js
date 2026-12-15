// 選出の画面
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- 選出 ----------
// 選出の計算は重いので、同じ入力(自分のパーティ・相手の6匹・メガの設定)なら結果を使い回す
const PICK_CACHE=new Map();
function pickCached(kind,fn){const key=kind+JSON.stringify([S.team.map(t=>[t.species,t.item,t.ability,t.nature,t.sp,t.moves,t.mega]),S.opp6,oneMegaOn(),D.meta&&D.meta.updated]);
  if(!PICK_CACHE.has(key)){if(PICK_CACHE.size>30)PICK_CACHE.clear();PICK_CACHE.set(key,fn());}return PICK_CACHE.get(key);}
// 相手が6匹そろっていないときの残りの枠: 先頭の繰り返しではなく、上位勢でよく使われるポケモン(入っている相手・自分と同じものは除く)で仮に埋める
function padOpp(op){if(op.length>=6)return op.slice(0,6);const used=new Set(op);
  const top=Object.entries(D.usage||{}).filter(([b])=>D.species[b]&&!D.species[b].mega&&!D.species[b].battleOnly&&!used.has(b)).sort((a,b)=>(a[1].rank||999)-(b[1].rank||999)||b[1].n-a[1].n).map(([b])=>b);
  return op.concat(top.slice(0,6-op.length));}
function pickResult(){return pickCached('pr',pickResult0);}
function pickResult0(){
  const my=S.team.map(t=>t.species),op=S.opp6.filter(Boolean);
  if(op.length<1)return null;
  const op6=padOpp(op);
  // 自分の6匹 × 相手の6匹の正確な相性計算(自分は入力した型と技、相手は上位勢がよく使う技)
  let extra=null;
  try{extra=CF.previewFeatures({my:S.team.map(t=>{const s=sp(t.species);return{species:t.species,moves:t.moves.filter(Boolean),item:t.item||null,ability:t.ability,set:{nature:t.nature||'serious',sp:Object.assign({},t.sp)}};}),op:op6.map(x=>({species:x}))});}catch(e){console.warn('preview calc',e);}
  const r=E.rankPreview(my,op6,extra);
  const order=my.map((_,i)=>i).sort((a,b)=>r.bring[b]-r.bring[a]);
  const mcIdx=my.map((_,i)=>i).filter(i=>S.team[i].mega);
  let {top,megaNote}=withMega(order,r.bring,mcIdx);
  // メガストーン持ちは1匹だけ(パーティ画面の設定)。2匹入っていれば、選ばれやすい方だけ残して次の候補と入れ替える
  if(oneMegaOn()){const ms=top.filter(i=>mcIdx.includes(i));if(ms.length>=2){const keep=ms.reduce((a,b)=>r.bring[b]>r.bring[a]?b:a);const rest=order.filter(i=>!top.includes(i)&&!mcIdx.includes(i));top=top.map(i=>mcIdx.includes(i)&&i!==keep&&rest.length?rest.shift():i);}}
  const lead=top.reduce((a,b)=>r.lead[b]>r.lead[a]?b:a,top[0]);
  // 選出の勝率モデル(このパーティ専用、毎晩の自己対戦で学ぶ)があれば、いちばん勝てる選出をおすすめにする
  let pw=null;try{pw=E.pickWin(my,[...new Set(op)],oneMegaOn()?S.team.map((t,i)=>t.mega?i:-1).filter(i=>i>=0):[]);}catch(e){console.warn('pickWin',e);}
  // 選出の勝率モデルが学んでいない相手(自己対戦の相手に少なかったポケモン)は、モデルの計算に入らない
  const unknown=pw&&D.pick?[...new Set(op)].filter(x=>!D.pick.cols.includes('op_'+x)&&!D.pick.cols.includes('op_'+(sp(x)||{}).base)):[];
  if(pw&&pw.length){const b=pw[0];return{r,order:b.slots.concat(order.filter(i=>!b.slots.includes(i))),top:b.slots.slice(),lead:b.slots[0],megaNote:null,pickWin:pw,unknown};}
  return{r,order,top,lead,megaNote};
}
// メガシンカ枠: 選出の3匹に、メガストーンを持つポケモンをできるだけ入れる。
// モデルの上位3匹にいなければ、いちばん選ばれやすいメガのポケモンを3番目と入れ替える。
// ただし、その選ばれやすさが3番目の4割に届かない(この相手にはかなり不利な)ときは入れない。
// (上位勢の対戦の検証: メガを入れる割合が88%→99%になり、上位勢との一致はほぼ変わらない)
const MEGA_KEEP=0.4;
function withMega(order,bring,mc){
  let top=order.slice(0,3);
  if(!mc.length||top.some(i=>mc.includes(i)))return{top,megaNote:null};
  const best=mc.reduce((a,b)=>bring[b]>bring[a]?b:a),third=top[2];
  if(bring[best]>=MEGA_KEEP*bring[third])return{top:[top[0],top[1],best],megaNote:{kind:'swap',in:best,out:third}};
  return{top,megaNote:{kind:'skip',mon:best}};
}
// ---------- 選出の画面の追加の表示 ----------
// 自分の6匹 × 相手の各ポケモンの1対1(analysis.js の duel)。相手の並び(S.opp6 の入っている順)
function pickMatrix(){const op=S.opp6.filter(Boolean);if(!op.length)return null;
  const key='pm'+JSON.stringify([S.team.map(t=>[t.species,t.item,t.ability,t.nature,t.sp,t.moves,t.mega]),op]);
  if(!AN_CACHE.has(key)){let v=null;try{const my=AN.mySide(S.team),os=op.map(x=>AN.oppSide(x));v={op,os,M:my.map(a=>os.map(o=>AN.duel(a,o)))};}catch(e){console.warn('pickMatrix',e);}AN_CACHE.set(key,v);}
  return AN_CACHE.get(key);}
// 相性で選ぶ: 相手が出してきそうなポケモン(相手の立場の選出モデルの割合)の重みで、3匹のうち誰かが1対1で勝てる相手が多い組み合わせ
function coveragePicks(){return pickCached('cv',coveragePicks0);}
function coveragePicks0(){
  const PM=pickMatrix(),r=oppPickResult();if(!PM||!r)return [];
  const n=PM.op.length,w=PM.op.map((_,j)=>Math.max(0.05,r.bring[j]||0)),lw=PM.op.map((_,j)=>r.lead[j]||0),out=[];
  const mc=S.team.map((t,i)=>t.mega?i:-1).filter(i=>i>=0);
  for(let a=0;a<6;a++)for(let b=a+1;b<6;b++)for(let c=b+1;c<6;c++){const P=[a,b,c];
    if(oneMegaOn()&&P.filter(i=>mc.includes(i)).length>1)continue;
    let sc=0,cov=0;for(let j=0;j<n;j++){const best=Math.max(...P.map(i=>PM.M[i][j].win));const cnt=P.filter(i=>PM.M[i][j].win>=1).length;sc+=w[j]*(best+0.15*cnt);if(best>=1)cov++;}
    // 先発: 相手の先発らしさの重みで、1対1に勝てる相手がいちばん多いポケモン
    const lead=P.reduce((x,y)=>{const f=i=>PM.op.reduce((s2,_,j)=>s2+lw[j]*(PM.M[i][j].win+(PM.M[i][j].first===1?0.2:0)),0);return f(y)>f(x)?y:x;});
    out.push({slots:[lead].concat(P.filter(i=>i!==lead)),score:sc,cov});}
  return out.sort((x,y)=>y.score-x.score);
}
// 選出の画面の注意: 同じ相手が2匹・技が入っていないポケモン・選んだ3匹の弱点の重なり・3匹目の迷いどころ・おすすめと違うとき
function pickChecks(res){const out=[],op=S.opp6.filter(Boolean);
  const dup=op.filter((x,i)=>op.indexOf(x)!==i);if(dup.length)out.push(`<p class="warn">相手の6匹に同じポケモンが入っています(${[...new Set(dup)].map(x=>esc(nm(x))).join('・')})。対戦では同じポケモンは1匹だけです。</p>`);
  const nomv=S.team.filter(t=>!t.moves.filter(Boolean).length);if(nomv.length)out.push(`<p class="warn">技が入っていない ${nomv.map(t=>esc(nm(t.species))).join('・')} は、よく使われる技で計算しています。パーティの画面で技を入れると正確になります。</p>`);
  if(!res||!S.pick)return out.join('');
  const sel=S.pick.sel;
  if(sel.length===3){const weak=Object.keys(TCC).filter(at=>{const e=sel.map(i=>X.eff(at,sp(S.team[i].species).types,S.team[i].ability));return e.filter(x=>x>=2).length>=2&&!e.some(x=>x<1);});
    if(weak.length)out.push(`<p class="info">選んだ3匹は ${weak.map(t=>esc(D.typeJa[t]||t)).join('・')} の技に弱いポケモンが2匹以上いて、受けられるポケモンがいません。</p>`);}
  // 選んだ3匹のだれも抜群の技を持っていない相手・先に動ける相手の数
  if(sel.length===3){const mvT=sel.flatMap(i=>S.team[i].moves.filter(Boolean).map(m=>D.moves[m]).filter(m=>m&&m.cat!=='Status').map(m=>m.type));
    const gap=op.filter(x=>!mvT.some(t=>X.eff(t,sp(x).types)>=2));if(gap.length&&mvT.length)out.push(`<p class="note">選んだ3匹の技では抜群をとれない相手: ${[...new Set(gap)].map(x=>esc(nm(x))).join('・')}</p>`);
    const PM=pickMatrix(),opr=oppPickResult();
    // 相手のいちばんありそうな選出(3匹)のうち、選んだ3匹のだれかが1対1で勝てる数
    if(PM&&opr&&opr.top&&opr.top.length){const T=opr.top.filter(j=>j<PM.op.length),w=T.filter(j=>sel.some(i=>PM.M[i][j].win>=1));out.push(`<p class="note">相手のいちばんありそうな選出(${T.map(j=>esc(nm(PM.op[j]))).join('・')})のうち、1対1で勝てるのは <b>${w.length}/${T.length}</b> 匹</p>`);}
    if(PM)out.push(`<p class="note">先に動ける相手の数: ${sel.map(i=>`${esc(nm(S.team[i].species))} ${PM.op.filter((_,j)=>PM.M[i][j].first===1).length}/${PM.op.length}`).join('・')}</p>`);}
  const o=res.order;if(o.length>=4&&!res.pickWin){const b3=res.r.bring[o[2]],b4=res.r.bring[o[3]];if(b3-b4<0.05)out.push(`<p class="note">3匹目は ${esc(nm(S.team[o[2]].species))}(${pctTxt(b3)})と ${esc(nm(S.team[o[3]].species))}(${pctTxt(b4)})で迷いどころです。</p>`);}
  const rec=res.top.slice().sort().join(),cur=sel.slice().sort().join();
  if(sel.length&&(rec!==cur||S.pick.lead!==res.lead)){const out1=res.top.filter(i=>!sel.includes(i)),in1=sel.filter(i=>!res.top.includes(i));
    const d=[out1.length?`外した: ${out1.map(i=>esc(nm(S.team[i].species))).join('・')}`:'',in1.length?`入れた: ${in1.map(i=>esc(nm(S.team[i].species))).join('・')}`:'',S.pick.lead!==res.lead&&res.lead!=null?`おすすめの先発: ${esc(nm(S.team[res.lead].species))}`:''].filter(Boolean).join(' ・ ');
    out.push(`<div class="row" style="margin:4px 0 8px"><span class="note" style="margin:0">おすすめと違う選出にしています(${d})。</span><button class="btn sm" data-act="pickreset">おすすめに戻す</button></div>`);}
  // メガシンカできるポケモンを選んでいない
  if(sel.length===3&&S.team.some(t=>t.mega)&&!sel.some(i=>S.team[i].mega))out.push('<p class="note">メガシンカできるポケモンを選んでいません(この選出ではメガシンカしません)。</p>');
  // 自己対戦の勝率モデルの1位と2位の差が小さい
  if(res.pickWin&&res.pickWin.length>=2&&res.pickWin[0].p-res.pickWin[1].p<0.02)out.push(`<p class="note">自己対戦の勝率では、1位(${pctTxt(res.pickWin[0].p)})と2位(${pctTxt(res.pickWin[1].p)})の差が小さく、迷いどころです。</p>`);
  return out.join('');}
const dmgTxt=d=>d>=100?'一撃':Math.round(d)+'%';
// 選出の勝率モデルは GitHub に置いたパーティ専用。いまのパーティと種族が違えば、使えないことと、合わせ方を出す
function pickModelNote(){
  const P=D.pick;if(!P||!P.team)return '';
  const base=x=>(sp(x)||{}).base||x,a=P.team.map(t=>base(t.species)).sort().join(),b=S.team.map(t=>base(t.species)).sort().join();
  if(a===b)return '';
  const diffIn=S.team.filter(t=>!P.team.some(u=>base(u.species)===base(t.species))).map(t=>nm(t.species)),diffOut=P.team.filter(u=>!S.team.some(t=>base(t.species)===base(u.species))).map(u=>nm(u.species));
  return `<details class="info" data-keep="pmnote" ${kopen('pmnote')}><summary>いまは上位勢の選び方と相性でおすすめしています</summary><p style="margin:0 0 6px">選出の勝率モデル(自己対戦)は、GitHub に置いたパーティ用です(いまのパーティとの違い: ${esc(diffOut.join('・'))} → ${esc(diffIn.join('・'))})。パーティの画面の「パーティの管理」→「夜の分析用に書き出す」で書き出した2つを GitHub の pipeline/teams に置くと、次の夜から、このパーティ用のモデルを作ります。</p></details>`;
}
// この3匹(パーティの番号)を選んだ対戦の、あなたの戦績(あれば)
function recWL(slots){const k=slots.map(i=>S.team[i].species).sort().join(),R=(S.records||[]).filter(r=>(r.result==='win'||r.result==='lose')&&(r.my||[]).map(m=>m.s).sort().join()===k);
  return R.length?` <small class="note" style="margin:0">あなたの戦績 ${R.filter(r=>r.result==='win').length}勝${R.filter(r=>r.result==='lose').length}敗</small>`:'';}
function pickWarn(){if(!S.pick||!oneMegaOn())return '';const ms=S.pick.sel.filter(i=>S.team[i]&&S.team[i].mega);
  return ms.length>=2?`<p class="warn">メガストーン持ちを${ms.length}匹選んでいます。メガシンカできるのは1匹だけです。</p>`:'';}
function pickExtras(res){
  const PM=pickMatrix();if(!PM||!S.pick)return '';
  const sel=S.pick.sel,lead=S.pick.lead,op=PM.op,r=oppPickResult(),pc=x=>Math.round(x*100)+'%';
  let h='';
  h+=compareBox(PM);
  // 相手の選出の予想(相手の立場で選出のモデルを動かす)
  if(r){const tot=r.lead.reduce((a,b)=>a+b,0)||1;
    h+=`<div class="box"><h3>相手の選出の予想</h3><div class="chips">${r.order.map(j=>`<span class="chip ${r.top.includes(j)?'on':''}">${esc(nm(op[j]))} <small>${pc(r.bring[j])}${r.top.includes(j)?'':''}</small></span>`).join('')}</div>
     <p class="note">%は選ばれやすさ(上位勢の選び方をまねたモデル)。枠の色がついた3匹が、いちばんありそうな選出です。先発は ${r.order.slice().sort((a,b)=>r.lead[b]-r.lead[a]).slice(0,3).map(j=>`${esc(nm(op[j]))} ${pc(r.lead[j]/tot)}`).join('・')}。</p></div>`;}
  // 先発どうしの早見(こちらの先発 × 相手の先発の候補3匹)
  if(r&&lead!=null&&sel.includes(lead)){const tot=r.lead.reduce((a,b)=>a+b,0)||1,L=r.order.slice().sort((a,b)=>r.lead[b]-r.lead[a]).slice(0,3);
    h+=`<div class="box"><h3>先発どうし(${esc(nm(S.team[lead].species))}から見て)</h3>${L.map(j=>{const c=PM.M[lead][j];return `<div class="thr"><span><b>${esc(nm(PM.os[j].f.species))}</b> <small class="note">先発 ${pc(r.lead[j]/tot)}</small></span><span>${c.win>=1?'<span class="bd se">有利</span>':c.win>0?'<span class="bd">五分</span>':'<span class="bd warn">不利</span>'} 与 ${dmgTxt(c.off.d)}・受 ${dmgTxt(c.def.d)}・${c.first===1?'先に動ける':c.first===0?'相手が先':'同じ速さ'}</span></div>`;}).join('')}
     ${(()=>{const bad=L.filter(j=>PM.M[lead][j].win<1);if(!bad.length)return '';const j=bad[0],alt=sel.filter(i=>PM.M[i][j].win>=1);return alt.length?`<p class="note">${esc(nm(PM.os[j].f.species))}が先発なら、${alt.map(i=>esc(nm(S.team[i].species))).join('・')}に引くと1対1で勝てる見込みです。</p>`:`<p class="note">${esc(nm(PM.os[j].f.species))}には、選んだ3匹の誰も1対1で勝てない見込みです。</p>`;})()}</div>`;}
  // 選んだ3匹 × 相手の表と、理由の要約
  if(sel.length){
    const none=op.map((_,j)=>j).filter(j=>!sel.some(i=>PM.M[i][j].win>=1));
    h+=`<details class="box" data-keep="pktable" ${kopen('pktable')}><summary>選んだ${sel.length}匹 × 相手の相性表</summary><div style="overflow-x:auto"><table class="tt"><thead><tr><th></th>${op.map((_,j)=>`<th title="${esc(nm(PM.os[j].f.species))}">${esc(nm(PM.os[j].f.species).replace('メガ','').slice(0,4))}</th>`).join('')}</tr></thead><tbody>
      ${sel.map(i=>`<tr><td style="text-align:left"><b>${esc(nm(S.team[i].species))}</b></td>${op.map((_,j)=>{const c=PM.M[i][j];const col=c.win>=1?'var(--ok)':c.win>0?'var(--sub)':'var(--low)';return `<td style="color:${col}"><b>${c.win>=1?'○':c.win>0?'△':'×'}</b><br><small>${Math.min(100,Math.round(c.off.d))}/${Math.min(100,Math.round(c.def.d))}${c.first===1?'↑':c.first===0?'↓':''}</small></td>`;}).join('')}</tr>`).join('')}</tbody></table></div>
      <p class="note">○ 1対1で勝てる・△ 五分・× 負けそう。数字は 与える最大%/受ける最大%(100は一撃)、↑ 先に動ける・↓ 相手が先(であいがしらなどの優先度も入れて)。</p></details>`;
    h+=`<details class="box" data-keep="pkpoint" ${kopen('pkpoint')}><summary>この選出の見どころ</summary>${sel.map(i=>{const w=op.map((_,j)=>j).filter(j=>PM.M[i][j].win>=1);return `<div class="thr"><b>${esc(nm(S.team[i].species))}${i===lead?' <span class="badge">先発</span>':''}</b><span class="note" style="margin:0">${w.length?'1対1で勝てる: '+w.map(j=>esc(nm(PM.os[j].f.species))).join('・'):'1対1で勝てる相手はいない'}</span></div>`;}).join('')}
      ${none.length?`<p class="warn">選んだ3匹で1対1に勝てない相手: ${none.map(j=>esc(nm(PM.os[j].f.species))).join('・')}</p>`:sel.length===3?'<p class="note">相手の全員に、1対1で勝てるポケモンが選出にいます。</p>':''}</details>`;
  }
  // 相性で選ぶと(選出の勝率モデルとは別の、ダメージ計算だけの見方)
  const cp=coveragePicks().slice(0,2);
  if(cp.length)h+=`<details class="box" data-keep="pkcov" ${kopen('pkcov')}><summary>相性で選ぶと(ダメージ計算だけ)</summary>${cp.map((o,j)=>`<div class="obs"><span>${esc(nm(S.team[o.slots[0]].species))}先発・${o.slots.slice(1).map(k=>esc(nm(S.team[k].species))).join('・')} <small class="note">相手${op.length}匹中${o.cov}匹に勝てる</small>${recWL(o.slots)}</span><button class="btn sm" data-act="covpick" data-i="${j}">これにする</button></div>`).join('')}
    <p class="note">相手が出してきそうなポケモンほど重くして、3匹の誰かが1対1で勝てる相手が多い組み合わせです。交代や積み技は入っていません。</p></details>`;
  // 自分の戦績から
  h+=recordsForPick();
  return h;
}
// 選出をくらべる: いまの選出と、ほかの見方の上位(1対1で勝てる相手の数・勝てない相手・あなたの戦績)
function compareBox(PM){
  if(!PM||!S.pick||S.pick.sel.length!==3)return '';
  const key=o=>o.slots[0]+':'+o.slots.slice(1).sort().join();
  const cur={slots:[S.pick.lead].concat(S.pick.sel.filter(i=>i!==S.pick.lead)),label:'いまの選出'};
  const rows=[cur],seen=new Set([key(cur)]);
  const pr=pickResult();if(pr&&pr.pickWin)pr.pickWin.slice(0,2).forEach((o,j)=>{if(!seen.has(key(o))){seen.add(key(o));rows.push({slots:o.slots,label:'自己対戦で勝てる',act:`data-act="pickopt" data-i="${j}"`});}});
  coveragePicks().slice(0,6).forEach((o,j)=>{if(rows.length<4&&!seen.has(key(o))){seen.add(key(o));rows.push({slots:o.slots,label:'相性で選ぶと',act:`data-act="covpick" data-i="${j}"`});}});
  if(rows.length<2)return '';
  const n=PM.op.length,opr=oppPickResult(),w=PM.op.map((_,j)=>Math.max(0.05,opr&&opr.bring[j]||0)),wz=w.reduce((a,b)=>a+b,0)||1;
  // 勝てる相手の数が同じでも差が分かるように: 勝てる組の数(2匹以上で勝てる相手が多いほど安心)と、相手の出しやすさで重みをつけた相性の点(0〜100)
  const pw=pr&&pr.pickWin?new Map(pr.pickWin.map(o=>[key(o),o.p])):null;
  rows.forEach(o=>{o.none=PM.op.map((_,j)=>j).filter(j=>!o.slots.some(i=>PM.M[i][j].win>=1));o.pairs=PM.op.reduce((a,_,j)=>a+o.slots.filter(i=>PM.M[i][j].win>=1).length,0);
    o.sc=Math.round(100*PM.op.reduce((a,_,j)=>a+w[j]*Math.min(1,Math.max(...o.slots.map(i=>PM.M[i][j].win))),0)/wz);o.pw=pw?pw.get(key(o)):null;});
  const scDiff=new Set(rows.map(o=>o.sc)).size>1;
  const rest=rows.slice(1).sort((a,b)=>a.none.length-b.none.length||b.pairs-a.pairs||b.sc-a.sc);rows.splice(1,rows.length-1,...rest);
  return `<div class="box"><h3>選出をくらべる</h3>${rows.map(o=>{const none=o.none;
    return `<div class="cmp"><div><b>${esc(nm(S.team[o.slots[0]].species))}</b>先発・${o.slots.slice(1).map(k=>esc(nm(S.team[k].species))).join('・')} <small class="note" style="margin:0">${o.label}</small>${recWL(o.slots)}
      <div class="rmeta"><span>1対1で勝てる相手 <b>${n-none.length}/${n}</b></span><span>${tl('勝てる組')} <b>${o.pairs}</b></span>${scDiff?`<span>${tl('相性の点')} <b>${o.sc}</b></span>`:''}${o.pw!=null?`<span>自己対戦の勝率 <b>${Math.round(o.pw*100)}%</b></span>`:''}${none.length?`<span>勝てない: ${esc(none.map(j=>nm(PM.os[j].f.species)).join('・'))}</span>`:''}</div></div>
      ${o.act?`<button class="btn sm" ${o.act}>これにする</button>`:'<span class="badge g">いま</span>'}</div>`;}).join('')}
    <p class="note">「1対1で勝てる」は、ダメージ計算だけの見方です(交代や積み技は入っていません)。「勝てる組」は、3匹と相手の組み合わせのうち1対1で勝てる数(同じ相手に2匹で勝てれば2)。「相性の点」は、相手が出してきそうなポケモンほど重くした、勝てる見込みの平均です。</p></div>`;
}
// 戦績から: この3匹の選出の戦績と、相手の6匹に3匹以上同じポケモンがいた対戦の戦績
function recordsForPick(){
  const R=(S.records||[]).filter(x=>x.result==='win'||x.result==='lose');if(!R.length||!S.pick)return '';
  const sel=S.pick.sel.map(i=>S.team[i].species).sort().join(),op=new Set(S.opp6.filter(Boolean).map(x=>(sp(x)||{}).base||x));
  const brought=x=>(x.my||[]).map(m=>m.s).sort().join();
  const same=R.filter(x=>sel&&brought(x)===sel),sim=R.filter(x=>(x.op6||[]).filter(s=>op.has((sp(s)||{}).base||s)).length>=3);
  const wl=L=>`${L.filter(x=>x.result==='win').length}勝${L.filter(x=>x.result==='lose').length}敗`;
  const simSame=sim.filter(x=>brought(x)===sel);
  return `<div class="box"><h3>あなたの戦績から</h3>
    <div class="thr"><span>この3匹の選出</span><b>${same.length?wl(same):'まだなし'}</b></div>
    <div class="thr"><span>相手の6匹に、いまの相手が3匹以上いた対戦</span><b>${sim.length?wl(sim):'まだなし'}</b></div>
    ${simSame.length?`<div class="thr"><span>そのうち、この3匹を選んだ対戦</span><b>${wl(simSame)}</b></div>`:''}
    ${sim.length?`<p class="note">似た相手のときの選出: ${[...new Set(sim.map(brought))].slice(0,3).map(k=>{const L=sim.filter(x=>brought(x)===k);return esc(k.split(',').map(nm).join('・'))+' '+wl(L);}).join(' / ')}</p>`:''}</div>`;
}
// 相手の立場で選出のモデルを動かす(相手からは、こちらの種族だけが見える)
function oppPickResult(){return pickCached('op',oppPickResult0);}
function oppPickResult0(){
  const op=S.opp6.filter(Boolean);if(!op.length)return null;
  const op6=padOpp(op),my=S.team.map(t=>t.species);
  let extra=null;try{extra=CF.previewFeatures({my:op6.map(x=>({species:x})),op:my.map(x=>({species:x}))});}catch(e){}
  const r=E.rankPreview(op6,my,extra),n=op.length;
  const order=[...Array(n).keys()].sort((a,b)=>r.bring[b]-r.bring[a]);
  // 相手も、メガシンカしそうなポケモン(上位勢の半分以上がメガストーンを持たせている種族)を入れてくると見込む
  const {top,megaNote}=withMega(order,r.bring,[...Array(n).keys()].filter(i=>{const lm=CF.likelyMega(op[i]);return lm&&lm.p>=.5;}));
  return{bring:r.bring,lead:r.lead,order,top,megaNote,leadIdx:top.reduce((a,b)=>r.lead[b]>r.lead[a]?b:a,top[0])};
}
function renderPick(){
  const res=pickResult();
  if(res&&(!S.pick||S.pick.auto)){S.pick={sel:res.top.slice(),lead:res.lead,auto:true};}
  // メガ枠: メガシンカは1回の対戦で1匹だけ。メガストーンを持たせている割合の合計が1を超えるなら、割り引いて「この中のどれがメガか」の見込みにする
  const lms=S.opp6.map(s=>s?CF.likelyMega(s):null),sumP=lms.reduce((a,x)=>a+(x?x.p:0),0),scaleP=sumP>1.2?1.2/sumP:1;
  // 枠に、相手の立場の選出の予想(選ばれやすさ・いちばんありそうな先発)も出す。oi: 枠の番号 → 入っている相手だけの番号
  const opr=oppPickResult(),oi=[];{let k=0;S.opp6.forEach((s,i)=>{oi[i]=s?k++:null;});}
  const opSlots=S.opp6.map((s,i)=>{const lm=lms[i],mg=lm&&lm.p>=.5?lm.to:null,q=lm?lm.p*scaleP:0;
    return `<button class="slot ${s?'fill':''}" data-act="opp" data-i="${i}" aria-label="相手の${i+1}匹目${s?'('+esc(nm(s))+')':''}を選ぶ">${s?`<span class="nm">${esc(nm(s))}</span><span class="tt2">${types(s)}</span>${q>=0.1?`<span class="note">メガ枠 ${pctTxt(q)}${mg?'':''}</span>`:''}${opr&&opr.bring[oi[i]]!=null?`<span class="note">選出 ${pctTxt(opr.bring[oi[i]])}${oi[i]===opr.leadIdx?' ・先発?':''}</span>`:''}`:`<span class="note">＋ ${i+1}匹目</span>`}</button>`;}).join('');
  let list='<p class="note">相手のポケモンを入れると、おすすめの選出が出ます。</p>';
  if(res){
    const mn=res.megaNote;
    const megaMsg=!mn?'':mn.kind==='swap'?`<p class="info">メガシンカできる${esc(nm(S.team[mn.in].species))}を入れるため、${esc(nm(S.team[mn.out].species))}と入れ替えています。</p>`
      :`<p class="info">${esc(nm(S.team[mn.mon].species))}(メガシンカ)は、この相手にはかなり不利なので、メガシンカなしの選出にしています。</p>`;
    const pwBox=res.pickWin?`<div class="box" style="margin:0 0 10px"><h3>自己対戦で勝てる選出</h3>${res.pickWin.slice(0,3).map((o,j)=>`<div class="obs"><span><b>${j+1}.</b> ${esc(nm(S.team[o.slots[0]].species))}先発・${o.slots.slice(1).map(k=>esc(nm(S.team[k].species))).join('・')} <b>${pctTxt(o.p)}</b>${recWL(o.slots)}</span><button class="btn sm" data-act="pickopt" data-i="${j}">これにする</button></div>`).join('')}<p class="note">このパーティで、いろいろな相手の6匹に全部の選出(3匹と先発)を戦わせた自己対戦から学んだ勝率の見込みです(ボット同士の数字で、相手のポケモンが分かっている分だけで計算)。下のバーは、上位勢の選出をまねたモデルの選ばれやすさです。</p></div>`:'';
    const unk=res.unknown&&res.unknown.length?`<p class="info">自己対戦の相手に少なかったため、このモデルが考えに入れていない相手: <b>${res.unknown.map(x=>esc(nm(x))).join('・')}</b>。下の「相性で選ぶと」も見てください。</p>`:'';
    const PM=pickMatrix(),winsOf=i=>PM?PM.op.map((_,j)=>j).filter(j=>PM.M[i][j].win>=1).map(j=>nm(PM.os[j].f.species)):[];
    list=res.order.map(i=>{const t=S.team[i],on=S.pick.sel.includes(i),ld=S.pick.lead===i,w=on?winsOf(i):[];
      return `<div class="pk ${on?'sel':''}"><button class="pkm" data-act="psel" data-i="${i}" aria-pressed="${on}" aria-label="${esc(nm(t.species))}を${on?'外す':'選ぶ'}"><span class="ck2">${on?'✓':''}</span>
      <span class="nm">${esc(nm(t.species))} ${types(t.species)} ${t.mega?'<span class="badge g">メガ</span>':''}</span>
      <span class="meter"><i style="width:${(res.r.bring[i]*100).toFixed(0)}%;background:${on?'var(--acc)':'var(--sub)'}"></i></span>
      <span class="rmeta"><span>選ばれやすさ <b>${(res.r.bring[i]*100).toFixed(0)}%</b></span><span>先発らしさ <b>${(res.r.lead[i]*100).toFixed(0)}%</b></span></span>${on&&PM?`<span class="rwin">${w.length?`1対1で勝てる: ${esc(w.join('・'))}`:'1対1で勝てる相手はいない'}</span>`:''}</button>
      <div class="pact">${on?`<button class="btn sm ${ld?'on':''}" data-act="plead" data-i="${i}" ${ld?'aria-pressed="true"':''}>${ld?'先発':'先発に'}</button>`:''}</div></div>`;}).join('');
    list=pwBox+unk+megaMsg+`<div class="recs">${list}</div>`;
  }
  LASTPICK=res?{mons:res.order.map(i=>({name:nm(S.team[i].species),key:Explainer.kata(nm(S.team[i].species)),species:S.team[i].species,mega:S.team[i].mega||null,row:res.r.rows[i],bring:res.r.bring[i],lead:res.r.lead[i],chosen:S.pick.sel.includes(i),isLead:S.pick.lead===i})),nameOf:x=>nm(x),
    megaNote:res.megaNote?Object.assign({},res.megaNote,{names:{in:res.megaNote.in!=null?nm(S.team[res.megaNote.in].species):null,out:res.megaNote.out!=null?nm(S.team[res.megaNote.out].species):null,mon:res.megaNote.mon!=null?nm(S.team[res.megaNote.mon].species):null}}):null,
    my:S.team.map(t=>({species:t.species,mega:t.mega||null,moves:t.moves.filter(Boolean),item:t.item||null,ability:t.ability,set:{nature:t.nature||'serious',sp:Object.assign({},t.sp)}})),op:S.opp6.filter(Boolean),oppPick:oppPickResult}:null;
  const ready=S.pick&&S.pick.sel.length===3&&S.pick.sel.includes(S.pick.lead);
  const nOp=S.opp6.filter(Boolean).length;
  const who=S.pick&&S.pick.sel.length?(ready?`先発 <b>${esc(nm(S.team[S.pick.lead].species))}</b><br>${S.pick.sel.filter(i=>i!==S.pick.lead).map(i=>esc(nm(S.team[i].species))).join('・')}${(()=>{const mg=S.pick.sel.filter(i=>S.team[i].mega);return mg.length?` <small>メガ: ${mg.map(i=>esc(nm(S.team[i].species))).join('・')}${mg.length>1?'(1匹だけ)':''}</small>`:'';})()}`:S.pick.sel.length<3?`あと${3-S.pick.sel.length}匹 選んでください(${S.pick.sel.length}/3)`:S.pick.sel.length>3?`${S.pick.sel.length-3}匹 外してください(${S.pick.sel.length}/3)`:'「先発に」を押して先発を決めてください'):'相手を入れると選出が出ます';
  const guide=S.guideDone?'':`<div class="box guide"><h3>使い方(3つだけ)</h3><ol><li><b>パーティ</b>: 自分の6匹を入れます(見本が入っています)。</li><li><b>選出</b>: 相手の6匹を入れると、おすすめの3匹と先発が出ます。「この3匹で始める」で対戦へ。</li><li><b>対戦</b>: いちばん上のおすすめを見て、行動したら「これにした」。ターンの結果(相手の行動とHP)を入れると、相手の型を絞り込んで次のおすすめが出ます。</li></ol><p class="note">バッジ(「確定2発」など)を押すと、ことばの説明が出ます。</p><button class="btn pri sm" data-act="guideok">わかった</button></div>`;
  $('v-pick').innerHTML=`${guide}${S.sampleOpp?'<p class="info"><b>いまは見本の相手です。</b>対戦の選出画面で見えた相手の6匹を、「名前でまとめて入れる」か、枠を押して入れてください。</p>':''}<div class="sec"><h2>相手の6匹 <span class="tmr" data-since="${S.pickAt&&!(S.battle&&!S.battle.over)?S.pickAt:''}" aria-label="選出の経過時間"></span></h2><div class="row"><button class="btn sm" data-act="bulk">名前でまとめて入れる</button><button class="btn sm" data-act="oppclear">クリア</button></div></div>${!S.opp6.some(Boolean)?`<div class="row" style="flex-wrap:nowrap;gap:6px;margin:4px 0 8px"><input id="bulkInline" type="text" enterkeyhint="done" placeholder="相手の6匹の名前(スペースで区切る)" aria-label="相手の6匹の名前をまとめて入れる" style="flex:1;min-width:0"><button class="btn sm pri" data-act="bulkinline">入れる</button></div>`:''}${S.sampleOpp?'<p class="note">見本: 上位の対戦でよく見た6匹を入れてあります。枠を押すと入れ替えられます。</p>':''}
   <div class="slots">${opSlots}</div>
   <div class="sec"><h2>あなたの選出</h2></div>${pickModelNote()}${pickChecks(res)}${nOp&&nOp<6?`<p class="warn">相手は${nOp}匹だけ入っています。残りは、上位勢でよく使われるポケモンで仮に埋めて計算しています。</p>`:''}${list}${pickWarn()}
   <p class="note">${res&&res.pickWin?'おすすめは、このパーティ専用の選出の勝率モデル(自己対戦)で選んでいます。':'上位プレイヤーの選出をまねたモデルです(検証では3匹中平均2匹が上位勢と一致)。'}押すと選ぶ・外すを切り替えられます。メガストーンを持つポケモンは、かなり不利な相手でなければ選出に入れます。</p>
   ${res?`<h2>選出の分析</h2>${pickExtras(res)}`:''}
   <div class="actpad"></div><div class="actbar"><div class="in"><div class="who3">${who}</div><button class="btn pri big" data-act="start" ${ready?'':'disabled'}>この3匹で始める</button></div></div>`;
  tickTimer();
}
