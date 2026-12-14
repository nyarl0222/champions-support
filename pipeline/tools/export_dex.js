// Showdownのチャンピオンズ用データ(種族値・技・タイプ相性)をJSONに書き出す
// 使い方: node tools/export_dex.js <pokemon-showdownのパス> <出力json>
const path = require('path');
const psPath = path.resolve(process.argv[2] || 'pokemon-showdown');
const out = process.argv[3] || 'data/dex_champions.json';
const {Dex} = require(path.join(psPath, 'dist/sim/dex'));
const dex = Dex.mod('champions');
const species = {};
for (const s of dex.species.all()) {
  if (!s.exists) continue;
  species[s.id] = {name: s.name, types: s.types, bs: s.baseStats, abilities: Object.values(s.abilities),
    weight: s.weightkg, baseSpecies: dex.toID(s.baseSpecies), isMega: !!s.isMega, nonstd: s.isNonstandard || null};
}
// 技の効果(アプリで、能力変化・状態異常・交代・溜め・反動などを自動で入れるのに使う)
const fxOf = m => {
  const o = {};
  const secs = (m.secondaries || (m.secondary ? [m.secondary] : [])).filter(Boolean).map(s => {
    const x = {c: s.chance || 100};
    if (s.boosts) x.b = s.boosts;
    if (s.self && s.self.boosts) x.sb = s.self.boosts;
    if (s.status) x.st = s.status;
    if (s.volatileStatus) x.v = s.volatileStatus;
    return x;
  }).filter(x => x.b || x.sb || x.st || x.v);
  if (secs.length) o.sec = secs;
  if (m.self && m.self.volatileStatus) o.selfVol = m.self.volatileStatus;
  if (m.forceSwitch) o.force = 1;
  if (m.selfSwitch) o.pivot = m.selfSwitch === true ? 1 : m.selfSwitch;
  for (const f of ['charge', 'recharge', 'cantusetwice', 'powder', 'sound', 'contact', 'bullet', 'punch', 'bite', 'slicing', 'wind', 'pulse'])
    if (m.flags[f]) o[f] = 1;
  if (m.ohko) o.ohko = 1;
  if (m.selfdestruct) o.boom = m.selfdestruct;
  if (m.heal) o.heal = m.heal[0] / m.heal[1];
  if (m.drain) o.drain = m.drain[0] / m.drain[1];
  if (m.recoil) o.recoil = m.recoil[0] / m.recoil[1];
  if (m.mindBlownRecoil) o.mindblown = 1;
  if (m.hasCrashDamage) o.crash = 1;
  if (m.sideCondition) o.side = {c: m.sideCondition, t: m.target === 'foeSide' ? 'foe' : 'ally'};
  if (m.willCrit) o.crit = 1;
  if (m.critRatio && m.critRatio > 1) o.cr = m.critRatio; // 急所に当たりやすい技(2: 1/8)
  return o;
};
const moves = {};
for (const m of dex.moves.all()) {
  if (!m.exists) continue;
  moves[m.id] = {name: m.name, type: m.type, cat: m.category, bp: m.basePower, acc: m.accuracy === true ? 101 : m.accuracy,
    pri: m.priority, target: m.target, flags: Object.keys(m.flags || {}),
    boosts: m.boosts || null, selfBoost: (m.self && m.self.boosts) || (m.selfBoost && m.selfBoost.boosts) || null,
    selfSwitch: !!m.selfSwitch, heal: !!(m.heal || m.flags.heal), drain: !!m.drain, recoil: !!m.recoil,
    status: m.status || null, vol: m.volatileStatus || null, side: m.sideCondition || null,
    weather: m.weather || null, terrain: m.terrain || null, pseudo: m.pseudoWeather || null,
    secChance: (m.secondary && m.secondary.chance) || 0, multihit: m.multihit ? (Array.isArray(m.multihit) ? m.multihit[1] : m.multihit) : 1,
    protect: m.stallingMove || false, nonstd: m.isNonstandard || null, fx: fxOf(m)};
}
const types = {};
for (const t of dex.types.all()) {
  if (!t.exists) continue;
  types[t.name] = t.damageTaken; // 0通常 1抜群 2いまひとつ 3無効
}
require('fs').writeFileSync(out, JSON.stringify({species, moves, types}));
console.log('species', Object.keys(species).length, 'moves', Object.keys(moves).length, 'types', Object.keys(types).length);
