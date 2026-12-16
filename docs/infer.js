// ダメージ計算と、相手の型(性格・能力ポイント・持ち物・特性)の推定。
// ダメージ計算は @smogon/calc (MIT License) のチャンピオンズ用の計算を使う。
// 計算機のデータにないポケモン・技(新しく解禁されたもの)は、Showdownから書き出したデータで補う。
(function (root) {
  'use strict';
  const SP_MAX = 32, SP_TOTAL = 66;
  const RANGE = Array.from({length: SP_MAX + 1}, (_, i) => i);
  const TYPE_ITEM = {Normal: 'silkscarf', Fire: 'charcoal', Water: 'mysticwater', Electric: 'magnet', Grass: 'miracleseed', Ice: 'nevermeltice',
    Fighting: 'blackbelt', Poison: 'poisonbarb', Ground: 'softsand', Flying: 'sharpbeak', Psychic: 'twistedspoon', Bug: 'silverpowder', Rock: 'hardstone',
    Ghost: 'spelltag', Dragon: 'dragonfang', Dark: 'blackglasses', Steel: 'metalcoat', Fairy: 'fairyfeather'};
  const SPEED_AB = {swiftswim: 'raindance', chlorophyll: 'sunnyday', sandrush: 'sandstorm', slushrush: 'snowscape', surgesurfer: 'electricterrain'};
  const WEATHER = {sunnyday: 'Sun', raindance: 'Rain', sandstorm: 'Sand', snowscape: 'Snow', snow: 'Snow'};
  const TERRAIN = {electricterrain: 'Electric', grassyterrain: 'Grassy', mistyterrain: 'Misty', psychicterrain: 'Psychic'};
  const BOOST_T = [1, 1.5, 2, 2.5, 3, 3.5, 4];

  function Calc(C, D) {
    this.C = C; this.D = D; this.gen = C.Generations.get(0); this.cache = new Map();
    // 計算機は、タイプを変えた姿(へんげんじざい・みずびたし・はねやすめ・ミミクリなど)を、元の種族のタイプに「重ねて」作る
    // (2つのタイプのうち1つ目だけ置きかわり、[あく, あく] のようになる)。作り直す(clone)ときも同じなので、タイプをそのまま写すようにする
    const PP = C.Pokemon.prototype;
    if (!PP.__typesFix) {
      const oc = PP.clone;
      PP.clone = function () { const c = oc.call(this); if (this.__types) { c.__types = this.__types.slice(); c.types = this.__types.slice(); c.species = Object.assign({}, c.species, {types: this.__types.slice()}); } return c; };
      PP.__typesFix = true;
    }
    this.abEn = {};
    for (const s of Object.values(D.species)) s.ab.forEach((a, i) => { this.abEn[a] = s.abEn[i]; });
    // 性格は「上がる能力/下がる能力」の組で21通りにまとめる
    this.natClasses = [];
    const seen = new Set();
    for (const [id, n] of Object.entries(D.natures)) {
      const key = n.plus && n.plus !== n.minus ? n.plus + '/' + n.minus : 'n';
      if (seen.has(key)) continue; seen.add(key);
      this.natClasses.push({key, id: key === 'n' ? 'serious' : id, plus: key === 'n' ? null : n.plus, minus: key === 'n' ? null : n.minus});
    }
  }
  const P = Calc.prototype;
  P.eff = function (nat, stat) { const n = this.D.natures[nat] || {}; return n.plus === stat && n.minus !== stat ? '+' : (n.minus === stat && n.plus !== stat ? '-' : '0'); };
  P.offStat = function (mid) { const m = this.D.moves[mid]; if (!m || m.cat === 'Status') return null; if (mid === 'bodypress') return 'def'; if (mid === 'foulplay') return null; return m.cat === 'Physical' ? 'atk' : 'spa'; };
  P.defStat = function (mid) { const m = this.D.moves[mid]; if (!m || m.cat === 'Status') return null; if (['psyshock', 'psystrike', 'secretsword'].includes(mid)) return 'def'; return m.cat === 'Physical' ? 'def' : 'spd'; };
  P.stoneOf = function (species) { for (const [id, it] of Object.entries(this.D.items)) if (it.mega && it.mega.includes(species)) return id; return null; };

  // ---- 計算機のオブジェクトを作る ----
  // spec に付けられる印(アプリ・自己対戦から):
  //   proteanUsed: へんげんじざい・リベロを、場に出てからもう使った(このあとは今のタイプのとおり)
  //   flashFire: もらいびが発動している(ほのお技が1.5倍)
  //   itemUnknown: 持ち物が分からない(はたきおとす・ポルターガイスト・アクロバットは「何か持っている」で計算する)
  //   unburden: かるわざが発動している(素早さ2倍)
  P.abilityId = function (spec) {
    const s = this.D.species[spec.species];
    if (spec.ability === '_none') return null;
    return spec.ability || (s ? s.ab[0] : null);
  };
  P.poke = function (spec) {
    const D = this.D, s = D.species[spec.species];
    let ab = this.abilityId(spec);
    // ダウンロードで上がった能力は、場に出たときにアプリ・自己対戦が能力変化として入れている(計算機にも上げさせると2回分になる)
    if (ab === 'download') ab = null;
    // ふとうのけん・ふくつのたて・スペシャルオーダーも、計算機が毎回「場に出たときの+1」を足してしまう(アプリは能力変化として入れているので2回分になる)
    if (ab === 'intrepidsword' || ab === 'dauntlessshield' || ab === 'specialorder') ab = null;
    // へんげんじざい・リベロは場に出てから1回だけ。もう使ったあとは、ほかのタイプの技にタイプ一致がつかない
    if ((ab === 'protean' || ab === 'libero') && spec.proteanUsed) ab = null;
    // アナライズ: 計算機は素の素早さで「後に動く」を決める。アプリが行動順を知っていれば、そちらに合わせる
    //   movesFirst: true(先に動く → 1.3倍にしない)/ false(後に動く → 素早さに関係なく1.3倍)
    if (ab === 'analytic' && spec.movesFirst === true) ab = null;
    const opt = {level: 50, nature: (D.natures[spec.nature] || {}).en || 'Serious',
      evs: Object.assign({hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, spec.sp || {}),
      ability: ab ? (this.abEn[ab] || s.abEn[0]) : 'No Ability', boosts: Object.assign({}, spec.boosts || {}), status: spec.status || ''};
    if (spec.item && spec.item !== '_none' && D.items[spec.item]) opt.item = D.items[spec.item].en;
    if (spec.curHP != null) opt.curHP = spec.curHP;
    // せいべつ: 分からないときは「なし」(とうそうしん で1.25倍・0.75倍にしない)
    opt.gender = spec.gender || 'N';
    if (!this.gen.species.get(spec.species)) opt.overrides = {name: s.en, types: s.types, baseStats: s.bs, weightkg: s.w || 50, abilities: {0: s.abEn[0]}};
    // 対戦中にタイプが変わったとき(へんげんじざい・みずびたしなど)
    // (calc はタイプを2つまで見る。もりののろい・ハロウィンで3つ目が付いても、3つ目は数えない)
    const typesNow = spec.types && spec.types.length ? spec.types.slice(0, 2) : null;
    // 倒れた味方の数(そうだいしょう・おはかまいり)
    if (spec.alliesFainted) opt.alliesFainted = spec.alliesFainted;
    // 特性が働いている印: アナライズ(後に動く)・はりこみ(交代で出てきた相手を攻撃する)
    // スロースタート: 場に出てから5ターンは こうげき・すばやさが半分(slowStart: まだ続いている)
    if (spec.abilityOn || (ab === 'analytic' && spec.movesFirst === false) || (ab === 'slowstart' && spec.slowStart)) opt.abilityOn = true;
    // へんしんした姿(メタモン): 種族・能力値はうつした相手、HPは自分(元の種族のHPの種族値)のまま
    if (spec.hpBase) opt.overrides = Object.assign(opt.overrides || {}, {baseStats: Object.assign({}, (opt.overrides || {}).baseStats || {}, {hp: spec.hpBase})});
    const p = new this.C.Pokemon(this.gen, s.en, opt);
    if (typesNow) { p.__types = typesNow.slice(); p.types = typesNow.slice(); p.species = Object.assign({}, p.species, {types: typesNow.slice()}); }
    return p;
  };
  // hits: 連続技の回数、ability: 計算機に渡す特性名(スキルリンク)
  P.move = function (mid, crit, bp, hits, ability, metroN) {
    const m = this.D.moves[mid], opt = {isCrit: !!crit};
    // メトロノーム(持ち物): 同じ技を続けて出す何回目か(1回目は1)。計算機に渡すのは「それまでに続けて出した回数」(2回目で1.2倍)
    if (metroN > 1) opt.timesUsedWithMetronome = metroN - 1;
    if (!this.gen.moves.get(mid)) {
      const flags = {}; (m.flags || []).forEach(f => { flags[f] = 1; });
      opt.overrides = {name: m.en, basePower: m.bp, type: m.type, category: m.cat, flags, priority: m.pri, target: m.target === 'self' ? 'self' : 'normal'};
    }
    // 状況で威力が変わる技(しっぺがえし・ふんどのこぶしなど)は、アプリが決めた威力にする
    if (bp) opt.overrides = Object.assign(opt.overrides || {}, {basePower: bp});
    if (hits) opt.hits = hits;
    if (ability) opt.ability = ability;
    return new this.C.Move(this.gen, m.en, opt);
  };
  // 場の状態。ステルスロック・まきびしは渡さない(計算機は「これから出てきて設置技を受ける」とみなして、
  // 満タンで場にいるポケモンのマルチスケイルまで消してしまう。出てくるときのダメージは、呼ぶ側がHPから引いて渡す)
  P.field = function (f, attackerIsMe) {
    const side = c => ({isReflect: !!c.reflect, isLightScreen: !!c.lightscreen, isAuroraVeil: !!c.auroraveil, isTailwind: !!c.tailwind});
    const me = side(f.meConds || {}), op = side(f.opConds || {});
    return new this.C.Field({gameType: 'Singles', weather: WEATHER[f.weather], terrain: TERRAIN[f.terrain], isGravity: !!f.gravity,
      attackerSide: attackerIsMe ? me : op, defenderSide: attackerIsMe ? op : me});
  };
  // 相手が持ち物を持っているかで変わる技(持ち物が分からないときは「何か持っている」で計算する。持っていないと分かれば item: null)
  const NEEDS_FOE_ITEM = new Set(['knockoff', 'poltergeist']);
  const PLACEHOLDER_ITEM = 'leftovers'; // ダメージに関わらない持ち物
  const noItem = sp => !sp.item || sp.item === '_none';
  // 計算の前に、技と特性で決まる姿・持ち物にする
  P.adjust = function (att, def, mid) {
    const D = this.D, m = D.moves[mid] || {};
    // バトルスイッチ(ギルガルド): 攻撃技を出すときはブレードフォルムになってから攻撃する
    // バトルスイッチ: へんしんしたもの(メタモン・hpBase あり)は姿が変わらない(Showdownと同じ)
    if (att.species === 'aegislash' && !att.hpBase && this.abilityId(att) === 'stancechange' && m.cat && m.cat !== 'Status' && D.species.aegislashblade)
      att = Object.assign({}, att, {species: 'aegislashblade'});
    if (NEEDS_FOE_ITEM.has(mid) && def.itemUnknown && noItem(def)) def = Object.assign({}, def, {item: PLACEHOLDER_ITEM});
    if (mid === 'acrobatics' && att.itemUnknown && noItem(att)) att = Object.assign({}, att, {item: PLACEHOLDER_ITEM});
    return [att, def];
  };
  // 連続技の回数の分布 {max, probs: {回数: 割合}}。連続技でなければ null
  P.multiHit = function (mid, att) {
    const g = this.gen.moves.get(mid), m = this.D.moves[mid] || {};
    const mh = g ? g.multihit : (m.multihit > 1 ? m.multihit : null);
    if (!mh) return null;
    const ab = att ? this.abilityId(att) : null, skill = ab === 'skilllink';
    if (Array.isArray(mh)) {
      const [lo, hi] = mh;
      // スキルリンクは必ず最大回数。2〜5回の技は、2回35%・3回35%・4回15%・5回15%
      if (skill) return {max: hi, probs: {[hi]: 1}, skill};
      if (lo === 2 && hi === 5) return {max: 5, probs: {2: 0.35, 3: 0.35, 4: 0.15, 5: 0.15}};
      const p = {}; for (let k = lo; k <= hi; k++) p[k] = 1 / (hi - lo + 1);
      return {max: hi, probs: p};
    }
    if (mh <= 1) return null;
    // トリプルアクセル・ネズミざんなど: 1回ごとに命中判定(1回目は技の命中で見るので、ここでは2回目から。スキルリンク・ノーガードは全部当たる)
    if (g && g.multiaccuracy && !skill && ab !== 'noguard') {
      const acc = Math.min(1, (m.acc || 100) / 100), p = {};
      for (let k = 1; k < mh; k++) p[k] = Math.pow(acc, k - 1) * (1 - acc);
      p[mh] = Math.pow(acc, mh - 1);
      return {max: mh, probs: p, skill};
    }
    return {max: mh, probs: {[mh]: 1}, skill};
  };
  // 1回ごとの乱数(per[k] = k+1回目の16通り)と回数の分布から、合計ダメージの分布 [[ダメージ, 割合], ...]
  P.multiDist = function (per, probs) {
    let cur = new Map([[0, 1]]); const dist = new Map();
    for (let k = 1; k <= per.length; k++) {
      const rolls = per[k - 1], w = 1 / rolls.length, nx = new Map();
      for (const [v, p] of cur) for (const x of rolls) nx.set(v + x, (nx.get(v + x) || 0) + p * w);
      cur = nx;
      const pk = probs[k] || 0;
      if (pk) for (const [v, p] of cur) dist.set(v, (dist.get(v) || 0) + p * pk);
    }
    return [...dist.entries()].sort((a, b) => a[0] - b[0]);
  };
  // 16通りの乱数のダメージ。連続技は合計の分布(dist: [[ダメージ, 割合]...])と最小・最大
  P.rolls = function (att, def, mid, crit, field, attackerIsMe, bp) {
    const key = JSON.stringify([att, def, mid, crit, field, attackerIsMe, bp || 0]);
    if (this.cache.has(key)) return this.cache.get(key);
    let out = null;
    try {
      [att, def] = this.adjust(att, def, mid);
      const fixed = this.fixedRolls(att, def, mid, field, attackerIsMe);
      if (fixed !== undefined) { this.cache.set(key, fixed); return fixed; }
      const A = this.poke(att), Df = this.poke(def);
      // しっぺがえし・でんげきくちばし・エラがみは、calc が素の素早さで行動順を決めて威力を2倍にする。
      // アプリが行動順から威力を決めたときは、calc の2倍を打ち消す
      if (bp && ORDER_BP[mid]) { const first = A.stats.spe > Df.stats.spe; if (ORDER_BP[mid] === 'last' ? !first : first) bp = bp / 2; }
      const mh = this.multiHit(mid, att);
      const Fd = this.field(field, attackerIsMe);
      // メテオビーム・エレクトロビーム: 計算機は溜めで上がる とくこう+1 を足して計算する。もう溜めた(上がった)あとの攻撃なら、その分を先に引いておく
      if ((mid === 'meteorbeam' || mid === 'electroshot') && att.chargedMove === mid) {
        const ab0 = this.abilityId(att), step = ab0 === 'simple' ? 2 : ab0 === 'contrary' ? -1 : 1, bo = Object.assign({}, att.boosts || {});
        bo.spa = Math.max(-6, Math.min(6, (bo.spa || 0) - step)); A.boosts.spa = bo.spa;
      }
      // じゅうでん(じゅうでん・でんきにかえる): 次のでんき技の威力が2倍(威力が決まっている技)
      const mv0 = this.D.moves[mid] || {};
      if (att.charged && mv0.type === 'Electric' && (bp || mv0.bp) > 0 && !VAR_BP.has(mid)) bp = (bp || mv0.bp) * 2;
      // もらいび(発動している側の、ほのお技が1.5倍)。計算機では攻撃側の場の印
      if (att.flashFire && this.abilityId(att) === 'flashfire') Fd.attackerSide.isFireBoost = true;
      const r = this.C.calculate(this.gen, A, Df, this.move(mid, crit, bp, mh ? mh.max : 0, mh && mh.skill ? 'Skill Link' : null, att.item === 'metronome' ? (att.metroLast === mid ? (att.metronomeN || 1) + 1 : 1) : 0), Fd);
      const d = r.damage;
      // ばけのかわ(ミミッキュ): 1回目の攻撃は防いで、最大HPの1/8を失うだけ(かたやぶりは防げない)
      const disguise = def.species === 'mimikyu' && this.abilityId(def) === 'disguise' && !BREAKERS.has(this.abilityId(att)) && !def.disguiseBroken &&
        (this.D.moves[mid] || {}).cat !== 'Status';
      const chip = disguise ? Math.floor(this.maxHPOf(def) / 8) : 0;
      if (typeof d === 'number') out = disguise && d > 0 ? {list: [chip], min: chip, max: chip, exact: true, disguise: true} : {list: [d], min: d, max: d, exact: true};
      else if (Array.isArray(d) && typeof d[0] === 'number') {
        out = disguise && Math.max(...d) > 0 ? {list: [chip], min: chip, max: chip, exact: true, disguise: true} : {list: d.slice(), min: Math.min(...d), max: Math.max(...d), exact: true};
      } else if (Array.isArray(d) && Array.isArray(d[0])) {
        // 連続技・おやこあい: 1回ごとの乱数から合計の分布を作る
        const per = d.map(x => x.slice());
        // スパイシースプレー(メガスコヴィラン): 1回目の攻撃で、使う側がやけどになる → 2回目からの物理技は、やけどのまま計算する
        if (per.length > 1 && this.abilityId(def) === 'spicyspray' && this.canBurn(att, field)) {
          const Ab = this.poke(Object.assign({}, att, {status: 'brn'}));
          const rb = this.C.calculate(this.gen, Ab, Df, this.move(mid, crit, bp, mh ? mh.max : 0, mh && mh.skill ? 'Skill Link' : null, att.item === 'metronome' ? (att.metroLast === mid ? (att.metronomeN || 1) + 1 : 1) : 0), Fd);
          if (Array.isArray(rb.damage) && Array.isArray(rb.damage[0])) for (let k = 1; k < per.length; k++) per[k] = rb.damage[k].slice();
        }
        if (disguise && Math.max(...per[0]) > 0) per[0] = [chip];
        const dist = this.multiDist(per, mh ? mh.probs : {[per.length]: 1});
        out = {list: null, min: dist[0][0], max: dist[dist.length - 1][0], exact: false, dist, disguise: disguise || undefined, per, hitProbs: mh ? mh.probs : {[per.length]: 1}};
      } else { const rg = r.range(); out = {list: null, min: rg[0], max: rg[1], exact: false}; }
      // ブレイブチャージのあと(受ける側): ダメージが2倍(Showdownは最後の補正にまとめて掛けるので、1ずれることがある)
      if (out && def.glaiveRush && !out.disguise) {
        const x2 = v => v * 2;
        out = Object.assign({}, out, {min: x2(out.min), max: x2(out.max), list: out.list ? out.list.map(x2) : out.list,
          per: out.per ? out.per.map(l => l.map(x2)) : out.per, dist: out.dist ? out.dist.map(([v, p]) => [x2(v), p]) : out.dist, glaiveRush: true});
      }
    } catch (e) { out = null; }
    if (this.cache.size > 20000) this.cache.clear();
    this.cache.set(key, out);
    return out;
  };
  // やけどになれるか(もう状態異常・ほのおタイプ・みずのベール・すいほう・ねつこうかん・ぜったいねむり・きよめのしお・ミストフィールドの地面にいる)
  P.canBurn = function (spec, field) {
    if (spec.status) return false;
    const ab = this.abilityId(spec), ty = spec.types || (this.D.species[spec.species] || {}).types || [];
    if (ty.includes('Fire') || ['waterveil', 'waterbubble', 'thermalexchange', 'comatose', 'purifyingsalt'].includes(ab)) return false;
    if (ab === 'leafguard' && (field || {}).weather === 'sunnyday') return false;
    if ((field || {}).terrain === 'mistyterrain' && !ty.includes('Flying') && ab !== 'levitate' && spec.item !== 'airballoon') return false;
    return true;
  };
  const ORDER_BP = {payback: 'last', boltbeak: 'first', fishiousrend: 'first'};
  // 特性を無視して攻撃する特性(がんじょう・ばけのかわを破る)
  const BREAKERS = new Set(['moldbreaker', 'teravolt', 'turboblaze']);
  // 威力が状況で変わる技(じゅうでんの2倍は、威力が決まっている技だけにかける)
  const VAR_BP = new Set(['electroball', 'risingvoltage', 'gyroball', 'grassknot', 'lowkick', 'heavyslam', 'heatcrash', 'storedpower', 'powertrip', 'hex', 'acrobatics', 'facade', 'weatherball', 'terrainpulse', 'payback', 'boltbeak', 'fishiousrend', 'ragefist', 'lastrespects']);
  // 相手の今のHPの半分を減らす技
  const HALF_HP = new Set(['superfang', 'ruination', 'naturesmadness']);
  // 一撃必殺(当たれば倒す)と、相手の今のHPの半分の技。計算機は0にするので、ここで決める。
  // タイプ相性・特性で効かないかは、威力を仮に入れた計算で確かめる。がんじょうは一撃必殺を防ぐ。ぜったいれいどは こおりタイプに効かない
  P.fixedRolls = function (att, def, mid, field, attackerIsMe) {
    const m = this.D.moves[mid] || {}, ohko = !!(m.fx || {}).ohko, half = HALF_HP.has(mid), endv = mid === 'endeavor', gamb = mid === 'finalgambit';
    if (!ohko && !half && !endv && !gamb) return undefined;
    const probe = this.C.calculate(this.gen, this.poke(att), this.poke(def), this.move(mid, false, 100), this.field(field, attackerIsMe));
    const d = probe.damage, any = Array.isArray(d) ? d.some(x => (Array.isArray(x) ? x.some(y => y > 0) : x > 0)) : d > 0;
    if (!any) return {list: [0], min: 0, max: 0, exact: true};
    const mx = this.maxHPOf(def), cur = def.curHP != null ? Math.min(mx, def.curHP) : mx;
    if (ohko) {
      const dab = this.abilityId(def), brk = ['moldbreaker', 'teravolt', 'turboblaze'].includes(this.abilityId(att));
      const ty = def.types || (this.D.species[def.species] || {}).types || [];
      if ((dab === 'sturdy' && !brk) || (mid === 'sheercold' && ty.includes('Ice'))) return {list: [0], min: 0, max: 0, exact: true};
      return {list: [mx], min: mx, max: mx, exact: true, ohko: true};
    }
    // いのちがけ: 自分の今のHPと同じダメージ(自分は倒れる)。ゴーストタイプには効かない(上の仮の計算で0になる)
    if (gamb) { const am = this.maxHPOf(att), ac = att.curHP != null ? Math.min(am, att.curHP) : am; return {list: [ac], min: ac, max: ac, exact: true, gambit: true}; }
    // がむしゃら: 相手のHPを自分のHPと同じにする(自分のHPが多ければ失敗)
    if (endv) { const am = this.maxHPOf(att), ac = att.curHP != null ? Math.min(am, att.curHP) : am, v = Math.max(0, cur - ac); return {list: [v], min: v, max: v, exact: true}; }
    const v = Math.max(1, Math.floor(cur / 2));
    return {list: [v], min: v, max: v, exact: true, halfCur: true};
  };
  P.maxHP = function (species, hpSP) { const b = this.D.species[species].bs.hp; return b === 1 ? 1 : b + hpSP + 75; };
  // 計算に渡す形からの最大HP(へんしんした姿は、元の種族のHP)
  P.maxHPOf = function (spec) { const hp = (spec.sp || {}).hp || 0; return spec.hpBase ? (spec.hpBase === 1 ? 1 : spec.hpBase + hp + 75) : this.maxHP(spec.species, hp); };
  // 素早さの実数値。Showdownと同じ順: 実数値 → 能力変化 → 補正(スカーフ・特性・おいかぜを掛け合わせて丸める) → まひ(1/2、はやあしは下がらない)
  const chain = (a, b) => ((a * b + 2048) >> 12);
  P.speed = function (spec, f, side) {
    const s = this.D.species[spec.species], n = this.D.natures[spec.nature] || {};
    const mult = n.plus === 'spe' && n.minus !== 'spe' ? 1.1 : (n.minus === 'spe' && n.plus !== 'spe' ? 0.9 : 1);
    let v = Math.floor(mult * (s.bs.spe + ((spec.sp || {}).spe || 0) + 20));
    const b = (spec.boosts || {}).spe || 0;
    v = b >= 0 ? Math.floor(v * BOOST_T[b]) : Math.floor(v / BOOST_T[-b]);
    const ab = spec.ability || null;
    let mod = 4096;
    if (spec.item === 'choicescarf') mod = chain(mod, 6144);
    if (spec.item === 'ironball') mod = chain(mod, 2048);
    if (ab && SPEED_AB[ab] && (SPEED_AB[ab] === f.weather || SPEED_AB[ab] === f.terrain || (ab === 'slushrush' && f.weather === 'snow'))) mod = chain(mod, 8192);
    if (ab === 'quickfeet' && spec.status) mod = chain(mod, 6144);
    if (ab === 'unburden' && spec.unburden) mod = chain(mod, 8192);
    if (ab === 'slowstart' && spec.slowStart) mod = chain(mod, 2048);
    if ((side || {}).tailwind) mod = chain(mod, 8192);
    if (mod !== 4096) v = Math.trunc((Math.trunc(v * mod) + 2047) / 4096);
    if (spec.status === 'par' && ab !== 'quickfeet') v = Math.floor(v * 50 / 100);
    return Math.min(10000, v);
  };

  // ---- 1件の記録が、ある仮説と合うか ----
  // obs.kind: 'def'(自分の攻撃→相手) / 'off'(相手の攻撃→自分) / 'spe'(行動順)
  P.obsStat = function (o) { return o.kind === 'def' ? this.defStat(o.move) : o.kind === 'off' ? this.offStat(o.move) : o.kind === 'hp' ? null : 'spe'; };
  // 相手の吸収技・反動技の量(HPの実数。こちらが受けたダメージから決まる)と、相手のHPの%の変化から、最大HPを確かめる
  // amt: 量の範囲(回復は+、反動は−)、amtAlt: おおきなねっこを持っていたときの量、full: 満タンまで回復した、ko: 反動で倒れた
  P.hpObsOk = function (opp, o, hp) {
    const mx = this.maxHP(this.obsSpecies(opp, o), hp), t = o.tol || 1;
    const fits = a => {
      if (!a) return false;
      const lo = a[0] / mx * 100, hi = a[1] / mx * 100;
      if (o.full) return hi >= o.pct - t;
      if (o.ko) return lo <= o.pct + t;
      return hi >= o.pct - t && lo <= o.pct + t;
    };
    return fits(o.amt) || fits(o.amtAlt);
  };
  // 記録したときの相手の姿(メガシンカの前か後か)。メガシンカした姿の特性は決まっている
  P.obsSpecies = function (opp, o) { return o.opSpecies && this.D.species[o.opSpecies] ? o.opSpecies : opp.species; };
  P.oppSpec = function (opp, o, nat, item, ab, sp) {
    const sid = this.obsSpecies(opp, o), s = this.D.species[sid];
    return {species: sid, nature: nat, sp, item: s.mega ? (s.stone || this.stoneOf(sid)) : item, ability: o.opAbility || (s.mega ? s.ab[0] : ab), boosts: o.opBoosts, status: o.opStatus, types: o.opTypes || undefined, alliesFainted: o.opFainted || 0,
      itemUnknown: !s.mega && !o.opItem && (!item || item === '_none') && !o.opItemGone || undefined, proteanUsed: o.opProteanUsed || undefined, flashFire: o.opFlashFire || undefined, disguiseBroken: o.opBusted || undefined, unburden: o.opUnburden || undefined};
  };
  // 連続技が当たった回数が分かっている記録(o.hits)は、その回数の合計だけを考える
  const withHits = (K, r, o, plain) => {
    // 連続技で急所に当たった: どの回が急所だったかは分からないので、「1回も急所でない」から「全部急所」までの幅にする
    if (r && r.per && o.crit && plain) {
      const a = withHits(K, plain(), Object.assign({}, o, {crit: false})), b = withHits(K, r, Object.assign({}, o, {crit: false}));
      return a && b ? {list: null, min: Math.min(a.min, b.min), max: Math.max(a.max, b.max), exact: false, per: null} : r;
    }
    if (!r || !o.hits || !r.per || r.per.length < o.hits) return r;
    const d = K.multiDist(r.per, {[o.hits]: 1}); return Object.assign({}, r, {dist: d, min: d[0][0], max: d[d.length - 1][0]});
  };
  P.checkOff = function (opp, o, nat, item, ab, asp) {
    const a = this.offStat(o.move), sp = {}; if (a) sp[a] = asp;
    const att = this.oppSpec(opp, o, nat, item, ab, sp);
    // 相手のそのときのHP: げきりゅう・もうか・しんりょく・むしのしらせ(1/3以下で1.5倍)、ふんか・じたばた など。
    // 1/3のあたりは、%の丸めでどちらか分からないので、どちらでもよいことにする
    if (o.opHP > 0 && o.opHP < 1) {
      const mx = this.maxHP(att.species, 0), at = h => Object.assign({}, att, {curHP: Math.max(1, h)});
      if (o.opHP > 0.315 && o.opHP < 0.35) return this.checkOff1(at(Math.floor(mx / 3)), o) || this.checkOff1(at(Math.floor(mx / 3) + 1), o);
      return this.checkOff1(at(Math.round(o.opHP * mx)), o);
    }
    return this.checkOff1(att, o);
  };
  P.checkOff1 = function (att, o) {
    const r = withHits(this, this.rolls(att, o.me, o.move, o.crit, o.field, false, o.bp), o, () => this.rolls(att, o.me, o.move, false, o.field, false, o.bp));
    if (!r) return true;
    const dmg = o.before - o.after;
    if (o.after <= 0 || o.endured) return r.max >= o.before - (o.tolHP || 0);
    // tolHP: 自分のHPの入れまちがい・食べ残しなどのずれを、何HPまで許すか
    const t = o.tolHP || 0;
    return r.exact ? r.list.some(x => Math.abs(x - dmg) <= t) : (dmg >= r.min - t && dmg <= r.max + t);
  };
  P.checkSpe = function (opp, o, nat, item, ab, ssp) {
    const op = this.speed(this.oppSpec(opp, o, nat, item, ab, {spe: ssp}), o.field, o.field.opConds);
    const me = this.speed(o.me, o.field, o.field.meConds);
    if (op === me) return true;
    const opFirst = o.field.trickroom ? op < me : op > me;
    return o.first === 'op' ? opFirst : !opFirst;
  };

  // ---- 推定 ----
  // 自分の技が相手の こうげき で決まる技(イカサマ): 相手の こうげき の振り方は分からないので、いちばん低い場合と高い場合の幅にする
  P.natWith = function (plus, minus) { for (const [id, n] of Object.entries(this.D.natures)) if (n.plus === plus && n.minus === minus && plus !== minus) return id; return 'serious'; };
  P.foulRolls = function (me, def, st, e, o, sp) {
    const lo = Object.assign({}, def, {nature: e === '+' ? this.natWith(st, 'atk') : e === '-' ? def.nature : this.natWith('spe', 'atk'), sp: Object.assign({}, sp, {atk: 0})});
    const hi = Object.assign({}, def, {nature: e === '-' ? this.natWith('atk', st) : e === '+' ? def.nature : this.natWith('atk', 'spe'), sp: Object.assign({}, sp, {atk: SP_MAX})});
    const a = this.rolls(me, lo, o.move, o.crit, o.field, true, o.bp), b = this.rolls(me, hi, o.move, o.crit, o.field, true, o.bp);
    return a && b ? {list: null, min: a.min, max: b.max, exact: false} : null;
  };
  // 表示用: イカサマのときの、相手の こうげき の幅 [{e: 性格の向き, v: 能力ポイント}(低いとき), (高いとき)]。
  // 記録で こうげき が絞れていればその範囲、型の見込み(opp.atkGuess)があればその振り方、どちらもなければ 0〜32
  P.foulAtk = function (opp, res) {
    if (res && res.combos.length && res.combos.every(c => c.sp.atk)) {
      const r = {'-': 0, '0': 1, '+': 2}, pts = []; for (const c of res.combos) { const e = c.nat.plus === 'atk' ? '+' : c.nat.minus === 'atk' ? '-' : '0'; pts.push({e, v: c.sp.atk[0]}, {e, v: c.sp.atk[c.sp.atk.length - 1]}); }
      const b = (this.D.species[opp.species] || {bs: {atk: 100}}).bs.atk, val = p => (b + p.v + 20) * [0.9, 1, 1.1][r[p.e]]; pts.sort((x, y) => val(x) - val(y)); return [pts[0], pts[pts.length - 1]];
    }
    const g = opp.atkGuess; if (g) { const x = {e: this.eff(g.nature, 'atk'), v: (g.sp || {}).atk || 0}; return [x, x]; }
    return [{e: '0', v: 0}, {e: '+', v: SP_MAX}];
  };
  // 防御側の能力 st の向き(natの)はそのままで、こうげき の向きが e になる性格(両立しなければ こうげき は補正なし)
  P.natAtk = function (nat, st, e) {
    const d = this.eff(nat, st); if (e === '0') return d === '0' ? 'serious' : this.natWith(d === '+' ? st : 'spe', d === '+' ? 'spe' : st);
    if (e === '+') return d === '+' ? this.natWith(st, 'spe') : this.natWith('atk', d === '-' ? st : 'spe');
    return d === '-' ? this.natWith('spe', st) : this.natWith(d === '+' ? st : 'spe', 'atk');
  };
  P.candidateItems = function (opp, obs) {
    const D = this.D;
    if (opp.item) return [opp.item];
    const megaObs = obs.map(o => this.obsSpecies(opp, o)).find(x => D.species[x].mega);
    if (D.species[opp.species].mega || megaObs) return [this.stoneOf(D.species[opp.species].mega ? opp.species : megaObs) || '_none'];
    const set = new Set(['_none']);
    for (const [it] of this.usageItems(opp.species, 0)) if (D.items[it] && !D.items[it].mega && obs.some(o => !o.opItem && this.itemEffect(it, o) !== '_none')) set.add(it);
    for (const o of obs) {
      const m = D.moves[o.move];
      if (o.kind === 'off' && m) {
        if (m.cat === 'Physical') { set.add('choiceband'); set.add('muscleband'); }
        if (m.cat === 'Special') { set.add('choicespecs'); set.add('wiseglasses'); }
        set.add('lifeorb'); set.add('expertbelt'); set.add(TYPE_ITEM[m.type]);
      }
      if (o.kind === 'def' && m && m.cat === 'Special') set.add('assaultvest');
      // はたきおとす: 自分がメガシンカできるメガストーンは落とせないので、威力が1.5倍にならない
      if (o.kind === 'def' && o.move === 'knockoff') for (const st of this.ownStones(opp.species)) set.add(st);
      if (o.kind === 'spe') set.add('choicescarf');
    }
    return [...set].filter(x => (x === '_none' || D.items[x]) && !this.ruledOut(opp, x));
  };
  // その種族がメガシンカできるメガストーン
  P.ownStones = function (species) {
    const D = this.D, b = (D.species[species] || {}).base, out = [];
    for (const [id, s] of Object.entries(D.species)) if (s.mega && s.base === b) { const st = s.stone || this.stoneOf(id); if (st) out.push(st); }
    return out;
  };
  // 対戦の様子から、持っていないと分かった持ち物(違う技を続けて出した → こだわりではない、変化技を出した → チョッキではない)
  P.ruledOut = function (opp, it) {
    if (opp.notChoice && /^choice/.test(it)) return true;
    if (opp.notAV && it === 'assaultvest') return true;
    if (opp.notItems && opp.notItems.includes(it)) return true;
    return false;
  };
  // 持ち物のうち、その記録の計算に関係するものだけを区別する(関係ないものは「なし」と同じ)
  P.itemKey = function (item, o) {
    if (o.opItem) return o.opItem; // その記録のときに持ち物が分かっていた(発動した・使い切っていた)
    return this.itemEffect(item, o);
  };
  P.itemEffect = function (item, o) {
    const m = this.D.moves[o.move] || {};
    if (o.kind === 'spe') return item === 'choicescarf' || item === 'ironball' ? item : '_none';
    if (o.kind === 'hp') return '_none'; // 最大HPの記録は持ち物に関係しない(おおきなねっこは量の候補に入れてある)
    if (o.kind === 'def') {
      if (item === 'assaultvest' && m.cat === 'Special') return item;
      if (item === 'airballoon' && m.type === 'Ground') return item;
      if (o.move === 'knockoff' && (this.D.items[item] || {}).mega) return item;
      if (/berry$/.test(item) && item !== 'sitrusberry' && item !== 'lumberry') return item;
      return '_none';
    }
    const offItems = ['choiceband', 'choicespecs', 'lifeorb', 'expertbelt', 'muscleband', 'wiseglasses', 'normalgem', TYPE_ITEM[m.type]];
    return offItems.includes(item) ? item : '_none';
  };
  // 上位勢がその種族に持たせていた持ち物(見えた試合のうちの割合)
  P.usageItems = function (species, minShare) {
    const s = this.D.species[species], u = (this.D.usage || {})[s ? s.base : species];
    if (!u || !u.nItem) return [];
    return u.items.map(([k, v]) => [k, v / u.nItem]).filter(([, r]) => r >= minShare);
  };
  // 記録がないときのダメージ表示で考える持ち物: 分かっていればそれ、なければ「補正なし」と、よく使われる攻撃・防御の持ち物
  P.likelyItems = function (opp, kind, mid) {
    if (opp.item) return [opp.item];
    const s = this.D.species[opp.species];
    if (s.mega) return [this.stoneOf(opp.species) || '_none'];
    const m = this.D.moves[mid] || {}, out = ['_none'];
    for (const [it] of this.usageItems(opp.species, 0.2)) {
      const o = {kind, move: mid};
      if (this.itemEffect(it, o) !== '_none' && !this.ruledOut(opp, it)) out.push(it);
    }
    return out;
  };
  P.canonNat = function (stat, e) {
    if (e === '0') return 'serious';
    for (const [id, n] of Object.entries(this.D.natures)) if ((e === '+' ? n.plus : n.minus) === stat && n.plus !== n.minus) return id;
    return 'serious';
  };
  P.infer = function (opp, obs) {
    const D = this.D, s = D.species[opp.species], bs = D.species[s.base] || s;
    // 特性の仮説は元の姿のもの(メガシンカした後の記録は、メガシンカ後の特性で計算する)
    const anyBase = obs.some(o => !D.species[this.obsSpecies(opp, o)].mega);
    const abil = !anyBase ? [s.mega ? s.ab[0] : bs.ab[0]] : opp.ability && bs.ab.includes(opp.ability) ? [opp.ability] : [...new Set(bs.ab)];
    const items = this.candidateItems(opp, obs);
    const byStat = {};
    obs.forEach((o, i) => { o._i = i; const st = this.obsStat(o); if (st === null) return; (byStat[st] = byStat[st] || []).push(o); });
    const stats = Object.keys(byStat);
    const defStats = stats.filter(k => byStat[k].some(o => o.kind === 'def'));
    const memo = new Map();
    const effOf = (nc, st) => nc.plus === st ? '+' : nc.minus === st ? '-' : '0';
    // 1件の記録の判定(性格は関係する能力への効果だけで区別する)
    const single = (o, st, nc, item, ab, v) => {
      const e = effOf(nc, st), ik = this.itemKey(item, o), k = [o._i, e, ik, ab, v].join('|');
      if (!memo.has(k)) memo.set(k, o.kind === 'off' ? this.checkOff(opp, o, this.canonNat(st, e), ik, ab, v) : this.checkSpe(opp, o, this.canonNat(st, e), ik, ab, v));
      return memo.get(k);
    };
    const defRolls = (o, st, nc, item, ab, v) => {
      const e = effOf(nc, st), ik = this.itemKey(item, o), k = ['d', o._i, e, ik, ab, v].join('|');
      if (!memo.has(k)) {
        const sp = {}; sp[st] = v;
        const def = this.oppSpec(opp, o, this.canonNat(st, e), ik, ab, sp);
        // 今のHP(満タンで効く特性(マルチスケイルなど)を外し、しおみず・ハードプレスなど相手のHPで威力が変わる技も合わせる。割合だけ効くので振り方は0で)
        if (o.before < 100) def.curHP = Math.max(1, Math.round(o.before / 100 * this.maxHP(this.obsSpecies(opp, o), 0)));
        memo.set(k, o.move === 'foulplay' ? this.foulRolls(o.me, def, st, e, o, sp) : withHits(this, this.rolls(o.me, def, o.move, o.crit, o.field, true, o.bp), o, () => this.rolls(o.me, def, o.move, false, o.field, true, o.bp)));
      }
      return memo.get(k);
    };
    const defOk = (o, r, hp) => {
      if (!r) return true;
      // tol: 入れたHPの幅(%が見えるなら1、バーの目分量なら3)
      const tol = o.tol || 1, mx = this.maxHP(this.obsSpecies(opp, o), hp), lo = o.before - o.after - tol, hi = o.before - o.after + tol;
      // dHP: 自分の吸収技・反動技の量から分かった、与えたダメージ(HPの実数)の範囲
      const dl = o.dHP ? o.dHP[0] : 0, dh = o.dHP ? o.dHP[1] : Infinity;
      if (o.after <= 0 || o.endured) {
        if (!o.dHP) return r.max / mx * 100 >= o.before - tol;
        // 倒した(耐えた)ときに与えたダメージは、残っていたHP(耐えたら1少ない)。残っていたHPが、%の表示と合うか
        const e = o.endured ? 1 : 0, remLo = Math.max(dl + e, Math.ceil((o.before - tol) / 100 * mx)), remHi = Math.min(dh + e, Math.floor((o.before + tol) / 100 * mx));
        return remLo <= remHi && r.max >= remLo - e;
      }
      const okX = x => { const p = x / mx * 100; return p >= lo && p <= hi && x >= dl && x <= dh; };
      if (!r.exact) {
        if (r.dist) return r.dist.some(([x]) => okX(x));
        return r.max / mx * 100 >= lo && r.min / mx * 100 <= hi && r.max >= dl && r.min <= dh;
      }
      return r.list.some(okX);
    };
    // 最大HPの記録(相手の吸収技・反動技から)に合うHPの振り方
    const hpObs = obs.filter(o => o.kind === 'hp'), hpFit = hp => hpObs.every(o => this.hpObsOk(opp, o, hp));
    // 関係する能力への効果が同じ性格はまとめる
    const sigSeen = new Map();
    for (const nc of this.natClasses) {
      const sig = stats.filter(x => x !== 'hp').map(x => effOf(nc, x)).join();
      if (!sigSeen.has(sig)) sigSeen.set(sig, nc);
    }
    const combos = [];
    for (const nc of sigSeen.values()) for (const item of items) for (const ab of abil) {
      const allowed = {};
      let ok = true;
      for (const st of stats) {
        const sl = byStat[st].filter(o => o.kind !== 'def');
        allowed[st] = RANGE.filter(v => sl.every(o => single(o, st, nc, item, ab, v)));
        if (!allowed[st].length) { ok = false; break; }
      }
      if (!ok) continue;
      const others = stats.filter(k => !defStats.includes(k)).reduce((t, k) => t + allowed[k][0], 0);
      let hpOk = null; const pairs = {};
      if (defStats.length) {
        hpOk = [];
        const dU = {};
        const rl = {};
        for (const d of defStats) rl[d] = allowed[d].map(v => ({v, rs: byStat[d].filter(o => o.kind === 'def').map(o => [o, defRolls(o, d, nc, item, ab, v)])}));
        for (const hp of RANGE) {
          if (!hpFit(hp)) continue;
          let fine = true, tot = hp + others; const ad = {};
          for (const d of defStats) {
            ad[d] = rl[d].filter(x => x.rs.every(([o, r]) => defOk(o, r, hp))).map(x => x.v);
            if (!ad[d].length) { fine = false; break; }
            tot += ad[d][0];
          }
          if (!fine || tot > SP_TOTAL) continue;
          hpOk.push(hp);
          pairs[hp] = {};
          for (const d of defStats) { dU[d] = dU[d] || new Set(); ad[d].forEach(v => dU[d].add(v)); pairs[hp][d] = [ad[d][0], ad[d][ad[d].length - 1]]; }
        }
        if (!hpOk.length) continue;
        for (const d of defStats) allowed[d] = [...dU[d]].sort((a, b) => a - b);
      } else if (hpObs.length) {
        hpOk = RANGE.filter(hp => hpFit(hp) && hp + others <= SP_TOTAL);
        if (!hpOk.length) continue;
      } else if (others > SP_TOTAL) continue;
      combos.push({nat: nc, item, ab, hp: hpOk, sp: allowed, pairs});
    }
    return {combos, items, abil, stats, n: obs.length};
  };
  // 推定結果を、能力ごとの範囲・性格の向き・持ち物・特性にまとめる
  P.summarize = function (res) {
    const out = {ok: res.combos.length > 0, stats: {}, items: [], abil: [], n: res.n};
    const items = new Set(), abil = new Set();
    for (const c of res.combos) {
      items.add(c.item); abil.add(c.ab);
      const add = (st, vals) => {
        const e = c.nat.plus === st ? '+' : c.nat.minus === st ? '-' : '0';
        const o = out.stats[st] = out.stats[st] || {min: 99, max: -1, eff: new Set(), pts: new Set()};
        o.min = Math.min(o.min, vals[0]); o.max = Math.max(o.max, vals[vals.length - 1]);
        if (st !== 'hp') o.eff.add(e);
        for (const v of vals) o.pts.add(e + ':' + v);
      };
      if (c.hp) add('hp', c.hp);
      for (const [st, v] of Object.entries(c.sp)) add(st, v);
    }
    out.items = [...items]; out.abil = [...abil];
    return out;
  };

  // 推定の組の性格は「記録のある能力への向き」だけで分けた代表なので、記録のない能力への向きは決まっていない。
  // 組 c と同じ向き(記録のある能力について)になる性格を全部返す
  P.natsLike = function (res, c) {
    const st = ((res && res.stats) || Object.keys(c.sp || {})).filter(x => x !== 'hp'), eff = (n, s) => n.plus === s ? '+' : n.minus === s ? '-' : '0';
    return this.natClasses.filter(n => st.every(s => eff(n, s) === eff(c.nat, s)));
  };
  // その能力が下がる性格で使われることが多いか(上位勢の型の1割以上。特攻型のポケモンの こうげき など)
  P.minusUsed = function (species, stat) {
    const D = this.D, b = (D.species[species] || {}).base || species, k = b + '|' + stat, M = this._minus = this._minus || {};
    if (k in M) return M[k];
    let n = 0, m = 0; for (const t of (D.sets || {})[b] || []) for (const [nat, , c] of t.spreads || []) { const x = D.natures[nat]; if (!x) continue; n += c; if (x.minus === stat && x.plus !== stat) m += c; }
    return M[k] = n >= 10 && m / n >= 0.1;
  };
  // ---- 表示用のダメージ範囲 ----
  // 相手の型の候補(推定済みならその範囲、なければ「無振り〜特化」)のうち、いちばん硬い場合と柔らかい場合
  P.oppCorners = function (opp, res, stat, kind, mid) {
    const D = this.D, s = D.species[opp.species];
    const corners = [];
    const push = (nat, item, ab, hpLo, hpHi, lo, hi) => corners.push({nat, item, ab, hpLo, hpHi, lo, hi});
    // へんしんした相手(メタモン): HP以外の能力はうつした相手と同じ(分かっている)。HPの振り方と持ち物だけ分からない
    if (opp.transformInto && opp.tfSet) {
      const v = stat ? (opp.tfSet.sp || {})[stat] || 0 : 0, items = this.likelyItems(opp, kind, mid);
      for (const item of items) push(opp.tfSet.nature || 'serious', item, opp.abilityNow, 0, SP_MAX, v, v);
      return corners;
    }
    if (res && res.combos.length) {
      const seen = new Set();
      for (const c of res.combos) {
        const e = c.nat.plus === stat ? '+' : c.nat.minus === stat ? '-' : '0';
        const v = c.sp[stat] || RANGE, hp = c.hp || RANGE;
        // この能力の記録がまだないとき: 性格の向きは、ほかの記録と合うものを全部考える(前は代表の性格だけで計算していて、相手の とくこう などを低く見ることがあった)。
        // 能力ポイントは、合計(66)から ほかの能力に必ず使っている分を引いた残りまで
        if (stat && !c.sp[stat]) {
          const es = new Set(this.natsLike(res, c).map(n => n.plus === stat ? '+' : n.minus === stat ? '-' : '0'));
          const use = (this.minusUsed(opp.species, stat) ? ['-', '0', '+'] : ['0', '+']).filter(x => es.has(x)); if (!use.length) use.push('-');
          const max = Math.max(0, Math.min(SP_MAX, SP_TOTAL - Object.values(c.sp).reduce((a, x) => a + x[0], 0) - (c.hp ? c.hp[0] : 0)));
          for (const x of use) { const k = [x, c.item, c.ab, hp[0], hp[hp.length - 1], 0, max].join(); if (seen.has(k)) continue; seen.add(k); push(this.canonNat(stat, x), c.item, c.ab, hp[0], hp[hp.length - 1], 0, max); }
          continue;
        }
        const pts = [];
        if (c.hp && stat && c.pairs[hp[0]] && c.pairs[hp[0]][stat]) {
          // HPと防御側の能力は一緒に決まるので、両端のHPでそれぞれ取りうる範囲を使う
          for (const h of [hp[0], hp[hp.length - 1]]) { const pr = c.pairs[h][stat]; pts.push([h, h, pr[0], pr[1]]); }
        } else pts.push([hp[0], hp[hp.length - 1], v[0], v[v.length - 1]]);
        for (const [hl, hh, lo, hi] of pts) {
          const k = [e, c.item, c.ab, hl, hh, lo, hi].join();
          if (seen.has(k)) continue; seen.add(k);
          push(c.nat.id, c.item, c.ab, hl, hh, lo, hi);
        }
      }
    } else {
      const items = this.likelyItems(opp, kind, mid);
      const abil = opp.ability ? [opp.ability] : [...new Set(s.ab)];
      const plusNat = stat ? (Object.entries(D.natures).find(([, n]) => n.plus === stat && n.minus !== stat) || ['serious'])[0] : 'serious';
      if (stat && this.minusUsed(opp.species, stat)) for (const item of items) for (const ab of abil) push(this.canonNat(stat, '-'), item, ab, 0, SP_MAX, 0, 0);
      for (const item of items) for (const ab of abil) { push('serious', item, ab, 0, SP_MAX, 0, SP_MAX); if (stat) push(plusNat, item, ab, 0, SP_MAX, 0, SP_MAX); }
    }
    return corners;
  };
  // 相手の計算に付ける印: 持ち物が分からない(推定の「関係する持ち物なし」も、何か持っているかは分からない)、へんげんじざいを使った、もらいび
  P.oppFlags = function (opp, s) {
    const o = {};
    if (!s.mega && !opp.item && !opp.itemGone) o.itemUnknown = true;
    if (opp.proteanUsed) o.proteanUsed = true;
    if (opp.flashFire) o.flashFire = true;
    if (opp.unburden) o.unburden = true;
    if (opp.charged) o.charged = true;
    if (opp.movesFirst !== undefined) o.movesFirst = opp.movesFirst;
    if (opp.disguiseBroken) o.disguiseBroken = true;
    if (opp.slowStart) o.slowStart = true;
    if (opp.glaiveRush) o.glaiveRush = true;
    return o;
  };
  // 自分の技 → 相手: 相手の最大HPに対する割合 {lo, hi, notes}
  // notes: 'balloon'(ふうせんなら無効) / 'sash'(きあいのタスキなら耐える) / 'sturdy'(がんじょうなら耐える)
  P.rangeVsOpp = function (meSpec, opp, mid, field, res, bp) {
    const st = this.defStat(mid); if (!st) return null;
    const m = this.D.moves[mid], s = this.D.species[opp.species], notes = new Set(), foul = mid === 'foulplay' ? this.foulAtk(opp, res) : null;
    let lo = Infinity, hi = -Infinity;
    for (const c of this.oppCorners(opp, res, st, 'def', mid)) {
      if (c.item === 'airballoon' && m.type === 'Ground' && !opp.itemGone) { notes.add('balloon'); continue; }
      const spLo = {hp: c.hpHi}, spHi = {hp: c.hpLo}; spLo[st] = c.hi; spHi[st] = c.lo;
      const base = Object.assign(this.oppFlags(opp, s), {species: opp.transformInto || opp.species, nature: c.nat, item: s.mega ? (s.stone || this.stoneOf(opp.species)) : opp.itemGone ? '_none' : c.item, ability: opp.abilityNow || (s.mega ? s.ab[0] : c.ab), boosts: opp.boosts, status: opp.status, types: opp.types || undefined, alliesFainted: opp.alliesDown || 0}, opp.transformInto ? {hpBase: s.bs.hp} : {});
      // 今のHP(マルチスケイルを外し、しおみず・ハードプレス・いかりのまえばなど相手のHPで変わる技も合わせる)
      const cur = h => (opp.hp < 1 ? Math.max(1, Math.round(opp.hp * this.maxHP(opp.species, h))) : undefined);
      // イカサマは相手の こうげき で決まる
      const natLo = {}, natHi = {}; if (foul && !opp.transformInto) { spLo.atk = foul[0].v; spHi.atk = foul[1].v; natLo.nature = this.natAtk(c.nat, st, foul[0].e); natHi.nature = this.natAtk(c.nat, st, foul[1].e); }
      const a = this.rolls(meSpec, Object.assign({}, base, {sp: spLo, curHP: cur(c.hpHi)}, natLo), mid, false, field, true, bp);
      const b = this.rolls(meSpec, Object.assign({}, base, {sp: spHi, curHP: cur(c.hpLo)}, natHi), mid, false, field, true, bp);
      if (!a || !b) continue;
      lo = Math.min(lo, a.min / this.maxHP(opp.species, c.hpHi) * 100);
      hi = Math.max(hi, b.max / this.maxHP(opp.species, c.hpLo) * 100);
    }
    if (opp.hp >= 1) {
      const share = (this.usageItems(opp.species, 0).find(([k]) => k === 'focussash') || [0, 0])[1];
      if (!opp.itemGone && (opp.item === 'focussash' || (!opp.item && !s.mega && share >= 0.05))) notes.add('sash');
      if (opp.ability === 'sturdy' || (!opp.ability && s.ab.includes('sturdy'))) notes.add('sturdy');
    }
    if (lo === Infinity) return notes.has('balloon') ? {lo: 0, hi: 0, notes: [...notes]} : null;
    return {lo, hi, notes: [...notes]};
  };
  // 相手の技 → 自分: ダメージの実数 [最小, 最大]
  P.rangeFromOpp = function (opp, meSpec, mid, field, res, bp) {
    const st = this.offStat(mid), s = this.D.species[opp.species];
    let lo = Infinity, hi = -Infinity;
    for (const c of this.oppCorners(opp, res, st, 'off', mid)) {
      const base = Object.assign(this.oppFlags(opp, s), {species: opp.transformInto || opp.species, nature: c.nat, item: s.mega ? (s.stone || this.stoneOf(opp.species)) : opp.itemGone ? '_none' : c.item, ability: opp.abilityNow || (s.mega ? s.ab[0] : c.ab), boosts: opp.boosts, status: opp.status, types: opp.types || undefined, alliesFainted: opp.alliesDown || 0}, opp.transformInto ? {hpBase: s.bs.hp} : {});
      const spLo = {}, spHi = {}; if (st) { spLo[st] = c.lo; spHi[st] = c.hi; }
      // 相手の今のHP(げきりゅう・もうか・しんりょく・むしのしらせは1/3以下で1.5倍、ふんか・しおふき・ドラゴンエナジーは減ると弱く、じたばた・きしかいせいは減ると強い)
      if (opp.hp < 1) base.curHP = Math.max(1, Math.round(opp.hp * this.maxHP(opp.species, 0)));
      const a = this.rolls(Object.assign({}, base, {sp: spLo}), meSpec, mid, false, field, false, bp);
      const b = this.rolls(Object.assign({}, base, {sp: spHi}), meSpec, mid, false, field, false, bp);
      if (!a || !b) continue;
      lo = Math.min(lo, a.min); hi = Math.max(hi, b.max);
    }
    return lo === Infinity ? null : [lo, hi];
  };
  Calc.SP_TOTAL = SP_TOTAL; Calc.SP_MAX = SP_MAX;
  if (typeof module !== 'undefined' && module.exports) module.exports = Calc; else root.DmgCalc = Calc;
})(typeof self !== 'undefined' ? self : this);
