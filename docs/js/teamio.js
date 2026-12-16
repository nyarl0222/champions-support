// パーティの読み込み・書き出し(Showdown形式)と「AIに聞く」
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
// ---------- パーティの読み込み・書き出し(Showdown形式) ----------
const STAT_EN={hp:'HP',atk:'Atk',def:'Def',spa:'SpA',spd:'SpD',spe:'Spe'};
// 日本語の名前でも読み込めるように: 日本語名(ひらがな・カタカナのちがいは区別しない)から ID を探す
const jaKey=x=>{try{return Explainer.kata(String(x||'').trim()).replace(/\s+/g,'');}catch(e){return String(x||'').trim();}};
let JA_IX=null;
function jaFind(kind,name){if(!JA_IX){JA_IX={};const add=(k,obj,f)=>{const m=new Map();for(const [id,v] of Object.entries(obj||{})){const j=f(v,id);if(j)m.set(jaKey(j),id);}JA_IX[k]=m;};
    add('sp',D.species,v=>v.ja);add('it',D.items,v=>v.ja);add('mv',D.moves,v=>v.ja);add('nat',D.natures,v=>v.ja);add('ab',D.abilityJa,v=>v);}
  return JA_IX[kind].get(jaKey(name))||null;}
function parseShowdown(txt){
  const blocks=String(txt).replace(/\r/g,'').split(/\n\s*\n/).map(x=>x.trim()).filter(Boolean),team=[],bad=[];let conv=false;
  for(const blk of blocks.slice(0,6)){
    const lines=blk.split('\n').map(x=>x.trim());
    let [head,item]=lines[0].replace(/＠/g,'@').split('@').map(x=>x&&x.trim());
    head=head.replace(/\((M|F)\)\s*$/,'').trim();const mm=head.match(/\(([^()]+)\)\s*$/);const name=mm?mm[1]:head;
    let sid=toId(name);
    if(!sp(sid)){const f=Object.keys(D.species).find(k=>toId(D.species[k].en)===sid);if(f)sid=f;}
    if(!sp(sid))sid=jaFind('sp',name)||sid;
    if(!sp(sid)){bad.push(name);continue;}
    if(sp(sid).mega)sid=sp(sid).base;
    if(!sp(sid)){bad.push(name);continue;}
    const t={species:sid,ability:sp(sid).ab[0],moves:[],mega:null,item:null,nature:'serious',sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}};
    if(item){const iid=D.items[toId(item)]?toId(item):jaFind('it',item);if(iid&&D.items[iid])t.item=iid;else bad.push(item);}
    for(const ln of lines.slice(1)){
      if(/^(Ability|特性|とくせい)\s*[:：]/i.test(ln)){const v=ln.split(/[:：]/)[1],ab=sp(sid).ab.includes(toId(v))?toId(v):jaFind('ab',v);if(ab&&sp(sid).ab.includes(ab))t.ability=ab;else bad.push(ln);}
      else if(/^EVs:/i.test(ln)){const ps=ln.slice(4).split('/').map(x=>x.trim().match(/^(\d+)\s+(HP|Atk|Def|SpA|SpD|Spe)$/i)).filter(Boolean);const big=ps.some(m=>+m[1]>32);if(big)conv=true;
        for(const m of ps){const v=big?Math.min(32,Math.round(+m[1]/8)):Math.min(32,+m[1]);t.sp[Object.keys(STAT_EN).find(k=>STAT_EN[k].toLowerCase()===m[2].toLowerCase())]=v;}}
      else if(/Nature$/i.test(ln)){const n=toId(ln.replace(/Nature$/i,''));if(D.natures[n])t.nature=n;}
      else if(/(性格|せいかく)\s*[:：]|^\S+\s*(な)?性格$/.test(ln)||jaFind('nat',ln.replace(/(性格|せいかく)\s*[:：]?|な?性格$/g,''))){const n=jaFind('nat',ln.replace(/(性格|せいかく)\s*[:：]?|な?性格$/g,''));if(n)t.nature=n;}
      else if(/^[-ー・]/.test(ln)){const raw=ln.replace(/^[-ー・]\s*/,''),mid=D.moves[toId(raw)]?toId(raw):jaFind('mv',raw);if(mid&&D.moves[mid])t.moves.push(mid);else bad.push(raw.trim());}
    }
    t.moves=t.moves.slice(0,4);
    if(t.item&&D.items[t.item].mega){const mg=D.items[t.item].mega.find(x=>sp(x)&&sp(x).base===sid);if(mg)t.mega=mg;}
    team.push(t);
  }
  return{team,bad,conv};
}
function exportShowdown(){
  return S.team.map(t=>{const s=sp(t.species),L=[s.en+(t.item?' @ '+D.items[t.item].en:''),'Ability: '+(s.abEn[s.ab.indexOf(t.ability)]||s.abEn[0]),'Level: 50'];
    const ev=STATS.filter(k=>t.sp[k]).map(k=>t.sp[k]+' '+STAT_EN[k]).join(' / ');if(ev)L.push('EVs: '+ev);
    L.push((D.natures[t.nature]||D.natures.serious).en+' Nature');t.moves.filter(Boolean).forEach(m=>L.push('- '+D.moves[m].en));return L.join('\n');}).join('\n\n');
}
// パーティをURL1本で共有する(#team= のあとに Showdown形式を base64url で入れる)
function teamURL(){const b=btoa(unescape(encodeURIComponent(exportShowdown()))).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');return location.origin+location.pathname+'#team='+b;}
async function shareTeam(){const url=teamURL();
  try{if(navigator.share){await navigator.share({title:'パーティ',url});return;}}catch(e){if(e&&e.name==='AbortError')return;}
  try{await navigator.clipboard.writeText(url);toast('共有用のURLをコピーしました',2500);}catch(e){prompt('このURLをコピーしてください',url);}}
// 開いたURLが共有されたパーティなら、確かめてから読み込む
function readTeamHash(){
  const h=location.hash;if(!h.startsWith('#team='))return false;let txt='';
  try{let b=h.slice(6).replace(/-/g,'+').replace(/_/g,'/');while(b.length%4)b+='=';txt=decodeURIComponent(escape(atob(b)));}catch(e){}
  try{history.replaceState(null,'',location.pathname+'#party');}catch(e){location.hash='#party';}
  const r=txt?parseShowdown(txt):{team:[]};
  if(!r.team.length){toast('共有されたパーティを読み込めませんでした',3000);return true;}
  if(confirm(`共有されたパーティ(${r.team.map(t=>nm(t.species)).join('・')})を読み込みますか?\nいまのパーティは置きかわります(保存したパーティは残ります)。`)){r.team.forEach((t,j)=>{S.team[j]=t;});S.pick=null;save();toast('パーティを読み込みました',2500);}
  return true;
}
function openImport(){formKind='imp';$('fmT').textContent='Showdown形式で読み込む';
  $('fmB').innerHTML=`<div class="frm"><p class="note">Showdownのチームビルダーで「Import/Export」から書き出した文字を貼り付けます。読み込んだ数だけ、上から順に入れ替えます。</p><details class="info"><summary>書き方の見本</summary><pre style="white-space:pre-wrap;margin:6px 0 0;font:13px/1.4 ui-monospace,monospace">Garchomp @ Focus Sash
Ability: Rough Skin
EVs: 2 HP / 32 Atk / 32 Spe
Jolly Nature
- Earthquake
- Scale Shot
- Stealth Rock
- Rock Tomb</pre><p class="note" style="margin:4px 0 0">日本語の名前(ガブリアス @ きあいのタスキ など)でも読み込めます。EVs の数字は能力ポイント(0〜32)です。</p></details><textarea id="fTxt" rows="12" style="width:100%;font:14px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px"></textarea><p class="warn" id="fErr" role="alert"></p><button class="btn pri" data-act="impgo">読み込む</button></div>`;
  openLayer('form');}
function openExport(){formKind='exp';$('fmT').textContent='Showdown形式で書き出す';
  $('fmB').innerHTML=`<div class="frm"><textarea id="fTxt" rows="14" readonly style="width:100%;font:14px/1.4 ui-monospace,monospace;border-radius:10px;border:1px solid var(--line);background:var(--bg);color:var(--ink);padding:8px">${esc(exportShowdown())}</textarea><p class="note" id="fErr" role="alert"></p><button class="btn pri" data-act="copy">コピー</button></div>`;
  openLayer('form');}

// ---------- AIに聞く ----------
let CHAT=(()=>{try{return JSON.parse(sessionStorage.getItem('chat')||'[]');}catch(e){return [];}})();
function view(){const h=location.hash.slice(1);return ['party','pick','battle'].includes(h)?h:(S.battle?'battle':'pick');}
function drawChat(chips){
  $('chatLog').innerHTML=CHAT.map(m=>m.u?`<div class="msg u">${esc(m.u)}</div>`:`<div class="msg a">${m.a}</div>`).join('');
  $('chatChips').innerHTML=(chips||[]).map(c=>`<button class="chip" data-act="cask" data-q="${esc(c)}">${esc(c)}</button>`).join('')+(CHAT.length>6?'<button class="chip" data-act="chatclear">会話を消す</button>':'');
  // 直近の会話は端末に残す(アプリを開き直しても続きから聞ける)
  try{sessionStorage.setItem('chat',JSON.stringify(CHAT.slice(-20)));}catch(e){}
  const L=$('chatLog');L.scrollTop=L.scrollHeight;
}
// 「AIに聞く」で使う計算。対戦の外でも、ダメージ・素早さ・対策・パーティの弱点・設置技を答えられるように
// (自分のパーティにいるポケモンは入れた型、ほかは上位勢でいちばん多い型で計算する)
const CHAT_TOOLS={
  F:{weather:null,terrain:null,trickroom:false,meConds:{},opConds:{}},
  side(sid){const t=S.team.find(t=>t.species===sid||t.mega===sid);if(t){const a=AN.mySide([t])[0];return{s:a.s,mv:a.mv,mine:true};}const o=AN.oppSide(sid);return{s:o.s,mv:o.mv,mine:false};},
  setText(x){const s=x.s.spec,n=D.natures[s.nature],v=s.sp||{},L=['hp','atk','def','spa','spd','spe'].map((k,i)=>v[k]?'HABCDS'[i]+v[k]:'').filter(Boolean).join(' ');return `${x.mine?'あなたの型':'よくある型'}: ${n?n.ja:''}${L?' '+L:''}${s.item?' @'+itn(s.item):''}`;},
  calc(a,b,mid){const A=this.side(a),Bd=this.side(b),h=CF.hit(A.s,Bd.s,mid,this.F,A.mine);if(!h)return null;
    // 何発か(16通りの乱数の組み合わせ。相手は持ち物の見込みで重みづけ)
    let k=null;try{const odds=Bd.mine?null:CF.itemOddsOf({species:b,moves:[]});k=odds&&odds.length>1?CF.nhkoMix(A.s,Bd.s,mid,this.F,A.mine,{},odds):CF.nhko(A.s,Bd.s,mid,this.F,A.mine,{});}catch(e){}
    return{lo:h.min,hi:h.max,ko:h.ko,acc:h.acc,a:this.setText(A),b:this.setText(Bd),label:k?CalcFeat.koLabel(k):'',more:k?koMore(k):'',notes:k?koNotes(k):''};},
  best(a,b,n){const A=this.side(a),Bd=this.side(b);return A.mv.map(mid=>{const h=CF.hit(A.s,Bd.s,mid,this.F,A.mine);return h?{mid,lo:h.min,hi:h.max,ko:h.ko}:null;}).filter(x=>x&&x.hi>0).sort((x,y)=>y.hi-x.hi).slice(0,n||3)
    .map(x=>{try{const k=CF.nhko(A.s,Bd.s,x.mid,this.F,A.mine,{});x.label=k?CalcFeat.koLabel(k):'';}catch(e){}return x;});},
  // 計算画面で開くボタン
  open(a,b,mid){return `<button class="chip" data-act="dcalcq" data-a="${esc(a)}" data-b="${esc(b)}" data-id="${esc(mid||'')}">ダメージ計算の画面で開く</button>`;},
  duel(a,b){const A=this.side(a),Bd=this.side(b);return AN.duel({s:A.s,mv:A.mv},{s:Bd.s,mv:Bd.mv});},
  counters(sid){const o=AN.oppSide(sid);return AN.mySide(S.team).map(a=>({species:a.t.species,d:AN.duel(a,o)}));},
  hazard(mid,sid){const ty=sp(sid).types,hp=RU.grounded('op',{species:sid,hp:1,vol:[]},null);
    if(mid==='stealthrock'){const e=RU.eff('Rock',ty);return{pct:12.5*e,e};}if(mid==='spikes')return{pct:hp?12.5:0,note:hp?'1回なら1/8。2回で1/6、3回で1/4':'浮いているので受けない'};if(mid==='toxicspikes')return{pct:0,note:hp?'どく(2回まくと もうどく)。どくタイプが出ると消える':'浮いているので受けない'};if(mid==='stickyweb')return{pct:0,note:hp?'すばやさ -1':'浮いているので受けない'};return null;},
  moveNote(mid){try{const n=RU.check(mid,'me',{species:'pikachu',hp:1,vol:[],boosts:{}},null,null);return n&&n.note||'';}catch(e){return '';}},
};
const chatCtx=()=>({view:view(),battle:view()==='battle'&&S.battle?LAST:null,pick:view()==='pick'?LASTPICK:null,team:S.team,valTop1:D.valTop1,tools:CHAT_TOOLS});
function ask(q){
  q=String(q||'').trim();if(!q)return;
  let r;
  try{r=X.answer(q,chatCtx());}catch(e){console.warn('explain',e);r={html:'<p>うまく答えられませんでした。別の聞き方を試してください。</p>',chips:[]};}
  CHAT.push({u:q});CHAT.push({a:r.html});CHAT=CHAT.slice(-40);drawChat(r.chips);
}
function openChat(q){
  openLayer('chat');
  if(q)ask(q);else if(!CHAT.length){const c=chatCtx();CHAT.push({a:X.help(c)});drawChat(X.defaultChips(c));}
  else drawChat(X.defaultChips(chatCtx()));
}
$('chatForm').addEventListener('submit',ev=>{ev.preventDefault();const q=$('chatQ').value;$('chatQ').value='';ask(q);});
