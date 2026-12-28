#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-live-front/). Expected TLC exit
# codes: 0 for positive-*, 12 (safety violation) for witness-* and bad-*, each violating only the invariant it names.
# The fingerprints are kept off the heap, as with the default set TLC fails to print its closing estimate.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-live-front}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=()
  for f in positive-*.cfg bad-*.cfg witness-*.cfg; do cfgs+=("${f%.cfg}"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  mkdir -p "$out/tmp-$cfg"
  java -XX:+UseParallelGC -Xmx4g -XX:MaxDirectMemorySize=1g -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet \
    -Djava.io.tmpdir="$out/tmp-$cfg" -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" LiveFront.tla > "$out/$cfg.log" 2>&1
  rc=$?
  named=$(grep -o "Invariant [A-Za-z]* is violated" "$out/$cfg.log" | sed 's/Invariant //; s/ is violated//' | tr '\n' ' ')
  want=$(awk '/^INVARIANTS/ {print $2}' "$cfg.cfg")
  case "$cfg" in
    positive-*) [ "$rc" = 0 ] || failed=1; expect="0" ;;
    *) { [ "$rc" = 12 ] && [ "$named" = "$want " ]; } || failed=1; expect="12 $want" ;;
  esac
  states=$(grep -o "[0-9,]* distinct states found" "$out/$cfg.log" | tail -1)
  echo "$cfg rc=$rc expected=$expect violated=${named:-none} $states seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-* "$out"/tmp-*
shasum -a 256 LiveFront.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
