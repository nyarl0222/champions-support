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
// へんしん(かわりもの)した側 → うつした相手(ログの -transform から)
const TF = new WeakMap();
function specOf(b, p) {
  const sid = toId(p.species.id);
  if (!D.species[sid]) return null;
  let set = p.set || {}, ev = set.evs || {};
  // へんしんした姿: 性格・能力ポイント(HP以外)はうつした相手のもの、HPは自分(アプリは tfSet と hpBase で同じことをする)
  let hpBase = null;
  if (p.transformed) { const t = TF.get(p); if (!t) return null; set = {nature: t.set.nature, evs: Object.assign({}, t.set.evs, {hp: (p.set.evs || {}).hp || 0})}; ev = set.evs; hpBase = D.species[toId(p.baseSpecies.id)] ? D.species[toId(p.baseSpecies.id)].bs.hp : null; if (!hpBase) return null; }
  const o = {species: sid, nature: NAT[toId(set.nature)] || 'serious', sp: {hp: ev.hp || 0, atk: ev.atk || 0, def: ev.def || 0, spa: ev.spa || 0, spd: ev.spd || 0, spe: ev.spe || 0},
    item: toId(p.item) || null, ability: toId(p.ability) || null, boosts: {}, status: p.status || '', curHP: p.hp, gender: p.gender || 'N'};
  for (const [k, v] of Object.entries(p.boosts)) if (v) o.boosts[k] = v;
  if (hpBase) o.hpBase = hpBase;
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
  if (src.illusion || tgt.illusion) { skip('イリュージョン'); return; }
  const sa = pre.sa && Object.assign({}, pre.sa, {boosts: Object.assign({}, pre.sa.boosts)}), sd = pre.sd && Object.assign({}, pre.sd, {boosts: Object.assign({}, pre.sd.boosts)});
  if (!sa || !sd) { skip('データにない姿 ' + (!sa ? toId(src.species.id) : toId(tgt.species.id))); return; }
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
  try { addObs(b, src, tgt, move, d, sa, sd, F, isMe, crit, bp, r); } catch (e) { errs++; if (errs <= 3) console.warn('obs', e.message); }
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

// ---- 型の推定(infer.js): p1 を自分・p2 を相手とみなして、アプリが残すのと同じ形の記録(相手のHPは%に丸める)から型を絞り込んだとき、
//      本当の型(性格・能力ポイント・持ち物・特性)が残っているか ----
const INF_MAX = parseInt(A.infer || '0', 10), OBS = new Map(); let nInf = 0, nInfOk = 0, infMs = 0, infNarrow = 0;
const pctOf = (hp, mx) => hp <= 0 ? 0 : Math.max(1, Math.min(hp < mx ? 99 : 100, Math.round(hp / mx * 100)));
function addObs(b, src, tgt, move, d, sa, sd, F, isMe, crit, bp, r) {
  if (!INF_MAX || nInf >= INF_MAX || !r || r.per || src.transformed || tgt.transformed || tgt.volatiles.substitute || r.glaiveRush) return;
  const op = isMe ? tgt : src, me = isMe ? sa : sd, os = isMe ? sd : sa;
  if (!isMe && ['foulplay'].includes(move.id)) return;
  const end = tgt.hp - d, full = tgt.hp === tgt.maxhp;
  if (end <= 0 && ((tgt.item === 'focussash' && full) || (tgt.ability === 'sturdy' && full) || tgt.item === 'focusband' || tgt.volatiles.endure)) return;
  // 持ち物がなくなった(ジュエルはこの技で使った)・入れ替わった
  const it0 = toId(op.set.item), it = toId(isMe ? sd.item : sa.item);
  const o = {kind: isMe ? 'def' : 'off', move: move.id, crit, tol: 1, tolHP: 1, me: JSON.parse(JSON.stringify(me)), opSpecies: os.species, opBoosts: Object.assign({}, os.boosts), opStatus: os.status || '', field: F,
    before: isMe ? pctOf(tgt.hp, tgt.maxhp) : tgt.hp, after: isMe ? pctOf(end, tgt.maxhp) : Math.max(0, end)};
  if (!isMe) o.opHP = pctOf(src.hp, src.maxhp) / 100;
  if (bp) o.bp = bp; if (os.types) o.opTypes = os.types; if (os.alliesFainted) o.opFainted = os.alliesFainted; if (os.proteanUsed) o.opProteanUsed = true; if (os.flashFire) o.opFlashFire = true;
  if (it !== it0) { o.opItem = it || '_none'; if (!it) o.opItemGone = true; }
  if (!D.species[os.species].mega && os.ability !== toId(op.set.ability)) o.opAbility = os.ability;
  // アプリの記録に入らない印があるもの(じゅうでん・かるわざ・アナライズの順番など)は使わない
  if (os.charged || os.metroLast || os.movesFirst !== undefined || os.abilityOn || os.slowStart || os.chargedMove) return;
  if (!OBS.has(op)) OBS.set(op, []); if (OBS.get(op).length < 6) OBS.get(op).push(o);
}
function inferCheck() {
  for (const [p, obs] of OBS) {
    if (nInf >= INF_MAX) break;
    const sid = toId(p.set.species), tr = {nature: NAT[toId(p.set.nature)] || 'serious', sp: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, p.set.evs), item: toId(p.set.item) || '_none', ab: toId(p.set.ability)};
    if (!D.species[sid] || D.species[sid].mega) continue;
    const t1 = Date.now(), opp = {species: sid, item: null, ability: null}, res = K.infer(opp, obs.map(o => Object.assign({}, o))); infMs += Date.now() - t1;
    const eff = (n, st) => { const x = D.natures[n] || {}; return x.plus === st && x.minus !== st ? '+' : x.minus === st && x.plus !== st ? '-' : '0'; };
    const itOk = c => c.item === tr.item || ((D.items[tr.item] || {}).mega && obs.some(o => D.species[o.opSpecies].mega)) || obs.every(o => K.itemKey(tr.item, o) === K.itemKey(c.item, o));
    const good = c => itOk(c) && (c.ab === tr.ab || obs.every(o => D.species[o.opSpecies].mega)) && Object.entries(c.sp).every(([st, v]) => v.includes(tr.sp[st] || 0) && eff(c.nat.id, st) === eff(tr.nature, st)) && (!c.hp || c.hp.includes(tr.sp.hp || 0));
    nInf++; infNarrow += res.combos.length;
    if (res.combos.some(good)) { nInfOk++; continue; }
    // 候補に入れていない持ち物(めったに持たせない持ち物)で計算が変わるときは、別に数える
    const rare = !res.items.includes(tr.item) && obs.some(o => K.itemKey(tr.item, o) !== '_none') && !obs.some(o => D.species[o.opSpecies].mega);
    const c = `型の推定 ${sid}(${tr.ab},${tr.item},${tr.nature},${JSON.stringify(tr.sp)}): 本当の型が残らない(候補 ${res.combos.length})${rare ? ' 候補にない持ち物' : ''} 記録 ${obs.map(o => o.kind === 'spe' ? `spe ${o.first}が先 ${JSON.stringify(o.opBoosts)}${o.opStatus}${o.opItem || ''}${o.opSpecies !== sid ? ' ' + o.opSpecies : ''} 対 ${o.me.species}${JSON.stringify(o.me.boosts)}` : `${o.kind} ${o.move} ${o.before}→${o.after}${o.opSpecies !== sid ? ' ' + o.opSpecies : ''}`).join(' / ')}`;
    bad.push(c); add('型の推定 ' + (rare ? '候補にない持ち物 ' + tr.item : tr.ab + '/' + tr.item), c); if (A.debug === 'inf') console.log('DEBUG INF', c, JSON.stringify(obs));
  }
  OBS.clear();
}
// ---- ターンの終わりのHPの増減(rules.js の eotHP)。Showdownのターンの終わりの前後のHPと比べる ----
const Rules = require(path.join(path.resolve(A.app || path.join(root, 'app')), 'rules.js'));

// 実数値(能力変化の前)。アプリでは、自分は正確な型、相手は型の見込みから出す
const statsOf = p => { const o = {}; for (const k of ['atk', 'def', 'spa', 'spd', 'spe']) o[k] = p.storedStats[k]; return o; };
const RU = new Rules(D, {abilityOf: (sd, m) => m.abilityNow || m.ability || null, statsOf: (sd, m) => m.stats || null, itemOf: (sd, m) => (m.itemGone ? null : m.item || null), log: () => {}});
let nEot = 0, nEotOk = 0;
const VOLS = ['substitute', 'leechseed', 'saltcure', 'curse', 'aquaring', 'ingrain', 'healblock', 'partiallytrapped'];
const ruMon = p => { const sid = toId(p.species.id); const o = {species: D.species[sid] ? sid : toId(p.baseSpecies.id), hp: p.hp / p.maxhp, status: p.status || null, item: toId(p.item) || null, itemGone: !p.item, ability: toId(p.ability) || null, boosts: {}, vol: VOLS.filter(v => p.volatiles[v]),
  toxN: p.status === 'tox' && p.statusState ? (p.statusState.stage || 0) : 0, typesNow: null,
  lock: p.isSemiInvulnerable() ? {move: ['fly', 'bounce', 'dig', 'dive', 'phantomforce', 'shadowforce'].find(k => p.volatiles[k]) || 'fly', charge: true} : null};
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
// ---- 技のあとの、使った側のHPの増減(rules.js の selfHP: 反動・吸収・いのちのたま・ゴツゴツメット・さめはだ・かいがらのすず)----
let nSelf = 0, nSelfOk = 0, curTotal = null;
const CALLS = new Set(['sleeptalk', 'metronome', 'mefirst', 'assist', 'copycat', 'mirrormove', 'naturepower']);
function selfPre(b, p, m) {
  const mv = b.dex.moves.get(typeof m === 'string' ? m : m.id);
  if (!mv || !mv.exists || mv.category === 'Status' || CALLS.has(mv.id) || !D.moves[mv.id]) return null;
  const foe = p.side.foe.active[0];
  if (!foe || foe.fainted || foe.volatiles.substitute || p.volatiles.substitute) return null;
  return {p, foe, mid: mv.id, hp: p.hp, item: p.item, fhp: foe.hp, fitem: foe.item, m: ruMon(p), fm: ruMon(foe), B: {weather: b.field.effectiveWeather() || null, terrain: b.field.effectiveTerrain() || null, turn: b.turn}};
}
function selfPost(b, x, tot) {
  if (!x || !tot || b.ended) return;
  const p = x.p;
  // 持ち物を使った(きのみ・ジュエルなど)・相手が守った(とげのある守り)・相手の特性がうつった などは比べない
  if (p.item !== x.item || x.foe.item !== x.fitem || toId(p.ability) !== x.m.ability) return;
  if (b.log.slice(-40).some(l => l.startsWith('|-activate|') && /Protect|Spiky Shield|King's Shield|Baneful Bunker|Burning Bulwark|Silk Trap|Obstruct/.test(l))) return;
  const side = p.side.id === 'p1' ? 'me' : 'op', foeSide = side === 'me' ? 'op' : 'me';
  const hit = tot.total > 0 || tot.hit;
  // みちづれで倒れた
  if (!p.hp && b.log.slice(-30).some(l => l.includes('Destiny Bond'))) return;
  const ev = RU.selfHP(side, x.m, x.mid, {mx: p.maxhp, hit, sub: RU.hitsSub(side, x.m, x.fm, x.mid), dealt: tot.total, foe: x.fm, foeSide, B: x.B, hits: tot.hits, ko: !x.foe.hp});
  if (ev.some(e => e.unknown)) return;
  let h = x.hp; for (const e of ev) { if (e.set != null) h = e.set; else h = Math.max(0, Math.min(p.maxhp, h + Math.round(e.d))); }
  nSelf++;
  if (h === p.hp) nSelfOk++;
  else { const ctx = `技のあと T${x.B.turn} ${x.m.species}(${x.m.ability},${x.m.item || '-'}) の ${D.moves[x.mid].en} → ${x.fm.species}(${x.fm.ability},${x.fm.item || '-'}) 与えた${tot.total}: HP ${x.hp} → アプリ ${h} / SD ${p.hp} [${ev.map(e => e.k + (e.d > 0 ? '+' : '') + (e.d != null ? Math.round(e.d) : '=' + e.set)).join(' ')}]`; bad.push(ctx); add('技のあと ' + (ev.map(e => e.k).join('+') || 'なし'), ctx); }
}
// ---- 技のあとの能力変化(rules.js の onHit・afterMove・onKO): 必ず起きる能力変化(りゅうせいぐん・ほのおのムチ・じきゅうりょく・
//      じゃくてんほけん・まけんき・じしんかじょう など)が、Showdownの対戦の能力変化と同じになるか。確率で起きる追加効果のある技は比べない ----
let nBo = 0, nBoOk = 0;
const BK = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
const boOf = p => { const o = {}; for (const k of BK) if (p.boosts[k]) o[k] = p.boosts[k]; return o; };
function boPre(b, p, m) {
  const mv = b.dex.moves.get(typeof m === 'string' ? m : m.id);
  if (!mv || !mv.exists || CALLS.has(mv.id) || !D.moves[mv.id]) return null;
  const fx = D.moves[mv.id].fx || {};
  if ((fx.sec || []).some(x => x.c < 100)) return null; // 確率で起きる追加効果
  const foe = p.side.foe.active[0];
  if (!foe || foe.fainted) return null;
  return {p, foe, mid: mv.id, m: Object.assign(ruMon(p), {boosts: boOf(p), hp: p.hp / p.maxhp}), fm: Object.assign(ruMon(foe), {boosts: boOf(foe), hp: foe.hp / foe.maxhp}), fhp: foe.hp, fmx: foe.maxhp,
    pItem: p.item, fItem: foe.item, logLen: b.log.length, turn: b.turn, W: {weather: b.field.weather || null, terrain: b.field.terrain || null}};
}
function boPost(b, x, tot) {
  if (!x || b.ended) return;
  const p = x.p, foe = x.foe, L = b.log.slice(x.logLen);
  // アプリが知らない・別に扱うもの: 守る・持ち物(しろいハーブなど)の発動・こだわりの解け・特性のうつり・交代・場に出たとき・ミラーアーマー など
  if (L.some(l => /Psychic Terrain|Dazzling|Queenly Majesty|Armor Tail|Magic Bounce|\|-activate\|.*(Protect|Spiky Shield|King's Shield|Baneful Bunker|Burning Bulwark|Silk Trap|Obstruct)|\|-enditem\||\|switch\||\|drag\||\|replace\||Mirror Armor|\|-mega\||\|-fail\||\|-miss\||\|-immune\||\|-transform\||\|-clearallboost|\|-clearnegativeboost|\|-swapboost|\|-copyboost|\|-invertboost|\|-sethp|\|cant\|/.test(l))) return;
  if (p.item !== x.pItem || foe.item !== x.fItem) return;
  const side = p.side.id === 'p1' ? 'me' : 'op', foeSide = side === 'me' ? 'op' : 'me';
  const B = Object.assign({turn: x.turn, me: {conds: {}}, op: {conds: {}}}, x.W);
  const user = JSON.parse(JSON.stringify(x.m)), tgt = JSON.parse(JSON.stringify(x.fm));
  const hit = !!(tot && (tot.total > 0 || tot.hit)), dmg = D.moves[x.mid].cat !== 'Status';
  const ko = dmg && hit && foe.hp <= 0;
  const ctx = {user, foe: tgt, who: 'あなた', foeWho: '相手', condName: k => k};
  if (dmg && hit && !RU.hitsSub(side, user, tgt, x.mid)) RU.onHit(foeSide, tgt, {mid: x.mid, before: x.fhp / x.fmx, after: foe.hp / x.fmx, mx: x.fmx, attackerSide: side, attacker: user, noBerry: true, hits: tot ? tot.hits : 1}, B, '相手', 'あなた');
  RU.afterMove(side, x.mid, {hit: dmg ? hit : true, ko, hits: tot ? tot.hits : 1}, B, ctx);
  if (ko) RU.onKO(side, user, B, 'あなた');
  const same = (a, c) => BK.every(k => (a[k] || 0) === (c[k] || 0));
  nBo++;
  // 倒れた側は能力変化が消えるので比べない
  const pu = p.fainted ? user.boosts : boOf(p), pf = foe.fainted ? tgt.boosts : boOf(foe);
  if (same(user.boosts, pu) && same(tgt.boosts, pf)) nBoOk++;
  else { if (A.debug === 'bo') console.log('DEBUG BO', x.m.species, x.mid, 'pre', JSON.stringify(x.m.boosts), JSON.stringify(x.fm.boosts), 'ko', ko, 'hit', hit, 'pf', p.fainted, '\n   ', L.filter(l => l && !l.startsWith('|t:') && !l.startsWith('|split')).slice(0, 16).join(' ¦ '));
    const ctx2 = `能力変化 T${x.turn} ${x.m.species}(${x.m.ability},${x.m.item || '-'}) の ${D.moves[x.mid].en} → ${x.fm.species}(${x.fm.ability},${x.fm.item || '-'}): 使った側 アプリ ${JSON.stringify(user.boosts)} / SD ${JSON.stringify(pu)} ・ 受けた側 アプリ ${JSON.stringify(tgt.boosts)} / SD ${JSON.stringify(pf)}`; bad.push(ctx2); add('能力変化 ' + D.moves[x.mid].en, ctx2); add('能力変化の特性 ' + (x.m.ability || '-') + '/' + (x.fm.ability || '-'), ctx2); }
}
// ---- 行動順: おたがいに技を出したターンに、どちらが先に動いたかを、アプリの素早さ・優先度の見立てと比べる ----
let nOrd = 0, nOrdOk = 0, ORD = null; // ORD: そのターンの最初の技を出すときの場面
const {CF} = app;
function ordPre(b) {
  const a = b.p1.active[0], d = b.p2.active[0];
  if (!a || !d || a.fainted || d.fainted) return null;
  return {a, d, turn: b.turn, logLen: b.log.length, sa: specOf(b, a), sd: specOf(b, d), F: {weather: b.field.effectiveWeather() || null, terrain: b.field.effectiveTerrain() || null, trickroom: !!b.field.pseudoWeather.trickroom, gravity: !!b.field.pseudoWeather.gravity},
    ca: condsOf(b.p1), cd: condsOf(b.p2), ma: ruMon(a), md: ruMon(d), skip: !!a.volatiles.encore || !!d.volatiles.encore, qa: a.item === 'quickclaw' || a.ability === 'quickdraw' || a.item === 'custapberry', qd: d.item === 'quickclaw' || d.ability === 'quickdraw' || d.item === 'custapberry'};
}
function ordPost(b, x) {
  if (!x || !x.sa || !x.sd || x.qa || x.qd || x.skip) return;
  const L = b.log.slice(x.logLen);
  // 交代・せんせいのツメ などがあったターンは比べない(メガシンカは、最初の技を出すときの姿でくらべる)
  if (L.some(l => l.startsWith('|switch|') || l.startsWith('|drag|') || l.includes('Quick Claw') || l.includes('Quick Draw'))) return;
  const mv = L.filter(l => l.startsWith('|move|p1a') || l.startsWith('|move|p2a') || l.startsWith('|cant|p1a') || l.startsWith('|cant|p2a'));
  const m1 = mv.find(l => l.startsWith('|move|p1a') && !l.includes('[from]')), m2 = mv.find(l => l.startsWith('|move|p2a') && !l.includes('[from]'));
  // アンコールを使ったターンは、あとから動く側の技が入れ替わる
  if (L.some(l => l.startsWith('|-start|') && l.includes('Encore'))) return;
  if (!m1 || !m2 || mv.some(l => l.startsWith('|cant|'))) return;
  const id1 = toId(m1.split('|')[3]), id2 = toId(m2.split('|')[3]);
  if (!D.moves[id1] || !D.moves[id2]) return;
  const first = mv.indexOf(m1) < mv.indexOf(m2) ? 1 : 0;
  const B = Object.assign({}, x.F, {turn: x.turn});
  const pa = RU.priority('me', x.ma, id1, B), pd = RU.priority('op', x.md, id2, B);
  const o = CF.order({spec: x.sa}, {spec: x.sd}, x.F, x.ca, x.cd, pa, pd);
  // 型の推定の素早さの記録(優先度が同じとき。p2 を相手とみなす)
  const d0 = b.p2.active[0];
  if (INF_MAX && pa === pd && d0 && !x.sd.hpBase && !x.sa.hpBase && !d0.transformed && !b.p1.active[0].transformed && !x.sd.unburden && !x.sd.slowStart && x.d === d0) {
    const os = x.sd, so = {kind: 'spe', first: first ? 'me' : 'op', me: JSON.parse(JSON.stringify(x.sa)), opSpecies: os.species, opBoosts: Object.assign({}, os.boosts), opStatus: os.status || '', field: Object.assign({meConds: x.ca, opConds: x.cd}, x.F)};
    const it0 = toId(d0.set.item); if (toId(os.item) !== it0) so.opItem = os.item || '_none'; if (!D.species[os.species].mega && os.ability !== toId(d0.set.ability)) so.opAbility = os.ability;
    if (!OBS.has(d0)) OBS.set(d0, []); if (OBS.get(d0).length < 6) OBS.get(d0).push(so);
  }
  if (o === 0.5) return; // 同じ速さ(どちらが先かは運)
  nOrd++;
  if (o === first) nOrdOk++;
  else { const ctx = `行動順 T${x.turn} ${x.sa.species}(${x.sa.ability},${x.sa.item || '-'},${x.sa.status || '-'},${JSON.stringify(x.sa.boosts)}) ${D.moves[id1].en}(優先${pa}) vs ${x.sd.species}(${x.sd.ability},${x.sd.item || '-'},${x.sd.status || '-'},${JSON.stringify(x.sd.boosts)}) ${D.moves[id2].en}(優先${pd})${x.F.trickroom ? ' トリックルーム' : ''}${x.ca.tailwind ? ' おいかぜ(自分)' : ''}${x.cd.tailwind ? ' おいかぜ(相手)' : ''}: アプリ ${o ? '自分' : '相手'}が先 / SD ${first ? '自分' : '相手'}が先 (素早さ ${K.speed(x.sa, x.F, x.ca)} 対 ${K.speed(x.sd, x.F, x.cd)})`; bad.push(ctx); add('行動順 ' + (x.sa.ability || '') + '/' + (x.sd.ability || ''), ctx); if (A.debug === 'ord') console.log('DEBUG ORD', ctx, '\n   ', L.filter(l => l && !l.startsWith('|t:') && !l.startsWith('|split')).slice(0, 14).join(' ¦ ')); }
}

// ---- 技のあとの状態と場: 状態異常・状態変化・タイプ・特性・持ち物(はたきおとす等)・天気・フィールド・トリックルーム・じゅうりょく・
//      壁/設置技/おいかぜ が、Showdownの対戦と同じになるか(rules.js の afterMove)。確率で起きる効果のある技は比べない ----
let nSt = 0, nStOk = 0;
// みがわりが壊れたか・残ったかは、アプリでは結果の画面で選ぶ(ここでは比べない)
const FV = ['confusion', 'leechseed', 'taunt', 'encore', 'yawn', 'partiallytrapped', 'trapped', 'octolock', 'saltcure', 'curse', 'aquaring', 'ingrain', 'flashfire', 'charge', 'glaiverush',
  'focusenergy', 'healblock', 'torment', 'disable', 'throatchop', 'noretreat', 'attract', 'perishsong', 'magnetrise', 'destinybond', 'syrupbomb'];
const CONDS = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'reflect', 'lightscreen', 'auroraveil', 'tailwind', 'safeguard'];
const condsAll = side => { const c = {}; for (const k of CONDS) if (side.sideConditions[k]) c[k] = side.sideConditions[k].layers || 1; return c; };
const fullMon = p => Object.assign(ruMon(p), {stats: statsOf(p), boosts: boOf(p), vol: ['substitute'].concat(FV).filter(v => p.volatiles[v]), last_move: p.lastMove ? p.lastMove.id : null, movedTurn: null, turns_in: p.activeTurns, used: p.moveSlots.filter(x => x.used).map(x => x.id), moves: p.moveSlots.map(x => x.id),
  disableMove: p.volatiles.disable ? p.volatiles.disable.move : null, encoreMove: p.volatiles.encore ? p.volatiles.encore.move : null, proteanUsed: !!(p.abilityState && (p.abilityState.protean || p.abilityState.libero)), ateBerry: !!p.ateBerry, stockpile: p.volatiles.stockpile ? p.volatiles.stockpile.layers : 0});
const fieldB = (b, o) => Object.assign({turn: b.turn, weather: b.field.weather || null, terrain: b.field.terrain || null, trickroom: !!b.field.pseudoWeather.trickroom, gravity: !!b.field.pseudoWeather.gravity, me: {conds: condsAll(b.p1)}, op: {conds: condsAll(b.p2)}}, o || {});
function stPre(b, p, m) {
  const mv = b.dex.moves.get(typeof m === 'string' ? m : m.id);
  if (!mv || !mv.exists || CALLS.has(mv.id) || !D.moves[mv.id]) return null;
  const foe = p.side.foe.active[0];
  if (RU.secOf(mv.id).some(x => x.c < 100) && p.ability !== 'sheerforce') return null;
  if (!foe || foe.fainted || p.illusion || foe.illusion || p.transformed || foe.transformed) return null;
  const fm = fullMon(foe); if (!b.queue.willMove(foe)) fm.movedTurn = b.turn;
  return {p, foe, mid: mv.id, m: fullMon(p), fm, B: fieldB(b), logLen: b.log.length, hp: p.hp, fhp: foe.hp, turn: b.turn};
}
// 運で起きる(特性・持ち物)もの。起きたときは比べない
const RAND_LOG = /ability: (Flame Body|Static|Poison Point|Effect Spore|Cute Charm|Cursed Body|Poison Touch|Stench|Healer|Quick Draw|Magician|Pickpocket|Color Change|Synchronize|Toxic Chain)|Quick Claw|King's Rock|Focus Band/;
function stPost(b, x, tot) {
  if (!x || b.ended) return;
  const p = x.p, foe = x.foe, L = b.log.slice(x.logLen);
  if (L.some(l => RAND_LOG.test(l) || /\|-activate\|.*(Protect|Spiky Shield|King's Shield|Baneful Bunker|Burning Bulwark|Silk Trap|Obstruct|Quick Guard|Wide Guard|Endure)|\|switch\||\|drag\||\|replace\||\|-mega\||\|-miss\||\|-transform\||\|-prepare\||\|cant\||\|-notarget/.test(l))) return;
  if (p.transformed || foe.transformed || (x.mid === 'encore' && L.some(l => l.startsWith('|-fail|')) && foe.moveSlots.some(z => z.pp <= 0))) return;
  const side = p.side.id === 'p1' ? 'me' : 'op', foeSide = side === 'me' ? 'op' : 'me';
  const B = x.B, user = JSON.parse(JSON.stringify(x.m)), tgt = JSON.parse(JSON.stringify(x.fm)), dmg = D.moves[x.mid].cat !== 'Status';
  const hit = !!(tot && (tot.total > 0 || tot.hit)), ko = dmg && hit && foe.hp <= 0;
  if (!RU.check(x.mid, side, Object.assign({}, x.m, {turns_in: p.activeMoveActions || 1}), x.fm, x.B0).ok) return; // 失敗するはずの技は ngCheck で
  if (dmg && !hit) return; // 当たらなかった攻撃技は、特性の判定(比べているのは能力変化の項目)だけ
  const R2 = new Rules(D, {abilityOf: (sd, m) => m.abilityNow || m.ability || null, itemOf: (sd, m) => (m.itemGone ? null : m.item || null), log: () => {}, statsOf: (sd, m) => m.stats || null,
    swapItems: () => { const a = user.itemGone ? null : user.item, c = tgt.itemGone ? null : tgt.item; user.item = c; user.itemGone = !c; tgt.item = a; tgt.itemGone = !a; }});
  const ctx = {user, foe: tgt, who: 'あなた', foeWho: '相手', condName: k => k};
  // アプリではHPは入力から決まる(自分で倒れる技など)
  R2.preMove(side, user, x.mid, B, 'あなた');
  tgt.hp = Math.max(0, foe.hp) / foe.maxhp;
  if (dmg && hit && !R2.hitsSub(side, user, tgt, x.mid)) R2.onHit(foeSide, tgt, {mid: x.mid, before: x.fhp / foe.maxhp, after: foe.hp / foe.maxhp, mx: foe.maxhp, attackerSide: side, attacker: user, noBerry: true, hits: tot ? tot.hits : 1}, B, '相手', 'あなた');
  R2.afterMove(side, x.mid, {hit: dmg ? hit : true, ko, hits: tot ? tot.hits : 1, continueLock: true}, B, ctx);
  if (x.mid === 'sparklingaria') { if (foe.status === 'brn') tgt.status = 'brn'; } // やけどが治るのは、この確かめのあと(onAfterMove)
  const diff = [], cmp = (n, a, c) => { if (a !== c) diff.push(`${n}: アプリ ${a} / SD ${c}`); };
  const one = (n, am, q) => {
    if (q.fainted || !q.hp) return;
    cmp(n + 'の状態異常', am.status || '', q.status || '');
    cmp(n + 'の状態変化', FV.filter(v => (am.vol || []).includes(v)).join(), FV.filter(v => q.volatiles[v]).join());
    const ty = q.getTypes(true).filter(t => t !== '???').join(), aty = R2.types(am).filter(t => t !== '???').slice(0, 3).join();
    if (!q.volatiles.roost) cmp(n + 'のタイプ', aty, ty);
    cmp(n + 'の特性', (am.abilityNow === '_none' ? '' : am.abilityNow || am.ability) || '', q.volatiles.gastroacid ? '' : toId(q.ability));
    // オボン・オレンのみは、HPの流れ(runHP)で決める
    if (!['sitrusberry', 'oranberry'].includes(toId(x.m === user ? x.m.item : am.item))) cmp(n + 'の持ち物', (am.itemGone ? '' : am.item) || '', toId(q.item));
  };
  one('使った側', user, p); one('受けた側', tgt, foe);
  const W = {sunnyday: 'sunnyday', raindance: 'raindance', sandstorm: 'sandstorm', snowscape: 'snowscape', snow: 'snowscape', hail: 'snowscape'};
  cmp('天気', W[B.weather] || '', W[b.field.weather] || ''); cmp('フィールド', B.terrain || '', b.field.terrain || '');
  cmp('トリックルーム', !!B.trickroom, !!b.field.pseudoWeather.trickroom); cmp('じゅうりょく', !!B.gravity, !!b.field.pseudoWeather.gravity);
  for (const [k, sd] of [['me', b.p1], ['op', b.p2]]) { const a = B[k].conds, c = condsAll(sd); for (const z of CONDS) cmp((k === side ? '使った側' : '受けた側') + 'の場 ' + z, a[z] || 0, c[z] || 0); }
  nSt++;
  if (!diff.length) { nStOk++; return; }
  if (A.debug === 'st') console.log('DEBUG ST', x.m.species, x.mid, '→', x.fm.species, diff.join(' ・ '), '\n   ', L.filter(l => l && !l.startsWith('|t:') && !l.startsWith('|split')).slice(0, 16).join(' ¦ '));
  const ctx2 = `技のあとの状態 T${x.turn} ${x.m.species}(${x.m.ability},${x.m.item || '-'}) の ${D.moves[x.mid].en} → ${x.fm.species}(${x.fm.ability},${x.fm.item || '-'}): ${diff.join(' ・ ')}`;
  bad.push(ctx2); for (const d of diff) add('状態 ' + d.split(':')[0] + ' ' + D.moves[x.mid].en, ctx2);
}
// ---- 場に出たとき: 設置技のダメージ・どくびし・ねばねばネット・特性(いかく・天気・フィールドなど)のあとの、HP・能力変化・状態異常・場 ----
let nIn = 0, nInOk = 0;
function inPre(b, p) {
  if (b.queue.peek() && b.queue.peek().choice === 'runSwitch') return null; // 同時に2匹出た(順番は素早さで決まる)
  const foe = p.side.foe.active[0];
  if (p.illusion || (foe && (foe.illusion || foe.transformed))) return null;
  if (!foe || foe.fainted || !foe.hp) return null;
  return {p, foe, hp: p.hp, m: fullMon(p), fm: fullMon(foe), B: fieldB(b, {durV: 2}), logLen: b.log.length, turn: b.turn};
}
function inPost(b, x) {
  if (!x || b.ended || !RU.entry) return;
  const p = x.p, foe = x.foe, L = b.log.slice(x.logLen); if (p.transformed || L.some(l => /\|-transform\|/.test(l))) return;
  const side = p.side.id === 'p1' ? 'me' : 'op', foeSide = side === 'me' ? 'op' : 'me', B = x.B, m = x.m, fm = x.fm;
  let h = x.hp;
  const r = RU.entry(side, m, fm, B, {mx: p.maxhp, hp: h, who: 'あなた', foeWho: '相手'});
  for (const e of r.ev) h = Math.max(0, Math.min(p.maxhp, h + e.d));
  const diff = [], cmp = (n, a, c) => { if (a !== c) diff.push(`${n}: アプリ ${a} / SD ${c}`); };
  cmp('HP', h, p.hp);
  if (p.hp) { cmp('状態異常', m.status || '', p.status || ''); cmp('能力変化', JSON.stringify(boOfM(m)), JSON.stringify(boOf(p))); cmp('持ち物', (m.itemGone ? '' : m.item) || '', toId(p.item)); cmp('特性', m.abilityNow || m.ability || '', toId(p.ability)); }
  if (foe.hp) { cmp('相手の能力変化', JSON.stringify(boOfM(fm)), JSON.stringify(boOf(foe))); cmp('相手の持ち物', (fm.itemGone ? '' : fm.item) || '', toId(foe.item)); }
  const W = {snow: 'snowscape', hail: 'snowscape'};
  cmp('天気', W[B.weather] || B.weather || '', W[b.field.weather] || b.field.weather || ''); cmp('フィールド', B.terrain || '', b.field.terrain || '');
  for (const [k, sd] of [['me', b.p1], ['op', b.p2]]) { const a = B[k].conds, c = condsAll(sd); for (const z of CONDS) cmp((k === side ? '自分' : '相手') + 'の場 ' + z, a[z] || 0, c[z] || 0); }
  nIn++;
  if (!diff.length) { nInOk++; return; }
  if (A.debug === 'in') console.log('DEBUG IN', m.species, diff.join(' ・ '), '\n   ', L.filter(l => l && !l.startsWith('|t:') && !l.startsWith('|split')).slice(0, 16).join(' ¦ '));
  const c2 = `場に出たとき T${x.turn} ${m.species}(${x.m.ability},${toId(p.item) || '-'}) 相手 ${fm.species}(${fm.ability}): ${diff.join(' ・ ')}`;
  bad.push(c2); for (const d of diff) add('出たとき ' + d.split(':')[0] + ' ' + (m.ability || ''), c2);
}
const boOfM = m => { const o = {}; for (const k of BK) if ((m.boosts || {})[k]) o[k] = m.boosts[k]; return o; };
// ---- 出せる技: Showdownが「選べない」とした技(ちょうはつ・かなしばり・アンコール・こだわり・とつげきチョッキ など)と、アプリの判定が同じか ----
let nUse = 0, nUseOk = 0;
function useCheck(b, side) {
  const req = side.activeRequest; if (!req || req.wait || req.forceSwitch || req.teamPreview || !req.active || !RU.lockedMove) return;
  const p = side.active[0], foe = side.foe.active[0]; if (!p || p.fainted || !foe || p.transformed || p.illusion) return;
  const sd = p.side.id === 'p1' ? 'me' : 'op', m = fullMon(p), fm = fullMon(foe), B = fieldB(b);
  m.turns_in = (p.activeMoveActions || 0) + 1;
  if (p.volatiles.twoturnmove) m.lock = {move: p.volatiles.twoturnmove.move, charge: true};
  else if (p.volatiles.lockedmove) m.lock = {move: p.volatiles.lockedmove.move, n: 1};
  if (p.volatiles.mustrecharge) m.recharge = true;
  if (m.last_move === 'struggle') return; // わるあがき(PPがなくなった)のあとは比べない
  if (m.lock || m.recharge) { // しばられているとき: Showdownはその技(か「反動」)だけを出す
    const ids = req.active[0].moves.map(x => x.id); nUse++;
    const good = m.recharge ? ids.join() === 'recharge' : ids.join() === m.lock.move;
    if (good) nUseOk++; else { const c = `出せる技 ${m.species}: しばり ${JSON.stringify(m.lock || 'recharge')} / SD ${ids.join()}`; bad.push(c); add('出せる技 しばり', c); }
    return;
  }
  const lk = RU.lockedMove(sd, m), off = req.active[0].moves.filter(x => x.disabled).map(x => x.id);
  if (req.active[0].moves.length === 1 && req.active[0].moves[0].id === 'struggle') return;
  for (const x of req.active[0].moves) {
    if (!D.moves[x.id] || x.pp === 0) continue;
    const r = RU.check(x.id, sd, m, fm, B), okApp = r.ok && !(lk && lk.move !== x.id);
    nUse++;
    // SDで選べるのにアプリが「出せない」とするものは、出しても失敗する技(すなあらし以外のオーロラベールなど)なので、ここでは「選べない技をアプリが出せるとした」だけを数える
    if (!x.disabled || !okApp) { nUseOk++; continue; }
    const c = `出せる技 T${b.turn} ${m.species}(${m.ability},${m.item || '-'}) ${D.moves[x.id].en}: アプリは出せる / SD 選べない [${m.vol.join()} 前の技 ${m.last_move}${lk ? ' 固定 ' + lk.move : ''}] 選べない技 ${off.join()}`;
    bad.push(c); add('出せる技 ' + (m.vol.filter(v => ['taunt', 'encore', 'disable', 'torment', 'healblock', 'throatchop'].includes(v)).join('+') || m.item || '-') + ' ' + D.moves[x.id].en, c);
  }
  // アプリが「固定」としたのに、SDではほかの技も選べる
  if (lk) { nUse++; const other = req.active[0].moves.filter(x => !x.disabled && x.id !== lk.move); if (!other.length) nUseOk++; else { const c = `出せる技 T${b.turn} ${m.species}(${m.item || '-'}): アプリは ${lk.move} に固定 / SD ${other.map(x => x.id).join()} も選べる`; bad.push(c); add('出せる技 固定のまちがい', c); } }
}
// 「アプリは出せない(失敗する)」とした技が、Showdownで成功していないか
let nNg = 0, nNgOk = 0;
function ngCheck(b, x, tot) {
  if (!x || b.ended) return;
  const side = x.p.side.id === 'p1' ? 'me' : 'op', r = RU.check(x.mid, side, Object.assign({}, x.m, {turns_in: (x.p.activeMoveActions || 1)}), x.fm, x.B0);
  if (r.ok) return;
  const L = b.log.slice(x.logLen), failed = L.some(l => /\|-fail\||\|-immune\||\|-miss\||\|cant\||\|-notarget|\|-block\||\[still\]|Psychic Terrain|\|-activate\||\|-ability\|/.test(l)) || !L.some(l => l.startsWith('|-')) ;
  nNg++;
  if (failed && !(tot && tot.total > 0)) { nNgOk++; return; }
  const c = `失敗するはずの技 T${x.turn} ${x.m.species}(${x.m.ability},${x.m.item || '-'}) の ${D.moves[x.mid].en} → ${x.fm.species}(${x.fm.ability}): アプリ「${r.why}」/ SD ${L.filter(l => l.startsWith('|-')).slice(0, 4).join(' ¦ ')}`;
  bad.push(c); add('失敗するはず ' + r.why, c);
}
// ---- 状態変化の続くターン: かかったときから、アプリの数え方(endTurn)で解けるターンと、Showdownで解けるターンが同じか ----
let nDur = 0, nDurOk = 0; const DURV = ['taunt', 'encore', 'disable', 'throatchop', 'healblock', 'yawn']; let DUR = new Map();
function durStart(b, p, v, src, effect) {
  const moved = !b.queue.willMove(p) && p.activeTurns > 0;
  const m = fullMon(p); m.vol = []; m.movedTurn = null; if (moved) m.movedTurn = b.turn;
  const sd = p.side.id === 'p1' ? 'me' : 'op';
  // のろわれボディの かなしばりは、技を出している途中にかかるので4ターン
  RU.startVol(sd, m, v, {turn: b.turn}, effect && effect.id === 'cursedbody');
  if (!DUR.has(p)) DUR.set(p, {}); DUR.get(p)[v] = {m, lm: p.lastMove && p.lastMove.id, turn: b.turn, by: effect && (effect.name || effect.id)};
}
function durEnd(b) {
  if (b.ended) return; // 対戦が終わったターンは、ターンの終わりの処理が途中で止まる
  for (const [p, o] of DUR) {
    if (p.fainted || !p.isActive) { DUR.delete(p); continue; }
    for (const v of Object.keys(o)) {
      const x = o[v], m = x.m, B = {turn: b.turn, terrain: null, weather: null, me: {conds: {}}, op: {conds: {}}};
      m.ability = null; m.item = null; m.boosts = {}; const st = m.status; RU.endTurn(p.side.id === 'p1' ? 'me' : 'op', m, B, ''); m.status = st;
      const a = m.vol.includes(v), c = !!p.volatiles[v];
      if (v === 'encore' && !c && p.moveSlots.some(z => z.id === x.lm && z.pp <= 0)) { delete o[v]; continue; } // PPがなくなって解けた
      if (a === c && c) continue;
      if (x.cut && !a) { delete o[v]; continue; }
      if (x.cut) { delete o[v]; continue; } // 途中で治った(メンタルハーブ・ねむった など)
      nDur++; if (a === c) nDurOk++; else { if (A.debug === 'dur') console.log('DEBUG DUR', v, p.species.id, p.item, b.log.filter(l => l.includes(p.name) || l.startsWith('|turn')).slice(-40).join(' ¦ ')); const t = `続くターン ${v}(${x.by}) T${x.turn}にかかった ${p.species.id}: T${b.turn}の終わりに アプリ ${a ? '続く' : '解けた'} / SD ${c ? '続く' : '解けた'}`; bad.push(t); add('続くターン ' + v, t); }
      delete o[v];
    }
  }
}
// ---- 天気・フィールド・壁・トリックルームなどの続くターン(untilOf) ----
let FD = new Map(), RES = -1; // RES: ターンの終わりの処理がすんだターン(倒れたあとに出てきたポケモンの天気は、次のターンから数える)
function fieldTick(b, before) { if (b.ended) return; // ターンの終わり: 消えたものが、アプリの数え方のターンと同じか
  for (const [k, x] of FD) {
    const on = k.startsWith('s:') ? !!b[k.split(':')[1]].sideConditions[k.split(':')[2]] : k === 'weather' ? b.field.weather === x.v : k === 'terrain' ? b.field.terrain === x.v : !!b.field.pseudoWeather[k];
    const app = b.turn < x.until;
    if (on && app) continue;
    if (!on && !before.has(k)) { FD.delete(k); continue; } // 途中で消された
    nDur++; if (on === app) nDurOk++; else { const t = `続くターン ${k} T${x.turn}に始まった: T${b.turn}の終わりに アプリ ${app ? '続く' : '終わり'} / SD ${on ? '続く' : '終わり'}`; bad.push(t); add('続くターン ' + k.replace(/p[12]/, ''), t); }
    if (!on || !app) FD.delete(k);
  }
}
function fieldStart(b, k, id, src) {
  const st0 = k === 'setWeather' ? b.field.weatherState : k === 'setTerrain' ? b.field.terrainState : null; if (!src && st0) src = st0.source;
  if (k === 'setWeather') FD.set('weather', {v: id, turn: b.turn, until: RU.untilOf({durV: 2, turn: Math.max(1, b.turn + (RES === b.turn ? 1 : 0))}, src && src.hp != null ? RU.weatherTurns('me', {item: toId(src.item), species: 'x'}, id) : 5)});
  else if (k === 'setTerrain') FD.set('terrain', {v: id, turn: b.turn, until: RU.untilOf({durV: 2, turn: Math.max(1, b.turn + (RES === b.turn ? 1 : 0))}, src && toId(src.item) === 'terrainextender' ? 8 : 5)});
  else if (['trickroom', 'gravity'].includes(id)) FD.set(id, {v: id, turn: b.turn, until: RU.untilOf({durV: 2, turn: Math.max(1, b.turn + (RES === b.turn ? 1 : 0))}, 5)});
}
// ---- 守られたとき: キングシールド・ニードルガード・トーチカなどに接触技を当てた側のHP・能力変化・状態異常(rules.js の onBlocked) ----
let nBl = 0, nBlOk = 0;
function blockPost(b, x) {
  if (!x || b.ended || !RU.onBlocked || D.moves[x.mid].cat === 'Status') return;
  const prot = ['protect', 'kingsshield', 'spikyshield', 'banefulbunker', 'burningbulwark', 'silktrap', 'obstruct'].find(k => x.foe.volatiles[k]); if (!prot) return;
  const L = b.log.slice(x.logLen); if (!L.some(l => /\|-activate\|.*(Protect|Shield|Bunker|Bulwark|Trap|Obstruct)/.test(l)) || L.some(l => /\|-damage\|.*\|-zbroken|\|-zbroken/.test(l))) return;
  const p = x.p, side = p.side.id === 'p1' ? 'me' : 'op', u = JSON.parse(JSON.stringify(x.m)), f = JSON.parse(JSON.stringify(x.fm));
  if (p.item !== toId(x.m.item) && x.m.item) return;
  const r = RU.onBlocked(side, u, x.mid, prot === 'protect' ? x.foe.volatiles.protect && 'protect' : prot, x.B0, 'あなた', side === 'me' ? 'op' : 'me', f, p.maxhp);
  let h = x.hp; for (const e of r.ev.concat(RU.selfHP(side, x.m, x.mid, {mx: p.maxhp, hit: false, dealt: 0, foe: f, foeSide: side === 'me' ? 'op' : 'me', B: x.B0}).filter(e => e.k === 'faint'))) h = e.set != null ? e.set : Math.max(0, h + e.d);
  nBl++;
  const crash = (D.moves[x.mid].fx || {}).crash; if (crash) h = p.hp; // 外れたときの反動は別の項目
  if (h === p.hp && (!p.hp || ((u.status || '') === (p.status || '') && JSON.stringify(boOfM(u)) === JSON.stringify(boOf(p))))) nBlOk++;
  else { const t = `守られたとき ${x.m.species}(${x.m.ability},${x.m.item || '-'}) の ${D.moves[x.mid].en} → ${prot}: アプリ HP${h} ${u.status || ''} ${JSON.stringify(boOfM(u))} / SD HP${p.hp} ${p.status || ''} ${JSON.stringify(boOf(p))}`; bad.push(t); add('守られたとき ' + prot, t); }
}
const fieldOn = b => { const s = new Set(); for (const [k, x] of FD) if (k.startsWith('s:') ? b[k.split(':')[1]].sideConditions[k.split(':')[2]] : k === 'weather' ? b.field.weather === x.v : k === 'terrain' ? b.field.terrain === x.v : b.field.pseudoWeather[k]) s.add(k); return s; };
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
    const oh = b.actions.hitStepMoveHitLoop.bind(b.actions);
    b.actions.hitStepMoveHitLoop = function (targets, pokemon, move) { const r = oh(targets, pokemon, move); const hc = b.log.slice(-12).reverse().find(l => l.startsWith('|-hitcount|')); curTotal = {total: move.totalDamage || 0, hits: move.multihit ? (hc ? +hc.split('|')[3] || 1 : move.hit > 1 ? move.hit - 0 : 1) : 1, hit: Array.isArray(r) && r.some(v => v !== false && v !== undefined && v !== null)}; return r; };
    const oui = b.actions.useMoveInner.bind(b.actions);
    b.actions.useMoveInner = function (m, pokemon, ...rest) { let pre = null, bpre = null, spre = null; try { pre = selfPre(b, pokemon, m); bpre = boPre(b, pokemon, m); } catch (e) { pre = null; } try { spre = stPre(b, pokemon, m); if (spre) spre.B0 = JSON.parse(JSON.stringify(spre.B)); } catch (e) { errs++; if (errs <= 3) console.warn('stPre', e.message); } curTotal = null; const r = oui(m, pokemon, ...rest); const tot = curTotal; try { selfPost(b, pre, tot); boPost(b, bpre, tot); ngCheck(b, spre, tot); stPost(b, spre, tot); blockPost(b, spre); } catch (e) { errs++; if (errs <= 3) console.warn('self', e.message); } return r; };
    ORD = null; const orm = b.actions.runMove.bind(b.actions);
    b.actions.runMove = function (...a) { if (!ORD || ORD.turn !== b.turn) { try { ORD = ordPre(b) || {turn: b.turn}; } catch (e) { ORD = {turn: b.turn}; } } return orm(...a); };
    b0 = b; const ofe = b.fieldEvent.bind(b);
    const ors = b.actions.runSwitch.bind(b.actions);
    b.actions.runSwitch = function (pokemon) { let pre = null; try { pre = inPre(b, pokemon); } catch (e) { errs++; if (errs <= 3) console.warn('inPre', e.message); } const r = ors(pokemon); try { inPost(b, pre); } catch (e) { errs++; if (errs <= 3) console.warn('in', e.message); } return r; };
    DUR = new Map(); FD = new Map(); RES = -1;
    for (const k of ['setWeather', 'setTerrain', 'addPseudoWeather']) { const of = b.field[k].bind(b.field); b.field[k] = function (st, src, eff) { const r = of(st, src, eff); if (r) try { fieldStart(b, k, toId(st.id || st), src); } catch (e) { errs++; if (errs <= 3) console.warn('field', e.message); } return r; }; }
    b.fieldEvent = function (id, ...rest) { if (id !== 'Residual') return ofe(id, ...rest); let pre = null; try { pre = eotBefore(b); } catch (e) { pre = null; } const fon = fieldOn(b); const r = ofe(id, ...rest); RES = b.turn; try { fieldTick(b, fon); durEnd(b); if (pre) eotAfter(pre); } catch (e) { errs++; if (errs <= 3) console.warn('eot', e.message); } return r; };
    b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(t1)});
    // へんしんした相手を覚える(Showdownの transformInto を包む)
    const PPk = Object.getPrototypeOf(b.p1.pokemon[0]);
    if (!PPk.__tfHook) { const ot = PPk.transformInto; PPk.transformInto = function (target, effect) { const r = ot.call(this, target, effect); if (r) TF.set(this, {set: {nature: target.set.nature, evs: Object.assign({}, target.set.evs)}}); return r; }; const oav = PPk.addVolatile; PPk.addVolatile = function (st, src, eff, ...rest) { const id = toId(st && st.id || st), had = !!this.volatiles[id], bb = this.battle; const moved = DURV.includes(id) && !had; let pre = null; if (moved) pre = {lm: this.lastMove}; const r = oav.call(this, st, src, eff, ...rest); if (r && moved) try { durStart(bb, this, id, src, eff || bb.effect); } catch (e) { errs++; if (errs <= 3) console.warn('dur', e.message); } return r; };
      const osc = Object.getPrototypeOf(b.p1).addSideCondition; Object.getPrototypeOf(b.p1).addSideCondition = function (st, src, eff) { const r = osc.call(this, st, src, eff); const id = toId(st && st.id || st); if (r && CONDS.includes(id) && this.sideConditions[id].duration) FD.set('s:' + this.id + ':' + id, {turn: this.battle.turn, until: RU.untilOf({durV: 2, turn: this.battle.turn + (RES === this.battle.turn ? 1 : 0)}, ['tailwind'].includes(id) ? 4 : id !== 'safeguard' && src && src.item === 'lightclay' ? 8 : 5)}); return r; };
      PPk.__tfHook = true; }
    b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(t2)});
    let guard = 0;
    while (!b.ended && b.turn < 60 && guard++ < 400) {
      const both = b.sides.every(sd => sd.activeRequest && !sd.activeRequest.wait && !sd.activeRequest.forceSwitch && !sd.activeRequest.teamPreview);
      let op = null; if (both) { try { op = ordPre(b); } catch (e) { op = null; } }
      for (const s of b.sides) { try { useCheck(b, s); } catch (e) { errs++; if (errs <= 3) console.warn('use', e.message); } }
      for (const s of b.sides) choose(b, s);

      if (op && ORD && ORD.turn === op.turn) op = Object.assign({}, ORD, {logLen: op.logLen}); else op = null;
      if (op) { try { ordPost(b, op); } catch (e) { errs++; if (errs <= 3) console.warn('ord', e.message); } }
    }
    games++; turns += b.turn; if (INF_MAX) inferCheck();
  } catch (e) { errs++; if (errs <= 3) console.warn('game', e.message); }
}
const rate = nCmp ? nOk / nCmp : 1;
console.log(`対戦の中のダメージ: ${nOk}/${nCmp} 一致 (${(rate * 100).toFixed(2)}%)・うち急所 ${nCrit}・連続技 ${nMulti}、比べなかったもの ${nSkip}`);
if (nEot) console.log(`ターンの終わりのHP: ${nEotOk}/${nEot} 一致`);
if (nSelf) console.log(`技のあとの使った側のHP: ${nSelfOk}/${nSelf} 一致`);
if (nOrd) console.log(`行動順(おたがいに技): ${nOrdOk}/${nOrd} 一致`);
if (nBo) console.log(`技のあとの能力変化: ${nBoOk}/${nBo} 一致`);
if (nSt) console.log(`技のあとの状態異常・状態変化・場: ${nStOk}/${nSt} 一致`);
if (nIn) console.log(`場に出たとき(設置技・特性・持ち物): ${nInOk}/${nIn} 一致`);
if (nUse) console.log(`出せる技: ${nUseOk}/${nUse} 一致`);
if (nNg) console.log(`失敗するはずの技: ${nNgOk}/${nNg} 一致`);
if (nDur) console.log(`続くターン(ちょうはつ・天気・壁など): ${nDurOk}/${nDur} 一致`);
if (nInf) console.log(`型の推定(本当の型が残る): ${nInfOk}/${nInf} 一致(候補の組 平均${Math.round(infNarrow / nInf)}・1匹 ${Math.round(infMs / nInf)}ミリ秒)`);
if (nBl) console.log(`守られたとき: ${nBlOk}/${nBl} 一致`);
console.log(`(${games}戦・平均 ${(turns / Math.max(1, games)).toFixed(1)}ターン・${Math.round((Date.now() - t0) / 1000)}秒・エラー ${errs})`);
if (A.why) console.log('比べなかった理由: ' + Object.entries(skipWhy).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k} ${v}`).join(' / '));
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n).slice(0, SHOW);
for (const [k, v] of rows) { console.log(`  ${k}: ${v.n}`); for (const e of v.ex.slice(0, A.ex ? 3 : 1)) console.log('     ' + e); }
if (A.out) fs.writeFileSync(A.out, JSON.stringify({rate, nCmp, nOk, bad, cat}, null, 1));
// 合格の線: ダメージは割合だけで、ほかの項目は件数が少ないものもあるので、割合か「ちがいが2件まで」のどちらかを満たせばよい
const MIN = A['min-match'] ? parseFloat(A['min-match']) : 0;
const items = [['ターンの終わりのHP', nEotOk, nEot], ['技のあとのHP', nSelfOk, nSelf], ['行動順', nOrdOk, nOrd], ['能力変化', nBoOk, nBo], ['状態・場', nStOk, nSt], ['出たとき', nInOk, nIn], ['出せる技', nUseOk, nUse], ['失敗するはずの技', nNgOk, nNg], ['続くターン', nDurOk, nDur], ['守られたとき', nBlOk, nBl], ['型の推定', nInfOk, nInf]];
const low = items.filter(([, ok, n]) => n && ok / n < MIN && n - ok > 2).map(x => x[0]);
if (low.length) console.log('基準に届かない項目: ' + low.join('・'));
process.exit((MIN && (rate < MIN || low.length)) || errs > games / 10 ? 1 : 0);
