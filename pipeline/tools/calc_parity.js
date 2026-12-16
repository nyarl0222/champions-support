// アプリのダメージ計算(infer.js = @smogon/calc のチャンピオンズ用)が、Showdownの対戦シミュレーターと同じ値になるかを確かめる。
// よく使われる型どうしを、天気・フィールド・能力変化・状態異常・壁・HP・メガシンカなどを変えながら、
// 乱数16通りすべて(急所なし)で比べる。素早さ・HP・能力の実数値も比べる。
//
//   node pipeline/tools/calc_parity.js --app pipeline/app --ps pokemon-showdown --n 600 [--seed 1] [--show 20] [--min-match 0.97] [--crit] [--multi]
//   --crit: 急所に当たったときで比べる / --multi: 連続技も、1回ごとのダメージで比べる
//
// 返り値: 一致した割合が --min-match より低ければ 1(CIで使う)
'use strict';
const fs = require('fs');
const path = require('path');

const A = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) A[k.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1'; }
const root = path.resolve(__dirname, '..');
const env = require(path.join(root, 'selfplay', 'env'));
const {TeamMaker} = require(path.join(root, 'selfplay', 'teams'));
const app = env.loadApp(path.resolve(A.app || path.join(root, 'app')));
const sim = env.loadSim(path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown')));
const {D, K, CF} = app;
const FORMAT = D.format || 'gen9championsbssregmd';
const N = parseInt(A.n || '600', 10), SHOW = parseInt(A.show || '15', 10);
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');

function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rng = mulberry32(parseInt(A.seed || '1', 10));
const pick = arr => arr[Math.floor(rng() * arr.length)];

const tm = new TeamMaker(app, sim, FORMAT, rng);
const teams = tm.randomTeams(Math.max(30, Math.ceil(N / 6)));
if (!teams.length) { console.error('パーティが作れない'); process.exit(2); }

const WEATHERS = [null, null, null, 'sunnyday', 'raindance', 'sandstorm', 'snowscape'];
const TERRAINS = [null, null, null, 'electricterrain', 'grassyterrain', 'mistyterrain', 'psychicterrain'];
const STATUSES = ['', '', '', '', 'brn', 'par', 'psn', 'tox'];
const BOOST = [0, 0, 0, 0, 1, 2, -1, -2, 6];

// Showdownの対戦を1つ作って、1匹目どうしを場に出し、場面(scn)のとおりにする。
// 技ごとに作り直す(もらいび・ちくでんなどが発動すると、そのあとの計算が変わるため)
function build(scn) {
  const b = new sim.Battle({formatid: FORMAT, seed: [1, 2, 3, 4]});
  b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(scn.T1)});
  b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(scn.T2)});
  for (const s of ['p1', 'p2']) b.choose(s, 'team 123');
  const P = [b.p1.active[0], b.p2.active[0]];
  if (!P[0] || !P[1]) return null;
  scn.mega.forEach((m, i) => { if (m && P[i].canMegaEvo) { try { b.actions.runMegaEvo(P[i]); } catch (e) { /* */ } } });
  if (scn.weather) { b.field.weather = scn.weather; b.field.weatherState = {id: scn.weather, duration: 5}; }
  if (scn.terrain) { b.field.terrain = scn.terrain; b.field.terrainState = {id: scn.terrain, duration: 5}; }
  [b.p1, b.p2].forEach((side, i) => {
    const p = P[i], x = scn.mon[i];
    if (x.status) p.setStatus(x.status, p, null, true);
    Object.assign(p.boosts, x.boosts);
    if (x.hp) p.hp = Math.max(1, Math.floor(p.maxhp * x.hp));
    for (const k of x.conds) side.addSideCondition(k, p);
  });
  return {b, P};
}
// 乱数を決めてダメージを出す(roll: 0〜15 → 100%〜85%)。技が当たらない(無効・吸収・サイコフィールドの先制技など)なら null
function sdDamage(b, src, tgt, mid, roll, hitNo) {
  const move = b.dex.getActiveMove(mid);
  if (A.crit) move.willCrit = true; else if (!move.willCrit) move.willCrit = false;
  b.activeMove = move; b.activePokemon = src; b.activeTarget = tgt;
  b.singleEvent('ModifyType', move, null, src, tgt, move, move);
  b.runEvent('ModifyType', src, tgt, move, move);
  b.singleEvent('ModifyMove', move, null, src, tgt, move, move);
  b.runEvent('ModifyMove', src, tgt, move, move);
  b.runEvent('PrepareHit', src, tgt, move); // へんげんじざい・リベロ(技のタイプになる)
  move.hit = hitNo || 1;
  const orig = b.random, origC = b.randomChance;
  b.random = (m, n) => (m === 16 && n === undefined ? roll : orig.call(b, m, n));
  b.randomChance = () => false;
  // 一撃必殺: ぜったいれいどは こおりタイプに効かない(Showdownでは命中の前の段階で決まるので、ここで同じにする)
  if (move.ohko === 'Ice' && tgt.hasType('Ice')) return null;
  let d;
  try {
    // 技そのものの TryHit(サイコファング・かわらわりは壁をこわす)と、受ける側の TryHit(ちょすい・もらいびなど)
    let hit = b.singleEvent('TryHit', move, null, tgt, src, move);
    if (hit !== null && hit !== false && hit !== b.NOT_FAIL) hit = b.runEvent('TryHit', tgt, src, move);
    if (hit !== null && hit !== false && hit !== b.NOT_FAIL) b.runEvent('TryPrimaryHit', tgt, src, move); // ノーマルジュエルなど
    d = hit === null || hit === false || hit === b.NOT_FAIL ? null : b.actions.getDamage(src, tgt, move, true);
  } finally { b.random = orig; b.randomChance = origC; }
  b.activeMove = null;
  return d === false || d === undefined ? null : d;
}

const specOf = (set, poke) => {
  const s = poke.species, sid = toId(s.id || s.name);
  const ev = set.evs || {};
  return {species: D.species[sid] ? sid : toId(set.species), nature: toId(set.nature) || 'serious', sp: {hp: ev.hp || 0, atk: ev.atk || 0, def: ev.def || 0, spa: ev.spa || 0, spd: ev.spd || 0, spe: ev.spe || 0},
    item: poke.item || null, ability: toId(poke.ability), boosts: Object.assign({}, poke.boosts), status: poke.status || '', curHP: poke.hp};
};
const condsOf = side => { const c = {}; for (const k of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) if (side.sideConditions[k]) c[k] = 1; return c; };

const cat = {};
const add = (k, ex) => { const c = cat[k] = cat[k] || {n: 0, ex: []}; c.n++; if (c.ex.length < 4) c.ex.push(ex); };
// 相手の今のHPの半分を減らす技(アプリも計算する)
const HALF_HP = new Set(['superfang', 'ruination', 'naturesmadness']);
let nCmp = 0, nOk = 0, nSkip = 0, nSpe = 0, nSpeOk = 0, nStat = 0, nStatOk = 0;
const bad = [];
const randMon = () => {
  const boosts = {}; for (const k of ['atk', 'def', 'spa', 'spd', 'spe']) if (rng() < 0.25) boosts[k] = pick(BOOST);
  const conds = []; for (const k of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) if (rng() < 0.08) conds.push(k);
  return {status: pick(STATUSES), boosts, hp: rng() < 0.3 ? 0.2 + 0.7 * rng() : 0, conds};
};

for (let it = 0; it < N; it++) {
  const t1 = pick(teams), t2 = pick(teams);
  const i1 = Math.floor(rng() * t1.length), i2 = Math.floor(rng() * t2.length);
  // メタモン(かわりもの)は相手に変身するので比べない
  if ([t1[i1], t2[i2]].some(x => toId(x.species) === 'ditto')) { nSkip++; continue; }
  // 比べる2匹を先頭にする
  const scn = {T1: [t1[i1]].concat(t1.filter((_, j) => j !== i1)), T2: [t2[i2]].concat(t2.filter((_, j) => j !== i2)),
    mega: [rng() < 0.6, rng() < 0.6], weather: pick(WEATHERS), terrain: pick(TERRAINS), mon: [randMon(), randMon()]};
  let w0;
  try { w0 = build(scn); } catch (e) { nSkip++; continue; }
  if (!w0) { nSkip++; continue; }
  const {b, P} = w0, [P1, P2] = P;
  // 計算に渡す場は、Showdownの場の今の状態(特性で変わった天気・フィールドも)
  const field = {weather: b.field.weather || null, terrain: b.field.terrain || null, trickroom: false, meConds: condsOf(b.p1), opConds: condsOf(b.p2)};
  const s1 = specOf(scn.T1[0], P1), s2 = specOf(scn.T2[0], P2);
  if (!D.species[s1.species] || !D.species[s2.species]) { nSkip++; continue; }
  // 実数値
  for (const [sp, p] of [[s1, P1], [s2, P2]]) {
    nStat++;
    const mx = K.maxHP(sp.species, sp.sp.hp);
    if (mx === p.maxhp) nStatOk++; else add('最大HP', `${p.species.name} ${mx} vs ${p.maxhp} set=${p.set.species} ${JSON.stringify(p.set.evs)} ${p.baseSpecies.name} ${p.species.baseStats.hp}`);
  }
  // 素早さ(どちらも)
  for (const [sp, p, cd] of [[s1, P1, field.meConds], [s2, P2, field.opConds]]) {
    nSpe++;
    const v = K.speed(sp, field, cd), sdv = p.getActionSpeed();
    if (v === sdv) nSpeOk++; else add('素早さ', `${p.species.name} ${sp.item || '-'} ${sp.ability} ${sp.status || '-'} spe${sp.boosts.spe || 0} ${field.weather || ''} ${field.terrain || ''}${cd.tailwind ? ' おいかぜ' : ''}: アプリ ${v} / SD ${sdv}`);
  }
  // ダメージ(両方向)
  for (const [xi, sx, sy, isMe] of [[0, s1, s2, true], [1, s2, s1, false]]) {
    const X = P[xi], Y = P[1 - xi];
    for (const ms of X.moveSlots) {
      const mid = ms.id, m = D.moves[mid];
      if (!m || m.cat === 'Status') continue;
      const mm = b.dex.moves.get(mid);
      if (mm.multihit && A.multi && !mm.damageCallback) { cmpMulti(scn, xi, sx, sy, isMe, mid, mm, field); continue; }
      if (mm.multihit || (mm.damageCallback && !HALF_HP.has(mid)) || mm.damage) { nSkip++; continue; } // 連続技・固定ダメージは別に見る(一撃必殺・いかりのまえばは比べる)
      const sd = [];
      // ばけのかわ: Showdownでは getDamage のあとで0にして、最大HPの1/8を失う
      const disg = Y.species.id === 'mimikyu' && Y.ability === 'disguise' && X.ability !== 'moldbreaker';
      for (let r = 0; r < 16; r++) { const w = build(scn); const d = sdDamage(w.b, w.P[xi], w.P[1 - xi], mid, r); if (d === null) { sd.length = 0; break; } sd.push(d); if (A.fast) { while (sd.length < 16) sd.push(sdDamage(w.b, w.P[xi], w.P[1 - xi], mid, sd.length)); break; } }
      if (disg && sd.length && Math.max(...sd) > 0) sd.fill(Math.floor(Y.maxhp / 8));
      const ours = K.rolls(sx, sy, mid, !!A.crit, field, isMe);
      nCmp++;
      const sdl = sd.length ? sd.slice().sort((a, c) => a - c) : null;
      const ol = ours && ours.exact ? ours.list.slice().sort((a, c) => a - c) : ours ? [ours.min, ours.max] : null;
      const zero = l => !l || l.every(x => x === 0);
      const uniq = l => [...new Set(l)].join();
      const same = (zero(sdl) && zero(ol)) || (sdl && ol && sdl.length === ol.length && sdl.every((x, k) => x === ol[k])) ||
        (sdl && ol && (ol.length === 1 || sdl.length === 1) && uniq(sdl) === uniq(ol)); // 固定のダメージ(ばけのかわなど)
      if (same) { nOk++; continue; }
      const fc = isMe ? field.opConds : field.meConds;
      const ctx = `${X.species.name}(${sx.ability},${sx.item || '-'},${sx.status || '-'},${Object.entries(sx.boosts).filter(([, v]) => v).map(([k, v]) => k + v).join(' ')}) の ${mm.name} → ${Y.species.name}(${sy.ability},${sy.item || '-'},HP${sy.curHP}/${Y.maxhp}) ${field.weather || ''} ${field.terrain || ''} ${Object.keys(fc).join(' ')}: アプリ ${ol ? ol[0] + '〜' + ol[ol.length - 1] : 'なし'} / SD ${sdl ? sdl[0] + '〜' + sdl[sdl.length - 1] : 'なし'}`;
      bad.push(ctx);
      // どこがずれているか: 技・特性・持ち物ごとに数える
      add('技 ' + mm.name, ctx);
      add('攻撃側の特性 ' + sx.ability, ctx); add('防御側の特性 ' + sy.ability, ctx);
      add('攻撃側の持ち物 ' + (sx.item || '-'), ctx); add('防御側の持ち物 ' + (sy.item || '-'), ctx);
      if (field.weather) add('天気 ' + field.weather, ctx); if (field.terrain) add('フィールド ' + field.terrain, ctx);
      if (sx.status) add('攻撃側の状態 ' + sx.status, ctx);
      for (const k of Object.keys(fc)) add('壁 ' + k, ctx);
    }
  }
}
// 連続技: 1回ごとの16通りを比べる(何回目かで威力が変わる技も)
function cmpMulti(scn, xi, sx, sy, isMe, mid, mm, field) {
  const ours = K.rolls(sx, sy, mid, !!A.crit, field, isMe);
  const per = ours && ours.per;
  if (!per) { nCmp++; if (ours && ours.max === 0) { const w = build(scn); if (sdDamage(w.b, w.P[xi], w.P[1 - xi], mid, 0, 1) === null) { nOk++; return; } } add('連続技 ' + mm.name, '1回ごとのダメージがない'); bad.push(mm.name); return; }
  for (let k = 1; k <= per.length; k++) {
    const sd = [];
    for (let r = 0; r < 16; r++) {
      const w = build(scn), T = w.P[1 - xi];
      // それまでの回で受けた分の能力変化(じきゅうりょく: ぼうぎょ+1、くだけるよろい: 物理で ぼうぎょ-1)
      const clamp = v => Math.max(-6, Math.min(6, v));
      if (k > 1 && T.ability === 'stamina') T.boosts.def = clamp((T.boosts.def || 0) + (k - 1));
      if (k > 1 && T.ability === 'weakarmor' && mm.category === 'Physical') { T.boosts.def = clamp((T.boosts.def || 0) - (k - 1)); T.boosts.spe = clamp((T.boosts.spe || 0) + 2 * (k - 1)); }
      // 2回目からは満タンでない(マルチスケイル・ファントムガードは1回目だけ)
      if (k > 1 && (T.ability === 'multiscale' || T.ability === 'shadowshield')) T.hp = T.maxhp - 1;
      const d = sdDamage(w.b, w.P[xi], T, mid, r, k); if (d === null) { sd.length = 0; break; } sd.push(d);
    }
    // ばけのかわ: 1回目はShowdownでも getDamage のあとで0になり、最大HPの1/8を失う(単発技と同じ)
    if (k === 1 && sd.length && Math.max(...sd) > 0) { const w0 = build(scn), Y0 = w0.P[1 - xi], X0 = w0.P[xi];
      if (Y0.species.id === 'mimikyu' && Y0.ability === 'disguise' && X0.ability !== 'moldbreaker') sd.fill(Math.floor(Y0.maxhp / 8)); }
    nCmp++;
    const a = sd.slice().sort((x, y) => x - y).join(), o = (per[k - 1].length === 1 && sd.length === 16 ? Array(16).fill(per[k - 1][0]) : per[k - 1].slice()).sort((x, y) => x - y).join();
    if (a === o || (!sd.length && per[k - 1].every(x => x === 0))) { nOk++; continue; }
    const ctx = `${sx.species}(${sx.ability},${sx.item || '-'}) の ${mm.name} ${k}回目 → ${sy.species}(${sy.ability},${sy.item || '-'}) ours=${o} sd=${a}`;
    bad.push(ctx); add('連続技 ' + mm.name, ctx);
  }
}
const rate = nCmp ? nOk / nCmp : 1;
console.log(`ダメージ: ${nOk}/${nCmp} 一致 (${(rate * 100).toFixed(1)}%)、比べなかった技 ${nSkip}`);
console.log(`素早さ: ${nSpeOk}/${nSpe} 一致、最大HP: ${nStatOk}/${nStat} 一致`);
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n).slice(0, SHOW);
for (const [k, v] of rows) { console.log(`  ${k}: ${v.n}`); for (const e of v.ex.slice(0, A.ex ? 4 : 1)) console.log('     ' + e); }
if (A.out) fs.writeFileSync(A.out, JSON.stringify({rate, nCmp, nOk, bad, cat}, null, 1));
process.exit(A['min-match'] && rate < parseFloat(A['min-match']) ? 1 : 0);
