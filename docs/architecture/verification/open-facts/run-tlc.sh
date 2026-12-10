#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-open-facts/). Expected TLC exit codes:
# 0 for positive-* and gone-positive, 12 (safety violation) for witness-* and bad-*, 13 (liveness
# violation) for the configurations that break a progress property. The gone-* configurations
# check GoneCounterparty.tla, the others OpenFactsClose.tla.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-open-facts}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-scan-only-active-liveness | bad-drop-on-denied | bad-open-ignored | bad-no-abandon) echo 13 ;;
    gone-bad-call-kept | gone-bad-maint-keeps | gone-bad-sweep-forgets | gone-bad-ended-as-swept) echo 13 ;;
    gone-bad-* | gone-witness-*) echo 12 ;;
    bad-* | witness-*) echo 12 ;;
    *) echo 0 ;;
  esac
}

model() {
  case "$1" in
    gone-*) echo GoneCounterparty.tla ;;
    *) echo OpenFactsClose.tla ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=(positive positive-many-losses witness-cancelled-then-lost witness-observing-then-lost witness-settled witness-bounded-then-open witness-abandoned-open witness-abandoned-stuck bad-scan-only-active bad-scan-only-active-liveness bad-drop-on-denied bad-takeover-attempts bad-open-ignored bad-no-abandon bad-abandon-active gone-positive gone-witness-voided gone-witness-late-result gone-witness-saved-on-tombstone gone-bad-call-kept gone-bad-void-on-any-end gone-bad-maint-keeps gone-witness-swept-while-owed gone-bad-sweep-forgets gone-bad-ended-as-swept)
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx2g -cp "$jar" tlc2.TLC -workers "$workers" \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" "$(model "$cfg")" > "$out/$cfg.log" 2>&1
  rc=$?
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$(( $(date +%s) - start ))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" OpenFactsClose.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
