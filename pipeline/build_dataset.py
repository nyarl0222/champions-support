"""リプレイのログを「その場面で上位プレイヤーが選んだ行動」の学習データに変える。

例:
  python build_dataset.py --min-rating 1250
  python build_dataset.py --formats gen9championsbssregmd gen9championsbssregmc --min-rating 1250

出力: data/dataset.npz と data/dataset_meta.json
 - battle: ターンごとの行動(技か交代)と、ひんし後などの交代先
 - preview: 選出(6匹から3匹と先発)
"""
import argparse
import collections
import hashlib
import glob
import json
import os
import random

import numpy as np

from pokeai.dex import Dex, to_id
from pokeai.features import (ACTION_KEYS, move_features, preview_features, state_features,
                             switch_features, to_vector)
from pokeai.tracker import BattleState, Mon, split_ident


def base_of(dex, sid):
    s = dex.sp(sid)
    return s["baseSpecies"] if s else sid


def mon_scn(m, side=None, foe=False):
    d = {"species": m.species, "hp": m.hp, "status": m.status, "boosts": dict(m.boosts), "moves": list(m.moves),
         "item": m.item, "itemGone": bool(getattr(m, "item_gone", False)), "ability": m.ability}
    # ダメージ計算に効く状態(アプリ・自己対戦と同じ): 変わったタイプ、へんげんじざいを使った、もらいび、相手の持ち物が分からない
    if getattr(m, "types", None):
        d["typesNow"] = list(m.types)
    if getattr(m, "protean_used", False):
        d["proteanUsed"] = True
    if "flashfire" in m.vol:
        d["flashFire"] = True
    if m.vol:
        d["vol"] = sorted(m.vol)  # かいふくふうじ・バインドなど(計算で使う)
    if foe and not m.item and not getattr(m, "item_gone", False):
        d["itemUnknown"] = True
    if side is not None:
        # まだメガシンカしておらず、その側もメガシンカを使っていない(計算ではメガシンカ後の姿で動く)
        d["canMega"] = (not side.used_mega) and (not m.mega)
    return d


def hindsight(lines):
    """対戦全体を見て、各プレイヤーが自分で知っていた情報(自分の技・持ち物・特性・選出)を集める"""
    final = BattleState()
    first_species = {}
    lead = {}
    for ln in lines:
        p = ln.split("|")
        if len(p) > 3 and p[1] in ("switch", "drag", "replace"):
            sid, nick = split_ident(p[2])
            first_species.setdefault((sid, nick), to_id(p[3].split(",")[0]))
            if p[1] == "switch" and final.turn == 0:
                lead.setdefault(sid, nick)
        final.feed(ln)
    return final, first_species, lead


class Collector:
    def __init__(self, dex, op_vocab):
        self.dex = dex
        self.op_vocab = op_vocab
        self.battle_rows, self.battle_y, self.battle_g, self.battle_w = [], [], [], []
        self.pv_rows, self.pv_bring, self.pv_lead, self.pv_g, self.pv_w = [], [], [], [], []
        self.pv_rid = []
        self.pv_r = []
        self.pv_scn = []  # 選出の相性計算用(グループと同じ順)
        self.battle_cols = None
        self.pv_cols = None
        self.gid = 0
        self.pgid = 0
        self.groups_meta = []  # (replay, sid, kind)
        self.scenarios = []  # 計算の特徴量用の場面(グループと同じ順)
        self.stats = collections.Counter()

    # 盤面のうち、視点側の自分のポケモンにだけ「本人が知っていた情報」を入れる
    def _apply_view(self, st, sid, final):
        saved = []
        for nick, m in st.sides[sid].mons.items():
            fm = final.sides[sid].mons.get(nick)
            if fm is None:
                continue
            saved.append((m, m.moves, m.item, m.ability))
            m.moves = list(fm.moves)
            m.item = m.item or fm.item
            m.ability = m.ability or fm.ability
        return saved

    @staticmethod
    def _restore(saved):
        for m, mv, it, ab in saved:
            m.moves, m.item, m.ability = mv, it, ab

    def _bench_candidates(self, st, sid, final, first_species):
        side = st.sides[sid]
        out = []
        for nick, fm in final.sides[sid].mons.items():
            m = side.mons.get(nick)
            if m is None:
                m = Mon(nick, first_species.get((sid, nick), fm.species))
                m.moves = list(fm.moves)
                m.ability = fm.ability
                m.item = fm.item
            if m.fainted or m is side.active:
                continue
            out.append(m)
        return out

    def make_decision(self, st, sid, final, first_species, forced):
        """候補の行動ごとの特徴量を作る。ラベルはあとで決まる"""
        side = st.sides[sid]
        op = st.sides[st.other(sid)]
        if op.active is None or side.active is None:
            return None
        saved = self._apply_view(st, sid, final)
        try:
            sf = state_features(self.dex, st, sid)
            cands, sc_c, bench = [], [], []
            if not forced:
                for mid in side.active.moves[:4]:
                    cands.append((("move", mid), move_features(self.dex, st, sid, mid, sf)))
                    sc_c.append({"kind": "move", "id": mid})
            for m in self._bench_candidates(st, sid, final, first_species):
                cands.append((("switch", m.nick), switch_features(self.dex, st, sid, m, sf, forced)))
                sc_c.append({"kind": "switch", "b": len(bench)})
                bench.append(mon_scn(m, side))
            scn = {"field": {"weather": st.weather, "terrain": st.terrain, "trickroom": st.trickroom,
                             "gravity": bool(getattr(st, "gravity", False)),
                             "meConds": dict(side.conds), "opConds": dict(op.conds)},
                   "me": {"active": mon_scn(side.active, side), "bench": bench}, "op": {"active": mon_scn(op.active, op, foe=True)},
                   "cands": sc_c, "forced": forced}
        finally:
            self._restore(saved)
        if len(cands) < 2:
            return None
        return {"sf": sf, "cands": cands, "scn": scn}

    def commit(self, dec, label, weight, meta):
        keys = [c[0] for c in dec["cands"]]
        if label not in keys:
            self.stats["label_not_in_cands"] += 1
            return
        if self.battle_cols is None:
            self.battle_cols = list(dec["sf"].keys()) + ACTION_KEYS
        for key, af in dec["cands"]:
            row = {**dec["sf"], **af}
            self.battle_rows.append(to_vector(row, self.battle_cols))
            self.battle_y.append(1 if key == label else 0)
            self.battle_g.append(self.gid)
            self.battle_w.append(weight)
        self.groups_meta.append(meta)
        self.scenarios.append(dec["scn"])
        self.gid += 1
        self.stats["switch_label" if label[0] == "switch" else "move_label"] += 1

    def add_preview(self, st, sid, final, first_species, lead, weight):
        side, op = st.sides[sid], st.sides[st.other(sid)]
        if len(side.preview) != 6 or len(op.preview) != 6:
            return
        brought = [first_species.get((sid, n)) for n in final.sides[sid].mons]
        brought = {base_of(self.dex, s) for s in brought if s}
        if len(brought) < side.teamsize:
            self.stats["preview_incomplete"] += 1
            return
        lead_sp = base_of(self.dex, first_species.get((sid, lead.get(sid)), ""))
        rows = preview_features(self.dex, side.preview, op.preview, self.op_vocab)
        # 自分の技・持ち物は「その試合で見えたか」が選出と結びつくので使わない(どちらも上位勢がよく使う技で計算する)
        self.pv_scn.append({"my": [{"species": x} for x in side.preview], "op": [{"species": x} for x in op.preview]})
        if self.pv_cols is None:
            self.pv_cols = list(rows[0].keys())
        for s, r in zip(side.preview, rows):
            b = base_of(self.dex, s)
            self.pv_rows.append(to_vector(r, self.pv_cols))
            self.pv_bring.append(1 if b in brought else 0)
            self.pv_lead.append(1 if b == lead_sp else 0)
            self.pv_g.append(self.pgid)
            self.pv_w.append(weight)
            self.pv_rid.append(self.cur_rid)
            self.pv_r.append(self.cur_rating)
        self.pgid += 1

    def process(self, rid, log, min_rating, fmt_weight, with_pv=True):
        self.cur_rid = rid
        lines = log.split("\n")
        final, first_species, lead = hindsight(lines)
        ratings = {s: final.sides[s].rating or 0 for s in ("p1", "p2")}
        use = {s: ratings[s] >= min_rating for s in ratings}
        if not any(use.values()):
            return
        weight = {s: fmt_weight * (1.0 + max(0, ratings[s] - min_rating) / 300.0) for s in ratings}
        st = BattleState()
        pending = {"p1": None, "p2": None}
        previewed = False
        for ln in lines:
            p = ln.split("|")
            cmd = p[1] if len(p) > 1 else ""
            if cmd == "start" and not previewed:
                previewed = True
                for s in ("p1", "p2"):
                    if use[s] and with_pv:
                        self.cur_rating = ratings[s]
                        self.add_preview(st, s, final, first_species, lead, weight[s])
            if st.turn >= 1 and cmd in ("switch", "move", "cant", "faint"):
                sid, nick = split_ident(p[2]) if len(p) > 2 else (None, None)
                if sid in pending:
                    if cmd == "switch":
                        if pending[sid]:
                            self.commit(pending[sid], ("switch", nick), weight[sid], (rid, sid, "turn", ratings[sid]))
                            pending[sid] = None
                        elif use[sid]:
                            # ひんし後やとんぼがえり後など、ターンの途中での交代先選び
                            dec = self.make_decision(st, sid, final, first_species, forced=True)
                            if dec:
                                self.commit(dec, ("switch", nick), weight[sid], (rid, sid, "forced", ratings[sid]))
                    elif cmd == "move" and pending[sid]:
                        tags = [x for x in p[4:] if x.startswith("[from]")]
                        if tags:
                            self.stats["skip_locked"] += 1
                        else:
                            self.commit(pending[sid], ("move", to_id(p[3])), weight[sid], (rid, sid, "turn", ratings[sid]))
                        pending[sid] = None
                    elif cmd in ("cant", "faint") and pending[sid]:
                        if st.sides[sid].active and st.sides[sid].active.nick == nick:
                            pending[sid] = None
                            self.stats["skip_" + cmd] += 1
            st.feed(ln)
            if cmd == "turn":
                for s in ("p1", "p2"):
                    pending[s] = None
                    a = st.sides[s].active
                    if use[s] and a and not a.fainted:
                        pending[s] = self.make_decision(st, s, final, first_species, forced=False)


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--formats", nargs="+", default=["gen9championsbssregmd", "gen9championsbssregmc"])
    ap.add_argument("--weights", nargs="+", type=float, default=None,
                    help="形式ごとの重み。省略時は最初の形式(今のレギュ)を1.0、それ以外を0.5")
    ap.add_argument("--min-rating", type=int, default=1250, help="このレート以上のプレイヤーの行動だけを使う")
    ap.add_argument("--replays", default="data/replays")
    ap.add_argument("--out", default="data/dataset.npz")
    ap.add_argument("--vocab-size", type=int, default=120)
    ap.add_argument("--limits", nargs="+", type=int, default=None, help="形式ごとに使うリプレイの最大数(0は全部)。レートの高い順に使う")
    ap.add_argument("--pv-formats", type=int, default=2,
                    help="選出の学習に使う形式の数(最初から)。選出はその時の流行で変わるので、古いレギュは行動の学習だけに使う")
    args = ap.parse_args()

    dex = Dex()
    files = []
    weights = args.weights or [1.0] + [0.5] * (len(args.formats) - 1)
    limits = args.limits or [0] * len(args.formats)
    for fmt, w, lim in zip(args.formats, weights, limits):
        fs = sorted(glob.glob(os.path.join(args.replays, fmt, "*.json")))
        if lim:
            fs = sorted(fs, key=lambda f: -(json.load(open(f, encoding="utf-8")).get("rating") or 0))[:lim]
            fs = sorted(fs)
        print(f"{fmt}: {len(fs)} 件 (重み {w})")
        files += [(f, w, args.formats.index(fmt) < args.pv_formats) for f in fs]

    # 選出の特徴量に使う「よく見るポケモン」の一覧を先に作る
    cnt = collections.Counter()
    # (選出に使う形式だけで数える。古いレギュだけにいるポケモンは「その他」)
    for f, _, pv in files:
        if not pv:
            continue
        log = json.load(open(f, encoding="utf-8"))["log"]
        for ln in log.split("\n"):
            if ln.startswith("|poke|"):
                cnt[base_of(dex, to_id(ln.split("|")[3].split(",")[0]))] += 1
    op_vocab = [s for s, _ in cnt.most_common(args.vocab_size)]

    col = Collector(dex, op_vocab)
    for i, (f, w, pv) in enumerate(files):
        d = json.load(open(f, encoding="utf-8"))
        col.process(d["id"], d["log"], args.min_rating, w, pv)
        if (i + 1) % 500 == 0:
            print(f"  {i + 1}/{len(files)} 処理")

    # 検証用: どの形式もリプレイの20%を、IDから決まる形で分けておく(どの実験でも同じ試合が検証になる)
    # 精度は、今のレギュと1つ前のレギュ(最初の2つの形式)の検証用の試合で測る
    def is_val(rid):
        return int(hashlib.md5(rid.encode()).hexdigest(), 16) % 100 < 20
    metric_fmts = set(args.formats[:2])
    fmt_of = lambda rid: rid.rsplit("-", 1)[0]
    bval = np.array([is_val(col.groups_meta[g][0]) for g in col.battle_g], dtype=bool)
    pval = np.array([is_val(r) for r in col.pv_rid], dtype=bool)
    bmet = np.array([fmt_of(col.groups_meta[g][0]) in metric_fmts for g in col.battle_g], dtype=bool)
    bcur = np.array([fmt_of(col.groups_meta[g][0]) == args.formats[0] for g in col.battle_g], dtype=bool)
    pmet = np.array([fmt_of(r) in metric_fmts for r in col.pv_rid], dtype=bool)
    os.makedirs(os.path.dirname(args.out), exist_ok=True)
    np.savez_compressed(
        args.out,
        battle_X=np.array(col.battle_rows, dtype=np.float32), battle_y=np.array(col.battle_y, dtype=np.int8),
        battle_g=np.array(col.battle_g, dtype=np.int32), battle_w=np.array(col.battle_w, dtype=np.float32),
        battle_val=bval,
        pv_X=np.array(col.pv_rows, dtype=np.float32), pv_bring=np.array(col.pv_bring, dtype=np.int8),
        pv_lead=np.array(col.pv_lead, dtype=np.int8), pv_g=np.array(col.pv_g, dtype=np.int32),
        pv_w=np.array(col.pv_w, dtype=np.float32), pv_val=pval, pv_r=np.array(col.pv_r, dtype=np.int32), pv_met=pmet,
        battle_met=bmet, battle_cur=bcur,
        battle_r=np.array([col.groups_meta[g][3] for g in col.battle_g], dtype=np.int32),
    )
    with open(os.path.join(os.path.dirname(args.out) or ".", "scenarios.jsonl"), "w", encoding="utf-8") as fo:
        for sc in col.scenarios:
            fo.write(json.dumps(sc, ensure_ascii=False) + "\n")
    with open(os.path.join(os.path.dirname(args.out) or ".", "pv_scenarios.jsonl"), "w", encoding="utf-8") as fo:
        for sc in col.pv_scn:
            fo.write(json.dumps(sc, ensure_ascii=False) + "\n")
    meta = {"battle_cols": col.battle_cols, "pv_cols": col.pv_cols, "op_vocab": op_vocab,
            "min_rating": args.min_rating, "formats": args.formats,
            "n_battle_decisions": col.gid, "n_preview": col.pgid, "stats": dict(col.stats)}
    with open(os.path.splitext(args.out)[0] + "_meta.json", "w", encoding="utf-8") as fo:
        json.dump(meta, fo, ensure_ascii=False, indent=1)
    print(f"行動の場面 {col.gid} 件 / 選出 {col.pgid} 件 → {args.out}")
    print(dict(col.stats))


if __name__ == "__main__":
    main()
