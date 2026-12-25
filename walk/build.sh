set -euo pipefail
cd $TREES/ws-draft; export TMPDIR=$TMPDIR CXX=g++-10 CC=gcc-10 PNPM_CONFIG_VERIFY_DEPS_BEFORE_RUN=false
echo "head $(git rev-parse HEAD) $(git status --short | wc -l) dirty"
pnpm exec turbo run build --concurrency=2 --filter=@omne-harness/harness-server... --filter=@omne-harness/cli... --filter=@omne-harness/desktop... --output-logs=errors-only
(cd apps/harness-server && node scripts/tool-release.mjs check)
cd apps/desktop; pnpm run build:test; pnpm run package:test
I=$TMPDIR/walk-1-1/install; mkdir -p $I; cd ../..
for m in harness-server:server cli:cli; do test -d $I/${m#*:} || { pnpm --filter @omne-harness/${m%:*} deploy --prod $I/${m#*:}; git rev-parse HEAD > $I/${m#*:}.head; }; done
du -sh $I apps/desktop/out; echo "head $(git rev-parse HEAD) $(git status --short | wc -l) dirty"; echo BUILD-OK
