#!/usr/bin/env bash
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-unit-lease-handoff}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-1}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-* | reach-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

cfgs=()
for f in ./*.cfg; do cfgs+=("$(basename "$f" .cfg)"); done

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock -cleanup \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" UnitLeaseHandoff.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$((end-start))" >> "$out/summary.txt"
done
shasum -a 256 "$jar" UnitLeaseHandoff.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
