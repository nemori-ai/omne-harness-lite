#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-tool-roots/). One named *-unsafe-* must end in
# a violation of the one property it names, and one named *-witness-* reaches what it names. The
# others must end clean.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../../../tmp/formal-tool-roots}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(*.cfg)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  cfg="${cfg%.cfg}"
  java -XX:+UseParallelGC -Xmx4g -Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet -cp "$jar" tlc2.TLC -workers "$workers" -nowarning \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" "${cfg%%-*}.tla" > "$out/$cfg.log" 2>&1
  found=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated|Temporal properties were violated|No error has been found" "$out/$cfg.log" || echo "no answer")
  states=$(grep -oE "[0-9,]+ distinct states found" "$out/$cfg.log" | tail -1)
  property=$(grep -A1 -E "^(INVARIANTS|PROPERTIES)" "$cfg.cfg" | tail -1 | tr -d ' ')
  case "$cfg" in
    *-asks-the-standing-of-the-caller) want="Temporal properties were violated" ;;
    *-unsafe-*|*-witness-*) want="Invariant $property is violated" ;;
    *) want="No error has been found" ;;
  esac
  verdict=ok
  [ "$found" = "$want" ] || { verdict=UNEXPECTED; failed=1; }
  echo "$verdict $cfg: $found; $states" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
cat "$out/summary.txt"
exit "$failed"
