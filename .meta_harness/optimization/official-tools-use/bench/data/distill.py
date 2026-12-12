"""把本课题的工作数据蒸馏成数据仓库里的课题目录（方法论文 4.1、4.4、4.6；问题定义 8.6、15.4 第 8 步）。

用法：python3 -I distill.py --work <工作目录，如 tmp/official-tools-use> --out <输出>/official-tools-use [--frozen <上次的 splits.json>] [--seen <看过的家族清单>] [--variants <变体.jsonl> ...] [--dedicated [子集名=]<名>.candidates.jsonl ...]

读工作目录里的挑选结果、标注、金标准、回放与本目录的 adjudication.json，写出：
  <out>/README.md                       数据集卡：卡头的 configs 定子集与切片，正文是说明书
  <out>/manifest.json                   每个数据文件的 sha256、字节数与行数
  <out>/sources.json                    每个来源的数据集、固定版本、许可类别、含不含真人
  <out>/splits.json                     每个家族进了哪个切片；下次用 --frozen 传回来
  <out>/<领域>/<领域>.<切片>.jsonl.gz    一个领域一个子集；给了 --variants 时另有 variants/ 子集，给了 --dedicated 时另有专属子集
  <out>/../data-pin.json                课题目录要放的钉，提交号留空待填
同样的输入写出同样的字节：行按编号排，gzip 头不带时刻。输入里「最新的一份」按文件修改时刻取（同 assemble.py），
日期取文件修改时刻的 UTC 日期，所以复制工作目录时要保留修改时刻。<out> 只在为空或是本脚本上次写的时才整个重写。
切片一旦有人看过留出集就不能重切：给了 --frozen，单里有的家族照单放，只有新家族按规则切；和单里的行近似重复的新行跟它进同一切片。
--seen 列出在定切片之前已被任何运行看过的家族（一行一个）：它们一律进调优集；新鲜集的世界出现在清单里就停下。
"""

import argparse
import collections
import datetime
import gzip
import hashlib
import importlib.util
import io
import itertools
import json
import pathlib
import re
import shutil

HERE = pathlib.Path(__file__).resolve().parent
TOPIC = "official-tools-use"
REPO = "nemori-ai/omne-harness-benchmarks"
SELECTION = "selected/all-r14.jsonl"
SEED = "official-tools-use-split-2026-12-11"
HOLDOUT_SHARE = 0.4
FRESH_WORLDS = ("game-balance",)  # a11y-site 在定切片之前被找问题的运行跑过（2026-12-11），不能再当新鲜集
NEAR_DUP = 0.6
SHINGLE = 5
FAMILY_FLOOR = 10
LANGUAGES = ("zh", "en", "fr", "ru", "ar", "ja", "ko")
SPLITS = ("diagnostic", "tuning", "holdout", "fresh")
SPLIT_ZH = {"diagnostic": "诊断片", "tuning": "调优集", "holdout": "留出集", "fresh": "新鲜集"}
DOMAIN_ZH = {"coding": "编程", "data-analysis": "大数据分析", "design-ux": "视觉设计与用户体验", "ecommerce": "电子商务",
             "finance": "公司财务、会计与审计", "game-dev": "游戏设计与开发", "health": "医疗问诊与心理咨询", "hr": "人力资源",
             "legal": "法律", "office": "日常办公", "personal-life": "个人生活", "product-ops": "产品与运营"}
TERMS_ZH = {"open": "开放许可", "noncommercial": "非商用", "no-licence": "没有许可", "research-only": "仅限研究"}


# ---------- 读输入 ----------

def read_jsonl(path):
    return [json.loads(line) for line in pathlib.Path(path).read_text(encoding="utf-8").splitlines() if line.strip()]


def norm(value):
    """数值规范化：回放的 sample.json 由 JS 写，3000.0 会写成 3000；比内容时两者算同一个。"""
    if isinstance(value, float) and value.is_integer():
        return int(value)
    if isinstance(value, dict):
        return {k: norm(v) for k, v in value.items()}
    if isinstance(value, list):
        return [norm(v) for v in value]
    return value


def canonical(value):
    return json.dumps(norm(value), ensure_ascii=False, sort_keys=True)


def content_key(sample):
    """一条样本的任务内容：交代、世界、oracle、模拟用户的情景与来源。这几样相同才算同一版样本。"""
    return canonical([(sample.get("request") or {}).get("text"), sample.get("world"), sample.get("oracle"),
                      sample.get("user_scenario"), sample.get("source")])


def utc_date(path):
    return datetime.datetime.fromtimestamp(pathlib.Path(path).stat().st_mtime, datetime.timezone.utc).date().isoformat()


def latest(entries):
    """entries 是 (修改时刻, 路径, …)；取最新的一份，同一时刻按路径。"""
    return max(entries, key=lambda e: (e[0], e[1])) if entries else None


def load_inputs(work):
    selection = read_jsonl(work / SELECTION)
    adjudication = json.loads((HERE / "adjudication.json").read_text(encoding="utf-8"))
    ids = {s["id"] for s in selection}
    final = {}
    for path in sorted((work / "final").glob("*.jsonl")):
        for row in read_jsonl(path):
            final[row["id"]] = (row, path)
    ready = collections.defaultdict(list)
    for path in sorted(list((work / "labeling").glob("*/samples.ready.jsonl")) + list((work / "labeling").glob("*.ready.jsonl"))):
        mtime = path.stat().st_mtime
        for row in read_jsonl(path):
            if row["id"] in ids and row.get("gold"):
                ready[row["id"]].append((mtime, str(path), row))
    labels = collections.defaultdict(lambda: {"primary": [], "qa": []})
    for path in sorted((work / "labeling").glob("*/labels-*.jsonl")):
        kind = "qa" if "qa" in path.name else "primary"
        mtime = path.stat().st_mtime
        for row in read_jsonl(path):
            if row["id"] in ids:
                labels[row["id"]][kind].append((mtime, str(path), row))
    runs = collections.defaultdict(list)
    for result_path in sorted((work / "runs").glob("*/*/result.json")):
        sample_path = result_path.parent / "sample.json"
        if not sample_path.exists():
            continue
        sample = as_candidate(json.loads(sample_path.read_text(encoding="utf-8")))  # 从蒸馏后的记录回放的，字段名换回来
        if sample["id"] in ids:
            result = json.loads(result_path.read_text(encoding="utf-8"))
            runs[sample["id"]].append((result_path.stat().st_mtime, str(result_path.parent.relative_to(work)), sample, result, result_path))
    for result_path in sorted((work / "variants").glob("*/replay*/*/result.json")):  # 变体的回放（覆盖规格 6a）
        sample_path = result_path.parent / "sample.json"
        if sample_path.exists():
            sample = as_candidate(json.loads(sample_path.read_text(encoding="utf-8")))
            if sample.get("variant"):
                result = json.loads(result_path.read_text(encoding="utf-8"))
                runs[sample["id"]].append((result_path.stat().st_mtime, str(result_path.parent.relative_to(work)), sample, result, result_path))
    candidates = collections.Counter()
    for path in sorted((work / "candidates").glob("*.candidates.jsonl")):
        for row in read_jsonl(path):
            candidates[row["source"]["name"]] += 1
    return {"selection": selection, "selection_path": work / SELECTION, "adjudication": adjudication, "final": final,
            "ready": ready, "labels": labels, "runs": runs, "candidates": candidates}


# ---------- 一条记录 ----------

def origin_of(sample):
    """交代由我们的生成器写的算造出来的；其余（来源原文、来源模板、围着来源原题造的）算搜集来的。"""
    return "constructed" if (sample.get("request") or {}).get("provenance") == "constructed" else "collected"


def version_of(sample):
    """回放的是哪一版：造出来的世界看生成器版本，搜集来的看来源的固定版本。"""
    params = sample["world"].get("params") or {}
    return str(params.get("generator") or sample["source"].get("version"))


_CLI = None


def world_hash(name):
    """现在这个世界的代码指纹，与回放记下的 worldHash 同一个算法（worlds/cli.py 的 world_fingerprint）。"""
    global _CLI
    if _CLI is None:
        spec = importlib.util.spec_from_file_location("otu_worlds_cli", HERE.parent / "worlds" / "cli.py")
        _CLI = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(_CLI)
    return _CLI.world_fingerprint(name)


def replay_block(sample, gold, inputs):
    """回放结论：优先取内容与金标准都和本条相同的最新一次回放；没有时取组装件里的结论；再没有时取更早版本的回放并标明。"""
    key, runs = content_key(sample), inputs["runs"][sample["id"]]
    same = [r for r in runs if content_key(r[2]) == key]
    chosen = latest(same) or latest(runs)
    if chosen is None and sample["id"] in inputs["final"]:
        row, path = inputs["final"][sample["id"]]
        rep = row["replay"]
        return {"verdict": "pass", "current": True, "world_code": "unknown", "version": version_of(sample),
                "run": f"{path.parent.name}/{path.name}（组装件，只收回放通过的；运行目录没有留下）",
                "replayed_on": utc_date(path), "d0": float(rep["d0"]), "d_end": 0.0, "steps": rep["steps"],
                "seconds": rep["seconds"], "broke": [], "unmet": [], "model_requests": 0}
    if chosen is None:
        return {"verdict": "not-run", "current": False, "world_code": "unknown", "version": None, "run": None, "replayed_on": None, "d0": None,
                "d_end": None, "steps": None, "seconds": None, "broke": [], "unmet": [], "model_requests": None}
    _, run, run_sample, result, result_path = chosen
    ok = result.get("dN") == 0 and not result.get("broke") and result.get("valid", True)
    current = content_key(run_sample) == key and canonical(run_sample.get("gold")) == canonical(gold)
    recorded = result.get("worldHash")
    code = "unknown" if recorded is None else ("same" if recorded == world_hash(sample["world"]["name"]) else "changed")
    return {"verdict": "pass" if ok else "fail", "current": current, "world_code": code, "version": version_of(run_sample),
            "run": run, "replayed_on": utc_date(result_path), "d0": float(result["d0"]), "d_end": float(result["dN"]),
            "steps": result.get("k"), "seconds": result.get("seconds"), "broke": [str(b) for b in result.get("broke") or []],
            "unmet": [str(u) for u in result.get("unmet") or []], "model_requests": result.get("requests")}


def resolve(sample, inputs):
    """标注、金标准与回放各从哪份取，规则写在数据集卡的「标注从哪来」。"""
    sid, text = sample["id"], (sample.get("request") or {}).get("text")
    labels = qa = labeled_on = None
    gold, gold_status = None, "missing"
    if sid in inputs["final"]:
        row, path = inputs["final"][sid]
        labels, qa, labels_status, labeled_on = row.get("labels"), row.get("qa_labels"), "assembled", utc_date(path)
        gold, gold_status = row.get("gold"), "assembled"
    else:
        found = inputs["labels"][sid]
        primary, second = latest(found["primary"]), latest(found["qa"])
        labels_status = "missing"
        if primary:
            labels = {**primary[2]["labels"], "notes": primary[2].get("notes", "")}
            same_text = text is None or (primary[2].get("request") or {}).get("text") == text
            labels_status, labeled_on = ("current" if same_text else "earlier-request-text"), utc_date(primary[1])
        if second:
            qa = {**second[2]["labels"], "notes": second[2].get("notes", "")}
        key = content_key(sample)
        replayed = latest([r for r in inputs["runs"][sid] if content_key(r[2]) == key and r[2].get("gold")])
        prepared = latest([r for r in inputs["ready"][sid] if content_key(r[2]) == key])
        if replayed:
            gold, gold_status = replayed[2]["gold"], "replayed"
        elif prepared:
            gold, gold_status = prepared[2]["gold"], "not-replayed"
        elif primary and primary[2].get("gold_steps") and labels_status == "current":
            gold, gold_status = {"paths": [{"by": "labeler", "steps": primary[2]["gold_steps"]}]}, "not-replayed"
    return labels, qa, labels_status, labeled_on, gold, gold_status


def as_candidate(sample):
    """变体的载体可能取自蒸馏后的记录（variant_pool.py 从蒸馏集里挑），字段名与候选样本不同；换回候选样本的字段名。"""
    if "source" in sample or "provenance" not in sample:
        return sample
    prov, cat = sample["provenance"], sample["scenario_category"]
    return {**sample, "source": prov["source"], "construction": prov.get("construction"), "domain": cat["domain"],
            "subdomain": cat["subdomain"], "d0": sample.get("d0", sample.get("structural_difficulty"))}


# 样本里不对应任何一列的字段，都是跑它要的（旋钮的说明、要注入的故障、要预置的日程……）。不收进来，数据仓库里的变体
# 就只是换了交代的载体（第二、三版就是这样，台账 r01 第 5 节）。不抄一份字段清单：抄过两次，新旋钮一来就漏
COLUMNS = {"id", "family", "group", "language", "split", "difficulty", "difficulty_test_group", "structural_difficulty",
           "user_category", "scenario_category", "world", "request", "user_scenario", "communicate", "oracle", "dag",
           "variant", "runtime", "labels", "labels_status", "qa_labels", "need", "need_qa", "need_cells", "gold",
           "gold_status", "provenance", "replay", "cells"}
# 候选样本里有、但在记录里换了名字或并进别的列的字段
MAPPED = {"source", "domain", "subdomain", "construction", "d0", "params"}


def runtime_of(sample):
    got = {k: v for k, v in sample.items() if k not in COLUMNS and k not in MAPPED and v is not None}
    return got or None


def opening_of(sample, inputs):
    """对话型来源（τ²、ECom-Bench）没有交代，第一句由标注者写；apply_labels.py 并标注时取它，蒸馏原来没取，这些行进了
    数据仓库却起不来（台账 r01 第 5 节）。变体不改对话载体的交代（改交代的旋钮跳过它们），所以沿用载体的那一句。"""
    if (sample.get("request") or {}).get("text"):
        return sample["request"]
    return opening_by_id(sample["id"], inputs) or opening_by_id((sample.get("variant") or {}).get("base"), inputs)


def opening_by_id(sid, inputs):
    if sid in inputs["final"]:
        request = inputs["final"][sid][0].get("request")
        if (request or {}).get("text"):
            return request
    primary = latest(inputs["labels"][sid]["primary"]) if sid in inputs["labels"] else None
    request = (primary[2].get("request") if primary else None) or None
    if request and request.get("text"):
        where = "/".join(pathlib.PurePath(primary[1]).parts[-2:])
        return {**request, "provenance": request.get("provenance") or f"labeler {where}"}
    return None


def build_record(sample, inputs, selected_on):
    sample = as_candidate(sample)
    labels, qa, labels_status, labeled_on, gold, gold_status = resolve(sample, inputs)
    origin, world, request = origin_of(sample), sample["world"], opening_of(sample, inputs)
    if origin == "constructed":
        built_by = f"本课题的生成器 {sample['source'].get('version')}（bench/worlds/{world['name']}/），按种子与语言生成"
    else:
        built_by = f"从 {sample['source'].get('dataset')} 的固定版本取任务（bench/data/collect.py），bench/worlds/{world['name']}/ 包成可跑的世界"
    return {
        "id": sample["id"],
        "family": sample.get("family") or sample["group"],
        "group": sample["group"],
        "language": sample["language"],
        "split": None,
        "difficulty": None,
        "difficulty_test_group": None,
        "structural_difficulty": float(sample["d0"]),
        "user_category": "human-user",
        "scenario_category": {"domain": sample["domain"], "subdomain": sample["subdomain"]},
        "world": {"name": world["name"], "params": world.get("params")},
        "request": request,
        "user_scenario": sample.get("user_scenario"),
        "communicate": sample.get("communicate"),
        "oracle": sample.get("oracle"),
        "dag": [{"id": str(m["id"]), "cost": float(m["cost"])} for m in sample.get("dag") or []],
        "variant": sample.get("variant"),
        "runtime": runtime_of(sample),
        "labels": labels,
        "labels_status": labels_status,
        "qa_labels": qa,
        "gold": gold,
        "gold_status": gold_status,
        "provenance": {
            "origin": origin,
            "source": sample["source"],
            "request_provenance": (request or {}).get("provenance"),
            "construction": sample.get("construction"),
            "built_by": built_by,
            "labeled_by": "Claude Code 的 Opus 子代理（主标注）" if labels else None,
            "labeler_model": None,
            "labeled_on": labeled_on,
            "selected_in": pathlib.PurePath(SELECTION).stem,
            "selected_on": selected_on,
        },
        "replay": replay_block(sample, gold, inputs),
    }


def load_need(need):
    """需要程度（覆盖规格第 7 节）：主标注 A，重标 A2，主会话裁定 J，后读的盖先读的；第二个标注者 B 是质检，
    档位不进 need，诱饵取两人的并集（台账 r01 第 8 节：诱饵只是候选，强弱由测验组实际伸手的比例定）。
    覆盖格（决策点 × 处境）来自 cells/*.A.jsonl。"""
    final, qa, cells = {}, {}, {}
    for name in ("A", "A2", "J"):
        for path in sorted((need / "labels").glob(f"*.{name}.jsonl")):
            for row in read_jsonl(path):
                final[row["id"]] = {"need": row["need"], "by": name, "labeler": row.get("labeler"), "adjudicated": row.get("adjudicated")}
    for path in sorted((need / "labels").glob("*.B.jsonl")):
        for row in read_jsonl(path):
            qa[row["id"]] = {"need": row["need"], "labeler": row.get("labeler")}
            mine = (final.get(row["id"]) or {}).get("need") or {}
            for tool, item in row["need"].items():
                if item.get("lure") and (mine.get(tool) or {}).get("level") == "not_needed":
                    mine[tool]["lure"] = True
    for path in sorted((need / "cells").glob("*.A.jsonl")):
        for row in read_jsonl(path):
            cells[row["id"]] = {"cells": row["cells"], "labeler": row.get("labeler")}
    return final, qa, cells


def attach_need(records, need):
    """把需要程度、质检标注与覆盖格挂到每条记录上。变体沿用载体的需要程度，被旋钮逼的那个工具换成旋钮定的档。"""
    final, qa, cells = load_need(need)
    by_id = {r["id"]: r for r in records}
    for r in records:
        base = (r.get("variant") or {}).get("base") or r["id"]
        got = final.get(base)
        need_now = json.loads(json.dumps(got["need"])) if got else None
        if r.get("variant") and need_now is not None:
            for tool, item in (r.get("need_from_knob") or {}).items():
                need_now[tool] = item
        r["need"] = need_now
        r["need_qa"] = (qa.get(r["id"]) or {}).get("need")
        r["need_cells"] = (cells.get(r["id"]) or {}).get("cells")
        r.pop("need_from_knob", None)
        r["provenance"]["need_labeled_by"] = None if not got else {
            "A": "Claude Code 的 Opus 子代理", "A2": "Claude Code 的 Opus 子代理（重标）", "J": "主会话裁定"}[got["by"]]
        r["provenance"]["cells_labeled_by"] = ((cells.get(r["id"]) or {}).get("labeler") or {}).get("model")
    missing = sorted(i for i in by_id if by_id[i]["need"] is None)
    return missing


# ---------- 切片 ----------

def unit_hash(key):
    return hashlib.sha256(f"{SEED}|{key}".encode()).hexdigest()


def task_text(record):
    text = (record.get("request") or {}).get("text") or json.dumps(record.get("user_scenario"), ensure_ascii=False, sort_keys=True)
    return re.sub(r"\s+", " ", text.lower())


def shingles(text):
    return {text[i:i + SHINGLE] for i in range(max(1, len(text) - SHINGLE + 1))}


def near_duplicates(records):
    """不同家族之间交代的字符 5-gram Jaccard 不小于 NEAR_DUP 的对。"""
    sets = [(r["id"], r["family"], shingles(task_text(r))) for r in records]
    pairs = []
    for (ia, fa, sa), (ib, fb, sb) in itertools.combinations(sets, 2):
        if fa == fb:
            continue
        inter = len(sa & sb)
        if inter and inter / len(sa | sb) >= NEAR_DUP:
            pairs.append((ia, ib, fa, fb, round(inter / len(sa | sb), 3)))
    return pairs


def split_units(records, pairs):
    """近似重复的家族并成一个切分单位（并查集），同一单位整个进同一切片。"""
    parent = {r["family"]: r["family"] for r in records}

    def find(f):
        while parent[f] != f:
            parent[f] = parent[parent[f]]
            f = parent[f]
        return f

    for _, _, fa, fb, _ in pairs:
        ra, rb = find(fa), find(fb)
        if ra != rb:
            parent[max(ra, rb)] = min(ra, rb)
    units = collections.defaultdict(list)
    for r in records:
        units[find(r["family"])].append(r)
    return units


def assign_splits(records, pairs):
    """搜集来的整家进调优集；造出来的世界内，单位按带种子的 sha256 排，逐个判进不进留出集：
    总条数不离 HOLDOUT_SHARE 的目标更远、且每种语言的条数更接近目标才进；每个世界至少留一个单位在调优集。"""
    units = split_units(records, pairs)
    by_world = collections.defaultdict(list)
    for key, members in units.items():
        worlds = {r["world"]["name"] for r in members}
        if any(r["provenance"]["origin"] == "collected" for r in members) or len(worlds) > 1:
            for r in members:
                r["split"] = "tuning"
        else:
            by_world[worlds.pop()].append((unit_hash(key), key, members))
    for world, world_units in sorted(by_world.items()):
        world_units.sort()
        rows = [r for _, _, members in world_units for r in members]
        target = {lang: HOLDOUT_SHARE * n for lang, n in collections.Counter(r["language"] for r in rows).items()}
        holdout = collections.Counter()

        def deviation(counts):
            return sum(abs(counts.get(lang, 0) - t) for lang, t in target.items())

        held, goal = 0, HOLDOUT_SHARE * len(rows)
        for _, _, members in world_units:
            trial = holdout + collections.Counter(r["language"] for r in members)
            size = sum(holdout.values())
            closer = abs(size + len(members) - goal) <= abs(size - goal)
            take = closer and deviation(trial) < deviation(holdout) and held < len(world_units) - 1
            if take:
                holdout, held = trial, held + 1
            for r in members:
                r["split"] = "holdout" if take else "tuning"
    split_of = {r["id"]: r["split"] for r in records}
    crossing = [p for p in pairs if split_of[p[0]] != split_of[p[1]]]
    if crossing:
        raise SystemExit(f"near-duplicates cross splits after the cut: {crossing[:5]}")
    merged = [sorted({r["family"] for r in members}) for members in units.values() if len({r["family"] for r in members}) > 1]
    return merged


def unweb(run_sample, result, generated):
    """挂了本机站点的变体：跑题脚本开跑前把交代与金标准里的 {WEB} 换成这次本机站点的地址再存 sample.json，
    内容就和生成的样本对不上。换回去：地址取 result.json 的 webBase；旧的运行没记，就拿生成的交代对齐着找出来。"""
    # 认的是生成的样本里有没有 {WEB}，不是哪个字段触发了替换：哪个旋钮挂了本机站点（web_docs、web_pages……）
    # 是跑题脚本的事，这里照抄一份清单，下一个旋钮来了就又漏（web_many 就漏过一次）
    if "{WEB}" not in json.dumps(generated, ensure_ascii=False):
        return run_sample
    base = result.get("webBase")
    if base is None:
        got = json.dumps(run_sample, ensure_ascii=False)
        pieces = json.dumps(generated, ensure_ascii=False).split("{WEB}")
        found = re.match(re.escape(pieces[0]) + r"(http://127\.0\.0\.1:\d+)", got) if pieces[0] and got.startswith(pieces[0][:40]) else None
        found = found or re.search(r"(http://127\.0\.0\.1:\d+)" + re.escape(pieces[1][:40]), got)
        if not found:
            return run_sample
        base = found.group(1)
    return json.loads(json.dumps(run_sample).replace(json.dumps(base)[1:-1], "{WEB}"))


def attach_variants(paths, records, inputs, selected_on, withheld_ids):
    """变体与载体同一家族、同一切片（覆盖规格 6a）。载体被留给新鲜集的变体一起留下；载体不认识就报错。"""
    split_of = {r["id"]: r for r in records}
    out, held, unverified = [], 0, []
    for path in paths:
        for sample in read_jsonl(path):
            base = (sample.get("variant") or {}).get("base")
            if base in withheld_ids:
                held += 1
                continue
            if base not in split_of:
                raise SystemExit(f"variant {sample['id']}: unknown carrier {base!r}")
            runs = inputs["runs"].get(sample["id"]) or []
            inputs["runs"][sample["id"]] = [(m, run, unweb(rs, res, sample), res, rp) for m, run, rs, res, rp in runs]
            record = build_record(sample, inputs, selected_on)
            if record["replay"]["verdict"] != "pass" or not record["replay"]["current"]:
                unverified.append(sample["id"])  # 入候选的门：扩展后的金标准在真实部署里回放到 d = 0 才收
                continue
            record["family"], record["split"] = split_of[base]["family"], split_of[base]["split"]
            record["need_from_knob"] = sample.get("need") or {}
            out.append(record)
    if unverified:
        print(json.dumps({"variants_not_verified": len(unverified), "examples": unverified[:5]}, ensure_ascii=False))
    return out, held


# ---------- 专属集（覆盖规格 3a、3e） ----------

def dedicated_inputs(specs):
    """--dedicated 的值是 [子集名=]候选.jsonl，子集名缺省 dedicated-code。回放结论在同目录的 <名>.validate.jsonl
    （validate.py 的输出）；候选比它新就说明回放的不是这一版，不收。"""
    out = []
    for spec in specs:
        config, _, path = spec.rpartition("=")
        path = pathlib.Path(path)
        if not path.name.endswith(".candidates.jsonl"):
            raise SystemExit(f"--dedicated {spec}: expected <name>.candidates.jsonl")
        verdicts = path.with_name(path.name.replace(".candidates.jsonl", ".validate.jsonl"))
        if not verdicts.exists():
            raise SystemExit(f"--dedicated {spec}: no world-level replay verdicts at {verdicts}")
        out.append((config or "dedicated-code", path, verdicts))
    return out


def dedicated_record(sample, verdict, candidates, verdicts):
    """专属集的一条：没有人工标注，需要程度由生成器机械定；回放是世界层的（validate.py 在世界里回放业务层金标准），
    不是部署回放，run 一栏照实写。字段与领域子集的记录相同，好让卡头的同一份 features 读得进来。"""
    world, params = sample["world"], sample["world"].get("params") or {}
    curve = verdict.get("curve") or []
    current = verdicts.stat().st_mtime >= candidates.stat().st_mtime
    return {
        "id": sample["id"], "family": sample["family"], "group": sample["group"], "language": sample["language"],
        "split": None, "difficulty": None, "difficulty_test_group": None,
        "structural_difficulty": float(verdict["d0"]), "user_category": "human-user",
        "scenario_category": {"domain": sample["domain"], "subdomain": sample["subdomain"]},
        "world": {"name": world["name"], "params": params},
        "request": sample.get("request"), "user_scenario": sample.get("user_scenario"), "communicate": None,
        "oracle": sample.get("oracle"),
        "dag": [{"id": str(m["id"]), "cost": float(m["cost"])} for m in verdict.get("dag") or []],
        "variant": None, "runtime": runtime_of(sample), "labels": None, "labels_status": "not-applicable", "qa_labels": None,
        "need": sample.get("need"), "need_qa": None, "need_cells": sample.get("cells"),  # 专属集的格由构造写定，不经标注
        "gold": sample.get("gold"), "gold_status": "generated",
        "provenance": {
            "origin": "constructed", "source": sample["source"],
            "request_provenance": (sample.get("request") or {}).get("provenance"),
            "construction": sample.get("construction"),
            "built_by": f"本课题的生成器 {params.get('generator')}（bench/worlds/{world['name']}/），按域包与参数生成；"
                        f"域包经 OpenRouter 合成（bench/data/synth_packs.py）",
            "labeled_by": None, "labeler_model": None, "labeled_on": None,
            "selected_in": candidates.name.replace(".candidates.jsonl", ""), "selected_on": utc_date(candidates),
            "need_labeled_by": "生成器（覆盖规格 3e：按家族与 N 机械定）", "cells_labeled_by": None,
        },
        "replay": {"verdict": "pass" if verdict.get("ok") else "fail", "current": current, "world_code": "unknown",
                   "version": str(params.get("generator")),
                   "run": f"world-level: {verdicts.name}（validate.py 在世界里回放业务层金标准，不是部署回放）",
                   "replayed_on": utc_date(verdicts), "d0": float(verdict["d0"]),
                   "d_end": float(curve[-1]) if curve else None, "steps": len((sample.get("oracle") or {}).get("steps") or []),
                   "seconds": None, "broke": [], "unmet": [], "model_requests": None},
    }


def attach_dedicated(specs, frozen):
    """专属集的行：世界层回放没过或不是这一版的不收；家族照 --frozen 放，新家族按同一条带种子的留出规则切
    （近似重复的单位并起来整个走）。返回 {子集: [记录]}、没收的编号与每个子集的候选条数。"""
    by_config, unverified, counts = collections.defaultdict(list), [], collections.Counter()
    for config, candidates, verdicts in dedicated_inputs(specs):
        verdict_of = {row["id"]: row for row in read_jsonl(verdicts)}
        for sample in read_jsonl(candidates):
            counts[sample["source"]["name"]] += 1
            record = dedicated_record(sample, verdict_of.get(sample["id"]) or {"d0": 0}, candidates, verdicts)
            if record["replay"]["verdict"] != "pass" or not record["replay"]["current"]:
                unverified.append(sample["id"])
                continue
            by_config[config].append(record)
    for config, rows in by_config.items():
        pairs = near_duplicates(rows)
        assign_with_frozen(rows, pairs, frozen)
        for key in ("family", "group"):
            spread = collections.defaultdict(set)
            for r in rows:
                spread[r[key]].add(r["split"])
            crossing = sorted(k for k, v in spread.items() if len(v) > 1)
            if crossing:
                raise SystemExit(f"{config}: {key} spans splits: {crossing[:5]}")
    if unverified:
        print(json.dumps({"dedicated_not_verified": len(unverified), "examples": unverified[:5]}, ensure_ascii=False))
    return by_config, unverified, counts


def dedicated_section(by_config):
    """卡的一节：每个专属子集按切片与语言的条数，以及它的行与领域子集的行有什么不同。"""
    if not by_config:
        return ""
    parts = ["\n## 专属集\n\n指代轴的工具各有自己的专属子集（覆盖规格 3a、3e），题由参数化的世界按代价参数造，域包经 OpenRouter "
             "合成。与领域子集的行相比：没有人工标注（`labels` 为空，`labels_status` 是 `not-applicable`）；需要程度 `need` "
             "由生成器按家族与 N 机械定；金标准是生成器给的 agent 层路径（`gold_status` 是 `generated`）；回放结论是世界层的"
             "（`replay.run` 以 `world-level` 开头：`validate.py` 在世界里把业务层金标准回放到 d = 0，不是部署回放）。"
             "一个域包是一个家族，整个落在同一个切片。\n"]
    for config, rows in sorted(by_config.items()):
        count = collections.Counter((r["split"], r["language"]) for r in rows)
        families = collections.Counter(r["split"] for r in {r["family"]: r for r in rows}.values())
        body = [[split] + [count.get((split, lang), 0) for lang in LANGUAGES] +
                [sum(count.get((split, lang), 0) for lang in LANGUAGES), families.get(split, 0)]
                for split in SPLITS if any(count.get((split, lang)) for lang in LANGUAGES)]
        parts.append(f"\n`{config}`：\n\n" + table(["切片"] + list(LANGUAGES) + ["条数", "家族"], body,
                                                    right=tuple(range(1, len(LANGUAGES) + 3))) + "\n")
    return "".join(parts)


# ---------- 写文件 ----------

FEATURES = """  features:
  - name: id
    dtype: string
  - name: family
    dtype: string
  - name: group
    dtype: string
  - name: language
    dtype: string
  - name: split
    dtype: string
  - name: difficulty
    dtype: string
  - name: difficulty_test_group
    dtype: string
  - name: structural_difficulty
    dtype: float64
  - name: user_category
    dtype: string
  - name: scenario_category
    struct:
    - name: domain
      dtype: string
    - name: subdomain
      dtype: string
  - name: world
    struct:
    - name: name
      dtype: string
    - name: params
      dtype: json
  - name: request
    dtype: json
  - name: user_scenario
    dtype: json
  - name: communicate
    dtype: json
  - name: oracle
    dtype: json
  - name: dag
    list:
    - name: id
      dtype: string
    - name: cost
      dtype: float64
  - name: variant
    dtype: json
  - name: runtime
    dtype: json
  - name: labels
    dtype: json
  - name: labels_status
    dtype: string
  - name: qa_labels
    dtype: json
  - name: need
    dtype: json
  - name: need_qa
    dtype: json
  - name: need_cells
    dtype: json
  - name: gold
    dtype: json
  - name: gold_status
    dtype: string
  - name: provenance
    struct:
    - name: origin
      dtype: string
    - name: source
      dtype: json
    - name: request_provenance
      dtype: string
    - name: construction
      dtype: json
    - name: built_by
      dtype: string
    - name: labeled_by
      dtype: string
    - name: labeler_model
      dtype: string
    - name: labeled_on
      dtype: string
    - name: selected_in
      dtype: string
    - name: selected_on
      dtype: string
    - name: need_labeled_by
      dtype: string
    - name: cells_labeled_by
      dtype: string
  - name: replay
    struct:
    - name: verdict
      dtype: string
    - name: current
      dtype: bool
    - name: world_code
      dtype: string
    - name: version
      dtype: string
    - name: run
      dtype: string
    - name: replayed_on
      dtype: string
    - name: d0
      dtype: float64
    - name: d_end
      dtype: float64
    - name: steps
      dtype: int64
    - name: seconds
      dtype: int64
    - name: broke
      list: string
    - name: unmet
      list: string
    - name: model_requests
      dtype: int64
"""


def gzip_bytes(text):
    buffer = io.BytesIO()
    with gzip.GzipFile(filename="", mode="wb", fileobj=buffer, mtime=0, compresslevel=9) as handle:
        handle.write(text.encode("utf-8"))
    return buffer.getvalue()


def write_data(out, configs):
    """configs: {子集: {切片: [记录]}}；只写有条目的切片（datasets 拒绝加载空切片）。返回清单。"""
    files = {}
    for config, splits in sorted(configs.items()):
        for split in SPLITS:
            rows = sorted(splits.get(split, []), key=lambda r: r["id"])
            if not rows:
                continue
            rel = f"{config}/{config}.{split}.jsonl.gz"
            data = gzip_bytes("".join(json.dumps(r, ensure_ascii=False) + "\n" for r in rows))
            (out / config).mkdir(parents=True, exist_ok=True)
            (out / rel).write_bytes(data)
            files[rel] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data), "lines": len(rows)}
    return files


def yaml_header(configs, files):
    lines = ["---", f"pretty_name: {TOPIC} 测评集", "language:"] + [f"- {lang}" for lang in LANGUAGES]
    lines += ["tags:", "- text", "- agent", "- tool-use", "configs:"]
    for config in sorted(configs):
        lines += [f"- config_name: {config}", "  data_files:"]
        for split in SPLITS:
            rel = f"{config}/{config}.{split}.jsonl.gz"
            if rel in files:
                lines += [f"  - split: {split}", "    path:", f"    - {rel}"]
    lines.append("dataset_info:")
    for config in sorted(configs):
        lines += [f"- config_name: {config}", FEATURES.rstrip("\n")]
    lines.append("---")
    return "\n".join(lines) + "\n"


# ---------- 新鲜集留哪两个世界 ----------

def removal_cost(records, world, removed):
    """把 world 连同已留下的 removed 一起拿掉，它所在领域丢什么。键越小代价越小。"""
    mine = [r for r in records if r["world"]["name"] == world]
    domain = mine[0]["scenario_category"]["domain"]
    rest = [r for r in records if r["scenario_category"]["domain"] == domain and r["world"]["name"] not in removed | {world}]
    langs = {r["language"] for r in rest}
    subs = {r["scenario_category"]["subdomain"] for r in rest}
    return {"world": world, "domain": domain, "rows": len(mine), "families": len({r["family"] for r in mine}),
            "loses_data": not rest, "loses_holdout": not any(r["provenance"]["origin"] == "constructed" for r in rest),
            "lost_languages": [l for l in LANGUAGES if l in {r["language"] for r in mine} and l not in langs],
            "lost_subdomains": sorted({r["scenario_category"]["subdomain"] for r in mine} - subs)}


def cost_key(c):
    return (c["loses_data"], c["loses_holdout"], len(c["lost_languages"]), len(c["lost_subdomains"]), c["rows"], c["world"])


def fresh_ranking(records, count):
    """逐轮挑代价最小的造出来的世界：先不让领域整个没数据，再不让领域没留出集，再少丢语言格、子领域，再少丢条数。"""
    constructed = sorted({r["world"]["name"] for r in records if r["provenance"]["origin"] == "constructed"})
    removed, rounds = set(), []
    for _ in range(count):
        costs = sorted((removal_cost(records, w, removed) for w in constructed if w not in removed), key=cost_key)
        rounds.append(costs)
        removed.add(costs[0]["world"])
    return rounds


# ---------- 统计与卡 ----------

def table(header, rows, right=()):
    align = ["---:" if i in right else "---" for i in range(len(header))]
    out = ["| " + " | ".join(header) + " |", "| " + " | ".join(align) + " |"]
    out += ["| " + " | ".join(str(c) for c in row) + " |" for row in rows]
    return "\n".join(out)


def coverage_section(rows):
    """覆盖表（覆盖规格第 8 节：覆盖表写进数据集卡）。格的定义只有一处，在 exam.py，这里照它数。
    第 8 节四条里只数得出第 1、4 条：消融与测验组轨迹要实跑，归 r02 的两次预试。"""
    spec = importlib.util.spec_from_file_location("otu_exam", HERE / "exam.py")
    exam = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(exam)
    have = {split: collections.Counter() for split in ("tuning", "holdout")}
    for r in rows:
        if r.get("split") in have:
            for c in exam.cells_of(r):
                have[r["split"]][c] += 1
    target = 12
    full = sum(1 for c in exam.REQUIRED_CELLS if have["tuning"][c] + have["holdout"][c] >= target)
    lines = ["\n## 覆盖表\n",
             f"按覆盖规格第 5 节的格数正样本（工具 × 决策点 × 处境），由 `need_cells` 与变体的旋钮现算；格的定义在课题的 "
             f"`bench/data/exam.py`。第 8 节要求每格先有 {target} 条起步：现在 {len(exam.REQUIRED_CELLS)} 格里 {full} 格够数。"
             "第 8 节另外三条里，「有负样本与对抗」照这张表下面的诱饵格看；「抽样消融证实」与「测验组轨迹里用到」要拿测验组实跑，"
             "归 r02 的两次预试，这张表不答。没够数的格为什么没补，覆盖规格 11a 逐条写了。\n",
             "| 工具 | 决策点 | 处境 | 调优 | 留出 | 合计 |", "| --- | --- | --- | ---: | ---: | ---: |"]
    for c in sorted(exam.REQUIRED_CELLS):
        t, h = have["tuning"][c], have["holdout"][c]
        mark = "" if t + h >= target else " ⚠"
        lines.append(f"| `{c[0]}` | `{c[1]}` | `{c[2]}` | {t} | {h} | {t + h}{mark} |")
    lines += ["", "诱饵（难负样本：读得到指向这个工具的话，其实用不着）：", "",
              "| 工具 | 调优 | 留出 |", "| --- | ---: | ---: |"]
    for tool in exam.LURE_TOOLS:
        c = (tool, "lure", "not_needed")
        lines.append(f"| `{tool}` | {have['tuning'][c]} | {have['holdout'][c]} |")
    return "\n".join(lines) + "\n"


def stats(records, withheld, dropped, merged):
    s = {}
    domains = sorted({r["scenario_category"]["domain"] for r in records} | {r["scenario_category"]["domain"] for r in withheld})
    s["domains"] = domains
    by = collections.Counter((r["scenario_category"]["domain"], r["split"]) for r in records)
    fam = collections.defaultdict(set)
    for r in records:
        fam[(r["scenario_category"]["domain"], r["split"])].add(r["family"])
    s["domain_split"] = [[d, DOMAIN_ZH[d], by[(d, "tuning")], len(fam[(d, "tuning")]), by[(d, "holdout")], len(fam[(d, "holdout")]),
                          sum(1 for w in withheld if w["scenario_category"]["domain"] == d)] for d in domains]
    s["totals"] = [len(records), len({r["family"] for r in records if r["split"] == "tuning"}),
                   sum(1 for r in records if r["split"] == "holdout"), len({r["family"] for r in records if r["split"] == "holdout"}),
                   len(withheld)]
    s["tuning_rows"] = sum(1 for r in records if r["split"] == "tuning")
    lang = collections.Counter((r["scenario_category"]["domain"], r["language"], r["split"]) for r in records)
    s["lang_rows"] = [[d] + [f"{lang[(d, l, 'tuning')]} / {lang[(d, l, 'holdout')]}" for l in LANGUAGES] for d in domains]
    lang_total = collections.Counter((r["language"], r["split"]) for r in records)
    s["lang_total"] = [[l, lang_total[(l, "tuning")], lang_total[(l, "holdout")]] for l in LANGUAGES]
    worlds = collections.defaultdict(lambda: {"tuning": set(), "holdout": set(), "rows": collections.Counter()})
    for r in records:
        w = worlds[(r["scenario_category"]["domain"], r["world"]["name"], r["provenance"]["origin"])]
        w[r["split"]].add(r["family"])
        w["rows"][r["split"]] += 1
    unit_of = {f: group[0] for group in merged for f in group}
    units = lambda fams: len({unit_of.get(f, f) for f in fams})
    s["worlds"] = []
    for (d, w, origin), v in sorted(worlds.items()):
        everything = v["tuning"] | v["holdout"]
        coarse = origin == "constructed" and units(everything) < FAMILY_FLOOR
        s["worlds"].append([d, w, "造" if origin == "constructed" else "搜集", len(everything), units(everything), len(v["tuning"]),
                            v["rows"]["tuning"], len(v["holdout"]), units(v["holdout"]), v["rows"]["holdout"], "是" if coarse else ""])
    held = collections.defaultdict(lambda: [0, set(), set(), set()])
    for r in withheld:
        h = held[(r["scenario_category"]["domain"], r["world"]["name"])]
        h[0] += 1
        h[1].add(r["family"])
        h[2].add(r["scenario_category"]["subdomain"])
        h[3].add(r["language"])
    s["withheld"] = [[d, w, h[0], len(h[1]), "、".join(sorted(h[2])), "、".join(l for l in LANGUAGES if l in h[3])]
                     for (d, w), h in sorted(held.items())]
    verdict = collections.Counter((r["scenario_category"]["domain"], r["replay"]["verdict"], r["replay"]["current"]) for r in records)
    s["replay"] = [[d, verdict[(d, "pass", True)], verdict[(d, "fail", True)], verdict[(d, "pass", False)] + verdict[(d, "fail", False)],
                    verdict[(d, "not-run", False)]] for d in domains]
    s["replay_total"] = [sum(row[i] for row in s["replay"]) for i in range(1, 5)]
    lab = collections.Counter((r["scenario_category"]["domain"], r["labels_status"]) for r in records)
    gold = collections.Counter((r["scenario_category"]["domain"], r["gold_status"]) for r in records)
    qa = collections.Counter(r["scenario_category"]["domain"] for r in records if r["qa_labels"])
    s["labels"] = [[d, lab[(d, "assembled")], lab[(d, "current")], lab[(d, "earlier-request-text")], lab[(d, "missing")], qa[d],
                    gold[(d, "assembled")], gold[(d, "replayed")], gold[(d, "not-replayed")], gold[(d, "missing")]] for d in domains]
    s["labels_total"] = [sum(row[i] for row in s["labels"]) for i in range(1, 10)]
    tools = collections.Counter()
    for r in records:
        for path in (r["gold"] or {}).get("paths", [])[:1]:
            for step in path["steps"]:
                tools[step["tool"]] += 1
    s["gold_tools"] = sorted(tools)
    fresh = collections.defaultdict(set)
    for r in withheld:
        for path in (r["gold"] or {}).get("paths", [])[:1]:
            fresh[r["world"]["name"]].update(step["tool"] for step in path["steps"])
    s["fresh_tools"] = [(w, sorted(fresh[w])) for w in sorted(fresh)]
    s["fresh_tools_elsewhere"] = all(t in tools for v in fresh.values() for t in v)
    s["dropped"] = dropped
    foreign = collections.Counter((r["provenance"]["origin"], r["provenance"]["source"]["name"]) for r in records if r["language"] != "en")
    s["foreign_constructed"] = sum(n for (o, _), n in foreign.items() if o == "constructed")
    s["foreign_collected"] = sorted((name, n) for (o, name), n in foreign.items() if o == "collected")
    s["english_only"] = [d for d in domains if {r["language"] for r in records if r["scenario_category"]["domain"] == d} == {"en"}]
    s["real_people"] = sum(1 for r in records + withheld if r["provenance"]["source"].get("real_people"))
    s["lost_subdomains"] = sorted({sub for r in withheld for sub in [r["scenario_category"]["subdomain"]]
                                   if not any(k["scenario_category"] == r["scenario_category"] for k in records)})
    s["no_holdout"] = [d for d in domains if not any(r["split"] == "holdout" and r["scenario_category"]["domain"] == d for r in records)]
    s["coarse"] = [row for row in s["worlds"] if row[-1]]
    return s


def sources_doc(records, withheld, inputs):
    rows_by = collections.defaultdict(collections.Counter)
    variants = collections.defaultdict(dict)
    origin = {}
    for r in records + withheld:
        src = r["provenance"]["source"]
        name = src["name"]
        rows_by[name][r["split"] or "withheld"] += 1
        origin[name] = r["provenance"]["origin"]
        key = (src.get("dataset"), src.get("version"), src.get("license"), src.get("terms"), src.get("real_people"))
        v = variants[name].setdefault(key, {"dataset": key[0], "version": key[1], "license": key[2], "terms": key[3],
                                            "real_people": bool(key[4]), "rows": 0})
        v["rows"] += 1
    sources = {}
    for name in sorted(variants):
        vs = sorted(variants[name].values(), key=lambda v: (str(v["dataset"]), str(v["version"])))
        sources[name] = {"origin": origin[name], "terms": sorted({v["terms"] for v in vs}),
                         "real_people": any(v["real_people"] for v in vs), "candidates": inputs["candidates"].get(name, 0),
                         "rows": dict(sorted(rows_by[name].items())), "variants": vs}
    unused = {name: n for name, n in sorted(inputs["candidates"].items()) if name not in sources}
    return {"generated_by": "bench/data/distill.py", "selection": SELECTION, "licence_classes": list(TERMS_ZH),
            "sources": sources, "candidate_sources_without_rows": unused}


def card(s, sources, merged, pairs, withheld_pairs, files, configs, rounds):
    src_rows = []
    for name, v in sources["sources"].items():
        versions = "；".join(f"{x['version']}" for x in v["variants"])
        datasets = "；".join(sorted({str(x["dataset"]) for x in v["variants"]}))
        src_rows.append([name, "造" if v["origin"] == "constructed" else "搜集", datasets, versions,
                         "、".join(TERMS_ZH.get(t, t) for t in v["terms"]), "是" if v["real_people"] else "否",
                         v["rows"].get("tuning", 0), v["rows"].get("holdout", 0), v["rows"].get("withheld", 0)])
    merged_text = "；".join(" + ".join(m) for m in merged) if merged else "没有"
    yes = lambda b: "是" if b else "否"
    fresh_rows_table = [[n + 1, f"`{c['world']}`", c["domain"], c["rows"], c["families"], yes(c["loses_data"]), yes(c["loses_holdout"]),
                         "、".join(c["lost_languages"]) or "没有", "、".join(c["lost_subdomains"]) or "没有"]
                        for n, costs in enumerate(rounds) for c in costs]
    fresh_tools = "；".join(f"`{w}` 用 {'、'.join(f'`{t}`' for t in tools) or '没有'}" for w, tools in s["fresh_tools"]) + \
        ("；这些工具在其余条目的金标准里都有" if s["fresh_tools_elsewhere"] else "；其中有的工具在其余条目的金标准里没有")
    fresh_rows = "、".join(f"`{w}`" for w in FRESH_WORLDS)
    coarse = "、".join(f"`{row[1]}`（{row[3]} 家并成 {row[4]} 个单位，留出集 {row[7]} 家、{row[8]} 个单位）" for row in s["coarse"]) or "没有"
    no_holdout = "、".join(DOMAIN_ZH[d] for d in s["no_holdout"]) or "没有"
    variants_line = ("有 `variants` 子集：变体与载体同一家族、同一切片。" if "variants" in configs
                     else "`variants` 子集现在没有条目，卡头不列它：`datasets` 不加载空的子集与切片。变体生成之后用 `--variants` 交给蒸馏脚本，它按载体的切片放。")
    rt = s["replay_total"]
    foreign_collected = "、".join(f"`{name}` 的 {n} 条" for name, n in s["foreign_collected"]) or "没有"
    english_only = "、".join(DOMAIN_ZH[d] for d in s["english_only"]) or "没有"
    unlabeled = "、".join(DOMAIN_ZH[row[0]] for row in s["labels"] if row[4] == sum(row[1:5])) or "没有"
    lt = s["labels_total"]
    return f"""
# {TOPIC}：数据说明书

本目录存 {TOPIC} 课题的测评集。课题的问题定义、评测脚本与台账在公开仓库 [omne-harness-lite](https://github.com/nemori-ai/omne-harness-lite) 的 `.meta_harness/optimization/{TOPIC}/`，它的 `data-pin.json` 钉住本仓库的哪个提交。

本页由课题的 `bench/data/distill.py` 生成，要改先改脚本再重跑，不手改。卡头的 `configs` 定每个子集读哪些文件、每个文件归哪个切片，是切片归属的唯一出处。每个文件的哈希、字节数与条数在 [manifest.json](manifest.json)；每个来源的版本、许可类别与条数在 [sources.json](sources.json)。

## 总览

一个领域一个子集，共 {len(s['domains'])} 个。一条是一个能在 harness 里跑的任务（问题定义 15.3）：交代、任务世界与初始参数、按状态判的必经点、oracle、金标准路径、标注与来历。它不是一段已经发生的轨迹。

这一版取自挑选结果 `{SELECTION}`。{len(s['dropped'])} 条在挑选之后被裁定去掉（见「怎么造的」），{s['totals'][4]} 条属于留给新鲜集的世界，都不在本目录。

按领域与切片（条数 / 家族数）：

{table(['领域', '中文', '调优集条数', '调优集家族', '留出集条数', '留出集家族', '留给新鲜集'], s['domain_split'] + [['合计', '', s['tuning_rows'], s['totals'][1], s['totals'][2], s['totals'][3], s['totals'][4]]], right=(2, 3, 4, 5, 6))}

诊断片与新鲜集现在都是空的，卡头不列。诊断片要人逐条读过才从调优集里挑；新鲜集在课题收口时造（见「切片」）。{variants_line}

按语言（调优集 / 留出集）：

{table(['领域'] + list(LANGUAGES), s['lang_rows'])}

{table(['语言', '调优集', '留出集'], s['lang_total'], right=(1, 2))}

开发重叠：这一版还没有被任何一轮看过。

## 为什么这样造

- 课题量的是**通用 agent 用官方工具**，12 个领域是测试的维度，不是定制的维度（问题定义 1.1、8.1）。所以每个领域都要有数据，且分布尽量均匀：每个领域先至多 100 条（问题定义 15.4 第 6 步）。
- 只测工具使用那一面，专业判断在任务里已经给定（问题定义 8.2）。领域业务系统挂成不常驻的 MCP，agent 要经 `Tools` 搜出来用（问题定义 15.3）。
- **以搜集为主，搜集不到的再造**（问题定义第 15 节）。公开资源在 12 个领域分布不均，造出来的世界补缺的领域与六种非英语语言。
- **按状态判分，不按调用对没对上判**（问题定义 15.3）。候选可以改工具的命令与形状，按调用判的数据换一个候选就作废。所以每条带按状态判的必经点（`dag`）与 oracle，金标准路径只用来算最短路径的下界。

## 怎么造的

1. **取候选。** 每个来源钉一个固定版本取任务，只做格式转换（`bench/data/collect.py`）。造出来的世界由本课题的生成器按种子与语言生成（`bench/worlds/<世界>/`）。每个来源的候选条数在 `sources.json` 的 `candidates`。
2. **机械门。** 初始状态下必经点全不成立；oracle 走到底必经点全成立且不破坏任何检查；工作目录的文档里没有官方工具的用法。过不了的不进挑选（问题定义 15.4 第 5 步）。
3. **挑选。** `bench/data/select.py` 按领域、子领域、来源分名额，每个同源组至多一条，每个模板家族至多领域上限的五分之一，次序由固定种子 `official-tools-use-select-2026-12-10` 定。挑选不跑模型。
4. **裁定。** 标注审查之后由主会话裁定去掉的样本记在课题的 `bench/data/adjudication.json`，每条写明依据。挑选之后才裁定去掉的，蒸馏时去掉：{'；'.join(f'`{i}`：{why}' for i, why in s['dropped']) or '没有'}。
5. **标注与金标准、回放。** 见下一节。
6. **蒸馏。** 本脚本把上面的产物合成一条条记录、分切片、写清单与本页。

## 标注从哪来

标注由 Claude Code 的 Opus 子代理照课题的 `bench/data/label-guide.md` 做（问题定义 11.2、15.5）：一条样本一个主标注者，随机两成由第二个标注者独立再标一遍（`qa_labels`）。工作数据没有记下子代理的型号版本，所以 `provenance.labeler_model` 为空。

金标准路径大多由机械得出：业务动作型来源从来源的解法逐步译成官方工具与经 `Tools` 调的业务工具（`by` 为 `mechanical-pruned`，已去掉明摆着多余的读），写文件型来源写成一次 `Files write`（`mechanical-files`）；少数由标注者写（`primary`、`labeler`）。金标准在真实部署里整条回放，不调模型（`replay.model_requests` 为 0）。

每条的标注、金标准与回放按下面的次序取：

| 字段 | 取法 |
| --- | --- |
| `labels`、`qa_labels` | 已组装的领域（`final/<领域>.jsonl`）取组装件，`labels_status` 为 `assembled`。其余取最新一份主标注与第二标注；标注里抄的交代与本条相同为 `current`，不同为 `earlier-request-text`（标的是交代改写之前的版本，同 `apply_labels.py` 的 `stale_request`）；没有为 `missing` |
| `gold` | 组装件 → 内容与本条相同的最新一次回放所用的路径（`replayed`）→ 内容相同的准备件里的机械路径（`not-replayed`）→ 标注者写的路径（`not-replayed`）→ 没有（`missing`） |
| `replay` | 内容与金标准都和本条相同的最新一次回放（`current` 为真）→ 组装件里的结论（组装只收回放通过的）→ 更早版本的最新一次回放（`current` 为假，`version` 写回放的是哪一版）→ `not-run`。通过指 `d_end` 为 0、没有破坏任何检查、运行有效 |

按领域的标注与金标准（条数）：

{table(['领域', '标注：已组装', '标注：current', '标注：earlier-request-text', '标注：missing', '第二标注', '金标准：assembled', '金标准：replayed', '金标准：not-replayed', '金标准：missing'], s['labels'] + [['合计'] + lt], right=tuple(range(1, 10)))}

按领域的回放结论（条数）：

{table(['领域', '本版通过', '本版没通过', '只回放过更早的版本', '没回放'], s['replay'] + [['合计'] + rt], right=(1, 2, 3, 4))}

**回放这道门在这一版还没走完。** 入库的门是「金标准回放到底必经点全成立」（问题定义 15.4 第 5 步）。这一版收了挑选出的全部条目，每条的 `replay` 写明结论。评测只取 `replay.verdict == "pass"` 且 `replay.current` 为真的条目，直到其余条目补回放。

## 难度

**还没测。** 难度由测验组按现行做法测出来，按做错的比例定级（方法论文 4.2）。测验组还没有跑，所以每条的 `difficulty` 与 `difficulty_test_group` 都为空。测过之后两者一起填，测验组的组成写进本页。

结构难度另记在 `structural_difficulty`：起点时剩余必经点的代价和 `d(s₀)`（问题定义 11.1）。它不是难度等级。

## 用户类别与场景类别

- `user_category` 记这条任务服务三类人里的哪一类：`human-user`（人类用户）、`outside-agent`（系统外部的 agent）、`omne-agent`（omne agent 自己）。规则：缺省为 `human-user`；来源或造法写明交代来自外部 agent 或 omne 的上级 agent 时，才记另两类。这一版没有这样的来源，全部为 `human-user`。
- `scenario_category` 记领域与子领域。领域按问题定义 8.1 的 12 个；子领域取自来源，跨领域的来源由标注定。

## 切片

切法照方法论文 4.4 与问题定义 8.6，随机种子是 `{SEED}`。

1. **按家族切。** 家族取样本的 `family`，没有时取同源组 `group`（同 `select.py`）。同一个原任务的前缀、语言版本与值守条件在同一个同源组里，同源组不跨家族。
2. **搜集来的整家进调优集。** 公开数据可能已在型号的训练数据里（问题定义 8.6），不进留出集。「造出来的」指交代由本课题的生成器写（`request.provenance` 为 `constructed`）；用来源模板、围着来源原题造的仍算搜集来的。
3. **留出集只从造出来的世界里取。** 每个造出来的世界内，切分单位按 `sha256("{SEED}|<单位>")` 排序，逐个判：加进留出集之后，留出集的总条数离这个世界条数的 {HOLDOUT_SHARE:.0%} 不更远，且每种语言的条数离该语言条数的 {HOLDOUT_SHARE:.0%} 合起来更近，就加；否则进调优集。每个世界至少留一个单位在调优集，这样留出集量的是「见过的世界、没见过的家族」。这个比例取得偏多，因为以后只能把留出降成调优，不能反过来。
4. **按语言 × 难度分层。** 难度还没测，现在只按语言分层。测过难度之后重新平衡时，只能把留出降成调优。
5. **近似重复。** 不同家族之间，交代（对话型来源取模拟用户的情景）的字符 5-gram Jaccard 不小于 {NEAR_DUP} 的算近似重复。近似重复的家族并成一个单位，整个进同一个切片。并起来的：{merged_text}。切完复查，跨切片的近似重复对为 0。这个检查对「Read PROMPT.md in your working directory and follow it.」这类只指向工作目录的交代看不出差别（closebench、ledger-harness），它们都在调优集。
6. **新鲜集留整个世界。** {fresh_rows} 两个造出来的世界整个不进任何切片，留给新鲜集：课题收口时用它们的生成器换新种子造，预先登记之后才看。理由见下表与下文。
7. **诊断片**要人逐条读过才从调优集里挑，这一版没有。
8. **重跑会按当时的数据重新切。** 第一次看留出集之前，要让本脚本沿用上一版的切片归属、只给新家族分切片；现在还没做。

按世界的家族与条数。切分单位是并过近似重复之后的家族：

{table(['领域', '世界', '来历', '家族', '切分单位', '调优集家族', '调优集条数', '留出集家族', '留出集单位', '留出集条数', f'单位少于 {FAMILY_FLOOR}'], s['worlds'], right=(3, 4, 5, 6, 7, 8, 9))}

留给新鲜集的世界：

{table(['领域', '世界', '条数', '家族', '子领域', '语言'], s['withheld'], right=(2, 3))}

为什么是这两个：留下一个世界，它所在的领域会丢东西。逐轮挑丢得最少的：先不让一个领域整个没有数据，再不让一个领域没有留出集（留出集只从造出来的世界里取），再少丢「领域 × 语言」格与子领域，最后少丢条数。下表是每一轮每个造出来的世界的代价（领域没数据 / 领域没留出集 / 丢的语言格 / 丢的子领域）；每轮第一行就是那一轮挑出的。

{table(['轮', '世界', '领域', '条数', '家族', '领域没数据', '领域没留出集', '丢的语言格', '丢的子领域'], fresh_rows_table, right=(3, 4))}

- 挑出的两个和 `FRESH_WORLDS` {'相同' if [r[0]['world'] for r in rounds] == list(FRESH_WORLDS) else '不同，以 `FRESH_WORLDS` 为准，见下'}。`FRESH_WORLDS` 一经用过就钉住，不随数据重算：已进过调优集的世界不能再当新鲜集。
- 两个世界的金标准用到的官方工具：{fresh_tools}。
- 跨这两个世界与其余条目的近似重复对：{withheld_pairs} 对。

这是蒸馏脚本作者的提议，留下哪两个由负责人定；改 `distill.py` 的 `FRESH_WORLDS` 重跑即可。被留下的条目还没进过任何一轮，把它们放回调优集或留出集不违反「只能从留出降成调优」。

## 已知的偏差

1. **非英语的条目没有母语者复核。** 非英语的条目里，{s['foreign_constructed']} 条来自造出来的世界，由 Opus 子代理照指南本地化、主会话抽查（问题定义 15.5），没有懂这种语言的人改写并核对（方法论文 4.3 的要求）；另有搜集来的 {foreign_collected}，是来源原文。
2. **金标准路径长度只是下界。** 造出来的世界里参考解知道隐藏的事实，来源的解法也会少掉日期查询这类步；写文件型来源的机械路径只有一次写，没有必要的读（问题定义 15.3）。「最短路径」的参照要取测验组成功运行里最短的那条。
3. **τ² 与 ECom-Bench 只在有人值守下跑。** 它们是和模拟用户的多轮对话，必经点要用户在对话里点头才挣得到（问题定义 8.4）。无人值守那一格由造出来的世界与别的来源撑。
4. **回放与标注没有走完。** 数见「标注从哪来」。还没有标注的领域：{unlabeled}；`earlier-request-text` 的标注是对交代改写之前的版本标的。
5. **{len(s['no_holdout'])} 个领域没有留出集**：{no_holdout}。它们只有搜集来的来源，或者唯一造出来的世界留给了新鲜集。
6. **切片太粗的世界**（造出来的、切分单位少于 {FAMILY_FLOOR}）：{coarse}。留出集只有 k 个切分单位时，量到的「没见过的家族」只是这 k 个模板，按单位聚类的区间只有 k − 1 个自由度。Student t 分布的 0.95 分位：k = 2 时是 6.314，k = 4 时是 2.353，正态是 1.645；即 90% 区间分别宽 284% 与 43%。所以提议每个出留出集的世界至少 {FAMILY_FLOOR} 个切分单位，在 {HOLDOUT_SHARE:.0%} 的比例下留出集约 4 个单位，比例的粒度也细到十分之一。不够的世界加生成器的模板，不加种子。这条下限是提议，由负责人定。
7. **公开来源可能被训练数据污染**（问题定义 8.6），所以只放在调优集；每轮要做的污染探测还没做。
8. **语言不均。** 搜集来的非英语条目只有 {foreign_collected}，其余搜集来的都是英语。只有英语的领域：{english_only}。

## 不覆盖什么

- **覆盖规格还没达标。** 这一版的金标准路径只用到 {len(s['gold_tools'])} 个官方工具（{'、'.join(f'`{t}`' for t in s['gold_tools'])}），覆盖规格要的「官方工具 × 决策点 × 处境」大多没有条目（覆盖规格第 5、8 节）。对照改造与变体（覆盖规格第 6、6a 节）还没进来。
- 难度等级、诊断片、新鲜集、污染探测。
- 语音与多模态。
- 真人对话：{'没有来源含真人对话（`real_people` 都为假）' if not s['real_people'] else f"{s['real_people']} 条来自含真人对话的来源，见 `sources.json`"}。
- 只在留给新鲜集的世界里有的子领域：{'、'.join(s['lost_subdomains']) or '没有'}。

## 一条长什么样

```json
{{"id": "", "family": "", "group": "", "language": "zh|en|fr|ru|ar|ja|ko", "split": "tuning|holdout",
 "difficulty": null, "difficulty_test_group": null, "structural_difficulty": 0.0,
 "user_category": "human-user", "scenario_category": {{"domain": "", "subdomain": ""}},
 "world": {{"name": "", "params": {{}}}}, "request": {{"text": "", "provenance": ""}}, "user_scenario": null, "communicate": null,
 "oracle": {{}}, "dag": [{{"id": "", "cost": 1.0}}], "variant": null,
 "labels": {{}}, "labels_status": "assembled|current|earlier-request-text|missing", "qa_labels": null,
 "gold": {{"paths": [{{"by": "", "steps": [{{"tool": "", "arguments": {{}}}}]}}]}}, "gold_status": "assembled|replayed|not-replayed|missing",
 "provenance": {{"origin": "constructed|collected", "source": {{"name": "", "dataset": "", "version": "", "license": "", "terms": "", "real_people": false, "row": ""}},
   "request_provenance": "", "construction": {{}}, "built_by": "", "labeled_by": "", "labeler_model": null, "labeled_on": "YYYY-MM-DD",
   "selected_in": "all-r13", "selected_on": "YYYY-MM-DD"}},
 "replay": {{"verdict": "pass|fail|not-run", "current": true, "world_code": "same|changed|unknown", "version": "", "run": "", "replayed_on": "YYYY-MM-DD",
   "d0": 0.0, "d_end": 0.0, "steps": 0, "seconds": 0, "broke": [], "unmet": [], "model_requests": 0}}}}
```

- `world.params`、`request`、`user_scenario`、`communicate`、`oracle`、`variant`、`labels`、`qa_labels`、`gold`、`provenance.source` 与 `provenance.construction` 的形状随世界而变。文件里它们是普通的 JSON 值；卡头的 `dataset_info` 把它们声明成 `json`，`datasets` 照样解成对象。
- 对话型来源（τ²、ECom-Bench）没有交代原文，`request` 为空，任务在 `user_scenario` 里。
- 日期是对应工作文件的修改日期（UTC）。

## 文件

```text
{TOPIC}/
├── README.md        本页
├── manifest.json    每个数据文件的 sha256、字节数与条数
├── sources.json     每个来源的版本、许可类别、含不含真人、候选与入选条数
└── <领域>/<领域>.<切片>.jsonl.gz
```

## 来源

许可类别照方法论文 4.6：开放许可、非商用、没有许可、仅限研究。造出来的世界用到的外部材料写在每条的 `provenance.construction`。

{table(['来源', '来历', '数据集', '固定版本', '许可类别', '真人', '调优集', '留出集', '留给新鲜集'], src_rows, right=(6, 7, 8))}

AppWorld 的许可附带条件：受保护的部分公开再分发时必须保持加密。本仓库私有，不公开分发；这份数据不得转到公开处。
"""


# ---------- 主流程 ----------

def prepare_out(out):
    if out.exists() and any(out.iterdir()):
        manifest = out / "manifest.json"
        generated = manifest.exists() and json.loads(manifest.read_text(encoding="utf-8")).get("generated_by") == "bench/data/distill.py"
        if not generated:
            raise SystemExit(f"{out} is not empty and was not written by distill.py; refusing to overwrite")
        shutil.rmtree(out)
    out.mkdir(parents=True, exist_ok=True)


def assign_with_frozen(kept, pairs, frozen):
    """单里有的家族照单放；新家族先跟近似重复的冻结行走，剩下的按 assign_splits 切。冻结行只会从留出降成调优，不反过来：单里的切片原样用。"""
    for r in kept:
        if r["family"] in frozen:
            r["split"] = frozen[r["family"]]
    follow = {}
    for a, b, fa, fb, _ in pairs:
        for new, old in ((fa, fb), (fb, fa)):
            if new not in frozen and old in frozen:
                follow.setdefault(new, frozen[old])
    for r in kept:
        if r["family"] not in frozen and r["family"] in follow:
            r["split"] = follow[r["family"]]
    rest = [r for r in kept if r["family"] not in frozen and r["family"] not in follow]
    ids = {r["id"] for r in rest}
    assign_splits(rest, [p for p in pairs if p[0] in ids and p[1] in ids])
    split_of = {r["id"]: r["split"] for r in kept}
    crossing = [p for p in pairs if split_of[p[0]] != split_of[p[1]]]
    if crossing:
        raise SystemExit(f"near-duplicates cross splits after the cut: {crossing[:5]}")
    families = [sorted({r["family"] for r in members}) for members in split_units(kept, pairs).values()]
    return [f for f in families if len(f) > 1]


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument("--work", required=True, type=pathlib.Path)
    ap.add_argument("--out", required=True, type=pathlib.Path)
    ap.add_argument("--variants", action="append", default=[], type=pathlib.Path)
    ap.add_argument("--frozen", type=pathlib.Path)
    ap.add_argument("--seen", type=pathlib.Path)
    ap.add_argument("--need", type=pathlib.Path, help="需要程度标注目录（labels/、cells/）")
    ap.add_argument("--dedicated", action="append", default=[],
                    help="专属集：[子集名=]<名>.candidates.jsonl，世界层回放结论在同目录的 <名>.validate.jsonl；子集名缺省 dedicated-code")
    args = ap.parse_args()
    work, out = args.work.resolve(), args.out.resolve()
    inputs = load_inputs(work)
    selected_on = utc_date(inputs["selection_path"])
    drops = inputs["adjudication"]["drop"]
    dropped = sorted((s["id"], drops[s["id"]]) for s in inputs["selection"] if s["id"] in drops)
    samples = [s for s in inputs["selection"] if s["id"] not in drops]
    records = [build_record(s, inputs, selected_on) for s in samples]
    worlds_origin = collections.defaultdict(set)
    for r in records:
        worlds_origin[r["world"]["name"]].add(r["provenance"]["origin"])
    mixed = {w: o for w, o in worlds_origin.items() if len(o) > 1}
    if mixed:
        raise SystemExit(f"worlds mix constructed and collected rows: {mixed}")
    for w in FRESH_WORLDS:
        if worlds_origin.get(w) != {"constructed"}:
            raise SystemExit(f"fresh world {w} is not a constructed world in the selection")
    withheld = [r for r in records if r["world"]["name"] in FRESH_WORLDS]
    kept = [r for r in records if r["world"]["name"] not in FRESH_WORLDS]
    for r in withheld:
        r["split"] = None
    all_pairs = near_duplicates(records)
    withheld_ids = {r["id"] for r in withheld}
    pairs = [p for p in all_pairs if p[0] not in withheld_ids and p[1] not in withheld_ids]
    withheld_pairs = sum(1 for p in all_pairs if (p[0] in withheld_ids) != (p[1] in withheld_ids))
    seen = sorted({l.strip() for l in args.seen.read_text().splitlines() if l.strip()}) if args.seen else []
    seen_fresh = sorted({f for f in seen if f.split("/")[0] in FRESH_WORLDS})
    if seen_fresh:
        raise SystemExit(f"fresh worlds were already seen: {seen_fresh}")
    frozen = json.loads(args.frozen.read_text())["families"] if args.frozen else {}
    frozen.update({f: "tuning" for f in seen})  # 看过的只能进调优集：冻结单里写着留出的，也降成调优
    merged = assign_with_frozen(kept, pairs, frozen)
    for key in ("family", "group"):
        spread = collections.defaultdict(set)
        for r in kept:
            spread[r[key]].add(r["split"])
        crossing = sorted(k for k, v in spread.items() if len(v) > 1)
        if crossing:
            raise SystemExit(f"{key} spans splits: {crossing[:5]}")
    configs = collections.defaultdict(lambda: collections.defaultdict(list))
    for r in kept:
        configs[r["scenario_category"]["domain"]][r["split"]].append(r)
    variants, variants_held = attach_variants(args.variants, kept, inputs, selected_on, withheld_ids)
    for r in variants:
        configs["variants"][r["split"]].append(r)
    need_missing = attach_need(kept + variants, args.need) if args.need else None
    dedicated, dedicated_unverified, dedicated_counts = attach_dedicated(args.dedicated, frozen)
    for config, rows in dedicated.items():
        if config in configs:
            raise SystemExit(f"--dedicated subset {config} collides with an existing subset")
        for r in rows:
            configs[config][r["split"]].append(r)
    inputs["candidates"].update(dedicated_counts)
    dedicated_rows = [r for rows in dedicated.values() for r in rows]
    silent = [r["id"] for r in records + variants + dedicated_rows if not (r["request"] or {}).get("text")]
    if silent:  # 起不来的行不进数据仓库：跑题脚本没有交代就不开跑
        raise SystemExit(f"rows without an opening request: {len(silent)}, e.g. {silent[:5]}")
    prepare_out(out)
    files = write_data(out, configs)
    manifest = {"generated_by": "bench/data/distill.py", "seed": SEED, "holdout_share": HOLDOUT_SHARE, "near_duplicate_jaccard": NEAR_DUP,
                "fresh_worlds": list(FRESH_WORLDS), "selection": SELECTION, "files": dict(sorted(files.items()))}
    (out / "manifest.json").write_text(json.dumps(manifest, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    sources = sources_doc(kept + dedicated_rows, withheld, inputs)
    (out / "sources.json").write_text(json.dumps(sources, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    frozen_out = {"seed": SEED, "fresh_worlds": list(FRESH_WORLDS), "seen_before_split": seen,
                  "families": dict(sorted({r["family"]: r["split"] for r in kept + dedicated_rows}.items()))}
    (out / "splits.json").write_text(json.dumps(frozen_out, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")
    s = stats(kept, withheld, dropped, merged)
    rounds = fresh_ranking(records, len(FRESH_WORLDS))
    card_text = card(s, sources, merged, pairs, withheld_pairs, files, configs, rounds)
    if seen:
        card_text += ("\n## 定切片之前已被看过的家族\n\n下面这些家族在切片定下之前已被找问题的运行跑过，一律进调优集，"
                      "不进留出集；它们所在的世界不当新鲜集。\n\n" + "\n".join(f"- `{f}`" for f in seen) + "\n")
    card_text += dedicated_section(dedicated)
    card_text += coverage_section(kept + variants + [r for rows in dedicated.values() for r in rows])
    (out / "README.md").write_text(yaml_header(configs, files) + card_text, encoding="utf-8")
    pin = {"repo": REPO, "path": TOPIC, "commit": "<数据仓库推送本目录之后的完整提交号>"}
    (out.parent / "data-pin.json").write_text(json.dumps(pin, ensure_ascii=False) + "\n", encoding="utf-8")
    print(json.dumps({"rows": len(kept), "withheld": len(withheld), "dropped": len(dropped), "variants": len(variants),
                      "variants_withheld": variants_held, "near_duplicate_pairs": len(pairs), "merged_units": merged,
                      "files": len(files), "need_missing": need_missing,
                      "dedicated": {c: dict(collections.Counter(r["split"] for r in rows)) for c, rows in dedicated.items()},
                      "dedicated_not_verified": len(dedicated_unverified)}, ensure_ascii=False))


if __name__ == "__main__":
    main()
