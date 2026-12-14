// パーティの分析(パーティの画面に出す): タイプ相性・素早さ・よく使われる相手との相性・技の範囲・ルールのチェック。
// どれも、その場の計算だけ(AIのトークンは使わない)。相手はゲーム内の使用率の上位から、いちばん多い型で計算する。
// team: アプリのパーティ [{species, item, ability, nature, sp:{hp,...}, moves:[4], mega(メガシンカ先の種族) or null}]
(function (root) {
  'use strict';
  function Analysis(D, CF, K) { this.D = D; this.CF = CF; this.K = K; }
  const P = Analysis.prototype;
  const TYPES = ['Normal', 'Fire', 'Water', 'Electric', 'Grass', 'Ice', 'Fighting', 'Poison', 'Ground', 'Flying', 'Psychic', 'Bug', 'Rock', 'Ghost', 'Dragon', 'Dark', 'Steel', 'Fairy'];
  // 特性で受けるダメージが変わるタイプ(0: 無効、0.5: 半分)
  const AB_TYPE = {
    levitate: {Ground: 0}, eartheater: {Ground: 0}, flashfire: {Fire: 0}, wellbakedbody: {Fire: 0},
    waterabsorb: {Water: 0}, stormdrain: {Water: 0}, dryskin: {Water: 0, Fire: 1.25}, voltabsorb: {Electric: 0}, lightningrod: {Electric: 0}, motordrive: {Electric: 0},
    sapsipper: {Grass: 0}, thickfat: {Fire: 0.5, Ice: 0.5}, heatproof: {Fire: 0.5}, waterbubble: {Fire: 0.5}, purifyingsalt: {Ghost: 0.5}, fluffy: {Fire: 2}
  };
  P.TYPES = TYPES;
  const CHOICE = new Set(['choiceband', 'choicespecs', 'choicescarf']);

  // メガシンカするならメガシンカ後の姿(タイプ・特性)。パーティのメンバー t から
  P.formOf = function (t) {
    const D = this.D, f = t.mega && D.species[t.mega] ? t.mega : t.species, s = D.species[f];
    return {species: f, types: s.types, ability: s.mega ? s.ab[0] : t.ability};
  };
  P.eff = function (type, types, ability, item) {
    let x = this.CF._eff(type, types);
    const a = AB_TYPE[ability] && AB_TYPE[ability][type];
    if (a != null) x *= a;
    if (type === 'Ground' && item === 'airballoon') x = 0;
    return x;
  };

  // ---- タイプ相性表: 攻撃のタイプ × 自分の6匹(受けるダメージの倍率) ----
  P.typeTable = function (team) {
    const rows = TYPES.map(type => {
      const per = team.map(t => { const f = this.formOf(t); return this.eff(type, f.types, f.ability, t.mega ? null : t.item); });
      const weak = per.filter(x => x > 1).length, res = per.filter(x => x < 1).length, imm = per.filter(x => x === 0).length;
      return {type, per, weak, res, imm, hole: weak >= 3 && res === 0, bad: weak - res};
    });
    return rows;
  };

  // ---- 相手の素早さ(使用率の上位 n 種族の、型ごとの振り方と、こだわりスカーフの割合) ----
  P.oppSpeeds = function (n) {
    const D = this.D, out = [];
    const nat = (id, st) => { const x = D.natures[id] || {}; return x.plus === st && x.minus !== st ? 1.1 : x.minus === st && x.plus !== st ? 0.9 : 1; };
    const top = Object.entries(D.usage || {}).filter(([b]) => D.species[b] && !D.species[b].mega).sort((a, b) => (a[1].rank || 999) - (b[1].rank || 999) || b[1].n - a[1].n).slice(0, n || 30);
    for (const [b, u] of top) {
      const list = [];
      const sets = (D.sets || {})[b] || [];
      const tot = sets.reduce((a, k) => a + k.n, 0) || 1;
      for (const k of sets) {
        const form = k.mega && D.species[k.mega] ? k.mega : b, bs = D.species[form].bs.spe;
        const sps = (k.spreads || []).filter(x => D.natures[x[0]]);
        const sw = sps.reduce((a, x) => a + x[2], 0) || 1;
        const scarf = k.mega ? 0 : ((k.items || []).find(x => x[0] === 'choicescarf') || [0, 0])[1] / Math.max(1, k.nItem || k.n);
        const add = (v, w) => { if (w <= 0) return; list.push({v, w, form, scarf: false}); };
        if (!sps.length) { add(Math.floor(bs + 20 + 16), k.n / tot); continue; }
        for (const x of sps.slice(0, 4)) {
          const v = Math.floor(nat(x[0], 'spe') * (bs + x[1][5] + 20)), w = k.n / tot * x[2] / sw;
          add(v, w * (1 - scarf));
          if (scarf > 0) list.push({v: Math.floor(v * 1.5), w: w * scarf, form, scarf: true});
        }
      }
      if (!list.length) continue;
      const z = list.reduce((a, x) => a + x.w, 0);
      list.forEach(x => { x.w /= z; });
      out.push({species: b, rank: u.rank || null, n: u.n, list: list.sort((a, c) => c.v - a.v)});
    }
    return out;
  };
  // 自分の6匹の素早さ(メガシンカ後・こだわりスカーフ込み)と、上位の相手より速い割合
  P.speedTable = function (team, n) {
    const opp = this.oppSpeeds(n || 30), D = this.D;
    const W = opp.reduce((a, o) => a + o.n, 0) || 1;
    return team.map(t => {
      const f = this.formOf(t), nt = D.natures[t.nature] || {}, st = D.species[f.species].bs.spe;
      const m = nt.plus === 'spe' && nt.minus !== 'spe' ? 1.1 : nt.minus === 'spe' && nt.plus !== 'spe' ? 0.9 : 1;
      let v = Math.floor(m * (st + ((t.sp || {}).spe || 0) + 20));
      if (!t.mega && t.item === 'choicescarf') v = Math.floor(v * 1.5);
      let faster = 0, tie = 0;
      const lose = [], near = [];
      for (const o of opp) {
        let pf = 0, pt = 0;
        for (const x of o.list) { if (v > x.v) pf += x.w; else if (v === x.v) pt += x.w; }
        faster += o.n / W * pf; tie += o.n / W * pt;
        if (1 - pf - pt > 0.5) lose.push({species: o.species, p: 1 - pf - pt});
        // いちばん多い振り方との差が小さい相手(能力ポイント数点で変わる)
        const main = o.list.filter(x => !x.scarf).sort((a, b) => b.w - a.w)[0];
        if (main && Math.abs(main.v - v) <= 4) near.push({species: o.species, v: main.v, form: main.form});
      }
      return {species: t.species, form: f.species, speed: v, faster, tie, lose: lose.sort((a, b) => b.p - a.p), near};
    });
  };

  // ---- よく使われる相手(上位 n)との1対1: 先に倒せるか、打ち合いで勝てるか ----
  // off: 自分のいちばん効く技の最大ダメージ(相手の最大HPの%)、def: 相手のいちばん効く技(自分の最大HPの%)、first: 1 先に動ける / 0 相手が先 / 0.5 同じ速さ
  P.mySide = function (team) {
    const CF = this.CF;
    return team.map(t => {
      const m = {species: t.species, moves: t.moves.filter(Boolean), item: t.item || null, ability: t.ability, set: {nature: t.nature || 'serious', sp: Object.assign({}, t.sp)}, canMega: !!t.mega, megaTo: t.mega || null, hp: 1};
      const f = CF.form(m);
      return {t, f, s: CF.spec(f), mv: CF.likelyMoves(f)};
    });
  };
  P.oppSide = function (species) {
    const CF = this.CF, f = CF.form({species, hp: 1, canMega: true});
    return {species, f, s: CF.spec(f), mv: CF.likelyMoves(f)};
  };
  P.duel = function (a, o) {
    const CF = this.CF, F = {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}};
    const best = (A, B, moves, att) => { let b = {d: 0, avg: 0, m: null}; for (const mid of moves) { const h = CF.hit(A, B, mid, F, att); if (h && h.max > b.d) b = {d: h.max, avg: h.mean != null ? h.mean : (h.min + h.max) / 2, m: mid}; } return b; };
    const off = best(a.s, o.s, a.mv, true), def = best(o.s, a.s, o.mv, false);
    // 先に動けるか: お互いのいちばん効く技の優先度(であいがしら・ふいうち・はやてのつばさなど)も入れる
    const pri = (X, m) => (m && this.D.moves[m] ? (CF.prioOf ? CF.prioOf(X, m, F) : this.D.moves[m].pri || 0) : 0);
    const first = CF.order(a.s, o.s, F, {}, {}, pri(a.s, off.m), pri(o.s, def.m));
    // 何回で倒せるか(平均のダメージ)。同じ回数なら先に動ける方の勝ち
    const nA = off.avg > 0 ? Math.ceil(100 / off.avg) : 99, nB = def.avg > 0 ? Math.ceil(100 / def.avg) : 99;
    const win = nA < nB || (nA === nB && first === 1) ? 1 : nA === nB && first === 0.5 ? 0.5 : 0;
    return {off, def, first, nA, nB, win};
  };
  P.matchups = function (team, n) {
    const D = this.D, my = this.mySide(team);
    const top = Object.entries(D.usage || {}).filter(([b]) => D.species[b] && !D.species[b].mega && !D.species[b].battleOnly).sort((a, b) => (a[1].rank || 999) - (b[1].rank || 999) || b[1].n - a[1].n).slice(0, n || 20);
    return top.map(([b, u]) => {
      const o = this.oppSide(b);
      const per = my.map(a => this.duel(a, o));
      const wins = per.map((r, i) => r.win >= 1 ? i : -1).filter(i => i >= 0);
      const koFirst = per.map((r, i) => r.off.d >= 100 && r.first === 1 ? i : -1).filter(i => i >= 0);
      const scared = per.filter(r => r.def.d >= 100 && r.first !== 1).length; // 先に一撃で倒されうる自分のポケモンの数
      return {species: b, form: o.f.species, rank: u.rank || null, per, wins, koFirst, scared, none: !wins.length};
    });
  };

  // ---- 技の範囲: よく使われる相手に、ばつぐんを取れる技があるか(相手の特性も見る) ----
  P.coverage = function (team, n) {
    const D = this.D, CF = this.CF;
    const moves = [];
    team.forEach((t, i) => { for (const mid of t.moves) { const m = D.moves[mid]; if (m && m.cat !== 'Status' && m.bp > 0) moves.push({i, mid, type: m.type}); } });
    const top = Object.entries(D.usage || {}).filter(([b]) => D.species[b] && !D.species[b].mega && !D.species[b].battleOnly).sort((a, b) => (a[1].rank || 999) - (b[1].rank || 999) || b[1].n - a[1].n).slice(0, n || 50);
    return top.map(([b, u]) => {
      const f = CF.form({species: b, hp: 1, canMega: true}), s = D.species[f.species];
      const ab = s.mega ? s.ab[0] : ((u.abil || [])[0] || [s.ab[0]])[0];
      let best = 0, who = [];
      for (const x of moves) {
        const e = this.eff(x.type, s.types, ab, null);
        if (e > best) { best = e; who = [x]; } else if (e === best) who.push(x);
      }
      return {species: b, form: f.species, ability: ab, rank: u.rank || null, best, who};
    });
  };

  // ---- ルールのチェック(パーティの組み方の注意) ----
  P.ruleCheck = function (team) {
    const D = this.D, out = [];
    const bySp = {}, byIt = {};
    team.forEach((t, i) => {
      const s = D.species[t.species]; if (!s) return;
      (bySp[s.base] = bySp[s.base] || []).push(i);
      if (t.item) (byIt[t.item] = byIt[t.item] || []).push(i);
      const mv = t.moves.filter(Boolean);
      if (mv.length < 4) out.push({lv: 'warn', i, text: `技が${mv.length}つしかありません`});
      if (new Set(mv).size < mv.length) out.push({lv: 'warn', i, text: '同じ技が2つ入っています'});
      const dmg = mv.filter(x => D.moves[x] && D.moves[x].cat !== 'Status');
      if (mv.length && !dmg.length) out.push({lv: 'info', i, text: '攻撃技がありません(ちょうはつで何もできなくなります)'});
      const status = mv.filter(x => D.moves[x] && D.moves[x].cat === 'Status');
      if (CHOICE.has(t.item) && status.length) out.push({lv: 'warn', i, text: `${D.items[t.item].ja}で変化技(${status.map(x => D.moves[x].ja).join('・')})は、固定されると使いにくくなります`});
      if (t.item === 'assaultvest' && status.length) out.push({lv: 'warn', i, text: `とつげきチョッキでは変化技(${status.map(x => D.moves[x].ja).join('・')})を選べません`});
      const pool = new Set(s.pool || []);
      for (const x of mv) if (pool.size && !pool.has(x)) out.push({lv: 'warn', i, text: `${(D.moves[x] || {}).ja || x}は覚えない技かもしれません`});
      const it = t.item && D.items[t.item];
      if (it && it.mega && !t.mega) out.push({lv: 'warn', i, text: `${it.ja}を持っていますが、メガシンカ先が選ばれていません`});
      const tot = Object.values(t.sp || {}).reduce((a, b) => a + (b || 0), 0);
      if (tot < 66) out.push({lv: 'info', i, text: `能力ポイントがあと${66 - tot}残っています`});
      // 物理技しかないのに、とくこう(またはその逆)に振っている
      const phys = dmg.filter(x => D.moves[x].cat === 'Physical').length, spec = dmg.filter(x => D.moves[x].cat === 'Special').length;
      if (phys && !spec && (t.sp || {}).spa >= 8) out.push({lv: 'info', i, text: `物理技だけですが、とくこうに${t.sp.spa}振っています`});
      if (spec && !phys && (t.sp || {}).atk >= 8 && !mv.includes('foulplay')) out.push({lv: 'info', i, text: `特殊技だけですが、こうげきに${t.sp.atk}振っています`});
    });
    for (const [b, ii] of Object.entries(bySp)) if (ii.length > 1) out.push({lv: 'err', i: ii[1], text: `同じポケモン(${D.species[b].ja})は1匹までです`});
    for (const [it, ii] of Object.entries(byIt)) if (ii.length > 1) out.push({lv: 'err', i: ii[1], text: `同じ持ち物(${(D.items[it] || {}).ja || it})は1つまでです`});
    const megas = team.filter(t => t.mega).length;
    if (megas >= 2) out.push({lv: 'info', i: null, text: `メガストーン持ちが${megas}匹います。メガシンカは1回の対戦で1匹だけなので、選出に入れるのはふつう1匹です`});
    return out;
  };

  if (typeof module !== 'undefined' && module.exports) module.exports = Analysis; else root.Analysis = Analysis;
})(typeof self !== 'undefined' ? self : this);
