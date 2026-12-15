"""毎日の更新: 最新のリプレイを集めて学び直し、アプリのデータを作り直す。

使い方(pokeai フォルダで):
  python tools/daily_update.py --ps ../pokemon-showdown --pokeapi ../pokeapi_csv

やること:
 1. Showdown を取得・更新して、今のシングル(BSS)のレギュレーションを見つける
 2. チャンピオンズのデータを書き出す
 3. 今のレギュと1つ前のレギュ、それより前の同じシリーズのレギュ(M-B・M-A など)の上位勢リプレイを取得する
    (前のレギュはもう増えないので、一度集めきったら取り直さない)
 4. 学習データを作り、正確なダメージ計算の特徴量を足して学習する
    行動の学習は全部のレギュ(古いほど軽く)、選出の学習は今と1つ前のレギュだけを使う
    --tune-minutes を付けると、前回までにいちばんよかった設定とそれを少し変えた設定を比べ、よかった設定を覚えておく
 5. アプリ用のデータ(app/data.json, app/models.json)を作る
app/ に calc.js・infer.js・calcfeat.js・engine.js(アプリと同じもの)が必要。
 6. Python版とアプリ版の計算が一致するか確かめる
結果は app_build/daily_report.json にまとめる。ok が false のときはアプリを更新しないこと。
"""
import argparse
import datetime
import glob
import hashlib
import json
import os
import re
import shutil
import subprocess
import sys
import time
import urllib.request

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import common  # noqa: E402

POKEAPI = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/{}.csv"
CSVS = ["pokemon_species", "pokemon_species_names", "pokemon_forms", "pokemon_form_names", "moves", "move_names",
        "abilities", "ability_names", "items", "item_names"]


def run(cmd, cwd=None, timeout=3600):
    common.run(cmd, cwd=cwd, timeout=timeout)


def ensure_showdown(ps):
    # キャッシュから戻した古い版でも、取り込んで新しくなったら組み立て直す
    head = lambda: subprocess.run(["git", "rev-parse", "HEAD"], cwd=ps, capture_output=True, text=True).stdout.strip()
    if not os.path.isdir(ps):
        # 通信が一時的に切れても止まらないように、3回まで試す
        for i in range(3):
            try:
                run(["git", "clone", "--depth", "1", "https://github.com/smogon/pokemon-showdown.git", ps])
                break
            except Exception:
                shutil.rmtree(ps, ignore_errors=True)
                if i == 2:
                    raise
                time.sleep(20)
        before = None
    else:
        before = head()
        run(["git", "pull", "--ff-only"], cwd=ps)
    run(["npm", "install", "--silent"], cwd=ps, timeout=1800)
    if before != head() or not os.path.exists(os.path.join(ps, "dist", "sim", "dex.js")):
        run(["node", "build"], cwd=ps)


def detect_formats(ps):
    """formats.ts から「[Gen 9 Champions] BSS Reg X-Y」を探し、いちばん新しいものと1つ前を返す"""
    txt = open(os.path.join(ps, "config", "formats.ts"), encoding="utf-8").read()
    regs = sorted(set(re.findall(r'\[Gen 9 Champions\] BSS Reg ([A-Z])-([A-Z])"', txt)))
    if not regs:
        raise RuntimeError("チャンピオンズのBSSの形式が見つかりません")
    ids = [f"gen9championsbssreg{a}{b}".lower() for a, b in regs]
    cur = ids[-1]
    prev = ids[-2] if len(ids) > 1 else None
    if prev is None:
        # Showdownから前の形式が消えていても、前の文字の形式のリプレイは残っていることが多い
        a, b = regs[-1]
        if b > "A":
            prev = f"gen9championsbssreg{a}{chr(ord(b) - 1)}".lower()
    # それより前の同じシリーズ(例: M-D なら M-B・M-A)。Showdownの一覧から消えていても、リプレイは残っている
    a, b = regs[-1]
    older = [f"gen9championsbssreg{a}{chr(c)}".lower() for c in range(ord(b) - 2, ord("A") - 1, -1)]
    older = [f for f in older if f not in (cur, prev)]
    return cur, prev, f"シングル Reg {regs[-1][0]}-{regs[-1][1]}", older


def ensure_pokeapi(folder):
    os.makedirs(folder, exist_ok=True)
    for name in CSVS:
        path = os.path.join(folder, name + ".csv")
        if not os.path.exists(path):
            req = urllib.request.Request(POKEAPI.format(name), headers={"User-Agent": "pokeai-daily"})
            with urllib.request.urlopen(req, timeout=60) as r, open(path, "wb") as f:
                f.write(r.read())


# 学習の特徴量を作るファイル(ダメージ計算・盤面の読み方)。どれかが変わったら、前のモデルを使い回さずに学び直す
FEATURE_FILES = ["app/calc.js", "app/infer.js", "app/calcfeat.js", "app/engine.js", "build_dataset.py", "train.py",
                 "pokeai/features.py", "pokeai/tracker.py", "tools/calc_features.js"]


def feature_sig():
    h = hashlib.sha1()
    for f in FEATURE_FILES:
        if os.path.exists(f):
            h.update(f.encode())
            h.update(open(f, "rb").read())
    return h.hexdigest()[:16]


def train_models(args, py, formats, base_app, report):
    """リプレイから、上位勢まねのモデル(行動・選出・先発)を学び直す"""
    run(base_app + ["--skip-models"])
    mr = args.min_rating
    weights = [1.0, 0.5][:min(2, len(formats))] + [args.older_weight] * max(0, len(formats) - 2)
    ds = lambda r: [py, "build_dataset.py", "--formats", *formats, "--weights", *map(str, weights), "--pv-formats", "2", "--min-rating", str(r)]
    run(ds(mr))
    meta = json.load(open("data/dataset_meta.json", encoding="utf-8"))
    if meta["n_battle_decisions"] < 5000:
        # データが少ないとき(レギュが変わった直後など)は、少し下のレートまで使う
        mr = args.min_rating - 100
        run(ds(mr))
    run(["node", "tools/calc_features.js"])
    tr = [py, "train.py"]
    if args.tune_minutes > 0:
        tr += ["--tune-state", args.tune_state, "--tune-minutes", str(args.tune_minutes)]
    run(tr)
    report.update(minRating=mr, weights=dict(zip(formats, weights)))


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ps", default="../pokemon-showdown")
    ap.add_argument("--pokeapi", default="../pokeapi_csv")
    ap.add_argument("--min-rating", type=int, default=1250)
    ap.add_argument("--cur-max", type=int, default=3000)
    ap.add_argument("--prev-max", type=int, default=5000)
    ap.add_argument("--workers", type=int, default=4)
    ap.add_argument("--older-max", type=int, default=5000, help="それより前のレギュから取る最大件数")
    ap.add_argument("--older-weight", type=float, default=0.3, help="それより前のレギュの重み")
    ap.add_argument("--tune-minutes", type=float, default=0, help="学習の設定探しに使う時間(分)")
    ap.add_argument("--tune-state", default="data/tuning.json")
    # 上位勢まねのモデルを学び直すか。auto: 前に学んだモデル(キャッシュの models/)が同じルールで、--max-age-hours 時間より新しければ使い回す。
    # 3時間ごとに学び直すと、そのたびに判断が少し変わり、夜の自己対戦で決めた勝率モデルの重みと合わなくなるので、1日1回にする
    ap.add_argument("--retrain", choices=["auto", "always"], default="auto")
    ap.add_argument("--max-age-hours", type=float, default=20.0)
    args = ap.parse_args()
    py = sys.executable
    report = {"ok": False, "started": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).isoformat()}
    try:
        ensure_showdown(args.ps)
        cur, prev, fmt_name, older = detect_formats(args.ps)
        report.update(format=cur, prevFormat=prev, formatName=fmt_name)
        os.makedirs("data", exist_ok=True)
        os.makedirs("app_build", exist_ok=True)
        run(["node", "tools/export_dex.js", args.ps, "data/dex_champions.json"])
        # リプレイ集め: Showdownにつながらない日も、保存済みのリプレイで学び直す
        warns = []
        def fetch(cmd, fmt):
            try:
                run(cmd, timeout=1800)
                return True
            except Exception as e:
                warns.append(f"{fmt} のリプレイを取れませんでした({type(e).__name__})。保存済みの分を使います")
                print("警告:", warns[-1], flush=True)
                return False
        fetch([py, "fetch_replays.py", "--format", cur, "--min-rating", "1000", "--max", str(args.cur_max), "--workers", str(args.workers)], cur)
        formats = [cur]
        if prev:
            # 前のレギュレーションはもう新しい対戦が増えないので、一度集めきったら取り直さない
            done = os.path.join("data", "replays", prev, ".done")
            if not os.path.exists(done):
                if fetch([py, "fetch_replays.py", "--format", prev, "--min-rating", str(args.min_rating), "--max", str(args.prev_max), "--workers", str(args.workers)], prev) \
                        and len(glob.glob(f"data/replays/{prev}/*.json")) >= 500:
                    open(done, "w").write(datetime.datetime.now().isoformat())
            if glob.glob(f"data/replays/{prev}/*.json"):
                formats.append(prev)
        # それより前のレギュ(行動の学習だけに使う)。前のレギュが入っているときだけ
        older_used = []
        for fmt in older if len(formats) == 2 else []:
            done = os.path.join("data", "replays", fmt, ".done")
            if not os.path.exists(done):
                if fetch([py, "fetch_replays.py", "--format", fmt, "--min-rating", str(args.min_rating), "--max", str(args.older_max), "--workers", str(args.workers)], fmt) \
                        and len(glob.glob(f"data/replays/{fmt}/*.json")) >= 300:
                    open(done, "w").write(datetime.datetime.now().isoformat())
            if len(glob.glob(f"data/replays/{fmt}/*.json")) >= 300:
                older_used.append(fmt)
        formats += older_used
        if warns:
            report["warnings"] = warns
        report["replays"] = {f: len(glob.glob(f"data/replays/{f}/*.json")) for f in formats}
        # アプリ用の基本データ(ポケモン・技・使用率)を先に作る(正確なダメージ計算の特徴量に使う)
        run(["node", "tools/export_app.js", args.ps, cur, "app_build/app_dex_raw.json"])
        ensure_pokeapi(args.pokeapi)
        cur_n = report["replays"].get(cur, 0)
        usage_dirs = [f"data/replays/{cur}"] + ([f"data/replays/{prev}"] if prev and cur_n < 200 else [])
        base_app = [py, "tools/build_app_data.py", "--pokeapi", args.pokeapi, "--format-name", fmt_name, "--replays", *usage_dirs]
        # 相手の想定に使う、Showdownの全プレイヤーの使用率(今のルールの統計がまだなければ1つ前のルール)
        try:
            sys.path.insert(0, "tools")
            from usage_stats import fetch as fetch_stats
            st_path = fetch_stats([cur, prev], os.path.join("data", "replays", "_usage"))
        except Exception as e:
            st_path = None
            print("使用率の統計を使えませんでした:", e)
        if st_path:
            base_app += ["--stats", st_path]
            report["usageStats"] = os.path.basename(st_path)
        # ゲーム内のバトルデータ(ランクバトル・シングル・今のシーズン)。いちばん優先する
        try:
            from ingame_stats import fetch as fetch_ingame
            ig_path = fetch_ingame(os.path.join("data", "replays", "_usage"))
        except Exception as e:
            ig_path = None
            print("ゲームのバトルデータを使えませんでした:", e)
        if ig_path:
            base_app += ["--ingame", ig_path]
            report["ingameStats"] = os.path.basename(ig_path)
        now = datetime.datetime.now(datetime.timezone.utc)
        retrain = True
        tpath = os.path.join("models", "trained.json")
        if args.retrain == "auto" and os.path.exists(tpath) and os.path.exists(os.path.join("models", "meta.json")):
            try:
                tr0 = json.load(open(tpath, encoding="utf-8"))
                age = (now - datetime.datetime.fromisoformat(tr0["at"])).total_seconds() / 3600
                if tr0.get("format") == cur and age < args.max_age_hours and tr0.get("features") == feature_sig():
                    retrain = False
                    report["reused"] = {"trainedAt": tr0["at"], "ageHours": round(age, 1)}
                    print(f"上位勢まねのモデルは {age:.1f} 時間前に学んだものを使います(学び直しは1日1回)", flush=True)
                elif tr0.get("features") != feature_sig():
                    print("ダメージ計算か特徴量の作り方が変わったので、学び直します", flush=True)
            except Exception as e:
                print("前のモデルの記録を読めませんでした:", e)
        report["retrained"] = retrain
        if retrain:
            train_models(args, py, formats, base_app, report)
            os.makedirs("models", exist_ok=True)
            with open(tpath, "w", encoding="utf-8") as f:
                json.dump({"at": now.isoformat(), "format": cur, "features": feature_sig()}, f)
        m = json.load(open("models/meta.json", encoding="utf-8"))
        report.update(decisions=m["n_decisions"], valTop1=m["val_top1"], valMaxDmg=m["val_top1_maxdmg"],
                      valTop1Cur=m.get("val_top1_cur"), pvOverlap=m["pv_overlap"], pvLead=m["pv_lead"],
                      params=m.get("params"), tried=m.get("tried"), bestIteration=m.get("best_iteration"))
        run(base_app)
        run([py, "tools/parity_test.py"])
        run(["node", "tools/parity_test.js"])
        # 見本のパーティが今のルールで使えるか(使えなくてもアプリは動く)
        with open("teams/sample_team.txt", encoding="utf-8") as f:
            r = subprocess.run(["node", "pokemon-showdown", "validate-team", cur], cwd=args.ps, stdin=f, capture_output=True, text=True)
        report["sampleTeamValid"] = r.returncode == 0
        report["sampleTeamProblems"] = r.stdout.strip()[:500]
        # 学習がおかしくなっていないかの最低限の確認
        report["ok"] = m["val_top1"] >= 0.55 and m["val_top1"] > m["val_top1_maxdmg"]
        if not report["ok"]:
            report["error"] = "学習結果の精度が低すぎるため、アプリは更新しない"
    except Exception as e:  # 失敗の内容を残して、アプリは更新しない
        report["error"] = f"{type(e).__name__}: {e}"
    report["finished"] = datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).isoformat()
    os.makedirs("app_build", exist_ok=True)
    with open("app_build/daily_report.json", "w", encoding="utf-8") as f:
        json.dump(report, f, ensure_ascii=False, indent=1)
    print(json.dumps(report, ensure_ascii=False, indent=1))
    sys.exit(0 if report["ok"] else 1)


if __name__ == "__main__":
    main()
