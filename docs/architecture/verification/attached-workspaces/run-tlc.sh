#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-attached-workspaces/). A configuration named
# bad-* must end in a violation: TLC exit 12 for an invariant, 13 for a step property. One
# named witness-* must end in 12: what it names is reachable. The others must end clean (exit 0).
# Each run unpacks the standard modules into a directory of its own, since runs side by side read them half written
# (exit 150). The fingerprint set is named because the default one of TLC 2.19 may fail to print its closing estimate
# once the search is over (exit 255, "Division by zero").
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-attached-workspaces}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-no-todo) echo 13 ;;
    bad-*|witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(any-stop bad-select-first bad-new-key bad-no-todo bad-answer-before-gate bad-release-before-gate bad-trust-told bad-not-pinned witness-attached witness-given-up)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  mkdir -p "$out/meta-$cfg-tmp"
  java -Djava.io.tmpdir="$out/meta-$cfg-tmp" -XX:+UseParallelGC -Xmx4g -XX:MaxDirectMemorySize=1g \
    -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" AttachedWorkspaces.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  violated=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated" "$out/$cfg.log" || true)
  echo "$cfg rc=$rc expected=$want seconds=$((end-start)) ${violated}" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" AttachedWorkspaces.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
