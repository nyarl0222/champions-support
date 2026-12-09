"""チャンピオンズのデータ(種族値・技・タイプ相性)を扱う。

data/dex_champions.json は tools/export_dex.js で Showdown から書き出したもの。
レギュレーションが変わったら、Showdownを更新してから書き出し直す。
"""
import json
import os
import re

_HERE = os.path.dirname(os.path.abspath(__file__))
DEFAULT_PATH = os.path.join(_HERE, "..", "data", "dex_champions.json")

TYPES = ["Normal", "Fire", "Water", "Electric", "Grass", "Ice", "Fighting", "Poison", "Ground",
         "Flying", "Psychic", "Bug", "Rock", "Ghost", "Dragon", "Dark", "Steel", "Fairy"]


def to_id(s):
    return re.sub(r"[^a-z0-9]", "", (s or "").lower())


class Dex:
    def __init__(self, path=DEFAULT_PATH):
        with open(path, encoding="utf-8") as f:
            d = json.load(f)
        self.species = d["species"]
        self.moves = d["moves"]
        self.types = d["types"]
        # 特徴量のカテゴリ番号(データから決まるので学習時と対戦時で同じになる)
        self.species_index = {k: i + 1 for i, k in enumerate(sorted(self.species))}
        self.move_index = {k: i + 1 for i, k in enumerate(sorted(self.moves))}

    # ---- 種族 ----
    def sp(self, species_id):
        sid = to_id(species_id)
        s = self.species.get(sid)
        if s is None:
            # 「Mimikyu-Busted」などフォルム名の揺れに備えて前方一致で探す
            for k in (sid.rstrip("0123456789"), sid.split("mega")[0]):
                if k in self.species:
                    return self.species[k]
            return None
        return s

    def types_of(self, species_id):
        s = self.sp(species_id)
        return s["types"] if s else ["Normal"]

    def base(self, species_id, stat):
        s = self.sp(species_id)
        return s["bs"][stat] if s else 80

    def has_mega(self, species_id):
        s = self.sp(species_id)
        if not s:
            return False
        b = s["baseSpecies"]
        return any(v["isMega"] and v["baseSpecies"] == b for v in self.species.values())

    # ---- 技 ----
    def mv(self, move_id):
        return self.moves.get(to_id(move_id))

    # ---- タイプ相性 ----
    def eff(self, atk_type, def_types):
        m = 1.0
        for t in def_types:
            dt = self.types.get(t, {}).get(atk_type, 0)
            m *= (1.0, 2.0, 0.5, 0.0)[dt]
        return m

    # ---- Lv50の実数値のおおよそ(努力値にあたる能力ポイントは不明なので中間値を仮定) ----
    def stat50(self, species_id, stat, boost=0):
        b = self.base(species_id, stat)
        if stat == "hp":
            return int((2 * b + 31 + 16) * 50 / 100) + 60
        v = int((2 * b + 31 + 16) * 50 / 100) + 5
        if boost > 0:
            v = v * (2 + boost) / 2
        elif boost < 0:
            v = v * 2 / (2 - boost)
        return v
