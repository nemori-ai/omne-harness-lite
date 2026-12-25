#!/usr/bin/env bash
# Runs every configuration of this directory with TLC. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-browser-handoff/). A configuration named
# bad-* must end in a violation (TLC exit 12 or 13); the others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../tmp/formal-browser-handoff}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-2}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

# A violated invariant ends TLC with 12, a violated liveness property with 13.
as_expected() {
  case "$1" in
    bad-*) [ "$2" = 12 ] || [ "$2" = 13 ] ;;
    *) [ "$2" = 0 ] ;;
  esac
}

if [ $# -gt 1 ]; then
  shift
  cfgs=("$@")
else
  cfgs=()
  for f in ./*.cfg; do cfgs+=("$(basename "$f" .cfg)"); done
fi

: > "$out/summary.txt"
failed=0
for cfg in "${cfgs[@]}"; do
  start=$(date +%s)
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" BrowserHandoff.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  verdict=expected
  as_expected "$cfg" "$rc" || { verdict=UNEXPECTED; failed=1; }
  echo "$cfg rc=$rc $verdict seconds=$((end-start))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
shasum -a 256 "$jar" BrowserHandoff.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
