// 選出の総当たり: 自分のパーティと相手の6匹で、3匹と先発の組み合わせ(20通り×先発3通り=60通り)をそれぞれ何十戦もさせて勝率を比べる。
// 相手の型は使用率(ゲーム内のバトルデータなど)から作り、相手の選出はボット(上位勢まねの選出モデル + 少しのゆらぎ)が決める。
// 使い方: node selfplay/picksim.js --team teams/my_team.txt --op latios,golisopod,primarina,rillaboom,heatran,garchomp --games 60
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {runWorkers, mulberry32, parseArgs} = require('./run');
const {toId} = require('./tracker');

async function main() {
  const A = parseArgs(process.argv.slice(2));
  const root = path.resolve(__dirname, '..');
  const appDir = path.resolve(A.app || path.join(root, 'app'));
  const psDir = path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown'));
  const stateDir = path.resolve(A.state || path.join(root, '..', 'status', 'rl'));
  const env = require('./env');
  const app = env.loadApp(appDir), sim = env.loadSim(psDir), D = app.D, format = A.format || D.format;
  const rng = mulberry32(parseInt(A.seed || '7', 10));
  const mine = sim.Teams.import(fs.readFileSync(A.team || path.join(root, 'teams', 'my_team.txt'), 'utf8'));
  const {TeamMaker} = require('./teams');
  const tm = new TeamMaker(app, sim, format, rng);
  const opSp = A.op.split(',').map(toId);
  const opTeam = tm.teamFromSpecies(opSp);
  if (!opTeam) throw new Error('相手のパーティを作れませんでした: ' + opSp.join(','));
  const rl = fs.existsSync(path.join(stateDir, 'rl.json')) ? JSON.parse(fs.readFileSync(path.join(stateDir, 'rl.json'), 'utf8')) : {};
  const base = fs.existsSync(path.join(stateDir, 'q.json')) ? {q: path.join(stateDir, 'q.json'), qw: rl.w || 0} : {q: null};
  const pol = Object.assign({}, base, A.policy ? JSON.parse(A.policy) : {});
  const n = parseInt(A.games || '60', 10), nW = parseInt(A.workers || String(os.cpus().length), 10);
  // 60通りの選出(先発つき)
  const opts = [];
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) for (let c = b + 1; c < 6; c++) for (const lead of [a, b, c]) opts.push([lead].concat([a, b, c].filter(x => x !== lead)));
  const games = [];
  opts.forEach((pk, oi) => {
    for (let i = 0; i < n; i++) {
      const seed = (1000003 * (i + 1) + 7) >>> 0; // どの選出も同じ乱数の並びで比べる
      const side = i % 2 === 0;
      games.push({id: games.length, tag: oi, seed, team1: side ? ['me', 0] : ['op', 0], team2: side ? ['op', 0] : ['me', 0], pol1: 'C', pol2: 'C',
        temp: 0, eps: 0, pvTemp: 0, pvTemp2: 0.7, pick1: side ? pk : null, pick2: side ? null : pk, record: false, stats: false, side: side ? 'p1' : 'p2'});
      if (!side) { games[games.length - 1].pvTemp = 0.7; games[games.length - 1].pvTemp2 = 0; }
    }
  });
  const by = Array.from({length: nW}, () => []);
  games.forEach((g, i) => by[i % nW].push(g));
  const t0 = Date.now();
  const res = await runWorkers({app: appDir, ps: psDir, format, pool: {me: [mine], op: [opTeam]}, policies: {C: pol}, polIndex: {C: 0}, cols: [], out: null, deadline: 0, maxTurns: 300, quietErrors: true}, by);
  const all = res.flatMap(r => r.results);
  const agg = opts.map(() => ({n: 0, w: 0}));
  for (const r of all) { const w = r.side === 'p1' ? r.win1 : 1 - r.win1; agg[r.tag].n++; agg[r.tag].w += w; }
  // アプリと同じ選出のおすすめ(上位勢まねの選出モデル + メガシンカ枠)
  const {Bot} = require('./bot');
  const policy = env.makePolicy(app, pol);
  const bot = new Bot(app, policy, mine, {temp: 0, rng});
  const appPick = bot.preview(opSp).slice(5).split('').map(x => +x - 1);
  const nm = i => (D.species[toId(mine[i].species)] || {}).ja || mine[i].species;
  const rows = opts.map((pk, i) => ({pick: pk, names: pk.map(nm), win: agg[i].w / Math.max(1, agg[i].n), n: agg[i].n,
    app: pk[0] === appPick[0] && pk.slice(1).sort().join() === appPick.slice(1).sort().join()})).sort((a, b) => b.win - a.win);
  const out = {op: opSp, games: all.length, seconds: Math.round((Date.now() - t0) / 1000), appPick: appPick.map(nm), rows};
  if (A.out) fs.writeFileSync(A.out, JSON.stringify(out, null, 1));
  console.log(`相手: ${opSp.map(s => (D.species[s] || {}).ja || s).join('・')} / ${all.length}戦 ${out.seconds}秒`);
  console.log(`アプリのおすすめ: ${out.appPick.join('・')}(先発 ${out.appPick[0]})`);
  rows.slice(0, 8).forEach((r, i) => console.log(`${i + 1}. ${r.names[0]}先発・${r.names.slice(1).join('・')}  ${(r.win * 100).toFixed(0)}%${r.app ? ' ←アプリ' : ''}`));
  const ai = rows.findIndex(r => r.app);
  if (ai >= 8) console.log(`…${ai + 1}. ${rows[ai].names[0]}先発・${rows[ai].names.slice(1).join('・')} ${(rows[ai].win * 100).toFixed(0)}% ←アプリ`);
}
main().catch(e => { console.error(e); process.exit(1); });
