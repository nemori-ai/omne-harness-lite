#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-content-swap/). A configuration named
# bad-* must end in an invariant violation (TLC exit 12); the others must end clean (exit 0).
# The fingerprints are kept off the heap: with the default set, TLC 2.19 has seen every state of the
# larger configurations and then fails to print its closing estimate (exit 255, "Division by zero").
# Each run unpacks the standard modules into a directory of its own, since runs side by side read them half written
# (exit 150). The fingerprint set is named because the default one of TLC 2.19 may fail to print its closing estimate
# once the search is over (exit 255, "Division by zero").
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-content-swap}"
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
    odd-held|undone-written|bad-odd-held-stuck|bad-undone-by-identity|bad-exchange-untold) echo HeldName ;;
    *) echo ContentSwap ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(exchange omne-only link-in-place take-away bad-by-version bad-not-serial bad-check-rename bad-one-look bad-link-replacing bad-move-away bad-unlink-replacing
    odd-held undone-written bad-odd-held-stuck bad-undone-by-identity bad-exchange-untold)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  mkdir -p "$out/meta-$cfg-tmp"
  java -Djava.io.tmpdir="$out/meta-$cfg-tmp" -XX:+UseParallelGC -Xmx4g -XX:MaxDirectMemorySize=1g -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet \
    -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" "$(module "$cfg").tla" > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  violated=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated" "$out/$cfg.log" || true)
  echo "$cfg rc=$rc expected=$want seconds=$((end-start)) ${violated}" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" ./*.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
