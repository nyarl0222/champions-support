"""アプリの読み込むファイル(index.html の <script>・<link>)が、オフライン用の一覧(sw.js の FILES)にすべて入っているかを確かめる。

  python pipeline/tools/check_app_files.py docs
"""
import os
import re
import sys


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "docs"
    html = open(os.path.join(root, "index.html"), encoding="utf-8").read()
    sw = open(os.path.join(root, "sw.js"), encoding="utf-8").read()
    files = set(re.findall(r"'([^']+)'", re.search(r"const FILES = \[(.*?)\];", sw, re.S).group(1)))
    used = set(re.findall(r'<script src="([^"]+)"', html)) | set(re.findall(r'<link rel="stylesheet" href="([^"]+)"', html))
    used = {u for u in used if not u.startswith("http")}
    missing = sorted(u for u in used if u not in files)
    gone = sorted(f for f in files if f != "./" and not os.path.exists(os.path.join(root, f)) and f not in ("data.json", "models.json"))
    if missing or gone:
        print("sw.js の FILES に足りないもの:", missing, "/ ないファイル:", gone)
        sys.exit(1)
    print(f"アプリのファイル {len(used)} 個は、すべてオフライン用の一覧に入っています")


if __name__ == "__main__":
    main()
