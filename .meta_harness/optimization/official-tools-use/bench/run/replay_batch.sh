#!/bin/zsh
# 回放一个样本文件里每条样本的金标准路径（不调模型），每条一个目录；P 条同时跑，每条是独立的部署（各自的端口与临时目录）。
# 用法：replay_batch.sh <样本.jsonl> <输出目录> [并发数，缺省 4]
set -u
samples=$1; out=$2; parallel=${3:-4}
here=${0:A:h}
mkdir -p "$out"
python3 -I -c "import json,sys; [print(json.loads(l)['id']) for l in open(sys.argv[1]) if l.strip()]" "$samples" > "$out/ids.txt"
export samples out here
xargs -P "$parallel" -I{} zsh -c '
  id="{}"; dir="$out/${id//\//_}"
  node "$here/sample.mjs" --samples "$samples" --id "$id" --model anthropic/claude-haiku-5.5 --mode replay --out "$dir" > "$dir.log" 2>&1
  print -r -- "$id rc=$?"
' < "$out/ids.txt" > "$out/summary.txt"
python3 -I - "$out" <<'PY'
import json, pathlib, sys
out = pathlib.Path(sys.argv[1]); ok = bad = 0; rows = []
for line in (out / "ids.txt").read_text().split():
    f = out / line.replace("/", "_") / "result.json"
    r = json.loads(f.read_text()) if f.exists() else None
    good = r is not None and r["dN"] == 0 and not r["broke"] and r.get("valid", True)
    ok += good; bad += not good
    rows.append({"id": line, "ok": good, "d0": r and r["d0"], "dN": r and r["dN"], "broke": r and r["broke"], "unmet": r and r["unmet"]})
(out / "verdicts.jsonl").write_text("".join(json.dumps(x) + "\n" for x in rows))
print(json.dumps({"passed": ok, "failed": bad}))
PY
