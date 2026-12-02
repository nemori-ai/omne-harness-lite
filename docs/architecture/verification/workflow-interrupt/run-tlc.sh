#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-workflow-interrupt/). Expected TLC exit
# codes: 0 for positive-*, 12 (safety violation) for witness-* and bad-*.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-workflow-interrupt}"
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
  cfgs=(positive positive-no-loss witness-interruptedend witness-reportbeatswithdraw witness-grandchildstopped witness-ok bad-no-cascade bad-stop-before-cause bad-volatile-cascade bad-launch-after-interrupt)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx2g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" WorkflowInterrupt.tla > "$out/$cfg.log" 2>&1
  rc=$?
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" WorkflowInterrupt.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
