#!/bin/zsh
# 逐条回放一个样本文件里每条样本的金标准路径（不调模型），每条一个目录，最后汇总。
# 用法：replay_batch.sh <样本.jsonl> <输出目录>
set -u
samples=$1; out=$2
here=${0:A:h}
mkdir -p "$out"
for id in $(python3 -I -c "import json,sys; [print(json.loads(l)['id']) for l in open(sys.argv[1]) if l.strip()]" "$samples"); do
  dir="$out/${id//\//_}"
  node "$here/sample.mjs" --samples "$samples" --id "$id" --model anthropic/claude-haiku-5.5 --mode replay --out "$dir" > "$dir.log" 2>&1
  rc=$?
  print -r -- "$id rc=$rc $(tail -c 400 "$dir/result.json" 2>/dev/null | tr -d '\n' | cut -c1-200)"
done
