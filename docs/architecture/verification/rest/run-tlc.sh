#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-rest/). Expected TLC exit codes:
# 0 for positive, 12 (safety violation) for witness-*, 13 (liveness violation) for bad-*.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-rest}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-*) echo 13 ;;
    witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

cfgs=(positive witness-rests witness-again bad-wake-lost-at-rest bad-wake-dropped-in-round bad-rest-while-due-later bad-rest-while-owed bad-never-rests)

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx2g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" RestAndWake.tla > "$out/$cfg.log" 2>&1
  rc=$?
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" RestAndWake.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
