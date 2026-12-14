"""行動の差のモデル(ロールアウト)を、毎晩少しずつ学ぶ1回分(GitHub Actions。トークンは使わない)。

使い方(pipeline フォルダで):
  python tools/adv_cycle.py --budget-minutes 75

やること:
 1. 今の方針どうしで試合を進め、ときどき止まって、候補の行動それぞれから最後まで打つ(run.js rollout)。
    data/rl/roll に足していく(新しい記録から --keep-files 個まで残す)
 2. たまった記録から、行動の差のモデルを学ぶ(train_adv.py)。学習に使っていない場面で、
    今の方針の点数 + w × このモデル で選ぶと、測った勝ちやすさが上がる w を探す
 3. 上がる w があれば、その前後の重みで今の方針と比べ(run.js paired)、いちばんよかったものを別の乱数で確かめ、
    はっきりよいときだけ採用する(status/rl/adv.json。アプリは次の公開でこれを使う)
結果は status/rl/adv_log.json に残す。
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
from rl_cycle import champion_spec, paired, run  # noqa: E402
import featsig  # noqa: E402

JST = datetime.timezone(datetime.timedelta(hours=9))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--budget-minutes", type=float, default=75)
    ap.add_argument("--rollout-share", type=float, default=0.6, help="データ集めに使う時間の割合")
    ap.add_argument("--app", default="app")
    ap.add_argument("--ps", default="../pokemon-showdown")
    ap.add_argument("--state", default="../status/rl")
    ap.add_argument("--data", default="data/rl/roll")
    ap.add_argument("--keep-files", type=int, default=60)
    ap.add_argument("--min-decisions", type=int, default=3000, help="この場面数がたまるまでは学ばない")
    ap.add_argument("--teams", default="teams")
    ap.add_argument("--replays", default=None)
    ap.add_argument("--workers", type=int, default=0)
    ap.add_argument("--z", type=float, default=1.96)
    args = ap.parse_args()
    t0 = time.time()
    left = lambda: args.budget_minutes - (time.time() - t0) / 60
    os.makedirs(args.data, exist_ok=True)
    os.makedirs("app_build", exist_ok=True)
    data = json.load(open(os.path.join(args.app, "data.json"), encoding="utf-8"))
    if not args.replays:
        d = os.path.join("data", "replays", data["format"])
        args.replays = d if os.path.isdir(d) else None
    log_path, adv_path = os.path.join(args.state, "adv_log.json"), os.path.join(args.state, "adv.json")
    log = json.load(open(log_path, encoding="utf-8")) if os.path.exists(log_path) else {"history": []}
    champ = champion_spec(args.state)
    report = {"started": datetime.datetime.now(JST).isoformat(timespec="seconds"), "champion": champ, "accepted": False}
    try:
        # 0. ダメージ計算が変わっていたら、前の計算で作った記録は使わない
        report["dataReset"] = featsig.reset_if_changed(args.data, args.app)
        # 1. データ集め
        tag = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M")
        mins = max(3.0, args.budget_minutes * args.rollout_share)
        cmd = ["node", "selfplay/run.js", "rollout", "--app", args.app, "--ps", args.ps, "--minutes", f"{mins:.1f}", "--out", os.path.join(args.data, tag),
               "--policy", json.dumps(champ), "--teams", args.teams, "--summary", "app_build/adv_rollout.json", "--ps-rate", "0.3"]
        if args.replays:
            cmd += ["--replays", args.replays]
        if args.workers:
            cmd += ["--workers", str(args.workers)]
        run(cmd, timeout=int(mins * 60) + 900)
        report["rollout"] = json.load(open("app_build/adv_rollout.json", encoding="utf-8"))
        files = sorted(glob.glob(os.path.join(args.data, "*.json")), reverse=True)
        for f in files[args.keep_files:]:
            os.remove(f)
            if os.path.exists(f[:-5] + ".bin"):
                os.remove(f[:-5] + ".bin")
        n_dec = sum(json.load(open(f, encoding="utf-8")).get("decisions", 0) for f in files[:args.keep_files])
        report["decisions"] = n_dec
        if n_dec < args.min_decisions:
            print(f"場面がまだ {n_dec}(学ぶのは {args.min_decisions} から)", flush=True)
        else:
            # 2. 学ぶ
            run([sys.executable, "train_adv.py", "--data", args.data, "--out", "data/rl/adv_new.json"], timeout=3600)
            an = json.load(open("data/rl/adv_new.json", encoding="utf-8"))
            report["train"] = an["train"]
            wb = an["train"]["wBest"]
            # 3. 今の方針と比べる(学習に使っていない場面で、選び方が上がる重みがあるときだけ)
            if not (wb > 0 and an["train"]["gain"] > 0):
                print("学習に使っていない場面で、選び方が上がる重みがなかったので、比べません", flush=True)
            elif left() <= 6:
                print("比べる時間が残っていないので、次の晩に比べます", flush=True)
            else:
                base = {k: v for k, v in champ.items() if k not in ("adv", "aw")}
                cands = [dict(base, adv="data/rl/adv_new.json", aw=round(wb * f, 3)) for f in (0.5, 1, 2)]
                tr = paired(args, cands, champ, 2400, max(3.0, left() * 0.5), 2000, "app_build/adv_trials.json")
                trials = [{"w": c["aw"], "diff": r["diff"], "se": r["se"], "pairs": r["pairs"], "changed": r["changedGames"]} for c, r in zip(cands, tr["cands"])]
                report["trials"] = trials
                for t in trials:
                    print(f"  行動の差のモデル 重み {t['w']}: 今の方針との差 {t['diff']:+.1%} ± {t['se']:.1%}({t['pairs']}組・結果が変わった試合 {t['changed']})", flush=True)
                bi = max(range(len(trials)), key=lambda i: trials[i]["diff"])
                if trials[bi]["diff"] > 0 and left() > 3:
                    conf = paired(args, [cands[bi]], champ, 4000, max(3.0, left() - 2), 2777, "app_build/adv_confirm.json")
                    report["confirm"] = {"w": cands[bi]["aw"], "diff": conf["diff"], "se": conf["se"], "pairs": conf["pairs"], "changed": conf["changedGames"]}
                    ok = conf["pairs"] >= 100 and conf["diff"] - args.z * conf["se"] > 0
                    print(f"確かめ: 今の方針との差 {conf['diff']:+.1%} ± {conf['se']:.1%}({conf['pairs']}組)→ {'採用' if ok else '見送り'}", flush=True)
                    if ok:
                        out = dict(an, w=cands[bi]["aw"], eval=report["confirm"], updated=datetime.datetime.now(JST).isoformat(timespec="minutes"))
                        with open(adv_path, "w", encoding="utf-8") as f:
                            json.dump(out, f, separators=(",", ":"))
                        report["accepted"] = True
    except Exception as e:  # 失敗しても、今の方針はそのまま
        report["error"] = f"{type(e).__name__}: {e}"
    report["finished"] = datetime.datetime.now(JST).isoformat(timespec="seconds")
    hist = {k: report.get(k) for k in ("started", "accepted", "decisions", "trials", "confirm", "error")}
    if report.get("train"):
        hist["train"] = {k: report["train"].get(k) for k in ("rows", "decisions", "valCorr", "wBest", "gain", "chooseBest", "choosePicked")}
    if report.get("rollout"):
        hist["rollout"] = {k: report["rollout"].get(k) for k in ("games", "decisions", "rows", "seconds")}
    log["history"] = (log.get("history", []) + [hist])[-40:]
    with open(log_path, "w", encoding="utf-8") as f:
        json.dump(log, f, ensure_ascii=False, indent=1)
    with open("app_build/adv_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))
    sys.exit(1 if "error" in report else 0)


if __name__ == "__main__":
    main()
