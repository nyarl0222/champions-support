// 判断エンジン: pokeai/features.py と LightGBM の推論をブラウザ用に移したもの。
// Python版と同じ数値になることを tools/parity_test で確かめている。
(function (root) {
  'use strict';
  const STATUSES = ['brn', 'par', 'psn', 'tox', 'slp', 'frz'];
  const BOOSTS = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
  const SIDE_CONDS = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'reflect', 'lightscreen', 'auroraveil', 'tailwind', 'safeguard', 'mist'];
  const VOLATILES = ['substitute', 'confusion', 'leechseed', 'taunt', 'encore', 'yawn', 'perishsong'];
  const WEATHERS = ['sunnyday', 'raindance', 'sandstorm', 'snowscape', 'snow'];
  const TERRAINS = ['electricterrain', 'grassyterrain', 'mistyterrain', 'psychicterrain'];
  const STATS = ['hp', 'atk', 'def', 'spa', 'spd', 'spe'];
  const PROTECT = new Set(['protect', 'detect', 'spikyshield', 'kingsshield', 'banefulbunker', 'silktrap', 'burningbulwark', 'obstruct', 'endure']);
  const HAZARDS = new Set(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
  const IMMUNE = {levitate: 'Ground', flashfire: 'Fire', wellbakedbody: 'Fire', waterabsorb: 'Water', stormdrain: 'Water', dryskin: 'Water',
    voltabsorb: 'Electric', lightningrod: 'Electric', motordrive: 'Electric', sapsipper: 'Grass', eartheater: 'Ground'};
  const ACTION_KEYS = ['is_switch', 'forced', 'mv_id', 'mv_bp', 'mv_acc', 'mv_pri', 'mv_phys', 'mv_spec', 'mv_status', 'mv_eff', 'mv_stab', 'mv_dmg', 'mv_ko',
    'mv_best', 'mv_rel_best', 'mv_protect', 'mv_selfswitch', 'mv_heal', 'mv_inflict', 'mv_vol', 'mv_hazard', 'mv_screen', 'mv_selfboost', 'mv_tgtdrop',
    'mv_weather', 'mv_terrain', 'mv_trickroom', 'mv_recoil', 'mv_drain', 'mv_repeat', 'mv_redundant', 'mv_sound', 'mv_contact', 'sw_species', 'sw_hp',
    'sw_status', 'sw_threat_in', 'sw_threat_delta', 'sw_offense', 'sw_faster', 'sw_hazard_dmg', 'sw_weak', 'sw_resist'];
  const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');
  const b = x => (x ? 1 : 0);
  const sum = o => Object.values(o || {}).reduce((a, c) => a + c, 0);

  function Engine(data, models) {
    this.d = data; this.m = models;
  }
  const P = Engine.prototype;

  // ---- データ ----
  P.sp = function (id) { return this.d.species[id] || null; };
  P.typesOf = function (id) { const s = this.sp(id); return s ? s.types : ['Normal']; };
  P.base = function (id, st) { const s = this.sp(id); return s ? s.bs[st] : 80; };
  P.eff = function (t, defTypes) {
    let m = 1.0;
    for (const dt of defTypes) { const c = (this.d.types[dt] || {})[t] || 0; m *= [1.0, 2.0, 0.5, 0.0][c]; }
    return m;
  };
  P.stat50 = function (id, st, boost) {
    boost = boost || 0;
    const bs = this.base(id, st);
    if (st === 'hp') return Math.trunc((2 * bs + 31 + 16) * 50 / 100) + 60;
    let v = Math.trunc((2 * bs + 31 + 16) * 50 / 100) + 5;
    if (boost > 0) v = v * (2 + boost) / 2; else if (boost < 0) v = v * 2 / (2 - boost);
    return v;
  };

  // ---- ダメージの見積もり ----
  P.estDamage = function (st, aS, atk, dS, dfn, mid) {
    const mv = this.d.moves[mid];
    if (!mv || mv.cat === 'Status') return 0.0;
    const bp = mv.bp || 60, mtype = mv.type;
    let eff = this.eff(mtype, this.typesOf(dfn.species));
    if (dfn.ability && IMMUNE[dfn.ability] === mtype) eff = 0.0;
    if (eff === 0) return 0.0;
    const phys = mv.cat === 'Physical';
    const as = phys ? 'atk' : 'spa', ds = phys ? 'def' : 'spd';
    let A = this.stat50(atk.species, as, atk.boosts[as] || 0);
    const D = this.stat50(dfn.species, ds, dfn.boosts[ds] || 0);
    if (phys && atk.status === 'brn') A *= 0.5;
    let dmg = (22 * bp * A / Math.max(D, 1)) / 50 + 2;
    if (this.typesOf(atk.species).includes(mtype)) dmg *= 1.5;
    dmg *= eff;
    const w = st.weather;
    if (w === 'sunnyday') dmg *= mtype === 'Fire' ? 1.5 : (mtype === 'Water' ? 0.5 : 1);
    else if (w === 'raindance') dmg *= mtype === 'Water' ? 1.5 : (mtype === 'Fire' ? 0.5 : 1);
    const c = dS.conds;
    if ('auroraveil' in c || (phys && 'reflect' in c) || (!phys && 'lightscreen' in c)) dmg *= 0.5;
    let hits = mv.multihit || 1;
    if (hits >= 5) hits = 3;
    dmg *= hits * 0.925;
    if (dfn.vol.includes('substitute')) dmg = Math.min(dmg, 0.25 * this.stat50(dfn.species, 'hp'));
    return dmg / this.stat50(dfn.species, 'hp');
  };
  P.threat = function (st, aS, atk, dS, dfn) {
    let best = 0.0;
    const known = atk.moves.filter(m => this.d.moves[m] && this.d.moves[m].cat !== 'Status');
    for (const m of known) best = Math.max(best, this.estDamage(st, aS, atk, dS, dfn, m));
    if (known.length < 2) {
      const phys = this.base(atk.species, 'atk') >= this.base(atk.species, 'spa');
      for (const t of this.typesOf(atk.species)) {
        const eff = this.eff(t, this.typesOf(dfn.species));
        const as = phys ? 'atk' : 'spa', ds = phys ? 'def' : 'spd';
        const A = this.stat50(atk.species, as, atk.boosts[as] || 0);
        const D = this.stat50(dfn.species, ds, dfn.boosts[ds] || 0);
        const dmg = ((22 * 90 * A / Math.max(D, 1)) / 50 + 2) * 1.5 * eff * 0.925;
        best = Math.max(best, dmg / this.stat50(dfn.species, 'hp'));
      }
    }
    return best;
  };
  P.effSpeed = function (st, side, mon) {
    let s = this.stat50(mon.species, 'spe', mon.boosts.spe || 0);
    if (mon.status === 'par') s *= 0.5;
    if ('tailwind' in side.conds) s *= 2;
    return s;
  };

  // ---- 盤面の特徴量 ----
  P.monBlock = function (p, mon, f) {
    f[p + 'species'] = (this.sp(mon.species) || {}).idx || 0;
    f[p + 'hp'] = mon.hp;
    for (const s of STATUSES) f[p + 'st_' + s] = b(mon.status === s);
    for (const x of BOOSTS) f[p + 'b_' + x] = mon.boosts[x] || 0;
    for (const s of STATS) f[p + 'bs_' + s] = this.base(mon.species, s);
    f[p + 'mega'] = b(mon.mega);
    f[p + 'turns_in'] = mon.turns_in;
    for (const v of VOLATILES) f[p + 'v_' + v] = b(mon.vol.includes(v));
  };
  // side.mons は「場に出たことがある」ポケモンだけを数える(学習データと同じ数え方)
  const seen = side => side.mons.filter(m => m.seen);
  P.stateFeatures = function (st) {
    const S = st.me, O = st.op, a = S.active, o = O.active;
    const f = {turn: st.turn};
    this.monBlock('my_', a, f); this.monBlock('op_', o, f);
    const mine = seen(S), alive = mine.filter(m => !m.fainted);
    f.my_alive = alive.length;
    f.my_bench_hp = alive.filter(m => m !== a).reduce((x, m) => x + m.hp, 0);
    const ops = seen(O);
    f.op_alive_seen = ops.filter(m => !m.fainted).length;
    f.op_unseen = Math.max(0, O.teamsize - ops.length);
    f.op_hp_sum = ops.filter(m => !m.fainted).reduce((x, m) => x + m.hp, 0) + f.op_unseen;
    f.hp_lead = (alive.reduce((x, m) => x + m.hp, 0) + Math.max(0, S.teamsize - mine.length)) - f.op_hp_sum;
    const ms = this.effSpeed(st, S, a), os = this.effSpeed(st, O, o);
    f.spe_ratio = ms / Math.max(os, 1);
    f.faster = b((ms > os) !== !!st.trickroom);
    f.trickroom = b(st.trickroom);
    f.my_threat = this.threat(st, S, a, O, o);
    f.op_threat = this.threat(st, O, o, S, a);
    f.my_ko_chance = b(f.my_threat >= o.hp);
    f.op_ko_chance = b(f.op_threat >= a.hp);
    for (const w of WEATHERS) f['w_' + w] = b(st.weather === w);
    for (const t of TERRAINS) f['t_' + t] = b(st.terrain === t);
    for (const c of SIDE_CONDS) { f['my_c_' + c] = S.conds[c] || 0; f['op_c_' + c] = O.conds[c] || 0; }
    f.my_last_protect = b(PROTECT.has(a.last_move));
    f.op_last_protect = b(PROTECT.has(o.last_move));
    f.op_known_moves = o.moves.length;
    return f;
  };
  function blank() { const f = {}; for (const k of ACTION_KEYS) f[k] = NaN; return f; }

  P.moveFeatures = function (st, mid, sf, forced) {
    const S = st.me, O = st.op, a = S.active, o = O.active, f = blank();
    f.is_switch = 0; f.forced = b(forced);
    const mv = this.d.moves[mid] || {type: 'Normal', cat: 'Status', bp: 0, acc: 100, pri: 0, flags: []};
    f.mv_id = mv.idx || 0; f.mv_bp = mv.bp; f.mv_acc = mv.acc; f.mv_pri = mv.pri;
    f.mv_phys = b(mv.cat === 'Physical'); f.mv_spec = b(mv.cat === 'Special'); f.mv_status = b(mv.cat === 'Status');
    let e = this.eff(mv.type, this.typesOf(o.species));
    if (o.ability && IMMUNE[o.ability] === mv.type) e = 0.0;
    f.mv_eff = mv.cat !== 'Status' ? e : NaN;
    f.mv_stab = b(this.typesOf(a.species).includes(mv.type));
    const dmg = this.estDamage(st, S, a, O, o, mid);
    f.mv_dmg = dmg; f.mv_ko = b(dmg >= o.hp && dmg > 0);
    const best = sf.my_threat;
    f.mv_best = b(dmg > 0 && dmg >= best - 1e-6);
    f.mv_rel_best = best > 0 ? dmg / best : 0.0;
    f.mv_protect = b(PROTECT.has(mid) || !!mv.protect);
    f.mv_selfswitch = b(mv.selfSwitch); f.mv_heal = b(mv.heal); f.mv_inflict = b(mv.status); f.mv_vol = b(mv.vol);
    const side = mv.side;
    f.mv_hazard = b(HAZARDS.has(side));
    f.mv_screen = b(['reflect', 'lightscreen', 'auroraveil', 'tailwind'].includes(side));
    let sb = mv.selfBoost || {}, tb = mv.boosts || {};
    if (mv.target === 'self') { sb = Object.assign({}, sb, tb); tb = {}; }
    f.mv_selfboost = sum(sb); f.mv_tgtdrop = -sum(tb);
    f.mv_weather = b(mv.weather); f.mv_terrain = b(mv.terrain); f.mv_trickroom = b(mv.pseudo === 'trickroom');
    f.mv_recoil = b(mv.recoil); f.mv_drain = b(mv.drain); f.mv_repeat = b(a.last_move === mid);
    let red = 0;
    if (mv.status && o.status) red = 1;
    if (side && HAZARDS.has(side) && (O.conds[side] || 0) >= (side === 'spikes' ? 3 : 1)) red = 1;
    if (side && !HAZARDS.has(side) && S.conds[side]) red = 1;
    if (mv.vol === 'substitute' && a.vol.includes('substitute')) red = 1;
    if (mv.weather && st.weather && toId(mv.weather) === st.weather) red = 1;
    f.mv_redundant = red;
    const fl = mv.flags || [];
    f.mv_sound = b(fl.includes('sound')); f.mv_contact = b(fl.includes('contact'));
    return f;
  };
  P.switchFeatures = function (st, target, sf, forced) {
    const S = st.me, O = st.op, a = S.active, o = O.active, f = blank();
    f.is_switch = 1; f.forced = b(forced);
    f.sw_species = (this.sp(target.species) || {}).idx || 0;
    f.sw_hp = target.hp; f.sw_status = b(target.status);
    const saved = target.boosts; target.boosts = {};
    const tin = this.threat(st, O, o, S, target);
    f.sw_threat_in = tin;
    f.sw_threat_delta = tin - ((a && !a.fainted) ? sf.op_threat : 0.0);
    f.sw_offense = this.threat(st, S, target, O, o);
    f.sw_faster = b((this.effSpeed(st, S, target) > this.effSpeed(st, O, o)) !== !!st.trickroom);
    target.boosts = saved;
    const tt = this.typesOf(target.species);
    let hz = 0.0;
    if (S.conds.stealthrock) hz += 0.125 * this.eff('Rock', tt);
    if (S.conds.spikes && !tt.includes('Flying')) hz += [0, 0.125, 1 / 6, 0.25][Math.min(3, S.conds.spikes)];
    f.sw_hazard_dmg = hz;
    const effs = this.typesOf(o.species).map(t => this.eff(t, tt));
    f.sw_weak = b(Math.max(...effs) >= 2); f.sw_resist = b(Math.max(...effs) <= 0.5);
    return f;
  };

  // ---- 選出 ----
  P.previewFeatures = function (my, op) {
    const opT = op.map(s => this.typesOf(s)), opS = op.map(s => this.base(s, 'spe'));
    const bst = {}; for (const s of my) bst[s] = STATS.reduce((x, k) => x + this.base(s, k), 0);
    const speRank = my.slice().sort((x, y) => this.base(y, 'spe') - this.base(x, 'spe'));
    const bstRank = my.slice().sort((x, y) => bst[y] - bst[x]);
    const opSet = new Set(op);
    return my.map(s => {
      const mt = this.typesOf(s), f = {pv_species: (this.sp(s) || {}).idx || 0};
      for (const k of STATS) f['pv_bs_' + k] = this.base(s, k);
      f.pv_bst_rank = bstRank.indexOf(s); f.pv_spe_rank = speRank.indexOf(s);
      f.pv_mega = b((this.sp(s) || {}).hasMega);
      const off = opT.map(ot => Math.max(...mt.map(t => this.eff(t, ot))));
      const dfn = opT.map(ot => Math.max(...ot.map(t => this.eff(t, mt))));
      f.pv_off_mean = off.reduce((x, y) => x + y, 0) / off.length;
      f.pv_off_se = off.filter(x => x >= 2).length;
      f.pv_def_mean = dfn.reduce((x, y) => x + y, 0) / dfn.length;
      f.pv_weak = dfn.filter(x => x >= 2).length;
      f.pv_resist = dfn.filter(x => x <= 0.5).length;
      const sp = this.base(s, 'spe');
      f.pv_outspeed = opS.filter(x => sp > x).length;
      this.d.opVocab.forEach((v, i) => { f['pv_op_' + i] = b(opSet.has(v)); });
      return f;
    });
  };

  // ---- LightGBM ----
  function tree(t, x) {
    let i = t.r;
    while (i >= 0) {
      const n = t.n[i]; let v = x[n[0]];
      if (n[2] === 0) {
        if (Number.isNaN(v) && n[4] !== 2) v = 0;
        if ((n[4] === 1 && Math.abs(v) <= 1e-35) || (n[4] === 2 && Number.isNaN(v))) i = n[3] ? n[5] : n[6];
        else i = v <= n[1] ? n[5] : n[6];
      } else {
        let iv;
        if (Number.isNaN(v)) { if (n[4] === 2) { i = n[6]; continue; } iv = 0; } else iv = Math.trunc(v);
        i = (iv >= 0 && t.c[n[1]].includes(iv)) ? n[5] : n[6];
      }
    }
    return t.l[-i - 1];
  }
  // 点数の内訳: 木をたどる途中で、どの特徴量の分かれ道で値がどれだけ動いたかを足し合わせる
  // 返り値 {bias, c:{特徴量名: 寄与}}。bias + 寄与の合計 = 点数
  P.contrib = function (name, row, cols) {
    const model = this.m[name], x = cols.map(c => (c in row ? Math.fround(row[c]) : NaN)), c = {};
    let bias = 0;
    for (const t of model.trees) {
      let i = t.r;
      if (i < 0) { bias += t.l[-i - 1]; continue; }
      bias += t.n[i][7];
      while (i >= 0) {
        const n = t.n[i]; let v = x[n[0]], nx;
        if (n[2] === 0) {
          if (Number.isNaN(v) && n[4] !== 2) v = 0;
          if ((n[4] === 1 && Math.abs(v) <= 1e-35) || (n[4] === 2 && Number.isNaN(v))) nx = n[3] ? n[5] : n[6];
          else nx = v <= n[1] ? n[5] : n[6];
        } else {
          let iv;
          if (Number.isNaN(v)) { if (n[4] === 2) iv = -1; else iv = 0; } else iv = Math.trunc(v);
          nx = (iv >= 0 && t.c[n[1]].includes(iv)) ? n[5] : n[6];
        }
        const nv = nx >= 0 ? t.n[nx][7] : t.l[-nx - 1];
        const f = cols[n[0]];
        c[f] = (c[f] || 0) + (nv - n[7]);
        i = nx;
      }
    }
    return {bias, c};
  };
  // 速く計算するために、木を型付き配列にまとめ直す(結果は tree() と同じ)。モデルごとに1回だけ
  function compile(model) {
    return model.trees.map(t => {
      const n = t.n, k = n.length, c = {root: t.r, f: new Int32Array(k), thr: new Float64Array(k), kind: new Uint8Array(k), dl: new Uint8Array(k), mt: new Uint8Array(k),
        l: new Int32Array(k), r: new Int32Array(k), cat: new Array(k), leaf: Float64Array.from(t.l)};
      for (let i = 0; i < k; i++) {
        const x = n[i]; c.f[i] = x[0]; c.kind[i] = x[2]; c.dl[i] = x[3]; c.mt[i] = x[4]; c.l[i] = x[5]; c.r[i] = x[6];
        if (x[2] === 0) c.thr[i] = x[1]; else c.cat[i] = t.c[x[1]];
      }
      return c;
    });
  }
  function treeFast(t, x) {
    let i = t.root;
    while (i >= 0) {
      let v = x[t.f[i]];
      const mt = t.mt[i];
      if (t.kind[i] === 0) {
        if (v !== v && mt !== 2) v = 0;
        if ((mt === 1 && Math.abs(v) <= 1e-35) || (mt === 2 && v !== v)) i = t.dl[i] ? t.l[i] : t.r[i];
        else i = v <= t.thr[i] ? t.l[i] : t.r[i];
      } else {
        let iv;
        if (v !== v) { if (mt === 2) { i = t.r[i]; continue; } iv = 0; } else iv = Math.trunc(v);
        i = (iv >= 0 && t.cat[i].includes(iv)) ? t.l[i] : t.r[i];
      }
    }
    return t.leaf[-i - 1];
  }
  P.predict = function (name, rows, cols) {
    const model = this.m[name];
    if (!model._fast) Object.defineProperty(model, '_fast', {value: compile(model), enumerable: false});
    const ts = model._fast, nc = cols.length;
    return rows.map(r => {
      const x = new Float64Array(nc);
      for (let j = 0; j < nc; j++) { const c = cols[j]; x[j] = c in r ? Math.fround(r[c]) : NaN; }
      let s = 0; for (let k = 0; k < ts.length; k++) s += treeFast(ts[k], x);
      return s;
    });
  };

  // ---- まとめ: 候補の点数 ----
  // extra: 候補ごとの追加の特徴量(正確なダメージ計算 calcfeat.js)。候補の順は「技 → 交代」
  P.rankActions = function (st, cands, extra) {
    const sf = this.stateFeatures(st), forced = !!cands.forced, rows = [], keys = [];
    if (!forced) for (const mid of cands.moves) { rows.push(Object.assign({}, sf, this.moveFeatures(st, mid, sf, false))); keys.push({kind: 'move', id: mid}); }
    for (const m of cands.switches) { rows.push(Object.assign({}, sf, this.switchFeatures(st, m, sf, forced))); keys.push({kind: 'switch', mon: m}); }
    if (extra) rows.forEach((r, i) => Object.assign(r, extra[i] || {}));
    const sc = rows.length ? this.predict('battle', rows, this.d.battleCols) : [];
    return keys.map((k, i) => Object.assign(k, {score: sc[i], row: rows[i]}));
  };
  // 自己対戦で学んだ勝率モデル(models.q と data.rl があるときだけ)。
  // res: rankActions の結果、look: 1ターン先の試算(候補と同じ順)。
  // 返り値: 候補ごとの {p: この行動を選んだときの勝率の見込み(0〜1), term: 点数に足す値} の配列。モデルがなければ null
  P.winTerms = function (res, look) {
    const q = this.m.q, rl = this.d.rl;
    if (!q || !rl || !rl.cols || !res.length) return null;
    const rows = res.map((r, i) => Object.assign({}, r.row, {look: look && Number.isFinite(look[i]) ? look[i] : NaN}));
    return this.predict('q', rows, rl.cols).map(z => ({p: 1 / (1 + Math.exp(-z)), term: (rl.w || 0) * z}));
  };
  // ---- おすすめの点数(アプリの画面と自己対戦のボットで同じ計算にする) ----
  // 点数 = 上位勢まね(rankActions) + 1ターン先の試算 × lw + 2ターン目の見込み × w2 + ふいうちの失敗・設置技 × tw
  //        + 最後の1匹どうしの勝率(we) + 自己対戦の勝率モデル + 行動の差のモデル
  // o: {CF: calcfeat.js, scn: 正確なダメージ計算に渡す場面(または、呼ぶたびに場面を作る関数), extra: 候補ごとの追加の特徴量,
  //     w: {lw, w2, l2v, tw, we, tau}, pFail: ふいうちが失敗する見込み(なければ calcfeat の決まり),
  //     all: 重みが0の項目も計算する(画面に内訳を出すとき), detail: 1ターン先の試算の内訳も返す, warn: 計算に失敗したときに呼ぶ}
  // 返り値: {res: 候補(rankActions の並び。score と内訳 look/lookTerm/look2/look2Term/tac/tacTerm/egP/egTerm/winP/winTerm/adv/advTerm),
  //          look: 1ターン先の試算, det: その内訳(detail のとき), egChanged: 最後の1匹どうしの勝率で、いちばん点の高い行動が変わったか}
  P.scoreActions = function (st, cands, o) {
    const CF = o.CF, w = o.w || {}, tau = w.tau || 30, all = !!o.all, warn = o.warn || (() => {});
    const scnOf = typeof o.scn === 'function' ? o.scn : () => o.scn;
    const res = this.rankActions(st, cands, o.extra);
    // 1ターン先の試算(相手の技の選び方を見込んだ、1ターン後のHP差の期待値)
    let look = null, det = null;
    try { if (o.detail) { det = CF.lookahead(scnOf(), tau, true); look = det.values; } else look = CF.lookahead(scnOf(), tau, false); } catch (e) { warn('lookahead', e); }
    const lw = w.lw || 0;
    res.forEach((r, i) => { r.look = look ? look[i] : null; r.lookTerm = look && lw ? lw * look[i] / 100 : 0; r.score += r.lookTerm; });
    // 2ターン目の見込み(交代先が次のターンに有利か)
    if (w.w2) {
      let look2 = null;
      try { look2 = CF.lookahead2(scnOf(), tau, {v: w.l2v || 1}); } catch (e) { warn('lookahead2', e); }
      if (look2) res.forEach((r, i) => { r.look2 = look2[i]; r.look2Term = w.w2 * look2[i] / 100; r.score += r.look2Term; });
    }
    // ふいうちの失敗・設置技の価値(tw)と、最後の1匹どうしの勝率(we)。画面に出すときは重みが0でも見込みを出す
    const scn = (all || w.tw || w.we) ? scnOf() : null;
    if (all || w.tw) {
      try {
        const tc = CF.tactics(scn, o.pFail != null ? {pFail: o.pFail} : undefined), tw = w.tw || 0;
        res.forEach((r, i) => { r.tac = tc.why[i]; r.tacTerm = tw * tc.values[i] / 100; r.score += r.tacTerm; });
      } catch (e) { warn('tactics', e); }
    }
    let egChanged = false;
    if (all || w.we) {
      try {
        const eg = CF.endgame(scn);
        if (eg) {
          const terms = CF.endgameTerms(eg, w.we || 0), best = () => res.reduce((b, r, i) => (r.score > res[b].score ? i : b), 0), before = res.length ? best() : -1;
          res.forEach((r, i) => { r.egP = eg.p[i]; r.egTerm = terms ? terms[i] : 0; r.score += r.egTerm; });
          egChanged = res.length > 0 && before !== best();
        }
      } catch (e) { warn('endgame', e); }
    }
    // 自己対戦で学んだ勝率モデル(重みが0の夜は使わない)
    let wt = null;
    try { wt = this.winTerms(res, look); } catch (e) { warn('winTerms', e); }
    if (wt) res.forEach((r, i) => { r.winP = wt[i].p; if (this.d.rl && this.d.rl.w > 0) { r.winTerm = wt[i].term; r.score += r.winTerm; } });
    // 行動の差のモデル(候補ごとに最後まで打って測った勝ちやすさの差を学んだもの)
    let at = null;
    try { at = this.advTerms(res, look); } catch (e) { warn('advTerms', e); }
    if (at) res.forEach((r, i) => { r.adv = at[i].adv; r.advTerm = at[i].term; r.score += r.advTerm; });
    return {res, look, det, egChanged};
  };
  // 行動の差のモデル(ロールアウト: 同じ場面から行動ごとに最後まで打って、勝ちやすさの差を測ったものを学んだもの)。
  // 返り値: 候補ごとの {adv: 勝率の差の見込み(候補の平均との差), term: 点数に足す分(adv.w 倍)}。モデルがなければ null
  P.advTerms = function (res, look) {
    const m = this.m.adv, ad = this.d.adv;
    if (!m || !ad || !ad.cols || !res.length || !ad.w) return null;
    const rows = res.map((r, i) => Object.assign({}, r.row, {look: look && Number.isFinite(look[i]) ? look[i] : NaN}));
    const z = this.predict('adv', rows, ad.cols), mu = z.reduce((a, b) => a + b, 0) / z.length;
    return z.map(x => ({adv: x - mu, term: ad.w * (x - mu)}));
  };
  // 選出の勝率モデル(自分のパーティ専用。毎晩の自己対戦で、いろいろな相手の6匹に全部の選出を戦わせて学ぶ)。
  // team: 自分のパーティ(種族IDの配列, アプリの並び)、op: 相手のポケモン(種族ID)、megaIdx: メガストーンを持つパーティの番号。
  // 返り値: [{slots: [先発, 2匹目, 3匹目](パーティの番号), p: 勝率の見込み}](よい順)。パーティがモデルと違えば null
  P.pickWin = function (team, op, megaIdx) {
    const pm = this.d.pick, M = this.m.pick;
    if (!pm || !M || !pm.team || team.length !== 6) return null;
    const map = team.map(s => pm.team.findIndex(t => t.species === s));
    if (map.some(i => i < 0) || new Set(map).size !== 6) return null;
    const ops = new Set(op), rows = [], opts = [];
    for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) for (let c = b + 1; c < 6; c++) {
      if (pm.oneMega && megaIdx && [a, b, c].filter(i => megaIdx.includes(i)).length > 1) continue;
      for (const lead of [a, b, c]) {
        const r = {}; for (const col of pm.cols) r[col] = 0;
        for (const i of [a, b, c]) r['in_' + map[i]] = 1;
        r['lead_' + map[lead]] = 1;
        for (const sp of ops) if ('op_' + sp in r) r['op_' + sp] = 1;
        rows.push(r); opts.push([lead].concat([a, b, c].filter(x => x !== lead)));
      }
    }
    const z = this.predict('pick', rows, pm.cols);
    return opts.map((slots, i) => ({slots, p: 1 / (1 + Math.exp(-z[i]))})).sort((x, y) => y.p - x.p);
  };
  // extra: 1匹ごとの追加の特徴量(総当たりの相性計算 calcfeat.js の previewFeatures)
  P.rankPreview = function (my, op, extra) {
    const rows = this.previewFeatures(my, op);
    if (extra) rows.forEach((r, i) => Object.assign(r, extra[i] || {}));
    const sig = z => 1 / (1 + Math.exp(-z));
    const br = this.predict('bring', rows, this.d.pvCols).map(sig), ld = this.predict('lead', rows, this.d.pvCols).map(sig);
    return {rows, bring: br, lead: ld};
  };
  Engine.ACTION_KEYS = ACTION_KEYS;
  if (typeof module !== 'undefined' && module.exports) module.exports = Engine; else root.Engine = Engine;
})(typeof self !== 'undefined' ? self : this);
