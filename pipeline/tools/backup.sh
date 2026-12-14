#!/usr/bin/env bash
# 学習のデータの控え。GitHub のキャッシュは、7日使われないか、容量(10GB)を超えると消えるので、
# リポジトリのリリース「data-backup」に、まとめて置いておく(公開リポジトリなので無料)。
#   保存: bash pipeline/tools/backup.sh save rl-data pipeline/data/rl/roll pipeline/data/rl/pick
#   戻す: bash pipeline/tools/backup.sh load rl-data      (キャッシュが消えていたときだけ呼ぶ)
# GH_TOKEN が要る(contents: write)。うまくいかなくても、実行は止めない
set -u
mode="$1"; name="$2"; shift 2
tag="data-backup"
if [ "$mode" = "save" ]; then
  have=(); for p in "$@"; do [ -e "$p" ] && have+=("$p"); done
  [ ${#have[@]} -eq 0 ] && { echo "控えるものがありません"; exit 0; }
  tar -czf "/tmp/$name.tar.gz" "${have[@]}" || { echo "::warning::控えを作れませんでした"; exit 0; }
  size=$(stat -c %s "/tmp/$name.tar.gz")
  if [ "$size" -gt 1900000000 ]; then echo "::warning::控えが大きすぎます($size)"; exit 0; fi
  gh release view "$tag" >/dev/null 2>&1 || gh release create "$tag" --prerelease --title "学習のデータの控え" \
    --notes "毎晩・毎日の実行が自動で置く控え(GitHub のキャッシュが消えたときに戻す)。手で消さないでください。" >/dev/null 2>&1 || true
  gh release upload "$tag" "/tmp/$name.tar.gz" --clobber >/dev/null && echo "控えを置きました: $name($((size / 1000000))MB)" || echo "::warning::控えを置けませんでした: $name"
else
  rm -f "/tmp/$name.tar.gz"
  if gh release download "$tag" -p "$name.tar.gz" -D /tmp >/dev/null 2>&1; then
    tar -xzf "/tmp/$name.tar.gz" && echo "控えから戻しました: $name"
  else
    echo "控え($name)はありません"
  fi
fi
exit 0
