#!/usr/bin/env bash
# Runs the configurations of this directory against RunLifecycle.tla with TLC. Logs go to the
# directory given as the first argument (default: the repository tmp/formal-run-lifecycle/); the
# names after it pick configurations, without them every configuration runs. A configuration
# named bad-* must end in the violation it was written for: TLC exit 12 for an invariant, 13 for a
# liveness property. A configuration named reach-* states that a path never happens and must end
# in exit 12, which shows that the path is reachable. The others must end clean (exit 0).
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../../tmp/formal-run-lifecycle}"
jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
workers="${TLC_WORKERS:-1}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
cd "$here" || exit 2

expected() {
  case "$1" in
    bad-is-no-terminate-l3 | bad-stall-on-unavailable-l2) echo 13 ;;
    bad-* | reach-*) echo 12 ;;
    *) echo 0 ;;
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
  java -XX:+UseParallelGC -Xmx4g -cp "$jar" tlc2.TLC -workers "$workers" -deadlock -cleanup \
    -metadir "$out/meta-$cfg" -config "$cfg.cfg" RunLifecycle.tla > "$out/$cfg.log" 2>&1
  rc=$?
  end=$(date +%s)
  want=$(expected "$cfg")
  [ "$rc" = "$want" ] || failed=1
  echo "$cfg rc=$rc expected=$want seconds=$((end-start))" >> "$out/summary.txt"
done
rm -rf "$out"/meta-*
sha256sum "$jar" RunLifecycle.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
exit "$failed"
