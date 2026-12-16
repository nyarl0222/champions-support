"""公開する前に、アプリの画面を実際に動かして確かめる(GitHub Actions の update.yml から)。

  python pipeline/tools/ui_smoke.py _site

見本のパーティで、パーティの画面(分析の表)→ 選出(相手の6匹を入れる)→ 対戦を始める → 相手の先発を選ぶ →
おすすめが出る → 「なぜ?」の説明・用語の説明 → ターンの結果を入れ直す → 狭い画面・大きい文字ではみ出さない
→ 1つ戻す・やり直す → 設定 → 対戦を終えて記録が残る → 戦績を消して元に戻す、までを動かし、ページのエラーが1つでもあれば失敗にする。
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
            # その場で開く説明と、そこから「AIに聞く」で続ける
            pg.locator('#recs [data-act="why"]').first.click()
            pg.wait_for_timeout(800)
            t = pg.inner_text("#recs .whyin")
            assert len(t) > 80, "その場の説明が出ない"
            pg.locator('#recs .whyin [data-act="whychat"]').click()
            pg.wait_for_timeout(1200)
            t = pg.inner_text("#chat")
            assert "なぜ" in t and len(t) > 200, "説明が出ない"
            pg.keyboard.press("Escape")
            pg.wait_for_timeout(300)
        step("なぜ?の説明", why)

        def dcalc():
            # ダメージ計算の画面: 場の2匹で開く → 向きを入れ替える → 天気・能力ポイントを変える → 閉じる
            assert pg.locator('#recs [data-act="dcalc"]').count() >= 1, "おすすめのダメージから計算の画面を開けない"
            pg.locator('header [data-act="dcalc"]').click()
            pg.wait_for_timeout(800)
            try:
                # 「技をくらべる」のいちばん上(いちばん効く技)にする
                if pg.locator('#dcCmp [data-act="dcmove"]').count():
                    pg.locator('#dcCmp [data-act="dcmove"]').first.click()
                    pg.wait_for_timeout(500)
                t = pg.inner_text("#dcRes")
                assert "→" in t and ("%" in t or "効果なし" in t), "ダメージが出ない: " + t[:80]
                pg.locator('#dcB [data-act="dcswap"]').click()
                pg.wait_for_timeout(500)
                t2 = pg.inner_text("#dcRes")
                assert "%" in t2 or "効果なし" in t2 or "変化技" in t2 or "選んで" in t2, "向きを入れ替えると出ない: " + t2[:80]
                pg.locator('#dcB details.dcfield summary').click()
                pg.select_option('#dcB [data-dc="f.weather"]', 'sandstorm')
                pg.wait_for_timeout(400)
                pg.fill('#dcB [data-dc="d.sp.hp"]', '32')
                pg.locator('#dcB [data-dc="d.sp.hp"]').dispatch_event('change')
                pg.wait_for_timeout(500)
                assert pg.evaluate("() => DC && DC.f.weather === 'sandstorm' && DC.d.sp.hp === 32"), "入れたものが計算に入らない"
            finally:
                pg.evaluate("() => { if (document.getElementById('dcalc').classList.contains('on')) closeLayer('dcalc'); }")
                pg.wait_for_timeout(300)
        step("ダメージ計算の画面", dcalc)

        def term():
            b = pg.locator('#recs [data-act="term"]').first
            b.click()
            pg.wait_for_timeout(300)
            assert pg.locator("#tip").count() == 1 and len(pg.inner_text("#tip")) > 10, "用語の説明が出ない"
            pg.mouse.click(5, 300)
            pg.wait_for_timeout(200)
            assert pg.locator("#tip").count() == 0, "用語の説明が閉じない"
        step("用語の説明", term)

        def redo():
            # 結果を入れずに閉じても、記録したあとでも、同じ入力から入れ直せる
            pg.locator('#recs [data-act="use"][data-k="move"]').first.click()
            pg.wait_for_timeout(1500)
            pg.locator('[data-act="tact"]').first.click()
            pg.wait_for_timeout(800)
            v = pg.locator("[data-act=tact].on").first.get_attribute("data-v")
            pg.locator('[data-act="fclose"]').first.click()
            pg.wait_for_timeout(800)
            pg.locator('#toast [data-act="reform"]').click()
            pg.wait_for_timeout(1500)
            assert pg.locator("#form.on").count() == 1, "入れ直す画面が開かない"
            assert pg.locator(f'[data-act=tact].on[data-v="{v}"]').count() == 1, "選んだ行動が残っていない"
            turn = pg.evaluate("() => __app.S.battle.turn")
            pg.locator('[data-act="tsave"]').click()
            pg.wait_for_timeout(1200)
            pg.locator('#toast [data-act="reform"]').click()
            pg.wait_for_timeout(1500)
            assert pg.locator("#form.on").count() == 1, "記録したあとに入れ直せない"
            assert pg.evaluate("() => __app.S.battle.turn") == turn, "入れ直しでターンがずれた"
            pg.locator('[data-act="tsave"]').click()
            pg.wait_for_timeout(1200)
        step("ターンの結果を入れ直す", redo)

        def fit():
            # 390px の幅で、ふつうの文字と大きい文字のどちらでも、横にはみ出す部品がない(横に動かせる表の中は除く)
            pg.set_viewport_size({"width": 390, "height": 844})
            js = """() => { const bad = [];
              const scrollable = e => { for (let a = e.parentElement; a && a !== document.body; a = a.parentElement) { const o = getComputedStyle(a).overflowX; if (o === 'auto' || o === 'scroll' || o === 'hidden') return true; } return false; };
              for (const e of document.querySelectorAll('main *')) { const r = e.getBoundingClientRect(); if (!r.width || !e.offsetParent && getComputedStyle(e).position !== 'fixed') continue;
                if (r.right > innerWidth + 1 && !scrollable(e)) bad.push((e.className || e.tagName) + ':' + Math.round(r.right)); }
              return bad.slice(0, 5); }"""
            bad = []
            for big in [False, True]:
                pg.evaluate(f"() => document.documentElement.classList.toggle('big', {str(big).lower()})")
                for v in ["party", "pick", "battle"]:
                    pg.evaluate(f"() => {{ location.hash = '#{v}'; __app.rerender(); }}")
                    pg.wait_for_timeout(1200)
                    for x in pg.evaluate(js):
                        bad.append(f"{v}{'(大)' if big else ''} {x}")
            pg.evaluate("() => document.documentElement.classList.remove('big')")
            assert not bad, "はみ出し: " + ", ".join(bad[:6])
        step("狭い画面・大きい文字", fit)

        def undo_redo():
            # 1つ戻すと何を戻したかが出て、「やり直す」で元に戻る
            t0 = pg.evaluate("() => __app.S.battle.turn")
            pg.locator('#recs [data-act="undo"]').first.click()
            pg.wait_for_timeout(600)
            assert pg.locator("#toast").count() == 1, "1つ戻したことが出ない"
            t1 = pg.evaluate("() => __app.S.battle.turn")
            pg.locator('#toast [data-act="redo"]').click()
            pg.wait_for_timeout(800)
            assert pg.evaluate("() => __app.S.battle.turn") == t0 and t1 <= t0, "やり直すで元に戻らない"
        step("1つ戻す・やり直す", undo_redo)

        def emergency_exit():
            # ききかいひ: 自分のHPが半分以下になったら、交代先を選ぶ画面になる
            pg.evaluate("() => { const S = __app.S, B = S.battle, m = B.me.mons[B.me.active]; S.team[m.slot].ability = 'emergencyexit'; m.abilityNow = 'emergencyexit'; m.hp = 0.9; __app.rerender(); }")
            pg.wait_for_timeout(500)
            pg.locator('#recs [data-act="use"][data-k="move"]').first.click()
            pg.wait_for_timeout(1200)
            # 相手の攻撃技を選ぶ(変化技だと自分のHPは減らない)
            pg.evaluate("() => { const b = [...document.querySelectorAll('#tActC [data-act=tact]')].find(x => { const m = D.moves[x.dataset.v]; return m && m.cat !== 'Status'; }); if (b) b.click(); }")
            pg.wait_for_timeout(500)
            mx = pg.evaluate("() => +document.getElementById('tMA').max")
            pg.fill("#tMA", str(max(1, int(mx * 0.3))))
            pg.locator('[data-act="tsave"]').click()
            pg.wait_for_timeout(1500)
            ok = pg.evaluate("() => { const B = __app.S.battle; return !!(B.pivot && B.pivot.ee) || B.me.mons[B.me.active].hp <= 0; }")
            assert ok, "ききかいひで交代先を選ぶ画面にならない"
            pg.locator('[data-act="undo"]').first.click()
            pg.wait_for_timeout(800)
        step("ききかいひ", emergency_exit)

        def turn_flow():
            # ターンの結果を入れたあとの流れ: 守る技に触れた・みがわり・しろいハーブ・片方のHPだけ入れたとき・HPの変化から持ち物が分かる・設置技の端数
            r = pg.evaluate(r"""() => {
              const S = __app.S, keep = JSON.stringify({team: S.team, battle: S.battle, opp6: S.opp6, pick: S.pick, hist: S.hist, td: S.turnDraft || null}), out = [];
              const Z = {hp: 0, atk: 0, def: 0, spa: 0, spd: 0, spe: 0}, T = (sp, o) => Object.assign({species: sp, ability: D.species[sp].ab[0], moves: ['earthquake'], mega: null, item: null, nature: 'serious', sp: Object.assign({}, Z)}, o || {});
              const set = (me, op, mon) => { S.team[0] = me; S.team[1] = T('volcarona', {moves: ['flamethrower'], ability: 'flamebody'}); S.opp6 = [op, 'heatran', 'dragonite', 'primarina', 'golisopod', 'gholdengo', 'umbreon'].filter((x, i, a) => a.indexOf(x) === i).slice(0, 6);
                S.hist = []; S.turnDraft = null; S.pick = {sel: [0, 1, 2], lead: 0, auto: false}; startBattle(false); S.battle.op.active = 0; Object.assign(S.battle.op.mons[0], {seen: true}, mon || {}); rerender(); };
              const put = v => { for (const k in v) { const e = document.getElementById(k); e.value = v[k]; e.dispatchEvent(new Event('input', {bubbles: true})); } };
              const play = (id, f, v) => { doUse('move', id); Object.assign(formCtx, f); drawTurnForm(); put(v || {}); drawTurnPreview(); const ma = +document.getElementById('tMA').value; saveTurn(); return ma; };
              try {
                set(T('garchomp', {moves: ['dragonclaw']}), 'aegislash'); play('dragonclaw', {opAct: 'kingsshield'}); out.push(['キングシールド', (myActive().boosts.atk || 0) === -1]);
                set(T('dragapult', {moves: ['dracometeor']}), 'heatran', {vol: ['substitute'], subHP: 0.25}); play('dracometeor', {opAct: 'stealthrock', subBroke: {op: true}}); out.push(['みがわり(とくこう-2・消えた)', myActive().boosts.spa === -2 && !oppActive().vol.includes('substitute') && oppActive().hp === 1]);
                set(T('blastoise', {moves: ['shellsmash'], item: 'whiteherb'}), 'heatran'); play('shellsmash', {opAct: 'stealthrock'}); out.push(['しろいハーブ', !myActive().boosts.def && myActive().boosts.spa === 2 && myItem(myActive()) === null]);
                set(T('garchomp', {moves: ['dragonclaw'], item: 'lifeorb'}), 'heatran'); out.push(['いのちのたまのHPが自動で入る', play('dragonclaw', {opAct: 'stealthrock'}, {tOA: 70}) === 183 - 18]);
                set(T('garchomp', {moves: ['swordsdance']}), 'umbreon', {hp: 0.5}); play('swordsdance', {opAct: 'yawn'}, {tOA: 56}); out.push(['たべのこしが分かる', oppActive().item === 'leftovers']);
                set(T('garchomp', {moves: ['swordsdance']}), 'heatran'); S.battle.me.conds = {stealthrock: 1, spikes: 1}; doUse('switch', S.battle.me.mons.findIndex(m => m.species === 'volcarona')); closeForm(); out.push(['設置技の端数', Math.round(myActive().hp * 160) === 60]);
              } finally { const k = JSON.parse(keep); S.team = k.team; S.battle = k.battle; S.opp6 = k.opp6; S.pick = k.pick; S.hist = k.hist; S.turnDraft = k.td; rerender(); }
              return out; }""")
            pg.wait_for_timeout(500)
            ng = [x[0] for x in r if not x[1]]
            assert len(r) == 6 and not ng, "ターンの流れがちがう: " + "・".join(ng)
        step("ターンの流れ(特性・持ち物・みがわり)", turn_flow)

        def ja_import():
            r = pg.evaluate("() => { const a = parseShowdown('ガブリアス ＠ きあいのタスキ\\n特性: さめはだ\\nようき な性格\\n- じしん\\n- がんせきふうじ'); return a.team.length === 1 && a.team[0].species === 'garchomp' && a.team[0].item === 'focussash' && a.team[0].nature === 'jolly' && a.team[0].moves.length === 2 && !a.bad.length; }")
            assert r, "日本語の名前のパーティを読み込めない"
        step("日本語のパーティを読み込む", ja_import)

        def settings():
            pg.locator('[data-act="settings"]').first.click()
            pg.wait_for_timeout(500)
            txt = pg.inner_text("#form")
            assert "学習の状態" in txt and "上位勢まね" in txt, "設定に学習の状態が出ない"
            pg.locator('[data-act="fclose"]').first.click()
            pg.wait_for_timeout(300)
        step("設定(学習の状態)", settings)

        def finish():
            pg.evaluate("() => { const B = __app.S.battle; B.me.mons.forEach(m => { m.hp = 0; }); __app.rerender(); }")
            pg.wait_for_timeout(1500)
            n = len(pg.evaluate(f"() => JSON.parse(localStorage.getItem('{KEY}')).records || []"))
            assert n >= 1, "記録が残らない"
        step("対戦の記録", finish)

        def rec_open():
            # 記録を開いて、メモを残せる
            pg.locator('[data-act="recopen"]').first.click()
            pg.wait_for_timeout(500)
            pg.fill("#recMemo", "テストのメモ")
            pg.locator('[data-act="recmemo"]').click()
            pg.wait_for_timeout(300)
            assert pg.evaluate("() => (__app.S.records || []).some(r => r.memo === 'テストのメモ')"), "記録にメモが残らない"
            pg.locator('[data-act="fclose"]').first.click()
            pg.wait_for_timeout(300)
        step("記録を開いてメモ", rec_open)

        def chat_calc():
            # AIに聞く: ダメージ・素早さくらべ・パーティの弱点
            r = pg.evaluate("() => { const t = q => { const a = X.answer(q, chatCtx()); const d = document.createElement('div'); d.innerHTML = a.html || ''; return d.textContent; }; return [t('ガブリアスのじしんでサーフゴーは何%?'), t('ガブリアスとサーフゴーどっちが速い?'), t('このパーティの弱点は?')]; }")
            assert "%" in r[0] and "→" in r[0], "ダメージを答えられない: " + r[0][:60]
            assert "最速" in r[1], "素早さくらべを答えられない: " + r[1][:60]
            assert "抜群" in r[2] or "ありません" in r[2], "パーティの弱点を答えられない: " + r[2][:60]
        step("AIに聞く(計算)", chat_calc)

        def rec_undo():
            # 戦績を消しても、すぐなら「元に戻す」で戻せる
            n0 = pg.evaluate("() => (__app.S.records || []).length")
            pg.locator('[data-act="delrecid"]').first.click()
            pg.wait_for_timeout(500)
            assert pg.evaluate("() => (__app.S.records || []).length") == n0 - 1, "戦績が消えない"
            pg.locator('#toast [data-act="recundo"]').click()
            pg.wait_for_timeout(500)
            assert pg.evaluate("() => (__app.S.records || []).length") == n0, "消した戦績が元に戻らない"
        step("戦績を消して元に戻す", rec_undo)
        b.close()
    srv.shutdown()
    print("\n".join(steps))
    if errors:
        print("\n画面のエラー:\n" + "\n".join(errors[:20]))
        sys.exit(1)
    print("画面の動きは問題ありません")


if __name__ == "__main__":
    main()
