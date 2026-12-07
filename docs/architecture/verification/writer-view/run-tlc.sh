#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-writer-view/). A configuration named
# bad-* must end in a violation (TLC exit 12); the others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-writer-view}"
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

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(view-clear view-fold view-carried bad-carried-crowded bad-witness-hit-carried bad-in-flight-ignored bad-no-epoch-at-outcome bad-late-answer-kept bad-trust-after-unknown bad-keep-after-ok bad-fold-any bad-witness-hit-clear bad-witness-hit-fold)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" WriterView.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$((end-start))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" WriterView.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
