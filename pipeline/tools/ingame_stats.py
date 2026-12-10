"""ポケモンチャンピオンズのゲーム内の「バトルデータ」(ランクバトルのシングル・今のシーズン)を取ってきて、アプリ用の形にする。

ゲームの画面のバトルデータ(技・持ち物・性格・能力ポイント・特性の割合と、よく使われる順)を、
ファンサイト pokemonbattledata.pages.dev が毎日まとめて公開しているもの(JSON・ブラウザからも使える)を使う。
相手の想定(よく使われる持ち物・技・振り方、メガシンカの割合、型の候補)のいちばんの元にする。

ゲームのデータは種族ごとの合計(メガシンカする型としない型が分かれていない)なので、
メガシンカの割合はメガストーンを持たせている割合から出し、型ごとの技の分かれ方は
Showdownの統計か対戦の記録(リプレイ)の形を借りる。

使い方:
  python tools/ingame_stats.py --cache data/replays/_usage
"""
import argparse
import glob
import json
import os
import sys
import time
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from pokeai.dex import to_id  # noqa: E402

BASE = "https://pokemonbattledata.pages.dev"
UA = {"User-Agent": "champions-support (personal fan tool; daily)"}
SOURCE_NAME = "ゲーム内のバトルデータ(pokemonbattledata.pages.dev)"
STATS = ["hp", "atk", "def", "spa", "spd", "spe"]
STAT_EN = {"HP": "hp", "Attack": "atk", "Defense": "def", "Sp. Atk": "spa", "Sp. Def": "spd", "Speed": "spe"}


def get(url):
    req = urllib.request.Request(url, headers=UA)
    with urllib.request.urlopen(req, timeout=60) as r:
        return json.loads(r.read())


def fetch(cache, fmt="Singles", season="Current", top=160, delay=0.15):
    """よく使われる順の上から top 種類のバトルデータを取る。同じ版(dataVersion)を取ってあれば取り直さない"""
    os.makedirs(cache, exist_ok=True)
    try:
        rk = get(f"{BASE}/api/rankings?format={fmt}&season={season}&limit=400")
    except Exception as e:  # つながらない日は、取ってある中でいちばん新しいもの
        print("ゲームのバトルデータを取れませんでした:", type(e).__name__, e)
        olds = sorted(glob.glob(os.path.join(cache, f"ingame-{fmt}-*.json")))
        return olds[-1] if olds else None
    path = os.path.join(cache, f"ingame-{fmt}-{rk['dataVersion']}.json")
    if os.path.exists(path):
        return path
    out = {"dataVersion": rk["dataVersion"], "generatedAt": rk.get("generatedAt"), "format": fmt, "season": season, "pokemon": []}
    for r in rk["rankings"][:top]:
        try:
            b = get(f"{BASE}/api/battle/{fmt}/{r['slug']}?days=1")  # いちばん新しい日の分(シーズン名と日付つき)
            day = (b.get("daily") or [None])[0]
            if not day or not day.get("rows"):
                cur = get(f"{BASE}/api/battle/{fmt}/{r['slug']}")
                day = {"season": cur.get("season"), "date": cur.get("date"), "rows": cur.get("rows", [])}
        except Exception as e:
            print("  取れませんでした:", r["name"], type(e).__name__)
            continue
        out["pokemon"].append({"position": r["position"], "name": r["name"], "showdownId": r.get("showdownId") or r["slug"],
                               "season": day.get("season"), "date": day.get("date"), "rows": day.get("rows", [])})
        time.sleep(delay)
    if not out["pokemon"]:
        return None
    seasons = [p["season"] for p in out["pokemon"] if p.get("season")]
    out["seasonName"] = max(set(seasons), key=seasons.count) if seasons else None
    dates = [p["date"] for p in out["pokemon"] if p.get("date")]
    out["date"] = max(set(dates), key=dates.count) if dates else None
    with open(path, "w", encoding="utf-8") as f:
        json.dump(out, f, ensure_ascii=False)
    for old in sorted(glob.glob(os.path.join(cache, f"ingame-{fmt}-*.json")))[:-3]:
        os.remove(old)
    print(f"ゲームのバトルデータ: {fmt} {len(out['pokemon'])}種類 (版 {rk['dataVersion']})")
    return path


def _cat_of(dex, moves):
    phys = sum(w for m, w in moves if dex.mv(m) and dex.mv(m)["cat"] == "Physical")
    spec = sum(w for m, w in moves if dex.mv(m) and dex.mv(m)["cat"] == "Special")
    if phys + spec == 0:
        return "support"
    return "phys" if phys >= 0.7 * (phys + spec) else "spec" if spec >= 0.7 * (phys + spec) else "mixed"


def convert(path, dex, natures, other_sets, item_mega):
    """ゲームのバトルデータを、種族ごとの使用率 usage と型 sets にする。
    natures: アプリの性格の表(id -> {plus, minus})。other_sets: Showdownの統計・リプレイから作った型(技の分かれ方を借りる)
    item_mega: 持ち物 -> メガシンカ先の姿のリスト"""
    raw = json.load(open(path, encoding="utf-8"))
    usage, sets = {}, {}
    for p in raw["pokemon"]:
        sid = to_id(p["showdownId"])
        s = dex.sp(sid)
        if not s:
            continue
        base = s["baseSpecies"]
        n = round(100000 / p["position"])  # 種類ごとの使用率は出ていないので、よく使われる順から重みを作る
        cat = {}
        for r in p["rows"]:
            cat.setdefault(r["category"], []).append(r)
        pct = lambda r: float(r.get("percentage_value") or 0) / 100
        moves = [[to_id(r["name"]), pct(r)] for r in cat.get("move", []) if pct(r) > 0]
        items = [[to_id(r["name"]), pct(r)] for r in cat.get("held_item", []) if pct(r) > 0]
        abil = [[to_id(r["name"]), pct(r)] for r in cat.get("ability", []) if pct(r) > 0]
        nats = [[to_id(r["name"]), pct(r)] for r in cat.get("stat_alignment", []) if pct(r) > 0]
        spreads = []
        for r in cat.get("stat_points", []):
            try:
                v = [int(r[k] or 0) for k in ("hp_points", "attack_points", "defense_points", "sp_atk_points", "sp_def_points", "speed_points")]
            except (TypeError, ValueError):
                continue
            if pct(r) > 0:
                spreads.append([v, pct(r)])
        if not moves:
            continue
        cnt = lambda lst, k: [[a, round(w * n)] for a, w in lst[:k]]
        usage[base] = {"n": n, "nItem": n, "items": cnt(items, 6), "moves": cnt(moves, 10), "abil": cnt(abil, 3), "src": "ingame", "rank": p["position"]}

        # ---- 型: メガストーンごとのメガシンカの型 + メガシンカしない型 ----
        stones = []
        for it, w in items:
            meg = item_mega.get(it) or []
            to = next((x for x in meg if (dex.sp(x) or {}).get("baseSpecies") == base), None)
            if to and w >= 0.02:
                stones.append((it, to, w))
        p_mega = sum(w for _, _, w in stones)
        others = other_sets.get(base, [])

        def spreads_for(kind, body, k_n):
            # その型に合う振り方(物理なら A>=C、特殊なら C>A)と、いちばん多い合う性格
            off = None
            if kind == "phys":
                off = "atk"
            elif kind == "spec":
                off = "spa"
            elif body:
                off = "atk" if body["bs"]["atk"] >= body["bs"]["spa"] else "spa"
            ok = [(v, w) for v, w in spreads if off is None or (v[1] >= v[3] if off == "atk" else v[3] > v[1])]
            ok = ok or spreads
            tot = sum(w for _, w in ok) or 1
            out = []
            for v, w in ok[:5]:
                sp = dict(zip(STATS, v))
                good = [(nat, nw) for nat, nw in nats if nat in natures and (not natures[nat].get("minus") or sp.get(natures[nat]["minus"], 0) == 0)]
                best = next((nat for nat, _ in good if natures[nat].get("plus") and sp.get(natures[nat]["plus"], 0) > 0), None) or (good[0][0] if good else (nats[0][0] if nats else "serious"))
                out.append([best, v, max(1, round(w / tot * k_n))])
            return out

        arche = []
        for it, to, w in stones:
            ref = next((k for k in others if k.get("mega") == to), None)
            body = dex.sp(to)
            if ref:
                mv = [[m, c / ref["n"]] for m, c in ref["moves"]]
            else:  # 形を借りられないときは、メガシンカ後の姿に合う技だけ(物理/特殊)
                off = "Physical" if body["bs"]["atk"] >= body["bs"]["spa"] else "Special"
                mv = [[m, f] for m, f in moves if dex.mv(m) and dex.mv(m)["cat"] in (off, "Status")]
            k_n = max(1, round(w * n))
            kind = "phys" if body["bs"]["atk"] >= body["bs"]["spa"] else "spec"
            arche.append({"key": "mega:" + to, "mega": to, "n": k_n, "moves": [[m, round(f * k_n)] for m, f in mv[:10]],
                          "items": [[it, k_n]], "nItem": k_n, "abil": [[to_id(body["abilities"][0]), k_n]] if body.get("abilities") else [], "nAbil": k_n,
                          "spreads": spreads_for(kind, body, k_n), "src": "ingame"})
        w_non = max(0.0, 1 - p_mega)
        if w_non >= 0.03:
            non_items = [[it, w] for it, w in items if not any(it == x for x, _, _ in stones)]
            tot_i = sum(w for _, w in non_items) or 1
            refs = [k for k in others if not k.get("mega")]
            if refs:
                tot_r = sum(k["n"] for k in refs)
                parts = [(k["key"], k["n"] / tot_r, [[m, c / k["n"]] for m, c in k["moves"]]) for k in refs]
            else:
                parts = [(_cat_of(dex, moves), 1.0, moves)]
            for key, share, mv in parts:
                k_n = max(1, round(w_non * share * n))
                if k_n < 0.03 * n:
                    continue
                arche.append({"key": key, "mega": None, "n": k_n, "moves": [[m, round(f * k_n)] for m, f in mv[:10]],
                              "items": [[it, round(w / tot_i * k_n)] for it, w in non_items[:5]], "nItem": k_n,
                              "abil": [[a, round(w * k_n)] for a, w in abil[:3]], "nAbil": k_n, "spreads": spreads_for(key, s, k_n), "src": "ingame"})
        if arche:
            sets[base] = sorted(arche, key=lambda x: -x["n"])
    meta = {"kind": "ingame", "format": raw.get("format"), "season": raw.get("seasonName") or raw.get("season"), "date": raw.get("date"), "dataVersion": raw.get("dataVersion"),
            "generatedAt": raw.get("generatedAt"), "species": len(usage), "source": SOURCE_NAME}
    return usage, sets, meta


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--cache", default="data/replays/_usage")
    ap.add_argument("--top", type=int, default=160)
    a = ap.parse_args()
    print(fetch(a.cache, top=a.top) or "取れませんでした")
