// スマホアプリ用に、今のレギュレーションで使えるポケモン(メガシンカ込み)と、それぞれが覚える技を書き出す
// 使い方: node tools/export_app.js <pokemon-showdownのパス> <形式名> <出力json>
const path = require('path');
const psPath = path.resolve(process.argv[2] || '../pokemon-showdown');
const formatId = process.argv[3] || 'gen9championsbssregmd';
const out = process.argv[4] || 'app_build/app_dex_raw.json';
const {Dex} = require(path.join(psPath, 'dist/sim/dex'));
const {TeamValidator} = require(path.join(psPath, 'dist/sim/team-validator'));
const dex = Dex.mod('champions');
const v = TeamValidator.get(formatId);

const species = {}, moves = {};
const legalBase = new Set();
for (const s of dex.species.all()) {
  if (!s.exists || s.isNonstandard || s.battleOnly || s.isMega) continue;
  const pool = [...dex.species.getMovePool(s.id)].map(m => dex.moves.get(m)).filter(m => m.exists && !m.isNonstandard);
  const set = {name: s.baseSpecies, species: s.name, item: '', ability: Object.values(s.abilities)[0],
    moves: pool.length ? [pool[0].name] : ['Tackle'], nature: 'Adamant',
    evs: {hp: 1, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: ''};
  const problems = v.validateSet(set, {});
  if (problems && problems.length) continue;
  legalBase.add(dex.toID(s.baseSpecies));
  species[s.id] = {name: s.name, types: s.types, bs: s.baseStats, abilities: Object.values(s.abilities),
    baseSpecies: dex.toID(s.baseSpecies), isMega: false, pool: pool.map(m => m.id).sort(), num: s.num, forme: s.forme || ''};
  for (const m of pool) moves[m.id] = m.name;
}
// 戦闘中だけの姿(ミミッキュのばれたすがた、イルカマンのマイティフォルムなど)も計算用に入れる
for (const s of dex.species.all()) {
  if (!s.exists || s.isNonstandard || !s.battleOnly || s.isMega) continue;
  if (!legalBase.has(dex.toID(s.baseSpecies))) continue;
  species[s.id] = {name: s.name, types: s.types, bs: s.baseStats, abilities: Object.values(s.abilities),
    baseSpecies: dex.toID(s.baseSpecies), isMega: false, battleOnly: true, num: s.num, forme: s.forme || ''};
}
for (const s of dex.species.all()) {
  if (!s.exists || s.isNonstandard || !s.isMega) continue;
  if (!legalBase.has(dex.toID(s.baseSpecies))) continue;
  species[s.id] = {name: s.name, types: s.types, bs: s.baseStats, abilities: Object.values(s.abilities),
    baseSpecies: dex.toID(s.baseSpecies), isMega: true, num: s.num, forme: s.forme || '',
    stone: s.requiredItem ? dex.toID(s.requiredItem) : null, stoneName: s.requiredItem || null};
}
const items = {};
for (const it of dex.items.all()) {
  if (!it.exists || it.isNonstandard) continue;
  items[it.id] = {name: it.name, mega: it.megaStone ? Object.values(it.megaStone).map(x => dex.toID(x)) : null};
}
const natures = {};
for (const n of dex.natures.all()) natures[n.id] = {name: n.name, plus: n.plus || null, minus: n.minus || null};
require('fs').writeFileSync(out, JSON.stringify({format: formatId, species, moves, items, natures}));
console.log('species', Object.keys(species).length, 'moves', Object.keys(moves).length);
