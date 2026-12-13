// 自己対戦を回す。
//
// 学習用のデータを作る(play):
//   node selfplay/run.js play --minutes 60 --out data/rl/buffer/20261210 --policy '{"q":"../status/rl/q.json"}'
//   両方のボットが同じ方針(少しランダムに選ぶ)で戦い、選んだ行動の特徴量と、その試合に勝ったかを記録する。
// 2つの方針を比べる(arena):
//   node selfplay/run.js arena --games 1000 --a '{"q":"new.json","qw":1}' --b '{"q":"../status/rl/q.json"}' --out data/rl/arena.json
//   同じパーティの組み合わせを、左右を入れ替えて2回ずつ戦わせ、A の勝率を出す。
//
// 共通: --app app(アプリの JS とデータ)、--ps ../pokemon-showdown、--format(省略時はアプリのデータのルール)、--workers(CPUの数)
//       --teams teams(自分のパーティ)、--replays data/replays/<形式>(上位勢の6匹の組み合わせ)
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {Worker, isMainThread, parentPort, workerData} = require('worker_threads');

const AUX = ['_win', '_battle', '_turn', '_nc', '_p', '_forced', '_pol'];

function mulberry32(a) {
  return function () { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; };
}

function parseArgs(argv) {
  const a = {_: []};
  for (let i = 0; i < argv.length; i++) {
    if (argv[i].startsWith('--')) { const k = argv[i].slice(2); const v = argv[i + 1] && !argv[i + 1].startsWith('--') ? argv[++i] : 'true'; a[k] = v; } else a._.push(argv[i]);
  }
  return a;
}
const jsonArg = (s, d) => (s ? JSON.parse(s) : d);

// ---------------- 1試合 ----------------
function playBattle(ctx, g) {
  const {sim, app, format} = ctx;
  const {BattleState, viewLines} = require('./tracker');
  const {Bot} = require('./bot');
  const rng = mulberry32(g.seed);
  const battle = new sim.Battle({formatid: format, seed: [g.seed & 0xffff, (g.seed >>> 16) & 0xffff, 7, 11]});
  const recs = {p1: g.record ? [] : null, p2: g.record ? [] : null};
  const bots = {
    p1: new Bot(app, ctx.policies[g.pol1], g.team1, {temp: g.temp, eps: g.eps, pvTemp: g.pvTemp, rng, record: recs.p1, cols: ctx.cols, forcePick: g.pick1}),
    p2: new Bot(app, ctx.policies[g.pol2], g.team2, {temp: g.temp, eps: g.eps, pvTemp: g.pvTemp2 != null ? g.pvTemp2 : g.pvTemp, rng, record: recs.p2, cols: ctx.cols, forcePick: g.pick2}),
  };
  battle.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(g.team1)});
  battle.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(g.team2)});
  const views = {p1: new BattleState(), p2: new BattleState()};
  let li = 0, guard = 0;
  const pull = () => {
    const lines = battle.log.slice(li); li = battle.log.length;
    if (!lines.length) return;
    for (const s of ['p1', 'p2']) for (const ln of viewLines(lines, s)) if (ln !== undefined) views[s].feed(ln);
  };
  while (!battle.ended && guard++ < 2000) {
    pull();
    if (battle.turn > ctx.maxTurns) break;
    let acted = false;
    for (const [k, s] of [['p1', 0], ['p2', 1]]) {
      const side = battle.sides[s], req = side.activeRequest;
      if (!req || req.wait || side.isChoiceDone()) continue;
      let choice;
      try {
        if (req.teamPreview) choice = bots[k].preview(views[k].sides[k === 'p1' ? 'p2' : 'p1'].preview);
        else choice = bots[k].decide(req, views[k], k).choice;
      } catch (e) { if (!ctx.quietErrors) console.error('判断エラー', e && e.stack ? e.stack.split('\n').slice(0, 3).join(' ') : e); choice = 'default'; ctx.errors++; }
      if (!battle.choose(k, choice)) { if (process.env.SP_DEBUG) console.error('選べない行動', k, choice, JSON.stringify(req).slice(0, 400)); battle.choose(k, 'default'); ctx.badChoices++; }
      acted = true;
      if (battle.ended) break;
    }
    if (!acted && !battle.ended) break;
  }
  pull();
  const w = battle.ended ? (battle.winner === 'p1' ? 1 : battle.winner === 'p2' ? 0 : 0.5) : 0.5;
  return {win1: w, turns: battle.turn, recs, log: g.saveLog ? viewLines(battle.log, 'spectator').join('\n') : null,
    stats: g.stats ? battleStats(viewLines(battle.log, 'spectator')) : null};
}

// ---- ロールアウト(行動ごとに最後まで打って、勝ちやすさを直接測る) ----
// ふつうに1試合を進めながら、ときどき(g.pS の割合で、1試合 g.maxDec 回まで)判断の場面で止まり、
// その場面を写し取って、候補の行動それぞれから最後まで打つ(両方とも、今の方針のいちばん点の高い行動で)。
// 同じ回(r)は、どの候補も同じ乱数で打つので、候補どうしの差が見分けやすい。
// 返り値の rows: 候補ごとに [記録する列..., 勝った割合, 候補の平均との差, 場面の番号, 候補の数, 回数, 選ばれた候補か, 交代を選ぶ場面か, 今の方針の点数]
function rolloutBattle(ctx, g) {
  const {sim, app} = ctx;
  const {BattleState, viewLines} = require('./tracker');
  const {Bot} = require('./bot');
  const rng = mulberry32(g.seed);
  const mk = (pol, team, opt) => new Bot(app, ctx.policies[pol], team, Object.assign({rng, cols: ctx.cols}, opt));
  const bots = {p1: mk(g.pol1, g.team1, {temp: g.temp, eps: g.eps, pvTemp: g.pvTemp}), p2: mk(g.pol2, g.team2, {temp: g.temp, eps: g.eps, pvTemp: g.pvTemp})};
  const greedy = {p1: mk(g.pol1, g.team1, {temp: 0, eps: 0, pvTemp: g.pvTemp}), p2: mk(g.pol2, g.team2, {temp: 0, eps: 0, pvTemp: g.pvTemp})};
  const battle = new sim.Battle({formatid: ctx.format, seed: [g.seed & 0xffff, (g.seed >>> 16) & 0xffff, 7, 11]});
  battle.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(g.team1)});
  battle.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(g.team2)});
  const feedAll = (b, views, from) => { const lines = b.log.slice(from); for (const s of ['p1', 'p2']) for (const ln of viewLines(lines, s)) if (ln !== undefined) views[s].feed(ln); return b.log.length; };
  // 写し取った場面から最後まで: first = {side, choice} の行動を最初の1回だけ使う
  const finish = (snap, seed, first) => {
    // toJSON はログなどの配列を元の試合と共有するので、文字列から毎回作り直す(元の試合や、ほかの候補に混ざらないように)
    const b = sim.Battle.fromJSON(JSON.parse(snap));
    b.prng = new sim.PRNG([seed & 0xffff, (seed >>> 16) & 0xffff, 3, 5]);
    // 写し取った試合は、送ったログの位置が0に戻るので、行数の上限(1000行)の確かめに引っかからないようにそろえる
    b.sentLogPos = b.log.length;
    const views = {p1: new BattleState(), p2: new BattleState()};
    let li = feedAll(b, views, 0), used = false, guard = 0;
    const t0 = b.turn;
    while (!b.ended && guard++ < 600) {
      li = feedAll(b, views, li);
      if (b.turn > t0 + (ctx.rolloutTurns || 60)) break;
      let acted = false;
      for (const [k, si] of [['p1', 0], ['p2', 1]]) {
        const side = b.sides[si], req = side.activeRequest;
        if (!req || req.wait || side.isChoiceDone()) continue;
        let choice;
        if (!used && k === first.side) { choice = first.choice; used = true; }
        else { try { choice = greedy[k].decide(req, views[k], k).choice; } catch (e) { choice = 'default'; ctx.errors++; } }
        if (!b.choose(k, choice)) { b.choose(k, 'default'); ctx.badChoices++; }
        b.sentLogPos = b.log.length;
        acted = true;
        if (b.ended) break;
      }
      if (!acted && !b.ended) break;
    }
    const w = b.ended ? (b.winner === first.side ? 1 : b.winner ? 0 : 0.5) : 0.5;
    return w;
  };
  const views = {p1: new BattleState(), p2: new BattleState()};
  let li = 0, guard = 0, nDec = 0;
  const rows = [];
  while (!battle.ended && guard++ < 2000) {
    li = feedAll(battle, views, li);
    if (battle.turn > ctx.maxTurns) break;
    // この場面でロールアウトするか(写し取りは、どちらも行動を選ぶ前に)
    const choices = {};
    for (const [k, si] of [['p1', 0], ['p2', 1]]) {
      const side = battle.sides[si], req = side.activeRequest;
      if (!req || req.wait || side.isChoiceDone() || req.teamPreview) continue;
      let d = null;
      try { d = bots[k].decide(req, views[k], k, {all: true}); } catch (e) { d = null; ctx.errors++; if (process.env.SP_DEBUG) console.error("ロールアウトの判断エラー", e && e.stack); }
      choices[k] = d;
    }
    const cand = Object.entries(choices).filter(([, d]) => d && d.all && d.all.length >= 2);
    if (cand.length && nDec < (g.maxDec || 2) && rng() < (g.pS || 0.15)) {
      const [k, d] = cand[Math.floor(rng() * cand.length)];
      const snap = JSON.stringify(battle.toJSON()), K = g.K || 4, vals = d.all.map(() => 0);
      for (let r = 0; r < K; r++) {
        const sd = (g.seed * 31 + nDec * 1009 + r * 7919) >>> 0;
        d.all.forEach((c, j) => {
          let w = 0.5;
          try { w = finish(snap, sd, {side: k, choice: c.choice}); } catch (e) { ctx.errors++; if (process.env.SP_DEBUG) console.error('ロールアウトのエラー', c.choice, e && e.stack ? e.stack.split('\n').slice(0, 8).join(' | ') : e); }
          vals[j] += w / K;
        });
      }
      const mu = vals.reduce((a, b) => a + b, 0) / vals.length, dec = g.id * 8 + nDec;
      d.all.forEach((c, j) => rows.push(c.x.concat([vals[j], vals[j] - mu, dec, d.all.length, K, j === d.pick ? 1 : 0, d.forced ? 1 : 0, c.score])));
      nDec++;
    }
    let acted = false;
    for (const [k, si] of [['p1', 0], ['p2', 1]]) {
      const side = battle.sides[si], req = side.activeRequest;
      if (!req || req.wait || side.isChoiceDone()) continue;
      let choice;
      try {
        if (req.teamPreview) choice = bots[k].preview(views[k].sides[k === 'p1' ? 'p2' : 'p1'].preview);
        else choice = choices[k] ? choices[k].choice : bots[k].decide(req, views[k], k).choice;
      } catch (e) { choice = 'default'; ctx.errors++; }
      if (!battle.choose(k, choice)) { battle.choose(k, 'default'); ctx.badChoices++; }
      acted = true;
      if (battle.ended) break;
    }
    if (!acted && !battle.ended) break;
  }
  return {rows, decisions: nDec, turns: battle.turn};
}
const ROLL_AUX = ['_val', '_adv', '_dec', '_nc', '_k', '_chosen', '_forced', '_score'];

// 1試合の中身のまとめ(パーティの分析用): 選出・先発・倒した数・倒された・使った技・メガシンカ
function battleStats(lines) {
  const {toId} = require('./tracker');
  const S = {p1: {brought: [], lead: null, fainted: [], kos: {}, moves: {}, mega: null}, p2: {brought: [], lead: null, fainted: [], kos: {}, moves: {}, mega: null}};
  const sp = {p1: {}, p2: {}}, active = {p1: null, p2: null};
  for (const ln of lines) {
    const p = ln.split('|'), cmd = p[1];
    if (cmd === 'switch' || cmd === 'drag') {
      const side = p[2].slice(0, 2), nick = p[2].slice(p[2].indexOf(':') + 1).trim();
      if (!sp[side][nick]) { sp[side][nick] = toId(p[3].split(',')[0]); S[side].brought.push(sp[side][nick]); }
      if (!S[side].lead) S[side].lead = sp[side][nick];
      active[side] = sp[side][nick];
    } else if (cmd === 'move') {
      const side = p[2].slice(0, 2), nick = p[2].slice(p[2].indexOf(':') + 1).trim(), who = sp[side][nick];
      if (!who || (p[4] || '').startsWith('[from]') || p.slice(4).some(x => x.startsWith('[from]'))) continue;
      const mv = toId(p[3]);
      S[side].moves[who] = S[side].moves[who] || {};
      S[side].moves[who][mv] = (S[side].moves[who][mv] || 0) + 1;
    } else if (cmd === 'faint') {
      const side = p[2].slice(0, 2), nick = p[2].slice(p[2].indexOf(':') + 1).trim(), who = sp[side][nick], opp = side === 'p1' ? 'p2' : 'p1';
      if (who) S[side].fainted.push(who);
      if (active[opp]) S[opp].kos[active[opp]] = (S[opp].kos[active[opp]] || 0) + 1;
    } else if (cmd === '-mega') {
      const side = p[2].slice(0, 2), nick = p[2].slice(p[2].indexOf(':') + 1).trim();
      S[side].mega = sp[side][nick] || null;
    }
  }
  return S;
}

// ---------------- 作業スレッド ----------------
function workerMain() {
  const W = workerData;
  const env = require('./env');
  const app = env.loadApp(W.app);
  const sim = env.loadSim(W.ps);
  const policies = {};
  for (const [k, spec] of Object.entries(W.policies)) policies[k] = env.makePolicy(app, spec);
  const ctx = {sim, app, format: W.format, policies, cols: W.cols, maxTurns: W.maxTurns || 300, errors: 0, badChoices: 0, quietErrors: W.quietErrors};
  const rows = [];
  const results = [];
  const deadline = W.deadline || Infinity;
  if (W.rollout) {
    ctx.rolloutTurns = W.rolloutTurns || 60;
    let nDec = 0, nGames = 0;
    for (const g of W.games) {
      if (Date.now() > deadline) break;
      g.team1 = W.pool[g.team1[0]][g.team1[1]]; g.team2 = W.pool[g.team2[0]][g.team2[1]];
      if (app.K.cache && app.K.cache.size > 300000) app.K.cache.clear();
      const r = rolloutBattle(ctx, g);
      for (const x of r.rows) rows.push(x);
      nDec += r.decisions; nGames++;
      if (nGames % 5 === 0) parentPort.postMessage({progress: nDec});
    }
    if (W.out && rows.length) {
      const ncol = W.cols.length + ROLL_AUX.length, buf = new Float32Array(rows.length * ncol);
      rows.forEach((r, i) => { for (let j = 0; j < ncol; j++) buf[i * ncol + j] = r[j] == null ? NaN : r[j]; });
      fs.writeFileSync(W.out + '.bin', Buffer.from(buf.buffer));
      fs.writeFileSync(W.out + '.json', JSON.stringify({cols: W.cols.concat(ROLL_AUX), rows: rows.length, games: nGames, decisions: nDec, policies: W.policies}));
    }
    parentPort.postMessage({done: true, results: [], games: nGames, decisions: nDec, errors: ctx.errors, badChoices: ctx.badChoices, rows: rows.length});
    return;
  }
  for (const g of W.games) {
    if (Date.now() > deadline) break;
    g.team1 = W.pool[g.team1[0]][g.team1[1]]; g.team2 = W.pool[g.team2[0]][g.team2[1]];
    if (app.K.cache && app.K.cache.size > 300000) app.K.cache.clear();
    const r = playBattle(ctx, g);
    results.push({id: g.id, win1: r.win1, turns: r.turns, pair: g.pair, pol1: g.pol1, pol2: g.pol2, t1: g.t1, t2: g.t2, tag: g.tag, side: g.side, stats: r.stats});
    if (r.log && W.logDir) fs.writeFileSync(path.join(W.logDir, `selfplay-${W.tag}-${g.id}.json`), JSON.stringify({id: `selfplay-${W.tag}-${g.id}`, log: r.log}));
    if (g.record) {
      for (const [s, lab] of [['p1', r.win1], ['p2', 1 - r.win1]]) {
        const pol = s === 'p1' ? g.pol1 : g.pol2;
        for (const rec of r.recs[s]) rows.push(rec.x.concat([lab, g.id * 2 + (s === 'p1' ? 0 : 1), rec.turn, rec.nc, rec.p, rec.forced ? 1 : 0, W.polIndex[pol]]));
      }
    }
    if (results.length % 20 === 0) parentPort.postMessage({progress: results.length});
  }
  if (W.out && rows.length) {
    const ncol = W.cols.length + AUX.length, buf = new Float32Array(rows.length * ncol);
    rows.forEach((r, i) => { for (let j = 0; j < ncol; j++) buf[i * ncol + j] = r[j] == null ? NaN : r[j]; });
    fs.writeFileSync(W.out + '.bin', Buffer.from(buf.buffer));
    fs.writeFileSync(W.out + '.json', JSON.stringify({cols: W.cols.concat(AUX), rows: rows.length, games: results.length, policies: W.policies}));
  }
  parentPort.postMessage({done: true, results, errors: ctx.errors, badChoices: ctx.badChoices, rows: rows.length});
}

// ---------------- 親スレッド ----------------
function runWorkers(base, gamesByWorker) {
  return Promise.all(gamesByWorker.map((games, k) => new Promise((resolve, reject) => {
    const w = new Worker(__filename, {workerData: Object.assign({}, base, {games, out: base.out ? `${base.out}-w${k}` : null, tag: `${base.tag || 'x'}w${k}`})});
    let last = null;
    w.on('message', m => { if (m.done) last = m; else if (m.progress && k === 0 && base.verbose) process.stdout.write(`  作業0: ${m.progress} 試合\r`); });
    w.on('error', reject);
    w.on('exit', code => (last ? resolve(last) : reject(new Error('作業スレッドが止まりました ' + code))));
  })));
}

async function main() {
  const A = parseArgs(process.argv.slice(2));
  const mode = A._[0] || 'play';
  const root = path.resolve(__dirname, '..');
  const appDir = path.resolve(A.app || path.join(root, 'app'));
  const psDir = path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown'));
  const env = require('./env');
  const app = env.loadApp(appDir);
  const sim = env.loadSim(psDir);
  const format = A.format || app.D.format;
  const seed = parseInt(A.seed || String(Date.now() % 1e9), 10);
  const rng = mulberry32(seed);
  const nW = parseInt(A.workers || String(os.cpus().length), 10);
  const {TeamMaker} = require('./teams');
  const tm = new TeamMaker(app, sim, format, rng);
  const t0 = Date.now();
  const replayDirs = (A.replays || '').split(',').filter(Boolean);
  let meta = tm.metaTeamsFromReplays(replayDirs, parseInt(A['min-rating'] || '0', 10), parseInt(A['max-teams'] || '600', 10));
  if (meta.length < 40) meta = meta.concat(tm.randomTeams(Math.max(40, parseInt(A['random-teams'] || '120', 10)) - meta.length));
  // 実際に当たった相手(アプリの戦績を pipeline/records に置いたもの)も、相手のパーティに混ぜる
  const recT = tm.recordTeams(A.records || path.join(root, 'records'));
  for (let k = 0; k < parseInt(A['record-weight'] || '2', 10); k++) meta = meta.concat(recT);
  const user = tm.userTeams(A.teams || path.join(root, 'teams'));
  console.log(`パーティ: 上位勢などの組み合わせ ${meta.length}(実際に当たった相手 ${recT.length})/ 自分のパーティ ${user.length}(${user.map(t => t.file).join(', ')}) ${((Date.now() - t0) / 1000).toFixed(1)}秒`);
  const pUser = user.length ? parseFloat(A['user-share'] || '0.3') : 0;
  const pool = {meta: JSON.parse(JSON.stringify(meta)), user: JSON.parse(JSON.stringify(user))};
  const pickTeam = () => (rng() < pUser ? {t: ['user', Math.floor(rng() * user.length)], name: 'user'} : {t: ['meta', Math.floor(rng() * meta.length)], name: 'meta'});
  const strip = t => t;

  const cols = app.D.battleCols.concat(['look']);
  const minutes = parseFloat(A.minutes || '0');
  const deadline = minutes > 0 ? Date.now() + minutes * 60000 : 0;

  if (mode === 'play') {
    const self = jsonArg(A.policy, {q: 'app'});
    const policies = {self: Object.assign({name: 'self'}, self)};
    const mix = jsonArg(A.mix, {base: 0.25}); // 相手を「勝率モデルなし」にする割合など
    for (const k of Object.keys(mix)) if (k === 'base') policies.base = {name: 'base', q: null};
    const polIndex = Object.fromEntries(Object.keys(policies).map((k, i) => [k, i]));
    const n = parseInt(A.games || (minutes > 0 ? '1000000' : '200'), 10);
    const games = [];
    const pv = parseFloat(A['pv-temp'] || '1');
    for (let i = 0; i < Math.min(n, 100000); i++) {
      const a = pickTeam(), b = pickTeam();
      const opp = rng() < (mix.base || 0) && policies.base ? 'base' : 'self';
      const swap = rng() < 0.5;
      games.push({id: i, seed: (seed + i * 7919) >>> 0, team1: strip(swap ? b.t : a.t), team2: strip(swap ? a.t : b.t), pol1: swap ? opp : 'self', pol2: swap ? 'self' : opp,
        temp: parseFloat(A.temp || '1'), eps: parseFloat(A.eps || '0.05'), pvTemp: pv, record: true, t1: swap ? b.name : a.name, t2: swap ? a.name : b.name, saveLog: i < parseInt(A['save-logs'] || '0', 10)});
    }
    const by = Array.from({length: nW}, () => []);
    games.forEach((g, i) => by[i % nW].push(g));
    const out = A.out ? path.resolve(A.out) : null;
    if (out) fs.mkdirSync(path.dirname(out), {recursive: true});
    if (A['log-dir']) fs.mkdirSync(A['log-dir'], {recursive: true});
    const res = await runWorkers({app: appDir, ps: psDir, format, pool, policies, polIndex, cols, out, deadline, maxTurns: 300, logDir: A['log-dir'], tag: path.basename(out || 'x'), verbose: true}, by);
    const all = res.flatMap(r => r.results);
    const sec = (Date.now() - t0) / 1000;
    const summary = {mode, games: all.length, rows: res.reduce((a, r) => a + r.rows, 0), seconds: Math.round(sec), gamesPerMin: +(all.length / sec * 60).toFixed(1),
      errors: res.reduce((a, r) => a + r.errors, 0), badChoices: res.reduce((a, r) => a + r.badChoices, 0),
      draws: all.filter(r => r.win1 === 0.5).length, avgTurns: +(all.reduce((a, r) => a + r.turns, 0) / Math.max(1, all.length)).toFixed(1), policies};
    console.log(JSON.stringify(summary));
    if (A.summary) fs.writeFileSync(A.summary, JSON.stringify(summary, null, 1));
    return;
  }

  if (mode === 'arena') {
    const pa = Object.assign({name: 'A'}, jsonArg(A.a, {q: null})), pb = Object.assign({name: 'B'}, jsonArg(A.b, {q: null}));
    const policies = {A: pa, B: pb};
    const n = parseInt(A.games || '400', 10);
    const games = [];
    const temp = parseFloat(A.temp || '0'), pv = parseFloat(A['pv-temp'] || '0');
    for (let i = 0; i < Math.ceil(n / 2); i++) {
      const x = pickTeam(), y = pickTeam();
      const s = (seed + i * 104729) >>> 0;
      // 同じ組み合わせで左右を入れ替える(パーティの強さの差を打ち消す)
      games.push({id: 2 * i, pair: i, seed: s, team1: strip(x.t), team2: strip(y.t), pol1: 'A', pol2: 'B', temp, eps: 0, pvTemp: pv, record: false, t1: x.name, t2: y.name});
      games.push({id: 2 * i + 1, pair: i, seed: s, team1: strip(y.t), team2: strip(x.t), pol1: 'B', pol2: 'A', temp, eps: 0, pvTemp: pv, record: false, t1: y.name, t2: x.name});
    }
    const by = Array.from({length: nW}, () => []);
    games.forEach((g, i) => by[Math.floor(i / 2) % nW].push(g));
    const res = await runWorkers({app: appDir, ps: psDir, format, pool, policies, polIndex: {A: 0, B: 1}, cols, out: null, deadline, maxTurns: 300, quietErrors: true, verbose: true}, by);
    const all = res.flatMap(r => r.results);
    let wA = 0, n2 = 0, wUser = 0, nUser = 0;
    for (const r of all) {
      const a = r.pol1 === 'A' ? r.win1 : 1 - r.win1;
      wA += a; n2++;
      const aTeam = r.pol1 === 'A' ? r.t1 : r.t2;
      if (aTeam === 'user') { wUser += a; nUser++; }
    }
    const p = wA / Math.max(1, n2), se = Math.sqrt(p * (1 - p) / Math.max(1, n2));
    const summary = {mode, games: n2, winA: +p.toFixed(4), se: +se.toFixed(4), draws: all.filter(r => r.win1 === 0.5).length,
      winAWithUserTeam: nUser ? +(wUser / nUser).toFixed(4) : null, userGames: nUser, seconds: Math.round((Date.now() - t0) / 1000),
      errors: res.reduce((a, r) => a + r.errors, 0), badChoices: res.reduce((a, r) => a + r.badChoices, 0), a: pa, b: pb};
    console.log(JSON.stringify(summary));
    if (A.out) { fs.mkdirSync(path.dirname(path.resolve(A.out)), {recursive: true}); fs.writeFileSync(A.out, JSON.stringify(summary, null, 1)); }
    return;
  }
  // ロールアウトのデータ集め(rollout): --policy の方針どうしで試合を進め、ときどき止まって候補ごとに最後まで打つ。
  //   --k 1つの候補を打つ回数(4)、--ps-rate 判断の場面で止まる割合(0.15)、--max-dec 1試合で止まる回数の上限(2)
  if (mode === 'rollout') {
    const pol = Object.assign({name: 'self'}, jsonArg(A.policy, {q: 'app'}));
    const games = [];
    for (let i = 0; i < 200000; i++) {
      const a = pickTeam(), b = pickTeam(), swap = rng() < 0.5;
      games.push({id: i, seed: (seed + i * 7919) >>> 0, team1: swap ? b.t : a.t, team2: swap ? a.t : b.t, pol1: 'self', pol2: 'self',
        temp: parseFloat(A.temp || '0.5'), eps: parseFloat(A.eps || '0.03'), pvTemp: parseFloat(A['pv-temp'] || '1'),
        K: parseInt(A.k || '4', 10), pS: parseFloat(A['ps-rate'] || '0.15'), maxDec: parseInt(A['max-dec'] || '2', 10)});
      if (!minutes && i + 1 >= parseInt(A.games || '50', 10)) break;
    }
    const by = Array.from({length: nW}, () => []);
    games.forEach((g, i) => by[i % nW].push(g));
    const out = A.out ? path.resolve(A.out) : null;
    if (out) fs.mkdirSync(path.dirname(out), {recursive: true});
    const res = await runWorkers({app: appDir, ps: psDir, format, pool, policies: {self: pol}, polIndex: {self: 0}, cols, out, deadline, maxTurns: 300, quietErrors: true, verbose: true, rollout: true, rolloutTurns: parseInt(A['rollout-turns'] || '60', 10)}, by);
    const summary = {mode, games: res.reduce((a, r) => a + r.games, 0), decisions: res.reduce((a, r) => a + r.decisions, 0), rows: res.reduce((a, r) => a + r.rows, 0),
      seconds: Math.round((Date.now() - t0) / 1000), errors: res.reduce((a, r) => a + r.errors, 0), badChoices: res.reduce((a, r) => a + r.badChoices, 0), policy: pol};
    console.log(JSON.stringify(summary));
    if (A.summary) fs.writeFileSync(A.summary, JSON.stringify(summary, null, 1));
    return;
  }
  // 対になった比べ方(paired): 同じパーティ・同じ乱数・同じ相手(C: 今の方針)で、A と B をそれぞれ戦わせ、1戦ごとの勝ち負けの差を見る。
  // A と B の判断が同じ試合は結果も同じなので差は0になり、小さな変更でも差を見分けやすい(arena は A と B を直接戦わせる)
  //   node selfplay/run.js paired --games 2000 --a '{...}' --b '{...}' --c '{...}'(c を省くと b と同じ)
  if (mode === 'paired') {
    // --a は1つの方針か、方針の配列(いくつかの候補を、同じ B の試合とまとめて比べる)
    const aj = jsonArg(A.a, {q: null}), aList = Array.isArray(aj) ? aj : [aj];
    const pb = Object.assign({name: 'B'}, jsonArg(A.b, {q: null}));
    const pc = Object.assign({name: 'C'}, A.c ? jsonArg(A.c, {q: null}) : jsonArg(A.b, {q: null}));
    const policies = {B: pb, C: pc}, polIndex = {B: 0, C: 1};
    aList.forEach((x, i) => { policies['A' + i] = Object.assign({name: 'A' + i}, x); polIndex['A' + i] = 2 + i; });
    const whos = aList.map((_, i) => 'A' + i).concat(['B']);
    const n = parseInt(A.games || '400', 10), games = [];
    const temp = parseFloat(A.temp || '0'), pv = parseFloat(A['pv-temp'] || '0');
    // 組(pair)の数: --games は、候補1つあたりの試合数(B の分と合わせて)。組1つで、候補ごとに 4 試合
    const nPair = Math.ceil(n / 8);
    for (let i = 0; i < nPair; i++) {
      const x = pickTeam(), y = pickTeam(), s0 = (seed + i * 104729) >>> 0;
      for (const [me, op] of [[x, y], [y, x]]) for (const side of ['p1', 'p2']) for (const who of whos) {
        const g = {id: games.length, pair: i, seed: s0, temp, eps: 0, pvTemp: pv, record: false, tag: `${me === x ? 'x' : 'y'}${side}`, side};
        if (side === 'p1') Object.assign(g, {team1: strip(me.t), team2: strip(op.t), pol1: who, pol2: 'C', t1: me.name, t2: op.name});
        else Object.assign(g, {team1: strip(op.t), team2: strip(me.t), pol1: 'C', pol2: who, t1: op.name, t2: me.name});
        games.push(g);
      }
    }
    const by = Array.from({length: nW}, () => []);
    games.forEach(g => by[g.pair % nW].push(g));
    const res = await runWorkers({app: appDir, ps: psDir, format, pool, policies, polIndex, cols, out: null, deadline, maxTurns: 300, quietErrors: true, verbose: true}, by);
    const all = res.flatMap(r => r.results);
    // 1つの組の中で、同じ場面(tag)の 候補 と B の結果の差
    const byKey = new Map();
    for (const r of all) {
      const who = r.pol1 === 'C' ? r.pol2 : r.pol1, w = r.pol1 === 'C' ? 1 - r.win1 : r.win1;
      const k = r.pair + ':' + r.tag, o = byKey.get(k) || {}; o[who] = w; byKey.set(k, o);
    }
    const cands = aList.map((spec, i) => {
      const who = 'A' + i, perPair = new Map();
      let nA = 0, sA = 0, sB = 0, changed = 0;
      for (const [k, o] of byKey) {
        if (o[who] == null || o.B == null) continue;
        const pr = k.split(':')[0], d = o[who] - o.B;
        perPair.set(pr, (perPair.get(pr) || []).concat(d)); nA++; sA += o[who]; sB += o.B; if (d !== 0) changed++;
      }
      // 組ごとに4試合そろったものだけ(時間切れで途中の組は使わない)
      const ds = [...perPair.values()].filter(v => v.length === 4).map(v => v.reduce((a, b) => a + b, 0) / 4);
      const m = ds.reduce((a, b) => a + b, 0) / Math.max(1, ds.length);
      const sd = Math.sqrt(ds.reduce((a, b) => a + (b - m) * (b - m), 0) / Math.max(1, ds.length - 1)), se = sd / Math.sqrt(Math.max(1, ds.length));
      return {spec, slots: nA, pairs: ds.length, winA: +(sA / Math.max(1, nA)).toFixed(4), winB: +(sB / Math.max(1, nA)).toFixed(4), diff: +m.toFixed(4), se: +se.toFixed(4), changedGames: changed};
    });
    const c0 = cands[0];
    const summary = Object.assign({mode, cands, seconds: Math.round((Date.now() - t0) / 1000), errors: res.reduce((a, r) => a + r.errors, 0), b: pb, c: pc},
      {slots: c0.slots, pairs: c0.pairs, winA: c0.winA, winB: c0.winB, diff: c0.diff, se: c0.se, changedGames: c0.changedGames, a: c0.spec});
    console.log(JSON.stringify(summary));
    if (A.out) { fs.mkdirSync(path.dirname(path.resolve(A.out)), {recursive: true}); fs.writeFileSync(A.out, JSON.stringify(summary, null, 1)); }
    return;
  }
  throw new Error('使い方: run.js play|arena|paired|rollout ...');
}

module.exports = {playBattle, battleStats, runWorkers, mulberry32, parseArgs};
if (!isMainThread) { if (workerData && workerData.games) workerMain(); }
else if (require.main === module) main().catch(e => { console.error(e); process.exit(1); });
