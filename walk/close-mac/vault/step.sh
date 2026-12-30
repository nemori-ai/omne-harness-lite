#!/bin/bash
D=$TREES/ws-aware/tmp/ws/walk-final/vault
curl -s --max-time 3000 --unix-socket $D/${RUN:-run}/drive.sock -d "$D/$1" http://x/
