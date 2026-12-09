"""上位プレイヤーのリプレイを Pokémon Showdown から取得する。

例:
  python fetch_replays.py --format gen9championsbssregmd --min-rating 1100
  python fetch_replays.py --format gen9championsbssregmc --min-rating 1300 --max 2500

保存先: data/replays/<format>/<replay-id>.json
すでに保存済みのものは取り直さない。サーバーに負担をかけないよう、1件ごとに少し待つ。
"""
import argparse
import concurrent.futures
import json
import os
import time
import urllib.request

SEARCH = "https://replay.pokemonshowdown.com/search.json?format={fmt}&sort=rating&page={page}"
REPLAY = "https://replay.pokemonshowdown.com/{rid}.json"
UA = {"User-Agent": "pokeai-imitation (personal research)"}


def get_json(url, tries=3):
    for i in range(tries):
        try:
            req = urllib.request.Request(url, headers=UA)
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read().decode("utf-8"))
        except Exception as e:  # 一時的なエラーは少し待って再試行
            if i == tries - 1:
                raise
            time.sleep(2 + i * 3)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--format", default="gen9championsbssregmd")
    ap.add_argument("--min-rating", type=int, default=1100, help="この値より低いレートのリプレイに来たら止める")
    ap.add_argument("--max", type=int, default=3000, help="最大件数")
    ap.add_argument("--delay", type=float, default=0.25, help="1リクエストごとの待ち時間(秒)")
    ap.add_argument("--workers", type=int, default=2, help="同時に取得する数(多くしすぎないこと)")
    ap.add_argument("--out", default="data/replays")
    args = ap.parse_args()

    outdir = os.path.join(args.out, args.format)
    os.makedirs(outdir, exist_ok=True)
    ids = []
    page = 1
    while len(ids) < args.max:
        try:
            res = get_json(SEARCH.format(fmt=args.format, page=page))
        except Exception as e:
            # 検索が止まっても、そこまでに見つけた分と保存済みの分で続ける
            print(f"検索 {page} ページ目で失敗したので、ここまでの分で続けます: {e}")
            break
        time.sleep(args.delay)
        if not res:
            break
        stop = False
        for r in res[:50]:  # 51件目は「次のページあり」の目印
            if r.get("private"):
                continue
            if (r.get("rating") or 0) < args.min_rating:
                stop = True
                break
            ids.append(r["id"])
        if stop or len(res) < 51:
            break
        page += 1
    ids = ids[: args.max]
    print(f"{args.format}: 対象 {len(ids)} 件 (検索 {page} ページ)")

    todo = [rid for rid in ids if not os.path.exists(os.path.join(outdir, rid + ".json"))]

    def fetch_one(rid):
        try:
            d = get_json(REPLAY.format(rid=rid))
        except Exception as e:
            print("取得失敗", rid, e)
            return 0
        with open(os.path.join(outdir, rid + ".json"), "w", encoding="utf-8") as f:
            json.dump({k: d.get(k) for k in ("id", "format", "formatid", "players", "rating", "uploadtime", "log")}, f, ensure_ascii=False)
        time.sleep(args.delay)
        return 1

    got = 0
    with concurrent.futures.ThreadPoolExecutor(max_workers=max(1, args.workers)) as ex:
        for r in ex.map(fetch_one, todo):
            got += r
            if got and got % 200 == 0 and r:
                print(f"  {got} 件保存")
    print(f"新規保存 {got} 件 → {outdir}")


if __name__ == "__main__":
    main()
