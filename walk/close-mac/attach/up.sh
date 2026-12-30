#!/bin/bash
# up.sh <run name>
cd $TREES/ws-aware; . tmp/ws/env.sh
export PLAYWRIGHT_BROWSERS_PATH=$TREES/ws-attach/tmp/ws/tools/pw
export L_PROJECTS=$TREES/ws-aware/tmp/ws/walk-final/attach/projects
export L_TREE=$PWD L_INSTALL=$TREES/ws-aware/tmp/ws/walk-final/attach/install
exec node --env-file=$REPO/.env tmp/ws/walk-final/attach/drive.mjs $TREES/ws-aware/tmp/ws/walk-final/attach/$1 $TREES/ws-aware/tmp/ws/walk-final/attach/$1.webm > $TREES/ws-aware/tmp/ws/walk-final/attach/$1.out 2>&1
