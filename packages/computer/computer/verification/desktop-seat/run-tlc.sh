#!/usr/bin/env bash
# Runs every configuration of this directory with TLC, a few at a time. Logs go to the directory given as the
# first argument (default: the repository tmp/formal-desktop-seat/). A configuration is named <Model>.<name>.
# One named bad-* must end in a violation (TLC exit 12 for safety, 13 for liveness); the others must end clean.
set -u
here="$(cd "$(dirname "$0")" && pwd)"
out="${1:-$here/../../../../../tmp/formal-desktop-seat}"
export jar="${TLA2TOOLS_JAR:-/opt/tlaplus/tla2tools.jar}"
mkdir -p "$out"
out="$(cd "$out" && pwd)"
export out
cd "$here" || exit 2

one() {
  local cfg="$1" rc
  # TLC unpacks its standard modules into the temporary directory; runs side by side each need their own.
  mkdir -p "$out/meta-$cfg/tmp"
  java -XX:+UseSerialGC -Xmx1g -Djava.io.tmpdir="$out/meta-$cfg/tmp" -cp "$jar" tlc2.TLC -workers 1 -deadlock \
    -metadir "$out/meta-$cfg/states" -config "$cfg.cfg" "${cfg%%.*}.tla" > "$out/$cfg.log" 2>&1
  rc=$?
  rm -rf "$out/meta-$cfg"
  case "$cfg:$rc" in
    *.bad-*:12 | *.bad-*:13) echo "$cfg rc=$rc as expected" ;;
    *.bad-*:*) echo "$cfg rc=$rc UNEXPECTED" ;;
    *:0) echo "$cfg rc=0 as expected" ;;
    *) echo "$cfg rc=$rc UNEXPECTED" ;;
  esac
}
export -f one

ls ./*.cfg | sed -e 's|^\./||' -e 's/\.cfg$//' | xargs -P "${TLC_WORKERS:-3}" -I{} bash -c 'one {}' | sort > "$out/summary.txt"
shasum -a 256 "$jar" ./*.tla ./*.cfg > "$out/sha256.txt"
cat "$out/summary.txt"
! grep -q UNEXPECTED "$out/summary.txt"
