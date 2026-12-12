#!/bin/zsh
# 「找问题」的实跑（覆盖规格第 6 节）：每行「型号 样本编号」实跑一次（high 档、至多 40 次模型请求），
# 跑完按生成记录记账（costs.py）、挖工具层面的摩擦（mine.py）。
# 用法：discover.sh <样本.jsonl> <型号与编号.txt> <输出目录> [并发数，缺省 3]
# 可以接着跑：已有 result.json 的跳过，没跑完的只删它自己的目录。Web 搜索指到本机桩（样本带 web_search），
# 桩在这里起，跑完按记下的进程号停。两批并排跑时用 STUB_PORT 各给一个端口（缺省 18772）；L_TREE 指要评测的产品树（缺省本工作树）。
# SAMPLE_FLAGS 原样交给 sample.mjs（例如 r02 起的 --answer-asks）；不给就和原来一样。
set -u
samples=$1; pairs=$2; out=$3; parallel=${4:-3}
here=${0:A:h}
mkdir -p "$out"
print -r -- '{"answers": [], "default": []}' > "$out/search-table.json"  # 什么查询都答没有结果
python3 -I "$here/search_stub.py" "${STUB_PORT:-18772}" "$out/search-table.json" "$out/search-requests.jsonl" > "$out/search-stub.log" 2>&1 &
stub=$!
export samples out here SAMPLE_FLAGS="${SAMPLE_FLAGS:-}"
xargs -P "$parallel" -n 2 zsh -c '
  m="$1"; id="$2"; dir="$out/${m//\//_}/${id//[\/#]/_}"
  [[ -n "$out" && -n "$m" && -n "$id" ]] || exit 1
  if [[ -f "$dir/result.json" ]]; then print -r -- "$m $id skipped"; exit 0; fi
  rm -rf -- "$dir"
  mkdir -p "${dir:h}"
  timeout 1800 node "$here/sample.mjs" --samples "$samples" --id "$id" --model "$m" --mode live --n 40 --effort high ${=SAMPLE_FLAGS:-} --out "$dir" > "$dir.log" 2>&1
  print -r -- "$m $id rc=$?"
' _ < "$pairs" >> "$out/summary.txt"
[[ -n "$stub" ]] && kill "$stub" 2>/dev/null
python3 -I "$here/costs.py" "$out"/*/ | tail -1
python3 -I "$here/mine.py" "$out/mined.json" "$out"/*/ | head -40
