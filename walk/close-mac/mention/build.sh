set -euo pipefail
cd $TREES/ws-aware; . tmp/ws/env.sh
(cd apps/harness-server && node scripts/tool-release.mjs check && pnpm run stock)
(cd apps/desktop && pnpm run build:test && pnpm run package:test)
I=$PWD/tmp/ws/walk-final/mention/install; mkdir -p $I
for m in harness-server:server cli:cli; do test -d $I/${m#*:} || { pnpm --filter @omne-harness/${m%:*} deploy --prod $I/${m#*:}; git rev-parse HEAD > $I/${m#*:}.head; }; done
test -d $I/server/stock || cp -R apps/harness-server/stock $I/server/stock
ls $I/server/stock 2>/dev/null || echo NO-STOCK-IN-INSTALL
du -sh $I apps/desktop/out; git rev-parse HEAD; git status --short | wc -l; echo BUILD-OK
