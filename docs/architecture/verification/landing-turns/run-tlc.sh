#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-landing-turns/). A configuration named
# bad-* must end in a violated temporal property (TLC exit 13). The others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-landing-turns}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-*) echo 13 ;;
    *) echo 0 ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(everyone-lands one-dies one-never-passes slow-still-ends bad-slow-lands bad-no-hold bad-no-turns bad-no-expiry bad-no-giving-up)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" LandingTurns.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  violated=$(grep -m1 -oE "Invariant [A-Za-z]+ is violated" "$out/$cfg.log" || true)
  echo "$cfg rc=$rc expected=$want seconds=$((end-start)) ${violated}" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" LandingTurns.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
