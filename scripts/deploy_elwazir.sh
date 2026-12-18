#!/usr/bin/env bash
# Deploy the web UI to https://budget.elwazir.org (self-hosted static Caddy).
# Ships the same file set as .github/workflows/web-build.yml packages for Pages.
# All asset paths in index.html are relative, so no base-path rewrite is needed.
set -euo pipefail
cd "$(dirname "$0")/.."

SLUG=budget
HOST=admin@ssh.elwazir.org
DEST=/mnt/ZFS/elwazir-apps/www/$SLUG/
SSH='ssh -o ProxyCommand="cloudflared access ssh --hostname %h"'

SRC=mobile/src/budget_manager_mobile/web
OUT=$(mktemp -d)
trap 'rm -rf "$OUT"' EXIT
chmod 755 "$OUT"  # mktemp makes it 0700; rsync -a would carry that to the web root

for f in index.html apishim.js statement.js synclogic.js sync.js icon.png; do
  cp "$SRC/$f" "$OUT/"
done

if [[ ! -f "$OUT/index.html" ]]; then
  echo "index.html missing from $OUT; refusing to deploy" >&2
  exit 1
fi

eval "$SSH" "$HOST" "mkdir -p '$DEST'"
rsync -az --delete --exclude='.*' -e "$SSH" "$OUT/" "$HOST:$DEST"
echo "Deployed to https://$SLUG.elwazir.org/"
