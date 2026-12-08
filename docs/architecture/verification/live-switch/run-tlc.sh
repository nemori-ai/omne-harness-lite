#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-live-switch/). Expected TLC exit
# codes: 0 for positive, 12 (safety violation) for witness-* and bad-*, each violating only the invariant it names.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-live-switch}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(positive)
  for f in bad-*.cfg witness-*.cfg; do cfgs+=("${f%.cfg}"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" LiveSwitch.tla > "$out/$cfg.log" 2>&1
  rc=$?
  named=$(grep -o "Invariant [A-Za-z]* is violated" "$out/$cfg.log" | sed 's/Invariant //; s/ is violated//' | tr '\n' ' ')
  want=$(awk '/^INVARIANTS/ {print $2}' "$cfg.cfg")
  case "$cfg" in
    positive) [ "$rc" = 0 ] || failed=1; expect="0" ;;
    *) { [ "$rc" = 12 ] && [ "$named" = "$want " ]; } || failed=1; expect="12 $want" ;;
  esac
  states=$(grep -o "[0-9,]* distinct states found" "$out/$cfg.log" | tail -1)
  echo "$cfg rc=$rc expected=$expect violated=${named:-none} $states seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 LiveSwitch.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
