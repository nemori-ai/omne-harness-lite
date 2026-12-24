#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-change-told/). A configuration named
# bad-* must end in a violation: TLC exit 12. One
# named witness-* must end in 12: what it names is reachable. The others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-change-told}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-*|witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(every-change bad-two-commits bad-as-state bad-not-asked-at-end bad-asked-only-before-landing bad-blind-write witness-after-stop witness-one-more-step)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" ChangeTold.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  violated=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated" "$out/$cfg.log" || true)
  echo "$cfg rc=$rc expected=$want seconds=$((end-start)) ${violated}" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" ChangeTold.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
