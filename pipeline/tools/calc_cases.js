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
// ---- 何発で倒せるか(nhko) ----
{
  const F = o => Object.assign({weather: null, terrain: null, trickroom: false, gravity: false, meConds: {}, opConds: {}}, o || {});
  const mk = (sp, o, hpFrac) => { const set = Object.assign({nature: 'adamant', sp: {hp: 2, atk: 32, spe: 32}}, (o || {}).set || {}); const m = Object.assign({species: sp, hp: hpFrac == null ? 1 : hpFrac, boosts: {}}, o || {}); m.set = set; return CF.spec(m); };
  const NH = (a, d, m, f, opt) => CF.nhko(a, d, m, F(f), true, opt || {});
  const L = r => CF.constructor.koLabel(r);
  if (has('garchomp', 'earthquake', 'dragonite', 'outrage')) {
    const chomp = mk('garchomp');
    const plain = NH(chomp, mk('garchomp', {set: {nature: 'jolly', sp: {hp: 2}}}), 'earthquake');
    ok(plain && Math.abs(plain.p.reduce((a, b) => a + b, 0)) >= 0 && plain.base.every((v, i, a) => i === 0 || v >= a[i - 1] - 1e-12), '何発で倒せるかは回数が増えるほど上がる');
    const sash = NH(chomp, mk('garchomp', {item: 'focussash', set: {nature: 'jolly', sp: {hp: 2}}}), 'outrage');
    const noSash = NH(chomp, mk('garchomp', {set: {nature: 'jolly', sp: {hp: 2}}}), 'outrage');
    ok(noSash && noSash.base[0] >= 0.999 && sash && sash.base[0] === 0 && sash.base[1] >= 0.999, `きあいのタスキは満タンから1回耐える(${L(noSash)} → ${L(sash)})`);
    const ms = NH(chomp, mk('dragonite', {ability: 'multiscale', set: {nature: 'adamant', sp: {hp: 32}}}), 'outrage');
    const ms2 = NH(chomp, mk('dragonite', {ability: 'multiscale', set: {nature: 'adamant', sp: {hp: 32}}}, 0.99), 'outrage');
    ok(ms && ms2 && ms.base[0] < ms2.base[0], `マルチスケイルは満タンのときだけ(${L(ms)} / 満タンでない ${L(ms2)})`);
    ok(ms && ms.base[1] >= 0.999, 'マルチスケイルは2回目からは半減しない');
    const bulky = {nature: 'impish', sp: {hp: 32, def: 32}};
    const lf = NH(chomp, mk('garchomp', {item: 'leftovers', set: bulky}), 'earthquake'), nl = NH(chomp, mk('garchomp', {set: bulky}), 'earthquake');
    ok(lf && nl && lf.base.reduce((a, b) => a + b) < nl.base.reduce((a, b) => a + b) && lf.notes.includes('たべのこし'), 'たべのこしの回復で倒しにくくなる');
    const st = NH(chomp, mk('garchomp', {item: 'sitrusberry', set: bulky}), 'earthquake');
    ok(st && st.base.reduce((a, b) => a + b) < nl.base.reduce((a, b) => a + b) && st.notes.includes('オボンのみ'), 'オボンのみの回復で倒しにくくなる');
    const sand = NH(chomp, mk('dragonite', {ability: 'innerfocus', set: bulky}), 'earthquake', {weather: 'sandstorm'}), nosand = NH(chomp, mk('dragonite', {ability: 'innerfocus', set: bulky}), 'earthquake');
    ok(sand && nosand && sand.base.reduce((a, b) => a + b) >= nosand.base.reduce((a, b) => a + b), 'すなあらしのダメージで倒しやすくなる');
    const yb = NH(chomp, mk('dragonite', {ability: 'innerfocus', item: 'yacheberry', set: {nature: 'adamant', sp: {hp: 32}}}), 'icefang'), nb = NH(chomp, mk('dragonite', {ability: 'innerfocus', set: {nature: 'adamant', sp: {hp: 32}}}), 'icefang');
    ok(yb && nb && yb.base[0] <= nb.base[0] && yb.notes.includes('半減きのみは1回目だけ'), 'ヤチェのみは1回目だけ半減');
    const mix = CF.nhkoMix(chomp, mk('garchomp', {set: {nature: 'jolly', sp: {hp: 2}}}), 'outrage', F(), true, {}, [['focussash', 0.3], [null, 0.7]]);
    ok(mix && Math.abs(mix.base[0] - 0.7) < 1e-6, `持ち物の見込みで重みづけ(タスキ30% → 1発 ${Math.round(mix.base[0] * 100)}%)`);
    const se = NH(chomp, mk('garchomp', {set: {nature: 'jolly', sp: {hp: 2}}}), 'stoneedge');
    ok(se && se.acc < 1 && se.p.every((v, i) => v <= se.base[i] + 1e-9 || se.pc > 0), '命中が100%でない技は、命中込みの確率が下がる');
    ok(L({base: [0, 1, 1, 1], p: [0, 1, 1, 1]}) === '確定2発' && L({base: [0.4, 1, 1, 1], p: [0, 1, 1, 1]}) === '乱数1発(40%)・確定2発' && L({base: [0, 0, 0, 0], p: [0, 0, 0, 0]}) === '', '確定数の言い方');
    if (has('dracometeor', 'hippowdon')) {
      const dr = NH(mk('garchomp', {set: {nature: 'modest', sp: {spa: 32}}}), mk('hippowdon', {set: {nature: 'impish', sp: {hp: 32}}}), 'dracometeor');
      ok(dr && dr.notes.includes('使う側の能力変化'), 'りゅうせいぐんは2回目から とくこう-2 で計算');
    }
    if (has('toxapex')) {
      const tx = NH(chomp, mk('hippowdon', {status: 'tox', set: bulky}), 'earthquake'), tx0 = NH(chomp, mk('hippowdon', {set: bulky}), 'earthquake');
      ok(tx && tx0 && tx.base.reduce((a, b) => a + b) > tx0.base.reduce((a, b) => a + b) && tx.notes.includes('もうどく'), 'もうどくのダメージで倒しやすくなる');
    }
  }
}
// ---- 命中・急所・特性・状態 ----
{
  const C = (s, o) => ({spec: S(s, o), mx: 200, cur: 200, vol: (o && o.vol) || []});
  if (has('stoneedge', 'garchomp')) {
    const a = CF.accOf(C('garchomp'), C('garchomp'), 'stoneedge', {}), g = CF.accOf(C('garchomp'), C('garchomp'), 'stoneedge', {gravity: true});
    ok(Math.abs(a - 0.8) < 1e-9 && g === 1, 'じゅうりょくで命中が上がる');
    const sv = CF.accOf(C('garchomp'), C('garchomp', {ability: 'sandveil'}), 'stoneedge', {weather: 'sandstorm'});
    ok(Math.abs(sv - 0.64) < 1e-9, 'すながくれ(すなあらし)で命中0.8倍');
    const ev = CF.accOf(C('garchomp'), C('garchomp', {boosts: {evasion: 2}}), 'stoneedge', {}), ke = CF.accOf(C('garchomp', {ability: 'keeneye'}), C('garchomp', {boosts: {evasion: 2}}), 'stoneedge', {});
    ok(ev < 0.5 && Math.abs(ke - 0.8) < 1e-9, 'するどいめは相手の回避の上昇を無視');
    const un = CF.accOf(C('garchomp', {boosts: {accuracy: 2}}), C('garchomp', {ability: 'unaware'}), 'stoneedge', {});
    ok(Math.abs(un - 0.8) < 1e-9, 'てんねん(受ける側)は使う側の命中の上昇を見ない');
    const zl = CF.accOf(C('garchomp', {item: 'zoomlens', movesFirst: false}), C('garchomp'), 'stoneedge', {});
    ok(Math.abs(zl - 0.96) < 1e-9, 'フォーカスレンズは後に動くとき命中1.2倍');
    const fe = CF.critOf(C('garchomp', {}), C('garchomp'), 'earthquake'), fe2 = CF.critOf(Object.assign(C('garchomp'), {vol: ['focusenergy']}), C('garchomp'), 'earthquake');
    ok(Math.abs(fe - 1 / 24) < 1e-9 && fe2 === 0.5, 'きあいだめで急所ランク+2');
  }
  if (has('finalgambit', 'gengar')) {
    const g = R(S('garchomp', {curHP: 120}), S('dragonite'), 'finalgambit'), g0 = R(S('garchomp', {curHP: 120}), S('gengar'), 'finalgambit');
    ok(g && g.min === 120 && g.max === 120 && g0 && g0.max === 0, 'いのちがけは今のHPと同じダメージ(ゴーストには効かない)');
  }
  if (has('rotomwash', 'thunderbolt')) {
    const a = R(S('rotomwash'), S('dragonite'), 'thunderbolt'), b = R(S('rotomwash', {charged: true}), S('dragonite'), 'thunderbolt');
    ok(a && b && b.min >= a.min * 1.9, 'じゅうでん状態のでんき技は2倍');
  }
  if (has('starmie', 'psychic', 'snorlax')) {
    const fast = R(S('starmie', {ability: 'analytic', nature: 'modest'}), S('snorlax'), 'psychic'), last = R(S('starmie', {ability: 'analytic', nature: 'modest', movesFirst: false}), S('snorlax'), 'psychic');
    const first = R(S('starmie', {ability: 'analytic', nature: 'modest', movesFirst: true}), S('garchomp'), 'psychic'), slow = R(S('starmie', {ability: 'analytic', nature: 'modest'}), S('garchomp'), 'psychic');
    ok(fast && last && last.min > fast.min * 1.25, 'アナライズ: 後に動くと分かっていれば1.3倍');
    ok(first && slow && first.max <= slow.max, 'アナライズ: 先に動くと分かっていれば1.3倍にしない');
  }
  if (has('metronome', 'dragonclaw')) {
    const m1 = R(S('garchomp', {item: 'metronome'}), S('dragonite'), 'dragonclaw'), m3 = R(S('garchomp', {item: 'metronome', metroLast: 'dragonclaw', metronomeN: 2}), S('dragonite'), 'dragonclaw'), mo = R(S('garchomp', {item: 'metronome', metroLast: 'earthquake', metronomeN: 3}), S('dragonite'), 'dragonclaw');
    ok(m1 && m3 && mo && m3.max > m1.max * 1.35 && m3.max < m1.max * 1.45 && mo.max === m1.max, 'メトロノーム: 同じ技の3回目は1.4倍、ほかの技なら1倍');
  }
  if (has('mimikyu', 'earthquake')) {
    const a = R(S('garchomp'), S('mimikyu', {ability: 'disguise'}), 'earthquake'), b = R(S('garchomp'), S('mimikyu', {ability: 'disguise', disguiseBroken: true}), 'earthquake');
    ok(a && b && a.disguise && !b.disguise && b.max > a.max, 'ばけのかわが はがれたあとは普通にダメージ');
  }
  if (has('toxapex', 'liquidation')) {
    const r = CF.critOf({spec: S('toxapex', {ability: 'merciless'})}, {spec: S('garchomp', {status: 'psn'})}, 'liquidation');
    ok(r === 0, 'ひとでなし: どくの相手には必ず急所(急所の確率を別に足さない)');
  }
}
// へんしんした姿(メタモン): 能力値はうつした相手、HPは自分
if (has('ditto', 'garchomp')) {
  const tf = {nature: 'jolly', sp: {atk: 32, spe: 32, hp: 2}};
  const d = CF.spec({species: 'ditto', hp: 1, boosts: {}, set: {nature: 'sassy', sp: {hp: 32}}, transformInto: 'garchomp', tfSet: tf, abilityNow: 'roughskin', typesNow: ['Dragon', 'Ground']});
  const g = CF.spec({species: 'garchomp', hp: 1, boosts: {}, set: tf, ability: 'roughskin'});
  ok(d.mx === K.maxHP('ditto', 32) && d.spec.species === 'garchomp' && d.spec.hpBase === D.species.ditto.bs.hp, 'へんしん: HPはメタモンのまま、種族はうつした相手');
  const r1 = R(S('primarina'), d.spec, 'moonblast'), r2 = R(S('primarina'), g.spec, 'moonblast');
  ok(r1 && r2 && r1.max === r2.max, 'へんしん: 受けるダメージ(ぼうぎょ・とくぼう)はうつした相手と同じ');
  const a1 = R(d.spec, S('primarina'), 'earthquake'), a2 = R(g.spec, S('primarina'), 'earthquake');
  ok(a1 && a2 && a1.max === a2.max, 'へんしん: 与えるダメージ(こうげき)はうつした相手と同じ');
}
// へんしんしたギルガルド(メタモン)は、攻撃してもブレードフォルムにならない
if (has('ditto', 'aegislash', 'garchomp')) {
  const ag = S('aegislash', {ability: 'stancechange'}), tf = Object.assign({}, ag, {hpBase: D.species.ditto.bs.hp});
  const real = R(ag, S('garchomp'), 'shadowclaw'), dit = R(tf, S('garchomp'), 'shadowclaw');
  ok(real && dit && dit.max < real.max * 0.6, 'へんしんしたギルガルドは バトルスイッチで姿が変わらない');
}
// cv4: 変化技の重さ(効かない相手には0、受けて得をする特性はマイナス)
if (has('toxic', 'willowisp', 'thunderwave', 'gliscor', 'golisopodmega', 'latios', 'garchomp')) {
  const X = (species, o) => ({spec: S(species, o), mx: 100, cur: 100, vol: (o && o.vol) || []});
  const Y = X('gliscor'), F = {};
  ok(CF.statusCost(X('golisopodmega'), Y, 'toxic', F, {}) === 0, 'はがねタイプに どくどく は効かない');
  ok(CF.statusCost(X('latios', {ability: 'levitate'}), Y, 'toxic', F, {}) > 20, 'ラティオスは どくどく を受けると重い');
  ok(CF.statusCost(X('gliscor', {ability: 'poisonheal'}), X('latios'), 'toxic', F, {}) < 0, 'ポイズンヒールは どくどく を受けると得');
  ok(CF.statusCost(X('latios', {status: 'par'}), Y, 'toxic', F, {}) === 0, 'もう状態異常なら0');
  ok(CF.statusCost(X('latios', {vol: ['substitute']}), Y, 'toxic', F, {}) === 0, 'みがわりで防ぐ');
  ok(CF.statusCost(X('garchomp'), Y, 'thunderwave', F, {}) === 0, 'じめんタイプに でんじは は効かない');
  ok(CF.statusCost(X('garchomp'), Y, 'willowisp', F, {}) > CF.statusCost(X('latios', {ability: 'levitate'}), Y, 'willowisp', F, {}), 'やけどは物理アタッカーほど重い');
  ok(CF.statusCost(X('garchomp'), Y, 'toxic', {terrain: 'mistyterrain'}, {}) === 0, 'ミストフィールドの地面にいるポケモンは状態異常にならない');
  ok(CF.statusCost(X('garchomp'), Y, 'toxic', F, {safeguard: 1}) === 0, 'しんぴのまもりで防ぐ');
}
// cv4: 設置技の重さ(もう置けない・控えがいないなら0)と、相手が持っていそうな変化技
if (has('stealthrock', 'latios', 'heatran', 'gliscor')) {
  const bench = [{species: 'latios', ability: 'levitate', hp: 1}, {species: 'heatran', ability: 'flashfire', hp: 1}];
  ok(CF.hazardCost('stealthrock', bench, {}) > 0, '控えがいればステルスロックは重い');
  ok(CF.hazardCost('stealthrock', bench, {stealthrock: 1}) === 0, 'もう置いてあるステルスロックは0');
  ok(CF.hazardCost('stealthrock', [], {}) === 0, '控えがいなければ設置技は0');
  const st = CF.likelyStatus({species: 'gliscor', moves: ['earthquake', 'toxic'], hp: 1, vol: []});
  ok(st.includes('toxic'), '見えた どくどく は相手の変化技に入る');
  ok(CF.likelyStatus({species: 'gliscor', moves: ['earthquake', 'toxic'], hp: 1, vol: ['taunt']}).length === 0, 'ちょうはつのあいだは変化技なし');
}
// cv4: 1ターン先の試算。どくどく持ちの前に、どくを受ける控えへ交代するのは、cv3 より重い
if (has('gliscor', 'golisopodmega', 'latios', 'toxic', 'ironhead')) {
  const M = (species, o) => Object.assign({species, hp: 1, status: null, boosts: {}, vol: [], moves: [], item: null, ability: D.species[species].ab[0]}, o || {});
  const scn = cv => ({field: {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}}, cv,
    me: {active: M('golisopodmega', {moves: ['ironhead']}), bench: [M('latios', {moves: ['dracometeor']})]}, op: {active: M('gliscor', {moves: ['toxic', 'earthquake', 'protect', 'substitute'], ability: 'poisonheal'}), rest: {seen: [], unseen: 2}},
    cands: [{kind: 'move', id: 'ironhead'}, {kind: 'switch', b: 0}], forced: false});
  const a = CF.lookahead(scn(3), 30), b = CF.lookahead(scn(4), 30);
  ok(b[1] < a[1] - 1, 'どくどく持ちの前で、どくを受ける控えに交代すると重い(cv4)');
  ok(b[0] - b[1] > a[0] - a[1], '居座って攻撃する方が、交代より有利になる(cv4)');
}
// cv5: 耐久型の見立て(上位勢の型の振り方・性格から)。型のデータがあるときだけ
if (has('gliscor', 'hippowdon', 'garchomp', 'latios') && CF.setsOf('gliscor') && CF.setsOf('garchomp')) {
  ok(CF.roleOf({species: 'gliscor', moves: []}).wall, 'グライオンは耐久型');
  ok(CF.roleOf({species: 'hippowdon', moves: []}).wall, 'カバルドンは耐久型');
  ok(!CF.roleOf({species: 'garchomp', moves: []}).wall, 'ガブリアスは耐久型ではない');
  ok(!CF.roleOf({species: 'latios', moves: []}).wall, 'ラティオスは耐久型ではない');
}
// cv5: 回復技で戻るHPと、相手が使いそうな回復・まもる
if (has('roost', 'moonlight', 'rest', 'wish', 'protect', 'endure', 'gliscor')) {
  ok(CF.healPct('roost', {}) === 50, 'はねやすめは半分回復');
  ok(Math.abs(CF.healPct('moonlight', {weather: 'sunnyday'}) - 200 / 3) < 0.01 && CF.healPct('moonlight', {weather: 'raindance'}) === 25, 'つきのひかりは天気で回復量が変わる');
  ok(CF.healPct('rest', {}) === 100 && CF.healPct('wish', {}) === 40, 'ねむるは全快、ねがいごとは次のターン');
  ok(CF.constructor.isProtect(D.moves.protect) && !CF.constructor.isProtect(D.moves.endure), 'こらえる は攻撃を止めない');
  const g = o => Object.assign({species: 'gliscor', hp: 1, vol: [], moves: ['protect', 'earthquake', 'toxic', 'roost']}, o || {});
  ok(CF.likelyHeal(g()).includes('protect') && CF.likelyHeal(g()).includes('roost'), '見えた まもる・はねやすめ は相手の候補に入る');
  ok(!CF.likelyHeal(g({metroLast: 'protect'})).includes('protect'), '前のターンに まもる を使っていたら、続けての まもる は候補に入れない');
}
// cv5: ターンの終わりの回復(ポイズンヒールは、どくどくだまを持っていれば まだどくでなくても入る)
if (has('gliscor', 'garchomp')) {
  const Xg = CF.spec({species: 'gliscor', hp: 1, ability: 'poisonheal', item: 'toxicorb', moves: []});
  ok(Math.abs(CF.eotHeal({species: 'gliscor', hp: 1, ability: 'poisonheal', item: 'toxicorb', moves: []}, Xg, {}) - 12.5) < 0.6, 'ポイズンヒール+どくどくだまは毎ターン1/8回復');
  const Xc = CF.spec({species: 'garchomp', hp: 1, ability: 'roughskin', item: 'leftovers', moves: []});
  ok(Math.abs(CF.eotHeal({species: 'garchomp', hp: 1, ability: 'roughskin', item: 'leftovers', moves: []}, Xc, {}) - 6.25) < 0.6, 'たべのこしは毎ターン1/16回復');
}
// cv5: 相手の まもる で、こちらの攻撃は止まる。回復技は、相手のHPが減っているほど効く
if (has('gliscor', 'golisopodmega', 'ironhead', 'protect', 'roost')) {
  const M = (species, o) => Object.assign({species, hp: 1, status: null, boosts: {}, vol: [], moves: [], item: null, ability: D.species[species].ab[0]}, o || {});
  const scn = (cv, hp) => ({field: {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}}, cv,
    me: {active: M('golisopodmega', {moves: ['ironhead']}), bench: []}, op: {active: M('gliscor', {hp, moves: ['protect', 'earthquake', 'roost', 'knockoff'], ability: 'hypercutter', item: 'leftovers'}), rest: {seen: [], unseen: 0}},
    cands: [{kind: 'move', id: 'ironhead'}], forced: false});
  const d = CF.lookahead(scn(5, 1), 30, true), pr = d.per[0].find(x => x.move === 'protect');
  ok(pr && pr.blocked && pr.dealt === 0, 'まもるの前では、こちらの攻撃のダメージは0(cv5)');
  const d4 = CF.lookahead(scn(4, 1), 30, true);
  ok(!d4.per[0].some(x => x.move === 'protect'), 'cv4 では まもる を相手の候補に入れない');
  const lo = CF.lookahead(scn(5, 0.4), 30, true).per[0].find(x => x.move === 'roost'), hi = d.per[0].find(x => x.move === 'roost');
  ok(lo && hi && lo.p > hi.p, '相手のHPが減っているほど、相手は回復技を選びやすい(cv5)');
  ok(hi.heal > 0 && hi.heal <= 50, '回復技で戻る分は、減っているHP(こちらの攻撃のあと)まで(cv5)');
}
console.log(`ダメージ計算の決まりごと: ${n - bad}/${n} OK`);
process.exit(bad ? 1 : 0);
