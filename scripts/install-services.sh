#!/usr/bin/env bash
# Install the Tickerbots user services: the local server (always on) and the
# 09:29 New York timer that starts each live session. Undo with:
#   systemctl --user disable --now tickerbots-open.timer tickerbots-server.service
set -euo pipefail
cd "$(dirname "$0")/.."
ROOT="$(pwd -P)"
NODE="$(command -v node)"
DEST="${XDG_CONFIG_HOME:-$HOME/.config}/systemd/user"
mkdir -p "$DEST"
for f in apps/server/systemd/*.service apps/server/systemd/*.timer; do
  sed -e "s|@NODE@|$NODE|g" -e "s|@ROOT@|$ROOT|g" "$f" > "$DEST/$(basename "$f")"
done
systemctl --user daemon-reload
systemctl --user enable --now tickerbots-server.service tickerbots-open.timer
systemctl --user list-timers tickerbots-open.timer --no-pager
