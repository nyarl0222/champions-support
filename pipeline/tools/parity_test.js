// app/engine.js の計算が Python版と一致するかを比べる(先に tools/parity_test.py を実行)
const fs = require('fs');
const Engine = require('../app/engine.js');
const data = JSON.parse(fs.readFileSync('app/data.json', 'utf8'));
const models = JSON.parse(fs.readFileSync('app/models.json', 'utf8'));
const T = JSON.parse(fs.readFileSync('app_build/parity_cases.json', 'utf8').replace(/\bNaN\b/g, 'null'));
const E = new Engine(data, models);
const same = (a, b) => (a === null || Number.isNaN(a)) ? (b === null || b === undefined || Number.isNaN(b)) : (b !== null && Math.abs(Math.fround(a) - Math.fround(b)) <= 1e-5 * Math.max(1, Math.abs(a)));

function toSide(s) {
  const mons = s.mons.map(m => Object.assign({}, m, {boosts: Object.assign({}, m.boosts), vol: m.vol.slice(), moves: m.moves.slice()}));
  return {mons, active: mons[s.active], conds: Object.assign({}, s.conds), teamsize: s.teamsize};
}
let bad = 0, nrow = 0, maxScore = 0;
const badCols = {};
for (const c of T.cases) {
  const st = {turn: c.sc.turn, weather: c.sc.weather, terrain: c.sc.terrain, trickroom: c.sc.trickroom, me: toSide(c.sc.me), op: toSide(c.sc.op)};
  const a = st.me.active;
  const cands = {forced: c.sc.forced, moves: c.sc.forced ? [] : a.moves, switches: st.me.mons.filter(m => m !== a && !m.fainted)};
  const res = E.rankActions(st, cands);
  if (res.length !== c.rows.length) { bad++; console.log('候補数が違う', res.length, c.rows.length); continue; }
  res.forEach((r, i) => {
    nrow++;
    data.battleCols.forEach((col, j) => {
      const v = col in r.row ? r.row[col] : NaN;
      if (!same(c.rows[i][j], v)) { badCols[col] = (badCols[col] || 0) + 1; }
    });
    maxScore = Math.max(maxScore, Math.abs(r.score - c.scores[i]));
  });
}
let pvBad = 0, pvMax = 0;
for (const p of T.previews) {
  const rows = E.previewFeatures(p.my, p.op);
  rows.forEach((r, i) => data.pvCols.forEach((col, j) => { if (!same(p.rows[i][j], r[col])) pvBad++; }));
  const br = E.predict('bring', rows, data.pvCols), ld = E.predict('lead', rows, data.pvCols);
  br.forEach((v, i) => { pvMax = Math.max(pvMax, Math.abs(v - p.bring[i]), Math.abs(ld[i] - p.lead[i])); });
}
console.log(`行動: ${nrow} 行 / 特徴量の不一致 ${JSON.stringify(badCols)} / 点数の最大差 ${maxScore.toExponential(2)}`);
console.log(`選出: 特徴量の不一致 ${pvBad} / 点数の最大差 ${pvMax.toExponential(2)}`);
process.exit(Object.keys(badCols).length || pvBad || maxScore > 1e-6 || pvMax > 1e-6 || bad ? 1 : 0);
