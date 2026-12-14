"""公開する前に、アプリの画面を実際に動かして確かめる(GitHub Actions の update.yml から)。

  python pipeline/tools/ui_smoke.py _site

見本のパーティで、パーティの画面(分析の表)→ 選出(相手の6匹を入れる)→ 対戦を始める → 相手の先発を選ぶ →
おすすめが出る → 「なぜ?」の説明 → 対戦を終えて記録が残る、までを動かし、ページのエラーが1つでもあれば失敗にする。
"""
import json
import os
import sys
import threading
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer

from playwright.sync_api import sync_playwright

KEY = "champions-support-v1"


class Quiet(SimpleHTTPRequestHandler):
    def log_message(self, *a, **k):
        pass


def serve(root):
    srv = ThreadingHTTPServer(("127.0.0.1", 0), partial(Quiet, directory=root))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://127.0.0.1:{srv.server_address[1]}"


def main():
    root = os.path.abspath(sys.argv[1] if len(sys.argv) > 1 else "_site")
    data = json.load(open(os.path.join(root, "data.json"), encoding="utf-8"))
    # 相手: 使用率の上位6匹(メガシンカ後の姿でないもの)
    top = sorted((k for k, u in data.get("usage", {}).items() if k in data["species"] and not data["species"][k].get("mega")),
                 key=lambda k: (data["usage"][k].get("rank") or 999, -data["usage"][k].get("n", 0)))[:6]
    srv, base = serve(root)
    errors, steps = [], []
    with sync_playwright() as p:
        exe = os.environ.get("PW_CHROME")  # 手元で試すときに、入っている Chrome を使う
        b = p.chromium.launch(args=["--no-sandbox"], **({"executable_path": exe} if exe else {}))
        pg = b.new_page(viewport={"width": 420, "height": 1400})
        pg.on("pageerror", lambda e: errors.append(f"pageerror: {e}"))
        pg.on("console", lambda m: errors.append(f"console: {m.text}") if m.type == "error" else None)
        pg.on("dialog", lambda d: d.accept())

        def step(name, fn):
            try:
                fn()
                steps.append(f"ok  {name}")
            except Exception as e:
                errors.append(f"{name}: {e}")
                steps.append(f"NG  {name}: {str(e)[:200]}")

        pg.goto(base + "/index.html#party")
        pg.wait_for_function("() => window.__app && window.__app.S", timeout=60000)
        pg.wait_for_timeout(1500)

        def party():
            for k in ["types", "speed", "mu", "cov"]:
                pg.locator(f'details[data-an="{k}"] summary').click()
            pg.wait_for_timeout(1500)
            n = pg.evaluate("() => [...document.querySelectorAll('details[data-an] .anb')].filter(x => x.innerHTML.length > 50).length")
            assert n == 4, f"分析の表が {n}/4"
        step("パーティの分析", party)

        def pick():
            pg.evaluate("(op) => { const S = __app.S; S.opp6 = op; S.sampleOpp = false; S.pick = null; S.battle = null; location.hash = '#pick'; __app.rerender(); }", top)
            pg.wait_for_timeout(2500)
            assert pg.locator('[data-act="start"]').is_enabled(), "選出が決まらない"
        step("選出", pick)

        def battle():
            pg.locator('[data-act="start"]').click()
            pg.wait_for_timeout(1500)
            pg.locator('[data-act="act"][data-s="op"]').first.click()
            pg.wait_for_timeout(2500)
            n = pg.locator('#recs [data-act="use"]').count()
            assert n >= 2, f"おすすめの候補が {n} 個"
        step("対戦のおすすめ", battle)

        def why():
            pg.locator('[data-act="why"]').first.click()
            pg.wait_for_timeout(1500)
            t = pg.inner_text("#chat")
            assert "なぜ" in t and len(t) > 200, "説明が出ない"
            pg.keyboard.press("Escape")
        step("なぜ?の説明", why)

        def finish():
            pg.evaluate("() => { const B = __app.S.battle; B.me.mons.forEach(m => { m.hp = 0; }); __app.rerender(); }")
            pg.wait_for_timeout(1500)
            n = len(pg.evaluate(f"() => JSON.parse(localStorage.getItem('{KEY}')).records || []"))
            assert n >= 1, "記録が残らない"
        step("対戦の記録", finish)
        b.close()
    srv.shutdown()
    print("\n".join(steps))
    if errors:
        print("\n画面のエラー:\n" + "\n".join(errors[:20]))
        sys.exit(1)
    print("画面の動きは問題ありません")


if __name__ == "__main__":
    main()
