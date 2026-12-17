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
  // 選出の勝率モデル: spec.pick にファイル('app' ならアプリに入っているもの)。なければ使わない
  let pick = null;
  if (spec.pick === 'app') { pick = app.D.pick || null; }
  else if (spec.pick) { const pj = JSON.parse(fs.readFileSync(spec.pick, 'utf8')); models.pick = pj.model; pick = {cols: pj.cols, team: pj.team, oneMega: pj.oneMega}; }
  if (!pick || !models.pick) { delete models.pick; pick = null; }
  // 行動の差のモデル(ロールアウトから学んだもの): spec.adv にファイル('app' ならアプリに入っているもの)、spec.aw に重み
  let adv = null;
  if (spec.adv === 'app') { adv = app.D.adv || null; }
  else if (spec.adv) { const aj = JSON.parse(fs.readFileSync(spec.adv, 'utf8')); models.adv = aj.model; adv = {cols: aj.cols, w: aj.w}; }
  if (adv && spec.aw != null) adv = Object.assign({}, adv, {w: spec.aw});
  if (!adv || !models.adv) { delete models.adv; adv = null; }
  const D = Object.assign({}, app.D, {rl, pick, adv});
  const look = Object.assign({}, app.D.look || {}, spec.lw != null ? {w: spec.lw} : {});
  D.look = look;
  // l2w: 2ターン目の見込み(calcfeat.js の lookahead2)の重み。指定がなければアプリのデータ(look.w2)
  const l2w = spec.l2w != null ? spec.l2w : (look.w2 || 0);
  // l2v: 2ターン目の見込みの版(2: こだわり固定・積み技・交代技も見る)、tw: ふいうち・設置技の重み、we: 最後の1匹どうしの勝率の重み
  const l2v = spec.l2v != null ? spec.l2v : (look.l2v || 1);
  const tw = spec.tw != null ? spec.tw : (look.wt || 0), we = spec.we != null ? spec.we : (look.we || 0);
  // cv: ダメージ計算の見込みの版(calcfeat.js。2 = 命中・急所・まひ・タスキ・優先度も入れる、3 = さらに吸収技の回復を行動順どおりに、
  //     4 = 相手の変化技(状態異常・ねむけ・設置技)・交代を読まれる見込み・倒されたあとに控えをただで出せる分・次のターンに倒されそうな相手は引く見込み、
  //     5 = 耐久型の相手(回復技・まもる・ターンの終わりの回復)と、2ターン目にも相手の変化技・交代の読み)
  const cv = spec.cv != null ? spec.cv : (look.cv || 5);
  return {name: spec.name || 'policy', E: new app.Engine(D, models), D, lw: look.w || 0, l2w, l2v, tw, we, cv, tau: look.tau || 30, qw: rl ? rl.w : 0, oneMega: !!spec.oneMega};
}

module.exports = {loadApp, loadSim, makePolicy};
