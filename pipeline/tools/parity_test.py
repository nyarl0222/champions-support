"""アプリ(app/engine.js)の計算が Python版と一致するかを確かめる。

python tools/parity_test.py   → app_build/parity_cases.json を作る
node tools/parity_test.js     → 同じ場面をJavaScriptで計算して比べる
"""
import json
import os
import random
import sys

import lightgbm as lgb
import numpy as np

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), ".."))
from pokeai.dex import Dex  # noqa: E402
from pokeai.features import move_features, preview_features, state_features, switch_features, to_vector  # noqa: E402
from pokeai.tracker import BattleState, Mon  # noqa: E402

R = random.Random(42)
STATUSES = [None, None, None, "brn", "par", "psn", "tox", "slp", "frz"]
VOLS = ["substitute", "confusion", "leechseed", "taunt", "encore", "yawn", "perishsong"]
CONDS = ["stealthrock", "spikes", "toxicspikes", "stickyweb", "reflect", "lightscreen", "auroraveil", "tailwind"]


def rand_mon(app, nick, own, base_ids):
    sid = R.choice(base_ids)
    s = app["species"][sid]
    megas = [k for k, v in app["species"].items() if v["mega"] and v["base"] == sid]
    mega = bool(megas) and R.random() < 0.3
    species = R.choice(megas) if mega else sid
    pool = s["pool"] or []
    k = 4 if own else R.randint(0, 4)
    moves = R.sample(pool, min(k, len(pool)))
    return {"nick": nick, "species": species, "hp": round(R.random(), 2) if R.random() < 0.8 else 1.0,
            "status": R.choice(STATUSES), "boosts": {b: R.randint(-2, 3) for b in R.sample(["atk", "def", "spa", "spd", "spe"], R.randint(0, 3))},
            "moves": moves, "ability": R.choice(app["species"][species]["ab"]) if R.random() < 0.7 else None,
            "mega": mega, "vol": R.sample(VOLS, R.randint(0, 2)) if R.random() < 0.3 else [],
            "turns_in": R.randint(0, 5), "last_move": R.choice(moves + ["protect", None]) if moves else None,
            "fainted": False, "seen": True}


def scenario(app, base_ids):
    sc = {"turn": R.randint(1, 20), "weather": R.choice([None, None, "sunnyday", "raindance", "sandstorm", "snowscape"]),
          "terrain": R.choice([None, None, "electricterrain", "grassyterrain", "psychicterrain"]),
          "trickroom": R.random() < 0.15}
    for key, own in (("me", True), ("op", False)):
        mons = [rand_mon(app, f"{key}{i}", own, base_ids) for i in range(3)]
        for i, m in enumerate(mons[1:], 1):
            if R.random() < 0.3:
                m.update(fainted=True, hp=0.0)
            m["seen"] = R.random() < 0.6 or m["fainted"]
        if R.random() < 0.15:
            mons[0].update(fainted=True, hp=0.0)
        conds = {c: (R.randint(1, 3) if c == "spikes" else 1) for c in R.sample(CONDS, R.randint(0, 3))}
        sc[key] = {"mons": mons, "active": 0, "conds": conds, "teamsize": 3}
    sc["forced"] = sc["me"]["mons"][0]["fainted"]
    return sc


def to_state(sc):
    st = BattleState()
    st.turn, st.weather, st.terrain, st.trickroom = sc["turn"], sc["weather"], sc["terrain"], sc["trickroom"]
    objs = {}
    for key, sid in (("me", "p1"), ("op", "p2")):
        S = st.sides[sid]
        S.conds = dict(sc[key]["conds"])
        S.teamsize = sc[key]["teamsize"]
        objs[key] = []
        for i, md in enumerate(sc[key]["mons"]):
            m = Mon(md["nick"], md["species"])
            m.hp, m.status, m.boosts, m.moves = md["hp"], md["status"], dict(md["boosts"]), list(md["moves"])
            m.ability, m.mega, m.vol, m.turns_in = md["ability"], md["mega"], set(md["vol"]), md["turns_in"]
            m.last_move, m.fainted, m.seen = md["last_move"], md["fainted"], md["seen"]
            if md["seen"] or i == sc[key]["active"]:
                S.mons[m.nick] = m
            if i == sc[key]["active"]:
                S.active = m
            objs[key].append(m)
    return st, objs


def main():
    app = json.load(open("app/data.json", encoding="utf-8"))
    dex = Dex()
    base_ids = [k for k, v in app["species"].items() if not v["mega"] and v["pool"]]
    mb = lgb.Booster(model_file="models/battle.txt")
    mbr = lgb.Booster(model_file="models/bring.txt")
    mld = lgb.Booster(model_file="models/lead.txt")
    cols, pcols = app["battleCols"], app["pvCols"]
    cases = []
    for _ in range(400):
        sc = scenario(app, base_ids)
        st, objs = to_state(sc)
        sf = state_features(dex, st, "p1")
        rows = []
        a = st.sides["p1"].active
        if not sc["forced"]:
            for mid in a.moves:
                rows.append({**sf, **move_features(dex, st, "p1", mid, sf)})
        for m in objs["me"]:
            if m is not a and not m.fainted:
                rows.append({**sf, **switch_features(dex, st, "p1", m, sf, sc["forced"])})
        X = np.array([to_vector(r, cols) for r in rows], dtype=np.float32)
        scores = mb.predict(X).tolist() if len(rows) else []
        cases.append({"sc": sc, "rows": [to_vector(r, cols) for r in rows], "scores": scores})
    previews = []
    for _ in range(200):
        my = R.sample(base_ids, 6)
        op = R.sample(base_ids, 6)
        rows = preview_features(dex, my, op, app["opVocab"])
        X = np.array([to_vector(r, pcols) for r in rows], dtype=np.float32)
        previews.append({"my": my, "op": op, "rows": X.astype(float).tolist(),
                         "bring": mbr.predict(X, raw_score=True).tolist(), "lead": mld.predict(X, raw_score=True).tolist()})
    os.makedirs("app_build", exist_ok=True)
    with open("app_build/parity_cases.json", "w") as f:
        json.dump({"cases": cases, "previews": previews}, f, allow_nan=True)
    print("cases", len(cases), "rows", sum(len(c["rows"]) for c in cases), "previews", len(previews))


if __name__ == "__main__":
    main()
