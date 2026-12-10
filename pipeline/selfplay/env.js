// 自己対戦で使うものを読み込む: アプリと同じ判断エンジン(app/ の JS とデータ)と、Showdownの対戦シミュレーター
'use strict';
const fs = require('fs');
const path = require('path');
const vm = require('vm');

function loadApp(appDir) {
  // app/calc.js はブラウザ用(SmogonCalc という変数を作る)なので、仮の環境で読み込む
  const sandbox = {console, self: {}};
  vm.createContext(sandbox);
  vm.runInContext(fs.readFileSync(path.join(appDir, 'calc.js'), 'utf8') + '\n;this.SmogonCalc = SmogonCalc;', sandbox);
  const DmgCalc = require(path.resolve(appDir, 'infer.js'));
  const CalcFeat = require(path.resolve(appDir, 'calcfeat.js'));
  const Engine = require(path.resolve(appDir, 'engine.js'));
  const D = JSON.parse(fs.readFileSync(path.join(appDir, 'data.json'), 'utf8'));
  const M = JSON.parse(fs.readFileSync(path.join(appDir, 'models.json'), 'utf8'));
  const K = new DmgCalc(sandbox.SmogonCalc, D);
  const CF = new CalcFeat(K, D);
  return {D, M, K, CF, Engine};
}

function loadSim(psDir) {
  return require(path.resolve(psDir, 'dist', 'sim'));
}

// 方針(ポリシー): 上位勢まねのモデル + 1ターン先の試算 + 勝率モデル(あれば)
// spec: {name, q: 勝率モデルのファイル(app の models.json の q と同じ形) or null, qw: 勝率モデルの重み, lw: 1ターン先の試算の重み}
function makePolicy(app, spec) {
  spec = spec || {};
  const models = Object.assign({}, app.M);
  let rl = null;
  if (spec.q === 'app') {
    rl = app.D.rl || null; // アプリに入っている勝率モデルをそのまま使う
  } else if (spec.q) {
    const q = JSON.parse(fs.readFileSync(spec.q, 'utf8'));
    models.q = q.model;
    rl = {w: spec.qw != null ? spec.qw : q.w, cols: q.cols};
  }
  if (rl && spec.qw != null) rl = Object.assign({}, rl, {w: spec.qw});
  if (!rl || !models.q) { delete models.q; rl = null; }
  const D = Object.assign({}, app.D, {rl});
  const look = Object.assign({}, app.D.look || {}, spec.lw != null ? {w: spec.lw} : {});
  D.look = look;
  return {name: spec.name || 'policy', E: new app.Engine(D, models), D, lw: look.w || 0, tau: look.tau || 30, qw: rl ? rl.w : 0, oneMega: !!spec.oneMega};
}

module.exports = {loadApp, loadSim, makePolicy};
