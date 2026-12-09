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
  const BOOST_KEYS = ['atk', 'def', 'spa', 'spd', 'spe'];
  const BN = {atk: 'こうげき', def: 'ぼうぎょ', spa: 'とくこう', spd: 'とくぼう', spe: 'すばやさ', accuracy: '命中', evasion: '回避'};
  const ST = {brn: 'やけど', par: 'まひ', psn: 'どく', tox: 'もうどく', slp: 'ねむり', frz: 'こおり'};
  const VN = {confusion: 'こんらん', leechseed: 'やどりぎのタネ', taunt: 'ちょうはつ', encore: 'アンコール', yawn: 'あくび', substitute: 'みがわり', flinch: 'ひるみ'};
  const WEATHER = {sunnyday: 'sunnyday', raindance: 'raindance', sandstorm: 'sandstorm', snowscape: 'snowscape', snow: 'snowscape', hail: 'snowscape'};
  const id = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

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
  // データに能力変化が書かれていない技(処理の中で上げ下げする技)
  const EXTRA = {
    tidyup: {self: {atk: 1, spe: 1}}, partingshot: {foe: {atk: -1, spa: -1}}, strengthsap: {foe: {atk: -1}}, stuffcheeks: {self: {def: 2}},
    fellstinger: {koSelf: {atk: 3}}, stockpile: {self: {def: 1, spd: 1}},
  };
  const SCREEN_BREAK = new Set(['brickbreak', 'psychicfangs', 'ragingbull']);
  const ITEM_REMOVE = new Set(['knockoff', 'corrosivegas']);
  // 特性
  const DROP_BLOCK = new Set(['clearbody', 'whitesmoke', 'fullmetalbody']);
  const INTIM_IMMUNE = new Set(['innerfocus', 'oblivious', 'owntempo', 'scrappy']);
  const KO_BOOST = {moxie: {atk: 1}, chillingneigh: {atk: 1}, grimneigh: {spa: 1}, asoneglastrier: {atk: 1}, asonespectrier: {spa: 1}};
  const STATUS_IMMUNE_AB = {brn: ['waterveil', 'waterbubble', 'thermalexchange'], par: ['limber'], slp: ['insomnia', 'vitalspirit', 'sweetveil'], psn: ['immunity', 'pastelveil'], tox: ['immunity', 'pastelveil'], frz: ['magmaarmor']};
  const RESIST_BERRY = {occaberry: 'Fire', passhoberry: 'Water', wacanberry: 'Electric', rindoberry: 'Grass', yacheberry: 'Ice', chopleberry: 'Fighting', kebiaberry: 'Poison', shucaberry: 'Ground',
    cobaberry: 'Flying', payapaberry: 'Psychic', tangaberry: 'Bug', chartiberry: 'Rock', kasibberry: 'Ghost', habanberry: 'Dragon', colburberry: 'Dark', babiriberry: 'Steel', roseliberry: 'Fairy', chilanberry: 'Normal'};

  function Rules(D, hooks) { this.D = D; this.h = hooks || {}; }
  const P = Rules.prototype;
  P.mv = function (mid) { return this.D.moves[mid] || null; };
  P.fx = function (mid) { const m = this.mv(mid); return (m && m.fx) || {}; };
  P.types = function (m) { const s = this.D.species[m.species]; return m.typesNow || (s ? s.types : []); };
  P.ab = function (side, m) { return this.h.abilityOf ? this.h.abilityOf(side, m) : (m.ability || null); };
  P.item = function (side, m) { return this.h.itemOf ? this.h.itemOf(side, m) : (m.itemGone ? null : m.item || null); };
  P.log = function (t) { if (this.h.log && t) this.h.log(t); };
  P.isProtect = function (mid) { return PROTECT_LIKE.has(mid); };
  P.isSemiInvuln = function (mid) { return SEMI_INVULN.has(mid); };
  P.grounded = function (side, m) {
    if (this.types(m).includes('Flying')) return false;
    if (this.ab(side, m) === 'levitate') return false;
    if (this.item(side, m) === 'airballoon') return false;
    return true;
  };
  P.eff = function (type, defTypes) {
    let x = 1;
    for (const dt of defTypes) { const c = (this.D.types[dt] || {})[type] || 0; x *= [1, 2, 0.5, 0][c]; }
    return x;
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
    if (fx.sound && (m.vol || []).includes('throatchop')) return ng('じごくづきで音の技が出せない');
    if (B && B.gravity && ['fly', 'bounce', 'highjumpkick', 'axekick', 'magnetrise', 'telekinesis'].includes(mid)) return ng('じゅうりょくで使えない');
    // 条件つき
    const notes = [];
    if (NOTE[mid]) notes.push(NOTE[mid]);
    if (PROTECT_LIKE.has(mid) && PROTECT_LIKE.has(m.last_move)) notes.push('続けて使うと失敗しやすい(1/3)');
    if (this.needsCharge(mid, side, m, B)) notes.push(SEMI_INVULN.has(mid) ? '1ターン目は隠れて、2ターン目に攻撃' : '1ターン目は溜めて、2ターン目に攻撃' + (CHARGE_BOOST[mid] ? '(溜めで能力が上がる)' : ''));
    if (fx.recharge) notes.push('次のターンは反動で動けない');
    if (fx.selfVol === 'lockedmove') notes.push('2〜3ターン同じ技しか出せず、そのあとこんらん');
    if (mv.status && foe && foe.status) notes.push('相手はもう状態異常');
    if (mv.status && foe && !foe.status && this.statusBlocked(mv.status, side === 'me' ? 'op' : 'me', foe, mid, B)) notes.push('相手には効かない');
    if (fx.powder && foe && this.types(foe).includes('Grass')) notes.push('くさタイプには効かない');
    if (mid === 'leechseed' && foe && this.types(foe).includes('Grass')) notes.push('くさタイプには効かない');
    return {ok: true, note: notes.join('・')};
  };
  // 溜めが要るか(このターンはダメージがないか)
  P.needsCharge = function (mid, side, m, B) {
    const fx = this.fx(mid);
    if (!fx.charge) return false;
    if (m.lock && m.lock.charge && m.lock.move === mid) return false;
    if (CHARGE_INSTANT[mid] && WEATHER[B.weather] === CHARGE_INSTANT[mid]) return false;
    if (this.item(side, m) === 'powerherb') return false;
    return true;
  };

  // ---- 状態異常 ----
  P.statusBlocked = function (st, side, m, mid, B) {
    if (!m || m.hp <= 0) return true;
    if (m.status) return true;
    const t = this.types(m), ab = this.ab(side, m);
    if (st === 'brn' && t.includes('Fire')) return true;
    if (st === 'par' && t.includes('Electric')) return true;
    if (st === 'par' && mid === 'thunderwave' && t.includes('Ground')) return true;
    if ((st === 'psn' || st === 'tox') && (t.includes('Poison') || t.includes('Steel'))) return true;
    if (st === 'frz' && t.includes('Ice')) return true;
    if (mid && this.fx(mid).powder && (t.includes('Grass') || ab === 'overcoat' || this.item(side, m) === 'safetygoggles')) return true;
    if (ab && (STATUS_IMMUNE_AB[st] || []).includes(ab)) return true;
    if (ab === 'purifyingsalt' || ab === 'comatose') return true;
    if (ab === 'goodasgold' && mid && (this.mv(mid) || {}).cat === 'Status') return true;
    if (B && this.grounded(side, m)) {
      if (B.terrain === 'mistyterrain') return true;
      if (st === 'slp' && B.terrain === 'electricterrain') return true;
    }
    if (B && B[side] && B[side].conds && B[side].conds.safeguard) return true;
    return false;
  };
  P.setStatus = function (side, m, st, mid, B, who) {
    if (this.statusBlocked(st, side, m, mid, B)) return false;
    m.status = st;
    if (st === 'slp') m.sleepTurns = 0;
    this.log(`${who}が${ST[st]}になった`);
    // ラムのみ
    if (this.item(side, m) === 'lumberry') { m.status = null; this.useItem(side, m, `${who}のラムのみで治った`); }
    return true;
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
    let dropped = false;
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
      if (!BOOST_KEYS.includes(k) || !v) continue;
      const before = m.boosts[k] || 0, after = Math.max(-6, Math.min(6, before + v));
      if (after === before) continue;
      m.boosts[k] = after;
      if (after < before) dropped = true;
      out.push(`${who}の${BN[k]}${after - before > 0 ? '+' : ''}${after - before}`);
    }
    if (byFoe && dropped) {
      if (ab === 'defiant') out.push(...this.boost(side, m, {atk: 2}, false, who, B));
      if (ab === 'competitive') out.push(...this.boost(side, m, {spa: 2}, false, who, B));
      if (this.item(side, m) === 'whiteherb') { for (const k of BOOST_KEYS) if ((m.boosts[k] || 0) < 0) m.boosts[k] = 0; this.useItem(side, m, `${who}のしろいハーブで元に戻った`); }
    }
    return out;
  };

  // ---- 場に出たとき ----
  P.onEntry = function (side, m, foe, B, mega, who, foeWho) {
    const out = [], ab = this.ab(side, m), foeSide = side === 'me' ? 'op' : 'me';
    if (!m || m.hp <= 0) return out;
    if (!mega && ab === 'intimidate' && foe && foe.hp > 0) {
      const fab = this.ab(foeSide, foe);
      if (INTIM_IMMUNE.has(fab)) out.push(`${foeWho}は いかくを受けない`);
      else if (fab === 'guarddog') out.push(...this.boost(foeSide, foe, {atk: 1}, false, foeWho, B));
      else {
        out.push(...this.boost(foeSide, foe, {atk: -1}, true, foeWho, B, side, m));
        if (fab === 'rattled') out.push(...this.boost(foeSide, foe, {spe: 1}, false, foeWho, B));
        if (this.item(foeSide, foe) === 'adrenalineorb') { out.push(...this.boost(foeSide, foe, {spe: 1}, false, foeWho, B)); this.useItem(foeSide, foe, ''); }
      }
    }
    if (!mega && ab === 'download' && foe) {
      const fs = this.D.species[foe.species]; if (fs) out.push(...this.boost(side, m, fs.bs.def < fs.bs.spd ? {atk: 1} : {spa: 1}, false, who, B));
    }
    if (!mega && ab === 'intrepidsword') out.push(...this.boost(side, m, {atk: 1}, false, who, B));
    if (!mega && ab === 'dauntlessshield') out.push(...this.boost(side, m, {def: 1}, false, who, B));
    return out;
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
    const hit = !!r.hit;
    user.last_move = mid;
    user.used = user.used || []; if (!user.used.includes(mid)) user.used.push(mid);
    // 溜め・反動・あばれる
    if (r.charged) {
      user.lock = {move: mid, n: 1, charge: true};
      if (CHARGE_BOOST[mid]) T.push(...this.boost(side, user, CHARGE_BOOST[mid], false, who, B));
      T.push(`${who}は力を溜めた`);
      return res;
    }
    if (user.lock && user.lock.charge) user.lock = null;
    if (fx.recharge && hit) user.recharge = true;
    if (fx.selfVol === 'lockedmove') {
      // あばれる系: 2〜3ターン同じ技。2回目のあとは、3回目に続くかを結果の画面で選んでもらう
      if (!user.lock) user.lock = {move: mid, n: 1};
      else {
        user.lock.n += 1;
        if (user.lock.n >= 3 || !r.continueLock) { user.lock = null; if (!(user.vol || []).includes('confusion')) { user.vol.push('confusion'); T.push(`${who}は つかれはててこんらんした`); } }
      }
    }
    if (mid === 'stockpile') user.stockpile = Math.min(3, (user.stockpile || 0) + 1);
    if (mid === 'spitup' || mid === 'swallow') { user.stockpile = 0; }
    if (!hit && !status) { if (fx.crash) T.push(`${who}は外れて自分がダメージを受けた`); return res; }
    if (!hit && status) return res;
    // 能力変化: 変化技の主な効果
    if (mv.boosts) {
      if (mv.target === 'self' || mv.target === 'allySide' || mv.target === 'allies' || mv.target === 'adjacentAllyOrSelf') {
        let b = mv.boosts;
        if (mid === 'growth' && WEATHER[B.weather] === 'sunnyday') b = {atk: 2, spa: 2};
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
    if (mid === 'haze') { for (const x of [user, foe]) if (x) x.boosts = {}; T.push('おたがいの能力変化が元に戻った'); }
    if (mid === 'clearsmog' && foe) { foe.boosts = {}; T.push(`${foeWho}の能力変化が元に戻った`); }
    if (mid === 'topsyturvy' && foe) { for (const k of BOOST_KEYS) if (foe.boosts[k]) foe.boosts[k] = -foe.boosts[k]; T.push(`${foeWho}の能力変化が逆になった`); }
    if (mid === 'psychup' && foe) { user.boosts = Object.assign({}, foe.boosts); T.push(`${who}は${foeWho}の能力変化をコピーした`); }
    if (mid === 'powerswap' && foe) { for (const k of ['atk', 'spa']) { const a = user.boosts[k] || 0; user.boosts[k] = foe.boosts[k] || 0; foe.boosts[k] = a; } T.push('こうげき・とくこうの変化を入れ替えた'); }
    if (mid === 'guardswap' && foe) { for (const k of ['def', 'spd']) { const a = user.boosts[k] || 0; user.boosts[k] = foe.boosts[k] || 0; foe.boosts[k] = a; } T.push('ぼうぎょ・とくぼうの変化を入れ替えた'); }
    // 必ず起きる追加効果(100%)と、起きた追加効果
    (fx.sec || []).forEach((s, i) => {
      if (s.c < 100 && !(r.chances || []).includes(i)) return;
      if (s.b && foe && foe.hp > 0) T.push(...this.boost(foeSide, foe, s.b, true, foeWho, B, side, user));
      if (s.sb) T.push(...this.boost(side, user, s.sb, false, who, B));
      if (s.st && foe && foe.hp > 0) { if (this.setStatus(foeSide, foe, s.st, mid, B, foeWho)) { /* 文は setStatus が残す */ } }
      if (s.v && s.v !== 'flinch' && foe && foe.hp > 0 && !(foe.vol || []).includes(s.v)) { foe.vol.push(s.v); T.push(`${foeWho}は${VN[s.v] || s.v}状態になった`); }
    });
    // 変化技の状態異常・状態変化
    if (status && mv.status && foe) this.setStatus(foeSide, foe, mv.status, mid, B, foeWho);
    if (mid === 'rest') { user.status = 'slp'; user.sleepTurns = 0; user.hp = 1; T.push(`${who}はねむってHPが回復した`); }
    if (mv.vol && mv.vol !== 'stockpile') {
      const self = mv.target === 'self';
      const tgt = self ? user : foe;
      if (tgt && tgt.hp > 0 && !(tgt.vol || []).includes(mv.vol) && !(mv.vol === 'leechseed' && this.types(tgt).includes('Grass'))) {
        tgt.vol.push(mv.vol);
        if (mv.vol === 'yawn') tgt.yawnN = 0;
        if (VN[mv.vol]) T.push(`${self ? who : foeWho}は${VN[mv.vol]}状態になった`);
      }
    }
    // 場: 天気・フィールド・トリックルーム
    if (mv.weather) { const w = WEATHER[id(mv.weather)]; if (w && B.weather !== w) { B.weather = w; B.weatherUntil = B.turn + 5; T.push('天気が変わった(5ターン)'); } }
    if (mv.terrain) { if (B.terrain !== mv.terrain) { B.terrain = mv.terrain; B.terrainUntil = B.turn + 5; T.push('フィールドが変わった(5ターン)'); } }
    if (mv.pseudo === 'trickroom') { B.trickroom = !B.trickroom; B.trUntil = B.trickroom ? B.turn + 5 : null; T.push(B.trickroom ? 'トリックルームになった(5ターン)' : 'トリックルームが終わった'); }
    if (mv.pseudo === 'gravity') { B.gravity = true; T.push('じゅうりょく'); }
    // 壁・設置技・おいかぜ
    const sc = fx.side;
    if (sc) {
      const sd = sc.t === 'foe' ? B[foeSide] : B[side], c = sc.c;
      const max = c === 'spikes' ? 3 : c === 'toxicspikes' ? 2 : 1;
      if ((sd.conds[c] || 0) < max) { sd.conds[c] = (sd.conds[c] || 0) + 1; T.push(`${sc.t === 'foe' ? foeWho + 'の側' : who + 'の側'}に${ctx.condName(c)}`); }
      if (['reflect', 'lightscreen', 'auroraveil'].includes(c)) sd.condUntil = Object.assign(sd.condUntil || {}, {[c]: B.turn + (this.item(side, user) === 'lightclay' ? 8 : 5)});
      if (c === 'tailwind') sd.condUntil = Object.assign(sd.condUntil || {}, {tailwind: B.turn + 4});
    }
    if (mid === 'ceaselessedge' && foe) { const c = B[foeSide].conds; if ((c.spikes || 0) < 3) { c.spikes = (c.spikes || 0) + 1; T.push(`${foeWho}の側にまきびし`); } }
    if (mid === 'stoneaxe' && foe) { const c = B[foeSide].conds; if (!c.stealthrock) { c.stealthrock = 1; T.push(`${foeWho}の側にステルスロック`); } }
    const HAZ = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb'];
    if (mid === 'rapidspin' || mid === 'mortalspin') { HAZ.forEach(k => delete B[side].conds[k]); user.vol = (user.vol || []).filter(v => v !== 'leechseed'); T.push(`${who}の側の設置技がなくなった`); }
    if (mid === 'defog') { HAZ.forEach(k => { delete B[side].conds[k]; delete B[foeSide].conds[k]; }); ['reflect', 'lightscreen', 'auroraveil'].forEach(k => delete B[foeSide].conds[k]); T.push('設置技と相手の壁がなくなった'); }
    if (mid === 'tidyup') { HAZ.forEach(k => { delete B[side].conds[k]; delete B[foeSide].conds[k]; }); for (const x of [user, foe]) if (x) x.vol = (x.vol || []).filter(v => v !== 'substitute'); T.push('設置技とみがわりがなくなった'); }
    if (mid === 'courtchange') { const a = B[side].conds, b = B[foeSide].conds; B[side].conds = b; B[foeSide].conds = a; T.push('場の効果を入れ替えた'); }
    if (SCREEN_BREAK.has(mid)) { const c = B[foeSide].conds; if (c.reflect || c.lightscreen || c.auroraveil) { delete c.reflect; delete c.lightscreen; delete c.auroraveil; T.push(`${foeWho}の壁を壊した`); } }
    if ((mid === 'icespinner' || mid === 'steelroller') && B.terrain) { B.terrain = null; B.terrainUntil = null; T.push('フィールドがなくなった'); }
    // 持ち物
    if (ITEM_REMOVE.has(mid) && foe && foe.hp > 0) {
      // メガストーンは落とせない。相手の持ち物が分からなくても「もう持っていない」になる
      const mega = (this.D.species[foe.species] || {}).mega;
      if (!mega && !foe.itemGone && (foeSide === 'op' || this.item(foeSide, foe))) {
        if (this.h.setItem) this.h.setItem(foeSide, foe, null); else foe.itemGone = true;
        T.push(`${foeWho}の持ち物を はたきおとした`);
      }
    }
    if ((mid === 'trick' || mid === 'switcheroo') && this.h.swapItems) { this.h.swapItems(side); T.push('持ち物を入れ替えた'); }
    // 交代
    if (fx.pivot && user.hp > 0) res.pivot = fx.pivot;
    if (fx.force && foe && foe.hp > 0) res.force = true;
    if (mid === 'shedtail' || mid === 'substitute') { /* HPは入力で */ }
    return res;
  };
  // 追加効果のうち、運で起きるもの(ターンの結果の画面で、起きたものを押してもらう)
  P.chances = function (mid, who, foeWho) {
    const fx = this.fx(mid), out = [];
    (fx.sec || []).forEach((s, i) => {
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
  // info: {mid, before(HP割合), after(HP割合), attackerSide, attacker}
  P.onHit = function (side, m, info, B, who, foeWho) {
    const out = [], mv = this.mv(info.mid); if (!mv || mv.cat === 'Status') return out;
    const ab = this.ab(side, m), it = this.item(side, m), fx = this.fx(info.mid);
    const se = this.eff(mv.type, this.types(m)) >= 2;
    if (it === 'airballoon') this.useItem(side, m, `${who}のふうせんが割れた`);
    if (it === 'focussash' && info.before >= 1 && info.after > 0 && info.after < 0.02) this.useItem(side, m, `${who}のきあいのタスキで耐えた`);
    if (RESIST_BERRY[it] === mv.type && se) this.useItem(side, m, `${who}の${it}で弱点のダメージが減った`);
    if (m.hp <= 0) return out;
    if (it === 'weaknesspolicy' && se) { out.push(...this.boost(side, m, {atk: 2, spa: 2}, false, who, B)); this.useItem(side, m, `${who}のじゃくてんほけん`); }
    if (it === 'sitrusberry' && info.after <= 0.5 && info.before > 0.5) this.useItem(side, m, `${who}のオボンのみ`);
    if (ab === 'stamina') out.push(...this.boost(side, m, {def: 1}, false, who, B));
    if (ab === 'weakarmor' && mv.cat === 'Physical') out.push(...this.boost(side, m, {def: -1, spe: 2}, false, who, B));
    if (ab === 'justified' && mv.type === 'Dark') out.push(...this.boost(side, m, {atk: 1}, false, who, B));
    if (ab === 'rattled' && ['Dark', 'Bug', 'Ghost'].includes(mv.type)) out.push(...this.boost(side, m, {spe: 1}, false, who, B));
    if (ab === 'steamengine' && ['Fire', 'Water'].includes(mv.type)) out.push(...this.boost(side, m, {spe: 6}, false, who, B));
    if (ab === 'watercompaction' && mv.type === 'Water') out.push(...this.boost(side, m, {def: 2}, false, who, B));
    if ((ab === 'berserk' || ab === 'angershell') && info.before > 0.5 && info.after <= 0.5) out.push(...this.boost(side, m, ab === 'berserk' ? {spa: 1} : {atk: 1, spa: 1, spe: 1, def: -1, spd: -1}, false, who, B));
    if ((ab === 'gooey' || ab === 'tanglinghair') && fx.contact && info.attacker) out.push(...this.boost(info.attackerSide, info.attacker, {spe: -1}, true, foeWho, B, side, m));
    if (ab === 'cottondown' && info.attacker) out.push(...this.boost(info.attackerSide, info.attacker, {spe: -1}, true, foeWho, B, side, m));
    return out;
  };
  // 相手を倒したとき
  P.onKO = function (side, m, B, who) {
    const ab = this.ab(side, m);
    if (KO_BOOST[ab]) return this.boost(side, m, KO_BOOST[ab], false, who, B);
    if (ab === 'beastboost') {
      const s = this.D.species[m.species]; if (!s) return [];
      const k = ['atk', 'def', 'spa', 'spd', 'spe'].reduce((a, x) => s.bs[x] > s.bs[a] ? x : a, 'atk');
      return this.boost(side, m, {[k]: 1}, false, who, B);
    }
    return [];
  };
  // ターンの終わり
  P.endTurn = function (side, m, B, who) {
    const out = [];
    if (!m || m.hp <= 0) return out;
    const ab = this.ab(side, m);
    if (ab === 'speedboost' && (m.turns_in || 0) >= 1) out.push(...this.boost(side, m, {spe: 1}, false, who, B));
    // あくび: 使われたターンの終わりと、次のターンの終わり(ここでねむる)
    if ((m.vol || []).includes('yawn') && (m.yawnN = (m.yawnN || 0) + 1) >= 2) {
      m.vol = m.vol.filter(v => v !== 'yawn'); m.yawnN = 0;
      if (this.setStatus(side, m, 'slp', 'yawn', B, who)) out.push(`${who}は あくびでねむった`);
    }
    if (m.status === 'slp') m.sleepTurns = (m.sleepTurns || 0) + 1;
    return out;
  };
  Rules.BN = BN; Rules.ST = ST; Rules.PROTECT_LIKE = PROTECT_LIKE; Rules.FIRST_TURN = FIRST_TURN;
  if (typeof module !== 'undefined' && module.exports) module.exports = Rules; else root.Rules = Rules;
})(typeof self !== 'undefined' ? self : this);
