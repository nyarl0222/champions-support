"""Showdownの対戦ログ(プロトコルの行)を読んで、盤面の状態を追いかける。

リプレイの学習データ作りと、実戦での判断の両方で同じものを使う。
こうしておくと「学習したときの盤面の見え方」と「実戦での見え方」がずれない。
"""
from .dex import to_id

STATUSES = ("brn", "par", "psn", "tox", "slp", "frz")
BOOSTS = ("atk", "def", "spa", "spd", "spe", "accuracy", "evasion")
SIDE_CONDS = ("stealthrock", "spikes", "toxicspikes", "stickyweb", "reflect", "lightscreen",
              "auroraveil", "tailwind", "safeguard", "mist")
VOLATILES = ("substitute", "confusion", "leechseed", "taunt", "encore", "yawn", "perishsong")


class Mon:
    __slots__ = ("nick", "species", "hp", "status", "boosts", "moves", "item", "ability",
                 "fainted", "mega", "vol", "turns_in", "last_move", "seen", "orig", "item_gone", "types", "protean_used")

    def __init__(self, nick, species):
        self.nick = nick
        self.species = to_id(species)
        self.hp = 1.0
        self.status = None
        self.boosts = {}
        self.moves = []  # 見えた順の技ID
        self.item = None
        self.ability = None
        self.fainted = False
        self.mega = False
        self.vol = set()
        self.turns_in = 0
        self.last_move = None
        self.seen = False  # 場に出たことがあるか
        self.orig = None  # へんしん前の種族
        self.item_gone = False  # 持ち物を使い切った・失った
        self.types = None  # 対戦中に変わったタイプ(へんげんじざいなど)
        self.protean_used = False  # へんげんじざい・リベロを使った(場に出ているあいだはもう使えない)

    def reset_on_switch_out(self):
        if self.orig:
            self.species, self.orig = self.orig, None
        self.boosts = {}
        self.vol = set()
        self.turns_in = 0
        self.last_move = None
        self.types = None
        self.protean_used = False


class Side:
    def __init__(self, sid):
        self.sid = sid
        self.name = None
        self.rating = None
        self.preview = []  # 選出画面で見えた種族ID
        self.mons = {}  # ニックネーム -> Mon
        self.active = None  # Mon
        self.conds = {}
        self.teamsize = 3
        self.used_mega = False

    def alive(self):
        return [m for m in self.mons.values() if not m.fainted]

    def bench(self):
        return [m for m in self.mons.values() if not m.fainted and m is not self.active]


def parse_hp(s):
    """'57/100 par' -> (0.57, 'par') / '0 fnt' -> (0.0, 'fnt')"""
    if not s:
        return None, None
    parts = s.split(" ")
    hp = parts[0]
    st = parts[1] if len(parts) > 1 else None
    if "/" in hp:
        a, b = hp.split("/")
        # チャンピオンズでは、ちょうど20%・50%のときに色の文字が付く(例: 50/100g)
        b = b.rstrip("gyr")
        try:
            frac = float(a) / float(b) if float(b) > 0 else 0.0
        except ValueError:
            frac = None
    else:
        try:
            frac = 0.0 if float(hp) == 0 else None
        except ValueError:
            frac = None
    return frac, st


def split_ident(ident):
    """'p1a: Charizard' -> ('p1', 'Charizard')"""
    if not ident or ":" not in ident:
        return None, None
    pos, nick = ident.split(":", 1)
    return pos[:2], nick.strip()


class BattleState:
    def __init__(self):
        self.sides = {"p1": Side("p1"), "p2": Side("p2")}
        self.turn = 0
        self.weather = None
        self.terrain = None
        self.trickroom = False
        self.gravity = False
        self.started = False
        self.winner = None

    # ---- 便利関数 ----
    def other(self, sid):
        return "p2" if sid == "p1" else "p1"

    def mon(self, ident, details=None):
        sid, nick = split_ident(ident)
        if sid is None:
            return None, None
        side = self.sides[sid]
        m = side.mons.get(nick)
        if m is None:
            species = details.split(",")[0] if details else nick
            m = Mon(nick, species)
            side.mons[nick] = m
        return side, m

    @staticmethod
    def _from_tags(parts):
        tags = {}
        for p in parts:
            if p.startswith("[from]"):
                tags["from"] = p[6:].strip()
            elif p.startswith("[of]"):
                tags["of"] = p[4:].strip()
        return tags

    # ---- 1行ずつ読み込む ----
    def feed(self, line):
        if not line.startswith("|"):
            return
        parts = line.split("|")
        if len(parts) < 2:
            return
        cmd = parts[1]
        a = parts[2:]
        try:
            h = getattr(self, "_h_" + cmd.replace("-", "_"), None)
            if h:
                h(a)
        except (IndexError, KeyError, ValueError):
            pass  # 想定外の行は読み飛ばす(学習・実戦とも止めない)

    def feed_all(self, lines):
        for ln in lines:
            self.feed(ln)

    # ---- 各コマンド ----
    def _h_player(self, a):
        if len(a) >= 2 and a[1]:
            s = self.sides[a[0]]
            s.name = a[1]
            if len(a) >= 4 and a[3].strip().isdigit():
                s.rating = int(a[3])

    def _h_poke(self, a):
        self.sides[a[0]].preview.append(to_id(a[1].split(",")[0]))

    def _h_teamsize(self, a):
        self.sides[a[0]].teamsize = int(a[1])

    def _h_start(self, a):
        self.started = True

    def _h_turn(self, a):
        self.turn = int(a[0])
        for s in self.sides.values():
            if s.active:
                s.active.turns_in += 1

    def _h_win(self, a):
        self.winner = a[0]

    def _switch(self, a):
        side, m = self.mon(a[0], a[1])
        if side.active is not None and side.active is not m:
            side.active.reset_on_switch_out()
        new_species = to_id(a[1].split(",")[0])
        if new_species:
            m.species = new_species
        side.active = m
        m.seen = True
        m.turns_in = 0
        m.last_move = None
        frac, st = parse_hp(a[2] if len(a) > 2 else None)
        if frac is not None:
            m.hp = frac
        m.status = st if st in STATUSES else None

    _h_switch = _switch
    _h_drag = _switch

    def _h_replace(self, a):  # イリュージョン
        side, m = self.mon(a[0], a[1])
        m.species = to_id(a[1].split(",")[0])

    def _h_detailschange(self, a):
        side, m = self.mon(a[0])
        m.species = to_id(a[1].split(",")[0])
        if "mega" in m.species:
            m.mega = True
            m.types = None

    _h__formechange = _h_detailschange

    def _h__mega(self, a):
        side, m = self.mon(a[0])
        m.mega = True
        side.used_mega = True
        if len(a) >= 3 and a[2]:
            m.item = to_id(a[2])

    def _hp_line(self, a):
        side, m = self.mon(a[0])
        frac, st = parse_hp(a[1])
        if frac is not None:
            m.hp = frac
        if st == "fnt" or frac == 0.0:
            m.hp = 0.0
        elif st in STATUSES:
            m.status = st
        tags = self._from_tags(a[2:])
        self._reveal_from(tags, m)

    _h__damage = _hp_line
    _h__heal = _hp_line
    _h__sethp = _hp_line

    def _reveal_from(self, tags, m):
        fr = tags.get("from", "")
        if fr.startswith("item:"):
            # ゴツゴツメットなど: [of] があれば、持ち物の持ち主はそちら(ダメージを受けた側ではない)
            holder = m
            if "of" in tags:
                _, holder = self.mon(tags["of"])
            holder.item = to_id(fr[5:])
        elif fr.startswith("ability:"):
            holder = m
            if "of" in tags:
                _, holder = self.mon(tags["of"])
            holder.ability = to_id(fr[8:])

    def _h_faint(self, a):
        side, m = self.mon(a[0])
        m.fainted = True
        m.hp = 0.0

    def _h__status(self, a):
        side, m = self.mon(a[0])
        m.status = a[1]

    def _h__curestatus(self, a):
        side, m = self.mon(a[0])
        m.status = None

    def _h__cureteam(self, a):
        side, _ = self.mon(a[0])
        for m in side.mons.values():
            m.status = None

    def _boost(self, a, sign):
        side, m = self.mon(a[0])
        st = a[1]
        m.boosts[st] = max(-6, min(6, m.boosts.get(st, 0) + sign * int(a[2])))

    def _h__boost(self, a):
        self._boost(a, 1)

    def _h__unboost(self, a):
        self._boost(a, -1)

    def _h__setboost(self, a):
        side, m = self.mon(a[0])
        m.boosts[a[1]] = int(a[2])

    def _h__clearboost(self, a):
        side, m = self.mon(a[0])
        m.boosts = {}

    def _h__clearallboost(self, a):
        for s in self.sides.values():
            for m in s.mons.values():
                m.boosts = {}

    def _h__clearnegativeboost(self, a):
        side, m = self.mon(a[0])
        m.boosts = {k: v for k, v in m.boosts.items() if v > 0}

    def _h__invertboost(self, a):
        side, m = self.mon(a[0])
        m.boosts = {k: -v for k, v in m.boosts.items()}

    def _h_move(self, a):
        side, m = self.mon(a[0])
        mid = to_id(a[1])
        tags = self._from_tags(a[2:])
        # 他の技から呼ばれた技や、あばれる等の連続技は「自分で選んだ技」ではない
        if "from" not in tags:
            if mid not in m.moves and mid != "struggle":
                m.moves.append(mid)
        m.last_move = mid

    def _h__item(self, a):
        side, m = self.mon(a[0])
        m.item = to_id(a[1])

    def _h__enditem(self, a):
        side, m = self.mon(a[0])
        m.item = to_id(a[1])
        m.item_gone = True

    def _h__ability(self, a):
        side, m = self.mon(a[0])
        m.ability = to_id(a[1])

    def _h__weather(self, a):
        w = a[0]
        if "[upkeep]" not in a[1:]:
            self.weather = None if w == "none" else to_id(w)
        tags = self._from_tags(a[1:])
        if "of" in tags and tags.get("from", "").startswith("ability:"):
            _, holder = self.mon(tags["of"])
            holder.ability = to_id(tags["from"][8:])

    def _h__fieldstart(self, a):
        f = to_id(a[0].replace("move:", ""))
        if f == "trickroom":
            self.trickroom = True
        elif f == "gravity":
            self.gravity = True
        elif f.endswith("terrain"):
            self.terrain = f

    def _h__fieldend(self, a):
        f = to_id(a[0].replace("move:", ""))
        if f == "trickroom":
            self.trickroom = False
        elif f == "gravity":
            self.gravity = False
        elif f.endswith("terrain"):
            self.terrain = None

    def _h__sidestart(self, a):
        sid = a[0][:2]
        c = to_id(a[1].replace("move:", ""))
        s = self.sides[sid]
        s.conds[c] = s.conds.get(c, 0) + 1

    def _h__sideend(self, a):
        sid = a[0][:2]
        c = to_id(a[1].replace("move:", ""))
        self.sides[sid].conds.pop(c, None)

    def _h__start(self, a):
        side, m = self.mon(a[0])
        v = to_id(a[1].replace("move:", "").replace("ability:", ""))
        if v.startswith("perish"):
            v = "perishsong"
        # タイプが変わった(へんげんじざい・リベロなら、場に出ているあいだはもう使えない)
        if v == "typechange" and len(a) > 2 and a[2]:
            m.types = [t for t in a[2].split("/") if t]
            if any("ability: Protean" in x or "ability: Libero" in x for x in a[3:]):
                m.protean_used = True
        m.vol.add(v)

    def _h__transform(self, a):  # メタモンなどの「へんしん」
        side, m = self.mon(a[0])
        _, t = self.mon(a[1])
        m.orig = m.orig or m.species
        m.species = t.species
        m.boosts = dict(t.boosts)

    def _h__end(self, a):
        side, m = self.mon(a[0])
        v = to_id(a[1].replace("move:", ""))
        m.vol.discard(v)
