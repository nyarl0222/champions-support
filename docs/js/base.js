// アプリ全体で使う定数・名前・能力・保存(ほかのファイルより先に読む)
// (index.html から読み込む。ファイルどうしは同じ global の名前を使う。読み込む順は index.html の <script> の順)
const TC={Normal:'#9a9c9a',Fire:'#e62829',Water:'#2980ef',Electric:'#d9a800',Grass:'#3fa129',Ice:'#2fb8dc',Fighting:'#ff8000',Poison:'#9141cb',Ground:'#915121',Flying:'#6fa3df',Psychic:'#ef4179',Bug:'#839212',Rock:'#a39b6f',Ghost:'#704170',Dragon:'#5060e1',Dark:'#624d4e',Steel:'#5a97ad',Fairy:'#e05ee0'};
const ST={brn:'やけど',par:'まひ',psn:'どく',tox:'もうどく',slp:'ねむり',frz:'こおり'};
const BO={atk:'こうげき',def:'ぼうぎょ',spa:'とくこう',spd:'とくぼう',spe:'すばやさ'};
const SL={hp:'H',atk:'A',def:'B',spa:'C',spd:'D',spe:'S'};
const SLN={hp:'HP',atk:'こうげき',def:'ぼうぎょ',spa:'とくこう',spd:'とくぼう',spe:'すばやさ'};
const WE={sunnyday:'はれ',raindance:'あめ',sandstorm:'すなあらし',snowscape:'ゆき'};
const TE={electricterrain:'エレキフィールド',grassyterrain:'グラスフィールド',mistyterrain:'ミストフィールド',psychicterrain:'サイコフィールド'};
const CO={stealthrock:'ステルスロック',spikes:'まきびし',toxicspikes:'どくびし',stickyweb:'ねばねばネット',reflect:'リフレクター',lightscreen:'ひかりのかべ',auroraveil:'オーロラベール',tailwind:'おいかぜ',safeguard:'しんぴのまもり'};
const VO={substitute:'みがわり',confusion:'こんらん',leechseed:'やどりぎ',taunt:'ちょうはつ',encore:'アンコール',yawn:'あくび',partiallytrapped:'バインド',trapped:'にげられない',octolock:'たこがため',saltcure:'しおづけ',curse:'のろい',aquaring:'アクアリング',ingrain:'ねをはる',flashfire:'もらいび',charge:'じゅうでん(次のでんき技2倍)',glaiverush:'ブレイブチャージのあと(受けるダメージ2倍・必ず当たる)',focusenergy:'きあいだめ(急所に当たりやすい)',healblock:'かいふくふうじ',disable:'かなしばり',torment:'いちゃもん',throatchop:'じごくづき(音の技が出せない)',perishsong:'ほろびのうた',destinybond:'みちづれ(たおすと道連れ)',magnetrise:'でんじふゆう'};
// 対戦中のタイプ(へんげんじざい・みずびたしなどで変わったら、そのタイプ)
const typesNowHtml=m=>m.typesNow?m.typesNow.map(t=>t==='???'?'<span class="t" style="background:#888">なし</span>':tchip(t)).join(' ')+' <small class="tchg">変化</small>':types(m.species);
// 状態異常・状態変化・能力変化の短い表示
function stateTags(m){
  const a=[];
  if(m.status){let t=ST[m.status];
    if(m.status==='slp'){const si=RU.sleepInfo(m);if(si)t+=si.pWake>=1?'(次は起きる)':si.pWake>0?`(起きる${pctTxt(si.pWake)})`:'(次も眠る)';}
    if(m.status==='tox')t+=`(${(m.toxN||0)+1}/16)`;
    a.push(t);}
  if(m.disguiseBroken)a.push('ばけのかわ はがれた');
  if(m.transformInto)a.push(`へんしん: ${nm(m.transformInto)}`);
  for(const v of m.vol||[])if(VO[v]){if(v==='partiallytrapped'){const l=RU.trapLeft(m);a.push(`バインド${l?(l.lo===l.hi?`(あと${l.hi})`:`(あと${l.lo}〜${l.hi})`):''}`);}
    else if(v==='perishsong')a.push(`ほろびのうた(あと${Math.max(1,4-(m.perishN||0))})`);
    else if(v==='disable'&&m.disableMove&&D.moves[m.disableMove])a.push('かなしばり: '+mvn(m.disableMove));
    else if(v==='encore'&&m.encoreMove&&D.moves[m.encoreMove])a.push('アンコール: '+mvn(m.encoreMove));
    else if(v==='substitute'&&m.subHP)a.push(`みがわり(残り 最大HPの約${Math.max(1,Math.round(m.subHP*100))}%)`);
    else a.push(VO[v]);}
  if(m.abilityNow)a.push('特性 '+(m.abilityNow==='_none'?'なし':abName(m.abilityNow)));
  const b=Object.entries(m.boosts||{}).filter(([,v])=>v).map(([k,v])=>`${SL[k]||(k==='accuracy'?'命中':k==='evasion'?'回避':k)}${v>0?'+':''}${v}`);if(b.length)a.push(b.join(' '));
  return a;
}
const SAMPLE_OPP=['garchomp','primarina','golisopod','dragonite','heatran','gholdengo'];
const STATS=['hp','atk','def','spa','spd','spe'];
const KEY='champions-support-v1';
const CHOICE=new Set(['choiceband','choicespecs','choicescarf']);
const isConsumable=it=>!!it&&(/berry$/.test(it)||/gem$/.test(it)||['focussash','airballoon','whiteherb','mentalherb','powerherb','weaknesspolicy','ejectbutton','redcard','ejectpack','mirrorherb'].includes(it));
const RESIST={Fire:'occaberry',Water:'passhoberry',Electric:'wacanberry',Grass:'rindoberry',Ice:'yacheberry',Fighting:'chopleberry',Poison:'kebiaberry',Ground:'shucaberry',Flying:'cobaberry',Psychic:'payapaberry',Bug:'tangaberry',Rock:'chartiberry',Ghost:'kasibberry',Dragon:'habanberry',Dark:'colburberry',Steel:'babiriberry',Fairy:'roseliberry',Normal:'chilanberry'};
const $=id=>document.getElementById(id);
const esc=s=>String(s??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const kata=s=>String(s||'').replace(/[ぁ-ゖ]/g,c=>String.fromCharCode(c.charCodeAt(0)+96)).toLowerCase();
const toId=s=>String(s||'').toLowerCase().replace(/[^a-z0-9]/g,'');
let D,E,K,CF,X,RU,AN,S,LAST=null,LASTPICK=null;
// 描き直しても開いたままにする折りたたみ(<details data-keep="名前">)。開いているものの名前
const KEEP=new Set();
const kopen=(k,dflt)=>(KEEP.has(k)||(dflt&&!KEEP.has('-'+k)))?'open':'';

// ---------- 読み込み(進み具合を表示) ----------
async function getJSON(url,label){
  // 通信が一時的に切れたときのために、1回だけやり直す
  let r;try{r=await fetch(url);}catch(e){await new Promise(z=>setTimeout(z,1500));r=await fetch(url);}
  if(!r.ok){await new Promise(z=>setTimeout(z,1500));r=await fetch(url);}if(!r.ok)throw new Error(url+' '+r.status);
  const rd=r.body&&r.body.getReader?r.body.getReader():null;
  if(!rd)return r.json();
  const parts=[];let n=0;
  for(;;){const {done,value}=await rd.read();if(done)break;parts.push(value);n+=value.length;$('load').textContent=label+' '+(n/1048576).toFixed(1)+' MB 受信';}
  const all=new Uint8Array(n);let o=0;for(const p of parts){all.set(p,o);o+=p.length;}
  return JSON.parse(new TextDecoder().decode(all));
}

// ---------- 名前など ----------
const sp=id=>D.species[id];
const nm=id=>id&&sp(id)?sp(id).ja:'?';
const mvn=id=>D.moves[id]?D.moves[id].ja:id;
const itn=id=>id&&D.items[id]?D.items[id].ja:'なし';
// タイプの札の色(白い文字が読めるよう、明るいタイプは少し濃くする。でんきは黒い文字)
const TCC={Normal:'#737473',Fire:'#e12728',Water:'#2473d7',Electric:'#e0ad00',Grass:'#348522',Ice:'#207e97',Fighting:'#b75c00',Poison:'#9141cb',Ground:'#915121',Flying:'#5176a2',Psychic:'#d2396a',Bug:'#6e7a0f',Rock:'#7b7554',Ghost:'#704170',Dragon:'#5060e1',Dark:'#624d4e',Steel:'#497b8d',Fairy:'#b04ab0'};
// 画面を動かすスクロール(端末で「動きを減らす」にしていれば、すぐに移る)
const SMOOTH=()=>window.matchMedia&&matchMedia('(prefers-reduced-motion: reduce)').matches?'auto':'smooth';
const tchip=t=>`<span class="t" style="background:${TCC[t]||TC[t]||'#666'}${t==='Electric'?';color:#1d1d1d':''}">${esc(D.typeJa[t]||t)}</span>`;
const types=id=>(sp(id)?sp(id).types:[]).map(tchip).join(' ');
const megasOf=base=>Object.keys(D.species).filter(k=>D.species[k].mega&&D.species[k].base===base);
// メガシンカ: 1回の対戦で1匹だけ。技を選んだターンのはじめにメガシンカし、そのターンからタイプ・特性・種族値が変わる
const megaUsed=side=>!!S.battle&&S.battle[side].mons.some(m=>m.mega);
// (溜めている・あばれている・反動のターンは、行動を選べないのでメガシンカできない)
function myPlan(m){if(!m||m.mega||m.hp<=0||m.lock||m.recharge)return null;const t=S.team[m.slot];if(!t||!t.mega||megaUsed('me')||S.battle.noMega)return null;return t.mega;}
// Showdownの統計の説明(ゲームのデータにいないポケモンは、こちらから)
const usageSrcTxt0=u=>{u=u||{};if(u.kind!=='stats')return '対戦の記録';const L=String(u.format||'').replace(/^gen9championsbssreg/,'');return `${u.month||''} Reg ${L.slice(0,1).toUpperCase()}-${L.slice(1).toUpperCase()}`;};
// 使用率の出どころ(ゲーム内のバトルデータ、全プレイヤーの統計なら、その月とルール)
const usageSrcTxt=()=>{const u=D.usageSource||{};
  if(u.kind==='ingame'){const d=String(u.date||'').split('_');return `ゲーム内のランクバトル・シングル(シーズン${u.season||''}${d.length===3?`・${+d[1]}/${+d[0]}時点`:''})`;}
  if(u.kind!=='stats')return '対戦の記録';const L=String(u.format||'').replace(/^gen9championsbssreg/,'');return `${u.month||''} Reg ${L.slice(0,1).toUpperCase()}-${L.slice(1).toUpperCase()}${u.battles?`・${Number(u.battles).toLocaleString()}戦`:''}`;};
// 相手の型の見込み(全プレイヤーの使用率の統計か、対戦の記録から。見えた技・持ち物で絞る)
const oppEvidence=m=>({species:m.species,item:m.item,itemGone:m.itemGone,moves:m.moves||[],ability:m.ability,canMega:!m.mega&&!megaUsed('op'),
  notChoice:!!m.notChoice,notAV:!!m.notAV,notItems:m.notItems||[],acts:m.acts||0,sideMega:!m.mega&&megaUsed('op'),speObs:(m.obs||[]).filter(o=>o.kind==='spe'&&o.me),boosts:m.boosts,status:m.status,abilityNow:m.abilityNow});
const oppSetGuess=m=>m?CF.setPosterior(oppEvidence(m)):null;
// 計算に使う相手の型: 記録(ダメージ・行動順)からの絞り込みがあればそれ、なければ型の見込みのいちばん高い型(5割以上)の、いちばん多い振り方
function oppRepSet(m,inf){const r=CF.repSet(m.species,inf);if(r)return r;let g=null;try{g=CF.guessSet(oppEvidence(m));}catch(e){}return g?{nature:g.nature,sp:g.sp,item:null,ability:null,guess:true}:null;}
function oppPlan(m){if(!m||m.mega||m.lock||m.recharge||megaUsed('op'))return null;return CF.megaPlan({species:m.species,item:m.item,itemGone:m.itemGone,moves:m.moves||[],ability:m.ability,canMega:true});}
const oppMegaP=m=>{const post=oppSetGuess(m);if(post)return post.filter(x=>x.set.mega).reduce((a,x)=>a+x.p,0);const lm=CF.likelyMega(m.species);return lm?lm.p:0;};
// メガシンカすると、タイプ・特性の変化(へんげんじざい・スキルスワップなど)は消える
// (メガシンカで上がる能力: スペシャルオーダーは とくこう+1)
const asForm=(m,to)=>{if(!to)return m;const bo=Object.assign({},m.boosts||{});if(sp(to)&&sp(to).ab[0]==='specialorder')bo.spa=Math.min(6,(bo.spa||0)+1);return Object.assign({},m,{species:to,typesNow:null,abilityNow:null,boosts:bo});};
// たおれた味方の数(おはかまいり・そうだいしょう)。さいきのいのりで復活した分も数える(Showdownと同じ)
const fainted=side=>S.battle?S.battle[side].mons.filter(m=>m.hp<=0).length+(S.battle[side].revived||0):0;
const abName=id=>D.abilityJa[id]||id||'';
function myFormSpec(m){return slotSpec(S.team[m.slot],asForm(m,myPlan(m)));}
function applyOppMega(m,v){if(!v||m.mega)return;m.preMega={ability:m.ability,item:m.item,itemGone:m.itemGone};m.species=v;m.mega=true;m.typesNow=null;m.abilityNow=null;m.proteanUsed=false;m.ability=sp(v).ab[0];m.item=sp(v).stone||K.stoneOf(v);m.itemGone=false;}
const hpCol=h=>h>.5?'var(--ok)':h>.2?'var(--mid)':'var(--low)';
const natLabel=id=>{const n=D.natures[id];if(!n)return '';const a=n.plus&&n.plus!==n.minus?`(${SL[n.plus]}↑${SL[n.minus]}↓)`:'(補正なし)';return n.ja+a;};
const usageOf=id=>sp(id)&&D.usage?D.usage[sp(id).base]:null;
// 同じ名前の姿ちがい(アローラ・ヒスイ・ロトムの家電 など): 使用率は姿を分けずに数えているので、「その姿にない特性・覚えない技」の割合から、その姿が使われている割合(多く見積もって)を出す
let FORM_C={d:null,m:{}};
function formShare(id){
  const s=sp(id);if(!s)return 0;if(FORM_C.d!==D)FORM_C={d:D,m:{}};if(id in FORM_C.m)return FORM_C.m[id];
  const u=(D.usage||{})[s.base];let x=1;
  if(u){const mg=new Set(megasOf(s.base).flatMap(k=>sp(k).ab)),tot=(u.abil||[]).reduce((a,[,c])=>a+c,0);
    if(tot>=20)x=Math.min(x,1-u.abil.filter(([a])=>!s.ab.includes(a)&&!mg.has(a)).reduce((a,[,c])=>a+c,0)/tot);
    const pool=new Set(s.pool||[]);if(pool.size&&u.n)for(const [k,c] of u.moves)if(!pool.has(k))x=Math.min(x,1-c/u.n);}
  return FORM_C.m[id]=Math.max(0,x);
}
// その名前のポケモンの、いちばん使われている姿(タイプ・特性・種族値が同じ見た目だけの違いは、元の姿のまま)
function bestForm(id){
  const s=sp(id);if(!s||s.mega||s.battleOnly||id!==s.base)return id;const sig=x=>x.types.join()+x.ab.join()+JSON.stringify(x.bs);let best=id,b=formShare(id);
  for(const [k,x] of Object.entries(D.species)){if(x.base!==s.base||x.mega||x.battleOnly||k===id||sig(x)===sig(s))continue;const v=formShare(k);if(v>b+0.02){b=v;best=k;}}
  return best;
}
const pctTxt=x=>Math.round(x*100)+'%';
// Showdownの丸め(0.5ちょうどは切り捨て)
const pkr=x=>x%1>0.5?Math.ceil(x):Math.floor(x);

// ---------- 自分のポケモンの能力 ----------
const myItem=m=>m&&m.itemNow!==undefined?m.itemNow:(S.team[m.slot]||{}).item||null;
function slotSpec(t,cur){
  // cur: 対戦中の状態(種族・能力変化・状態異常・HP)。なければパーティの基本の姿
  const species=cur?cur.species:t.species,s=sp(species);
  const ability=cur&&cur.abilityNow?cur.abilityNow:s.mega?s.ab[0]:t.ability;
  const spec={species,nature:t.nature||'serious',sp:Object.assign({},t.sp||{}),item:cur&&cur.itemNow!==undefined?cur.itemNow:(t.item||null),ability,boosts:cur?Object.assign({},cur.boosts):{},status:cur?(cur.status||''):''};
  if(cur){const mx=maxHPOf(t,species);spec.curHP=Math.max(1,Math.round(cur.hp*mx));if(cur.typesNow)spec.types=cur.typesNow.slice();const f=fainted('me');if(f)spec.alliesFainted=f;
    // ダメージ計算に効く状態: へんげんじざい・リベロを使った、もらいびが発動している、かるわざ(持ち物がなくなった)
    if(cur.proteanUsed)spec.proteanUsed=true;if((cur.vol||[]).includes('flashfire'))spec.flashFire=true;if(ability==='unburden'&&t.item&&cur.itemNow===null&&!cur.ubOff)spec.unburden=true;
    // じゅうでん(次のでんき技2倍)・メトロノーム(同じ技を続けて出した回数)・もうどくの回数
    if((cur.vol||[]).includes('charge'))spec.charged=true;if(cur.disguiseBroken)spec.disguiseBroken=true;if((cur.vol||[]).includes('glaiverush'))spec.glaiveRush=true;if(ability==='slowstart'&&(cur.turns_in||1)<=5)spec.slowStart=true;if(spec.item==='metronome'&&cur.last_move){spec.metroLast=cur.last_move;spec.metronomeN=cur.metronomeN||1;}if(cur.toxN)spec.toxN=cur.toxN;}
  // へんしんした(メタモン): 種族・性格・能力ポイント(HP以外)はうつした相手、HPは自分
  if(cur&&cur.transformInto&&sp(cur.transformInto)){const tf=cur.tfSet||CF.stdSet(cur.transformInto);spec.species=cur.transformInto;spec.nature=tf.nature||'serious';spec.sp=Object.assign({},tf.sp||{},{hp:(t.sp||{}).hp||0});spec.hpBase=sp(t.species).bs.hp;spec.ability=cur.abilityNow||spec.ability;}
  return spec;
}
function statOf(t,species,st){
  const s=sp(species),b=s.bs[st],v=(t.sp||{})[st]||0;
  if(st==='hp')return b===1?1:b+v+75;
  const n=D.natures[t.nature]||{};const m=n.plus===st&&n.minus!==st?1.1:n.minus===st&&n.plus!==st?.9:1;
  return Math.floor(m*(b+v+20));
}
const maxHPOf=(t,species)=>statOf(t,species,'hp');
const spTotal=t=>STATS.reduce((a,k)=>a+((t.sp||{})[k]||0),0);

// ---------- 保存 ----------
// 保存。端末の保存場所がいっぱいのときは、「1つ戻す」の控えを減らしてもう一度試し、それでもだめなら1回だけ知らせる
let SAVE_WARNED=false,SAVE_T=null;
// 押すたびに保存すると重い(戦績・「1つ戻す」の控えが多いと1回数十ミリ秒)ので、0.4秒まとめて保存する。
// 画面を閉じる・裏に回る・読み込み直す前は、すぐに保存する(flushSave)
function save(){if(SAVE_T)clearTimeout(SAVE_T);SAVE_T=setTimeout(saveNow,400);return true;}
function flushSave(){if(SAVE_T){clearTimeout(SAVE_T);SAVE_T=null;saveNow();}}
try{addEventListener('pagehide',flushSave);document.addEventListener('visibilitychange',()=>{if(document.visibilityState==='hidden')flushSave();});addEventListener('beforeunload',flushSave);}catch(e){}
function saveNow(){SAVE_T=null;try{localStorage.setItem(KEY,JSON.stringify(S));return true;}catch(e){}
  try{if(S&&S.hist&&S.hist.length>3){S.hist=S.hist.slice(-3);localStorage.setItem(KEY,JSON.stringify(S));return true;}}catch(e){}
  // まだ入らないとき: 古い記録(最新50件より前)の対戦の流れだけを消す(勝ち負け・選出・メモは残す)
  try{const R=S&&S.records;if(R&&R.length>50){let cut=0;R.slice(0,-50).forEach(r=>{if(r.log){delete r.log;cut++;}});if(cut){localStorage.setItem(KEY,JSON.stringify(S));if(typeof toast==='function')toast(`保存場所が足りないため、古い記録${cut}件の対戦の流れを消しました(勝ち負けとメモは残っています)`,5000);return true;}}}catch(e){}
  if(!SAVE_WARNED&&typeof toast==='function'){SAVE_WARNED=true;try{toast('端末に保存できませんでした(保存場所がいっぱいかもしれません)。戦績の書き出しで控えをとってください',6000);}catch(e){}}
  return false;}
function sampleTeam(){return D.sampleTeam.map(t=>{const m=megasOf(t.species).find(k=>D.species[k].stone===t.item)||null;return{species:t.species,ability:t.ability,moves:t.moves.slice(0,4),mega:m,item:t.item||null,nature:t.nature||'serious',sp:Object.assign({},t.sp)};});}
function migrate(s){
  // 前の版で保存したデータを、今の形に直す(能力ポイントなどを足す)
  const smp=sampleTeam();
  s.team=s.team.map(t=>{if(t.sp&&t.nature)return t;const m=smp.find(x=>x.species===t.species&&x.moves.join()===(t.moves||[]).join());return Object.assign({},t,m?{item:m.item,nature:m.nature,sp:m.sp}:{item:t.item||null,nature:'serious',sp:{hp:0,atk:0,def:0,spa:0,spd:0,spe:0}});});
  if(s.battle)for(const m of s.battle.op.mons){m.obs=m.obs||[];m.item=m.item||null;}
  return s;
}
// 保存したデータが壊れて読めないときは、消さずに別の名前で控えを残す(上書きで戦績が消えないように)
let LOAD_BROKEN=false;
function load(){let raw=null;try{raw=localStorage.getItem(KEY);const s=JSON.parse(raw||'null');if(s&&s.team&&s.team.length===6)return migrate(s);}catch(e){
    if(raw){LOAD_BROKEN=true;try{localStorage.setItem(KEY+'_broken_'+Date.now(),raw);}catch(x){}}}return null;}
const freshMon=(species,extra)=>Object.assign({species,base:species,hp:1,status:null,boosts:{},vol:[],turns_in:1,last_move:null,seen:false,mega:false,moves:[],ability:null,item:null,obs:[]},extra||{});
