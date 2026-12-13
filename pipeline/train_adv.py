"""行動の差のモデルを学ぶ(ロールアウトの記録から)。

selfplay/run.js rollout は、試合の途中の場面で止まり、候補の行動それぞれから最後まで打って
「その行動を選んだときの勝った割合」を測る(同じ回はどの候補も同じ乱数)。ここでは、候補の特徴量から
「候補の平均と比べて、どれだけ勝ちやすいか」(_adv)を当てるモデルを学ぶ。

選んだ行動だけを記録する勝率モデル(train_q.py)と違い、同じ場面の候補どうしを比べたデータなので、
「この場面だと、この行動がよい」を直接学べる。

検証: 学習に使っていない場面で、今の方針の点数 + w × このモデル で選んだときの、測った勝ちやすさ(_val)が、
今の方針の点数だけで選んだときより上がるか(w をいくつか試す)。

  python train_adv.py --data data/rl/roll --out data/rl/adv_new.json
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

AUX = ["_val", "_adv", "_dec", "_nc", "_k", "_chosen", "_forced", "_score"]
CAT = ["my_species", "op_species", "mv_id", "sw_species"]


def load(folder, max_files):
    metas = sorted(glob.glob(os.path.join(folder, "*.json")), reverse=True)[:max_files]
    target, parts = None, []
    for m in metas:
        meta = json.load(open(m, encoding="utf-8"))
        cols = meta["cols"]
        if not all(c in cols for c in AUX):
            continue
        if target is None:
            target = [c for c in cols if c not in AUX]
        X = np.fromfile(m[:-5] + ".bin", dtype=np.float32).reshape(meta["rows"], len(cols))
        idx = {c: j for j, c in enumerate(cols)}
        F = np.full((len(X), len(target)), np.nan, dtype=np.float32)
        for j, c in enumerate(target):
            if c in idx:
                F[:, j] = X[:, idx[c]]
        aux = {c: X[:, idx[c]] for c in AUX}
        tag = os.path.basename(m)[:-5]
        # 場面の番号はファイルごとなので、ファイル名と合わせて一意にする
        key = np.array([int(hashlib.md5(f"{tag}-{int(d)}".encode()).hexdigest()[:8], 16) for d in aux["_dec"]], dtype=np.int64)
        parts.append((F, aux, key))
    if not parts:
        raise SystemExit("ロールアウトの記録がありません: " + folder)
    F = np.vstack([p[0] for p in parts])
    aux = {c: np.concatenate([p[1][c] for p in parts]) for c in AUX}
    key = np.concatenate([p[2] for p in parts])
    return target, F, aux, key


def choose_eval(key, val, score, pred, chosen, ws):
    """場面ごとに、点数 + w×予測 で選んだ候補の、測った勝ちやすさの平均(場面の平均)"""
    order = np.argsort(key, kind="stable")
    k, v, s, p, ch = key[order], val[order], score[order], pred[order], chosen[order]
    starts = np.flatnonzero(np.r_[True, k[1:] != k[:-1]])
    ends = np.r_[starts[1:], len(k)]
    out = {}
    for w in ws:
        tot = 0.0
        for a, b in zip(starts, ends):
            j = a + int(np.argmax(s[a:b] + w * p[a:b]))
            tot += v[j]
        out[w] = float(tot / len(starts))
    # 参考: いちばんよい候補を必ず選べたとき・実際に選んだ候補(探索のぶれを含む)
    best = float(np.mean([v[a:b].max() for a, b in zip(starts, ends)]))
    picked = float(np.mean([v[a:b][ch[a:b] == 1].mean() if (ch[a:b] == 1).any() else v[a:b].mean() for a, b in zip(starts, ends)]))
    return out, best, picked, len(starts)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/rl/roll")
    ap.add_argument("--out", default="data/rl/adv_new.json")
    ap.add_argument("--max-files", type=int, default=60)
    ap.add_argument("--leaves", type=int, default=15)
    ap.add_argument("--min-leaf", type=int, default=80)
    ap.add_argument("--lr", type=float, default=0.03)
    ap.add_argument("--rounds", type=int, default=800)
    args = ap.parse_args()
    t0 = time.time()
    cols, X, aux, key = load(args.data, args.max_files)
    y = aux["_adv"]
    # 候補どうしで差がない場面(どれを選んでも勝つ・負ける)は、学ぶことが少ないので重みを下げる
    order = np.argsort(key, kind="stable")
    k_sorted = key[order]
    starts = np.flatnonzero(np.r_[True, k_sorted[1:] != k_sorted[:-1]])
    spread = np.zeros(len(key), dtype=np.float32)
    ends = np.r_[starts[1:], len(k_sorted)]
    for a, b in zip(starts, ends):
        idx = order[a:b]
        spread[idx] = aux["_val"][idx].max() - aux["_val"][idx].min()
    w = np.where(spread > 0, 1.0, 0.3).astype(np.float32)
    val = key % 5 == 0
    cat = [cols.index(c) for c in CAT if c in cols]
    n_dec = len(np.unique(key))
    print(f"記録 {len(y)} 行・{n_dec} 場面(検証 {len(np.unique(key[val]))} 場面)/ 差のある場面 {float(np.mean(spread[order][starts] > 0)):.0%} / 読み込み {time.time() - t0:.0f}秒", flush=True)
    params = dict(objective="regression", learning_rate=args.lr, num_leaves=args.leaves, min_data_in_leaf=args.min_leaf,
                  feature_fraction=0.7, bagging_fraction=0.8, bagging_freq=1, lambda_l2=5.0, cat_smooth=20, max_cat_to_onehot=8,
                  min_data_per_group=50, verbose=-1, num_threads=os.cpu_count() or 2)
    dtr = lgb.Dataset(X[~val], y[~val], weight=w[~val], categorical_feature=cat, feature_name=cols, free_raw_data=False)
    dva = lgb.Dataset(X[val], y[val], weight=w[val], categorical_feature=cat, feature_name=cols, reference=dtr, free_raw_data=False)
    b = lgb.train(params, dtr, num_boost_round=args.rounds, valid_sets=[dva], callbacks=[lgb.early_stopping(50, verbose=False)])
    pv = b.predict(X[val], num_iteration=b.best_iteration)
    yv = y[val]
    mse0 = float(np.average(yv.astype(np.float64) ** 2, weights=w[val]))
    mse = float(np.average((yv - pv) ** 2, weights=w[val]))
    corr = float(np.corrcoef(yv, pv)[0, 1]) if len(yv) > 2 and np.std(pv) > 0 else 0.0
    # 予測は場面の中の平均との差として使う(アプリでもそう使う)
    kv = key[val]
    pv_c = pv.copy()
    for d in np.unique(kv):
        m = kv == d
        pv_c[m] -= pv_c[m].mean()
    ws = [0, 2, 4, 8, 16, 32, 64]
    ev, best, picked, nv = choose_eval(kv, aux["_val"][val], aux["_score"][val], pv_c, aux["_chosen"][val], ws)
    wbest = max(ws, key=lambda x: ev[x])
    print(f"検証: 二乗誤差 {mse:.4f}(何も当てないとき {mse0:.4f})・相関 {corr:.3f} / 木 {b.best_iteration}", flush=True)
    print("  点数 + w×予測 で選んだときの勝ちやすさ: " + " ".join(f"w{x}={ev[x]:.4f}" for x in ws) + f" / いちばんよい候補 {best:.4f} / 実際に選んだ候補 {picked:.4f}({nv} 場面)", flush=True)
    dump = b.dump_model(num_iteration=b.best_iteration)
    trees = []
    for t in dump["tree_info"]:
        nodes, leaves, cats = [], [], []
        root = compact_tree(t["tree_structure"], nodes, leaves, cats)
        trees.append({"r": root, "n": nodes, "l": leaves, "c": cats})
    model = {"trees": trees, "features": dump["feature_names"]}
    out = {"model": model, "cols": cols, "w": float(wbest), "train": {"rows": int(len(y)), "decisions": int(n_dec), "valDecisions": int(nv),
           "valMse": mse, "valMse0": mse0, "valCorr": corr, "bestIteration": int(b.best_iteration),
           "choose": {str(k): v for k, v in ev.items()}, "chooseBest": best, "choosePicked": picked, "wBest": float(wbest),
           "gain": float(ev[wbest] - ev[0]), "seconds": round(time.time() - t0, 1)}}
    os.makedirs(os.path.dirname(os.path.abspath(args.out)), exist_ok=True)
    with open(args.out, "w", encoding="utf-8") as f:
        json.dump(out, f, separators=(",", ":"))
    print(json.dumps(out["train"], ensure_ascii=False), flush=True)


if __name__ == "__main__":
    main()
