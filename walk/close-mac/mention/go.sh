#!/bin/bash
# go.sh <步骤…>：人一回来就停
cd $TREES/ws-aware/tmp/ws/walk-final/mention
idle() { ioreg -c IOHIDSystem -r -d 4 | awk '/HIDIdleTime/{print int($NF/1e9); exit}'; }
for s in "$@"; do i=$(idle); [ "$i" -lt 60 ] && { echo "人回来了（空闲 $i 秒），停在 $s"; exit 3; }; bash run.sh $s; done
