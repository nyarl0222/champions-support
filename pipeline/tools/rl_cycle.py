"""自己対戦で強くする1回分(毎晩 GitHub Actions で動かす。トークンは使わない)。

使い方(pipeline フォルダで):
  python tools/rl_cycle.py --budget-minutes 280

やること:
 1. 今の方針(いま公開している勝率モデル。なければ上位勢まねと1ターン先の試算だけ)どうしで自己対戦し、
    選んだ行動と勝ち負けを data/rl/buffer に足す(相手の一部は「勝率モデルなし」にする)
 2. 記録の新しいものから勝率モデルを学び直す(train_q.py)
 3. 新しい勝率モデルを、重みを変えていくつか試し、今の方針と左右を入れ替えて対戦させる
 4. いちばんよかった重みで、別の組み合わせでもう一度対戦し、はっきり勝ち越したときだけ採用する
    (status/rl/q.json と status/rl/rl.json を書き換える。アプリは次の公開でこれを使う)
 5. 採用した方針と「勝率モデルなし(今までのアプリ)」の対戦成績も測って残す
結果は app_build/rl_report.json と status/rl/rl.json の history に残す。
"""
import argparse
import datetime
import glob
import json
import os
import shutil
import subprocess
import sys
import time

JST = datetime.timezone(datetime.timedelta(hours=9))


def run(cmd, timeout=None):
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, timeout=timeout)


def arena(args, a, b, games, minutes, seed, out):
    cmd = ["node", "selfplay/run.js", "arena", "--app", args.app, "--ps", args.ps, "--games", str(games), "--a", json.dumps(a), "--b", json.dumps(b),
           "--seed", str(seed), "--minutes", f"{minutes:.2f}", "--out", out, "--teams", args.teams]
    if args.replays:
        cmd += ["--replays", args.replays]
    if args.workers:
        cmd += ["--workers", str(args.workers)]
    run(cmd, timeout=int(minutes * 60) + 900)
    return json.load(open(out, encoding="utf-8"))


def prune(buffer, max_rows):
    """新しい記録から max_rows 行まで残して、それより古い記録を消す"""
    metas = sorted(glob.glob(os.path.join(buffer, "*.json")), reverse=True)
    tags, rows = [], {}
    for m in metas:
        tag = os.path.basename(m).rsplit("-w", 1)[0]
        if tag not in rows:
            tags.append(tag)
            rows[tag] = 0
        rows[tag] += json.load(open(m, encoding="utf-8"))["rows"]
    total, removed = 0, []
    for tag in tags:
        total += rows[tag]
        if total > max_rows and tag != tags[0]:
            for f in glob.glob(os.path.join(buffer, tag + "-w*")):
                os.remove(f)
            removed.append(tag)
    kept = [t for t in tags if t not in removed]
    return {"kept": kept, "removed": removed, "rows": sum(rows[t] for t in kept)}


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--budget-minutes", type=float, default=280)
    ap.add_argument("--play-share", type=float, default=0.45, help="自己対戦に使う時間の割合")
    ap.add_argument("--app", default="app")
    ap.add_argument("--ps", default="../pokemon-showdown")
    ap.add_argument("--state", default="../status/rl", help="採用した勝率モデルの置き場所")
    ap.add_argument("--buffer", default="data/rl/buffer")
    ap.add_argument("--max-rows", type=int, default=1_800_000)
    ap.add_argument("--teams", default="teams")
    ap.add_argument("--replays", default=None, help="上位勢の6匹の組み合わせを取るリプレイのフォルダ(省略時は今のレギュ)")
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--z", type=float, default=1.96, help="採用の基準: 勝率 - z×誤差 が 50% を超える")
    args = ap.parse_args()
    t0 = time.time()
    left = lambda: args.budget_minutes - (time.time() - t0) / 60
    report = {"started": datetime.datetime.now(JST).isoformat(timespec="seconds"), "accepted": False}
    os.makedirs("app_build", exist_ok=True)
    os.makedirs(args.buffer, exist_ok=True)
    os.makedirs(args.state, exist_ok=True)
    data = json.load(open(os.path.join(args.app, "data.json"), encoding="utf-8"))
    if not args.replays:
        d = os.path.join("data", "replays", data["format"])
        args.replays = d if os.path.isdir(d) else None
    report["format"] = data["format"]
    rl_path, q_path = os.path.join(args.state, "rl.json"), os.path.join(args.state, "q.json")
    rl = json.load(open(rl_path, encoding="utf-8")) if os.path.exists(rl_path) else {"history": []}
    champ_q = q_path if os.path.exists(q_path) else None
    champ_w = rl.get("w", 0) if champ_q else 0
    champ = {"q": champ_q, "qw": champ_w} if champ_q else {"q": None}
    base = {"q": None}
    report["champion"] = champ
    try:
        # 1. 自己対戦
        tag = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M")
        play_min = max(5.0, args.budget_minutes * args.play_share)
        cmd = ["node", "selfplay/run.js", "play", "--app", args.app, "--ps", args.ps, "--minutes", f"{play_min:.1f}", "--out", os.path.join(args.buffer, tag),
               "--policy", json.dumps(champ), "--mix", json.dumps({"base": 0.25} if champ_q else {}), "--teams", args.teams, "--summary", "app_build/rl_play.json"]
        if args.replays:
            cmd += ["--replays", args.replays]
        if args.workers:
            cmd += ["--workers", str(args.workers)]
        run(cmd, timeout=int(play_min * 60) + 900)
        report["play"] = json.load(open("app_build/rl_play.json", encoding="utf-8"))
        report["buffer"] = prune(args.buffer, args.max_rows)
        # 2. 学び直す
        run([sys.executable, "train_q.py", "--buffer", args.buffer, "--out", "data/rl/q_new.json"], timeout=3600)
        qn = json.load(open("data/rl/q_new.json", encoding="utf-8"))
        report["train"] = qn["train"]
        # 3. 重みをいくつか試す(今の方針と対戦)
        ws = sorted({round(champ_w * f, 3) for f in (0.5, 1, 2)}) if champ_w > 0 else [2.0, 4.0, 8.0]
        rem = left()
        per = max(2.0, rem * 0.45 / len(ws))
        trials = []
        for i, w in enumerate(ws):
            r = arena(args, {"q": "data/rl/q_new.json", "qw": w}, champ, 1200, per, 1000 + i, f"app_build/rl_try{i}.json")
            trials.append({"w": w, "winA": r["winA"], "se": r["se"], "games": r["games"], "user": r.get("winAWithUserTeam")})
            print(f"  重み {w}: 今の方針に対して {r['winA']:.1%} ± {r['se']:.1%}({r['games']}戦)", flush=True)
        report["trials"] = trials
        best = max(trials, key=lambda t: t["winA"])
        # 4. 別の組み合わせ・別の乱数でもう一度(選んだときの運を打ち消す)
        rem = left()
        conf = arena(args, {"q": "data/rl/q_new.json", "qw": best["w"]}, champ, 4000, max(2.0, rem * 0.6), 777, "app_build/rl_confirm.json")
        report["confirm"] = {"w": best["w"], "winA": conf["winA"], "se": conf["se"], "games": conf["games"], "user": conf.get("winAWithUserTeam")}
        ok = conf["games"] >= 300 and conf["winA"] - args.z * conf["se"] > 0.5
        print(f"確かめ: {conf['winA']:.1%} ± {conf['se']:.1%}({conf['games']}戦)→ {'採用' if ok else '見送り'}", flush=True)
        if ok:
            shutil.copy("data/rl/q_new.json", q_path)
            champ = {"q": q_path, "qw": best["w"]}
            rl["w"] = best["w"]
            rl["version"] = rl.get("version", 0) + 1
            rl["updated"] = datetime.datetime.now(JST).isoformat(timespec="minutes")
            rl["valAuc"] = qn["train"]["valAuc"]
            report["accepted"] = True
        # 5. 今までのアプリ(勝率モデルなし)との比べ
        rem = left()
        if champ.get("q") and rem > 3:
            vb = arena(args, champ, base, 3000, rem - 2, 4242, "app_build/rl_vsbase.json")
            rl["vsBase"] = {"winA": vb["winA"], "se": vb["se"], "games": vb["games"], "user": vb.get("winAWithUserTeam"),
                            "time": datetime.datetime.now(JST).isoformat(timespec="minutes")}
            report["vsBase"] = rl["vsBase"]
    except Exception as e:  # 失敗しても、今の方針はそのまま(アプリは今までどおり動く)
        report["error"] = f"{type(e).__name__}: {e}"
    report["finished"] = datetime.datetime.now(JST).isoformat(timespec="seconds")
    hist = {k: report.get(k) for k in ("started", "accepted", "confirm", "trials", "vsBase", "error")}
    hist["rows"] = (report.get("train") or {}).get("rows")
    hist["games"] = (report.get("play") or {}).get("games")
    rl["history"] = (rl.get("history", []) + [hist])[-40:]
    with open(rl_path, "w", encoding="utf-8") as f:
        json.dump(rl, f, ensure_ascii=False, indent=1)
    with open("app_build/rl_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))
    sys.exit(1 if "error" in report else 0)


if __name__ == "__main__":
    main()
