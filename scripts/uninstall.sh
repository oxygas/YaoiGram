#!/usr/bin/env bash
set -euo pipefail
data="${XDG_DATA_HOME:-$HOME/.local/share}"
destination="$HOME/.local/opt/yaoigram"
for f in "$data/applications/io.github.oxygas.yaoigram.desktop" "$(xdg-user-dir DESKTOP)/YaoiGram.desktop"; do
  if [[ -f "$f" ]] && grep -Fq "Exec=\"$destination/yaoigram\"" "$f"; then rm -- "$f"; fi
done
rm -f -- "$destination/yaoigram" "$destination/icon.png" "$destination/uninstall"
rmdir --ignore-fail-on-non-empty "$destination" 2>/dev/null || true
if command -v kbuildsycoca6 >/dev/null; then kbuildsycoca6 --noincremental >/dev/null 2>&1; fi
printf 'Kept your pictures, ratings and settings in %s\n' "$data/yaoigram"
