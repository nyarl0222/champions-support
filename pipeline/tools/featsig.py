"""自己対戦でためた学習データ(勝率モデル・行動の差のモデル用)が、今のダメージ計算で作られたものかを確かめる。

データの行には、そのときのダメージ計算の数値(特徴量)が入っている。計算のファイル(calc.js・infer.js・calcfeat.js・engine.js)が
変わったあとに古い行と新しい行を混ぜて学ぶと、同じ数値が違う意味になってしまうので、変わったら古いデータを捨てる。
"""
import glob
import hashlib
import os

APP_FILES = ("calc.js", "infer.js", "calcfeat.js", "engine.js")


def app_sig(app_dir):
    h = hashlib.sha1()
    for f in APP_FILES:
        p = os.path.join(app_dir, f)
        if os.path.exists(p):
            h.update(f.encode())
            h.update(open(p, "rb").read())
    return h.hexdigest()[:16]


def reset_if_changed(data_dir, app_dir):
    """data_dir の印(.features)が今の計算と違えば、中の記録(*.json・*.bin)を消す。消した数を返す。
    印がないのに記録があるときは、印を付ける前(前のダメージ計算)の記録なので、それも消す"""
    os.makedirs(data_dir, exist_ok=True)
    mark = os.path.join(data_dir, ".features")
    sig = app_sig(app_dir)
    old = open(mark, encoding="utf-8").read().strip() if os.path.exists(mark) else None
    removed = 0
    files = glob.glob(os.path.join(data_dir, "*.json")) + glob.glob(os.path.join(data_dir, "*.bin"))
    if old != sig and files:
        for f in files:
            os.remove(f)
            removed += 1
        print(f"ダメージ計算が変わったので、{data_dir} の古い記録を {removed} 個消しました", flush=True)
    with open(mark, "w", encoding="utf-8") as fh:
        fh.write(sig)
    return removed
