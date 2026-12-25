#!/bin/bash
# up.sh <run name>
cd $TREE; . tmp/ws/env.sh
export PLAYWRIGHT_BROWSERS_PATH=$TREE/tmp/ws/tools/pw
export L_TREE=$PWD L_INSTALL=$TREE/tmp/ws/walk-1-1/install
exec node --env-file=$REPO/.env tmp/ws/walk/drive.mjs $TREE/tmp/ws/walk-1-1/$1 $TREE/tmp/ws/walk-1-1/$1.webm > $TREE/tmp/ws/walk-1-1/$1.out 2>&1
