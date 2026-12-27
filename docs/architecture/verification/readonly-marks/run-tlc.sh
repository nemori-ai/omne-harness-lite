#!/usr/bin/env bash
# Runs every configuration of this directory with TLC, or those named after the log directory.
# Logs go to the directory given as the first argument (default: the repository
# tmp/formal-readonly-marks/). A configuration named *bad-* must end in a violation: TLC exit 12
# for an invariant, 13 for a temporal property. One named *witness* must end in 12: what it names
# is reachable. The others must end clean (exit 0). holds-random walks at random and proves nothing.
# The fingerprint set is named because the default one of TLC 2.19 finishes the search and then may
# fail to print its closing estimate (exit 255, "Division by zero").
# Each run unpacks the standard modules into a directory of its own, since runs side by side read them half written
# (exit 150).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-readonly-marks}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    hand-bad-*) echo 13 ;;
    *bad-*|*witness*) echo 12 ;;
    *) echo 0 ;;
  esac
}
module() {
  case "$1" in
    copy-*) echo Copy ;;
    hand-*) echo Hand ;;
    idle-*) echo Idle ;;
    *) echo ReadOnly ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=()
  for file in *.cfg; do cfgs+=("${file%.cfg}"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  how=()
  [ "$cfg" = holds-random ] && how=(-simulate num=30000 -depth 40)
  start=$(date +%s)
  mkdir -p "$out/meta-$cfg-tmp"
  java -Djava.io.tmpdir="$out/meta-$cfg-tmp" -XX:+UseParallelGC -Xmx4g -XX:MaxDirectMemorySize=1g \
    -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet -cp "$jar" tlc2.TLC -workers "$workers" ${how[@]+"${how[@]}"} \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" "$(module "$cfg").tla" > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  violated=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated|Temporal properties were violated" "$out/$cfg.log" || true)
  states=$(grep -oE "[0-9,]+ distinct states found" "$out/$cfg.log" | tail -1 || true)
  echo "$cfg rc=$rc expected=$want seconds=$((end-start)) ${violated:-${states}}" >> "$out/summary.txt"
done
rm -rf "$out"/meta-* ./*_TTrace_*
shasum -a 256 "$jar" ./*.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
