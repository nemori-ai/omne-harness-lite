cd $TREES/ws-aware/tmp/ws/walk-final/vault; a=$1; prev=$2
curl -s --max-time 60 --unix-socket $PWD/$prev/drive.sock -d end http://x/; sleep 13; python3 arm.py $a; (nohup bash up.sh run-$a > /dev/null 2>&1 &); sleep 60
export RUN=run-$a; bash run.sh s-0 | grep -c FAILED; bash step.sh v-6.mjs > $RUN/v-6.txt; grep -E "did:|FAILED|draft:|end:" $RUN/v-6.txt | cut -c1-300; bash step.sh count.mjs; bash step.sh hist2.mjs; grep -oE "人有没存[^\\\\\"]{0,80}|open in this app[^,]*|open on the screen" $RUN/h-last.txt | sort | uniq -c
