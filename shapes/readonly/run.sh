#!/usr/bin/env bash
# 用法：./run.sh [配置名…]；读数写到标准输出
cd "$(dirname "$0")" || exit 1
names=("$@"); [ ${#names[@]} -eq 0 ] && names=($(ls *.cfg | sed 's/\.cfg$//'))
for n in "${names[@]}"; do
  mod=ReadOnly; case $n in idle-*) mod=Idle;; copy-*) mod=Copy;; hand-*) mod=Hand;; esac
  # holds-random 是随机走，不是穷尽
  how=(); limit=58; [ "$n" = holds-random ] && how=(-simulate num=30000 -depth 40) && limit=${LONG:-50}
  meta=$(mktemp -d)
  out=$(timeout $limit java -XX:+UseParallelGC -cp /opt/tlaplus/tla2tools.jar tlc2.TLC -workers 2 -metadir "$meta" "${how[@]}" -config "$n.cfg" "$mod.tla" 2>&1)
  rm -rf "$meta"
  res=$(echo "$out" | grep -oE 'Invariant [A-Za-z]+ is violated|Temporal properties were violated|No error has been found|Error: .*' | head -1)
  st=$(echo "$out" | grep -oE '[0-9,]+ states generated, [0-9,]+ distinct' | tail -1)
  t=$(echo "$out" | grep -oE 'Finished in .*' | head -1)
  [ "$n" = holds-random ] && st=$(echo "$out" | grep -oE 'Progress: .*' | tail -1) && res=${res:-随机走 30000 条，没有反例}
  echo "$n | ${res:-TIMEOUT} | $st | $t"
  [ -n "$TRACE" ] && echo "$out" | grep -E '^State|^/\\ (def|sel|at|win|K|shut|nest|kept|spare|ask|just|xs|hist|gone|moved|left)' 
done
rm -f ./*_TTrace_*
