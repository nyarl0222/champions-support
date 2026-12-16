// 「何発で倒せるか」(calcfeat.js の nhko)を、Showdownで実際に何回も戦わせた結果と比べる。
// 攻撃する側は毎ターン同じ技、受ける側は何もしない(はねる)。何ターン目に倒れたか(攻撃で倒れたか、ターンの終わりのダメージで倒れたか)を数え、
// アプリの「1回目までに倒す確率・2回目まで…」と、ばらつきの範囲(標準誤差の3倍 + 1%)に入るかを確かめる。
// 乱数・急所・命中・タスキ・がんじょう・ばけのかわ・マルチスケイル・オボン・たべのこし・半減きのみ・天気・状態異常・能力の下がる技などの場面を並べる。
//
//   node pipeline/tools/calc_ko_check.js --app <app> --ps <pokemon-showdown> [--n 400] [--show 30]
'use strict';
const path = require('path');
const A = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) A[k.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1'; }
const root = path.resolve(__dirname, '..');
const env = require(path.join(root, 'selfplay', 'env'));
const app = env.loadApp(path.resolve(A.app || path.join(root, 'app')));
const sim = env.loadSim(path.resolve(A.ps || path.join(root, '..', 'pokemon-showdown')));
const {D, CF} = app;
const FORMAT = D.format || 'gen9championsbssregmd';
const N = parseInt(A.n || '400', 10);
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
const ABEN = {}; for (const s of Object.values(D.species)) s.ab.forEach((a, i) => { ABEN[a] = s.abEn[i]; });
const SP0 = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0};
const has = (...ids) => ids.every(x => D.species[x] || D.moves[x] || D.items[x]);
const mkSet = (x, moves) => { const s = D.species[x.sid]; return {name: s.en, species: s.en, item: x.item ? D.items[x.item].en : '', ability: ABEN[x.ability || s.ab[0]] || s.abEn[0], moves,
  nature: D.natures[x.nature || 'serious'].en, evs: Object.assign({}, SP0, x.sp || {}), ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: ''}; };

// 場面: a(攻撃する側)・d(受ける側)・技・天気・フィールド・受ける側の状態異常・HP
const SC = [];
const add = (name, a, d, mid, o) => { if (has(a.sid, d.sid, mid) && (!a.item || has(a.item)) && (!d.item || has(d.item))) SC.push(Object.assign({name, a, d, mid}, o || {})); };
// 受ける側が毎ターン出す、何も起きない技(とつげきチョッキは変化技を出せないので、ねむっていない相手には失敗する ゆめくい)
const IDLE = x => x.item === 'assaultvest' ? 'Dream Eater' : 'Splash';
const atk = (sid, o) => Object.assign({sid, nature: 'adamant', sp: {atk: 32, spa: 32, spe: 32, hp: 2}}, o || {});
const bulk = (sid, o) => Object.assign({sid, nature: 'impish', sp: {hp: 32, def: 32, spd: 2}}, o || {});
add('ふつう(確定2発の近く)', atk('garchomp'), bulk('garchomp'), 'earthquake');
add('乱数1発', atk('garchomp', {item: 'choiceband'}), bulk('dragonite', {ability: 'innerfocus', nature: 'serious', sp: {hp: 2}}), 'stoneedge');
add('命中・急所(ストーンエッジ)', atk('garchomp'), bulk('dragonite', {ability: 'innerfocus', sp: {hp: 32, def: 32}}), 'stoneedge');
add('きあいのタスキ', atk('garchomp'), atk('garchomp', {item: 'focussash', nature: 'jolly'}), 'outrage');
add('がんじょう', atk('garchomp'), bulk('skarmory', {ability: 'sturdy', nature: 'careful', sp: {hp: 2}}), 'flamethrower');
add('マルチスケイル', atk('garchomp'), bulk('dragonite', {ability: 'multiscale'}), 'outrage');
add('ばけのかわ', atk('garchomp'), bulk('mimikyu', {ability: 'disguise', nature: 'jolly', sp: {hp: 2}}), 'ironhead');
add('オボンのみ', atk('garchomp'), bulk('garchomp', {item: 'sitrusberry'}), 'earthquake');
add('たべのこし', atk('garchomp'), bulk('garchomp', {item: 'leftovers'}), 'earthquake');
add('半減きのみ(ヤチェ)', atk('garchomp'), bulk('dragonite', {ability: 'innerfocus', item: 'yacheberry'}), 'icefang');
add('すなあらし', atk('garchomp'), bulk('primarina', {ability: 'torrent'}), 'earthquake', {weather: 'sandstorm'});
add('もうどく', atk('garchomp'), bulk('hippowdon', {ability: 'sandstream'}), 'earthquake', {status: 'tox', weatherOff: true});
add('やけど', atk('garchomp'), bulk('hippowdon', {ability: 'sandstream'}), 'earthquake', {status: 'brn', weatherOff: true});
add('りゅうせいぐん(とくこうが下がる)', atk('garchomp', {nature: 'modest'}), bulk('hippowdon', {ability: 'sandstream', sp: {hp: 32, spd: 32}}), 'dracometeor', {weatherOff: true});
add('じきゅうりょく', atk('garchomp'), bulk('archaludon', {ability: 'stamina', sp: {hp: 32}}), 'earthquake');
add('グラスフィールドの回復', atk('garchomp'), bulk('rillaboom', {ability: 'grassysurge'}), 'icefang');
add('はたきおとす(たべのこし)', atk('meowscarada'), bulk('hippowdon', {ability: 'sandstream', item: 'leftovers'}), 'knockoff', {weatherOff: true});
add('きあいのハチマキ', atk('garchomp'), atk('garchomp', {item: 'focusband', nature: 'jolly'}), 'outrage');
add('連続技とタスキ', atk('garchomp'), atk('garchomp', {item: 'focussash', nature: 'jolly'}), 'scaleshot');
add('とくぼうの高い相手(しおみず)', atk('primarina', {nature: 'modest'}), bulk('garchomp', {sp: {hp: 32, spd: 32}}), 'hydropump');
add('ポイズンヒール', atk('garchomp'), bulk('gliscor', {ability: 'poisonheal', item: 'toxicorb', sp: {hp: 32, def: 32}}), 'icefang', {status: 'tox'});
add('いのちのたまの攻撃', atk('garchomp', {item: 'lifeorb'}), bulk('garchomp'), 'earthquake');

// 第2回で足した場面: はたきおとす・きんちょうかん・連続技と、きのみ・特性
add('はたきおとす(オボンのみ: 食べる前に落とす)', atk('meowscarada', {item: 'choiceband'}), bulk('milotic', {ability: 'competitive', item: 'sitrusberry', sp: {hp: 32, def: 12}}), 'knockoff', {weatherOff: true});
add('きんちょうかん(オボンのみが食べられない)', atk('tyranitar', {ability: 'unnerve', item: 'choiceband'}), bulk('milotic', {ability: 'competitive', item: 'sitrusberry'}), 'crunch');
add('きんちょうかん(半減きのみも食べられない)', atk('tyranitar', {ability: 'unnerve'}), bulk('dragonite', {ability: 'innerfocus', item: 'chartiberry'}), 'stoneedge');
add('連続技とオボンのみ(途中で食べる)', atk('garchomp'), bulk('garchomp', {item: 'sitrusberry'}), 'scaleshot');
add('連続技とオボンのみ(スキルリンク)', atk('toucannon', {ability: 'skilllink'}), bulk('milotic', {item: 'sitrusberry', ability: 'competitive'}), 'rockblast');
add('連続技と半減きのみ(1回目だけ半減)', atk('toucannon', {ability: 'skilllink'}), bulk('dragonite', {ability: 'innerfocus', item: 'chartiberry'}), 'rockblast');
add('連続技とマルチスケイル(1回目だけ半減)', atk('toucannon', {ability: 'skilllink'}), bulk('dragonite', {ability: 'multiscale'}), 'rockblast');
add('連続技とばけのかわ', atk('garchomp'), bulk('mimikyu', {ability: 'disguise', nature: 'jolly', sp: {hp: 2}}), 'rockblast');
add('連続技とがんじょう', atk('garchomp'), bulk('skarmory', {ability: 'sturdy', nature: 'careful', sp: {hp: 2}}), 'rockblast');
add('連続技とじきゅうりょく', atk('garchomp'), bulk('archaludon', {ability: 'stamina', sp: {hp: 32}}), 'rockblast');
add('連続技とくだけるよろい', atk('garchomp'), bulk('skarmory', {ability: 'weakarmor', nature: 'careful', sp: {hp: 32}}), 'rockblast');
add('連続技とたべのこし', atk('toucannon', {ability: 'skilllink'}), bulk('milotic', {item: 'leftovers', ability: 'competitive'}), 'rockblast');
add('トリプルアクセル(1回ごとの命中)', atk('meowscarada'), bulk('garchomp', {item: 'leftovers'}), 'tripleaxel');
add('ドラゴンアローとタスキ', atk('dragapult'), atk('garchomp', {item: 'focussash', nature: 'jolly'}), 'dragondarts');
add('かたやぶりと がんじょう', atk('excadrill', {ability: 'moldbreaker'}), bulk('skarmory', {ability: 'sturdy', nature: 'careful', sp: {hp: 2}}), 'rockslide');
add('かたやぶりと マルチスケイル', atk('excadrill', {ability: 'moldbreaker'}), bulk('dragonite', {ability: 'multiscale'}), 'rockslide');
add('かたやぶりと ばけのかわ', atk('excadrill', {ability: 'moldbreaker'}), bulk('mimikyu', {ability: 'disguise', nature: 'jolly', sp: {hp: 2}}), 'ironhead');
add('きあいのタスキと すなあらし', atk('garchomp'), atk('meowscarada', {item: 'focussash', nature: 'jolly', ability: 'overgrow'}), 'outrage', {weather: 'sandstorm'});
add('がんじょうと やけど', atk('excadrill', {ability: 'sandrush'}), bulk('skarmory', {ability: 'sturdy', nature: 'careful', sp: {hp: 2}}), 'rockslide', {status: 'brn'});
add('オボンのみと やけど', atk('garchomp'), bulk('garchomp', {item: 'sitrusberry'}), 'earthquake', {status: 'brn'});
add('オボンのみと もうどく', atk('garchomp'), bulk('hippowdon', {ability: 'sandstream', item: 'sitrusberry'}), 'earthquake', {status: 'tox', weatherOff: true});
add('しんかのきせき', atk('garchomp'), bulk('porygon2', {item: 'eviolite', ability: 'download'}), 'earthquake');
add('とつげきチョッキ', atk('primarina', {nature: 'modest'}), bulk('garchomp', {item: 'assaultvest', sp: {hp: 32, spd: 32}}), 'hydropump');
add('ふうせん(1回目は効かない→割れない)', atk('garchomp'), bulk('heatran', {item: 'airballoon', ability: 'flashfire', sp: {hp: 32}}), 'stoneedge');
add('くだけるよろい(攻撃のたびに下がる)', atk('garchomp'), bulk('skarmory', {ability: 'weakarmor', nature: 'careful', sp: {hp: 32}}), 'rockslide');
add('インファイトの相手への影響なし', atk('lucario', {ability: 'innerfocus'}), bulk('milotic', {ability: 'competitive'}), 'closecombat');
add('アシッドボム(とくぼうが下がる)', atk('gengar', {nature: 'modest'}), bulk('garchomp', {sp: {hp: 32, spd: 32}}), 'acidspray');
add('ルミナコリジョン・とくぼう-2', atk('espathra', {nature: 'modest'}), bulk('garchomp', {sp: {hp: 32, spd: 32}}), 'luminacrash');
add('グロウパンチ(自分のこうげきが上がる)', atk('lucario', {ability: 'innerfocus'}), bulk('garchomp'), 'poweruppunch');
add('フレアソング・チャージビームなど(とくこうが上がる)', atk('skeledirge', {nature: 'modest'}), bulk('milotic', {ability: 'competitive', sp: {hp: 32}}), 'torchsong');
add('ノーマルジュエル(1回目だけ)', atk('dragonite', {ability: 'innerfocus', item: 'normalgem'}), bulk('milotic', {ability: 'competitive'}), 'extremespeed');
add('ねんちゃくと はたきおとす(オボンのみ)', atk('meowscarada', {item: 'choiceband'}), bulk('hydrapple', {ability: 'stickyhold', item: 'sitrusberry', sp: {hp: 32, def: 12}}), 'knockoff');
add('メトロノーム(続けるほど強い)', atk('garchomp', {item: 'metronome'}), bulk('hippowdon', {ability: 'sandstream'}), 'dragonclaw', {weatherOff: true});
add('こおりのからだ・ゆき(こおりタイプの ぼうぎょ1.5倍)', atk('garchomp'), bulk('glaceon', {ability: 'icebody'}), 'dragonclaw', {weather: 'snowscape'});
add('いかりのまえば', atk('sneasler'), bulk('garchomp', {item: 'leftovers'}), 'superfang');
add('しおみず(HPが半分以下で2倍)', atk('milotic', {nature: 'modest', ability: 'competitive'}), bulk('garchomp', {sp: {hp: 32, spd: 32}}), 'brine');
add('サイコキネシス・急所(きょううん)', atk('absol', {ability: 'superluck', item: 'scopelens'}), bulk('garchomp'), 'nightslash');
add('すながくれ・ゆきがくれなどの回避', atk('garchomp'), bulk('hippowdon', {ability: 'sandstream'}), 'stoneedge', {weather: 'sandstorm'});
add('ひかりのこな', atk('garchomp'), bulk('garchomp', {item: 'brightpowder'}), 'earthquake');
add('こうかくレンズ', atk('garchomp', {item: 'widelens'}), bulk('dragonite', {ability: 'innerfocus'}), 'stoneedge');
add('ゴツゴツメット(受ける側の被ダメージは変わらない)', atk('lucario', {ability: 'innerfocus'}), bulk('garchomp', {item: 'rockyhelmet'}), 'closecombat');

function runOnce(sc, seed) {
  const b = new sim.Battle({formatid: FORMAT, seed: [seed, seed * 7 + 1, 3, 4]});
  b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack([mkSet(sc.a, [D.moves[sc.mid].en])])});
  b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack([mkSet(sc.d, [IDLE(sc.d)])])});
  b.choose('p1', 'team 1'); b.choose('p2', 'team 1');
  const T = b.p2.active[0];
  if (sc.weather) b.field.setWeather(sc.weather, T);
  if (sc.weatherOff) b.field.clearWeather();
  if (sc.status) T.setStatus(sc.status, T, null, true);
  for (let t = 1; t <= 4 && !b.ended; t++) {
    b.choose('p1', 'move 1'); b.choose('p2', 'move 1');
    if (T.fainted || T.hp <= 0) {
      // 倒れたのが攻撃か、ターンの終わりか: 最後のダメージに [from] が付いていればターンの終わり
      const log = b.log, fi = log.findIndex(l => l.startsWith('|faint|p2a'));
      let from = false; for (let i = fi - 1; i >= 0; i--) { if (log[i].startsWith('|-damage|p2a')) { from = log[i].includes('[from]'); break; } if (log[i].startsWith('|move|')) break; }
      return from ? t + 1 : t;
    }
    if (b.p1.active[0].fainted) return 99;
  }
  return 99;
}

let ok = 0, ng = 0;
const t0 = Date.now();
for (const sc of SC) {
  // アプリ: Showdownで場に出したあとの姿(特性・天気)から
  const b = new sim.Battle({formatid: FORMAT, seed: [1, 2, 3, 4]});
  b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack([mkSet(sc.a, [D.moves[sc.mid].en])])});
  b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack([mkSet(sc.d, [IDLE(sc.d)])])});
  b.choose('p1', 'team 1'); b.choose('p2', 'team 1');
  const P = [b.p1.active[0], b.p2.active[0]];
  if (sc.weather) b.field.setWeather(sc.weather, P[1]);
  if (sc.weatherOff) b.field.clearWeather();
  const sp = (x, p) => ({spec: Object.assign({species: toId(p.species.id), nature: x.nature || 'serious', sp: Object.assign({}, SP0, x.sp || {}), item: toId(p.item) || null, ability: toId(p.ability), boosts: Object.fromEntries(Object.entries(p.boosts).filter(([, v]) => v)), status: x === sc.d ? (sc.status || '') : '', curHP: p.hp}),
    mx: p.maxhp, cur: p.hp, vol: []});
  const F = {weather: b.field.weather || null, terrain: b.field.terrain || null, trickroom: false, gravity: false, meConds: {}, opConds: {}};
  const r = CF.nhko(sp(sc.a, P[0]), sp(sc.d, P[1]), sc.mid, F, true, {});
  if (!r) { console.log(`  -- ${sc.name}: 計算できない`); continue; }
  const cnt = [0, 0, 0, 0];
  for (let i = 0; i < N; i++) { const k = runOnce(sc, 1000 + i); for (let j = 0; j < 4; j++) if (k <= j + 1) cnt[j]++; }
  const sim4 = cnt.map(c => c / N);
  const bad = sim4.map((v, j) => { const p = r.p[j], tol = 3 * Math.sqrt(Math.max(p * (1 - p), 0.0025) / N) + 0.01; return Math.abs(v - p) > tol; });
  const line = `${sc.name}: アプリ ${r.p.map(v => (v * 100).toFixed(1)).join(' / ')}% ・ Showdown ${sim4.map(v => (v * 100).toFixed(1)).join(' / ')}%(${N}回)`;
  if (bad.some(Boolean)) { ng++; console.log('  NG ' + line + ` [${r.notes.join(',')}]`); } else { ok++; if (A.v) console.log('  ok ' + line); }
}
console.log(`何発で倒せるか(Showdownで実際に): ${ok}/${ok + ng} 場面が一致(${Math.round((Date.now() - t0) / 1000)}秒)`);
process.exit(ng ? 1 : 0);
