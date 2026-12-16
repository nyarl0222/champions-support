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
  const ev = RU.selfHP(side, x.m, x.mid, {mx: p.maxhp, hit, sub: RU.hitsSub(side, x.m, x.fm, x.mid), dealt: tot.total, foe: x.fm, foeSide, B: x.B, hits: tot.hits});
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
    pItem: p.item, fItem: foe.item, logLen: b.log.length, turn: b.turn};
}
function boPost(b, x, tot) {
  if (!x || b.ended) return;
  const p = x.p, foe = x.foe, L = b.log.slice(x.logLen);
  // アプリが知らない・別に扱うもの: 守る・持ち物(しろいハーブなど)の発動・こだわりの解け・特性のうつり・交代・場に出たとき・ミラーアーマー など
  if (L.some(l => /Psychic Terrain|Dazzling|Queenly Majesty|Armor Tail|Magic Bounce|\|-activate\|.*(Protect|Spiky Shield|King's Shield|Baneful Bunker|Burning Bulwark|Silk Trap|Obstruct)|\|-enditem\||\|switch\||\|drag\||\|replace\||Mirror Armor|\|-mega\||\|-fail\||\|-miss\||\|-immune\||\|-transform\||\|-clearallboost|\|-clearnegativeboost|\|-swapboost|\|-copyboost|\|-invertboost|\|-sethp|\|cant\|/.test(l))) return;
  if (p.item !== x.pItem || foe.item !== x.fItem) return;
  const side = p.side.id === 'p1' ? 'me' : 'op', foeSide = side === 'me' ? 'op' : 'me';
  const B = {turn: x.turn, weather: null, terrain: null, me: {conds: {}}, op: {conds: {}}};
  const user = JSON.parse(JSON.stringify(x.m)), tgt = JSON.parse(JSON.stringify(x.fm));
  const hit = !!(tot && (tot.total > 0 || tot.hit)), dmg = D.moves[x.mid].cat !== 'Status';
  const ko = dmg && hit && foe.hp <= 0;
  const ctx = {user, foe: tgt, who: 'あなた', foeWho: '相手', condName: k => k};
  if (dmg && hit && !RU.hitsSub(side, user, tgt, x.mid)) RU.onHit(foeSide, tgt, {mid: x.mid, before: x.fhp / x.fmx, after: foe.hp / x.fmx, attackerSide: side, attacker: user, noBerry: true, hits: tot ? tot.hits : 1}, B, '相手', 'あなた');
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
let nOrd = 0, nOrdOk = 0;
const {CF} = app;
function ordPre(b) {
  const a = b.p1.active[0], d = b.p2.active[0];
  if (!a || !d || a.fainted || d.fainted) return null;
  return {turn: b.turn, logLen: b.log.length, sa: specOf(b, a), sd: specOf(b, d), F: {weather: b.field.effectiveWeather() || null, terrain: b.field.effectiveTerrain() || null, trickroom: !!b.field.pseudoWeather.trickroom, gravity: !!b.field.pseudoWeather.gravity},
    ca: condsOf(b.p1), cd: condsOf(b.p2), ma: ruMon(a), md: ruMon(d), skip: !!a.volatiles.encore || !!d.volatiles.encore, qa: a.item === 'quickclaw' || a.ability === 'quickdraw' || a.item === 'custapberry', qd: d.item === 'quickclaw' || d.ability === 'quickdraw' || d.item === 'custapberry'};
}
function ordPost(b, x) {
  if (!x || !x.sa || !x.sd || x.qa || x.qd || x.skip) return;
  const L = b.log.slice(x.logLen);
  // 交代・メガシンカ・せんせいのツメ などがあったターンは比べない
  if (L.some(l => l.startsWith('|switch|') || l.startsWith('|drag|') || l.startsWith('|-mega|') || l.startsWith('|detailschange|') || l.includes('Quick Claw') || l.includes('Quick Draw'))) return;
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
  if (o === 0.5) return; // 同じ速さ(どちらが先かは運)
  nOrd++;
  if (o === first) nOrdOk++;
  else { const ctx = `行動順 T${x.turn} ${x.sa.species}(${x.sa.ability},${x.sa.item || '-'},${x.sa.status || '-'},${JSON.stringify(x.sa.boosts)}) ${D.moves[id1].en}(優先${pa}) vs ${x.sd.species}(${x.sd.ability},${x.sd.item || '-'},${x.sd.status || '-'},${JSON.stringify(x.sd.boosts)}) ${D.moves[id2].en}(優先${pd})${x.F.trickroom ? ' トリックルーム' : ''}${x.ca.tailwind ? ' おいかぜ(自分)' : ''}${x.cd.tailwind ? ' おいかぜ(相手)' : ''}: アプリ ${o ? '自分' : '相手'}が先 / SD ${first ? '自分' : '相手'}が先 (素早さ ${K.speed(x.sa, x.F, x.ca)} 対 ${K.speed(x.sd, x.F, x.cd)})`; bad.push(ctx); add('行動順 ' + (x.sa.ability || '') + '/' + (x.sd.ability || ''), ctx); if (A.debug === 'ord') console.log('DEBUG ORD', ctx, '\n   ', L.filter(l => l && !l.startsWith('|t:') && !l.startsWith('|split')).slice(0, 14).join(' ¦ ')); }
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
    const oh = b.actions.hitStepMoveHitLoop.bind(b.actions);
    b.actions.hitStepMoveHitLoop = function (targets, pokemon, move) { const r = oh(targets, pokemon, move); const hc = b.log.slice(-12).reverse().find(l => l.startsWith('|-hitcount|')); curTotal = {total: move.totalDamage || 0, hits: move.multihit ? (hc ? +hc.split('|')[3] || 1 : move.hit > 1 ? move.hit - 0 : 1) : 1, hit: Array.isArray(r) && r.some(v => v !== false && v !== undefined && v !== null)}; return r; };
    const oui = b.actions.useMoveInner.bind(b.actions);
    b.actions.useMoveInner = function (m, pokemon, ...rest) { let pre = null, bpre = null; try { pre = selfPre(b, pokemon, m); bpre = boPre(b, pokemon, m); } catch (e) { pre = null; } curTotal = null; const r = oui(m, pokemon, ...rest); const tot = curTotal; try { selfPost(b, pre, tot); boPost(b, bpre, tot); } catch (e) { errs++; if (errs <= 3) console.warn('self', e.message); } return r; };
    b0 = b; const ofe = b.fieldEvent.bind(b);
    b.fieldEvent = function (id, ...rest) { if (id !== 'Residual') return ofe(id, ...rest); let pre = null; try { pre = eotBefore(b); } catch (e) { pre = null; } const r = ofe(id, ...rest); try { if (pre) eotAfter(pre); } catch (e) { errs++; if (errs <= 3) console.warn('eot', e.message); } return r; };
    b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(t1)});
    // へんしんした相手を覚える(Showdownの transformInto を包む)
    const PPk = Object.getPrototypeOf(b.p1.pokemon[0]);
    if (!PPk.__tfHook) { const ot = PPk.transformInto; PPk.transformInto = function (target, effect) { const r = ot.call(this, target, effect); if (r) TF.set(this, {set: {nature: target.set.nature, evs: Object.assign({}, target.set.evs)}}); return r; }; PPk.__tfHook = true; }
    b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(t2)});
    let guard = 0;
    while (!b.ended && b.turn < 60 && guard++ < 400) {
      const both = b.sides.every(sd => sd.activeRequest && !sd.activeRequest.wait && !sd.activeRequest.forceSwitch && !sd.activeRequest.teamPreview);
      let op = null; if (both) { try { op = ordPre(b); } catch (e) { op = null; } }
      for (const s of b.sides) choose(b, s);

      if (op) { try { ordPost(b, op); } catch (e) { errs++; if (errs <= 3) console.warn('ord', e.message); } }
    }
    games++; turns += b.turn;
  } catch (e) { errs++; if (errs <= 3) console.warn('game', e.message); }
}
const rate = nCmp ? nOk / nCmp : 1;
console.log(`対戦の中のダメージ: ${nOk}/${nCmp} 一致 (${(rate * 100).toFixed(2)}%)・うち急所 ${nCrit}・連続技 ${nMulti}、比べなかったもの ${nSkip}`);
if (nEot) console.log(`ターンの終わりのHP: ${nEotOk}/${nEot} 一致`);
if (nSelf) console.log(`技のあとの使った側のHP: ${nSelfOk}/${nSelf} 一致`);
if (nOrd) console.log(`行動順(おたがいに技): ${nOrdOk}/${nOrd} 一致`);
if (nBo) console.log(`技のあとの能力変化: ${nBoOk}/${nBo} 一致`);
console.log(`(${games}戦・平均 ${(turns / Math.max(1, games)).toFixed(1)}ターン・${Math.round((Date.now() - t0) / 1000)}秒・エラー ${errs})`);
if (A.why) console.log('比べなかった理由: ' + Object.entries(skipWhy).sort((a, b) => b[1] - a[1]).slice(0, 15).map(([k, v]) => `${k} ${v}`).join(' / '));
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n).slice(0, SHOW);
for (const [k, v] of rows) { console.log(`  ${k}: ${v.n}`); for (const e of v.ex.slice(0, A.ex ? 3 : 1)) console.log('     ' + e); }
if (A.out) fs.writeFileSync(A.out, JSON.stringify({rate, nCmp, nOk, bad, cat}, null, 1));
const eotRate = Math.min(nEot ? nEotOk / nEot : 1, nSelf ? nSelfOk / nSelf : 1, nOrd ? nOrdOk / nOrd : 1, nBo ? nBoOk / nBo : 1);
process.exit((A['min-match'] && (rate < parseFloat(A['min-match']) || eotRate < parseFloat(A['min-match']))) || errs > games / 10 ? 1 : 0);
