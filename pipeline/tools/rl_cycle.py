"""自己対戦で強くする1回分(毎晩 GitHub Actions で動かす。トークンは使わない)。

使い方(pipeline フォルダで):
  python tools/rl_cycle.py --budget-minutes 280

やること:
 1. 今の方針(いま公開している勝率モデル。なければ上位勢まねと1ターン先の試算だけ)どうしで自己対戦し、
    選んだ行動と勝ち負けを data/rl/buffer に足す(相手の一部は「勝率モデルなし」にする)
 2. 記録の新しいものから勝率モデルを学び直す(train_q.py)
 3. 新しい勝率モデル(重み3通り)と、今の勝率モデルの重みの選び直し(0 = 使わない も)を、今の方針と比べる
    (run.js paired: 同じ試合で候補と今の方針をそれぞれ戦わせ、勝ち負けの差を見る)
 4. いちばんよかった候補を、別の乱数でもう一度比べ、はっきりよいときだけ採用する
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

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import featsig  # noqa: E402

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


def champion_spec(state):
    """今の方針(status/rl の勝率モデルと、行動の差のモデル)。重みが0なら使わない"""
    rl_path, q_path, adv_path = os.path.join(state, "rl.json"), os.path.join(state, "q.json"), os.path.join(state, "adv.json")
    rl = json.load(open(rl_path, encoding="utf-8")) if os.path.exists(rl_path) else {}
    w = rl.get("w", 0) or 0
    spec = {"q": q_path, "qw": w} if os.path.exists(q_path) and w > 0 else {"q": None}
    if os.path.exists(adv_path):
        aw = json.load(open(adv_path, encoding="utf-8")).get("w", 0) or 0
        if aw > 0:
            spec.update(adv=adv_path, aw=aw)
    return spec


def paired(args, cands, b, games, minutes, seed, out):
    """同じパーティ・同じ乱数・同じ相手(今の方針)で、候補ごとに B(今の方針)との勝ち負けの差を見る(run.js paired)"""
    cmd = ["node", "selfplay/run.js", "paired", "--app", args.app, "--ps", args.ps, "--games", str(games), "--a", json.dumps(cands), "--b", json.dumps(b),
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
    # 重みが0(勝率モデルを使わない)ときは、上位勢まねと試算だけの方針。行動の差のモデル(adv)を採用していれば、それも入れる
    champ = champion_spec(args.state)
    extra = {k: champ[k] for k in ("adv", "aw") if k in champ}
    base = {"q": None}
    report["champion"] = champ
    try:
        # 0. ダメージ計算が変わっていたら、前の計算で作った記録は使わない
        report["bufferReset"] = featsig.reset_if_changed(args.buffer, args.app)
        # 1. 自己対戦
        tag = datetime.datetime.now(datetime.timezone.utc).strftime("%Y%m%dT%H%M")
        play_min = max(5.0, args.budget_minutes * args.play_share)
        cmd = ["node", "selfplay/run.js", "play", "--app", args.app, "--ps", args.ps, "--minutes", f"{play_min:.1f}", "--out", os.path.join(args.buffer, tag),
               "--policy", json.dumps(champ), "--mix", json.dumps({"base": 0.25} if champ.get("q") else {}), "--teams", args.teams, "--summary", "app_build/rl_play.json"]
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
        # 3. 候補を、今の方針と比べる(run.js paired: 同じ試合で、候補と今の方針をそれぞれ戦わせて、勝ち負けの差を見る。
        #    判断が同じ試合は結果も同じなので、arena より小さな差を見分けられる)
        #    候補: 新しい勝率モデル(重み3通り)と、今の勝率モデルの重みの選び直し(0 = 使わない、も入れる)。
        #    まねのモデルは毎日学び直すので、今の勝率モデルのちょうどよい重みも変わる
        wbase = champ_w if champ_w > 0 else (rl.get("wPrev") or 16.0)
        cands = [dict(extra, q="data/rl/q_new.json", qw=round(wbase * f, 3), _kind="new") for f in (0.5, 1, 2)]
        if champ_q or rl.get("wPrev"):
            qp = q_path if os.path.exists(q_path) else None
            for w in sorted({0.0, round(wbase * 0.5, 3), round(wbase, 3), round(wbase * 2, 3)}):
                if qp and abs(w - champ_w) > 1e-9:
                    cands.append(dict(extra, q=qp, qw=w, _kind="reweight") if w > 0 else dict(extra, q=None, qw=0.0, _kind="reweight"))
        rem = left()
        tr = paired(args, [{k: v for k, v in c.items() if not k.startswith("_")} for c in cands], champ, 2400, max(3.0, rem * 0.5), 1000, "app_build/rl_trials.json")
        trials = []
        for c, r in zip(cands, tr["cands"]):
            trials.append({"kind": c["_kind"], "w": c["qw"], "diff": r["diff"], "se": r["se"], "pairs": r["pairs"], "changed": r["changedGames"], "winA": r["winA"]})
            print(f"  {'新しい勝率モデル' if c['_kind'] == 'new' else '今の勝率モデル'} 重み {c['qw']}: 今の方針との差 {r['diff']:+.1%} ± {r['se']:.1%}({r['pairs']}組・結果が変わった試合 {r['changedGames']})", flush=True)
        report["trials"] = trials
        best_i = max(range(len(trials)), key=lambda i: trials[i]["diff"])
        best, bc = trials[best_i], cands[best_i]
        # 4. いちばんよかった候補を、別の乱数でもう一度(選んだときの運を打ち消す)。はっきりよいときだけ採用
        if best["diff"] > 0:
            rem = left()
            spec = {k: v for k, v in bc.items() if not k.startswith("_")}
            conf = paired(args, [spec], champ, 4000, max(3.0, rem * 0.6), 777, "app_build/rl_confirm.json")
            report["confirm"] = {"kind": bc["_kind"], "w": bc["qw"], "diff": conf["diff"], "se": conf["se"], "pairs": conf["pairs"], "changed": conf["changedGames"]}
            ok = conf["pairs"] >= 100 and conf["diff"] - args.z * conf["se"] > 0
            print(f"確かめ: 今の方針との差 {conf['diff']:+.1%} ± {conf['se']:.1%}({conf['pairs']}組)→ {'採用' if ok else '見送り'}", flush=True)
            if ok:
                now = datetime.datetime.now(JST).isoformat(timespec="minutes")
                if bc["_kind"] == "new":
                    shutil.copy("data/rl/q_new.json", q_path)
                    rl["version"] = rl.get("version", 0) + 1
                    rl["updated"] = now
                    rl["valAuc"] = qn["train"]["valAuc"]
                else:
                    rl["reweighted"] = now
                if champ_w > 0 and bc["qw"] == 0:
                    rl["wPrev"] = champ_w
                rl["w"] = bc["qw"]
                champ = dict(extra, q=q_path, qw=bc["qw"]) if bc["qw"] > 0 else dict(extra, q=None)
                report["accepted"] = True
                report["acceptedKind"] = bc["_kind"]
        else:
            print("どの候補も今の方針より上がらなかったので、今のまま", flush=True)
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
    hist = {k: report.get(k) for k in ("started", "accepted", "acceptedKind", "confirm", "trials", "vsBase", "error")}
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
