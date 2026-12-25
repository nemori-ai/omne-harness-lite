P=$TMPDIR/ws-proto; cd $P/wt1
now(){ date +%s%N; }; ms(){ echo "$(( ($(now)-$1)/1000000 )) ms"; }
echo z >> README.md; echo untracked > u.txt
G=$(git rev-parse --git-dir); X=$P/idx; cp $G/index $X
cp_(){ GIT_INDEX_FILE=$X git add -A . && T=$(GIT_INDEX_FILE=$X git write-tree) && C=$(git commit-tree $T -p HEAD -m checkpoint </dev/null) && git update-ref refs/omne/copies/w1/$1 $C && echo $C; }
s=$(now); A=$(cp_ 1); echo "Q6 第一个检查点 $(ms $s)"; echo y >> README.md; s=$(now); B=$(cp_ 2); echo "   第二个 $(ms $s)"
echo "   两点之间: $(git diff --name-status $A $B | tr '\n' ' ')；对基点: $(git diff --name-status HEAD $B | tr '\n' ' ')"
echo "   人的索引没被动: $(git status --short | tr '\n' ' ')"
s=$(now); git merge-tree --write-tree HEAD $B >/dev/null; echo "   不碰工作目录试算合并 rc=$? $(ms $s)"
