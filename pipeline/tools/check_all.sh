#!/bin/bash
# アプリの確かめを全部まとめて動かす(定期の改良や、手元での確認に使う)
#   bash pipeline/tools/check_all.sh [Showdownのフォルダ] [結果を置くフォルダ]
# 公開中のアプリの最新データ(data.json・models.json・report.json)が取れれば、それを使う。取れなければ docs のものを使う。
# 何かが失敗すると、最後に「失敗:」と書いて 1 で終わる。
R=$(cd "$(dirname "$0")/../.." && pwd)
PS=${1:-$R/../pokemon-showdown}
O=${2:-/tmp/check_all}
mkdir -p "$O"
SITE=/tmp/site_chk; APP=/tmp/capp_chk
rm -rf "$SITE" "$APP" && mkdir -p "$SITE" "$APP"
cp -r "$R/docs/." "$SITE/"
for f in data.json models.json report.json; do
  curl -sfL --max-time 60 "https://nyarl0222.github.io/champions-support/$f" -o "$SITE/$f.new" && mv "$SITE/$f.new" "$SITE/$f" || rm -f "$SITE/$f.new"
done
cp "$SITE"/{calc.js,infer.js,calcfeat.js,engine.js,rules.js,data.json,models.json} "$APP/"
FAIL=()
run() { local name=$1; shift; "$@" > "$O/$name.txt" 2>&1; local st=$?; echo "exit $st" >> "$O/$name.txt"; [ $st -ne 0 ] && FAIL+=("$name"); printf '%-10s %s\n' "$name" "$(grep -v '^exit' "$O/$name.txt" | grep -v '^ ' | tail -1)"; }
run files   python3 "$R/pipeline/tools/check_app_files.py" "$SITE"
run cases   node "$R/pipeline/tools/calc_cases.js" --app "$APP"
run rules   node "$R/pipeline/tools/rules_cases.js" --app "$APP"
run pyflakes bash -c "cd '$R' && python3 -m pyflakes pipeline"
run syntax  bash -c "for f in '$R'/docs/*.js '$R'/docs/js/*.js '$R'/pipeline/selfplay/*.js '$R'/pipeline/tools/*.js; do node --check \"\$f\" || exit 1; done; echo 'JSの文法: 問題なし'"
if [ -d "$PS/dist" ]; then
  run parity  node "$R/pipeline/tools/calc_parity.js" --app "$APP" --ps "$PS" --n 400 --min-match 0.99
  run multi   node "$R/pipeline/tools/calc_parity.js" --app "$APP" --ps "$PS" --n 300 --seed 9 --multi --min-match 0.99
  run sweep   node "$R/pipeline/tools/calc_sweep.js" --app "$APP" --ps "$PS" --show 10 --min-match 0.999
  run live    node "$R/pipeline/tools/calc_live.js" --app "$APP" --ps "$PS" --games 1500 --seed "${SEED:-$(date +%j)}" --show 10 --min-match 0.998 --infer 300
  run flow    node "$R/pipeline/tools/flow_check.js" --site "$SITE" --ps "$PS" --games 300 --seed "${SEED:-$(date +%j)}" --infer 1 --show 10 --min-match 0.999
  run hidden  node "$R/pipeline/tools/flow_check.js" --site "$SITE" --ps "$PS" --games 120 --seed "${SEED:-$(date +%j)}" --hidden 1 --infer 1 --show 10 --min-match 0.998
  run ko      node "$R/pipeline/tools/calc_ko_check.js" --app "$APP" --ps "$PS"
else
  echo "Showdown が $PS にないので、Showdownとのくらべは飛ばしました"; FAIL+=("showdown-missing")
fi
run ui      timeout 900 python3 "$R/pipeline/tools/ui_smoke.py" "$SITE"
if [ ${#FAIL[@]} -gt 0 ]; then echo "失敗: ${FAIL[*]}(くわしくは $O)"; exit 1; fi
echo "すべて通りました(くわしくは $O)"
