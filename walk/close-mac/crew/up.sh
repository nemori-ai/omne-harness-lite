#!/bin/bash
cd $TREES/ws-aware; . tmp/ws/env.sh; D=$PWD/tmp/ws/walk-final/crew
export PLAYWRIGHT_BROWSERS_PATH=$TREES/ws-attach/tmp/ws/tools/pw
export L_PROJECTS=$D/projects L_TREE=$PWD L_INSTALL=$D/${INSTALL:-install}
exec node --env-file=$REPO/.env $D/drive.mjs $D/$1 $D/$1.webm > $D/$1.out 2>&1
