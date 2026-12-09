"""盤面と候補の行動から、モデルに入れる数値(特徴量)を作る。

学習(リプレイ)と実戦(ボット)の両方でこのファイルの関数だけを使う。
能力ポイントや性格は相手のものが分からないので、Lv50・中間的な振り方を仮定した概算を使う。
"""
import math

from .dex import to_id
from .tracker import BOOSTS, SIDE_CONDS, STATUSES, VOLATILES

WEATHERS = ("sunnyday", "raindance", "sandstorm", "snowscape", "snow")
TERRAINS = ("electricterrain", "grassyterrain", "mistyterrain", "psychicterrain")
STATS = ("hp", "atk", "def", "spa", "spd", "spe")
PROTECT_MOVES = {"protect", "detect", "spikyshield", "kingsshield", "banefulbunker", "silktrap",
                 "burningbulwark", "obstruct", "endure"}
HAZARDS = {"stealthrock", "spikes", "toxicspikes", "stickyweb"}
ABILITY_IMMUNE = {"levitate": "Ground", "flashfire": "Fire", "wellbakedbody": "Fire", "waterabsorb": "Water",
                  "stormdrain": "Water", "dryskin": "Water", "voltabsorb": "Electric", "lightningrod": "Electric",
                  "motordrive": "Electric", "sapsipper": "Grass", "eartheater": "Ground"}
NAN = float("nan")


# ------------------------------------------------------------
# ダメージのおおよその見積もり(相手の最大HPに対する割合)
# ------------------------------------------------------------
def est_damage(dex, st, atk_side, atk, def_side, dfn, move_id):
    mv = dex.mv(move_id)
    if not mv or mv["cat"] == "Status":
        return 0.0
    bp = mv["bp"] or 60  # 威力が状況で変わる技は60として扱う
    mtype = mv["type"]
    dtypes = dex.types_of(dfn.species)
    eff = dex.eff(mtype, dtypes)
    if dfn.ability and ABILITY_IMMUNE.get(dfn.ability) == mtype:
        eff = 0.0
    if eff == 0:
        return 0.0
    phys = mv["cat"] == "Physical"
    a_stat, d_stat = ("atk", "def") if phys else ("spa", "spd")
    A = dex.stat50(atk.species, a_stat, atk.boosts.get(a_stat, 0))
    D = dex.stat50(dfn.species, d_stat, dfn.boosts.get(d_stat, 0))
    if phys and atk.status == "brn":
        A *= 0.5
    dmg = (22 * bp * A / max(D, 1)) / 50 + 2
    if mtype in dex.types_of(atk.species):
        dmg *= 1.5
    dmg *= eff
    w = st.weather
    if w == "sunnyday":
        dmg *= 1.5 if mtype == "Fire" else (0.5 if mtype == "Water" else 1)
    elif w == "raindance":
        dmg *= 1.5 if mtype == "Water" else (0.5 if mtype == "Fire" else 1)
    conds = def_side.conds
    if "auroraveil" in conds or (phys and "reflect" in conds) or (not phys and "lightscreen" in conds):
        dmg *= 0.5
    hits = mv.get("multihit") or 1
    if hits >= 5:
        hits = 3
    dmg *= hits * 0.925
    if "substitute" in dfn.vol:
        dmg = min(dmg, 0.25 * dex.stat50(dfn.species, "hp"))
    return dmg / dex.stat50(dfn.species, "hp")


def threat(dex, st, atk_side, atk, def_side, dfn):
    """atk が dfn に与えられる最大ダメージ(割合)の見積もり。
    技がまだ2つ未満しか見えていない相手は、タイプ一致の威力90の技を持っていると仮定する"""
    best = 0.0
    known = [m for m in atk.moves if dex.mv(m) and dex.mv(m)["cat"] != "Status"]
    for m in known:
        best = max(best, est_damage(dex, st, atk_side, atk, def_side, dfn, m))
    if len(known) < 2:
        phys = dex.base(atk.species, "atk") >= dex.base(atk.species, "spa")
        for t in dex.types_of(atk.species):
            eff = dex.eff(t, dex.types_of(dfn.species))
            a_stat, d_stat = ("atk", "def") if phys else ("spa", "spd")
            A = dex.stat50(atk.species, a_stat, atk.boosts.get(a_stat, 0))
            D = dex.stat50(dfn.species, d_stat, dfn.boosts.get(d_stat, 0))
            dmg = ((22 * 90 * A / max(D, 1)) / 50 + 2) * 1.5 * eff * 0.925
            best = max(best, dmg / dex.stat50(dfn.species, "hp"))
    return best


def eff_speed(dex, st, side, mon):
    s = dex.stat50(mon.species, "spe", mon.boosts.get("spe", 0))
    if mon.status == "par":
        s *= 0.5
    if "tailwind" in side.conds:
        s *= 2
    return s


# ------------------------------------------------------------
# 盤面の特徴量
# ------------------------------------------------------------
def _mon_block(dex, prefix, mon, f):
    f[prefix + "species"] = dex.species_index.get(mon.species, 0)
    f[prefix + "hp"] = mon.hp
    for s in STATUSES:
        f[prefix + "st_" + s] = 1.0 if mon.status == s else 0.0
    for b in BOOSTS:
        f[prefix + "b_" + b] = float(mon.boosts.get(b, 0))
    for s in STATS:
        f[prefix + "bs_" + s] = float(dex.base(mon.species, s))
    f[prefix + "mega"] = 1.0 if mon.mega else 0.0
    f[prefix + "turns_in"] = float(mon.turns_in)
    for v in VOLATILES:
        f[prefix + "v_" + v] = 1.0 if v in mon.vol else 0.0


def state_features(dex, st, me):
    op = st.other(me)
    S, O = st.sides[me], st.sides[op]
    a, o = S.active, O.active
    f = {"turn": float(st.turn)}
    _mon_block(dex, "my_", a, f)
    _mon_block(dex, "op_", o, f)
    my_alive = S.alive()
    f["my_alive"] = float(len(my_alive))
    f["my_bench_hp"] = sum(m.hp for m in S.bench())
    op_seen = [m for m in O.mons.values() if m.seen]
    f["op_alive_seen"] = float(sum(1 for m in op_seen if not m.fainted))
    f["op_unseen"] = float(max(0, O.teamsize - len(op_seen)))
    f["op_hp_sum"] = sum(m.hp for m in op_seen if not m.fainted) + f["op_unseen"]
    f["hp_lead"] = (sum(m.hp for m in my_alive) + max(0, S.teamsize - len(S.mons))) - f["op_hp_sum"]
    ms, os_ = eff_speed(dex, st, S, a), eff_speed(dex, st, O, o)
    f["spe_ratio"] = ms / max(os_, 1)
    faster = ms > os_
    f["faster"] = float(faster != st.trickroom)
    f["trickroom"] = float(st.trickroom)
    f["my_threat"] = threat(dex, st, S, a, O, o)
    f["op_threat"] = threat(dex, st, O, o, S, a)
    f["my_ko_chance"] = float(f["my_threat"] >= o.hp)
    f["op_ko_chance"] = float(f["op_threat"] >= a.hp)
    for w in WEATHERS:
        f["w_" + w] = float(st.weather == w)
    for t in TERRAINS:
        f["t_" + t] = float(st.terrain == t)
    for c in SIDE_CONDS:
        f["my_c_" + c] = float(S.conds.get(c, 0))
        f["op_c_" + c] = float(O.conds.get(c, 0))
    f["my_last_protect"] = float(a.last_move in PROTECT_MOVES)
    f["op_last_protect"] = float(o.last_move in PROTECT_MOVES)
    f["op_known_moves"] = float(len(o.moves))
    return f


# ------------------------------------------------------------
# 候補の行動の特徴量
# ------------------------------------------------------------
ACTION_KEYS = ["is_switch", "forced", "mv_id", "mv_bp", "mv_acc", "mv_pri", "mv_phys", "mv_spec", "mv_status",
               "mv_eff", "mv_stab", "mv_dmg", "mv_ko", "mv_best", "mv_rel_best", "mv_protect", "mv_selfswitch",
               "mv_heal", "mv_inflict", "mv_vol", "mv_hazard", "mv_screen", "mv_selfboost", "mv_tgtdrop",
               "mv_weather", "mv_terrain", "mv_trickroom", "mv_recoil", "mv_drain", "mv_repeat", "mv_redundant",
               "mv_sound", "mv_contact", "sw_species", "sw_hp", "sw_status", "sw_threat_in", "sw_threat_delta",
               "sw_offense", "sw_faster", "sw_hazard_dmg", "sw_weak", "sw_resist"]


def _blank_action():
    return {k: NAN for k in ACTION_KEYS}


def move_features(dex, st, me, move_id, state=None, forced=False):
    op = st.other(me)
    S, O = st.sides[me], st.sides[op]
    a, o = S.active, O.active
    f = _blank_action()
    f["is_switch"] = 0.0
    f["forced"] = float(forced)
    mid = to_id(move_id)
    mv = dex.mv(mid) or {"type": "Normal", "cat": "Status", "bp": 0, "acc": 100, "pri": 0, "flags": []}
    f["mv_id"] = dex.move_index.get(mid, 0)
    f["mv_bp"] = float(mv["bp"])
    f["mv_acc"] = float(mv["acc"])
    f["mv_pri"] = float(mv["pri"])
    f["mv_phys"] = float(mv["cat"] == "Physical")
    f["mv_spec"] = float(mv["cat"] == "Special")
    f["mv_status"] = float(mv["cat"] == "Status")
    e = dex.eff(mv["type"], dex.types_of(o.species))
    if o.ability and ABILITY_IMMUNE.get(o.ability) == mv["type"]:
        e = 0.0
    f["mv_eff"] = e if mv["cat"] != "Status" else NAN
    f["mv_stab"] = float(mv["type"] in dex.types_of(a.species))
    dmg = est_damage(dex, st, S, a, O, o, mid)
    f["mv_dmg"] = dmg
    f["mv_ko"] = float(dmg >= o.hp and dmg > 0)
    best = state["my_threat"] if state else threat(dex, st, S, a, O, o)
    f["mv_best"] = float(dmg > 0 and dmg >= best - 1e-6)
    f["mv_rel_best"] = dmg / best if best > 0 else 0.0
    f["mv_protect"] = float(mid in PROTECT_MOVES or bool(mv.get("protect")))
    f["mv_selfswitch"] = float(bool(mv.get("selfSwitch")))
    f["mv_heal"] = float(bool(mv.get("heal")))
    f["mv_inflict"] = float(bool(mv.get("status")))
    f["mv_vol"] = float(bool(mv.get("vol")))
    side = mv.get("side")
    f["mv_hazard"] = float(side in HAZARDS)
    f["mv_screen"] = float(side in ("reflect", "lightscreen", "auroraveil", "tailwind"))
    sb = mv.get("selfBoost") or {}
    tb = mv.get("boosts") or {}
    if mv.get("target") == "self":
        sb, tb = {**sb, **tb}, {}
    f["mv_selfboost"] = float(sum(sb.values()))
    f["mv_tgtdrop"] = float(-sum(tb.values()))
    f["mv_weather"] = float(bool(mv.get("weather")))
    f["mv_terrain"] = float(bool(mv.get("terrain")))
    f["mv_trickroom"] = float(mv.get("pseudo") == "trickroom")
    f["mv_recoil"] = float(bool(mv.get("recoil")))
    f["mv_drain"] = float(bool(mv.get("drain")))
    f["mv_repeat"] = float(a.last_move == mid)
    red = 0.0
    if mv.get("status") and o.status:
        red = 1.0
    if side and side in HAZARDS and O.conds.get(side, 0) >= (3 if side == "spikes" else 1):
        red = 1.0
    if side and side not in HAZARDS and S.conds.get(side):
        red = 1.0
    if mv.get("vol") == "substitute" and "substitute" in a.vol:
        red = 1.0
    if mv.get("weather") and st.weather and to_id(mv["weather"]) == st.weather:
        red = 1.0
    f["mv_redundant"] = red
    flags = mv.get("flags") or []
    f["mv_sound"] = float("sound" in flags)
    f["mv_contact"] = float("contact" in flags)
    return f


def switch_features(dex, st, me, target, state=None, forced=False):
    op = st.other(me)
    S, O = st.sides[me], st.sides[op]
    a, o = S.active, O.active
    f = _blank_action()
    f["is_switch"] = 1.0
    f["forced"] = float(forced)
    f["sw_species"] = dex.species_index.get(target.species, 0)
    f["sw_hp"] = target.hp
    f["sw_status"] = float(target.status is not None)
    # 交代先は能力変化なしで出てくる
    saved = target.boosts
    target.boosts = {}
    t_in = threat(dex, st, O, o, S, target)
    f["sw_threat_in"] = t_in
    base_threat = state["op_threat"] if state else threat(dex, st, O, o, S, a)
    f["sw_threat_delta"] = t_in - (base_threat if (a and not a.fainted) else 0.0)
    f["sw_offense"] = threat(dex, st, S, target, O, o)
    f["sw_faster"] = float((eff_speed(dex, st, S, target) > eff_speed(dex, st, O, o)) != st.trickroom)
    target.boosts = saved
    ttypes = dex.types_of(target.species)
    hz = 0.0
    if S.conds.get("stealthrock"):
        hz += 0.125 * dex.eff("Rock", ttypes)
    if S.conds.get("spikes") and "Flying" not in ttypes:
        hz += (0, 0.125, 1 / 6, 0.25)[min(3, S.conds["spikes"])]
    f["sw_hazard_dmg"] = hz
    otypes = dex.types_of(o.species)
    effs = [dex.eff(t, ttypes) for t in otypes]
    f["sw_weak"] = float(max(effs) >= 2)
    f["sw_resist"] = float(max(effs) <= 0.5)
    return f


# ------------------------------------------------------------
# 選出(6匹から3匹)の特徴量
# ------------------------------------------------------------
def preview_features(dex, my_team, op_team, op_vocab):
    """my_team, op_team: 種族IDのリスト(6匹)。1匹ごとの特徴量のリストを返す"""
    rows = []
    op_types = [dex.types_of(s) for s in op_team]
    op_spe = [dex.base(s, "spe") for s in op_team]
    bst = {s: sum(dex.base(s, k) for k in STATS) for s in my_team}
    spe_rank = sorted(my_team, key=lambda s: -dex.base(s, "spe"))
    bst_rank = sorted(my_team, key=lambda s: -bst[s])
    op_set = set(op_team)
    for s in my_team:
        mt = dex.types_of(s)
        f = {"pv_species": dex.species_index.get(s, 0)}
        for k in STATS:
            f["pv_bs_" + k] = float(dex.base(s, k))
        f["pv_bst_rank"] = float(bst_rank.index(s))
        f["pv_spe_rank"] = float(spe_rank.index(s))
        f["pv_mega"] = float(dex.has_mega(s))
        off = [max(dex.eff(t, ot) for t in mt) for ot in op_types]
        dfn = [max(dex.eff(t, mt) for t in ot) for ot in op_types]
        f["pv_off_mean"] = sum(off) / len(off)
        f["pv_off_se"] = float(sum(1 for x in off if x >= 2))
        f["pv_def_mean"] = sum(dfn) / len(dfn)
        f["pv_weak"] = float(sum(1 for x in dfn if x >= 2))
        f["pv_resist"] = float(sum(1 for x in dfn if x <= 0.5))
        sp = dex.base(s, "spe")
        f["pv_outspeed"] = float(sum(1 for x in op_spe if sp > x))
        for i, v in enumerate(op_vocab):
            f["pv_op_%d" % i] = float(v in op_set)
        rows.append(f)
    return rows


def to_vector(f, columns):
    return [f.get(c, NAN) for c in columns]


def is_nan(x):
    return isinstance(x, float) and math.isnan(x)
