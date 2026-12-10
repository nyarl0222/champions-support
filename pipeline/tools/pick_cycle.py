"""選出の勝率モデルの1回分(毎晩): 自己対戦で選出の記録を足し → 学び直し → 学習に使っていない相手で確かめ → 今のやり方より勝てたときだけ採用。

使い方(pipeline フォルダで):
  python tools/pick_cycle.py --minutes 40 --eval-minutes 12
採用したら ../status/rl/pick.json を書き換える(アプリは次の公開で使う)。結果は app_build/pick_report.json。
"""
import argparse
import datetime
import glob
import json
import os
import shutil
import subprocess
import sys


def run(cmd, timeout=None):
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, check=True, timeout=timeout)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--minutes", type=float, default=40, help="選出の記録を作る時間")
    ap.add_argument("--eval-minutes", type=float, default=12, help="確かめの対戦の時間")
    ap.add_argument("--state", default="../status/rl")
    ap.add_argument("--data", default="data/rl/pick")
    ap.add_argument("--z", type=float, default=1.0, help="採用の基準: 勝率の差 - z×誤差 が 0 を超える")
    args = ap.parse_args()
    report = {"started": datetime.datetime.now().isoformat(timespec="seconds"), "accepted": False}
    teams = [f for f in glob.glob("teams/*.txt") if not f.endswith("sample_team.txt")]
    if not teams:
        print("自分のパーティ(teams/*.txt)がないので、選出の勝率モデルは作りません")
        return
    fmt = json.load(open("app/data.json", encoding="utf-8"))["format"]
    reps = sorted(d for d in glob.glob("data/replays/*") if os.path.isdir(d) and not os.path.basename(d).startswith("_"))
    cur = f"data/replays/{fmt}"
    others = [d for d in reps if d != cur and glob.glob(d + "/*.json")]
    try:
        tag = datetime.datetime.utcnow().strftime("%Y%m%dT%H%M")
        cmd = ["node", "selfplay/pickdata.js", "--minutes", str(args.minutes), "--out", f"{args.data}/{tag}"]
        if os.path.isdir(cur):
            cmd += ["--replays", cur]
        run(cmd, timeout=int(args.minutes * 60) + 900)
        run([sys.executable, "train_pick.py", "--data", args.data, "--out", "data/rl/pick_new.json"], timeout=1800)
        new = json.load(open("data/rl/pick_new.json", encoding="utf-8"))
        report["train"] = new["train"]
        # 確かめ: 学習に使っていない相手(別のルールのリプレイ。なければよく使われるポケモンから作ったパーティ)
        cmd = ["node", "selfplay/pickeval.js", "--pick", "data/rl/pick_new.json", "--games", "4000", "--minutes", str(args.eval_minutes), "--out", "app_build/pick_eval.json"]
        if others:
            cmd += ["--replays", max(others, key=lambda d: len(glob.glob(d + "/*.json")))]
        run(cmd, timeout=int(args.eval_minutes * 60) + 900)
        ev = json.load(open("app_build/pick_eval.json", encoding="utf-8"))
        report["eval"] = ev
        ok = ev["pairs"] >= 200 and ev["diff"] - args.z * ev["se"] > 0
        print(f"確かめ: モデルの選出 {ev['winModel']:.1%} / 今のやり方 {ev['winBase']:.1%}(差 {ev['diff']:+.1%} ± {ev['se']:.1%}、{ev['pairs']}組)→ {'採用' if ok else '見送り'}", flush=True)
        if ok:
            new["eval"] = ev
            new["updated"] = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).isoformat(timespec="minutes")
            os.makedirs(args.state, exist_ok=True)
            with open(os.path.join(args.state, "pick.json"), "w", encoding="utf-8") as f:
                json.dump(new, f, separators=(",", ":"))
            report["accepted"] = True
        # 記録は新しい12回分だけ残す
        metas = sorted(glob.glob(f"{args.data}/*.json"), key=os.path.getmtime, reverse=True)
        for m in metas[12:]:
            for f in (m, m[:-5] + ".jsonl"):
                if os.path.exists(f):
                    os.remove(f)
    except Exception as e:
        report["error"] = f"{type(e).__name__}: {e}"
    os.makedirs("app_build", exist_ok=True)
    with open("app_build/pick_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))


if __name__ == "__main__":
    main()
