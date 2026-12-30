#!/bin/bash
# start.sh <段> [run 名]：等旧的走净，再起新的
D=$TREES/ws-aware/tmp/ws/walk-final/$1; R=${2:-run}; cd $D || exit 1
until ! pgrep -f "walk-final/$1/drive.mjs" > /dev/null; do sleep 1; done
[ -e $R ] && { echo "已经在了：$R"; exit 1; }
nohup bash up.sh $R > /dev/null 2>&1 &
for i in $(seq 1 90); do [ -S $R/drive.sock ] && grep -q ready $R.out && { echo up; exit 0; }; sleep 2; done; tail -3 $R.out; exit 1
