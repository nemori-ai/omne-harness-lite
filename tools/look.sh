#!/bin/bash
# OMNE=<checkout> look.sh walk|live|hour : starts a whole omne with a model that only does as it is told (no key, no cost), the
# trial helper and a page without a window, and runs one of the three beside this. What it finds is in $LOOK_DIR.
# `walk` works on the screen of the agents. `live` and `hour` put windows of the testbed on the screen for some minutes: only
# where nobody is at the machine. First: pnpm run build, and the two builds of the trials that findings.md tells of.
set -u; MODE=${1:?walk, live or hour}; HERE=$(cd "$(dirname "$0")" && pwd); : "${OMNE:?}"
export OMNE LOOK_MODE=$MODE LOOK_DIR=${LOOK_DIR:-$(mktemp -d /tmp/omne-look-XXXX)}
ALLOWED=/tmp/omne-own-screen-allowed; SPEC=$OMNE/apps/harness-server/tests/rows/computer/instance.local.spec.ts
rm -f "$LOOK_DIR"/{stop,state.json,do.jsonl} "$LOOK_DIR"/did-*; cp "$HERE/note.rtf" "$LOOK_DIR/"
cp "$HERE/instance.local.spec.ts" "$SPEC"; [ "$MODE" = walk ] && touch $ALLOWED
trap 'touch "$LOOK_DIR/stop"; wait; rm -f "$SPEC" $ALLOWED' EXIT
(cd "$OMNE/apps/harness-server" && OMNE_TESTBED_SCREEN=1 caffeinate -d pnpm exec vitest run --mode slow --typecheck.enabled=false tests/rows/computer/instance.local.spec.ts > "$LOOK_DIR/instance.log" 2>&1) &
for _ in $(seq 1 180); do [ -e "$LOOK_DIR/state.json" ] && break; kill -0 $! 2>/dev/null || break; sleep 1; done
[ -e "$LOOK_DIR/state.json" ] || { tail -20 "$LOOK_DIR/instance.log"; exit 1; }
node "$HERE/$MODE.mjs"; CODE=$?; echo "$LOOK_DIR"; exit $CODE
