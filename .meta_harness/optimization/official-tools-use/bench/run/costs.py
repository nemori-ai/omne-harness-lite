"""按 OpenRouter 的生成记录算一批运行的实际花费，不按单价推算。

用法：python3 -I costs.py <运行目录或运行目录的父目录> [...]
每个运行目录里的 forwarded.jsonl 记着转给 OpenRouter 的每个答复，dialogue.json 记着模拟用户的每次答复。
有生成编号（gen-...，在答复正文或答复头里）的，向 /api/v1/generation 查 total_cost，这是实测。
走 /messages 接口又没有生成编号的（Anthropic 型号），按流里的用量乘 OpenRouter 公布的单价算，记 computed：
缓存写入照 Anthropic 的规矩，5 分钟的按输入价 1.25 倍、1 小时的按 2 倍。
结果缓存进那个运行目录的 costs.json（查过的不再查）。钥匙从 ~/.omne-e2e-key 读进内存，不打印。
查不到的记 missing，不当成 0。
"""

import json
import pathlib
import re
import sys
import time
import urllib.error
import urllib.request

GEN = re.compile(r'"(?:id|generation)"\s*:\s*"(gen-[A-Za-z0-9_-]+)"')
_PRICES = {}


def prices(model):
    """OpenRouter 公布的每 token 单价，一个进程只取一次。"""
    if not _PRICES:
        with urllib.request.urlopen("https://openrouter.ai/api/v1/models", timeout=30) as answer:
            for m in json.load(answer)["data"]:
                _PRICES[m["id"]] = {k: float(v) for k, v in (m.get("pricing") or {}).items()
                                    if isinstance(v, (str, int, float)) and v != ""}  # 分档的单价是列表，不取
    return _PRICES.get(model)


def computed(body):
    """/messages 接口的流：message_start 带输入与缓存的用量，最后一个 message_delta 带累计的输出。"""
    start, output = None, 0
    for line in body.splitlines():
        if not line.startswith("data:"):
            continue
        try:
            event = json.loads(line[5:])
        except ValueError:
            continue
        if event.get("type") == "message_start":
            start = event["message"]
        elif event.get("type") == "message_delta":
            output = (event.get("usage") or {}).get("output_tokens", output)
    if start is None:
        return None
    usage, price = start.get("usage") or {}, prices(start.get("model"))
    if price is None:
        return {"error": f"no price for {start.get('model')}"}
    split = usage.get("cache_creation") or {}
    w5, w1 = split.get("ephemeral_5m_input_tokens") or 0, split.get("ephemeral_1h_input_tokens") or 0
    if not split:
        w5 = usage.get("cache_creation_input_tokens") or 0
    base = price.get("prompt", 0)
    cost = (usage.get("input_tokens", 0) * base + (usage.get("cache_read_input_tokens") or 0) * price.get("input_cache_read", base)
            + w5 * 1.25 * base + w1 * 2 * base + output * price.get("completion", 0))
    return {"cost": cost, "model": start.get("model"), "computed": True, "prompt": usage.get("input_tokens"),
            "cache_read": usage.get("cache_read_input_tokens"), "cache_write": w5 + w1, "completion": output}


def key():
    return (pathlib.Path.home() / ".omne-e2e-key").read_text(encoding="utf-8").strip()


def generation(gen_id, token):
    request = urllib.request.Request(f"https://openrouter.ai/api/v1/generation?id={gen_id}",
                                     headers={"Authorization": f"Bearer {token}"})
    for attempt in range(6):
        try:
            with urllib.request.urlopen(request, timeout=30) as answer:
                data = json.load(answer)["data"]
                return {"cost": data.get("total_cost"), "model": data.get("model"),
                        "prompt": data.get("tokens_prompt"), "completion": data.get("tokens_completion")}
        except urllib.error.HTTPError as error:
            if error.code != 404:
                return {"error": f"HTTP {error.code}"}
        except (urllib.error.URLError, TimeoutError) as error:
            last = str(error)
        time.sleep(2 + 3 * attempt)  # 生成记录在答完之后几秒才查得到
    return {"error": "not found"}


def run_dirs(paths):
    for path in map(pathlib.Path, paths):
        if (path / "forwarded.jsonl").exists():
            yield path
        else:
            yield from sorted(p.parent for p in path.glob("*/forwarded.jsonl"))


def main():
    token = key()
    total, missing, runs = 0.0, 0, 0
    for run in run_dirs(sys.argv[1:]):
        cache_path = run / "costs.json"
        cache = json.loads(cache_path.read_text()) if cache_path.exists() else {}
        ids = []
        for line in (run / "forwarded.jsonl").read_text(encoding="utf-8").splitlines():
            if not line.strip():
                continue
            record = json.loads(line)
            if record.get("part") != "response" or not record.get("body"):
                continue
            found = record.get("generation") or (GEN.search(record["body"]) or [None, None])[1]
            if found:
                ids.append(found)
            else:  # 没有生成编号：按用量算，键用交换的序号
                key_ = f"exchange-{record.get('exchange')}"
                if key_ not in cache:
                    cache[key_] = computed(record["body"]) or {"error": "no usage"}
        dialogue = run / "dialogue.json"
        if dialogue.exists():
            ids += [m.group(1) for m in GEN.finditer(dialogue.read_text(encoding="utf-8"))]
        ids = list(dict.fromkeys(ids))
        for gen_id in ids:
            if gen_id not in cache or "error" in cache[gen_id]:
                cache[gen_id] = generation(gen_id, token)
        cache_path.write_text(json.dumps(cache, indent=1))
        cost = sum(v["cost"] for v in cache.values() if v.get("cost") is not None)
        lost = sum(1 for v in cache.values() if v.get("cost") is None)
        total, missing, runs = total + cost, missing + lost, runs + 1
        made = sum(1 for v in cache.values() if v.get("computed"))
        print(json.dumps({"run": run.name, "generations": len(cache), "computed": made, "cost": round(cost, 6), "missing": lost}))
    print(json.dumps({"runs": runs, "cost": round(total, 6), "missing": missing}))


if __name__ == "__main__":
    main()
