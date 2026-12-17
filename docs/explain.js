// 「AIに聞く」: 対戦・選出・ポケモンのことを、ことばで答える。
// 外部のAIは使わない(トークン・通信なし)。質問の中のポケモン・技・持ち物・特性・タイプの名前とキーワードから聞きたいことを読み取り、
// おすすめを出したモデルの点数の内訳・ダメージ計算・行動順・1ターン先の試算から答えを組み立てる。
// 直前の話題を覚えているので、「なんで?」「じゃあ2位は?」「メガシンカしたら?」のような続けての質問にも答える。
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
  // タイプの呼び方(1文字の漢字は「〜タイプ」と続くときだけ読む)
  const TYPE_WORDS = {Normal: ['ノーマル'], Fire: ['ほのお', '炎'], Water: ['みず', '水'], Electric: ['でんき', '電気'], Grass: ['くさ', '草'],
    Ice: ['こおり', '氷'], Fighting: ['かくとう', '格闘'], Poison: ['どく', '毒'], Ground: ['じめん', '地面'], Flying: ['ひこう', '飛行'],
    Psychic: ['エスパー'], Bug: ['むし', '虫'], Rock: ['いわ', '岩'], Ghost: ['ゴースト'], Dragon: ['ドラゴン'], Dark: ['あく', '悪'],
    Steel: ['はがね', '鋼'], Fairy: ['フェアリー']};
  const ATK_TYPES = Object.keys(TYPE_WORDS);
  // タイプ相性を変える特性(計算に入れるもの)
  const AB_IMMUNE = {levitate: 'Ground', eartheater: 'Ground', flashfire: 'Fire', wellbakedbody: 'Fire', waterabsorb: 'Water', stormdrain: 'Water', dryskin: 'Water',
    voltabsorb: 'Electric', lightningrod: 'Electric', motordrive: 'Electric', sapsipper: 'Grass'};
  const AB_HALF = {thickfat: ['Fire', 'Ice'], heatproof: ['Fire'], purifyingsalt: ['Ghost'], waterbubble: ['Fire']};
  // 持ち物のよくある呼び方
  const ITEM_ALIAS = {'スカーフ': 'choicescarf', 'メガネ': 'choicespecs', 'ハチマキ': 'choiceband', 'タスキ': 'focussash', 'チョッキ': 'assaultvest',
    '命の珠': 'lifeorb', '珠': 'lifeorb', 'たべのこし': 'leftovers', '残飯': 'leftovers', 'オボン': 'sitrusberry', 'ラム': 'lumberry', '風船': 'airballoon'};
  const MEGA_RE = /メガ(?!ネ)/;
  const STAT_JA = {hp: 'HP', atk: 'こうげき', def: 'ぼうぎょ', spa: 'とくこう', spd: 'とくぼう', spe: 'すばやさ'};
  const GLOSSARY = [
    [/確定数|確定\d|確定1|確定一|乱数\d|乱数1|乱数一|乱数/, '確定数・乱数', 'ダメージには16段階の乱数があります。「確定1発」は乱数がいちばん低くても1回で倒せること、「乱数1発」は乱数しだいで1回で倒せることです。このアプリでは「乱数1発(43%)」のように、倒せる割合も出しています。2回目以降の乱数の組み合わせ・相手の持ち物の見込み(タスキ・オボンなど)・特性(マルチスケイルなど)・ターンの終わりの回復やダメージまで入れて数えます。急所と命中は「倒せる確率」の行に入れています。'],
    [/特化|準特化|無振り|振り/, '特化・準特化・無振り', '能力ポイント(0〜32)の振り方の呼び方です。「特化」は32振りで、性格でもその能力が上がるもの。「準特化」は32振りで性格の補正なし。「無振り」は0です。'],
    [/能力ポイント|努力値/, '能力ポイント', 'チャンピオンズでは、1つの能力に最大32、合計66までポイントを振れます。Lv50では、HPはポイントの数だけ、ほかの能力は性格の補正の前に、ポイントの数だけ増えます。Showdownの努力値(8で1ポイント)から換算できます。'],
    [/おすすめ度/, 'おすすめ度', '上位勢(レート1250以上)の行動をまねたモデルの点数に、1ターン先の試算を足して、候補の中での割合にしたものです。合計で100%になります。'],
    [/^本当の勝率の幅/, '本当の勝率の幅', '戦数が少ないうちは、勝率が運で大きくぶれます。今までの勝ち負けから、本当の勝率がたぶんこの範囲にある(95%)という幅です。戦数がふえるほど狭くなります。'],
    [/^2ターン先の形勢$/, '2ターン先の形勢', '交代したあと、次のターンにその交代先が有利かどうかの見込みです。交代先が受けるダメージと、次のターンに与えられるダメージから出します。プラスほど有利です。'],
    [/^型の見込み$|型の見込み/, '型の見込み', '相手の持ち物・技・振り方の組み合わせ(型)ごとの、ありそうな割合です。ゲーム内と上位勢の使用率から始めて、使ってきた技・メガシンカ・行動順・ダメージの記録で絞り込みます。'],
    [/^自己対戦での勝率$/, '自己対戦での勝率', '毎晩、アプリと同じ判断をするボットどうしを何千戦も戦わせて学んだモデルが出す、その行動を選んだときの勝ちやすさです。人との対戦の勝率とは違います。'],
    [/^最後まで打った試しでの差$|最後まで打った試し/, '最後まで打った試し', '同じ場面から行動ごとに最後まで対戦を打ってみて、どの行動が勝ちやすかったかを学んだモデルの値です。候補の平均との差で出します。'],
    [/^上位勢なら選ぶ割合$/, '上位勢なら選ぶ割合', '上位勢(レートの高いプレイヤー)のリプレイをまねたモデルだけで選んだときの割合です。おすすめは、これに1ターン先の試算などを足して決めています。'],
    [/^相性の点$/, '相性の点', '選んだ3匹で、相手の6匹それぞれに1対1で勝てる見込みを、相手が出してきそうなポケモンほど重くして平均したものです(0〜100)。'],
    [/^勝てる組$/, '勝てる組', '選んだ3匹と相手の6匹の組み合わせのうち、1対1で勝てる組の数です。同じ相手に2匹で勝てれば2と数えるので、多いほど安心です。'],
    [/^こだわりの見込み/, 'こだわりの見込み', '持ち物が分からない相手が、こだわりスカーフ・ハチマキ・メガネを持っている見込みです。前のターンと同じ技しか出せないかもしれないので、その分だけ相手の予想を前の技に寄せています。'],
    [/^[HABCDS]\d|^H・A・B・C・D・S$/, 'H・A・B・C・D・S', '能力の略し方です。H=HP、A=こうげき、B=ぼうぎょ、C=とくこう、D=とくぼう、S=すばやさ。「H32 A32 S2」は、HPに32・こうげきに32・すばやさに2の能力ポイントを振ったという意味です。'],
    [/1ターン(先|後)|2ターン先|見込み|形勢/, '1ターン先の形勢(1ターン後の見込み)', '相手がどの技を選びそうか(今の自分の場のポケモンに一番効く技ほど選ばれやすい)を見込んで、1ターン後のお互いのHP差がどうなるかの期待値です。倒す・倒されるは50点として数えます。プラスほど有利です。'],
    [/メガシンカ|メガ/, 'メガシンカ', '1回の対戦で1匹だけ、メガストーンを持ったポケモンがメガシンカできます。技を選んだターンのはじめにメガシンカするので、そのターンからタイプ・特性・種族値(素早さも)が変わります。交代したターンにはメガシンカできません。'],
    [/選ばれやすさ|先発らしさ/, '選ばれやすさ・先発らしさ', '上位勢の選出をまねたモデルの点数です。「選ばれやすさ」はその6匹から3匹に選ばれる見込み、「先発らしさ」は先発に出す見込みです。'],
    [/^(抜群|4倍|いまひとつ|効果なし)$/, 'タイプ相性', '技のタイプと相手のタイプの相性です。「抜群」は2倍、「4倍」は2つのタイプどちらにも抜群、「いまひとつ」は半分以下、「効果なし」は0倍。相手の特性(ふゆう・もらいび など)も入れて判定しています。'],
    [/^先制$/, '先制技', '優先度が高く、素早さに関係なく先に出せる技です(相手も先制技なら、素早さの順)。'],
    [/^一撃必殺$/, '一撃必殺', 'ぜったいれいど・じわれ・つのドリル・ハサミギロチンは、当たれば相手のHPに関係なく一撃で倒します。命中は30%(ぜったいれいどは、こおりタイプ以外が使うと20%)で、命中・回避の能力変化は効きません。がんじょうの相手には効かず、きあいのタスキは満タンからなら耐えます。'],
    [/^受けて返す$/, '受けて返す技', 'カウンター(物理技)・ミラーコート(特殊技)は受けたダメージの2倍、メタルバースト・ほうふくは1.5倍を返します。相手より後に動いて、そのターンに攻撃を受けたときだけ成功します。ダメージ計算では0なので、おすすめの点数は低めに出ます。'],
    [/^命中\d+%$/, '命中', '技が当たる確率です。技の命中に、特性(ふくがん・はりきり・ノーガード)、持ち物(こうかくレンズ)、天気(あめの かみなり・ぼうふう、ゆきの ふぶき)、命中・回避の能力変化を入れています。'],
    [/^条件つき$/, '条件つき', 'その技を出せるか、威力が変わるかに条件がある技です(ねこだまし・であいがしらは出てすぐのターンだけ、など)。理由は下の行に出ます。'],
    [/^効果が薄い$/, '効果が薄い', 'いまの場では、ほとんど意味がない見込みの技です(もう能力が上がりきっている、相手がもう状態異常、など)。'],
    [/^回復$/, '回復', '与えたダメージの一部でHPが回復する技です(ドレインパンチ・ギガドレインなど)。回復の量は、減っているHPまでです。'],
    [/^(タスキなら耐える|がんじょうなら耐える)$/, 'タスキ・がんじょう', 'HPが満タンなら、一撃で倒れる攻撃をHP1で耐えます。相手が持っている(特性がそう)かもしれないときに出します。'],
    [/^ふうせんなら無効$/, 'ふうせん', '持っている間は地面技が当たりません(攻撃を受けると割れます)。'],
    [/^(出た直後に倒される|倒される確率 \d+%)$/, '出たときに倒される', '交代して出たときに、相手の技(予想)で倒される見込みです。'],
    [/^次に倒せる$/, '次に倒せる', '交代して出たあと、次のターンに相手を一撃で倒せる見込みです。'],
    [/タスキ/, 'きあいのタスキ', 'HPが満タンのときに一撃で倒される攻撃を受けても、HP1で耐える持ち物です(1回で消えます)。連続技には弱いです。'],
  ];

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c]));
  // ひらがな→カタカナ、全角英数→半角、小文字、空白なし
  const kata = s => String(s || '').replace(/[！-～]/g, c => String.fromCharCode(c.charCodeAt(0) - 0xFEE0))
    .replace(/[ぁ-ゖ]/g, c => String.fromCharCode(c.charCodeAt(0) + 96)).toLowerCase().replace(/[\s　]/g, '');
  const pc = x => Math.round(x * 100) + '%';
  const size = v => { const a = Math.abs(v); return a >= 0.6 ? '大' : a >= 0.25 ? '中' : '小'; };
  const list = items => items.length ? '<ul>' + items.map(x => `<li>${x}</li>`).join('') + '</ul>' : '';
  const reasonItem = x => `${esc(x.label)} <span class="tag">影響 ${size(x.v)}</span>`;
  const p = s => `<p>${s}</p>`;
  const mini = s => `<p class="mini">${s}</p>`;
  const r0 = x => Math.round(x);

  function Explainer(D, E, K, CF) { this.D = D; this.E = E; this.K = K; this.CF = CF; this.mem = {}; this._idx = null; this._pvm = null; }
  const P = Explainer.prototype;

  // ---------- 名前 ----------
  // 技の効果を短く(追加効果・能力の変化・状態異常・回復・反動・交代)
  const BNJ = {atk: 'こうげき', def: 'ぼうぎょ', spa: 'とくこう', spd: 'とくぼう', spe: 'すばやさ', accuracy: '命中', evasion: '回避'}, STJ = {brn: 'やけど', par: 'まひ', psn: 'どく', tox: 'もうどく', slp: 'ねむり', frz: 'こおり'};
  const bText = b => Object.entries(b).map(([k, v]) => `${BNJ[k] || k}${v > 0 ? '+' : ''}${v}`).join('・');
  P.secText = function (x) {
    const c = x.c >= 100 ? '' : `${x.c}%で `;
    if (x.b) return c + '相手の' + bText(x.b);
    if (x.sb) return c + '自分の' + bText(x.sb);
    if (x.st) return c + '相手が' + (STJ[x.st] || x.st);
    if (x.v === 'flinch') return c + '相手がひるむ';
    if (x.v === 'confusion') return c + '相手がこんらん';
    return '';
  };
  P.effText = function (m) {
    const L = [];
    if (m.selfBoost) L.push('使うと自分の' + bText(m.selfBoost));
    if (m.boosts) L.push((m.target === 'self' ? '自分の' : '相手の') + bText(m.boosts));
    if (m.status) L.push('相手を' + (STJ[m.status] || m.status) + 'にする');
    if (m.drain) L.push('与えたダメージの一部を回復');
    else if (m.heal) L.push('HPを回復');
    if (m.recoil) L.push('与えたダメージの一部を反動で受ける');
    if (m.selfSwitch) L.push('使ったあと交代する');
    return L;
  };
  P.sn = function (id) { const s = this.D.species[id]; return s ? s.ja : String(id || '?'); };
  P.mn = function (id) { const m = this.D.moves[id]; return m ? m.ja : String(id || '?'); };
  P.inm = function (id) { const it = this.D.items[id]; return it ? it.ja : 'なし'; };
  P.an = function (id) { return this.D.abilityJa[id] || id || '?'; };
  P.tn = function (t) { return this.D.typeJa[t] || t; };
  P.tl = function (ts) { return ts.map(t => this.tn(t)).join('・'); };

  // 質問の中の名前を、長いものから順に見つける(重なりは取らない)
  P.index = function () {
    if (this._idx) return this._idx;
    const D = this.D, out = [];
    const add = (name, kind, id, minLen) => { const k = kata(name); if (k.length >= (minLen || 2)) out.push({k, kind, id}); };
    for (const [id, s] of Object.entries(D.species)) if (!s.battleOnly) add(s.ja, 'species', id);
    for (const [id, m] of Object.entries(D.moves)) add(m.ja, 'move', id);
    for (const [id, it] of Object.entries(D.items)) add(it.ja, 'item', id);
    for (const [id, a] of Object.entries(D.abilityJa)) add(a, 'ability', id, 3);
    for (const [t, ws] of Object.entries(TYPE_WORDS)) for (const w of ws) add(w, 'type', t, 1);
    for (const [w, id] of Object.entries(ITEM_ALIAS)) if (D.items[id]) add(w, 'item', id, 1);
    out.sort((a, b) => b.k.length - a.k.length);
    return (this._idx = out);
  };
  P.entities = function (q) {
    let n = kata(q); const found = [];
    for (const e of this.index()) {
      const i = n.indexOf(e.k); if (i < 0) continue;
      if (e.kind === 'type' && e.k.length === 1 && !n.slice(i + 1).startsWith('タイプ')) continue;
      found.push(Object.assign({pos: i}, e));
      n = n.slice(0, i) + '\u0000'.repeat(e.k.length) + n.slice(i + e.k.length);
    }
    // 名前の前半だけ(「ガブ」「カイリュ」など)でも、ひとつに決まればそのポケモンとみなす
    // (「タイプ」「ダメージ」などのよく使う言葉は、ポケモンの名前の一部とみなさない。2文字はあだ名だけ)
    if (!found.some(e => e.kind === 'species')) {
      const runs = n.replace(COMMON_WORDS, m => '\u0000'.repeat(m.length)).match(/[ァ-ヴー]{2,}/g) || [];
      for (const run of runs) {
        let hit = null;
        for (let L = run.length; L >= 2 && !hit; L--) {
          const pre = run.slice(0, L), c = L >= 3 || NICK[pre] ? this.speciesPrefix(pre) : null;
          if (c) hit = c;
        }
        if (hit) { found.push({pos: n.indexOf(run), kind: 'species', id: hit, k: run, fuzzy: true}); break; }
      }
    }
    found.sort((a, b) => a.pos - b.pos);
    const by = k => found.filter(e => e.kind === k).map(e => e.id);
    return {all: found, species: by('species'), moves: by('move'), items: by('item'), abilities: by('ability'), types: by('type')};
  };

  const COMMON_WORDS = /タイプ|ダメージ|メガシンカ|ターン|スピード|ポケモン|パーティー?|チーム|ランク|レート|アイテム|ポイント|ステータス|スキル|テラス|コマンド|ルール|シングル|ダブル|バトル|ボタン|カウンター|サイクル|エース|アタッカー|サポート|トップ|ベスト|レベル|ミス|パターン|リスク|チャンス|プラン|メリット|デメリット|ライン/g;
  const NICK = {'ガブ': 'garchomp', 'ドラパ': 'dragapult', 'ミミ': 'mimikyu', 'サーフ': 'gholdengo', 'リザ': 'charizard', 'ゲンガ': 'gengar', 'バンギ': 'tyranitar', 'ハッサ': 'scizor', 'カバ': 'hippowdon', 'ボーマン': 'salamence', 'メタグロ': 'metagross', 'グソク': 'golisopod', 'アシレ': 'primarina', 'ラティ': 'latios', 'ルカリ': 'lucario'};
  P.speciesPrefix = function (pre) {
    if (NICK[pre] && this.D.species[NICK[pre]]) return NICK[pre];
    if (!this._pre) { this._pre = Object.entries(this.D.species).filter(([, s]) => !s.battleOnly && !s.mega).map(([id, s]) => [kata(s.ja), id]); }
    const c = this._pre.filter(([k]) => k.startsWith(pre));
    return c.length === 1 ? c[0][1] : null;
  };
  // ---------- タイプ相性 ----------
  P.eff = function (atk, defTypes, ability) {
    if (ability && AB_IMMUNE[ability] === atk) return 0;
    let x = 1;
    for (const dt of defTypes) { const c = (this.D.types[dt] || {})[atk] || 0; x *= [1, 2, 0.5, 0][c]; }
    if (ability && AB_HALF[ability] && AB_HALF[ability].includes(atk)) x *= 0.5;
    return x;
  };
  P.chart = function (types, ability) {
    const o = {x4: [], x2: [], half: [], quarter: [], zero: []};
    for (const t of ATK_TYPES) { const e = this.eff(t, types, ability); if (e >= 4) o.x4.push(t); else if (e >= 2) o.x2.push(t); else if (e === 0) o.zero.push(t); else if (e <= 0.25) o.quarter.push(t); else if (e < 1) o.half.push(t); }
    return o;
  };
  P.chartHtml = function (types, ability) {
    const c = this.chart(types, ability), L = [];
    if (c.x4.length) L.push(`4倍: <b>${this.tl(c.x4)}</b>`);
    if (c.x2.length) L.push(`2倍: <b>${this.tl(c.x2)}</b>`);
    if (c.half.length) L.push(`半分: ${this.tl(c.half)}`);
    if (c.quarter.length) L.push(`4分の1: ${this.tl(c.quarter)}`);
    if (c.zero.length) L.push(`効かない: ${this.tl(c.zero)}${ability && AB_IMMUNE[ability] ? `(特性 ${esc(this.an(ability))} を含む)` : ''}`);
    return list(L);
  };

  // ---------- メガシンカ ----------
  P.megasOf = function (base) { return Object.entries(this.D.species).filter(([, s]) => s.mega && s.base === base).map(([id]) => id); };
  P.megaDiff = function (from, to, fromAbility) {
    const D = this.D, a = D.species[from], b = D.species[to], L = [];
    const tA = this.tl(a.types), tB = this.tl(b.types);
    L.push(tA === tB ? `タイプ: ${tB}(変わらない)` : `タイプ: ${tA} → <b>${tB}</b>`);
    const abA = fromAbility ? this.an(fromAbility) : [...new Set(a.ab)].map(x => this.an(x)).join('/');
    L.push(`特性: ${esc(abA)} → <b>${esc(this.an(b.ab[0]))}</b>`);
    const ch = Object.keys(STAT_JA).filter(k => a.bs[k] !== b.bs[k]).map(k => `${STAT_JA[k]} ${a.bs[k]}→${b.bs[k]}`);
    if (ch.length) L.push('種族値: ' + ch.join('、'));
    // 弱点の変化
    const ca = this.chart(a.types, fromAbility || null), cb = this.chart(b.types, b.ab[0]);
    const weakA = new Set([...ca.x4, ...ca.x2]), weakB = new Set([...cb.x4, ...cb.x2]);
    const lost = [...weakA].filter(t => !weakB.has(t)), got = [...weakB].filter(t => !weakA.has(t) && !cb.x4.includes(t));
    const immB = cb.zero.filter(t => !ca.zero.includes(t)), immLost = ca.zero.filter(t => !cb.zero.includes(t));
    const four = cb.x4.filter(t => !ca.x4.includes(t)), fourLost = ca.x4.filter(t => !cb.x4.includes(t));
    if (lost.length) L.push(`弱点ではなくなる: ${this.tl(lost)}`);
    if (got.length) L.push(`新しく弱点になる: <b>${this.tl(got)}</b>`);
    if (four.length) L.push(`4倍弱点になる: <b>${this.tl(four)}</b>`);
    if (fourLost.length) L.push(`4倍弱点ではなくなる: ${this.tl(fourLost)}`);
    if (immB.length) L.push(`効かなくなる: ${this.tl(immB)}`);
    if (immLost.length) L.push(`効くようになる: <b>${this.tl(immLost)}</b>`);
    return L;
  };
  P.megaDex = function (id) {
    const D = this.D, s = D.species[id], base = s.mega ? s.base : id, ms = this.megasOf(base);
    if (!ms.length) return p(`${esc(this.sn(base))}はメガシンカしません。`);
    let h = '';
    for (const m of ms) {
      const lm = this.CF.likelyMega(base);
      h += p(`<b>${esc(this.sn(m))}</b>(${esc(this.inm(D.species[m].stone || this.K.stoneOf(m)))}で${esc(this.sn(base))}から)`) + list(this.megaDiff(base, m));
      if (lm && lm.to === m && lm.p > 0) h += mini(`使用率では、${esc(this.sn(base))}の約${pc(lm.p)}がメガシンカする型です。`);
    }
    return h;
  };

  // ---------- 図鑑 ----------
  P.dex = function (id) {
    const D = this.D, s = D.species[id], u = D.usage ? D.usage[s.base] : null;
    const bs = s.bs, tot = Object.values(bs).reduce((a, b) => a + b, 0);
    let h = p(`<b>${esc(s.ja)}</b>(${esc(this.tl(s.types))})`);
    const L = [`特性: ${[...new Set(s.ab)].map(x => esc(this.an(x))).join(' / ')}`,
      `種族値: H${bs.hp} A${bs.atk} B${bs.def} C${bs.spa} D${bs.spd} S${bs.spe}(合計 ${tot})`];
    const ms = s.mega ? [] : this.megasOf(id);
    if (ms.length) L.push(`メガシンカ: ${ms.map(m => `${esc(this.sn(m))}(${esc(this.tl(D.species[m].types))}・${esc(this.an(D.species[m].ab[0]))})`).join(' / ')}`);
    if (s.mega) L.push(`メガシンカ前: ${esc(this.sn(s.base))}`);
    if (u && u.n) {
      L.push(`よく使われる技: ${u.moves.slice(0, 5).map(([k, v]) => `${esc(this.mn(k))} ${pc(v / u.n)}`).join('、')}`);
      if (u.nItem) L.push(`よく持たせている持ち物: ${u.items.slice(0, 3).map(([k, v]) => `${esc(this.inm(k))} ${pc(v / u.nItem)}`).join('、')}`);
    }
    h += list(L) + p('弱点など:') + this.chartHtml(s.types, s.mega ? s.ab[0] : (s.ab.length === 1 ? s.ab[0] : null));
    if (!s.mega && s.ab.length > 1 && s.ab.some(a => AB_IMMUNE[a])) h += mini(`特性が${esc(this.an(s.ab.find(a => AB_IMMUNE[a])))}なら、${esc(this.tn(AB_IMMUNE[s.ab.find(a => AB_IMMUNE[a])]))}の技は効きません。`);
    return h;
  };

  // ---------- モデルの点数の内訳 ----------
  P.group = function (f) { for (const [re, k, label] of GROUPS) if (re.test(f)) return {k, label}; return {k: 'other', label: 'その他の材料'}; };
  P.groups = function (cand) {
    if (cand._g) return cand._g;
    const r = this.E.contrib('battle', cand.row, this.D.battleCols), g = {};
    for (const [f, v] of Object.entries(r.c)) { const {k, label} = this.group(f); g[k] = g[k] || {label, v: 0}; g[k].v += v; }
    if (cand.lookTerm) g.look = {label: '1ターン先の試算', v: cand.lookTerm};
    if (cand.look2Term) g.look2 = {label: '2ターン目の見込み', v: cand.look2Term};
    if (cand.winTerm) g.win = {label: '自己対戦で学んだ勝ちやすさ', v: cand.winTerm};
    if (cand.advTerm) g.adv = {label: '最後まで打った試しで学んだ、ほかの候補との差', v: cand.advTerm};
    if (cand.tacTerm) g.tac = {label: cand.tac && cand.tac.kind === 'sucker' ? 'ふいうちが失敗する見込み' : '設置技がこれから出てくる相手に与えるダメージ', v: cand.tacTerm};
    if (cand.egTerm) g.eg = {label: '最後の1匹どうしの勝率', v: cand.egTerm};
    cand._g = g; return g;
  };
  P.diff = function (a, b) {
    const ga = this.groups(a), gb = this.groups(b), out = [];
    for (const k of new Set([...Object.keys(ga), ...Object.keys(gb)])) {
      const v = (ga[k] ? ga[k].v : 0) - (gb[k] ? gb[k].v : 0);
      if (Math.abs(v) >= 0.05) out.push({label: (ga[k] || gb[k]).label, v});
    }
    out.sort((x, y) => Math.abs(y.v) - Math.abs(x.v));
    return {plus: out.filter(x => x.v > 0).slice(0, 3), minus: out.filter(x => x.v < 0).slice(0, 2)};
  };
  P.whyLine = function (c, other) {
    if (!other) return '';
    const d = this.diff(c, other), r = d.plus.slice(0, 2).map(x => '「' + esc(x.label) + '」');
    return r.length ? `いちばん効いているのは${r.join('と')}です。` : '';
  };

  // 確定数: 今の残りHP(%)を、1回のダメージの範囲(%)で何回で削りきるか
  const HAZ = new Set(['stealthrock', 'spikes', 'toxicspikes', 'stickyweb']);
  const hitsLabel = (lo, hi, hp) => {
    if (!(hi > 0)) return '';
    const a = Math.ceil(hp / hi - 1e-9), b = Math.ceil(hp / Math.max(lo, 1e-9) - 1e-9);
    if (a > 4) return '';
    return a === b ? `確定${a}発` : `乱数${a}発`;
  };
  Explainer.hitsLabel = hitsLabel;
  // 候補ひとつの事実(ダメージ・倒せるか・行動順・1ターン先)
  P.facts = function (c, ctx) {
    const out = [], cf = c.cf || {};
    const order = v => v === 1 ? '相手より先に動けます' : v === 0 ? '相手が先に動きます' : v === 0.5 ? '相手と同じ速さです(どちらが先かは運)' : '';
    if (c.kind === 'move') {
      const m = this.D.moves[c.id] || {};
      if (m.cat === 'Status') out.push(`変化技です${m.pri > 0 ? '(先制で使えます)' : ''}。`);
      else if (c.range) {
        const hp = ctx.op.hp * 100;
        let t = `相手のHPを<b>${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}%</b>削れる見込みです。相手の残りは${r0(hp)}%なので、`;
        const hl = hitsLabel(c.range[0], c.range[1], hp);
        if (c.range[0] >= hp) t += '<b>確定で倒せます</b>'; else if (c.range[1] >= hp) t += `<b>倒せる可能性があります</b>${Number.isFinite(cf.cf_ko) ? `(乱数で約${pc(cf.cf_ko)})` : ''}`; else t += `1回では倒しきれません${hl ? `(<b>${hl}</b>)` : ''}`;
        out.push(t + '。');
        if (c.notes && c.notes.length) out.push(c.notes.join('・') + '。');
      }
      const o = order(cf.cf_first); if (o) out.push(o + '。');
    } else if (Number.isFinite(cf.cf_sw_in)) {
      let t = `交代すると、出た直後に最大<b>${r0(cf.cf_sw_in)}%</b>のダメージを受ける見込みです`;
      if (cf.cf_sw_in_ko >= 1) t += '(<b>そのまま倒される</b>見込み)'; else if (cf.cf_sw_in_ko > 0) t += `(倒される確率 約${pc(cf.cf_sw_in_ko)})`;
      out.push(t + '。');
      out.push(`次のターンは、相手に最大<b>${r0(cf.cf_sw_out)}%</b>を与えられます${cf.cf_sw_out_ko >= 1 ? '(倒せる見込み)' : ''}。${order(cf.cf_sw_first)}。`);
    }
    if (Number.isFinite(c.look)) out.push(`1ターン先の試算は <b>${c.look >= 0 ? '+' : ''}${r0(c.look)}</b> です(プラスほど1ターン後に有利)。`);
    if (c.kind === 'switch' && Number.isFinite(c.look2)) out.push(`交代先と相手がもう1ターン戦ったときの見込みは <b>${c.look2 >= 0 ? '+' : ''}${r0(c.look2)}</b> です(プラスほど交代先が有利)。`);
    if (Number.isFinite(c.winP)) out.push(`ボット同士の自己対戦では、この場面でこれを選んだときの勝率は 約<b>${pc(c.winP)}</b> です(人との対戦の勝率とは違います)。`);
    return out;
  };
  P.explainCand = function (c, ctx, cmpWith) {
    const rank = ctx.cands.indexOf(c) + 1, top = ctx.cands[0];
    const other = cmpWith || (rank === 1 ? ctx.cands[1] : top);
    let h = rank === 1 ? p(`<b>${esc(c.name)}</b>がいちばんのおすすめです(おすすめ度 ${pc(c.p)})。${this.whyLine(c, other)}`)
      : p(`<b>${esc(c.name)}</b>は、おすすめの<b>${rank}位</b>です(おすすめ度 ${pc(c.p)})。`);
    h += list(this.facts(c, ctx));
    if (other && other !== c) {
      const d = this.diff(c, other);
      if (rank === 1 || cmpWith) {
        if (d.plus.length) h += p(`「${esc(other.name)}」より上にした主な理由:`) + list(d.plus.map(reasonItem));
        if (d.minus.length) h += p(`逆に「${esc(other.name)}」のほうが良い点:`) + list(d.minus.map(reasonItem));
      } else {
        const dd = this.diff(top, c);
        if (dd.plus.length) h += p(`1位の「${esc(top.name)}」より下になった主な理由(1位のほうが良い点):`) + list(dd.plus.map(reasonItem));
        if (dd.minus.length) h += p(`「${esc(c.name)}」のほうが良い点:`) + list(dd.minus.map(reasonItem));
      }
    }
    const per = ctx.detail && ctx.detail.per ? ctx.detail.per[c.oi] : null;
    if (per && per.length) {
      const top2 = per.slice().sort((a, b) => b.p - a.p).slice(0, 2);
      h += p('相手の行動ごとの見込み:') + list(top2.map(x => {
        const mv = esc(this.mn(x.move));
        // 変化技(状態異常・ねむけ・設置技)は、受けたときの重さ(HPの%に換算)も出す
        const stTxt = x.st > 0.5 ? `、受ける${mv}の重さ 約${r0(x.st)}%分` : x.st < -0.5 ? `(${mv}は受けても得)` : '';
        // 相手の回復(回復技・たべのこし・ポイズンヒール など)
        const hlTxt = x.heal > 0.5 ? `、相手が約${r0(x.heal)}%回復` : '';
        if (c.kind === 'switch') return `相手が${mv}を選んだら(見込み ${pc(x.p)}): 交代先が約${r0(x.taken)}%を受ける${x.koed > 0 ? `、倒される確率 ${pc(x.koed)}` : ''}${stTxt}${hlTxt}`;
        const bits = [];
        if (x.blocked) bits.push('こちらの技は止められる');
        if (x.ko > 0) bits.push(`倒せる確率 ${pc(x.ko)}`);
        if (x.koed > 0) bits.push(`倒される確率 ${pc(x.koed)}`);
        bits.push(`与える約${r0(x.dealt)}%・受ける約${r0(x.taken)}%${stTxt}${hlTxt}`);
        if (x.myst > 0.5) bits.push(`こちらの技の重さ 約${r0(x.myst)}%分`);
        return `相手が${mv}を選んだら(見込み ${pc(x.p)}): ${bits.join('、')}`;
      }));
    }
    if (ctx.me.plan || ctx.op.plan) h += mini(this.planNote(ctx));
    return h;
  };
  P.planNote = function (ctx) {
    const a = [];
    if (ctx.me.plan) a.push(`あなたの${esc(this.sn(ctx.me.base))}はこのターンにメガシンカする(${esc(this.sn(ctx.me.plan))})前提`);
    if (ctx.op.plan) a.push(`相手の${esc(this.sn(ctx.op.species))}もメガシンカする(${esc(this.sn(ctx.op.plan))})見込み`);
    return a.length ? a.join('、') + 'で計算しています。' : '';
  };

  // ---------- 入口 ----------
  // ctx: {view:'battle'|'pick'|'party', battle: 対戦の中身, pick: 選出の中身}
  P.answer = function (q, ctx) {
    q = String(q || '').trim();
    const n = kata(q), ent = this.entities(q), mem = this.mem;
    if (!ent.species.length && mem.species && /それ|その|こいつ|そいつ|あいつ|さっきの|ソレ|ソノ|コイツ|ソイツ/.test(q)) ent.species.push(mem.species);
    if (ent.species.length) mem.species = ent.species[0];
    const out = r => { mem.last = q; return r; };
    if (!n) return out({html: this.help(ctx), chips: this.defaultChips(ctx)});
    // 雑談
    const small = this.smalltalk(q, n, ctx); if (small) return out(small);
    if (/使い方|ヘルプ|何ができ|なにができ|できること|何を聞け|なにをきけ|ナニヲキケ/.test(q) || /ナニガデキ|ツカイカタ/.test(n)) return out({html: this.help(ctx), chips: this.defaultChips(ctx)});
    // 用語
    if (/って|とは|意味|ってなに|って何|わからない|分からない/.test(q)) {
      for (const [re, term, text] of GLOSSARY) if (re.test(q) && !ent.species.length) return out({html: p(`<b>${term}</b>: ${text}`), chips: this.defaultChips(ctx)});
    }
    let r = null;
    // 2匹の名前があって、ダメージ・素早さくらべ・どっちが強い・設置技・パーティの弱点を聞いているときは、画面に関係なく計算して答える
    const calcQ = (ent.species.length >= 2 && /ダメ|何%|なん%|確定|乱数|耐え|何発|から.*へ|へは|→|素早|すばや|速い|はやい|遅い|どっち|どちら|強い|勝つ|有利/.test(q)) || (/パーティ|チーム/.test(q) && /弱点|苦手|穴/.test(q)) || (ent.moves.length && HAZ.has(ent.moves[0]) && ent.species.length);
    if (calcQ) r = this.general(q, n, ent, ctx);
    else if (ctx.view === 'battle' && ctx.battle && ctx.battle.cands && ctx.battle.cands.length) r = this.battle(q, n, ent, ctx.battle);
    else if (ctx.view === 'pick' && ctx.pick && ctx.pick.mons && ctx.pick.mons.length) r = this.pick(q, n, ent, ctx.pick);
    if (!r) r = this.general(q, n, ent, ctx);
    // 名前らしい言葉があるのに見つからないときは、このレギュレーションにいないかもしれないと伝える
    if (!r) { const runs = (String(q).replace(COMMON_WORDS, ' ').match(/[ァ-ヴー]{3,}/g) || []).filter(x => !/ダメージ|タイプ|パーティ/.test(x));
      if (runs.length && !ent.all.length) r = {html: p(`「${esc(runs[0])}」は、このアプリのデータ(いまのレギュレーションで使えるポケモン・技・持ち物)に見つかりませんでした。名前の書きまちがいか、いまは使えないものかもしれません。`), chips: this.defaultChips(ctx)}; }
    if (!r) r = {html: p('ごめんなさい、聞きたいことを読み取れませんでした。ポケモンや技の名前を入れるか、下のボタンから選んでください。') + this.helpList(ctx), chips: this.defaultChips(ctx)};
    return out(r);
  };
  P.defaultChips = function (ctx) {
    if (ctx.view === 'battle' && ctx.battle && ctx.battle.cands) return ['どうする?', 'なぜ1位?', '勝てる?', 'メガシンカしたら?', '交代したら?', 'どっちが速い?', '倒される?', '相手の型は?'];
    if (ctx.view === 'pick' && ctx.pick && ctx.pick.mons) return ['選出の理由は?', '相手は何を出してきそう?', '一番怖い相手は?', 'メガシンカは?', '先発の理由は?', '外したポケモンは?'];
    return ['ガブリアスの弱点は?', 'メガガブリアスZって?', 'ラティオスの素早さは?', '使い方'];
  };
  P.smalltalk = function (q, n, ctx) {
    const chips = this.defaultChips(ctx);
    if (/^(こんにち|こんばん|おはよ|はじめまして|やあ|hi|hello|ハロー|ヤッホー|やっほ)/i.test(q)) return {html: p('こんにちは!対戦や選出のことなら、なんでも聞いてください。おすすめの理由、ダメージ、素早さ、メガシンカ、相手の型などに答えられます。'), chips};
    if (/ありがと|サンキュ|thank|助かっ|たすかっ/i.test(q)) return {html: p('どういたしまして!ほかにも気になる場面があれば、いつでも聞いてください。'), chips};
    if (/すごい|えらい|天才|賢い|かしこい|やるじゃん|さすが/.test(q) && q.length < 15) return {html: p('ありがとうございます!上位勢の対戦から学んだ判断と、正確なダメージ計算を組み合わせて答えています。'), chips};
    if (/(君|きみ|あなた|お前|おまえ)は(誰|だれ|何|なに)|何者|なにもの|自己紹介/.test(q)) return {html: p('私は、このアプリのおすすめの理由を説明する案内役です。外部のAIは使わず、この端末の中でダメージ計算・行動順・モデルの点数の内訳から答えています。通信やトークンはいりません。'), chips};
    if (/正確|信用|信頼|当たる|精度|あってる|合ってる|本当|ほんと/.test(q) && q.length < 20) return {html: p(`ダメージは、Showdownと同じ計算式(乱数16段階)で出しています。相手の型が分からないあいだは「無振り〜特化」の範囲で幅を持たせ、記録を入れるほど絞り込みます。行動のおすすめは、上位勢の行動を${ctx.valTop1 ? '検証で' + pc(ctx.valTop1) + 'の場面で' : ''}当てられたモデルの点数です。上位勢でも迷う場面は、2位との差が小さくなります。`), chips};
    if (/勝った|かった!|勝てた/.test(q) && q.length < 12) return {html: p('おめでとうございます!次の対戦も「選出」から始められます。'), chips};
    if (/負けた|まけた/.test(q) && q.length < 12) return {html: p('おつかれさまでした。気になった場面があれば、ターンを戻して(「1つ戻す」)その場面のことを聞いてみてください。'), chips};
    if (/使えな|役に立たな|ばか|バカ|アホ|クソ|ゴミ/.test(q)) return {html: p('うまく答えられずごめんなさい。決まったキーワードと名前から読み取っているので、「〇〇はなぜ?」「勝てる?」「メガシンカしたら?」のように短く聞いてもらえると答えやすいです。'), chips};
    return null;
  };
  P.helpList = function (ctx) {
    if (ctx.view === 'pick') return list(['選出の理由は? / 〇〇(ポケモン)を選んだ理由は?', '相手は何を出してきそう? / 相手の先発は?', '一番怖い相手は? / 〇〇には誰が強い?', 'メガシンカは? / 〇〇の弱点は?']);
    if (ctx.view === 'battle') return list(['どうする? / なぜ1位? / 〇〇(技・ポケモン)はなぜ?', '2位との違いは? / 交代したら?', '勝てる? / どっちが速い? / 倒される? / 倒せる?', 'メガシンカしたら? / 相手がメガシンカしたら?', '相手の型は? / 相手がスカーフだったら?', '相手の〇〇(技)でどれくらい? / 〇〇(相手の控え)が来たら?', '〇〇(ポケモン)の弱点は? / ほのおは効く?']);
    return list(['〇〇(ポケモン)のタイプ・特性・種族値は?', '〇〇の弱点は? / ほのおタイプが効かないのは?', 'メガ〇〇って? / 〇〇はメガシンカする?', '確定数って? / 能力ポイントって?']);
  };
  P.help = function (ctx) {
    return p('外部のAIは使わず、この端末の中の計算から答えます(通信・トークンなし)。ポケモン・技・持ち物の名前と、聞きたいことのキーワードを読み取ります。たとえば:') + this.helpList(ctx || {}) +
      mini('直前の話題を覚えているので、「なんで?」「じゃあ2位は?」と続けて聞けます。');
  };

  // ---------- どこでも答えられること(図鑑・タイプ・メガシンカ) ----------
  P.general = function (q, n, ent, ctx) {
    const sp = ent.species[0], mem = this.mem;
    const chips = sp ? [`${this.sn(sp)}の弱点は?`, `${this.sn(sp)}のメガシンカは?`, `${this.sn(sp)}の種族値は?`] : this.defaultChips(ctx);
    if (MEGA_RE.test(n) && sp) { mem.species = sp; return {html: this.megaDex(sp), chips}; }
    const typeQ = /弱点|ジャクテン|抜群|バツグン|効く|きく|キク|効かな|いまひとつ|半減|耐性|無効|相性|カウンター/.test(q) || /ジャクテン|キカナ|イマヒトツ/.test(n);
    if (typeQ && sp) { mem.species = sp; const s = this.D.species[sp]; return {html: p(`<b>${esc(s.ja)}</b>(${esc(this.tl(s.types))})のタイプ相性:`) + this.chartHtml(s.types, s.mega ? s.ab[0] : (s.ab.length === 1 ? s.ab[0] : null)) + (s.mega ? '' : (this.megasOf(sp).length ? mini(`メガシンカするとタイプや特性が変わります。「${esc(s.ja)}のメガシンカは?」で変化を出せます。`) : '')), chips}; }
    if (typeQ && ent.types.length) {
      const t = ent.types[0], c = {x2: [], half: [], zero: []};
      for (const dt of ATK_TYPES) { const e = this.eff(t, [dt]); if (e >= 2) c.x2.push(dt); else if (e === 0) c.zero.push(dt); else if (e < 1) c.half.push(dt); }
      const def = {x2: [], half: [], zero: []};
      for (const at of ATK_TYPES) { const e = this.eff(at, [t]); if (e >= 2) def.x2.push(at); else if (e === 0) def.zero.push(at); else if (e < 1) def.half.push(at); }
      return {html: p(`<b>${esc(this.tn(t))}</b>の技は:`) + list([`抜群: ${this.tl(c.x2) || 'なし'}`, `いまひとつ: ${this.tl(c.half) || 'なし'}`, `効かない: ${this.tl(c.zero) || 'なし'}`]) +
        p(`${esc(this.tn(t))}タイプのポケモンは:`) + list([`弱点: ${this.tl(def.x2) || 'なし'}`, `半分: ${this.tl(def.half) || 'なし'}`, `効かない: ${this.tl(def.zero) || 'なし'}`]), chips};
    }
    const T = ctx.tools, sp2 = ent.species[1];
    // 設置技を受ける割合: 「リザードンのステルスロックのダメージは?」
    if (T && sp && ent.moves.length && HAZ.has(ent.moves[0]) && /ダメ|削|けず|何%|なん%|受け|効く|どれくらい/.test(q)) { const h = T.hazard(ent.moves[0], sp); if (h) { mem.species = sp; return {html: p(`<b>${esc(this.sn(sp))}</b>が出てきたときの<b>${esc(this.mn(ent.moves[0]))}</b>: ${h.pct ? `HPの <b>${h.pct}%</b>` : ''}${h.note ? esc((h.pct ? '。' : '') + h.note) : ''}`) + mini('あつぞこブーツを持っていれば受けません。'), chips}; } }
    // ダメージ: 「AのBでCは何%?」「AでCは何発?」(自分のパーティにいれば入れた型、いなければよくある型)
    if (T && sp && sp2 && (ent.moves.length || /ダメ|何%|なん%|何パー|確定|乱数|耐え|何発|なんぱつ|削|から.*へ|へは|→/.test(q))) {
      mem.species = sp2;
      const fmt = (x, mid) => { const hl = x.label != null ? x.label : hitsLabel(x.lo, x.hi, 100); return `${esc(this.mn(mid))}: <b>${Math.floor(x.lo)}〜${Math.ceil(x.hi)}%</b>${hl ? `(${esc(hl)})` : ''}${x.acc != null && x.acc < 0.995 ? ` 命中${Math.round(x.acc * 100)}%` : ''}${x.more ? `<br><small>${x.more}</small>` : ''}${x.notes ? `<br><small>${esc(x.notes)}</small>` : ''}`; };
      const openB = mid => T.open ? `<div class="chips" style="margin-top:6px">${T.open(sp, sp2, mid)}</div>` : '';
      if (ent.moves.length) { const r = T.calc(sp, sp2, ent.moves[0]); if (r) return {html: p(`<b>${esc(this.sn(sp))}</b> → <b>${esc(this.sn(sp2))}</b>`) + list([fmt(r, ent.moves[0])]) + mini(`${esc(this.sn(sp))}(${esc(r.a)})/ ${esc(this.sn(sp2))}(${esc(r.b)})。天気・フィールド・能力変化なしの計算です。`) + openB(ent.moves[0]), chips: [`${this.sn(sp2)}から${this.sn(sp)}へは?`, `${this.sn(sp)}と${this.sn(sp2)}どっちが速い?`]}; }
      const b = T.best(sp, sp2, 3);
      if (b.length) return {html: p(`<b>${esc(this.sn(sp))}</b> → <b>${esc(this.sn(sp2))}</b>(よく使う技のうち、よく効く順)`) + list(b.map(x => fmt(x, x.mid))) + mini('天気・フィールド・能力変化なしの計算です。技の名前も入れると、その技だけ計算します。') + openB(b[0].mid), chips: [`${this.sn(sp2)}から${this.sn(sp)}へは?`]};
    }
    // どっちが強い: 2匹のよくある型どうしの1対1
    if (T && sp && sp2 && /どっち|どちら|強い|つよい|勝つ|かつ|有利|対面/.test(q) && !/素早|すばや|速い|はやい/.test(q)) {
      const d = T.duel(sp, sp2), a = this.sn(sp), b = this.sn(sp2);
      const ver = d.win >= 1 ? `<b>${esc(a)}</b> が有利です` : d.win === 0.5 ? '五分です(素早さが同じ)' : `<b>${esc(b)}</b> が有利です`;
      return {html: p(`1対1なら ${ver}。`) + list([`${esc(a)} は ${d.nA < 99 ? `${d.nA}発` : 'なかなか'}で倒せる(${esc(this.mn(d.off.m || ''))})`, `${esc(b)} は ${d.nB < 99 ? `${d.nB}発` : 'なかなか'}で倒せる(${esc(this.mn(d.def.m || ''))})`, d.first === 1 ? `${esc(a)} が先に動く` : d.first === 0 ? `${esc(b)} が先に動く` : '素早さは同じ']) + mini('よくある型どうしのダメージ計算だけの見方です(交代・積み技・持ち物の発動は入っていません)。'), chips: [`${a}と${b}どっちが速い?`, `${a}から${b}へは?`]};
    }
    // 型: よくある型を3つまで(持ち物・性格と振り方・技)
    if (sp && /型|かた|セット|構成|持ち物|もちもの|振り|ふり|調整/.test(q) && !/弱点|相性/.test(q) && this.CF) {
      const post = this.CF.setPosterior({species: sp, moves: [], item: null, itemGone: false, ability: null, canMega: true}) || [];
      if (post.length) { mem.species = sp;
        const one = x => { const k = x.set, it = (k.items || []).slice().sort((a, b) => b[1] - a[1])[0], sp0 = (k.spreads || [])[0], mv = (k.moves || []).slice().sort((a, b) => b[1] - a[1]).slice(0, 4).map(([m]) => this.mn(m));
          const v = sp0 ? sp0[1] : null, L = v ? v.map((n, i) => n ? 'HABCDS'[i] + n : '').filter(Boolean).join(' ') : '';
          return `<b>${Math.round(x.p * 100)}%</b> ${esc(it ? this.inm(it[0]) : '')}${sp0 && this.D.natures[sp0[0]] ? ` ・ ${esc(this.D.natures[sp0[0]].ja)} ${esc(L)}` : ''}<br><small>${esc(mv.join('・'))}</small>`; };
        return {html: p(`<b>${esc(this.sn(sp))}</b>のよくある型(上位勢の使用率から):`) + list(post.slice(0, 3).map(one)), chips: [`${this.sn(sp)}の弱点は?`, `${this.sn(sp)}の対策は?`]}; }
    }
    // 素早さくらべ: 2匹とも最速・準速・無振りで
    if (sp && sp2 && /素早|すばや|スバヤ|速い|はやい|ハヤイ|遅い|おそい|先に動|抜け|ぬけ/.test(q + n)) {
      const K = this.K, f = {}, v = (s, nat, pt) => K.speed({species: s, nature: nat, sp: {spe: pt}, item: null}, f, {});
      const row = s => `${esc(this.sn(s))}: 最速 <b>${v(s, 'timid', 32)}</b> ・ 準速 ${v(s, 'serious', 32)} ・ 無振り ${v(s, 'serious', 0)}(種族値 ${this.D.species[s].bs.spe})`;
      const a = v(sp, 'timid', 32), b = v(sp2, 'timid', 32), ja = v(sp, 'serious', 32), jb = v(sp2, 'serious', 32);
      const ver = a === b ? '最速どうしなら同じ速さ(どちらが先かは半々)です。' : `最速どうしなら <b>${esc(this.sn(a > b ? sp : sp2))}</b> が先に動きます。${(ja > jb) !== (a > b) || ja === jb ? '準速どうしだと入れかわることがあります。' : ''}`;
      return {html: p(ver) + list([row(sp), row(sp2)]) + mini('こだわりスカーフは1.5倍、おいかぜは2倍、まひは半分です。トリックルームでは遅い方が先です。'), chips};
    }
    // 対策: 自分のパーティの誰が1対1で勝てるか
    if (T && sp && /対策|勝てる|かてる|カテル|強い|つよい|受け|誰で|だれで|何で|なにで/.test(q) && ctx.team && ctx.team.length) {
      mem.species = sp;
      const R = T.counters(sp), w = R.filter(x => x.d.win >= 1), l = R.filter(x => x.d.win < 1);
      const line = x => `${esc(this.sn(x.species))}: ${x.d.win >= 1 ? '勝てる' : x.d.win === 0.5 ? '五分' : '負ける'}(${x.d.nA < 99 ? `${x.d.nA}発で倒せる` : '倒しにくい'}・${x.d.nB < 99 ? `${x.d.nB}発で倒される` : '倒されにくい'}${x.d.first === 1 ? '・先に動ける' : x.d.first === 0 ? '・相手が先' : ''})`;
      return {html: p(`あなたのパーティで <b>${esc(this.sn(sp))}</b>(よくある型)に1対1で勝てるのは ${w.length ? w.map(x => `<b>${esc(this.sn(x.species))}</b>`).join('・') : 'いません'}。`) + list(w.concat(l).map(line)) + mini('ダメージ計算だけの見方です(交代・積み技・持ち物の発動は入っていません)。'), chips: [`${this.sn(sp)}の弱点は?`, `${this.sn(sp)}の型は?`]};
    }
    if (sp && /素早|すばや|スバヤ|速さ|はやさ|ハヤサ|何族|何属/.test(q + n)) {
      const s = this.D.species[sp], K = this.K, f = {};
      const v = (nat, pt, it) => K.speed({species: sp, nature: nat, sp: {spe: pt}, item: it || null}, f, {});
      return {html: p(`<b>${esc(s.ja)}</b>の素早さ(Lv50): 種族値 ${s.bs.spe}`) + list([`最速(32振り・性格↑): <b>${v('timid', 32)}</b>`, `準速(32振り・補正なし): ${v('serious', 32)}`, `無振り: ${v('serious', 0)}`, `最遅(0・性格↓): ${v('brave', 0)}`, `最速スカーフ: ${v('timid', 32, 'choicescarf')}`]), chips};
    }
    if (sp) { mem.species = sp; return {html: this.dex(sp), chips}; }
    // パーティの弱点: 抜群をとられるタイプごとの数
    if (/パーティ|チーム|ぱーてぃ/.test(q) && /弱点|じゃくてん|ジャクテン|苦手|にがて|ニガテ|穴|重い/.test(q) && ctx.team && ctx.team.length) {
      const rows = ATK_TYPES.map(at => { const e = ctx.team.map(t => { const s = this.D.species[t.species]; return this.eff(at, s.types, t.ability); }); return {at, weak: e.filter(x => x >= 2).length, x4: e.filter(x => x >= 4).length, res: e.filter(x => x < 1).length}; }).filter(r => r.weak >= 2 && r.weak > r.res).sort((a, b) => b.weak - a.weak || a.res - b.res);
      return {html: rows.length ? p('あなたのパーティで、抜群をとられやすいタイプ:') + list(rows.slice(0, 5).map(r => `${esc(this.tn(r.at))}: 抜群 <b>${r.weak}匹</b>${r.x4 ? `(4倍 ${r.x4}匹)` : ''}・受けられる ${r.res}匹`)) + mini('メガシンカでタイプや特性が変わるポケモンは、メガシンカ前の姿で数えています。') : p('2匹以上に抜群で、受けられるポケモンより多いタイプはありません。'), chips};
    }
    if (MEGA_RE.test(n) && ctx.view === 'party' && ctx.team) {
      const L = ctx.team.filter(t => t.mega).map(t => `${esc(this.sn(t.species))} → <b>${esc(this.sn(t.mega))}</b>: ` + this.megaDiff(t.species, t.mega, t.ability).join('、'));
      return {html: L.length ? p('あなたのパーティのメガシンカ:') + list(L) + mini('1回の対戦でメガシンカできるのは1匹だけです。') : p('今のパーティには、メガストーンを持ったポケモンがいません。'), chips};
    }
    if (ent.moves.length) {
      const mid = ent.moves[0], m = this.D.moves[mid], T = ctx.tools;
      // 設置技のダメージ: ポケモンの名前があれば、そのポケモンが受ける割合
      if (T && HAZ.has(mid) && /ダメ|削|けず|何%|なん%|受け|効く/.test(q) && sp) { const h = T.hazard(mid, sp); if (h) return {html: p(`<b>${esc(this.sn(sp))}</b>が出てきたときの<b>${esc(m.ja)}</b>: ${h.pct ? `HPの <b>${h.pct}%</b>` : ''}${h.note ? esc((h.pct ? '。' : '') + h.note) : ''}`), chips}; }
      if (T && mid === 'stealthrock' && /ダメ|削|けず|何%|なん%/.test(q)) return {html: p('<b>ステルスロック</b>のダメージは、いわタイプの相性で決まります:') + list(['ふつう: 12.5%(1/8)', '抜群(2倍): 25%', '4倍: 50%', 'いまひとつ: 6.25%', '1/4: 3.125%']) + mini('ポケモンの名前を入れると、そのポケモンの割合を出します(例: リザードンのステルスロックのダメージは?)。'), chips};
      // 技の説明: タイプ・分類・威力・命中(必ず当たる)・優先度・接触・追加効果・アプリが知っている決まりごと
      const fx = m.fx || {}, sec = (fx.sec || []).map(x => this.secText(x)).filter(Boolean), note = T && T.moveNote ? T.moveNote(mid) : '';
      const acc = m.acc === true || !m.acc || m.acc >= 101 ? '必ず当たる' : `命中 ${m.acc}`;
      const L = [`${this.tn(m.type)}タイプ・${m.cat === 'Physical' ? '物理' : m.cat === 'Special' ? '特殊' : '変化'}${m.bp ? `・威力 ${m.bp}` : ''}・${acc}${m.pri ? `・優先度 ${m.pri > 0 ? '+' : ''}${m.pri}` : ''}${(m.flags || []).includes('contact') ? '・接触' : ''}`];
      const eff = this.effText(m);
      if (eff.length) L.push(eff.join('、'));
      if (sec.length) L.push('追加効果: ' + sec.join('、'));
      if (note) L.push(note);
      return {html: p(`<b>${esc(m.ja)}</b>`) + list(L.map(esc)), chips};
    }
    return null;
  };

  // ---------- 対戦中 ----------
  P.battle = function (q, n, ent, ctx) {
    const mem = this.mem, cands = ctx.cands, top = cands[0], second = cands[1];
    ctx._q = q;
    const chips = ['どうする?', '2位との違いは?', '勝てる?', 'メガシンカしたら?', '交代したら?', 'どっちが速い?', '倒される?', '相手の型は?'];
    const ret = (html, extra) => ({html, chips: extra || chips});
    const isOpp = /相手|あいて|アイテ|向こう|むこう|敵/.test(q);
    const ask = (c, cmp) => { mem.cand = c; mem.topic = 'cand'; return ret(this.explainCand(c, ctx, cmp), [c === top && second ? '2位との違いは?' : 'なぜ1位?', 'なんで?', '倒される?', '勝てる?', 'メガシンカしたら?']); };
    // 順位で指す
    const rk = /([1-9])位/.exec(n), rc = rk ? cands[+rk[1] - 1] : null;
    if (rk && !rc) return ret(p(`候補は${cands.length}つだけです。`));
    if (rc && /違|比べ|くらべ|クラベ|差/.test(q + n)) return ask(rc === top ? top : rc, rc === top ? second : top);
    if (rc) return ask(rc);
    if (/交代読み|引き読み|ひき読み|交換読み|読んで/.test(q)) { mem.topic = 'swread'; return ret(this.switchRead(ctx), ['相手は交代しそう?', 'どうする?', '相手の残りの技は?']); }
    if (/残り.*技|ほか.*技|他.*技|技.*(残|ほか|他)|持ってそう|何を覚え|なにをおぼえ/.test(q)) { mem.topic = 'rest'; return ret(this.oppRest(ctx)); }
    if (/交代しそう|引きそう|ひきそう|交換しそう|逃げそう|下げそう|引いてくる|交代してくる/.test(q)) { mem.topic = 'oppnext'; return ret(this.oppPredHtml(ctx) || this.oppNext(ctx), ['交代読みなら?', 'どうする?', '相手が交代したら?']); }
    // ポケモンの素早さ・弱点・特性などは図鑑の答えにまかせる
    if (ent.species.length && /素早|すばや|スバヤ|弱点|ジャクテン|特性|種族値|タイプ|何族/.test(q + n) && !/相手|自分|あいて|じぶん|こっち/.test(q)) return null;
    // メガシンカ
    if (MEGA_RE.test(n)) { mem.topic = 'mega'; return ret(this.megaBattle(ctx, ent, isOpp), ['勝てる?', 'どっちが速い?', '倒される?', 'どうする?']); }
    // 名前が出てきた候補(技・交代先)。「〇〇が来たら」は相手のポケモンのこと
    const comes = /来たら|きたら|キタラ|出てきたら|でてきたら|出られたら|出されたら|投げられたら|後出し/.test(q + n);
    const named = cands.filter(c => c.key && n.includes(c.key) && !(comes && c.kind === 'switch')).sort((a, b) => b.key.length - a.key.length)[0];
    const oppMoveQ = ent.moves.find(m => isOpp || !(ctx.me.moves || []).includes(m));
    if (named && !(isOpp && named.kind === 'move')) {
      if (/違|比べ|くらべ|クラベ/.test(q + n) && named !== top) return ask(named, top);
      return ask(named);
    }
    // 技のタイプ相性
    if (ent.moves.length && /効く|きく|効かな|抜群|バツグン|いまひとつ|相性/.test(q) && !isOpp) return ret(this.typeBattle(ctx, ent, false));
    // 相手の技(もしくは自分が覚えていない技)のダメージ
    if (oppMoveQ && this.D.moves[oppMoveQ].cat !== 'Status') { mem.topic = 'oppmove'; return ret(this.oppMove(ctx, oppMoveQ)); }
    // 持ち物の「もし」
    if (ent.items.length && (isOpp || /だったら|なら|持って|もって|モッテ|かも/.test(q))) return ret(this.whatIfItem(ctx, ent.items[0]));
    // ポケモンの名前: 自分の控え → 交代、相手の控え・まだ見ていない相手 → その相手との打ち合い
    const spq = ent.species.map(x => this.D.species[x].mega ? this.D.species[x].base : x);
    if (spq.length) {
      const sid = spq[0];
      const bench = cands.find(c => c.kind === 'switch' && c.mon && (c.mon.species === sid || (this.D.species[c.mon.species] || {}).base === sid));
      if (bench && !isOpp && !comes) return ask(bench, bench === top ? second : top);
      const typeQ = /弱点|抜群|効く|きく|効かな|相性/.test(q);
      if (typeQ) return null; // 図鑑の答えにまかせる
      if (sid !== (this.D.species[ctx.op.species] || {}).base && sid !== ctx.op.species) { mem.topic = 'vs'; mem.species = sid; return ret(this.vsSpecies(ctx, sid), ['勝てる?', 'どうする?', '相手が交代したら?']); }
    }
    // タイプ相性(場の相手・自分)
    if (/弱点|抜群|バツグン|効く|きく|効かな|いまひとつ|相性|耐性/.test(q) || /キク|キカナ/.test(n)) return ret(this.typeBattle(ctx, ent, isOpp));
    if (/控え|ひかえ|残り|のこり|交代先|交換/.test(q) && isOpp || /相手.*(交代|引|下げ)/.test(q)) { mem.topic = 'opbench'; return ret(this.oppBench(ctx)); }
    if (/交代|引く|ひく|下げ|入れ替|いれかえ|控え|逃げ/.test(q)) {
      const sw = cands.filter(c => c.kind === 'switch')[0];
      if (!sw) return ret(p('今は交代できる控えがいません。'));
      return ask(sw, sw === top ? second : top);
    }
    if (/勝て|かて|カテ|有利|不利|勝負|対面|打ち合|うちあ|勝ち|勝算/.test(q) || /カテル|ユウリ|フリ/.test(n)) { mem.topic = 'matchup'; return ret(this.matchup(ctx)); }
    if (/速|はや|ハヤ|先に|後攻|先攻|行動順|すばや|スバヤ|抜け|ぬけ|ヌケ/.test(q + n)) { mem.topic = 'speed'; return ret(this.speed(ctx)); }
    if (/倒さ|やられ|ヤラレ|耐え|たえ|タエ|危|やば|ヤバ|負け|落ち|死|しぬ|受け/.test(q + n)) { mem.topic = 'danger'; return ret(this.danger(ctx)); }
    if (/倒せ|たおせ|タオセ|落とせ|確定|乱数|一撃|ワンパン|削れ/.test(q + n)) { mem.topic = 'ko'; return ret(this.koList(ctx)); }
    if (/型|持ち物|もちもの|モチモノ|性格|せいかく|振|ポイント|特性|とくせい|努力|調整|スカーフ|タスキ/.test(q + n)) { mem.topic = 'set'; return ret(ctx.inferHtml || p('相手の型の情報がまだありません。'), ['相手がスカーフだったら?', 'どっちが速い?', '倒される?']); }
    if (/相手.*(技|わざ|ワザ|次|なに|何)|読み|予想|予測|何して|なにして|何をして|何打|なにう/.test(q)) { mem.topic = 'oppnext'; return ret(this.oppNext(ctx), ['交代読みなら?', '相手の残りの技は?', '倒される?']); }
    if (/先制/.test(q)) { mem.topic = 'prio'; return ret(this.prioHtml(ctx)); }
    if (/ダメ|計算|削|けず|一覧|何%|なん%|何パー/.test(q)) { mem.topic = 'dmg'; return ret(this.damageList(ctx)); }
    if (/どうす|おすすめ|オススメ|何す|なにす|何を|どれ|次|つぎ|ベスト|最善|正解|迷/.test(q + n)) { mem.cand = top; mem.topic = 'cand'; return ret(this.summaryTop(ctx), ['なんで?', '2位との違いは?', '勝てる?', '倒される?']); }
    if (/なぜ|なんで|ナンデ|どうして|理由|根拠|詳しく|くわしく|もっと/.test(q + n)) {
      const c = mem.cand && cands.includes(mem.cand) ? mem.cand : top;
      if (mem.topic === 'cand' && mem.cand === c && /詳しく|くわしく|もっと/.test(q)) return ask(c, c === top ? second : top);
      return ask(c);
    }
    if (ent.species.length || ent.types.length || ent.moves.length) return null; // 図鑑・タイプの答えにまかせる
    return null;
  };
  P.summaryTop = function (ctx) {
    const c = ctx.cands, top = c[0], second = c[1];
    let h = p(`おすすめは<b>${esc(top.name)}</b>です(おすすめ度 ${pc(top.p)})。${this.whyLine(top, second)}`);
    h += list(this.facts(top, ctx).slice(0, 3));
    if (second && top.p - second.p < 0.12) h += p(`<b>迷いどころ</b>です。2位の「${esc(second.name)}」(${pc(second.p)})も近い点数で、上位勢でも分かれそうな場面です。${this.whyLine(second, top) ? `2位のほうは、${this.whyLine(second, top).replace('いちばん効いているのは', '')}` : ''}`);
    else if (second) h += p(`2位は「${esc(second.name)}」(${pc(second.p)})です。`);
    if (ctx.me.plan || ctx.op.plan) h += mini(this.planNote(ctx));
    return h;
  };
  P.speed = function (ctx) {
    const s = ctx.speed;
    if (!s) return p('素早さを計算できませんでした。');
    let h = p(`あなたの${esc(ctx.me.name)}の素早さは <b>${s.me}</b>${s.meNote ? `(${esc(s.meNote)})` : ''}です。`);
    h += p(`相手の${esc(ctx.op.formName || ctx.op.name)}は、${s.known ? '記録から' : '型が分からないので無振り〜最速の範囲で'} <b>${s.lo}〜${s.hi}</b>${s.scarf ? `(こだわりスカーフなら ${s.scarf})` : ''}です。`);
    let v;
    if (s.trickroom) v = s.me < s.lo ? '<b>あなたが先</b>に動けます。' : s.me > s.hi ? '<b>相手が先</b>に動きます。' : '型しだいでどちらもありえます。';
    else v = s.me > s.hi ? '<b>あなたが先</b>に動けます。' : s.me < s.lo ? '<b>相手が先</b>に動きます。' : '相手の型しだいで、どちらが先かは変わります。行動順を記録すると絞り込めます。';
    h += p((s.trickroom ? 'トリックルーム中なので、遅いほうが先に動きます。' : '') + v);
    if (s.scarf && !s.trickroom && s.me > s.hi && s.me <= s.scarf) h += p('ただし、相手がこだわりスカーフなら抜かれます。');
    if (ctx.me.plan || ctx.op.plan) h += mini('メガシンカは技を選んだターンのはじめに起きるので、そのターンからメガシンカ後の素早さで動きます。' + this.planNote(ctx));
    return h + (s.note ? mini(esc(s.note)) : '');
  };
  P.danger = function (ctx) {
    let t = ctx.threats || [], guess = false;
    const cur = ctx.me.cur;
    if (!t.length && ctx.detail && ctx.detail.opMoves) {
      guess = true;
      t = ctx.detail.opMoves.map(m => { const rg = this.K.rangeFromOpp(ctx.op.lite, ctx.me.spec, m, ctx.fld, ctx.op.inf); return rg ? {name: this.mn(m), lo: rg[0], hi: rg[1], loP: Math.floor(rg[0] / ctx.me.mx * 100), hiP: Math.ceil(rg[1] / ctx.me.mx * 100)} : null; }).filter(Boolean);
    }
    if (!t.length) return p('相手の技を見込めませんでした。');
    const worst = t.slice().sort((a, b) => b.hi - a.hi)[0];
    let h = p(worst.lo >= cur ? `はい、<b>${esc(worst.name)}で確定で倒されます</b>。` : worst.hi >= cur ? `<b>${esc(worst.name)}だと倒される可能性があります</b>。` : '見えている技では、1回では倒されません。');
    h += p(`あなたの${esc(ctx.me.name)}の残りHPは ${cur} です。相手の技で受けるダメージ:`);
    h += list(t.map(x => x.hi <= 0 ? `${esc(x.name)}: 効きません` : `${esc(x.name)}: ${x.lo}〜${x.hi}(${x.loP}〜${x.hiP}%)${x.lo >= cur ? ' → <b>確定で倒されます</b>' : x.hi >= cur ? ' → <b>倒される可能性あり</b>' : ' → 耐えます'}`));
    if (ctx.sash) h += p('きあいのタスキ・がんじょうで、満タンからなら1回は耐えます。');
    if ((ctx.prioWarn || []).length) h += p(`<b>先制技にも注意</b>: ${ctx.prioWarn.map(x => `${esc(this.mn(x.move))} ${x.lo}〜${x.hi}`).join('、')}(後から動いても倒される可能性があります)。`);
    if (guess) h += mini('相手の技はまだ見えていないので、よく使われる技で計算しています(型は無振り〜特化の範囲)。');
    if (ctx.me.plan || ctx.op.plan) h += mini(this.planNote(ctx));
    return h;
  };
  P.prioHtml = function (ctx) {
    const pw = ctx.prioWarn || [];
    const mine = ctx.cands.filter(c => c.kind === 'move' && (this.D.moves[c.id] || {}).pri > 0);
    let h = pw.length ? p(`<b>注意</b>: 相手の先制技で倒される可能性があります。`) + list(pw.map(x => `${esc(this.mn(x.move))}(${x.seen ? '見えた技' : `使用率${pc(x.share)}`}): ${x.lo}〜${x.hi}(残りHP ${ctx.me.cur})`)) : p('相手の先制技(見えた技と、よく使われる技)で倒される心配は、今のところありません。');
    if (mine.length) h += p(`あなたの先制技: ${mine.map(c => `${esc(c.name)}${c.range ? ` ${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}%` : ''}`).join('、')}`);
    return h;
  };
  P.koList = function (ctx) {
    const mv = ctx.cands.filter(c => c.kind === 'move' && c.range);
    if (!mv.length) return p('攻撃技の候補がありません。');
    const hp = ctx.op.hp * 100, best = mv.slice().sort((a, b) => b.range[0] - a.range[0])[0];
    let h = p(best.range[0] >= hp ? `<b>${esc(best.name)}で確定で倒せます</b>${best.cf && best.cf.cf_first === 0 ? '(ただし相手が先に動きます)' : ''}。` : mv.some(c => c.range[1] >= hp) ? '乱数しだいで倒せる技があります。' : '今の技では、1回では倒しきれません。');
    h += p(`相手の残りは ${r0(hp)}% です。`) + list(mv.map(c => { const hl = hitsLabel(c.range[0], c.range[1], hp); return `${esc(c.name)}: ${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}% → ${c.range[0] >= hp ? '<b>確定で倒せる</b>' : c.range[1] >= hp ? '<b>倒せる可能性あり</b>' : '倒しきれない'}${hl && c.range[0] < hp ? `(${hl})` : ''}${c.cf && c.cf.cf_first === 0 ? '(ただし相手が先に動く)' : ''}`; }));
    return h;
  };
  P.oppPredHtml = function (ctx) {
    const pr = ctx.oppPred; if (!pr || !pr.list.length) return '';
    const top = pr.list[0];
    const hasSw = pr.list.some(x => x.kind === 'switch');
    let h = p(`上位勢の行動をまねたモデルを相手の立場で動かすと、いちばんありそうなのは<b>${esc(top.name)}</b>(${pc(top.p)})です。${!hasSw ? '相手には場に出たことのある控えがまだいないので、交代の見込みは数えていません。' : pr.pSwitch >= 0.25 ? `交代してくる見込みも<b>${pc(pr.pSwitch)}</b>あります。` : `交代してくる見込みは低め(${pc(pr.pSwitch)})です。`}`);
    h += list(pr.list.slice(0, 5).map(x => `${esc(x.name)}: ${pc(x.p)}`));
    if (pr.locked) h += p(`相手は${esc(this.inm(pr.locked.item))}で${esc(this.mn(pr.locked.move))}に固定されています。`);
    return h + mini('相手の技は、見えた技とよく使われる技(4つまで)、交代先は場に出たことがあるポケモンだけで見込んでいます。');
  };
  P.oppRest = function (ctx) {
    const D = this.D, sid = (D.species[ctx.op.species] || {}).base, u = D.usage ? D.usage[sid] : null, seen = ctx.op.moves || [];
    if (!u || !u.n) return p('この相手は対戦であまり見ないので、残りの技を見込めません。');
    const rest = u.moves.filter(([k]) => !seen.includes(k)).slice(0, 6);
    return p(`見えた技: ${seen.length ? seen.map(m => esc(this.mn(m))).join('・') : 'まだなし'}`) + p(`ほかに持っていそうな技(${esc(this.sn(sid))}の使用率):`) +
      list(rest.map(([k, v]) => `${esc(this.mn(k))} ${pc(v / u.n)}${D.moves[k] && D.moves[k].pri > 0 ? '(先制技)' : ''}`)) + (seen.length >= 4 ? mini('もう4つ見えているので、ほかの技はありません。') : '');
  };
  // 交代読み: 相手が交代してくる見込みも入れた、技ごとのダメージの期待値
  P.switchRead = function (ctx) {
    const pr = ctx.oppPred, K = this.K, D = this.D;
    if (!pr) return p('相手の行動を見込めませんでした。');
    const sw = pr.list.filter(x => x.kind === 'switch'), stay = 1 - pr.pSwitch;
    if (!sw.length) return p('相手には、場に出たことのある控えがまだいないので、交代先を見込めません。今の相手への打ち合いで考えてください。') + this.koList(ctx);
    const rows = ctx.cands.filter(c => c.kind === 'move' && D.moves[c.id].cat !== 'Status').map(c => {
      const mid = c.range ? (c.range[0] + c.range[1]) / 2 : 0;
      let ev = stay * Math.min(mid, ctx.op.hp * 100);
      const parts = [];
      for (const x of sw) {
        const lite = this.vsLite(ctx, x.species, x.hp);
        const a = K.rangeVsOpp(ctx.me.spec, lite, c.id, ctx.fld, null);
        const m = a ? (a.lo + a.hi) / 2 : 0;
        ev += x.p * Math.min(m, x.hp * 100);
        parts.push(`${this.sn(x.species)}に${a ? Math.floor(a.lo) + '〜' + Math.ceil(a.hi) + '%' : '?'}`);
      }
      return {c, ev, parts};
    }).sort((a, b) => b.ev - a.ev);
    if (!rows.length) return p('攻撃技がありません。');
    let h = p(`相手が交代する見込みは${pc(pr.pSwitch)}です(${sw.map(x => `${esc(this.sn(x.species))} ${pc(x.p)}`).join('、')})。交代も含めて平均すると、いちばん削れるのは<b>${esc(rows[0].c.name)}</b>です。`);
    h += list(rows.map(r => `${esc(r.c.name)}: 平均 約${r0(r.ev)}%(交代されたら ${esc(r.parts.join('、'))})`));
    return h + mini('モデルのおすすめは、交代されたときのことも含めて学んだ点数です。こちらは単純なダメージの平均なので、参考にしてください。');
  };
  P.oppNext = function (ctx) {
    const d = ctx.detail;
    const pred = this.oppPredHtml(ctx);
    if (pred) return pred;
    if (!d || !d.opMoves || !d.opMoves.length) return p('相手の技を見込めませんでした。');
    const rows = d.opMoves.map((m, i) => ({m, p: d.pb[i], v: d.vsMe[i]})).sort((a, b) => b.p - a.p);
    return p(`いちばんありそうなのは<b>${esc(this.mn(rows[0].m))}</b>です。相手が選びそうな攻撃技(今のあなたの${esc(ctx.me.name)}へのダメージが大きい技ほど選ばれやすいと見込んでいます):`) +
      list(rows.map(r => `${esc(this.mn(r.m))}: 見込み ${pc(r.p)}(あなたに平均約${r0(r.v)}%)`)) +
      mini('見えた技に、足りない分はよく使われる技を足しています。相手が交代してくる可能性は、この見込みには入っていません(モデルの点数のほうには、交代されやすい場面の傾向も入っています)。');
  };
  P.damageList = function (ctx) {
    let h = p('あなたの技 → 相手(相手の最大HPに対する%):');
    h += list(ctx.cands.filter(c => c.kind === 'move').map(c => c.range ? `${esc(c.name)}: ${Math.floor(c.range[0])}〜${Math.ceil(c.range[1])}%` : `${esc(c.name)}: 変化技`));
    if ((ctx.threats || []).length) h += p(`相手の技 → あなたの${esc(ctx.me.name)}:`) + list(ctx.threats.map(x => `${esc(x.name)}: ${x.lo}〜${x.hi}(${x.loP}〜${x.hiP}%)`));
    if (ctx.me.plan || ctx.op.plan) h += mini(this.planNote(ctx));
    return h;
  };
  // 相手の技 → 自分(見えていない技でも)
  P.oppMove = function (ctx, mid) {
    const K = this.K, rg = K.rangeFromOpp(ctx.op.lite, ctx.me.spec, mid, ctx.fld, ctx.op.inf);
    const nmv = esc(this.mn(mid));
    if (!rg) return p(`${nmv}のダメージは計算できませんでした。`);
    const cur = ctx.me.cur, mx = ctx.me.mx;
    const seen = (ctx.op.moves || []).includes(mid);
    let h = p(`相手の${nmv}${seen ? '' : '(まだ見えていない技)'}を受けると、<b>${rg[0]}〜${rg[1]}</b>(最大HPの${Math.floor(rg[0] / mx * 100)}〜${Math.ceil(rg[1] / mx * 100)}%)です。残りHPは${cur}なので、${rg[0] >= cur ? '<b>確定で倒されます</b>' : rg[1] >= cur ? '<b>倒される可能性があります</b>' : '1回は耐えます'}。`);
    if (rg[1] <= 0) h = p(`相手の${nmv}は、あなたの${esc(ctx.me.name)}には<b>効きません</b>。`);
    if (ctx.me.plan || ctx.op.plan) {
      const alt = ctx.me.plan ? K.rangeFromOpp(ctx.op.lite, ctx.me.specBase, mid, ctx.fld, ctx.op.inf) : null;
      if (alt && (alt[0] !== rg[0] || alt[1] !== rg[1])) h += p(`メガシンカしない場合は ${alt[0]}〜${alt[1]} です。`);
      const alt2 = ctx.op.plan ? K.rangeFromOpp(ctx.op.liteBase, ctx.me.spec, mid, ctx.fld, ctx.op.inf) : null;
      if (alt2 && (alt2[0] !== rg[0] || alt2[1] !== rg[1])) h += p(`相手がメガシンカしなかった場合は ${alt2[0]}〜${alt2[1]} です。`);
      h += mini(this.planNote(ctx));
    }
    return h;
  };
  // 相手の持ち物が〇〇だったら
  P.whatIfItem = function (ctx, it) {
    const K = this.K, D = this.D, name = esc(this.inm(it));
    if (ctx.op.isMega) return p(`相手はもうメガシンカしているので、持ち物はメガストーンです(${name}ではありません)。`);
    // メガストーン以外を持っているなら、メガシンカはしないので元の姿で計算する
    const lite = Object.assign({}, ctx.op.liteBase, {item: it, itemGone: false});
    let h = ctx.op.plan ? p(`${name}を持っているなら、メガシンカはしないので、元の${esc(this.sn(ctx.op.species))}の姿で計算します。`) : '';
    const obs = ctx.op.obs || [];
    if (obs.length && !D.species[ctx.op.species].mega) {
      // その持ち物に決めて、記録と合う型があるかを確かめる
      let okk = true;
      try { okk = K.infer({species: ctx.op.species, item: it, ability: ctx.op.ability || null}, obs.map(o => Object.assign({}, o))).combos.length > 0; } catch (e) { okk = true; }
      h += p(okk ? `これまでの記録(${obs.length}件)とは矛盾しないので、${name}の可能性は残っています。` : `これまでの記録(${obs.length}件)と合わないので、${name}ではなさそうです。`);
    }
    const u = D.usage ? D.usage[(D.species[ctx.op.species] || {}).base] : null;
    if (u && u.nItem) { const f = u.items.find(([k]) => k === it); h += p(`${esc(this.sn(ctx.op.species))}の持ち物の使用率で、${name}は${f ? pc(f[1] / u.nItem) : '0%'}です。`); }
    if (it === 'choicescarf') {
      const sm = ctx.op.infSummary && ctx.op.infSummary.ok ? ctx.op.infSummary.stats.spe : null, f = ctx.fld || {};
      const mk = (pt, nat) => K.speed({species: lite.species, nature: nat, sp: {spe: pt}, item: it, ability: ctx.op.ability, boosts: lite.boosts, status: lite.status}, f, f.opConds || {});
      const hi = mk(sm ? sm.max : 32, 'timid'), lo = mk(sm ? sm.min : 0, 'serious'), me = ctx.speed ? ctx.speed.me : K.speed(ctx.me.spec, f, f.meConds || {});
      const first = f.trickroom ? (me < lo ? 'me' : me > hi ? 'op' : null) : (me > hi ? 'me' : me < lo ? 'op' : null);
      h += p(`スカーフなら相手の素早さは <b>${lo}〜${hi}</b> です。あなたは${me}なので、${first === 'me' ? '<b>それでも先に動けます</b>' : first === 'op' ? '<b>相手が先に動きます</b>' : '型しだいです'}${f.trickroom ? '(トリックルーム中)' : ''}。`);
      return h;
    }
    const mvs = (ctx.op.moves || []).length ? ctx.op.moves : (ctx.detail && ctx.detail.opMoves) || [];
    const rows = mvs.filter(m => D.moves[m] && D.moves[m].cat !== 'Status').map(m => { const a = K.rangeFromOpp(lite, ctx.me.spec, m, ctx.fld, null); return a ? `${esc(this.mn(m))}: ${a[0]}〜${a[1]}(${Math.floor(a[0] / ctx.me.mx * 100)}〜${Math.ceil(a[1] / ctx.me.mx * 100)}%)${a[0] >= ctx.me.cur ? ' → 確定で倒される' : a[1] >= ctx.me.cur ? ' → 倒されるかも' : ''}` : ''; }).filter(Boolean);
    if (rows.length) h += p(`${name}だった場合に、あなたの${esc(ctx.me.name)}が受けるダメージ(型は無振り〜特化の範囲):`) + list(rows);
    const myMv = ctx.cands.filter(c => c.kind === 'move' && D.moves[c.id].cat !== 'Status').map(c => { const a = K.rangeVsOpp(ctx.me.spec, lite, c.id, ctx.fld, null); return a ? `${esc(c.name)}: ${Math.floor(a.lo)}〜${Math.ceil(a.hi)}%` : ''; }).filter(Boolean);
    if (['assaultvest', 'airballoon', 'focussash'].includes(it) && myMv.length) h += p(`${name}だった場合の、あなたの技のダメージ:`) + list(myMv);
    return h || p(`${name}の場合を計算できませんでした。`);
  };
  // メガシンカの前後
  P.megaBattle = function (ctx, ent, isOpp) {
    const K = this.K, D = this.D, me = ctx.me, op = ctx.op;
    let h = '';
    const myBest = spec => { let b = null; for (const c of ctx.cands) { if (c.kind !== 'move' || D.moves[c.id].cat === 'Status') continue; const a = K.rangeVsOpp(spec, op.lite, c.id, ctx.fld, op.inf); if (a && (!b || a.hi > b.r.hi)) b = {c, r: a}; } return b; };
    const oppBest = (lite, spec) => { let b = null; const mvs = (op.moves || []).length ? op.moves : (ctx.detail && ctx.detail.opMoves) || []; for (const m of mvs) { if (!D.moves[m] || D.moves[m].cat === 'Status') continue; const a = K.rangeFromOpp(lite, spec, m, ctx.fld, op.inf); if (a && (!b || a[1] > b.r[1])) b = {m, r: a}; } return b; };
    // 自分
    const myPart = () => {
      if (me.plan) {
        let t = p(`あなたの${esc(this.sn(me.base))}は、このターンに<b>${esc(this.sn(me.plan))}</b>にメガシンカする前提で計算しています(画面の「メガシンカしない」で切り替えられます)。`) + list(this.megaDiff(me.base, me.plan, me.ability));
        const a = myBest(me.specBase), b = myBest(me.spec);
        if (a && b) t += p(`いちばん削れる技: メガシンカなし ${esc(a.c.name)} ${Math.floor(a.r.lo)}〜${Math.ceil(a.r.hi)}% → メガシンカ後 ${esc(b.c.name)} <b>${Math.floor(b.r.lo)}〜${Math.ceil(b.r.hi)}%</b>`);
        const x = oppBest(op.lite, me.specBase), y = oppBest(op.lite, me.spec);
        if (x && y) t += p(`相手からいちばん受ける技: メガシンカなし ${esc(this.mn(x.m))} ${Math.floor(x.r[0] / me.mx * 100)}〜${Math.ceil(x.r[1] / me.mx * 100)}% → メガシンカ後 ${esc(this.mn(y.m))} <b>${Math.floor(y.r[0] / me.mx * 100)}〜${Math.ceil(y.r[1] / me.mx * 100)}%</b>`);
        return t;
      }
      if (me.isMega) return p(`あなたの${esc(me.name)}は、もうメガシンカしています。`) + list(this.megaDiff(D.species[me.species].base, me.species, null));
      if (me.teamMega && me.megaUsed) return p('あなたは、この対戦でもうメガシンカを使いました(1回の対戦で1匹だけです)。');
      if (me.teamMega && me.noMega) return p(`「メガシンカしない」にしているので、${esc(this.sn(me.teamMega))}になる前提では計算していません。`);
      return p(`あなたの${esc(me.name)}はメガシンカしません。`) + (me.benchMega ? p(`控えの${esc(this.sn(me.benchMega))}がメガシンカできます。出てきた直後(交代したターン)は元の姿でダメージを受け、次のターンからメガシンカ後の姿で動く計算です。`) : '');
    };
    const opPart = () => {
      if (op.plan) {
        let t = p(`相手の${esc(this.sn(op.species))}は、使ってきた技などから見て約${pc(op.planP || 0)}の見込みでメガシンカする型なので、このターンに<b>${esc(this.sn(op.plan))}</b>にメガシンカすると見込んで計算しています。`) + list(this.megaDiff(op.species, op.plan, op.ability));
        const a = myBest(me.spec), aBase = (() => { let b = null; for (const c of ctx.cands) { if (c.kind !== 'move' || D.moves[c.id].cat === 'Status') continue; const r = K.rangeVsOpp(me.spec, op.liteBase, c.id, ctx.fld, op.inf); if (r && (!b || r.hi > b.r.hi)) b = {c, r}; } return b; })();
        if (a && aBase) t += p(`あなたのいちばん削れる技: 相手がメガシンカしなければ ${esc(aBase.c.name)} ${Math.floor(aBase.r.lo)}〜${Math.ceil(aBase.r.hi)}%、メガシンカ後なら ${esc(a.c.name)} <b>${Math.floor(a.r.lo)}〜${Math.ceil(a.r.hi)}%</b>`);
        const x = oppBest(op.liteBase, me.spec), y = oppBest(op.lite, me.spec);
        if (x && y) t += p(`相手からいちばん受ける技: メガシンカしなければ ${esc(this.mn(x.m))} ${Math.floor(x.r[0] / me.mx * 100)}〜${Math.ceil(x.r[1] / me.mx * 100)}%、メガシンカ後なら ${esc(this.mn(y.m))} <b>${Math.floor(y.r[0] / me.mx * 100)}〜${Math.ceil(y.r[1] / me.mx * 100)}%</b>`);
        return t + mini('相手が本当にメガシンカしたかどうかは、ターンの結果の入力で直せます。');
      }
      if (op.isMega) return p(`相手の${esc(op.name)}は、もうメガシンカしています(特性は${esc(this.an(D.species[op.species].ab[0]))})。`);
      if (op.megaUsed) return p('相手は、この対戦でもうメガシンカを使いました。ほかのポケモンはメガシンカしません。');
      const ms = this.megasOf(op.species);
      if (ms.length) return p(`相手の${esc(op.name)}はメガシンカできる種族ですが、使ってきた技などから見て、メガシンカする型の見込みは約${pc(op.planP || 0)}なので、メガシンカしない前提で計算しています。メガシンカすると:`) + list(this.megaDiff(op.species, ms[0], op.ability));
      return p(`相手の${esc(op.name)}はメガシンカしません。`) + (op.benchMega ? p(`相手の控えでは、${esc(op.benchMega.map(x => this.sn(x)).join('・'))}がメガシンカしそうです。`) : '');
    };
    h = isOpp ? opPart() + myPart() : myPart() + opPart();
    return h + mini('メガシンカは1回の対戦で1匹だけ、技を選んだターンのはじめに起きます。そのターンからタイプ・特性・素早さが変わります。');
  };
  // 場のポケモンのタイプ相性
  P.typeBattle = function (ctx, ent, isOpp) {
    const D = this.D, K = this.K, op = ctx.op, me = ctx.me;
    const opS = D.species[op.lite.species], opAb = op.lite.abilityNow || (opS.mega ? opS.ab[0] : op.ability || (opS.ab.length === 1 ? opS.ab[0] : null));
    // 対戦中に変わったタイプ(へんげんじざい・みずびたしなど)があればそちら
    const opT = (op.lite.types || opS.types).filter(t => t !== '???');
    if (ent.types.length) {
      const t = ent.types[0], e = this.eff(t, opT, opAb);
      return p(`${esc(this.tn(t))}の技は、相手の${esc(this.sn(op.lite.species))}(${esc(this.tl(opT))})に<b>${e === 0 ? '効きません' : e >= 4 ? '4倍で効きます' : e >= 2 ? '効果抜群です' : e < 1 ? 'いまひとつです' : '普通に効きます'}</b>。`) + (opS.ab.some(a => AB_IMMUNE[a] === t) && !opAb ? mini(`特性が${esc(this.an(opS.ab.find(a => AB_IMMUNE[a] === t)))}なら効きません。`) : '');
    }
    if (ent.moves.length) {
      const m = ent.moves[0], a = K.rangeVsOpp(me.spec, op.lite, m, ctx.fld, op.inf), e = this.eff(D.moves[m].type, opT, opAb);
      return p(`${esc(this.mn(m))}(${esc(this.tn(D.moves[m].type))})は相手に${e === 0 ? '<b>効きません</b>' : e >= 2 ? '<b>効果抜群</b>です' : e < 1 ? 'いまひとつです' : '普通に効きます'}。`) + (a && a.hi > 0 ? p(`ダメージは${Math.floor(a.lo)}〜${Math.ceil(a.hi)}%です。`) : '');
    }
    const target = isOpp || !/自分|じぶん|こっち|私|僕|俺/.test(ctx._q || '') ? 'op' : 'me';
    if (target === 'op') {
      const sup = ctx.cands.filter(c => c.kind === 'move' && D.moves[c.id].cat !== 'Status' && this.eff(D.moves[c.id].type, opT, opAb) >= 2).map(c => esc(c.name));
      return p(`相手の${esc(this.sn(op.lite.species))}(${esc(this.tl(opT))}${op.plan ? '・メガシンカ後の見込み' : ''})のタイプ相性:`) + this.chartHtml(opT, opAb) +
        (sup.length ? p(`あなたの技で抜群なのは: <b>${sup.join('、')}</b>`) : p('あなたの今の技には、抜群のものはありません。'));
    }
    const s = D.species[me.spec.species];
    const myT = (me.spec.types || s.types).filter(t => t !== '???');
    return p(`あなたの${esc(me.name)}(${esc(this.tl(myT))})のタイプ相性:`) + this.chartHtml(myT, me.spec.ability);
  };
  // 1対1の打ち合い
  P.matchup = function (ctx) {
    const me = ctx.me, op = ctx.op, d = ctx.detail || {}, s = ctx.speed;
    const mv = ctx.cands.filter(c => c.kind === 'move' && c.range);
    const myBest = mv.slice().sort((a, b) => (b.range[0] + b.range[1]) - (a.range[0] + a.range[1]))[0];
    const opIdx = (d.vsMe || []).map((v, i) => [v, i]).sort((a, b) => b[0] - a[0])[0];
    if (!myBest || !opIdx) return p('攻撃技が分からないので、打ち合いを見込めませんでした。') + this.summaryTop(ctx);
    const myAvg = (myBest.range[0] + myBest.range[1]) / 2, opAvg = opIdx[0];
    const opHp = op.hp * 100, myHp = me.cur / me.mx * 100;
    const myTurns = Math.ceil(opHp / Math.max(myAvg, 1)), opTurns = Math.ceil(myHp / Math.max(opAvg, 1));
    const first = !s ? null : s.trickroom ? (s.me < s.lo ? 'me' : s.me > s.hi ? 'op' : null) : (s.me > s.hi ? 'me' : s.me < s.lo ? 'op' : null);
    const pri = this.D.moves[myBest.id].pri > 0;
    const win = myTurns < opTurns || (myTurns === opTurns && (first === 'me' || pri));
    const lose = opTurns < myTurns || (myTurns === opTurns && first === 'op' && !pri);
    let h = p(win ? '<b>このまま打ち合えば有利</b>です。' : lose ? '<b>このまま打ち合うと不利</b>です。' : '<b>五分五分</b>です(素早さや乱数しだい)。');
    h += list([`あなた: ${esc(myBest.name)}で平均約${r0(myAvg)}% → 相手の残り${r0(opHp)}%を<b>${myTurns}回</b>で倒す見込み`,
      `相手: ${esc(this.mn(d.opMoves[opIdx[1]]))}で平均約${r0(opAvg)}% → あなたの残り${r0(myHp)}%を<b>${opTurns}回</b>で倒す見込み`,
      `行動順: ${first === 'me' ? 'あなたが先' : first === 'op' ? '相手が先' : '型しだい'}${pri ? '(あなたの技は先制技)' : ''}`]);
    h += p(`そのうえで、モデルのおすすめは「${esc(ctx.cands[0].name)}」です。`);
    return h + mini('交代・状態異常・能力変化・急所は入れていない、単純な打ち合いの見込みです。' + this.planNote(ctx));
  };
  // ほかの相手(控え・まだ見ていないポケモン)に対して
  P.vsLite = function (ctx, sid, hp) {
    const lite = {species: sid, hp: hp == null ? 1 : hp, boosts: {}, status: '', item: null, itemGone: false, ability: null};
    const f = this.CF.form({species: sid, canMega: !ctx.op.megaUsed});
    if (f.species !== sid) { lite.species = f.species; lite.item = f.item; }
    return lite;
  };
  P.vsSpecies = function (ctx, sid, hp) {
    const D = this.D, K = this.K, lite = this.vsLite(ctx, sid, hp);
    const rows = ctx.cands.filter(c => c.kind === 'move' && D.moves[c.id].cat !== 'Status').map(c => { const a = K.rangeVsOpp(ctx.me.spec, lite, c.id, ctx.fld, null); return a ? {c, a} : null; }).filter(Boolean).sort((x, y) => y.a.hi - x.a.hi);
    let h = p(`相手の${esc(this.sn(sid))}${lite.species !== sid ? `(${esc(this.sn(lite.species))}にメガシンカする見込み)` : ''}が出てきた場合、あなたの${esc(ctx.me.name)}の技は:`);
    h += list(rows.map(x => `${esc(x.c.name)}: ${Math.floor(x.a.lo)}〜${Math.ceil(x.a.hi)}%${x.a.lo >= lite.hp * 100 ? '(確定で倒せる)' : x.a.hi >= lite.hp * 100 ? '(倒せるかも)' : ''}`));
    const u = D.usage ? D.usage[D.species[sid].base] : null;
    const mvs = this.CF.likelyMoves({species: sid, moves: []}).slice(0, 4);
    const th = mvs.map(m => { const a = K.rangeFromOpp(lite, ctx.me.spec, m, ctx.fld, null); return a ? `${esc(this.mn(m))}: ${Math.floor(a[0] / ctx.me.mx * 100)}〜${Math.ceil(a[1] / ctx.me.mx * 100)}%` : ''; }).filter(Boolean);
    if (th.length) h += p(`逆に、${esc(this.sn(sid))}${u && u.n ? 'がよく使う技' : 'の技'}であなたが受けるダメージ(無振り〜特化):`) + list(th);
    return h;
  };
  P.oppBench = function (ctx) {
    const others = (ctx.opOthers || []).filter(m => !m.fainted);
    if (!others.length) return p('相手の控えは、もう残っていないか、まだ分かりません。');
    let h = p('相手が交代してくるかもしれないポケモンと、あなたの今のポケモンでの一番大きいダメージ:');
    const D = this.D, K = this.K;
    h += list(others.map(m => {
      const lite = this.vsLite(ctx, m.species, m.hp);
      let b = null;
      for (const c of ctx.cands) { if (c.kind !== 'move' || D.moves[c.id].cat === 'Status') continue; const a = K.rangeVsOpp(ctx.me.spec, lite, c.id, ctx.fld, null); if (a && (!b || a.hi > b.a.hi)) b = {c, a}; }
      return `${esc(this.sn(m.species))}${m.seen ? `(残り${r0(m.hp * 100)}%)` : '(まだ見ていない)'}: ${b ? `${esc(b.c.name)} ${Math.floor(b.a.lo)}〜${Math.ceil(b.a.hi)}%` : '計算できません'}`;
    }));
    return h + mini('まだ見ていないポケモンは、相手の6匹のうち選出されているか分からないものも含みます。名前を入れて「〇〇が来たら?」と聞くと、くわしく出します。');
  };

  // ---------- 選出 ----------
  P.pvGroup = function (f, v, vocab, names) {
    const m = /^pv_op_(\d+)$/.exec(f);
    if (m) { const sp = vocab[+m[1]]; const nm = names(sp); return {k: f, label: v ? `相手に${nm}がいること` : `相手に${nm}がいないこと`}; }
    for (const [re, k, label] of PV_GROUPS) if (re.test(f)) return {k, label};
    return {k: 'other', label: 'その他の材料'};
  };
  // 自分の6匹 × 相手の6匹の打ち合い(メガシンカ後の姿で)
  P.pvMatrix = function (pctx) {
    const key = JSON.stringify([pctx.my.map(m => [m.species, m.item, m.moves]), pctx.op]);
    if (this._pvm && this._pvm.key === key) return this._pvm.m;
    const CF = this.CF, F = {weather: null, terrain: null, trickroom: false, meConds: {}, opConds: {}};
    const fm = m => CF.form(Object.assign({hp: 1, canMega: true}, m));
    const my = pctx.my.map(m => { const f = fm(m); return {f, s: CF.spec(f), mv: CF.likelyMoves(m)}; });
    const op = pctx.op.map(sid => { const f = fm({species: sid}); return {f, s: CF.spec(f), mv: CF.likelyMoves({species: sid})}; });
    const best = (A, B, moves, att) => { let b = {d: 0, m: null}; for (const mid of moves) { const h = CF.hit(A, B, mid, F, att); if (h && h.max > b.d) b = {d: h.max, lo: h.min, m: mid}; } return b; };
    const M = my.map(a => op.map(o => ({off: best(a.s, o.s, a.mv, true), def: best(o.s, a.s, o.mv, false), first: CF.order(a.s, o.s, F, {}, {}, 0, 0)})));
    const m = {my, op, M};
    this._pvm = {key, m};
    return m;
  };
  P.pick = function (q, n, ent, pctx) {
    const chips = ['選出の理由は?', '相手は何を出してきそう?', '一番怖い相手は?', 'メガシンカは?', '先発の理由は?', '外したポケモンは?'];
    const ret = html => ({html, chips});
    const isOpp = /相手|あいて|アイテ|向こう|むこう|敵/.test(q);
    const reasons = m => {
      const r = this.E.contrib('bring', m.row, this.D.pvCols), g = {};
      for (const [f, v] of Object.entries(r.c)) { const {k, label} = this.pvGroup(f, m.row[f], this.D.opVocab, pctx.nameOf); g[k] = g[k] || {label, v: 0}; g[k].v += v; }
      return Object.values(g).filter(x => Math.abs(x.v) >= 0.05).sort((a, b) => Math.abs(b.v) - Math.abs(a.v));
    };
    const mat = () => this.pvMatrix(pctx);
    const line = m => {
      const rs = reasons(m), plus = rs.filter(x => x.v > 0).slice(0, 3), minus = rs.filter(x => x.v < 0).slice(0, 2), f = m.row;
      let h = p(`<b>${esc(m.name)}</b>(選ばれやすさ ${pc(m.bring)}・先発らしさ ${pc(m.lead)})${m.chosen ? (m.isLead ? ' → <b>先発</b>' : ' → 選出') : ' → 外した'}`);
      const facts = [];
      if (m.mega) facts.push(`${esc(this.sn(m.mega))}にメガシンカした姿で相性を計算(${esc(this.tl(this.D.species[m.mega].types))}・${esc(this.an(this.D.species[m.mega].ab[0]))})`);
      if (Number.isFinite(f.pc_first_ko)) facts.push(`相手の6匹のうち、先に動いて一撃で倒せる相手 ${f.pc_first_ko}匹、打ち合いで有利な相手 ${f.pc_wins}匹、自分の6匹の中でいちばん有利に戦える相手 ${f.pc_answer}匹`);
      if (Number.isFinite(f.pc_ohkoed)) facts.push(`一撃で倒されうる相手 ${f.pc_ohkoed}匹`);
      h += list(facts);
      if (plus.length) h += p('プラスに働いた点:') + list(plus.map(reasonItem));
      if (minus.length) h += p('マイナスに働いた点:') + list(minus.map(reasonItem));
      return h;
    };
    // 相手の選出の見込み(相手の立場でモデルを動かす)
    if (isOpp && /選出|出して|だして|ダシテ|出す|先発|連れ|持って|選ぶ|えらぶ|来そう|きそう/.test(q) && !/強|有利|勝て|誰|だれ|対策/.test(q)) {
      const r = pctx.oppPick && pctx.oppPick();
      if (!r) return ret(p('相手の選出を見込めませんでした。'));
      let h = p(`相手の立場でモデルを動かすと、選出は<b>${r.top.map(i => esc(this.sn(pctx.op[i]))).join('・')}</b>、先発は<b>${esc(this.sn(pctx.op[r.leadIdx]))}</b>が多そうです。`);
      if (r.megaNote && r.megaNote.kind === 'swap') h += mini(`相手も、メガシンカしそうな${esc(this.sn(pctx.op[r.megaNote.in]))}を入れてくると見込んでいます(上位勢は9割近くの対戦でメガシンカのポケモンを選出しています)。`);
      h += list(r.order.map(i => `${esc(this.sn(pctx.op[i]))}: 選ばれやすさ ${pc(r.bring[i])}・先発らしさ ${pc(r.lead[i])}`));
      return ret(h + mini('相手からはあなたの技や持ち物は見えないので、種族と上位勢の傾向だけで見込んでいます。'));
    }
    if (/怖|こわ|コワ|要注意|危な|やば|ヤバ|脅威|きつい|キツイ|重い|おもい/.test(q + n)) {
      const {my, op, M} = mat();
      const rows = op.map((o, j) => {
        const ko = M.filter(r => r[j].def.d >= 100).length, fast = M.filter(r => r[j].first === 0).length;
        const ans = my.map((_, i) => i).filter(i => M[i][j].off.d >= 100 && M[i][j].first === 1).length;
        return {j, ko, fast, ans, score: ko * 2 + fast - ans * 2};
      }).sort((a, b) => b.score - a.score);
      const t = rows[0];
      let h = p(`いちばん注意したいのは<b>${esc(this.sn(pctx.op[t.j]))}</b>です。`);
      h += list(rows.slice(0, 4).map(r => `${esc(this.sn(pctx.op[r.j]))}${op[r.j].f.species !== pctx.op[r.j] ? `(${esc(this.sn(op[r.j].f.species))}の見込み)` : ''}: あなたの6匹のうち一撃で倒されうる ${r.ko}匹、先に動かれる ${r.fast}匹、先に動いて一撃で倒せる ${r.ans}匹`));
      return ret(h + mini('相手はよくある振り方とよく使われる技(使用率から)、メガシンカしそうな相手はメガシンカ後の姿で計算しています。'));
    }
    if (MEGA_RE.test(n)) {
      const L = pctx.my.filter(m => m.mega).map(m => `あなたの${esc(this.sn(m.species))} → <b>${esc(this.sn(m.mega))}</b>(${esc(this.tl(this.D.species[m.mega].types))}・${esc(this.an(this.D.species[m.mega].ab[0]))})`);
      const O = pctx.op.map(sid => ({sid, lm: this.CF.likelyMega(sid)})).filter(x => x.lm && x.lm.p > 0).map(x => `相手の${esc(this.sn(x.sid))} → ${esc(this.sn(x.lm.to))}(使用率で約${pc(x.lm.p)}がメガシンカする型${x.lm.p >= 0.5 ? '・メガシンカ後の姿で計算' : ''})`);
      let h = (L.length ? p('あなたのメガシンカ:') + list(L) : p('あなたのパーティには、メガストーンを持ったポケモンがいません。')) + (O.length ? p('相手のメガシンカの見込み:') + list(O) : p('相手には、メガシンカしそうなポケモンはいません。'));
      h += this.megaPickNote(pctx);
      if (pctx.my.filter(m => m.mega).length > 1) h += mini('メガシンカできるのは1回の対戦で1匹だけです。選出に2匹入れても、メガシンカするのは先にした1匹だけです。');
      return ret(h + mini('選出の相性計算は、メガシンカ後のタイプ・特性・種族値で行っています。'));
    }
    // 名前: 自分の6匹 → その理由 / 相手の6匹 → 誰が強いか
    const mySid = ent.species.map(x => this.D.species[x].mega ? this.D.species[x].base : x);
    const named = pctx.mons.find(m => mySid.includes(m.species)) || pctx.mons.find(m => m.key && n.includes(m.key));
    let opNamed = mySid.find(s => pctx.op.includes(s));
    if (!opNamed && isOpp && /先発|初手/.test(q) && /強|有利|勝て|誰|だれ|対策|どう/.test(q) && pctx.oppPick) { const r = pctx.oppPick(); if (r) opNamed = pctx.op[r.leadIdx]; }
    if (opNamed && (isOpp || !named || /強|つよ|勝て|有利|対策|受け|誰|だれ/.test(q))) {
      const {my, op, M} = mat(), j = pctx.op.indexOf(opNamed);
      const rows = my.map((a, i) => ({i, off: M[i][j].off, def: M[i][j].def, first: M[i][j].first})).sort((x, y) => (y.off.d - y.def.d) - (x.off.d - x.def.d));
      let h = p(`相手の${esc(this.sn(opNamed))}${op[j].f.species !== opNamed ? `(${esc(this.sn(op[j].f.species))}にメガシンカする見込み)` : ''}に強いのは<b>${esc(this.sn(pctx.my[rows[0].i].species))}</b>です。`);
      h += list(rows.map(r => `${esc(this.sn(pctx.my[r.i].species))}: 与える最大${r0(r.off.d)}%${r.off.m ? `(${esc(this.mn(r.off.m))})` : ''}・受ける最大${r0(r.def.d)}%${r.def.m ? `(${esc(this.mn(r.def.m))})` : ''}・${r.first === 1 ? '先に動ける' : r.first === 0 ? '相手が先' : '同じ速さ'}`));
      return ret(h);
    }
    if (named) return ret(line(named));
    if (/先発|初手/.test(q) && isOpp) { const r = pctx.oppPick && pctx.oppPick(); if (r) return ret(p(`相手の先発は<b>${esc(this.sn(pctx.op[r.leadIdx]))}</b>が多そうです(先発らしさ ${pc(r.lead[r.leadIdx])})。「相手の先発に強いのは?」で、こちらの6匹との相性を出せます。`)); }
    if (/先発|はじめ|最初|初手/.test(q)) { const l = pctx.mons.find(m => m.isLead); return ret(l ? line(l) + mini('先発は、選んだ3匹のうち「先発らしさ」がいちばん高いポケモンです。') : p('先発が決まっていません。')); }
    if (/外|はず|選ばな|控え|入れな/.test(q)) return ret(pctx.mons.filter(m => !m.chosen).slice(0, 3).map(line).join('') || p('外したポケモンはいません。'));
    if (/選出|理由|なぜ|なんで|どうして|おすすめ|どれ|誰|だれ/.test(q) || !ent.all.length) return ret(p(`おすすめの選出は<b>${pctx.mons.filter(m => m.chosen).map(m => esc(m.name)).join('・')}</b>です。`) + this.megaPickNote(pctx) + pctx.mons.filter(m => m.chosen).map(line).join(''));
    return null;
  };

  P.megaPickNote = function (pctx) {
    const mn = pctx.megaNote; if (!mn) return '';
    if (mn.kind === 'swap') return p(`モデルの上位3匹にはメガシンカできるポケモンがいなかったので、<b>${esc(mn.names.in)}</b>(メガシンカ枠)を、3番目だった${esc(mn.names.out)}と入れ替えています。メガシンカは1回の対戦で1匹だけの大きな強化なので、かなり不利な相手でなければ選出に入れます。`);
    return p(`${esc(mn.names.mon)}(メガシンカ)は、この相手には選ばれやすさがかなり低い(3番目の候補の4割未満)ので、メガシンカなしの選出にしています。`);
  };
  // 用語の説明(画面のバッジを押したとき)。見つからなければ null
  P.term = function (q) { q = String(q || ''); for (const [re, term, text] of GLOSSARY) if (re.test(q)) return {term, text}; return null; };
  // 前の版との互換(古い呼び方)
  P.answerBattle = function (q, ctx) { return this.answer(q, {view: 'battle', battle: ctx}); };
  P.answerPick = function (q, pctx) { return this.answer(q, {view: 'pick', pick: pctx}); };
  Explainer.kata = kata;
  if (typeof module !== 'undefined' && module.exports) module.exports = Explainer; else root.Explainer = Explainer;
})(typeof self !== 'undefined' ? self : this);
