// 自己対戦のボット: アプリと同じやり方で候補に点数を付けて行動を選ぶ。
//  点数 = 上位勢まねのモデル + 1ターン先の試算 × 重み + 勝率モデル × 重み(あれば)
// 盤面はアプリの engineState() / scenarioNow() と同じ形に組み立てる(自分は正確な型、相手は見えた技・持ち物・特性だけ)。
'use strict';
const {toId, parseHp} = require('./tracker');

const CHOICE = new Set(['choiceband', 'choicespecs', 'choicescarf']);
const MEGA_KEEP = 0.4;

function softmaxPick(scores, temp, eps, rng) {
  const n = scores.length;
  if (temp <= 0) {
    let best = 0; for (let i = 1; i < n; i++) if (scores[i] > scores[best]) best = i;
    return {i: best, p: 1};
  }
  const mx = Math.max(...scores), ex = scores.map(s => Math.exp((s - mx) / temp)), z = ex.reduce((a, b) => a + b, 0);
  const pr = ex.map(x => (1 - eps) * x / z + eps / n);
  let r = rng(), i = 0;
  for (; i < n - 1; i++) { r -= pr[i]; if (r <= 0) break; }
  return {i, p: pr[i]};
}

class Bot {
  // team: Showdownの型の配列(6匹)。policy: env.makePolicy の結果
  // opt: {temp: 0なら一番点の高い行動, eps: ランダムに選ぶ割合, rng, record: 記録する配列 or null, cols: 記録する列}
  constructor(app, policy, team, opt) {
    this.app = app; this.pol = policy; this.D = app.D; this.CF = app.CF;
    this.team = team.map(s => this.setInfo(s));
    this.temp = opt.temp || 0; this.eps = opt.eps || 0; this.rng = opt.rng; this.record = opt.record || null; this.cols = opt.cols || null;
    this.pvTemp = opt.pvTemp != null ? opt.pvTemp : this.temp;
    this.forcePick = opt.forcePick || null;
  }

  setInfo(s) {
    const D = this.D, species = toId(s.species), sd = D.species[species] || {};
    const item = toId(s.item) || null;
    let megaTo = null;
    if (item && D.items[item] && D.items[item].mega) megaTo = D.items[item].mega.find(x => D.species[x] && D.species[x].base === (sd.base || species)) || null;
    const evs = s.evs || {};
    return {species, base: sd.base || species, item, ability: toId(s.ability), moves: s.moves.map(toId), megaTo,
      set: {nature: toId(s.nature) || 'serious', sp: {hp: evs.hp || 0, atk: evs.atk || 0, def: evs.def || 0, spa: evs.spa || 0, spd: evs.spd || 0, spe: evs.spe || 0}}};
  }
  teamOf(species) {
    const D = this.D, base = (D.species[species] || {}).base || species;
    return this.team.find(t => t.species === species || t.base === base) || null;
  }

  // ---- 選出(6匹から3匹と先発) ----
  preview(opSpecies) {
    // 選出を決めて戦わせるとき(選出の総当たり): forcePick = [先発, 2匹目, 3匹目](パーティの番号)
    if (this.forcePick) return 'team ' + this.forcePick.map(i => i + 1).join('');
    const {E} = this.pol, CF = this.CF;
    const my = this.team.map(t => t.species);
    // 選出の勝率モデルがあれば、いちばん勝てる選出(アプリと同じ)
    const pw = opSpecies.length ? E.pickWin(my, [...new Set(opSpecies)], this.team.map((t, i) => (t.megaTo ? i : -1)).filter(i => i >= 0)) : null;
    if (pw && pw.length) return 'team ' + pw[0].slots.map(i => i + 1).join('');
    const op6 = opSpecies.length ? opSpecies.concat(Array(Math.max(0, 6 - opSpecies.length)).fill(opSpecies[0])).slice(0, 6) : my;
    let extra = null;
    try { extra = CF.previewFeatures({my: this.team.map(t => ({species: t.species, moves: t.moves, item: t.item, ability: t.ability, set: t.set})), op: op6.map(x => ({species: x}))}); } catch (e) { extra = null; }
    const r = E.rankPreview(my, op6, extra);
    const logit = p => Math.log(Math.max(p, 1e-6) / Math.max(1 - p, 1e-6));
    let order;
    if (this.pvTemp > 0) {
      // 選ばれやすさに比例した乱数で並べる(Gumbelの方法)
      const g = r.bring.map(p => logit(p) / this.pvTemp - Math.log(-Math.log(Math.max(this.rng(), 1e-12))));
      order = my.map((_, i) => i).sort((a, b) => g[b] - g[a]);
    } else order = my.map((_, i) => i).sort((a, b) => r.bring[b] - r.bring[a]);
    // アプリと同じメガシンカ枠: 上位3匹にメガストーン持ちがいなければ、いちばん選ばれやすいメガを3番目と入れ替える
    let top = order.slice(0, 3);
    const mc = this.team.map((t, i) => (t.megaTo ? i : -1)).filter(i => i >= 0);
    if (mc.length && !top.some(i => mc.includes(i))) {
      const best = mc.reduce((a, b) => (r.bring[b] > r.bring[a] ? b : a));
      if (r.bring[best] >= MEGA_KEEP * r.bring[top[2]]) top = [top[0], top[1], best];
    }
    // メガシンカは1試合に1回だけなので、メガストーン持ちは1匹だけ選ぶ(方針の oneMega)
    if (this.pol.oneMega) {
      const megas = top.filter(i => mc.includes(i));
      if (megas.length >= 2) {
        const keep = megas.reduce((a, b) => (r.bring[b] > r.bring[a] ? b : a));
        const rest = order.filter(i => !top.includes(i) && !mc.includes(i));
        top = top.map(i => (mc.includes(i) && i !== keep && rest.length ? rest.shift() : i));
      }
    }
    let lead;
    if (this.pvTemp > 0) lead = top[softmaxPick(top.map(i => logit(r.lead[i])), this.pvTemp, 0, this.rng).i];
    else lead = top.reduce((a, b) => (r.lead[b] > r.lead[a] ? b : a), top[0]);
    const pick = [lead].concat(top.filter(i => i !== lead));
    return 'team ' + pick.map(i => i + 1).join('');
  }

  // ---- 対戦中 ----
  // req: Showdownの request、bs: このプレイヤーから見た盤面(tracker.BattleState)、sid: 'p1' か 'p2'
  decide(req, bs, sid, opt) {
    const D = this.D, CF = this.CF, {E} = this.pol;
    const S = bs.sides[sid], O = bs.sides[bs.other(sid)];
    const forced = !!(req.forceSwitch && req.forceSwitch[0]);
    const pk = req.side.pokemon;
    // さいきのいのり: ひんしのポケモンから1匹選んで生き返らせる(アプリにはない場面なので、最初のひんしのポケモン)
    if (forced && pk.some(p => p.active && p.reviving)) {
      const k = pk.findIndex(p => /fnt$/.test(p.condition));
      return {choice: k >= 0 ? `switch ${k + 1}` : 'default'};
    }
    const nickOf = p => p.ident.slice(p.ident.indexOf(':') + 1).trim();
    const faintedMe = pk.filter(p => /fnt$/.test(p.condition)).length;
    const meMons = pk.map((p, i) => {
      const [frac, st] = parseHp(p.condition);
      const tm = S.mons.get(nickOf(p));
      const species = toId(p.details.split(',')[0]);
      const t = this.teamOf(species) || {moves: (p.moves || []).map(toId), ability: toId(p.ability)};
      return {nick: 'm' + i, species, hp: frac == null ? 1 : frac, status: ['brn', 'par', 'psn', 'tox', 'slp', 'frz'].includes(st) ? st : null,
        boosts: tm ? Object.assign({}, tm.boosts) : {}, moves: t.moves.slice(), ability: t.ability, mega: !!(tm && tm.mega) || /mega/.test(species),
        vol: tm ? [...tm.vol] : [], turns_in: tm ? tm.turns_in : 0, last_move: tm ? tm.last_move : null, fainted: frac === 0 || st === 'fnt',
        seen: !!(tm && tm.seen) || p.active, _req: p, _i: i, _t: t};
    });
    const active = meMons.find(m => m._req.active) || meMons[0];
    if (!O.active) return {choice: 'default'};
    const opMons = [...O.mons.values()].filter(m => m.seen).map((m, i) => ({nick: 'o' + i, species: m.species, hp: m.hp, status: m.status, boosts: Object.assign({}, m.boosts),
      moves: m.moves.slice(), ability: m.ability, mega: m.mega, vol: [...m.vol], turns_in: m.turns_in, last_move: m.last_move, fainted: m.fainted, seen: true, _m: m}));
    const opActive = opMons.find(m => m._m === O.active);
    if (!opActive || opActive.fainted) return {choice: 'default'};
    const st = {turn: bs.turn, weather: bs.weather, terrain: bs.terrain, trickroom: bs.trickroom,
      me: {mons: meMons, active, conds: Object.assign({}, S.conds), teamsize: 3},
      op: {mons: opMons, active: opActive, conds: Object.assign({}, O.conds), teamsize: 3}};

    // 候補: 技(今使えるもの)→ 交代
    const ra = !forced && req.active ? req.active[0] : null;
    const moveIdx = [];
    // であいがしら・ねこだましは、場に出た最初のターンだけ(Showdownは選べてしまうが失敗する。アプリも候補から外す)
    const firstOnly = new Set(['fakeout', 'firstimpression', 'matblock']);
    if (ra) ra.moves.forEach((m, j) => { if (!m.disabled && !(firstOnly.has(toId(m.id)) && (active.turns_in || 1) > 1)) moveIdx.push({id: toId(m.id), j}); });
    if (ra && !moveIdx.length) ra.moves.forEach((m, j) => { if (!m.disabled) moveIdx.push({id: toId(m.id), j}); });
    const trapped = ra && (ra.trapped || ra.maybeTrapped);
    const switches = trapped ? [] : meMons.filter(m => !m._req.active && !m.fainted);
    const cands = {forced, moves: moveIdx.map(x => x.id), switches};
    const nCand = cands.moves.length + switches.length;
    if (!nCand) return {choice: 'default'};
    const canMegaNow = !!(ra && ra.canMegaEvo);

    // 正確なダメージ計算に渡す場面(アプリの scenarioNow と同じ形)
    const sd = id => D.species[id] || {};
    const mine = (m, act) => {
      const t = m._t, it = toId(m._req.item) || null;
      return {species: m.species, hp: m.hp, status: m.status, boosts: Object.assign({}, m.boosts), moves: t.moves.slice(), item: it, itemGone: false,
        ability: sd(m.species).mega ? sd(m.species).ab[0] : t.ability, abilityNow: null, typesNow: m.types ? m.types.slice() : null, alliesDown: faintedMe, set: t.set,
        vol: [...m.vol], proteanUsed: !!m.protean_used, unburden: !it && !!t.item && t.ability === 'unburden' && m === active,
        canMega: !!t.megaTo && !m.mega && !S.used_mega && (!act || canMegaNow || forced), megaTo: t.megaTo || null};
    };
    const om = O.active;
    const opIt = om.item || null;
    // 相手の、これから出てきうるポケモン(見えている控え + まだ見えていない数。3匹選出)
    const opSeen = [...O.mons.values()].filter(m => m.seen);
    const opRest = {seen: opSeen.filter(m => m !== om && !m.fainted).map(m => m.species), unseen: Math.max(0, 3 - opSeen.length)};
    const scn = {field: {weather: bs.weather, terrain: bs.terrain, trickroom: bs.trickroom, gravity: !!bs.gravity, meConds: Object.assign({}, S.conds), opConds: Object.assign({}, O.conds)},
      cv: this.pol.cv || 2,
      me: {active: mine(active, true), bench: switches.map(m => mine(m, false))},
      op: {active: {species: om.species, hp: om.hp, status: om.status, vol: [...om.vol], boosts: Object.assign({}, om.boosts), moves: om.moves.slice(), item: opIt,
        abilityNow: null, typesNow: om.types ? om.types.slice() : null, alliesDown: [...O.mons.values()].filter(m => m.fainted).length, itemGone: !!om.item_gone, ability: om.ability || null,
        proteanUsed: !!om.protean_used, itemUnknown: !opIt && !om.item_gone,
        // アプリと同じ: 型の見込みのいちばん高い型(5割以上)の、いちばん多い振り方(なければ標準の型)
        set: (() => { try { return CF.guessSet({species: om.species, item: opIt, itemGone: !!om.item_gone, moves: om.moves.slice(), ability: om.ability || null, canMega: !om.mega && !O.used_mega, sideMega: !om.mega && !!O.used_mega}); } catch (e) { return null; } })(),
        canMega: !om.mega && !O.used_mega, blocked: [], locked: CHOICE.has(opIt) && !om.item_gone && om.last_move && om.moves.includes(om.last_move) ? om.last_move : null}, rest: opRest},
      cands: cands.moves.map(id => ({kind: 'move', id})).concat(switches.map((_, b) => ({kind: 'switch', b}))), forced};

    let pick, res = null, look = null, wt = null;
    if (nCand === 1) pick = {i: 0, p: 1};
    else {
      let extra = null;
      try { const c = CF.features(scn); extra = c.cands.map(x => Object.assign({}, c.state, x)); } catch (e) { extra = null; }
      res = E.rankActions(st, cands, extra);
      try { look = CF.lookahead(scn, this.pol.tau, false); } catch (e) { look = null; }
      res.forEach((r, i) => { r.look = look ? look[i] : NaN; if (look && this.pol.lw) r.score += this.pol.lw * look[i] / 100; });
      // 2ターン目の見込み(交代先が次のターンに有利か)
      if (this.pol.l2w) { let c2 = null; try { c2 = CF.lookahead2(scn, this.pol.tau, {v: this.pol.l2v}); } catch (e) { c2 = null; } if (c2) res.forEach((r, i) => { r.score += this.pol.l2w * c2[i] / 100; }); }
      // ふいうちの失敗・設置技の価値(tw)と、最後の1匹どうしの勝率(we)
      if (this.pol.tw) { let tc = null; try { tc = CF.tactics(scn); } catch (e) { tc = null; } if (tc) res.forEach((r, i) => { r.score += this.pol.tw * tc.values[i] / 100; }); }
      if (this.pol.we) {
        let eg = null; try { eg = CF.endgameTerms(CF.endgame(scn), this.pol.we); } catch (e) { eg = null; }
        if (eg) {
          const am = () => res.reduce((b, r, i) => (r.score > res[b].score ? i : b), 0), before = am();
          res.forEach((r, i) => { r.score += eg[i]; });
          // 調べるとき(SP_DIAG=ファイル): 最後の1匹どうしの勝率で、いちばん点の高い行動が変わったか
          if (process.env.SP_DIAG) require('fs').appendFileSync(process.env.SP_DIAG, `eg ${before !== am() ? 1 : 0}\n`);
        }
      }
      wt = E.winTerms(res, look);
      if (wt) res.forEach((r, i) => { r.score += wt[i].term; r.q = wt[i].p; });
      const at = E.advTerms ? E.advTerms(res, look) : null;
      if (at) res.forEach((r, i) => { r.score += at[i].term; });
      pick = softmaxPick(res.map(r => r.score), this.temp, this.eps, this.rng);
      if (this.record && this.cols) {
        const r = res[pick.i], row = Object.assign({}, r.row, {look: r.look});
        this.record.push({x: this.cols.map(c => (c in row && row[c] != null ? row[c] : NaN)), turn: bs.turn, nc: nCand, p: pick.p, forced});
      }
    }
    const choiceOf = i => i < cands.moves.length ? `move ${moveIdx[i].j + 1}${canMegaNow ? ' mega' : ''}` : `switch ${switches[i - cands.moves.length]._i + 1}`;
    const i = pick.i;
    const out = i < cands.moves.length ? {choice: choiceOf(i), kind: 'move', id: moveIdx[i].id} : {choice: choiceOf(i), kind: 'switch', id: switches[i - cands.moves.length].species};
    // ロールアウト用(opt.all): すべての候補の行動と、記録する列の値
    if (opt && opt.all && res && this.cols) out.all = res.map((r, j) => { const row = Object.assign({}, r.row, {look: r.look}); return {choice: choiceOf(j), x: this.cols.map(c => (c in row && row[c] != null ? row[c] : NaN)), score: r.score}; });
    out.pick = i; out.nCand = nCand; out.forced = forced;
    return out;
  }
}

module.exports = {Bot, softmaxPick};
