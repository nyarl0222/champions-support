// 実際の対戦の中での突き合わせ: Showdownの対戦を(ランダムな選び方で)最後まで動かし、Showdownがダメージを計算するたびに、
// そのときの場面(能力変化・状態異常・天気・フィールド・壁・持ち物の消費・特性の発動・タイプの変化・メガシンカ・連続技の何回目か・急所)を
// アプリの計算に渡して、Showdownの出したダメージが、アプリの16通りの乱数のどれかと同じになるかを確かめる。
// (calc_parity.js / calc_sweep.js は場面を作って比べる。こちらは対戦の流れで自然に起きる場面を比べる)
//
//   node pipeline/tools/calc_live.js --app <app> --ps <pokemon-showdown> [--games 200] [--seed 1] [--show 25] [--min-match 0.995] [--out f.json]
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
const {D, K} = app;
const FORMAT = D.format || 'gen9championsbssregmd';
const GAMES = parseInt(A.games || '200', 10), SHOW = parseInt(A.show || '25', 10);
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rng = mulberry32(parseInt(A.seed || '1', 10));
const pick = arr => arr[Math.floor(rng() * arr.length)];
const tm = new TeamMaker(app, sim, FORMAT, rng);
const teams = tm.randomTeams(Math.max(40, GAMES));
const NAT = {}; for (const [k, n] of Object.entries(D.natures)) NAT[toId(n.en)] = k;

// アプリが状況で決める威力(battle.js の bpFor)。Showdownの威力をそのまま渡す
const APP_BP = new Set(['ragefist', 'lastrespects', 'stompingtantrum', 'temperflare', 'lashout', 'payback', 'boltbeak', 'fishiousrend', 'avalanche', 'revenge', 'assurance', 'spitup']);
const SKIP = new Set(['counter', 'mirrorcoat', 'metalburst', 'comeuppance', 'bide', 'beatup', 'fling', 'naturalgift', 'present', 'futuresight', 'doomdesire', 'confused']);

// Showdownのポケモン → アプリの計算に渡す形
function specOf(b, p) {
  const sid = toId(p.species.id);
  if (!D.species[sid]) return null;
  const set = p.set || {}, ev = set.evs || {};
  const o = {species: sid, nature: NAT[toId(set.nature)] || 'serious', sp: {hp: ev.hp || 0, atk: ev.atk || 0, def: ev.def || 0, spa: ev.spa || 0, spd: ev.spd || 0, spe: ev.spe || 0},
    item: toId(p.item) || null, ability: toId(p.ability) || null, boosts: {}, status: p.status || '', curHP: p.hp, gender: p.gender || 'N'};
  for (const [k, v] of Object.entries(p.boosts)) if (v) o.boosts[k] = v;
  if (p.volatiles.flashfire) o.flashFire = true;
  if (p.volatiles.charge) o.charged = true;
  if (o.ability === 'slowstart' && p.abilityState && p.abilityState.counter) o.slowStart = true;
  if (o.ability === 'unburden' && p.volatiles.unburden) o.unburden = true;
  if (p.side.totalFainted) o.alliesFainted = p.side.totalFainted;
  if (p.volatiles.glaiverush) o.glaiveRush = true;
  // へんげんじざい・リベロ: 場に出てからもう使った(アプリも同じ印を持つ)
  if ((o.ability === 'protean' || o.ability === 'libero') && p.abilityState && (p.abilityState.protean || p.abilityState.libero)) o.proteanUsed = true;
  const ty = p.getTypes(true).filter(t => t !== '???');
  if (ty.join() !== D.species[sid].types.join()) o.types = ty.length ? ty : ['Normal'];
  return o;
}
const condsOf = side => { const c = {}; for (const k of ['reflect', 'lightscreen', 'auroraveil', 'tailwind']) if (side.sideConditions[k]) c[k] = 1; return c; };

let nCmp = 0, nOk = 0, nSkip = 0, nCrit = 0, nMulti = 0;
const skipWhy = {};
const skip = w => { nSkip++; skipWhy[w] = (skipWhy[w] || 0) + 1; };
const cat = {}, bad = [];
const add = (k, ex) => { const c = cat[k] = cat[k] || {n: 0, ex: []}; c.n++; if (c.ex.length < 3) c.ex.push(ex); };
// ダメージを計算する前の場面(きのみ・ジュエルは計算の中で使われるので、前に写しておく)。連続技は1回目の場面を使う
const FIRST = new WeakMap();
function prepare(b, src, tgt, move) {
  if (!move || typeof move !== 'object') return null;
  if ((move.hit || 1) > 1 && FIRST.has(move)) return FIRST.get(move);
  const pre = {sa: specOf(b, src), sd: specOf(b, tgt), willMove: !!b.queue.willMove(tgt), activeTurns: tgt.activeTurns};
  FIRST.set(move, pre);
  return pre;
}
function check(b, src, tgt, move, d, pre) {
  if (!pre) { skip('場面なし'); return; }
  if (typeof d !== 'number') { skip('ダメージなし(' + typeof d + ')'); return; }
  if (!move || typeof move !== 'object' || SKIP.has(move.id) || move.ohko || move.damage || (move.damageCallback && !['superfang', 'ruination', 'naturesmadness', 'finalgambit', 'endeavor'].includes(move.id))) { skip('別の計算の技 ' + (move && move.id)); return; }
  if (!D.moves[move.id] || src === tgt) { skip('データにない技・自分への技 ' + move.id); return; }
  // 変身・イリュージョンは別のしくみ
  if (src.transformed || tgt.transformed || src.illusion || tgt.illusion) { skip('へんしん'); return; }
  const sa = pre.sa && Object.assign({}, pre.sa, {boosts: Object.assign({}, pre.sa.boosts)}), sd = pre.sd && Object.assign({}, pre.sd, {boosts: Object.assign({}, pre.sd.boosts)});
  if (!sa || !sd) { skip('データにない姿'); return; }
  // 連続技の途中で使う側が状態異常になった(ほのおのからだ など。スパイシースプレーはアプリが計算に入れる)
  if ((move.hit || 1) > 1 && sd.ability !== 'spicyspray') sa.status = src.status || '';
  // ジュエル: 技を出す前に使われる(計算の前に持ち物がなくなる)
  if (src.volatiles.gem && src.lastItem) sa.item = toId(src.lastItem);
  // ばけのかわ: はがれる前は、Showdownはタイプ相性を「等倍」にして計算してから0にする(アプリは最大HPの1/8で計算する。calc_cases.js で確かめる)
  if (sd.species === 'mimikyu' && sd.ability === 'disguise' && !(tgt.abilityState && tgt.abilityState.busted)) { skip('ばけのかわ(はがれる前)'); return; }
  // アナライズ: 相手がこのあと動くなら「先に動く」。はりこみ: 相手がこのターンに出てきた
  if (sa.ability === 'analytic') sa.movesFirst = pre.willMove;
  if (sa.ability === 'stakeout' && !pre.activeTurns) sa.abilityOn = true;
  // メトロノーム(持ち物): 続けて出した回数
  if (sa.item === 'metronome' && src.itemState && src.itemState.lastMove === move.id) { sa.metroLast = move.id; sa.metronomeN = (src.itemState.numConsecutive || 0); }
  // メテオビーム・エレクトロビーム: Showdownでは溜めで とくこう+1 になったあと(アプリは「溜めたあと」として渡す)
  if (move.id === 'meteorbeam' || move.id === 'electroshot') sa.chargedMove = move.id;
  const isMe = src.side === b.p1;
  const F = {weather: b.field.effectiveWeather() || null, terrain: b.field.effectiveTerrain() || null, gravity: !!b.field.pseudoWeather.gravity, trickroom: !!b.field.pseudoWeather.trickroom,
    meConds: condsOf(isMe ? src.side : tgt.side), opConds: condsOf(isMe ? tgt.side : src.side)};
  let bp = 0;
  if (APP_BP.has(move.id) && move.basePowerCallback) bp = move.basePowerCallback.call(b, src, tgt, move);
  else if (APP_BP.has(move.id)) bp = move.basePower;
  // 状況で威力が2倍になる技を、Showdownのその場で(やつあたり・じだんだ・ゆきなだれ など)
  if (move.id === 'lashout' && src.statsLoweredThisTurn) bp = move.basePower * 2;
  const crit = !!tgt.getMoveHitData(move).crit;
  const r = K.rolls(sa, sd, move.id, crit, F, isMe, bp || undefined);
  const hitNo = move.hit || 1;
  const list = r ? (r.per ? r.per[hitNo - 1] : r.list || (r.dist ? null : [r.min, r.max])) : null;
  nCmp++; if (crit) nCrit++; if (r && r.per) nMulti++;
  if (list && list.includes(d)) { nOk++; return; }
  // ブレイブチャージのあとの2倍は、アプリでは1ずれることがある(Showdownは最後の補正にまとめて掛ける)
  if (list && sd.glaiveRush && list.some(v => Math.abs(v - d) <= 1)) { nOk++; return; }
  // 範囲だけのとき(連続技の合計など)は、範囲に入っていればよい
  if (list && !r.exact && !r.per && d >= Math.min(...list) && d <= Math.max(...list)) { nOk++; return; }
  const ctx = `T${b.turn} ${sa.species}(${sa.ability},${sa.item || '-'}${sa.status ? ',' + sa.status : ''}${Object.keys(sa.boosts).length ? ',' + JSON.stringify(sa.boosts) : ''}${sa.types ? ',' + sa.types.join('/') : ''}) の ${move.name}${crit ? '(急所)' : ''}${r && r.per ? ` ${hitNo}回目` : ''} → ${sd.species}(${sd.ability},${sd.item || '-'}${sd.status ? ',' + sd.status : ''}${Object.keys(sd.boosts).length ? ',' + JSON.stringify(sd.boosts) : ''}${sd.types ? ',' + sd.types.join('/') : ''},HP${tgt.hp}/${tgt.maxhp})${F.weather ? ' ' + F.weather : ''}${F.terrain ? ' ' + F.terrain : ''} : SD ${d} / アプリ ${list ? Math.min(...list) + '〜' + Math.max(...list) : 'なし'}`;
  bad.push(ctx);
  if (A.debug && ctx.includes(A.debug)) console.log('DEBUG', ctx, JSON.stringify({sa, sd, F, bp, setA: src.set, setD: tgt.set, aStats: src.storedStats, dStats: tgt.storedStats, aB: src.boosts, dB: tgt.boosts, vA: Object.keys(src.volatiles), vD: Object.keys(tgt.volatiles), sideA: Object.keys(src.side.sideConditions), sideD: Object.keys(tgt.side.sideConditions)}));
  add('技 ' + move.name, ctx); add('攻撃側の特性 ' + sa.ability, ctx); add('防御側の特性 ' + sd.ability, ctx);
  add('攻撃側の持ち物 ' + (sa.item || '-'), ctx); add('防御側の持ち物 ' + (sd.item || '-'), ctx);
  if (F.weather) add('天気 ' + F.weather, ctx); if (F.terrain) add('フィールド ' + F.terrain, ctx); if (crit) add('急所', ctx);
}

// ---- ターンの終わりのHPの増減(rules.js の eotHP)。Showdownのターンの終わりの前後のHPと比べる ----
const Rules = require(path.join(path.resolve(A.app || path.join(root, 'app')), 'rules.js'));
const RU = new Rules(D, {abilityOf: (sd, m) => m.ability || null, itemOf: (sd, m) => (m.itemGone ? null : m.item || null), log: () => {}});
let nEot = 0, nEotOk = 0;
const VOLS = ['leechseed', 'saltcure', 'curse', 'aquaring', 'ingrain', 'healblock', 'partiallytrapped'];
const ruMon = p => { const sid = toId(p.species.id); const o = {species: D.species[sid] ? sid : toId(p.baseSpecies.id), hp: p.hp / p.maxhp, status: p.status || null, item: toId(p.item) || null, itemGone: !p.item, ability: toId(p.ability) || null, boosts: {}, vol: VOLS.filter(v => p.volatiles[v]),
  toxN: p.status === 'tox' && p.statusState ? (p.statusState.stage || 0) : 0, typesNow: null};
  const ty = p.getTypes(true).filter(t => t !== '???'); if (D.species[o.species] && ty.join() !== D.species[o.species].types.join()) o.typesNow = ty; return o; };
function eotBefore(b) {
  const out = [];
  for (const side of b.sides) {
    const p = side.active[0]; if (!p || p.fainted || !p.hp) continue;
    const foe = side.foe.active[0];
    // バインド(続くターンがはっきりしない)・やどりぎ(相手の回復と順番がからむ)・ポイズンヒールの前のどく、は比べない
    if (p.volatiles.partiallytrapped) continue;
    const m = ruMon(p), fm = foe && !foe.fainted && foe.hp ? ruMon(foe) : null;
    // 天気は、このターンの終わりで切れるなら(残り1ターン)ダメージの前に終わる。フィールドは回復のあとで終わる
    const wEnd = b.field.weatherState && b.field.weatherState.duration === 1;
    const B = {weather: wEnd ? null : (b.field.effectiveWeather() || null), terrain: b.field.effectiveTerrain() || null, gravity: !!b.field.pseudoWeather.gravity, turn: b.turn};
    // ねがいごと(このターンの終わりに回復する)は rules.js の外
    if (side.slotConditions[0] && side.slotConditions[0].wish) continue;
    const ev = RU.eotHP(side.id === 'p1' ? 'me' : 'op', m, B, p.maxhp, side.id === 'p1' ? 'op' : 'me', fm, foe ? foe.maxhp : 0);
    out.push({p, hp: p.hp, item: p.item, ev, B, m});
  }
  return out;
}
let b0 = null;
function eotAfter(list) {
  for (const x of list) {
    const p = x.p;
    if (p.fainted || p.item !== x.item || p.battle.ended) continue; // 倒れた・きのみなどを使った・対戦が終わった(そのあとのターンの終わりはない)
    let h = x.hp; for (const e of x.ev) { if (e.set != null) h = e.set; else h = Math.max(0, Math.min(p.maxhp, h + e.d)); }
    nEot++;
    if (h === p.hp) nEotOk++;
    else { if (A.debug && A.debug === 'eot') console.log('DEBUG EOT', x.m.species, JSON.stringify({vol: Object.keys(p.volatiles), st: p.status, stS: p.statusState && p.statusState.id, ab: p.ability, foe: p.side.foe.active[0] && [p.side.foe.active[0].species.id, p.side.foe.active[0].hp, p.side.foe.active[0].maxhp, Object.keys(p.side.foe.active[0].volatiles), p.side.foe.active[0].item]}), b0.log.slice(-25).join(' ¦ '));
      const ctx = `ターンの終わり T${x.B.turn} ${x.m.species}(${x.m.ability},${x.m.item || '-'},${x.m.status || '-'},${x.m.vol.join('/') || '-'}) ${x.B.weather || ''} ${x.B.terrain || ''}: HP ${x.hp} → アプリ ${h} / SD ${p.hp} [${x.ev.map(e => e.k + (e.d > 0 ? '+' : '') + e.d).join(' ')}]`; bad.push(ctx); add('ターンの終わり ' + (x.ev.map(e => e.k).join('+') || 'なし'), ctx); }
  }
}
// ランダムな選び方: 技(使えるもの)・メガシンカ(半分)・交代(1割)
function choose(b, side) {
  const req = side.activeRequest;
  if (!req || req.wait) return;
  if (req.teamPreview) { const ix = [1, 2, 3, 4, 5, 6].slice(0, side.pokemon.length).sort(() => rng() - 0.5).slice(0, 3); b.choose(side.id, 'team ' + ix.join('')); return; }
  const bench = side.pokemon.map((p, i) => [p, i + 1]).filter(([p, i]) => i > 1 && !p.fainted && !p.isActive);
  if (req.forceSwitch) { if (bench.length && !b.choose(side.id, 'switch ' + pick(bench)[1])) b.choose(side.id, 'default'); else if (!bench.length) b.choose(side.id, 'pass'); return; }
  const act = req.active && req.active[0];
  if (!act) { b.choose(side.id, 'default'); return; }
  const mv = act.moves.map((m, i) => [m, i + 1]).filter(([m]) => !m.disabled);
  if (bench.length && !act.trapped && rng() < 0.1) { if (b.choose(side.id, 'switch ' + pick(bench)[1])) return; }
  if (mv.length) { const n = pick(mv)[1]; const mega = act.canMegaEvo && rng() < 0.5 ? ' mega' : ''; if (b.choose(side.id, 'move ' + n + mega)) return; if (b.choose(side.id, 'move ' + n)) return; }
  b.choose(side.id, 'default');
}

const t0 = Date.now();
let games = 0, errs = 0, turns = 0;
for (let g = 0; g < GAMES; g++) {
  const t1 = pick(teams), t2 = pick(teams);
  if (!t1 || !t2) continue;
  let b;
  try {
    b = new sim.Battle({formatid: FORMAT, seed: [g + 1, 7, 13, Math.floor(rng() * 1e6)]});
    const og = b.actions.getDamage.bind(b.actions);
    b.actions.getDamage = function (src, tgt, move, sup) { let pre = null; try { pre = prepare(b, src, tgt, move); } catch (e) { pre = null; } const d = og(src, tgt, move, sup); try { check(b, src, tgt, move, d, pre); } catch (e) { errs++; if (errs <= 3) console.warn('check', e.message); } return d; };
    // ターンの終わり(Residual)の前後のHP
    b0 = b; const ofe = b.fieldEvent.bind(b);
    b.fieldEvent = function (id, ...rest) { if (id !== 'Residual') return ofe(id, ...rest); let pre = null; try { pre = eotBefore(b); } catch (e) { pre = null; } const r = ofe(id, ...rest); try { if (pre) eotAfter(pre); } catch (e) { errs++; if (errs <= 3) console.warn('eot', e.message); } return r; };
    b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(t1)});
    b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(t2)});
    let guard = 0;
    while (!b.ended && b.turn < 60 && guard++ < 400) { for (const s of b.sides) choose(b, s); }
    games++; turns += b.turn;
  } catch (e) { errs++; if (errs <= 3) console.warn('game', e.message); }
}
const rate = nCmp ? nOk / nCmp : 1;
console.log(`対戦の中のダメージ: ${nOk}/${nCmp} 一致 (${(rate * 100).toFixed(2)}%)・うち急所 ${nCrit}・連続技 ${nMulti}、比べなかったもの ${nSkip}`);
if (nEot) console.log(`ターンの終わりのHP: ${nEotOk}/${nEot} 一致`);
console.log(`(${games}戦・平均 ${(turns / Math.max(1, games)).toFixed(1)}ターン・${Math.round((Date.now() - t0) / 1000)}秒・エラー ${errs})`);
if (A.why) console.log('比べなかった理由: ' + Object.entries(skipWhy).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k} ${v}`).join(' / '));
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n).slice(0, SHOW);
for (const [k, v] of rows) { console.log(`  ${k}: ${v.n}`); for (const e of v.ex.slice(0, A.ex ? 3 : 1)) console.log('     ' + e); }
if (A.out) fs.writeFileSync(A.out, JSON.stringify({rate, nCmp, nOk, bad, cat}, null, 1));
const eotRate = nEot ? nEotOk / nEot : 1;
process.exit((A['min-match'] && (rate < parseFloat(A['min-match']) || eotRate < parseFloat(A['min-match']))) || errs > games / 10 ? 1 : 0);
