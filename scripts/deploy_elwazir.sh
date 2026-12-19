#!/usr/bin/env bash
# Deploy the web UI to https://budget.elwazir.org (self-hosted static Caddy).
# Ships the same file set as .github/workflows/web-build.yml packages for Pages.
# All asset paths in index.html are relative, so no base-path rewrite is needed.
set -euo pipefail
cd "$(dirname "$0")/.."

SLUG=budget
HOST=ssh.elwazir.org
DEST=/mnt/ZFS/elwazir-apps/www/$SLUG/

SRC=mobile/src/budget_manager_mobile/web
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT

for f in index.html apishim.js statement.js synclogic.js sync.js accountdelete.js privacy.html icon.png; do
  cp "$SRC/$f" "$OUT/"
done

if [[ ! -f "$OUT/index.html" ]]; then
  echo "index.html missing from $OUT; refusing to deploy" >&2
  exit 1
fi

# mktemp is 0700 and macOS rsync has no --chmod: make everything world-readable for Caddy.
chmod -R u=rwX,go=rX "$OUT"
# Refuse symlinks: they could point outside the staged tree once on the server.
links=$(find "$OUT" -type l)
[ -z "$links" ] || { echo "symlinks in staged output; refusing to deploy:" >&2; echo "$links" >&2; exit 1; }

ssh "$HOST" "mkdir -p '$DEST'"
rsync -az --safe-links --delete-excluded --delete --exclude='.*' -e ssh "$OUT/" "$HOST:$DEST"
echo "Deployed to https://$SLUG.elwazir.org/"
