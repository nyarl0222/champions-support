"""公開するフォルダ(_site)に、ファイルごとの中身の番号(files.json)を作る。
スマホのアプリ(sw.js)は、前の版と番号が同じファイルを取り直さずに使い回す(models.json は約6MBあるため)。

  python pipeline/tools/files_manifest.py _site
"""
import hashlib
import json
import os
import re
import sys


def main():
    root = sys.argv[1] if len(sys.argv) > 1 else "_site"
    sw = open(os.path.join(root, "sw.js"), encoding="utf-8").read()
    m = re.search(r"const FILES = \[(.*?)\];", sw, re.S)
    names = re.findall(r"'([^']+)'", m.group(1)) if m else []
    man = {}
    for n in names:
        p = os.path.join(root, "index.html" if n == "./" else n)
        if os.path.exists(p):
            man[n] = hashlib.sha1(open(p, "rb").read()).hexdigest()[:16]
    with open(os.path.join(root, "files.json"), "w", encoding="utf-8") as f:
        json.dump(man, f, separators=(",", ":"))
    print(f"files.json: {len(man)} ファイル")


if __name__ == "__main__":
    main()
