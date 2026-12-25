#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-compaction-handoff/); the names of configurations
# may follow. wide takes about half an hour and runs only by name. A configuration named bad-* must end in a violation (TLC exit 12) of the last invariant it lists; the
# others must end clean (exit 0). walk and bad-walk-* belong to LineWalk.tla, the rest to CompactionHandoff.tla.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-compaction-handoff}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

module() {
  case "$1" in
    walk|bad-walk-*) echo LineWalk.tla ;;
    *) echo CompactionHandoff.tla ;;
  esac
}

# The invariant a bad configuration is there to break; nothing for the others.
breaks() {
  case "$1" in
    bad-*) awk '/^INVARIANTS/ { print $NF }' "$1.cfg" ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=()
  for f in ./*.cfg; do [ "$f" = ./wide.cfg ] || cfgs+=("$(basename "$f" .cfg)"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx3g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" "$(module "$cfg")" > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  broken=$(sed -n 's/^Error: Invariant \(.*\) is violated.*/\1/p' "$out/$cfg.log")
  must=$(breaks "$cfg")
  verdict=ok
  { [ "$rc" = "$want" ] && [ "$broken" = "$must" ]; } || { verdict=WRONG; failed=1; }
  states=$(sed -n 's/^[0-9]* states generated, \([0-9]*\) distinct states found, 0 states.*/\1/p' "$out/$cfg.log" | tail -1)
  depth=$(sed -n 's/^The depth of the complete state graph search is \([0-9]*\).*/\1/p' "$out/$cfg.log")
  echo "$verdict $cfg rc=$rc expected=$want violated=${broken:--} states=${states:--} depth=${depth:--} seconds=$((end-start))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" ./*.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
