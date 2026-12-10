"""選出の勝率モデル(このパーティ専用): 自分のパーティから選んだ3匹と先発、相手の6匹から、自己対戦で勝てたかを学ぶ(LightGBM)。

例:
  python train_pick.py --data data/rl/pick --out ../status/rl/pick.json
入力: selfplay/pickdata.js の出力(*.jsonl と *.json)。パーティ(種族・持ち物・技)がいちばん新しいものと同じ記録だけを使う
出力: アプリの models.json に入れられる形のモデルと、特徴量の列・パーティ(--out)

特徴量: 選んだ3匹(in_0〜in_5)、先発(lead_0〜lead_5)、相手の6匹にいるポケモン(op_<種族>)。
相手のパーティ単位で2割を検証に分けて、勝ち負けの当たり具合(logloss・AUC)を出す。
"""
import argparse
import collections
import glob
import hashlib
import json
import os
import sys
import time

import lightgbm as lgb
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "tools"))
from build_app_data import compact_tree  # noqa: E402
from train_q import auc, logloss  # noqa: E402


def team_key(team):
    return json.dumps(sorted([t["species"], t["item"], sorted(t["moves"])] for t in team))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/rl/pick")
    ap.add_argument("--out", default="../status/rl/pick.json")
    ap.add_argument("--min-op", type=int, default=15, help="相手のポケモンを特徴量にする最低の出現回数")
    ap.add_argument("--max-files", type=int, default=12, help="新しい記録からこの数まで使う")
    ap.add_argument("--pairs", type=int, default=0, help="1: 選んだ2匹の組み合わせ(pair_a_b)も特徴量にする(試したところ検証の当たりが下がったので、ふだんは使わない)")
    ap.add_argument("--leaves", type=int, default=15)
    ap.add_argument("--min-leaf", type=int, default=60)
    ap.add_argument("--ff", type=float, default=0.8)
    ap.add_argument("--lr", type=float, default=0.05)
    args = ap.parse_args()
    t0 = time.time()
    metas = sorted(glob.glob(os.path.join(args.data, "*.json")), key=os.path.getmtime, reverse=True)
    if not metas:
        raise SystemExit("記録がありません: " + args.data)
    newest = json.load(open(metas[0], encoding="utf-8"))
    team, key = newest["team"], team_key(newest["team"])
    rows = []
    used = 0
    for m in metas[: args.max_files]:
        meta = json.load(open(m, encoding="utf-8"))
        if team_key(meta["team"]) != key:
            continue  # パーティが変わる前の記録は使わない
        # 並びが違っても同じパーティなら、種族で番号を合わせる
        idx = [next(i for i, t in enumerate(team) if t["species"] == x["species"]) for x in meta["team"]]
        for ln in open(m[:-5] + ".jsonl", encoding="utf-8"):
            if ln.strip():
                r = json.loads(ln)
                r["pick"] = [idx[i] for i in r["pick"]]
                rows.append(r)
        used += 1
    cnt = collections.Counter(s for r in rows for s in set(r["op"]))
    vocab = sorted(s for s, c in cnt.items() if c >= args.min_op)
    pairs = [(a, b) for a in range(6) for b in range(a + 1, 6)] if args.pairs else []
    cols = [f"in_{i}" for i in range(6)] + [f"lead_{i}" for i in range(6)] + [f"pair_{a}_{b}" for a, b in pairs] + [f"op_{s}" for s in vocab]
    ci = {c: j for j, c in enumerate(cols)}
    X = np.zeros((len(rows), len(cols)), dtype=np.float32)
    y = np.zeros(len(rows), dtype=np.float32)
    val = np.zeros(len(rows), dtype=bool)
    for k, r in enumerate(rows):
        for i in r["pick"]:
            X[k, ci[f"in_{i}"]] = 1
        X[k, ci[f"lead_{r['pick'][0]}"]] = 1
        for a, b2 in pairs:
            if a in r["pick"] and b2 in r["pick"]:
                X[k, ci[f"pair_{a}_{b2}"]] = 1
        for s in set(r["op"]):
            if f"op_{s}" in ci:
                X[k, ci[f"op_{s}"]] = 1
        y[k] = r["win"]
        val[k] = int(hashlib.md5(",".join(sorted(r["op"])).encode()).hexdigest()[:8], 16) % 5 == 0
    print(f"記録 {len(rows)}戦(ファイル {used})/ 相手のポケモン {len(vocab)}種類 / 検証 {val.sum()}戦")
    params = dict(objective="binary", learning_rate=args.lr, num_leaves=args.leaves, min_data_in_leaf=args.min_leaf, feature_fraction=args.ff,
                  bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, verbose=-1, num_threads=os.cpu_count() or 2)
    dtr = lgb.Dataset(X[~val], y[~val], feature_name=cols)
    dva = lgb.Dataset(X[val], y[val], feature_name=cols, reference=dtr)
    b = lgb.train(params, dtr, num_boost_round=1500, valid_sets=[dva], callbacks=[lgb.early_stopping(80, verbose=False)])
    pv = b.predict(X[val], num_iteration=b.best_iteration)
    base = float(y[~val].mean())
    res = {"games": int(len(rows)), "valGames": int(val.sum()), "valLogloss": logloss(y[val], pv), "valLoglossConst": logloss(y[val], np.full(val.sum(), base)),
           "valAuc": auc(y[val], pv), "bestIteration": int(b.best_iteration), "winRate": base, "seconds": round(time.time() - t0)}
    print(json.dumps(res, ensure_ascii=False))
    d = b.dump_model(num_iteration=b.best_iteration)
    trees = []
    for t in d["tree_info"]:
        nodes, leaves, cats = [], [], []
        root = compact_tree(t["tree_structure"], nodes, leaves, cats)
        trees.append({"r": root, "n": nodes, "l": leaves, "c": cats})
    out = {"model": {"trees": trees, "features": d["feature_names"]}, "cols": cols, "team": team, "teamFile": newest.get("teamFile"),
           "oneMega": newest.get("oneMega", True), "train": res}
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("保存:", args.out, f"{os.path.getsize(args.out) / 1e3:.0f}KB")


if __name__ == "__main__":
    main()
