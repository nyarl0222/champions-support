#!/usr/bin/env bash
# ダメージ計算機(docs/calc.js)を、@smogon/calc(https://github.com/smogon/damage-calc, MIT License)の最新から作り直す。
# チャンピオンズの持ち物・特性(こだわりハチマキ・とつげきチョッキなど)は新しい版で入ることがあるので、ときどき作り直す。
#
#   bash pipeline/tools/build_calc.sh [コミット(既定: master)]
#
# 作り直したら、Showdownと同じダメージになるかを確かめる:
#   node pipeline/tools/calc_parity.js --app <calc.js などを入れたフォルダ> --n 600
set -euo pipefail
REF="${1:-master}"
ROOT="$(cd "$(dirname "$0")/../.." && pwd)"
WORK="$(mktemp -d)"
trap 'rm -rf "$WORK"' EXIT
git clone -q https://github.com/smogon/damage-calc.git "$WORK/dc"
git -C "$WORK/dc" checkout -q "$REF"
SHA="$(git -C "$WORK/dc" rev-parse --short HEAD)"
cd "$WORK/dc/calc"
npm install --no-audit --no-fund --ignore-scripts >/dev/null
npx tsc -p .
VER="$(node -p "require('./package.json').version")"
npx esbuild dist/index.js --bundle --format=iife --global-name=SmogonCalc --minify --target=es2019 --platform=neutral --outfile="$WORK/calc.js" --log-level=warning
{
  echo "/*! @smogon/calc ${VER} (${SHA}) | MIT License | https://github.com/smogon/damage-calc */"
  # 先頭の "use strict"; は外す(ブラウザでもNodeの仮の環境でも、SmogonCalc を外から見えるようにするため)
  sed -e '1s/^"use strict";//' "$WORK/calc.js"
} > "$ROOT/docs/calc.js"
echo "docs/calc.js を作り直しました: @smogon/calc ${VER} (${SHA})"
