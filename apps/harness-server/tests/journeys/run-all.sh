#!/bin/zsh
# usage: L_TREE=<tree> J_LOGS=<log dir> [J_BASE=<dir>] [L_DESKTOP_APP=<copy of dist/test>] run-all.sh <prefix>
# Every journey of the DRB line and the smoke, each on a fresh deployment of this head, in three lanes at once.
# The journeys that open the desktop app share a lane. One line per journey: start, name, exit code, verdict.
here=${0:a:h}
prefix=${1:?give a prefix}
lanes=("smoke j19 j21" "j23 j24 j28" "j25 j26 blind-ask j27")
for i in 1 2 3; do
  zsh $here/run.sh $prefix$i ${=lanes[$i]} &
done
wait
