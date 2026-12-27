#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."
data="${XDG_DATA_HOME:-$HOME/.local/share}"
destination="$HOME/.local/opt/yaoigram"
desktop="$(xdg-user-dir DESKTOP)"
entry="$data/applications/io.github.oxygas.yaoigram.desktop"
launcher="$desktop/YaoiGram.desktop"
[[ -x target/release/yaoigram ]] || cargo build --release --locked
for f in "$entry" "$launcher"; do
  if [[ -f "$f" ]] && ! grep -Fq "Exec=\"$destination/yaoigram\"" "$f"; then
    printf 'Existing unrelated launcher at %s\n' "$f" >&2
    exit 1
  fi
done
mkdir -p "$destination" "$data/applications" "$desktop"
icon="$data/yaoigram/desktop.png"
if [[ ! -f "$icon" ]]; then icon=assets/icon.png; fi
install -m 644 "$icon" "$destination/icon.png"
install -m 755 target/release/yaoigram "$destination/yaoigram.new"
mv -f "$destination/yaoigram.new" "$destination/yaoigram"
if [[ -x qa-data/vision-env/bin/python && -d node_modules/sharp ]]; then
  bash scripts/install-vision.sh
fi
install -m 755 scripts/uninstall.sh "$destination/uninstall"
cat >"$entry" <<ENTRY
[Desktop Entry]
Type=Application
Name=YaoiGram
GenericName=Illustration Gallery
Comment=Browse pictures, saved artwork and collections
Exec="$destination/yaoigram"
Icon=$destination/icon.png
Terminal=false
Categories=Graphics;Viewer;
StartupNotify=true
StartupWMClass=yaoigram
ENTRY
desktop-file-validate "$entry"
chmod 644 "$entry"
install -m 755 "$entry" "$launcher"
if command -v kbuildsycoca6 >/dev/null; then kbuildsycoca6 --noincremental >/dev/null 2>&1; fi
printf '%s\n' "$destination/yaoigram" "$launcher" "$entry"
