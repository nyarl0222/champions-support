"""スマホアプリ(app/)が読み込むデータを作る。

使い方(pokeai フォルダで):
  node tools/export_app.js ../pokemon-showdown gen9championsbssregmd app_build/app_dex_raw.json
  python tools/build_app_data.py --pokeapi <PokeAPIのcsvフォルダ>
出力: app/data.json(ポケモン・技・日本語名など), app/models.json(学習済みモデル)

日本語名は PokeAPI のデータ(https://github.com/PokeAPI/pokeapi の data/v2/csv)を使う。
見つからない名前(新しいメガシンカなど)は「メガ+元の名前」や英語名で補う。
"""
import argparse
import collections
import csv
import datetime
import glob
import json
import os
import sys
import unicodedata

import lightgbm as lgb

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from pokeai.dex import Dex, to_id  # noqa: E402
from pokeai.tracker import BattleState  # noqa: E402


def usage_stats(dex, replay_dirs, min_rating):
    """上位プレイヤーが実際に使っていた持ち物・技・特性を種族ごとに数える(対戦中に見えたものだけ)"""
    n = collections.Counter()
    items, moves, abil = (collections.defaultdict(collections.Counter) for _ in range(3))
    n_item = collections.Counter()
    replays = 0
    for d in replay_dirs:
        for f in glob.glob(os.path.join(d, "*.json")):
            log = json.load(open(f, encoding="utf-8"))["log"]
            st = BattleState()
            st.feed_all(log.split("\n"))
            used = False
            for side in st.sides.values():
                if (side.rating or 0) < min_rating:
                    continue
                used = True
                for m in side.mons.values():
                    s = dex.sp(m.species)
                    b = s["baseSpecies"] if s else m.species
                    n[b] += 1
                    if m.item:
                        items[b][m.item] += 1
                        n_item[b] += 1
                    for mv in m.moves:
                        moves[b][mv] += 1
                    if m.ability:
                        abil[b][m.ability] += 1
            replays += used
    out = {}
    for b, c in n.items():
        if c < 3:
            continue
        out[b] = {"n": c, "nItem": n_item[b],
                  "items": [[k, v] for k, v in items[b].most_common(6)],
                  "moves": [[k, v] for k, v in moves[b].most_common(8)],
                  "abil": [[k, v] for k, v in abil[b].most_common(3)]}
    return out, replays

def set_archetypes(dex, replay_dirs, min_rating):
    """上位プレイヤーのポケモン1匹ごとに「持ち物と使った技・特性」の組み合わせを集め、型(メガ・物理・特殊・両刀・補助)に分ける。
    使用率の合計だけだと、たとえば物理のガブリアスの技と、特殊で戦うメガガブリアスZの石が混ざるため。
    アプリは、相手が見せた技・持ち物から、どの型っぽいかを出すのに使う"""
    recs = collections.defaultdict(list)
    for d in replay_dirs:
        for f in glob.glob(os.path.join(d, "*.json")):
            log = json.load(open(f, encoding="utf-8"))["log"]
            st = BattleState()
            st.feed_all(log.split("\n"))
            for side in st.sides.values():
                if (side.rating or 0) < min_rating:
                    continue
                for m in side.mons.values():
                    s = dex.sp(m.species)
                    if not s:
                        continue
                    base = s["baseSpecies"]
                    mega = m.species if (m.mega or (s.get("isMega") if "isMega" in s else "mega" in m.species)) and m.species != base else None
                    if not m.moves and not mega:
                        continue  # 技も見えずメガシンカもしていないポケモンは、型の手がかりにならない
                    cats = [dex.mv(x)["cat"] for x in m.moves if dex.mv(x)]
                    p, sp_ = cats.count("Physical"), cats.count("Special")
                    key = ("mega:" + mega) if mega else ("mixed" if p and sp_ else "phys" if p else "spec" if sp_ else "support")
                    recs[base].append((key, m.item, m.moves, m.ability))
    out = {}
    for base, rs in recs.items():
        total = len(rs)
        groups = collections.defaultdict(list)
        for r in rs:
            groups[r[0]].append(r)
        sets = []
        for key, g in groups.items():
            n = len(g)
            if n < max(4, 0.06 * total):
                continue
            mv, it, ab = collections.Counter(), collections.Counter(), collections.Counter()
            for _, item, moves, abil in g:
                mv.update(set(moves))
                if item:
                    it[item] += 1
                if abil:
                    ab[abil] += 1
            sets.append({"key": key, "mega": key[5:] if key.startswith("mega:") else None, "n": n,
                         "moves": [[k, v] for k, v in mv.most_common(10)], "items": [[k, v] for k, v in it.most_common(5)],
                         "nItem": sum(it.values()), "abil": [[k, v] for k, v in ab.most_common(3)], "nAbil": sum(ab.values())})
        if sets:
            out[base] = sorted(sets, key=lambda x: -x["n"])
    return out


TYPE_JA = {"Normal": "ノーマル", "Fire": "ほのお", "Water": "みず", "Electric": "でんき", "Grass": "くさ",
           "Ice": "こおり", "Fighting": "かくとう", "Poison": "どく", "Ground": "じめん", "Flying": "ひこう",
           "Psychic": "エスパー", "Bug": "むし", "Rock": "いわ", "Ghost": "ゴースト", "Dragon": "ドラゴン",
           "Dark": "あく", "Steel": "はがね", "Fairy": "フェアリー", "Stellar": "ステラ"}
JA = "1"  # PokeAPI の言語ID(ja-Hrkt: ゲーム内のかな表記)
NATURE_JA = {"hardy": "がんばりや", "lonely": "さみしがり", "brave": "ゆうかん", "adamant": "いじっぱり", "naughty": "やんちゃ",
             "bold": "ずぶとい", "docile": "すなお", "relaxed": "のんき", "impish": "わんぱく", "lax": "のうてんき",
             "timid": "おくびょう", "hasty": "せっかち", "serious": "まじめ", "jolly": "ようき", "naive": "むじゃき",
             "modest": "ひかえめ", "mild": "おっとり", "quiet": "れいせい", "bashful": "てれや", "rash": "うっかりや",
             "calm": "おだやか", "gentle": "おとなしい", "sassy": "なまいき", "careful": "しんちょう", "quirky": "きまぐれ"}
STAT_KEYS = {"HP": "hp", "Atk": "atk", "Def": "def", "SpA": "spa", "SpD": "spd", "Spe": "spe"}


def read_csv(folder, name):
    with open(os.path.join(folder, name + ".csv"), encoding="utf-8") as f:
        return list(csv.DictReader(f))


def name_maps(folder):
    sp_ident = {r["id"]: to_id(r["identifier"]) for r in read_csv(folder, "pokemon_species")}
    species = {sp_ident[r["pokemon_species_id"]]: r["name"] for r in read_csv(folder, "pokemon_species_names")
               if r["local_language_id"] == JA and r["pokemon_species_id"] in sp_ident}
    form_ident = {r["id"]: to_id(r["identifier"]) for r in read_csv(folder, "pokemon_forms")}
    forms = {}
    for r in read_csv(folder, "pokemon_form_names"):
        if r["local_language_id"] == JA and r["pokemon_form_id"] in form_ident:
            forms[form_ident[r["pokemon_form_id"]]] = (r["pokemon_name"], r["form_name"])
    mv_ident = {r["id"]: to_id(r["identifier"]) for r in read_csv(folder, "moves")}
    moves = {mv_ident[r["move_id"]]: r["name"] for r in read_csv(folder, "move_names")
             if r["local_language_id"] == JA and r["move_id"] in mv_ident}
    it_ident = {r["id"]: to_id(r["identifier"]) for r in read_csv(folder, "items")}
    items = {it_ident[r["item_id"]]: r["name"] for r in read_csv(folder, "item_names")
             if r["local_language_id"] == JA and r["item_id"] in it_ident}
    ab_ident = {r["id"]: to_id(r["identifier"]) for r in read_csv(folder, "abilities")}
    abilities = {ab_ident[r["ability_id"]]: r["name"] for r in read_csv(folder, "ability_names")
                 if r["local_language_id"] == JA and r["ability_id"] in ab_ident}
    return species, forms, moves, abilities, items


SPECIAL_JA = {"taurospaldeacombat": "ケンタロス(パルデア・コンバット種)", "taurospaldeablaze": "ケンタロス(パルデア・ブレイズ種)",
              "taurospaldeaaqua": "ケンタロス(パルデア・ウォーター種)", "meowstick": "ニャオニクス(メス)",
              "meowsticf": "ニャオニクス(メス)", "greninjabond": "ゲッコウガ(きずなへんげ)"}


def nk(x):
    return unicodedata.normalize("NFKC", x)


def ja_species(sid, s, raw, sp_ja, forms):
    if sid in SPECIAL_JA:
        return SPECIAL_JA[sid]
    if sid in sp_ja:
        return nk(sp_ja[sid])
    base = nk(sp_ja.get(s["baseSpecies"], s["name"]))
    if sid in forms:
        pname, fname = nk(forms[sid][0]), nk(forms[sid][1])
        if pname:
            return pname
        if fname and (base in fname or fname.startswith("メガ")):
            return fname
        if fname:
            return f"{base}({fname})"
    if s["isMega"]:
        suffix = s["forme"].replace("Mega", "").strip("-")
        return "メガ" + base + (suffix if suffix in ("X", "Y", "Z") else "")
    if s["forme"]:
        return f"{base}({s['forme']})"
    return s["name"]


def compact_tree(node, nodes, leaves, cats):
    """LightGBMの木を、ブラウザで速くたどれる平たい配列にする。葉は負の番号 -(葉の番号+1)"""
    if "leaf_value" in node or "split_index" not in node:
        leaves.append(float("%.7g" % node.get("leaf_value", 0.0)))
        return -len(leaves)
    i = len(nodes)
    nodes.append(None)
    if node["decision_type"] == "==":
        cats.append([int(x) for x in str(node["threshold"]).split("||")])
        thr, kind = len(cats) - 1, 1
    else:
        thr, kind = float("%.9g" % float(node["threshold"])), 0
    mt = {"None": 0, "Zero": 1, "NaN": 2}[node.get("missing_type", "None")]
    left = compact_tree(node["left_child"], nodes, leaves, cats)
    right = compact_tree(node["right_child"], nodes, leaves, cats)
    # 8番目: その枝までの平均の値(どの特徴量が点数を動かしたかを説明するのに使う)
    nodes[i] = [node["split_feature"], thr, kind, 1 if node.get("default_left") else 0, mt, left, right,
                float("%.5g" % node.get("internal_value", 0.0))]
    return i


def strip_internal(model):
    """説明(どの特徴量が点数を動かしたか)に使わないモデルは、枝の平均の値(8番目)を0にして軽くする(予想の値は変わらない)"""
    for t in model["trees"]:
        for n in t["n"]:
            if len(n) > 7:
                n[7] = 0
    return model


def compact_model(path):
    b = lgb.Booster(model_file=path)
    d = b.dump_model()
    trees = []
    for t in d["tree_info"]:
        nodes, leaves, cats = [], [], []
        root = compact_tree(t["tree_structure"], nodes, leaves, cats)
        trees.append({"r": root, "n": nodes, "l": leaves, "c": cats})
    return {"trees": trees, "features": d["feature_names"]}


def parse_team(path, dex):
    team, cur = [], None
    for ln in open(path, encoding="utf-8").read().splitlines():
        ln = ln.strip()
        if not ln:
            cur = None
            continue
        if cur is None:
            name, _, item = ln.partition("@")
            cur = {"species": to_id(name.split("(")[0]), "item": to_id(item), "moves": [], "ability": None,
                   "nature": "serious", "sp": {k: 0 for k in STAT_KEYS.values()}}
            team.append(cur)
        elif ln.startswith("Ability:"):
            cur["ability"] = to_id(ln.split(":", 1)[1])
        elif ln.startswith("EVs:"):
            for part in ln[4:].split("/"):
                n, st = part.split()
                cur["sp"][STAT_KEYS[st]] = int(n)
        elif ln.endswith("Nature"):
            cur["nature"] = to_id(ln.split()[0])
        elif ln.startswith("- "):
            cur["moves"].append(to_id(ln[2:]))
    return team


def team_report_summary(path):
    """status/rl/team_report.json(selfplay/analyze.js)から、アプリに出す分をまとめる。"""
    if not os.path.exists(path):
        return None
    R = json.load(open(path, encoding="utf-8"))
    S = R.get("summary") or {}
    n = max(1, S.get("n") or 0)
    mons = {}
    for sp, m in (S.get("mons") or {}).items():
        b = max(1, m.get("brought") or 0)
        mons[sp] = {"brought": round(m.get("brought", 0) / n, 4), "lead": round(m.get("lead", 0) / n, 4),
                    "win": round(m.get("winBrought", 0) / b, 4) if m.get("brought") else None,
                    "kos": round(m.get("kos", 0) / b, 3) if m.get("brought") else None}
    # 苦手な相手: 3つ以上の相手のパーティで、40戦以上(1つのパーティの偏りで出さない)
    th = []
    for sp, o in (S.get("opp") or {}).items():
        if o.get("n", 0) >= 40 and len(o.get("teams") or []) >= 3:
            th.append({"species": sp, "n": o["n"], "win": round(o["win"] / o["n"], 4)})
    th.sort(key=lambda x: x["win"])
    cands = R.get("stage2") or []
    if not cands:
        cands = [c for c in (R.get("stage1") or []) if c.get("diff", 0) > 0][:3]
    cands = [{"label": c["label"], "kind": c.get("kind"), "diff": c.get("diff", 0), "se": c.get("se", 0), "n": c.get("n", 0)} for c in cands]
    pooled = [{"label": c["label"], "kind": c.get("kind"), "diff": c["diff"], "se": c["se"], "n": c["n"], "nights": c["nights"]} for c in (R.get("pooled") or [])[:8]]
    return {"pooled": pooled, "rec": S.get("rec"), "pickModel": S.get("pickModel"), "zGood": R.get("zGood", 1.96), "zPooled": R.get("zPooled", 1.96),
            "date": R.get("date"), "species": list((S.get("mons") or {}).keys()), "win": round(S.get("win", 0), 4), "games": R.get("games"),
            "policyVersion": R.get("policyVersion"), "history": (R.get("history") or [])[-10:], "mons": mons, "threats": th[:6],
            "cands": cands, "fixed": R.get("fixed") or {}, "oneMega": R.get("oneMega", True)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--raw", default="app_build/app_dex_raw.json")
    ap.add_argument("--pokeapi", required=True)
    ap.add_argument("--models", default="models")
    ap.add_argument("--team", default="teams/sample_team.txt")
    ap.add_argument("--out", default="app")
    ap.add_argument("--replays", nargs="*", default=None, help="使用率を数えるリプレイのフォルダ(今のレギュ優先)")
    ap.add_argument("--usage-min-rating", type=int, default=0, help="リプレイから使用率・型を数えるときのレート(0なら全部。相手の想定は全体の数字にする)")
    ap.add_argument("--stats", default=None, help="Showdownの全プレイヤーの使用率(tools/usage_stats.py で取ったファイル)。リプレイの集計より優先")
    ap.add_argument("--ingame", default=None, help="ゲーム内のバトルデータ(tools/ingame_stats.py で取ったファイル)。いちばん優先")
    ap.add_argument("--format-name", default=None, help="画面に出すルール名(例: シングル Reg M-D)")
    ap.add_argument("--skip-models", action="store_true", help="学習の前に、計算の特徴量づくり用のデータだけ作る")
    ap.add_argument("--look", type=float, default=3.0, help="1ターン先の試算の重み(ボット同士の対戦で決めた値)")
    ap.add_argument("--look-tau", type=float, default=30.0)
    ap.add_argument("--look2", type=float, default=2.0, help="2ターン目の見込み(交代先が次のターンに有利か)の重み(自己対戦で決めた値)")
    # 自己対戦(run.js paired)で確かめて、勝率が上がったときだけ変える。今は表示だけ(点数には入れない)
    ap.add_argument("--look2v", type=int, default=1, help="2ターン目の見込みの版(2: こだわり固定・積み技・交代技も見る)")
    ap.add_argument("--look-wt", type=float, default=0.0, help="ふいうちの失敗・設置技の価値の重み")
    ap.add_argument("--look-we", type=float, default=0.0, help="最後の1匹どうしの勝率の重み")
    ap.add_argument("--rl", default="../status/rl", help="自己対戦で採用した勝率モデルの置き場所(q.json と rl.json)。なければ使わない")
    args = ap.parse_args()

    dex = Dex()
    raw = json.load(open(args.raw, encoding="utf-8"))
    sp_ja, forms, mv_ja, ab_ja, it_ja = name_maps(args.pokeapi)
    meta_path = os.path.join(args.models, "meta.json")
    meta = {} if args.skip_models or not os.path.exists(meta_path) else json.load(open(meta_path, encoding="utf-8"))

    species = {}
    for sid, s in raw["species"].items():
        full = dex.species[sid]
        species[sid] = {
            "ja": ja_species(sid, s, raw["species"], sp_ja, forms), "en": s["name"], "types": full["types"],
            "bs": full["bs"], "ab": [to_id(a) for a in full["abilities"]], "abEn": full["abilities"], "w": full["weight"], "base": s["baseSpecies"],
            "mega": s["isMega"], "idx": dex.species_index[sid], "hasMega": dex.has_mega(sid),
            "pool": s.get("pool"), "stone": s.get("stone"), "num": s["num"], "battleOnly": bool(s.get("battleOnly")),
        }
    moves = {}
    for mid in raw["moves"]:
        m = dex.moves[mid]
        moves[mid] = {"ja": nk(mv_ja.get(mid, m["name"])), "en": m["name"], "idx": dex.move_index[mid],
                      **{k: m[k] for k in ("type", "cat", "bp", "acc", "pri", "target", "boosts", "selfBoost",
                                          "selfSwitch", "heal", "drain", "recoil", "status", "vol", "side",
                                          "weather", "terrain", "pseudo", "multihit", "protect")},
                      "flags": m["flags"], "fx": m.get("fx") or {}}
    abilities = sorted({a for s in species.values() for a in s["ab"]})

    def item_ja(k, v):
        if k == "leek":
            return "ながねぎ"
        if k in it_ja:
            return nk(it_ja[k])
        if v["mega"]:
            mega = raw["species"].get(v["mega"][0]) or {}
            base = species.get(mega.get("baseSpecies", ""), {}).get("ja") or nk(sp_ja.get(mega.get("baseSpecies", ""), ""))
            if base:
                suf = v["name"].split()[-1]
                return base + "ナイト" + (suf if suf in ("X", "Y", "Z") else "")
        return v["name"]
    data = {"format": raw["format"], "species": species, "moves": moves, "types": dex.types,
            "typeJa": TYPE_JA, "abilityJa": {a: nk(ab_ja.get(a, a)) for a in abilities},
            "battleCols": meta.get("battle_cols", []), "pvCols": meta.get("pv_cols", []), "opVocab": meta.get("op_vocab", []),
            "valTop1": meta.get("val_top1", 0), "sampleTeam": parse_team(args.team, dex),
            "items": {k: {"ja": item_ja(k, v), "en": v["name"], "mega": v["mega"]} for k, v in raw["items"].items()},
            "natures": {k: {"ja": NATURE_JA.get(k, v["name"]), "en": v["name"], "plus": v["plus"], "minus": v["minus"]}
                        for k, v in raw["natures"].items()}}
    rdirs = args.replays or [os.path.join("data", "replays", raw["format"])]
    usage, n_rep = usage_stats(dex, [d for d in rdirs if os.path.isdir(d)], args.usage_min_rating)
    data["usage"] = usage
    data["sets"] = set_archetypes(dex, [d for d in rdirs if os.path.isdir(d)], args.usage_min_rating)
    data["usageSource"] = {"kind": "replays", "replays": n_rep}
    # 全プレイヤーの使用率の統計があれば、そちらを優先する(統計にいないポケモンは、リプレイの集計のまま)
    if args.stats and os.path.exists(args.stats):
        from usage_stats import convert
        su, ss, sm = convert(args.stats, dex)
        data["usage"].update(su)
        data["sets"].update(ss)
        data["usageSource"] = dict(sm, kind="stats", replays=n_rep, species=len(su))
        print(f"使用率: 全プレイヤーの統計 {sm['month']} {sm['format']}({sm['battles']}戦・{len(su)}種類)+ リプレイ {n_rep}戦")
    # ゲーム内のバトルデータがあれば、いちばん優先する(型ごとの技の分かれ方は、上の統計・リプレイの型から借りる)
    if args.ingame and os.path.exists(args.ingame):
        from ingame_stats import convert as convert_ingame
        item_mega = {k: v["mega"] for k, v in raw["items"].items() if v.get("mega")}
        nat = {k: {"plus": v["plus"], "minus": v["minus"]} for k, v in raw["natures"].items()}
        gu, gs, gm = convert_ingame(args.ingame, dex, nat, data["sets"], item_mega)
        # ゲームのデータにいないポケモン(よく使われる順で下の方)は、ゲームのデータのいちばん下より少なく見えるように重みを縮める
        floor = min(u["n"] for u in gu.values()) * 0.9 if gu else 0
        rest = [b for b in data["usage"] if b not in gu]
        top_n = max((data["usage"][b]["n"] for b in rest), default=0)
        if gu and top_n > 0:
            for b in rest:
                f = floor / top_n
                u = data["usage"][b]
                for key in ("items", "moves", "abil"):
                    u[key] = [[k, max(1, round(v * f))] for k, v in u[key]]
                u["n"], u["nItem"] = max(1, round(u["n"] * f)), max(1, round(u["nItem"] * f))
                for k in data["sets"].get(b, []):
                    for key in ("moves", "items", "abil", "spreads"):
                        if key in k:
                            k[key] = [x[:-1] + [max(1, round(x[-1] * f))] for x in k[key]]
                    for key in ("n", "nItem", "nAbil"):
                        if key in k:
                            k[key] = max(1, round(k[key] * f))
        data["usage"].update(gu)
        data["sets"].update(gs)
        prev_src = data["usageSource"]
        data["usageSource"] = dict(gm, fallback=prev_src)
        print(f"使用率: ゲーム内のバトルデータ {gm['season']} {gm['format']}({len(gu)}種類)")
    data["look"] = {"w": args.look, "tau": args.look_tau, "w2": args.look2, "l2v": args.look2v, "wt": args.look_wt, "we": args.look_we}
    # 自己対戦で学んだ勝率モデル(毎晩の tools/rl_cycle.py で、今の方針に勝ち越したときだけ入れ替わる)
    q_path, rl_path = os.path.join(args.rl, "q.json"), os.path.join(args.rl, "rl.json")
    rlq = None
    if os.path.exists(q_path) and os.path.exists(rl_path):
        rlq = json.load(open(q_path, encoding="utf-8"))
        rl = json.load(open(rl_path, encoding="utf-8"))
        data["rl"] = {"w": rl.get("w", 0), "cols": rlq["cols"], "version": rl.get("version"), "updated": rl.get("updated"), "vsBase": rl.get("vsBase")}
        # 毎晩の自己対戦で「使わない方が勝てる」(重み0)と決めたときは、モデルを入れない(アプリの読み込みも軽くなる)
        if not rl.get("w"):
            rlq = None
    # 選出の勝率モデル(自分のパーティ専用。毎晩の自己対戦で学ぶ)
    pick_path = os.path.join(args.rl, "pick.json")
    # 行動の差のモデル(ロールアウトから学んで、自己対戦で確かめて採用したもの。tools/adv_cycle.py)
    advm = None
    adv_path = os.path.join(args.rl, "adv.json")
    if os.path.exists(adv_path):
        advm = json.load(open(adv_path, encoding="utf-8"))
        if advm.get("w", 0) > 0:
            data["adv"] = {"w": advm["w"], "cols": advm["cols"], "updated": advm.get("updated"), "eval": advm.get("eval"),
                           "train": {k: advm.get("train", {}).get(k) for k in ("decisions", "valCorr", "gain")}}
        else:
            advm = None
    pickm = None
    if os.path.exists(pick_path):
        pickm = json.load(open(pick_path, encoding="utf-8"))
        data["pick"] = {"cols": pickm["cols"], "team": pickm["team"], "oneMega": pickm.get("oneMega", True), "train": pickm.get("train"), "eval": pickm.get("eval")}
    # 夜の自己対戦の分析(pipeline/teams のパーティ)。アプリのパーティ画面に出す分だけ
    tr = team_report_summary(os.path.join(args.rl, "team_report.json"))
    if tr:
        data["teamReport"] = tr
    jst = datetime.timezone(datetime.timedelta(hours=9))
    letter = raw["format"].rsplit("reg", 1)[-1].upper()
    fmt_name = args.format_name or (f"シングル Reg {letter[0]}-{letter[1:]}" if len(letter) >= 2 else raw["format"])
    data["meta"] = {"updated": datetime.datetime.now(jst).strftime("%Y-%m-%d %H:%M"),
                    "formatName": fmt_name,
                    "usageReplays": n_rep, "usageMinRating": args.usage_min_rating,
                    "decisions": meta.get("n_decisions"), "trainedOn": meta.get("trained_on"),
                    "minRating": meta.get("min_rating"), "pvOverlap": meta.get("pv_overlap"), "pvLead": meta.get("pv_lead")}
    os.makedirs(args.out, exist_ok=True)
    with open(os.path.join(args.out, "data.json"), "w", encoding="utf-8") as f:
        json.dump(data, f, ensure_ascii=False, separators=(",", ":"))
    if not args.skip_models:
        # 説明に使うのは battle(行動)と bring(選出)だけ
        models = {k: compact_model(os.path.join(args.models, k + ".txt")) for k in ("battle", "bring", "lead")}
        strip_internal(models["lead"])
        if rlq:
            models["q"] = strip_internal(rlq["model"])
        if pickm:
            models["pick"] = strip_internal(pickm["model"])
        if advm:
            models["adv"] = strip_internal(advm["model"])
        with open(os.path.join(args.out, "models.json"), "w", encoding="utf-8") as f:
            json.dump(models, f, separators=(",", ":"))
    missing = [s["en"] for s in species.values() if s["ja"] == s["en"]]
    print(f"ポケモン {len(species)} / 技 {len(moves)} / 日本語名が見つからず英語のまま: {len(missing)} {missing[:10]}")
    print("技で英語のまま:", [m["en"] for m in moves.values() if m["ja"] == m["en"]][:10])


if __name__ == "__main__":
    main()
