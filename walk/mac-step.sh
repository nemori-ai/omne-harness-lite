#!/bin/bash
curl -s --max-time 900 --unix-socket ${RUN:-$TREE/tmp/ws/walk-1-1/run}/drive.sock -d "${1/#s-/$TREE/tmp/ws/walk/s-}" http://x/
