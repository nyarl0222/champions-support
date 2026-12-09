// 学習データの場面ごとに、正確なダメージ計算の特徴量を作る(アプリと同じ app/calcfeat.js を使う)
// 使い方: node tools/calc_features.js [data/scenarios.jsonl] [data/calcfeat.bin]
// 先に app/data.json(build_app_data.py --skip-models)が必要
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const root = path.resolve(__dirname, '..');
const inPath = process.argv[2] || path.join(root, 'data/scenarios.jsonl');
const outPath = process.argv[3] || path.join(root, 'data/calcfeat.bin');

// app/calc.js はブラウザ用(SmogonCalc という変数を作る)なので、Node では仮の環境で読み込む
const sandbox = {console, self: {}};
vm.createContext(sandbox);
vm.runInContext(fs.readFileSync(path.join(root, 'app/calc.js'), 'utf8') + '\n;this.SmogonCalc = SmogonCalc;', sandbox);
const Calc = require(path.join(root, 'app/infer.js'));
const CalcFeat = require(path.join(root, 'app/calcfeat.js'));
const D = JSON.parse(fs.readFileSync(path.join(root, 'app/data.json'), 'utf8'));
const K = new Calc(sandbox.SmogonCalc, D);
const CF = new CalcFeat(K, D);

const lines = fs.readFileSync(inPath, 'utf8').split('\n').filter(Boolean);
const rows = [];
const t0 = Date.now();
lines.forEach((ln, i) => {
  const scn = JSON.parse(ln);
  let f;
  try { f = CF.features(scn); } catch (e) { f = null; }
  for (let j = 0; j < scn.cands.length; j++) {
    const r = Object.assign({}, f ? f.state : {}, f ? f.cands[j] : {});
    rows.push(CalcFeat.KEYS.map(k => (k in r ? r[k] : NaN)));
  }
  if ((i + 1) % 5000 === 0) console.log(`  ${i + 1}/${lines.length} 場面 (${((Date.now() - t0) / 1000).toFixed(0)}秒)`);
});
const buf = new Float32Array(rows.length * CalcFeat.KEYS.length);
rows.forEach((r, i) => r.forEach((v, j) => { buf[i * CalcFeat.KEYS.length + j] = v; }));
fs.writeFileSync(outPath, Buffer.from(buf.buffer));
fs.writeFileSync(outPath.replace(/\.bin$/, '_meta.json'), JSON.stringify({cols: CalcFeat.KEYS, rows: rows.length}));
const filled = rows.filter(r => !Number.isNaN(r[0])).length;
console.log(`計算の特徴量: ${lines.length} 場面 / ${rows.length} 行(計算できた行 ${filled})${((Date.now() - t0) / 1000).toFixed(0)}秒`);

// 選出の相性計算(6匹ずつ)
const pvIn = path.join(path.dirname(inPath), 'pv_scenarios.jsonl');
if (fs.existsSync(pvIn)) {
  const t1 = Date.now();
  const pl = fs.readFileSync(pvIn, 'utf8').split('\n').filter(Boolean);
  const pr = [];
  for (const ln of pl) {
    const pv = JSON.parse(ln);
    let fs6;
    try { fs6 = CF.previewFeatures(pv); } catch (e) { fs6 = pv.my.map(() => ({})); }
    for (const f of fs6) pr.push(CalcFeat.PV_KEYS.map(k => (k in f ? f[k] : NaN)));
  }
  const pb = new Float32Array(pr.length * CalcFeat.PV_KEYS.length);
  pr.forEach((r, i) => r.forEach((v, j) => { pb[i * CalcFeat.PV_KEYS.length + j] = v; }));
  const pvOut = path.join(path.dirname(outPath), 'pvcalc.bin');
  fs.writeFileSync(pvOut, Buffer.from(pb.buffer));
  fs.writeFileSync(pvOut.replace(/\.bin$/, '_meta.json'), JSON.stringify({cols: CalcFeat.PV_KEYS, rows: pr.length}));
  console.log(`選出の相性計算: ${pl.length} 戦 / ${pr.length} 行 ${((Date.now() - t1) / 1000).toFixed(0)}秒`);
}
