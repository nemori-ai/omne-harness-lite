#!/bin/bash
D=$TREES/ws-aware/tmp/ws/walk-final/watch
curl -s --max-time 900 --unix-socket $D/${RUN:-run}/drive.sock -d "$D/$1" http://x/
