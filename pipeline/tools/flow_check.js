// 画面の流れの突き合わせ: アプリの画面のコード(docs/js/*.js)をそのまま動かし、Showdownの対戦を1ターンずつ
// 「使う人が画面で見えること」(相手の行動・HP・外れた・急所・起きた追加効果 など)だけで入力していって、
// アプリの対戦の状態(HP・能力変化・状態異常・状態変化・タイプ・特性・持ち物・天気・フィールド・壁・設置技・続くターン・
// 出せる技のしばり)が、毎ターン Showdown と同じになるかを確かめる。
// (calc_live.js は rules.js の部品ごとにくらべる。こちらは turn.js・match.js・actions.js のつなぎ方もふくめて、全部通してくらべる)
//
//   node pipeline/tools/flow_check.js --site <docs か公開する前のフォルダ> --ps <pokemon-showdown> [--games 200] [--seed 1] [--show 20] [--min-match 0.99]
//   --hidden 1: 相手の特性・持ち物・型を知らないまま入力する(ふだんの使い方)。記録から推定した型の中に、本当の型が残るかも数える
//   --debug <文字>: その文字をふくむちがいのとき、そのターンの記録を出す
'use strict';
const fs = require('fs'), path = require('path'), vm = require('vm');
const A = {};
for (let i = 2; i < process.argv.length; i++) { const k = process.argv[i]; if (k.startsWith('--')) A[k.slice(2)] = process.argv[i + 1] && !process.argv[i + 1].startsWith('--') ? process.argv[++i] : '1'; }
const root = path.resolve(__dirname, '..');
const SITE = path.resolve(A.site || path.join(root, '..', 'docs'));
const env = require(path.join(root, 'selfplay', 'env'));
const {TeamMaker} = require(path.join(root, 'selfplay', 'teams'));
const sim = env.loadSim(path.resolve(A.ps || path.join(root, '..', '..', 'pokemon-showdown')));
const GAMES = parseInt(A.games || '200', 10), SHOW = parseInt(A.show || '20', 10), HIDDEN = !!(A.hidden && A.hidden !== '0');
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
function mulberry32(a) { return function () { a |= 0; a = a + 0x6D2B79F5 | 0; let t = Math.imul(a ^ a >>> 15, 1 | a); t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t; return ((t ^ t >>> 14) >>> 0) / 4294967296; }; }
const rng = mulberry32(parseInt(A.seed || '1', 10)), pick = a => a[Math.floor(rng() * a.length)];

// ---------- 画面のないところで、アプリの画面のコードを動かす ----------
let EL = new Map();
function fakeEl(id) {
  const cls = new Set();
  const el = {id, value: '', checked: false, hidden: false, innerHTML: '', textContent: '', style: {}, dataset: {}, options: [], isConnected: true, offsetHeight: 0,
    classList: {add: (...x) => x.forEach(c => cls.add(c)), remove: (...x) => x.forEach(c => cls.delete(c)), toggle: (c, v) => { const on = v === undefined ? !cls.has(c) : !!v; if (on) cls.add(c); else cls.delete(c); return on; }, contains: c => cls.has(c)},
    querySelector: () => fakeEl('q'), querySelectorAll: () => [], closest: () => null, contains: () => false, matches: () => false, addEventListener() {}, removeEventListener() {}, setAttribute() {}, removeAttribute() {}, getAttribute: () => null,
    insertAdjacentHTML() {}, appendChild() {}, insertBefore() {}, remove() {}, focus() {}, select() {}, click() {}, scrollIntoView() {}, getBoundingClientRect: () => ({top: 0, left: 0, bottom: 0, width: 0, height: 0}), dispatchEvent() {}};
  return el;
}
const HANDLERS = {};
const doc = {documentElement: fakeEl('html'), body: fakeEl('body'), activeElement: null, visibilityState: 'visible', hidden: false,
  getElementById: id => { if (id === 'toast' || id === 'tip') return null; if (!EL.has(id)) EL.set(id, fakeEl(id)); return EL.get(id); },
  querySelector: () => null, querySelectorAll: () => [], createElement: t => fakeEl(t), addEventListener: (k, f) => { (HANDLERS[k] = HANDLERS[k] || []).push(f); }};
const warns = {};
const quiet = {log() {}, info() {}, error: (...x) => note('console.error', x), warn: (...x) => note('console.warn', x)};
function note(k, x) { const t = k + ' ' + x.map(v => v && v.message ? v.message : String(v)).join(' ').slice(0, 200); warns[t] = (warns[t] || 0) + 1; if (warns[t] === 1 && A.debug === 'warn') console.log(t, x.map(v => v && v.stack).filter(Boolean).join('\n')); }
const store = new Map();
const win = {console: quiet, document: doc, location: {hash: '', href: ''}, history: {pushState() {}, back() {}}, navigator: {}, innerWidth: 420, innerHeight: 900, scrollY: 0,
  localStorage: {getItem: k => store.has(k) ? store.get(k) : null, setItem: (k, v) => { store.set(k, v); }, removeItem: k => store.delete(k), key: i => [...store.keys()][i], get length() { return store.size; }},
  sessionStorage: {getItem: () => null, setItem() {}, removeItem() {}}, addEventListener() {}, removeEventListener() {}, setTimeout: () => 0, clearTimeout() {}, setInterval: () => 0, clearInterval() {}, requestAnimationFrame: () => 0,
  matchMedia: () => ({matches: false, addEventListener() {}}), fetch: () => Promise.reject(new Error('no network')), confirm: () => true, prompt: () => null, getComputedStyle: () => ({}), TextDecoder, URL, Blob: class {}};
win.window = win; win.self = win;
const ctx = vm.createContext(win);
const html = fs.readFileSync(path.join(SITE, 'index.html'), 'utf8');
const files = [...html.matchAll(/<script src="([^"]+)"/g)].map(m => m[1].replace(/\?.*$/, '')).filter(f => !/boot\.js$|update\.js$/.test(f));
// update.js は toast と自動更新だけ。toast は出さない
vm.runInContext('var toast=()=>{};', ctx);
for (const f of files) vm.runInContext(fs.readFileSync(path.join(SITE, f), 'utf8'), ctx, {filename: f});
win.__D = JSON.parse(fs.readFileSync(path.join(SITE, 'data.json'), 'utf8'));
const run = code => vm.runInContext(code, ctx);
run(`D=__D;K=new DmgCalc(SmogonCalc,D);CF=new CalcFeat(K,D);RU=new Rules(D,RULE_HOOKS);S={team:[],opp6:[],pick:null,battle:null,hist:[]};
  save=()=>true;rerender=()=>{try{const me=S.battle&&myActive(),op=S.battle&&oppActive();LAST=me&&op&&me.hp>0&&op.hp>0?{cands:[],oppPred:null,speed:speedInfo(myFormSpec(me),op,inferOf(op),fieldNow())}:null;}catch(e){console.warn('rerender',e);LAST=null;}};
  oppPickResult=()=>null;openLayer=()=>{};closeLayer=()=>{};drawTurnPreview0=drawTurnPreview;
  __get=x=>({S,formCtx,formKind,LAST})[x];`);
const D = win.__D, NAT = {};
for (const [k, n] of Object.entries(D.natures)) NAT[toId(n.en)] = k;
// 相手の型を知っていることにする(--hidden のときは使わない)
const TRUTH = new Map(); // 相手のポケモンの元の種族 → {nature, sp, item, ability}
win.__truth = m => TRUTH.get(m.base) || null;
if (!HIDDEN) run(`oppRepSet=(m,inf)=>{const t=__truth(m);return t?{nature:t.nature,sp:t.sp,item:t.item,ability:t.ability}:null;};opMaxRange=m=>{const x=opMaxEst(m);return[x,x];};`);
const App = {get S() { return run('S'); }, get B() { return run('S.battle'); }, get c() { return run('formCtx'); }};
// ボタンを押す(actions.js の「クリック」の受け口に、そのまま渡す)
function click(data) {
  const el = fakeEl('btn'); el.dataset = Object.assign({}, data);
  run('LAST_TAP={act:null,at:0}');
  const ev = {target: Object.assign(fakeEl('t'), {dataset: el.dataset, closest: s => s === '[data-act]' ? el : null})};
  HANDLERS.click[0](ev);
}
// 結果の画面に、そのボタンが出ているか
const shown = frag => [...EL.values()].some(e => e.innerHTML && e.innerHTML.includes(frag));
let gaps = {};
function press(data, frag, why) { if (frag && !shown(frag)) { gaps[why] = (gaps[why] || 0) + 1; return false; } click(data); return true; }

// ---------- Showdown の対戦 ----------
const FORMAT = D.format || 'gen9championsbssregmd';
const tm = new TeamMaker({D}, sim, FORMAT, rng);
const teams = tm.randomTeams(Math.max(40, GAMES));
const spKey = p => { const k = toId(p.species.id); return D.species[k] ? k : toId(p.baseSpecies.id); };
const setOf = s => { const sp = toId(s.species), it = toId(s.item) || null, st = it && D.items[it] && D.items[it].mega ? D.items[it].mega.find(x => D.species[x] && D.species[x].base === (D.species[sp] || {}).base) : null;
  return {species: sp, ability: toId(s.ability), moves: s.moves.map(toId), mega: st || null, item: it, nature: NAT[toId(s.nature)] || 'serious', sp: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, s.evs)}; };
const VOL = ['confusion', 'leechseed', 'taunt', 'encore', 'yawn', 'partiallytrapped', 'trapped', 'octolock', 'saltcure', 'curse', 'aquaring', 'ingrain', 'flashfire', 'charge', 'glaiverush', 'substitute',
  'focusenergy', 'healblock', 'torment', 'disable', 'throatchop', 'noretreat', 'attract', 'perishsong', 'magnetrise', 'destinybond', 'syrupbomb'];
const CONDS = ['stealthrock', 'spikes', 'toxicspikes', 'stickyweb', 'reflect', 'lightscreen', 'auroraveil', 'tailwind', 'safeguard'];
const BK = ['atk', 'def', 'spa', 'spd', 'spe', 'accuracy', 'evasion'];
const boTxt = b => BK.filter(k => b[k]).map(k => k + (b[k] > 0 ? '+' : '') + b[k]).join(' ');

const stat = {}, cat = {}; let nGame = 0, nTurn = 0, nSkip = 0, nEnd = 0, errs = 0; const skips = {};
const add = (k, ok, ex) => { const s = stat[k] = stat[k] || [0, 0]; s[1]++; if (ok) s[0]++; else { const key = k + ' ' + ex.key, c = cat[key] = cat[key] || {n: 0, ex: []}; c.n++; if (c.ex.length < 3) c.ex.push(ex.text); } };

// 1ターンの記録を、行動ごとに分ける
function parseTurn(L) {
  const out = {p1: {seg: []}, p2: {seg: []}, order: [], eot: [], pre: [], called: false}; let cur = null, eot = false;
  const lines = []; for (let i = 0; i < L.length; i++) { if (L[i].startsWith('|split|')) { lines.push(L[i + 1]); i += 2; continue; } lines.push(L[i]); }
  // ターンの終わりの処理は、「|upkeep」の前の、最後の空の行から
  const up = lines.indexOf('|upkeep'), eotAt = lines.lastIndexOf('|', up < 0 ? lines.length : up);
  for (let li = 0; li < lines.length; li++) {
    const l = lines[li]; if (l === '|') { eot = li >= eotAt && li > 0; continue; }
    const p = l.split('|'), sd = (p[2] || '').slice(0, 2);
    if (p[1] === 'move' && !/\[from\]/.test(l.replace(/\[from\] ?lockedmove/i, ''))) { cur = sd; out[sd].move = toId(p[3]); out.order.push(sd); out[sd].seg.push(l); continue; }
    if (p[1] === 'move' && /\[from\] ?move:/.test(l)) out.called = true;
    if (p[1] === 'cant') { out[sd].cant = toId(p[3]); out.order.push(sd); cur = sd; continue; }
    if (eot) out.eot.push(l); else if (cur) out[cur].seg.push(l); else out.pre.push(l);
    if (/\[from\] confusion/.test(l) && p[1] === '-damage') out[sd].selfHit = true;
  }
  out.lines = lines; return out;
}
// T ターン目に、me(p1/p2)の技で相手が受けたダメージ(連続技は合計)
const dealt = (b, T, me, foe) => { const hp = {}; let on = false, mine = false, left = null, v = 0, n = 0, crit = false, ko = false, skip = false, used = false;
  for (let i = 0; i < b.log.length; i++) { let l = b.log[i]; if (l.startsWith('|split|')) { l = b.log[i + 1]; i += 2; }
    const p = l.split('|'); if (p[1] === 'turn') { if (on) break; if (p[2] === String(T)) on = true; }
    if (on && p[1] === 'move') { mine = !used && p[2].startsWith(me); if (mine) used = true; } if (p[1] === 'upkeep' || (on && (p[1] === 'switch' || p[1] === 'drag'))) mine = false;
    if (mine && p[1] === '-crit') crit = true;
    if (['-damage', '-heal', '-sethp', 'switch', 'drag'].includes(p[1])) { const id = p[2].slice(0, 2) + p[2].slice(p[2].indexOf(':')), c = p[1] === 'switch' || p[1] === 'drag' ? p[4] : p[3], h = parseInt(c, 10);
      if (mine && p[1] === '-damage' && p[2].startsWith(foe) && !l.includes('[from]') && hp[id] != null) { v += hp[id] - h; n++; if (h <= 0) ko = true; left = h; } hp[id] = h; } }
  return n ? {v, n, crit, ko, left} : null; };
const at = (sd, l) => l.split('|')[2] && l.split('|')[2].startsWith(sd);
const arg = l => toId((l.split('|')[3] || '').replace(/^(move|ability|item): ?/, ''));

function play(g) {
  const t1 = pick(teams), t2 = pick(teams); if (!t1 || !t2) return;
  const b = new sim.Battle({formatid: FORMAT, seed: [g + 1, 11, 17, Math.floor(rng() * 1e6)]});
  b.setPlayer('p1', {name: 'p1', team: sim.Teams.pack(t1)}); b.setPlayer('p2', {name: 'p2', team: sim.Teams.pack(t2)});
  if (t1.some(s => /zoroark|zorua/i.test(s.species)) || t2.some(s => /zoroark|zorua/i.test(s.species))) return;
  if (!t1.concat(t2).every(s => D.species[toId(s.species)])) return;
  const order = [0, 1, 2, 3, 4, 5].sort(() => rng() - 0.5).slice(0, 3), order2 = [0, 1, 2, 3, 4, 5].sort(() => rng() - 0.5).slice(0, 3);
  // 引っ込むときのHP(さいせいりょくの前)
  const LEFT = new Map(), osw = b.actions.switchIn.bind(b.actions);
  b.actions.switchIn = function (pokemon, pos, ...r) { const o = pokemon.side.active[pos]; if (o) LEFT.set(o, o.hp); return osw(pokemon, pos, ...r); };
  b.choose('p1', 'team ' + order.map(i => i + 1).join('')); b.choose('p2', 'team ' + order2.map(i => i + 1).join(''));
  // アプリ: 対戦を始める
  EL = new Map(); TRUTH.clear(); t2.forEach(s => { const x = setOf(s); TRUTH.set(x.species, x); });
  const S = App.S; S.team = t1.map(setOf); S.opp6 = t2.map(s => toId(s.species)); S.pick = {sel: order.slice(), lead: order[0]}; S.hist = []; run('inferCache.clear()');
  run('startBattle(false)'); const B0 = App.B;
  if (!HIDDEN) B0.op.mons.forEach(m => { const t = TRUTH.get(m.base); m.ability = t.ability; m.item = t.item; });
  // 自分のポケモン: アプリの番号(slot)← → Showdown のポケモン
  const myP = B0.me.mons.map(m => b.p1.pokemon.find(p => p.set === b.p1.team[m.slot] || p.name === b.p1.team[m.slot].name && toId(p.set.species) === toId(t1[m.slot].species)));
  const opP = B0.op.mons.map((m, i) => b.p2.pokemon.find(p => toId(p.set.species) === toId(t2[i].species)));
  const idxMe = p => myP.indexOf(p), idxOp = p => opP.indexOf(p);
  const apMe = p => App.B.me.mons[idxMe(p)], apOp = p => App.B.op.mons[idxOp(p)];
  click({act: 'act', s: 'op', i: String(idxOp(b.p2.active[0]))});
  const askAb = () => { const q = App.B.abAsk; if (!HIDDEN || !q) return; const p = opP[q.i], ab = toId(p.set.ability); click({act: 'abask', v: q.abs.includes(ab) ? ab : ''}); };
  askAb();
  const where = {t: 0, L: []};
  const fail = (k, key, text) => { if (A.debug && (k + ' ' + key + ' ' + text).includes(A.debug)) console.log('DEBUG', k, key, text, '\n   ', where.L.filter(l => l && !l.startsWith('|t:')).join(' ¦ '), '\n    入力', JSON.stringify(where.input || null), '\n    アプリの流れ', (App.B.log || []).filter(x => x.t >= where.t).map(x => x.s).join(' ¦ ')); return {key, text: `${text}`}; };
  let bad = 0;
  // くらべる。stage: 'turn'(ターンの終わり)/'in'(出てきたあと)。played: 終わったターンの番号
  function compare(stage, played) {
    const B = App.B, T = `T${played}${stage === 'in' ? '(出たあと)' : ''}`;
    const one = (k, key, a, c, who) => { const ok = a === c; if (!ok) bad++; add(k, ok, ok ? null : fail(k, key, `${T} ${who}: アプリ ${a} / SD ${c}`)); };
    for (const [sd, side, ps] of [['me', b.p1, myP], ['op', b.p2, opP]]) {
      const P = B[sd], ap = side.active[0];
      one('場にいるポケモン', sd, P.active == null ? 'なし' : P.mons[P.active].base, ap.fainted && P.mons[P.active] && ps[P.active] !== ap ? '?' : P.mons[ps.indexOf(ap)].base, sd);
      P.mons.forEach((m, i) => {
        const p = ps[i]; if (!p || !side.pokemon.includes(p) || (sd === 'op' && !m.seen)) return;
        const who = `${sd}:${spKey(p)}(${p.ability},${toId(p.item) || '-'})${p === ap ? '' : ' 控え'}`, last = where.moves || '';
        if (sd === 'me') one('自分のHP', last, Math.round(m.hp * p.maxhp), p.hp, who);
        else { const a = m.hp * 100, c = p.hp / p.maxhp * 100, ok = (a <= 0) === (c <= 0) && Math.abs(a - c) <= 1.01; if (!ok) bad++; add('相手のHP', ok, ok ? null : fail('相手のHP', last, `${T} ${who}: アプリ ${a.toFixed(1)} / SD ${c.toFixed(1)}`)); }
        if (p.fainted || !p.hp || m.hp <= 0) return;
        one('状態異常', last, m.status || '', p.status || '', who);
        one('姿', last, m.transformInto || m.species + (m.disguiseBroken ? 'busted' : ''), p.transformed ? toId(p.species.id).replace('busted', '') : spKey(p), who);
        if (p.status === 'slp') one('ねむりの回数', last, (m.slpN || 0), p.statusState.startTime != null && p.statusState.time != null ? p.statusState.startTime - p.statusState.time : (m.slpN || 0), who);
        if (sd === 'me' || !HIDDEN) one('持ち物', last, (sd === 'me' ? run('myItem')(m) : m.itemGone ? null : m.item) || '', toId(p.item), who);
        if (p !== ap) return;
        one('能力変化', last, boTxt(m.boosts), boTxt(p.boosts), who);
        for (const v of VOL) { if (v === 'trapped' && p.volatiles.octolock) continue; if (v === 'encore' && m.encoreMove && p.moveSlots.some(z => z.id === m.encoreMove && z.pp <= 0)) continue; const a = (m.vol || []).includes(v), c = !!p.volatiles[v]; if (a || c) one('状態変化 ' + v, last, a, c, who); }
        const ty = p.getTypes(true).filter(t => t !== '???'), aty = run('RU').types(m).filter(t => t !== '???').slice(0, 3);
        one('タイプ', last, aty.join(), ty.join(), who);
        const kab = run('knownAbility')(sd, m);
        if (sd === 'me' || !HIDDEN) one('特性', last, kab === '_none' ? '' : kab || '', p.volatiles.gastroacid ? '' : toId(p.ability), who);
        one('出てすぐか', last, (m.turns_in || 1) <= 1, !p.activeMoveActions, who);
        if (p.status === 'tox') one('もうどくの回数', last, m.toxN || 0, p.statusState.stage || 0, who);
        // 技のしばり
        const lv = p.volatiles.lockedmove || p.volatiles.twoturnmove;
        one('あばれる・溜め', last, m.lock ? m.lock.move : '', lv ? toId(lv.move) : '', who);
        one('反動で動けない', last, !!m.recharge, !!p.volatiles.mustrecharge, who);
        if (p.volatiles.choicelock && (sd === 'me' || !HIDDEN)) { const lk = run('RU').lockedMove(sd, m); if (!lv) one('こだわりの固定', last, lk ? lk.move : '', toId(p.volatiles.choicelock.move), who); }
        if (p.volatiles.encore) one('アンコールの技', last, m.encoreMove || '', toId(p.volatiles.encore.move), who);
        if (p.volatiles.disable) one('かなしばりの技', last, m.disableMove || '', toId(p.volatiles.disable.move), who);
        if (p.moves.includes('ragefist')) one('ふんどのこぶしの回数', last, Math.min(6, m.hitN || 0), Math.min(6, p.timesAttacked || 0), who);
        if (p.moves.some(x => x === 'stompingtantrum' || x === 'temperflare') && stage === 'turn') one('前の技の失敗', last, !!m.lastFailed, p.moveLastTurnResult === false, who);
        if (p.moves.some(x => x === 'stockpile')) one('たくわえる', last, m.stockpile || 0, p.volatiles.stockpile ? p.volatiles.stockpile.layers : 0, who);
        if (p.volatiles.perishsong) one('ほろびのうた', last, 4 - (m.perishN || 0), p.volatiles.perishsong.duration, who);
      });
      for (const c of CONDS) { const a = P.conds[c] || 0, s = side.sideConditions[c], q = s ? s.layers || 1 : 0; if (a || q) { one('場 ' + c, where.moves || '', a, q, sd);
        if (a && q && s.duration) one('残り ' + c, where.moves || '', (P.condUntil || {})[c], played + s.duration, sd); } }
      one('たおれた数', where.moves || '', run('fainted')(sd), side.totalFainted, sd);
    }
    const W = {snow: 'snowscape', hail: 'snowscape', snowscape: 'snowscape'}, w = b.field.weather;
    one('天気', where.moves || '', B.weather || '', W[w] || w || '', '場'); one('フィールド', where.moves || '', B.terrain || '', b.field.terrain || '', '場');
    if (B.weather && w && b.field.weatherState.duration) one('残り 天気', where.moves || '', B.weatherUntil, played + b.field.weatherState.duration, B.weather);
    if (B.terrain && b.field.terrain && b.field.terrainState.duration) one('残り フィールド', where.moves || '', B.terrainUntil, played + b.field.terrainState.duration, B.terrain);
    const tr = b.field.pseudoWeather.trickroom, gr = b.field.pseudoWeather.gravity;
    one('トリックルーム', where.moves || '', !!B.trickroom, !!tr, '場'); if (tr && B.trickroom) one('残り トリックルーム', where.moves || '', B.trUntil, played + tr.duration, '場');
    one('じゅうりょく', where.moves || '', !!B.gravity, !!gr, '場'); if (gr && B.gravity) one('残り じゅうりょく', where.moves || '', B.gravityUntil, played + gr.duration, '場');
  }
  const benchOf = side => side.pokemon.map((p, i) => [p, i + 1]).filter(([p, i]) => !p.fainted && !p.isActive);
  where.moves = '先発'; where.L = b.log.slice(); compare('in', 0); if (bad && !A.keep) return;
  let guard = 0;
  while (!b.ended && b.turn < 40 && guard++ < 60) {
    const s1 = b.p1, s2 = b.p2, p1 = s1.active[0], p2 = s2.active[0], T = b.turn, len = b.log.length;
    const act1 = s1.activeRequest.active[0], act2 = s2.activeRequest.active[0];
    // 行動を選ぶ(ランダム: 交代1割、メガシンカ半分)
    const ch = (side, act, p) => { const be = benchOf(side), mv = act.moves.map((m, i) => [m, i + 1]).filter(([m]) => !m.disabled);
      if (be.length && !act.trapped && !act.maybeTrapped && rng() < 0.1) { const x = pick(be); return {kind: 'switch', p: x[0], s: 'switch ' + x[1]}; }
      const x = pick(mv); return {kind: x[0].id === 'recharge' ? 'recharge' : 'move', id: x[0].id, mega: !!act.canMegaEvo && rng() < 0.5, s: 'move ' + x[1]}; };
    const c1 = ch(s1, act1, p1), c2 = ch(s2, act2, p2);
    if (c1.id === 'struggle' || c2.id === 'struggle') { nEnd++; skips['わるあがき'] = (skips['わるあがき'] || 0) + 1; return; }
    const mega2 = c2.mega ? (D.items[toId(p2.item)] || {mega: []}).mega.find(x => D.species[x] && D.species[x].base === (D.species[spKey(p2)] || {}).base) : null;
    LEFT.clear(); const hp1 = new Map(s1.pokemon.map(p => [p, p.hp]));
    if (!b.choose('p1', c1.s + (c1.mega ? ' mega' : '')) || !b.choose('p2', c2.s + (c2.mega ? ' mega' : ''))) { nSkip++; return; }
    // ターンの途中の交代(とんぼがえり・だっしゅつボタン など)
    const mid = {p1: null, p2: null}; let g2 = 0;
    while (!b.ended && b.requestState === 'switch' && b.queue.list.some(a => a.choice === 'residual') && g2++ < 6) {
      for (const sd of ['p1', 'p2']) { const side = b[sd], r = side.activeRequest; if (!r || r.wait || !r.forceSwitch) continue;
        if (r.side && side.slotConditions[0] && side.slotConditions[0].revivalblessing) { const dead = side.pokemon.map((p, i) => [p, i + 1]).filter(([p]) => p.fainted), x = pick(dead); mid['rev' + sd] = x[0]; b.choose(sd, 'switch ' + x[1]); continue; }
        const x = pick(benchOf(side)); if (!x) { b.choose(sd, 'pass'); continue; } if (!mid[sd]) mid[sd] = x[0]; b.choose(sd, 'switch ' + x[1]); }
    }
    nTurn++;
    const L = b.log.slice(len), X = parseTurn(L); where.t = T; where.L = X.lines; where.moves = `${c1.kind === 'move' ? X.p1.move || c1.id : c1.kind} / ${c2.kind === 'move' ? X.p2.move || c2.id : c2.kind}`;
    const skipIt = why => { nEnd++; skips[why] = (skips[why] || 0) + 1; };
    if (X.called) return skipIt('ほかの技を出す技');
    if (c1.kind === 'move' && X.p1.move && X.p1.move !== c1.id) return skipIt('アンコールで自分の技が変わった');
    if (X.lines.some(l => /\|-activate\|.*Quick Claw/.test(l)) && A.noclaw) return skipIt('せんせいのツメ');
    if (X.lines.some(l => /\|-enditem\|.*Red Card/.test(l))) return skipIt('レッドカード');
    if (X.lines.some((l, i) => l.startsWith('|-damage|') && /\[from\] (Stealth Rock|Spikes)/.test(l) && /Emergency Exit|Wimp Out/.test(X.lines[i + 1] || ''))) return skipIt('設置技で ききかいひ');
    { const i = X.lines.findIndex(l => /\|-activate\|p1a.*Emergency Exit/.test(l)); if (i >= 0 && X.lines.slice(i).some(l => l.startsWith('|move|p2a'))) return skipIt('ききかいひのあとに 相手の技'); }
    if (X.lines.some((l, i) => l.startsWith('|-curestatus|') && /^\|cant\|/.test(X.lines[i + 1] || ''))) return skipIt('起きたターンに ひるんだ');
    if (X.lines.some(l => /\|move\|.*Parting Shot.*Magic Bounce/.test(l))) return skipIt('すてゼリフを跳ね返した');
    // ---- アプリに入力する ----
    EL = new Map(); run('formKind=null;formCtx=null');
    const B = App.B; B.noMega = false;
    if (c1.kind === 'move' && act1.canMegaEvo && !c1.mega) B.noMega = true;
    const input = where.input = {my: c1.kind + ' ' + (c1.id || '') + (c1.mega ? ' mega' : ''), op: c2.kind + ' ' + (X.p2.move || X.p2.cant || '')};
    if (c1.kind === 'switch') run('doUse')('switch', String(idxMe(c1.p))); else if (c1.kind === 'recharge') run('doUse')('recharge', ''); else run('doUse')('move', c1.id);
    let c = App.c; if (!c) { add('入力の画面', false, {key: 'なし', text: `T${T} ${JSON.stringify(input)}`}); return; }
    // メガシンカ
    if (c.canMega) click({act: 'tmega', v: c2.mega && mega2 ? mega2 : ''}); else if (c2.mega) gaps['メガシンカのボタンがない'] = (gaps['メガシンカのボタンがない'] || 0) + 1;
    // 相手の行動
    let oa = null;
    if (c2.kind === 'switch') oa = '__switch'; else if (X.p2.move) oa = X.p2.move; else if (X.p2.cant || X.p2.selfHit) oa = '__status'; else if (!p2.fainted && LEFT.has(p2)) oa = null; else oa = p2.fainted ? '__status' : null;
    if (oa && c.opAct !== oa) { if (!oa.startsWith('__') && !c.moveList.includes(oa)) c.moveList.unshift(oa); click({act: 'tact', v: oa}); }
    else if (!oa && c.opAct) click({act: 'tact', v: c.opAct});
    const drag1 = X.lines.some(l => l.startsWith('|drag|p1a')), drag2 = X.lines.some(l => l.startsWith('|drag|p2a'));
    if (c2.kind === 'switch') click({act: 'tsw', v: String(idxOp(c2.p))});
    else if (mid.p2 && X.lines.some(l => l.startsWith('|switch|p2a') && /\[from\] /.test(l)) && oa && !oa.startsWith('__') && (run('RU').fx(oa) || {}).pivot && shown('data-act="tsw"')) click({act: 'tsw', v: String(idxOp(mid.p2))});
    if (c1.kind === 'move' && mid.p1 && (run('RU').fx(c1.id) || {}).pivot) press({act: 'tpv', v: String(idxMe(mid.p1))}, `data-act="tpv" data-v="${idxMe(mid.p1)}"`, '自分の交代先のボタンがない');
    if (drag2 && c1.kind === 'move') { const to = s2.active[0], d = X.lines.filter(l => l.startsWith('|drag|p2a')).pop(), q = opP.find(p => p && d.startsWith('|drag|' + p.fullname.replace('p2:', 'p2a:'))) || to; press({act: 'tforce', v: String(idxOp(q))}, `data-act="tforce" data-v="${idxOp(q)}"`, '出てきた相手のボタンがない'); }
    if (drag1 && c2.kind === 'move') { const d = X.lines.filter(l => l.startsWith('|drag|p1a')).pop(), q = myP.find(p => p && d.startsWith('|drag|' + p.fullname.replace('p1:', 'p1a:'))); press({act: 'tfd', v: String(idxMe(q))}, `data-act="tfd" data-v="${idxMe(q)}"`, '引きずり出された自分のボタンがない'); }
    if (c1.kind === 'switch' && c2.kind === 'switch' && shown('data-act="tfirst"')) { const f = X.lines.findIndex(l => l.startsWith('|switch|p1a')) < X.lines.findIndex(l => l.startsWith('|switch|p2a')) ? 'me' : 'op'; if (App.c.first !== f) click({act: 'tfirst', v: f}); }
    // 先に動いた側
    if (X.p1.move && X.p2.move) { const f = X.order[0] === 'p1' ? 'me' : 'op'; const auto = run('turnFirstAuto')(App.c);
      if (auto) add('先に動いた側(自動)', auto === f, auto === f ? null : fail('先に動いた側(自動)', where.moves, `T${T} ${spKey(p1)}(${p1.ability}) ${c1.id} 対 ${spKey(p2)}(${p2.ability}) ${X.p2.move}: アプリ ${auto} / SD ${f}`));
      if (!auto || auto !== f) click({act: 'tfirst', v: f}); input.first = f; }
    else if (X.p2.move && c1.kind === 'move' && !X.p1.cant && !X.p1.selfHit) click({act: 'tfirst', v: 'op'});
    if (c1.kind === 'move' && (X.p1.cant || X.p1.selfHit) && !App.c.myNoAct) press({act: 'tnoact'}, 'data-act="tnoact"', '自分は動けなかったのボタンがない');
    if (c1.kind === 'move' && X.p1.move && App.c.myNoAct) click({act: 'tnoact'});
    // 技ごとの「起きたこと」
    for (const [sd, me, mid2, foeSd] of [['me', 'p1', c1.kind === 'move' ? X.p1.move : null, 'p2'], ['op', 'p2', c2.kind === 'move' ? X.p2.move : null, 'p1']]) {
      if (!mid2 || !D.moves[mid2]) continue; const seg = X[me].seg, RU = run('RU'), mv = D.moves[mid2];
      RU.chances(mid2, 'a', 'b').forEach(x => { const s = RU.secOf(mid2)[x.i]; let hap = false;
        if (s.b) hap = Object.entries(s.b).every(([k, v]) => seg.some(l => l.startsWith(v < 0 ? '|-unboost|' : '|-boost|') && at(foeSd, l) && l.split('|')[3] === k && !/\[from\]/.test(l)));
        else if (s.sb) hap = Object.entries(s.sb).every(([k, v]) => seg.some(l => l.startsWith(v < 0 ? '|-unboost|' : '|-boost|') && at(me, l) && l.split('|')[3] === k && !/\[from\]/.test(l)));
        else if (s.st) hap = seg.some(l => l.startsWith('|-status|') && at(foeSd, l) && l.split('|')[3] === s.st && !/\[from\]/.test(l));
        else if (s.v) hap = seg.some(l => l.startsWith('|-start|') && at(foeSd, l) && arg(l) === s.v);
        if (hap) press({act: 'tch', s: sd, i: String(x.i)}, `data-act="tch" data-s="${sd}" data-i="${x.i}"`, '追加効果のボタンがない'); });
      if (mv.cat === 'Status') { const miss = seg.some(l => /^\|-(miss|fail|immune)\|/.test(l) || /^\|-activate\|.*(Protect|Shield|Bunker|Bulwark|Trap|Obstruct)/.test(l) || l.startsWith('|-notarget')) && !seg.some(l => /^\|-(start|status|boost|unboost|sidestart|weather|fieldstart|heal|clearallboost)\|/.test(l));
        if (miss) { input.miss = (input.miss || '') + sd; if (shown(`data-act="tmiss" data-s="${sd}"`)) click({act: 'tmiss', s: sd}); else if (/^(normal|any|adjacentFoe|randomNormal|allAdjacentFoes|allAdjacent)$/.test(mv.target)) { const k = `失敗を入れるボタンがない ${mid2}`; gaps[k] = (gaps[k] || 0) + 1; } } }
      if (mv.cat !== 'Status' && seg.some(l => l.startsWith('|-miss|') || l.startsWith('|-immune|')) && shown(`みがわりにも当たらなかった`)) press({act: 'tmiss', s: sd}, `data-act="tmiss" data-s="${sd}"`, 'みがわりに外れたボタンがない');
      const hc = seg.filter(l => l.startsWith('|-hitcount|')).pop(); if (hc) { const n = hc.split('|')[3]; if (shown(`data-act="thits" data-s="${sd}" data-v="${n}"`)) click({act: 'thits', s: sd, v: n}); }
      if (seg.some(l => l.startsWith('|-crit|') && at(foeSd, l))) doc.getElementById(sd === 'me' ? 'tMC' : 'tOC').checked = true;
      // みがわりが消えた
      const hitSub = shown(`data-act="tsub" data-s="${sd === 'me' ? 'op' : 'me'}"`); if (hitSub) { const broke = seg.some(l => l.startsWith('|-end|') && at(foeSd, l) && /Substitute/.test(l)), on2 = sd === 'me' ? 'op' : 'me'; if (shown(`data-act="tsub" data-s="${on2}" data-v="${broke ? 1 : 0}"`)) click({act: 'tsub', s: on2, v: broke ? '1' : '0'}); }
      // 接触・受けたときの特性(運)
      for (const l of seg) { const m = /\[from\] ability: ([^|]+)/.exec(l); if (!m) continue; const ab = toId(m[1]);
        if (l.startsWith('|-status|') && at('p1', l) && sd === 'me' && shown(`data-act="tabst" data-v="${ab}"`)) click({act: 'tabst', v: ab});
        else if ((l.startsWith('|-status|') || l.startsWith('|-start|')) && ['flamebody', 'static', 'poisonpoint', 'effectspore', 'poisontouch', 'cursedbody', 'toxicchain'].includes(ab)) press({act: 'tabev', v: sd + ':' + ab}, `data-act="tabev" data-v="${sd}:${ab}"`, `特性のボタンがない ${ab}(${sd})`); }
      if (seg.some(l => l.startsWith('|-enditem|') && /Cursed Body/.test(l))) continue;
      const after = (sd === 'me' ? p1 : p2); if (App.B[sd].mons[App.B[sd].active].lock && !App.B[sd].mons[App.B[sd].active].lock.charge && after.volatiles.lockedmove) { if (shown(`data-act="tcont" data-s="${sd}"`)) click({act: 'tcont', s: sd}); }
      if (mid['rev' + me]) press({act: 'trevive', s: sd, v: String((sd === 'me' ? idxMe : idxOp)(mid['rev' + me]))}, 'data-act="trevive"', '復活のボタンがない');
    }
    // こんらんが解けた・つかれはてて こんらんした(しなかった)・ムラっけ
    for (const [sd, me, ch] of [['me', 'p1', c1], ['op', 'p2', c2]]) {
      if (X.lines.some(l => l.startsWith('|-end|') && at(me, l) && arg(l) === 'confusion')) press({act: 'tconf', s: sd}, `data-act="tconf" data-s="${sd}"`, `こんらんが解けたのボタンがない(${sd})`);
      if (shown(`data-act="tfat" data-s="${sd}"`)) { const f = X.lines.some(l => l.startsWith('|-start|') && at(me, l) && /\[fatigue\]/.test(l)); click({act: 'tfat', s: sd, v: f ? '1' : '0'}); }
      const eo = X.eot.filter(l => /^\|-(un)?boost\|/.test(l) && at(me, l)); if ((sd === 'me' ? s1 : s2).active[0].ability === 'moody' && eo.length) for (const l of eo) { const k = l.startsWith('|-boost|') ? 'up' : 'dn', v = l.split('|')[3]; press({act: 'tmoody', s: sd, k, v}, `data-act="tmoody" data-s="${sd}" data-k="${k}" data-v="${v}"`, 'ムラっけのボタンがない'); }
    }
    // 見えた特性・持ち物(相手の型を知らないとき)
    if (HIDDEN) { const tgm = run('turnTargets')(App.c).op, p = opP[App.B.op.mons.indexOf(tgm)], nm2 = p.fullname.replace('p2:', 'p2a:');
      for (const l of X.lines) { const own = l.split('|')[2] === nm2, m1 = /ability: ([^|]+)/.exec(l), of = /\[of\] (p2a?: [^|]+)/.exec(l), byMe = own || (of && of[1].replace('p2:', 'p2a:') === nm2);
        let ab = byMe && m1 ? toId(m1[1]) : l.startsWith('|-ability|') && own ? toId(l.split('|')[3]) : null; if (ab && !tgm.ability && !tgm.abilityNow && !D.species[tgm.species].mega && !App.c.rev.ab && shown(`data-k="ab" data-v="${ab}"`)) click({act: 'trev', k: 'ab', v: ab});
        if (/\[of\] p1/.test(l)) continue; const it = /\[from\] item: ([^|]+)/.exec(l), en = l.startsWith('|-enditem|') && own ? toId(l.split('|')[3]) : null, ii = en || (it && (of ? of[1].replace('p2:', 'p2a:') === nm2 : own) ? toId(it[1]) : null);
        if (ii && !App.c.rev.item && !tgm.item && !tgm.itemGone && shown(`data-k="item" data-v="${ii}"`)) click({act: 'trev', k: 'item', v: ii}); } }
    // 見えた持ち物(きのみ)・バインドの終わり
    for (const [sd, me] of [['me', 'p1'], ['op', 'p2']]) { if (X.lines.some(l => l.startsWith('|-enditem|') && at(me, l) && /Sitrus Berry|Oran Berry/.test(l) && /\[eat\]/.test(l))) press({act: 'tberry', s: sd}, `data-act="tberry" data-s="${sd}"`, 'きのみのボタンがない');
      if (shown(`data-act="ttrap" data-s="${sd}"`) && X.eot.some(l => l.startsWith('|-end|') && at(me, l) && /partiallytrapped/.test(l))) click({act: 'ttrap', s: sd}); }
    // 長く続く天気・壁
    if (!b.ended) for (const m of [...EL.values()].map(e => e.innerHTML).join('').matchAll(/data-act="tlong" data-k="([^"]+)" data-v="(\d)"/g)) { const k = m[1], f = b.field, on = k === 'weather' ? !!f.weather && f.weatherState.duration > 0 : k === 'terrain' ? !!f.terrain : !!s2.sideConditions[k.slice(3)]; if ((m[2] === '1') === on) click({act: 'tlong', k, v: m[2]}); }
    // HP: ターンの終わりの、画面の数字
    c = App.c; const tg = run('turnTargets')(c), tp1 = myP[App.B.me.mons.indexOf(tg.me)], tp2 = opP[App.B.op.mons.indexOf(tg.op)];
    const hpAt = p => p.isActive || !LEFT.has(p) ? p.hp : LEFT.get(p);
    const oaV = run('D') && tp2 ? (h => h <= 0 ? 0 : Math.max(1, Math.min(h < tp2.maxhp ? 99 : 100, Math.round(h / tp2.maxhp * 100))))(hpAt(tp2)) : 0, maV = hpAt(tp1);
    input.left = !tp2 || !tp2.isActive;
    input.vals = {ob: doc.getElementById('tOB').value, oa: oaV, mb: doc.getElementById('tMB').value, ma: maV}; input.c = {opAct: c.opAct, swTo: c.swTo, first: c.first, mega: c.mega, myCh: c.myCh, opCh: c.opCh, pv: c.myPivotTo};
    doc.getElementById('tOA').value = String(oaV); doc.getElementById('tMA').value = String(maV); c.touched.op = c.touched.me = true;
    // ダメージの目安(画面の「計算では 今X〜Y」の元。先に動いた側の技で変わった能力なども入る)の中に、実際のダメージが入るか
    if (!A.norange) { const s0 = run('solveTurn')(Object.assign(c, {vals: run('readVals()')}));
      if (s0) for (const [sd, me, foeSd, tp] of [['op', 'p1', 'p2', tp2], ['me', 'p2', 'p1', tp1]]) { const R0 = s0.r.T[sd], mv0 = X[me].move; if (!R0.hit || !R0.ob || !mv0 || !tp || !tp.baseMaxhp) continue;
        const d = dealt(b, T, me, foeSd); if (!d || d.crit || d.n && !mv0) continue; const g = run('rangeAt')(c, sd, R0); if (!g) continue;
        const k = 'ダメージの目安', scale = sd === 'op' ? tp.maxhp / R0.mx : 1, lo = g[0] * scale, hi = g[1] * scale, tol = sd === 'op' ? tp.maxhp * 0.006 + 1 : 1, ok = d.ko || d.left === 1 ? hi + tol >= d.v : d.v >= lo - tol && d.v <= hi + tol;
        add(k, ok, ok ? null : fail(k, mv0, `T${T} ${me} ${mv0}: 目安 ${lo.toFixed(1)}〜${hi.toFixed(1)} / 実際 ${d.v}${d.ko ? '(たおれた)' : ''} ${JSON.stringify({sp: R0.ob.opSpecies, bo: R0.ob.opBoosts, it: R0.ob.opItem, me: R0.ob.me, f: R0.ob.field, bp: R0.ob.bp})}`)); } }
    // 当たったかどうかが、HPだけでは分からないとき: 画面の見立てがちがっていれば直す
    run('drawTurnPreview()');
    for (const [sd, me, box, foeSd] of [['op', 'p1', 'tOP', 'p2'], ['me', 'p2', 'tMP', 'p1']]) { const h = doc.getElementById(box).innerHTML, m = /data-act="thitsel" data-s="(\w+)" data-v="(\d)"/.exec(h); if (!m) continue;
      const real = X[me].seg.some(l => (l.startsWith('|-damage|') && at(foeSd, l) && !/\[from\]/.test(l)) || (l.startsWith('|-end|') && /Substitute/.test(l) && at(foeSd, l)));
      if (!b.ended) add('当たったかの見立て', (m[2] === '0') === real, (m[2] === '0') === real ? null : fail('当たったかの見立て', where.moves, `T${T} ${sd} アプリ ${m[2] === '0' ? '当たった' : '当たっていない'} / SD ${real ? '当たった' : '当たっていない'}`));
      if ((m[2] === '0') !== real) click({act: 'thitsel', s: m[1], v: m[2]}); }
    for (const [sd, me, box] of [['op', 'p2', 'tOP'], ['me', 'p1', 'tMP']]) { const m = /data-act="tacted" data-s="(\w+)" data-v="(\d)"/.exec(doc.getElementById(box).innerHTML); if (!m) continue; const real = !!X[me].move;
      if (!b.ended) add('倒れる前に動いたかの見立て', (m[2] === '0') === real, (m[2] === '0') === real ? null : fail('倒れる前に動いたかの見立て', where.moves, `T${T} ${sd} アプリ ${m[2] === '0'} / SD ${real}`)); if ((m[2] === '0') !== real) click({act: 'tacted', s: m[1], v: m[2]}); }
    doc.getElementById('fErr').textContent = '';
    if (A.dump && where.moves.includes(A.dump)) { const s = run('solveTurn')(Object.assign(c, {vals: run('readVals()')})); console.log('DUMP', T, where.moves, JSON.stringify({A: s.A, F: s.F, amb: s.amb, me: s.r.T.me, op: s.r.T.op, sv: s.sv, est: c.estC, touched: c.touched})); }
    run('saveTurn()');
    if (run('formKind') === 'turn') { add('入力の画面', false, fail('入力の画面', '記録できない', `T${T} ${doc.getElementById('fErr').textContent} ${JSON.stringify(input)}`)); return; } else add('入力の画面', true);
    for (const m of App.B.op.mons) for (const o of m.obs || []) if (!o.__L) Object.defineProperty(o, '__L', {value: `T${T} 入力${JSON.stringify(input.vals)} ` + X.lines.filter(l => l && l !== '|' && !/supereff|resisted|upkeep|^.turn/.test(l)).join(' ¦ '), enumerable: false});
    if (b.ended) break;
    // ---- 入れ替わったポケモンを選ぶ ----
    let Bn = App.B;
    // ターンの終わりのダメージで ききかいひ: 次に出すポケモンを選んでから、くらべる
    const eotExit = b.requestState === 'switch' && b.sides.some(s => s.activeRequest && s.activeRequest.forceSwitch && !s.active[0].fainted);
    if (!eotExit) {
    if (Bn.pivot && !s1.active[0].fainted && idxMe(s1.active[0]) !== Bn.me.active) run('doUse')('switch', String(idxMe(s1.active[0])));
    if ((Bn.op.active == null || Bn.op.mons[Bn.op.active].hp <= 0) && !s2.active[0].fainted) click({act: 'act', s: 'op', i: String(idxOp(s2.active[0]))});
    if (Bn.me.mons[Bn.me.active].hp <= 0 && !s1.active[0].fainted) run('doUse')('switch', String(idxMe(s1.active[0])));
    compare('turn', T); if (bad && !A.keep) return; }
    // たおれたあとの交代
    if (b.requestState === 'switch') {
      const need = {}; for (const sd of ['p1', 'p2']) { const r = b[sd].activeRequest; if (r && !r.wait && r.forceSwitch) need[sd] = pick(benchOf(b[sd])); }
      const l0 = b.log.length; for (const sd of Object.keys(need)) b.choose(sd, 'switch ' + need[sd][1]);
      where.L = b.log.slice(l0); where.moves = '出た: ' + Object.keys(need).map(sd => spKey(need[sd][0]) + '(' + need[sd][0].ability + ')').join(' / '); where.input = null;
      if (need.p2) click({act: 'act', s: 'op', i: String(idxOp(need.p2[0]))});
      if (need.p1) run('doUse')('switch', String(idxMe(need.p1[0])));
      if (need.p2) askAb();
      if (b.ended) break;
      // 出てすぐ設置技などで倒れた
      if (b.requestState === 'switch') { skipIt('出てすぐ倒れた'); return; }
      compare('in', T); if (bad && !A.keep) return;
    }
  }
  // 型の推定: 記録から、本当の型が残っているか(残らないときは、どの記録が本当の型と合わないかも出す)
  if (A.infer) for (const m of App.B.op.mons) { if (!m.obs || !m.obs.length) continue; const t = TRUTH.get(m.base), inf = run('inferOf')(m); if (!inf) continue; const K = run('K');
    const eff = (n, st) => { const x = D.natures[n] || {}; return x.plus === st && x.minus !== st ? '+' : x.minus === st && x.plus !== st ? '-' : '0'; };
    const has = r => r.combos.some(q => Object.entries(q.sp).every(([st, v]) => v.includes(t.sp[st] || 0) && eff(q.nat.id, st) === eff(t.nature, st)) && (!q.hp || q.hp.includes(t.sp.hp || 0)));
    const ok = has(inf) && inf.dropped == null && !inf.widened; if (ok) { add('型の推定', true); continue; }
    const one = o => K.infer({species: m.species, item: m.item || t.item, ability: m.ability || t.ability}, [Object.assign({}, o)]), badObs = m.obs.filter(o => { try { return !has(one(o)); } catch (e) { return false; } });
    const rng = o => { try { const sp = K.oppSpec({species: m.species}, o, t.nature, o.opItem === '_none' ? null : o.opItem || t.item, o.opAbility || t.ability, t.sp), mx = K.maxHP(o.opSpecies, t.sp.hp || 0); if (o.kind === 'def') { if (o.before < 100) sp.curHP = Math.round(o.before / 100 * mx); const r = K.rolls(o.me, sp, o.move, o.crit, o.field, true, o.bp); return `本当の型なら ${(r.min / mx * 100).toFixed(1)}〜${(r.max / mx * 100).toFixed(1)}%${r.per ? ' 連続' : ''}`; } if (o.kind === 'off') { if (o.opHP < 1) sp.curHP = Math.round(o.opHP * mx); const r = K.rolls(sp, o.me, o.move, o.crit, o.field, false, o.bp); return `本当の型なら ${r.min}〜${r.max}${r.per ? ' 連続' : ''} 実際 ${o.before - o.after}`; } if (o.kind === 'spe') return `速さ 相手${K.speed(sp, o.field, o.field.opConds)} 自分${K.speed(o.me, o.field, o.field.meConds)}`; return JSON.stringify(o).slice(0, 200); } catch (e) { return e.message; } };
    const why = badObs.map(o => `${o.__L ? '[' + o.__L + '] ' : ''}<${rng(o)}${o.bp ? ' 威力' + o.bp : ''}${o.hits ? ' ' + o.hits + '回' : ''}> ${o.kind} ${o.move || o.first}${o.before != null ? ' ' + o.before + '→' + o.after : ''}${o.crit ? '(急所)' : ''} 許すずれ${(o.tol || 0).toFixed(1)}/${o.tolHP || 0} 場${JSON.stringify(Object.fromEntries(Object.entries(o.field || {}).filter(([, v]) => v && JSON.stringify(v) !== '{}')))} 相手${o.opSpecies}${JSON.stringify(o.opBoosts || {})}${o.opStatus || ''}${o.opItem || ''}${o.opTypes ? o.opTypes.join('/') : ''} 自分${o.me.species}(${o.me.ability},${o.me.item})${JSON.stringify(o.me.boosts || {})}${o.me.status || ''}`);
    add('型の推定', false, {key: badObs.length ? '記録 ' + badObs[0].kind + ' ' + (badObs[0].move || '') : '組み合わせ', text: `${m.base}(${t.ability},${t.item},${t.nature},${JSON.stringify(t.sp)}) 候補 ${inf.combos.length} 外した ${inf.dropped} 広げた ${!!inf.widened} 合わない記録: ${why.join(' ‖ ') || 'なし(全部では合わない)'}`}); }
}
const t0 = Date.now();
for (let g = 0; g < GAMES; g++) { try { play(g); nGame++; } catch (e) { errs++; if (errs <= 3) console.log('エラー', e.stack.split('\n').slice(0, 6).join('\n')); } }
let tot = [0, 0];
for (const [k, [ok, n]] of Object.entries(stat)) { tot[0] += ok; tot[1] += n; if (ok < n || A.all) console.log(`  ${k}: ${ok}/${n}`); }
const rows = Object.entries(cat).sort((a, b) => b[1].n - a[1].n);
for (const [k, v] of rows.slice(0, SHOW)) { console.log(`  [${v.n}] ${k}`); for (const e of v.ex.slice(0, A.ex ? 3 : 1)) console.log('       ' + e); }
if (Object.keys(gaps).length) console.log('  画面で入れられないこと: ' + Object.entries(gaps).sort((a, b) => b[1] - a[1]).slice(0, 20).map(([k, v]) => `${k} ${v}`).join(' / '));
if (Object.keys(warns).length) console.log('  注意の出力: ' + Object.entries(warns).sort((a, b) => b[1] - a[1]).slice(0, 8).map(([k, v]) => `${k} ×${v}`).join(' / '));
console.log(`画面の流れ: ${tot[0]}/${tot[1]} 一致 (${(tot[0] / Math.max(1, tot[1]) * 100).toFixed(3)}%)・${nGame}戦 ${nTurn}ターン・途中で終えた ${JSON.stringify(skips)}・${Math.round((Date.now() - t0) / 1000)}秒・エラー ${errs}`);
const MIN = parseFloat(A['min-match'] || '0');
process.exit(errs > GAMES / 50 || (MIN && tot[0] / Math.max(1, tot[1]) < MIN) ? 1 : 0);
