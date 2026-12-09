// ダメージ計算と、相手の型(性格・能力ポイント・持ち物・特性)の推定。
// ダメージ計算は @smogon/calc (MIT License) のチャンピオンズ用の計算を使う。
// 計算機のデータにないポケモン・技(新しく解禁されたもの)は、Showdownから書き出したデータで補う。
(function (root) {
  'use strict';
  const SP_MAX = 32, SP_TOTAL = 66;
  const RANGE = Array.from({length: SP_MAX + 1}, (_, i) => i);
  const TYPE_ITEM = {Normal: 'silkscarf', Fire: 'charcoal', Water: 'mysticwater', Electric: 'magnet', Grass: 'miracleseed', Ice: 'nevermeltice',
    Fighting: 'blackbelt', Poison: 'poisonbarb', Ground: 'softsand', Flying: 'sharpbeak', Psychic: 'twistedspoon', Bug: 'silverpowder', Rock: 'hardstone',
    Ghost: 'spelltag', Dragon: 'dragonfang', Dark: 'blackglasses', Steel: 'metalcoat', Fairy: 'fairyfeather'};
  const SPEED_AB = {swiftswim: 'raindance', chlorophyll: 'sunnyday', sandrush: 'sandstorm', slushrush: 'snowscape', surgesurfer: 'electricterrain'};
  const WEATHER = {sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', snow: 'Snow'};
  const TERRAIN = {electricterrain: 'Electric', grassyterrain: 'Grassy', mistyterrain: 'Misty', psychicterrain: 'Psychic'};
  const BOOST_T = [1, 1.5, 2, 2.5, 3, 3.5, 4];

  function Calc(C, D) {
    this.C = C; this.D = D; this.gen = C.Generations.get(0); this.cache = new Map();
    this.abEn = {};
    for (const s of Object.values(D.species)) s.ab.forEach((a, i) => { this.abEn[a] = s.abEn[i]; });
    // 性格は「上がる能力/下がる能力」の組で21通りにまとめる
    this.natClasses = [];
    const seen = new Set();
    for (const [id, n] of Object.entries(D.natures)) {
      const key = n.plus && n.plus !== n.minus ? n.plus + '/' + n.minus : 'n';
      if (seen.has(key)) continue; seen.add(key);
      this.natClasses.push({key, id: key === 'n' ? 'serious' : id, plus: key === 'n' ? null : n.plus, minus: key === 'n' ? null : n.minus});
    }
  }
  const P = Calc.prototype;
  P.eff = function (nat, stat) { const n = this.D.natures[nat] || {}; return n.plus === stat && n.minus !== stat ? '+' : (n.minus === stat && n.plus !== stat ? '-' : '0'); };
  P.offStat = function (mid) { const m = this.D.moves[mid]; if (!m || m.cat === 'Status') return null; if (mid === 'bodypress') return 'def'; if (mid === 'foulplay') return null; return m.cat === 'Physical' ? 'atk' : 'spa'; };
  P.defStat = function (mid) { const m = this.D.moves[mid]; if (!m || m.cat === 'Status') return null; if (['psyshock', 'psystrike', 'secretsword'].includes(mid)) return 'def'; return m.cat === 'Physical' ? 'def' : 'spd'; };
  P.stoneOf = function (species) { for (const [id, it] of Object.entries(this.D.items)) if (it.mega && it.mega.includes(species)) return id; return null; };

  // ---- 計算機のオブジェクトを作る ----
  P.poke = function (spec) {
    const D = this.D, s = D.species[spec.species];
    const opt = {level: 50, nature: (D.natures[spec.nature] || {}).en || 'Serious',
      evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, spec.sp || {}),
      ability: spec.ability === '_none' ? 'No Ability' : spec.ability ? this.abEn[spec.ability] : s.abEn[0], boosts: Object.assign({}, spec.boosts || {}), status: spec.status || ''};
    if (spec.item && spec.item !== '_none' && D.items[spec.item]) opt.item = D.items[spec.item].en;
    if (spec.curHP != null) opt.curHP = spec.curHP;
    if (!this.gen.species.get(spec.species)) opt.overrides = {name: s.en, types: s.types, baseStats: s.bs, weightkg: s.w || 50, abilities: {0: s.abEn[0]}};
    // 対戦中にタイプが変わったとき(へんげんじざい・みずびたしなど)
    // (calc はタイプを2つまで見る。もりののろい・ハロウィンで3つ目が付いても、3つ目は数えない)
    if (spec.types && spec.types.length) opt.overrides = Object.assign(opt.overrides || {}, {types: spec.types.slice(0, 2)});
    // 倒れた味方の数(そうだいしょう・おはかまいり)
    if (spec.alliesFainted) opt.alliesFainted = spec.alliesFainted;
    return new this.C.Pokemon(this.gen, s.en, opt);
  };
  P.move = function (mid, crit, bp) {
    const m = this.D.moves[mid], opt = {isCrit: !!crit};
    if (!this.gen.moves.get(mid)) {
      const flags = {}; (m.flags || []).forEach(f => { flags[f] = 1; });
      opt.overrides = {name: m.en, basePower: m.bp, type: m.type, category: m.cat, flags, priority: m.pri, target: m.target === 'self' ? 'self' : 'normal'};
    }
    // 状況で威力が変わる技(しっぺがえし・ふんどのこぶしなど)は、アプリが決めた威力にする
    if (bp) opt.overrides = Object.assign(opt.overrides || {}, {basePower: bp});
    return new this.C.Move(this.gen, m.en, opt);
  };
  P.field = function (f, attackerIsMe) {
    const side = c => ({isReflect: !!c.reflect, isLightScreen: !!c.lightscreen, isAuroraVeil: !!c.auroraveil, isTailwind: !!c.tailwind, isSR: !!c.stealthrock, spikes: c.spikes || 0});
    const me = side(f.meConds || {}), op = side(f.opConds || {});
    return new this.C.Field({gameType: 'Singles', weather: WEATHER[f.weather], terrain: TERRAIN[f.terrain],
      attackerSide: attackerIsMe ? me : op, defenderSide: attackerIsMe ? op : me});
  };
  // 16通りの乱数のダメージ(連続技などは最小と最大だけ)
  P.rolls = function (att, def, mid, crit, field, attackerIsMe, bp) {
    const key = JSON.stringify([att, def, mid, crit, field, attackerIsMe, bp || 0]);
    if (this.cache.has(key)) return this.cache.get(key);
    let out = null;
    try {
      const A = this.poke(att), Df = this.poke(def);
      // しっぺがえし・でんげきくちばし・エラがみは、calc が素の素早さで行動順を決めて威力を2倍にする。
      // アプリが行動順から威力を決めたときは、calc の2倍を打ち消す
      if (bp && ORDER_BP[mid]) { const first = A.stats.spe > Df.stats.spe; if (ORDER_BP[mid] === 'last' ? !first : first) bp = bp / 2; }
      const r = this.C.calculate(this.gen, A, Df, this.move(mid, crit, bp), this.field(field, attackerIsMe));
      const d = r.damage;
      if (typeof d === 'number') out = {list: [d], min: d, max: d, exact: true};
      else if (Array.isArray(d) && typeof d[0] === 'number') out = {list: d.slice(), min: Math.min(...d), max: Math.max(...d), exact: true};
      else { const rg = r.range(); out = {list: null, min: rg[0], max: rg[1], exact: false}; }
    } catch (e) { out = null; }
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(key, out);
    return out;
  };
  const ORDER_BP = {payback: 'last', boltbeak: 'first', fishiousrend: 'first'};
  P.maxHP = function (species, hpSP) { const b = this.D.species[species].bs.hp; return b === 1 ? 1 : b + hpSP + 75; };
  P.speed = function (spec, f, side) {
    const s = this.D.species[spec.species], n = this.D.natures[spec.nature] || {};
    const mult = n.plus === 'spe' && n.minus !== 'spe' ? 1.1 : (n.minus === 'spe' && n.plus !== 'spe' ? 0.9 : 1);
    let v = Math.floor(mult * (s.bs.spe + ((spec.sp || {}).spe || 0) + 20));
    const b = (spec.boosts || {}).spe || 0;
    v = b >= 0 ? Math.floor(v * BOOST_T[b]) : Math.floor(v / BOOST_T[-b]);
    if (spec.item === 'choicescarf') v = Math.floor(v * 1.5);
    if (spec.item === 'ironball') v = Math.floor(v * 0.5);
    if (spec.ability && SPEED_AB[spec.ability] && (SPEED_AB[spec.ability] === f.weather || SPEED_AB[spec.ability] === f.terrain || (spec.ability === 'slushrush' && f.weather === 'snow'))) v *= 2;
    if (spec.status === 'par') v = Math.floor(v * 0.5);
    if ((side || {}).tailwind) v *= 2;
    return v;
  };

  // ---- 1件の記録が、ある仮説と合うか ----
  // obs.kind: 'def'(自分の攻撃→相手) / 'off'(相手の攻撃→自分) / 'spe'(行動順)
  P.obsStat = function (o) { return o.kind === 'def' ? this.defStat(o.move) : o.kind === 'off' ? this.offStat(o.move) : 'spe'; };
  // 記録したときの相手の姿(メガシンカの前か後か)。メガシンカした姿の特性は決まっている
  P.obsSpecies = function (opp, o) { return o.opSpecies && this.D.species[o.opSpecies] ? o.opSpecies : opp.species; };
  P.oppSpec = function (opp, o, nat, item, ab, sp) {
    const sid = this.obsSpecies(opp, o), s = this.D.species[sid];
    return {species: sid, nature: nat, sp, item: s.mega ? (s.stone || this.stoneOf(sid)) : item, ability: o.opAbility || (s.mega ? s.ab[0] : ab), boosts: o.opBoosts, status: o.opStatus, types: o.opTypes || undefined, alliesFainted: o.opFainted || 0};
  };
  P.checkOff = function (opp, o, nat, item, ab, asp) {
    const a = this.offStat(o.move), sp = {}; if (a) sp[a] = asp;
    const att = this.oppSpec(opp, o, nat, item, ab, sp);
    const r = this.rolls(att, o.me, o.move, o.crit, o.field, false, o.bp);
    if (!r) return true;
    const dmg = o.before - o.after;
    if (o.after <= 0 || o.endured) return r.max >= o.before - (o.tolHP || 0);
    // tolHP: 自分のHPの入れまちがい・食べ残しなどのずれを、何HPまで許すか
    const t = o.tolHP || 0;
    return r.exact ? r.list.some(x => Math.abs(x - dmg) <= t) : (dmg >= r.min - t && dmg <= r.max + t);
  };
  P.checkSpe = function (opp, o, nat, item, ab, ssp) {
    const op = this.speed(this.oppSpec(opp, o, nat, item, ab, {spe: ssp}), o.field, o.field.opConds);
    const me = this.speed(o.me, o.field, o.field.meConds);
    if (op === me) return true;
    const opFirst = o.field.trickroom ? op < me : op > me;
    return o.first === 'op' ? opFirst : !opFirst;
  };

  // ---- 推定 ----
  P.candidateItems = function (opp, obs) {
    const D = this.D;
    if (opp.item) return [opp.item];
    const megaObs = obs.map(o => this.obsSpecies(opp, o)).find(x => D.species[x].mega);
    if (D.species[opp.species].mega || megaObs) return [this.stoneOf(D.species[opp.species].mega ? opp.species : megaObs) || '_none'];
    const set = new Set(['_none']);
    for (const [it] of this.usageItems(opp.species, 0)) if (D.items[it] && !D.items[it].mega && obs.some(o => !o.opItem && this.itemEffect(it, o) !== '_none')) set.add(it);
    for (const o of obs) {
      const m = D.moves[o.move];
      if (o.kind === 'off' && m) {
        if (m.cat === 'Physical') { set.add('choiceband'); set.add('muscleband'); }
        if (m.cat === 'Special') { set.add('choicespecs'); set.add('wiseglasses'); }
        set.add('lifeorb'); set.add('expertbelt'); set.add(TYPE_ITEM[m.type]);
      }
      if (o.kind === 'def' && m && m.cat === 'Special') set.add('assaultvest');
      if (o.kind === 'spe') set.add('choicescarf');
    }
    return [...set].filter(x => (x === '_none' || D.items[x]) && !this.ruledOut(opp, x));
  };
  // 対戦の様子から、持っていないと分かった持ち物(違う技を続けて出した → こだわりではない、変化技を出した → チョッキではない)
  P.ruledOut = function (opp, it) {
    if (opp.notChoice && /^choice/.test(it)) return true;
    if (opp.notAV && it === 'assaultvest') return true;
    return false;
  };
  // 持ち物のうち、その記録の計算に関係するものだけを区別する(関係ないものは「なし」と同じ)
  P.itemKey = function (item, o) {
    if (o.opItem) return o.opItem; // その記録のときに持ち物が分かっていた(発動した・使い切っていた)
    return this.itemEffect(item, o);
  };
  P.itemEffect = function (item, o) {
    const m = this.D.moves[o.move] || {};
    if (o.kind === 'spe') return item === 'choicescarf' || item === 'ironball' ? item : '_none';
    if (o.kind === 'def') {
      if (item === 'assaultvest' && m.cat === 'Special') return item;
      if (item === 'airballoon' && m.type === 'Ground') return item;
      if (/berry$/.test(item) && item !== 'sitrusberry' && item !== 'lumberry') return item;
      return '_none';
    }
    const offItems = ['choiceband', 'choicespecs', 'lifeorb', 'expertbelt', 'muscleband', 'wiseglasses', 'normalgem', TYPE_ITEM[m.type]];
    return offItems.includes(item) ? item : '_none';
  };
  // 上位勢がその種族に持たせていた持ち物(見えた試合のうちの割合)
  P.usageItems = function (species, minShare) {
    const s = this.D.species[species], u = (this.D.usage || {})[s ? s.base : species];
    if (!u || !u.nItem) return [];
    return u.items.map(([k, v]) => [k, v / u.nItem]).filter(([, r]) => r >= minShare);
  };
  // 記録がないときのダメージ表示で考える持ち物: 分かっていればそれ、なければ「補正なし」と、よく使われる攻撃・防御の持ち物
  P.likelyItems = function (opp, kind, mid) {
    if (opp.item) return [opp.item];
    const s = this.D.species[opp.species];
    if (s.mega) return [this.stoneOf(opp.species) || '_none'];
    const m = this.D.moves[mid] || {}, out = ['_none'];
    for (const [it] of this.usageItems(opp.species, 0.2)) {
      const o = {kind, move: mid};
      if (this.itemEffect(it, o) !== '_none' && !this.ruledOut(opp, it)) out.push(it);
    }
    return out;
  };
  P.canonNat = function (stat, e) {
    if (e === '0') return 'serious';
    for (const [id, n] of Object.entries(this.D.natures)) if ((e === '+' ? n.plus : n.minus) === stat && n.plus !== n.minus) return id;
    return 'serious';
  };
  P.infer = function (opp, obs) {
    const D = this.D, s = D.species[opp.species], bs = D.species[s.base] || s;
    // 特性の仮説は元の姿のもの(メガシンカした後の記録は、メガシンカ後の特性で計算する)
    const anyBase = obs.some(o => !D.species[this.obsSpecies(opp, o)].mega);
    const abil = !anyBase ? [s.mega ? s.ab[0] : bs.ab[0]] : opp.ability && bs.ab.includes(opp.ability) ? [opp.ability] : [...new Set(bs.ab)];
    const items = this.candidateItems(opp, obs);
    const byStat = {};
    obs.forEach((o, i) => { o._i = i; const st = this.obsStat(o); if (st === null) return; (byStat[st] = byStat[st] || []).push(o); });
    const stats = Object.keys(byStat);
    const defStats = stats.filter(k => byStat[k].some(o => o.kind === 'def'));
    const memo = new Map();
    const effOf = (nc, st) => nc.plus === st ? '+' : nc.minus === st ? '-' : '0';
    // 1件の記録の判定(性格は関係する能力への効果だけで区別する)
    const single = (o, st, nc, item, ab, v) => {
      const e = effOf(nc, st), ik = this.itemKey(item, o), k = [o._i, e, ik, ab, v].join('|');
      if (!memo.has(k)) memo.set(k, o.kind === 'off' ? this.checkOff(opp, o, this.canonNat(st, e), ik, ab, v) : this.checkSpe(opp, o, this.canonNat(st, e), ik, ab, v));
      return memo.get(k);
    };
    const defRolls = (o, st, nc, item, ab, v) => {
      const e = effOf(nc, st), ik = this.itemKey(item, o), k = ['d', o._i, e, ik, ab, v].join('|');
      if (!memo.has(k)) {
        const sp = {}; sp[st] = v;
        const def = this.oppSpec(opp, o, this.canonNat(st, e), ik, ab, sp);
        if (o.before < 100) def.curHP = 1; // 満タンで効く特性(マルチスケイルなど)を外すため
        memo.set(k, this.rolls(o.me, def, o.move, o.crit, o.field, true, o.bp));
      }
      return memo.get(k);
    };
    const defOk = (o, r, hp) => {
      if (!r) return true;
      // tol: 入れたHPの幅(%が見えるなら1、バーの目分量なら3)
      const tol = o.tol || 1, mx = this.maxHP(this.obsSpecies(opp, o), hp), lo = o.before - o.after - tol, hi = o.before - o.after + tol;
      if (o.after <= 0 || o.endured) return r.max / mx * 100 >= o.before - tol;
      if (!r.exact) return r.max / mx * 100 >= lo && r.min / mx * 100 <= hi;
      return r.list.some(x => { const p = x / mx * 100; return p >= lo && p <= hi; });
    };
    // 関係する能力への効果が同じ性格はまとめる
    const sigSeen = new Map();
    for (const nc of this.natClasses) {
      const sig = stats.filter(x => x !== 'hp').map(x => effOf(nc, x)).join();
      if (!sigSeen.has(sig)) sigSeen.set(sig, nc);
    }
    const combos = [];
    for (const nc of sigSeen.values()) for (const item of items) for (const ab of abil) {
      const allowed = {};
      let ok = true;
      for (const st of stats) {
        const sl = byStat[st].filter(o => o.kind !== 'def');
        allowed[st] = RANGE.filter(v => sl.every(o => single(o, st, nc, item, ab, v)));
        if (!allowed[st].length) { ok = false; break; }
      }
      if (!ok) continue;
      const others = stats.filter(k => !defStats.includes(k)).reduce((t, k) => t + allowed[k][0], 0);
      let hpOk = null; const pairs = {};
      if (defStats.length) {
        hpOk = [];
        const dU = {};
        const rl = {};
        for (const d of defStats) rl[d] = allowed[d].map(v => ({v, rs: byStat[d].filter(o => o.kind === 'def').map(o => [o, defRolls(o, d, nc, item, ab, v)])}));
        for (const hp of RANGE) {
          let fine = true, tot = hp + others; const ad = {};
          for (const d of defStats) {
            ad[d] = rl[d].filter(x => x.rs.every(([o, r]) => defOk(o, r, hp))).map(x => x.v);
            if (!ad[d].length) { fine = false; break; }
            tot += ad[d][0];
          }
          if (!fine || tot > SP_TOTAL) continue;
          hpOk.push(hp);
          pairs[hp] = {};
          for (const d of defStats) { dU[d] = dU[d] || new Set(); ad[d].forEach(v => dU[d].add(v)); pairs[hp][d] = [ad[d][0], ad[d][ad[d].length - 1]]; }
        }
        if (!hpOk.length) continue;
        for (const d of defStats) allowed[d] = [...dU[d]].sort((a, b) => a - b);
      } else if (others > SP_TOTAL) continue;
      combos.push({nat: nc, item, ab, hp: hpOk, sp: allowed, pairs});
    }
    return {combos, items, abil, stats, n: obs.length};
  };
  // 推定結果を、能力ごとの範囲・性格の向き・持ち物・特性にまとめる
  P.summarize = function (res) {
    const out = {ok: res.combos.length > 0, stats: {}, items: [], abil: [], n: res.n};
    const items = new Set(), abil = new Set();
    for (const c of res.combos) {
      items.add(c.item); abil.add(c.ab);
      const add = (st, vals) => {
        const e = c.nat.plus === st ? '+' : c.nat.minus === st ? '-' : '0';
        const o = out.stats[st] = out.stats[st] || {min: 99, max: -1, eff: new Set(), pts: new Set()};
        o.min = Math.min(o.min, vals[0]); o.max = Math.max(o.max, vals[vals.length - 1]);
        if (st !== 'hp') o.eff.add(e);
        for (const v of vals) o.pts.add(e + ':' + v);
      };
      if (c.hp) add('hp', c.hp);
      for (const [st, v] of Object.entries(c.sp)) add(st, v);
    }
    out.items = [...items]; out.abil = [...abil];
    return out;
  };

  // ---- 表示用のダメージ範囲 ----
  // 相手の型の候補(推定済みならその範囲、なければ「無振り〜特化」)のうち、いちばん硬い場合と柔らかい場合
  P.oppCorners = function (opp, res, stat, kind, mid) {
    const D = this.D, s = D.species[opp.species];
    const corners = [];
    const push = (nat, item, ab, hpLo, hpHi, lo, hi) => corners.push({nat, item, ab, hpLo, hpHi, lo, hi});
    if (res && res.combos.length) {
      const seen = new Set();
      for (const c of res.combos) {
        const e = c.nat.plus === stat ? '+' : c.nat.minus === stat ? '-' : '0';
        const v = c.sp[stat] || RANGE, hp = c.hp || RANGE;
        const pts = [];
        if (c.hp && stat && c.pairs[hp[0]] && c.pairs[hp[0]][stat]) {
          // HPと防御側の能力は一緒に決まるので、両端のHPでそれぞれ取りうる範囲を使う
          for (const h of [hp[0], hp[hp.length - 1]]) { const pr = c.pairs[h][stat]; pts.push([h, h, pr[0], pr[1]]); }
        } else pts.push([hp[0], hp[hp.length - 1], v[0], v[v.length - 1]]);
        for (const [hl, hh, lo, hi] of pts) {
          const k = [e, c.item, c.ab, hl, hh, lo, hi].join();
          if (seen.has(k)) continue; seen.add(k);
          push(c.nat.id, c.item, c.ab, hl, hh, lo, hi);
        }
      }
    } else {
      const items = this.likelyItems(opp, kind, mid);
      const abil = opp.ability ? [opp.ability] : [...new Set(s.ab)];
      const plusNat = stat ? (Object.entries(D.natures).find(([, n]) => n.plus === stat && n.minus !== stat) || ['serious'])[0] : 'serious';
      for (const item of items) for (const ab of abil) { push('serious', item, ab, 0, SP_MAX, 0, SP_MAX); if (stat) push(plusNat, item, ab, 0, SP_MAX, 0, SP_MAX); }
    }
    return corners;
  };
  // 自分の技 → 相手: 相手の最大HPに対する割合 {lo, hi, notes}
  // notes: 'balloon'(ふうせんなら無効) / 'sash'(きあいのタスキなら耐える) / 'sturdy'(がんじょうなら耐える)
  P.rangeVsOpp = function (meSpec, opp, mid, field, res, bp) {
    const st = this.defStat(mid); if (!st) return null;
    const m = this.D.moves[mid], s = this.D.species[opp.species], notes = new Set();
    let lo = Infinity, hi = -Infinity;
    for (const c of this.oppCorners(opp, res, st, 'def', mid)) {
      if (c.item === 'airballoon' && m.type === 'Ground' && !opp.itemGone) { notes.add('balloon'); continue; }
      const spLo = {hp: c.hpHi}, spHi = {hp: c.hpLo}; spLo[st] = c.hi; spHi[st] = c.lo;
      const base = {species: opp.species, nature: c.nat, item: s.mega ? (s.stone || this.stoneOf(opp.species)) : opp.itemGone ? '_none' : c.item, ability: opp.abilityNow || (s.mega ? s.ab[0] : c.ab), boosts: opp.boosts, status: opp.status, types: opp.types || undefined, alliesFainted: opp.alliesDown || 0};
      if (opp.hp < 1) base.curHP = 1;
      const a = this.rolls(meSpec, Object.assign({}, base, {sp: spLo}), mid, false, field, true, bp);
      const b = this.rolls(meSpec, Object.assign({}, base, {sp: spHi}), mid, false, field, true, bp);
      if (!a || !b) continue;
      lo = Math.min(lo, a.min / this.maxHP(opp.species, c.hpHi) * 100);
      hi = Math.max(hi, b.max / this.maxHP(opp.species, c.hpLo) * 100);
    }
    if (opp.hp >= 1) {
      const share = (this.usageItems(opp.species, 0).find(([k]) => k === 'focussash') || [0, 0])[1];
      if (!opp.itemGone && (opp.item === 'focussash' || (!opp.item && !s.mega && share >= 0.05))) notes.add('sash');
      if (opp.ability === 'sturdy' || (!opp.ability && s.ab.includes('sturdy'))) notes.add('sturdy');
    }
    if (lo === Infinity) return notes.has('balloon') ? {lo: 0, hi: 0, notes: [...notes]} : null;
    return {lo, hi, notes: [...notes]};
  };
  // 相手の技 → 自分: ダメージの実数 [最小, 最大]
  P.rangeFromOpp = function (opp, meSpec, mid, field, res, bp) {
    const st = this.offStat(mid), s = this.D.species[opp.species];
    let lo = Infinity, hi = -Infinity;
    for (const c of this.oppCorners(opp, res, st, 'off', mid)) {
      const base = {species: opp.species, nature: c.nat, item: s.mega ? (s.stone || this.stoneOf(opp.species)) : opp.itemGone ? '_none' : c.item, ability: opp.abilityNow || (s.mega ? s.ab[0] : c.ab), boosts: opp.boosts, status: opp.status, types: opp.types || undefined, alliesFainted: opp.alliesDown || 0};
      const spLo = {}, spHi = {}; if (st) { spLo[st] = c.lo; spHi[st] = c.hi; }
      const a = this.rolls(Object.assign({}, base, {sp: spLo}), meSpec, mid, false, field, false, bp);
      const b = this.rolls(Object.assign({}, base, {sp: spHi}), meSpec, mid, false, field, false, bp);
      if (!a || !b) continue;
      lo = Math.min(lo, a.min); hi = Math.max(hi, b.max);
    }
    return lo === Infinity ? null : [lo, hi];
  };
  Calc.SP_TOTAL = SP_TOTAL; Calc.SP_MAX = SP_MAX;
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc; else root.DmgCalc = Calc;
})(typeof self !== 'undefined' ? self : this);
