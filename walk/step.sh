#!/bin/bash
curl -s --max-time 900 --unix-socket ${RUN:-$TMPDIR/walk-1-1/run}/drive.sock -d "${1/#s-/$(dirname $(readlink -f $0))/s-}" http://x/
