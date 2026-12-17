// 正確なダメージ計算から、判断モデルに入れる数値(特徴量)を作る。
// 学習(Node: tools/calc_features.js)とアプリの両方でこのファイルを使うので、学習時と対戦時で計算がずれない。
//
// 場面(scn)の形:
//  {field:{weather,terrain,trickroom,meConds,opConds},
//   me:{active:Mon, bench:[Mon...]}, op:{active:Mon},
//   cands:[{kind:'move',id} | {kind:'switch',b:控えの番号}], forced:bool}
//  Mon: {species,hp(0〜1),status,boosts,moves[],item,itemGone,ability, set?:{nature,sp}, canMega?, megaTo?}
//  set がないポケモンは「標準の型」とみなす(全プレイヤーの使用率の統計があればその姿でいちばん多い振り方、なければ攻撃側の能力に32と性格補正、HP16、素早さ18)。
//  canMega: まだメガシンカしておらず、その側もメガシンカを使っていない。このターンに動くときはメガシンカ後の姿で計算する
//  (メガストーンを持っていればその姿。持ち物が分からなければ、使用率でメガシンカする型が半分以上の種族だけ)。
//  メガシンカでタイプ・特性・種族値が変わるので、行動するポケモンはメガシンカ後、交代で出てきた直後に攻撃を受けるときは元の姿で計算する。
(function (root) {
  'use strict';
  const STATE_KEYS = ['cf_my_best', 'cf_my_ko', 'cf_op_best', 'cf_op_ko', 'cf_op_first', 'cf_op_known', 'cf_op_likely'];
  const CAND_KEYS = ['cf_dmin', 'cf_dmax', 'cf_ko', 'cf_2hko', 'cf_first', 'cf_kofirst',
    'cf_sw_in', 'cf_sw_in_ko', 'cf_sw_out', 'cf_sw_out_ko', 'cf_sw_first'];
  const KEYS = STATE_KEYS.concat(CAND_KEYS);
  const PV_KEYS = ['pc_off_mean', 'pc_off_max', 'pc_ohko', 'pc_2hko', 'pc_def_mean', 'pc_def_max', 'pc_ohkoed', 'pc_outspeed',
    'pc_first_ko', 'pc_wins', 'pc_answer'];

  function CalcFeat(K, D) { this.K = K; this.D = D; }
  const CHOICE_IT = new Set(['choiceband', 'choicespecs', 'choicescarf']);
  const P = CalcFeat.prototype;

  // 標準の型(学習時は両方、対戦時は型が分からない相手に使う)
  P.stdSet = function (species) {
    const s = this.D.species[species];
    // 全プレイヤーの使用率の統計があれば、その姿(メガシンカ前/後)でいちばん多い振り方
    const sets = s ? this.setsOf(species) : null;
    if (sets) {
      const cand = sets.filter(k => (s.mega ? k.mega === species : !k.mega) && k.spreads && k.spreads.length && this.D.natures[k.spreads[0][0]]);
      if (cand.length) {
        const k = cand.reduce((a, b) => (b.n > a.n ? b : a)), [nat, v] = k.spreads[0];
        return {nature: nat, sp: {hp: v[0], atk: v[1], def: v[2], spa: v[3], spd: v[4], spe: v[5]}};
      }
    }
    const off = s && s.bs.atk >= s.bs.spa ? 'atk' : 'spa';
    const sp = {hp: 16, atk: 0, def: 0, spa: 0, spd: 0, spe: 18}; sp[off] = 32;
    return {nature: off === 'atk' ? 'adamant' : 'modest', sp};
  };
  // ---- メガシンカ ----
  // その種族(元の姿)のメガシンカ先と、メガシンカする型の割合
  P.megaOptions = function (base) {
    const D = this.D, out = [];
    for (const [id, s] of Object.entries(D.species)) if (s.mega && s.base === base) out.push({to: id, stone: s.stone || this.K.stoneOf(id)});
    return out;
  };
  // ---- 型の候補(D.sets: リプレイで同じポケモンが持っていた持ち物と使った技の組み合わせを、メガ・物理・特殊・両刀・補助に分けたもの) ----
  P.setsOf = function (species) {
    const D = this.D, s = D.species[species];
    return s && D.sets ? D.sets[s.base] || null : null;
  };
  // 見えた技・持ち物・特性・メガシンカから、どの型っぽいか。[{set, p}](p の大きい順)。型のデータがなければ null
  // m: {species, item, itemGone, moves, ability, canMega}。canMega(まだメガシンカしておらず、その側もメガシンカを使っていない)のまま
  //    技を使っていれば「メガシンカせずに攻撃した」ので、メガストーン持ちの見込みを下げる
  // さらに(アプリから渡すもの): m.notChoice / m.notAV(使い方から持っていないと分かった持ち物)、m.speObs(行動順の記録)、
  //   m.acts(場に出ているあいだに技を使った回数。よく使われる技をなかなか使わないなら、その技を持つ型を少し下げる)、
  //   m.sideMega(相手の側がもう別のポケモンでメガシンカした。メガストーンを持つ型はほぼない)
  P.setPosterior = function (m) {
    const D = this.D, s = m && D.species[m.species], sets = s ? this.setsOf(m.species) : null;
    if (!sets || !sets.length) return null;
    let cands = sets;
    if (s.mega) { cands = sets.filter(k => k.mega === m.species); if (!cands.length) return null; }
    const share = (k, ids) => { if (!k.nItem) return 0; let c = 0; for (const [x, n] of k.items || []) if (ids.has(x)) c += n; return Math.min(1, c / k.nItem); };
    const CH = new Set(['choiceband', 'choicespecs', 'choicescarf']), AV = new Set(['assaultvest']);
    const item = m.item || null, stone = item && D.items[item] && D.items[item].mega ? item : null;
    const moves = (m.moves || []).filter(x => x !== 'struggle');
    const multiAb = (s.ab || []).length > 1;
    const out = cands.map(k => {
      let w = k.n;
      const cnt = {}; for (const [x, c] of k.moves) cnt[x] = c;
      for (const x of moves) w *= ((cnt[x] || 0) + 0.3) / (k.n + 1);
      if (item && !s.mega) {
        if (k.mega) w *= stone && (D.species[k.mega] || {}).stone === stone || (stone && this.K.stoneOf(k.mega) === stone) ? 1 : 0.02;
        else if (stone) w *= 0.02;
        else { const f = k.items.find(x => x[0] === item); w *= ((f ? f[1] : 0) + 0.5) / (k.nItem + 2); }
      }
      if (m.ability && multiAb && !s.mega) { const f = k.abil.find(x => x[0] === m.ability); w *= ((f ? f[1] : 0) + 0.5) / (k.nAbil + 2); }
      if (k.mega && !s.mega && m.canMega && moves.length && !stone) w *= 0.15;
      if (k.mega && !s.mega && m.sideMega && !stone) w *= 0.1;
      if (!item && !s.mega && !k.mega) {
        if (m.notChoice) w *= Math.max(0.02, 1 - share(k, CH));
        if (m.notAV) w *= Math.max(0.02, 1 - share(k, AV));
        // 対戦の様子から、持っていないと分かった持ち物(いのちのたま・たべのこし・ふうせん・ゴツゴツメットなど)
        if (m.notItems && m.notItems.length) w *= Math.max(0.02, 1 - share(k, new Set(m.notItems)));
      }
      // 使っていない、よく使われる技(その型で6割以上): 技を使った回数が多いほど、持っていない見込みが上がる
      if (m.acts >= 2 && moves.length < 4) {
        const seen = new Set(moves);
        for (const [x, c] of k.moves) { const f = c / k.n; if (f >= 0.6 && !seen.has(x) && D.moves[x]) w *= (1 - f) + f * Math.pow(0.85, m.acts - 1); }
      }
      // 行動順の記録: その型の振り方(とスカーフの割合)で、記録どおりの順番になるか
      if (m.speObs && m.speObs.length) w *= this.speLik(m, k);
      return {set: k, w};
    });
    const z = out.reduce((a, x) => a + x.w, 0) || 1;
    return out.map(x => ({set: x.set, p: x.w / z})).sort((a, b) => b.p - a.p);
  };
  // 型 k の素早さの候補 [{v: 実数値(能力変化などの前), w: 割合, scarf}]。form: 計算する姿
  P.speedCands = function (m, k, form) {
    const D = this.D, out = [];
    const sps = (k.spreads || []).filter(x => D.natures[x[0]]).slice(0, 5);
    const list = sps.length ? sps.map(x => ({nature: x[0], spe: x[1][5], w: x[2]})) : [(() => { const st = this.stdSet(form); return {nature: st.nature, spe: st.sp.spe, w: 1}; })()];
    const z = list.reduce((a, x) => a + x.w, 0) || 1;
    const fs = D.species[form] || D.species[m.species];
    let scarf = 0;
    if (!fs.mega && !k.mega) {
      if (m.item) scarf = m.item === 'choicescarf' && !m.itemGone ? 1 : 0;
      else if (!m.notChoice) { const f = (k.items || []).find(x => x[0] === 'choicescarf'); scarf = f && k.nItem ? f[1] / k.nItem : 0; }
    }
    for (const x of list) {
      if (scarf < 1) out.push({nature: x.nature, spe: x.spe, w: x.w / z * (1 - scarf), scarf: false});
      if (scarf > 0) out.push({nature: x.nature, spe: x.spe, w: x.w / z * scarf, scarf: true});
    }
    return out;
  };
  // 行動順の記録が、型 k で起こる割合(記録ごとの積)。同じ速さは半々、記録のまちがいの分として少しだけ残す
  P.speLik = function (m, k) {
    const D = this.D;
    let L = 1;
    for (const o of m.speObs) {
      const form = o.opSpecies && D.species[o.opSpecies] ? o.opSpecies : (k.mega && D.species[k.mega] ? k.mega : m.species);
      const f = o.field || {}, my = this.K.speed(o.me, f, f.meConds || {});
      let q = 0;
      for (const c of this.speedCands(m, k, form)) {
        const sd = D.species[form];
        const v = this.K.speed({species: form, nature: c.nature, sp: {spe: c.spe}, boosts: o.opBoosts || {}, status: o.opStatus || '', item: c.scarf ? 'choicescarf' : null, ability: o.opAbility || (sd.mega ? sd.ab[0] : null)}, f, f.opConds || {});
        const opFirst = f.trickroom ? v < my : v > my;
        q += c.w * (v === my ? 0.5 : (opFirst === (o.first === 'op') ? 1 : 0));
      }
      L *= 0.04 + 0.96 * q;
    }
    return L;
  };
  // 相手が、自分の場のポケモン(mySpec)より先に動く見込み(型の見込み・振り方・スカーフの割合から)。{p, tie, scarf}
  P.speedOdds = function (m, mySpec, field, post) {
    post = post || this.setPosterior(m); if (!post) return null;
    const D = this.D, F = field || {}, my = this.K.speed(mySpec, F, F.meConds || {});
    let p = 0, tie = 0, sc = 0;
    for (const {set: k, p: pk} of post) {
      const form = D.species[m.species].mega ? m.species : (k.mega && D.species[k.mega] && m.canMega !== false ? k.mega : m.species);
      const sd = D.species[form];
      for (const c of this.speedCands(m, k, form)) {
        const v = this.K.speed({species: form, nature: c.nature, sp: {spe: c.spe}, boosts: m.boosts || {}, status: m.status || '', item: c.scarf ? 'choicescarf' : null, ability: m.abilityNow || (sd.mega ? sd.ab[0] : m.ability || null)}, F, F.opConds || {});
        const w = pk * c.w;
        if (v === my) tie += w; else if (F.trickroom ? v < my : v > my) p += w;
        if (c.scarf) sc += w;
      }
    }
    return {p, tie, scarf: sc, my};
  };
  // 型の見込みのいちばん高い型の、いちばん多い振り方(記録からの絞り込みがないときに計算に使う)。今の姿に合う型だけ
  P.guessSet = function (m, post) {
    post = post || this.setPosterior(m); if (!post || !post.length) return null;
    const D = this.D, s = D.species[m.species];
    const fit = post.filter(x => (s.mega ? x.set.mega === m.species : true));
    const top = fit[0]; if (!top || top.p < 0.5) return null;
    const sp0 = (top.set.spreads || []).find(x => D.natures[x[0]]);
    if (!sp0) return null;
    // メガシンカする型の振り方は、メガシンカ後の姿の振り方(元の姿で計算するときも同じ振り方)
    const v = sp0[1];
    return {nature: sp0[0], sp: {hp: v[0], atk: v[1], def: v[2], spa: v[3], spd: v[4], spe: v[5]}};
  };
  // 技ごとの「この相手が持っていそうな割合」(型の見込みで重みをつけた、その型での使用率)
  P.moveOdds = function (m, post) {
    post = post || this.setPosterior(m); if (!post) return null;
    const o = {};
    for (const {set: k, p} of post) for (const [x, c] of k.moves) o[x] = (o[x] || 0) + p * c / k.n;
    return o;
  };
  P.likelyMega = function (species) {
    const D = this.D, s = D.species[species]; if (!s || s.mega) return null;
    // 型のデータがあれば、メガシンカした型の割合(メガストーンは必ず見えるので、見えた持ち物の割合だけだと多く出すぎる)
    const sets = this.setsOf(species);
    if (sets && sets.length) {
      const tot = sets.reduce((a, k) => a + k.n, 0), megas = sets.filter(k => k.mega && D.species[k.mega]);
      if (!megas.length) return null;
      const best = megas.reduce((a, b) => (b.n > a.n ? b : a));
      return {to: best.mega, stone: D.species[best.mega].stone || this.K.stoneOf(best.mega), p: megas.reduce((a, k) => a + k.n, 0) / tot};
    }
    const opts = this.megaOptions(s.base); if (!opts.length) return null;
    const u = D.usage ? D.usage[s.base] : null;
    let best = null, tot = 0;
    if (u && u.nItem) for (const [it, c] of u.items) { const o = opts.find(x => x.stone === it); if (!o) continue; tot += c; if (!best || c > best.c) best = {to: o.to, stone: o.stone, c}; }
    return best ? {to: best.to, stone: best.stone, p: tot / u.nItem} : {to: opts[0].to, stone: opts[0].stone, p: 0};
  };
  // このターンに動くときの姿(メガシンカするならメガシンカ先の種族)。しないなら null
  P.megaPlan = function (m) {
    const D = this.D, s = m && D.species[m.species];
    if (!s || s.mega || !m.canMega) return null;
    if (m.megaTo && D.species[m.megaTo]) return m.megaTo;
    const it = m.itemGone ? null : m.item;
    if (it) { const st = D.items[it]; if (!st || !st.mega) return null; return st.mega.find(x => D.species[x] && D.species[x].base === s.base) || null; }
    // 型のデータがあれば、見えた技などから見たメガシンカの型の見込み
    const post = this.setPosterior(m);
    if (post) {
      const megas = post.filter(x => x.set.mega && D.species[x.set.mega]);
      const pm = megas.reduce((a, x) => a + x.p, 0);
      return pm >= 0.5 ? megas.reduce((a, b) => (b.p > a.p ? b : a)).set.mega : null;
    }
    const lm = this.likelyMega(m.species);
    return lm && lm.p >= 0.5 ? lm.to : null;
  };
  P.form = function (m) {
    const to = this.megaPlan(m); if (!to) return m;
    const s = this.D.species[to];
    // メガシンカしたときに上がる能力(スペシャルオーダー: とくこう+1)
    const boosts = Object.assign({}, m.boosts || {}); if (s.ab[0] === 'specialorder') boosts.spa = Math.min(6, (boosts.spa || 0) + 1);
    return Object.assign({}, m, {species: to, ability: s.ab[0], abilityNow: null, typesNow: null, item: s.stone || this.K.stoneOf(to), itemGone: false, megaFrom: m.species, boosts});
  };
  P.spec = function (m) {
    // へんしんした姿(メタモン): 種族・能力値(HP以外)はうつした相手、HPは自分
    if (m.transformInto && this.D.species[m.transformInto]) {
      const own = m.set || this.stdSet(m.species), tf = m.tfSet || this.stdSet(m.transformInto), hpSp = (own.sp || {}).hp || 0;
      const r = this.spec(Object.assign({}, m, {species: m.transformInto, transformInto: null, set: {nature: tf.nature, sp: Object.assign({}, tf.sp, {hp: hpSp})}, ability: m.abilityNow || m.ability, abilityNow: m.abilityNow}));
      r.spec.hpBase = this.D.species[m.species].bs.hp; r.mx = this.K.maxHP(m.species, hpSp);
      r.cur = Math.max(0, Math.round((m.hp == null ? 1 : m.hp) * r.mx)); r.spec.curHP = Math.max(1, r.cur);
      return r;
    }
    const st = m.set || this.stdSet(m.species);
    const mx = this.K.maxHP(m.species, (st.sp || {}).hp || 0);
    const sd = this.D.species[m.species];
    // メガシンカした姿の特性は1つだけ(元の姿の特性は引き継がない)
    const spec = {species: m.species, nature: st.nature, sp: Object.assign({}, st.sp), item: m.itemGone ? null : (m.item || null),
      ability: m.abilityNow || (sd && sd.mega ? sd.ab[0] : (m.ability || null)), boosts: Object.assign({}, m.boosts || {}), status: m.status || ''};
    // 対戦中に変わったタイプ・倒れた味方の数(メガシンカした姿ではタイプの変化は消える)
    if (m.typesNow) spec.types = m.typesNow.slice();
    if (m.alliesDown) spec.alliesFainted = m.alliesDown;
    // 計算に効く状態: へんげんじざいを使った・もらいびが発動している・持ち物が分からない・かるわざが発動している
    if (m.proteanUsed) spec.proteanUsed = true;
    if (m.flashFire || (m.vol || []).includes('flashfire')) spec.flashFire = true;
    if (m.itemUnknown && !m.itemGone && !m.item) spec.itemUnknown = true;
    if (m.unburden || (m.itemGone && spec.ability === 'unburden')) spec.unburden = true;
    if (m.toxN) spec.toxN = m.toxN;
    if ((m.vol || []).includes('healblock')) spec.healBlock = true;
    // じゅうでん(次のでんき技が2倍)・メトロノームで続けて出した回数
    if ((m.vol || []).includes('charge')) spec.charged = true;
    if (m.disguiseBroken) spec.disguiseBroken = true;
    if ((m.vol || []).includes('glaiverush')) spec.glaiveRush = true;
    // スロースタート: 場に出てから5ターン(このターンを入れて)
    if (spec.ability === 'slowstart' && (m.turns_in || 1) <= 5) spec.slowStart = true;
    if (m.metroLast && spec.item === 'metronome') { spec.metroLast = m.metroLast; spec.metronomeN = m.metronomeN || 1; }
    spec.curHP = Math.max(1, Math.round((m.hp == null ? 1 : m.hp) * mx));
    return {spec, mx, cur: Math.max(0, Math.round((m.hp == null ? 1 : m.hp) * mx)), vol: (m.vol || []).slice()};
  };
  P.ok = function (m) { return !!(m && this.D.species[m.species]); };
  // メガシンカなどで姿が変わったとき、HPの割合と能力変化を引き継ぐ
  P.carry = function (from, to) {
    to.spec.boosts = Object.assign({}, from.spec.boosts || {});
    to.cur = Math.round(from.cur / from.mx * to.mx); to.spec.curHP = Math.max(1, to.cur);
    return to;
  };
  // 相手が使いそうな攻撃技: 見えた技 + 足りない分はよく使われる技
  P.likelyMoves = function (m) {
    const D = this.D, dmg = x => D.moves[x] && D.moves[x].cat !== 'Status';
    // こだわり系の持ち物で技が固定されている相手は、その技だけ
    if (m.locked && D.moves[m.locked]) return dmg(m.locked) ? [m.locked] : [];
    // blocked: 今は使えない技(であいがしらは出てすぐだけ、など。アプリが技の条件から決める)
    const bl = new Set(m.blocked || []);
    // かいふくふうじ(サイコノイズ)のあいだは、回復する技(吸収技も)が出せない
    if ((m.vol || []).includes('healblock')) for (const [id, mv] of Object.entries(D.moves)) if ((mv.flags || []).includes('heal')) bl.add(id);
    const out = (m.moves || []).filter(x => dmg(x) && !bl.has(x));
    const s = D.species[m.species], u = D.usage && s ? D.usage[s.base] : null;
    if ((m.moves || []).length >= 4) return out;
    // 足りない分: 型のデータがあれば、見えた技から見た型で持っていそうな順(物理のガブリアスに特殊技を足さない、など)
    const odds = this.moveOdds(m);
    const order = odds ? Object.keys(odds).sort((a, b) => odds[b] - odds[a]) : (u ? u.moves.map(x => x[0]) : []);
    for (const k of order) { if (out.length >= 4) break; if (dmg(k) && !out.includes(k) && !bl.has(k)) out.push(k); }
    return out;
  };
  // ---- ダメージの分布 ----
  // rolls の結果を [[ダメージ, 割合]...] に(16通りの乱数は同じ割合、連続技は合計の分布)
  const distOf = r => r.dist ? r.dist : r.exact ? r.list.map(v => [v, 1 / r.list.length]) : [[r.min, 0.5], [r.max, 0.5]];
  const meanOf = r => distOf(r).reduce((a, [v, p]) => a + v * p, 0);
  const koOf = (r, cur) => cur <= 0 ? 1 : distOf(r).reduce((a, [v, p]) => a + (v >= cur ? p : 0), 0);
  // 2回の攻撃(乱数はそれぞれ)で倒す割合
  const ko2Of = (r, cur) => { const d = distOf(r); let k = 0; for (const [a, p] of d) for (const [b, q] of d) if (a + b >= cur) k += p * q; return k; };
  CalcFeat.distOf = distOf; CalcFeat.meanOf = meanOf; CalcFeat.koOf = koOf;
  // 急所に当たりやすい技(Showdownのデータに critRatio があればそれ)
  const HIGH_CRIT = new Set(['aeroblast', 'attackorder', 'crabhammer', 'esperwing', 'ivycudgel', 'nightslash', 'poisontail', 'razorleaf', 'shadowclaw',
    'slash', 'snipeshot', 'spacialrend', 'aircutter', 'aquacutter', 'blazekick', 'crosschop', 'crosspoison', 'drillrun', 'karatechop', 'leafblade',
    'psychocut', 'razorwind', 'skyattack', 'stoneedge', 'triplearrows']);
  // 命中率(ノーガード・ふくがん・はりきり・こうかくレンズ・天気の かみなり/ぼうふう/ふぶき・命中と回避の能力変化)
  P.accOf = function (att, def, mid, field) {
    const m = this.D.moves[mid]; if (!m) return 1;
    const aab = this.K.abilityId(att.spec), dab = this.K.abilityId(def.spec);
    if (aab === 'noguard' || dab === 'noguard') return 1;
    // ブレイブチャージのあとの相手には必ず当たる
    if (def.spec.glaiveRush) return 1;
    let acc = m.acc;
    if (acc === true || !acc || acc >= 101) return 1;
    // 一撃必殺: 命中・回避の能力変化は効かない。ぜったいれいどは こおりタイプ以外が使うと20%
    if ((m.fx || {}).ohko) return mid === 'sheercold' && !(att.spec.types || (this.D.species[att.spec.species] || {}).types || []).includes('Ice') ? 0.2 : acc / 100;
    const w = (field || {}).weather;
    if (mid === 'thunder' || mid === 'hurricane') { if (w === 'raindance') return 1; if (w === 'sunnyday') acc = 50; }
    if (mid === 'blizzard' && (w === 'snowscape' || w === 'snow')) return 1;
    // Showdownと同じ整数の計算: 命中の補正(4096分の…)をまとめて掛ける → 能力変化 → 100分の(命中)
    const brk = ['moldbreaker', 'teravolt', 'turboblaze'].includes(aab);
    const tr = x => Math.trunc(x);
    let chain = 4096;
    const mod = n => { chain = (chain * n + 2048) >> 12; };
    // じゅうりょく(5/3倍)
    if ((field || {}).gravity) mod(6840);
    // 受ける側の特性: すながくれ(すなあらし)・ゆきがくれ(ゆき)は0.8倍、ちどりあし(こんらん中)は0.5倍
    if (!brk && ((dab === 'sandveil' && w === 'sandstorm') || (dab === 'snowcloak' && (w === 'snowscape' || w === 'snow')))) mod(3277);
    if (!brk && dab === 'tangledfeet' && (def.vol || []).includes('confusion')) mod(2048);
    // 使う側の特性: ふくがん 1.3倍、はりきり(物理技) 0.8倍
    if (aab === 'compoundeyes') mod(5325);
    if (aab === 'hustle' && m.cat === 'Physical') mod(3277);
    // 持ち物: ひかりのこな・のんきのおこう(相手)0.9倍、こうかくレンズ 1.1倍、フォーカスレンズ(相手より後に動くとき)1.2倍
    if (def.spec.item === 'brightpowder' || def.spec.item === 'laxincense') mod(3686);
    if (att.spec.item === 'widelens') mod(4505);
    if (att.spec.item === 'zoomlens' && att.spec.movesFirst === false) mod(4915);
    let a = chain === 4096 ? acc : tr((tr(acc * chain) + 2047) / 4096);
    // 命中・回避の能力変化: てんねん(使う側)は相手の回避を、てんねん(受ける側)は使う側の命中を見ない。
    // するどいめ・しんがん・はっこうは、相手の回避の変化を見ない
    const accB = dab === 'unaware' && !brk ? 0 : ((att.spec.boosts || {}).accuracy || 0);
    let evaB = aab === 'unaware' ? 0 : ((def.spec.boosts || {}).evasion || 0);
    if (aab === 'keeneye' || aab === 'mindseye' || aab === 'illuminate') evaB = 0;
    const st = Math.max(-6, Math.min(6, accB - evaB));
    if (st > 0) a = tr(a * (3 + st) / 3); else if (st < 0) a = tr(a * 3 / (3 - st));
    a = a / 100;
    return Math.min(1, a);
  };
  // 急所に当たる確率(必ず急所の技は、計算機がもう急所で計算しているので0)
  P.critOf = function (att, def, mid) {
    const m = this.D.moves[mid]; if (!m || m.cat === 'Status' || (m.fx || {}).crit) return 0;
    const dab = this.K.abilityId(def.spec), aab = this.K.abilityId(att.spec);
    if ((dab === 'shellarmor' || dab === 'battlearmor') && !['moldbreaker', 'teravolt', 'turboblaze'].includes(aab)) return 0;
    // ひとでなし: どく・もうどくの相手には必ず急所(計算機がもう急所で計算している)
    if (aab === 'merciless' && (def.spec.status === 'psn' || def.spec.status === 'tox')) return 0;
    let stage = (m.fx && m.fx.cr ? m.fx.cr - 1 : HIGH_CRIT.has(mid) ? 1 : 0);
    // きあいだめ: 急所ランク+2
    if ((att.vol || []).includes('focusenergy')) stage += 2;
    if (this.K.abilityId(att.spec) === 'superluck') stage++;
    if (att.spec.item === 'scopelens' || att.spec.item === 'razorclaw') stage++;
    return [1 / 24, 1 / 8, 1 / 2, 1][Math.min(3, stage)];
  };
  // 満タンから1回では倒れない(きあいのタスキ・がんじょう。連続技と、がんじょうへの かたやぶりは別)
  P.survives = function (att, def, mid, cur) {
    if ((cur == null ? def.cur : cur) < def.mx || this.K.multiHit(mid, att.spec)) return false;
    if (def.spec.item === 'focussash') return true;
    return this.K.abilityId(def.spec) === 'sturdy' && !['moldbreaker', 'teravolt', 'turboblaze'].includes(this.K.abilityId(att.spec));
  };
  // 1回の攻撃: 最大HPに対する割合 [最小, 最大]、今のHPを削りきる割合(命中・急所・タスキも入れる)と、2回で倒す割合
  P.hit = function (att, def, mid, field, attackerIsMe) {
    const r = this.K.rolls(att.spec, def.spec, mid, false, field, attackerIsMe);
    if (!r) return null;
    const cur = def.cur, acc = this.prioBlocked(att, def, mid, field) ? 0 : this.accOf(att, def, mid, field), pc = this.critOf(att, def, mid);
    let ko = koOf(r, cur);
    if (pc > 0 && ko < 1) { const rc = this.K.rolls(att.spec, def.spec, mid, true, field, attackerIsMe); if (rc) ko = (1 - pc) * ko + pc * koOf(rc, cur); }
    if (this.survives(att, def, mid)) ko = 0;
    // いかりのまえば: 今のHPの半分(HPが1のときだけ倒せる)
    if (r.halfCur) { const v = Math.max(1, Math.floor(cur / 2)); return {min: v / def.mx * 100, max: v / def.mx * 100, mean: v / def.mx * 100, ko: acc * (cur <= 1 ? 1 : 0), ko2: acc * acc * (cur <= 2 ? 1 : 0), acc}; }
    const ko2 = ko2Of(r, cur);
    return {min: r.min / def.mx * 100, max: r.max / def.mx * 100, mean: meanOf(r) / def.mx * 100, ko: acc * ko, ko2: acc * acc * ko2, acc};
  };
  // ---- 何発で倒せるか(画面に出す見立て。学習の特徴量には使わない) ----
  const BREAK_AB = new Set(['moldbreaker', 'teravolt', 'turboblaze']);
  const RESIST_BERRY = {occaberry: 'Fire', passhoberry: 'Water', wacanberry: 'Electric', rindoberry: 'Grass', yacheberry: 'Ice', chopleberry: 'Fighting',
    kebiaberry: 'Poison', shucaberry: 'Ground', cobaberry: 'Flying', payapaberry: 'Psychic', tangaberry: 'Bug', chartiberry: 'Rock', kasibberry: 'Ghost',
    habanberry: 'Dragon', colburberry: 'Dark', babiriberry: 'Steel', roseliberry: 'Fairy', chilanberry: 'Normal'};
  // 倒せるかに関わる持ち物(ほかの持ち物は「関係なし」にまとめる)
  const KO_ITEMS = new Set(['focussash', 'focusband', 'sitrusberry', 'leftovers', 'blacksludge', 'assaultvest', 'airballoon', 'eviolite'].concat(Object.keys(RESIST_BERRY)));
  // 受ける側の今のHPで威力・ダメージが変わる技(HPごとに計算し直す)
  const HP_DEP = new Set(['brine', 'hardpress', 'crushgrip', 'wringout', 'superfang', 'ruination', 'naturesmadness']);
  const NO_DROP_AB = new Set(['clearbody', 'whitesmoke', 'fullmetalbody']);
  CalcFeat.RESIST_BERRY = RESIST_BERRY; CalcFeat.KO_ITEMS = KO_ITEMS;
  const clampB = v => Math.max(-6, Math.min(6, v));
  // 能力変化を足す(あまのじゃくは逆、たんじゅんは2倍)。lower: 相手から下げられる(クリアボディ・クリアチャームで防ぐ)
  const addBoosts = (spec, b, ab, lower) => {
    if (!b) return spec;
    if (lower && (NO_DROP_AB.has(ab) || spec.item === 'clearamulet')) { const up = {}; for (const [k, v] of Object.entries(b)) if (v > 0) up[k] = v; b = up; }
    const bo = Object.assign({}, spec.boosts || {});
    for (const [k, v] of Object.entries(b)) bo[k] = clampB((bo[k] || 0) + v * (ab === 'contrary' ? -1 : ab === 'simple' ? 2 : 1));
    return Object.assign({}, spec, {boosts: bo});
  };
  // ターンの終わりのHPの増減(rules.js の eotHP0 と同じ順・同じ量)。X: {spec, mx, vol}、toxN: もうどくの回数
  P.eotOf = function (X, field, toxN) {
    const sp = X.spec, mx = X.mx, ab = this.K.abilityId(sp), it = sp.item, mg = ab === 'magicguard', fl = Math.floor;
    const t = sp.types || (this.D.species[sp.species] || {}).types || [], vol = X.vol || [], w = (field || {}).weather, ev = [];
    if (w === 'sandstorm' && !mg && !t.some(x => x === 'Rock' || x === 'Ground' || x === 'Steel') && !['overcoat', 'sandveil', 'sandrush', 'sandforce'].includes(ab) && it !== 'safetygoggles') ev.push(['すなあらし', -Math.max(1, fl(mx / 16))]);
    if (w === 'sunnyday' && (ab === 'dryskin' || ab === 'solarpower') && !mg) ev.push([ab === 'dryskin' ? 'かんそうはだ' : 'サンパワー', -Math.max(1, fl(mx / 8))]);
    if (w === 'raindance' && ab === 'dryskin') ev.push(['かんそうはだ', fl(mx / 8)]);
    if (w === 'raindance' && ab === 'raindish') ev.push(['あめうけざら', fl(mx / 16)]);
    if ((w === 'snowscape' || w === 'snow') && ab === 'icebody') ev.push(['アイスボディ', fl(mx / 16)]);
    if ((field || {}).terrain === 'grassyterrain' && this.grounded(X, field)) ev.push(['グラスフィールド', Math.max(1, fl(mx / 16))]);
    if (it === 'leftovers') ev.push(['たべのこし', Math.max(1, fl(mx / 16))]);
    if (it === 'blacksludge') ev.push(t.includes('Poison') ? ['くろいヘドロ', Math.max(1, fl(mx / 16))] : mg ? null : ['くろいヘドロ', -Math.max(1, fl(mx / 8))]);
    if (vol.includes('leechseed') && !mg) ev.push(['やどりぎのタネ', -Math.max(1, fl(mx / 8))]);
    if (sp.status === 'psn' || sp.status === 'tox') {
      if (ab === 'poisonheal') ev.push(['ポイズンヒール', fl(mx / 8)]);
      else if (!mg) ev.push(sp.status === 'psn' ? ['どく', -Math.max(1, fl(mx / 8))] : ['もうどく', -Math.max(1, fl(mx / 16)) * Math.min(15, (toxN || 0) + 1)]);
    }
    if (sp.status === 'brn' && !mg) ev.push(['やけど', -Math.max(1, fl(mx / (ab === 'heatproof' ? 32 : 16)))]);
    if (vol.includes('curse') && !mg) ev.push(['のろい', -Math.max(1, fl(mx / 4))]);
    if (vol.includes('saltcure') && !mg) ev.push(['しおづけ', -Math.max(1, fl(mx / (t.includes('Water') || t.includes('Steel') ? 4 : 8)))]);
    if (vol.includes('partiallytrapped') && !mg) ev.push(['バインド', -Math.max(1, fl(mx / 8))]);
    const out = ev.filter(Boolean);
    return sp.healBlock || vol.includes('healblock') ? out.filter(e => e[1] < 0) : out;
  };
  // 1回使うごとの、使う側・受ける側の能力変化(りゅうせいぐんの とくこう-2、ほのおのムチの ぼうぎょ-1、じきゅうりょく など)
  P.afterUse = function (att, def, mid, hits, mtype) {
    const m = this.D.moves[mid] || {}, mt = mtype || m.type, aab = this.K.abilityId(att), dab = this.K.abilityId(def), fx = m.fx || {};
    let A = addBoosts(att, m.selfBoost, aab, false), Df = def;
    const sheer = aab === 'sheerforce', shield = dab === 'shielddust' || def.item === 'covertcloak';
    for (const s of fx.sec || []) {
      if (!(s.c >= 100) || sheer) continue;
      if (s.sb) A = addBoosts(A, s.sb, aab, false);
      if (s.b && !shield) Df = addBoosts(Df, s.b, dab, true);
    }
    const n = Math.max(1, hits || 1);
    if (dab === 'stamina') Df = addBoosts(Df, {def: n}, dab, false);
    if (dab === 'weakarmor' && m.cat === 'Physical') Df = addBoosts(Df, {def: -n, spe: 2 * n}, dab, false);
    if (dab === 'watercompaction' && mt === 'Water') Df = addBoosts(Df, {def: 2 * n}, dab, false);
    return [A, Df];
  };
  // 1〜maxN回の攻撃で倒す確率。att / def は spec() の形({spec, mx, cur, vol})
  //   返り値 {p: [1回までに倒す確率, 2回まで, ...](急所・命中・持ち物・特性・ターンの終わりを入れる),
  //           base: [同じ。ただし急所なし・必ず当たる](「確定2発」などの言い方に使う), notes: [入れたもの], acc, pc}
  //   opt: {maxN, eot(ターンの終わりを入れるか。既定は入れる), bp(状況で決まる威力)}
  P.nhko = function (att, def, mid, field, attackerIsMe, opt) {
    opt = opt || {};
    const K = this.K, D = this.D, m = D.moves[mid];
    if (!m || m.cat === 'Status' || !att || !def) return null;
    const N = Math.max(1, Math.min(6, opt.maxN || 4)), mx = def.mx, cur0 = Math.max(0, Math.min(mx, def.cur));
    if (cur0 <= 0) return {p: Array(N).fill(1), base: Array(N).fill(1), notes: [], acc: 1, pc: 0};
    const aab = K.abilityId(att.spec), dab = K.abilityId(def.spec), brk = BREAK_AB.has(aab), mh = K.multiHit(mid, att.spec);
    const acc = this.prioBlocked(att, def, mid, field) ? 0 : this.accOf(att, def, mid, field), pc = this.critOf(att, def, mid);
    const notes = new Set();
    // 何回目に使うかの姿(能力変化・持ち物・HPで変わる分)
    const mt = this.moveTypeOf(att, mid, field) || m.type;
    const eff = this._eff(mt, def.spec.types || (D.species[def.spec.species] || {}).types || []);
    const steps = [];
    let A = att.spec, Df = def.spec;
    const hitsGuess = mh ? (mh.skill ? mh.max : Math.round(Object.entries(mh.probs).reduce((a, [k, v]) => a + k * v, 0))) : 1;
    for (let k = 0; k < N; k++) {
      steps.push({A, Df});
      [A, Df] = this.afterUse(A, Df, mid, hitsGuess, mt);
      if ((m.selfBoost || (m.fx || {}).sec) && JSON.stringify(A.boosts) !== JSON.stringify(steps[k].A.boosts)) notes.add('使う側の能力変化');
      if (JSON.stringify(Df.boosts) !== JSON.stringify(steps[k].Df.boosts)) notes.add('受ける側の能力変化');
      // 2回目からの受ける側: 満タンでない(マルチスケイルなし)、半減きのみ・ふうせんは使った、ばけのかわは破れた、はたきおとしたあとは持ち物なし
      Df = Object.assign({}, Df);
      const it = Df.item, rb = RESIST_BERRY[it];
      if (rb && rb === mt && (eff >= 2 || it === 'chilanberry')) { Df.item = null; notes.add('半減きのみは1回目だけ'); }
      if (it === 'airballoon' && mt !== 'Ground') Df.item = null;
      if (mid === 'knockoff' && it && dab !== 'stickyhold' && !(D.items[it] || {}).mega) { Df.item = null; Df.itemUnknown = false; }
      if (Df.species === 'mimikyu' && dab === 'disguise' && !brk) { Df.disguiseBroken = true; notes.add('ばけのかわ'); }
      Df.curHP = Math.max(1, Math.min(Df.curHP || mx, mx - 1));
      if (att.spec.item === 'metronome') A = Object.assign({}, A, {metroLast: mid, metronomeN: A.metroLast === mid ? (A.metronomeN || 1) + 1 : 1});
      if (A.charged && mt === 'Electric') A = Object.assign({}, A, {charged: false});
    }
    if (dab === 'multiscale' && !brk && cur0 === mx) notes.add('マルチスケイルは満タンのときだけ');
    // k回目・HP h の1回分のダメージの分布 [[ダメージ, 割合]](急所・はずれも入れる)
    const memo = new Map();
    const hitDist = (k, h, full) => {
      const s = steps[k], dep = HP_DEP.has(mid), key = k + '|' + (dep ? h : '') + '|' + (full ? 1 : 0);
      if (memo.has(key)) return memo.get(key);
      let Dk = s.Df;
      if (dep) Dk = Object.assign({}, Dk, {curHP: Math.max(1, h)});
      else if (k > 0) Dk = Object.assign({}, Dk, {curHP: Math.max(1, Math.min(h, mx - 1))});
      const r = K.rolls(s.A, Dk, mid, false, field, attackerIsMe, opt.bp);
      if (!r) { memo.set(key, null); return null; }
      const d = new Map();
      const put = (rr, w) => { for (const [v, q] of distOf(rr)) d.set(v, (d.get(v) || 0) + q * w); };
      const a = full ? acc : 1, c = full ? pc : 0;
      put(r, a * (1 - c));
      if (c > 0) { const rc = K.rolls(s.A, Dk, mid, true, field, attackerIsMe, opt.bp); put(rc || r, a * c); }
      if (a < 1) d.set(0, (d.get(0) || 0) + (1 - a));
      const out = [...d.entries()];
      memo.set(key, out); return out;
    };
    // タスキ・がんじょう(満タンから1回は耐える。連続技・かたやぶりのがんじょうは別)、きあいのハチマキ(10%で耐える)、オボンのみ
    const item0 = def.spec.item, multi = !!mh;
    const sash = item0 === 'focussash' && !multi, sturdy = dab === 'sturdy' && !brk && !multi, band = item0 === 'focusband', sitrus = item0 === 'sitrusberry';
    const hb = def.spec.healBlock || (def.vol || []).includes('healblock');
    if (sash) notes.add('きあいのタスキ'); if (sturdy) notes.add('がんじょう'); if (band) notes.add('きあいのハチマキ'); if (sitrus) notes.add('オボンのみ');
    const useEot = opt.eot !== false;
    const run = full => {
      // 状態: HP・オボンを使ったか・タスキが残っているか
      let st = new Map([[cur0 + '|0|' + (sash ? 1 : 0), 1]]), ko = 0, toxN = def.spec.toxN || 0;
      const p = [];
      for (let k = 0; k < N; k++) {
        const nx = new Map(), add = (h, su, sa, w) => { const kk = h + '|' + su + '|' + sa; nx.set(kk, (nx.get(kk) || 0) + w); };
        for (const [kk, w] of st) {
          const [h, su, sa] = kk.split('|').map(Number);
          const dist = hitDist(k, h, full);
          if (!dist) return null;
          for (const [dm, q] of dist) {
            let pw = w * q, hh = h, u = su, s2 = sa;
            if (dm >= hh) {
              if (hh === mx && (s2 || sturdy) && dm > 0) { hh = 1; s2 = 0; }
              else if (band) { ko += pw * 0.9; pw *= 0.1; hh = 1; }
              else { ko += pw; continue; }
            } else hh -= dm;
            if (!u && sitrus && !hb && hh <= mx / 2) { hh = Math.min(mx, hh + Math.floor(mx / 4)); u = 1; }
            add(hh, u, s2, pw);
          }
        }
        p.push(Math.min(1, ko));
        // ターンの終わり(次の攻撃の前): ここで倒れた分は、次の回の「倒した」に入る
        if (k < N - 1 && useEot) {
          const ev = this.eotOf(Object.assign({}, def, {spec: steps[Math.min(k + 1, N - 1)].Df}), field, toxN);
          if (ev.length) {
            ev.forEach(e => notes.add(e[0]));
            const nx2 = new Map();
            for (const [kk, w] of nx) {
              let [h, u, s2] = kk.split('|').map(Number), dead = false;
              for (const [, dv] of ev) { h = Math.min(mx, h + dv); if (h <= 0) { dead = true; break; } if (!u && sitrus && !hb && h <= mx / 2) { h = Math.min(mx, h + Math.floor(mx / 4)); u = 1; } }
              if (dead) { ko += w; continue; }
              const k2 = h + '|' + u + '|' + s2; nx2.set(k2, (nx2.get(k2) || 0) + w);
            }
            st = nx2; toxN++; continue;
          }
        }
        if (def.spec.status === 'tox') toxN++;
        st = nx;
      }
      return p;
    };
    const base = run(false), p = run(true);
    if (!base || !p) return null;
    if (acc < 1) notes.add('命中'); if (pc > 0) notes.add('急所');
    return {p, base, notes: [...notes], acc, pc, ohko: !!(m.fx || {}).ohko};
  };
  // 持ち物の見込みで重みづけ: odds [[持ち物|null, 割合], ...](倒せるかに関わる持ち物だけ。ほかは null にまとめる)
  P.nhkoMix = function (att, def, mid, field, attackerIsMe, opt, odds) {
    if (!odds || odds.length <= 1) {
      const it = odds && odds[0] ? odds[0][0] : undefined;
      const d1 = it === undefined ? def : Object.assign({}, def, {spec: Object.assign({}, def.spec, {item: it, itemUnknown: false})});
      const r = this.nhko(att, d1, mid, field, attackerIsMe, opt); if (r) r.items = it === undefined ? null : [[it, 1]]; return r;
    }
    let out = null; const per = [];
    for (const [it, w] of odds) {
      if (!(w > 0)) continue;
      const d1 = Object.assign({}, def, {spec: Object.assign({}, def.spec, {item: it, itemUnknown: !it})});
      const r = this.nhko(att, d1, mid, field, attackerIsMe, opt); if (!r) continue;
      per.push({item: it, w, r});
      if (!out) out = {p: r.p.map(() => 0), base: r.base.map(() => 0), notes: new Set(), acc: r.acc, pc: r.pc, ohko: r.ohko, wsum: 0};
      r.p.forEach((v, i) => { out.p[i] += v * w; }); r.base.forEach((v, i) => { out.base[i] += v * w; });
      r.notes.forEach(x => out.notes.add(x)); out.wsum += w;
    }
    if (!out) return null;
    out.p = out.p.map(v => v / out.wsum); out.base = out.base.map(v => v / out.wsum); out.notes = [...out.notes];
    out.items = per.map(x => [x.item, x.w / out.wsum]); out.per = per;
    return out;
  };
  // 相手の持ち物の見込み(倒せるかに関わる持ち物だけ)。m: {species, item, itemGone, moves, ability, canMega, ...}
  P.itemOddsOf = function (m) {
    const D = this.D, s = m && D.species[m.species];
    if (!s) return null;
    if (m.itemGone) return [[null, 1]];
    if (m.item) return [[KO_ITEMS.has(m.item) ? m.item : null, 1]];
    if (s.mega) return [[null, 1]];
    const acc = new Map(), addI = (k, v) => { const kk = KO_ITEMS.has(k) ? k : null; acc.set(kk, (acc.get(kk) || 0) + v); };
    const post = this.setPosterior(m);
    if (post && post.length) for (const {set, p} of post) { if (set.mega || !set.nItem) { addI(null, p); continue; } let t = 0; for (const [k, n] of set.items || []) { addI(k, p * n / set.nItem); t += n / set.nItem; } if (t < 1) addI(null, p * (1 - t)); }
    else { const u = (D.usage || {})[s.base || m.species]; if (!u || !u.items || !u.nItem) return null; let t = 0; for (const [k, n] of u.items) { addI(k, n / u.nItem); t += n / u.nItem; } if (t < 1) addI(null, 1 - t); }
    // 5%未満の持ち物は「関係なし」にまとめる
    const out = []; let rest = 0;
    for (const [k, v] of acc) { if (k && v < 0.05) rest += v; else if (k) out.push([k, v]); else rest += v; }
    if (rest > 0) out.push([null, rest]);
    const z = out.reduce((a, x) => a + x[1], 0) || 1;
    return out.map(([k, v]) => [k, v / z]).sort((a, b) => b[1] - a[1]);
  };
  // 「確定2発」「乱数1発(43%)」の言い方。r: nhko の結果
  const pctKo = v => v >= 0.995 ? '99%' : v < 0.01 ? '1%未満' : Math.round(v * 100) + '%';
  CalcFeat.koLabel = function (r) {
    if (!r) return '';
    const b = r.base, n = b.length;
    if (r.ohko) return b[0] > 0 ? '一撃必殺' : '';
    for (let k = 0; k < n; k++) {
      if (b[k] >= 0.9995) return `確定${k + 1}発`;
      if (b[k] > 0.0005) return `乱数${k + 1}発(${pctKo(b[k])})` + (k + 1 < n && b[k + 1] >= 0.9995 ? `・確定${k + 2}発` : '');
    }
    return '';
  };
  CalcFeat.pctKo = pctKo;
  // 行動の優先度(グラススライダーはグラスフィールドで+1、はやてのつばさは満タンのときひこう技+1、いたずらごころは変化技+1、ヒーリングシフトは回復技+3)
  // 技の本当のタイプ(rules.js の moveType と同じ決め方。X は spec() の形)
  const ATE = {pixilate: 'Fairy', aerilate: 'Flying', refrigerate: 'Ice', galvanize: 'Electric', dragonize: 'Dragon'};
  P.moveTypeOf = function (X, mid, field) {
    const m = this.D.moves[mid]; if (!m) return null;
    const sp = X.spec || X, ab = this.K.abilityId(sp), f = field || {};
    let t = m.type;
    if (mid === 'weatherball') {
      let w = ab === 'megasol' ? 'sunnyday' : f.weather === 'snow' ? 'snowscape' : f.weather === 'sand' ? 'sandstorm' : f.weather;
      if ((w === 'sunnyday' || w === 'raindance') && ab !== 'megasol' && sp.item === 'utilityumbrella') w = null;
      t = {sunnyday: 'Fire', raindance: 'Water', sandstorm: 'Rock', snowscape: 'Ice'}[w] || t;
    } else if (mid === 'terrainpulse' && f.terrain && this.grounded(X.spec ? X : {spec: sp}, f)) {
      t = {electricterrain: 'Electric', grassyterrain: 'Grass', mistyterrain: 'Fairy', psychicterrain: 'Psychic'}[f.terrain] || t;
    } else if (mid === 'ragingbull') {
      t = {taurospaldeacombat: 'Fighting', taurospaldeablaze: 'Fire', taurospaldeaaqua: 'Water'}[sp.species] || t;
    } else if (mid === 'aurawheel' && sp.species === 'morpekohangry') t = 'Dark';
    if (ab === 'normalize') t = 'Normal';
    else if (ATE[ab] && t === 'Normal' && mid !== 'weatherball' && mid !== 'terrainpulse') t = ATE[ab];
    else if (ab === 'liquidvoice' && (m.fx || {}).sound) t = 'Water';
    return t;
  };
  P.grounded = function (X, field) {
    if ((field || {}).gravity) return true;
    const t = X.spec.types || (this.D.species[X.spec.species] || {}).types || [];
    return !t.includes('Flying') && this.K.abilityId(X.spec) !== 'levitate' && X.spec.item !== 'airballoon';
  };
  P.prioOf = function (X, mid, field) {
    const m = this.D.moves[mid]; if (!m) return 0;
    let p = m.pri || 0;
    const ab = this.K.abilityId(X.spec);
    if (mid === 'grassyglide' && (field || {}).terrain === 'grassyterrain' && this.grounded(X, field)) p += 1;
    if (ab === 'galewings' && m.type === 'Flying' && X.cur >= X.mx) p += 1;
    if (ab === 'prankster' && m.cat === 'Status') p += 1;
    if (ab === 'triage' && (m.heal || (m.fx || {}).drain)) p += 3;
    return p;
  };
  // 先制技が防がれる(サイコフィールドで地面にいる相手・ビビッドボディ・じょおうのいげん・テイルアーマー。かたやぶりなどは特性を無視)
  const PRIO_BLOCK = new Set(['dazzling', 'queenlymajesty', 'armortail']), BREAKER = new Set(['moldbreaker', 'teravolt', 'turboblaze']);
  P.prioBlocked = function (X, Y, mid, field) {
    const m = this.D.moves[mid]; if (!m || m.target === 'self' || m.target === 'foeSide' || this.prioOf(X, mid, field) <= 0) return false;
    if ((field || {}).terrain === 'psychicterrain' && this.grounded(Y, field)) return true;
    return PRIO_BLOCK.has(this.K.abilityId(Y.spec)) && !BREAKER.has(this.K.abilityId(X.spec));
  };
  P.order = function (a, b, field, aConds, bConds, priA, priB) {
    if (priA !== priB) return priA > priB ? 1 : 0;
    const sa = this.K.speed(a.spec, field, aConds), sb = this.K.speed(b.spec, field, bConds);
    if (sa === sb) return 0.5;
    return (field.trickroom ? sa < sb : sa > sb) ? 1 : 0;
  };
  // 出てきたときの設置技のダメージ(最大HPの%)。マジックガードは受けない、まきびしは浮いているポケモン(ひこう・ふゆう・ふうせん)には効かない
  P.hazard = function (m, conds) {
    const sd = this.D.species[m.species], t = m.typesNow || sd.types;
    const ab = m.abilityNow || (sd.mega ? sd.ab[0] : m.ability) || (new Set(sd.ab).size === 1 ? sd.ab[0] : null);
    if (ab === 'magicguard') return 0;
    let h = 0;
    if (conds.stealthrock) h += 12.5 * this._eff('Rock', t);
    if (conds.spikes && !t.includes('Flying') && ab !== 'levitate' && m.item !== 'airballoon') h += [0, 12.5, 100 / 6, 25][Math.min(3, conds.spikes)];
    return h;
  };
  // 交代で出てきた直後の姿: 能力変化はなし(ねばねばネットがあれば、浮いていないポケモンは素早さ-1)、設置技のダメージを引いたHP
  P.switchIn = function (b, conds) {
    const B = this.spec(b); B.spec.boosts = {};
    const hz = this.hazard(b, conds) / 100 * B.mx;
    if (conds.stickyweb && this.grounded(B, {})) {
      const ab = this.K.abilityId(B.spec);
      if (ab !== 'clearbody' && ab !== 'whitesmoke' && ab !== 'fullmetalbody') B.spec.boosts.spe = ab === 'contrary' ? 1 : ab === 'simple' ? -2 : -1;
    }
    B.hz = hz;
    if (hz > 0) { B.cur = Math.max(0, Math.round(B.cur - hz)); B.spec.curHP = Math.max(1, B.cur); }
    return B;
  };
  P._eff = function (type, defTypes) {
    let x = 1;
    for (const dt of defTypes) { const c = (this.D.types[dt] || {})[type] || 0; x *= [1, 2, 0.5, 0][c]; }
    return x;
  };

  // 場面の特徴量: {state:{...}, cands:[{...}, ...]}(cands は scn.cands と同じ順)
  P.features = function (scn) {
    const blank = () => { const o = {}; for (const k of CAND_KEYS) o[k] = NaN; return o; };
    const st = {}; for (const k of STATE_KEYS) st[k] = NaN;
    const out = {state: st, cands: scn.cands.map(blank)};
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!this.ok(me) || !this.ok(op)) return out;
    const meConds = F.meConds || {}, opConds = F.opConds || {};
    const A = this.spec(me), O = this.spec(op);
    const opMoves = this.likelyMoves(op);
    st.cf_op_known = (op.moves || []).length;
    st.cf_op_likely = opMoves.length;
    // 相手の攻撃 → 今の自分
    let ob = 0, ok = 0;
    for (const mid of opMoves) {
      const h = this.hit(O, A, mid, F, false); if (!h) continue;
      if (h.max > ob) ob = h.max;
      if (h.ko > ok) ok = h.ko;
    }
    st.cf_op_best = opMoves.length ? ob : NaN;
    st.cf_op_ko = opMoves.length ? ok : NaN;
    st.cf_op_first = this.order(O, A, F, opConds, meConds, 0, 0);
    // 自分の技 → 相手
    let mb = 0, mk = 0;
    scn.cands.forEach((c, i) => {
      const f = out.cands[i];
      if (c.kind === 'move') {
        const m = this.D.moves[c.id]; if (!m) return;
        f.cf_first = this.order(A, O, F, meConds, opConds, this.prioOf(A, c.id, F), 0);
        if (m.cat === 'Status') { f.cf_dmin = 0; f.cf_dmax = 0; f.cf_ko = 0; f.cf_2hko = 0; f.cf_kofirst = 0; return; }
        const h = this.hit(A, O, c.id, F, true); if (!h) return;
        f.cf_dmin = h.min; f.cf_dmax = h.max; f.cf_ko = h.ko; f.cf_2hko = h.ko2; f.cf_kofirst = h.ko * f.cf_first;
        if (h.max > mb) mb = h.max; if (h.ko > mk) mk = h.ko;
      } else {
        const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
        // 出てきたときの設置技のダメージを引いた残りHPで、相手の技を受ける
        const B = this.switchIn(b, meConds), hz = B.hz / B.mx * 100;
        let inMax = 0, inKo = 0;
        // はりこみ: 交代で出てきたポケモンへの攻撃は2倍
        const Os = this.K.abilityId(O.spec) === 'stakeout' ? Object.assign({}, O, {spec: Object.assign({}, O.spec, {abilityOn: true})}) : O;
        for (const mid of opMoves) {
          const h = this.hit(Os, B, mid, F, false); if (!h) continue;
          inMax = Math.max(inMax, h.max + hz);
          inKo = Math.max(inKo, B.cur <= 0 ? 1 : h.ko);
        }
        f.cf_sw_in = opMoves.length ? inMax : hz;
        f.cf_sw_in_ko = opMoves.length ? inKo : (B.cur <= 0 ? 1 : 0);
        // 次のターンに動くときは、メガシンカできるならメガシンカ後の姿(HP・ねばねばネットの素早さは出てきたときのまま)
        const bf = this.form(b);
        const BO = bf === b ? B : this.carry(B, this.spec(bf));
        let outMax = 0, outKo = 0;
        for (const mid of (b.moves || [])) {
          const m = this.D.moves[mid]; if (!m || m.cat === 'Status') continue;
          const h = this.hit(BO, O, mid, F, true); if (!h) continue;
          outMax = Math.max(outMax, h.max); outKo = Math.max(outKo, h.ko);
        }
        f.cf_sw_out = outMax; f.cf_sw_out_ko = outKo;
        f.cf_sw_first = this.order(BO, O, F, meConds, opConds, 0, 0);
      }
    });
    // 自分の今の技で一番大きいもの(交代しか選べない場面でも、場のポケモンの技で計算する)
    if (!scn.cands.some(c => c.kind === 'move')) for (const mid of (me.moves || [])) {
      const m = this.D.moves[mid]; if (!m || m.cat === 'Status') continue;
      const h = this.hit(A, O, mid, F, true); if (!h) continue; if (h.max > mb) mb = h.max; if (h.ko > mk) mk = h.ko;
    }
    st.cf_my_best = mb; st.cf_my_ko = mk;
    return out;
  };

  // ---- 選出: 自分の6匹 × 相手の6匹の総当たり ----
  // pv: {my:[Mon...6], op:[Mon...6]}。技が分からないポケモンはよく使われる技で計算する
  P.previewFeatures = function (pv) {
    const F = {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}};
    // 選出では、メガストーンを持つ(持ち物が分からなければ、メガシンカする型が多い)ポケモンはメガシンカ後の姿で比べる
    const fm = m => this.form(Object.assign({hp: 1, canMega: true}, m));
    const my = pv.my.map(m => this.ok(m) ? this.spec(fm(m)) : null);
    const op = pv.op.map(m => this.ok(m) ? this.spec(fm(m)) : null);
    const myMv = pv.my.map(m => this.ok(m) ? this.likelyMoves(m) : []);
    const opMv = pv.op.map(m => this.ok(m) ? this.likelyMoves(m) : []);
    const best = (A, B, moves, meAtt, f) => { let mx = 0; for (const mid of moves) { const h = this.hit(A, B, mid, f, meAtt); if (h && h.max > mx) mx = h.max; } return mx; };
    // 場に出ると天気・フィールドを変える特性(ひでり・あめふらし・すなおこし・ゆきふらし、〜メイカー)。どちらか片方だけなら、その2匹はその場で比べる
    const WX = {drought: 'sunnyday', drizzle: 'raindance', sandstream: 'sandstorm', snowwarning: 'snowscape'};
    const TR = {electricsurge: 'electricterrain', grassysurge: 'grassyterrain', mistysurge: 'mistyterrain', psychicsurge: 'psychicterrain'};
    const pick = (a, b, T) => { const x = a && T[this.K.abilityId(a.spec)], y = b && T[this.K.abilityId(b.spec)]; return x && y ? (x === y ? x : null) : (x || y || null); };
    const off = [], dfn = [], fast = [];
    for (let i = 0; i < my.length; i++) {
      off.push([]); dfn.push([]); fast.push([]);
      for (let j = 0; j < op.length; j++) {
        if (!my[i] || !op[j]) { off[i].push(NaN); dfn[i].push(NaN); fast[i].push(NaN); continue; }
        const w = pick(my[i], op[j], WX), t = pick(my[i], op[j], TR), f = w || t ? Object.assign({}, F, {weather: w, terrain: t}) : F;
        off[i].push(best(my[i], op[j], myMv[i], true, f));
        dfn[i].push(best(op[j], my[i], opMv[j], false, f));
        fast[i].push(this.order(my[i], op[j], f, {}, {}, 0, 0));
      }
    }
    const nOp = op.length;
    return my.map((_, i) => {
      const f = {}; for (const k of PV_KEYS) f[k] = NaN;
      if (!my[i]) return f;
      const o = off[i].filter(x => !Number.isNaN(x)), d = dfn[i].filter(x => !Number.isNaN(x));
      if (!o.length) return f;
      f.pc_off_mean = o.reduce((a, b) => a + Math.min(b, 150), 0) / o.length;
      f.pc_off_max = Math.max(...o);
      f.pc_ohko = o.filter(x => x >= 100).length;
      f.pc_2hko = o.filter(x => x >= 50).length;
      f.pc_def_mean = d.reduce((a, b) => a + Math.min(b, 150), 0) / d.length;
      f.pc_def_max = Math.max(...d);
      f.pc_ohkoed = d.filter(x => x >= 100).length;
      f.pc_outspeed = fast[i].filter(x => x === 1).length;
      // 先に動いて一撃で倒せる相手の数、一方的に有利な相手の数
      let firstKo = 0, wins = 0, answer = 0;
      for (let j = 0; j < nOp; j++) {
        if (Number.isNaN(off[i][j])) continue;
        if (fast[i][j] === 1 && off[i][j] >= 100) firstKo++;
        const myTurns = Math.ceil(100 / Math.max(off[i][j], 1)), opTurns = Math.ceil(100 / Math.max(dfn[i][j], 1));
        if (myTurns < opTurns || (myTurns === opTurns && fast[i][j] === 1)) wins++;
        // その相手に対して、自分の6匹の中でいちばん有利か
        const score = k => off[k][j] - dfn[k][j];
        if (my.every((_, k) => k === i || Number.isNaN(off[k][j]) || score(i) >= score(k))) answer++;
      }
      f.pc_first_ko = firstKo; f.pc_wins = wins; f.pc_answer = answer;
      return f;
    });
  };

  // 計算の版(scn.cv): 1 = 前の版、2 = 命中・急所・まひ(チャンピオンズは1/8で動けない)・タスキ/がんじょう・優先度(グラススライダーなど)・
  // 接触したときのダメージ(ゴツゴツメット・さめはだ)も入れる(自己対戦で比べて決める。なければ 3)
  // 3 = 2 に加えて、吸収技・かいがらのすずの回復を行動順どおりに(先に動けば受ける前のHPまで、後なら受けたあとのHPまで)、
  //   ねっこ(1.3倍)・ヘドロえき(逆にダメージ)・かいふくふうじも入れ、2ターン目の見込みにも、回復・反動・いのちのたまのあとのHPを入れる
  // 4 = 相手の変化技(状態異常・ねむけ・設置技)・交代を読まれる見込み・倒されたあとに控えをただで出せる分・次のターンに倒されそうな相手は引く見込み
  // 5 = 耐久型の相手: 相手の回復技・まもる(こちらの攻撃を止める)・ターンの終わりの回復(2ターン目)、2ターン目にも相手の変化技と交代の読み、
  //   耐久型への状態異常は重く(最大1.5倍)
  const cvOf = scn => (scn && scn.cv) || 5;
  // 攻撃したあとに自分で回復する量(実数。吸収技とかいがらのすず)。dealt: 相手に与えたダメージ(実数)。マイナスはヘドロえきのダメージ
  P.healOf = function (X, Y, mid, dealt) {
    const m = this.D.moves[mid]; if (!m || m.cat === 'Status' || !(dealt > 0) || X.spec.healBlock) return 0;
    const fx = m.fx || {}, aab = this.K.abilityId(X.spec);
    let h = 0;
    if (fx.drain) {
      const a = dealt * fx.drain * (X.spec.item === 'bigroot' ? 1.3 : 1);
      h += this.K.abilityId(Y.spec) === 'liquidooze' ? (aab === 'magicguard' ? 0 : -a) : a;
    }
    if (X.spec.item === 'shellbell') h += dealt / 8;
    return h;
  };
  // 攻撃した側のHPの増減(最大HPの%)。pf: 先に動く見込み、dmg: 相手に与えるダメージ(%、動けたとき)、hit: 相手から受けるダメージ(%)、
  // kFoe: 後に動くとき、動く前に倒される見込み、hp: 今のHP(%)、dealt: 与えるダメージの期待値(%、行動順と倒されるのを入れたもの)
  P.selfFx = function (X, Y, mid, pf, dmg, hit, kFoe, hp, dealt) {
    const m = this.D.moves[mid]; if (!m || m.cat === 'Status') return 0;
    const fx = m.fx || {}, ab = this.K.abilityId(X.spec), mg = ab === 'magicguard';
    const H = this.healOf(X, Y, mid, dmg / 100 * Y.mx) / X.mx * 100;
    // 回復は今のHPまで: 先に動けば満タンまでの分、後に動けば受けたあとの分まで
    const cap = c => (H < 0 ? H : Math.min(H, Math.max(0, c)));
    let x = pf * cap(100 - hp) + (1 - pf) * (1 - kFoe) * cap(100 - hp + hit);
    const hpDealt = dealt / 100 * Y.mx;
    if (fx.recoil && !mg && ab !== 'rockhead') x -= hpDealt * fx.recoil / X.mx * 100;
    if (X.spec.item === 'lifeorb' && dealt > 0 && !mg) x -= 10;
    if (dmg > 0 && dealt > 0) x -= this.contactChip(X, Y, mid) * Math.min(1, dealt / dmg);
    return x;
  };
  // X の技 mid で Y に与えるダメージ(Y の今のHPまで)の期待値 d と、倒す割合 k(HPは実数)
  // yCur: Y の今のHP(なければ Y.cur)
  P.strike = function (X, Y, mid, F, isMe, v2, yCur) {
    const cur = yCur == null ? Y.cur : yCur;
    const r = this.K.rolls(X.spec, Y.spec, mid, false, F, isMe);
    if (!r) return {d: 0, k: 0, r: null, p: 0};
    if (!v2) {
      const mean = r.exact ? r.list.reduce((a, b) => a + b, 0) / r.list.length : (r.min + r.max) / 2;
      const k = cur <= 0 ? 1 : r.exact ? r.list.filter(x => x >= cur).length / r.list.length : (r.min >= cur ? 1 : r.max < cur ? 0 : 0.5);
      return {d: Math.min(cur, mean), k, r, p: 1, mean};
    }
    const capped = x => distOf(x).reduce((a, [v, q]) => a + Math.min(cur, v) * q, 0);
    let d = capped(r), k = koOf(r, cur);
    const pc = this.critOf(X, Y, mid);
    if (pc > 0) { const rc = this.K.rolls(X.spec, Y.spec, mid, true, F, isMe); if (rc) { d = (1 - pc) * d + pc * capped(rc); k = (1 - pc) * k + pc * koOf(rc, cur); } }
    if (this.survives(X, Y, mid, cur)) { k = 0; d = Math.min(d, cur - 1); }
    const p = this.accOf(X, Y, mid, F) * (X.spec.status === 'par' ? 7 / 8 : 1);
    return {d: p * d, k: p * k, r, p, mean: meanOf(r)};
  };
  // 接触技で攻撃した側が受けるダメージ(最大HPの%): さめはだ・てつのトゲ 1/8、ゴツゴツメット 1/6
  P.contactChip = function (X, Y, mid) {
    const m = this.D.moves[mid]; if (!m || m.cat === 'Status' || !(m.fx || {}).contact) return 0;
    if (this.K.abilityId(X.spec) === 'magicguard' || X.spec.item === 'protectivepads') return 0;
    const dab = this.K.abilityId(Y.spec);
    return (dab === 'roughskin' || dab === 'ironbarbs' ? 12.5 : 0) + (Y.spec.item === 'rockyhelmet' ? 100 / 6 : 0);
  };
  // ---- 変化技の重さ(cv4) ----
  // 状態異常・ねむけ・やどりぎのタネを受けたときの重さ(受けた側の最大HPの%に換算。倒す・倒されるの重み 50 と同じものさし)。
  // もうどくは毎ターン増えるので重く、ねむりは数ターン動けないのでいちばん重い。やけどは物理アタッカー(こうげき ≥ とくこう)だと攻撃が半分になるので重い。
  const ST_COST = {tox: 24, psn: 12, brn: 12, par: 16, slp: 36};
  const HAZ_SIDE = new Set(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
  CalcFeat.ST_COST = ST_COST;
  // X が Y の変化技 mid を受けたときの重さ。効かない(タイプ・特性・みがわり・しんぴのまもり・フィールド・もう状態異常)なら 0、
  // 受けると得をする特性(ポイズンヒール・こんじょう など)ならマイナス。conds: X の側の場の状態(しんぴのまもり)
  P.statusCost = function (X, Y, mid, F, conds) {
    const m = this.D.moves[mid]; if (!m || m.cat !== 'Status') return 0;
    const st = m.status, vol = m.vol;
    if (!ST_COST[st] && vol !== 'yawn' && vol !== 'leechseed') return 0;
    const s = X.spec, sd = this.D.species[s.species]; if (!sd) return 0;
    const t = s.types || sd.types, ab = this.K.abilityId(s), yab = Y ? this.K.abilityId(Y.spec) : null, xv = X.vol || [], f = F || {};
    const acc = !m.acc || m.acc >= 101 ? 1 : m.acc / 100, flags = m.flags || [];
    if (ab === 'goodasgold' || ab === 'magicbounce') return 0;
    if (yab === 'prankster' && t.includes('Dark')) return 0;
    if (xv.includes('substitute') && !flags.includes('bypasssub')) return 0;
    if (flags.includes('powder') && (t.includes('Grass') || ab === 'overcoat' || s.item === 'safetygoggles')) return 0;
    if (vol === 'leechseed') return t.includes('Grass') || xv.includes('leechseed') || ab === 'magicguard' ? 0 : 12 * acc;
    if (s.status || ab === 'purifyingsalt' || ab === 'comatose' || (conds && conds.safeguard)) return 0;
    const gr = this.grounded(X, f);
    if (gr && f.terrain === 'mistyterrain') return 0;
    if (st === 'slp' || vol === 'yawn') {
      if (ab === 'insomnia' || ab === 'vitalspirit' || ab === 'sweetveil' || (gr && f.terrain === 'electricterrain')) return 0;
      if (vol === 'yawn') return xv.includes('yawn') ? 0 : 14;
      return ST_COST.slp * acc;
    }
    const plus = ab === 'guts' || ab === 'marvelscale' || ab === 'quickfeet';
    if (st === 'tox' || st === 'psn') {
      if ((t.includes('Steel') || t.includes('Poison')) && yab !== 'corrosion') return 0;
      if (ab === 'immunity' || ab === 'pastelveil' || ab === 'magicguard') return 0;
      if (ab === 'poisonheal') return -10;
      if (plus || ab === 'toxicboost') return -8;
      return ST_COST[st] * acc;
    }
    if (st === 'brn') {
      if (t.includes('Fire') || ab === 'waterveil' || ab === 'waterbubble' || ab === 'thermalexchange') return 0;
      if (plus || ab === 'flareboost') return -8;
      const bs = sd.bs || {};
      return ((ab === 'magicguard' ? 0 : ST_COST.brn) + ((bs.atk || 0) >= (bs.spa || 0) ? 24 : 0)) * acc;
    }
    if (st === 'par') {
      if (t.includes('Electric') || ab === 'limber') return 0;
      if (m.type === 'Electric' && this._eff('Electric', t) === 0) return 0;
      if (plus) return -8;
      return ST_COST.par * acc;
    }
    return 0;
  };
  // 設置技を置かれたときの重さ: これから出てくる控え(bench)が受けるダメージ(%)の合計 × 交代で出てくる見込み(0.6)。
  // conds: 置かれる側の今の場の状態。もう置けない(ステルスロック・ねばねばネットは1回、まきびしは3回、どくびしは2回)なら 0
  P.hazardCost = function (mid, bench, conds) {
    const m = this.D.moves[mid]; if (!m || !HAZ_SIDE.has(m.side) || !bench || !bench.length) return 0;
    const c = conds || {}, k = m.side, n = c[k] || 0;
    if ((k === 'stealthrock' || k === 'stickyweb') ? n >= 1 : k === 'spikes' ? n >= 3 : n >= 2) return 0;
    let v = 0;
    for (const b of bench) {
      if (!this.ok(b)) continue;
      if (k === 'stealthrock' || k === 'spikes') { const a = {}, z = {}; a[k] = n; z[k] = n + 1; v += this.hazard(b, Object.assign({}, c, z)) - this.hazard(b, Object.assign({}, c, a)); continue; }
      const B = this.spec(b), t = B.spec.types || this.D.species[b.species].types;
      if (!this.grounded(B, {})) continue;
      if (k === 'stickyweb') { v += 6; continue; }
      if (t.includes('Poison') || t.includes('Steel') || b.status) continue;
      v += n >= 1 ? ST_COST.tox : ST_COST.psn;
    }
    return 0.6 * v;
  };
  // 相手が持っていそうな「重い変化技」(状態異常・ねむけ・やどりぎ・設置技)。見えた技 + 型の見込みで足りない分(全部で4つまで)。
  // ちょうはつ・とつげきチョッキ・技の固定のあいだは使えない
  // 相手が持っていそうな4つの技(見えた技 + 型の見込みで足りない分)。変化技も入れる
  P.likely4 = function (m) {
    const D = this.D, bl = new Set(m.blocked || []), all = (m.moves || []).filter(x => D.moves[x] && !bl.has(x));
    if (all.length < 4) {
      const odds = this.moveOdds(m), s = D.species[m.species], u = D.usage && s ? D.usage[s.base] : null;
      const order = odds ? Object.keys(odds).sort((a, b) => odds[b] - odds[a]) : (u ? u.moves.map(x => x[0]) : []);
      for (const k of order) { if (all.length >= 4) break; if (D.moves[k] && !all.includes(k) && !bl.has(k)) all.push(k); }
    }
    return all;
  };
  const noStatusNow = m => m.locked || (m.vol || []).includes('taunt') || (m.item === 'assaultvest' && !m.itemGone);
  P.likelyStatus = function (m) {
    if (noStatusNow(m)) return [];
    const D = this.D;
    return this.likely4(m).filter(x => { const mv = D.moves[x]; return mv.cat === 'Status' && (ST_COST[mv.status] || mv.vol === 'yawn' || mv.vol === 'leechseed' || HAZ_SIDE.has(mv.side)); });
  };
  // ---- 耐久型の相手(cv5) ----
  // 回復技(はねやすめ・なまける・じこさいせい・つきのひかり・ねがいごと・ちからをすいとる・ねむる など)と、まもる系の技
  // こらえる は攻撃を止めないので入れない
  const isProtect = mv => !!(mv && mv.protect && (mv.pri || 0) >= 3 && mv.en !== 'Endure');
  const isHeal = (id, mv) => !!(mv && mv.cat === 'Status' && mv.heal && (mv.target === 'self' || mv.target === 'adjacentAllyOrSelf' || mv.target === 'allies' || id === 'strengthsap'));
  CalcFeat.isProtect = isProtect; CalcFeat.isHeal = isHeal;
  P.likelyHeal = function (m) {
    if (noStatusNow(m)) return [];
    const D = this.D, last = m.lastMove || m.metroLast || null;
    // まもるは続けて使うと失敗しやすいので、前のターンに使っていたら入れない
    return this.likely4(m).filter(x => { const mv = D.moves[x]; return isHeal(x, mv) || (isProtect(mv) && !isProtect(D.moves[last])); });
  };
  // 回復技で戻るHP(最大HPの%)。ねむるは全快だが2ターン眠るので、その分(24)を引く
  P.healPct = function (mid, F) {
    const mv = this.D.moves[mid]; if (!mv) return 0;
    const w = (F || {}).weather, fx = mv.fx || {};
    if (mid === 'moonlight' || mid === 'synthesis' || mid === 'morningsun') return w === 'sunnyday' ? 200 / 3 : (w === 'raindance' || w === 'sandstorm' || w === 'snow' || w === 'snowscape') ? 25 : 50;
    if (mid === 'shoreup') return w === 'sandstorm' ? 200 / 3 : 50;
    if (mid === 'wish') return 40;
    if (mid === 'strengthsap') return 40;
    if (mid === 'rest') return 100;
    return fx.heal ? fx.heal * 100 : mv.heal ? 50 : 0;
  };
  // 型の見込みの振り方・性格から、耐久型(HP・防御・特防に振った型)の度合い 0〜1 と、いちばんありそうな特性・持ち物
  P.roleOf = function (m) {
    const post = this.setPosterior(m) || (this.setsOf(m.species) || []).map(k => ({set: k, p: 1}));
    const N = this.D.natures || {};
    let bulk = 0, z = 0; const ab = {}, it = {};
    for (const {set: k, p} of post) {
      const sps = k.spreads || [], tot = sps.reduce((a, x) => a + x[2], 0);
      if (tot) {
        let b = 0;
        for (const [nat, v, c] of sps) { const sum = v.reduce((a, x) => a + x, 0) || 1, plus = (N[nat] || {}).plus; b += c / tot * (0.7 * (v[0] + v[2] + v[4]) / sum + 0.3 * (plus === 'def' || plus === 'spd' ? 1 : 0)); }
        bulk += p * b; z += p;
      }
      for (const [x, c] of k.abil || []) ab[x] = (ab[x] || 0) + p * c / (k.nAbil || k.n || 1);
      for (const [x, c] of k.items || []) it[x] = (it[x] || 0) + p * c / (k.nItem || k.n || 1);
    }
    const top = o => { let best = null, v = 0; for (const [x, q] of Object.entries(o)) if (q > v) { best = x; v = q; } return v >= 0.6 ? best : null; };
    const b = z ? bulk / z : 0;
    return {bulk: b, wall: b >= 0.7, ability: top(ab), item: top(it)};
  };
  // ターンの終わりの回復(最大HPの%): たべのこし・くろいヘドロ・ポイズンヒール(どくどくだまを持っていそうなら、まだどくでなくても)・グラスフィールド など
  P.eotHeal = function (m, X, F) {
    const r = this.roleOf(m), sp = X.spec;
    const ab = m.ability || m.abilityNow || r.ability || this.K.abilityId(sp), item = sp.item || (m.itemGone ? null : r.item);
    const Y = Object.assign({}, X, {spec: Object.assign({}, sp, {ability: ab, item})});
    if (ab === 'poisonheal' && !sp.status && item === 'toxicorb') Y.spec.status = 'tox';
    return this.eotOf(Y, F, 0).reduce((a, e) => a + Math.max(0, e[1]), 0) / X.mx * 100;
  };
  // ---- 1ターン先の試算 ----
  // 相手は「今の自分の場のポケモンに一番効く技」を選びやすいとみなし、各候補の1ターン後のHP差の期待値を返す
  // cv4: 相手の重い変化技(状態異常・ねむけ・やどりぎ・設置技)も入れる。交代は、相手に読まれる見込み(3割)では交代先にいちばん効く技を受ける。
  //      自分が倒されたときは、次のポケモンを攻撃を受けずに出せる分(控えのいちばん受けの軽いポケモンが受けるはずだったダメージ)を引く(切る判断)。
  //      自分の変化技(状態異常など)と設置技の値も入れる(設置技は tactics から、こちらに移す)
  P.lookahead = function (scn, tau, detail) {
    const out = scn.cands.map(() => 0), v2 = cvOf(scn) >= 2;
    const det = {opMoves: [], pb: [], per: scn.cands.map(() => [])};
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!this.ok(me) || !this.ok(op)) { if (detail) { det.values = out; return det; } return out; }
    const meConds = F.meConds || {}, opConds = F.opConds || {};
    const A = this.spec(me), O = this.spec(op);
    const v4 = cvOf(scn) >= 4, v5 = cvOf(scn) >= 5;
    const opMoves = this.likelyMoves(op).concat(v4 ? this.likelyStatus(op) : [], v5 ? this.likelyHeal(op) : []);
    const KO = 50; // 倒す・倒されるの重み(HPの%に換算)
    const bench = (scn.me.bench || []).filter(b => this.ok(b));
    // cv4: 相手の重い変化技の重さ(受ける側ごと)と、設置技の重さ(相手が最後の1匹なら、もう長くは続かないので半分)
    const rest = scn.op.rest || null, opLast = !!rest && !(rest.seen || []).length && !rest.unseen;
    const hzOn = mid => v4 ? this.hazardCost(mid, bench, meConds) * (opLast ? 0.5 : 1) : 0;
    const stOn = (X, mid) => v4 ? this.statusCost(X, O, mid, F, meConds) + hzOn(mid) : 0;
    // 相手の技の選び方(X に一番効く技を選びやすい)
    const valVs = X => opMoves.map(mid => { if (v4 && this.D.moves[mid].cat === 'Status') return stOn(X, mid); const x = this.strike(O, X, mid, F, false, v2); return x.r ? (v2 ? x.d : meanOf(x.r)) / X.mx * 100 : 0; });
    const t = tau || 15;
    const soft = vs => { const mx = Math.max(0, ...vs); let q = vs.map(v => Math.exp((v - mx) / t)); const z = q.reduce((a, b) => a + b, 0) || 1; return q.map(x => x / z); };
    const opHp = O.cur / O.mx * 100, myHp = A.cur / A.mx * 100;
    // cv5: 回復技・まもるの値(相手から見て)。回復は減っているHP(こちらの攻撃を受けたあと)まで、まもるはこちらの攻撃を止める分。
    let myBest = 0;
    if (v5) for (const c of scn.cands) if (c.kind === 'move' && this.D.moves[c.id] && this.D.moves[c.id].cat !== 'Status') { const x = this.strike(A, O, c.id, F, true, v2); myBest = Math.max(myBest, Math.min(opHp, x.d / O.mx * 100)); }
    // ターンの終わりの回復は、どの行動でも毎ターン入るので、1ターン先の試算では入れない(入れると、今ダメージを入れる行動だけが損に見える)。
    // 2ターン目の見込み(lookahead2)では、どちらの行動のあとにも入れる
    const eot = 0, wallOp = v5 ? this.roleOf(op).bulk : 0;
    const healOf = mid => Math.max(0, mid === 'rest' ? (100 - opHp) + 0.5 * myBest - 24 : Math.min(this.healPct(mid, F), (100 - opHp) + 0.5 * myBest));
    const kindOf = mid => { const mv = this.D.moves[mid]; return v5 && isProtect(mv) ? 'protect' : v5 && isHeal(mid, mv) ? 'heal' : null; };
    const valVs0 = valVs;
    const valVs5 = X => valVs0(X).map((v, k) => { const kd = kindOf(opMoves[k]); return kd === 'protect' ? 0.6 * myBest : kd === 'heal' ? healOf(opMoves[k]) : v; });
    const vsMe = (v5 ? valVs5 : valVs)(A), pb = soft(vsMe);
    det.opMoves = opMoves; det.pb = pb; det.vsMe = vsMe; det.eot = eot;
    const ab = X => this.K.abilityId(X.spec);
    // cv4: 交代を読まれる見込みと、倒されたあとに控えをただで出せる分
    const QSW = v4 ? 0.3 : 0;
    const swIn = bench.map(b => this.switchIn(b, meConds));
    let free = 0;
    if (v4 && swIn.length) free = Math.min(...swIn.map(Bs => opMoves.reduce((a, bmid, bi) => { if (this.D.moves[bmid].cat === 'Status') return a; const x = this.strike(O, Bs, bmid, F, false, v2); return a + pb[bi] * Math.min(Bs.cur, x.d) / Bs.mx * 100; }, 0)));
    det.free = free;
    scn.cands.forEach((c, i) => {
      if (!opMoves.length) return;
      let v = 0;
      // 交代: 相手の技の選び方は、読まれていなければ今の場のポケモンに、読まれていれば交代先に一番効く技
      let pbS = null, BsC = null;
      if (c.kind === 'switch') { const b = scn.me.bench[c.b]; if (!this.ok(b)) return; BsC = this.switchIn(b, meConds); pbS = QSW ? soft((v5 ? valVs5 : valVs)(BsC)).map((q, k) => (1 - QSW) * pb[k] + QSW * q) : pb; }
      opMoves.forEach((bmid, bi) => {
        const pbi = c.kind === 'switch' ? pbS[bi] : pb[bi], bm = this.D.moves[bmid];
        if (c.kind === 'switch') {
          const Bs = BsC, hz = Bs.hz;
          const x = this.strike(O, Bs, bmid, F, false, v2);
          const dm = Math.min(Bs.cur + hz, x.d + hz), ko = Bs.cur <= 0 ? 1 : x.k, sc = stOn(Bs, bmid);
          // cv5: 交代のあいだに、相手は回復できる(回復技・ターンの終わりの回復)
          const kd = kindOf(bmid), hl = v5 ? Math.min(100 - opHp, (kd === 'heal' ? healOf(bmid) : 0) + eot) : 0;
          // 交代先が受けるダメージ(交代先の最大HPに対する%)と、倒される危険(cv4: 変化技の重さも)
          v += pbi * (-(dm / Bs.mx * 100) - KO * ko - sc - hl);
          det.per[i].push({move: bmid, p: pbi, taken: dm / Bs.mx * 100, koed: ko, st: sc, heal: hl});
          return;
        }
        const m = this.D.moves[c.id]; if (!m) return;
        const first = v2 ? this.order(A, O, F, meConds, opConds, this.prioOf(A, c.id, F), this.prioOf(O, bmid, F)) : this.order(A, O, F, meConds, opConds, m.pri || 0, bm.pri || 0);
        const xb = this.strike(O, A, bmid, F, false, v2);
        const dB = Math.min(myHp, xb.d / A.mx * 100), kB = xb.k;
        let dA = 0, kA = 0;
        if (m.cat !== 'Status') { const xa = this.strike(A, O, c.id, F, true, v2); dA = Math.min(opHp, xa.d / O.mx * 100); kA = xa.k; }
        // cv5: 相手のまもるで、こちらの技(相手をねらう技)は止まる
        const kd5 = kindOf(bmid), blocked = kd5 === 'protect' && m.target !== 'self' && m.target !== 'foeSide' && m.target !== 'allySide' && m.target !== 'adjacentAllyOrSelf';
        if (blocked) { dA = 0; kA = 0; }
        // 先に動いた方が倒せば、後の方は動けない
        const pFirst = first === 0.5 ? 0.5 : first;
        const myDealt = pFirst * dA + (1 - pFirst) * (1 - kB) * dA;
        const opDealt = (1 - pFirst) * dB + pFirst * (1 - kA) * dB;
        const myKo = pFirst * kA + (1 - pFirst) * (1 - kB) * kA;
        const opKo = (1 - pFirst) * kB + pFirst * (1 - kA) * kB;
        // 吸収(ドレインパンチなど)・反動・いのちのたま・バインドのダメージ(自分のHP%と相手のHP%で、それぞれ)
        // v2: いしあたま・マジックガードは反動を受けない、マジックガードはいのちのたまも受けない、接触技はゴツゴツメット・さめはだを受ける
        const side = (fx, dealt, atkMx, defMx, hp, taken, item, cat, X, Y, mid, raw) => {
          let x = 0; const hpDealt = dealt / 100 * defMx;
          if (fx.drain) x += Math.min(hpDealt * fx.drain / atkMx * 100, Math.max(0, 100 - hp + taken));
          const mg = v2 && ab(X) === 'magicguard';
          if (fx.recoil && !(v2 && (mg || ab(X) === 'rockhead'))) x -= hpDealt * fx.recoil / atkMx * 100;
          if (item === 'lifeorb' && cat !== 'Status' && dealt > 0 && !mg) x -= 10;
          if (v2 && raw > 0 && dealt > 0) x -= this.contactChip(X, Y, mid) * Math.min(1, dealt / raw);
          return x;
        };
        const fxA = m.fx || {}, fxB = bm.fx || {};
        const v3 = cvOf(scn) >= 3;
        const selfA = v3 ? this.selfFx(A, O, c.id, pFirst, dA, dB, kB, myHp, myDealt) : side(fxA, myDealt, A.mx, O.mx, myHp, opDealt, A.spec.item, m.cat, A, O, c.id, dA);
        const selfB = v3 ? this.selfFx(O, A, bmid, 1 - pFirst, dB, dA, kA, opHp, opDealt) : side(fxB, opDealt, O.mx, A.mx, opHp, myDealt, O.spec.item, bm.cat, O, A, bmid, dB);
        const trapA = m.vol === 'partiallytrapped' && !(op.vol || []).includes('partiallytrapped') && dA > 0 ? (A.spec.item === 'bindingband' ? 100 / 6 : 12.5) * (1 - myKo) : 0;
        // cv4: 相手の変化技は、先に倒されなければ受ける。自分の変化技(状態異常など)と設置技は、先に倒されなければ相手が受ける。
        //      倒されたときは、次のポケモンをただで出せる分を引く
        let stB = 0, stA = 0;
        if (v4) {
          if (bm.cat === 'Status') stB = (1 - pFirst * kA) * stOn(A, bmid);
          // cv5: 耐久型(長く場に残る相手)には、状態異常がよく効く(重さを最大1.5倍)
          if (m.cat === 'Status' && !blocked) stA = (1 - (1 - pFirst) * kB) * (this.statusCost(O, A, c.id, F, opConds) * (1 + 0.5 * wallOp) + this.myHazard(scn, c.id));
        }
        // cv5: 相手の回復(回復技とターンの終わりの回復)は、倒されなければ入る。減っているHP(こちらの攻撃のあと)まで
        const hl5 = v5 ? (1 - myKo) * Math.min((kd5 === 'heal' ? healOf(bmid) : 0) + eot, Math.max(0, 100 - opHp + myDealt)) : 0;
        const koMe = v4 && bench.length ? KO - free : KO;
        v += pbi * (myDealt - opDealt + KO * myKo - koMe * opKo + selfA - selfB + trapA + stA - stB - hl5);
        det.per[i].push({move: bmid, p: pbi, first: pFirst, dealt: myDealt, taken: opDealt, ko: myKo, koed: opKo, self: selfA, opSelf: selfB, trap: trapA, st: stB, myst: stA, heal: hl5, blocked});
      });
      out[i] = v;
    });
    if (detail) { det.values = out; return det; }
    return out;
  };
  // ---- 2ターン目の見込み ----
  // 1ターン先の試算(lookahead)のあと、場に残ったポケモンどうしでもう1ターン戦ったときの見込み(HPの%差 + 倒す/倒されるの重み)。
  // 交代はそのターンは相手の攻撃を受けるだけなので、1ターン先の試算だけだと低く出る。交代先が次のターンに有利かどうかをここで見る。
  // ひんしのあとに出すポケモン(forced)は、相手の攻撃を受けずに出てくるので、出てすぐの1ターンを戦ったときの見込みにする。
  // 候補と同じ順の配列を返す(交代先が倒されそうなら、その分だけ小さくなる)
  // opt.v: 2 なら細かいところも見る(自己対戦で比べて決めた):
  //   こだわり系の持ち物は、このターンに選んだ技に次のターンも固定 / であいがしら・ねこだましは次のターンには使えない /
  //   つるぎのまいなどの積み技、りゅうせいぐんなどの能力ダウンは、次のターンの能力に入れる /
  //   とんぼがえり・クイックターン・ボルトチェンジは、控えのいちばん有利なポケモンに引いて次のターンを戦う
  // cv4: 相手は、次のターンに倒されそうなら控えに引く(控えがいるとき)。引かれたら、倒す分と与えるダメージの半分はなくなる。
  //      引く見込みは「倒される確率 × 0.6」(倒されそうな組み合わせに交代で出しても、相手が居座るとは限らない)
  P.lookahead2 = function (scn, tau, opt) {
    const v2 = !!(opt && opt.v >= 2), c2 = cvOf(scn) >= 2, c3 = cvOf(scn) >= 3, c4 = cvOf(scn) >= 4;
    const rest = scn.op && scn.op.rest, opBench = !!rest && ((rest.seen || []).length > 0 || (rest.unseen || 0) > 0);
    const out = scn.cands.map(() => 0);
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!this.ok(op)) return out;
    const meConds = F.meConds || {}, opConds = F.opConds || {};
    const c5 = cvOf(scn) >= 5;
    const O = this.spec(op), opMoves = this.likelyMoves(op).concat(c5 ? this.likelyStatus(op) : [], c5 ? this.likelyHeal(op) : []).filter((x, i, a) => a.indexOf(x) === i);
    if (!opMoves.length) return out;
    const KO = 50, t = tau || 15;
    // cv5: 相手の回復技・まもると、ターンの終わりの回復(たべのこし・ポイズンヒール など)も入れる
    const eot2 = c5 ? this.eotHeal(op, O, F) : 0;
    const kind2 = mid => { const mv = this.D.moves[mid]; return c5 && isProtect(mv) ? 'protect' : c5 && isHeal(mid, mv) ? 'heal' : null; };
    // cv5: 相手の変化技(状態異常・ねむけ・やどりぎ・設置技)の重さ(受ける側ごと)。1ターン先の試算と同じ
    const benchOk = (scn.me.bench || []).filter(b => this.ok(b)), opLast2 = !!rest && !(rest.seen || []).length && !rest.unseen;
    const stCost2 = (X, mid) => { const mv = this.D.moves[mid]; if (!c5 || !mv || mv.cat !== 'Status' || kind2(mid)) return 0; return this.statusCost(X, O, mid, F, meConds) + this.hazardCost(mid, benchOk, meConds) * (opLast2 ? 0.5 : 1); };
    const pri = (X, mid) => { const m = this.D.moves[mid]; return !m ? 0 : c2 ? this.prioOf(X, mid, F) : (m.pri || 0); };
    // 相手の技の選び方(X に一番効く技を選びやすい)
    const choose = (X, oCur, best) => {
      const oHp = (oCur == null ? O.cur : oCur) / O.mx * 100;
      const vs = opMoves.map(b => { const kd = kind2(b); if (kd === 'protect') return 0.6 * (best || 0); if (kd === 'heal') return Math.max(0, Math.min(this.healPct(b, F), 100 - oHp + 0.5 * (best || 0)) - (b === 'rest' ? 24 : 0));
        if (c5 && this.D.moves[b].cat === 'Status') return stCost2(X, b);
        const x = this.strike(O, X, b, F, false, c2); return x.r ? (c2 ? x.d : x.mean) / X.mx * 100 : 0; });
      const mx = Math.max(0, ...vs);
      let pb = vs.map(v => Math.exp((v - mx) / t)); const z = pb.reduce((a, b) => a + b, 0) || 1; return pb.map(x => x / z);
    };
    // X(自分の側)と相手が1ターン戦ったとき、X がいちばんよい技を選んだときの見込み。xCur・oCur は今のHP(実数)
    const duel = (X, xMoves, xCur, oCur) => {
      if (xCur <= 0) return -KO;
      const xHp = xCur / X.mx * 100, oHp = oCur / O.mx * 100;
      let best0 = 0;
      if (c5) for (const mid of xMoves) { const mm = this.D.moves[mid]; if (mm && mm.cat !== 'Status') { const xa = this.strike(X, O, mid, F, true, c2, oCur); if (xa.r) best0 = Math.max(best0, Math.min(oHp, xa.d / O.mx * 100)); } }
      const pb = choose(X, oCur, best0);
      let best = -Infinity;
      for (const mid of (xMoves.length ? xMoves : [null])) {
        const m = mid ? this.D.moves[mid] : null; if (mid && !m) continue;
        let v = 0, ko = 0, dealt = 0;
        opMoves.forEach((b, bi) => {
          const first = this.order(X, O, F, meConds, opConds, m ? pri(X, mid) : 0, pri(O, b)), pF = first === 0.5 ? 0.5 : first;
          const xb = this.strike(O, X, b, F, false, c2, xCur);
          const dB = xb.r ? Math.min(xHp, xb.d / X.mx * 100) : 0, kB = xb.k;
          let dA = 0, kA = 0;
          if (m && m.cat !== 'Status') { const xa = this.strike(X, O, mid, F, true, c2, oCur); if (xa.r) { dA = Math.min(oHp, xa.d / O.mx * 100); kA = xa.k; } }
          const kd = kind2(b);
          if (kd === 'protect' && m && m.target !== 'self' && m.target !== 'foeSide' && m.target !== 'allySide') { dA = 0; kA = 0; }
          const myDealt = pF * dA + (1 - pF) * (1 - kB) * dA, opDealt = (1 - pF) * dB + pF * (1 - kA) * dB;
          const myKo = pF * kA + (1 - pF) * (1 - kB) * kA, opKo = (1 - pF) * kB + pF * (1 - kA) * kB;
          // v3: 吸収技などの回復・反動・いのちのたま・接触のダメージ
          const fxv = c3 ? (mid ? this.selfFx(X, O, mid, pF, dA, dB, kB, xHp, myDealt) : 0) - this.selfFx(O, X, b, 1 - pF, dB, dA, kA, oHp, opDealt) : 0;
          // cv5: 相手の回復(回復技とターンの終わりの回復)は、倒されなければ入る
          const hl = c5 ? (1 - myKo) * Math.min((kd === 'heal' ? Math.max(0, this.healPct(b, F) - (b === 'rest' ? 24 : 0)) : 0) + eot2, Math.max(0, 100 - oHp + myDealt)) : 0;
          // cv5: 相手の変化技は、先に倒されなければ受ける
          const stB = c5 ? (1 - pF * kA) * stCost2(X, b) : 0;
          v += pb[bi] * (myDealt - opDealt + KO * myKo - koMe * opKo + fxv - hl - stB);
          ko += pb[bi] * myKo; dealt += pb[bi] * myDealt;
        });
        // cv4: 倒されそうなら、相手は控えに引く見込みがある(引かれたら倒す分と、与えるダメージの半分はなくなる)
        if (c4 && opBench) { const ps = 0.6 * ko; v -= ps * (KO * ko + 0.5 * dealt); }
        if (v > best) best = v;
      }
      return best;
    };
    const A = this.ok(me) ? this.spec(me) : null;
    // このターンの、相手の技の選び方(今の自分の場のポケモンに一番効く技を選びやすい)
    let bestNow = 0;
    if (c5 && A) for (const mid of (me.moves || [])) { const mm = this.D.moves[mid]; if (mm && mm.cat !== 'Status') { const xa = this.strike(A, O, mid, F, true, c2); if (xa.r) bestNow = Math.max(bestNow, Math.min(O.cur, xa.d) / O.mx * 100); } }
    const pbNow = A ? choose(A, null, bestNow) : null;
    // cv4: 自分が倒されたときは、次のポケモンを攻撃を受けずに出せる(控えのいちばん受けの軽いポケモンが受けるはずだったダメージの分、軽くする)
    let koMe = KO;
    if (c4 && pbNow) {
      const sw = (scn.me.bench || []).filter(b => this.ok(b)).map(b => this.switchIn(b, meConds));
      if (sw.length) koMe = KO - Math.min(...sw.map(Bs => opMoves.reduce((a, bmid, bi) => { const x = this.strike(O, Bs, bmid, F, false, c2); return a + pbNow[bi] * Math.min(Bs.cur, x.d) / Bs.mx * 100; }, 0)));
    }
    // 交代先が出たあと次のターンに戦う見込み(hit: このターンに相手の技を受けるか)。交代と、とんぼがえりなどで使う
    // 出てくるときは設置技のダメージ(とねばねばネット)を受け、次のターンに動くときは、メガシンカできるならメガシンカ後の姿(HPは同じ割合)
    const benchValue = (b, hit, oCur) => {
      const Bs = this.switchIn(b, meConds);
      const bf = this.form(b), BO = bf === b ? Bs : this.carry(Bs, this.spec(bf));
      let cur = Bs.cur, pSurv = cur > 0 ? 1 : 0, stIn = 0;
      if (hit && pbNow && cur > 0) {
        let taken = 0, ko = 0;
        // cv5: 1ターン先の試算と同じく、相手が交代を読んで交代先に効く技を選ぶ見込み(3割)も入れる
        const pbH = c5 ? choose(Bs, null, 0).map((q, k) => 0.7 * pbNow[k] + 0.3 * q) : pbNow;
        opMoves.forEach((bmid, bi) => { const x = this.strike(O, Bs, bmid, F, false, c2, cur); if (x.r) { taken += pbH[bi] * x.d; ko += pbH[bi] * x.k; } stIn += pbH[bi] * stCost2(Bs, bmid); });
        cur = Math.max(1, cur - taken); pSurv *= 1 - ko;
      }
      // cv5: 交代したターンに受ける変化技(どくどく など)の重さ
      return pSurv * duel(BO, (bf.moves || []).filter(x => this.D.moves[x]), cur / Bs.mx * BO.mx, oCur == null ? O.cur : oCur) - stIn;
    };
    // このターンに使った技のあとの、次のターンの自分の場のポケモン(能力の変化と、使える技)
    const FIRST_TURN = new Set(['fakeout', 'firstimpression', 'matblock']);
    const afterMove = (m, mid) => {
      let moves = (me.moves || []).filter(x => this.D.moves[x] && !FIRST_TURN.has(x));
      if (CHOICE_IT.has(A.spec.item) && m.cat !== 'Status') moves = [mid];
      const bo = Object.assign({}, A.spec.boosts || {});
      const add = d => { for (const [k, x] of Object.entries(d || {})) bo[k] = Math.max(-6, Math.min(6, (bo[k] || 0) + x)); };
      if (m.target === 'self' && m.boosts) add(m.boosts);
      if (m.selfBoost) add(m.selfBoost);
      const X = Object.assign({}, A, {spec: Object.assign({}, A.spec, {boosts: bo})});
      return {X, moves};
    };
    scn.cands.forEach((c, i) => {
      if (c.kind === 'switch') {
        const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
        // 交代したターンは、相手の(今の場のポケモン向けの)技を受ける(ひんしのあとに出すときは受けない)
        out[i] = benchValue(b, !scn.forced);
        return;
      }
      if (!A) return;
      // 技: このターンのあと、両方が残っていれば、同じ組み合わせでもう1ターン
      const m = this.D.moves[c.id]; if (!m) return;
      let myLeft = 0, opLeft = 0, both = 0, pAct = 0, pFirstAvg = 0, koSum = 0;
      opMoves.forEach((bmid, bi) => {
        const first = this.order(A, O, F, meConds, opConds, pri(A, c.id), pri(O, bmid)), pF = first === 0.5 ? 0.5 : first;
        const xb = this.strike(O, A, bmid, F, false, c2), dB = xb.r ? xb.d : 0, kB = xb.k;
        let dA = 0, kA = 0;
        if (m.cat !== 'Status') { const xa = this.strike(A, O, c.id, F, true, c2); if (xa.r) { dA = xa.d; kA = xa.k; } }
        // cv5: このターンも、相手の まもる でこちらの攻撃は止まる
        const kdN = kind2(bmid);
        if (kdN === 'protect' && m.target !== 'self' && m.target !== 'foeSide' && m.target !== 'allySide') { dA = 0; kA = 0; }
        const myKo = pF * kA + (1 - pF) * (1 - kB) * kA, opKo = (1 - pF) * kB + pF * (1 - kA) * kB;
        const p = pbNow[bi];
        both += p * (1 - myKo) * (1 - opKo);
        const lostA = (1 - pF) * dB + pF * (1 - kA) * dB, lostO = pF * dA + (1 - pF) * (1 - kB) * dA;
        // v3: このターンの吸収技などの回復・反動のあとのHPで、次のターンを戦う
        let gainA = 0, gainO = 0;
        if (c3) {
          const pc = (x, X) => x / X.mx * 100;
          gainA = this.selfFx(A, O, c.id, pF, pc(dA, O), pc(dB, A), kB, pc(A.cur, A), pc(lostO, O)) / 100 * A.mx;
          gainO = this.selfFx(O, A, bmid, 1 - pF, pc(dB, A), pc(dA, O), kA, pc(O.cur, O), pc(lostA, A)) / 100 * O.mx;
        }
        // cv5: 相手の回復技と、ターンの終わりの回復(次のターンの相手のHPに入る)
        if (c5) gainO += (kdN === 'heal' ? Math.max(0, this.healPct(bmid, F) - (bmid === 'rest' ? 24 : 0)) / 100 * O.mx : 0) + eot2 / 100 * O.mx;
        myLeft += p * Math.max(1, Math.min(A.mx, A.cur - lostA + gainA));
        opLeft += p * Math.max(1, Math.min(O.mx, O.cur - lostO + gainO));
        pAct += p * (pF + (1 - pF) * (1 - kB)); pFirstAvg += p * pF; koSum += p * myKo;
      });
      if (!v2) { out[i] = both * duel(A, (me.moves || []).filter(x => this.D.moves[x]), myLeft, opLeft); return; }
      // 交代技: 技のあと控えに引く(先に動けば、出てきたポケモンが相手の技を受ける。後に動けば、受けずに出られる)
      if (m.selfSwitch && scn.me.bench.length) {
        let best = -Infinity;
        const oc = Math.max(1, opLeft);
        for (const b of scn.me.bench) { if (!this.ok(b)) continue; const v = pFirstAvg * benchValue(b, true, oc) + (1 - pFirstAvg) * benchValue(b, false, oc); if (v > best) best = v; }
        if (best > -Infinity) { out[i] = Math.max(0, pAct - koSum) * best; return; }
      }
      const nx = afterMove(m, c.id);
      out[i] = both * duel(nx.X, nx.moves, myLeft, opLeft);
    });
    return out;
  };
  // ---- 技ごとの細かい見込み(1ターン先の試算に入らないもの) ----
  // ふいうち: 相手が攻撃技を使わない(交代・変化技)と失敗する。opt.pFail(アプリは相手の行動の予測から)がなければ、相手の型の変化技の割合から
  // ステルスロック・まきびし: まだ出てきていない相手・控えの相手が、出てくるたびに受けるダメージ(HPの%)
  // 返り値: {values: 候補と同じ順(HPの%に換算), why: [{kind, ...} or null]}
  const SUCKER = new Set(['suckerpunch', 'thunderclap']);
  // 自分の設置技の値: 相手のこれから出てくるポケモン(見えた控え + まだ見えていない数)が受けるダメージ(%)の合計 × 0.7
  P.myHazard = function (scn, mid) {
    const D = this.D, m = D.moves[mid], rest = scn.op && scn.op.rest, opConds = (scn.field || {}).opConds || {};
    if (!m || !rest || (m.side !== 'stealthrock' && m.side !== 'spikes')) return 0;
    const layers = m.side === 'spikes' ? (opConds.spikes || 0) : (opConds.stealthrock ? 1 : 0);
    if (m.side === 'stealthrock' ? layers >= 1 : layers >= 3) return 0;
    const inc = sp => { const a = {}, b = {}; a[m.side] = layers; b[m.side] = layers + 1; return this.hazard({species: sp, item: null}, b) - this.hazard({species: sp, item: null}, a); };
    let v = 0, n = 0;
    for (const sp of rest.seen || []) if (D.species[sp]) { v += inc(sp); n++; }
    v += (rest.unseen || 0) * (m.side === 'stealthrock' ? 12.5 : [12.5, 100 / 6 - 12.5, 25 - 100 / 6][layers] * 0.8);
    n += rest.unseen || 0;
    return n ? 0.7 * v : 0;
  };
  P.tactics = function (scn, opt) {
    opt = opt || {};
    const D = this.D, out = scn.cands.map(() => 0), why = scn.cands.map(() => null);
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!me || !op) return {values: out, why};
    const A = this.spec(me), O = this.spec(op), opConds = F.opConds || {};
    const mean = r => r.exact ? r.list.reduce((a, b) => a + b, 0) / r.list.length : (r.min + r.max) / 2;
    const rest = scn.op.rest || null;
    scn.cands.forEach((c, i) => {
      if (c.kind !== 'move') return;
      const m = D.moves[c.id]; if (!m) return;
      if (SUCKER.has(c.id)) {
        let pFail = opt.pFail;
        if (pFail == null) {
          const odds = this.moveOdds(op); let st = 0, all = 0;
          if (odds) for (const [x, q] of Object.entries(odds)) { const mm = D.moves[x]; if (!mm) continue; all += q; if (mm.cat === 'Status') st += q; }
          pFail = 0.15 + (all ? 0.5 * st / all : 0.1);
        }
        const ra = this.K.rolls(A.spec, O.spec, c.id, false, F, true); if (!ra) return;
        const dA = Math.min(O.cur, mean(ra)) / O.mx * 100, kA = cvOf(scn) >= 2 ? koOf(ra, O.cur) : ra.exact ? ra.list.filter(x => x >= O.cur).length / ra.list.length : (ra.min >= O.cur ? 1 : 0);
        let dB = 0; for (const b of this.likelyMoves(op)) { const r = this.K.rolls(O.spec, A.spec, b, false, F, false); if (r) dB = Math.max(dB, Math.min(A.cur, mean(r)) / A.mx * 100); }
        out[i] = -pFail * (dA + 50 * kA + kA * dB);
        why[i] = {kind: 'sucker', pFail, loss: -out[i]};
        return;
      }
      // cv4 では設置技の値は1ターン先の試算(lookahead)に入れるので、ここでは数えない
      if ((m.side === 'stealthrock' || m.side === 'spikes') && rest && cvOf(scn) < 4) {
        const layers = m.side === 'spikes' ? (opConds.spikes || 0) : (opConds.stealthrock ? 1 : 0);
        if (m.side === 'stealthrock' ? layers >= 1 : layers >= 3) return;
        const inc = sp => { const a = {}, b = {}; a[m.side] = layers; b[m.side] = layers + 1; return this.hazard({species: sp, item: null}, b) - this.hazard({species: sp, item: null}, a); };
        let v = 0, n = 0;
        for (const sp of rest.seen || []) if (D.species[sp]) { v += inc(sp); n++; }
        // まだ出てきていない相手: いわタイプのダメージは平均してふつうくらい。まきびしは浮いている相手(ひこう・ふうせん)を少し引く
        v += (rest.unseen || 0) * (m.side === 'stealthrock' ? 12.5 : [12.5, 100 / 6 - 12.5, 25 - 100 / 6][layers] * 0.8);
        n += rest.unseen || 0;
        if (!n) return;
        out[i] = 0.7 * v;
        why[i] = {kind: 'hazard', v: out[i], n};
      }
    });
    return {values: out, why};
  };
  // ---- 最後の1匹どうし(自分も相手も、もう控えがいない)の勝率 ----
  // 同じ技を使い続けたとき、相手を倒すまでのターン数の分布(乱数・急所1/24・命中・りゅうせいぐんなどの能力ダウン)から勝率を出す。
  // 相手は、こちらの技ごとに、いちばんこちらが勝ちにくい技を選ぶとみなす。変化技は1ターン休むのと同じ(まもるは両方が1ターン休む)。
  // 返り値: {p: 候補と同じ順の勝率(技でない候補は NaN), best} か、最後の1匹どうしでなければ null
  P.endgame = function (scn) {
    const D = this.D, rest = scn.op.rest;
    if (scn.forced || (scn.me.bench || []).length || !rest || (rest.seen || []).length || rest.unseen) return null;
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!me || !op) return null;
    const A = this.spec(me), O = this.spec(op), opMoves = this.likelyMoves(op);
    if (!opMoves.length) return null;
    const T = 8, meConds = F.meConds || {}, opConds = F.opConds || {}, c2 = cvOf(scn) >= 2, c3 = cvOf(scn) >= 3;
    // ダメージの分布(急所の割合は技・特性・持ち物から。v1 は 1/24、連続技は最小と最大の半々)
    const dmgDist = (r, rc, pc) => {
      const out = new Map(), add = (v, q) => out.set(v, (out.get(v) || 0) + q);
      const put = (x, w) => { if (!x) return; if (c2) { for (const [v, q] of distOf(x)) add(v, w * q); return; } if (x.exact) for (const v of x.list) add(v, w / x.list.length); else { add(x.min, w / 2); add(x.max, w / 2); } };
      const c = c2 ? pc : 1 / 24;
      put(r, rc ? 1 - c : 1); if (c > 0) put(rc, c);
      return [...out.entries()];
    };
    // seq: 1回目, 2回目, ... の技(最後の技をくり返す)。返り値: [P(t回目で倒す)](t=1..T)
    // 1ターンごとに、Y が自分で受ける(またはY が回復する)HP: 反動・吸収(相手に与えた分から)、いのちのたま、
    // 接触したときの相手の特性(さめはだ・てつのトゲ)と持ち物(ゴツゴツメット)、たべのこし、やけど・どく、すなあらし
    // v2: もうどくは1/16ずつ増える、ポイズンヒール、くろいヘドロ、グラスフィールドの回復、すなあらしを受けない特性・ぼうじんゴーグル
    // 返り値は1ターンごとの量の配列(T ターン分)
    const ab = X => this.K.abilityId(X.spec) || '';
    const meanDealt = (X, Y, mid, isMe) => { const r = this.K.rolls(X.spec, Y.spec, mid, false, F, isMe); return r ? Math.min(Y.cur, c2 ? meanOf(r) : (r.min + r.max) / 2) : 0; };
    const SAND_OK = new Set(['overcoat', 'sandveil', 'sandrush', 'sandforce', 'magicguard']);
    // v3: 自分の技で起きる分(吸収・かいがらのすず・反動・いのちのたま・接触)は、技が当たった割合をかけて、ターンの終わりの分と分けて返す
    //   {mv: [...], end: [...]}。mv は、先に動けば相手の攻撃を受ける前、後なら受けたあとに入る(吸収の回復が上限で消えないように)
    const chipOf3 = (Y, ymid, Z, isMeY) => {
      const m = D.moves[ymid], fx = (m && m.fx) || {}, mx = Y.mx, mg = ab(Y) === 'magicguard';
      let c = 0;
      if (m && m.cat !== 'Status') {
        const acc = this.accOf(Y, Z, ymid, F) * (Y.spec.status === 'par' ? 7 / 8 : 1), dealt = meanDealt(Y, Z, ymid, isMeY);
        c -= acc * this.healOf(Y, Z, ymid, dealt);
        if (fx.recoil && ab(Y) !== 'rockhead' && !mg) c += acc * fx.recoil * dealt;
        if (Y.spec.item === 'lifeorb' && !mg) c += acc * mx / 10;
        if (!mg) c += acc * this.contactChip(Y, Z, ymid) / 100 * mx;
      }
      const end = chipOf(Y, null, Z, isMeY);
      return {mv: Array.from({length: T}, () => Math.round(c)), end};
    };
    const chipOf = (Y, ymid, Z, isMeY) => {
      const m = D.moves[ymid], fx = (m && m.fx) || {}, mx = Y.mx;
      let c = 0;
      const tyY = Y.spec.types || (D.species[Y.spec.species] || {}).types || [];
      if (m && m.cat !== 'Status') {
        const dealt = meanDealt(Y, Z, ymid, isMeY);
        if (fx.recoil && ab(Y) !== 'rockhead' && ab(Y) !== 'magicguard') c += fx.recoil * dealt;
        if (fx.drain) c -= fx.drain * dealt;
        if (Y.spec.item === 'lifeorb' && ab(Y) !== 'magicguard') c += mx / 10;
        if (fx.contact && ab(Y) !== 'magicguard' && Y.spec.item !== 'protectivepads') {
          if (ab(Z) === 'roughskin' || ab(Z) === 'ironbarbs') c += mx / 8;
          if (Z.spec.item === 'rockyhelmet') c += mx / 6;
        }
      }
      const hb = c3 && Y.spec.healBlock;
      if (Y.spec.item === 'leftovers' && !hb) c -= mx / 16;
      const st = Y.spec.status || '';
      if (!c2) {
        if (ab(Y) !== 'magicguard') {
          if (st === 'brn') c += mx / 16;
          if (st === 'psn' || st === 'tox') c += mx / 8;
        }
        const v = Math.round(c); return Array.from({length: T}, () => v);
      }
      if (Y.spec.item === 'blacksludge') c += tyY.includes('Poison') ? (hb ? 0 : -mx / 16) : (ab(Y) === 'magicguard' ? 0 : mx / 8);
      if (F.terrain === 'grassyterrain' && this.grounded(Y, F) && !hb) c -= mx / 16;
      const mg = ab(Y) === 'magicguard';
      if (!mg && (F.weather === 'sandstorm' || F.weather === 'sand') && !tyY.some(t => t === 'Rock' || t === 'Ground' || t === 'Steel') && !SAND_OK.has(ab(Y)) && Y.spec.item !== 'safetygoggles') c += mx / 16;
      const out = [];
      for (let t = 0; t < T; t++) {
        let x = c;
        if (ab(Y) === 'poisonheal' && (st === 'psn' || st === 'tox')) x -= hb ? 0 : mx / 8;
        else if (!mg) {
          if (st === 'brn') x += mx / 16;
          if (st === 'psn') x += mx / 8;
          if (st === 'tox') x += mx * Math.min(15, (Y.spec.toxN || 1) + t) / 16;
        }
        out.push(Math.round(x));
      }
      return out;
    };
    // chip: 1ターンごとの Y の増減(配列)か、v3 の {mv, end}。yFirst: Y が先に動く(自分の技の分を、X の攻撃の前に入れる)
    const turns = (X, Y, seq, isMe, chip, yFirst) => {
      const cm = chip && chip.mv ? chip : null;
      const per = []; let bo = Object.assign({}, X.spec.boosts || {});
      for (let k = 0; k < 3; k++) {
        const mid = seq[Math.min(k, seq.length - 1)], m = D.moves[mid];
        const xs = Object.assign({}, X.spec, {boosts: Object.assign({}, bo)}), Xs = Object.assign({}, X, {spec: xs});
        const r = this.K.rolls(xs, Y.spec, mid, false, F, isMe), rc = this.K.rolls(xs, Y.spec, mid, true, F, isMe);
        // v2: 命中は特性・持ち物・天気も入れ、まひ(1/8で動けない)も入れる
        const acc = c2 && this.prioBlocked(Xs, Y, mid, F) ? 0 : c2 ? this.accOf(Xs, Y, mid, F) * (X.spec.status === 'par' ? 7 / 8 : 1) : (m.acc >= 101 || m.acc === true || !m.acc ? 1 : m.acc / 100);
        per.push({d: r ? dmgDist(r, rc, c2 ? this.critOf(Xs, Y, mid) : 0) : [], acc: r ? acc : 0, sv: c2 && this.survives(Xs, Y, mid, Y.cur), half: !!(r && r.halfCur)});
        if (m.selfBoost) for (const [st, x] of Object.entries(m.selfBoost)) bo[st] = Math.max(-6, Math.min(6, (bo[st] || 0) + x));
      }
      let cur = new Map([[Y.cur, 1]]); const res = [];
      // HPの増減を入れる(0以下は倒れた分に足す。回復は最大HPまで)
      const apply = (mp, d, out) => { let k = 0; for (const [h, p] of mp) { const h2 = Math.min(Y.mx, h - d); if (h2 <= 0) k += p; else out.set(h2, (out.get(h2) || 0) + p); } return k; };
      for (let t = 0; t < T; t++) {
        const u = per[Math.min(t, per.length - 1)], nx = new Map(); let ko = 0;
        if (cm && yFirst && cm.mv[t]) { const pre = new Map(); ko += apply(cur, cm.mv[t], pre); cur = pre; }
        for (const [h, p] of cur) {
          if (u.acc < 1) nx.set(h, (nx.get(h) || 0) + p * (1 - u.acc));
          // きあいのタスキ・がんじょう: 満タンからの1回は1残る
          const keep = u.sv && h >= Y.mx;
          // いかりのまえば: そのときのHPの半分
          for (const [v, q] of (u.half ? [[Math.max(1, Math.floor(h / 2)), 1]] : u.d)) { const w = p * u.acc * q; if (v >= h && !keep) ko += w; else { const h2 = v >= h ? 1 : h - v; nx.set(h2, (nx.get(h2) || 0) + w); } }
        }
        if (cm) {
          let m1 = nx;
          if (!yFirst && cm.mv[t]) { const post = new Map(); ko += apply(nx, cm.mv[t], post); m1 = post; }
          if (cm.end[t]) { const e2 = new Map(); ko += apply(m1, cm.end[t], e2); m1 = e2; }
          res.push(ko); cur = m1; continue;
        }
        // ターンの終わりの、Y 自身の反動などの分
        const ct = chip ? chip[t] : 0;
        if (ct) {
          const nx2 = new Map();
          for (const [h, p] of nx) { const h2 = Math.min(Y.mx, h - ct); if (h2 <= 0) ko += p; else nx2.set(h2, (nx2.get(h2) || 0) + p); }
          res.push(ko); cur = nx2; continue;
        }
        res.push(ko); cur = nx;
      }
      return res;
    };
    const shift = ta => [0].concat(ta.slice(0, T - 1));
    const win = (ta, tb, pF) => {
      let first = 0, second = 0, cb = 0;
      for (let t = 0; t < T; t++) { first += ta[t] * (1 - cb); cb += tb[t]; second += ta[t] * (1 - cb); }
      const tailA = 1 - ta.reduce((a, b) => a + b, 0), tailB = 1 - tb.reduce((a, b) => a + b, 0);
      return pF * first + (1 - pF) * second + 0.5 * tailA * tailB;
    };
    const FT = new Set(['fakeout', 'firstimpression', 'matblock']);
    const myDmg = scn.cands.filter(c => c.kind === 'move' && D.moves[c.id] && D.moves[c.id].cat !== 'Status').map(c => c.id);
    const meanPct = mid => { const r = this.K.rolls(A.spec, O.spec, mid, false, F, true); return r ? (r.min + r.max) / 2 * ((D.moves[mid].acc >= 101 || !D.moves[mid].acc) ? 1 : D.moves[mid].acc / 100) : 0; };
    const alt = myDmg.filter(x => !FT.has(x)).sort((a, b) => meanPct(b) - meanPct(a))[0] || null;
    // 倒すまでのターン数は、お互いの技の組み合わせごと(反動などは、自分の技で自分が受けるので)
    const memo = new Map();
    const tPair = (a, b) => {
      const k = a + '|' + b; if (memo.has(k)) return memo.get(k);
      const aseq = a && FT.has(a) && alt ? [a, alt] : [a];
      const ta = a ? turns(A, O, aseq, true, chipOf(O, b, A, false)) : null;
      const tb = turns(O, A, [b], false, a ? chipOf(A, a, O, true) : chipOf(A, alt || myDmg[0], O, true));
      const v = {ta, tb}; memo.set(k, v); return v;
    };
    // v3: 行動順で、自分の技の分(吸収の回復など)が入る時が変わるので、自分が先(F)と後(S)の両方を作る
    const tPair3 = (a, b) => {
      const k = '3|' + a + '|' + b; if (memo.has(k)) return memo.get(k);
      const aseq = a && FT.has(a) && alt ? [a, alt] : [a];
      const cO = chipOf3(O, b, A, false), cA = chipOf3(A, a || alt || myDmg[0], O, true);
      const v = {taF: a ? turns(A, O, aseq, true, cO, false) : null, taS: a ? turns(A, O, aseq, true, cO, true) : null,
        tbF: turns(O, A, [b], false, cA, true), tbS: turns(O, A, [b], false, cA, false)};
      memo.set(k, v); return v;
    };
    const win3 = (x, pF, sa, sb) => {
      const f = y => (sa ? shift(y) : y), g = y => (sb ? shift(y) : y);
      const one = (ta, tb, first) => {
        let s = 0, cb = 0;
        for (let t = 0; t < T; t++) { if (first) { s += ta[t] * (1 - cb); cb += tb[t]; } else { cb += tb[t]; s += ta[t] * (1 - cb); } }
        return s + 0.5 * (1 - ta.reduce((a, b) => a + b, 0)) * (1 - tb.reduce((a, b) => a + b, 0));
      };
      return pF * one(f(x.taF), g(x.tbF), true) + (1 - pF) * one(f(x.taS), g(x.tbS), false);
    };
    const taOfB = (a, b) => tPair(a, b).ta;
    const pOrder = (pa, pb) => { const f = this.order(A, O, F, meConds, opConds, pa, pb); return f === 0.5 ? 0.5 : f; };
    const pr = (X, mid) => c2 ? this.prioOf(X, mid, F) : (D.moves[mid].pri || 0);
    const vs = (a, b) => {
      let tb = tPair(a, b).tb;
      if (a === 'fakeout') tb = shift(tb); // ねこだまし(必ず先に動く)でひるむ1ターン
      // 1回目のあとは、ふつうの技の順番(であいがしらのあとは別の技)
      const pa = FT.has(a) && alt ? pr(A, alt) : pr(A, a);
      if (c3) return win3(tPair3(a, b), pOrder(pa, pr(O, b)), false, a === 'fakeout');
      return win(taOfB(a, b), tb, pOrder(pa, pr(O, b)));
    };
    const p = scn.cands.map(c => {
      if (c.kind !== 'move') return NaN;
      const m = D.moves[c.id]; if (!m) return NaN;
      let worst = Infinity;
      for (const b of opMoves) {
        let v;
        if (m.cat !== 'Status') v = vs(c.id, b);
        else {
          // 変化技: 1ターン休んでから、いちばんよい攻撃技(まもるは、相手も1ターン休む)
          v = 0;
          for (const a of myDmg) if (!FT.has(a)) {
            if (c3) { v = Math.max(v, win3(tPair3(a, b), pOrder(pr(A, a), pr(O, b)), true, !!m.protect)); continue; }
            const tp = tPair(a, b); const tb = m.protect ? shift(tp.tb) : tp.tb; v = Math.max(v, win(shift(tp.ta), tb, pOrder(pr(A, a), pr(O, b))));
          }
          if (m.protect) v -= 0.03;
        }
        if (v < worst) worst = v;
      }
      return Math.max(0, Math.min(1, worst));
    });
    const best = Math.max(...p.filter(Number.isFinite));
    return Number.isFinite(best) ? {p, best} : null;
  };
  // 点数に足す分: 勝率のlogitの差(いちばんよい候補を0、ほかはマイナス。-4まで)
  P.endgameTerms = function (eg, w) {
    if (!eg || !w) return null;
    const lg = x => Math.log(Math.max(x, 1e-3) / Math.max(1 - x, 1e-3)), b = lg(eg.best);
    return eg.p.map(x => Number.isFinite(x) ? w * Math.max(-4, Math.min(0, lg(x) - b)) : 0);
  };
  // 記録から絞り込んだ相手の型のうち、標準の型にいちばん近いもの(対戦時に使う)
  P.repSet = function (species, inf) {
    if (!inf || !inf.combos || !inf.combos.length) return null;
    const std = this.stdSet(species), stdN = this.D.natures[std.nature];
    let best = null, bd = Infinity;
    for (const c of inf.combos) {
      const sp = Object.assign({}, std.sp);
      let d = 0;
      for (const [st, vals] of Object.entries(c.sp || {})) {
        const v = vals.reduce((a, x) => Math.abs(x - std.sp[st]) < Math.abs(a - std.sp[st]) ? x : a, vals[0]);
        d += Math.abs(v - std.sp[st]); sp[st] = v;
      }
      if (c.hp) { const v = c.hp.reduce((a, x) => Math.abs(x - std.sp.hp) < Math.abs(a - std.sp.hp) ? x : a, c.hp[0]); d += Math.abs(v - std.sp.hp); sp.hp = v; }
      if (c.nat.plus !== stdN.plus) d += 6;
      if (c.item !== '_none') d += 3;
      if (d < bd) { bd = d; best = {nature: c.nat.id, sp, item: c.item === '_none' ? null : c.item, ability: c.ab}; }
    }
    return best;
  };
  CalcFeat.KEYS = KEYS; CalcFeat.STATE_KEYS = STATE_KEYS; CalcFeat.CAND_KEYS = CAND_KEYS; CalcFeat.PV_KEYS = PV_KEYS;
  if (typeof module !== 'undefined' && module.exports) module.exports = CalcFeat; else root.CalcFeat = CalcFeat;
})(typeof self !== 'undefined' ? self : this);
