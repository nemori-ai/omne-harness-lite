#!/bin/bash
curl -s --max-time 900 --unix-socket ${RUN:-$TREES/ws-aware/tmp/ws/walk-final/attach/run}/drive.sock -d "${1/#s-/$TREES/ws-aware/tmp/ws/walk-final/attach/s-}" http://x/
