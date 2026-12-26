#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-holding/). Expected TLC exit codes:
# 0 for positive, 12 (safety violation) for witness-* and bad-*, 13 (liveness violation) for the two bad-* whose
# entry waits for a return that never comes.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-holding}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-no-way-out|bad-condition-never-holds) echo 13 ;;
    bad-*|witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

cfgs=(positive witness-held-after-end witness-left-mid-wait bad-no-way-out bad-condition-never-holds bad-other-copy bad-key-each-time bad-only-the-record bad-listener-left bad-left-mid-wait bad-returned-early)

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx2g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" HoldAndReturn.tla > "$out/$cfg.log" 2>&1
  rc=$?
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" HoldAndReturn.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
