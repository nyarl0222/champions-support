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
    return Object.assign({}, m, {species: to, ability: s.ab[0], abilityNow: null, typesNow: null, item: s.stone || this.K.stoneOf(to), itemGone: false, megaFrom: m.species});
  };
  P.spec = function (m) {
    const st = m.set || this.stdSet(m.species);
    const mx = this.K.maxHP(m.species, (st.sp || {}).hp || 0);
    const sd = this.D.species[m.species];
    // メガシンカした姿の特性は1つだけ(元の姿の特性は引き継がない)
    const spec = {species: m.species, nature: st.nature, sp: Object.assign({}, st.sp), item: m.itemGone ? null : (m.item || null),
      ability: m.abilityNow || (sd && sd.mega ? sd.ab[0] : (m.ability || null)), boosts: Object.assign({}, m.boosts || {}), status: m.status || ''};
    // 対戦中に変わったタイプ・倒れた味方の数(メガシンカした姿ではタイプの変化は消える)
    if (m.typesNow) spec.types = m.typesNow.slice();
    if (m.alliesDown) spec.alliesFainted = m.alliesDown;
    spec.curHP = Math.max(1, Math.round((m.hp == null ? 1 : m.hp) * mx));
    return {spec, mx, cur: Math.max(0, Math.round((m.hp == null ? 1 : m.hp) * mx))};
  };
  P.ok = function (m) { return !!(m && this.D.species[m.species]); };
  // 相手が使いそうな攻撃技: 見えた技 + 足りない分はよく使われる技
  P.likelyMoves = function (m) {
    const D = this.D, dmg = x => D.moves[x] && D.moves[x].cat !== 'Status';
    // こだわり系の持ち物で技が固定されている相手は、その技だけ
    if (m.locked && D.moves[m.locked]) return dmg(m.locked) ? [m.locked] : [];
    // blocked: 今は使えない技(であいがしらは出てすぐだけ、など。アプリが技の条件から決める)
    const bl = new Set(m.blocked || []);
    const out = (m.moves || []).filter(x => dmg(x) && !bl.has(x));
    const s = D.species[m.species], u = D.usage && s ? D.usage[s.base] : null;
    if ((m.moves || []).length >= 4) return out;
    // 足りない分: 型のデータがあれば、見えた技から見た型で持っていそうな順(物理のガブリアスに特殊技を足さない、など)
    const odds = this.moveOdds(m);
    const order = odds ? Object.keys(odds).sort((a, b) => odds[b] - odds[a]) : (u ? u.moves.map(x => x[0]) : []);
    for (const k of order) { if (out.length >= 4) break; if (dmg(k) && !out.includes(k) && !bl.has(k)) out.push(k); }
    return out;
  };
  // 1回の攻撃: 最大HPに対する割合 [最小, 最大] と、今のHPを削りきる乱数の割合
  P.hit = function (att, def, mid, field, attackerIsMe) {
    const r = this.K.rolls(att.spec, def.spec, mid, false, field, attackerIsMe);
    if (!r) return null;
    const cur = def.cur;
    let ko;
    if (r.exact) ko = r.list.filter(x => x >= cur).length / r.list.length;
    else ko = r.min >= cur ? 1 : (r.max < cur ? 0 : 0.5);
    let ko2;
    if (r.exact) ko2 = r.list.filter(x => 2 * x >= cur).length / r.list.length;
    else ko2 = 2 * r.min >= cur ? 1 : (2 * r.max < cur ? 0 : 0.5);
    return {min: r.min / def.mx * 100, max: r.max / def.mx * 100, ko, ko2};
  };
  P.order = function (a, b, field, aConds, bConds, priA, priB) {
    if (priA !== priB) return priA > priB ? 1 : 0;
    const sa = this.K.speed(a.spec, field, aConds), sb = this.K.speed(b.spec, field, bConds);
    if (sa === sb) return 0.5;
    return (field.trickroom ? sa < sb : sa > sb) ? 1 : 0;
  };
  P.hazard = function (m, conds) {
    const t = this.D.species[m.species].types;
    let h = 0;
    if (conds.stealthrock) h += 12.5 * this._eff('Rock', t);
    if (conds.spikes && !t.includes('Flying') && m.item !== 'airballoon') h += [0, 12.5, 100 / 6, 25][Math.min(3, conds.spikes)];
    return h;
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
        f.cf_first = this.order(A, O, F, meConds, opConds, m.pri || 0, 0);
        if (m.cat === 'Status') { f.cf_dmin = 0; f.cf_dmax = 0; f.cf_ko = 0; f.cf_2hko = 0; f.cf_kofirst = 0; return; }
        const h = this.hit(A, O, c.id, F, true); if (!h) return;
        f.cf_dmin = h.min; f.cf_dmax = h.max; f.cf_ko = h.ko; f.cf_2hko = h.ko2; f.cf_kofirst = h.ko * f.cf_first;
        if (h.max > mb) mb = h.max; if (h.ko > mk) mk = h.ko;
      } else {
        const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
        const B = this.spec(b); B.spec.boosts = {};
        const hz = this.hazard(b, meConds);
        let inMax = 0, inKo = 0;
        for (const mid of opMoves) {
          const h = this.hit(O, B, mid, F, false); if (!h) continue;
          inMax = Math.max(inMax, h.max + hz);
          // 出てきたときの設置技のダメージを引いた残りHPで、倒されるかを見る
          const r = this.K.rolls(O.spec, B.spec, mid, false, F, false);
          if (r) { const cur = Math.max(0, B.cur - hz / 100 * B.mx); const k = r.exact ? r.list.filter(x => x >= cur).length / r.list.length : (r.min >= cur ? 1 : r.max < cur ? 0 : 0.5); inKo = Math.max(inKo, k); }
        }
        f.cf_sw_in = opMoves.length ? inMax : hz;
        f.cf_sw_in_ko = opMoves.length ? inKo : 0;
        // 次のターンに動くときは、メガシンカできるならメガシンカ後の姿(HPは出てきたときと同じ割合)
        const bf = this.form(b);
        const BO = bf === b ? B : this.spec(bf); BO.spec.boosts = {};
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
    const best = (A, B, moves, meAtt) => { let mx = 0; for (const mid of moves) { const h = this.hit(A, B, mid, F, meAtt); if (h && h.max > mx) mx = h.max; } return mx; };
    const off = [], dfn = [], fast = [];
    for (let i = 0; i < my.length; i++) {
      off.push([]); dfn.push([]); fast.push([]);
      for (let j = 0; j < op.length; j++) {
        if (!my[i] || !op[j]) { off[i].push(NaN); dfn[i].push(NaN); fast[i].push(NaN); continue; }
        off[i].push(best(my[i], op[j], myMv[i], true));
        dfn[i].push(best(op[j], my[i], opMv[j], false));
        fast[i].push(this.order(my[i], op[j], F, {}, {}, 0, 0));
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

  // ---- 1ターン先の試算 ----
  // 相手は「今の自分の場のポケモンに一番効く技」を選びやすいとみなし、各候補の1ターン後のHP差の期待値を返す
  P.lookahead = function (scn, tau, detail) {
    const out = scn.cands.map(() => 0);
    const det = {opMoves: [], pb: [], per: scn.cands.map(() => [])};
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!this.ok(me) || !this.ok(op)) { if (detail) { det.values = out; return det; } return out; }
    const meConds = F.meConds || {}, opConds = F.opConds || {};
    const A = this.spec(me), O = this.spec(op);
    const opMoves = this.likelyMoves(op);
    const KO = 50; // 倒す・倒されるの重み(HPの%に換算)
    const mean = r => r.exact ? r.list.reduce((a, b) => a + b, 0) / r.list.length : (r.min + r.max) / 2;
    const koP = (r, cur) => r.exact ? r.list.filter(x => x >= cur).length / r.list.length : (r.min >= cur ? 1 : r.max < cur ? 0 : 0.5);
    // 相手の技の選び方
    const vsMe = opMoves.map(mid => { const r = this.K.rolls(O.spec, A.spec, mid, false, F, false); return r ? mean(r) / A.mx * 100 : 0; });
    const t = tau || 15, mx = Math.max(0, ...vsMe);
    let pb = vsMe.map(v => Math.exp((v - mx) / t)); const z = pb.reduce((a, b) => a + b, 0) || 1; pb = pb.map(x => x / z);
    det.opMoves = opMoves; det.pb = pb; det.vsMe = vsMe;
    const opHp = O.cur / O.mx * 100, myHp = A.cur / A.mx * 100;
    scn.cands.forEach((c, i) => {
      if (!opMoves.length) return;
      let v = 0;
      opMoves.forEach((bmid, bi) => {
        const pbi = pb[bi], bm = this.D.moves[bmid];
        if (c.kind === 'switch') {
          const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
          const Bs = this.spec(b); Bs.spec.boosts = {};
          const hz = this.hazard(b, meConds) / 100 * Bs.mx;
          const r = this.K.rolls(O.spec, Bs.spec, bmid, false, F, false);
          const dm = r ? Math.min(Bs.cur, mean(r) + hz) : hz;
          const ko = r ? koP(r, Math.max(0, Bs.cur - hz)) : 0;
          // 交代先が受けるダメージ(交代先の最大HPに対する%)と、倒される危険
          v += pbi * (-(dm / Bs.mx * 100) - KO * ko);
          det.per[i].push({move: bmid, p: pbi, taken: dm / Bs.mx * 100, koed: ko});
          return;
        }
        const m = this.D.moves[c.id]; if (!m) return;
        const first = this.order(A, O, F, meConds, opConds, m.pri || 0, bm.pri || 0);
        const rb = this.K.rolls(O.spec, A.spec, bmid, false, F, false);
        const dB = rb ? Math.min(myHp, mean(rb) / A.mx * 100) : 0, kB = rb ? koP(rb, A.cur) : 0;
        let dA = 0, kA = 0;
        if (m.cat !== 'Status') { const ra = this.K.rolls(A.spec, O.spec, c.id, false, F, true); if (ra) { dA = Math.min(opHp, mean(ra) / O.mx * 100); kA = koP(ra, O.cur); } }
        // 先に動いた方が倒せば、後の方は動けない
        const pFirst = first === 0.5 ? 0.5 : first;
        const myDealt = pFirst * dA + (1 - pFirst) * (1 - kB) * dA;
        const opDealt = (1 - pFirst) * dB + pFirst * (1 - kA) * dB;
        const myKo = pFirst * kA + (1 - pFirst) * (1 - kB) * kA;
        const opKo = (1 - pFirst) * kB + pFirst * (1 - kA) * kB;
        // 吸収(ドレインパンチなど)・反動・いのちのたま・バインドのダメージ(自分のHP%と相手のHP%で、それぞれ)
        const side = (fx, dealt, atkMx, defMx, hp, taken, item, cat) => {
          let x = 0; const hpDealt = dealt / 100 * defMx;
          if (fx.drain) x += Math.min(hpDealt * fx.drain / atkMx * 100, Math.max(0, 100 - hp + taken));
          if (fx.recoil) x -= hpDealt * fx.recoil / atkMx * 100;
          if (item === 'lifeorb' && cat !== 'Status' && dealt > 0) x -= 10;
          return x;
        };
        const fxA = m.fx || {}, fxB = bm.fx || {};
        const selfA = side(fxA, myDealt, A.mx, O.mx, myHp, opDealt, A.spec.item, m.cat), selfB = side(fxB, opDealt, O.mx, A.mx, opHp, myDealt, O.spec.item, bm.cat);
        const trapA = m.vol === 'partiallytrapped' && !(op.vol || []).includes('partiallytrapped') && dA > 0 ? (A.spec.item === 'bindingband' ? 100 / 6 : 12.5) * (1 - myKo) : 0;
        v += pbi * (myDealt - opDealt + KO * (myKo - opKo) + selfA - selfB + trapA);
        det.per[i].push({move: bmid, p: pbi, first: pFirst, dealt: myDealt, taken: opDealt, ko: myKo, koed: opKo, self: selfA, opSelf: selfB, trap: trapA});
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
  P.lookahead2 = function (scn, tau, opt) {
    const v2 = !!(opt && opt.v >= 2);
    const out = scn.cands.map(() => 0);
    const F = scn.field, me = this.ok(scn.me.active) ? this.form(scn.me.active) : null, op = this.ok(scn.op.active) ? this.form(scn.op.active) : null;
    if (!this.ok(op)) return out;
    const meConds = F.meConds || {}, opConds = F.opConds || {};
    const O = this.spec(op), opMoves = this.likelyMoves(op);
    if (!opMoves.length) return out;
    const KO = 50, t = tau || 15;
    const mean = r => r.exact ? r.list.reduce((a, b) => a + b, 0) / r.list.length : (r.min + r.max) / 2;
    const koP = (r, cur) => cur <= 0 ? 1 : r.exact ? r.list.filter(x => x >= cur).length / r.list.length : (r.min >= cur ? 1 : r.max < cur ? 0 : 0.5);
    // X(自分の側)と相手が1ターン戦ったとき、X がいちばんよい技を選んだときの見込み。xCur・oCur は今のHP(実数)
    const duel = (X, xMoves, xCur, oCur) => {
      if (xCur <= 0) return -KO;
      const vs = opMoves.map(b => { const r = this.K.rolls(O.spec, X.spec, b, false, F, false); return r ? mean(r) / X.mx * 100 : 0; });
      const mx = Math.max(0, ...vs);
      let pb = vs.map(v => Math.exp((v - mx) / t)); const z = pb.reduce((a, b) => a + b, 0) || 1; pb = pb.map(x => x / z);
      const xHp = xCur / X.mx * 100, oHp = oCur / O.mx * 100;
      let best = -Infinity;
      for (const mid of (xMoves.length ? xMoves : [null])) {
        const m = mid ? this.D.moves[mid] : null; if (mid && !m) continue;
        let v = 0;
        opMoves.forEach((b, bi) => {
          const bm = this.D.moves[b];
          const first = this.order(X, O, F, meConds, opConds, m ? m.pri || 0 : 0, bm.pri || 0), pF = first === 0.5 ? 0.5 : first;
          const rb = this.K.rolls(O.spec, X.spec, b, false, F, false);
          const dB = rb ? Math.min(xHp, mean(rb) / X.mx * 100) : 0, kB = rb ? koP(rb, xCur) : 0;
          let dA = 0, kA = 0;
          if (m && m.cat !== 'Status') { const ra = this.K.rolls(X.spec, O.spec, mid, false, F, true); if (ra) { dA = Math.min(oHp, mean(ra) / O.mx * 100); kA = koP(ra, oCur); } }
          const myDealt = pF * dA + (1 - pF) * (1 - kB) * dA, opDealt = (1 - pF) * dB + pF * (1 - kA) * dB;
          const myKo = pF * kA + (1 - pF) * (1 - kB) * kA, opKo = (1 - pF) * kB + pF * (1 - kA) * kB;
          v += pb[bi] * (myDealt - opDealt + KO * (myKo - opKo));
        });
        if (v > best) best = v;
      }
      return best;
    };
    const A = this.ok(me) ? this.spec(me) : null;
    // 交代先が出たあと次のターンに戦う見込み(hit: このターンに相手の技を受けるか)。交代と、とんぼがえりなどで使う
    const benchValue = (b, hit, oCur) => {
      const Bs = this.spec(b); Bs.spec.boosts = {};
      const hz = this.hazard(b, meConds) / 100 * Bs.mx;
      const bf = this.form(b), BO = bf === b ? Bs : this.spec(bf); BO.spec.boosts = {};
      let cur = Math.max(0, Bs.cur - hz), pSurv = cur > 0 ? 1 : 0;
      if (hit && pbNow) {
        let taken = 0, ko = 0;
        opMoves.forEach((bmid, bi) => { const r = this.K.rolls(O.spec, Bs.spec, bmid, false, F, false); if (r) { taken += pbNow[bi] * Math.min(cur, mean(r)); ko += pbNow[bi] * koP(r, cur); } });
        cur = Math.max(1, cur - taken); pSurv *= 1 - ko;
      }
      return pSurv * duel(BO, (bf.moves || []).filter(x => this.D.moves[x]), cur / Bs.mx * BO.mx, oCur == null ? O.cur : oCur);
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
    // このターンの、相手の技の選び方(今の自分の場のポケモンに一番効く技を選びやすい)
    let pbNow = null, vsNow = null;
    if (A) {
      vsNow = opMoves.map(b => { const r = this.K.rolls(O.spec, A.spec, b, false, F, false); return r ? mean(r) / A.mx * 100 : 0; });
      const mx = Math.max(0, ...vsNow); pbNow = vsNow.map(v => Math.exp((v - mx) / t)); const z = pbNow.reduce((a, b) => a + b, 0) || 1; pbNow = pbNow.map(x => x / z);
    }
    scn.cands.forEach((c, i) => {
      if (c.kind === 'switch' && v2) {
        const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
        out[i] = benchValue(b, !scn.forced);
        return;
      }
      if (c.kind === 'switch') {
        const b = scn.me.bench[c.b]; if (!this.ok(b)) return;
        const Bs = this.spec(b); Bs.spec.boosts = {};
        const hz = this.hazard(b, meConds) / 100 * Bs.mx;
        // 次のターンに動くときは、メガシンカできるならメガシンカ後の姿(HPは同じ割合)
        const bf = this.form(b), BO = bf === b ? Bs : this.spec(bf); BO.spec.boosts = {};
        let cur = Math.max(0, Bs.cur - hz), pSurv = cur > 0 ? 1 : 0;
        if (!scn.forced && pbNow) {
          // 交代したターンは、相手の(今の場のポケモン向けの)技を受ける
          let taken = 0, ko = 0;
          opMoves.forEach((bmid, bi) => { const r = this.K.rolls(O.spec, Bs.spec, bmid, false, F, false); if (r) { taken += pbNow[bi] * Math.min(cur, mean(r)); ko += pbNow[bi] * koP(r, cur); } });
          cur = Math.max(1, cur - taken); pSurv *= 1 - ko;
        }
        const curF = cur / Bs.mx * BO.mx;
        out[i] = pSurv * duel(BO, (bf.moves || []).filter(x => this.D.moves[x]), curF, O.cur);
        return;
      }
      if (!A) return;
      // 技: このターンのあと、両方が残っていれば、同じ組み合わせでもう1ターン
      const m = this.D.moves[c.id]; if (!m) return;
      let myLeft = 0, opLeft = 0, both = 0, pAct = 0, pFirstAvg = 0, koSum = 0;
      opMoves.forEach((bmid, bi) => {
        const bm = this.D.moves[bmid], first = this.order(A, O, F, meConds, opConds, m.pri || 0, bm.pri || 0), pF = first === 0.5 ? 0.5 : first;
        const rb = this.K.rolls(O.spec, A.spec, bmid, false, F, false), dB = rb ? Math.min(A.cur, mean(rb)) : 0, kB = rb ? koP(rb, A.cur) : 0;
        let dA = 0, kA = 0;
        if (m.cat !== 'Status') { const ra = this.K.rolls(A.spec, O.spec, c.id, false, F, true); if (ra) { dA = Math.min(O.cur, mean(ra)); kA = koP(ra, O.cur); } }
        const myKo = pF * kA + (1 - pF) * (1 - kB) * kA, opKo = (1 - pF) * kB + pF * (1 - kA) * kB;
        const p = pbNow[bi];
        both += p * (1 - myKo) * (1 - opKo);
        myLeft += p * Math.max(1, A.cur - ((1 - pF) * dB + pF * (1 - kA) * dB));
        opLeft += p * Math.max(1, O.cur - (pF * dA + (1 - pF) * (1 - kB) * dA));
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
        const dA = Math.min(O.cur, mean(ra)) / O.mx * 100, kA = ra.exact ? ra.list.filter(x => x >= O.cur).length / ra.list.length : (ra.min >= O.cur ? 1 : 0);
        let dB = 0; for (const b of this.likelyMoves(op)) { const r = this.K.rolls(O.spec, A.spec, b, false, F, false); if (r) dB = Math.max(dB, Math.min(A.cur, mean(r)) / A.mx * 100); }
        out[i] = -pFail * (dA + 50 * kA + kA * dB);
        why[i] = {kind: 'sucker', pFail, loss: -out[i]};
        return;
      }
      if ((m.side === 'stealthrock' || m.side === 'spikes') && rest) {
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
    const T = 8, meConds = F.meConds || {}, opConds = F.opConds || {};
    const dmgDist = (r, rc) => {
      const out = new Map(), add = (v, q) => out.set(v, (out.get(v) || 0) + q);
      const put = (x, w) => { if (!x) return; if (x.exact) for (const v of x.list) add(v, w / x.list.length); else { add(x.min, w / 2); add(x.max, w / 2); } };
      put(r, rc ? 23 / 24 : 1); put(rc, 1 / 24);
      return [...out.entries()];
    };
    // seq: 1回目, 2回目, ... の技(最後の技をくり返す)。返り値: [P(t回目で倒す)](t=1..T)
    // 1ターンごとに、Y が自分で受ける(またはY が回復する)HP: 反動・吸収(相手に与えた分から)、いのちのたま、
    // 接触したときの相手の特性(さめはだ・てつのトゲ)と持ち物(ゴツゴツメット)、たべのこし、やけど・どく、すなあらし
    const ab = X => (X.spec.ability || '').toLowerCase().replace(/[^a-z0-9]/g, '');
    const meanDealt = (X, Y, mid, isMe) => { const r = this.K.rolls(X.spec, Y.spec, mid, false, F, isMe); return r ? Math.min(Y.cur, (r.min + r.max) / 2) : 0; };
    const chipOf = (Y, ymid, Z, isMeY) => {
      const m = D.moves[ymid], fx = (m && m.fx) || {}, mx = Y.mx;
      let c = 0;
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
      if (Y.spec.item === 'leftovers') c -= mx / 16;
      const st = Y.spec.status || '';
      if (ab(Y) !== 'magicguard') {
        if (st === 'brn') c += mx / 16;
        if (st === 'psn' || st === 'tox') c += mx / 8;
        const ty = (D.species[Y.spec.species] || {}).types || [];
        if (F.weather === 'sand' && !ty.some(t => t === 'Rock' || t === 'Ground' || t === 'Steel')) c += mx / 16;
      }
      return Math.round(c);
    };
    const turns = (X, Y, seq, isMe, chip) => {
      const per = []; let bo = Object.assign({}, X.spec.boosts || {});
      for (let k = 0; k < 3; k++) {
        const mid = seq[Math.min(k, seq.length - 1)], m = D.moves[mid];
        const xs = Object.assign({}, X.spec, {boosts: Object.assign({}, bo)});
        const r = this.K.rolls(xs, Y.spec, mid, false, F, isMe), rc = this.K.rolls(xs, Y.spec, mid, true, F, isMe);
        const acc = m.acc >= 101 || m.acc === true || !m.acc ? 1 : m.acc / 100;
        per.push({d: r ? dmgDist(r, rc) : [], acc: r ? acc : 0});
        if (m.selfBoost) for (const [st, x] of Object.entries(m.selfBoost)) bo[st] = Math.max(-6, Math.min(6, (bo[st] || 0) + x));
      }
      let cur = new Map([[Y.cur, 1]]); const res = [];
      for (let t = 0; t < T; t++) {
        const u = per[Math.min(t, per.length - 1)], nx = new Map(); let ko = 0;
        for (const [h, p] of cur) {
          if (u.acc < 1) nx.set(h, (nx.get(h) || 0) + p * (1 - u.acc));
          for (const [v, q] of u.d) { const w = p * u.acc * q; if (v >= h) ko += w; else nx.set(h - v, (nx.get(h - v) || 0) + w); }
        }
        // ターンの終わりの、Y 自身の反動などの分
        if (chip) {
          const nx2 = new Map();
          for (const [h, p] of nx) { const h2 = Math.min(Y.mx, h - chip); if (h2 <= 0) ko += p; else nx2.set(h2, (nx2.get(h2) || 0) + p); }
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
    const taOfB = (a, b) => tPair(a, b).ta;
    const pOrder = (pa, pb) => { const f = this.order(A, O, F, meConds, opConds, pa, pb); return f === 0.5 ? 0.5 : f; };
    const vs = (a, b) => {
      const ma = D.moves[a], mb = D.moves[b];
      let tb = tPair(a, b).tb;
      if (a === 'fakeout') tb = shift(tb); // ねこだまし(必ず先に動く)でひるむ1ターン
      // 1回目のあとは、ふつうの技の順番(であいがしらのあとは別の技)
      const pa = FT.has(a) && alt ? (D.moves[alt].pri || 0) : (ma.pri || 0);
      return win(taOfB(a, b), tb, pOrder(pa, mb.pri || 0));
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
          for (const a of myDmg) if (!FT.has(a)) { const mb = D.moves[b], pr = tPair(a, b); const tb = m.protect ? shift(pr.tb) : pr.tb; v = Math.max(v, win(shift(pr.ta), tb, pOrder(D.moves[a].pri || 0, mb.pri || 0))); }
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
