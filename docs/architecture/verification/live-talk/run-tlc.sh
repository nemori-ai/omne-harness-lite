#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-live-talk/). Expected TLC exit
# codes: 0 for positive, 12 (safety violation) for witness-* and bad-*.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-live-talk}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-* | witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(positive bad-seed-empty bad-silent-drop bad-no-dedupe bad-drop-answer-on-hangup bad-typed-swallowed-in-call bad-ask-before-heard bad-call-outlives-run bad-leg-into-text-run witness-seeded-call witness-text-turn-sees-call witness-text-run-sees-call witness-call-after-text-run witness-leg-waits witness-answer-as-text witness-spoken-answer witness-second-call-sees-first witness-typed-in-call witness-gap-in-log witness-timed-out)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" LiveTalk.tla > "$out/$cfg.log" 2>&1
  rc=$?
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  named=$(grep -o "Invariant [A-Za-z]* is violated" "$out/$cfg.log" | tr '\n' ' ')
  echo "$cfg rc=$rc expected=$want seconds=$(( $(date +%s) - start )) $named" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" LiveTalk.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
