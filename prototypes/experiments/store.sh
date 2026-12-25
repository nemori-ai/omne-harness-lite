P=$TMPDIR/ws-proto; S=$P/store.git; now(){ date +%s%N; }; ms(){ echo "$(( ($(now)-$1)/1000000 )) 毫秒"; }
git init -q --bare $S; git -C $S config core.compression 1; git -C $S config gc.auto 0
s=$(now); timeout 40 git -C $S fetch -q --depth=1 $P/repo HEAD:refs/heads/seed; echo "先把 HEAD 那一版整个取过来：$(ms $s)，$(du -sh $S | cut -f1)"
X="env GIT_DIR=$S GIT_WORK_TREE=$P/repo GIT_INDEX_FILE=$P/store.idx"
s=$(now); $X git read-tree refs/heads/seed; $X timeout 40 git add -A . ; T=$($X git write-tree); echo "第一个检查点：$(ms $s)，$(du -sh $S | cut -f1)"
echo hi >> $P/repo/README.md 2>/dev/null; s=$(now); $X git add -A .; $X git write-tree >/dev/null; echo "第二个：$(ms $s)"
echo "用户仓库里多出的对象与引用：$(git -C $P/repo count-objects | cut -d' ' -f1) 个松散对象，$(git -C $P/repo for-each-ref refs/omne | wc -l) 个引用"
s=$(now); mkdir -p $P/plain; GIT_DIR=$S GIT_WORK_TREE=$P/plain GIT_INDEX_FILE=$P/plain.idx git read-tree $T; GIT_DIR=$S GIT_WORK_TREE=$P/plain GIT_INDEX_FILE=$P/plain.idx timeout 40 git checkout-index -aq; echo "铺出一份普通目录：$(ms $s)，$(du -sh $P/plain | cut -f1)"
uptime | sed 's/.*load/负载/'
