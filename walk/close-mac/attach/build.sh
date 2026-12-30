set -euo pipefail
cd $TREES/ws-aware; . tmp/ws/env.sh
(cd apps/harness-server && node scripts/tool-release.mjs check)
(cd apps/desktop && pnpm run build:test && pnpm run package:test)
I=$TREES/ws-aware/tmp/ws/walk-final/attach/install; mkdir -p $I
for m in harness-server:server cli:cli; do test -d $I/${m#*:} || { pnpm --filter @omne-harness/${m%:*} deploy --prod $I/${m#*:}; git rev-parse HEAD > $I/${m#*:}.head; }; done
du -sh $I apps/desktop/out; git rev-parse HEAD; git status --short | wc -l; echo BUILD-OK
