// 選出の勝率モデルの学習データを作る: 自分のパーティで、対戦に出てきた相手の6匹それぞれに対して、
// 60通りの選出(3匹と先発)を全部戦わせる(左右を入れ替えて1戦ずつ)。時間のあるかぎり、乱数を変えてくり返す。
// 相手の型は使用率(ゲーム内のバトルデータなど)から作り、相手の選出はボット(上位勢まねの選出モデル + 少しのゆらぎ)が決める。
//
// 使い方: node selfplay/pickdata.js --team teams/my_team.txt --minutes 30 --replays data/replays/<形式> --out data/rl/pick/20261210
// 出力: <out>.jsonl(1行1戦: {op: 相手の6匹, pick: [先発, 2匹目, 3匹目](パーティの番号), win})と <out>.json(パーティなど)
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {runWorkers, mulberry32, parseArgs} = require('./run');
const {toId} = require('./tracker');

const OPTIONS = (() => {
  const o = [];
  for (let a = 0; a < 6; a++) for (let b = a + 1; b < 6; b++) for (let c = b + 1; c < 6; c++) for (const lead of [a, b, c]) o.push([lead].concat([a, b, c].filter(x => x !== lead)));
  return o;
})();

async function main() {
  const A = parseArgs(process.argv.slice(2));
  const root = path.resolve(__dirname, '..');
  const appDir = path.resolve(A.app || path.join(root, 'app'));
  const psDir = path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown'));
  const stateDir = path.resolve(A.state || path.join(root, '..', 'status', 'rl'));
  const env = require('./env');
  const app = env.loadApp(appDir), sim = env.loadSim(psDir), D = app.D, format = A.format || D.format;
  const seed0 = parseInt(A.seed || String(Date.now() % 1e9), 10);
  const rng = mulberry32(seed0);
  const teamPath = A.team || fs.readdirSync(path.join(root, 'teams')).filter(f => f.endsWith('.txt') && f !== 'sample_team.txt').map(f => path.join(root, 'teams', f))[0];
  if (!teamPath) { console.log('分析するパーティ(teams/*.txt)がありません'); return; }
  const mine = sim.Teams.import(fs.readFileSync(teamPath, 'utf8'));
  const notesPath = teamPath.replace(/\.txt$/, '.notes.json');
  const notes = fs.existsSync(notesPath) ? JSON.parse(fs.readFileSync(notesPath, 'utf8')) : {};
  const {TeamMaker} = require('./teams');
  const tm = new TeamMaker(app, sim, format, rng);
  let opps = tm.metaTeamsFromReplays((A.replays || '').split(',').filter(Boolean), parseInt(A['min-rating'] || '0', 10), parseInt(A['max-teams'] || '400', 10));
  // リプレイの上位勢のパーティだけだと、ゲーム内でよく使われるのにリプレイに少ないポケモンを学べないので、
  // 使用率(ゲーム内のデータ)から組んだパーティも混ぜる(--random-frac: リプレイのパーティの数に対する割合)
  const fromRep = opps.length, frac = parseFloat(A['random-frac'] || '0.33');
  opps = opps.concat(tm.randomTeams(Math.max(150 - fromRep, Math.round(fromRep * frac))));
  // 実際に当たった相手(アプリの戦績を pipeline/records に置いたもの)は、人の相手なので重く入れる
  const recT = tm.recordTeams(A.records || path.join(path.resolve(__dirname, '..'), 'records'));
  for (let k = 0; k < parseInt(A['record-weight'] || '3', 10); k++) opps = opps.concat(recT);
  if (recT.length) console.log(`実際に当たった相手のパーティ ${recT.length}`);
  const rl = fs.existsSync(path.join(stateDir, 'rl.json')) ? JSON.parse(fs.readFileSync(path.join(stateDir, 'rl.json'), 'utf8')) : {};
  const pol = Object.assign(fs.existsSync(path.join(stateDir, 'q.json')) ? {q: path.join(stateDir, 'q.json'), qw: rl.w || 0} : {q: null}, A.policy ? JSON.parse(A.policy) : {});
  // メガストーン持ちを2匹選ぶ選出は、notes の oneMega なら試さない(実際にはしないので)
  const megaIdx = mine.map((s, i) => { const it = D.items[toId(s.item)]; return it && it.mega ? i : -1; }).filter(i => i >= 0);
  const options = OPTIONS.filter(pk => notes.oneMega === false || pk.filter(i => megaIdx.includes(i)).length <= 1);
  const nW = parseInt(A.workers || String(os.cpus().length), 10);
  const minutes = parseFloat(A.minutes || '20');
  const deadline = Date.now() + minutes * 60000;
  const out = path.resolve(A.out || path.join(root, 'data', 'rl', 'pick', new Date().toISOString().slice(0, 16).replace(/[-:T]/g, '')));
  fs.mkdirSync(path.dirname(out), {recursive: true});
  const opSpecies = opps.map(t => t.map(s => toId(s.species)));
  const lines = [];
  let round = 0;
  console.log(`パーティ ${path.basename(teamPath)} / 相手 ${opps.length} / 選出 ${options.length}通り / ${minutes}分`);
  while (Date.now() < deadline - 20000) {
    // 1回分: 相手ごとに、全部の選出を1戦ずつ(左右は交互)。相手の順は毎回まぜる
    const order = opps.map((_, i) => i);
    for (let i = order.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [order[i], order[j]] = [order[j], order[i]]; }
    const games = [];
    for (const oi of order) options.forEach((pk, k) => {
      const side = (k + round + oi) % 2 === 0, seed = (seed0 + round * 7919 + oi * 104729 + k * 31) >>> 0;
      games.push({id: games.length, tag: `${oi}:${OPTIONS.indexOf(pk)}`, seed, team1: side ? ['me', 0] : ['op', oi], team2: side ? ['op', oi] : ['me', 0],
        pol1: 'C', pol2: 'C', temp: 0, eps: 0, pvTemp: side ? 0 : 0.7, pvTemp2: side ? 0.7 : 0, pick1: side ? pk : null, pick2: side ? null : pk,
        record: false, stats: false, side: side ? 'p1' : 'p2'});
    });
    const by = Array.from({length: nW}, () => []);
    games.forEach((g, i) => by[i % nW].push(g));
    const res = await runWorkers({app: appDir, ps: psDir, format, pool: {me: [mine], op: opps}, policies: {C: pol}, polIndex: {C: 0}, cols: [], out: null,
      deadline, maxTurns: 300, quietErrors: true}, by);
    for (const r of res.flatMap(x => x.results)) {
      const [oi, k] = r.tag.split(':').map(Number);
      const w = r.side === 'p1' ? r.win1 : 1 - r.win1;
      if (w === 0.5) continue;
      lines.push(JSON.stringify({op: opSpecies[oi], pick: OPTIONS[k], win: w}));
    }
    round++;
    console.log(`  ${round}回目: ここまで ${lines.length}戦`);
  }
  fs.writeFileSync(out + '.jsonl', lines.join('\n') + '\n');
  fs.writeFileSync(out + '.json', JSON.stringify({team: mine.map(s => ({species: toId(s.species), item: toId(s.item), ability: toId(s.ability), moves: s.moves.map(toId)})),
    teamFile: path.basename(teamPath), games: lines.length, rounds: round, opponents: opps.length, options: options.length, oneMega: notes.oneMega !== false}));
  console.log(`保存: ${out}.jsonl(${lines.length}戦)`);
}
main().catch(e => { console.error(e); process.exit(1); });
