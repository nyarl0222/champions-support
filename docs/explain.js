// 「AIに聞く」: おすすめの理由を、ことばで答える。
// 外部のAIは使わない。おすすめを出したモデルの点数の内訳(どの材料が点数を動かしたか)と、
// ダメージ計算・行動順・1ターン先の試算の中身から、決まった言い回しで答えを組み立てる。
(function (root) {
  'use strict';
  const GROUPS = [
    [/^mv_id$/, 'pref', 'この場面で上位勢がこの技を好んで使うこと'],
    [/^sw_species$/, 'swpref', '上位勢がこの交代先を好むこと'],
    [/^(cf_ko|cf_kofirst|cf_2hko|mv_ko|my_ko_chance|cf_my_ko)$/, 'ko', '倒せる見込み'],
    [/^(cf_dmin|cf_dmax|mv_dmg|mv_rel_best|mv_best|mv_eff|mv_stab|mv_bp|cf_my_best|my_threat)$/, 'dmg', '与えるダメージ'],
    [/^(cf_first|faster|spe_ratio|mv_pri|cf_op_first|cf_sw_first|sw_faster|trickroom)$/, 'speed', '行動順(素早さ・先制技)'],
    [/^(cf_sw_in|cf_sw_in_ko|sw_threat_in|sw_threat_delta|sw_weak|sw_resist|sw_hazard_dmg)$/, 'swin', '交代先が受けるダメージ'],
    [/^(cf_sw_out|cf_sw_out_ko|sw_offense)$/, 'swout', '交代先が与えられるダメージ'],
    [/^(cf_op_best|cf_op_ko|op_threat|op_ko_chance)$/, 'danger', 'このまま場に残ったときに受けるダメージ'],
    [/^(my_hp|my_bench_hp|hp_lead|my_alive|op_alive_seen|op_unseen|op_hp_sum|op_hp|sw_hp)$/, 'hp', 'お互いの残りHP・残りの数'],
    [/^(my_b_|op_b_)/, 'boost', '能力変化'],
    [/^(mv_status|mv_selfboost|mv_heal|mv_protect|mv_hazard|mv_screen|mv_inflict|mv_vol|mv_tgtdrop|mv_weather|mv_terrain|mv_trickroom|mv_selfswitch|mv_drain|mv_recoil|mv_sound|mv_contact|mv_acc|mv_phys|mv_spec)$/, 'kind', '技の性質(積み技・回復・まもる・とんぼがえりなど)'],
    [/^mv_redundant$/, 'redundant', '効果が薄い技ではないか'],
    [/^(turn|my_turns_in|op_turns_in|my_last_protect|op_last_protect|mv_repeat|op_known_moves|cf_op_known|cf_op_likely)$/, 'flow', 'ターンの流れ(場に出てからのターン数・直前の行動)'],
    [/^(my_species|op_species|my_bs_|op_bs_|my_mega|op_mega)/, 'matchup', 'お互いのポケモンの組み合わせ'],
    [/^(my_st_|op_st_|sw_status|my_v_|op_v_)/, 'status', '状態異常・状態変化'],
    [/^(w_|t_|my_c_|op_c_)/, 'field', '天気・フィールド・壁や設置技'],
    [/^(is_switch|forced)$/, 'switch', '交代という行動そのもの'],
  ];
  const PV_GROUPS = [
    [/^pv_species$/, 'pick', 'そのポケモンが上位勢によく選出されること'],
    [/^pc_/, 'calc', '総当たりの相性計算'],
    [/^(pv_off_|pv_def_|pv_weak|pv_resist)/, 'type', 'タイプ相性'],
    [/^(pv_bs_|pv_bst_rank|pv_spe_rank|pv_outspeed)/, 'stats', '種族値・素早さ'],
    [/^pv_mega$/, 'mega', 'メガシンカできること'],
  ];
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  const kata = s => String(s || '').replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96)).toLowerCase().replace(/\s/g, '');
  const pc = x => Math.round(x * 100) + '%';
  const size = v => { const a = Math.abs(v); return a >= 0.6 ? '大' : a >= 0.25 ? '中' : '小'; };

  function Explainer(D, E) { this.D = D; this.E = E; }
  const P = Explainer.prototype;

  P.group = function (f) { for (const [re, k, label] of GROUPS) if (re.test(f)) return {k, label}; return {k: 'other', label: 'その他の材料'}; };
  P.groups = function (cand) {
    if (cand._g) return cand._g;
    const r = this.E.contrib('battle', cand.row, this.D.battleCols), g = {};
    for (const [f, v] of Object.entries(r.c)) { const {k, label} = this.group(f); g[k] = g[k] || {label, v: 0}; g[k].v += v; }
    if (cand.lookTerm) g.look = {label: '1ターン先の試算', v: cand.lookTerm};
    cand._g = g; return g;
  };
  // a を b より上(または下)にした理由: グループごとの点数の差
  P.diff = function (a, b) {
    const ga = this.groups(a), gb = this.groups(b), out = [];
    for (const k of new Set([...Object.keys(ga), ...Object.keys(gb)])) {
      const v = (ga[k] ? ga[k].v : 0) - (gb[k] ? gb[k].v : 0);
      if (Math.abs(v) >= 0.05) out.push({label: (ga[k] || gb[k]).label, v});
    }
    out.sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
    return {plus: out.filter(x => x.v > 0).slice(0, 3), minus: out.filter(x => x.v < 0).slice(0, 2)};
  };
  const list = items => '<ul>' + items.map(x => `<li>${x}</li>`).join('') + '</ul>';
  const reasonItem = x => `${esc(x.label)} <span class="tag">影響 ${size(x.v)}</span>`;

  // 候補ひとつの事実(ダメージ・倒せるか・行動順・1ターン先)
  P.facts = function (c, ctx) {
    const out = [];
    const cf = c.cf || {};
    const order = v => v === 1 ? '相手より先に動けます' : v === 0 ? '相手が先に動きます' : v === 0.5 ? '相手と同じ速さです(どちらが先かは運)' : '';
    if (c.kind === 'move') {
      const m = this.D.moves[c.id] || {};
      if (m.cat === 'Status') out.push(`変化技です${m.pri > 0 ? '(先制で使えます)' : ''}。`);
      else if (c.range) {
        const hp = ctx.op.hp * 100;
        let t = `相手のHPを<b>${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}%</b>削れる見込みです。相手の残りは${Math.round(hp)}%なので、`;
        if (c.range[0] >= hp) t += '<b>確定で倒せます</b>'; else if (c.range[1] >= hp) t += `<b>倒せる可能性があります</b>${Number.isFinite(cf.cf_ko) ? `(乱数で約${pc(cf.cf_ko)})` : ''}`; else t += '1回では倒しきれません';
        out.push(t + '。');
        if (c.notes && c.notes.length) out.push(c.notes.join('・') + '。');
      }
      const o = order(cf.cf_first); if (o) out.push(o + '。');
    } else {
      if (Number.isFinite(cf.cf_sw_in)) {
        let t = `交代すると、出た直後に最大<b>${Math.round(cf.cf_sw_in)}%</b>のダメージを受ける見込みです`;
        if (cf.cf_sw_in_ko >= 1) t += '(<b>そのまま倒される</b>見込み)'; else if (cf.cf_sw_in_ko > 0) t += `(倒される確率 約${pc(cf.cf_sw_in_ko)})`;
        out.push(t + '。');
        out.push(`次のターンは、相手に最大<b>${Math.round(cf.cf_sw_out)}%</b>を与えられます${cf.cf_sw_out_ko >= 1 ? '(倒せる見込み)' : ''}。${order(cf.cf_sw_first)}。`);
      }
    }
    if (Number.isFinite(c.look)) out.push(`1ターン先の試算は <b>${c.look >= 0 ? '+' : ''}${Math.round(c.look)}</b> です(プラスほど1ターン後に有利。倒す・倒されるは50点として数えています)。`);
    return out;
  };

  P.explainCand = function (c, ctx, cmpWith) {
    const rank = ctx.cands.indexOf(c) + 1, top = ctx.cands[0];
    let h = `<p><b>${esc(c.name)}</b> は、おすすめの<b>${rank}位</b>です(おすすめ度 ${pc(c.p)})。</p>`;
    h += list(this.facts(c, ctx));
    const other = cmpWith || (rank === 1 ? ctx.cands[1] : top);
    if (other && other !== c) {
      const d = this.diff(c, other);
      if (rank === 1 || cmpWith) {
        if (d.plus.length) h += `<p>「${esc(other.name)}」より上にした主な理由:</p>` + list(d.plus.map(reasonItem));
        if (d.minus.length) h += `<p>逆に「${esc(other.name)}」のほうが良い点:</p>` + list(d.minus.map(reasonItem));
      } else {
        const dd = this.diff(top, c);
        if (dd.plus.length) h += `<p>1位の「${esc(top.name)}」より下になった主な理由(1位のほうが良い点):</p>` + list(dd.plus.map(reasonItem));
        if (dd.minus.length) h += `<p>「${esc(c.name)}」のほうが良い点:</p>` + list(dd.minus.map(reasonItem));
      }
    }
    // 1ターン先の試算の内訳(相手が選びそうな技ごと)
    const per = ctx.detail && ctx.detail.per ? ctx.detail.per[c.oi] : null;
    if (per && per.length) {
      const top2 = per.slice().sort((a, b) => b.p - a.p).slice(0, 2);
      h += '<p>相手の行動ごとの見込み:</p>' + list(top2.map(x => {
        const mv = esc((this.D.moves[x.move] || {}).ja || x.move);
        if (c.kind === 'switch') return `相手が${mv}を選んだら(見込み ${pc(x.p)}): 交代先が約${Math.round(x.taken)}%を受ける${x.koed > 0 ? `、倒される確率 ${pc(x.koed)}` : ''}`;
        const bits = [];
        if (x.ko > 0) bits.push(`倒せる確率 ${pc(x.ko)}`);
        if (x.koed > 0) bits.push(`倒される確率 ${pc(x.koed)}`);
        bits.push(`与える約${Math.round(x.dealt)}%・受ける約${Math.round(x.taken)}%`);
        return `相手が${mv}を選んだら(見込み ${pc(x.p)}): ${bits.join('、')}`;
      }));
    }
    return h;
  };

  // ---- 対戦中の質問 ----
  P.answerBattle = function (q, ctx) {
    const n = kata(q);
    const chips = ['なぜ1位?', '2位との違いは?', '交代したら?', '相手の次の技は?', 'どっちが速い?', '倒される?', '相手の型は?', 'ダメージ一覧'];
    if (!ctx || !ctx.cands || !ctx.cands.length) return {html: '<p>まだおすすめが出ていません。対戦画面で、相手の場のポケモンを選んでください。</p>', chips: []};
    const top = ctx.cands[0], second = ctx.cands[1];
    // 候補の名前が入っていれば、その候補について答える
    const named = ctx.cands.filter(c => c.key && n.includes(c.key)).sort((a, b) => b.key.length - a.key.length)[0];
    if (/使い方|ヘルプ|何ができ|なにができ|できること/.test(q)) return {html: this.help(), chips};
    if (named && /違|比べ|くらべ/.test(q) && named !== top) return {html: this.explainCand(named, ctx, top), chips};
    if (named) return {html: this.explainCand(named, ctx), chips};
    if (/2位|２位|二位|次点|ほか|他の|比べ|くらべ|違い/.test(q) && second) return {html: this.explainCand(top, ctx, second), chips};
    if (/交代|引く|ひく|下げ|入れ替|いれかえ|控え/.test(q)) {
      const sw = ctx.cands.filter(c => c.kind === 'switch')[0];
      if (!sw) return {html: '<p>今は交代できる控えがいません。</p>', chips};
      return {html: this.explainCand(sw, ctx, sw === top ? second : top), chips};
    }
    if (/速|はや|先に|後攻|先攻|行動順|すばや/.test(q)) return {html: this.speed(ctx), chips};
    if (/倒さ|やられ|耐え|たえ|危|やば|負け|落ち/.test(q)) return {html: this.danger(ctx), chips};
    if (/倒せ|落とせ|確定|乱数|一撃/.test(q)) return {html: this.koList(ctx), chips};
    if (/型|持ち物|もちもの|性格|せいかく|振|ポイント|特性|とくせい|努力/.test(q)) return {html: ctx.inferHtml || '<p>相手の型の情報がまだありません。</p>', chips};
    if (/相手.*(技|わざ|次|なに|何)|読み|予想|予測|何して|なにして/.test(q)) return {html: this.oppNext(ctx), chips};
    if (/ダメ|計算|削|けず|一覧/.test(q)) return {html: this.damageList(ctx), chips};
    return {html: this.explainCand(top, ctx), chips};
  };
  P.speed = function (ctx) {
    const s = ctx.speed;
    if (!s) return '<p>素早さを計算できませんでした。</p>';
    let h = `<p>あなたの${esc(ctx.me.name)}の素早さは <b>${s.me}</b>${s.meNote ? `(${esc(s.meNote)})` : ''}です。</p>`;
    h += `<p>相手の${esc(ctx.op.name)}は、${s.known ? '記録から' : '型が分からないので無振り〜最速の範囲で'} <b>${s.lo}〜${s.hi}</b>`;
    if (s.scarf) h += `(こだわりスカーフなら ${s.scarf})`;
    h += 'です。</p>';
    const tr = s.trickroom ? 'トリックルーム中なので、遅いほうが先に動きます。' : '';
    let v;
    if (s.trickroom) v = s.me < s.lo ? '<b>あなたが先</b>に動けます。' : s.me > s.hi ? '<b>相手が先</b>に動きます。' : '型しだいでどちらもありえます。';
    else v = s.me > s.hi ? '<b>あなたが先</b>に動けます。' : s.me < s.lo ? '<b>相手が先</b>に動きます。' : '相手の型しだいで、どちらが先かは変わります。行動順を記録すると絞り込めます。';
    return h + `<p>${tr}${v}</p>` + (s.note ? `<p class="mini">${esc(s.note)}</p>` : '');
  };
  P.danger = function (ctx) {
    const t = ctx.threats || [];
    if (!t.length) return '<p>相手の攻撃技がまだ分からないので、上位勢がよく使う技で見込んでいます。</p>' + this.oppNext(ctx);
    const cur = ctx.me.cur;
    let h = `<p>あなたの${esc(ctx.me.name)}の残りHPは ${cur} です。相手の技で受けるダメージ:</p>`;
    h += list(t.map(x => `${esc(x.name)}: ${x.lo}〜${x.hi}(${x.loP}〜${x.hiP}%)${x.lo >= cur ? ' → <b>確定で倒されます</b>' : x.hi >= cur ? ' → <b>倒される可能性あり</b>' : ' → 耐えます'}`));
    if (ctx.sash) h += '<p>きあいのタスキ・がんじょうで、満タンからなら1回は耐えます。</p>';
    return h;
  };
  P.koList = function (ctx) {
    const mv = ctx.cands.filter(c => c.kind === 'move' && c.range);
    if (!mv.length) return '<p>攻撃技の候補がありません。</p>';
    const hp = ctx.op.hp * 100;
    return `<p>相手の残りは ${Math.round(hp)}% です。</p>` + list(mv.map(c => `${esc(c.name)}: ${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}% → ${c.range[0] >= hp ? '<b>確定で倒せる</b>' : c.range[1] >= hp ? '<b>倒せる可能性あり</b>' : '倒しきれない'}${c.cf && c.cf.cf_first === 0 ? '(ただし相手が先に動く)' : ''}`));
  };
  P.oppNext = function (ctx) {
    const d = ctx.detail;
    if (!d || !d.opMoves || !d.opMoves.length) return '<p>相手の技を見込めませんでした。</p>';
    const rows = d.opMoves.map((m, i) => ({m, p: d.pb[i], v: d.vsMe[i]})).sort((a, b) => b.p - a.p);
    return `<p>相手が選びそうな攻撃技(今のあなたの${esc(ctx.me.name)}へのダメージが大きい技ほど選ばれやすいと見込んでいます):</p>` +
      list(rows.map(r => `${esc((this.D.moves[r.m] || {}).ja || r.m)}: 見込み ${pc(r.p)}(あなたに平均約${Math.round(r.v)}%)`)) +
      '<p class="mini">見えた技に、足りない分は上位勢がよく使う技を足しています。相手が交代してくる可能性は、この見込みには入っていません(上位勢をまねたモデルの点数のほうには、交代されやすい場面の傾向も入っています)。</p>';
  };
  P.damageList = function (ctx) {
    let h = '<p>あなたの技 → 相手(相手の最大HPに対する%):</p>';
    const mv = ctx.cands.filter(c => c.kind === 'move');
    h += list(mv.map(c => c.range ? `${esc(c.name)}: ${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}%` : `${esc(c.name)}: 変化技`));
    if ((ctx.threats || []).length) h += `<p>相手の技 → あなたの${esc(ctx.me.name)}:</p>` + list(ctx.threats.map(x => `${esc(x.name)}: ${x.lo}〜${x.hi}(${x.loP}〜${x.hiP}%)`));
    return h;
  };
  P.help = function () {
    return '<p>このAIは、おすすめを出した計算の中身から答えます(外部のAIは使っていないので、トークンや通信はいりません)。たとえば、こんなことを聞けます:</p>' +
      list(['なぜ1位? / 〇〇(技やポケモンの名前)はなぜ?', '2位との違いは?', '交代したら?', '相手の次の技は?', 'どっちが速い?', '倒される? / 倒せる?', '相手の型は?', 'ダメージ一覧', '(選出の画面で)選出の理由は?']) +
      '<p class="mini">自由な雑談はできません。言葉の中の名前やキーワードから、聞きたいことを読み取ります。</p>';
  };

  // ---- 選出の質問 ----
  P.pvGroup = function (f, v, vocab, names) {
    const m = /^pv_op_(\d+)$/.exec(f);
    if (m) { const sp = vocab[+m[1]]; const nm = names(sp); return {k: f, label: v ? `相手に${nm}がいること` : `相手に${nm}がいないこと`}; }
    for (const [re, k, label] of PV_GROUPS) if (re.test(f)) return {k, label};
    return {k: 'other', label: 'その他の材料'};
  };
  P.answerPick = function (q, pctx) {
    if (!pctx || !pctx.mons || !pctx.mons.length) return {html: '<p>相手の6匹を入れると、選出の理由を説明できます。</p>', chips: []};
    const n = kata(q), chips = ['選出の理由は?', '先発の理由は?', '外したポケモンは?'];
    const named = pctx.mons.filter(m => m.key && n.includes(m.key))[0];
    const reasons = m => {
      const r = this.E.contrib('bring', m.row, this.D.pvCols), g = {};
      for (const [f, v] of Object.entries(r.c)) { const {k, label} = this.pvGroup(f, m.row[f], this.D.opVocab, pctx.nameOf); g[k] = g[k] || {label, v: 0}; g[k].v += v; }
      return Object.values(g).filter(x => Math.abs(x.v) >= 0.05).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    };
    const line = m => {
      const rs = reasons(m), plus = rs.filter(x => x.v > 0).slice(0, 3), minus = rs.filter(x => x.v < 0).slice(0, 2);
      const f = m.row;
      let h = `<p><b>${esc(m.name)}</b>(選ばれやすさ ${pc(m.bring)}・先発らしさ ${pc(m.lead)})${m.chosen ? (m.isLead ? ' → <b>先発</b>' : ' → 選出') : ' → 外した'}</p>`;
      const facts = [];
      if (Number.isFinite(f.pc_first_ko)) facts.push(`相手の6匹のうち、先に動いて一撃で倒せる相手 ${f.pc_first_ko}匹、打ち合いで有利な相手 ${f.pc_wins}匹、自分の6匹の中でいちばん有利に戦える相手 ${f.pc_answer}匹`);
      if (Number.isFinite(f.pc_ohkoed)) facts.push(`一撃で倒されうる相手 ${f.pc_ohkoed}匹`);
      if (facts.length) h += list(facts);
      if (plus.length) h += '<p>プラスに働いた点:</p>' + list(plus.map(reasonItem));
      if (minus.length) h += '<p>マイナスに働いた点:</p>' + list(minus.map(reasonItem));
      return h;
    };
    if (named) return {html: line(named), chips};
    if (/先発|はじめ|最初/.test(q)) { const l = pctx.mons.find(m => m.isLead); return {html: l ? line(l) + '<p class="mini">先発は、選んだ3匹のうち「先発らしさ」がいちばん高いポケモンです。</p>' : '<p>先発が決まっていません。</p>', chips}; }
    if (/外|はず|選ばな|控え/.test(q)) return {html: pctx.mons.filter(m => !m.chosen).slice(0, 3).map(line).join('') || '<p>外したポケモンはいません。</p>', chips};
    return {html: pctx.mons.filter(m => m.chosen).map(line).join(''), chips};
  };
  Explainer.kata = kata;
  if (typeof module !== 'undefined' && module.exports) module.exports = Explainer; else root.Explainer = Explainer;
})(typeof self !== 'undefined' ? self : this);
