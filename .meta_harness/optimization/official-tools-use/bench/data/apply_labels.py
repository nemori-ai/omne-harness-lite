"""把一个标注子代理的输出并进候选样本，写成可跑的样本文件。

用法：python -I apply_labels.py <候选.jsonl> <标注.jsonl> <标注者> <输出.jsonl>
每条样本得到 request、gold.paths（这个标注者的一条）与 labels；候选里没有的编号报出来。
样本自带交代时用样本的（标注者只是逐字抄一遍；生成器改过交代之后，旧标注里抄的是旧文），只有来源没有交代
（对话型来源）时才用标注者写的第一句；标注里抄的与样本不一致的编号报成 stale_request。
"""

import json
import pathlib
import sys


def main():
    candidates_path, labels_path, labeler, out_path = sys.argv[1:5]
    candidates = {}
    for line in pathlib.Path(candidates_path).read_text(encoding="utf-8").splitlines():
        if line.strip():
            sample = json.loads(line)
            candidates[sample["id"]] = sample
    missing, stale, written = [], [], 0
    with open(out_path, "w", encoding="utf-8") as out:
        for line in pathlib.Path(labels_path).read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            label = json.loads(line)
            sample = candidates.get(label["id"])
            if sample is None:
                missing.append(label["id"])
                continue
            # 标注者没给路径（业务动作型来源的路径是机械生成的）就保留样本已有的金标准。
            gold = {"paths": [{"by": labeler, "steps": label["gold_steps"]}]} if label.get("gold_steps") else sample["gold"]
            request = sample.get("request") or label.get("request")
            if sample.get("request") and label.get("request") and label["request"].get("text") != sample["request"].get("text"):
                stale.append(label["id"])
            merged = {**sample,
                      "request": {**request, "provenance": request.get("provenance") or f"labeler {labeler}"},
                      "gold": gold,
                      "labels": {**label["labels"], "notes": label.get("notes", ""), "labeler": labeler}}
            out.write(json.dumps(merged, ensure_ascii=False) + "\n")
            written += 1
    print(json.dumps({"written": written, "missing": missing, "stale_request": stale}))


if __name__ == "__main__":
    main()
