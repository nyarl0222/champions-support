// 正確なダメージ計算から、判断モデルに入れる数値(特徴量)を作る。
// 学習(Node: tools/calc_features.js)とアプリの両方でこのファイルを使うので、学習時と対戦時で計算がずれない。
//
// 場面(scn)の形:
//  {field:{weather,terrain,trickroom,meConds,opConds},
//   me:{active:Mon, bench:[Mon...]}, op:{active:Mon},
//   cands:[{kind:'move',id} | {kind:'switch',b:控えの番号}], forced:bool}
//  Mon: {species,hp(0〜1),status,boosts,moves[],item,itemGone,ability, set?:{nature,sp}}
//  set がないポケモンは「標準の型」(攻撃側の能力に32と性格補正、HP16、素早さ18)とみなす。
(function (root) {
  'use strict';
  const STATE_KEYS = ['cf_my_best', 'cf_my_ko', 'cf_op_best', 'cf_op_ko', 'cf_op_first', 'cf_op_known', 'cf_op_likely'];
  const CAND_KEYS = ['cf_dmin', 'cf_dmax', 'cf_ko', 'cf_2hko', 'cf_first', 'cf_kofirst',
    'cf_sw_in', 'cf_sw_in_ko', 'cf_sw_out', 'cf_sw_out_ko', 'cf_sw_first'];
  const KEYS = STATE_KEYS.concat(CAND_KEYS);

  function CalcFeat(K, D) { this.K = K; this.D = D; }
  const P = CalcFeat.prototype;

  // 標準の型(学習時は両方、対戦時は型が分からない相手に使う)
  P.stdSet = function (species) {
    const s = this.D.species[species];
    const off = s && s.bs.atk >= s.bs.spa ? 'atk' : 'spa';
    const sp = {hp: 16, atk: 0, def: 0, spa: 0, spd: 0, spe: 18}; sp[off] = 32;
    return {nature: off === 'atk' ? 'adamant' : 'modest', sp};
  };
  P.spec = function (m) {
    const st = m.set || this.stdSet(m.species);
    const mx = this.K.maxHP(m.species, (st.sp || {}).hp || 0);
    const spec = {species: m.species, nature: st.nature, sp: Object.assign({}, st.sp), item: m.itemGone ? null : (m.item || null),
      ability: m.ability || null, boosts: Object.assign({}, m.boosts || {}), status: m.status || ''};
    spec.curHP = Math.max(1, Math.round((m.hp == null ? 1 : m.hp) * mx));
    return {spec, mx, cur: Math.max(0, Math.round((m.hp == null ? 1 : m.hp) * mx))};
  };
  P.ok = function (m) { return !!(m && this.D.species[m.species]); };
  // 相手が使いそうな攻撃技: 見えた技 + 足りない分は上位勢がよく使う技
  P.likelyMoves = function (m) {
    const D = this.D, dmg = x => D.moves[x] && D.moves[x].cat !== 'Status';
    const out = (m.moves || []).filter(dmg);
    const s = D.species[m.species], u = D.usage && s ? D.usage[s.base] : null;
    if (u && (m.moves || []).length < 4) for (const [k] of u.moves) { if (out.length >= 4) break; if (dmg(k) && !out.includes(k)) out.push(k); }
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
    const F = scn.field, me = scn.me.active, op = scn.op.active;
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
        let outMax = 0, outKo = 0;
        for (const mid of (b.moves || [])) {
          const m = this.D.moves[mid]; if (!m || m.cat === 'Status') continue;
          const h = this.hit(B, O, mid, F, true); if (!h) continue;
          outMax = Math.max(outMax, h.max); outKo = Math.max(outKo, h.ko);
        }
        f.cf_sw_out = outMax; f.cf_sw_out_ko = outKo;
        f.cf_sw_first = this.order(B, O, F, meConds, opConds, 0, 0);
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
  CalcFeat.KEYS = KEYS; CalcFeat.STATE_KEYS = STATE_KEYS; CalcFeat.CAND_KEYS = CAND_KEYS;
  if (typeof module !== 'undefined' && module.exports) module.exports = CalcFeat; else root.CalcFeat = CalcFeat;
})(typeof self !== 'undefined' ? self : this);
