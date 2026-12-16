// アプリのダメージ計算(infer.js = @smogon/calc のチャンピオンズ用 + アプリの補い)を、Showdownの対戦シミュレーターと
// 「全部」で突き合わせる(全数チェック)。calc_parity.js はよく使われる型どうしをランダムに比べるが、こちらは
//   stats    : 全種族(メガシンカも)の実数値(HP・こうげき〜すばやさ)
//   speed    : 素早さが変わる特性・持ち物・状態・場(すいすい・こだわりスカーフ・まひ・おいかぜ…)
//   moves    : 対戦で使える全部の攻撃技を、いろいろなタイプの相手に(急所も)
//   abilities: 全部の特性を、攻撃する側・受ける側の両方で(天気・HP・状態を変えて)
//   items    : 全部の持ち物を、攻撃する側・受ける側の両方で(HPを変えて)
//   megas    : 全部のメガシンカ(場でメガシンカしたあとの能力値・特性・ダメージ)
//   field    : 天気・フィールド・壁・じゅうりょく
// を、乱数16通りすべてで比べる。
//
//   node pipeline/tools/calc_sweep.js --app <app> --ps <pokemon-showdown> [--part moves,abilities] [--show 30] [--out f.json] [--min-match 0.995]
//
// 返り値: 一致した割合が --min-match より低ければ 1(CIで使う)
'use strict';
const fs = require('fs');
const path = require('path');

const A = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) A[k.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1'; }
const root = path.resolve(__dirname, '..');
const env = require(path.join(root, 'selfplay', 'env'));
const app = env.loadApp(path.resolve(A.app || path.join(root, 'app')));
const sim = env.loadSim(path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown')));
const {D, K} = app;
const FORMAT = D.format || 'gen9championsbssregmd';
const PARTS = new Set(String(A.part || 'stats,speed,moves,abilities,items,megas,types,field,acc,crit,prio').split(','));
const SHOW = parseInt(A.show || '25', 10);
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const dex = sim.Dex.forFormat ? sim.Dex.forFormat(FORMAT) : sim.Dex;

// ---- 対戦で使えるもの ----
const POOL = new Set(); for (const s of Object.values(D.species)) for (const m of s.pool || []) POOL.add(m);
const DMG_MOVES = [...POOL].filter(m => D.moves[m] && D.moves[m].cat !== 'Status').sort();
const ABILS = [...new Set(Object.values(D.species).flatMap(s => s.ab))].sort();
const ITEMS = Object.keys(D.items).filter(k => !D.items[k].mega).sort();
const use = sid => { const s = D.species[sid], u = (D.usage || {})[s ? s.base || sid : sid]; return u ? u.n : 0; };
const BASES = Object.keys(D.species).filter(k => !D.species[k].mega && !D.species[k].battleOnly).sort((a, b) => use(b) - use(a));
// 受ける側: よく使われる種族から、タイプがかぶらないように
const DEFENDERS = (() => { const out = [], seen = new Set(); for (const s of BASES) { const t = D.species[s].types.join('/'); if (seen.has(t)) continue; seen.add(t); out.push(s); if (out.length >= 8) break; } return out; })();
// 特性の英語名(種族の特性の一覧から)
const ABEN = {}; for (const s of Object.values(D.species)) s.ab.forEach((a, i) => { ABEN[a] = s.abEn[i]; });
// 技を使える種族(よく使われる順)
const usersOf = mid => BASES.filter(s => (D.species[s].pool || []).includes(mid));
// 種族のよく使う攻撃技
const topMoves = (sid, n) => { const u = (D.usage || {})[D.species[sid].base || sid]; const ms = u ? u.moves.map(x => x[0]) : (D.species[sid].pool || []); return ms.filter(m => D.moves[m] && D.moves[m].cat !== 'Status' && POOL.has(m)).slice(0, n); };

// ---- Showdownの場面を作る ----
const SP0 = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0};
function mkSet(sid, o) {
  const s = D.species[sid];
  return {name: s.en, species: s.en, item: o.item ? D.items[o.item].en : '', ability: ABEN[o.ability || s.ab[0]] || o.ability || s.abEn[0],
    moves: (o.moves || []).map(m => D.moves[m].en), nature: D.natures[o.nature || 'serious'].en, evs: Object.assign({}, SP0, o.sp || {}),
    ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: ''};
}
// scn: {a: {sid, item, ability, moves, nature, sp, mega, status, boosts, hp}, d: {...}, weather, terrain, gravity, conds: {a: [], d: []}}
function build(scn) {
  const b = new sim.Battle({formatid: FORMAT, seed: [1, 2, 3, 4]});
  b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack([mkSet(scn.a.sid, scn.a)])});
  b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack([mkSet(scn.d.sid, scn.d)])});
  b.choose('p1', 'team 1'); b.choose('p2', 'team 1');
  const P = [b.p1.active[0], b.p2.active[0]];
  if (!P[0] || !P[1]) return null;
  [scn.a, scn.d].forEach((x, i) => { if (x.mega && P[i].canMegaEvo) b.actions.runMegaEvo(P[i]); });
  // 天気・フィールドは、Showdownの手順で始める(てんきや・ミミクリなど、天気で姿やタイプが変わる特性も働く)
  if (scn.weather) { try { b.field.setWeather(scn.weather, P[1], b.dex.conditions.get(scn.weather)); } catch (e) { /* */ } if (b.field.weather !== scn.weather) { b.field.weather = scn.weather; b.field.weatherState = {id: scn.weather, duration: 5}; } }
  if (scn.terrain) { try { b.field.setTerrain(scn.terrain, P[1], b.dex.conditions.get(scn.terrain)); } catch (e) { /* */ } if (b.field.terrain !== scn.terrain) { b.field.terrain = scn.terrain; b.field.terrainState = {id: scn.terrain, duration: 5}; } }
  if (scn.gravity) b.field.addPseudoWeather('gravity');
  [[b.p1, scn.a, 'a'], [b.p2, scn.d, 'd']].forEach(([side, x, k], i) => {
    const p = P[i];
    if (x.status) p.setStatus(x.status, p, null, true);
    if (x.boosts) Object.assign(p.boosts, x.boosts);
    if (x.hp) p.hp = Math.max(1, Math.floor(p.maxhp * x.hp));
    // タイプが変わった姿(みずびたし・はねやすめ・へんげんじざいのあと など)
    if (x.setType) p.setType(x.setType);
    if (x.roost) p.addVolatile('roost');
    for (const c of (scn.conds && scn.conds[k]) || []) side.addSideCondition(c, p);
  });
  return {b, P};
}
// Showdownの状態から、アプリの計算に渡す形にする(場に出たときの特性・メガシンカも反映される)
function specOf(p, x) {
  const sid = toId(p.species.id);
  const o = {species: D.species[sid] ? sid : x.sid, nature: x.nature || 'serious', sp: Object.assign({}, SP0, x.sp || {}), item: toId(p.item) || null, ability: toId(p.ability),
    boosts: Object.assign({}, p.boosts), status: p.status || '', curHP: p.hp, gender: p.gender || 'N'};
  for (const k of Object.keys(o.boosts)) if (!o.boosts[k]) delete o.boosts[k];
  if (p.volatiles.flashfire) o.flashFire = true;
  if (p.volatiles.charge) o.charged = true;
  if (o.ability === 'slowstart' && p.abilityState && p.abilityState.counter) o.slowStart = true;
  const st = D.species[o.species], ty = p.getTypes();
  if (st && ty.join() !== st.types.join()) o.types = ty;
  return o;
}
const condsOf = side => { const c = {}; for (const k of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) if (side.sideConditions[k]) c[k] = 1; return c; };
const fieldOf = b => ({weather: b.field.weather || null, terrain: b.field.terrain || null, gravity: !!b.field.pseudoWeather.gravity, trickroom: false, meConds: condsOf(b.p1), opConds: condsOf(b.p2)});
// 乱数を決めてダメージ(roll 0〜15 → 100%〜85%)。当たらない・効かないなら null
function sdDamage(b, src, tgt, mid, roll, crit, hitNo) {
  const move = b.dex.getActiveMove(mid);
  if (crit) move.willCrit = true; else if (!move.willCrit) move.willCrit = false;
  if (move.ohko === 'Ice' && tgt.hasType('Ice')) return null;
  // みらいよち・はめつのねがい: 当たるとき(2ターン後)はタイプ相性が効く
  if (mid === 'futuresight' || mid === 'doomdesire') move.ignoreImmunity = false;
  // 失敗する条件(Showdownでは技を出す前に決まる): ポルターガイストは持ち物のない相手、アイアンローラーはフィールドがないとき
  if (mid === 'poltergeist' && !tgt.item) return null;
  if (mid === 'steelroller' && !b.field.terrain) return null;
  // 先制技を防ぐ: テイルアーマー・じょおうのいげん・ビビッドボディ(かたやぶりは無視)、サイコフィールドの地面にいる相手
  const pri = b.dex.moves.get(mid).priority > 0 || (src.ability === 'galewings' && move.type === 'Flying' && src.hp === src.maxhp) || (src.ability === 'prankster' && move.category === 'Status');
  if (pri && ['armortail', 'queenlymajesty', 'dazzling'].includes(tgt.ability) && !['moldbreaker', 'teravolt', 'turboblaze'].includes(src.ability)) return null;
  if (b.dex.moves.get(mid).priority > 0 && b.field.terrain === 'psychicterrain' && tgt.isGrounded()) return null;
  b.activeMove = move; b.activePokemon = src; b.activeTarget = tgt;
  b.singleEvent('ModifyType', move, null, src, tgt, move, move);
  b.runEvent('ModifyType', src, tgt, move, move);
  b.singleEvent('ModifyMove', move, null, src, tgt, move, move);
  b.runEvent('ModifyMove', src, tgt, move, move);
  b.runEvent('PrepareHit', src, tgt, move);
  move.hit = hitNo || 1;
  const orig = b.random, origC = b.randomChance;
  b.random = (m, n) => (m === 16 && n === undefined ? roll : orig.call(b, m, n));
  b.randomChance = () => false;
  let d;
  try {
    // 地面技とふゆう・ふうせん・でんじふゆう(Showdownでは命中の前の段階で決まる)
    if (move.type === 'Ground' && !tgt.isGrounded() && !move.ignoreImmunity) return null;
    if (!tgt.runImmunity(move.type) && !(move.ignoreImmunity && (move.ignoreImmunity === true || move.ignoreImmunity[move.type]))) return null;
    let hit = b.singleEvent('TryHit', move, null, tgt, src, move);
    if (hit !== null && hit !== false && hit !== b.NOT_FAIL) hit = b.runEvent('TryHit', tgt, src, move);
    if (hit !== null && hit !== false && hit !== b.NOT_FAIL) b.runEvent('TryPrimaryHit', tgt, src, move);
    d = hit === null || hit === false || hit === b.NOT_FAIL ? null : b.actions.getDamage(src, tgt, move, true);
  } finally { b.random = orig; b.randomChance = origC; b.activeMove = null; }
  return d === false || d === undefined || d < 0 ? null : d;
}
// 受けたダメージを返す技・使う側の状態で決まる技(アプリは別の計算をする)
const CHG = new Set(['meteorbeam', 'electroshot']);
const SKIP = new Set(['counter', 'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'beatup', 'naturalgift', 'present', 'fling', 'spitup', 'magnitude', 'psywave']);

// ---- 比べる ----
let nCmp = 0, nOk = 0, nSkip = 0;
const cat = {}, bad = [];
const add = (k, ex) => { const c = cat[k] = cat[k] || {n: 0, ex: []}; c.n++; if (c.ex.length < 3) c.ex.push(ex); };
const sorted = l => l.slice().sort((x, y) => x - y);
// 1つの場面で、a の技 mid を d に。tags: ずれたときに数える見出し
function cmp(scn, mid, crit, tags) {
  const mm = dex.moves.get(mid);
  if (CHG.has(mid)) { scn = JSON.parse(JSON.stringify(scn)); scn.a.boosts = Object.assign({}, scn.a.boosts || {}); scn.a.boosts.spa = Math.min(6, (scn.a.boosts.spa || 0) + 1); }
  if (!mm || !mm.exists || SKIP.has(mid)) { nSkip++; return; }
  let w0; try { w0 = build(scn); } catch (e) { nSkip++; return; }
  if (!w0) { nSkip++; return; }
  const {b, P} = w0, sa = specOf(P[0], scn.a), sd = specOf(P[1], scn.d), F = fieldOf(b);
  // アプリが状況で決める威力(battle.js の bpFor と同じ): やつあたり(このターンに能力を下げられた)
  let bp = 0;
  if (mid === 'lashout' && P[0].statsLoweredThisTurn) bp = mm.basePower * 2;
  // メテオビーム・エレクトロビーム: 溜めで とくこう+1 になってから攻撃する(アプリは溜めたあとの形で渡す)
  if (CHG.has(mid)) { sa.chargedMove = mid; }
  // アナライズ: この比べ方では相手がこのあと動かないので、Showdownは1.3倍にする(アプリには「後に動く」と渡す)
  if (sa.ability === 'analytic') sa.movesFirst = false;
  const ours = K.rolls(sa, sd, mid, !!crit, F, true, bp);
  // ばけのかわ: Showdownではダメージを計算したあとで0にして、最大HPの1/8を失う
  const disg = sd.species === 'mimikyu' && P[1].ability === 'disguise' && !['moldbreaker', 'teravolt', 'turboblaze'].includes(P[0].ability) && mm.category !== 'Status';
  // 連続技(おやこあいも): 1回ごと
  if ((mm.multihit && !mm.damageCallback) || (ours && ours.per)) {
    const per = ours && ours.per;
    const hits = per ? per.length : 1;
    for (let k = 1; k <= hits; k++) {
      const s = [];
      for (let r = 0; r < 16; r++) { const w = build(scn); const T = w.P[1]; const clamp = v => Math.max(-6, Math.min(6, v));
        if (k > 1 && T.ability === 'stamina') T.boosts.def = clamp((T.boosts.def || 0) + (k - 1));
        if (k > 1 && T.ability === 'weakarmor' && mm.category === 'Physical') { T.boosts.def = clamp((T.boosts.def || 0) - (k - 1)); T.boosts.spe = clamp((T.boosts.spe || 0) + 2 * (k - 1)); }
        // スパイシースプレー: 1回目で使う側がやけどになる
        if (k > 1 && T.ability === 'spicyspray') w.P[0].trySetStatus('brn', T);
        const d = sdDamage(w.b, w.P[0], T, mid, r, crit, k); if (d === null) { s.length = 0; break; } s.push(d); }
      nCmp++;
      const o = per ? per[k - 1] : ours ? (ours.list || [ours.min, ours.max]) : null;
      const zero = l => !l || !l.length || l.every(x => x === 0);
      if ((zero(s) && zero(o)) || (o && s.length && sorted(s).join() === sorted(o).join())) { nOk++; continue; }
      const ctx = `${sa.species}(${sa.ability},${sa.item || '-'}) の ${mm.name} ${k}回目 → ${sd.species}(${sd.ability},${sd.item || '-'}) アプリ ${o ? Math.min(...o) + '〜' + Math.max(...o) : 'なし'} / SD ${s.length ? Math.min(...s) + '〜' + Math.max(...s) : 'なし'}`;
      bad.push(ctx); tags.forEach(t => add(t, ctx)); add('技 ' + mm.name, ctx);
    }
    return;
  }
  // 1回の技: 16通り(速さのため場面は使い回し、ずれたら作り直して確かめる)
  const run = fresh => { const s = []; let w = w0;
    for (let r = 0; r < 16; r++) { if (fresh || r > 0 && fresh !== false) w = build(scn); const d = sdDamage(w.b, w.P[0], w.P[1], mid, r, crit); if (d === null) return []; s.push(d); }
    return s; };
  const fixD = s2 => (disg && s2.length && Math.max(...s2) > 0 ? s2.map(() => Math.floor(P[1].maxhp / 8)) : s2);
  let s = fixD(run(false));
  const o = ours ? (ours.exact ? ours.list : [ours.min, ours.max]) : null;
  const same = s2 => { const zero = l => !l || !l.length || l.every(x => x === 0); if (zero(s2) && zero(o)) return true; if (!o || !s2.length) return false;
    const a = sorted(s2), b2 = sorted(o); if (a.length === b2.length && a.join() === b2.join()) return true;
    return (b2.length === 1 || a.length === 1) && [...new Set(a)].join() === [...new Set(b2)].join(); };
  nCmp++;
  if (same(s)) { nOk++; return; }
  s = fixD(run(true));
  if (same(s)) { nOk++; return; }
  const F2 = F.weather || F.terrain ? ` ${F.weather || ''} ${F.terrain || ''}` : '';
  const ctx = `${sa.species}(${sa.ability},${sa.item || '-'}${sa.status ? ',' + sa.status : ''}${Object.keys(sa.boosts).length ? ',' + JSON.stringify(sa.boosts) : ''}) の ${mm.name}${crit ? '(急所)' : ''} → ${sd.species}(${sd.ability},${sd.item || '-'}${sd.status ? ',' + sd.status : ''},HP${sd.curHP}/${P[1].maxhp})${F2} : アプリ ${o ? Math.min(...o) + '〜' + Math.max(...o) : 'なし'} / SD ${s.length ? Math.min(...s) + '〜' + Math.max(...s) : 'なし'}`;
  bad.push(ctx); tags.forEach(t => add(t, ctx)); add('技 ' + mm.name, ctx);
}
const base = (sid, o) => Object.assign({sid, nature: 'serious', sp: {hp: 2, atk: 32, spa: 32}}, o || {});
const tdef = (sid, o) => Object.assign({sid, nature: 'serious', sp: {hp: 16, def: 8, spd: 8}}, o || {});
const t0 = Date.now();

// ---- 実数値 ----
let nStat = 0, nStatOk = 0;
if (PARTS.has('stats')) {
  const variants = [['serious', SP0], ['adamant', {hp: 32, atk: 32, spe: 2}], ['timid', {spa: 32, spe: 32, hp: 2}], ['impish', {hp: 32, def: 32, spd: 2}]];
  for (const sid of Object.keys(D.species)) {
    const s = D.species[sid]; if (s.battleOnly && !s.mega) continue;
    for (const [nat, sp] of variants) {
      const baseSid = s.mega ? s.base : sid, stone = s.mega ? (s.stone || K.stoneOf(sid)) : null;
      let w; try { w = build({a: {sid: baseSid, nature: nat, sp, item: stone, mega: !!s.mega, moves: topMoves(baseSid, 1)}, d: tdef(DEFENDERS[0])}); } catch (e) { nSkip++; continue; }
      if (!w) { nSkip++; continue; }
      const p = w.P[0], spec = {species: toId(p.species.id), nature: nat, sp: Object.assign({}, SP0, sp), item: stone, ability: toId(p.ability), boosts: {}, status: ''};
      if (!D.species[spec.species]) { nSkip++; continue; }
      nStat++;
      let st; try { st = K.poke(spec).stats; } catch (e) { st = null; }
      const mx = K.maxHP(spec.species, sp.hp || 0);
      const ok = st && mx === p.maxhp && ['atk', 'def', 'spa', 'spd', 'spe'].every(k => st[k] === p.storedStats[k]);
      if (ok) nStatOk++; else { const ctx = `${spec.species} ${nat} ${JSON.stringify(sp)}: アプリ HP${mx} ${st ? JSON.stringify(st) : '-'} / SD HP${p.maxhp} ${JSON.stringify(p.storedStats)}`; bad.push(ctx); add('実数値', ctx); }
    }
  }
}
// ---- 素早さ ----
let nSpe = 0, nSpeOk = 0;
if (PARTS.has('speed')) {
  const SPEED_AB = {swiftswim: {weather: 'raindance'}, chlorophyll: {weather: 'sunnyday'}, sandrush: {weather: 'sandstorm'}, slushrush: {weather: 'snowscape'}, surgesurfer: {terrain: 'electricterrain'},
    quickfeet: {status: 'par'}, unburden: {}, slowstart: {}};
  const cases = [];
  for (const sid of BASES.slice(0, 60)) cases.push({sid}, {sid, status: 'par'}, {sid, item: 'choicescarf'}, {sid, boosts: {spe: 2}}, {sid, boosts: {spe: -1}}, {sid, tailwind: true}, {sid, item: 'ironball'}, {sid, item: 'quickpowder'});
  for (const ab of ABILS) { if (ab === 'imposter') continue; const who = BASES.find(s => D.species[s].ab.includes(ab)); if (!who) continue; const x = SPEED_AB[ab] || {}; cases.push(Object.assign({sid: who, ability: ab}, x), {sid: who, ability: ab, status: 'par'}, {sid: who, ability: ab, weather: 'raindance'}, {sid: who, ability: ab, weather: 'sunnyday'}, {sid: who, ability: ab, weather: 'sandstorm'}, {sid: who, ability: ab, weather: 'snowscape'}, {sid: who, ability: ab, terrain: 'electricterrain'}); }
  for (const c of cases) {
    if (c.item && !D.items[c.item]) continue;
    const scn = {a: base(c.sid, {sp: {spe: 32}, nature: 'jolly', item: c.item, ability: c.ability, status: c.status, boosts: c.boosts, moves: topMoves(c.sid, 1)}), d: tdef(DEFENDERS[0]), weather: c.weather, terrain: c.terrain, conds: {a: c.tailwind ? ['tailwind'] : []}};
    let w; try { w = build(scn); } catch (e) { nSkip++; continue; }
    if (!w) { nSkip++; continue; }
    const p = w.P[0], sa = specOf(p, scn.a), F = fieldOf(w.b);
    nSpe++;
    const v = K.speed(sa, F, F.meConds), sv = p.getActionSpeed();
    if (v === sv) nSpeOk++; else { const ctx = `${sa.species}(${sa.ability},${sa.item || '-'},${sa.status || '-'},${JSON.stringify(sa.boosts)}) ${F.weather || ''} ${F.terrain || ''}${F.meConds.tailwind ? ' おいかぜ' : ''}: アプリ ${v} / SD ${sv}`; bad.push(ctx); add('素早さ ' + (sa.ability || ''), ctx); }
  }
}
// ---- 技 ----
if (PARTS.has('moves')) {
  for (const mid of DMG_MOVES) {
    const users = usersOf(mid); if (!users.length) continue;
    const u = users[0];
    for (const d of DEFENDERS) {
      cmp({a: base(u, {moves: [mid]}), d: tdef(d)}, mid, false, ['技']);
      if (DEFENDERS.indexOf(d) < 2) cmp({a: base(u, {moves: [mid]}), d: tdef(d)}, mid, true, ['技(急所)']);
    }
    // 2番目に使う種族(特性・タイプ一致がちがう)
    if (users[1]) cmp({a: base(users[1], {moves: [mid]}), d: tdef(DEFENDERS[1])}, mid, false, ['技']);
  }
}
// ---- 特性 ----
const VARIANTS = [{}, {hp: 0.3}, {status: 'brn'}, {status: 'psn'}, {weather: 'sunnyday'}, {weather: 'raindance'}, {weather: 'sandstorm'}, {weather: 'snowscape'}, {terrain: 'electricterrain'}, {terrain: 'grassyterrain'}, {terrain: 'psychicterrain'}, {terrain: 'mistyterrain'}];
if (PARTS.has('abilities')) {
  for (const ab of ABILS) {
    if (ab === 'imposter') continue; // へんしん(相手の姿になる)は別に見る
    const who = BASES.find(s => D.species[s].ab.includes(ab)) || Object.keys(D.species).find(s => D.species[s].ab.includes(ab));
    if (!who) continue;
    const mv = topMoves(who, 4);
    for (const v of VARIANTS) {
      // 攻撃する側
      for (const mid of mv) for (const d of DEFENDERS.slice(0, 3)) {
        const scn = {a: base(who, {ability: ab, moves: [mid], status: v.status, hp: v.hp}), d: tdef(d), weather: v.weather, terrain: v.terrain};
        cmp(scn, mid, false, ['攻撃側の特性 ' + ab]);
      }
      // 受ける側
      for (const atk of DEFENDERS.slice(0, 4)) for (const mid of topMoves(atk, 2)) {
        const scn = {a: base(atk, {moves: [mid]}), d: tdef(who, {ability: ab, status: v.status, hp: v.hp}), weather: v.weather, terrain: v.terrain};
        cmp(scn, mid, false, ['防御側の特性 ' + ab]);
      }
    }
  }
}
// ---- 持ち物 ----
if (PARTS.has('items')) {
  const mvUsers = BASES.slice(0, 12);
  for (const it of ITEMS) {
    for (const hp of [0, 0.4]) {
      for (const u of mvUsers.slice(0, 6)) for (const mid of topMoves(u, 2)) {
        cmp({a: base(u, {item: it, moves: [mid], hp: hp || undefined}), d: tdef(DEFENDERS[2])}, mid, false, ['攻撃側の持ち物 ' + it]);
        cmp({a: base(u, {moves: [mid]}), d: tdef(DEFENDERS[3], {item: it, hp: hp || undefined})}, mid, false, ['防御側の持ち物 ' + it]);
      }
    }
  }
}
// ---- メガシンカ ----
if (PARTS.has('megas')) {
  for (const sid of Object.keys(D.species).filter(k => D.species[k].mega)) {
    const s = D.species[sid], stone = s.stone || K.stoneOf(sid); if (!stone || !D.species[s.base]) continue;
    const mv = topMoves(s.base, 4);
    for (const mid of mv) for (const d of DEFENDERS.slice(0, 3)) {
      cmp({a: base(s.base, {item: stone, mega: true, moves: [mid], ability: D.species[s.base].ab[0]}), d: tdef(d)}, mid, false, ['メガシンカ(攻撃) ' + sid]);
      cmp({a: base(d, {moves: topMoves(d, 1)}), d: tdef(s.base, {item: stone, mega: true})}, topMoves(d, 1)[0], false, ['メガシンカ(受け) ' + sid]);
    }
  }
}
// ---- タイプが変わった姿 ----
if (PARTS.has('types')) {
  const TY = [['Water'], ['Dark'], ['Grass'], ['Fire'], ['Ghost'], ['Fairy', 'Steel'], ['Normal']];
  for (const d of DEFENDERS) for (const ty of TY) for (const atk of DEFENDERS.slice(0, 5)) for (const mid of topMoves(atk, 2)) {
    cmp({a: base(atk, {moves: [mid]}), d: tdef(d, {setType: ty})}, mid, false, ['受ける側のタイプ ' + ty.join('/')]);
    cmp({a: base(atk, {moves: [mid], setType: ty}), d: tdef(d)}, mid, false, ['攻撃する側のタイプ ' + ty.join('/')]);
  }
  // はねやすめ(ひこうタイプがなくなる)
  for (const d of BASES.filter(s => D.species[s].types.includes('Flying')).slice(0, 6)) for (const atk of DEFENDERS.slice(0, 5)) for (const mid of topMoves(atk, 2))
    cmp({a: base(atk, {moves: [mid]}), d: tdef(d, {roost: true})}, mid, false, ['はねやすめ']);
}
// ---- 場 ----
if (PARTS.has('field')) {
  const W = [null, 'sunnyday', 'raindance', 'sandstorm', 'snowscape'], T = [null, 'electricterrain', 'grassyterrain', 'psychicterrain', 'mistyterrain'];
  const C = [[], ['reflect'], ['lightscreen'], ['auroraveil']];
  const atks = BASES.slice(0, 10);
  for (const a of atks) for (const mid of topMoves(a, 3)) for (const w of W) for (const t of T) {
    const c = C[(W.indexOf(w) + T.indexOf(t)) % C.length];
    cmp({a: base(a, {moves: [mid]}), d: tdef(DEFENDERS[(W.indexOf(w) * 3 + T.indexOf(t)) % DEFENDERS.length]), weather: w, terrain: t, conds: {d: c}, gravity: T.indexOf(t) === 2}, mid, false, ['場 ' + (w || '-') + '/' + (t || '-')]);
    if (c.length) cmp({a: base(a, {moves: [mid]}), d: tdef(DEFENDERS[(W.indexOf(w) * 3 + T.indexOf(t)) % DEFENDERS.length]), weather: w, terrain: t, conds: {d: c}}, mid, true, ['壁と急所']);
  }
}

// ---- 命中率 ----
let nAcc = 0, nAccOk = 0;
if (PARTS.has('acc')) {
  const {CF} = app;
  const ACC_MOVES = DMG_MOVES.filter(m => { const x = D.moves[m]; return x.acc !== true && x.acc && x.acc < 100; }).concat(['thunderwave', 'willowisp', 'toxic', 'hypnosis', 'sleeppowder'].filter(m => D.moves[m]));
  const ATK_AB = [null, 'compoundeyes', 'hustle', 'noguard', 'keeneye', 'unaware', 'illuminate'];
  const DEF_AB = [null, 'sandveil', 'snowcloak', 'tangledfeet', 'noguard', 'unaware'];
  const W = [null, 'raindance', 'sunnyday', 'sandstorm', 'snowscape'];
  const ITEMS2 = [null, 'widelens', 'zoomlens', 'brightpowder'];
  const psAcc = (scn, mid) => {
    const w = build(scn); if (!w) return null;
    const {b, P} = w, move = b.dex.getActiveMove(mid);
    if (scn.d.confused) P[1].addVolatile('confusion');
    let cap = null; const oc = b.randomChance;
    b.randomChance = (n, dd) => { if (cap === null) cap = n / dd; return true; };
    b.activeMove = move; b.activePokemon = P[0]; b.activeTarget = P[1];
    // 技を出すときの変化(するどいめ: 回避を見ない、かみなり: 天気で命中が変わる など)
    b.singleEvent('ModifyMove', move, null, P[0], P[1], move, move); b.runEvent('ModifyMove', P[0], P[1], move, move);
    try { b.actions.hitStepAccuracy([P[1]], P[0], move); } finally { b.randomChance = oc; b.activeMove = null; }
    return {p: cap === null ? 1 : Math.min(1, cap), b, P};
  };
  let k = 0;
  for (const mid of ACC_MOVES) {
    const u = usersOf(mid)[0] || DEFENDERS[0];
    for (const aab of ATK_AB) for (const dab of DEF_AB) {
      k++;
      const w = W[k % W.length], it = ITEMS2[k % ITEMS2.length], acc = [0, 1, -1, 2][k % 4], eva = [0, 0, 1, -1, 2][k % 5];
      const scn = {a: base(u, {moves: [mid], ability: aab || undefined, item: it === 'brightpowder' ? undefined : it || undefined, boosts: {accuracy: acc}}),
        d: tdef(DEFENDERS[k % DEFENDERS.length], {ability: dab || undefined, item: it === 'brightpowder' ? 'brightpowder' : undefined, boosts: {evasion: eva}, confused: dab === 'tangledfeet'}), weather: w, gravity: k % 7 === 0};
      let r; try { r = psAcc(scn, mid); } catch (e) { nSkip++; continue; }
      if (!r) { nSkip++; continue; }
      const sa = specOf(r.P[0], scn.a), sd = specOf(r.P[1], scn.d), F = fieldOf(r.b);
      // フォーカスレンズ: この比べ方では相手がこのあと動かないので、Showdownは「後に動く」として扱う
      if (sa.item === 'zoomlens') sa.movesFirst = false;
      const ours = CF.accOf({spec: sa}, {spec: sd, vol: scn.d.confused ? ['confusion'] : []}, mid, F);
      nAcc++;
      if (Math.abs(ours - r.p) < 0.0051) nAccOk++;
      else { const ctx = `${sa.species}(${sa.ability},${sa.item || '-'},命中${acc}) の ${D.moves[mid].en} → ${sd.species}(${sd.ability},${sd.item || '-'},回避${eva}${scn.d.confused ? ',こんらん' : ''}) ${F.weather || ''}${F.gravity ? ' じゅうりょく' : ''}: アプリ ${(ours * 100).toFixed(1)}% / SD ${(r.p * 100).toFixed(1)}%`; bad.push(ctx); add('命中 ' + (aab || '-') + '/' + (dab || '-'), ctx); add('命中の技 ' + D.moves[mid].en, ctx); }
    }
  }
}
// ---- 急所に当たる確率 ----
let nCrit = 0, nCritOk = 0;
if (PARTS.has('crit')) {
  const {CF} = app;
  const HC = DMG_MOVES.filter(m => { const x = dex.moves.get(m); return x.exists && (x.critRatio > 1 || x.willCrit); }).slice(0, 30).concat(['earthquake', 'moonblast', 'closecombat', 'liquidation', 'surgingstrikes', 'flowertrick', 'wickedblow'].filter(m => D.moves[m] && dex.moves.get(m).exists));
  const AB = [null, 'superluck', 'sniper', 'merciless'], DAB = [null, 'shellarmor', 'battlearmor'], IT = [null, 'scopelens', 'razorclaw'];
  let k = 0;
  for (const mid of HC) for (const ab of AB) for (const dab of DAB) for (const it of IT) {
    k++;
    const u = usersOf(mid)[0] || DEFENDERS[0], fe = k % 5 === 0, psn = k % 3 === 0;
    const scn = {a: base(u, {moves: [mid], ability: ab || undefined, item: it || undefined}), d: tdef(DEFENDERS[k % DEFENDERS.length], {ability: dab || undefined, status: psn ? 'psn' : undefined})};
    let w; try { w = build(scn); } catch (e) { nSkip++; continue; }
    if (!w) { nSkip++; continue; }
    const {b, P} = w; if (fe) P[0].addVolatile('focusenergy');
    const move = b.dex.getActiveMove(mid); b.activeMove = move; b.activePokemon = P[0]; b.activeTarget = P[1];
    b.singleEvent('ModifyMove', move, null, P[0], P[1], move, move); b.runEvent('ModifyMove', P[0], P[1], move, move);
    let cap = null; const oc = b.randomChance;
    b.randomChance = (n, dd) => { if (cap === null) cap = n / dd; return false; };
    // 効かない技(じめん技とふゆう、エスパー技とあく など)は、急所の前に終わるので比べない
    if (!P[1].runImmunity(move.type) || (move.type === 'Ground' && !P[1].isGrounded())) { b.randomChance = oc; nSkip++; continue; }
    let crit = null;
    try { b.actions.getDamage(P[0], P[1], move, true); crit = P[1].getMoveHitData(move).crit; } catch (e) { nSkip++; continue; } finally { b.randomChance = oc; b.activeMove = null; }
    // Showdownの急所の確率: 必ず急所なら1、確率で決めるならその確率、当たらないなら0
    let ps = crit === true && cap === null ? 1 : cap === null ? 0 : cap;
    // シェルアーマー・カブトアーマー: 確率を決めたあとで急所をなくす
    if (b.runEvent('CriticalHit', P[1], null, move) === false) ps = 0;
    const sa = specOf(P[0], scn.a), sd = specOf(P[1], scn.d);
    // アプリ: 必ず急所の技(計算機が急所で計算する)・ひとでなしは critOf が0を返し、ダメージの計算が急所になる
    const always = (D.moves[mid].fx || {}).crit || (sa.ability === 'merciless' && (sd.status === 'psn' || sd.status === 'tox'));
    const blocked = (sd.ability === 'shellarmor' || sd.ability === 'battlearmor');
    const ours = always ? (blocked ? 0 : 1) : CF.critOf({spec: sa, vol: fe ? ['focusenergy'] : []}, {spec: sd}, mid);
    nCrit++;
    if (Math.abs(ours - ps) < 1e-9) nCritOk++;
    else { const ctx = `${sa.species}(${sa.ability},${sa.item || '-'}${fe ? ',きあいだめ' : ''}) の ${D.moves[mid].en} → ${sd.species}(${sd.ability}${sd.status ? ',' + sd.status : ''}): アプリ ${ours.toFixed(4)} / SD ${ps.toFixed(4)}`; bad.push(ctx); add('急所 ' + D.moves[mid].en, ctx); add('急所の特性 ' + (ab || '-') + '/' + (dab || '-'), ctx); }
  }
}
// ---- 技の優先度 ----
let nPri = 0, nPriOk = 0;
if (PARTS.has('prio')) {
  const Rules = require(path.join(path.resolve(A.app || path.join(root, 'app')), 'rules.js'));
  const RU = new Rules(D, {abilityOf: (sd, m) => m.ability || null, itemOf: (sd, m) => (m.itemGone ? null : m.item || null), log: () => {}});
  const ALL = [...POOL].filter(m => D.moves[m] && dex.moves.get(m).exists);
  const AB = [null, 'prankster', 'galewings', 'triage'];
  let k = 0;
  for (const mid of ALL) for (const ab of AB) {
    k++;
    const u = usersOf(mid)[0]; if (!u) continue;
    const hp = k % 2 ? 1 : 0.6, grassy = k % 3 === 0;
    const scn = {a: base(u, {moves: [mid], ability: ab || undefined, hp: hp < 1 ? hp : undefined}), d: tdef(DEFENDERS[k % DEFENDERS.length]), terrain: grassy ? 'grassyterrain' : null};
    let w; try { w = build(scn); } catch (e) { nSkip++; continue; }
    if (!w) { nSkip++; continue; }
    const {b, P} = w, move = b.dex.getActiveMove(mid);
    b.activeMove = move; b.activePokemon = P[0]; b.activeTarget = P[1];
    let pr = move.priority;
    try { pr = b.singleEvent('ModifyPriority', move, null, P[0], P[1], move, pr); pr = b.runEvent('ModifyPriority', P[0], P[1], move, pr); } catch (e) { nSkip++; continue; } finally { b.activeMove = null; }
    const m = {species: toId(P[0].species.id), hp: P[0].hp / P[0].maxhp, ability: toId(P[0].ability), item: toId(P[0].item) || null, vol: [], boosts: {}};
    const ours = RU.priority('me', m, mid, {terrain: b.field.terrain || null, weather: null, gravity: false});
    nPri++;
    if (ours === pr) nPriOk++;
    else { const ctx = `${m.species}(${m.ability},HP${Math.round(m.hp * 100)}%) の ${D.moves[mid].en}${grassy ? ' グラスフィールド' : ''}: アプリ ${ours} / SD ${pr}`; bad.push(ctx); add('優先度 ' + (ab || '-'), ctx); add('優先度の技 ' + D.moves[mid].en, ctx); }
  }
}
const rate = nCmp ? nOk / nCmp : 1;
console.log(`ダメージ: ${nOk}/${nCmp} 一致 (${(rate * 100).toFixed(2)}%)、比べなかったもの ${nSkip}`);
if (nStat) console.log(`実数値: ${nStatOk}/${nStat} 一致`);
if (nSpe) console.log(`素早さ: ${nSpeOk}/${nSpe} 一致`);
if (nAcc) console.log(`命中率: ${nAccOk}/${nAcc} 一致(0.5%まで)`);
if (nCrit) console.log(`急所の確率: ${nCritOk}/${nCrit} 一致`);
if (nPri) console.log(`技の優先度: ${nPriOk}/${nPri} 一致`);
console.log(`(${Math.round((Date.now() - t0) / 1000)}秒・技 ${DMG_MOVES.length}・特性 ${ABILS.length}・持ち物 ${ITEMS.length})`);
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n).slice(0, SHOW);
for (const [k, v] of rows) { console.log(`  ${k}: ${v.n}`); for (const e of v.ex.slice(0, A.ex ? 3 : 1)) console.log('     ' + e); }
if (A.out) fs.writeFileSync(A.out, JSON.stringify({rate, nCmp, nOk, nStat, nStatOk, nSpe, nSpeOk, bad, cat}, null, 1));
const allRate = (nOk + nStatOk + nSpeOk + nAccOk + nCritOk + nPriOk) / Math.max(1, nCmp + nStat + nSpe + nAcc + nCrit + nPri);
process.exit(A['min-match'] && allRate < parseFloat(A['min-match']) ? 1 : 0);
