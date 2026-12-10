// 選出の勝率モデルを確かめる: 自分のパーティで、選出をモデルで決めたときと、今のやり方(上位勢まね+メガシンカ枠)で決めたときを、
// 同じ相手・同じ乱数で戦わせて勝率を比べる。相手は学習に使っていないパーティ(--replays に別のルールのリプレイなど)にする。
// 使い方: node selfplay/pickeval.js --pick ../status/rl/pick.json --replays data/replays/gen9championsbssregmc --games 2000
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {runWorkers, mulberry32, parseArgs} = require('./run');

async function main() {
  const A = parseArgs(process.argv.slice(2));
  const root = path.resolve(__dirname, '..');
  const appDir = path.resolve(A.app || path.join(root, 'app'));
  const psDir = path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown'));
  const stateDir = path.resolve(A.state || path.join(root, '..', 'status', 'rl'));
  const env = require('./env');
  const app = env.loadApp(appDir), sim = env.loadSim(psDir), format = A.format || app.D.format;
  const rng = mulberry32(parseInt(A.seed || '99', 10));
  const pickPath = path.resolve(A.pick || path.join(stateDir, 'pick.json'));
  const pj = JSON.parse(fs.readFileSync(pickPath, 'utf8'));
  const teamPath = A.team || path.join(root, 'teams', pj.teamFile || 'my_team.txt');
  const mine = sim.Teams.import(fs.readFileSync(teamPath, 'utf8'));
  const {TeamMaker} = require('./teams');
  const tm = new TeamMaker(app, sim, format, rng);
  let opps = tm.metaTeamsFromReplays((A.replays || '').split(',').filter(Boolean), 0, 300);
  if (opps.length < 40) opps = opps.concat(tm.randomTeams(100 - opps.length));
  const rl = fs.existsSync(path.join(stateDir, 'rl.json')) ? JSON.parse(fs.readFileSync(path.join(stateDir, 'rl.json'), 'utf8')) : {};
  const base = Object.assign(fs.existsSync(path.join(stateDir, 'q.json')) ? {q: path.join(stateDir, 'q.json'), qw: rl.w || 0} : {q: null}, A.policy ? JSON.parse(A.policy) : {});
  const policies = {M: Object.assign({}, base, {pick: pickPath}), B: base};
  const n = parseInt(A.games || '2000', 10), nW = parseInt(A.workers || String(os.cpus().length), 10);
  const games = [];
  for (let i = 0; i < Math.ceil(n / 2); i++) {
    const oi = Math.floor(rng() * opps.length), seed = (777 + i * 104729) >>> 0, side = i % 2 === 0;
    for (const P of ['M', 'B']) games.push({id: games.length, tag: P, pair: i, seed, team1: side ? ['me', 0] : ['op', oi], team2: side ? ['op', oi] : ['me', 0],
      pol1: side ? P : 'B', pol2: side ? 'B' : P, temp: 0, eps: 0, pvTemp: side ? 0 : 0.7, pvTemp2: side ? 0.7 : 0, record: false, stats: false, side: side ? 'p1' : 'p2'});
  }
  const by = Array.from({length: nW}, () => []);
  games.forEach((g, i) => by[Math.floor(i / 2) % nW].push(g));
  const t0 = Date.now();
  const res = await runWorkers({app: appDir, ps: psDir, format, pool: {me: [mine], op: opps}, policies, polIndex: {M: 0, B: 1}, cols: [], out: null,
    deadline: A.minutes ? Date.now() + parseFloat(A.minutes) * 60000 : 0, maxTurns: 300, quietErrors: true}, by);
  const all = res.flatMap(r => r.results), byPair = new Map();
  for (const r of all) { const w = r.side === 'p1' ? r.win1 : 1 - r.win1; const o = byPair.get(r.pair) || {}; o[r.tag] = w; byPair.set(r.pair, o); }
  const d = [...byPair.values()].filter(o => 'M' in o && 'B' in o);
  const wm = d.reduce((a, o) => a + o.M, 0) / d.length, wb = d.reduce((a, o) => a + o.B, 0) / d.length;
  const diffs = d.map(o => o.M - o.B), mean = diffs.reduce((a, b) => a + b, 0) / d.length;
  const se = Math.sqrt(diffs.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, d.length - 1) / d.length);
  const out = {pairs: d.length, opponents: opps.length, winModel: +wm.toFixed(4), winBase: +wb.toFixed(4), diff: +mean.toFixed(4), se: +se.toFixed(4), seconds: Math.round((Date.now() - t0) / 1000)};
  console.log(JSON.stringify(out));
  if (A.out) fs.writeFileSync(A.out, JSON.stringify(out, null, 1));
}
main().catch(e => { console.error(e); process.exit(1); });
