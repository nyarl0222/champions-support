// Showdownの対戦ログ(プロトコルの行)を読んで、盤面の状態を追いかける。
// pokeai/tracker.py をそのまま移したもの(学習データの盤面の見え方と、自己対戦のボットの見え方をそろえる)。
'use strict';
const STATUSES = ['brn', 'par', 'psn', 'tox', 'slp', 'frz'];
const toId = s => String(s || '').toLowerCase().replace(/[^a-z0-9]/g, '');

class Mon {
  constructor(nick, species) {
    this.nick = nick; this.species = toId(species); this.hp = 1.0; this.status = null; this.boosts = {};
    this.moves = []; this.item = null; this.ability = null; this.fainted = false; this.mega = false; this.vol = new Set();
    this.turns_in = 0; this.last_move = null; this.seen = false; this.orig = null; this.item_gone = false;
    this.types = null; this.protean_used = false; // 対戦中に変わったタイプ(へんげんじざいなど)と、へんげんじざい・リベロを使ったか
  }
  resetOnSwitchOut() {
    if (this.orig) { this.species = this.orig; this.orig = null; }
    this.boosts = {}; this.vol = new Set(); this.turns_in = 0; this.last_move = null; this.types = null; this.protean_used = false;
  }
}

class Side {
  constructor(sid) { this.sid = sid; this.name = null; this.preview = []; this.mons = new Map(); this.active = null; this.conds = {}; this.teamsize = 3; this.used_mega = false; }
  alive() { return [...this.mons.values()].filter(m => !m.fainted); }
}

function parseHp(s) {
  if (!s) return [null, null];
  const parts = s.split(' '), hp = parts[0], st = parts[1] || null;
  let frac = null;
  // チャンピオンズでは、ちょうど20%・50%のときに色の文字が付く(例: 50/100g)
  if (hp.includes('/')) { const [a, b] = hp.split('/').map(x => Number(x.replace(/[gyr]$/, ''))); frac = b > 0 ? a / b : 0; if (Number.isNaN(frac)) frac = null; }
  else if (Number(hp) === 0) frac = 0;
  return [frac, st];
}
function splitIdent(ident) {
  if (!ident || !ident.includes(':')) return [null, null];
  const i = ident.indexOf(':');
  return [ident.slice(0, 2), ident.slice(i + 1).trim()];
}
function fromTags(parts) {
  const t = {};
  for (const p of parts) { if (p.startsWith('[from]')) t.from = p.slice(6).trim(); else if (p.startsWith('[of]')) t.of = p.slice(4).trim(); }
  return t;
}

class BattleState {
  constructor() { this.sides = {p1: new Side('p1'), p2: new Side('p2')}; this.turn = 0; this.weather = null; this.terrain = null; this.trickroom = false; this.gravity = false; this.winner = null; }
  other(sid) { return sid === 'p1' ? 'p2' : 'p1'; }
  mon(ident, details) {
    const [sid, nick] = splitIdent(ident);
    if (!sid) return [null, null];
    const side = this.sides[sid];
    let m = side.mons.get(nick);
    if (!m) { m = new Mon(nick, details ? details.split(',')[0] : nick); side.mons.set(nick, m); }
    return [side, m];
  }
  feed(line) {
    if (!line.startsWith('|')) return;
    const parts = line.split('|');
    const cmd = parts[1], a = parts.slice(2);
    const h = H[cmd];
    if (!h) return;
    try { h.call(this, a); } catch (e) { /* 想定外の行は読み飛ばす */ }
  }
  revealFrom(tags, m) {
    const fr = tags.from || '';
    // ゴツゴツメットなど: [of] があれば、持ち物の持ち主はそちら(ダメージを受けた側ではない)
    if (fr.startsWith('item:')) { let holder = m; if (tags.of) holder = this.mon(tags.of)[1]; holder.item = toId(fr.slice(5)); }
    else if (fr.startsWith('ability:')) { let holder = m; if (tags.of) holder = this.mon(tags.of)[1]; holder.ability = toId(fr.slice(8)); }
  }
}

function switchIn(a) {
  const [side, m] = this.mon(a[0], a[1]);
  if (side.active && side.active !== m) side.active.resetOnSwitchOut();
  const sp = toId(a[1].split(',')[0]);
  if (sp) m.species = sp;
  side.active = m; m.seen = true; m.turns_in = 0; m.last_move = null;
  const [frac, st] = parseHp(a[2]);
  if (frac !== null) m.hp = frac;
  m.status = STATUSES.includes(st) ? st : null;
}
function hpLine(a) {
  const [, m] = this.mon(a[0]);
  const [frac, st] = parseHp(a[1]);
  if (frac !== null) m.hp = frac;
  if (st === 'fnt' || frac === 0) m.hp = 0; else if (STATUSES.includes(st)) m.status = st;
  this.revealFrom(fromTags(a.slice(2)), m);
}
function boost(a, sign) {
  const [, m] = this.mon(a[0]);
  m.boosts[a[1]] = Math.max(-6, Math.min(6, (m.boosts[a[1]] || 0) + sign * parseInt(a[2], 10)));
}
function detailsChange(a) { const [, m] = this.mon(a[0]); m.species = toId(a[1].split(',')[0]); if (m.species.includes('mega')) { m.mega = true; m.types = null; } }
const H = {
  player(a) { if (a.length >= 2 && a[1]) this.sides[a[0]].name = a[1]; },
  poke(a) { this.sides[a[0]].preview.push(toId(a[1].split(',')[0])); },
  teamsize(a) { this.sides[a[0]].teamsize = parseInt(a[1], 10); },
  turn(a) { this.turn = parseInt(a[0], 10); for (const s of Object.values(this.sides)) if (s.active) s.active.turns_in += 1; },
  win(a) { this.winner = a[0]; },
  switch: switchIn, drag: switchIn,
  replace(a) { const [, m] = this.mon(a[0], a[1]); m.species = toId(a[1].split(',')[0]); },
  detailschange: detailsChange, '-formechange': detailsChange,
  '-mega'(a) { const [side, m] = this.mon(a[0]); m.mega = true; side.used_mega = true; if (a[2]) m.item = toId(a[2]); },
  '-damage': hpLine, '-heal': hpLine, '-sethp': hpLine,
  faint(a) { const [, m] = this.mon(a[0]); m.fainted = true; m.hp = 0; },
  '-status'(a) { const [, m] = this.mon(a[0]); m.status = a[1]; },
  '-curestatus'(a) { const [, m] = this.mon(a[0]); m.status = null; },
  '-cureteam'(a) { const [side] = this.mon(a[0]); for (const m of side.mons.values()) m.status = null; },
  '-boost'(a) { boost.call(this, a, 1); }, '-unboost'(a) { boost.call(this, a, -1); },
  '-setboost'(a) { const [, m] = this.mon(a[0]); m.boosts[a[1]] = parseInt(a[2], 10); },
  '-clearboost'(a) { const [, m] = this.mon(a[0]); m.boosts = {}; },
  '-clearallboost'() { for (const s of Object.values(this.sides)) for (const m of s.mons.values()) m.boosts = {}; },
  '-clearnegativeboost'(a) { const [, m] = this.mon(a[0]); for (const k of Object.keys(m.boosts)) if (m.boosts[k] < 0) delete m.boosts[k]; },
  '-invertboost'(a) { const [, m] = this.mon(a[0]); for (const k of Object.keys(m.boosts)) m.boosts[k] = -m.boosts[k]; },
  move(a) {
    const [, m] = this.mon(a[0]); const mid = toId(a[1]); const tags = fromTags(a.slice(2));
    if (!('from' in tags) && !m.moves.includes(mid) && mid !== 'struggle') m.moves.push(mid);
    m.last_move = mid;
  },
  '-item'(a) { const [, m] = this.mon(a[0]); m.item = toId(a[1]); },
  '-enditem'(a) { const [, m] = this.mon(a[0]); m.item = toId(a[1]); m.item_gone = true; },
  '-ability'(a) { const [, m] = this.mon(a[0]); m.ability = toId(a[1]); },
  '-weather'(a) {
    if (!a.slice(1).includes('[upkeep]')) this.weather = a[0] === 'none' ? null : toId(a[0]);
    const t = fromTags(a.slice(1));
    if (t.of && (t.from || '').startsWith('ability:')) this.mon(t.of)[1].ability = toId(t.from.slice(8));
  },
  '-fieldstart'(a) { const f = toId(a[0].replace('move:', '')); if (f === 'trickroom') this.trickroom = true; else if (f === 'gravity') this.gravity = true; else if (f.endsWith('terrain')) this.terrain = f; },
  '-fieldend'(a) { const f = toId(a[0].replace('move:', '')); if (f === 'trickroom') this.trickroom = false; else if (f === 'gravity') this.gravity = false; else if (f.endsWith('terrain')) this.terrain = null; },
  '-sidestart'(a) { const s = this.sides[a[0].slice(0, 2)], c = toId(a[1].replace('move:', '')); s.conds[c] = (s.conds[c] || 0) + 1; },
  '-sideend'(a) { delete this.sides[a[0].slice(0, 2)].conds[toId(a[1].replace('move:', ''))]; },
  '-start'(a) {
    const [, m] = this.mon(a[0]); let v = toId(a[1].replace('move:', '').replace('ability:', '')); if (v.startsWith('perish')) v = 'perishsong';
    // タイプが変わった(へんげんじざい・リベロなら、場に出ているあいだはもう使えない)
    if (v === 'typechange' && a[2]) { m.types = a[2].split('/').filter(Boolean); if (a.slice(3).some(x => /ability: (Protean|Libero)/.test(x))) m.protean_used = true; }
    m.vol.add(v);
  },
  '-transform'(a) { const [, m] = this.mon(a[0]); const [, t] = this.mon(a[1]); m.orig = m.orig || m.species; m.species = t.species; m.boosts = Object.assign({}, t.boosts); },
  '-end'(a) { const [, m] = this.mon(a[0]); m.vol.delete(toId(a[1].replace('move:', ''))); },
};

// 片方のプレイヤーから見えるログ: |split|pN の次の行はその人だけの行(正確なHP)、その次は全員に見える行
function viewLines(lines, sid) {
  const out = [];
  for (let i = 0; i < lines.length; i++) {
    const ln = lines[i];
    if (ln.startsWith('|split|')) {
      const who = ln.slice(7);
      out.push(who === sid ? lines[i + 1] : lines[i + 2]);
      i += 2;
      continue;
    }
    out.push(ln);
  }
  return out;
}

module.exports = {BattleState, Mon, viewLines, parseHp, splitIdent, toId, STATUSES};
