#!/bin/bash
# up.sh <run name>: starts the driver on its own X display.
cd $TREES/ws-draft; O=$TMPDIR/walk-1-1
export TMPDIR=$TMPDIR L_TREE=$PWD L_INSTALL=$O/install
exec xvfb-run -a -s "-screen 0 1440x900x24" node --env-file=$REPO/.env tmp/ws/walk/drive.mjs $O/$1 $O/$1.mp4 > $O/$1.out 2>&1
