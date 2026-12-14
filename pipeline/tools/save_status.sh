#!/usr/bin/env bash
# status/rl(と、渡したほかのパス)を、途中でもリポジトリに残す。変更がなければ何もしない。
# 毎晩の実行が時間切れで止まっても、それまでの結果が消えないように、段階ごとに呼ぶ。
#   bash pipeline/tools/save_status.sh "自己対戦 2026-12-14(勝率モデル)" status/rl
set -u
msg="$1"; shift
paths=("$@"); [ ${#paths[@]} -eq 0 ] && paths=(status/rl)
git config user.name "github-actions[bot]"
git config user.email "41898282+github-actions[bot]@users.noreply.github.com"
git add "${paths[@]}" 2>/dev/null || true
if git diff --cached --quiet; then echo "残す変更はありません"; exit 0; fi
git commit -q -m "$msg"
for i in 1 2 3 4; do
  if git pull -q --rebase && git push -q; then echo "残しました: $msg"; exit 0; fi
  sleep $((i * 5))
done
echo "::warning::リポジトリに残せませんでした: $msg"
exit 0
