// 技の使用条件と効果。チャンピオンズの仕様(Showdownのチャンピオンズ用のデータと処理)に合わせる。
// 技のデータ(威力・追加効果・反動・交代など)は data.json の moves[].fx をそのまま使い、
// データにない処理(であいがしらは出てすぐだけ、など)はここに書く。
// ダメージそのものの計算(けたぐりの重さ、からげんきの状態など)は @smogon/calc が受け持つ。
//
// 対戦の状態 B: {weather, terrain, trickroom, me:{mons, active, conds}, op:{...}}
// ポケモン m: {species, hp(0〜1), status, boosts, vol[], item, itemGone, ability, mega, turns_in, last_move, used[], lock, charging, ...}
// hooks: {abilityOf(side, m) 分かっている特性(なければnull), itemOf(side, m), setItem(side, m, id|null), log(text)}
(function (root) {
  'use strict';
  const BOOST_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'], ALL_BOOST = BOOST_KEYS.concat(['accuracy', 'evasion']);
  const BN = {atk: 'こうげき', def: 'ぼうぎょ', spa: 'とくこう', spd: 'とくぼう', spe: 'すばやさ', accuracy: '命中', evasion: '回避'};
  const ST = {brn: 'やけど', par: 'まひ', psn: 'どく', tox: 'もうどく', slp: 'ねむり', frz: 'こおり'};
  const VN = {confusion: 'こんらん', leechseed: 'やどりぎのタネ', taunt: 'ちょうはつ', encore: 'アンコール', yawn: 'あくび', substitute: 'みがわり', flinch: 'ひるみ',
    partiallytrapped: 'バインド', trapped: 'にげられない', octolock: 'たこがため', saltcure: 'しおづけ', curse: 'のろい', aquaring: 'アクアリング', ingrain: 'ねをはる', healblock: 'かいふくふうじ', throatchop: 'じごくづき', torment: 'いちゃもん', disable: 'かなしばり', attract: 'メロメロ', perishsong: 'ほろびのうた', magnetrise: 'でんじふゆう', noretreat: 'はいすいのじん', syrupbomb: 'みずあめボム', charge: 'じゅうでん', focusenergy: 'きあいだめ', glaiverush: 'ブレイブチャージのあと'};
  const WEATHER = {sunnyday: 'sunnyday', raindance: 'raindance', sandstorm: 'sandstorm', snowscape: 'snowscape', snow: 'snowscape', hail: 'snowscape'};
  // 場に出たとき・メガシンカしたときに、天気・フィールドを変える特性
  const WEATHER_AB = {drought: 'sunnyday', drizzle: 'raindance', sandstream: 'sandstorm', snowwarning: 'snowscape'};
  const TERRAIN_AB = {electricsurge: 'electricterrain', grassysurge: 'grassyterrain', mistysurge: 'mistyterrain', psychicsurge: 'psychicterrain'};
  // フィールドで発動する持ち物(〜シード): 使うとなくなる
  const SEED = {electricseed: ['electricterrain', {def: 1}], grassyseed: ['grassyterrain', {def: 1}], mistyseed: ['mistyterrain', {spd: 1}], psychicseed: ['psychicterrain', {spd: 1}]};
  const CHOICE = new Set(['choiceband', 'choicespecs', 'choicescarf']);
  // 状態異常を治すきのみ
  const UNNERVE = new Set(['unnerve', 'asoneglastrier', 'asonespectrier']);
  const CURE_BERRY = {lumberry: ['brn', 'par', 'slp', 'frz', 'psn', 'tox'], cheriberry: ['par'], chestoberry: ['slp'], pechaberry: ['psn', 'tox'], rawstberry: ['brn'], aspearberry: ['frz']};
  const BERRY_JA = {lumberry: 'ラムのみ', cheriberry: 'クラボのみ', chestoberry: 'カゴのみ', pechaberry: 'モモンのみ', rawstberry: 'チーゴのみ', aspearberry: 'ナナシのみ'};
  const id = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const fl = Math.floor;
  // Showdownの丸め(0.5ちょうどは切り捨て)
  const pokeRound = x => (x % 1 > 0.5 ? Math.ceil(x) : Math.floor(x));
  // ---- タイプ・特性が変わる技 ----
  const TYPE_SET_FOE = {soak: 'Water', magicpowder: 'Psychic'};
  const TYPE_ADD_FOE = {forestscurse: 'Grass', trickortreat: 'Ghost'};
  const TYPE_LOSE_SELF = {burnup: 'Fire', doubleshock: 'Electric'};
  const ABIL_SET_FOE = {simplebeam: 'simple', worryseed: 'insomnia', gastroacid: '_none'};
  // ---- HPの変化(変化技のコスト・回復) ----
  const HP_COST = {substitute: 1 / 4, bellydrum: 1 / 2, filletaway: 1 / 2, clangoroussoul: 1 / 3};
  const SUN_HEAL = new Set(['moonlight', 'synthesis', 'morningsun']);
  const SELF_KO = new Set(['memento', 'healingwish', 'lunardance', 'finalgambit']);
  // その分のHPが分からない技(この技が出たターンは、ダメージの記録を残さない)
  const HP_UNKNOWN = new Set(['painsplit', 'strengthsap', 'present', 'leechseed_x']);
  const HEAL_BERRY = {sitrusberry: mx => fl(mx / 4), oranberry: () => 10};
  const TRAP_FOE = new Set(['meanlook', 'block', 'spiderweb', 'spiritshackle', 'anchorshot', 'thousandwaves']);

  // ---- 使える条件 ----
  const FIRST_TURN = new Set(['fakeout', 'firstimpression', 'matblock']);
  const SLEEP_ONLY = new Set(['sleeptalk', 'snore']);
  const SINGLES_FAIL = new Set(['followme', 'ragepowder', 'helpinghand', 'allyswitch', 'aromaticmist', 'holdhands', 'spotlight', 'coaching', 'decorate', 'quash', 'afteryou']);
  const NOTE = {
    suckerpunch: '相手が攻撃技を選んでいないと失敗', thunderclap: '相手が攻撃技を選んでいないと失敗', upperhand: '相手が先制技を選んでいないと失敗',
    focuspunch: '先に攻撃を受けると失敗', counter: '物理技を受けたときだけ成功(受けたダメージの2倍)', mirrorcoat: '特殊技を受けたときだけ成功(受けたダメージの2倍)',
    metalburst: '先に攻撃を受けたときだけ成功(1.5倍)', comeuppance: '先に攻撃を受けたときだけ成功(1.5倍)', futuresight: '2ターン後に当たる',
    endeavor: '相手のHPを自分のHPと同じにする', superfang: '相手のHPを半分にする', finalgambit: '自分のHP分のダメージを与えて倒れる',
    perishsong: '3ターン後に場の全員が倒れる', destinybond: '次の行動までに倒されると相手も道連れ', acupressure: 'どれかの能力が2段階上がる(ランダム)',
    payback: '相手より後に動くと威力2倍', avalanche: '先に攻撃を受けると威力2倍', revenge: '先に攻撃を受けると威力2倍', assurance: 'このターン相手がダメージを受けていると威力2倍',
    stompingtantrum: '前のターンに技が失敗していると威力2倍', lashout: 'このターン能力を下げられていると威力2倍', ragefist: '攻撃を受けた回数だけ威力が上がる',
    lastrespects: '倒れた味方の数だけ威力が上がる', boltbeak: '相手より先に動くと威力2倍', fishiousrend: '相手より先に動くと威力2倍',
  };
  const PROTECT_LIKE = new Set(['protect', 'detect', 'kingsshield', 'spikyshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct', 'endure', 'maxguard']);
  const CHARGE_INSTANT = {solarbeam: 'sunnyday', solarblade: 'sunnyday', electroshot: 'raindance'};
  const CHARGE_BOOST = {meteorbeam: {spa: 1}, electroshot: {spa: 1}, skullbash: {def: 1}};
  const SEMI_INVULN = new Set(['dig', 'fly', 'dive', 'bounce', 'phantomforce', 'shadowforce']);
  // 相手(1匹)に向ける技の対象。設置技(foeSide)や場全体の技は入らない
  const FOE_TARGET = new Set(['normal', 'any', 'adjacentFoe', 'allAdjacentFoes', 'allAdjacent', 'randomNormal', 'scripted']);
  // 先制技を防ぐ特性、特性を無視して攻撃できる特性
  const PRIO_BLOCK_AB = {dazzling: 'ビビッドボディ', queenlymajesty: 'じょおうのいげん', armortail: 'テイルアーマー'};
  const BREAK_AB = new Set(['moldbreaker', 'teravolt', 'turboblaze']);
  // トレースでうつせない特性
  const NO_TRACE = new Set(['trace', 'imposter', 'illusion', 'zerotohero', 'commander', 'stancechange', 'disguise', 'multitype', 'schooling', 'powerofalchemy', 'receiver', 'flowergift', 'forecast', 'hungerswitch', 'iceface', 'neutralizinggas', 'protosynthesis', 'quarkdrive', 'wonderguard']);
  // 書きかえられない特性(ミイラ・スキルスワップ などが効かない)
  const NO_LOSE_AB = new Set(['stancechange', 'disguise', 'zerotohero', 'commander', 'battlebond', 'multitype', 'schooling', 'iceface', 'comatose', 'asoneglastrier', 'asonespectrier', 'hungerswitch', 'wonderguard', 'illusion', 'imposter', 'neutralizinggas']);
  // メンタルハーブ・アロマベールで防ぐ状態
  const ONE_TURN = new Set(['protect', 'endure', 'kingsshield', 'spikyshield', 'banefulbunker', 'burningbulwark', 'silktrap', 'obstruct', 'helpinghand', 'followme', 'ragepowder', 'electrify', 'flinch', 'sparklingaria']);
  const MENTAL = new Set(['taunt', 'encore', 'torment', 'disable', 'healblock', 'attract']);
  // 技のタイプを受けて無効にする特性(ダメージなしなら特性が分かる)と、そのときの効果
  const ABSORB = {
    waterabsorb: {type: 'Water', ja: 'ちょすい'}, dryskin: {type: 'Water', ja: 'かんそうはだ'}, stormdrain: {type: 'Water', ja: 'よびみず', b: {spa: 1}},
    voltabsorb: {type: 'Electric', ja: 'ちくでん'}, lightningrod: {type: 'Electric', ja: 'ひらいしん', b: {spa: 1}}, motordrive: {type: 'Electric', ja: 'でんきエンジン', b: {spe: 1}},
    sapsipper: {type: 'Grass', ja: 'そうしょく', b: {atk: 1}}, eartheater: {type: 'Ground', ja: 'どしょく'}, levitate: {type: 'Ground', ja: 'ふゆう'}, eelevate: {type: 'Ground', ja: 'うなぎのぼり'},
    wellbakedbody: {type: 'Fire', ja: 'こんがりボディ', b: {def: 2}},
  };
  // データに能力変化が書かれていない技(処理の中で上げ下げする技)
  const EXTRA = {
    tidyup: {self: {atk: 1, spe: 1}}, partingshot: {foe: {atk: -1, spa: -1}}, strengthsap: {foe: {atk: -1}}, stuffcheeks: {self: {def: 2}},
    fellstinger: {koSelf: {atk: 3}}, stockpile: {self: {def: 1, spd: 1}},
  };
  // データの追加効果に入っていないもの(Showdownでは処理の中で決まる)。c は起きる割合(%)
  const SEC_EXTRA = {direclaw: [{c: 10, st: 'psn'}, {c: 10, st: 'par'}, {c: 10, st: 'slp'}], triattack: [{c: 7, st: 'brn'}, {c: 7, st: 'par'}, {c: 7, st: 'frz'}], throatchop: [{c: 100, v: 'throatchop'}]};
  // 当てると相手の こおりが溶ける技(ほのお技のほか)
  const THAW = new Set(['scald', 'steameruption', 'scorchingsands', 'hydrosteam', 'matchagotcha']);
  const SCREEN_BREAK = new Set(['brickbreak', 'psychicfangs', 'ragingbull']);
  const ITEM_REMOVE = new Set(['knockoff', 'corrosivegas']);
  // 特性
  const DROP_BLOCK = new Set(['clearbody', 'whitesmoke', 'fullmetalbody']);
  const INTIM_IMMUNE = new Set(['innerfocus', 'oblivious', 'owntempo', 'scrappy']);
  const KO_BOOST = {moxie: {atk: 1}, chillingneigh: {atk: 1}, grimneigh: {spa: 1}, asoneglastrier: {atk: 1}, asonespectrier: {spa: 1}};
  const STATUS_IMMUNE_AB = {brn: ['waterveil', 'waterbubble', 'thermalexchange'], par: ['limber'], slp: ['insomnia', 'vitalspirit', 'sweetveil'], psn: ['immunity', 'pastelveil'], tox: ['immunity', 'pastelveil'], frz: ['magmaarmor']};
  const RESIST_BERRY = {occaberry: 'Fire', passhoberry: 'Water', wacanberry: 'Electric', rindoberry: 'Grass', yacheberry: 'Ice', chopleberry: 'Fighting', kebiaberry: 'Poison', shucaberry: 'Ground',
    cobaberry: 'Flying', payapaberry: 'Psychic', tangaberry: 'Bug', chartiberry: 'Rock', kasibberry: 'Ghost', habanberry: 'Dragon', colburberry: 'Dark', babiriberry: 'Steel', roseliberry: 'Fairy', chilanberry: 'Normal'};

  function Rules(D, hooks) {
    this.D = D; this.h = hooks || {};
    // さいきのいのり: データでは交代技と同じ印が付いているが、交代はせず、たおれた味方を1匹選んで復活させる技
    const rb = D.moves.revivalblessing; if (rb && rb.fx && rb.fx.pivot) { rb.fx = Object.assign({}, rb.fx, {revive: 1}); delete rb.fx.pivot; }
  }
  // バトンタッチで次のポケモンに引きつぐ状態変化(あくび・アンコール・かなしばり・しおづけ などは引きつがない)
  const PASS_VOL = new Set(['substitute', 'confusion', 'leechseed', 'curse', 'aquaring', 'ingrain', 'focusenergy', 'perishsong', 'magnetrise', 'healblock', 'taunt', 'charge']);
  // kind: 'copyvolatile'(バトンタッチ) / 'shedtail'(しっぽきり: みがわりだけ)。引っ込む前のポケモンから、次のポケモンに入れるものを作る
  const P = Rules.prototype;
  P.passOn = function (m, kind) {
    if (kind === 'shedtail') return {boosts: {}, vol: ['substitute'], subHP: 0.25};
    if (kind !== 'copyvolatile') return null;
    const o = {boosts: Object.assign({}, m.boosts || {}), vol: (m.vol || []).filter(v => PASS_VOL.has(v)), subHP: m.subHP || null};
    for (const k of ['perishN', 'hbN', 'tauntN', 'magnetriseN']) if (m[k]) o[k] = m[k];
    return o;
  };
  P.mv = function (mid) { return this.D.moves[mid] || null; };
  P.fx = function (mid) { const m = this.mv(mid); return (m && m.fx) || {}; };
  // 技の本当のタイプ(ウェザーボール・だいちのはどう・〜スキン系の特性・レイジングブル・オーラぐるま)
  // ダメージ計算(calc.js)と同じ決め方。ねつこうかん・せいぎのこころ・じゃくてんほけん・半減きのみ・もらいび などに使う
  const ATE = {pixilate: 'Fairy', aerilate: 'Flying', refrigerate: 'Ice', galvanize: 'Electric', dragonize: 'Dragon'};
  P.moveType = function (side, m, mid, B) {
    const mv = this.mv(mid); if (!mv) return null;
    let t = mv.type; const ab = m ? this.ab(side, m) : null;
    if (mid === 'weatherball' && B) {
      let w = ab === 'megasol' ? 'sunnyday' : (WEATHER[B.weather] || B.weather);
      if ((w === 'sunnyday' || w === 'raindance') && ab !== 'megasol' && m && this.item(side, m) === 'utilityumbrella') w = '';
      t = {sunnyday: 'Fire', raindance: 'Water', sandstorm: 'Rock', snowscape: 'Ice'}[w] || t;
    } else if (mid === 'terrainpulse' && B && B.terrain && m && this.grounded(side, m, B)) {
      t = {electricterrain: 'Electric', grassyterrain: 'Grass', mistyterrain: 'Fairy', psychicterrain: 'Psychic'}[B.terrain] || t;
    } else if (mid === 'ragingbull' && m) {
      t = {taurospaldeacombat: 'Fighting', taurospaldeablaze: 'Fire', taurospaldeaaqua: 'Water'}[m.species] || t;
    } else if (mid === 'aurawheel' && m && m.species === 'morpekohangry') t = 'Dark';
    if (ab === 'normalize') t = 'Normal';
    else if (ATE[ab] && t === 'Normal' && !['weatherball', 'terrainpulse'].includes(mid)) t = ATE[ab];
    else if (ab === 'liquidvoice' && this.fx(mid).sound) t = 'Water';
    return t;
  };
  // 攻撃が相手のみがわりに当たるか(音の技・みがわりを無視する技・すりぬけ は本体に当たる)
  // みがわりに当たったときは、相手の能力を下げる・状態異常などの追加効果、受けた側の特性・持ち物、接触の効果が起きない
  // (自分の能力が上がる追加効果・吸収・反動・いのちのたまは起きる。Showdownと同じ)
  P.hitsSub = function (side, user, foe, mid) {
    const mv = this.mv(mid); if (!mv || mv.cat === 'Status' || !foe || !(foe.vol || []).includes('substitute')) return false;
    return FOE_TARGET.has(mv.target) && !this.fx(mid).sound && !(mv.flags || []).includes('bypasssub') && this.ab(side, user) !== 'infiltrator';
  };
  // はたきおとす・トリックで動かせない持ち物か(そのポケモンがメガシンカできるメガストーン。メガシンカしたあとも)
  P.stoneFixed = function (m, it) {
    const D = this.D, s = D.species[m.species]; if (!s) return false; if (s.mega) return true;
    const st = it && D.items && D.items[it] ? D.items[it].mega : null;
    return !!(st && st.some(x => D.species[x] && D.species[x].base === s.base));
  };
  P.types = function (m) { const s = this.D.species[m.species]; return m.typesNow || (s ? s.types : []); };
  P.ab = function (side, m) { return this.h.abilityOf ? this.h.abilityOf(side, m) : (m.ability || null); };
  P.item = function (side, m) { return this.h.itemOf ? this.h.itemOf(side, m) : (m.itemGone ? null : m.item || null); };
  P.log = function (t) { if (this.h.log && t) this.h.log(t); };
  P.hpCost = mid => HP_COST[mid] || 0;
  P.toFoe = mv => !!mv && FOE_TARGET.has(mv.target);
  P.isProtect = function (mid) { return PROTECT_LIKE.has(mid); };
  P.isSemiInvuln = function (mid) { return SEMI_INVULN.has(mid); };
  // ---- バインド(しめつけ・ほのおのうず・うずしお・すなじごく・まとわりつく など) ----
  // 4〜5ターン(ねばりのかぎづめなら7ターン)、ターンの終わりに1/8(しめつけバンドなら1/6)。そのあいだ交代できない
  P.startTrap = function (side, user, tgt) {
    tgt.trapN = 0; tgt.trapBand = this.item(side, user) === 'bindingband'; tgt.trapGrip = this.item(side, user) === 'gripclaw'; tgt.trapStill = true;
  };
  // 残りのターン(ダメージを受けるターン数) {lo, hi}
  P.trapLeft = function (m) {
    if (!m || !(m.vol || []).includes('partiallytrapped')) return null;
    const n = m.trapN || 0;
    if (m.trapGrip) return {lo: Math.max(0, 7 - n), hi: Math.max(0, 7 - n)};
    return {lo: Math.max(0, 4 - n), hi: Math.max(0, 5 - n)};
  };
  // 交代できるか(バインド・くろいまなざし・相手の かげふみ・ありじごく・じりょく)
  P.canSwitch = function (side, m, foeSide, foe) {
    if (!m || m.hp <= 0) return {ok: true};
    const t = this.types(m);
    if (t.includes('Ghost') || this.item(side, m) === 'shedshell') return {ok: true};
    const v = m.vol || [];
    if (v.includes('partiallytrapped')) { const l = this.trapLeft(m); return {ok: false, why: `バインド状態(${l ? (l.lo === l.hi ? `あと${l.hi}ターン` : `あと${l.lo}〜${l.hi}ターン`) : ''})`}; }
    if (v.includes('trapped')) return {ok: false, why: '逃げられない状態'};
    if (foe && foe.hp > 0) {
      const fa = this.ab(foeSide, foe);
      if (fa === 'shadowtag' && this.ab(side, m) !== 'shadowtag') return {ok: false, why: '相手の特性 かげふみ'};
      if (fa === 'arenatrap' && this.grounded(side, m)) return {ok: false, why: '相手の特性 ありじごく'};
      if (fa === 'magnetpull' && t.includes('Steel')) return {ok: false, why: '相手の特性 じりょく'};
    }
    return {ok: true};
  };
  P.grounded = function (side, m, B) {
    const v = m.vol || [], ab = this.ab(side, m), it = this.item(side, m);
    if ((B && B.gravity) || v.includes('ingrain') || v.includes('smackdown') || it === 'ironball') return true;
    if (this.types(m).includes('Flying')) return false;
    if (ab === 'levitate' || ab === 'eelevate' || v.includes('magnetrise')) return false;
    return it !== 'airballoon';
  };
  P.eff = function (type, defTypes) {
    let x = 1;
    for (const dt of defTypes) { const c = (this.D.types[dt] || {})[type] || 0; x *= [1, 2, 0.5, 0][c]; }
    return x;
  };

  // 技の相性(特性・技の決まりも入れる): きもったま・しんがんは ゴーストに ノーマル・かくとうが当たる、フリーズドライは みずに抜群、フライングプレスは かくとう+ひこう
  P.effMove = function (side, user, mid, type, foe) {
    let dt = this.types(foe); const ab = user ? this.ab(side, user) : null;
    if ((ab === 'scrappy' || ab === 'mindseye') && (type === 'Normal' || type === 'Fighting')) dt = dt.filter(t => t !== 'Ghost');
    if (mid === 'freezedry') return dt.reduce((x, t) => x * (t === 'Water' ? 2 : this.eff(type, [t])), 1);
    if (mid === 'flyingpress') return this.eff(type, dt) * this.eff('Flying', dt);
    return this.eff(type, dt);
  };

  // ---- この技を今使えるか ----
  // 戻り値 {ok, why(使えない理由), note(使えるが条件つき)}
  P.check = function (mid, side, m, foe, B) {
    const mv = this.mv(mid), fx = this.fx(mid);
    if (!mv) return {ok: true};
    const ng = why => ({ok: false, why});
    if (m.recharge) return ng('反動で動けないターン');
    if (m.lock && m.lock.move !== mid) return ng(`${m.lock.charge ? '溜めた技' : 'あばれている技'}しか出せない`);
    if (FIRST_TURN.has(mid) && (m.turns_in || 1) > 1) return ng('場に出た最初のターンしか使えない');
    if (SLEEP_ONLY.has(mid) && m.status !== 'slp') return ng('ねむっているときしか使えない');
    if (m.status === 'slp' && !SLEEP_ONLY.has(mid) && !(m.sleepTurns > 0)) { /* 起きるかは運なので止めない */ }
    if (SINGLES_FAIL.has(mid)) return ng('シングルでは効果がない');
    if (fx.cantusetwice && m.last_move === mid) return ng('2回続けて使えない');
    if (mid === 'belch' && !m.ateBerry) return ng('きのみを食べたあとでないと使えない');
    if (mid === 'stuffcheeks' && !/berry$/.test(this.item(side, m) || '')) return ng('きのみを持っていないと使えない');
    if ((mid === 'spitup' || mid === 'swallow') && !(m.stockpile > 0)) return ng('たくわえるのあとでないと使えない');
    if (mid === 'lastresort') { const others = (m.moves || []).filter(x => x !== mid); if (!others.every(x => (m.used || []).includes(x))) return ng('ほかの技をすべて使ったあとでないと失敗'); }
    if (mid === 'steelroller' && !B.terrain) return ng('フィールドがないと失敗');
    if (mid === 'auroraveil' && WEATHER[B.weather] !== 'snowscape') return ng('ゆきのときしか使えない');
    if (mid === 'burnup' && !this.types(m).includes('Fire')) return ng('ほのおタイプでないと失敗');
    if (mid === 'doubleshock' && !this.types(m).includes('Electric')) return ng('でんきタイプでないと失敗');
    if (mid === 'dreameater' && foe && foe.status !== 'slp') return ng('相手がねむっていないと失敗');
    if (mid === 'poltergeist' && foe && foe.itemGone) return ng('相手が持ち物を持っていないと失敗');
    if (mid === 'rest' && (m.hp >= 1 || m.status === 'slp')) return ng(m.status === 'slp' ? 'もうねむっている' : 'HPが満タンだと失敗');
    if (mid === 'substitute' && (m.hp <= 0.25 || (m.vol || []).includes('substitute'))) return ng((m.vol || []).includes('substitute') ? 'もうみがわりがある' : 'HPが足りない');
    if (mid === 'bellydrum' && m.hp <= 0.5) return ng('HPが半分以下だと失敗');
    if (mid === 'clangoroussoul' && m.hp <= 1 / 3) return ng('HPが足りない');
    if (mid === 'noretreat' && (m.vol || []).includes('noretreat')) return ng('もう使っている');
    if (mv.cat === 'Status' && (m.vol || []).includes('taunt')) return ng('ちょうはつで変化技が出せない');
    if ((m.vol || []).includes('torment') && m.last_move === mid) return ng('いちゃもんで同じ技を続けて出せない');
    if ((m.vol || []).includes('disable') && (m.disableMove || m.last_move) === mid) return ng('かなしばりで出せない');
    if (fx.sound && (m.vol || []).includes('throatchop')) return ng('じごくづきで音の技が出せない');
    if ((m.vol || []).includes('healblock') && (mv.flags || []).includes('heal')) return ng('かいふくふうじで、回復する技(吸収技も)が出せない');
    if (B && B.gravity && (mv.flags || []).includes('gravity')) return ng('じゅうりょくで使えない');
    if (mv.cat === 'Status' && this.item(side, m) === 'assaultvest') return ng('とつげきチョッキで変化技が出せない');
    // 相手の特性・場で、相手に向けた技が出せない・効かない(分かっている特性だけ。かたやぶりなどは特性を無視する)
    const notes = [];
    // ゴーストタイプでない のろいは、自分に使う技
    const selfCurse = mid === 'curse' && !this.types(m).includes('Ghost');
    if (foe && foe.hp > 0 && FOE_TARGET.has(mv.target) && !selfCurse) {
      const fs = side === 'me' ? 'op' : 'me', fab = this.ab(fs, foe), brk = BREAK_AB.has(this.ab(side, m));
      if (this.priority(side, m, mid, B) > 0) {
        if (B && B.terrain === 'psychicterrain' && this.grounded(fs, foe, B)) return ng('サイコフィールドで、地面にいる相手には先制技が出せない');
        if (!brk && PRIO_BLOCK_AB[fab]) return ng(`相手の特性 ${PRIO_BLOCK_AB[fab]}で先制技が防がれる`);
      }
      if (mv.cat === 'Status' && this.ab(side, m) === 'prankster' && this.types(foe).includes('Dark')) return ng('いたずらごころの変化技は、あくタイプには効かない');
      if (!brk && fab === 'goodasgold' && mv.cat === 'Status') return ng('相手の特性 おうごんのからだで変化技が効かない');
      if (!brk && fab === 'aromaveil' && MENTAL.has(mv.vol)) return ng('相手の特性 アロマベールで効かない');
      if (!brk && fab === 'soundproof' && fx.sound) return ng('相手の特性 ぼうおんで音の技が効かない');
      if (!brk && fab === 'bulletproof' && (mv.flags || []).includes('bullet')) return ng('相手の特性 ぼうだんで効かない');
    }
    if (foe && foe.hp > 0 && mv.cat === 'Status' && (mv.flags || []).includes('reflectable') && this.ab(side === 'me' ? 'op' : 'me', foe) === 'magicbounce' && !BREAK_AB.has(this.ab(side, m)))
      notes.push('相手の特性 マジックミラーで跳ね返される');
    if (fx.ohko) notes.push(mid === 'sheercold' && !this.types(m).includes('Ice') ? '当たれば一撃で倒す(命中20%・こおりタイプには効かない)' : `当たれば一撃で倒す(命中${mv.acc}%・がんじょうには効かない)`);
    // 条件つき
    if (NOTE[mid]) notes.push(NOTE[mid]);
    if (PROTECT_LIKE.has(mid) && PROTECT_LIKE.has(m.last_move)) notes.push('続けて使うと失敗しやすい(1/3)');
    if (this.needsCharge(mid, side, m, B)) notes.push(SEMI_INVULN.has(mid) ? '1ターン目は隠れて、2ターン目に攻撃' : '1ターン目は溜めて、2ターン目に攻撃' + (CHARGE_BOOST[mid] ? '(溜めで能力が上がる)' : ''));
    if (fx.recharge) notes.push('次のターンは反動で動けない');
    if (fx.selfVol === 'lockedmove') notes.push('2〜3ターン同じ技しか出せず、そのあとこんらん');
    if (mv.status && foe && foe.status) notes.push('相手はもう状態異常');
    if (mv.status && foe && !foe.status && this.statusBlocked(mv.status, side === 'me' ? 'op' : 'me', foe, mid, B, this.ab(side, m))) notes.push('相手には効かない');
    // みがわり: 変化技は効かない(音の技・みがわりを無視する技は効く)。攻撃はみがわりが受ける
    if (foe && (foe.vol || []).includes('substitute') && FOE_TARGET.has(mv.target) && !fx.sound && !(mv.flags || []).includes('bypasssub') && this.ab(side, m) !== 'infiltrator')
      notes.push(mv.cat === 'Status' ? '相手のみがわりで効かない' : '相手のみがわりが受ける(相手のHPは減らない)');
    if (fx.powder && foe && this.types(foe).includes('Grass')) notes.push('くさタイプには効かない');
    if (mid === 'leechseed' && foe && this.types(foe).includes('Grass')) notes.push('くさタイプには効かない');
    return {ok: true, note: notes.join('・')};
  };
  // 1つの技に固定されているか: 溜め・あばれる → こだわり → アンコール。{move, why('charge'/'rampage'/'choice'/'encore'), item} か null
  // こだわりは「その持ち物を持ってから出した技」に固定(トリックで受け取った直後は、次に技を出すまで固定されない: choiceFree)
  P.lockedMove = function (side, m) {
    if (!m) return null;
    if (m.lock) return {move: m.lock.move, why: m.lock.charge ? 'charge' : 'rampage'};
    const it = this.item(side, m);
    if (CHOICE.has(it) && m.last_move && m.last_move !== 'struggle' && !m.choiceFree) return {move: m.last_move, why: 'choice', item: it};
    if ((m.vol || []).includes('encore') && (m.encoreMove || m.last_move)) return {move: m.encoreMove || m.last_move, why: 'encore'};
    return null;
  };
  // 技の優先度(はやてのつばさは満タンのときひこう技+1、いたずらごころは変化技+1、ヒーリングシフトは回復技+3、グラススライダーはグラスフィールドで+1)
  P.priority = function (side, m, mid, B) {
    const mv = this.mv(mid); if (!mv) return 0;
    let p = mv.pri || 0; const ab = this.ab(side, m);
    if (mid === 'grassyglide' && B && B.terrain === 'grassyterrain' && this.grounded(side, m, B)) p += 1;
    if (ab === 'galewings' && mv.type === 'Flying' && !(m.hp < 1)) p += 1;
    if (ab === 'prankster' && mv.cat === 'Status') p += 1;
    if (ab === 'triage' && ((mv.flags || []).includes('heal') || this.fx(mid).drain)) p += 3;
    return p;
  };
  P.isProtect = mid => PROTECT_LIKE.has(mid);
  // 天気の続くターン(しめったいわ・あついいわ・さらさらいわ・つめたいいわで8ターン)
  const ROCK = {raindance: 'damprock', sunnyday: 'heatrock', sandstorm: 'smoothrock', snowscape: 'icyrock', snow: 'icyrock', hail: 'icyrock'};
  P.weatherTurns = function (side, m, w) { return m && ROCK[w] && this.item(side, m) === ROCK[w] ? 8 : 5; };
  // 天気・フィールド・壁などが「何ターン目まで続くか」(そのターンの終わりで消える)。Showdownと同じ数え方:
  // ターン R の中で始まった n ターンのものは、R〜R+n-1 ターン目まで続く(ターンの結果を入れているあいだは B.turn がもう次の数なので R = B.turn - 1)。
  // 長く続く持ち物(ひかりのねんど・しめったいわ など)を持っているか分からない相手が始めたものは B.longBy に残しておく(続いていたら、結果の画面で直せるように)
  // B.durV がない(前の版で始めた対戦)は前の数え方のまま
  P.untilOf = function (B, n) { if (!B) return n; if (!B.durV) return B.turn + n; const R = B.resolving ? B.turn - 1 : B.turn; return R + n - 1; };
  P.longMark = function (B, key, side, m, it) {
    const i = side === 'op' && m && !m.item && !m.itemGone && B.op && B.op.mons ? B.op.mons.indexOf(m) : -1;
    B.longBy = Object.assign({}, B.longBy, {[key]: i >= 0 && this.D.items && this.D.items[it] ? {i, it} : null});
  };
  // タイプを受けて無効にする特性。ab: 分かっている特性(なければ種族の特性の候補から、その技を受けうるもの)
  P.absorbOf = function (side, m, type) {
    const ab = this.ab(side, m);
    if (ab) return ABSORB[ab] && ABSORB[ab].type === type ? Object.assign({id: ab}, ABSORB[ab]) : null;
    const s = this.D.species[m.species] || {}, c = [...new Set(s.ab || [])].filter(a => ABSORB[a] && ABSORB[a].type === type);
    return c.length === 1 ? Object.assign({id: c[0], guess: true}, ABSORB[c[0]]) : null;
  };
  // 溜めが要るか(このターンはダメージがないか)
  P.needsCharge = function (mid, side, m, B) {
    const fx = this.fx(mid);
    if (!fx.charge) return false;
    if (m.lock && m.lock.charge && m.lock.move === mid) return false;
    if (CHARGE_INSTANT[mid] && WEATHER[B.weather] === CHARGE_INSTANT[mid]) return false;
    if (CHARGE_INSTANT[mid] === 'sunnyday' && this.ab(side, m) === 'megasol') return false; // メガソーラー(メガメガニウム): いつでも はれのように すぐ出る
    if (this.item(side, m) === 'powerherb') return false;
    return true;
  };

  // ---- 状態異常 ----
  // srcAb: 状態異常にする側の特性(ふしょくは どく・はがねタイプも どくにできる)
  P.statusBlocked = function (st, side, m, mid, B, srcAb) {
    if (!m || m.hp <= 0) return true;
    if (m.status) return true;
    const t = this.types(m), ab = this.ab(side, m);
    if (st === 'brn' && t.includes('Fire')) return true;
    if (st === 'par' && t.includes('Electric')) return true;
    if (st === 'par' && mid === 'thunderwave' && t.includes('Ground')) return true;
    if ((st === 'psn' || st === 'tox') && (t.includes('Poison') || t.includes('Steel')) && srcAb !== 'corrosion') return true;
    if (st === 'frz' && t.includes('Ice')) return true;
    // はれのあいだは こおらない(ばんのうがさを持っていれば関係なし)
    const sun = B && B.weather === 'sunnyday' && this.item(side, m) !== 'utilityumbrella';
    if (st === 'frz' && sun) return true;
    if (ab === 'leafguard' && sun) return true;
    if (ab === 'flowerveil' && t.includes('Grass')) return true;
    if (mid && this.fx(mid).powder && (t.includes('Grass') || ab === 'overcoat' || this.item(side, m) === 'safetygoggles')) return true;
    if (ab && (STATUS_IMMUNE_AB[st] || []).includes(ab)) return true;
    if (ab === 'purifyingsalt' || ab === 'comatose') return true;
    if (ab === 'goodasgold' && mid && (this.mv(mid) || {}).cat === 'Status') return true;
    if (B && this.grounded(side, m, B)) {
      if (B.terrain === 'mistyterrain') return true;
      if (st === 'slp' && B.terrain === 'electricterrain') return true;
    }
    if (B && B[side] && B[side].conds && B[side].conds.safeguard && srcAb !== 'infiltrator') return true;
    return false;
  };
  // きんちょうかん・じんばいったい の相手がいるあいだは、きのみを食べられない
  P.noEat = function (side, B) {
    const fs = side === 'me' ? 'op' : 'me', Q = B && B[fs], f = Q && Q.mons && Q.active != null ? Q.mons[Q.active] : null;
    return !!(f && f.hp > 0 && UNNERVE.has(this.ab(fs, f)));
  };
  P.setStatus = function (side, m, st, mid, B, who, srcAb) {
    if (this.statusBlocked(st, side, m, mid, B, srcAb)) return false;
    m.status = st;
    // ねむり(チャンピオンズ): 2回目の行動で1/3、3回目の行動で必ず起きる。ねむるは3回目で起きる
    if (st === 'slp') { m.slpN = 0; m.slpMax = 3; m.slpMin = mid === 'rest' ? 3 : 2; }
    if (st === 'tox') m.toxN = 0;
    this.log(`${who}が${ST[st]}になった`);
    // ラムのみ・カゴのみ・クラボのみ など
    const bi = this.item(side, m);
    if (CURE_BERRY[bi] && CURE_BERRY[bi].includes(st) && !this.noEat(side, B)) { m.status = null; this.useItem(side, m, `${who}の${BERRY_JA[bi]}で治った`); }
    return true;
  };
  // 状態変化(ちょうはつ・アンコール・あくび など)にする。続くターンの数え方もここで決める
  // 数え方(Showdownと同じ): ちょうはつ・アンコールは3ターン、かなしばりは4ターン。そのターンにもう動いていたら、もう1ターン長い
  P.startVol = function (side, m, v, B, midMove) {
    m.vol = m.vol || []; if (m.vol.includes(v)) return false;
    m.vol.push(v);
    if (v === 'yawn') m.yawnN = 0;
    if (v === 'confusion') m.confN = 0;
    if (v === 'healblock') m.hbN = 0;
    if (v === 'throatchop') m.throatchopN = 0;
    if (v === 'taunt' || v === 'encore' || v === 'disable') m[v + 'N'] = !midMove && m.movedTurn != null && B && m.movedTurn === B.turn ? -1 : 0;
    if (v === 'encore') m.encoreMove = m.last_move || null;
    if (v === 'disable') m.disableMove = m.last_move || null;
    if (v === 'substitute') { m.vol = m.vol.filter(x => x !== 'partiallytrapped'); m.subHP = 0.25; } // みがわりを出すと、しめつけ・うずしおなどは解ける。みがわりのHPは最大HPの1/4
    if (v === 'octolock' && !m.vol.includes('trapped')) m.vol.push('trapped');
    if (v === 'noretreat' && !m.vol.includes('trapped')) m.vol.push('trapped');
    return true;
  };
  // 状態変化にならないか(こんらん・あくび・ちょうはつ など。分かっている特性・場だけ)
  P.volBlocked = function (v, side, m, mid, B, srcAb) {
    if (!m || m.hp <= 0 || (m.vol || []).includes(v)) return true;
    const ab = this.ab(side, m), t = this.types(m), gr = B ? this.grounded(side, m, B) : false;
    const guard = !!(B && B[side] && B[side].conds && B[side].conds.safeguard) && srcAb !== 'infiltrator';
    if (v === 'leechseed' && t.includes('Grass')) return true;
    if (v === 'confusion' && (ab === 'owntempo' || guard || (gr && B.terrain === 'mistyterrain'))) return true;
    if (v === 'yawn') {
      if (m.status || guard || ab === 'insomnia' || ab === 'vitalspirit' || ab === 'sweetveil' || ab === 'comatose' || ab === 'purifyingsalt') return true;
      if (ab === 'leafguard' && B && B.weather === 'sunnyday') return true;
      if (ab === 'flowerveil' && t.includes('Grass')) return true;
      if (gr && (B.terrain === 'electricterrain' || B.terrain === 'mistyterrain')) return true;
    }
    if ((v === 'taunt' || v === 'attract') && ab === 'oblivious') return true;
    if (MENTAL.has(v) && ab === 'aromaveil') return true;
    if ((v === 'encore' || v === 'disable') && !m.last_move) return true;
    if (v === 'encore' && ((this.mv(m.last_move) || {}).flags || []).includes('failencore')) return true;
    return false;
  };
  // 相手に向けた変化技が、相手に効かないと分かっているか(みがわり・おうごんのからだ・いたずらごころとあくタイプ・ぼうおん・こなの技 など)
  // 返り値: 効かない理由('' なら効く)。マジックミラーは 'magicbounce'(跳ね返る)
  P.statusFails = function (side, mid, user, foe, B) {
    const mv = this.mv(mid), fx = this.fx(mid); if (!mv || mv.cat !== 'Status') return '';
    const fs = side === 'me' ? 'op' : 'me', fl0 = mv.flags || [], uab = this.ab(side, user), brk = BREAK_AB.has(uab);
    const toFoe = FOE_TARGET.has(mv.target) && !(mid === 'curse' && !this.types(user).includes('Ghost'));
    if (!foe || foe.hp <= 0 || !(toFoe || mv.target === 'foeSide')) return '';
    const fab = this.ab(fs, foe);
    if (toFoe) {
      if (uab === 'prankster' && this.types(foe).includes('Dark')) return 'あくタイプには いたずらごころの変化技が効かない';
      if (!brk && fab === 'goodasgold') return 'おうごんのからだ';
    }
    if (!brk && fab === 'magicbounce' && fl0.includes('reflectable')) return 'magicbounce';
    if (!toFoe) return '';
    if ((foe.vol || []).includes('substitute') && !fx.sound && !fl0.includes('bypasssub') && uab !== 'infiltrator') return 'みがわり';
    if (!brk && fab === 'soundproof' && fx.sound) return 'ぼうおん';
    if (!brk && fab === 'bulletproof' && fx.bullet) return 'ぼうだん';
    if (fx.powder && (this.types(foe).includes('Grass') || (fab === 'overcoat' && !brk) || this.item(fs, foe) === 'safetygoggles')) return 'こなの技が効かない';
    return '';
  };
  P.useItem = function (side, m, text) {
    if (/berry$/.test(this.item(side, m) || '')) m.ateBerry = true;
    if (this.h.setItem) this.h.setItem(side, m, null); else { m.itemGone = true; }
    this.log(text);
  };

  // ---- 能力変化(特性・持ち物込み) ----
  // byFoe: 相手の技・特性による変化か。戻り値: 実際に起きた変化の文
  P.boost = function (side, m, b, byFoe, who, B, foeSide, foe) {
    if (!m || m.hp <= 0 || !b) return [];
    const ab = this.ab(side, m), out = [];
    let ch = Object.assign({}, b);
    if (ab === 'contrary') for (const k in ch) ch[k] = -ch[k];
    if (ab === 'simple') for (const k in ch) ch[k] *= 2;
    if (byFoe) {
      const neg = Object.keys(ch).filter(k => ch[k] < 0);
      if (neg.length && (DROP_BLOCK.has(ab) || this.item(side, m) === 'clearamulet')) { neg.forEach(k => delete ch[k]); out.push(`${who}は能力が下がらない`); }
      else if (neg.length && ab === 'mirrorarmor' && foe) { const back = {}; neg.forEach(k => { back[k] = ch[k]; delete ch[k]; }); out.push(...this.boost(foeSide, foe, back, false, '相手', B)); }
      else {
        if (ab === 'hypercutter' && ch.atk < 0) delete ch.atk;
        if (ab === 'bigpecks' && ch.def < 0) delete ch.def;
      }
    }
    for (const [k, v] of Object.entries(ch)) {
      if (!ALL_BOOST.includes(k) || !v) continue;
      const before = m.boosts[k] || 0, after = Math.max(-6, Math.min(6, before + v));
      if (after === before) continue;
      m.boosts[k] = after;
      out.push(`${who}の${BN[k]}${after - before > 0 ? '+' : ''}${after - before}`);
      if (after < before) {
        m.droppedTurn = B ? B.turn : 0;
        // まけんき・かちき: 下げられた能力1つごとに+2(すてゼリフのように2つ下がると2回)
        if (byFoe && ab === 'defiant') out.push(...this.boost(side, m, {atk: 2}, false, who, B));
        if (byFoe && ab === 'competitive') out.push(...this.boost(side, m, {spa: 2}, false, who, B));
      }
    }
    return out;
  };
  // しろいハーブ: 技のあと・場に出たとき・ターンの終わりに、下がっている能力を1回だけ元に戻す(自分の技で下がったとき(からをやぶる・りゅうせいぐん など)も)
  P.herb = function (side, m, who) {
    if (!m || m.hp <= 0 || this.item(side, m) !== 'whiteherb' || !ALL_BOOST.some(k => ((m.boosts || {})[k] || 0) < 0)) return [];
    for (const k of ALL_BOOST) if ((m.boosts[k] || 0) < 0) m.boosts[k] = 0;
    this.useItem(side, m, '');
    return [`${who}のしろいハーブで下がった能力が元に戻った`];
  };
  // 〜シード(エレキシードなど): そのフィールドになると使う
  P.seed = function (side, m, B, who) {
    const it = m && m.hp > 0 ? this.item(side, m) : null, sd = SEED[it]; if (!sd || !B || B.terrain !== sd[0]) return [];
    const out = this.boost(side, m, sd[1], false, who, B); this.useItem(side, m, '');
    return [`${who}の${it === 'electricseed' ? 'エレキシード' : it === 'grassyseed' ? 'グラスシード' : it === 'mistyseed' ? 'ミストシード' : 'サイコシード'}`].concat(out);
  };

  // ---- 場に出たとき ----
  // 設置技: ステルスロック・まきびし(それぞれ切り捨てて引く。1より少なければ1)・どくびし・ねばねばネット。Showdownと同じ量・同じ決まり。
  // o: {mx: 最大HP, hp: 今のHP(実数), who}。返り値 {ev: [{k, d}], texts}。状態異常・能力変化・どくびしの吸収は、ここで入れる
  P.hazards = function (side, m, B, o) {
    const ev = [], texts = [], c = (B[side] || {}).conds || {}, mx = o.mx, ab = this.ab(side, m), t = this.types(m), who = o.who || '';
    if (this.item(side, m) === 'heavydutyboots') return {ev, texts};
    const gr = this.grounded(side, m, B); let hp = o.hp != null ? o.hp : m.hp * mx;
    const hit = (k, x) => { if (ab === 'magicguard' || !(x > 0)) return; const d = -Math.max(1, fl(x)); ev.push({k, d}); hp += d; };
    if (c.stealthrock) hit('stealthrock', mx * this.eff('Rock', t) / 8);
    if (c.spikes && gr && hp > 0) hit('spikes', [0, 3, 4, 6][Math.min(3, c.spikes)] * mx / 24);
    if (hp <= 0) return {ev, texts};
    if (c.toxicspikes && gr) {
      if (t.includes('Poison')) { delete c.toxicspikes; texts.push('どくびしを吸収'); }
      else { const st = c.toxicspikes >= 2 ? 'tox' : 'psn'; if (!this.statusBlocked(st, side, m, null, B)) { this.setStatus(side, m, st, null, B, who); if (m.status) texts.push(ST[st]); } }
    }
    if (c.stickyweb && gr) texts.push(...this.boost(side, m, {spe: -1}, true, who, B, side === 'me' ? 'op' : 'me', o.foe));
    return {ev, texts};
  };
  // 天気・フィールドを変える特性(あめふらし・すなおこし・エレキメイカー など)。ab: その特性(相手の特性が分からないときは、アプリが見込みで渡す)
  // 返り値: {weather|terrain: 変わったもの, turns} か null
  P.fieldAbility = function (side, m, ab, B) {
    const r = {};
    if (WEATHER_AB[ab] && (WEATHER[B.weather] || B.weather) !== WEATHER_AB[ab]) { const n = this.weatherTurns(side, m, WEATHER_AB[ab]); B.weather = r.weather = WEATHER_AB[ab]; B.weatherUntil = this.untilOf(B, n); r.turns = n; this.longMark(B, 'weather', side, m, ROCK[B.weather]); }
    if (TERRAIN_AB[ab] && B.terrain !== TERRAIN_AB[ab]) { const n = this.item(side, m) === 'terrainextender' ? 8 : 5; B.terrain = r.terrain = TERRAIN_AB[ab]; B.terrainUntil = this.untilOf(B, n); r.turns = n; this.longMark(B, 'terrain', side, m, 'terrainextender'); }
    return r.turns ? r : null;
  };
  // 場に出たときに起きることを全部(設置技 → 特性 → シード・しろいハーブ)。確かめの道具(calc_live.js)で使う。アプリ(turn.js)も同じ部品を同じ順で使う
  P.entry = function (side, m, foe, B, o) {
    const fs = side === 'me' ? 'op' : 'me', r = this.hazards(side, m, B, Object.assign({foe}, o));
    const hp = r.ev.reduce((a, e) => a + e.d, o.hp); if (hp <= 0) { m.hp = 0; return r; }
    this.fieldAbility(side, m, this.ab(side, m), B);
    r.texts.push(...this.onEntry(side, m, foe, B, false, o.who, o.foeWho), ...this.afterEntry(side, m, foe, B, o.who, o.foeWho));
    return r;
  };
  // 場に出たあと・フィールドが変わったあと: シードと しろいハーブ(両方の側)
  P.afterEntry = function (side, m, foe, B, who, foeWho) {
    const fs = side === 'me' ? 'op' : 'me';
    return [].concat(this.seed(side, m, B, who), this.seed(fs, foe, B, foeWho), this.herb(side, m, who), this.herb(fs, foe, foeWho));
  };
  P.onEntry = function (side, m, foe, B, mega, who, foeWho, traced) {
    const out = [], ab = traced || this.ab(side, m), foeSide = side === 'me' ? 'op' : 'me';
    if (!m || m.hp <= 0) return out;
    if (!mega && ab === 'intimidate' && foe && foe.hp > 0) {
      const fab = this.ab(foeSide, foe);
      if ((foe.vol || []).includes('substitute')) out.push(`${foeWho}は みがわりで いかくを受けない`);
      else if (INTIM_IMMUNE.has(fab)) out.push(`${foeWho}は いかくを受けない`);
      else if (fab === 'guarddog') out.push(...this.boost(foeSide, foe, {atk: 1}, false, foeWho, B));
      else {
        const a0 = (foe.boosts || {}).atk || 0; out.push(...this.boost(foeSide, foe, {atk: -1}, true, foeWho, B, side, m));
        if (fab === 'rattled' && ((foe.boosts || {}).atk || 0) !== a0) out.push(...this.boost(foeSide, foe, {spe: 1}, false, foeWho, B));
        if (this.item(foeSide, foe) === 'adrenalineorb') { out.push(...this.boost(foeSide, foe, {spe: 1}, false, foeWho, B)); this.useItem(foeSide, foe, ''); }
      }
    }
    if (!mega && ab === 'download' && foe && foe.hp > 0) {
      // ダウンロード: 相手の ぼうぎょ・とくぼうの実数値(能力変化も入れる)をくらべる。実数値が分からないときは種族値で
      const st = (this.h.statsOf && this.h.statsOf(foeSide, foe)) || (this.D.species[foe.species] || {}).bs, bo = foe.boosts || {}, v = k => { const b = bo[k] || 0; return fl(b >= 0 ? st[k] * (2 + b) / 2 : st[k] * 2 / (2 - b)); };
      if (st) out.push(...this.boost(side, m, v('def') < v('spd') ? {atk: 1} : {spa: 1}, false, who, B));
    }
    // トレース: 出たときに相手の特性をうつす(相手の特性が分かっているとき。うつせない特性は除く)
    if (!mega && ab === 'trace' && foe && foe.hp > 0) {
      const fab = this.ab(foeSide, foe);
      // うつした特性(いかく・ひでり など)も、その場で働く
      if (fab && !NO_TRACE.has(fab)) { m.abilityNow = fab; out.push(`${who}は トレースで${foeWho}の特性をうつした`); this.fieldAbility(side, m, fab, B); out.push(...this.onEntry(side, m, foe, B, false, who, foeWho, fab)); return out; }
    }
    // かんろなミツ(カミツオロチ): 対戦で1回だけ、相手の回避率を1段階下げる
    if (!mega && ab === 'supersweetsyrup' && !m.syrupUsed && foe && foe.hp > 0) { m.syrupUsed = true; if (!(foe.vol || []).includes('substitute')) out.push(...this.boost(foeSide, foe, {evasion: -1}, true, foeWho, B, side, m)); }
    // バリアフリー: おたがいの壁をなくす
    if (ab === 'screencleaner') { let n = 0; for (const sd of ['me', 'op']) for (const k of ['reflect', 'lightscreen', 'auroraveil']) if (B[sd] && B[sd].conds && B[sd].conds[k]) { delete B[sd].conds[k]; n++; } if (n) out.push('バリアフリーで 壁がなくなった'); }
    // かわりもの(メタモン): 出てきたとき、相手の姿にへんしんする(タイプ・特性・HP以外の能力値・能力変化をうつす。HPは自分のまま)
    if (!mega && ab === 'imposter') { const t = this.transform(side, m, foe, B, who, foeWho, 'かわりもので '); if (t) { out.push(...t); return out; } }
    if (!mega && ab === 'intrepidsword') out.push(...this.boost(side, m, {atk: 1}, false, who, B));
    // スペシャルオーダー(メガシャリタツ): メガシンカしたとき・場に出たときに とくこう+1
    if (ab === 'specialorder') out.push(...this.boost(side, m, {spa: 1}, false, who, B));
    if (!mega && ab === 'dauntlessshield') out.push(...this.boost(side, m, {def: 1}, false, who, B));
    return out;
  };
  // へんしん(技・かわりもの): できなければ null
  P.transform = function (side, m, foe, B, who, foeWho, by) {
    const out = [], foeSide = side === 'me' ? 'op' : 'me';
    if (foe && foe.hp > 0 && !foe.transformInto && !m.transformInto && !(foe.vol || []).includes('substitute')) {
      m.transformInto = foe.species; m.typesNow = this.types(foe).slice(); m.boosts = Object.assign({}, foe.boosts || {});
      m.abilityNow = this.ab(foeSide, foe) || (this.h.guessAbility ? this.h.guessAbility(foeSide, foe) : null); m.tfFrom = foeSide;
      out.push(`${who}は ${by || ''}${(this.D.species[foe.species] || {}).ja || foe.species}にへんしんした`);
      // うつした特性(いかく・ダウンロード・ひでり など)も、その場で働く
      const fab = m.abilityNow; if (fab && fab !== 'imposter') { this.fieldAbility(side, m, fab, B); out.push(...this.onEntry(side, m, foe, B, false, who, foeWho, fab)); }
      return out;
    }
    return null;
  };

  // ---- 技を使ったあと ----
  // r: {hit: 当たったか(ダメージ技はHPが減ったか、変化技は失敗していないか), ko: 相手を倒したか, chances: 起きた追加効果のキー[]}
  // 戻り値: {pivot: 使った側が交代する, force: 相手が入れ替わる, texts: 起きたこと}
  P.afterMove = function (side, mid, r, B, ctx) {
    const mv = this.mv(mid); if (!mv) return {texts: []};
    const fx = this.fx(mid), foeSide = side === 'me' ? 'op' : 'me';
    const user = ctx.user, foe = ctx.foe, who = ctx.who, foeWho = ctx.foeWho;
    const T = [], res = {texts: T, pivot: false, force: false};
    const status = mv.cat === 'Status';
    const mvType = this.moveType(side, user, mid, B) || mv.type;
    const subHit = r.sub !== undefined ? !!r.sub : this.hitsSub(side, user, foe, mid);
    let hit = !!r.hit;
    const uab = this.ab(side, user), brk = BREAK_AB.has(uab), end = () => { this.afterUse(side, user, foeSide, foe, B, who, foeWho, T); return res; };
    // マジックミラーで跳ね返された技: 使った側・受けた側を入れ替えて効果を入れる(技の回数などは数えない)
    if (r.bounced) return this.moveEffects(side, mid, r, B, ctx, {T, res, mv, fx, foeSide, user, foe, who, foeWho, status, mvType, subHit, hit, uab, brk, end});
    // ブレイブチャージ: 使った側は、次に動くまで 受けるダメージが2倍・相手の技が必ず当たる(次に動こうとしたときに消える)
    if ((user.vol || []).includes('glaiverush')) user.vol = user.vol.filter(v => v !== 'glaiverush');
    // みちづれ: 次に動くまで続く。続けて使うと失敗する
    if ((user.vol || []).includes('destinybond')) { user.vol = user.vol.filter(v => v !== 'destinybond'); if (mid === 'destinybond') hit = false; }
    if (mid === 'glaiverush' && hit && !r.charged) { user.vol = user.vol || []; user.vol.push('glaiverush'); }
    // メトロノーム(持ち物): 同じ技を続けて出した回数(ほかの技を出すと1に戻る)
    user.metronomeN = user.last_move === mid && !r.charged ? (user.metronomeN || 1) + 1 : 1;
    user.last_move = mid; user.choiceFree = false;
    // じゅうでん: でんき技を出すと消える(溜めている途中は消えない)
    if (!status && mvType === 'Electric' && !r.charged && (user.vol || []).includes('charge')) user.vol = user.vol.filter(v => v !== 'charge');
    // ばけのかわ(ミミッキュ): 攻撃を1回受けると はがれる(交代しても戻らない)。かたやぶりなどは はがさずにダメージを与える
    if (!status && hit && foe && !r.charged && foe.species === 'mimikyu' && !foe.disguiseBroken && this.ab(foeSide, foe) === 'disguise' && !['moldbreaker', 'teravolt', 'turboblaze'].includes(this.ab(side, user))) { foe.disguiseBroken = true; T.push(`${foeWho}の ばけのかわが はがれた`); }
    // でんきにかえる: 攻撃技を受けると じゅうでん状態になる
    if (!status && hit && !subHit && foe && !r.charged && foe.hp > 0 && this.ab(foeSide, foe) === 'electromorphosis' && !(foe.vol || []).includes('charge')) { foe.vol = foe.vol || []; foe.vol.push('charge'); T.push(`${foeWho}は でんきにかえるで じゅうでんした`); }
    user.used = user.used || []; if (!user.used.includes(mid)) user.used.push(mid);
    // じだんだ・やけっぱち: 前のターンの技が失敗したか
    user.lastFailed = !r.charged && !hit;
    // ふんどのこぶし: 攻撃を受けた回数(交代しても残る)
    if (!status && hit && foe && !r.charged) foe.hitN = Math.min(6, (foe.hitN || 0) + (r.hits || 1));
    // 溜め・反動・あばれる
    if (r.charged) {
      user.lock = {move: mid, n: 1, charge: true};
      if (CHARGE_BOOST[mid]) T.push(...this.boost(side, user, CHARGE_BOOST[mid], false, who, B));
      T.push(`${who}は力を溜めた`);
      return res;
    }
    // メテオビーム・エレクトロビーム: 溜めずにすぐ出したとき(あめのエレクトロビーム・パワフルハーブ)も、とくこうが上がる
    const chargedBefore = !!(user.lock && user.lock.charge && user.lock.move === mid);
    if (CHARGE_BOOST[mid] && !chargedBefore && mid !== 'skullbash') T.push(...this.boost(side, user, CHARGE_BOOST[mid], false, who, B));
    if (user.lock && user.lock.charge) user.lock = null;
    if (fx.recharge && hit) user.recharge = true;
    if (fx.selfVol === 'lockedmove') {
      // あばれる系: 2〜3ターン同じ技。2回目のあとは、3回目に続くかを結果の画面で選んでもらう
      // 1回目が当たらなければ あばれない。2回目・3回目が当たらなければ そこで終わる(2回目は こんらんすることも しないこともある。r.fatigue: 結果の画面で選んだもの)
      if (!user.lock) { if (hit) user.lock = {move: mid, n: 1}; }
      else {
        user.lock.n += 1;
        if (user.lock.n >= 3 || !hit || !r.continueLock) this.endRampage(side, user, r.fatigue != null ? r.fatigue : hit || user.lock.n >= 3, B, who, T);
      }
    }
    if (mid === 'stockpile') user.stockpile = Math.min(3, (user.stockpile || 0) + 1);
    if (mid === 'spitup' || mid === 'swallow') { user.stockpile = 0; }
    if (!hit && !status) {
      // 技を受けて無効にする特性(もらいび・ちょすい・ひらいしん・そうしょく・ふゆうなど)。
      // 特性が分からないときは、その特性を持ちうる種族で、外れない技で、相手がまもる・隠れるをしていなかったときだけ(r.blocked: 相手が防いだ・外れた)
      // (特性が分かっているときは、命中に関係なく吸収される。Showdownでは命中の判定より先に吸収が決まる)
      if (!this.absorb(side, user, foeSide, foe, mid, mvType, r, B, foeWho, T) && fx.crash) T.push(`${who}は外れて自分がダメージを受けた`);
      return end();
    }
    // 変化技: 相手に効かないと分かっているとき・跳ね返されるとき・技のタイプを吸収する特性(もらいびに おにび、そうしょくに やどりぎ など)
    if (status && hit) {
      const why = this.statusFails(side, mid, user, foe, B);
      if (why === 'magicbounce') {
        T.push(`${foeWho}の マジックミラーで跳ね返された`);
        const q = this.afterMove(foeSide, mid, {hit: true, bounced: true}, B, {user: foe, foe: user, who: foeWho, foeWho: who, condName: ctx.condName}); T.push(...q.texts);
        return end();
      }
      if (why) { T.push(`${foeWho}には効かなかった(${why})`); hit = false; }
      else if (foe && foe.hp > 0 && FOE_TARGET.has(mv.target) && mvType !== 'Ground' && !(mid === 'curse' && !this.types(user).includes('Ghost')) && this.ab(foeSide, foe) && this.absorb(side, user, foeSide, foe, mid, mvType, r, B, foeWho, T)) hit = false;
    }
    if (!hit && status) { user.lastFailed = true; return end(); }
    return this.moveEffects(side, mid, r, B, ctx, {T, res, mv, fx, foeSide, user, foe, who, foeWho, status, mvType, subHit, hit, uab, brk, end});
  };
  // 技のタイプを受けて無効にする特性(もらいび・ちょすい・ひらいしん・そうしょく・ふゆうなど)。働いたら true
  P.absorb = function (side, user, foeSide, foe, mid, mvType, r, B, foeWho, T) {
    const mv = this.mv(mid);
      const knownAb = !!(foe && this.ab(foeSide, foe));
      const sure = (knownAb || mv.acc === true || mv.acc >= 100) && !r.blocked && foe && foe.hp > 0 && FOE_TARGET.has(mv.target) && !BREAK_AB.has(this.ab(side, user));
      if (mvType === 'Fire' && sure && !(foe.vol || []).includes('flashfire')) {
        const fab = this.ab(foeSide, foe), sab = (this.D.species[foe.species] || {}).ab || [];
        if (fab === 'flashfire' || (!fab && sab.includes('flashfire'))) {
          if (!fab && foeSide === 'op') foe.ability = 'flashfire';
          foe.vol = foe.vol || []; foe.vol.push('flashfire');
          T.push(`${foeWho}の もらいびが発動した(ほのお技が1.5倍)`); return true;
        }
      }
      if (mvType === 'Fire' && sure && this.ab(foeSide, foe) === 'flashfire') return true;
      const abz = sure && this.eff(mvType, this.types(foe)) > 0 ? this.absorbOf(foeSide, foe, mvType) : null;
      if (abz && !(abz.id === 'levitate' && this.item(foeSide, foe) === 'airballoon')) {
        if (abz.guess && foeSide === 'op') { foe.ability = abz.id; T.push(`${foeWho}の特性は ${abz.ja}`); }
        if (abz.b) T.push(...this.boost(foeSide, foe, abz.b, false, foeWho, B));
        return true;
      }
    return false;
  };
  // あばれるのが終わる: しばりが解けて、(conf なら)つかれはてて こんらんする
  P.endRampage = function (side, m, conf, B, who, T) {
    m.lock = null;
    if (conf && !this.volBlocked('confusion', side, m, null, B, 'infiltrator')) { this.startVol(side, m, 'confusion', B); T.push(`${who}は つかれはててこんらんした`); this.cureConfusion(side, m, who, B); }
  };
  // 技を選んで動こうとしたとき: こんらんは2〜5ターン(動こうとした回数)で解けるので、5回目には必ず解ける。done: 結果の画面で「解けた」を押した
  P.confTurn = function (m, done) {
    if (!m || !(m.vol || []).includes('confusion')) return false;
    m.confN = (m.confN || 0) + 1;
    if (!done && m.confN < 5) return false;
    m.vol = m.vol.filter(v => v !== 'confusion'); m.confN = 0; return true;
  };
  // 使っても失敗すると分かっている変化技か(もうみがわりがある・HPが足りない・ゆきでないオーロラベール・満タンのねむる など)。理由('' なら失敗しない)
  // turnsIn: そのターンに場に出て何ターン目か。相手のHPは%でしか分からないので、ぎりぎりのときは「成功した」とみなす
  P.willFail = function (side, mid, m, foe, B, turnsIn) {
    const mv = this.mv(mid); if (!mv || mv.cat !== 'Status' || !m) return '';
    if (m.hp >= 1 && (mv.target === 'self' || mv.target === 'allies') && (this.fx(mid).heal || SUN_HEAL.has(mid) || mid === 'shoreup')) return 'HPが満タン';
    if (mid === 'wish' && B && B[side] && B[side].wish) return 'もう ねがいごとをしている';
    const u = Object.assign({}, m, {lock: null, recharge: false, turns_in: turnsIn || 1, vol: (m.vol || []).filter(v => !['taunt', 'torment', 'disable', 'healblock', 'throatchop'].includes(v))});
    if (side === 'op' && m.hp < 1) u.hp = Math.min(0.999, m.hp + 0.006);
    const r = this.check(mid, side, u, foe, B); return r.ok ? '' : r.why;
  };
  // 技を出せなかったとき(ねむり・まひ・ひるみ など): 溜めている技・あばれる技は、そこで終わる
  P.cantAct = function (side, m, B, who, fatigue) {
    const T = []; if (!m || !m.lock) return T;
    if (m.lock.charge || m.status === 'slp') m.lock = null;
    else this.endRampage(side, m, fatigue != null ? fatigue : (m.lock.n || 1) >= 2, B, who, T);
    return T;
  };
  // 技のあと: しろいハーブ・シード(おたがい)
  P.afterUse = function (side, user, foeSide, foe, B, who, foeWho, T) {
    T.push(...this.seed(side, user, B, who), ...this.seed(foeSide, foe, B, foeWho), ...this.herb(side, user, who), ...this.herb(foeSide, foe, foeWho));
  };
  // 当たった技の効果(afterMove の続き)
  P.moveEffects = function (side, mid, r, B, ctx, X) {
    const {T, res, mv, fx, foeSide, user, foe, who, foeWho, status, mvType, subHit, hit, uab, brk, end} = X;
    // ノーマルジュエル: ノーマルタイプの攻撃技を当てると使う(なくなる)
    if (!status && hit && mvType === 'Normal' && this.item(side, user) === 'normalgem') this.useItem(side, user, `${who}の ノーマルジュエルを使った`);
    // 能力変化: 変化技の主な効果
    if (mv.boosts) {
      if (mv.target === 'self' || mv.target === 'allySide' || mv.target === 'allies' || mv.target === 'adjacentAllyOrSelf') {
        let b = mv.boosts;
        if (mid === 'growth' && (WEATHER[B.weather] === 'sunnyday' || uab === 'megasol')) b = {atk: 2, spa: 2};
        T.push(...this.boost(side, user, b, false, who, B));
      } else if (foe) T.push(...this.boost(foeSide, foe, mv.boosts, true, foeWho, B, side, user));
    }
    if (mv.selfBoost) T.push(...this.boost(side, user, mv.selfBoost, false, who, B));
    const ex = EXTRA[mid];
    if (ex && ex.self) T.push(...this.boost(side, user, ex.self, false, who, B));
    if (ex && ex.foe && foe) T.push(...this.boost(foeSide, foe, ex.foe, true, foeWho, B, side, user));
    if (ex && ex.koSelf && r.ko) T.push(...this.boost(side, user, ex.koSelf, false, who, B));
    if (mid === 'curse' && !this.types(user).includes('Ghost')) T.push(...this.boost(side, user, {spe: -1, atk: 1, def: 1}, false, who, B));
    if (mid === 'bellydrum') { const d = 6 - (user.boosts.atk || 0); T.push(...this.boost(side, user, {atk: d}, false, who, B)); }
    if (mid === 'perishsong') { for (const [sd, x] of [[side, user], [foeSide, foe]]) if (x && x.hp > 0 && !(x.vol || []).includes('perishsong') && (x === user || this.ab(sd, x) !== 'soundproof')) { x.vol = (x.vol || []).concat('perishsong'); x.perishN = 0; } T.push('ほろびのうた(3ターン後に たおれる)'); }
    if (mid === 'haze') { for (const x of [user, foe]) if (x) x.boosts = {}; T.push('おたがいの能力変化が元に戻った'); }
    if (mid === 'clearsmog' && foe) { foe.boosts = {}; T.push(`${foeWho}の能力変化が元に戻った`); }
    if (mid === 'topsyturvy' && foe) { for (const k of ALL_BOOST) if (foe.boosts[k]) foe.boosts[k] = -foe.boosts[k]; T.push(`${foeWho}の能力変化が逆になった`); }
    if (mid === 'psychup' && foe) { user.boosts = Object.assign({}, foe.boosts); T.push(`${who}は${foeWho}の能力変化をコピーした`); }
    if (mid === 'powerswap' && foe) { for (const k of ['atk', 'spa']) { const a = user.boosts[k] || 0; user.boosts[k] = foe.boosts[k] || 0; foe.boosts[k] = a; } T.push('こうげき・とくこうの変化を入れ替えた'); }
    if (mid === 'guardswap' && foe) { for (const k of ['def', 'spd']) { const a = user.boosts[k] || 0; user.boosts[k] = foe.boosts[k] || 0; foe.boosts[k] = a; } T.push('ぼうぎょ・とくぼうの変化を入れ替えた'); }
    // 必ず起きる追加効果(100%)と、起きた追加効果
    // ちからずく: 追加効果が起きない。りんぷん・おんみつマント: 相手への追加効果が起きない
    const shield = foe && ((this.ab(foeSide, foe) === 'shielddust' && !brk) || this.item(foeSide, foe) === 'covertcloak');
    this.secOf(mid).forEach((s, i) => {
      if (s.c < 100 && !(r.chances || []).includes(i)) return;
      if (uab === 'sheerforce') return;
      if (s.sb) T.push(...this.boost(side, user, s.sb, false, who, B));
      if (subHit || shield) return;
      if (s.b && foe && foe.hp > 0) T.push(...this.boost(foeSide, foe, s.b, true, foeWho, B, side, user));
      if (s.st) this.inflict(foeSide, foe, s.st, mid, B, foeWho, side, user, who);
      // うたかたのアリア: 当たった相手の やけどを治す
      if (s.v === 'sparklingaria') { if (foe && foe.hp > 0 && foe.status === 'brn') { foe.status = null; T.push(`${foeWho}の やけどが治った`); } return; }
      if (s.v && s.v !== 'flinch' && foe && foe.hp > 0 && !this.volBlocked(s.v, foeSide, foe, mid, B, uab)) {
        // メンタルハーブ: サイコノイズの かいふくふうじ も治す
        if (MENTAL.has(s.v) && this.item(foeSide, foe) === 'mentalherb') { this.useItem(foeSide, foe, `${foeWho}のメンタルハーブで治った`); return; }
        // サイコノイズのかいふくふうじは2ターン(使われたターンと次のターン)
        this.startVol(foeSide, foe, s.v, B); T.push(`${foeWho}は${VN[s.v] || s.v}状態になった`);
        if (s.v === 'partiallytrapped') this.startTrap(side, user, foe);
        this.cureConfusion(foeSide, foe, foeWho, B);
      }
    });
    // こおっている相手に ほのお技・ねっとう などを当てると、こおりが溶ける
    if (!status && hit && !subHit && foe && foe.hp > 0 && foe.status === 'frz' && (mvType === 'Fire' || THAW.has(mid))) { foe.status = null; T.push(`${foeWho}の こおりが溶けた`); }
    // スパイシースプレー(メガスコヴィラン): 攻撃を受けると、使った側が やけどになる
    if (!status && hit && !subHit && foe && this.ab(foeSide, foe) === 'spicyspray') this.setStatus(side, user, 'brn', null, B, who);
    if (mid === 'transform') T.push(...(this.transform(side, user, foe, B, who, foeWho, '') || ['へんしんは失敗した']));
    if (mid === 'wish' && B[side] && !B[side].wish) { const mx = this.h.maxHP ? this.h.maxHP(side, user) : 0; B[side].wish = {until: (B.resolving ? B.turn - 1 : B.turn) + 1, amt: fl(mx / 2)}; T.push(`ねがいごと: 次のターンの終わりに ${who}の場のポケモンが回復する`); }
    // いやしのすず: 自分の側の全員の状態異常が治る
    if (mid === 'healbell') { const all = (B[side] && B[side].mons) || []; for (const x of new Set([user].concat(all))) if (x && x.status && x.hp > 0 && (x === user || !['soundproof', 'goodasgold'].includes(this.ab(side, x)))) x.status = null; T.push(`${who}の側の状態異常が治った`); }
    // 変化技の状態異常・状態変化
    if (status && mv.status && foe) this.inflict(foeSide, foe, mv.status, mid, B, foeWho, side, user, who);
    if (mid === 'rest' && (r.hp0 != null ? r.hp0 : user.hp) >= 1 && r.hp0 != null) T.push(`${who}のHPが満タンで失敗`);
    else if (mid === 'rest') { user.status = 'slp'; user.slpN = 0; user.slpMin = 3; user.slpMax = 3; T.push(`${who}はねむってHPが回復した(2ターン ねむる)`);
      // カゴのみ・ラムのみ: すぐに目を覚ます
      const bi = this.item(side, user); if ((bi === 'chestoberry' || bi === 'lumberry') && !this.noEat(side, B)) { user.status = null; this.useItem(side, user, ''); T.push(`${who}は${bi === 'chestoberry' ? 'カゴのみ' : 'ラムのみ'}で目を覚ました`); } }
    if (TRAP_FOE.has(mid) && foe && foe.hp > 0 && !(foe.vol || []).includes('trapped') && hit && !subHit) { foe.vol.push('trapped'); T.push(`${foeWho}は逃げられなくなった`); }
    if (mid === 'jawlock' && hit && !subHit && foe && foe.hp > 0) { for (const x of [user, foe]) if (!(x.vol || []).includes('trapped')) x.vol.push('trapped'); T.push('おたがいに逃げられなくなった'); }
    if (mid === 'curse' && this.types(user).includes('Ghost') && foe && foe.hp > 0 && !(foe.vol || []).includes('curse')) { foe.vol.push('curse'); T.push(`${foeWho}は のろわれた`); }
    if (mv.vol && mv.vol !== 'stockpile' && mid !== 'curse' && !(subHit && !status)) {
      const self = mv.target === 'self';
      const tgt = self ? user : foe, tSide = self ? side : foeSide;
      // メンタルハーブ: ちょうはつ・アンコール・いちゃもん・かなしばり・かいふくふうじ・メロメロを1回だけ治す
      if (!self && tgt && tgt.hp > 0 && MENTAL.has(mv.vol) && this.item(tSide, tgt) === 'mentalherb') { this.useItem(tSide, tgt, `${foeWho}のメンタルハーブで治った`); T.push(`${foeWho}のメンタルハーブで${VN[mv.vol] || mv.vol}が治った`); }
      else if (tgt && tgt.hp > 0 && !this.volBlocked(mv.vol, tSide, tgt, mid, B, self ? null : uab)) {
        this.startVol(tSide, tgt, mv.vol, B);
        if (mv.vol === 'partiallytrapped') this.startTrap(side, user, tgt);
        if (mv.vol === 'confusion') this.cureConfusion(tSide, tgt, foeWho, B);
        if (VN[mv.vol]) T.push(`${self ? who : foeWho}は${VN[mv.vol]}状態になった`);
      }
    }
    // 場: 天気・フィールド・トリックルーム
    if (mv.weather) { const w = WEATHER[id(mv.weather)]; if (w && B.weather !== w) { const n = this.weatherTurns(side, user, w); B.weather = w; B.weatherUntil = this.untilOf(B, n); this.longMark(B, 'weather', side, user, ROCK[w]); T.push(`天気が変わった(${n}ターン)`); } }
    if (mv.terrain) { if (B.terrain !== mv.terrain) { const n = this.item(side, user) === 'terrainextender' ? 8 : 5; B.terrain = mv.terrain; B.terrainUntil = this.untilOf(B, n); this.longMark(B, 'terrain', side, user, 'terrainextender'); T.push(`フィールドが変わった(${n}ターン)`); } }
    if (mv.pseudo === 'trickroom') { B.trickroom = !B.trickroom; B.trUntil = B.trickroom ? this.untilOf(B, 5) : null; T.push(B.trickroom ? 'トリックルームになった(5ターン)' : 'トリックルームが終わった'); }
    if (mv.pseudo === 'gravity' && !B.gravity) { B.gravity = true; B.gravityUntil = this.untilOf(B, 5); for (const x of [user, foe]) if (x) x.vol = (x.vol || []).filter(v => v !== 'magnetrise'); T.push('じゅうりょくになった(5ターン)'); }
    // 壁・設置技・おいかぜ
    const sc = fx.side;
    if (sc) {
      const sd = sc.t === 'foe' ? B[foeSide] : B[side], c = sc.c;
      const max = c === 'spikes' ? 3 : c === 'toxicspikes' ? 2 : 1, had = (sd.conds[c] || 0) >= max;
      if ((sd.conds[c] || 0) < max) { sd.conds[c] = (sd.conds[c] || 0) + 1; T.push(`${sc.t === 'foe' ? foeWho + 'の側' : who + 'の側'}に${ctx.condName(c)}`); }
      // もうあるときは失敗する(残りのターンは延びない)
      if (['reflect', 'lightscreen', 'auroraveil'].includes(c) && !had) this.longMark(B, side + ':' + c, side, user, 'lightclay');
      if (['reflect', 'lightscreen', 'auroraveil'].includes(c) && !had) sd.condUntil = Object.assign(sd.condUntil || {}, {[c]: this.untilOf(B, this.item(side, user) === 'lightclay' ? 8 : 5)});
      if (c === 'tailwind' && !had) sd.condUntil = Object.assign(sd.condUntil || {}, {tailwind: this.untilOf(B, 4)});
      if (c === 'safeguard' && !had) sd.condUntil = Object.assign(sd.condUntil || {}, {safeguard: this.untilOf(B, 5)});
      if (c === 'quickguard' || c === 'wideguard') delete sd.conds[c]; // そのターンだけ
    }
    if (mid === 'ceaselessedge' && foe) { const c = B[foeSide].conds; if ((c.spikes || 0) < 3) { c.spikes = (c.spikes || 0) + 1; T.push(`${foeWho}の側にまきびし`); } }
    if (mid === 'stoneaxe' && foe) { const c = B[foeSide].conds; if (!c.stealthrock) { c.stealthrock = 1; T.push(`${foeWho}の側にステルスロック`); } }
    const HAZ = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'];
    if (mid === 'rapidspin' || mid === 'mortalspin') { HAZ.forEach(k => delete B[side].conds[k]); user.vol = (user.vol || []).filter(v => v !== 'leechseed' && v !== 'partiallytrapped'); T.push(`${who}の側の設置技がなくなった`); }
    if (mid === 'defog') { HAZ.forEach(k => { delete B[side].conds[k]; delete B[foeSide].conds[k]; }); ['reflect', 'lightscreen', 'auroraveil', 'safeguard', 'mist'].forEach(k => delete B[foeSide].conds[k]); if (B.terrain) { B.terrain = null; B.terrainUntil = null; } if (foe && (!(foe.vol || []).includes('substitute') || uab === 'infiltrator')) T.push(...this.boost(foeSide, foe, {evasion: -1}, true, foeWho, B, side, user)); T.push('設置技・相手の壁・フィールドがなくなった'); }
    if (mid === 'tidyup') { HAZ.forEach(k => { delete B[side].conds[k]; delete B[foeSide].conds[k]; }); for (const x of [user, foe]) if (x) x.vol = (x.vol || []).filter(v => v !== 'substitute'); T.push('設置技とみがわりがなくなった'); }
    if (mid === 'courtchange') { const a = B[side].conds, b = B[foeSide].conds; B[side].conds = b; B[foeSide].conds = a; const ua = B[side].condUntil || {}; B[side].condUntil = B[foeSide].condUntil || {}; B[foeSide].condUntil = ua; T.push('場の効果を入れ替えた'); }
    if (SCREEN_BREAK.has(mid)) { const c = B[foeSide].conds; if (c.reflect || c.lightscreen || c.auroraveil) { delete c.reflect; delete c.lightscreen; delete c.auroraveil; T.push(`${foeWho}の壁を壊した`); } }
    if ((mid === 'icespinner' || mid === 'steelroller') && B.terrain) { B.terrain = null; B.terrainUntil = null; T.push('フィールドがなくなった'); }
    // 持ち物
    if (ITEM_REMOVE.has(mid) && foe && foe.hp > 0 && !subHit) {
      // メガストーン(自分がメガシンカできるもの)・ねんちゃくの持ち物は落とせない。相手の持ち物が分からなくても「もう持っていない」になる
      // (メガシンカしそうな相手は、メガストーンのことが多いので「なくなった」にしない)
      // r.knock: 結果の画面で選んだもの(true: なくなった / false: なくなっていない)
      const it0 = this.item(foeSide, foe), keep = r.knock === true ? false : r.knock === false ? true : this.stoneFixed(foe, it0) || (!it0 && this.h.likelyStone && this.h.likelyStone(foeSide, foe)) || (this.ab(foeSide, foe) === 'stickyhold' && !(brk && mid !== 'knockoff'));
      if (!keep && !foe.itemGone && (foeSide === 'op' || this.item(foeSide, foe))) {
        if (this.h.setItem) this.h.setItem(foeSide, foe, null); else foe.itemGone = true;
        T.push(`${foeWho}の持ち物を はたきおとした`);
      }
    }
    if ((mid === 'trick' || mid === 'switcheroo') && this.h.swapItems && foe) {
      const a0 = this.item(side, user), b0 = this.item(foeSide, foe);
      if (this.stoneFixed(user, a0) || this.stoneFixed(user, b0) || this.stoneFixed(foe, a0) || this.stoneFixed(foe, b0) || (this.ab(foeSide, foe) === 'stickyhold' && !brk)) T.push('持ち物は入れ替わらなかった');
      else { this.h.swapItems(side); user.choiceFree = true; foe.choiceFree = true; T.push('持ち物を入れ替えた'); }
    }
    // タイプが変わる技
    const tj = t => (this.D.typeJa || {})[t] || t;
    if (TYPE_LOSE_SELF[mid]) { const lose = TYPE_LOSE_SELF[mid]; if (this.types(user).includes(lose)) { user.typesNow = this.types(user).map(x => x === lose ? '???' : x); T.push(`${who}の${tj(lose)}タイプがなくなった`); } }
    if (TYPE_SET_FOE[mid] && foe && foe.hp > 0) { foe.typesNow = [TYPE_SET_FOE[mid]]; T.push(`${foeWho}は${tj(TYPE_SET_FOE[mid])}タイプになった`); }
    if (TYPE_ADD_FOE[mid] && foe && foe.hp > 0 && !this.types(foe).includes(TYPE_ADD_FOE[mid])) { foe.typesNow = this.types(foe).filter(x => x !== '???').slice(0, 2).concat(TYPE_ADD_FOE[mid]); T.push(`${foeWho}に${tj(TYPE_ADD_FOE[mid])}タイプが追加された(ダメージ計算は先の2タイプで計算)`); }
    if (mid === 'reflecttype' && foe) { user.typesNow = this.types(foe).slice(); T.push(`${who}は${foeWho}と同じタイプになった`); }
    // (HPが満タンのときは失敗するので、タイプも変わらない。hp0: 技を使う前のHP)
    if (mid === 'roost' && this.types(user).includes('Flying') && (r.hp0 != null ? r.hp0 : user.hp) < 1) {
      // はねやすめ: そのターンの終わりまで ひこうタイプがなくなる(ひこうだけなら ノーマル)
      user.roostPrev = user.typesNow || null; const t = this.types(user).filter(x => x !== 'Flying'); user.typesNow = t.length ? t : ['Normal']; user.roosted = true;
    }
    // 特性が変わる技
    const abOf = (sd, m) => this.ab(sd, m) || (this.h.guessAbility ? this.h.guessAbility(sd, m) : null);
    const an = a => a === '_none' ? '(なし)' : (this.D.abilityJa || {})[a] || a || '?';
    if (mid === 'skillswap' && foe) { const a = abOf(side, user), b = abOf(foeSide, foe); user.abilityNow = b; foe.abilityNow = a; T.push(`特性を入れ替えた(${who}: ${an(b)}・${foeWho}: ${an(a)})`); }
    if (mid === 'roleplay' && foe) { user.abilityNow = abOf(foeSide, foe); T.push(`${who}の特性が${an(user.abilityNow)}になった`); }
    if (mid === 'entrainment' && foe) { foe.abilityNow = abOf(side, user); T.push(`${foeWho}の特性が${an(foe.abilityNow)}になった`); }
    if (ABIL_SET_FOE[mid] && foe && foe.hp > 0) {
      foe.abilityNow = ABIL_SET_FOE[mid]; T.push(mid === 'gastroacid' ? `${foeWho}の特性が消された` : `${foeWho}の特性が${an(foe.abilityNow)}になった`);
      if (mid === 'worryseed' && foe.status === 'slp') { foe.status = null; T.push(`${foeWho}は目を覚ました`); }
    }
    // 交代
    if (fx.pivot && user.hp > 0) res.pivot = fx.pivot;
    if (fx.force && foe && foe.hp > 0) res.force = true;
    return end();
  };
  // 追加効果(データにないものも足す): ダイアクロー(どく・まひ・ねむりのどれか)、トライアタック(まひ・やけど・こおり)、じごくづき
  P.secOf = function (mid) { return SEC_EXTRA[mid] || this.fx(mid).sec || []; };
  // 状態異常にする(相手の技・追加効果で)。シンクロ: やけど・まひ・どく・もうどくは、した側にもうつる
  P.inflict = function (side, m, st, mid, B, who, srcSide, src, srcWho) {
    if (!m || m.hp <= 0) return false;
    const sync = this.ab(side, m) === 'synchronize', ok = this.setStatus(side, m, st, mid, B, who, src ? this.ab(srcSide, src) : null);
    if (ok && sync && src && src.hp > 0 && st !== 'slp' && st !== 'frz') this.setStatus(srcSide, src, st, null, B, srcWho, 'synchronize');
    return ok;
  };
  // こんらんを治すきのみ(キーのみ・ラムのみ)
  P.cureConfusion = function (side, m, who, B) {
    const it = this.item(side, m); if (!(m.vol || []).includes('confusion') || !(it === 'persimberry' || it === 'lumberry') || this.noEat(side, B)) return;
    m.vol = m.vol.filter(v => v !== 'confusion'); this.useItem(side, m, `${who}の${it === 'lumberry' ? 'ラムのみ' : 'キーのみ'}で こんらんが治った`);
  };
  // 守る技に接触技を当てたとき(使った側に起きること): キングシールド こうげき-1、トーチカ どく、かえんのまもり やけど、スレッドトラップ すばやさ-1、ブロッキング ぼうぎょ-2、
  // ニードルガード 最大HPの1/8(これは返り値の ev)。返り値 {ev, texts}
  P.onBlocked = function (side, user, mid, prot, B, who, foeSide, foe, mx) {
    const mv = this.mv(mid), ev = [], texts = []; if (!mv || mv.cat === 'Status' || !(mv.flags || []).includes('protect') || !this.contact(side, user, mid)) return {ev, texts};
    const uab = this.ab(side, user); if (uab === 'unseenfist' || uab === 'piercingdrill') return {ev, texts};
    if (prot === 'kingsshield') texts.push(...this.boost(side, user, {atk: -1}, true, who, B, foeSide, foe));
    if (prot === 'silktrap') texts.push(...this.boost(side, user, {spe: -1}, true, who, B, foeSide, foe));
    if (prot === 'obstruct') texts.push(...this.boost(side, user, {def: -2}, true, who, B, foeSide, foe));
    if (prot === 'banefulbunker') this.setStatus(side, user, 'psn', null, B, who);
    if (prot === 'burningbulwark') this.setStatus(side, user, 'brn', null, B, who);
    if (prot === 'spikyshield' && uab !== 'magicguard') ev.push({k: 'spikyshield', d: -Math.max(1, fl(mx / 8))});
    return {ev, texts};
  };
  // 接触したことになるか(えんかく・ぼうごパット・パンチグローブのパンチ技は、接触しない)
  P.contact = function (side, user, mid) {
    const fx = this.fx(mid), it = this.item(side, user);
    return !!fx.contact && this.ab(side, user) !== 'longreach' && it !== 'protectivepads' && !(it === 'punchingglove' && fx.punch);
  };
  // 追加効果のうち、運で起きるもの(ターンの結果の画面で、起きたものを押してもらう)
  P.chances = function (mid, who, foeWho) {
    const out = [];
    this.secOf(mid).forEach((s, i) => {
      if (s.c >= 100) return;
      let t = '';
      if (s.b) t = Object.entries(s.b).map(([k, v]) => `${foeWho}の${BN[k]}${v > 0 ? '+' : ''}${v}`).join('・');
      else if (s.sb) t = Object.entries(s.sb).map(([k, v]) => `${who}の${BN[k]}${v > 0 ? '+' : ''}${v}`).join('・');
      else if (s.st) t = `${foeWho}が${ST[s.st]}`;
      else if (s.v && s.v !== 'flinch') t = `${foeWho}が${VN[s.v] || s.v}`;
      else if (s.v === 'flinch') return;
      if (t) out.push({i, label: `${t}(${s.c}%)`});
    });
    return out;
  };

  // ---- 攻撃を受けたとき(特性・持ち物) ----
  // info: {mid, before(HP割合), after(HP割合), attackerSide, attacker, mx(自分のポケモンなら最大HP)}
  P.onHit = function (side, m, info, B, who, foeWho) {
    // info.noBerry: オボンのみなど回復するきのみは、HPの流れ(runHP)で決めるので、ここでは扱わない
    const out = [], mv = this.mv(info.mid); if (!mv || mv.cat === 'Status') return out;
    const ab = this.ab(side, m), it = this.item(side, m);
    const mt = (info.attacker && this.moveType(info.attackerSide, info.attacker, info.mid, B)) || mv.type;
    const se = this.effMove(info.attackerSide, info.attacker, info.mid, mt, m) >= 2, nHit = Math.max(1, info.hits || 1), fs = info.attackerSide, at = info.attacker;
    // 倒れても働く特性: どくげしょう(物理技 → 攻撃した側にどくびし)・こぼれダネ・すなはき・さまようたましい・ミイラ
    if (ab === 'toxicdebris' && mv.cat === 'Physical' && fs && B && B[fs] && B[fs].conds) { const c = B[fs].conds, n0 = c.toxicspikes || 0; c.toxicspikes = Math.min(2, n0 + nHit); if (c.toxicspikes > n0) out.push(`${who}の どくげしょうで ${foeWho}の側に どくびし`); }
    if (ab === 'seedsower' && B && B.terrain !== 'grassyterrain') { B.terrain = 'grassyterrain'; B.terrainUntil = this.untilOf(B, it === 'terrainextender' ? 8 : 5); out.push(`${who}の こぼれダネで グラスフィールド`); }
    if (ab === 'sandspit' && B && B.weather !== 'sandstorm') { B.weather = 'sandstorm'; B.weatherUntil = this.untilOf(B, it === 'smoothrock' ? 8 : 5); out.push(`${who}の すなはきで すなあらし`); }
    if (at && at.hp > 0 && this.contact(fs, at, info.mid)) {
      const aab = this.ab(fs, at);
      if (ab === 'mummy' && aab && aab !== 'mummy' && !NO_LOSE_AB.has(aab)) { at.abilityNow = 'mummy'; out.push(`${foeWho}の特性が ミイラになった`); }
      if (ab === 'wanderingspirit' && aab && !NO_LOSE_AB.has(aab)) { at.abilityNow = ab; m.abilityNow = aab; out.push('さまようたましいで 特性が入れ替わった'); }
    }
    if (it === 'airballoon') this.useItem(side, m, `${who}のふうせんが割れた`);
    if (it === 'focussash' && info.before >= 1 && info.after > 0 && (info.mx ? Math.round(info.after * info.mx) <= 1 : info.after < 0.0145)) this.useItem(side, m, `${who}のきあいのタスキで耐えた`);
    if (RESIST_BERRY[it] === mt && (se || mt === 'Normal') && !(at && UNNERVE.has(this.ab(fs, at)))) this.useItem(side, m, `${who}の${it}で弱点のダメージが減った`);
    // ぬめぬめ・カーリーヘアー(接触技)・わたげ: 倒れたときも働く
    const con = !!at && this.contact(fs, at, info.mid);
    for (let h = 0; h < nHit; h++) if (at && at.hp > 0 && ((con && (ab === 'gooey' || ab === 'tanglinghair')) || ab === 'cottondown')) out.push(...this.boost(fs, at, {spe: -1}, true, foeWho, B, side, m));
    if (m.hp <= 0) return out;
    if (it === 'weaknesspolicy' && se) { out.push(...this.boost(side, m, {atk: 2, spa: 2}, false, who, B)); this.useItem(side, m, `${who}のじゃくてんほけん`); }
    if (!info.noBerry && it === 'sitrusberry' && !this.noEat(side, B) && info.after <= 0.5 && info.before > 0.5) this.useItem(side, m, `${who}のオボンのみ`);
    // 攻撃を受けるたびに働く特性(連続技は1回ごと): じきゅうりょく・くだけるよろい・せいぎのこころ・びびり・じょうききかん・みずがため・ぬめぬめ・カーリーヘアー
    const hits = Math.max(1, info.hits || 1);
    for (let h = 0; h < hits; h++) {
      if (ab === 'stamina') out.push(...this.boost(side, m, {def: 1}, false, who, B));
      if (ab === 'weakarmor' && mv.cat === 'Physical') out.push(...this.boost(side, m, {def: -1, spe: 2}, false, who, B));
      if (ab === 'justified' && mt === 'Dark') out.push(...this.boost(side, m, {atk: 1}, false, who, B));
      if (ab === 'rattled' && ['Dark', 'Bug', 'Ghost'].includes(mt)) out.push(...this.boost(side, m, {spe: 1}, false, who, B));
      if (ab === 'steamengine' && ['Fire', 'Water'].includes(mt)) out.push(...this.boost(side, m, {spe: 6}, false, who, B));
      if (ab === 'watercompaction' && mt === 'Water') out.push(...this.boost(side, m, {def: 2}, false, who, B));
      // ねつこうかん(セグレイブ): ほのお技を受けると こうげき+1
      if (ab === 'thermalexchange' && mt === 'Fire') out.push(...this.boost(side, m, {atk: 1}, false, who, B));
    }
    if ((ab === 'berserk' || ab === 'angershell') && info.before > 0.5 && info.after <= 0.5) out.push(...this.boost(side, m, ab === 'berserk' ? {spa: 1} : {atk: 1, spa: 1, spe: 1, def: -1, spd: -1}, false, who, B));
    return out;
  };
  // 相手を倒したとき
  P.onKO = function (side, m, B, who) {
    const ab = this.ab(side, m);
    if (KO_BOOST[ab]) return this.boost(side, m, KO_BOOST[ab], false, who, B);
    // うなぎのぼり(メガシビルドン): いちばん高い能力(実数値)が+1。実数値が分からないときは種族値で
    if (ab === 'beastboost' || ab === 'eelevate') {
      const s = this.D.species[m.species]; if (!s) return [];
      const st = this.h.statsOf ? this.h.statsOf(side, m) : null;
      if (st) { const k = ['atk', 'def', 'spa', 'spd', 'spe'].reduce((a, x) => st[x] > st[a] ? x : a, 'atk'); return this.boost(side, m, {[k]: 1}, false, who, B); }
      const k = ['atk', 'def', 'spa', 'spd', 'spe'].reduce((a, x) => s.bs[x] > s.bs[a] ? x : a, 'atk');
      return this.boost(side, m, {[k]: 1}, false, who, B);
    }
    return [];
  };
  // ---- 技を出す直前: へんげんじざい・リベロ(場に出るたびに1回、技のタイプになる) ----
  P.preMove = function (side, m, mid, B, who) {
    const mv = this.mv(mid); if (!mv || !m || m.hp <= 0) return [];
    const ab = this.ab(side, m);
    // バトルスイッチ(ギルガルド): 攻撃技を出すとブレードフォルム(ぼうぎょ・とくぼうが低い)になり、キングシールドを出すか引っ込むまで そのまま
    if (ab === 'stancechange' && !m.transformInto) {
      const to = mid === 'kingsshield' ? 'aegislash' : mv.cat !== 'Status' ? 'aegislashblade' : null;
      if (to && m.species !== to && this.D.species[to]) { m.species = to; return [`${who}は ${to === 'aegislash' ? 'シールドフォルム' : 'ブレードフォルム'}になった`]; }
    }
    const mt = this.moveType(side, m, mid, B) || mv.type;
    if ((ab === 'protean' || ab === 'libero') && !m.proteanUsed && mt && mt !== '???' && this.types(m).join() !== mt) {
      m.typesNow = [mt]; m.proteanUsed = true;
      return [`${who}は${ab === 'protean' ? 'へんげんじざい' : 'リベロ'}で${(this.D.typeJa || {})[mt] || mt}タイプになった`];
    }
    return [];
  };
  // ねむり・こおりの残り(表示用)。n: ねむってから行動しようとした回数
  P.sleepInfo = function (m) {
    if (!m || m.status !== 'slp') return null;
    const n = m.slpN || 0, min = m.slpMin || 2, max = m.slpMax || 3;
    // 次の行動が何回目か(n+1)。その回で起きる確率
    const k = n + 1, p = k >= max ? 1 : k >= min ? 1 / 3 : 0;
    return {n, next: k, pWake: p};
  };

  // ---- HPの流れ ----
  // 出来事 e: {k: 名前, d: HPの増減} / {k, set: その値にする} / {k, unknown: true}(量が分からない)
  // berry: {k, d}(HPが半分以下になったら1回だけ回復するきのみ)
  P.runHP = function (start, evs, mx, berry) {
    let h = Math.max(0, Math.min(mx, start)), ate = false;
    const steps = [];
    const eat = () => { if (berry && !ate && h > 0 && h <= mx / 2) { const b = h; h = Math.min(mx, h + berry.d); ate = true; steps.push({k: berry.k, b, a: h}); } };
    eat();
    for (const e of evs) {
      if (h <= 0) break;
      const b = h;
      if (e.unknown || (e.maybe && e.use === false)) continue;
      if (e.set != null) h = e.set; else h += e.d;
      h = Math.max(0, Math.min(mx, h));
      if (h !== b) steps.push({k: e.k, b, a: h});
      eat();
    }
    return {hp: h, steps, ate};
  };
  // ターンの終わりのHP(入れた値)から、その前の時点のHPを逆算する。合う値の範囲 {lo, hi, gap, ate}
  // need: きのみを食べたか(true: 食べた / undefined: 食べていないとして合えばそちら、合わなければ食べた)
  P.solveHP = function (end, evs, mx, berry, step, need) {
    step = step || 1;
    const rows = [];
    // 相手のHPは%で入るので、はんぱな数になる。はんぱな分をそろえて調べる(1ずつ調べると、最大0.3%くらいずれて、型の推定で正しい型を外すことがあった)
    const fr = end > 0 ? end - Math.floor(end + 1e-9) : 0, at = fr > 1e-6 ? [0, mx] : [];
    for (let a = fr > 1e-6 ? fr : 0; a <= mx + 1e-9; a += step) at.push(a);
    for (const a of at.sort((x, y) => x - y)) { const r = this.runHP(a, evs, mx, berry); rows.push([a, Math.abs(r.hp - end), r.ate]); }
    const pick = f => {
      const rs = rows.filter(f); if (!rs.length) return null;
      let best = Infinity; for (const x of rs) if (x[1] < best) best = x[1];
      const ok = rs.filter(x => x[1] <= best + (fr > 1e-6 ? 0.45 : 1e-6)); // (回復が満タンであふれたときなど、どの値でもほぼ同じになるところは、幅として残す)
      return {lo: ok[0][0], hi: ok[ok.length - 1][0], gap: best, ate: ok.some(x => x[2])};
    };
    const fit = Math.max(1, mx * 0.006);
    let r = null;
    if (berry && need === true) r = pick(x => x[2]);
    if (!r && berry && need !== true) { r = pick(x => !x[2]); if (r && r.gap > fit) r = null; }
    if (!r) r = pick(() => true);
    r.unknown = evs.some(e => e.unknown || e.soft);
    return r;
  };
  P.berryOf = function (side, m, mx) {
    const it = this.item(side, m);
    if (!HEAL_BERRY[it]) return null;
    const ab = this.ab(side, m);
    return {k: it, d: HEAL_BERRY[it](mx) * (ab === 'ripen' ? 2 : 1)};
  };
  // 与えたダメージ(実数)で量が決まる、自分のHPの変化: 吸収(おおきなねっこは1.3倍)・ヘドロえき・反動・かいがらのすず。
  // [{k, of: 与えたダメージ => 量(回復は+、ダメージは−)}]。o.item で持ち物を仮に決められる(相手の持ち物が分からないとき)
  P.dealtFx = function (side, m, mid, o) {
    o = o || {};
    const fx = this.fx(mid), mv = this.mv(mid), out = [];
    if (!mv || mv.cat === 'Status') return out;
    const ab = this.ab(side, m), it = o.item !== undefined ? o.item : this.item(side, m), mg = ab === 'magicguard';
    if (fx.drain) {
      const amt = d => { let a = Math.max(1, Math.round(d * fx.drain)); if (it === 'bigroot') a = pokeRound(a * 5324 / 4096); return a; };
      if (o.foe && this.ab(o.foeSide, o.foe) === 'liquidooze') { if (!mg) out.push({k: 'liquidooze', of: d => -amt(d)}); } else out.push({k: 'drain', of: amt});
    }
    if (fx.recoil && ab !== 'rockhead' && !mg) out.push({k: 'recoil', of: d => -Math.max(1, Math.round(d * fx.recoil))});
    if (it === 'shellbell') out.push({k: 'shellbell', of: d => Math.max(1, fl(d / 8))});
    return out;
  };
  // 技を出したあとの、自分のHPの変化。o: {hit, dealt(与えたダメージ, 相手のHP), mx(自分の最大HP), foe, foeSide, B}
  // かいふくふうじのあいだは回復しない(吸収技・回復技はそもそも出せない。かいがらのすずなど)
  P.selfHP = function (side, m, mid, o) {
    const ev = this.selfHP0(side, m, mid, o);
    return (m && (m.vol || []).includes('healblock')) ? ev.filter(e => !(e.d > 0) || e.set != null) : ev;
  };
  P.selfHP0 = function (side, m, mid, o) {
    const mv = this.mv(mid), fx = this.fx(mid), ev = [];
    if (!mv || !m) return ev;
    const ab = this.ab(side, m), it = this.item(side, m), mg = ab === 'magicguard', mx = o.mx, B = o.B || {};
    const dmgMove = mv.cat !== 'Status';
    if (HP_UNKNOWN.has(mid)) ev.push({k: mid, unknown: true});
    if (dmgMove && o.hit) {
      const dealt = Math.max(0, o.dealt || 0), hits = Math.max(1, o.hits || 1);
      // 順番はShowdownと同じ: 吸収(ヘドロえき) → 接触の ゴツゴツメット・さめはだ・てつのトゲ(連続技は1回ごと) → 反動 → いのちのたま → かいがらのすず
      // (満タンに近いときは、先に回復してから減るので、順番で残りHPが変わる)
      const dfx = dealt > 0 ? this.dealtFx(side, m, mid, o) : [], order = {drain: 0, liquidooze: 0, recoil: 2, shellbell: 4};
      const contact = [];
      const koed = !!o.ko && dealt > 0 && o.foe && !o.sub && !mg;
      // とびだすなかみ(メガウツボット): 倒したとき、そのとき与えたダメージ(残っていたHP)と同じだけ受ける
      if (koed && this.ab(o.foeSide, o.foe) === 'innardsout') contact.push({k: 'innardsout', d: -Math.max(1, Math.round(dealt))});
      // ゆうばく: 接触技で倒したとき 1/4
      if (koed && this.ab(o.foeSide, o.foe) === 'aftermath' && this.contact(side, m, mid)) contact.push({k: 'aftermath', d: -Math.max(1, fl(mx / 4))});
      if (o.foe && !o.sub && !mg && this.contact(side, m, mid)) {
        const fab = this.ab(o.foeSide, o.foe), fit = this.item(o.foeSide, o.foe);
        for (let h = 0; h < hits; h++) {
          if (fab === 'roughskin' || fab === 'ironbarbs') contact.push({k: fab, d: -Math.max(1, fl(mx / 8))});
          if (fit === 'rockyhelmet') contact.push({k: 'rockyhelmet', d: -Math.max(1, fl(mx / 6))});
        }
      }
      const early = dfx.filter(f => order[f.k] === 0), late = dfx.filter(f => order[f.k] === 2), last = dfx.filter(f => order[f.k] === 4);
      // 与えたダメージで量が決まるもの(吸収・ヘドロえき・反動・かいがらのすず)。
      // 与えたダメージ(相手の最大HPが分からないとき)や、自分の最大HP(相手の側のとき)がはっきりしないなら、量の幅 w(半分の幅)を付ける
      const pushD = f => {
        const e = {k: f.k, d: f.of(dealt), dfx: true};
        if (o.dealtLo != null || o.mxLo != null) {
          const dl = o.dealtLo != null ? Math.max(1, Math.floor(o.dealtLo)) : dealt, dh = o.dealtHi != null ? Math.max(dl, Math.ceil(o.dealtHi)) : dealt;
          const sc = [mx / (o.mxHi || mx), mx / (o.mxLo || mx)], v = [];
          for (const a of [f.of(dl), f.of(dh)]) for (const k of sc) v.push(a * k);
          const lo = Math.min(...v), hi = Math.max(...v);
          if (hi - lo > 0.01) { e.d = (lo + hi) / 2; e.w = (hi - lo) / 2; }
        }
        ev.push(e);
      };
      early.forEach(pushD); contact.forEach(e => ev.push(e)); late.forEach(pushD);
      if (it === 'lifeorb' && !mg && !(ab === 'sheerforce' && (fx.sec || []).length)) ev.push({k: 'lifeorb', d: -Math.max(1, fl(mx / 10))});
      last.forEach(pushD);
    }
    if (fx.mindblown && !mg) ev.push({k: 'mindblown', d: -Math.ceil(mx / 2)});
    if (fx.crash && dmgMove && !o.hit && !mg) ev.push({k: 'crash', d: -fl(mx / 2)});
    // だいばくはつ・じばく など: 守られても・外れても倒れる(いのちがけ・おきみやげ は当たったときだけ)
    if ((fx.boom === 'always' && !(o.foe && this.ab(o.foeSide, o.foe) === 'damp')) || (o.hit && (fx.boom || SELF_KO.has(mid)))) ev.push({k: 'faint', set: 0});
    if (!dmgMove && o.hit) {
      if (HP_COST[mid]) ev.push({k: mid, d: -fl(mx * HP_COST[mid])});
      if (mid === 'shedtail') ev.push({k: mid, d: -Math.ceil(mx / 2)});
      if (mid === 'curse' && this.types(m).includes('Ghost')) ev.push({k: mid, d: -fl(mx / 2)});
      if (mid === 'rest') ev.push({k: mid, set: mx});
      if (mid === 'swallow') { const n = m.stockpile || 1; ev.push({k: mid, d: n >= 3 ? mx : Math.round(mx * (n === 2 ? 1 / 2 : 1 / 4))}); }
      if ((fx.heal || SUN_HEAL.has(mid) || mid === 'shoreup') && mid !== 'rest' && mid !== 'swallow') {
        let f = fx.heal || 1 / 2; const w = WEATHER[B.weather] || B.weather;
        if (SUN_HEAL.has(mid)) f = w === 'sunnyday' || ab === 'megasol' ? 2 / 3 : w ? 1 / 4 : 1 / 2;
        if (mid === 'shoreup' && w === 'sandstorm') f = 2 / 3;
        ev.push({k: mid, d: Math.round(mx * f)});
      }
    }
    return ev;
  };
  // ターンの終わりのHPの変化(天気・グラスフィールド・たべのこし・やどりぎ・どく・やけど・のろい・しめつけ・しおづけ)
  // foe/foeMx: やどりぎで回復する側から見た相手
  // かいふくふうじのあいだは、たべのこし・グラスフィールド・やどりぎなどでも回復しない
  P.eotHP = function (side, m, B, mx, foeSide, foe, foeMx) {
    const ev = this.eotHP0(side, m, B, mx, foeSide, foe, foeMx);
    return (m && (m.vol || []).includes('healblock')) ? ev.filter(e => !(e.d > 0)) : ev;
  };
  // ターンの終わりの順番で、もう片方が先に倒れたときに なくなるもの: バインドのダメージ(かけた側が どく・やけど・やどりぎなどで先に倒れる)、やどりぎ(植えた側が天気などで先に倒れる)
  // a・b: {hp, mx, L, berry}(hp: 終わりの効果が始まる前のHP、L: eotHP の結果)。それぞれの L を直す
  P.eotPair = function (a, b) {
    const after = new Set(['partiallytrapped', 'perishsong', 'saltcure']), seed = new Set(['leechseed', 'leechseedgain', 'liquidooze', 'poisonheal', 'psn', 'tox', 'brn', 'curse']);
    const dead = (x, stop) => { const i = x.L.findIndex(e => stop.has(e.k)); return this.runHP(x.hp, i < 0 ? x.L : x.L.slice(0, i), x.mx, x.berry || null).hp <= 0; };
    const A = [a, b], out = A.map((x, i) => { const f = A[1 - i]; if (!x || !f) return x && x.L;
      return x.L.filter(e => !(e.k === 'partiallytrapped' && dead(f, after)) && !((e.k === 'leechseed' || e.k === 'leechseedgain') && dead(f, new Set([...seed, ...after])))); });
    if (a) a.L = out[0]; if (b) b.L = out[1];
  };
  P.eotHP0 = function (side, m, B, mx, foeSide, foe, foeMx) {
    const ev = []; if (!m || m.hp <= 0) return ev;
    const ab = this.ab(side, m), it = this.item(side, m), mg = ab === 'magicguard', t = this.types(m), vol = m.vol || [], w = WEATHER[B.weather] || B.weather;
    if (w === 'sandstorm' && !mg && !t.some(x => x === 'Rock' || x === 'Ground' || x === 'Steel') && !['overcoat', 'sandveil', 'sandrush', 'sandforce'].includes(ab)) ev.push({k: 'sandstorm', d: -Math.max(1, fl(mx / 16))});
    // ねがいごと: 使った次のターンの終わりに、使ったポケモンの最大HPの半分を回復する(交代していれば、場にいるポケモンが)
    const W = B[side] && B[side].wish, R = B.resolving ? B.turn - 1 : B.turn; if (W && W.until === R && W.amt) ev.push({k: 'wish', d: W.amt});
    if (w === 'sunnyday' && (ab === 'dryskin' || ab === 'solarpower') && !mg) ev.push({k: ab, d: -Math.max(1, fl(mx / 8))});
    if (w === 'raindance' && ab === 'dryskin') ev.push({k: ab, d: fl(mx / 8)});
    if (w === 'raindance' && ab === 'raindish') ev.push({k: ab, d: fl(mx / 16)});
    if (w === 'snowscape' && ab === 'icebody') ev.push({k: ab, d: fl(mx / 16)});
    // グラスフィールド: 地面にいて、そらをとぶ・ゴーストダイブなどで隠れていないとき
    if (B.terrain === 'grassyterrain' && this.grounded(side, m) && !(m.lock && m.lock.charge && SEMI_INVULN.has(m.lock.move))) ev.push({k: 'grassyterrain', d: Math.max(1, fl(mx / 16))});
    if (it === 'leftovers') ev.push({k: 'leftovers', d: Math.max(1, fl(mx / 16))});
    if (it === 'blacksludge') { if (t.includes('Poison')) ev.push({k: it, d: Math.max(1, fl(mx / 16))}); else if (!mg) ev.push({k: it, d: -Math.max(1, fl(mx / 8))}); }
    const big = it === 'bigroot' ? 1.3 : 1;
    if (vol.includes('aquaring')) ev.push({k: 'aquaring', d: Math.max(1, fl(fl(mx / 16) * big))});
    if (vol.includes('ingrain')) ev.push({k: 'ingrain', d: Math.max(1, fl(fl(mx / 16) * big))});
    // やどりぎのタネ: 植えた側が場にいるときだけ吸い取られる
    if (vol.includes('leechseed') && !mg && (foe === undefined || (foe && foe.hp > 0))) ev.push({k: 'leechseed', d: -Math.max(1, fl(mx / 8))});
    // やどりぎ: 相手から吸い取る(吸い取れた分だけ回復。相手がヘドロえきなら、逆にダメージ)
    if (foe && foe.hp > 0 && (foe.vol || []).includes('leechseed') && this.ab(foeSide, foe) !== 'magicguard' && foeMx) {
      // 吸い取る前に、相手のHPは天気・グラスフィールド・たべのこし・アクアリングなどで先に増減している(やどりぎはそのあと)
      const early = new Set(['sandstorm', 'dryskin', 'solarpower', 'raindish', 'icebody', 'grassyterrain', 'leftovers', 'blacksludge', 'aquaring', 'ingrain']);
      let fh = Math.round(foe.hp * foeMx);
      for (const e of this.eotHP0(foeSide, foe, B, foeMx, side, null, 0)) if (early.has(e.k) && e.d) fh = Math.max(0, Math.min(foeMx, fh + e.d));
      const drained = Math.min(Math.max(1, fl(foeMx / 8)), Math.max(0, fh));
      const g = drained > 0 ? Math.max(1, fl(drained * big)) : 0;
      if (this.ab(foeSide, foe) === 'liquidooze') { if (!mg) ev.push({k: 'liquidooze', d: -g}); } else ev.push({k: 'leechseedgain', d: g});
    }
    if (m.status === 'psn' || m.status === 'tox') {
      if (ab === 'poisonheal') ev.push({k: 'poisonheal', d: fl(mx / 8)});
      // もうどく: 最大HPの1/16(切り捨て)× 回数(Showdownと同じ。最大HPに回数を掛けてから割るのではない)
      else if (!mg) ev.push(m.status === 'psn' ? {k: 'psn', d: -Math.max(1, fl(mx / 8))} : {k: 'tox', d: -Math.max(1, fl(mx / 16)) * Math.min(15, (m.toxN || 0) + 1)});
    }
    if (m.status === 'brn' && !mg) ev.push({k: 'brn', d: -Math.max(1, fl(mx / (ab === 'heatproof' ? 32 : 16)))});
    if (vol.includes('curse') && !mg) ev.push({k: 'curse', d: -Math.max(1, fl(mx / 4))});
    // (かけた側が たおれた・引っ込んだときは、ダメージを受けずに解ける)
    if (vol.includes('partiallytrapped') && !mg && (foe === undefined || (foe && foe.hp > 0))) {
      const n = (m.trapN || 0) + 1, d = -Math.max(1, fl(mx / (m.trapBand ? 6 : 8)));
      // 4ターン目まで(ねばりのかぎづめは7ターン目まで)は必ず、5ターン目は続いていればダメージ
      if (m.trapGrip ? n <= 7 : n <= 4) ev.push({k: 'partiallytrapped', d});
      else if (!m.trapGrip && n === 5) ev.push({k: 'partiallytrapped', d, maybe: true});
    }
    // ほろびのうた: 4回目のターンの終わりに倒れる
    if (vol.includes('perishsong') && (m.perishN || 0) >= 3) ev.push({k: 'perishsong', set: 0});
    // しおづけ: チャンピオンズは1/16(みず・はがねタイプは1/8)
    if (vol.includes('saltcure') && !mg) ev.push({k: 'saltcure', d: -Math.max(1, fl(mx / (t.includes('Water') || t.includes('Steel') ? 8 : 16)))});
    return ev;
  };
  // ターンの終わり
  P.endTurn = function (side, m, B, who) {
    const out = [];
    if (!m || m.hp <= 0) return out;
    const ab = this.ab(side, m);
    if (m.status === 'tox') m.toxN = Math.min(15, (m.toxN || 0) + 1);
    // はらぺこスイッチ(モルペコ): ターンの終わりごとに姿が変わる(オーラぐるまのタイプが変わる)
    if (ab === 'hungerswitch' && !m.transformInto && this.D.species.morpekohangry && /^morpeko/.test(m.species)) m.species = m.species === 'morpeko' ? 'morpekohangry' : 'morpeko';
    // バインド: 4〜5ターン(ねばりのかぎづめは7ターン)。5ターン目にダメージがなければ、そこで解けている(trapStill)
    if ((m.vol || []).includes('partiallytrapped')) {
      const n = m.trapN = (m.trapN || 0) + 1;
      if (m.trapGrip ? n >= 8 : (n >= 6 || (n === 5 && m.trapStill === false))) { m.vol = m.vol.filter(v => v !== 'partiallytrapped'); out.push(`${who}の バインドが解けた`); }
    }
    // かいふくふうじ(サイコノイズ): 2ターン目の終わりに解ける
    if ((m.vol || []).includes('healblock') && (m.hbN = (m.hbN || 0) + 1) >= 2) { m.vol = m.vol.filter(v => v !== 'healblock'); m.hbN = 0; out.push(`${who}の かいふくふうじが解けた`); }
    // ちょうはつ・アンコールが解ける(3ターン)。じごくづき: 2ターン
    for (const [v, n, ja] of [['taunt', 3, 'ちょうはつ'], ['encore', 3, 'アンコール'], ['throatchop', 2, 'じごくづき'], ['disable', 4, 'かなしばり'], ['syrupbomb', 4, 'みずあめボム'], ['magnetrise', 5, 'でんじふゆう']]) {
      if ((m.vol || []).includes(v) && (m[v + 'N'] = (m[v + 'N'] || 0) + 1) >= n) { m.vol = m.vol.filter(x => x !== v); m[v + 'N'] = 0; out.push(`${who}の ${ja}が解けた`); }
    }
    // みずあめボム: 3ターンのあいだ、ターンの終わりに すばやさ-1(かけた側が引っ込むと解ける)
    if ((m.vol || []).includes('syrupbomb')) out.push(...this.boost(side, m, {spe: -1}, true, who, B));
    // ほろびのうた: 使われたターンを入れて4回目のターンの終わりに倒れる(3 → 2 → 1 → 0)
    if ((m.vol || []).includes('perishsong')) m.perishN = (m.perishN || 0) + 1;
    // そのターンだけのもの(まもる・こらえる・みちづれ など)は残さない
    m.vol = (m.vol || []).filter(v => !ONE_TURN.has(v));
    // たこがため: ターンの終わりに ぼうぎょ・とくぼう -1
    if ((m.vol || []).includes('octolock')) out.push(...this.boost(side, m, {def: -1, spd: -1}, true, who, B));
    // ねむると、あばれるのが止まる(こんらんしない)
    if (m.status === 'slp' && m.lock && !m.lock.charge) m.lock = null;
    if (m.roosted) { m.typesNow = m.roostPrev || null; delete m.roostPrev; delete m.roosted; }
    // かそく: 交代で出てきたターンは上がらない(justIn: このターンの途中で出てきた)
    if (ab === 'speedboost' && (m.turns_in || 0) >= 1 && !m.justIn) out.push(...this.boost(side, m, {spe: 1}, false, who, B));
    m.justIn = false;
    // あくび: 使われたターンの終わりと、次のターンの終わり(ここでねむる)
    if ((m.vol || []).includes('yawn') && (m.yawnN = (m.yawnN || 0) + 1) >= 2) {
      m.vol = m.vol.filter(v => v !== 'yawn'); m.yawnN = 0;
      if (this.setStatus(side, m, 'slp', 'yawn', B, who)) out.push(`${who}は あくびでねむった`);
    }
    // かえんだま・どくどくだま(ターンの終わりに状態異常になる)
    const it = this.item(side, m);
    if (!m.status && (it === 'flameorb' || it === 'toxicorb') && this.setStatus(side, m, it === 'flameorb' ? 'brn' : 'tox', null, B, who)) out.push(`${who}は${it === 'flameorb' ? 'かえんだまで やけど' : 'どくどくだまで もうどく'}になった`);
    return out;
  };
  Rules.VN = VN; Rules.HP_UNKNOWN = HP_UNKNOWN; Rules.TRAP_FOE = TRAP_FOE;
  Rules.BN = BN; Rules.ST = ST; Rules.PROTECT_LIKE = PROTECT_LIKE; Rules.FIRST_TURN = FIRST_TURN;
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules; else root.Rules = Rules;
})(typeof self !== 'undefined' ? self : this);
