"""毎日の更新: 最新のリプレイを集めて学び直し、アプリのデータを作り直す。

使い方(pokeai フォルダで):
  python tools/daily_update.py --ps ../pokemon-showdown --pokeapi ../pokeapi_csv

やること:
 1. Showdown を取得・更新して、今のシングル(BSS)のレギュレーションを見つける
 2. チャンピオンズのデータを書き出す
 3. 今のレギュと1つ前のレギュの上位勢リプレイを取得する
 4. 学習データを作り、正確なダメージ計算の特徴量を足して学習する
 5. アプリ用のデータ(app/data.json, app/models.json)を作る
app/ に calc.js・infer.js・calcfeat.js・engine.js(アプリと同じもの)が必要。
 6. Python版とアプリ版の計算が一致するか確かめる
結果は app_build/daily_report.json にまとめる。ok が false のときはアプリを更新しないこと。
"""
import argparse
import datetime
import glob
import json
import os
import re
import subprocess
import sys
import urllib.request

POKEAPI = "https://raw.githubusercontent.com/PokeAPI/pokeapi/master/data/v2/csv/{}.csv"
CSVS = ["pokemon_species", "pokemon_species_names", "pokemon_forms", "pokemon_form_names", "moves", "move_names",
        "abilities", "ability_names", "items", "item_names"]


def run(cmd, cwd=None, timeout=3600):
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, timeout=timeout)


def ensure_showdown(ps):
    if not os.path.isdir(ps):
        run(["git", "clone", "--depth", "1", "https://github.com/smogon/pokemon-showdown.git", ps])
    else:
        run(["git", "pull", "--ff-only"], cwd=ps)
    run(["npm", "install", "--silent"], cwd=ps, timeout=1800)
    if not os.path.exists(os.path.join(ps, "dist", "sim", "dex.js")):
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
    return cur, prev, f"シングル Reg {regs[-1][0]}-{regs[-1][1]}"


def ensure_pokeapi(folder):
    os.makedirs(folder, exist_ok=True)
    for name in CSVS:
        path = os.path.join(folder, name + ".csv")
        if not os.path.exists(path):
            req = urllib.request.Request(POKEAPI.format(name), headers={"User-Agent": "pokeai-daily"})
            with urllib.request.urlopen(req, timeout=60) as r, open(path, "wb") as f:
                f.write(r.read())


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--ps", default="../pokemon-showdown")
    ap.add_argument("--pokeapi", default="../pokeapi_csv")
    ap.add_argument("--min-rating", type=int, default=1250)
    ap.add_argument("--cur-max", type=int, default=3000)
    ap.add_argument("--prev-max", type=int, default=5000)
    ap.add_argument("--workers", type=int, default=4)
    args = ap.parse_args()
    py = sys.executable
    report = {"ok": False, "started": datetime.datetime.now(datetime.timezone(datetime.timedelta(hours=9))).isoformat()}
    try:
        ensure_showdown(args.ps)
        cur, prev, fmt_name = detect_formats(args.ps)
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
        if warns:
            report["warnings"] = warns
        report["replays"] = {f: len(glob.glob(f"data/replays/{f}/*.json")) for f in formats}
        # アプリ用の基本データ(ポケモン・技・使用率)を先に作る(正確なダメージ計算の特徴量に使う)
        run(["node", "tools/export_app.js", args.ps, cur, "app_build/app_dex_raw.json"])
        ensure_pokeapi(args.pokeapi)
        cur_n = report["replays"].get(cur, 0)
        usage_dirs = [f"data/replays/{cur}"] + ([f"data/replays/{prev}"] if prev and cur_n < 200 else [])
        base_app = [py, "tools/build_app_data.py", "--pokeapi", args.pokeapi, "--format-name", fmt_name, "--replays", *usage_dirs]
        run(base_app + ["--skip-models"])
        mr = args.min_rating
        run([py, "build_dataset.py", "--formats", *formats, "--min-rating", str(mr)])
        meta = json.load(open("data/dataset_meta.json", encoding="utf-8"))
        if meta["n_battle_decisions"] < 5000:
            # データが少ないとき(レギュが変わった直後など)は、少し下のレートまで使う
            mr = args.min_rating - 100
            run([py, "build_dataset.py", "--formats", *formats, "--min-rating", str(mr)])
        run(["node", "tools/calc_features.js"])
        run([py, "train.py"])
        m = json.load(open("models/meta.json", encoding="utf-8"))
        report.update(minRating=mr, decisions=m["n_decisions"], valTop1=m["val_top1"], valMaxDmg=m["val_top1_maxdmg"],
                      pvOverlap=m["pv_overlap"], pvLead=m["pv_lead"])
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
