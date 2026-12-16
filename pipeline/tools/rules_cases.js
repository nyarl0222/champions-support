// 技・特性の決まりごと(rules.js)と、計算機が0にする技(一撃必殺・いかりのまえば・がむしゃら)・先制技が防がれる場面(infer.js・calcfeat.js)を、場面を作って確かめる。
//   node pipeline/tools/rules_cases.js --app <rules.js・calc.js・data.json などのあるフォルダ>
'use strict';
const fs=require('fs'),path=require('path');
const A={};for(let i=2;i<process.argv.length;i++){const k=process.argv[i];if(k.startsWith('--'))A[k.slice(2)]=process.argv[++i];}
const APP=path.resolve(A.app||path.join(__dirname,'..','app'));
const D=JSON.parse(fs.readFileSync(path.join(APP,'data.json'),'utf8'));
const Rules=require(path.join(APP,'rules.js'));
const R=new Rules(D,{abilityOf:(s,m)=>m.ability||null,itemOf:(s,m)=>m.itemGone?null:m.item||null,setItem:(s,m,i)=>{m.item=i;m.itemGone=!i;},log:()=>{}});
const mon=(sp,o)=>Object.assign({species:sp,hp:1,status:null,boosts:{},vol:[],item:null,itemGone:false,ability:null,turns_in:1,last_move:null,used:[],moves:[]},o||{});
const B=o=>Object.assign({turn:2,weather:null,terrain:null,trickroom:false,me:{conds:{}},op:{conds:{}}},o||{});
const ctx=(u,f)=>({user:u,foe:f,who:'あなた',foeWho:'相手',condName:k=>k});
let ok=0,ng=0;const has=(...ids)=>ids.every(x=>D.species[x]||D.moves[x]);
const t=(name,cond)=>{if(cond)ok++;else{ng++;console.log('  NG: '+name);}};
// 先制技
t('サイコフィールド: 地面にいる相手にしんそくは出せない',!R.check('extremespeed','me',mon('dragonite'),mon('garchomp'),B({terrain:'psychicterrain'})).ok);
t('サイコフィールド: ひこうの相手には出せる',R.check('extremespeed','me',mon('dragonite'),mon('dragonite'),B({terrain:'psychicterrain'})).ok);
t('サイコフィールド: ふゆうの相手には出せる',R.check('extremespeed','me',mon('dragonite'),mon('gengar',{ability:'levitate'}),B({terrain:'psychicterrain'})).ok);
t('サイコフィールド: じゅうりょくなら浮いていても地面',!R.check('extremespeed','me',mon('dragonite'),mon('dragonite'),B({terrain:'psychicterrain',gravity:true})).ok);
t('サイコフィールド: いたずらごころの変化技も出せない',!R.check('thunderwave','me',mon('whimsicott',{ability:'prankster'}),mon('garchomp'),B({terrain:'psychicterrain'})).ok);
t('サイコフィールド: 設置技(いたずらごころ)は出せる',R.check('stealthrock','me',mon('klefki',{ability:'prankster'}),mon('garchomp'),B({terrain:'psychicterrain'})).ok);
t('テイルアーマー: 先制技が防がれる',!R.check('extremespeed','me',mon('dragonite'),mon('farigiraf',{ability:'armortail'}),B()).ok);
t('かたやぶりは テイルアーマーを無視',R.check('suckerpunch','me',mon('kingambit',{ability:'moldbreaker'}),mon('farigiraf',{ability:'armortail'}),B()).ok);
t('優先度: はやてのつばさ(満タン)',R.priority('me',mon('talonflame',{ability:'galewings'}),'bravebird',B())===1&&R.priority('me',mon('talonflame',{ability:'galewings',hp:0.5}),'bravebird',B())===0);
// 特性で効かない
t('いたずらごころの変化技は あくタイプに効かない',!R.check('thunderwave','me',mon('whimsicott',{ability:'prankster'}),mon('kingambit'),B()).ok);
t('おうごんのからだ: 変化技が効かない',!R.check('taunt','me',mon('garchomp'),mon('gholdengo',{ability:'goodasgold'}),B()).ok);
t('ぼうおん: 音の技が効かない',!R.check('hypervoice','me',mon('sylveon'),mon('garchomp',{ability:'soundproof'}),B()).ok);
t('ぼうだん: シャドーボールが効かない',!R.check('shadowball','me',mon('gengar'),mon('garchomp',{ability:'bulletproof'}),B()).ok);
t('マジックミラー: 跳ね返されると注意',/マジックミラー/.test(R.check('stealthrock','me',mon('garchomp'),mon('hatterene',{ability:'magicbounce'}),B()).note||''));
t('一撃必殺の説明',/一撃/.test(R.check('sheercold','me',mon('garchomp'),mon('dragonite'),B()).note||''));
t('みがわり: 変化技は効かない',/みがわり/.test(R.check('thunderwave','me',mon('garchomp'),mon('dragonite',{vol:['substitute']}),B()).note||''));
t('ふしょく: はがねタイプも どくにできる',!/効かない/.test(R.check('toxic','me',mon('glimmora',{ability:'corrosion'}),mon('kingambit'),B()).note||''));
t('ふしょくでなければ はがねは どくにならない',/効かない/.test(R.check('toxic','me',mon('glimmora',{ability:'toxicdebris'}),mon('kingambit'),B()).note||''));
t('いちゃもん: 同じ技を続けて出せない',!R.check('earthquake','me',mon('garchomp',{vol:['torment'],last_move:'earthquake'}),mon('dragonite'),B()).ok);
t('かなしばり',!R.check('earthquake','me',mon('garchomp',{vol:['disable'],last_move:'earthquake'}),mon('dragonite'),B()).ok);
// アロマベール・メンタルハーブ・トレース・ちょうはつの長さ・天気の岩・カゴのみ
t('アロマベール: ちょうはつが効かない',!R.check('taunt','me',mon('garchomp'),mon('alcremie',{ability:'aromaveil'}),B()).ok);
{const b=B(),u=mon('garchomp'),f=mon('dragonite',{item:'mentalherb'});R.afterMove('me','taunt',{hit:true},b,ctx(u,f));t('メンタルハーブで ちょうはつが治る',!(f.vol||[]).includes('taunt')&&f.itemGone);}
{const b=B(),u=mon('garchomp'),f=mon('porygon2',{ability:'trace'});const me=mon('garchomp',{ability:'roughskin'});R.onEntry('op',f,me,b,false,'相手','あなた');t('トレースで特性をうつす',f.abilityNow==='roughskin');}
{const b=B(),u=mon('garchomp'),f=mon('dragonite');R.afterMove('me','taunt',{hit:true},b,ctx(u,f));let ok3=true;for(let i=1;i<=3;i++){R.endTurn('op',f,b,'相手');if(i<3&&!(f.vol||[]).includes('taunt'))ok3=false;}t('ちょうはつは3ターンで解ける',ok3&&!(f.vol||[]).includes('taunt'));}
{const b=B(),u=mon('pelipper',{item:'damprock'}),f=mon('garchomp');R.afterMove('me','raindance',{hit:true},b,ctx(u,f));t('しめったいわで あめ8ターン',b.weatherUntil===b.turn+8);}
{const b=B(),u=mon('snorlax',{item:'chestoberry',hp:0.4}),f=mon('garchomp');R.afterMove('me','rest',{hit:true},b,ctx(u,f));t('カゴのみで すぐ起きる',!u.status);}
// 吸収する特性
let b=B(),u=mon('garchomp'),f=mon('farigiraf');R.afterMove('me','grassknot',{hit:false},b,ctx(u,f));t('そうしょくが分かって こうげき+1',f.ability==='sapsipper'&&f.boosts.atk===1);
b=B();u=mon('garchomp');f=mon('farigiraf');R.afterMove('me','grassknot',{hit:false,blocked:true},b,ctx(u,f));t('まもられたときは特性を決めない',!f.ability&&!f.boosts.atk);
b=B();u=mon('garchomp');f=mon('heatran');R.afterMove('me','flamethrower',{hit:false,blocked:true},b,ctx(u,f));t('もらいび: まもられたときは決めない',!f.ability&&!(f.vol||[]).includes('flashfire'));
b=B();u=mon('garchomp');f=mon('heatran');R.afterMove('me','flamethrower',{hit:false},b,ctx(u,f));t('もらいび: ダメージなしなら発動',(f.vol||[]).includes('flashfire'));
// 計算
const env=require(path.join(__dirname,'..','selfplay','env'));
const {K,CF}=env.loadApp(APP);
const S=(species,o)=>Object.assign({species,nature:'modest',sp:{hp:2,atk:32,spa:32,spe:32},item:null,ability:D.species[species].ab[0],boosts:{},status:''},o||{});
const r1=K.rolls(S('garchomp'),S('dragonite',{ability:'multiscale'}),'sheercold',false,{},true);t('ぜったいれいど: 最大HP',r1&&r1.max===K.maxHP('dragonite',2));
t('ぜったいれいど: こおりタイプに効かない',K.rolls(S('garchomp'),S('glaceon'),'sheercold',false,{},true).max===0);
t('一撃必殺: がんじょうに効かない',K.rolls(S('garchomp'),S('skarmory',{ability:'sturdy'}),'sheercold',false,{},true).max===0);
t('じわれ: ひこうに効かない',K.rolls(S('garchomp'),S('dragonite'),'fissure',false,{},true).max===0);
const mxD=K.maxHP('dragonite',2);t('いかりのまえば: 今のHPの半分',K.rolls(S('garchomp'),S('dragonite',{curHP:100}),'superfang',false,{},true).max===50&&K.rolls(S('garchomp'),S('dragonite'),'superfang',false,{},true).max===Math.floor(mxD/2));
t('いかりのまえば: ゴーストに効かない',K.rolls(S('garchomp'),S('gengar'),'superfang',false,{},true).max===0);
t('がむしゃら: 相手HP−自分HP',K.rolls(S('garchomp',{curHP:30}),S('dragonite',{curHP:120}),'endeavor',false,{},true).max===90);
const At={spec:S('garchomp'),cur:183,mx:183},Dd={spec:S('dragonite'),cur:100,mx:mxD};
const h=CF.hit(At,Dd,'superfang',{},true);t('いかりのまえば: HPが1でなければ一撃では倒せない',h&&h.ko===0);
const hz=CF.hit(At,{spec:S('glaceon'),cur:100,mx:K.maxHP('glaceon',2)},'sheercold',{},true);t('ぜったいれいど(こおりタイプ相手)は倒せない',hz&&hz.ko===0);
const ho=CF.hit(At,{spec:S('dragonite',{ability:'multiscale'}),cur:mxD,mx:mxD},'sheercold',{},true);t('ぜったいれいど(こおり以外が使う)命中20%で倒す',ho&&Math.abs(ho.ko-0.2)<1e-9);
t('サイコフィールドの先制技は当たらない(試算)',CF.hit({spec:S('dragonite'),cur:180,mx:180},{spec:S('garchomp'),cur:100,mx:183},'extremespeed',{terrain:'psychicterrain'},true).ko===0);
// 相手の今のHPで威力が変わる技(ふんか)
const opp={species:'typhlosion',hp:0.5,boosts:{},status:'',item:null,itemGone:false,ability:null};
const full=K.rangeFromOpp(Object.assign({},opp,{hp:1}),S('garchomp'),'eruption',{},null),half=K.rangeFromOpp(opp,S('garchomp'),'eruption',{},null);
t('相手のふんか: HPが半分なら弱い',full&&half&&half[1]<full[1]*0.6);
// じゅうでん・でんきにかえる・メトロノーム・ばけのかわ
{const b=B(),u=mon('rotomwash',{vol:['charge']}),f=mon('dragonite');R.afterMove('me','thunderbolt',{hit:true},b,ctx(u,f));t('じゅうでん: でんき技を出すと消える',!(u.vol||[]).includes('charge'));}
{const b=B(),u=mon('rotomwash',{vol:['charge']}),f=mon('dragonite');R.afterMove('me','hydropump',{hit:true},b,ctx(u,f));t('じゅうでん: ほかのタイプの技では消えない',(u.vol||[]).includes('charge'));}
if(has('pawmot')){const b=B(),u=mon('garchomp'),f=mon('pawmot',{ability:'electromorphosis'});R.afterMove('me','earthquake',{hit:true},b,ctx(u,f));t('でんきにかえる: 攻撃を受けると じゅうでん',(f.vol||[]).includes('charge'));}
{const b=B(),u=mon('garchomp',{item:'metronome'}),f=mon('dragonite');R.afterMove('me','dragonclaw',{hit:true},b,ctx(u,f));R.afterMove('me','dragonclaw',{hit:true},b,ctx(u,f));const n2=u.metronomeN;R.afterMove('me','earthquake',{hit:true},b,ctx(u,f));t('メトロノーム: 同じ技を続けた回数(ほかの技で1に戻る)',n2===2&&u.metronomeN===1);}
if(has('mimikyu')){const b=B(),u=mon('garchomp'),f=mon('mimikyu',{ability:'disguise'});R.afterMove('me','earthquake',{hit:true},b,ctx(u,f));t('ばけのかわ: 攻撃を受けると はがれる',f.disguiseBroken===true);
  const b2=B(),u2=mon('excadrill',{ability:'moldbreaker'}),f2=mon('mimikyu',{ability:'disguise'});R.afterMove('me','earthquake',{hit:true},b2,ctx(u2,f2));t('ばけのかわ: かたやぶりでは はがれない(そのままダメージ)',!f2.disguiseBroken);}
// 天気・壁・おいかぜ・トリックルームの続くターン(Showdownと同じ: ターンRに始まったnターンのものは R+n-1 ターン目の終わりで消える)
{const b=B({turn:2,durV:2,resolving:true}),u=mon('pelipper'),f=mon('garchomp');R.afterMove('me','raindance',{hit:true},b,ctx(u,f));t('あまごい(1ターン目): 5ターン目の終わりまで',b.weatherUntil===5);}
{const b=B({turn:2,durV:2,resolving:true}),u=mon('pelipper',{item:'damprock'}),f=mon('garchomp');R.afterMove('me','raindance',{hit:true},b,ctx(u,f));t('しめったいわ: 8ターン目の終わりまで',b.weatherUntil===8);}
{const b=B({turn:2,durV:2,resolving:true}),u=mon('grimmsnarl'),f=mon('garchomp');R.afterMove('me','reflect',{hit:true},b,ctx(u,f));t('リフレクター(1ターン目): 5ターン目の終わりまで',(b.me.condUntil||{}).reflect===5);}
{const b=B({turn:2,durV:2,resolving:true}),u=mon('talonflame'),f=mon('garchomp');R.afterMove('me','tailwind',{hit:true},b,ctx(u,f));t('おいかぜ(1ターン目): 4ターン目の終わりまで',(b.me.condUntil||{}).tailwind===4);}
t('先発の特性の天気(ターンの前): 5ターン目の終わりまで',R.untilOf({turn:1,durV:2,resolving:false},5)===5);
t('前の版で始めた対戦は前の数え方',R.untilOf({turn:2},5)===7);
// もうどく・やどりぎ(Showdownと同じ量)
{const ev=R.eotHP('me',mon('garchomp',{status:'tox',toxN:3}),B(),118,'op',null,0);t('もうどく: 1/16を切り捨ててから回数を掛ける(118 → 7×4=28)',ev.some(e=>e.k==='tox'&&e.d===-28));}
{const ev=R.eotHP('me',mon('garchomp',{vol:['leechseed']}),B(),160,'op',null,0);t('やどりぎ: 植えた側がいないときは減らない',!ev.some(e=>e.k==='leechseed'));}
{const ev=R.eotHP('me',mon('venusaur'),B(),180,'op',mon('garchomp',{vol:['leechseed'],hp:0.05}),200);const g=ev.find(e=>e.k==='leechseedgain');t('やどりぎ: 回復は吸い取れた分だけ',g&&g.d===10);}
// かわりもの(メタモン): 出てきたとき相手にへんしん(タイプ・特性・能力変化をうつす)
if(has('ditto')){const b=B(),m=mon('ditto',{ability:'imposter'}),f=mon('garchomp',{ability:'roughskin',boosts:{atk:1}});R.onEntry('op',m,f,b,false,'相手','あなた');
  t('かわりもの: 相手の姿・タイプ・特性・能力変化をうつす',m.transformInto==='garchomp'&&m.typesNow.join()==='Dragon,Ground'&&m.abilityNow==='roughskin'&&m.boosts.atk===1);
  const m2=mon('ditto',{ability:'imposter'}),f2=mon('garchomp',{vol:['substitute']});R.onEntry('op',m2,f2,B(),false,'相手','あなた');t('かわりもの: みがわりの相手にはへんしんしない',!m2.transformInto);}
// 技の本当のタイプ(ウェザーボール・〜スキン系・だいちのはどう)と、それで決まる特性・持ち物
t('ウェザーボール: 晴れでほのお',R.moveType('me',mon('meganium'),'weatherball',B({weather:'sunnyday'}))==='Fire');
t('ウェザーボール: メガソーラーなら晴れでなくてもほのお',R.moveType('me',mon('meganium',{ability:'megasol'}),'weatherball',B())==='Fire');
t('ウェザーボール: ばんのうがさでは雨でもノーマル',R.moveType('me',mon('pelipper',{item:'utilityumbrella'}),'weatherball',B({weather:'raindance'}))==='Normal');
t('フェアリースキン: ノーマル技がフェアリー',R.moveType('me',mon('sylveon',{ability:'pixilate'}),'hypervoice',B())==='Fairy');
t('だいちのはどう: 浮いているとノーマルのまま',R.moveType('me',mon('dragonite'),'terrainpulse',B({terrain:'electricterrain'}))==='Normal');
{const b=B(),u=mon('meganium',{ability:'megasol'}),f=mon('baxcalibur',{ability:'thermalexchange'});R.onHit('op',f,{mid:'weatherball',before:1,after:0.5,attackerSide:'me',attacker:u,noBerry:true},b,'相手','あなた');t('ねつこうかん: メガソーラーのウェザーボール(ほのお)で こうげき+1',(f.boosts||{}).atk===1);}
{const b=B(),u=mon('sylveon',{ability:'pixilate'}),f=mon('garchomp',{item:'weaknesspolicy'});R.onHit('op',f,{mid:'hypervoice',before:1,after:0.5,attackerSide:'me',attacker:u,noBerry:true},b,'相手','あなた');t('じゃくてんほけん: フェアリースキンのハイパーボイスで発動',(f.boosts||{}).atk===2);}
{const b=B(),u=mon('garchomp'),f=mon('dragonite',{ability:'weakarmor'});R.onHit('op',f,{mid:'dualwingbeat',before:1,after:0.5,attackerSide:'me',attacker:u,noBerry:true,hits:2},b,'相手','あなた');t('くだけるよろい: 連続技は1回ごと(2回で ぼうぎょ-2・すばやさ+4)',(f.boosts||{}).def===-2&&(f.boosts||{}).spe===4);}
{const b=B(),u=mon('garchomp'),f=mon('kingambit',{ability:'defiant'});R.boost('op',f,{atk:-1,def:-1},true,'相手',b,'me',u);t('まけんき: 下がった能力1つごとに こうげき+2',(f.boosts||{}).atk===3);}
// みがわりに当たった攻撃(Showdownと同じ: 自分が上がる効果は起きる・相手への効果と接触の効果は起きない)
{const b=B(),u=mon('ceruledge'),f=mon('snorlax',{vol:['substitute']});R.afterMove('me','flamecharge',{hit:true},b,ctx(u,f));t('みがわり: ニトロチャージの すばやさ+1 は起きる',(u.boosts||{}).spe===1);}
{const b=B(),u=mon('latios'),f=mon('snorlax',{vol:['substitute']});R.afterMove('me','mysticalfire',{hit:true},b,ctx(u,f));t('みがわり: マジカルフレイムで相手の とくこうは下がらない',!(f.boosts||{}).spa);}
t('みがわり: 音の技は本体に当たる',!R.hitsSub('me',mon('primarina'),mon('snorlax',{vol:['substitute']}),'hypervoice')&&R.hitsSub('me',mon('garchomp'),mon('snorlax',{vol:['substitute']}),'earthquake'));
{const ev=R.selfHP('me',mon('kingambit'),'ironhead',{hit:true,sub:true,dealt:50,mx:176,foe:mon('garchomp',{ability:'roughskin'}),foeSide:'op',B:B()});t('みがわり: さめはだ は起きない',!ev.some(e=>e.k==='roughskin'));}
// ---- 定期改良(第1回)で足した決まり ----
// しおづけ(チャンピオンズは1/16、みず・はがねは1/8)
{const d=(sp,mx)=>R.eotHP('me',mon(sp,{vol:['saltcure']}),B(),mx,'op',null,0).find(e=>e.k==='saltcure').d;t('しおづけ: 1/16(みず・はがねは1/8)',d('garchomp',183)===-11&&d('primarina',187)===-23&&d('kingambit',176)===-22);}
// 設置技: それぞれ切り捨て・マジックガード・どくびし
{const b=B();b.me.conds={stealthrock:1,spikes:2};const r=R.hazards('me',mon('garchomp'),b,{mx:183,hp:183,who:''});t('設置技: ステルスロックと まきびし2回を別々に切り捨て(183 → 11と30)',r.ev.map(e=>e.d).join()==='-11,-30');}
{const b=B();b.me.conds={stealthrock:1,toxicspikes:1,stickyweb:1};const m=mon('clefable',{ability:'magicguard'}),r=R.hazards('me',m,b,{mx:170,hp:170,who:''});t('マジックガード: 設置技のダメージは受けないが、どくびし・ねばねばネットは受ける',!r.ev.length&&m.status==='psn'&&m.boosts.spe===-1);}
{const b=B({terrain:'mistyterrain'});b.me.conds={toxicspikes:2};const m=mon('garchomp');R.hazards('me',m,b,{mx:183,hp:183,who:''});t('どくびし: ミストフィールドでは どくにならない',!m.status);}
// しろいハーブ(自分の技で下がったとき)・シード
{const b=B(),u=mon('blastoise',{item:'whiteherb'}),f=mon('garchomp');R.afterMove('me','shellsmash',{hit:true},b,ctx(u,f));t('しろいハーブ: からをやぶるで下がった能力も戻る',u.boosts.atk===2&&!u.boosts.def&&!u.boosts.spd&&u.itemGone);}
{const b=B(),u=mon('indeedee',{ability:'psychicsurge',item:'psychicseed'}),f=mon('garchomp');const r=R.entry('me',u,f,b,{mx:150,hp:150,who:'',foeWho:''});t('サイコシード: サイコメイカーで出ると とくぼう+1',b.terrain==='psychicterrain'&&u.boosts.spd===1&&u.itemGone&&!r.ev.length);}
// 特性
{const b=B(),u=mon('garchomp'),f=mon('glimmora',{ability:'toxicdebris'});R.onHit('op',f,{mid:'earthquake',before:1,after:0.5,attackerSide:'me',attacker:u,noBerry:true},b,'相手','あなた');t('どくげしょう: 物理技を受けると 相手の側に どくびし',b.me.conds.toxicspikes===1);
  const b2=B();R.onHit('op',f,{mid:'earthpower',before:1,after:0.5,attackerSide:'me',attacker:u,noBerry:true},b2,'相手','あなた');t('どくげしょう: 特殊技では まかない',!b2.me.conds.toxicspikes);}
if(has('scovillainmega')){const b=B(),u=mon('garchomp'),f=mon('scovillainmega',{ability:'spicyspray'});R.afterMove('me','earthquake',{hit:true},b,ctx(u,f));t('スパイシースプレー: 攻撃した側が やけど',u.status==='brn');}
if(has('victreebelmega')){const ev=R.selfHP('me',mon('garchomp'),'earthquake',{hit:true,ko:true,dealt:60,mx:183,foe:mon('victreebelmega',{ability:'innardsout'}),foeSide:'op',B:B()});t('とびだすなかみ: 倒したときに残っていたHPの分だけ受ける',ev.some(e=>e.k==='innardsout'&&e.d===-60));}
{const b=B(),u=mon('garchomp'),f=mon('hatterene',{ability:'magicbounce'});R.afterMove('me','stealthrock',{hit:true},b,ctx(u,f));t('マジックミラー: ステルスロックが自分の側に返ってくる',b.me.conds.stealthrock===1&&!b.op.conds.stealthrock);}
{const b=B(),u=mon('clefable'),f=mon('umbreon',{ability:'synchronize'});R.afterMove('me','thunderwave',{hit:true},b,ctx(u,f));t('シンクロ: まひが うつる',u.status==='par'&&f.status==='par');}
{const b=B(),u=mon('armarouge'),f=mon('ceruledge',{ability:'flashfire'});R.afterMove('me','willowisp',{hit:true},b,ctx(u,f));t('もらいび: おにびでも発動して やけどにならない',!f.status&&f.vol.includes('flashfire'));}
{const b=B(),u=mon('garchomp',{ability:'sheerforce'}),f=mon('dragonite');R.afterMove('me','mysticalfire',{hit:true},b,ctx(u,f));t('ちからずく: 追加効果(とくこう-1)は起きない',!(f.boosts||{}).spa);}
{const b=B(),u=mon('garchomp'),f=mon('dragonite',{ability:'shielddust'});R.afterMove('me','mysticalfire',{hit:true},b,ctx(u,f));t('りんぷん: 追加効果を受けない',!(f.boosts||{}).spa);}
// 守る技
{const u=mon('garchomp'),r=R.onBlocked('me',u,'dragonclaw','kingsshield',B(),'あなた','op',mon('aegislash'),183);t('キングシールド: 接触技で こうげき-1',u.boosts.atk===-1&&!r.ev.length);}
{const u=mon('garchomp'),r=R.onBlocked('me',u,'earthquake','kingsshield',B(),'あなた','op',mon('aegislash'),183);t('キングシールド: 接触しない技なら下がらない',!u.boosts.atk);}
{const r=R.onBlocked('me',mon('garchomp'),'dragonclaw','spikyshield',B(),'あなた','op',mon('chesnaught'),183);t('ニードルガード: 1/8',r.ev.length===1&&r.ev[0].d===-22);}
// 技の固定・かなしばり・アンコール・ちょうはつの長さ
t('こだわり: 前の技に固定',(R.lockedMove('me',mon('garchomp',{item:'choicescarf',last_move:'earthquake'}))||{}).move==='earthquake');
t('こだわり: トリックで受け取った直後は、まだ固定されない',!R.lockedMove('me',mon('garchomp',{item:'choicescarf',last_move:'earthquake',choiceFree:true})));
t('かなしばり: かけられた技だけ(そのあと出した技ではない)',!R.check('earthquake','me',mon('garchomp',{vol:['disable'],disableMove:'earthquake',last_move:'dragonclaw'}),mon('dragonite'),B()).ok&&R.check('dragonclaw','me',mon('garchomp',{vol:['disable'],disableMove:'earthquake',last_move:'dragonclaw'}),mon('dragonite'),B()).ok);
{const b=B(),n=m=>{let k=0;while((m.vol||[]).includes('disable')&&k<9){R.endTurn('op',m,b,'');k++;}return k;};const a=mon('garchomp',{last_move:'earthquake'}),c=mon('garchomp',{last_move:'earthquake',movedTurn:2});R.startVol('op',a,'disable',b);R.startVol('op',c,'disable',b);t('かなしばり: 4ターン(もう動いたあとなら5ターン)',n(a)===4&&n(c)===5);}
t('とつげきチョッキ: 変化技が出せない',!R.check('swordsdance','me',mon('garchomp',{item:'assaultvest'}),mon('dragonite'),B()).ok);
t('のろい(ゴースト以外): おうごんのからだ の相手がいても使える',R.check('curse','me',mon('snorlax'),mon('gholdengo',{ability:'goodasgold'}),B()).ok);
// みがわり
{const b=B(),u=mon('heatran'),f=mon('delphox',{vol:['substitute']});R.afterMove('me','magmastorm',{hit:true},b,ctx(u,f));t('みがわり: マグマストームの バインドにならない',!f.vol.includes('partiallytrapped'));}
{const b=B(),u=mon('heatran',{vol:['partiallytrapped']}),f=mon('garchomp');R.afterMove('me','substitute',{hit:true},b,ctx(u,f));t('みがわりを出すと バインドが解ける',u.vol.join()==='substitute');}
t('みがわり: あくびは効かない',R.statusFails('me','yawn',mon('hippowdon'),mon('heatran',{vol:['substitute']}),B())==='みがわり');
// 場
{const b=B({durV:2,resolving:true}),u=mon('clefable'),f=mon('dragonite');R.afterMove('me','gravity',{hit:true},b,ctx(u,f));t('じゅうりょく: 5ターン(1ターン目なら5ターン目まで)',b.gravity===true&&b.gravityUntil===5);}
{const b=B({terrain:'grassyterrain'}),u=mon('corviknight'),f=mon('garchomp');b.op.conds={reflect:1,stealthrock:1};b.me.conds={stealthrock:1};R.afterMove('me','defog',{hit:true},b,ctx(u,f));t('きりばらい: 設置技・相手の壁・フィールドがなくなり、相手の回避率-1',!b.terrain&&!b.op.conds.reflect&&!b.me.conds.stealthrock&&f.boosts.evasion===-1);}
t('はれ: こおらない',R.statusBlocked('frz','op',mon('garchomp'),'icebeam',B({weather:'sunnyday'})));
t('メガストーンは はたきおとせない',R.stoneFixed(mon('garchomp'),'garchompitez')&&!R.stoneFixed(mon('garchomp'),'leftovers')&&!R.stoneFixed(mon('dragonite'),'garchompitez'));
{const b=B(),u=mon('sneasler',{item:'normalgem',ability:'unburden'}),f=mon('garchomp');R.afterMove('me','fakeout',{hit:true},b,ctx(u,f));t('ノーマルジュエル: ノーマル技を当てると なくなる',u.itemGone);}
{const b=B(),m=mon('garchomp'),f=mon('gengar');R.afterMove('op','perishsong',{hit:true},b,ctx(f,m));for(let i=0;i<3;i++)R.endTurn('me',m,b,'');t('ほろびのうた: 4回目のターンの終わりに倒れる',R.eotHP('me',m,b,183,'op',f,150).some(e=>e.k==='perishsong'&&e.set===0));}
{const ev=R.selfHP('me',mon('registeel'),'explosion',{hit:false,dealt:0,mx:187,foe:mon('garchomp'),foeSide:'op',B:B()});t('だいばくはつ: 守られても倒れる',ev.some(e=>e.set===0));}
// 連続技の回数が分かっている記録(infer.js の withHits)
{const me=S('garchomp'),o={kind:'def',move:'scaleshot',me,opSpecies:'dragonite',opBoosts:{},opStatus:'',field:{},before:100,after:20,tol:1};
  const n=h=>{const r=K.infer({species:'dragonite',item:null,ability:'innerfocus'},[Object.assign({},o,h?{hits:h}:{})]);return r.combos.length;};t('連続技の回数: 2回と5回で、ありうる型が変わる',n(2)!==n(5));}
// バトンタッチ・しっぽきり・さいきのいのり
{const o=R.passOn(mon('espeon',{boosts:{spa:2,def:-1},vol:['substitute','encore','leechseed'],subHP:0.2}),'copyvolatile');t('バトンタッチ: 能力変化・みがわり・やどりぎは引きつぐ、アンコールは引きつがない',o.boosts.spa===2&&o.boosts.def===-1&&o.vol.join()==='substitute,leechseed'&&o.subHP===0.2);}
{const o=R.passOn(mon('cyclizar' in D.species?'cyclizar':'garchomp',{boosts:{atk:2}}),'shedtail');t('しっぽきり: みがわりだけを引きつぐ',!Object.keys(o.boosts).length&&o.vol.join()==='substitute');}
if(has('revivalblessing'))t('さいきのいのり: 交代する技ではない',!R.fx('revivalblessing').pivot&&R.fx('revivalblessing').revive===1);
// ---- 第2回で直した決まり ----
// バトルスイッチ(ギルガルド)・はらぺこスイッチ(モルペコ)
if(has('aegislash','aegislashblade')){const b=B(),u=mon('aegislash',{ability:'stancechange'}),f=mon('garchomp');R.preMove('me',u,'shadowball',b,'');const s1=u.species;R.preMove('me',u,'swordsdance',b,'');const s2=u.species;R.preMove('me',u,'kingsshield',b,'');
  t('バトルスイッチ: 攻撃技でブレード、変化技ではそのまま、キングシールドでシールド',s1==='aegislashblade'&&s2==='aegislashblade'&&u.species==='aegislash');}
if(has('morpeko','morpekohangry')){const b=B(),m=mon('morpeko',{ability:'hungerswitch'});R.endTurn('me',m,b,'');const s1=m.species;R.endTurn('me',m,b,'');t('はらぺこスイッチ: ターンの終わりごとに変わる',s1==='morpekohangry'&&m.species==='morpeko');}
// あばれる技(げきりん など)
{const b=B(),u=mon('dragonite'),f=mon('garchomp');R.afterMove('me','outrage',{hit:false},b,ctx(u,f));t('げきりん: 1回目が外れたら しばられない',!u.lock);
  R.afterMove('me','outrage',{hit:true},b,ctx(u,f));t('げきりん: 当たったら しばられる',u.lock&&u.lock.move==='outrage');
  R.afterMove('me','outrage',{hit:true,continueLock:true},b,ctx(u,f));R.afterMove('me','outrage',{hit:true},b,ctx(u,f));t('げきりん: 3回目のあと こんらんする',!u.lock&&u.vol.includes('confusion'));}
{const b=B(),u=mon('dragonite',{lock:{move:'outrage',n:1},status:'slp'});R.cantAct('me',u,b,'');t('げきりん: 途中で ねむると終わる(こんらんしない)',!u.lock&&!u.vol.includes('confusion'));}
// こんらんは、動こうとした5回目には必ず解ける
{const m=mon('garchomp',{vol:['confusion'],confN:0});let n=0;while(m.vol.includes('confusion')&&n<9){R.confTurn(m,false);n++;}t('こんらん: 5回目には必ず解ける',n===5);
  const m2=mon('garchomp',{vol:['confusion'],confN:0});R.confTurn(m2,true);t('こんらん: 「解けた」を押すと その場で解ける',!m2.vol.includes('confusion'));}
// 失敗すると分かっている変化技
{const b=B(),f=mon('garchomp');t('みがわり: もうあるとき・HPが足りないときは失敗',!!R.willFail('me','substitute',mon('gengar',{vol:['substitute']}),f,b,2)&&!!R.willFail('me','substitute',mon('gengar',{hp:0.2}),f,b,2)&&!R.willFail('me','substitute',mon('gengar'),f,b,2));
  t('じこさいせい: 満タンなら失敗',!!R.willFail('me','recover',mon('milotic'),f,b,2)&&!R.willFail('me','recover',mon('milotic',{hp:0.5}),f,b,2));}
// ねがいごと: 使った次のターンの終わりに、使ったポケモンの最大HPの半分
{const R2=new Rules(D,{abilityOf:(s,m)=>m.ability||null,itemOf:(s,m)=>m.item||null,setItem:()=>{},log:()=>{},maxHP:()=>200}),b=B({turn:3,resolving:true}),u=mon('sylveon',{hp:0.5}),f=mon('garchomp');R2.afterMove('me','wish',{hit:true},b,ctx(u,f));
  const now=R2.eotHP('me',u,b,180,'op',f,183).some(e=>e.k==='wish');b.turn++;const nx=R2.eotHP('me',mon('garchomp',{hp:0.3}),b,183,'op',f,183).find(e=>e.k==='wish');t('ねがいごと: 次のターンの終わりに 使った側のHPの半分',!now&&nx&&nx.d===100);
  t('ねがいごと: 待っているあいだに もう1回使うと失敗',!!R2.willFail('me','wish',u,f,b,2));}
// 接触すると すばやさが下がる特性は、倒れたときも・連続技は当たった回数だけ働く
if(has('goodra')){const b=B(),u=mon('garchomp'),f=mon('goodra',{ability:'gooey',hp:0});R.onHit('op',f,{mid:'dragonclaw',before:0.3,after:0,attackerSide:'me',attacker:u},b,'相手','あなた');t('ぬめぬめ: 倒したときも すばやさ-1',u.boosts.spe===-1);
  const u2=mon('garchomp',{item:'protectivepads'}),f2=mon('goodra',{ability:'gooey'});R.onHit('op',f2,{mid:'dragonclaw',before:1,after:0.5,attackerSide:'me',attacker:u2},b,'相手','あなた');t('ぬめぬめ: ぼうごパッドなら下がらない',!u2.boosts.spe);}
// もうどくの回数は15まで
{const b=B(),m=mon('garchomp',{status:'tox',toxN:15});R.endTurn('me',m,b,'');t('もうどく: 回数は15で止まる',m.toxN===15);}
// メガソーラー
{const b=B(),u=mon('garchomp',{ability:'megasol',hp:0.2}),f=mon('dragonite');t('メガソーラー: ソーラービームを溜めずに出せる',!R.needsCharge('solarbeam','me',u,b)&&R.needsCharge('solarbeam','me',mon('garchomp'),b));
  const h=R.selfHP('me',u,'synthesis',{hit:true,mx:180,foe:f,foeSide:'op',B:b}).find(e=>e.d>0);t('メガソーラー: こうごうせいは2/3回復',h&&Math.abs(h.d-120)<=1);}
// かそく: 出てきたターンは上がらない
{const b=B(),m=mon('garchomp',{ability:'speedboost',justIn:true});R.endTurn('me',m,b,'');const s1=m.boosts.spe||0;R.endTurn('me',m,b,'');t('かそく: 交代で出たターンは上がらない',s1===0&&m.boosts.spe===1);}
// バインド(まきつく など): かけた側がいなければ ダメージなし
{const m=mon('garchomp',{vol:['partiallytrapped']});t('バインド: かけた側が倒れていれば 減らない',!R.eotHP('me',m,B(),183,'op',mon('gengar',{hp:0}),150).some(e=>e.d<0)&&R.eotHP('me',m,B(),183,'op',mon('gengar'),150).some(e=>e.d<0));}
// 相性(特性・技の決まり)
t('きもったま: ゴーストに かくとう技が当たる',R.effMove('me',mon('garchomp',{ability:'scrappy'}),'closecombat','Fighting',mon('gengar'))>0&&R.effMove('me',mon('garchomp'),'closecombat','Fighting',mon('gengar'))===0);
t('フリーズドライ: みずに抜群',R.effMove('me',mon('glaceon'),'freezedry','Ice',mon('milotic'))===2);
t('フライングプレス: かくとう+ひこう',R.effMove('me',mon('hawlucha' in D.species?'hawlucha':'garchomp'),'flyingpress','Fighting',mon('kingambit'))===2&&R.effMove('me',mon('garchomp'),'flyingpress','Fighting',mon('gengar'))===0);
// へんしん(技)
{const b=B(),u=mon('mew' in D.species?'mew':'ditto'),f=mon('garchomp',{ability:'roughskin',boosts:{atk:2}});R.afterMove('me','transform',{hit:true},b,ctx(u,f));t('へんしん(技): 姿・タイプ・特性・能力変化をうつす',u.transformInto==='garchomp'&&u.abilityNow==='roughskin'&&u.boosts.atk===2&&u.typesNow.includes('Ground'));
  const u2=mon('ditto',{ability:'imposter'}),f2=mon('gyarados',{ability:'intimidate'});R.onEntry('op',u2,f2,b,false,'相手','あなた');t('かわりもの: うつした いかくも その場で働く',(f2.boosts.atk||0)===-1);}
// 長く続く持ち物かもしれない天気・壁
{const b=B({op:{conds:{},mons:[]}}),m=mon('pelipper');b.op.mons.push(m);R.afterMove('op','raindance',{hit:true},b,ctx(m,mon('garchomp')));t('相手の持ち物が分からない あまごい: しめったいわかもしれないと残す',b.longBy&&b.longBy.weather&&b.longBy.weather.it==='damprock');
  const b2=B({op:{conds:{},mons:[]}}),m2=mon('pelipper',{item:'leftovers'});b2.op.mons.push(m2);R.afterMove('op','raindance',{hit:true},b2,ctx(m2,mon('garchomp')));t('持ち物が分かっていれば 残さない',!(b2.longBy&&b2.longBy.weather));}
// 連続技で急所があったとき: 全部が急所とは限らない(1回だけのことも)
{const me=S('garchomp'),o={kind:'def',move:'scaleshot',me,opSpecies:'dragonite',opBoosts:{},opStatus:'',field:{},hits:3,tol:1},f=K.rolls(me,S('dragonite',{ability:'innerfocus'}),'scaleshot',false,{}),n=c=>K.infer({species:'dragonite',item:null,ability:'innerfocus'},[Object.assign({},o,{before:100,after:45,crit:c})]).combos.length;t('連続技の急所: 1回だけ急所のことも考える',n(true)>0);}
// ターンの終わりに、バインドをかけた側が先に倒れると、バインドのダメージは受けない(どく・やけど・やどりぎはバインドより先)
{const f=mon('toxapex',{hp:0.03,status:'brn'}),m=mon('garchomp',{vol:['partiallytrapped']}),b=B(),a={hp:100,mx:183,L:R.eotHP('me',m,b,183,'op',f,157)},o={hp:5,mx:157,L:R.eotHP('op',f,b,157,'me',m,183)};R.eotPair(a,o);t('バインド: かけた側が やけどで先に倒れれば 減らない',!a.L.some(e=>e.k==='partiallytrapped'));
  const a2={hp:100,mx:183,L:R.eotHP('me',m,b,183,'op',f,157)},o2={hp:80,mx:157,L:R.eotHP('op',f,b,157,'me',m,183)};R.eotPair(a2,o2);t('バインド: かけた側が生きていれば 減る',a2.L.some(e=>e.k==='partiallytrapped'));}
// きんちょうかん: 相手がいるあいだ、きのみを食べられない
{const f=mon('tyranitar',{ability:'unnerve'}),m=mon('garchomp',{item:'lumberry'}),b=B({op:{conds:{},mons:[f],active:0},me:{conds:{},mons:[m],active:0}});R.setStatus('me',m,'brn',null,b,'');t('きんちょうかん: ラムのみで治らない',m.status==='brn'&&m.item==='lumberry'&&R.noEat('me',b));
  f.hp=0;const m2=mon('garchomp',{item:'lumberry'});R.setStatus('me',m2,'brn',null,b,'');t('きんちょうかん: 相手が倒れていれば食べられる',!m2.status);
  const m3=mon('dragonite',{item:'chartiberry'});R.onHit('me',m3,{mid:'stoneedge',before:1,after:0.4,attackerSide:'op',attacker:mon('tyranitar',{ability:'unnerve'})},b,'','');t('きんちょうかん: 半減きのみも使われない',m3.item==='chartiberry');}
// 終わりのHP(%)からの逆算: はんぱな数でも ずれない。回復で満タンになるところは、幅として残す
{const s=R.solveHP(0.68*168,[],168,null,1);t('HPの逆算: 変化がなければ 入れた値のまま',Math.abs((s.lo+s.hi)/2-0.68*168)<0.01);
  const s2=R.solveHP(0.94*202,[{k:'recover',d:101},{k:'brn',d:-12}],202,null,1);t('HPの逆算: じこさいせいで満タンになったときは 幅が広い(型の推定には使わない)',s2.hi-s2.lo>0.15*202);}
// かるわざ: 持ち物がなくなった記録だけ 素早さ2倍で見る
if(has('sneasler')){const o={kind:'spe',first:'op',tol:1,me:S('garchomp',{sp:{spe:32},nature:'jolly',item:'choicescarf'}),opSpecies:'sneasler',opBoosts:{},opStatus:'',field:{meConds:{},opConds:{}},opItem:'_none'},n=x=>{const r=K.infer({species:'sneasler',item:null,itemGone:true,ability:'unburden'},[Object.assign({},o,x)]);return r.combos.length&&r.dropped==null&&!r.widened;};t('かるわざ: 持ち物がなくなったあとの記録は 素早さ2倍で見る',n({opUnburden:true})&&!n({}));}
// 記録のない能力への性格の向きは分からない: とくぼうの記録だけがある相手の とくこう は、上がる性格も考える(前は低く見ていた)
{const me=S('garchomp'),sp0={hp:2,atk:0,def:0,spa:32,spd:0,spe:32},hit=K.rolls(me,S('volcarona',{nature:'modest',sp:sp0,ability:'flamebody'}),'dracometeor',false,{meConds:{},opConds:{}},true),mx=K.maxHP('volcarona',2),after=100-hit.list[7]/mx*100;
  const o={kind:'def',move:'dracometeor',me,opSpecies:'volcarona',opBoosts:{},opStatus:'',field:{meConds:{},opConds:{}},before:100,after,tol:1},L={species:'volcarona',boosts:{},status:'',hp:1,item:null,ability:'flamebody'},inf=K.infer(L,[o]);
  const g=K.rangeFromOpp(L,me,'bugbuzz',{meConds:{},opConds:{}},inf,null),top=K.rolls(S('volcarona',{nature:'modest',sp:sp0,ability:'flamebody'}),me,'bugbuzz',false,{meConds:{},opConds:{}},false);
  t('受けるダメージの目安: 記録のない とくこう は、上がる性格の最大まで入る',inf.combos.length>0&&g&&top&&g[1]>=top.max);
  const rep=CF.repSet('volcarona',inf),std=CF.stdSet('volcarona');t('型の見込み: 記録と合うなら、よくある性格のまま',rep&&(rep.nature===std.nature||(D.natures[std.nature].plus==='spd'||D.natures[std.nature].minus==='spd')));
  // 合計66: HPと とくぼうに64振っていると分かっていれば、とくこうは2まで
  const c2={combos:[{nat:K.natClasses.find(n=>n.plus==='spd'),item:'_none',ab:'flamebody',hp:[32],sp:{spd:[32]},pairs:{32:{spd:[32,32]}}}],stats:['spd']},cs=K.oppCorners(L,c2,'spa','off','bugbuzz');t('受けるダメージの目安: 能力ポイントの合計66をこえる振り方は考えない',cs.length>0&&cs.every(x=>x.hi===2));}
console.log(`技・特性の決まりごと: ${ok}/${ok+ng} OK`);
if(ng)process.exit(1);
