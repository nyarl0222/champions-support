// 自己対戦で使うパーティを作る。
//  1. teams/*.txt(自分のパーティ。Showdownの書き出し形式)
//  2. 上位勢のリプレイの選出画面に出た6匹(並びはそのまま)に、上位勢がよく使う技・持ち物・特性を入れたもの
//  3. リプレイがないときは、よく使われるポケモンから6匹を選んだもの
// どれもShowdownのルールのチェックを通ったものだけを使う。
'use strict';
const fs = require('fs');
const path = require('path');
const {toId} = require('./tracker');

const FALLBACK_ITEMS = ['sitrusberry', 'focussash', 'lifeorb', 'leftovers', 'choicescarf', 'choiceband', 'choicespecs', 'assaultvest',
  'rockyhelmet', 'lumberry', 'expertbelt', 'mysticwater', 'charcoal', 'magnet', 'miracleseed', 'blackglasses', 'spelltag', 'sharpbeak'];

function rngPick(rng, arr) { return arr[Math.floor(rng() * arr.length)]; }

class TeamMaker {
  constructor(app, sim, format, rng) {
    this.D = app.D; this.sim = sim; this.format = format; this.rng = rng;
    this.validator = sim.TeamValidator.get(format);
    this.setCache = new Map();
  }

  // リプレイで「同じポケモンが持っていた持ち物と、使った技・特性」を集める(使用率の合計だけだと、
  // たとえば物理のガブリアスの技と、特殊で戦うメガガブリアスZの石が混ざってしまうため)
  learnSets(dirs, minRating) {
    const {BattleState} = require('./tracker');
    this.obs = {};
    for (const d of dirs) {
      if (!d || !fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d).filter(x => x.endsWith('.json'))) {
        let log;
        try { log = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')).log; } catch (e) { continue; }
        const rating = {p1: 0, p2: 0};
        for (const ln of log.split('\n')) { const p = ln.split('|'); if (p[1] === 'player' && p[5] && /^\d+$/.test(p[5].trim())) rating[p[2]] = parseInt(p[5], 10); if (p[1] === 'start') break; }
        const st = new BattleState();
        for (const ln of log.split('\n')) st.feed(ln);
        for (const sid of ['p1', 'p2']) {
          if (rating[sid] < minRating) continue;
          for (const m of st.sides[sid].mons.values()) {
            const sd = this.D.species[m.species]; if (!sd) continue;
            const base = sd.base || m.species;
            (this.obs[base] = this.obs[base] || []).push({item: m.item, moves: m.moves.slice(), ability: m.ability});
          }
        }
      }
    }
    return Object.keys(this.obs).length;
  }

  // メガストーンを持たせるときは、メガシンカ後の姿で物理か特殊かを決める
  megaFormOf(base, item) {
    const it = this.D.items[item];
    if (!it || !it.mega) return null;
    const to = it.mega.find(x => (this.D.species[x] || {}).base === base);
    return to ? this.D.species[to] : null;
  }

  // 全プレイヤーの使用率の統計(D.sets の src が stats)から型を作る: 持ち物は実際の割合、技と振り方はその姿(メガシンカ前/後)のもの
  buildSetFromStats(base, usedItems) {
    const D = this.D, s = D.species[base], u = (D.usage || {})[base];
    const sets = ((D.sets || {})[base] || []).filter(k => k.src === 'stats' || k.src === 'ingame');
    if (!sets.length || !u) return null;
    const pool = new Set(s.pool || []);
    const ok = m => D.moves[m] && (!pool.size || pool.has(m));
    let item = null;
    for (const [it] of u.items) if (!usedItems.has(it) && D.items[it]) { item = it; break; }
    if (!item) item = FALLBACK_ITEMS.find(it => !usedItems.has(it) && D.items[it]) || '';
    const mf = this.megaFormOf(base, item);
    const nonMega = sets.filter(k => !k.mega);
    const k = mf ? sets.find(x => x.mega === Object.keys(D.species).find(id => D.species[id] === mf)) : (nonMega.length ? nonMega.reduce((a, b) => (b.n > a.n ? b : a)) : null);
    const setK = k || sets[0];
    const moves = [];
    for (const [m] of setK.moves) { if (moves.length >= 4) break; if (ok(m) && !moves.includes(m)) moves.push(m); }
    for (const [m] of u.moves) { if (moves.length >= 4) break; if (ok(m) && !moves.includes(m)) moves.push(m); }
    if (!moves.length) return null;
    const abList = (nonMega[0] || {}).abil || u.abil;
    const ability = (abList.find(([a]) => s.ab.includes(a)) || [s.ab[0]])[0];
    const sp = setK.spreads && setK.spreads[0];
    let nature = 'Serious', evs = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0};
    if (sp && D.natures[sp[0]]) { nature = D.natures[sp[0]].en; const v = sp[1]; evs = {hp: v[0], atk: v[1], def: v[2], spa: v[3], spd: v[4], spe: v[5]}; }
    const set = {name: s.en, species: s.en, item: item ? D.items[item].en : '', ability: s.abEn[s.ab.indexOf(ability)] || ability,
      moves: moves.map(m => D.moves[m].en), nature, evs, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: ''};
    return this.fixSet(set, base, u);
  }

  // よく使われる型(技4つ・持ち物・特性・性格と能力ポイント)
  buildSet(base, usedItems) {
    const D = this.D, s = D.species[base], u = (D.usage || {})[base];
    if (!s || s.mega || s.battleOnly) return null;
    const fromStats = this.buildSetFromStats(base, usedItems);
    if (fromStats) return fromStats;
    const pool = new Set(s.pool || []);
    const ok = m => D.moves[m] && (!pool.size || pool.has(m));
    const obs = (this.obs || {})[base] || [];
    const count = (list, key) => { const c = {}; for (const o of list) for (const k of [].concat(o[key] || [])) if (k) c[k] = (c[k] || 0) + 1; return Object.entries(c).sort((a, b) => b[1] - a[1]).map(x => x[0]); };
    // 持ち物: リプレイで見えた持ち物 → 使用率の順(ほかの5匹と重ならないもの)
    let item = null;
    for (const it of count(obs, 'item').concat(u ? u.items.map(x => x[0]) : [])) if (!usedItems.has(it) && D.items[it]) { item = it; break; }
    if (!item) item = FALLBACK_ITEMS.find(it => !usedItems.has(it) && D.items[it]) || '';
    const mf = this.megaFormOf(base, item), body = mf || s;
    // 技: 同じ持ち物のポケモンが使った技 → 足りなければ使用率の順(メガなら、メガシンカ後の姿に合う物理・特殊の技だけ)
    const offCat = body.bs.atk >= body.bs.spa ? 'Physical' : 'Special';
    const fits = m => !mf || D.moves[m].cat === 'Status' || D.moves[m].cat === offCat;
    const withItem = obs.filter(o => o.item === item);
    const moves = [];
    for (const m of (withItem.length >= 5 ? count(withItem, 'moves') : []).concat(u ? u.moves.map(x => x[0]) : [])) {
      if (moves.length >= 4) break; if (ok(m) && fits(m) && !moves.includes(m)) moves.push(m);
    }
    if (moves.length < 4) {
      // 足りない分は、タイプ一致の威力の高い技から
      const extra = [...pool].filter(m => D.moves[m] && D.moves[m].cat !== 'Status' && fits(m) && !moves.includes(m))
        .sort((a, b) => (D.moves[b].bp * (s.types.includes(D.moves[b].type) ? 1.5 : 1)) - (D.moves[a].bp * (s.types.includes(D.moves[a].type) ? 1.5 : 1)));
      for (const m of extra) { if (moves.length >= 4) break; moves.push(m); }
    }
    if (!moves.length) return null;
    const abObs = count(withItem.length ? withItem : obs, 'ability').filter(a => s.ab.includes(a));
    const ability = abObs[0] || (u && u.abil.length ? u.abil[0][0] : s.ab[0]);
    // こうげき/とくこう: 技の物理・特殊の数で決める(同じなら種族値)
    const phys = moves.filter(m => D.moves[m].cat === 'Physical').length, spec = moves.filter(m => D.moves[m].cat === 'Special').length;
    const off = phys > spec || (phys === spec && body.bs.atk >= body.bs.spa) ? 'atk' : 'spa';
    const tr = moves.includes('trickroom');
    const fast = !tr && body.bs.spe >= 70;
    const evs = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0};
    evs[off] = 32;
    if (fast) { evs.spe = 32; evs.hp = 2; } else { evs.hp = 32; evs.def = 1; evs.spd = 1; }
    const nature = tr ? (off === 'atk' ? 'Brave' : 'Quiet') : fast ? (off === 'atk' ? 'Jolly' : 'Timid') : (off === 'atk' ? 'Adamant' : 'Modest');
    const set = {name: s.en, species: s.en, item: item ? D.items[item].en : '', ability: s.abEn[s.ab.indexOf(ability)] || ability,
      moves: moves.map(m => D.moves[m].en), nature, evs, ivs: {hp: 31, atk: 31, def: 31, spa: 31, spd: 31, spe: 31}, level: 50, gender: ''};
    return this.fixSet(set, base, u);
  }

  // ルールに合わない技・特性を入れ替える
  fixSet(set, base, u) {
    const D = this.D;
    for (let tries = 0; tries < 8; tries++) {
      const probs = this.validator.validateSet(Object.assign({}, set, {moves: set.moves.slice()}), {});
      if (!probs || !probs.length) return set;
      const txt = probs.join(' ');
      const badMove = set.moves.find(m => txt.includes(m));
      if (badMove) {
        const have = new Set(set.moves.map(toId));
        const alt = (u ? u.moves.map(x => x[0]) : []).concat(D.species[base].pool || []).find(m => D.moves[m] && !have.has(m) && D.moves[m].cat !== 'Status');
        set.moves = set.moves.filter(m => m !== badMove);
        if (alt) set.moves.push(D.moves[alt].en);
        continue;
      }
      if (/ability/i.test(txt)) { set.ability = D.species[base].abEn[0]; continue; }
      if (/item/i.test(txt)) { set.item = ''; continue; }
      if (/EV|Effort|SP/i.test(txt)) { set.evs = {hp: 2, atk: 32, def: 0, spa: 0, spd: 0, spe: 32}; continue; }
      return null;
    }
    return null;
  }

  teamFromSpecies(list) {
    const used = new Set(), team = [];
    for (const sid of list) {
      const s = this.D.species[sid]; if (!s) return null;
      const base = s.base || sid;
      const set = this.buildSet(base, used);
      if (!set) return null;
      if (set.item) used.add(toId(set.item));
      team.push(set);
    }
    if (team.length !== 6) return null;
    const probs = this.validator.validateTeam(team);
    return probs && probs.length ? null : team;
  }

  // 実際の対戦で当たった相手の6匹(アプリの戦績の書き出し。pipeline/records/*.json)。
  // 見えた持ち物・技があれば、それを入れて組む(残りは使用率から)。メガシンカした相手には、そのメガストーンを持たせる
  recordTeams(dir) {
    const D = this.D, out = [];
    if (!dir || !fs.existsSync(dir)) return out;
    const seenKeys = new Set();
    for (const f of fs.readdirSync(dir).filter(x => x.endsWith('.json'))) {
      let j;
      try { j = JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')); } catch (e) { continue; }
      const recs = Array.isArray(j) ? j : (j.records || []);
      for (const r of recs) {
        const op6 = (r.op6 || []).map(x => { const s = D.species[x]; return s ? (s.base || x) : null; }).filter(Boolean);
        if (op6.length !== 6) continue;
        const key = (r.id || '') + op6.slice().sort().join(',');
        if (seenKeys.has(key)) continue;
        seenKeys.add(key);
        const shown = {};
        for (const o of r.op || []) { const s = D.species[o.s]; if (s) shown[s.base || o.s] = o; }
        const used = new Set(), team = [];
        for (const base of op6) {
          const set = this.buildSet(base, used);
          if (!set) break;
          const o = shown[base];
          if (o) {
            // メガシンカした相手: そのメガストーン。見えた持ち物はそのまま(ほかのポケモンと重ならなければ)
            const stone = o.mega ? Object.keys(D.items).find(k => (D.items[k].mega || []).includes(o.mega)) : null;
            const it = stone || o.item;
            if (it && D.items[it] && !used.has(it)) set.item = D.items[it].en || set.item;
            const pool = new Set((D.species[base] || {}).pool || []);
            const mv = [...new Set((o.moves || []).filter(x => D.moves[x] && (!pool.size || pool.has(x))))].slice(0, 4);
            if (mv.length) set.moves = mv.map(x => D.moves[x].en || x).concat(set.moves.filter(x => !mv.includes(toId(x)))).slice(0, 4);
          }
          if (set.item) used.add(toId(set.item));
          team.push(set);
        }
        if (team.length !== 6) continue;
        const probs = this.validator.validateTeam(JSON.parse(JSON.stringify(team)));
        if (probs && probs.length) { const t = this.teamFromSpecies(op6); if (t) out.push(t); }
        else out.push(team);
      }
    }
    return out;
  }

  // リプレイの選出画面(|poke|)から、上位勢の6匹の組み合わせを集める
  metaTeamsFromReplays(dirs, minRating, max) {
    if (!this.obs) this.learnSets(dirs, minRating);
    const out = [];
    for (const d of dirs) {
      if (!d || !fs.existsSync(d)) continue;
      for (const f of fs.readdirSync(d).filter(x => x.endsWith('.json'))) {
        let log;
        try { log = JSON.parse(fs.readFileSync(path.join(d, f), 'utf8')).log; } catch (e) { continue; }
        const pv = {p1: [], p2: []}, rating = {p1: 0, p2: 0};
        for (const ln of log.split('\n')) {
          const p = ln.split('|');
          if (p[1] === 'poke' && pv[p[2]]) pv[p[2]].push(toId(p[3].split(',')[0]));
          else if (p[1] === 'player' && p[5] && /^\d+$/.test(p[5].trim())) rating[p[2]] = parseInt(p[5], 10);
          else if (p[1] === 'start') break;
        }
        for (const s of ['p1', 'p2']) if (pv[s].length === 6 && rating[s] >= minRating) out.push(pv[s]);
      }
    }
    // 同じ組み合わせは1つにまとめる
    const seen = new Set(), uniq = [];
    for (const t of out) { const k = t.slice().sort().join(','); if (!seen.has(k)) { seen.add(k); uniq.push(t); } }
    for (let i = uniq.length - 1; i > 0; i--) { const j = Math.floor(this.rng() * (i + 1)); [uniq[i], uniq[j]] = [uniq[j], uniq[i]]; }
    const teams = [];
    for (const sp of uniq) { if (teams.length >= max) break; const t = this.teamFromSpecies(sp); if (t) teams.push(t); }
    return teams;
  }

  randomTeams(n) {
    const u = this.D.usage || {};
    const cands = Object.keys(u).filter(s => this.D.species[s] && !this.D.species[s].mega).sort((a, b) => u[b].n - u[a].n).slice(0, 80);
    const w = cands.map(s => Math.sqrt(u[s].n));
    const teams = [];
    for (let tries = 0; teams.length < n && tries < n * 20; tries++) {
      const pick = new Set();
      while (pick.size < 6) {
        let r = this.rng() * w.reduce((a, b) => a + b, 0);
        for (let i = 0; i < cands.length; i++) { r -= w[i]; if (r <= 0) { pick.add(cands[i]); break; } }
      }
      const t = this.teamFromSpecies([...pick]);
      if (t) teams.push(t);
    }
    return teams;
  }

  userTeams(dir) {
    const out = [];
    if (!dir || !fs.existsSync(dir)) return out;
    // 自分のパーティがあるときは、見本のパーティ(sample_team.txt)は使わない
    let files = fs.readdirSync(dir).filter(x => x.endsWith('.txt')).sort();
    if (files.some(f => f !== 'sample_team.txt')) files = files.filter(f => f !== 'sample_team.txt');
    for (const f of files) {
      const t = this.sim.Teams.import(fs.readFileSync(path.join(dir, f), 'utf8'));
      if (!t || t.length !== 6) continue;
      const probs = this.validator.validateTeam(t);
      if (probs && probs.length) { console.warn(`${f} はルールのチェックを通りませんでした: ${probs.slice(0, 3).join(' / ')}`); continue; }
      t.file = f;
      out.push(t);
    }
    return out;
  }
}

module.exports = {TeamMaker};
