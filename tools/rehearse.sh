#!/bin/bash
# rehearse.sh <checkout before> <checkout after>, both built: gives a state its first life with the one, stops it, and starts
# the other on a copy. Passes when every row is up, the old session reads as it did, and a new message in it is taken in.
# The key it is given is none, so no model answers and each round ends by itself. All of it is in a directory that goes away.
set -u; BEFORE=${1:?}; AFTER=${2:?}; PLACE=$(mktemp -d "$HOME/.omne-rehearse-XXXX"); trap 'kill $PID 2>/dev/null; wait 2>/dev/null; rm -rf "$PLACE"' EXIT
PORT=$(node -e "const s=require('net').createServer();s.listen(0,'127.0.0.1',()=>{console.log(s.address().port);s.close()})")
up() { # checkout, home
  (cd "$PLACE" && OMNE_SERVER_HOME=$2 exec node "$1/apps/harness-server/dist/bin.js" serve > "$2.log" 2>&1) & PID=$!
  for _ in $(seq 1 240); do grep -aq '"kind":"startup-result"' "$2.log" && break; kill -0 $PID 2>/dev/null || break; sleep 1; done
  grep -a '"kind":"startup-result"' "$2.log" | cut -c1-160 | grep . || { tail -5 "$2.log" | cut -c1-400; exit 1; }
}
down() { kill -TERM $PID; wait $PID; echo "stopped with $?"; }
c() { local home=(--home "$PLACE/cli"); [ "$1" = register ] && home=(); printf 'rehearsal-only-pass\n' | node "$TREE/apps/cli/dist/bin.js" "$@" --server "http://127.0.0.1:$PORT" ${home[@]+"${home[@]}"} 2>&1; }
mkdir -p "$PLACE/old" "$PLACE/work" "$PLACE/cli"; chmod 700 "$PLACE/old" "$PLACE/cli"
echo 'no-key-at-all' | OMNE_SERVER_HOME=$PLACE/old node "$BEFORE/apps/harness-server/dist/bin.js" setup --port "$PORT" --workspace "$PLACE/work" 2>&1 | tail -2 | cut -c1-300
TREE=$BEFORE; up "$BEFORE" "$PLACE/old"
c register --login-identifier rehearsal | tail -1 | cut -c1-200; c login --login-identifier rehearsal | tail -1 | cut -c1-200
c create-session --definition coding | tail -1 | cut -c1-200
S=$(c list-sessions | grep -oE '"(sessionRef|session|sessionId)": *"[^"]+"' | head -1 | cut -d'"' -f4); [ -n "$S" ] || { echo no session; exit 1; }
c send-input --session "$S" --text 'said before the upgrade' | tail -1 | cut -c1-200; sleep 15; down
cp -Rp "$PLACE/old" "$PLACE/new"; TREE=$AFTER; up "$AFTER" "$PLACE/new"
c login --login-identifier rehearsal | tail -1 | cut -c1-200
c send-input --session "$S" --text 'said after the upgrade' | tail -1 | cut -c1-200; sleep 15
READ=$(c read-history --session "$S"); down
FAILED=$(grep -ac '"state":"FAILED"' "$PLACE/new.log"); echo "rows up $(grep -ac '"state":"ACTIVE"' "$PLACE/new.log"), failed $FAILED"
echo "$READ" | grep -q 'said before the upgrade' && echo "$READ" | grep -q 'said after the upgrade' && [ "$FAILED" = 0 ] && echo passed || { echo FAILED; exit 1; }
