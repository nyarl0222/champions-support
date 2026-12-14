"""定期実行の門番(GitHub Actions から使う。トークン: GH_TOKEN、リポジトリ: GITHUB_REPOSITORY)。

GitHub の時間指定の実行は、混み具合で大きく遅れたり、とばされたりする。そこで時間指定を多めに並べておき、
ここで「前の実行から十分たったか」を見て、たっていないときは何もしないで終える。

  # 前の(うまくいった・動いている)実行から --min-hours 時間たっていれば run=true
  python tools/gate.py check --workflow update.yml --min-hours 2.5
  # --workflow の実行が --after-hours 時間以上なく、いま動いてもいなければ、起動する
  python tools/gate.py kick --workflow rl.yml --after-hours 26
"""
import argparse
import datetime
import json
import os
import sys
import urllib.request


def api(path, method="GET", body=None):
    url = f"https://api.github.com/repos/{os.environ['GITHUB_REPOSITORY']}/{path}"
    req = urllib.request.Request(url, method=method, data=json.dumps(body).encode() if body is not None else None)
    req.add_header("Authorization", f"Bearer {os.environ.get('GH_TOKEN') or os.environ.get('GITHUB_TOKEN')}")
    req.add_header("Accept", "application/vnd.github+json")
    with urllib.request.urlopen(req, timeout=30) as r:
        txt = r.read().decode()
    return json.loads(txt) if txt else {}


def runs(workflow):
    me = os.environ.get("GITHUB_RUN_ID")
    out = api(f"actions/workflows/{workflow}/runs?per_page=30").get("workflow_runs", [])
    return [r for r in out if str(r["id"]) != str(me)]


def age_hours(r):
    t = datetime.datetime.fromisoformat(r["created_at"].replace("Z", "+00:00"))
    return (datetime.datetime.now(datetime.timezone.utc) - t).total_seconds() / 3600


def output(key, value):
    print(f"{key}={value}")
    p = os.environ.get("GITHUB_OUTPUT")
    if p:
        with open(p, "a", encoding="utf-8") as f:
            f.write(f"{key}={value}\n")


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("mode", choices=["check", "kick"])
    ap.add_argument("--workflow", required=True)
    ap.add_argument("--min-hours", type=float, default=2.5)
    ap.add_argument("--after-hours", type=float, default=26)
    args = ap.parse_args()
    try:
        rs = runs(args.workflow)
    except Exception as e:  # 調べられないときは、ふだんどおり動かす(止めない)
        print("前の実行を調べられませんでした:", e)
        if args.mode == "check":
            output("run", "true")
        return
    busy = [r for r in rs if r["status"] in ("queued", "in_progress", "waiting", "pending", "requested")]
    good = [r for r in rs if r["status"] == "completed" and r["conclusion"] == "success"]
    if args.mode == "check":
        recent = [r for r in busy + good if age_hours(r) < args.min_hours]
        if recent:
            r = recent[0]
            print(f"{args.workflow}: {age_hours(r):.1f}時間前の実行({r['status']}・{r['event']})があるので、今回は何もしません")
            output("run", "false")
        else:
            output("run", "true")
        return
    # kick
    if busy:
        print(f"{args.workflow} は動いています")
        return
    last = min((age_hours(r) for r in rs), default=None)
    if last is None or last > args.after_hours:
        print(f"{args.workflow} が {('一度も' if last is None else f'{last:.1f}時間')} 動いていないので、起動します")
        api(f"actions/workflows/{args.workflow}/dispatches", method="POST", body={"ref": "main"})
    else:
        print(f"{args.workflow}: 最後の実行は {last:.1f} 時間前")


if __name__ == "__main__":
    sys.exit(main())
