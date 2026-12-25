set -u
P=$TMPDIR/ws-proto; SRC=$1; cd $P
t(){ local s=$(date +%s%N); "$@" >/tmp/ws-o 2>&1; local r=$?; echo "$(( ($(date +%s%N)-s)/1000000 )) ms (rc $r)"; }
echo "clone: $(t git clone -q --local --no-hardlinks $SRC repo)"; du -sh --exclude=.git repo | cut -f1
mkdir -p repo/node_modules/dep; for i in $(seq 1 300); do echo "x$i" > repo/node_modules/dep/f$i.js; done
echo "Q1 git worktree add: $(t git -C repo worktree add -q -b w1 ../wt1)"; du -sh wt1 | cut -f1; echo "   依赖目录在不在: $(ls wt1/node_modules 2>/dev/null | wc -l)"
mkdir -p ov/{up,work,m}
echo "Q2 命名空间+overlay+true: $(t unshare -Urm sh -c "mount -t overlay o -o lowerdir=$P/repo,upperdir=$P/ov/up,workdir=$P/ov/work,userxattr $P/ov/m && true")"
echo "   只开命名空间: $(t unshare -Urm true)"
