// 自分のパーティの分析: 上位勢などのパーティと何千戦も自己対戦して、
//  - 選出・先発・倒した数・倒された割合・技の使用率
//  - 苦手な相手(相手のパーティにいる/選出されたときに勝率が下がるポケモン)
//  - 技・持ち物・能力ポイントを1か所だけ変えたパーティを、同じ相手・同じ乱数で戦わせて、勝率が上がる変更
// をまとめる。両方のボットは今の方針(採用中の勝率モデル)で、いちばん点の高い行動を選ぶ。
//
// 使い方(pipeline フォルダで):
//   node selfplay/analyze.js --team teams/my_team.txt --minutes 40 --out ../status/rl/team_report
'use strict';
const fs = require('fs');
const path = require('path');
const os = require('os');
const {runWorkers, mulberry32, parseArgs} = require('./run');
const {toId} = require('./tracker');

const STAT_JA = {hp: 'H', atk: 'A', def: 'B', spa: 'C', spd: 'D', spe: 'S'};

function teamFiles(dir) {
  return fs.existsSync(dir) ? fs.readdirSync(dir).filter(f => f.endsWith('.txt') && f !== 'sample_team.txt').map(f => path.join(dir, f)) : [];
}

async function main() {
  const A = parseArgs(process.argv.slice(2));
  if (A.render) { // 保存した結果(.json)から、まとめ(.md)だけ作り直す
    const env = require('./env'), app = env.loadApp(path.resolve(A.app || path.join(__dirname, '..', 'app'))), sim = env.loadSim(path.resolve(A.ps || path.join(__dirname, '..', '..', 'pokemon-showdown')));
    const R = JSON.parse(fs.readFileSync(A.render, 'utf8'));
    const team = sim.Teams.import(R.teamText || fs.readFileSync(path.join(__dirname, '..', 'teams', R.team), 'utf8'));
    fs.writeFileSync(A.render.replace(/\.json$/, '.md'), toMarkdown(R, app.D, team));
    return;
  }
  const root = path.resolve(__dirname, '..');
  const appDir = path.resolve(A.app || path.join(root, 'app'));
  const psDir = path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown'));
  const stateDir = path.resolve(A.state || path.join(root, '..', 'status', 'rl'));
  const env = require('./env');
  const app = env.loadApp(appDir);
  const sim = env.loadSim(psDir);
  const D = app.D, format = A.format || D.format;
  const nW = parseInt(A.workers || String(os.cpus().length), 10);
  const seed = parseInt(A.seed || '20261210', 10);
  const rng = mulberry32(seed);
  const t0 = Date.now();
  const minutes = parseFloat(A.minutes || '30');
  const left = () => minutes - (Date.now() - t0) / 60000;
  const teamPath = A.team || teamFiles(path.join(root, 'teams'))[0];
  if (!teamPath) { console.log('分析するパーティ(teams/*.txt)がありません'); return; }
  const mine = sim.Teams.import(fs.readFileSync(teamPath, 'utf8'));
  const validator = sim.TeamValidator.get(format);
  const probs = validator.validateTeam(mine);
  if (probs && probs.length) throw new Error('パーティがルールのチェックを通りません: ' + probs.join(' / '));
  const mySpecies = mine.map(s => toId(s.species));
  // パーティの役割(teams/<名前>.notes.json): 変えない持ち物・技、メガストーン持ちは1匹だけ選ぶか
  const notesPath = teamPath.replace(/\.txt$/, '.notes.json');
  const notes = fs.existsSync(notesPath) ? JSON.parse(fs.readFileSync(notesPath, 'utf8')) : {};
  const fixed = sp => new Set((notes.fixed || {})[sp] || []);
  const oneMega = notes.oneMega !== false;

  // 相手: 上位勢の6匹の組み合わせ(リプレイから)。なければ、よく使われるポケモンから
  const {TeamMaker} = require('./teams');
  const tm = new TeamMaker(app, sim, format, rng);
  let opps = tm.metaTeamsFromReplays((A.replays || '').split(',').filter(Boolean), parseInt(A['min-rating'] || '0', 10), 400);
  const fromReplays = opps.length;
  if (opps.length < 60) opps = opps.concat(tm.randomTeams(150 - opps.length));
  // 実際に当たった相手(アプリの戦績を pipeline/records に置いたもの)。人の相手なので重く(--record-weight 回ずつ)入れる
  const recTeams = tm.recordTeams(A.records || path.join(root, 'records'));
  const recStart = opps.length, recW = parseInt(A['record-weight'] || '3', 10);
  for (let k = 0; k < recW; k++) opps = opps.concat(recTeams);
  const isRec = i => i >= recStart;
  // 今の方針(採用中の勝率モデル)
  const qPath = path.join(stateDir, 'q.json'), rlPath = path.join(stateDir, 'rl.json');
  const rl = fs.existsSync(rlPath) ? JSON.parse(fs.readFileSync(rlPath, 'utf8')) : {};
  // 重みが0なら勝率モデルは使わない。行動の差のモデル(adv.json)を採用していれば入れる(毎晩の自己対戦と同じ方針)
  const pol = fs.existsSync(qPath) && (rl.w || 0) > 0 ? {name: 'C', q: qPath, qw: rl.w} : {name: 'C', q: null};
  const advPath = path.join(stateDir, 'adv.json');
  if (fs.existsSync(advPath)) { const aw = JSON.parse(fs.readFileSync(advPath, 'utf8')).w || 0; if (aw > 0) Object.assign(pol, {adv: advPath, aw}); }
  // 自分の側の方針(メガストーン持ちは1匹だけ選ぶ、など)。M は「メガ2匹の選出も許す」比べ用
  const polMe = Object.assign({}, pol, {name: 'ME', oneMega});
  const polAlt = Object.assign({}, pol, {name: 'ALT', oneMega: !oneMega});
  console.log(`パーティ ${path.basename(teamPath)} / 相手 ${opps.length}(リプレイから ${fromReplays}・実際に当たった相手 ${recTeams.length})/ 勝率モデル v${rl.version || 0}`);

  // 試合の組み合わせ: 相手のパーティ × 左右。どの変更も同じ組み合わせ・同じ乱数で戦わせる
  const pairs = [];
  for (let i = 0; i < 60000; i++) pairs.push({opp: i % opps.length, seed: (seed * 31 + i * 104729) >>> 0});
  for (let i = pairs.length - 1; i > 0; i--) { const j = Math.floor(rng() * (i + 1)); [pairs[i], pairs[j]] = [pairs[j], pairs[i]]; }
  const variants = {};
  const pool = {opp: opps, var: []};
  const varIdx = {};
  const extraPol = {};
  const addVariant = (key, label, team, kind, pol) => { varIdx[key] = pool.var.length; pool.var.push(team); variants[key] = {label, team, kind, pol: pol || 'ME'}; };
  addVariant('base', '今のパーティ', mine);

  const play = async (keys, from, to, budgetMin) => {
    const games = [];
    // 時間切れのときにどの変更も同じくらい戦えているように、組み合わせごとに全部の変更を並べる
    for (let i = from; i < to; i++) for (const k of keys) {
      const pr = pairs[i];
      const pm = variants[k].pol;
      games.push({id: games.length, tag: k, pair: i, seed: pr.seed, team1: ['var', varIdx[k]], team2: ['opp', pr.opp], pol1: pm, pol2: 'C', temp: 0, eps: 0, pvTemp: 0, record: false, stats: true, side: 'p1'});
      games.push({id: games.length, tag: k, pair: i, seed: pr.seed, team1: ['opp', pr.opp], team2: ['var', varIdx[k]], pol1: 'C', pol2: pm, temp: 0, eps: 0, pvTemp: 0, record: false, stats: true, side: 'p2'});
    }
    const by = Array.from({length: nW}, () => []);
    games.forEach((g, i) => by[Math.floor(i / 2) % nW].push(g));
    const pols = Object.assign({C: pol, ME: polMe, ALT: polAlt}, extraPol), pidx = Object.fromEntries(Object.keys(pols).map((k, i) => [k, i]));
    const res = await runWorkers({app: appDir, ps: psDir, format, pool, policies: pols, polIndex: pidx, cols: [], out: null,
      deadline: budgetMin > 0 ? Date.now() + budgetMin * 60000 : 0, maxTurns: 300, quietErrors: true}, by);
    return res.flatMap(r => r.results);
  };

  // ---- 1. 今のパーティを多めに戦わせて、中身をまとめる ----
  const nBase = parseInt(A['base-pairs'] || '1500', 10);
  const baseRes = await playTagged(play, ['base'], 0, nBase, Math.max(1, left() * 0.3));
  const S = summarize(baseRes, D, mySpecies, r => pairs[r.pair].opp);
  {
    const rr = baseRes.filter(r => isRec(pairs[r.pair].opp));
    if (rr.length) S.rec = {n: rr.length, teams: recTeams.length, win: +(rr.reduce((a, r) => a + r.win, 0) / rr.length).toFixed(4)};
  }
  console.log(`今のパーティ: ${baseRes.length}戦 勝率 ${(S.win * 100).toFixed(1)}%${S.rec ? `(実際に当たった相手 ${(S.rec.win * 100).toFixed(1)}%・${S.rec.n}戦)` : ''}`);
  // アプリの選出(自分のパーティ専用の選出の勝率モデル)で選んだときの勝率も(パーティが同じときだけ使える)
  if (app.D.pick && A['pick-check'] !== '0' && left() > 6) {
    const polPick = Object.assign({}, polMe, {name: 'PK', pick: 'app'});
    variants.__pick = {label: 'アプリの選出(選出の勝率モデル)', team: mine, kind: 'pick', pol: 'PK'};
    varIdx.__pick = varIdx.base;
    extraPol.PK = polPick;
    const rp = await playTagged(play, ['__pick'], 0, Math.min(nBase, parseInt(A['pick-pairs'] || '600', 10)), Math.max(1, left() * 0.08));
    const c = pairedDiff(rp, winsByPair(baseRes));
    S.pickModel = {n: c.n, win: c.win, diff: c.diff, se: c.se};
    delete variants.__pick;
    console.log(`アプリの選出で選んだとき: 勝率 ${(c.win * 100).toFixed(1)}%(今の分析の選び方との差 ${(c.diff * 100).toFixed(1)} ± ${(c.se * 100).toFixed(1)})`);
  }

  if (A.merge) {
    const R = JSON.parse(fs.readFileSync(A.merge, 'utf8'));
    Object.assign(R, {summary: S, games: baseRes.length});
    fs.writeFileSync(A.merge, JSON.stringify(R, null, 1));
    fs.writeFileSync(A.merge.replace(/\.json$/, '.md'), toMarkdown(R, D, mine));
    console.log('計算し直しました: ' + A.merge);
    return;
  }
  // ---- 2. 1か所だけ変えたパーティを作る ----
  if (mine.filter(s => { const it = D.items[toId(s.item)]; return it && it.mega; }).length >= 2)
    addVariant('rule:mega', oneMega ? '選出: メガストーン持ちを2匹選ぶことも許す' : '選出: メガストーン持ちは1匹だけにする', mine, 'rule', 'ALT');
  const used = new Set(mine.map(s => toId(s.item)));
  mine.forEach((set, i) => {
    const sid = mySpecies[i], base = (D.species[sid] || {}).base || sid, u = (D.usage || {})[base], sd = D.species[base] || {};
    const pool2 = new Set(sd.pool || []);
    const mv = S.mons[sid] ? S.mons[sid].moves : {};
    const cur = set.moves.map(toId);
    // いちばん使われなかった技を、上位勢がよく使う技(同じ持ち物のポケモンが使っていたもの)に入れ替える
    // 役割で決めている技と、交代読みの技(とんぼがえり・クイックターンなど。ボットは読みが苦手)は入れ替えない
    const fx = fixed(sid);
    const canSwap = cur.filter(m => !fx.has(m) && !(D.moves[m] && D.moves[m].selfSwitch));
    const worst = canSwap.slice().sort((a, b) => (mv[a] || 0) - (mv[b] || 0))[0];
    const myItem = toId(set.item), mf = tm.megaFormOf(base, myItem), body = mf || sd;
    const offCat = body.bs && body.bs.atk >= body.bs.spa ? 'Physical' : 'Special';
    const obs = ((tm.obs || {})[base] || []).filter(o => o.item === myItem);
    const cnt = {}; for (const o of obs) for (const m of o.moves) cnt[m] = (cnt[m] || 0) + 1;
    const ranked = Object.entries(cnt).sort((a, b) => b[1] - a[1]).map(x => x[0]).concat(u ? u.moves.map(x => x[0]) : []);
    const alts = worst ? [...new Set(ranked)].filter(m => !cur.includes(m) && D.moves[m] && (!pool2.size || pool2.has(m)) && (!mf || D.moves[m].cat === 'Status' || D.moves[m].cat === offCat)).slice(0, 3) : [];
    for (const m of alts) {
      const t = JSON.parse(JSON.stringify(mine));
      t[i].moves = t[i].moves.map(x => (toId(x) === worst ? D.moves[m].en : x));
      addVariant(`mv:${sid}:${worst}>${m}`, `${D.species[sid].ja}: ${D.moves[worst] ? D.moves[worst].ja : worst} → ${D.moves[m].ja}`, t, 'move');
    }
    // 持ち物(ほかの5匹と重ならないもの)
    const curIt = toId(set.item);
    const its = fx.has(curIt) ? [] : (u ? u.items.map(x => x[0]) : []).filter(it => it !== curIt && !used.has(it) && D.items[it] && !(D.items[it].mega && !D.items[it].mega.some(x => (D.species[x] || {}).base === base))).slice(0, 2);
    for (const it of its) {
      const t = JSON.parse(JSON.stringify(mine));
      t[i].item = D.items[it].en;
      addVariant(`it:${sid}:${curIt}>${it}`, `${D.species[sid].ja}: ${D.items[curIt] ? D.items[curIt].ja : curIt} → ${D.items[it].ja}`, t, 'item');
    }
    // 能力ポイント: 攻撃に使う能力を32まで振り切る / 素早さに32振る
    const ev = Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs);
    const phys = cur.filter(m => D.moves[m] && D.moves[m].cat === 'Physical').length, spc = cur.filter(m => D.moves[m] && D.moves[m].cat === 'Special').length;
    // どちらで攻撃するポケモンか: 今振っている方(同じなら性格、それも同じなら威力の合計が大きい方)。
    // 技の数だけで決めると、アシレーヌ(特殊技2つ・アクアジェットとクイックターン)を物理と見てしまう
    const nat = D.natures[toId(set.nature)] || {};
    const bpOf = c => cur.filter(m => D.moves[m] && D.moves[m].cat === c).reduce((a, m) => a + (D.moves[m].bp || 0), 0);
    const off = ev.atk !== ev.spa ? (ev.atk > ev.spa ? 'atk' : 'spa') : nat.plus === 'atk' ? 'atk' : nat.plus === 'spa' ? 'spa' : (bpOf('Physical') >= bpOf('Special') ? 'atk' : 'spa');
    const reshape = (want, label) => {
      const e = Object.assign({}, ev);
      let need = 32 - e[want];
      if (need <= 0) return;
      e[want] = 32;
      for (const st of ['def', 'spd', 'hp', off === 'atk' ? 'spa' : 'atk', 'spe']) { if (st === want || need <= 0) continue; const take = Math.min(e[st], need); e[st] -= take; need -= take; }
      if (need > 0) return;
      const t = JSON.parse(JSON.stringify(mine));
      t[i].evs = e;
      const fmt = o => Object.entries(o).filter(([, v]) => v).map(([k, v]) => STAT_JA[k] + v).join(' ');
      addVariant(`ev:${sid}:${want}`, `${D.species[sid].ja}: ${label}(${fmt(ev)} → ${fmt(e)})`, t, 'ev');
    };
    reshape(off, off === 'atk' ? 'こうげきに振り切る' : 'とくこうに振り切る');
    reshape('spe', 'すばやさに振り切る');
  });
  // ポケモンの入れ替え: いちばん選ばれなかったポケモン(役割を決めているポケモンは除く)を、よく使われるポケモンに入れ替える。
  // 入れ替え先は、使用率の上位からパーティにいない種族(持ち物はほかの5匹と重ならないもの。メガストーンは持たせない)
  {
    const fixedSp = new Set(Object.keys(notes.fixed || {}));
    const order = mySpecies.map((sp, i) => ({sp, i, b: S.mons[sp] ? S.mons[sp].brought : 0})).filter(x => !fixedSp.has(x.sp)).sort((a, b) => a.b - b.b);
    const out = order[0];
    const nSwap = parseInt(A.swaps || '4', 10);
    if (out && nSwap > 0) {
      const have = new Set(mySpecies.map(x => (D.species[x] || {}).base || x));
      const stones = new Set(Object.keys(D.items).filter(k => D.items[k].mega));
      const others = new Set(mine.filter((_, j) => j !== out.i).map(x => toId(x.item)).concat([...stones]));
      let cands = Object.entries(D.usage || {}).filter(([b, u]) => !have.has(b) && D.species[b] && !D.species[b].mega && !D.species[b].battleOnly)
        .sort((a, b) => (a[1].rank || 999) - (b[1].rank || 999) || b[1].n - a[1].n).map(x => x[0]);
      // 使用率の上位30匹のうち、苦手な相手(勝率の低い順に6匹。3つ以上のパーティ・40戦以上)に1対1で勝てるものを先に試す
      try {
        const Analysis = require(path.join(root, '..', 'docs', 'analysis.js'));
        const AN = new Analysis(D, app.CF, app.K);
        const threats = Object.entries(S.opp).filter(([, o]) => o.n >= 40 && o.teams.length >= 3).sort((a, b) => a[1].win / a[1].n - b[1].win / b[1].n).slice(0, 6);
        if (threats.length) {
          const os = threats.map(([sp, o]) => ({o: AN.oppSide(sp), w: 1 - o.win / o.n}));
          const scoreOf = b => {
            const set = tm.buildSet(b, others); if (!set) return -1;
            const mf = tm.megaFormOf(b, toId(set.item));
            const me = AN.mySide([{species: b, item: toId(set.item), ability: toId(set.ability), nature: toId(set.nature) || 'serious',
              sp: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs), moves: set.moves.map(toId), mega: mf ? Object.keys(D.species).find(id => D.species[id] === mf) : null}])[0];
            return os.reduce((a, x) => a + x.w * AN.duel(me, x.o).win, 0);
          };
          const top30 = cands.slice(0, 30).map(b => ({b, sc: scoreOf(b)})).filter(x => x.sc >= 0);
          top30.sort((a, b) => b.sc - a.sc);
          cands = top30.map(x => x.b).concat(cands.filter(b => !top30.some(x => x.b === b)));
          console.log(`入れ替え候補(苦手な相手 ${threats.map(([sp]) => D.species[sp].ja).join('・')} に強い順): ${top30.slice(0, 6).map(x => D.species[x.b].ja + ' ' + x.sc.toFixed(2)).join('、')}`);
        }
      } catch (e) { console.log('入れ替え候補の並べ替えはできませんでした:', e.message); }
      let added = 0;
      for (const b of cands) {
        if (added >= nSwap) break;
        let set = tm.buildSet(b, others); if (!set) continue;
        // こだわり系の持ち物に変化技(りゅうのまい・はねやすめなど)は合わないので、こだわり系以外で組み直す
        const isChoice = x => ['choiceband', 'choicespecs', 'choicescarf'].includes(toId(x.item));
        if (isChoice(set) && set.moves.some(m => (D.moves[toId(m)] || {}).cat === 'Status')) {
          const s2 = tm.buildSet(b, new Set([...others, 'choiceband', 'choicespecs', 'choicescarf']));
          if (s2) set = s2;
        }
        const t = JSON.parse(JSON.stringify(mine)); t[out.i] = set;
        if ((validator.validateTeam(JSON.parse(JSON.stringify(t))) || []).length) continue;
        addVariant(`sw:${out.sp}>${b}`, `入れ替え: ${D.species[out.sp].ja} → ${D.species[b].ja}(${D.items[toId(set.item)] ? D.items[toId(set.item)].ja : 'もちものなし'}・${set.moves.map(m => (D.moves[toId(m)] || {}).ja || m).join('・')})`, t, 'swap');
        added++;
      }
    }
  }
  // 素早さのライン: よく使われる相手の、いちばん多い振り方の素早さを、能力ポイントを少し動かせば抜けるなら(耐久から回す)
  {
    const nat = (n, st) => { const x = D.natures[toId(n)] || {}; return x.plus === st && x.minus !== st ? 1.1 : x.minus === st && x.plus !== st ? 0.9 : 1; };
    const speOf = (sid, n, v) => Math.floor(nat(n, 'spe') * ((D.species[sid] || {bs: {spe: 0}}).bs.spe + v + 20));
    // 相手の素早さ(使用率の上位40種族、メガシンカ後も)。重みは使用率
    const tiers = new Map();
    for (const [b, u] of Object.entries(D.usage || {}).filter(([, u]) => (u.rank || 999) <= 40)) {
      for (const k of (D.sets || {})[b] || []) {
        const form = k.mega || b, sp0 = k.spreads && k.spreads[0]; if (!sp0 || !D.species[form]) continue;
        const v = speOf(form, sp0[0], sp0[1][5]), w = k.n / Math.max(1, u.n) * (u.n || 1);
        const cur = tiers.get(v) || {w: 0, who: []}; cur.w += w; if (cur.who.length < 2 && !cur.who.includes(form)) cur.who.push(form); tiers.set(v, cur);
      }
    }
    mine.forEach((set, i) => {
      const sid = mySpecies[i], base = (D.species[sid] || {}).base || sid, mf = tm.megaFormOf(base, toId(set.item));
      const form = mf ? Object.keys(D.species).find(id => D.species[id] === mf) : sid;
      const ev = Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, set.evs);
      const now = speOf(form, set.nature, ev.spe), max = speOf(form, set.nature, 32);
      if (max <= now) return;
      // 今より速く、能力ポイントで届く素早さのうち、いちばん多い相手のライン(同じ速さは抜けないので +1)
      const reach = [...tiers.entries()].filter(([v]) => v >= now && v + 1 <= max).sort((a, b) => b[1].w - a[1].w)[0];
      if (!reach) return;
      const target = reach[0] + 1;
      let need = 0; while (ev.spe + need <= 32 && speOf(form, set.nature, ev.spe + need) < target) need++;
      if (need < 2 || ev.spe + need > 32) return;
      const e = Object.assign({}, ev); e.spe += need;
      let left = need;
      for (const st of ['def', 'spd', 'hp']) { const take = Math.min(e[st], left); e[st] -= take; left -= take; }
      if (left > 0) return;
      const t = JSON.parse(JSON.stringify(mine)); t[i].evs = e;
      const who = reach[1].who.map(x => D.species[x].ja).join('・');
      addVariant(`spd:${sid}:${target}`, `${D.species[sid].ja}: すばやさ ${now}→${speOf(form, set.nature, e.spe)}(${who}の${reach[0]}抜き。耐久から${need})`, t, 'ev');
    });
  }
  // ルールに合わないものは外す
  for (const k of Object.keys(variants)) {
    if (k === 'base') continue;
    const p2 = validator.validateTeam(JSON.parse(JSON.stringify(variants[k].team)));
    if (p2 && p2.length) delete variants[k];
  }
  const vkeys = Object.keys(variants).filter(k => k !== 'base');
  console.log(`試す変更 ${vkeys.length} 個`);
  if (A.list) { for (const k of vkeys) console.log(`  ${k}: ${variants[k].label}`); return; }

  // ---- 3. 変更を、今のパーティと同じ組み合わせで戦わせる(1段目: 全部を少しずつ) ----
  const n1 = Math.max(100, Math.min(parseInt(A['stage1-pairs'] || '600', 10), nBase));
  const est1 = Math.max(1, left() * 0.55);
  const r1 = await playTagged(play, vkeys, 0, n1, est1);
  const baseByPair = winsByPair(baseRes);
  const cmp1 = vkeys.map(k => Object.assign({key: k}, pairedDiff(r1.filter(r => r.tag === k), baseByPair)));
  cmp1.sort((a, b) => b.diff - a.diff);
  // ---- 4. よさそうな変更を、別の組み合わせでもう一度(選んだときの運を打ち消す) ----
  const top = cmp1.filter(c => c.n >= 100 && c.diff > 0).slice(0, parseInt(A.top || '4', 10)).map(c => c.key);
  let cmp2 = [];
  if (top.length && left() > 1) {
    const from = nBase, to = nBase + parseInt(A['stage2-pairs'] || '1500', 10);
    const r2 = await playTagged(play, ['base'].concat(top), from, to, Math.max(1, left() - 0.5));
    const b2 = winsByPair(r2.filter(r => r.tag === 'base'));
    cmp2 = top.map(k => Object.assign({key: k}, pairedDiff(r2.filter(r => r.tag === k), b2)));
  }
  // ---- まとめ ----
  const report = {fixed: notes.fixed || {}, oneMega, date: new Date(Date.now() + 9 * 3600e3).toISOString().slice(0, 16).replace('T', ' '), team: path.basename(teamPath), format,
    policyVersion: rl.version || 0, opponents: opps.length, opponentsFromReplays: fromReplays, games: baseRes.length, summary: S,
    stage1: cmp1.map(c => Object.assign({label: variants[c.key].label, kind: variants[c.key].kind}, c)),
    stage2: cmp2.map(c => Object.assign({label: variants[c.key].label, kind: variants[c.key].kind}, c)), seconds: Math.round((Date.now() - t0) / 1000)};
  const out = A.out || path.join(stateDir, 'team_report');
  fs.mkdirSync(path.dirname(out), {recursive: true});
  // 毎晩の勝率の移り変わり(同じパーティのときだけつなげる)
  let prev = null;
  try { prev = JSON.parse(fs.readFileSync(out + '.json', 'utf8')); } catch (e) { prev = null; }
  const hist = prev && prev.team === report.team && prev.teamText === fs.readFileSync(teamPath, 'utf8') ? (prev.history || []) : [];
  report.teamText = fs.readFileSync(teamPath, 'utf8');
  report.history = hist.concat([{date: report.date, win: +S.win.toFixed(4), games: baseRes.length, policyVersion: report.policyVersion}]).slice(-30);
  // 夜ごとの結果を積み上げる: 同じ変更(同じキー)の、その晩のいちばん多く戦った結果を残し、
  // これまでの晩の結果を合わせた差(誤差の小さい晩ほど重く)を出す。1晩では差がはっきりしない変更も、続けて良ければ分かる
  const vh = prev && prev.team === report.team && prev.teamText === report.teamText ? (prev.variantHistory || {}) : {};
  const tonight = {};
  for (const c of report.stage1.concat(report.stage2)) if (c.n && c.se > 0 && (!tonight[c.key] || c.n > tonight[c.key].n)) tonight[c.key] = c;
  for (const [k, c] of Object.entries(tonight)) vh[k] = (vh[k] || []).filter(x => x.date !== report.date).concat([{date: report.date, diff: c.diff, se: c.se, n: c.n}]).slice(-10);
  report.variantHistory = vh;
  // 比べた数に合わせた「はっきり」の線(両側5%を比べた数で割る)
  report.zGood = +zFor(Math.max(1, report.stage2.length)).toFixed(3);
  report.pooled = Object.entries(vh).filter(([k, L]) => L.length >= 2 && variants[k]).map(([k, L]) => {
    const W = L.reduce((a, x) => a + 1 / (x.se * x.se), 0), d = L.reduce((a, x) => a + x.diff / (x.se * x.se), 0) / W;
    return {key: k, label: variants[k].label, kind: variants[k].kind, nights: L.length, n: L.reduce((a, x) => a + x.n, 0), diff: +d.toFixed(4), se: +(1 / Math.sqrt(W)).toFixed(4)};
  }).sort((a, b) => b.diff / b.se - a.diff / a.se);
  report.zPooled = +zFor(Math.max(1, report.pooled.length)).toFixed(3);
  fs.writeFileSync(out + '.json', JSON.stringify(report, null, 1));
  fs.writeFileSync(out + '.md', toMarkdown(report, D, mine));
  console.log(`保存: ${out}.md(${report.seconds}秒)`);
}

// 結果に「自分(変更したパーティ)が勝ったか」「自分側の中身」を付ける
async function playTagged(play, keys, from, to, budget) {
  const res = await play(keys, from, to, budget);
  return res.map(r => Object.assign(r, {mine: r.side, win: r.side === 'p1' ? r.win1 : 1 - r.win1}));
}

function winsByPair(rs) {
  const m = new Map();
  for (const r of rs) { const k = `${r.pair}:${r.mine}`; m.set(k, r.win); }
  return m;
}
function pairedDiff(rs, base) {
  const d = [];
  let w = 0;
  for (const r of rs) { const b = base.get(`${r.pair}:${r.mine}`); if (b === undefined) continue; d.push(r.win - b); w += r.win; }
  const n = d.length;
  if (!n) return {n: 0, diff: 0, se: 1, win: 0};
  const mean = d.reduce((a, b) => a + b, 0) / n;
  const sd = Math.sqrt(d.reduce((a, b) => a + (b - mean) ** 2, 0) / Math.max(1, n - 1));
  return {n, diff: +mean.toFixed(4), se: +(sd / Math.sqrt(n)).toFixed(4), win: +(w / n).toFixed(4)};
}

function summarize(rs, D, mySpecies, oppOf) {
  const S = {n: rs.length, win: 0, mons: {}, opp: {}, oppTeam: {}, turns: 0};
  const baseOf = s => (D.species[s] || {}).base || s;
  for (const sp of mySpecies) S.mons[sp] = {brought: 0, lead: 0, winBrought: 0, kos: 0, fainted: 0, mega: 0, moves: {}};
  for (const r of rs) {
    S.win += r.win; S.turns += r.turns;
    const st = r.stats; if (!st) continue;
    const me = st[r.mine], op = st[r.mine === 'p1' ? 'p2' : 'p1'];
    for (const s0 of me.brought) {
      const s = mySpecies.find(x => baseOf(x) === baseOf(s0)) || s0; const m = S.mons[s]; if (!m) continue;
      m.brought++; m.winBrought += r.win;
      if (baseOf(me.lead) === baseOf(s)) m.lead++;
    }
    for (const [s0, k] of Object.entries(me.kos)) { const s = mySpecies.find(x => baseOf(x) === baseOf(s0)); if (s) S.mons[s].kos += k; }
    for (const s0 of me.fainted) { const s = mySpecies.find(x => baseOf(x) === baseOf(s0)); if (s) S.mons[s].fainted++; }
    if (me.mega) { const s = mySpecies.find(x => baseOf(x) === baseOf(me.mega)); if (s) S.mons[s].mega++; }
    for (const [s0, mv] of Object.entries(me.moves)) {
      const s = mySpecies.find(x => baseOf(x) === baseOf(s0)); if (!s) continue;
      for (const [k, c] of Object.entries(mv)) S.mons[s].moves[k] = (S.mons[s].moves[k] || 0) + c;
    }
    for (const s0 of new Set(op.brought.map(baseOf))) { const o = S.opp[s0] = S.opp[s0] || {n: 0, win: 0, teams: []}; o.n++; o.win += r.win; if (oppOf && !o.teams.includes(oppOf(r))) o.teams.push(oppOf(r)); }
  }
  S.win /= Math.max(1, rs.length); S.turns /= Math.max(1, rs.length);
  return S;
}

function toMarkdown(R, D, mine) {
  const S = R.summary, pc = x => (x * 100).toFixed(1) + '%', sn = s => (D.species[s] || {}).ja || s, mn = m => (D.moves[m] || {}).ja || m;
  const L = [];
  L.push(`# パーティの分析(自己対戦)`, '', `${R.date} 更新 ・ ${R.team} ・ 勝率モデル v${R.policyVersion}`, '');
  if (R.oneMega) L.push('選出はメガストーン持ちを1匹だけにしています(notes の oneMega)。', '');
  L.push(`Showdownの対戦に出てきたパーティ ${R.opponents} 種類(リプレイの選出画面から ${R.opponentsFromReplays} 種類)と、左右を入れ替えて **${R.games}戦**。`,
    `両方とも今のアプリと同じ判断(いちばん点の高い行動)をするボットです。人との対戦の勝率とは違います。相手の型は全プレイヤーの使用率(持ち物・技・振り方)から作ったものです。`, '');
  L.push(`## まとめ`, '', `- 勝率: **${pc(S.win)}**(誤差 ±${pc(1.96 * Math.sqrt(S.win * (1 - S.win) / Math.max(1, S.n)))})`, `- 1試合の平均ターン数: ${S.turns.toFixed(1)}`);
  if ((R.history || []).length > 1) L.push(`- これまでの勝率: ${R.history.map(h => `${h.date.slice(5, 10)} ${pc(h.win)}`).join(' → ')}`);
  L.push('');
  // いくつも比べると、たまたま良く見えるものが出るので、比べた数(m)に合わせて「はっきり」の線を上げる(ボンフェローニ)
  const zG = R.zGood || 1.96;
  const good = (R.stage2 || []).filter(c => c.diff - zG * c.se > 0).sort((a, b) => b.diff - a.diff);
  const maybe = (R.stage2 || []).filter(c => c.diff > 0 && c.diff - zG * c.se <= 0).sort((a, b) => b.diff - a.diff);
  if (S.rec) L.push(`- 実際に当たった相手(戦績の ${S.rec.teams} パーティ)との勝率: **${pc(S.rec.win)}**(${S.rec.n}戦)`);
  if (S.pickModel) L.push(`- アプリの選出(選出の勝率モデル)で選んだときの勝率: **${pc(S.pickModel.win)}**(この分析の選び方との差 ${(S.pickModel.diff * 100).toFixed(1)} ±${(1.96 * S.pickModel.se * 100).toFixed(1)}ポイント・${S.pickModel.n}戦)`);
  if (S.rec || S.pickModel) L.push('');
  const pooled = (R.pooled || []).filter(c => c.diff > 0).slice(0, 6);
  if (pooled.length) {
    L.push(`## これまでの夜を合わせると`, '', '同じ変更を2晩以上試したものは、晩ごとの結果を合わせています(誤差の小さい晩ほど重く)。', '');
    const zP = R.zPooled || 1.96;
    for (const c of pooled) L.push(`- ${c.diff - zP * c.se > 0 ? '**' + c.label + '**' : c.label}: ${c.diff >= 0 ? '+' : ''}${(c.diff * 100).toFixed(1)}ポイント(±${(1.96 * c.se * 100).toFixed(1)}、${c.nights}晩・${c.n}戦)${c.diff - zP * c.se > 0 ? ' ← 続けて良い' : ''}`);
    L.push('');
  }
  L.push(`## 改善点の候補`, '');
  if (good.length) for (const c of good) L.push(`- **${c.label}**: 勝率 **+${(c.diff * 100).toFixed(1)}ポイント**(±${(1.96 * c.se * 100).toFixed(1)}、${c.n}戦で確かめ)`);
  else L.push('- はっきり勝率が上がる変更は、今回は見つかりませんでした。');
  if (maybe.length) { L.push('', '良さそうだが、まだ差がはっきりしないもの:'); for (const c of maybe) L.push(`- ${c.label}: +${(c.diff * 100).toFixed(1)}ポイント(±${(1.96 * c.se * 100).toFixed(1)}、${c.n}戦)`); }
  const rest = (R.stage2 || []).filter(c => c.diff <= 0);
  if (rest.length) { L.push('', '確かめたら差がなかった・下がったもの:'); for (const c of rest) L.push(`- ${c.label}: ${(c.diff * 100).toFixed(1)}ポイント(±${(1.96 * c.se * 100).toFixed(1)}、${c.n}戦)`); }
  L.push('');
  L.push(`## 選出と活躍`, '', '| ポケモン | 選出率 | 先発率 | 選出したときの勝率 | 1試合で倒した数 | 倒された割合 |', '| --- | --- | --- | --- | --- | --- |');
  for (const [s, m] of Object.entries(S.mons)) {
    const b = Math.max(1, m.brought);
    L.push(`| ${sn(s)} | ${pc(m.brought / S.n)} | ${pc(m.lead / S.n)} | ${m.brought ? pc(m.winBrought / b) : '-'} | ${m.brought ? (m.kos / b).toFixed(2) : '-'} | ${m.brought ? pc(m.fainted / b) : '-'} |`);
  }
  L.push('', `## 技の使用率(選出されたときに使った回数の割合)`, '');
  mine.forEach(set => {
    const s = toId(set.species), m = S.mons[s]; if (!m) return;
    const tot = Object.values(m.moves).reduce((a, b) => a + b, 0) || 1;
    const fx = new Set((R.fixed || {})[s] || []);
    const parts = set.moves.map(x => { const k = toId(x), v = (m.moves[k] || 0) / tot, piv = D.moves[k] && D.moves[k].selfSwitch;
      return `${mn(k)} ${pc(v)}${fx.has(k) ? '(役割)' : piv ? '(交代読み)' : v < 0.05 ? ' ⚠️' : ''}`; });
    L.push(`- ${sn(s)}: ${parts.join(' / ')}`);
  });
  L.push('', '⚠️ は5%未満(ほとんど使われていない技)。(交代読み)の技は、相手の交代を読んで使う技で、ボットは読みが苦手なので少なく出ます。(役割)は teams の notes で決めている技(分析では変えません)。', '');
  // 1つのパーティとの相性だけで決まらないように、3種類以上のパーティで40戦以上のものだけ
  const opp = Object.entries(S.opp).filter(([, o]) => o.n >= 40 && (o.teams || []).length >= 3).map(([s, o]) => ({s, n: o.n, w: o.win / o.n, t: (o.teams || []).length})).sort((a, b) => a.w - b.w);
  L.push(`## 苦手な相手(相手が選出したときの勝率が低い順。3種類以上のパーティ・40戦以上)`, '', '| 相手のポケモン | 勝率 | 試合数 | パーティの数 |', '| --- | --- | --- | --- |');
  for (const o of opp.slice(0, 10)) L.push(`| ${sn(o.s)} | ${pc(o.w)} | ${o.n} | ${o.t} |`);
  L.push('', `得意な相手: ${opp.slice(-5).reverse().map(o => `${sn(o.s)} ${pc(o.w)}`).join('、')}`, '');
  L.push(`## 試した変更(1段目: 同じ相手・同じ乱数で ${R.stage1.length} 個)`, '', '| 変更 | 勝率の差 | 試合数 |', '| --- | --- | --- |');
  for (const c of R.stage1) L.push(c.n ? `| ${c.label} | ${c.diff >= 0 ? '+' : ''}${(c.diff * 100).toFixed(1)} ±${(1.96 * c.se * 100).toFixed(1)} | ${c.n} |` : `| ${c.label} | 時間切れで試せず | 0 |`);
  L.push('', '勝率の差は「同じ相手・同じ乱数で、今のパーティより何ポイント勝ったか」。± は95%の幅。1段目で良かったものを、別の組み合わせでもう一度確かめた結果が「改善点の候補」です。いくつも比べるとたまたま良く見えるものが出るので、「はっきり」「続けて良い」は、比べた数に合わせて線を上げています(' + `確かめ ${(R.zGood || 1.96).toFixed(2)}・積み上げ ${(R.zPooled || 1.96).toFixed(2)} 標準誤差` + ')。');
  return L.join('\n') + '\n';
}

// 標準正規分布で、両側 5%/m になる線(m: 比べた数)
function zFor(m) {
  const cdf = x => { const t = 1 / (1 + 0.2316419 * Math.abs(x)), d = 0.3989423 * Math.exp(-x * x / 2);
    const q = d * t * (0.3193815 + t * (-0.3565638 + t * (1.781478 + t * (-1.821256 + t * 1.330274)))); return x >= 0 ? 1 - q : q; };
  const target = 1 - 0.05 / (2 * m);
  let lo = 0, hi = 8;
  for (let i = 0; i < 60; i++) { const mid = (lo + hi) / 2; if (cdf(mid) < target) lo = mid; else hi = mid; }
  return (lo + hi) / 2;
}

main().catch(e => { console.error(e); process.exit(1); });
