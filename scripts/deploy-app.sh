#!/usr/bin/env bash
# Usage: scripts/deploy-app.sh   - build the COMMITTED web app and zip-deploy it to App Service.
# Builds from `git archive HEAD` in a temp folder, so half-finished local edits never reach the cloud.
# Run it in Terminal.app (Next's Turbopack build needs to open a local port).
set -euo pipefail
export PATH="/opt/homebrew/opt/node@22/bin:$PATH"
RG=rg-nbp2p
WEB=$(az webapp list -g "$RG" --query "[0].name" -o tsv)
ROOT=$(cd "$(dirname "$0")/.." && pwd)
TMP=$(mktemp -d)
trap 'rm -rf "$TMP"' EXIT

echo "==> 1/4 export commit $(git -C "$ROOT" rev-parse --short HEAD) to $TMP"
# tests stay behind: they import ../scenarios (not exported), and next build type-checks every .ts file it finds
git -C "$ROOT" archive HEAD web ':(exclude)web/test' | tar -x -C "$TMP"
cd "$TMP/web"

echo "==> 2/4 npm ci && next build (standalone output)"
npm ci --no-audit --no-fund
npm run build

echo "==> 3/4 package: standalone server + static assets + public"
OUT=.next/standalone
cp -R .next/static "$OUT/.next/static"
[ -d public ] && cp -R public "$OUT/public"
test -f "$OUT/server.js" || { echo "server.js not at the standalone root; check outputFileTracingRoot"; exit 1; }
(cd "$OUT" && zip -qr "$TMP/app.zip" .)
ls -lh "$TMP/app.zip"

echo "==> 4/4 zip deploy to $WEB (restarts both instances)"
az webapp deploy -g "$RG" -n "$WEB" --src-path "$TMP/app.zip" --type zip --track-status false # its polling lags minutes behind the real start
echo "Uploaded. Give it 1-2 minutes to start, then: curl https://$(az webapp show -g "$RG" -n "$WEB" --query defaultHostName -o tsv)/api/health"
