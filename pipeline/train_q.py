"""自己対戦の記録から「この場面でこの行動を選んだら、最後に勝てたか」を学ぶ(勝率モデル, LightGBM)。

例:
  python train_q.py --buffer data/rl/buffer --out data/rl/q_new.json
入力: selfplay/run.js play が書き出した *.bin / *.json(選んだ行動の特徴量と、その試合の勝ち負け)
出力: アプリの models.json に入れられる形の勝率モデル(--out)と、その成績(--out の .meta.json)

新しい記録ほど重く扱う(方針が変わると、同じ行動でも勝ちやすさが変わるため)。
検証用に、試合単位で1割を分けておき、その試合で勝ち負けをどれだけ当てられたか(logloss・AUC)を出す。
"""
import argparse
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

AUX = ["_win", "_battle", "_turn", "_nc", "_p", "_forced", "_pol"]
CAT = ["my_species", "op_species", "mv_id", "sw_species"]


def auc(y, s):
    order = np.argsort(s)
    ranks = np.empty(len(s))
    ranks[order] = np.arange(1, len(s) + 1)
    pos = y == 1
    n1, n0 = pos.sum(), (~pos).sum()
    if n1 == 0 or n0 == 0:
        return float("nan")
    return float((ranks[pos].sum() - n1 * (n1 + 1) / 2) / (n1 * n0))


def logloss(y, p):
    p = np.clip(p, 1e-6, 1 - 1e-6)
    return float(-np.mean(y * np.log(p) + (1 - y) * np.log(1 - p)))


def load_buffer(folder, max_rows, decay):
    metas = sorted(glob.glob(os.path.join(folder, "*.json")))
    # 新しい順(ファイル名の先頭は日時)
    groups = {}
    for m in metas:
        tag = os.path.basename(m).rsplit("-w", 1)[0]
        groups.setdefault(tag, []).append(m)
    tags = sorted(groups, reverse=True)
    target = None
    parts, used = [], 0
    for age, tag in enumerate(tags):
        for m in groups[tag]:
            meta = json.load(open(m, encoding="utf-8"))
            cols = meta["cols"]
            if target is None:
                target = [c for c in cols if c not in AUX]
            X = np.fromfile(m[:-5] + ".bin", dtype=np.float32).reshape(meta["rows"], len(cols))
            idx = {c: j for j, c in enumerate(cols)}
            F = np.full((len(X), len(target)), np.nan, dtype=np.float32)
            for j, c in enumerate(target):
                if c in idx:
                    F[:, j] = X[:, idx[c]]
            aux = {c: X[:, idx[c]] for c in AUX}
            key = np.array([int(hashlib.md5(f"{tag}-{int(b)}".encode()).hexdigest()[:8], 16) for b in aux["_battle"] // 2], dtype=np.int64)
            parts.append((F, aux, np.full(len(X), decay ** age, dtype=np.float32), key))
            used += len(X)
        if used >= max_rows:
            break
    if not parts:
        raise SystemExit("記録がありません: " + folder)
    F = np.vstack([p[0] for p in parts])
    aux = {c: np.concatenate([p[1][c] for p in parts]) for c in AUX}
    w = np.concatenate([p[2] for p in parts])
    key = np.concatenate([p[3] for p in parts])
    return target, F, aux, w, key, tags[:len(set(t for t in tags))]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--buffer", default="data/rl/buffer")
    ap.add_argument("--out", default="data/rl/q_new.json")
    ap.add_argument("--max-rows", type=int, default=2_500_000, help="新しい記録からこの行数まで使う")
    ap.add_argument("--decay", type=float, default=0.8, help="1回前の自己対戦の記録の重み(2回前はこの2乗)")
    ap.add_argument("--leaves", type=int, default=31)
    ap.add_argument("--lr", type=float, default=0.05)
    ap.add_argument("--rounds", type=int, default=700)
    ap.add_argument("--min-leaf", type=int, default=300)
    ap.add_argument("--w", type=float, default=1.0, help="アプリで点数に足すときの重み(あとで対戦して決め直す)")
    args = ap.parse_args()

    t0 = time.time()
    cols, X, aux, w, key, tags = load_buffer(args.buffer, args.max_rows, args.decay)
    y = aux["_win"]
    keep = (y == 0) | (y == 1)  # 引き分け(決着がつかなかった試合)は使わない
    X, y, w, key = X[keep], y[keep], w[keep], key[keep]
    val = key % 10 == 0
    cat = [cols.index(c) for c in CAT if c in cols]
    print(f"記録 {len(y)} 行(検証 {val.sum()} 行)/ 特徴量 {len(cols)} / 読み込み {time.time() - t0:.0f}秒")
    params = dict(objective="binary", learning_rate=args.lr, num_leaves=args.leaves, min_data_in_leaf=args.min_leaf,
                  feature_fraction=0.7, bagging_fraction=0.8, bagging_freq=1, lambda_l2=3.0, cat_smooth=20, max_cat_to_onehot=8,
                  min_data_per_group=100, verbose=-1, num_threads=os.cpu_count() or 2)
    dtr = lgb.Dataset(X[~val], y[~val], weight=w[~val], categorical_feature=cat, feature_name=cols, free_raw_data=False)
    dva = lgb.Dataset(X[val], y[val], categorical_feature=cat, feature_name=cols, reference=dtr, free_raw_data=False)
    b = lgb.train(params, dtr, num_boost_round=args.rounds, valid_sets=[dva], callbacks=[lgb.early_stopping(40, verbose=False)])
    pv = b.predict(X[val], num_iteration=b.best_iteration)
    base = float(np.average(y[~val], weights=w[~val]))
    res = {"rows": int(len(y)), "valRows": int(val.sum()), "valLogloss": logloss(y[val], pv), "valLoglossConst": logloss(y[val], np.full(val.sum(), base)),
           "valAuc": auc(y[val], pv), "bestIteration": int(b.best_iteration), "shards": len(tags), "seconds": round(time.time() - t0)}
    print(json.dumps(res, ensure_ascii=False))
    imp = sorted(zip(b.feature_importance("gain"), cols), reverse=True)[:10]
    print("  よく使われた手がかり:", ", ".join(c for _, c in imp))
    d = b.dump_model(num_iteration=b.best_iteration)
    trees = []
    for t in d["tree_info"]:
        nodes, leaves, cats = [], [], []
        root = compact_tree(t["tree_structure"], nodes, leaves, cats)
        trees.append({"r": root, "n": nodes, "l": leaves, "c": cats})
    out = {"model": {"trees": trees, "features": d["feature_names"]}, "cols": cols, "w": args.w, "train": res}
    os.makedirs(os.path.dirname(args.out) or ".", exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print("保存:", args.out, f"{os.path.getsize(args.out) / 1e6:.1f}MB")


if __name__ == "__main__":
    main()
