#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-slot-seats/). A configuration named
# bad-* must end in a violation (TLC exit 12); the others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-slot-seats}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-idle-only | bad-any-order) echo 13 ;;
    bad-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=()
  for f in ./*.cfg; do cfgs+=("$(basename "$f" .cfg)"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  # The off-heap set: with the default one TLC 1.7.4 may fail in its statistics after a clean check.
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -XX:MaxDirectMemorySize=2g \
    -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" SlotSeats.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$((end-start))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" SlotSeats.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
