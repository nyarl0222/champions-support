"""Showdown の全プレイヤーの使用率(Smogon の月間統計, https://www.smogon.com/stats/)を取ってきて、アプリ用の形にする。

相手の想定(よく使われる持ち物・技・特性・能力ポイント、メガシンカの割合、型の候補)に使う。
上位勢に絞らない「全体」の数字(レートの重みなし = ファイル名の -0)。チーム全体の情報なので、持ち物や振り方は見えた分だけでなく実際のもの。
今のルールの統計がまだ出ていないとき(月の途中で始まったルールなど)は、1つ前のルールの統計を使う。

使い方:
  python tools/usage_stats.py --formats gen9championsbssregmd gen9championsbssregmc --cache data/replays/_usage
"""
import argparse
import datetime
import glob
import json
import os
import sys
import urllib.error
import urllib.request

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from pokeai.dex import to_id  # noqa: E402

URL = "https://www.smogon.com/stats/{month}/chaos/{fmt}-0.json"
UA = {"User-Agent": "champions-support (personal fan tool)"}


def months_back(n):
    d = datetime.date.today().replace(day=1)
    out = []
    for _ in range(n):
        out.append(d.strftime("%Y-%m"))
        d = (d - datetime.timedelta(days=1)).replace(day=1)
    return out


def fetch(formats, cache, months=3):
    """新しい月から順に、今のルール → 1つ前のルールの順で探す。見つかったファイルのパスを返す(なければ None)"""
    os.makedirs(cache, exist_ok=True)
    for month in months_back(months):
        for fmt in formats:
            if not fmt:
                continue
            path = os.path.join(cache, f"{month}-{fmt}-0.json")
            if os.path.exists(path):
                return path
            miss = path + ".missing"
            # 出ていなかった月は、1日たつまで聞き直さない
            if os.path.exists(miss) and (datetime.datetime.now().timestamp() - os.path.getmtime(miss)) < 86400:
                continue
            try:
                req = urllib.request.Request(URL.format(month=month, fmt=fmt), headers=UA)
                with urllib.request.urlopen(req, timeout=120) as r:
                    body = r.read()
                json.loads(body)
                with open(path, "wb") as f:
                    f.write(body)
                print(f"使用率の統計: {month} {fmt}")
                return path
            except urllib.error.HTTPError as e:
                if e.code == 404:
                    open(miss, "w").write("")
                    continue
                print("使用率の統計を取れませんでした:", e)
                return None
            except Exception as e:  # つながらない日は、保存してある統計かリプレイの集計を使う
                print("使用率の統計を取れませんでした:", type(e).__name__, e)
                olds = sorted(glob.glob(os.path.join(cache, "*-0.json")))
                return olds[-1] if olds else None
    return None


def top(d, k, ids=True):
    items = sorted(((to_id(a) if ids else a, v) for a, v in d.items() if v > 0), key=lambda x: -x[1])
    return [[a, round(v)] for a, v in items[:k]]


def spreads_of(d, k=5):
    out = []
    for s, v in sorted(d.items(), key=lambda x: -x[1])[:k]:
        try:
            nat, nums = s.split(":")
            out.append([to_id(nat), [int(x) for x in nums.split("/")], round(v)])
        except ValueError:
            continue
    return out


def convert(path, dex):
    """統計を、種族(メガシンカ前の姿)ごとの使用率 usage と、姿ごとの型 sets にする"""
    raw = json.load(open(path, encoding="utf-8"))
    info, data = raw["info"], raw["data"]
    by_base = {}
    for name, d in data.items():
        sid = to_id(name)
        s = dex.sp(sid)
        if not s:
            continue
        by_base.setdefault(s["baseSpecies"], []).append((sid, s, d))
    usage, sets = {}, {}
    for base, forms in by_base.items():
        n = sum(d["Raw count"] for _, _, d in forms)
        if n < 20:
            continue
        merged = {"Items": {}, "Moves": {}, "Abilities": {}}
        for _, _, d in forms:
            for key in merged:
                for a, v in d.get(key, {}).items():
                    merged[key][a] = merged[key].get(a, 0) + v
        usage[base] = {"n": round(n), "nItem": round(n), "items": top(merged["Items"], 6), "moves": top(merged["Moves"], 10),
                       "abil": top(merged["Abilities"], 3), "src": "stats"}
        out = []
        for sid, s, d in forms:
            c = d["Raw count"]
            if c < max(20, 0.02 * n):
                continue
            mega = sid if s.get("isMega") else None
            mv = top(d.get("Moves", {}), 10)
            if mega:
                key = "mega:" + sid
            else:
                phys = sum(v for m, v in mv if dex.mv(m) and dex.mv(m)["cat"] == "Physical")
                spec = sum(v for m, v in mv if dex.mv(m) and dex.mv(m)["cat"] == "Special")
                key = "support" if phys + spec == 0 else "phys" if phys >= 0.7 * (phys + spec) else "spec" if spec >= 0.7 * (phys + spec) else "mixed"
            out.append({"key": key, "mega": mega, "n": round(c), "moves": mv, "items": top(d.get("Items", {}), 5), "nItem": round(c),
                        "abil": top(d.get("Abilities", {}), 3), "nAbil": round(c), "spreads": spreads_of(d.get("Spreads", {})), "src": "stats"})
        if out:
            sets[base] = sorted(out, key=lambda x: -x["n"])
    month = os.path.basename(path)[:7]
    meta = {"month": month, "format": info.get("metagame"), "battles": info.get("number of battles")}
    return usage, sets, meta


if __name__ == "__main__":
    ap = argparse.ArgumentParser()
    ap.add_argument("--formats", nargs="+", required=True)
    ap.add_argument("--cache", default="data/replays/_usage")
    a = ap.parse_args()
    p = fetch(a.formats, a.cache)
    print(p or "見つかりませんでした")
