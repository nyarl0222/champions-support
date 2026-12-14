// ダメージ計算まわりの決まりごとを、場面を作って確かめる(Showdownと1対1で比べにくいもの: 連続技・持ち物が分からない相手・
// ばけのかわ・へんげんじざい・ダウンロード・素早さ・タスキ・命中・優先度・設置技・最後の1匹どうし)。
//   node pipeline/tools/calc_cases.js --app <calc.js などのあるフォルダ>
'use strict';
const path = require('path');
const A = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) A[k.slice(2)] = process.argv[++i]; }
const env = require(path.join(__dirname, '..', 'selfplay', 'env'));
const {D, K, CF} = env.loadApp(path.resolve(A.app || path.join(__dirname, '..', 'app')));

let bad = 0, n = 0;
const ok = (cond, msg) => { n++; if (!cond) { bad++; console.log('  NG: ' + msg); } };
const S = (species, o) => Object.assign({species, nature: 'adamant', sp: {hp: 2, atk: 32, spe: 32}, item: null, ability: D.species[species].ab[0], boosts: {}, status: ''}, o || {});
const has = (...ids) => ids.every(x => D.species[x] || D.moves[x]);
const R = (a, d, m, f) => K.rolls(a, d, m, false, f || {}, true);

// 連続技: 2〜5回は回数の分布、スキルリンクは5回
if (has('rillaboom', 'garchomp', 'bulletseed')) {
  const r = R(S('rillaboom'), S('garchomp'), 'bulletseed');
  const one = R(S('rillaboom'), S('garchomp'), 'woodhammer') && r && r.dist;
  ok(r && r.dist && Math.abs(r.dist.reduce((a, [, p]) => a + p, 0) - 1) < 1e-9, 'タネマシンガンの合計ダメージの分布');
  ok(one && r.min * 5 <= r.max * 2 + 5, 'タネマシンガンの最小は2回分、最大は5回分');
}
if (has('toucannon', 'rockblast')) {
  const r = R(S('toucannon', {ability: 'skilllink'}), S('garchomp'), 'rockblast'), r0 = R(S('toucannon', {ability: 'keeneye'}), S('garchomp'), 'rockblast');
  ok(r && r0 && r.min > r0.min * 2, 'スキルリンクのロックブラストは必ず5回');
}
// 持ち物が分からない相手: ポルターガイストは失敗にしない、はたきおとすは1.5倍
if (has('aegislash', 'poltergeist', 'knockoff', 'meowscarada')) {
  const p = R(S('aegislash', {ability: 'stancechange'}), S('garchomp', {itemUnknown: true}), 'poltergeist');
  ok(p && p.max > 0, '持ち物が分からない相手へのポルターガイスト');
  const k1 = R(S('meowscarada'), S('garchomp', {itemUnknown: true}), 'knockoff'), k0 = R(S('meowscarada'), S('garchomp'), 'knockoff');
  ok(k1 && k0 && k1.max > k0.max * 1.4, '持ち物が分からない相手へのはたきおとす');
  // バトルスイッチ: 攻撃はブレードフォルム
  const sh = R(S('aegislash', {ability: 'stancechange'}), S('garchomp'), 'shadowsneak'), bl = R(S('aegislashblade', {ability: 'stancechange'}), S('garchomp'), 'shadowsneak');
  ok(sh && bl && sh.max === bl.max, 'ギルガルドの攻撃はブレードフォルムで計算');
}
// ばけのかわ: 1回目は最大HPの1/8
if (has('mimikyu', 'earthquake')) {
  const r = R(S('garchomp'), S('mimikyu'), 'earthquake'), mx = K.maxHP('mimikyu', 2);
  ok(r && r.max === Math.floor(mx / 8), 'ばけのかわは1/8だけ');
  ok(R(S('garchomp', {ability: 'moldbreaker'}), S('mimikyu'), 'earthquake').max > mx / 8 + 5, 'かたやぶりは、ばけのかわを無視');
}
// へんげんじざい: 使ったあとは、ほかのタイプの技にタイプ一致がつかない
if (has('meowscarada', 'lowkick')) {
  const a = R(S('meowscarada', {ability: 'protean'}), S('garchomp'), 'lowkick'), b = R(S('meowscarada', {ability: 'protean', proteanUsed: true, types: ['Grass']}), S('garchomp'), 'lowkick');
  ok(a && b && a.max > b.max * 1.4, 'へんげんじざいの1回目だけタイプ一致');
}
// ダウンロード: 能力変化は呼ぶ側が入れているので、計算機に2回目を上げさせない
if (has('porygonz', 'icebeam')) {
  const a = R(S('porygonz', {ability: 'download', nature: 'modest', sp: {spa: 32}, boosts: {spa: 1}}), S('garchomp'), 'icebeam');
  const b = R(S('porygonz', {ability: 'adaptability', nature: 'modest', sp: {spa: 32}, boosts: {spa: 1}}), S('garchomp'), 'icebeam');
  const c = R(S('porygonz', {ability: '_none', nature: 'modest', sp: {spa: 32}, boosts: {spa: 1}}), S('garchomp'), 'icebeam');
  ok(a && c && a.max === c.max && b, 'ダウンロードの能力上昇は1回分');
}
// マルチスケイル: 設置技があっても、満タンなら半減
if (has('dragonite', 'dragonclaw')) {
  const a = R(S('garchomp'), S('dragonite', {ability: 'multiscale'}), 'dragonclaw', {opConds: {stealthrock: 1}}), b = R(S('garchomp'), S('dragonite', {ability: 'multiscale'}), 'dragonclaw', {});
  ok(a && b && a.max === b.max, '設置技があってもマルチスケイル');
}
// もらいび
if (has('heatran', 'flamethrower')) {
  const a = R(S('heatran', {ability: 'flashfire', flashFire: true}), S('garchomp'), 'flamethrower'), b = R(S('heatran', {ability: 'flashfire'}), S('garchomp'), 'flamethrower');
  ok(a && b && a.max > b.max * 1.4, 'もらいびが発動したあとのほのお技は1.5倍');
}
// 素早さ: Showdownと同じ順(補正をかけ合わせてから、まひ)
{
  const sp = (o, side) => K.speed(Object.assign({species: 'garchomp', nature: 'jolly', sp: {spe: 32}, boosts: {}}, o), {}, side || {});
  const v = sp({});
  ok(sp({status: 'par'}, {tailwind: 1}) === v, 'おいかぜ + まひ');
  ok(sp({item: 'choicescarf'}, {tailwind: 1}) === Math.trunc((v * 12288 + 2047) / 4096), 'スカーフ + おいかぜ');
  ok(sp({ability: 'quickfeet', status: 'par'}) === Math.trunc((v * 6144 + 2047) / 4096), 'はやあしは、まひでも下がらず1.5倍');
  ok(sp({ability: 'unburden', unburden: true}) === v * 2, 'かるわざ');
}
// 倒せる確率: タスキ・がんじょう・命中
const mon = (spec, hp) => { const m = Object.assign({hp: hp == null ? 1 : hp, moves: []}, spec, {set: {nature: spec.nature, sp: spec.sp}}); return CF.spec(m); };
if (has('focusblast', 'garchomp')) {
  const X = mon(S('garchomp', {nature: 'modest', sp: {spa: 32}})), Y = mon(S('garchomp', {item: 'focussash'})), Y2 = mon(S('garchomp', {item: 'focussash'}), 0.5);
  const h = CF.hit(X, Y, 'dracometeor', {}, true), h2 = CF.hit(X, Y2, 'dracometeor', {}, true);
  ok(h && h.ko === 0 && h2 && h2.ko > 0.5, '満タンのきあいのタスキは1発では倒れない');
  const fb = CF.hit(mon(S('garchomp', {nature: 'modest', sp: {spa: 32}})), mon(S('garchomp'), 0.05), 'focusblast', {}, true);
  ok(fb && Math.abs(fb.ko - 0.7) < 0.01, 'きあいだまの倒せる確率は命中70%');
}
// 優先度: グラスフィールドのグラススライダー
if (has('rillaboom', 'grassyglide')) {
  const X = mon(S('rillaboom'));
  ok(CF.prioOf(X, 'grassyglide', {terrain: 'grassyterrain'}) === 1 && CF.prioOf(X, 'grassyglide', {}) === 0, 'グラススライダーの優先度');
}
// 設置技: ふゆうはまきびしを受けない
if (has('latios')) {
  ok(CF.hazard({species: 'latios', ability: 'levitate'}, {spikes: 3}) === 0, 'ふゆうはまきびしを受けない');
  ok(CF.hazard({species: 'latios', ability: 'levitate'}, {stealthrock: 1}) === 12.5, 'ふゆうでもステルスロックは受ける');
}
// 最後の1匹どうし: すなあらしのダメージ(どちらも受ける同じ条件で、勝率が変わる)
if (has('primarina', 'clefable', 'moonblast')) {
  const B = (species) => Object.assign({species, nature: 'bold', sp: {hp: 32, def: 32}, item: null, ability: D.species[species].ab[0], boosts: {}, status: '', hp: 1, moves: ['moonblast']}, {set: {nature: 'bold', sp: {hp: 32, def: 32}}});
  const scn = w => ({field: {weather: w, terrain: null, trickroom: false, meConds: {}, opConds: {}}, cv: 2,
    me: {active: B('primarina'), bench: []}, op: {active: B('clefable'), rest: {seen: [], unseen: 0}}, cands: [{kind: 'move', id: 'moonblast'}], forced: false});
  const a = CF.endgame(scn(null)), b = CF.endgame(scn('sandstorm'));
  ok(a && b && Math.abs(b.p[0] - a.p[0]) > 0.005, '最後の1匹どうしで、すなあらしのダメージを入れる');
}
// 吸収技(攻撃しながら回復する技)
if (has('drainpunch', 'lucario')) {
  const X = mon(S('lucario')), Xb = mon(S('lucario', {item: 'bigroot'})), Xs = mon(S('lucario', {item: 'shellbell'}));
  const Y = mon(S('garchomp')), Yo = mon(S('garchomp', {ability: 'liquidooze'}));
  ok(Math.abs(CF.healOf(X, Y, 'drainpunch', 100) - 50) < 1e-9, '吸収は与えたダメージの半分');
  ok(Math.abs(CF.healOf(Xb, Y, 'drainpunch', 100) - 65) < 1e-9, 'おおきなねっこは1.3倍');
  ok(CF.healOf(X, Yo, 'drainpunch', 100) < 0, 'ヘドロえきなら逆にダメージ');
  ok(Math.abs(CF.healOf(Xs, Y, 'closecombat', 80) - 10) < 1e-9, 'かいがらのすずは与えたダメージの1/8');
  const Xh = mon(Object.assign(S('lucario'), {vol: ['healblock']}));
  ok(CF.healOf(Xh, Y, 'drainpunch', 100) === 0, 'かいふくふうじのあいだは回復しない');
  // 回復の上限は行動順で変わる: 満タンで先に動けば回復しない、後なら受けた分まで回復する
  const full = CF.selfFx(X, Y, 'drainpunch', 1, 40, 30, 0, 100, 40), late = CF.selfFx(X, Y, 'drainpunch', 0, 40, 30, 0, 100, 40);
  ok(full <= 1e-9 && late > 5, '吸収の回復の上限は行動順どおり');
  // かいふくふうじのあいだは、吸収技を候補に入れない
  const lm = CF.likelyMoves({species: 'lucario', moves: ['drainpunch', 'machpunch'], vol: ['healblock']});
  ok(!lm.includes('drainpunch') && lm.includes('machpunch'), 'かいふくふうじのあいだは吸収技が出せない');
}
// 吸収技の量からの型の推定: 与えたダメージ(HPの実数)・相手の最大HPが分かり、正しい型は外さない
if (has('drainpunch', 'garchomp', 'gigadrain')) {
  const me = S('lucario'), field = {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}};
  const hpRange = obs => { const sm = K.summarize(K.infer({species: 'garchomp'}, obs)); return sm.ok && sm.stats.hp ? [sm.stats.hp.min, sm.stats.hp.max] : null; };
  for (const hp of [4, 28]) {
    const tr = S('garchomp', {nature: 'serious', sp: {hp}}), mx = K.maxHP('garchomp', hp), x = R(me, tr, 'drainpunch').list[6];
    const heal = Math.max(1, Math.round(x * 0.5)); let lo = 999, hi = 0;
    for (let d = 1; d < 500; d++) if (Math.max(1, Math.round(d * 0.5)) === heal) { lo = Math.min(lo, d); hi = Math.max(hi, d); }
    const o = {kind: 'def', move: 'drainpunch', crit: false, before: 100, after: Math.round((mx - x) / mx * 1000) / 10, tol: 1, me, opSpecies: 'garchomp', opBoosts: {}, opStatus: '', field};
    const a = hpRange([o]), b = hpRange([Object.assign({}, o, {dHP: [lo, hi]})]);
    ok(a && b && b[0] <= hp && hp <= b[1] && b[1] - b[0] < a[1] - a[0], `自分の吸収技の回復量で、相手のHPの振り方が絞れる(HP ${hp}: ${a} → ${b})`);
    // 倒したとき: 与えたダメージ = 残っていたHP
    const rem = Math.round(mx * 0.3), heal2 = Math.max(1, Math.round(rem * 0.5)); let l2 = 999, h2 = 0;
    for (let d = 1; d < 500; d++) if (Math.max(1, Math.round(d * 0.5)) === heal2) { l2 = Math.min(l2, d); h2 = Math.max(h2, d); }
    const ko = Object.assign({}, o, {before: Math.round(rem / mx * 1000) / 10, after: 0, dHP: [l2, h2]});
    const c = hpRange([ko]);
    ok(c && c[0] <= hp && hp <= c[1] && c[1] - c[0] < 32, `倒したときの吸収の量で、残りHPから最大HPが絞れる(HP ${hp}: ${c})`);
    // 相手の吸収技: こちらが受けたダメージの半分を回復 → 相手のHPの%の変化から最大HP
    const amt = 60, hpo = {kind: 'hp', move: 'gigadrain', amt: [amt, amt], amtAlt: null, pct: Math.round(amt / mx * 1000) / 10, tol: 1, me, opSpecies: 'garchomp', opBoosts: {}, opStatus: '', field};
    const d = hpRange([hpo]);
    ok(d && d[0] <= hp && hp <= d[1] && d[1] - d[0] < 32, `相手の吸収技の回復の%で、最大HPが絞れる(HP ${hp}: ${d})`);
  }
}
console.log(`ダメージ計算の決まりごと: ${n - bad}/${n} OK`);
process.exit(bad ? 1 : 0);
