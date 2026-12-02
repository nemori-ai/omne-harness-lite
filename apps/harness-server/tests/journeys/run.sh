#!/bin/zsh
# usage: L_TREE=<tree> J_LOGS=<log dir> run.sh <prefix> <journey>...
# One lane: each journey gets a fresh run directory under J_BASE (default /tmp/omne-journeys); the lane shares one install.
# A journey may carry its environment: VAR=value,VAR2=value@journey.
prefix=$1; shift
base=${J_BASE:-/tmp/omne-journeys}
here=${0:a:h}
: ${L_TREE:?set L_TREE}
: ${J_LOGS:?set J_LOGS}
export L_TREE
export L_INSTALL=$base/$prefix-install
[[ -n "$L_DESKTOP_APP" ]] && export L_DESKTOP_APP
mkdir -p $J_LOGS
for j in "$@"; do
  envs=()
  name=$j
  if [[ $j == *@* ]]; then envs=(${(s:,:)${j%@*}}); name=${j#*@}; fi
  dir=$base/$prefix-$name
  rm -rf $dir
  start=$(date -u +%H:%M:%SZ)
  env $envs node $here/$name.mjs $dir > $J_LOGS/$prefix-$name.log 2>&1
  rc=$?
  echo "$name exit=$rc" >> $J_LOGS/$prefix-$name.log
  pid=$(cat $dir/serve.pid 2>/dev/null)
  if [[ -n "$pid" ]] && kill -0 $pid 2>/dev/null; then
    kill -TERM $pid
    for i in {1..30}; do kill -0 $pid 2>/dev/null || break; sleep 1; done
    kill -0 $pid 2>/dev/null && echo "$name: process $pid did not leave" >> $J_LOGS/$prefix-$name.log
  fi
  verdict=$(grep -o "结论：\*\*[^*]*\*\*" $dir/record.md 2>/dev/null | tail -1)
  echo "$start $name rc=$rc $verdict"
done
