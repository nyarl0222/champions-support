"""pipeline の道具で共通に使うもの(コマンドの実行・時刻・自己対戦の呼び出し・今の方針)。

tools/ の中から `import common` で使う(tools/ を sys.path に入れてから)。
"""
import datetime
import json
import os
import subprocess

JST = datetime.timezone(datetime.timedelta(hours=9))


def run(cmd, cwd=None, timeout=None):
    """コマンドを表示してから動かす。失敗したら例外"""
    print("$", " ".join(cmd), flush=True)
    subprocess.run(cmd, cwd=cwd, check=True, timeout=timeout)


def now_jst(spec="seconds"):
    return datetime.datetime.now(JST).isoformat(timespec=spec)


def read_json(path, default=None):
    """JSON を読む。ファイルがなければ default"""
    if not os.path.exists(path):
        return default
    with open(path, encoding="utf-8") as f:
        return json.load(f)


def write_json(path, obj, compact=False):
    os.makedirs(os.path.dirname(path) or ".", exist_ok=True)
    with open(path, "w", encoding="utf-8") as f:
        if compact:
            json.dump(obj, f, separators=(",", ":"))
        else:
            json.dump(obj, f, ensure_ascii=False, indent=1)


def selfplay(mode, args, a, b, games, minutes, seed, out):
    """自己対戦で2つの方針を比べる(node selfplay/run.js)。
    mode: "arena"(A と B を直接戦わせる。a は方針1つ)か "paired"(同じ試合で、候補ごとに B との勝ち負けの差を見る。a は候補の一覧)。
    args には app・ps・teams・replays・workers が要る。結果(out の JSON)を返す"""
    cmd = ["node", "selfplay/run.js", mode, "--app", args.app, "--ps", args.ps, "--games", str(games), "--a", json.dumps(a), "--b", json.dumps(b),
           "--seed", str(seed), "--minutes", f"{minutes:.2f}", "--out", out, "--teams", args.teams]
    if getattr(args, "replays", None):
        cmd += ["--replays", args.replays]
    if getattr(args, "workers", 0):
        cmd += ["--workers", str(args.workers)]
    run(cmd, timeout=int(minutes * 60) + 900)
    return read_json(out)


def champion_spec(state):
    """今の方針(status/rl の勝率モデルと、行動の差のモデル)。重みが0なら使わない"""
    rl_path, q_path, adv_path = os.path.join(state, "rl.json"), os.path.join(state, "q.json"), os.path.join(state, "adv.json")
    rl = read_json(rl_path, {})
    w = rl.get("w", 0) or 0
    spec = {"q": q_path, "qw": w} if os.path.exists(q_path) and w > 0 else {"q": None}
    if os.path.exists(adv_path):
        aw = read_json(adv_path, {}).get("w", 0) or 0
        if aw > 0:
            spec.update(adv=adv_path, aw=aw)
    return spec
