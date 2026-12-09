"""上位プレイヤーの選択をまねるモデルを学習する(LightGBM)。

例:
  python train.py
出力: models/battle.txt, models/bring.txt, models/lead.txt, models/meta.json
検証用に分けておいたリプレイで「上位プレイヤーと同じ行動を選べた割合」を表示する。
"""
import argparse
import json
import os

import lightgbm as lgb
import numpy as np

CAT_BATTLE = ["my_species", "op_species", "mv_id", "sw_species"]
CAT_PV = ["pv_species"]


def group_sizes(g):
    _, idx, counts = np.unique(g, return_index=True, return_counts=True)
    order = np.argsort(idx)
    return counts[order]


def top1(scores, y, g):
    hit = n = 0
    start = 0
    for size in group_sizes(g):
        s, t = scores[start:start + size], y[start:start + size]
        n += 1
        ok = int(np.argmax(s) == np.argmax(t))
        hit += ok
        start += size
    return hit / max(n, 1), n


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", default="data/dataset.npz")
    ap.add_argument("--out", default="models")
    ap.add_argument("--rounds", type=int, default=1500)
    ap.add_argument("--no-calc", action="store_true", help="計算の特徴量を使わない(比べるとき用)")
    ap.add_argument("--leaves", type=int, default=255)
    ap.add_argument("--lr", type=float, default=0.03)
    ap.add_argument("--min-leaf", type=int, default=100)
    ap.add_argument("--ff", type=float, default=0.5, help="feature_fraction")
    ap.add_argument("--pv-leaves", type=int, default=31)
    ap.add_argument("--pv-lr", type=float, default=0.08)
    ap.add_argument("--no-pv-calc", action="store_true", help="選出の相性計算を使わない(比べるとき用)")
    args = ap.parse_args()

    D = np.load(args.data)
    meta = json.load(open(os.path.splitext(args.data)[0] + "_meta.json", encoding="utf-8"))
    bcols, pcols = meta["battle_cols"], meta["pv_cols"]
    os.makedirs(args.out, exist_ok=True)

    # ---------------- 行動(技・交代) ----------------
    X, y, g, w, val = D["battle_X"], D["battle_y"], D["battle_g"], D["battle_w"], D["battle_val"]
    br = D["battle_r"] if "battle_r" in D.files else np.full(len(y), 9999)
    # 正確なダメージ計算の特徴量(tools/calc_features.js)があれば足す
    cf_path = os.path.join(os.path.dirname(args.data) or ".", "calcfeat.bin")
    if os.path.exists(cf_path) and not args.no_calc:
        cm = json.load(open(cf_path.replace(".bin", "_meta.json"), encoding="utf-8"))
        CF = np.fromfile(cf_path, dtype=np.float32).reshape(cm["rows"], len(cm["cols"]))
        if CF.shape[0] == X.shape[0]:
            X = np.hstack([X, CF])
            bcols = bcols + cm["cols"]
            print(f"計算の特徴量 {len(cm['cols'])} 個を使います")
        else:
            print("計算の特徴量の行数が合わないので使いません", CF.shape[0], X.shape[0])
    tr = ~val
    params = dict(objective="lambdarank", learning_rate=args.lr, num_leaves=args.leaves, min_data_in_leaf=args.min_leaf,
                  feature_fraction=args.ff, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
                  cat_smooth=20, min_data_per_group=30, max_cat_to_onehot=8, verbose=-1,
                  lambdarank_truncation_level=3, eval_at=[1])
    cat_idx = [bcols.index(c) for c in CAT_BATTLE]
    # 重み: レートが高いプレイヤーの場面ほど重く扱う(行ごとの重みはグループ内で平均される)
    dtr = lgb.Dataset(X[tr], y[tr], group=group_sizes(g[tr]), weight=w[tr], categorical_feature=cat_idx,
                      feature_name=bcols, free_raw_data=False)
    dva = lgb.Dataset(X[val], y[val], group=group_sizes(g[val]), categorical_feature=cat_idx,
                      feature_name=bcols, reference=dtr, free_raw_data=False)
    booster = lgb.train(params, dtr, num_boost_round=args.rounds, valid_sets=[dva],
                        callbacks=[lgb.early_stopping(60, verbose=False)])
    met = D["battle_met"] if "battle_met" in D.files else np.ones(len(y), bool)
    cur = D["battle_cur"] if "battle_cur" in D.files else np.ones(len(y), bool)
    ev = val & (br >= 1250) & met  # 物差し: 今と1つ前のレギュの検証用の試合での、レート1250以上のプレイヤーの判断
    sv = booster.predict(X[ev], num_iteration=booster.best_iteration)
    acc, n = top1(sv, y[ev], g[ev])
    evc = val & (br >= 1250) & cur
    acc_cur, n_cur = top1(booster.predict(X[evc], num_iteration=booster.best_iteration), y[evc], g[evc]) if evc.any() else (0, 0)

    # 比べるための単純なやり方
    ci = {c: i for i, c in enumerate(bcols)}
    dmg = np.nan_to_num(X[ev][:, ci["mv_dmg"]], nan=-1.0)
    acc_dmg, _ = top1(dmg, y[ev], g[ev])
    rng = np.random.default_rng(0)
    acc_rand, _ = top1(rng.random(len(sv)), y[ev], g[ev])
    print(f"[行動] 検証 {n} 場面: 上位勢と一致 {acc:.1%} (いちばんダメージが大きい技 {acc_dmg:.1%} / ランダム {acc_rand:.1%}) / 今のレギュだけ {acc_cur:.1%}({n_cur}場面)")
    booster.save_model(os.path.join(args.out, "battle.txt"), num_iteration=booster.best_iteration)

    imp = sorted(zip(booster.feature_importance("gain"), bcols), reverse=True)[:12]
    print("  よく使われた手がかり:", ", ".join(c for _, c in imp))

    # ---------------- 選出 ----------------
    PX, pb, pl, pg, pw = D["pv_X"], D["pv_bring"], D["pv_lead"], D["pv_g"], D["pv_w"]
    pc_path = os.path.join(os.path.dirname(args.data) or ".", "pvcalc.bin")
    if os.path.exists(pc_path) and not args.no_calc and not args.no_pv_calc:
        pm = json.load(open(pc_path.replace(".bin", "_meta.json"), encoding="utf-8"))
        PC = np.fromfile(pc_path, dtype=np.float32).reshape(pm["rows"], len(pm["cols"]))
        if PC.shape[0] == PX.shape[0]:
            PX = np.hstack([PX, PC])
            pcols = pcols + pm["cols"]
            print(f"選出の相性計算 {len(pm['cols'])} 個を使います")
    if "pv_val" in D.files:
        pval = D["pv_val"].astype(bool)
        pr = D["pv_r"] if "pv_r" in D.files else np.full(len(pg), 9999)
        pmet = D["pv_met"] if "pv_met" in D.files else np.ones(len(pg), bool)
        vg = set(np.unique(pg[pval & (pr >= 1250) & pmet]).tolist())
    else:
        groups = np.unique(pg)
        rng = np.random.default_rng(1)
        vg = set(rng.choice(groups, size=max(1, len(groups) * 15 // 100), replace=False).tolist())
        pval = np.array([x in vg for x in pg])
    pidx = [pcols.index(c) for c in CAT_PV]
    cp = dict(objective="binary", learning_rate=args.pv_lr, num_leaves=args.pv_leaves, min_data_in_leaf=20,
              feature_fraction=0.8, bagging_fraction=0.8, bagging_freq=1, lambda_l2=1.0,
              cat_smooth=20, min_data_per_group=20, verbose=-1)
    models = {}
    for name, yy in (("bring", pb), ("lead", pl)):
        d1 = lgb.Dataset(PX[~pval], yy[~pval], weight=pw[~pval], categorical_feature=pidx, feature_name=pcols)
        d2 = lgb.Dataset(PX[pval], yy[pval], categorical_feature=pidx, feature_name=pcols, reference=d1)
        m = lgb.train(cp, d1, num_boost_round=args.rounds, valid_sets=[d2],
                      callbacks=[lgb.early_stopping(60, verbose=False)])
        m.save_model(os.path.join(args.out, name + ".txt"), num_iteration=m.best_iteration)
        models[name] = m
    # 評価: 3匹のうち何匹が一致したか、先発が一致したか
    sb = models["bring"].predict(PX)
    sl = models["lead"].predict(PX)
    over, lead_ok, n = 0, 0, 0
    for gid in sorted(vg):
        idx = np.where(pg == gid)[0]
        pick = idx[np.argsort(-sb[idx])[:3]]
        over += int(pb[pick].sum())
        ld = pick[np.argmax(sl[pick])]
        lead_ok += int(pl[ld] == 1)
        n += 1
    print(f"[選出] 検証 {n} 戦: 3匹中 平均 {over / max(n, 1):.2f} 匹一致 (ランダムなら1.50) / 先発一致 {lead_ok / max(n, 1):.1%} (ランダムなら約17%)")

    meta_out = {"battle_cols": bcols, "pv_cols": pcols, "op_vocab": meta["op_vocab"],
                "cat_battle": CAT_BATTLE, "cat_pv": CAT_PV, "val_top1": acc, "val_top1_maxdmg": acc_dmg,
                "val_top1_cur": acc_cur, "trained_on": meta["formats"], "min_rating": meta["min_rating"],
                "n_decisions": meta["n_battle_decisions"], "pv_overlap": over / max(n, 1), "pv_lead": lead_ok / max(n, 1)}
    with open(os.path.join(args.out, "meta.json"), "w", encoding="utf-8") as fo:
        json.dump(meta_out, fo, ensure_ascii=False, indent=1)
    print("保存:", args.out)


if __name__ == "__main__":
    main()
