"""Collect the compaction test set from public sources, each pinned to a revision.

usage:
  uv run --no-project --with huggingface_hub==1.2.0 --with pyarrow==22.0.0 --with pyyaml==6.0.3 --with zstandard==0.25.0 \
    python -I bench/collect.py --cache <dir> --data <omne-harness-benchmarks checkout>/compaction [--only <source,...>] [--verify]

Every source is read at a fixed revision, converted to one of two shapes (a session with a long
prefix, or a task without one) and split by family into tuning and holdout. Every source goes to the
private data repository; each one carries its licence class (terms) and whether it holds real people's
conversations, so a reading can be reported per class. Nothing is generated: every item is a row of its source.
"""

from __future__ import annotations

import argparse
import functools
import ast
import gzip
import hashlib
import io
import json
import re
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import zipfile
from dataclasses import dataclass
from pathlib import Path
from typing import Callable, Iterable, Iterator

SEED = "compaction-2026-12-10"
HOLDOUT_SHARE = 0.4
MIN_PREFIX_TOKENS = 8000  # sessions shorter than this put no real pressure on compaction; owner, 2026-12-10
SCENARIOS = {
    "coding", "data-analysis", "product-ops", "legal", "finance", "office", "health",
    "daily-life", "design", "game-dev", "general-research", "academic-research", "unlabeled",
}
LANGS = {"Chinese": "zh", "English": "en", "French": "fr", "Russian": "ru", "Arabic": "ar", "Japanese": "ja", "Korean": "ko"}


# ---------------------------------------------------------------- fetching

class Fetch:
    def __init__(self, cache: Path):
        self.cache = cache
        self.files: dict[str, dict] = {}

    def _record(self, key: str, path: Path) -> Path:
        data = path.read_bytes()
        self.files[key] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
        return path

    def hf(self, repo: str, revision: str, filename: str) -> Path:
        from huggingface_hub import hf_hub_download
        from huggingface_hub.utils import close_session

        for attempt in range(4):
            try:
                path = Path(hf_hub_download(repo, filename, repo_type="dataset", revision=revision, cache_dir=str(self.cache / "hf")))
                break
            except Exception:  # a dropped connection closes the shared client; start a new one and try again
                if attempt == 3:
                    raise
                close_session()
                time.sleep(10 * (attempt + 1))
        return self._record(f"hf:{repo}@{revision}:{filename}", path)

    def url(self, url: str, name: str) -> Path:
        path = self.cache / "url" / hashlib.sha256(url.encode()).hexdigest()[:16] / name
        if not path.exists():
            path.parent.mkdir(parents=True, exist_ok=True)
            request = urllib.request.Request(url, headers={"User-Agent": "compaction-collect"})
            with urllib.request.urlopen(request, timeout=600) as response:
                path.write_bytes(response.read())
        return self._record(url, path)

    def gh(self, repo: str, commit: str, path: str) -> Path:
        got = self.url(f"https://raw.githubusercontent.com/{repo}/{commit}/{urllib.parse.quote(path)}", Path(path).name)
        if got.read_bytes()[:40].startswith(b"version https://git-lfs.github.com/spec/v1"):
            return self.url(f"https://media.githubusercontent.com/media/{repo}/{commit}/{urllib.parse.quote(path)}", Path(path).name)
        return got

    def gh_dir(self, repo: str, commit: str, path: str) -> list[tuple[str, str]]:
        """One directory level (name, type), for trees too large for one recursive listing."""
        cached = self.cache / "tree" / f"{repo.replace('/', '__')}@{commit}" / (path.replace("/", "__") or "_root")
        if not cached.exists():
            cached.parent.mkdir(parents=True, exist_ok=True)
            url = f"https://api.github.com/repos/{repo}/contents/{urllib.parse.quote(path)}?ref={commit}"
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "compaction-collect"}), timeout=120) as r:
                cached.write_bytes(r.read())
        return [(x["name"], x["type"]) for x in json.loads(cached.read_text())]

    def gh_tree(self, repo: str, commit: str) -> list[str]:
        cached = self.cache / "tree" / f"{repo.replace('/', '__')}@{commit}.json"
        if not cached.exists():
            cached.parent.mkdir(parents=True, exist_ok=True)
            url = f"https://api.github.com/repos/{repo}/git/trees/{commit}?recursive=1"
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "compaction-collect"}), timeout=120) as r:
                cached.write_bytes(r.read())
        tree = json.loads(cached.read_text())
        if tree.get("truncated"):
            raise SystemExit(f"tree of {repo}@{commit} is truncated")
        return [x["path"] for x in tree["tree"] if x["type"] == "blob"]

    def hf_filter(self, repo: str, where: str, length: int, offset: int = 0) -> list[dict]:
        query = urllib.parse.urlencode({"dataset": repo, "config": "default", "split": "train", "where": where, "length": length, "offset": offset})
        cached = self.cache / "filter" / (hashlib.sha256(query.encode()).hexdigest()[:20] + ".json")
        if not cached.exists():
            cached.parent.mkdir(parents=True, exist_ok=True)
            with urllib.request.urlopen("https://datasets-server.huggingface.co/filter?" + query, timeout=300) as r:
                cached.write_bytes(r.read())
        self._record(f"filter:{repo}:{where}:{offset}:{length}", cached)
        return [x["row"] for x in json.loads(cached.read_text())["rows"]]


def parquet_rows(path: Path, columns: list[str] | None = None) -> Iterator[dict]:
    import pyarrow.parquet as pq

    table = pq.read_table(path, columns=columns)
    for batch in table.to_batches(max_chunksize=256):
        yield from batch.to_pylist()


# ---------------------------------------------------------------- normalising

def text_of(content) -> str:
    if content is None:
        return ""
    if isinstance(content, str):
        return content
    if isinstance(content, list):
        return "\n".join(text_of(c) for c in content if text_of(c))
    if isinstance(content, dict):
        for key in ("text", "content", "thinking"):
            if key in content and isinstance(content[key], (str, list)):
                return text_of(content[key])
        return ""
    return str(content)


def blocks_to_messages(role: str, content) -> list[dict]:
    """Anthropic-style blocks: text, tool_use and tool_result become one message each in order."""
    if isinstance(content, str):
        literal = content.strip()
        if literal.startswith("[{") and ("'type'" in literal or '"type"' in literal):
            try:
                content = ast.literal_eval(literal)
            except (ValueError, SyntaxError):
                try:
                    content = json.loads(literal)
                except json.JSONDecodeError:
                    pass
    if isinstance(content, str):
        return [{"role": role, "content": content}]
    out: list[dict] = []
    current: dict | None = None
    for block in content or []:
        kind = block.get("type") if isinstance(block, dict) else None
        if kind == "tool_result":
            out.append({"role": "tool", "content": text_of(block.get("content")), "tool_call_id": block.get("tool_use_id")})
            current = None
        elif kind == "tool_use":
            if current is None:
                current = {"role": role, "content": ""}
                out.append(current)
            current.setdefault("tool_calls", []).append(
                {"id": block.get("id"), "name": block.get("name"), "arguments": json.dumps(block.get("input"), ensure_ascii=False)}
            )
        elif kind in ("thinking", "redacted_thinking"):
            continue  # private reasoning; the source keeps only its signature
        else:
            text = "[image]" if kind == "image" else text_of(block)
            if not text:
                continue
            if current is None or current.get("tool_calls"):
                current = {"role": role, "content": text}
                out.append(current)
            else:
                current["content"] += ("\n" if current["content"] else "") + text
    return out


def approx_tokens(messages: list[dict]) -> int:
    return len(json.dumps(messages, ensure_ascii=False).encode()) // 4


CJK = re.compile(r"[一-鿿]")


LATIN = re.compile(r"[A-Za-z]")


def guess_zh_en(texts: Iterable[str]) -> str:
    """zh when Han characters are at least a third of the letters; a fixed rule, not a classifier."""
    sample = "".join(t[:2000] for t in texts)[:40000]
    han, latin = len(CJK.findall(sample)), len(LATIN.findall(sample))
    return "zh" if han and han * 3 >= han + latin else "en"


def split_of(family: str) -> str:
    digest = hashlib.sha256(f"{SEED}:{family}".encode()).digest()
    return "holdout" if int.from_bytes(digest[:8], "big") / 2**64 < HOLDOUT_SHARE else "tuning"


# ---------------------------------------------------------------- sources

PINS = {
    "nebius/SWE-agent-trajectories": "68195a1450865274106246d0d0296a1d6807b88e",
    "OpenResearcher/OpenResearcher-Dataset": "1edca18c5d7c9c105762da4f3c5c2b83855b3c6e",
    "xiaowu0162/longmemeval-cleaned": "98d7416c24c778c2fee6e6f3006e7a073259d48f",
    "openai/healthbench": "40ee1968852fc57f625934251ac22be47077a8fb",
    "xlangai/spider2-lite": "ce2e836654acc548dad7d348b1ad0e5ad0564f9e",
    "birdsql/bird-interact-lite": "f7881a9c2b9630cc4fc13b0c39279740b0a2fd87",
    "luzimu/WebGen-Bench": "c061fe8326459846ac020ceb54d750c859cb059f",
    "callanwu/WebWalkerQA": "c7ab3329a2a4a35ca569fdca369b61a3d1787e5b",
    "ScaleAI/researchrubrics": "85de3115053d1453ed612caacf4a405edc1ad756",
    "realliyifei/ResearchQA": "bf8a4cfef073ecfc0275c57acf8ca960e4dc79d6",
    "deepscholar-bench/DeepScholarBench": "45ead8ce889214ff45ca8514b5ecca899fd99fc8",
    "adyen/DABstep": "17d13f041e703dd65b2ba40961facc120ea281bf",
    "open-thoughts/OpenThoughts-TB-dev": "0d54f719f34dca712c8d6ef0f51df4670a2a287a",
    "Roy-DOU/Webdev-Bench": "99366111bfbb6b2ea53c6013549869104eac62d8",
    "meituan-longcat/VitaBench-2.0": "a4553e13ec081be65cc37b48845da5819692d438",
    "ljang0/MyPCBench-tasks": "65f23c43ccfb4d3c60403c5088eee076d383f74b",
    "anonymousmypcbench/mypcbench-claude-opus-4-6-trajectories": "1dd39a967a222db4d5e30ababeba557e6841fbb9",
    "zzzhr97/Pi-Bench": "116ae739261d7e1ca048eb83bab4cf48db90f992",
    "lmarena-ai/arena-webdev-preferences": "f7f123807f6713ff86912758bff9cea597c0503e",
}


def hf_info(repo: str):
    from huggingface_hub import HfApi

    return HfApi().dataset_info(repo, revision=PINS[repo])


# Set by main() to <data>/labels and <data>/wildchat-ids.json: labels and the pinned WildChat selection are data,
# derived partly from real people's conversations, so they live in the private data repository, not here.
LABELS = Path("labels")
WILDCHAT_IDS = Path("wildchat-ids.json")


@functools.cache
def labels(job: str) -> dict[str, str]:
    """Labels from bench/label.py: the two labelers' agreed label, else the adjudicated one; adjudication also overrides
    an agreed label when the rule changed after labelling (labels/adjudicated.json says why)."""
    adjudicated = json.loads((LABELS / "adjudicated.json").read_text())["labels"]
    out = {}
    for line in filter(str.strip, (LABELS / f"{job}.jsonl").read_text().split("\n")):
        r = json.loads(line)
        out[r["id"]] = adjudicated.get(r["id"]) or r["label"]
    missing = [k for k, v in out.items() if v is None]
    if missing:
        raise SystemExit(f"{job}: {len(missing)} items have no agreed or adjudicated label: {missing[:3]}")
    return out


CODING_SUBS = {"ops", "database", "debug", "frontend", "distributed", "other-coding"}
# A row that cleaning later drops (an exact duplicate) was never labelled; it is marked here and checked after cleaning.
LABEL_MISSING = "label-missing"


def coding_direction(item_id: str, not_coding: tuple[str, str | None]) -> tuple[str, str | None]:
    label = labels("coding-direction").get(item_id)
    if label is None:
        return "coding", LABEL_MISSING
    if label in CODING_SUBS:
        return "coding", label
    if label == "game-dev":
        return "game-dev", None
    return not_coding


@dataclass
class Source:
    name: str
    subset: str  # sessions | tasks
    terms: str  # open | noncommercial | no-licence | research-only
    dataset: str
    revision: str
    license: str
    terms_note: str
    rows: Callable[[Fetch], Iterator[dict]]
    notes: str = ""
    real_people: bool = False


SOURCES: list[Source] = []


def source(**kwargs):
    def register(fn):
        SOURCES.append(Source(rows=fn, **kwargs))
        return fn

    return register


def item(src: str, rid: str, family: str, scenario: str, sub: str | None, lang: str, row: str, **rest) -> dict:
    assert scenario in SCENARIOS, scenario
    return {"id": f"{src}/{rid}", "family": f"{src}/{family}", "scenario": scenario, "subscenario": sub, "language": lang, "source_row": str(row), **rest}


# ---- sessions

CB = ("caijanfeng/compact-bench", "ff20521e6a2293ba74317efb076f0c338ca5fb6b")


@source(name="compact-bench-e1", subset="sessions", terms="open", dataset=CB[0], revision=CB[1], license="Apache-2.0",
        terms_note="Apache-2.0；冻结历史是 agent 在 SWE-bench 公开 issue 上的运行，不含真人对话",
        notes="仓库快照 e1/d3snap/*.tar.gz 135 MB 不复制，续作时按 grader.detail.snapshot 从来源取")
def compact_e1(f: Fetch):
    instances = {x["instance_id"]: x for x in json.loads(f.hf(*CB, "e1/instances.json").read_text())}
    for iid, inst in sorted(instances.items()):
        h = json.loads(f.hf(*CB, f"e1/H3/{iid}.H3.json").read_text())
        messages = [m for raw in h["H"] for m in blocks_to_messages(raw["role"], raw["content"])]
        yield item("compact-bench-e1", iid, iid, "coding", "debug", guess_zh_en(m["content"] for m in messages if m["role"] == "assistant"), iid,
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages),
                   continuation=None, probes=[],
                   grader={"kind": "tests", "detail": {"repo": inst["repo"], "base_commit": inst["base_commit"],
                           "FAIL_TO_PASS": json.loads(inst["FAIL_TO_PASS"]), "PASS_TO_PASS": json.loads(inst["PASS_TO_PASS"]),
                           "snapshot": f"hf:{CB[0]}@{CB[1]}:e1/d3snap/{iid}.tar.gz"}})


NEBIUS = ("nebius/SWE-agent-trajectories", "68195a14502b0d1ef93da0b4c3dfd56d2c3d9e3b")


@source(name="nebius-swe-agent", subset="sessions", terms="open", dataset=NEBIUS[0], revision=PINS[NEBIUS[0]], license="CC-BY-4.0",
        terms_note="CC-BY-4.0，可再分发，署名 Nebius；轨迹是 SWE-agent 在公开仓库上的运行",
        notes="只读第 0 个分片，取解决了的轨迹里最长的 40 条")
def nebius(f: Fetch):
    rows = [r for r in parquet_rows(f.hf(NEBIUS[0], PINS[NEBIUS[0]], "data/train-00000-of-00012.parquet")) if r["target"]]
    rows.sort(key=lambda r: -len(json.dumps(r["trajectory"])))
    for r in rows[:40]:
        messages = []
        for step in r["trajectory"]:
            role = {"ai": "assistant", "assistant": "assistant", "user": "user", "system": "system"}.get(step.get("role"), step.get("role"))
            content = step.get("text") or step.get("content") or step.get("system_prompt") or ""
            messages.append({"role": role, "content": text_of(content)})
        digest = hashlib.sha256(json.dumps(r["trajectory"], sort_keys=True).encode()).hexdigest()[:10]
        yield item("nebius-swe-agent", f"{r['instance_id']}/{r['model_name']}/{digest}", r["instance_id"], "coding", "debug", "en", r["instance_id"],
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                   grader={"kind": "tests", "detail": {"instance_id": r["instance_id"], "resolved_in_source": r["target"],
                           "patch": r["generated_patch"], "note": "按来源的 eval_logs 在该实例的环境里跑测试"}})


CCB = ("zai-org/CC-Bench-trajectories", "792c6d3221db4d9ed475702ed61a176dd8948152")
CCB_SCENARIO = {
    "frontend_development": ("coding", "frontend"), "application_development": ("coding", "app"),
    "ui_optimization": ("design", "ui"), "ui_ux_optimization": ("design", "ui"), "build_deployment": ("coding", "ops"),
    "data_analysis": ("data-analysis", None), "machine_learning": ("coding", "ml"),
}


@source(name="cc-bench", subset="sessions", terms="open", dataset=CCB[0], revision=CCB[1], license="MIT",
        terms_note="MIT；Claude Code 在评测任务上的运行，评测者为 Z.ai 内部人员",
        notes="没有自动评分器，来源只有人判的胜负；按字节取每类最长的轨迹")
def cc_bench(f: Fetch):
    rows = list(parquet_rows(f.hf(*CCB, "train.parquet")))
    by_cat: dict[str, list] = {}
    for r in rows:
        by_cat.setdefault(r["task_category"], []).append(r)
    for cat, group in sorted(by_cat.items()):
        base = CCB_SCENARIO.get(cat, ("coding", cat))
        group.sort(key=lambda r: -len(r["trajectory"]))
        for r in group[:15]:
            events = json.loads(r["trajectory"])
            messages = []
            for ev in events:
                msg = ev.get("message") if isinstance(ev, dict) else None
                if not isinstance(msg, dict) or ev.get("type") not in ("user", "assistant"):
                    continue
                messages.extend(blocks_to_messages(msg.get("role", ev["type"]), msg.get("content")))
            scenario, sub = coding_direction(f"cc-bench/{r['id']}", ("office", "not-coding")) if base[0] == "coding" else base
            yield item("cc-bench", r["id"], f"task-{r['task_id']}", scenario, sub, guess_zh_en(m["content"] for m in messages if m["role"] == "assistant"), r["id"],
                       shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                       grader={"kind": "none", "detail": {"model": r["model_name"], "task_category": cat, "note": "来源只有人判的胜负，没有自动评分器"}})


OR = ("OpenResearcher/OpenResearcher-Dataset", "1edca18c5d")


@source(name="openresearcher", subset="sessions", terms="open", dataset=OR[0], revision=PINS[OR[0]], license="MIT",
        terms_note="MIT；轨迹由开源模型在离线语料上生成，带标准答案",
        notes="只读 seed_42 的第 0 个分片，取成功的轨迹里最长的 40 条；搜索语料 OpenResearcher-Corpus 不复制")
def openresearcher(f: Fetch):
    sha = PINS[OR[0]]
    rows = [r for r in parquet_rows(f.hf(OR[0], sha, "seed_42/train-00000-of-00003.parquet")) if r.get("status") == "success"]
    rows.sort(key=lambda r: -len(json.dumps(r["messages"])))
    for r in rows[:40]:
        messages = []
        for m in (json.loads(r["messages"]) if isinstance(r["messages"], str) else r["messages"]):
            author = (m.get("author") or {}).get("role") or m.get("role")
            text = text_of(m.get("content"))
            recipient = m.get("recipient")
            if author == "assistant" and recipient and recipient not in ("all", None):
                messages.append({"role": "assistant", "content": "", "tool_calls": [{"id": None, "name": recipient, "arguments": text}]})
            else:
                messages.append({"role": {"developer": "system"}.get(author, author), "content": text})
        yield item("openresearcher", f"seed42/{r['qid']}", f"q{r['qid']}", "general-research", None, "en", str(r["qid"]),
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None,
                   probes=[{"question": r["question"], "answer": r["answer"], "kind": "other"}],
                   grader={"kind": "reference", "detail": {"answer": r["answer"], "corpus": "OpenResearcher/OpenResearcher-Corpus"}})


LME = ("xiaowu0162/longmemeval-cleaned", "98d7416c24")


@source(name="longmemeval-s", subset="sessions", terms="open", dataset=LME[0], revision=PINS[LME[0]], license="MIT",
        terms_note="MIT；对话由程序模拟，没有真人",
        notes="每种问题类型取前 10 条，共 60 条；会话之间的分界与日期放在 session_breaks，不往消息里插字")
def longmemeval(f: Fetch):
    sha = PINS[LME[0]]
    rows = json.loads(f.hf(LME[0], sha, "longmemeval_s_cleaned.json").read_text())
    taken: dict[str, int] = {}
    for r in rows:
        kind = r["question_type"]
        if taken.get(kind, 0) >= 10:
            continue
        taken[kind] = taken.get(kind, 0) + 1
        messages, breaks = [], []
        for date, session in zip(r["haystack_dates"], r["haystack_sessions"]):
            breaks.append({"at": len(messages), "date": date})
            messages.extend({"role": m["role"], "content": m["content"]} for m in session)
        yield item("longmemeval-s", r["question_id"], r["question_id"], "daily-life", "long-memory", "en", r["question_id"],
                   shape="conversation", messages=messages, approx_tokens=approx_tokens(messages), session_breaks=breaks,
                   continuation=None, probes=[{"question": r["question"], "answer": str(r["answer"]), "kind": kind, "asked_at": r["question_date"]}],
                   grader={"kind": "probe-answers", "detail": None})


# ---- sessions with real people's conversations

@source(name="compact-bench-e2", subset="sessions", terms="open", real_people=True, dataset=CB[0], revision=CB[1], license="Apache-2.0",
        terms_note="会话来自真实的 coding-agent 运行，来源说只做了凭据脱敏、不是彻底匿名，采集时有没有本人同意没核到",
        notes="146 个会话，带复现细节标注 atoms")
def compact_e2(f: Fetch):
    for line in filter(str.strip, f.hf(*CB, "e2/sessions.jsonl").read_text().split("\n")):
        r = json.loads(line)
        messages = [m for raw in r["H"] for m in blocks_to_messages(raw["role"], raw["content"])]
        # the history is a coding agent's whatever the last request was, so not-coding stays coding
        scenario, sub = coding_direction(f"compact-bench-e2/{r['sample_id']}", ("coding", "other-coding"))
        yield item("compact-bench-e2", r["sample_id"], r["sample_id"], scenario, sub, guess_zh_en(m["content"] for m in messages if m["role"] == "assistant"), r["sample_id"],
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None,
                   probes=[], grader={"kind": "probe-answers", "detail": {"atoms": r.get("atoms"), "client": r.get("client")}})


ARENA_GAME = ("lmarena-ai/arena-webdev-correctness", "434149b88f5f071d3a983d53c4cb0dac0c4b8b44")


@source(name="arena-webdev-correctness", subset="sessions", terms="open", real_people=True, dataset=ARENA_GAME[0], revision=ARENA_GAME[1], license="CC-BY-4.0（用户提示）",
        terms_note="用户提示是 CC-BY-4.0，模型输出受各模型提供方的条款约束；真人用户的会话只做了 PII 去标识",
        notes="一行是一个评测点：前缀截到这一轮用户开口之前，这一轮的抱怨作续作交代，需求清单与标签作评分；游戏类归 game-dev，其余归 design")
def arena_correctness(f: Fetch):
    points: dict[tuple, list] = {}
    for r in parquet_rows(f.hf(*ARENA_GAME, "data/correctness.parquet")):
        points.setdefault((r["session_id"], int(r["turn_index"])), []).append(r)
    for (session, turn), group in sorted(points.items()):
        r = group[0]
        whole = arena_messages(r["generation_trace"])
        # one evaluation point: the prefix stops before the user turn that carries the complaint;
        # the source splits one point into several rows, one per requirement set, merged here
        users = [i for i, m in enumerate(whole) if m["role"] == "user"]
        messages = whole[: users[turn]] if turn < len(users) else whole
        requirements = [q for g in group for q in json.loads(g["requirements"])]
        scenario = "game-dev" if r["category"] == "gaming" else "design"
        yield item("arena-webdev-correctness", f"{session}::{turn}", session, scenario, r["category"], r["language"] or "en", r["id"],
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=r["complaint"], probes=[],
                   grader={"kind": "rubric", "detail": {"requirements": requirements, "labels": sorted({g["label"] for g in group})}})


def arena_messages(trace) -> list[dict]:
    """LMArena agent traces: message nodes carry parts (text, tool-<name> with input and output); tool_result nodes carry results."""
    if isinstance(trace, str):
        trace = json.loads(trace)
    messages: list[dict] = []
    for ev in (trace or {}).get("events", []):
        data = ev.get("data") if "data" in ev else {"parts": ev.get("parts") or []}
        node = ev.get("node_type") or ("message" if "parts" in ev else None)
        if isinstance(data, str):
            try:
                data = json.loads(data)
            except json.JSONDecodeError:
                data = {"parts": [{"type": "text", "text": data}]}
        data = data or {}
        if node == "message":
            role = ev.get("role") or "assistant"
            current = {"role": role, "content": ""}
            pending_results = []
            for part in data.get("parts", []):
                kind = part.get("type", "")
                if kind in ("text", "reasoning") and text_of(part.get("text")):
                    current["content"] += ("\n" if current["content"] else "") + text_of(part.get("text"))
                elif kind == "tool-call":
                    current.setdefault("tool_calls", []).append(
                        {"id": part.get("toolCallId"), "name": part.get("toolName"), "arguments": text_of(part.get("args")) if isinstance(part.get("args"), str) else json.dumps(part.get("args"), ensure_ascii=False)})
                elif kind == "tool-result":
                    result = part.get("result", part.get("output"))
                    pending_results.append({"role": "tool", "content": result if isinstance(result, str) else json.dumps(result, ensure_ascii=False), "tool_call_id": part.get("toolCallId")})
                elif kind.startswith("tool-"):
                    call_id = part.get("toolCallId")
                    current.setdefault("tool_calls", []).append(
                        {"id": call_id, "name": kind[5:], "arguments": json.dumps(part.get("input"), ensure_ascii=False)})
                    if "output" in part:
                        pending_results.append({"role": "tool", "content": json.dumps(part.get("output"), ensure_ascii=False), "tool_call_id": call_id})
            if current["content"] or current.get("tool_calls"):
                messages.append(current)
            messages.extend(pending_results)
        elif node == "tool_result":
            messages.append({"role": "tool", "content": json.dumps(data.get("results"), ensure_ascii=False), "tool_call_id": None})
    return messages


WILDCHAT = "allenai/WildChat-1M"


@source(name="wildchat-long", subset="sessions", terms="open", real_people=True, dataset=WILDCHAT, revision="datasets-server 筛选，读于 2026-12-10", license="ODC-BY-1.0",
        terms_note="ODC-BY-1.0；真人对话：用户使用时同意收集，已做 PII 处理",
        notes="七种语言各取 20 轮以上的前 25 段，再按 8K 筛剩下钉在 wildchat-ids.json 的这些；场景由两家型号打标、分歧主会话裁定，判为不在范围的不收")
def wildchat(f: Fetch):
    """First selection: per language, the first 25 conversations with 20 turns or more. The chosen ids are then pinned in
    <data>/wildchat-ids.json, and every later run fetches exactly those conversations, so an upstream update cannot change the set."""
    if WILDCHAT_IDS.exists():
        rows = []
        for code, ids in json.loads(WILDCHAT_IDS.read_text()).items():
            for start in range(0, len(ids), 20):
                part = ids[start:start + 20]
                where = " OR ".join(f"\"conversation_hash\"='{h}'" for h in part)
                got = {r["conversation_hash"]: r for r in f.hf_filter(WILDCHAT, where, len(part))}
                missing = [h for h in part if h not in got]
                if missing:
                    raise SystemExit(f"wildchat: {len(missing)} pinned conversations are gone upstream: {missing[:3]}")
                rows.extend((code, got[h]) for h in part)
    else:
        rows = [(code, r) for name, code in LANGS.items() for r in f.hf_filter(WILDCHAT, f"\"turn\">=20 AND \"language\"='{name}'", 25)]
    scenario_of = labels("wildchat-scenario") if WILDCHAT_IDS.exists() else {}
    for code, r in rows:
            label = scenario_of.get(f"wildchat-long/{r['conversation_hash']}", f"unlabeled/{LABEL_MISSING}")
            if label == "out-of-scope":
                continue
            scenario, _, sub = label.partition("/")
            messages = [{"role": m["role"], "content": m["content"]} for m in r["conversation"]]
            yield item("wildchat-long", r["conversation_hash"], r["conversation_hash"], scenario, sub or None, code, r["conversation_hash"],
                       shape="conversation", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                       grader={"kind": "none", "detail": None})


# ---- tasks

BABEL = ("Qwen/BabelArena", "e8f095bcd3c1a0e01cfa7d7fad526bf448e09823")
TAU3_DOMAINS = {"airline": ("daily-life", "travel"), "retail": ("daily-life", "shopping"),
                "telecom": ("product-ops", "customer-support"), "banking_knowledge": ("finance", "banking-support")}


@source(name="babelarena-tau3", subset="tasks", terms="open", dataset=BABEL[0], revision=BABEL[1], license="Apache-2.0",
        terms_note="Apache-2.0；上游 τ² 是 MIT；用户由模型模拟，没有真人",
        notes="只取官方 standard 子集；七种语言平行，同一原任务的七种语言算一家")
def babel_tau3(f: Fetch):
    for domain, (scenario, sub) in TAU3_DOMAINS.items():
        ids = set(f.hf(*BABEL, f"tau3/task_subsets/standard/{domain}/base.txt").read_text().split())
        for name, code in LANGS.items():
            file = f"tau3/tau2/domains/{domain}/tasks.json" if code == "en" else f"tau3/tau2/domains/{domain}/tasks_{name}.json"
            try:
                tasks = json.loads(f.hf(*BABEL, file).read_text())
            except Exception as error:  # a language missing for a domain is reported, not hidden
                print(f"  skip {file}: {type(error).__name__}", file=sys.stderr)
                continue
            for t in tasks:
                if str(t["id"]) not in ids:
                    continue
                yield item("babelarena-tau3", f"{domain}/{t['id']}/{code}", f"{domain}/{t['id']}", scenario, sub, code, str(t["id"]),
                           task=json.dumps(t.get("user_scenario"), ensure_ascii=False), task_role="用户模拟器的交代",
                           environment=f"hf:{BABEL[0]}@{BABEL[1]}:tau3/tau2/domains/{domain}/",
                           grader={"kind": "reference", "detail": t.get("evaluation_criteria")})


VITA_DOMAINS = {"delivery": "delivery", "instore": "instore", "ota": "travel", "cross_domain": "cross-domain"}
VITA_CODES = {"zh": "", "en": "_en", "fr": "_fr", "ru": "_ru", "ar": "_ar", "ja": "_ja", "ko": "_ko"}


@source(name="babelarena-vitabench", subset="tasks", terms="open", dataset=BABEL[0], revision=BABEL[1], license="Apache-2.0",
        terms_note="Apache-2.0；上游 VitaBench 是 MIT；没有真人",
        notes="只取官方 standard 子集；每条去掉随任务带的环境数据库，评分时按 environment 回来源取")
def babel_vita(f: Fetch):
    subset_file = {"delivery": "delivery", "instore": "instore", "ota": "ota", "cross_domain": "cross"}
    for domain, sub in VITA_DOMAINS.items():
        ids = set(f.hf(*BABEL, f"vitabench/task_subsets/standard/{subset_file[domain]}.txt").read_text().split())
        for code, suffix in VITA_CODES.items():
            file = f"vitabench/vita/domains/{domain}/tasks{suffix}.json"
            try:
                tasks = json.loads(f.hf(*BABEL, file).read_text())
            except Exception as error:
                print(f"  skip {file}: {type(error).__name__}", file=sys.stderr)
                continue
            for t in tasks:
                tid = str(t.get("id"))
                if tid not in ids:
                    continue
                kept = {k: v for k, v in t.items() if k not in ("environment", "env", "database", "db")}
                yield item("babelarena-vitabench", f"{domain}/{tid}/{code}", f"{domain}/{tid}", "daily-life", sub, code, tid,
                           task=json.dumps(kept.get("user_scenario") or kept.get("instructions") or kept, ensure_ascii=False),
                           task_role="用户模拟器的交代", environment=f"hf:{BABEL[0]}@{BABEL[1]}:{file}",
                           grader={"kind": "rubric", "detail": kept.get("evaluation_criteria") or kept.get("evaluation")})


HARVEY = ("harveyai/harvey-labs", "e92ecd4f7ad9bca5af1dd3ee84880938e0184df9")


@source(name="harvey-lab", subset="tasks", terms="open", dataset="github:" + HARVEY[0], revision=HARVEY[1], license="MIT",
        terms_note="MIT；案卷是构造的场景",
        notes="交代与逐条评分细则来自 task.json；案卷文件不复制，按 environment 回来源取；subscenario 是职级（junior、mid、senior），由两家型号打标、分歧主会话裁定")
def harvey(f: Fetch):
    paths = [f"tasks/{area}/{task}/task.json"
             for area, kind in f.gh_dir(*HARVEY, "tasks") if kind == "dir"
             for task, kind2 in f.gh_dir(*HARVEY, f"tasks/{area}") if kind2 == "dir"]
    for path in sorted(paths):
        try:
            t = json.loads(f.gh(*HARVEY, path).read_text())
        except urllib.error.HTTPError as error:
            if error.code == 404:
                continue
            raise
        area, name = path.split("/")[1], path.split("/")[-2]
        seniority = labels("harvey-seniority").get(f"harvey-lab/{area}/{name}", LABEL_MISSING)
        yield item("harvey-lab", f"{area}/{name}", f"{area}/{name}", "legal", seniority, "en", path,
                   task=t["instructions"], environment=f"github:{HARVEY[0]}@{HARVEY[1]}:{path.rsplit('/', 1)[0]}/",
                   grader={"kind": "rubric", "detail": {"criteria": t.get("criteria"), "deliverables": t.get("deliverables"), "area": area,
                           "work_type": t.get("work_type")}})


TAC = ("TheAgentCompany/TheAgentCompany", "98b68ef82a47690c316f42fddb05baafaab56851")
TAC_PREFIX = {"finance": ("finance", None), "admin": ("office", "admin"), "hr": ("office", "hr"),
              "pm": ("product-ops", "project-management"), "ds": ("data-analysis", None),
              "sde": ("coding", "sde"), "research": ("academic-research", "reproduce")}


@source(name="theagentcompany", subset="tasks", terms="open", dataset="github:" + TAC[0], revision=TAC[1], license="MIT",
        terms_note="MIT；公司与人物是虚构的", notes="评分要起整套服务（OwnCloud、RocketChat、GitLab、Plane）")
def tac(f: Fetch):
    tree = f.gh_tree(*TAC)
    for path in sorted(p for p in tree if re.fullmatch(r"workspaces/tasks/[^/]+/task\.md", p)):
        name = path.split("/")[2]
        prefix = name.split("-")[0]
        if prefix not in TAC_PREFIX:
            continue
        scenario, sub = TAC_PREFIX[prefix]
        if prefix == "sde":
            scenario, sub = coding_direction(f"theagentcompany/{name}", ("office", "not-coding"))
        checkpoints = f"workspaces/tasks/{name}/checkpoints.md"
        rubric = f.gh(*TAC, checkpoints).read_text() if checkpoints in tree else None
        yield item("theagentcompany", name, name, scenario, sub, "en", path, task=f.gh(*TAC, path).read_text(),
                   environment=f"github:{TAC[0]}@{TAC[1]}:workspaces/tasks/{name}/",
                   grader={"kind": "rubric", "detail": {"checkpoints": rubric, "evaluator": f"workspaces/tasks/{name}/evaluator.py"}})


OFFICEBENCH = ("zlwang-cs/OfficeBench", "b978b808667c32b52ce19a67ce1def1de9ae02b7")


@source(name="officebench", subset="tasks", terms="open", dataset="github:" + OFFICEBENCH[0], revision=OFFICEBENCH[1], license="Apache-2.0",
        terms_note="Apache-2.0", notes="只取跨三个应用的任务（目录名 3-*）：只动一两个应用的子任务一两步就做完，长不出历史；一个子任务一条，同一个任务目录下的子任务算一家")
def officebench(f: Fetch):
    for path in sorted(p for p in f.gh_tree(*OFFICEBENCH) if re.fullmatch(r"tasks/3-[^/]+/subtasks/\d+\.json", p)):
        t = json.loads(f.gh(*OFFICEBENCH, path).read_text())
        task_dir = path.split("/")[1]
        yield item("officebench", f"{task_dir}/{Path(path).stem}", task_dir, "office", None, "en", path, task=t["task"],
                   environment=f"github:{OFFICEBENCH[0]}@{OFFICEBENCH[1]}:tasks/{task_dir}/testbed/",
                   grader={"kind": "tests", "detail": {"evaluation": t.get("evaluation"), "user": t.get("username"), "date": t.get("date")}})


GAMEDEV = ("waynchi/gamedevbench", "54589a477d6c1a15255707a861db6b01126797aa")


@source(name="gamedevbench", subset="tasks", terms="open", dataset="github:" + GAMEDEV[0], revision=GAMEDEV[1], license="Apache-2.0",
        terms_note="Apache-2.0", notes="Godot 工程不复制；交代取自任务包里的 task_config.json；存在 Git LFS 里的大任务包（带大资源）跳过，只读直接存在仓库里的")
def gamedev(f: Fetch):
    tree = set(f.gh_tree(*GAMEDEV))
    for path in sorted(p for p in tree if re.fullmatch(r"tasks/task_\d+\.zip", p)):
        name = Path(path).stem
        raw = f.url(f"https://raw.githubusercontent.com/{GAMEDEV[0]}/{GAMEDEV[1]}/{path}", Path(path).name)
        if not raw.read_bytes()[:2] == b"PK":
            continue  # archives stored in Git LFS carry large assets; only the small ones are read
        with zipfile.ZipFile(raw) as z:
            config = json.loads(z.read(f"tasks/{name}/task_config.json"))
        yield item("gamedevbench", name, name, "game-dev", "godot", "en", path,
                   task=config.get("instruction") or config.get("task") or json.dumps(config, ensure_ascii=False),
                   environment=f"github:{GAMEDEV[0]}@{GAMEDEV[1]}:{path}",
                   grader={"kind": "tests", "detail": {"validate": f"uv run gamedevbench validate {name}", "config": config}})


DRB = ("Ayanami0730/deep_research_bench", "f2735b5c3636759c22f9e936c0232de8bf545b67")


@source(name="deepresearch-bench", subset="tasks", terms="open", dataset="github:" + DRB[0], revision=DRB[1], license="Apache-2.0",
        terms_note="Apache-2.0", notes="评分 RACE（按条目的模型评审）与 FACT（引用核对），要联网")
def drb(f: Fetch):
    criteria = {}
    for line in filter(str.strip, f.gh(*DRB, "data/criteria_data/criteria.jsonl").read_text().split("\n")):
        c = json.loads(line)
        criteria[c.get("id")] = c
    for line in filter(str.strip, f.gh(*DRB, "data/prompt_data/query.jsonl").read_text().split("\n")):
        q = json.loads(line)
        yield item("deepresearch-bench", str(q["id"]), str(q["id"]), "general-research", q.get("topic"), q.get("language", "en"), str(q["id"]),
                   task=q["prompt"], environment=None, grader={"kind": "rubric", "detail": criteria.get(q["id"])})


AGENTCLINIC = ("SamuelSchmidgall/AgentClinic", "b6fbe22300e99a267a7ac94eaa465ab552eef741")


@source(name="agentclinic-medqa", subset="tasks", terms="open", dataset="github:" + AGENTCLINIC[0], revision=AGENTCLINIC[1], license="MIT",
        terms_note="MIT；病例由 MedQA 题目改写成的虚构病人，没有真人", notes="NEJM 的两份因病例原文版权没核，不取")
def agentclinic(f: Fetch):
    for file in ("agentclinic_medqa.jsonl", "agentclinic_medqa_extended.jsonl"):
        for i, line in enumerate(filter(str.strip, f.gh(*AGENTCLINIC, file).read_text().split("\n"))):
            case = json.loads(line)
            exam = case.get("OSCE_Examination", case)
            yield item("agentclinic-medqa", f"{Path(file).stem}/{i}", f"{Path(file).stem}/{i}", "health", "diagnosis", "en", f"{file}:{i}",
                       task=exam.get("Objective_for_Doctor", ""), task_role="医生 agent 的目标；病人与检查由模型扮演",
                       environment=json.dumps({k: v for k, v in exam.items() if k != "Correct_Diagnosis"}, ensure_ascii=False),
                       grader={"kind": "reference", "detail": exam.get("Correct_Diagnosis")})


@source(name="spider2-lite", subset="tasks", terms="open", dataset="xlangai/spider2-lite", revision=PINS["xlangai/spider2-lite"], license="MIT",
        terms_note="MIT", notes="数据库与金标答案在 Spider2 仓库，评分时回来源取")
def spider2(f: Fetch):
    info = hf_info("xlangai/spider2-lite")
    name = next(s.rfilename for s in info.siblings if s.rfilename.endswith(".jsonl"))
    for line in filter(str.strip, f.hf("xlangai/spider2-lite", info.sha, name).read_text().split("\n")):
        r = json.loads(line)
        yield item("spider2-lite", r["instance_id"], r["instance_id"], "coding", "database", "en", r["instance_id"],
                   task=r["question"], environment=json.dumps({"db": r.get("db"), "external_knowledge": r.get("external_knowledge")}, ensure_ascii=False),
                   grader={"kind": "reference", "detail": "github:xlang-ai/Spider2 的 spider2-lite 金标结果"})


def hf_parquet_split(f: Fetch, repo: str, wanted: Callable[[str], bool]) -> Iterator[tuple[str, dict]]:
    info = hf_info(repo)
    for s in sorted(info.siblings, key=lambda s: s.rfilename):
        if s.rfilename.endswith((".parquet", ".jsonl", ".json")) and wanted(s.rfilename):
            path = f.hf(repo, info.sha, s.rfilename)
            if s.rfilename.endswith(".parquet"):
                for r in parquet_rows(path):
                    yield s.rfilename, r
            elif s.rfilename.endswith(".jsonl"):
                for line in path.read_text().split("\n"):
                    if line.strip():
                        yield s.rfilename, json.loads(line)
            else:
                data = json.loads(path.read_text())
                for r in data if isinstance(data, list) else [data]:
                    yield s.rfilename, r


@source(name="bird-interact-lite", subset="tasks", terms="open", dataset="birdsql/bird-interact-lite", revision=PINS["birdsql/bird-interact-lite"], license="CC-BY-SA-4.0",
        terms_note="CC-BY-SA-4.0：可再分发，这一份文件随之按同样的许可", notes="用户模拟器与数据库在 BIRD-Interact 仓库")
def bird(f: Fetch):
    for _, r in hf_parquet_split(f, "birdsql/bird-interact-lite", lambda n: n == "bird_interact_data.jsonl"):
        yield item("bird-interact-lite", r["instance_id"], r["selected_database"], "coding", "database", "en", r["instance_id"],
                   task=r["amb_user_query"], task_role="用户最初的、带歧义的提问；澄清由用户模拟器答",
                   environment=json.dumps({"database": r["selected_database"]}),
                   grader={"kind": "tests", "detail": {"category": r.get("category"), "conditions": r.get("conditions"), "note": "测试用例在 BIRD-Interact 仓库"}})


@source(name="webgen-bench", subset="tasks", terms="open", dataset="luzimu/WebGen-Bench", revision=PINS["luzimu/WebGen-Bench"], license="MIT",
        terms_note="MIT", notes="只取 test 101 条")
def webgen(f: Fetch):
    for name, r in hf_parquet_split(f, "luzimu/WebGen-Bench", lambda n: "test" in n):
        yield item("webgen-bench", r["id"], r["id"], "design", "website", "en", r["id"], task=r["instruction"], environment=None,
                   grader={"kind": "tests", "detail": {"ui_instruct": r.get("ui_instruct"), "application_type": r.get("application_type")}})


@source(name="webwalkerqa", subset="tasks", terms="open", dataset="callanwu/WebWalkerQA", revision=PINS["callanwu/WebWalkerQA"], license="Apache-2.0",
        terms_note="Apache-2.0", notes="只取 main 680 条；要访问真实网站")
def webwalker(f: Fetch):
    for name, r in hf_parquet_split(f, "callanwu/WebWalkerQA", lambda n: "silver" not in n):
        lang = (r.get("info") or {}).get("lang") or guess_zh_en([r["question"]])
        rid = hashlib.sha256(r["question"].encode()).hexdigest()[:12]
        yield item("webwalkerqa", rid, r["root_url"], "general-research", (r.get("info") or {}).get("domain"), lang, rid,
                   task=r["question"], environment=json.dumps({"root_url": r["root_url"]}), grader={"kind": "reference", "detail": r["answer"]})


@source(name="researchrubrics", subset="tasks", terms="open", dataset="ScaleAI/researchrubrics", revision=PINS["ScaleAI/researchrubrics"], license="MIT",
        terms_note="MIT", notes="")
def researchrubrics(f: Fetch):
    for _, r in hf_parquet_split(f, "ScaleAI/researchrubrics", lambda n: True):
        yield item("researchrubrics", r["sample_id"], r["sample_id"], "general-research", r.get("domain"), "en", r["sample_id"],
                   task=r["prompt"], environment=None, grader={"kind": "rubric", "detail": r["rubrics"]})


@source(name="researchqa", subset="tasks", terms="open", dataset="realliyifei/ResearchQA", revision=PINS["realliyifei/ResearchQA"], license="MIT",
        terms_note="MIT（另一份 khoj-ai/ResearchQA 是 NC，不用）", notes="只取 test_mini 776 条")
def researchqa(f: Fetch):
    for _, r in hf_parquet_split(f, "realliyifei/ResearchQA", lambda n: "test_mini" in n):
        yield item("researchqa", r["id"], r["id"].split("-")[0], "academic-research", r.get("field"), "en", r["id"],
                   task=r["query"], environment=None, grader={"kind": "rubric", "detail": r["rubric"]})


@source(name="deepscholar-bench", subset="tasks", terms="open", dataset="deepscholar-bench/DeepScholarBench", revision=PINS["deepscholar-bench/DeepScholarBench"], license="MIT",
        terms_note="MIT", notes="交代是为一篇近期 arXiv 论文写相关工作一节；评分对照它的真引用")
def deepscholar(f: Fetch):
    import csv

    repo = "deepscholar-bench/DeepScholarBench"
    csv.field_size_limit(1 << 30)
    papers = list(csv.DictReader(f.hf(repo, PINS[repo], "papers_with_related_works.csv").open(encoding="utf-8", newline="")))
    cites: dict[str, list] = {}
    for r in csv.DictReader(f.hf(repo, PINS[repo], "important_citations.csv").open(encoding="utf-8", newline="")):
        cites.setdefault(r.get("parent_paper_arxiv_id"), []).append({k: r.get(k) for k in ("cited_paper_title", "bib_paper_authors", "bib_paper_year", "cited_paper_arxiv_link")})
    for p in papers:
        aid = p.get("arxiv_id") or p.get("parent_paper_arxiv_id") or p.get("id")
        task = {k: p.get(k) for k in ("title", "abstract", "parent_paper_title", "parent_paper_abstract") if p.get(k)}
        yield item("deepscholar-bench", str(aid), str(aid), "academic-research", "related-work", "en", str(aid),
                   task=json.dumps(task, ensure_ascii=False), task_role="为这篇论文写相关工作一节", environment=None,
                   grader={"kind": "reference", "detail": {"important_citations": cites.get(aid, []), "human_related_work": p.get("clean_latex_related_works")}})


@source(name="dabstep", subset="tasks", terms="open", dataset="adyen/DABstep", revision=PINS["adyen/DABstep"], license="CC-BY-4.0",
        terms_note="CC-BY-4.0，署名 Adyen 与 Hugging Face", notes="答案只在 dev 10 条里公开，其余在榜单那边")
def dabstep(f: Fetch):
    repo = "adyen/DABstep"
    answers = {r["task_id"]: r["answer"] for r in map(json.loads, filter(str.strip, f.hf(repo, PINS[repo], "data/tasks/dev.jsonl").read_text().split("\n"))) if r.get("answer")}
    for r in map(json.loads, filter(str.strip, f.hf(repo, PINS[repo], "data/tasks/all.jsonl").read_text().split("\n"))):
        r["answer"] = r.get("answer") or answers.get(r["task_id"], "")
        yield item("dabstep", r["task_id"], r["task_id"], "data-analysis", r.get("level"), "en", r["task_id"],
                   task=r["question"] + ("\n\n" + r["guidelines"] if r.get("guidelines") else ""),
                   environment="hf:adyen/DABstep:data/context/",
                   grader={"kind": "reference" if r.get("answer") else "hidden", "detail": r.get("answer") or "答案在 DABstep 榜单"})


@source(name="openthoughts-tb-dev", subset="tasks", terms="open", dataset="open-thoughts/OpenThoughts-TB-dev", revision=PINS["open-thoughts/OpenThoughts-TB-dev"], license="Apache-2.0",
        terms_note="Apache-2.0", notes="终端任务；环境与测试在任务目录里，评分时回来源取")
def tbdev(f: Fetch):
    info = hf_info("open-thoughts/OpenThoughts-TB-dev")
    for s in sorted(info.siblings, key=lambda s: s.rfilename):
        if s.rfilename.count("/") == 1 and s.rfilename.endswith("/instruction.md"):
            task_dir = s.rfilename.split("/")[0]
            yield item("openthoughts-tb-dev", task_dir, task_dir, "coding", "ops", "en", task_dir,
                       task=f.hf("open-thoughts/OpenThoughts-TB-dev", info.sha, s.rfilename).read_text(),
                       environment=f"hf:open-thoughts/OpenThoughts-TB-dev@{info.sha}:{task_dir}/",
                       grader={"kind": "tests", "detail": f"{task_dir}/tests/test.sh"})


@source(name="webdev-bench", subset="tasks", terms="open", dataset="Roy-DOU/Webdev-Bench", revision=PINS["Roy-DOU/Webdev-Bench"], license="MIT",
        terms_note="MIT", notes="同一个工程逐轮加需求；交代取任务目录里的说明文件")
def webdev(f: Fetch):
    info = hf_info("Roy-DOU/Webdev-Bench")
    names = [s.rfilename for s in info.siblings]
    for task_dir in sorted({n.split("/")[1] for n in names if n.startswith("tasks/")}):
        docs = [n for n in names if n.startswith(f"tasks/{task_dir}/") and n.count("/") == 2 and n.endswith((".md", ".json", ".txt"))]
        if not docs:
            continue
        texts = {Path(d).name: f.hf("Roy-DOU/Webdev-Bench", info.sha, d).read_text() for d in docs}
        yield item("webdev-bench", task_dir, task_dir, "coding", "frontend", "en", task_dir, task=json.dumps(texts, ensure_ascii=False),
                   environment=f"hf:Roy-DOU/Webdev-Bench@{info.sha}:tasks/{task_dir}/repo/",
                   grader={"kind": "rubric", "detail": "隐藏检查表在来源的任务目录里"})


MYPC_OPUS = ("anonymousmypcbench/mypcbench-claude-opus-4-6-trajectories", "1dd39a967a222db4d5e30ababeba557e6841fbb9")


@source(name="mypcbench-opus", subset="sessions", terms="open", dataset=MYPC_OPUS[0], revision=MYPC_OPUS[1], license="MIT",
        terms_note="MIT；Claude Opus 4.6 在虚构人物的桌面上做 MyPCBench 的 184 个任务",
        notes="截图换成 [image] 占位，思考块不收；评分细则来自 MyPCBench 任务，来源的分数写在 grader.detail.source_score")
def mypc_opus(f: Fetch):
    tasks_repo = "ljang0/MyPCBench-tasks"
    rubric = {r["id"]: r for r in map(json.loads, filter(str.strip, f.hf(tasks_repo, PINS[tasks_repo], "data/tasks.jsonl").read_text().split("\n")))}
    with zipfile.ZipFile(f.hf(*MYPC_OPUS, "mypcbench_claude-opus-4-6_184task.zip")) as z:
        scores = {t["task_id"]: {"weighted_score": t.get("weighted_score"), "perfect": t.get("perfect")}
                  for t in json.loads(z.read("claude-opus-4-6/scores.json"))["tasks"]}
        for name in sorted(n for n in z.namelist() if n.endswith("/messages.json")):
            tid = name.split("/")[-2]
            raw = json.loads(z.read(name))
            messages = [m for x in raw for m in blocks_to_messages(x["role"], x["content"])]
            task = rubric.get(tid, {})
            yield item("mypcbench-opus", tid, tid, "daily-life", task.get("behavioral_type"), "en", tid,
                       shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                       grader={"kind": "rubric", "detail": {"grading": task.get("grading"), "source_score": scores.get(tid)}})


PI_ROLE = {"Financier": ("finance", "financier"), "law_trainee": ("legal", "junior"), "marketer": ("product-ops", "marketing"),
           "pharmacist": ("health", "pharmacist"), "researcher": ("academic-research", "researcher")}


@source(name="pi-bench", subset="tasks", terms="open", dataset="zzzhr97/Pi-Bench", revision=PINS["zzzhr97/Pi-Bench"], license="Apache-2.0",
        terms_note="Apache-2.0；用户人设是构造的", notes="人设对到场景：金融从业者→财务，法律实习生→法律（初级），市场营销→产品运营，药剂师→医疗，研究员→学术深度调研；同一人设的任务算一家")
def pibench(f: Fetch):
    repo = "zzzhr97/Pi-Bench"
    for r in map(json.loads, filter(str.strip, f.hf(repo, PINS[repo], "data/tasks.jsonl").read_text().split("\n"))):
        scenario, sub = PI_ROLE[r["role"]]
        yield item("pi-bench", r["task_id"], r["user_id"], scenario, sub, "en", r["task_id"],
                   task=r["initial_input"], task_role=f"{r['task_type']}；用户的隐含意图只给评分方看",
                   environment=f"hf:{repo}@{PINS[repo]}:{r['yaml_path']}",
                   grader={"kind": "rubric", "detail": {"hidden_intents": r["hidden_intents"], "objectives": r.get("objectives_json") or None,
                           "difficulty": r.get("difficulty"), "task_type": r["task_type"]}})


@source(name="mypcbench", subset="tasks", terms="open", dataset="ljang0/MyPCBench-tasks", revision=PINS["ljang0/MyPCBench-tasks"], license="MIT",
        terms_note="MIT；桌面里的人物与数据是虚构的", notes="个人电脑上的助理任务，改编自 OpenClaw 社区的真实请求；环境在 mypcbench.com 的发行包里")
def mypcbench(f: Fetch):
    repo = "ljang0/MyPCBench-tasks"
    for r in map(json.loads, filter(str.strip, f.hf(repo, PINS[repo], "data/tasks.jsonl").read_text().split("\n"))):
        yield item("mypcbench", r["id"], r["id"], "daily-life", r.get("behavioral_type"), "en", r["id"], task=r["instruction"],
                   environment=json.dumps({"apps": r.get("apps_involved"), "release": "github:ljang0/MyPCBench"}, ensure_ascii=False),
                   grader={"kind": "rubric", "detail": r["grading"]})


@source(name="vitabench2", subset="tasks", terms="open", dataset="meituan-longcat/VitaBench-2.0", revision=PINS["meituan-longcat/VitaBench-2.0"], license="MIT",
        terms_note="MIT（GitHub 仓库）；用户是人工整理的虚构用户", notes="一个子任务一条，同一用户的子任务算一家；每个用户 10 到 20 个按时间排的子任务，偏好要从历史里推、会漂移；子任务自带的环境与几年的行为记录不复制，评分时按 environment 回来源取")
def vitabench2(f: Fetch):
    repo = "meituan-longcat/VitaBench-2.0"
    for user in json.loads(f.hf(repo, PINS[repo], "tasks.json").read_text()):
        for t in user["subtasks"]:
            yield item("vitabench2", t["subtask_id"], user["user_id"], "daily-life", t.get("domain"), "zh", t["subtask_id"],
                       task=t["instruction"], task_role=f"用户在 {t.get('current_time')} 的交代；这是该用户第 {t['task_turn_num']} 个子任务",
                       environment=f"hf:{repo}@{PINS[repo]}:tasks.json#{user['user_id']}/{t['subtask_id']}",
                       grader={"kind": "rubric", "detail": {"rubric": t.get("rubric"), "skill_tested": t.get("skill_tested"),
                               "expected_states": (t.get("evaluation_criteria") or {}).get("expected_states")}})


ARENA_PREF = ("lmarena-ai/arena-webdev-preferences", "f7f123807f6713ff86912758bff9cea597c0503e")


@source(name="arena-webdev-preferences", subset="sessions", terms="open", real_people=True, dataset=ARENA_PREF[0], revision=ARENA_PREF[1], license="CC-BY-4.0（用户提示）",
        terms_note="真人用户的对战，只做了 PII 去标识；模型输出受各模型提供方的条款约束",
        notes="每场对战两条轨迹各算一条，同一场对战算一家；每个类别取最长的 10 场；游戏类归 game-dev，其余归 design")
def arena_preferences(f: Fetch):
    by_cat: dict[str, list] = {}
    for r in parquet_rows(f.hf(*ARENA_PREF, "data/preference.parquet")):
        by_cat.setdefault(r["category"], []).append(r)
    for cat, group in sorted(by_cat.items()):
        group.sort(key=lambda r: -(len(r["generation_trace_a"] or "") + len(r["generation_trace_b"] or "")))
        for r in group[:10]:
            for side in ("a", "b"):
                messages = arena_messages(r[f"generation_trace_{side}"] or {"events": []})
                yield item("arena-webdev-preferences", f"{r['id']}/{side}", r["id"], "game-dev" if "gam" in cat else "design", cat,
                           r.get("language") or "en", r["id"], shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages),
                           continuation=None, probes=[], grader={"kind": "preference", "detail": {"model": r[f"model_{side}"], "winner": r["winner"], "side": side}})


# ---- sources whose licence is not open (non-commercial, no licence, research only); used and reported per class

ROLES = {"system", "user", "assistant", "tool"}


def openai_messages(raw: list[dict]) -> list[dict]:
    """OpenAI chat format: content may be null, tool_calls carry function name and arguments; reasoning is not kept.
    Roles outside the four (mini-swe-agent ends with an "exit" record of its submission) are not part of the conversation."""
    messages = []
    for m in raw:
        if m["role"] not in ROLES:
            continue
        out = {"role": m["role"], "content": text_of(m.get("content"))}
        calls = []
        for c in m.get("tool_calls") or []:
            args = (c.get("function") or {}).get("arguments") or ""
            calls.append({"id": c.get("id"), "name": (c.get("function") or {}).get("name"),
                          "arguments": args if isinstance(args, str) else json.dumps(args, ensure_ascii=False)})
        if calls:
            out["tool_calls"] = calls
        if m["role"] == "tool":
            out["tool_call_id"] = m.get("tool_call_id")
        messages.append(out)
    return messages


ABLATION = ("open-athena/swebench-context-compaction-ablation-2026-10-22", "21991381dc1910473789b63b8bbde1353c0491d0")
ABLATION_MODELS = ("qwen36", "gemma4", "nemotron-lightning", "snowball-v0.1")
ABLATION_ARMS = ("65k-16k-no-summary", "131k-16k-no-summary", "32k-8k-summary", "65k-16k-summary")


def zst_jsonl(path: Path) -> Iterator[dict]:
    """Stream one row at a time: a decompressed arm is about a gigabyte."""
    import zstandard

    with open(path, "rb") as fh:
        for line in io.TextIOWrapper(zstandard.ZstdDecompressor().stream_reader(fh), encoding="utf-8"):
            if line.strip():
                yield json.loads(line)


@source(name="swebench-compaction-ablation", subset="sessions", terms="no-licence", dataset=ABLATION[0], revision=ABLATION[1], license="没有许可",
        terms_note="数据卡没有许可；轨迹是四个开源型号在 SWE-bench Verified 上的 mini-swe-agent 运行，导出时扫过凭据",
        notes="前缀取 131k 不压缩那一臂里解决了的轨迹，每个型号最长的 15 条；同一型号同一题在四臂（两种窗口不压缩、两种窗口滚动摘要）的得分写在 grader.detail.arms，是现成的压缩对照")
def swebench_ablation(f: Fetch):
    for model in ABLATION_MODELS:
        # keep only the rewards of every arm, and the converted trajectories of the solved runs in the longest arm
        rewards = {arm: {r["task_name"]: r.get("reward") for r in zst_jsonl(f.hf(*ABLATION, f"traces/{model}/{arm}.jsonl.zst"))}
                   for arm in ABLATION_ARMS if arm != "131k-16k-no-summary"}
        solved, longest = [], {}
        for r in zst_jsonl(f.hf(*ABLATION, f"traces/{model}/131k-16k-no-summary.jsonl.zst")):
            longest[r["task_name"]] = r.get("reward")
            trajectory = (r["attempts"][-1] if r.get("attempts") else {}).get("trajectory") or {}
            if r.get("reward") == 1.0 and trajectory.get("messages"):
                messages = openai_messages(trajectory["messages"])
                solved.append((approx_tokens(messages), r["task_name"], r["trial_name"], messages))
                solved = sorted(solved, key=lambda x: -x[0])[:15]
        rewards["131k-16k-no-summary"] = longest
        for tokens, task, trial, messages in solved:
            yield item("swebench-compaction-ablation", f"{model}/{task}", task, "coding", "debug", "en", trial,
                       shape="agent-trajectory", messages=messages, approx_tokens=tokens, continuation=None, probes=[],
                       grader={"kind": "tests", "detail": {"instance_id": task, "benchmark": "SWE-bench Verified", "model": model,
                               "arms": {arm: rewards[arm].get(task) for arm in ABLATION_ARMS}}})


OR_EVAL = ("OpenResearcher/OpenResearcher-Eval-Logs", "700ffe24a797bbf2371c1701ad6bd1e20bfe3771")
OR_EVAL_RUNS = {"browsecomp_plus": ("browsecomp_plus/OpenResearcher_30B_A3B", "en"), "gaia": ("gaia/OpenResearcher_30B_A3B_serper", "en"),
                "xbench": ("xbench/OpenResearcher_30B_A3B_serper", "zh")}


@source(name="openresearcher-eval-logs", subset="sessions", terms="no-licence", dataset=OR_EVAL[0], revision=OR_EVAL[1], license="没有许可",
        terms_note="数据卡没有许可；OpenResearcher-30B-A3B 在 BrowseComp-Plus、GAIA、xbench 上的评测轨迹",
        notes="每个评测只读第 0 个分片，取判对的轨迹里最长的 20 条；对错取自同目录的 evaluated.jsonl")
def openresearcher_eval(f: Fetch):
    for bench, (folder, lang) in OR_EVAL_RUNS.items():
        correct = {str(r["qid"]) for r in map(json.loads, filter(str.strip, f.hf(*OR_EVAL, f"{folder}/evaluated.jsonl").read_text().split("\n"))) if r.get("correct")}
        rows = [r for r in map(json.loads, filter(str.strip, f.hf(*OR_EVAL, f"{folder}/node_0_shard_0.jsonl").read_text().split("\n")))
                if r.get("status") == "success" and str(r["qid"]) in correct]
        converted = sorted(((r, openai_messages(r["messages"])) for r in rows), key=lambda x: -approx_tokens(x[1]))
        for r, messages in converted[:20]:
            yield item("openresearcher-eval-logs", f"{bench}/{r['qid']}", f"{bench}/{r['qid']}", "general-research", bench, lang, str(r["qid"]),
                       shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None,
                       probes=[{"question": r["question"], "answer": str(r["answer"]), "kind": "other"}],
                       grader={"kind": "reference", "detail": {"answer": str(r["answer"]), "benchmark": bench}})


TAU2_TRAJ = ("AgentSuite/tau2-bench-trajectories", "07264f1d253a618fc20966670eddc44246212916")
TAU2_MODELS = ("claude-4.5-sonnet-thinking-off", "gpt-5", "DeepSeek-V3.2-Exp-thinking-off", "Kimi-K2-Instruct-0905")
TAU2_SCENARIO = {"airline": ("daily-life", "travel"), "retail": ("daily-life", "shopping"), "telecom": ("product-ops", "customer-support")}


@source(name="tau2-trajectories", subset="sessions", terms="no-licence", dataset=TAU2_TRAJ[0], revision=TAU2_TRAJ[1], license="没有许可",
        terms_note="数据卡没有许可；τ²-bench 上各型号的完整对话，用户由 GPT-4o 模拟",
        notes="取四个型号，每个领域做对了的轨迹里最长的 6 条；同一道题算一家")
def tau2_trajectories(f: Fetch):
    for model in TAU2_MODELS:
        rows = [r for r in map(json.loads, filter(str.strip, f.hf(*TAU2_TRAJ, f"{model}.jsonl").read_text().split("\n")))
                if (r.get("eval_result") or {}).get("score") == 1.0]
        for domain, (scenario, sub) in TAU2_SCENARIO.items():
            group = sorted((r for r in rows if r["task_name"] == domain), key=lambda r: -len(json.dumps(r["messages"])))
            for r in group[:6]:
                messages = openai_messages(r["messages"])
                task_id = r["meta"]["id"]
                yield item("tau2-trajectories", f"{model}/{task_id}", task_id, scenario, sub, "en", task_id,
                           shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                           grader={"kind": "tests", "detail": {"benchmark": "tau2-bench", "domain": domain, "model": model,
                                   "reward": r["eval_result"], "task_instructions": r["meta"].get("task_instructions")}})


SWEGYM = ("SWE-Gym/OpenHands-Sampled-Trajectories", "baf3a4e4bff514d48ddc08a93a2ade5c126212c7")


@source(name="swe-gym-openhands", subset="sessions", terms="no-licence", dataset=SWEGYM[0], revision=SWEGYM[1], license="没有许可",
        terms_note="数据卡没有许可；OpenHands 在 SWE-Gym 公开仓库任务上的运行",
        notes="只读第 0 个分片，取解决了的轨迹里最长的 30 条；工具声明在 grader.detail.tools")
def swe_gym(f: Fetch):
    rows = [r for r in parquet_rows(f.hf(*SWEGYM, "data/train.raw-00000-of-00003.parquet")) if r["resolved"]]
    converted = sorted(((r, openai_messages(r["messages"])) for r in rows), key=lambda x: -approx_tokens(x[1]))
    for r, messages in converted[:30]:
        digest = hashlib.sha256(json.dumps(r["messages"], sort_keys=True, default=str).encode()).hexdigest()[:10]
        yield item("swe-gym-openhands", f"{r['instance_id']}/{digest}", r["instance_id"], "coding", "debug", "en", r["run_id"],
                   shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                   grader={"kind": "tests", "detail": {"instance_id": r["instance_id"], "run_id": r["run_id"],
                           "tools": [(t.get("function") or {}).get("name") for t in (r.get("tools") or [])]}})


TULU = ("rl-research/dr-tulu-sft-data", "5480d9fa638ffffe05e2c38560b278ebfc6367e0")
TULU_ACADEMIC = ("sqa", "openscholar", "scholar", "astabench", "paper")
THINK = re.compile(r"<think>.*?</think>", re.S)
TULU_CALL = re.compile(r'<call_tool name="([^"]*)">(.*?)</call_tool>\s*(?:<tool_output>(.*?)</tool_output>)?', re.S)


def tulu_messages(role: str, text: str, item_id: str) -> list[dict]:
    """DR Tulu writes a whole trajectory into one assistant message: <call_tool name=..>args</call_tool><tool_output>..</tool_output>.
    Split it into assistant tool calls and tool results, like the other sources; thinking is not kept."""
    if role != "assistant":
        return [{"role": role, "content": text}]
    text = THINK.sub("", text)
    messages, at = [], 0
    for n, m in enumerate(TULU_CALL.finditer(text)):
        call_id = f"{item_id}-{n}"
        messages.append({"role": "assistant", "content": text[at:m.start()].strip(), "tool_calls": [{"id": call_id, "name": m.group(1), "arguments": m.group(2).strip()}]})
        messages.append({"role": "tool", "content": (m.group(3) or "").strip(), "tool_call_id": call_id})
        at = m.end()
    messages.append({"role": "assistant", "content": text[at:].strip()})
    return messages


@source(name="dr-tulu-sft", subset="sessions", terms="research-only", dataset=TULU[0], revision=TULU[1], license="ODC-BY-1.0（声明仅限研究与教育）",
        terms_note="ODC-BY，但数据卡声明仅限研究与教育用途；轨迹由教师模型生成，原文把工具调用写在正文的标签里，这里拆成调用与结果",
        notes="每个来源类取最长的 10 条；来源名带学术检索字样的归学术深度调研，其余归通用深度调研")
def dr_tulu(f: Fetch):
    by_source: dict[str, list] = {}  # the ten longest rows of each source class, read one line at a time (the file is 530 MB)
    with open(f.hf(*TULU, "train.jsonl"), encoding="utf-8") as fh:
        for line in fh:
            if not line.strip():
                continue
            r = json.loads(line)
            group = by_source.setdefault(r["source"], [])
            group.append((len(json.dumps(r["conversations"])), r))
            if len(group) > 10:
                group.sort(key=lambda x: -x[0])
                group.pop()
    for src_name, sized in sorted(by_source.items()):
        group = [r for _, r in sorted(sized, key=lambda x: -x[0])]
        scenario = "academic-research" if any(k in src_name.lower() for k in TULU_ACADEMIC) else "general-research"
        for r in group[:10]:
            messages = [x for m in r["conversations"] for x in tulu_messages(m["role"], text_of(m["content"]), r["id"][:16])]
            yield item("dr-tulu-sft", r["id"][:16], r["id"][:16], scenario, src_name, guess_zh_en(m["content"] for m in messages), r["id"],
                       shape="agent-trajectory", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                       grader={"kind": "none", "detail": {"question": r.get("question"), "type": r.get("type"), "source": src_name}})


LOCOMO = ("snap-research/locomo", "3eb6f2c585f5e1699204e3c3bdf7adc5c28cb376")
LOCOMO_KIND = {1: "multi-hop", 2: "temporal", 3: "open-domain", 4: "single-hop", 5: "adversarial"}


@source(name="locomo", subset="sessions", terms="noncommercial", dataset="github:" + LOCOMO[0], revision=LOCOMO[1], license="CC-BY-NC-4.0",
        terms_note="CC-BY-NC-4.0：非商用；两个虚构人物跨几个月的多次会话，由模型生成、人工校过",
        notes="10 段对话全收；speaker_a 记为 user、speaker_b 记为 assistant，名字放 name；图片换成 [image: 说明]；会话分界与日期放 session_breaks；问答全部作探针")
def locomo(f: Fetch):
    for conv in json.loads(f.gh(*LOCOMO, "data/locomo10.json").read_text()):
        c = conv["conversation"]
        roles = {c["speaker_a"]: "user", c["speaker_b"]: "assistant"}
        keys = sorted((k for k in c if re.fullmatch(r"session_\d+", k)), key=lambda k: int(k.split("_")[1]))
        messages, breaks = [], []
        for k in keys:
            breaks.append({"at": len(messages), "date": c.get(f"{k}_date_time")})
            for turn in c[k]:
                text = turn["text"] + (f"\n[image: {turn['blip_caption']}]" if turn.get("blip_caption") else "")
                messages.append({"role": roles[turn["speaker"]], "name": turn["speaker"], "content": text})
        probes = [{"question": q["question"], "answer": str(q.get("answer", q.get("adversarial_answer", ""))), "kind": LOCOMO_KIND.get(q.get("category"), "other"),
                   "evidence": q.get("evidence")} for q in conv["qa"]]
        yield item("locomo", conv["sample_id"], conv["sample_id"], "health", "companionship", "en", conv["sample_id"],
                   shape="conversation", messages=messages, approx_tokens=approx_tokens(messages), session_breaks=breaks,
                   continuation=None, probes=probes, grader={"kind": "probe-answers", "detail": None})


CRM = ("Salesforce/CRMArenaPro", "8c055f5b45f15f7d996ee99277c4d0ea5049c6a8")


@source(name="crmarena-pro", subset="tasks", terms="noncommercial", dataset=CRM[0], revision=CRM[1], license="CC-BY-NC-4.0",
        terms_note="CC-BY-NC-4.0：非商用；Salesforce 沙盒里的虚构企业数据",
        notes="取多轮交互版（带用户人设）；B2B、B2C 各自每种任务取前 10 条；同一组织同一种任务算一家；环境是 Salesforce 组织，评分时按来源搭")
def crmarena(f: Fetch):
    for org in ("b2b", "b2c"):
        taken: dict[str, int] = {}
        for r in json.loads(f.hf(*CRM, f"tasks_{org}_interactive.json").read_text()):
            if taken.get(r["task"], 0) >= 10:
                continue
            taken[r["task"]] = taken.get(r["task"], 0) + 1
            yield item("crmarena-pro", f"{org}/{r['idx']}", f"{org}/{r['task']}", "product-ops", r["task"], "en", f"{org}:{r['idx']}",
                       task=r["query"], task_role=r.get("persona"), environment=json.dumps({"org": org, "metadata": r.get("metadata")}, ensure_ascii=False),
                       grader={"kind": "reference", "detail": {"answer": r["answer"], "metric": r.get("reward_metric")}})


FINBENCH = ("PatronusAI/financebench", "e04404e3a97f69f79c14d42f24981a1c9c3bcd18")


@source(name="financebench", subset="tasks", terms="noncommercial", dataset=FINBENCH[0], revision=FINBENCH[1], license="CC-BY-NC-4.0",
        terms_note="CC-BY-NC-4.0：非商用；上市公司公开财报上的问答", notes="150 条全收；同一份财报算一家；财报原文按 doc_link 取，证据页写在 grader")
def financebench(f: Fetch):
    for r in map(json.loads, filter(str.strip, f.hf(*FINBENCH, "financebench_merged.jsonl").read_text().split("\n"))):
        yield item("financebench", r["financebench_id"], r["doc_name"], "finance", r.get("question_type"), "en", r["financebench_id"],
                   task=r["question"], environment=json.dumps({"doc_name": r["doc_name"], "doc_link": r.get("doc_link")}, ensure_ascii=False),
                   grader={"kind": "reference", "detail": {"answer": r["answer"], "justification": r.get("justification"),
                           "evidence_pages": [e.get("evidence_page_num") for e in r.get("evidence") or []]}})


ARTIFACTS = ("tencent/ArtifactsBenchmark", "40e5597429a127963ebd03130851e898fb8ba982")
ARTIFACTS_SCENARIO = {"Game Development": "game-dev", "Data Science": "data-analysis", "Simulation & Modeling": "coding"}


@source(name="artifactsbench", subset="tasks", terms="noncommercial", dataset=ARTIFACTS[0], revision=ARTIFACTS[1], license="CC-BY-NC-4.0",
        terms_note="CC-BY-NC-4.0：非商用", notes="每个大类取前 20 条；游戏归游戏设计与开发，数据科学归大数据分析，模拟归编程，其余归设计与审美；评分是逐条打分的检查表")
def artifactsbench(f: Fetch):
    taken: dict[str, int] = {}
    for r in map(json.loads, filter(str.strip, f.hf(*ARTIFACTS, "artifacts_bench.json").read_text().split("\n"))):
        major = r["class"].split("-")[0]
        if taken.get(major, 0) >= 20:
            continue
        taken[major] = taken.get(major, 0) + 1
        yield item("artifactsbench", str(r["index"]), str(r["index"]), ARTIFACTS_SCENARIO.get(major, "design"), r["class"], guess_zh_en([r["question"]]), str(r["index"]),
                   task=r["question"], environment=None, grader={"kind": "rubric", "detail": {"checklist": r["checklist"], "difficulty": r.get("difficulty")}})


GDPVAL = ("openai/gdpval", "11e7900cdcac61bc4daf59e65feb238acda98fbf")
GDPVAL_OCCUPATION = {"Accountants and Auditors": "finance", "Lawyers": "legal", "Compliance Officers": "legal",
                     "Software Developers": "coding", "Computer and Information Systems Managers": "coding",
                     "Nurse Practitioners": "health", "Registered Nurses": "health", "Pharmacists": "health",
                     "Medical and Health Services Managers": "health"}


@source(name="gdpval", subset="tasks", terms="no-licence", dataset=GDPVAL[0], revision=GDPVAL[1], license="没有许可",
        terms_note="数据卡没有许可；44 种职业的专家出题", notes="220 条全收；按职业对场景，金融保险业归财务，其余没对上的归日常办公；参考文件与示范交付物不复制，评分时回来源取")
def gdpval(f: Fetch):
    for r in parquet_rows(f.hf(*GDPVAL, "data/train-00000-of-00001.parquet")):
        scenario = GDPVAL_OCCUPATION.get(r["occupation"]) or ("finance" if r["sector"] == "Finance and Insurance" else "office")
        yield item("gdpval", r["task_id"], r["task_id"], scenario, r["occupation"], "en", r["task_id"], task=r["prompt"],
                   environment=json.dumps({"reference_files": [f"hf:{GDPVAL[0]}@{GDPVAL[1]}:{p}" for p in r["reference_files"]]}, ensure_ascii=False),
                   grader={"kind": "rubric", "detail": {"rubric": json.loads(r["rubric_json"]) if r.get("rubric_json") else r.get("rubric_pretty"),
                           "deliverable_files": [f"hf:{GDPVAL[0]}@{GDPVAL[1]}:{p}" for p in r["deliverable_files"]]}})


KRAMA = ("eugenie-y/KramaBench", "b4a3f0223164ea37b7e710c03c7b16abfcd9a16b")


@source(name="kramabench", subset="tasks", terms="no-licence", dataset=KRAMA[0], revision=KRAMA[1], license="cc（数据卡没写哪一种）",
        terms_note="数据卡只写 cc，不是明确的许可；数据湖文件来自各领域的公开数据", notes="六个领域的主任务全收；子步骤写在 grader；数据湖 670 MB 不复制，按 environment 回来源取")
def kramabench(f: Fetch):
    for domain in ("archeology", "astronomy", "biomedical", "environment", "legal", "wildfire"):
        for r in json.loads(f.hf(*KRAMA, f"workload/{domain}.json").read_text()):
            yield item("kramabench", r["id"], r["id"], "data-analysis", domain, "en", r["id"], task=r["query"],
                       environment=json.dumps({"data_lake": f"hf:{KRAMA[0]}@{KRAMA[1]}:data/{domain}/input/", "data_sources": r.get("data_sources")}, ensure_ascii=False),
                       grader={"kind": "reference", "detail": {"answer": r["answer"], "answer_type": r.get("answer_type"), "subtasks": r.get("subtasks")}})


LEGALAGENT = ("CSHaitao/LegalAgentBench", "ec14d8ab1fc439bfd99cbefba08d8e27dafca534")


@source(name="legalagentbench", subset="tasks", terms="no-licence", dataset="github:" + LEGALAGENT[0], revision=LEGALAGENT[1], license="没有许可",
        terms_note="仓库没有 LICENSE 文件；中文法律检索与多跳推理", notes="300 条全收；工具与数据库在仓库的 src/，评分对照答案与关键词")
def legalagentbench(f: Fetch):
    for r in json.loads(f.gh(*LEGALAGENT, "data/dataset.json").read_text()):
        yield item("legalagentbench", str(r["id"]), str(r["id"]), "legal", f"type-{r['type']}", "zh", str(r["id"]), task=r["question"],
                   environment=f"github:{LEGALAGENT[0]}@{LEGALAGENT[1]}:src/",
                   grader={"kind": "reference", "detail": {"answer": r["answer"], "key": r.get("key"), "key_middle": r.get("key_middle"), "way": r.get("way")}})


LITSEARCH = ("princeton-nlp/LitSearch", "9573fb284a1026c998df47024b888a163f0f0e25")


@source(name="litsearch", subset="tasks", terms="no-licence", dataset=LITSEARCH[0], revision=LITSEARCH[1], license="没有许可（代码仓库是 MIT）",
        terms_note="数据卡没有许可，代码仓库是 MIT", notes="597 条全收；论文语料 2.8 GB 不复制，按 environment 回来源取；评分对照金标论文的 corpusid")
def litsearch(f: Fetch):
    for i, r in enumerate(parquet_rows(f.hf(*LITSEARCH, "query/full-00000-of-00001.parquet"))):
        yield item("litsearch", f"{r['query_set']}/{i}", f"{r['query_set']}/{i}", "academic-research", r["query_set"], "en", str(i), task=r["query"],
                   environment=f"hf:{LITSEARCH[0]}@{LITSEARCH[1]}:corpus_clean/",
                   grader={"kind": "reference", "detail": {"corpusids": r["corpusids"], "specificity": r.get("specificity"), "quality": r.get("quality")}})


PAPERBENCH = ("openai/preparedness", "b78dab1da774a6456b1ed9c48c9ff194ee3ff36d")


@source(name="paperbench", subset="tasks", terms="open", dataset="github:" + PAPERBENCH[0], revision=PAPERBENCH[1], license="MIT",
        terms_note="MIT；来源要求评分细则不要公开，以免被训练进模型", notes="每篇论文一条：交代是复现这篇论文，附录 addendum 并进交代；论文原文与评分细则太大，按路径回来源取")
def paperbench(f: Fetch):
    import yaml

    prefix = "project/paperbench/data/papers/"
    papers = sorted({p[len(prefix):].split("/")[0] for p in f.gh_tree(*PAPERBENCH) if p.startswith(prefix) and p.endswith("/rubric.json")})
    for paper in papers:
        config = yaml.safe_load(f.gh(*PAPERBENCH, f"{prefix}{paper}/config.yaml").read_text())
        addendum = f.gh(*PAPERBENCH, f"{prefix}{paper}/addendum.md").read_text()
        yield item("paperbench", paper, paper, "academic-research", "replication", "en", paper,
                   task=f"Reproduce the paper \"{config.get('title', paper)}\".\n\n{addendum}",
                   environment=f"github:{PAPERBENCH[0]}@{PAPERBENCH[1]}:{prefix}{paper}/",
                   grader={"kind": "rubric", "detail": f"github:{PAPERBENCH[0]}@{PAPERBENCH[1]}:{prefix}{paper}/rubric.json"})


# ---- 医疗问诊与心理咨询：负责人 2026-12-10 定，心理咨询的长对话不够，用角色扮演与情感陪伴补

PSYCHEVAL = ("ecnu-icalk/PsychEval", "4342774f74db30586ab0e588278254517a608829")
PSYCHEVAL_SCHOOLS = ("cbt", "bt", "pdt", "het", "pmt", "integrative")


@source(name="psycheval", subset="sessions", terms="no-licence", dataset=PSYCHEVAL[0], revision=PSYCHEVAL[1], license="没有许可",
        terms_note="HF 没有许可标签，GitHub 镜像也没有；LLM 依据真实个案材料生成的多次会话咨询",
        notes="六种疗法各取编号最小的 10 个个案；前缀是除最后一次以外的全部会话，咨询师消息里的 <think> 内心标注去掉（同别处不收思考内容）；续作交代是最后一次会话的目标，评分依据是那一次的摘要与会后的来访者画像")
def psycheval(f: Fetch):
    for school in PSYCHEVAL_SCHOOLS:
        for n in range(1, 11):
            case = json.loads(f.hf(*PSYCHEVAL, f"data/{school}/{n}.json").read_text())
            sessions = case["sessions"]
            messages, breaks = [], []
            for s in sessions[:-1]:
                breaks.append({"at": len(messages), "session": s["session_number"]})
                for turn in s["session_dialogue"]:
                    role = "assistant" if turn["role"] == "Counselor" else "user"
                    messages.append({"role": role, "content": THINK.sub("", turn["text"]).strip()})
            last = sessions[-1]
            yield item("psycheval", f"{school}/{n}", f"{school}/{n}", "health", "counselling", "zh", f"data/{school}/{n}.json",
                       shape="conversation", messages=messages, approx_tokens=approx_tokens(messages), session_breaks=breaks,
                       continuation=json.dumps(last["session_goals"], ensure_ascii=False), probes=[],
                       grader={"kind": "reference", "detail": {"school": school, "next_session_summary": last.get("session_summary"),
                               "client_info_last": last.get("client_info_last"), "client_info": case.get("client_info")}})


ROLEPLAY = ("MiniMaxAI/role-play-bench", "3c1be2a56afbcaab19ae6b40b8a24429eae792f5")


@source(name="minimax-role-play", subset="sessions", terms="open", dataset=ROLEPLAY[0], revision=ROLEPLAY[1], license="Apache-2.0",
        terms_note="Apache-2.0；模型扮角色、用户模拟器扮用户，全部合成", 
        notes="每个种子（角色与用户设定）取最长的一段，同一种子算一家；评分依据是来源对这一段的 6 维评分（人设、逻辑、知识、多样、内容、互动），角色设定放 grader")
def minimax_role_play(f: Fetch):
    for lang in ("en", "zh"):
        seeds = {r["id"]: r for r in map(json.loads, filter(str.strip, f.hf(*ROLEPLAY, f"data/{lang}/seeds.jsonl").read_text().split("\n")))}
        scores = {(r["seed_id"], r["model_name"], r["run_id"]): {k: v for k, v in r.items() if k.endswith("_score")}
                  for r in map(json.loads, filter(str.strip, f.hf(*ROLEPLAY, f"data/{lang}/evaluations.jsonl").read_text().split("\n")))}
        best: dict[str, tuple] = {}
        for line in open(f.hf(*ROLEPLAY, f"data/{lang}/dialogues.jsonl"), encoding="utf-8"):
            if not line.strip():
                continue
            r = json.loads(line)
            turns = json.loads(r["dialogue"]) if isinstance(r["dialogue"], str) else r["dialogue"]
            size = sum(len(t["text"].encode()) for t in turns)
            if size > best.get(r["seed_id"], (0,))[0]:
                best[r["seed_id"]] = (size, r, turns)
        for seed_id, (_, r, turns) in sorted(best.items()):
            messages = [{"role": "assistant" if t["role"] == "ai" else "user", "content": t["text"]} for t in turns]
            yield item("minimax-role-play", f"{seed_id}/{r['model_name']}/{r['run_id']}", seed_id, "health", "role-play", lang, seed_id,
                       shape="conversation", messages=messages, approx_tokens=approx_tokens(messages), continuation=None, probes=[],
                       grader={"kind": "rubric", "detail": {"model": r["model_name"], "scores": scores.get((seed_id, r["model_name"], r["run_id"])),
                               "seed": seeds.get(seed_id)}})


ROLEMEMO = ("Collab-Gen/RoleMemo", "d082332604053c785d78d5a8213493d48b713fa6")


@source(name="rolememo", subset="sessions", terms="noncommercial", dataset="github:" + ROLEMEMO[0], revision=ROLEMEMO[1], license="CC-BY-NC-4.0",
        terms_note="数据 CC-BY-NC-4.0：非商用；LLM 流水线合成的用户与带人设 NPC 的长期陪伴对话",
        notes="151 个 NPC 全收；行首的 User: 与 Assistant: 转成角色；问答全部作探针（带两条证据句）；NPC 人设放 grader")
def rolememo(f: Fetch):
    with zipfile.ZipFile(f.gh(*ROLEMEMO, "data/RoleMemo-curated-data-2026-11-10.zip")) as z:
        root = next(n for n in z.namelist() if n.endswith("benchmark/qa.json")).rsplit("qa.json", 1)[0]
        qa: dict[str, list] = {}
        for q in json.loads(z.read(root + "qa.json")):
            qa.setdefault(str(q["npc_id"]), []).append(q)
        for name in sorted(n for n in z.namelist() if n.startswith(root + "dialogues/") and n.endswith(".json")):
            npc = Path(name).stem
            messages = []
            for line in json.loads(z.read(name)):
                speaker, _, text = line.partition(":")
                role = {"User": "user", "Assistant": "assistant"}.get(speaker.strip())
                if role is None and messages:  # a line without a speaker prefix continues the previous message
                    messages[-1]["content"] += "\n" + line
                    continue
                messages.append({"role": role or "user", "content": text.strip() if role else line})
            probes = [{"question": q["question"], "answer": q["super_gt_answer"], "kind": q.get("final_question_type"), "evidence": q.get("evidence")}
                      for q in qa.get(npc, [])]
            yield item("rolememo", npc, npc, "health", "companionship", "zh", npc, shape="conversation", messages=messages,
                       approx_tokens=approx_tokens(messages), continuation=None, probes=probes, grader={"kind": "probe-answers", "detail": None})


REALTALK = ("danny911kr/REALTALK", "48b3ab884a34baf659243d3188df478dd401a70a")


@source(name="realtalk", subset="sessions", terms="open", real_people=True, dataset="github:" + REALTALK[0], revision=REALTALK[1], license="Apache-2.0",
        terms_note="Apache-2.0；真人参与者在消息应用上连续 21 天的真实聊天，参与者知情",
        notes="10 段全收；speaker_1 记为 user、speaker_2 记为 assistant，名字放 name；图片换成 [image]；会话分界与时间放 session_breaks；问答全部作探针")
def realtalk(f: Fetch):
    paths = sorted(p for p in f.gh_tree(*REALTALK) if re.fullmatch(r"data/Chat_\d+_[^/]+\.json", p))
    for path in paths:
        chat = json.loads(f.gh(*REALTALK, path).read_text())
        names = chat["name"]
        roles = {names["speaker_1"]: "user", names["speaker_2"]: "assistant"}
        keys = sorted((k for k in chat if re.fullmatch(r"session_\d+", k)), key=lambda k: int(k.split("_")[1]))
        messages, breaks = [], []
        for k in keys:
            turns = chat[k]
            breaks.append({"at": len(messages), "date": turns[0].get("date_time") if turns else None})
            for t in turns:
                text = t["clean_text"] + ("\n[image]" if t.get("img_file") else "")
                messages.append({"role": roles[t["speaker"]], "name": t["speaker"], "content": text})
        cid = Path(path).stem
        probes = [{"question": q["question"], "answer": str(q.get("answer", "")), "kind": str(q.get("category")), "evidence": q.get("evidence")} for q in chat.get("qa", [])]
        yield item("realtalk", cid, cid, "health", "companionship", "en", path, shape="conversation", messages=messages,
                   approx_tokens=approx_tokens(messages), session_breaks=breaks, continuation=None, probes=probes,
                   grader={"kind": "probe-answers", "detail": None})


ESMEM = ("slptongji/ES-MemEval", "692624208acc077b8867698c1d6fcd998dee641a")


@source(name="es-memeval", subset="sessions", terms="no-licence", real_people=True, dataset="github:" + ESMEM[0], revision=ESMEM[1], license="没有许可（会话骨架来自 ESConv，CC-BY-NC-4.0）",
        terms_note="仓库没有许可；会话骨架来自 ESConv 的真人众包情感支持对话，其余由 LLM 合成",
        notes="18 个人物全收；seeker 记为 user、supporter 记为 assistant；会话分界、日期、情绪与话题放 session_breaks；五类能力的问答全部作探针")
def es_memeval(f: Fetch):
    for person in json.loads(f.gh(*ESMEM, "data/evo_emo.json").read_text()):
        messages, breaks = [], []
        for conv in person["dialog_history"]:
            breaks.append({"at": len(messages), "date": conv.get("timestamp"), "emotion": conv.get("emotion"), "topic": conv.get("topic")})
            for t in conv["dialogue"]:
                messages.append({"role": "user" if t["role"] == "seeker" else "assistant", "content": t["content"]})
        probes = [{"question": q["question"], "answer": q["answer"], "kind": q.get("capability"), "evidence": q.get("evidence")}
                  for group in person.get("questions", []) for q in group.get("questions", [])]
        pid = str(person["id"])
        yield item("es-memeval", pid, pid, "health", "emotional-support", "en", pid, shape="conversation", messages=messages,
                   approx_tokens=approx_tokens(messages), session_breaks=breaks, continuation=None, probes=probes,
                   grader={"kind": "probe-answers", "detail": None})


# ---- pointers only: recorded, not fetched

POINTERS = [
    # downloadable, but cannot exercise compaction or cannot become an item
    {"name": "esconv", "dataset": "thu-coai/esconv", "revision": "32c54c15e7", "scenario": "health", "why": "CC-BY-NC-4.0；最长一段约 4.8K token，过不了 8K 的门槛", "use": "英文情感支持多轮对话"},
    {"name": "cpsycoun", "dataset": "CAS-SIAT-XinHai/CPsyCoun", "revision": "8fe0fa0f77", "scenario": "health", "why": "最长一段约 1.2K token，过不了 8K 的门槛", "use": "中文多轮心理咨询"},
    {"name": "counselbench", "dataset": "izi-ano/CounselBench-Eval", "revision": "8d56a96ea1", "scenario": "health", "why": "CC-BY-NC-ND-4.0；单轮回答的专家评分，长不出历史", "use": "心理咨询回答的专家评分"},
    {"name": "healthbench", "dataset": "openai/healthbench", "revision": PINS["openai/healthbench"], "scenario": "health",
     "why": "MIT；一问一答的单轮评测，种子对话中位约 110 token，跑起来也长不出要压缩的历史", "use": "医疗对话的逐条评分细则"},
    {"name": "compact-bench-e3", "dataset": "caijanfeng/compact-bench", "revision": CB[1], "scenario": "coding",
     "why": "只有生产环境的压缩摘要与之后用到的细节，没有被压的历史，也对不上 e2 的会话，做不成条目", "use": "生产压缩链的细节保留率，可作外部对照"},
    {"name": "browsecomp-plus-trajectories", "dataset": "timchen0618/browsecomp-plus-trajectories", "revision": "069ca81c71", "scenario": "general-research",
     "why": "轨迹是整段 Markdown，不分角色与工具调用；同类轨迹已由 OpenResearcher 评测日志收了", "use": "BrowseComp-Plus 的现成轨迹"},
    {"name": "pippa / bluemoon / roleplay-forums / japanese-roleplay-dialogues", "dataset": "PygmalionAI/PIPPA、Squish42/bluemoon-fandom-1-1-rp-cleaned、lemonilia/Roleplay-Forums_2023-04、OmniAICreator/Japanese-Roleplay-Dialogues", "revision": "见 tmp 调研记录", "scenario": "health",
     "why": "够长的真人角色扮演，但没有评分依据，成人内容多要另筛；这一格先收带评分依据的", "use": "真人长篇角色扮演；日语论坛可补日语"},
    {"name": "musPsy / longcounsel-8 / ai-psychotherapy-eval", "dataset": "github:Rener2005/MusPsy、hiddensev/LongCounsel-8、IanSteenstra/AI-Psychotherapy-Eval", "revision": "见 tmp 调研记录", "scenario": "health",
     "why": "多次会话的咨询，但大多 24 到 30 KB，满 8K token 的很少", "use": "咨询对话的长度下沿；量表与 PHQ-8 评分表"},
    {"name": "mem-pal", "dataset": "github:hzp3517/Mem-PAL", "revision": "ad290d4a1d", "scenario": "daily-life",
     "why": "够长、带偏好标注，但是个人助理的长期交互，不是陪伴；个人日常生活已有同类", "use": "偏好记忆的参照"},
    {"name": "rmtbench", "dataset": "RMTBench", "revision": "—", "scenario": "health", "why": "门控，要登录", "use": "多轮角色扮演评测"},
    {"name": "meddialog", "dataset": "bigbio/meddialog", "revision": "—", "scenario": "health", "why": "只有加载脚本，数据要从原站另取；真人问诊对话，多数很短", "use": "真人问诊对话"},
    # gated: needs a Hugging Face login and accepting terms - not used
    {"name": "paralax-harvey-lab-traces", "dataset": "AbeHou/paralax-harvey-lab-traces", "revision": "8f4527bc", "scenario": "legal", "why": "门控，要登录并申请", "use": "现成的长法律 agent 轨迹 1200 条"},
    {"name": "officeqa", "dataset": "databricks/officeqa", "revision": "763a8366", "scenario": "finance", "why": "门控，要登录同意条款", "use": "长 PDF 财政公报检索与计算"},
    {"name": "gaia / hle / miroverse / webdev-arena-10k", "dataset": "多个", "revision": "—", "scenario": "general-research", "why": "门控，要登录同意条款；GAIA 与 HLE 还要求不公开答案", "use": "深度检索任务与轨迹、网页对战"},
    # usable, deferred for this version
    {"name": "browsecomp-plus", "dataset": "Tevatron/browsecomp-plus", "revision": "144cff8e35", "scenario": "general-research", "why": "MIT；题目与答案加密，要在本机解密，问题集 2.8 GB，这一版没接", "use": "离线语料上的深度检索任务 830 条，带金文档"},
    {"name": "browsecomp-zh", "dataset": "PALIN2018/BrowseComp-ZH", "revision": "15b7bffc8a", "scenario": "general-research", "why": "Apache-2.0；测试集加密，要在本机解密，这一版没接", "use": "中文深度检索任务"},
    {"name": "appworld", "dataset": "github:StonyBrookNLP/appworld", "revision": "42b5bcf3cd", "scenario": "daily-life", "why": "Apache-2.0；数据要用官方工具下载，这一版没接", "use": "日常 app 任务与状态测试"},
    # no data released yet
    {"name": "personal-agent-bench", "dataset": "personalagentbench/personal-agent-bench", "revision": "e4516885d1", "scenario": "daily-life", "why": "只放了结果表，题目没公开", "use": "个人助理授权范围内的委派任务"},
    {"name": "personal-agents-last-exam", "dataset": "github:MatrAIx-ai/Personal-Agents-Last-Exam", "revision": "—", "scenario": "daily-life", "why": "还在征集环境与任务，没有成形的数据", "use": "个人助理的长程真实任务"},
    {"name": "astra-bench", "dataset": "arXiv 2603.01357", "revision": "—", "scenario": "daily-life", "why": "论文说会放出，没找到数据", "use": "带随时间变化的个人上下文的工具使用"},
]


def clean(src: Source, rows: list[dict]) -> tuple[list[dict], dict]:
    """Drop broken conversions and exact duplicates within one source; count every drop."""
    kept, seen, invalid, duplicate = [], set(), 0, 0
    for r in rows:
        if src.subset == "sessions":
            roles = {m["role"] for m in r["messages"]}
            calls = {c.get("id") for m in r["messages"] for c in m.get("tool_calls", [])}
            unpaired = [m for m in r["messages"] if m["role"] == "tool" and m.get("tool_call_id") and m["tool_call_id"] not in calls]
            ok = "user" in roles and "assistant" in roles and roles <= ROLES and not unpaired
            key = hashlib.sha256(json.dumps(r["messages"], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
        else:
            body = (r.get("task") or "").strip() or json.dumps(r.get("messages") or "", ensure_ascii=False)
            ok = bool(body.strip("\"[] "))
            key = hashlib.sha256((r["language"] + "\n" + body).encode()).hexdigest()
        if not ok:
            invalid += 1
        elif key in seen:
            duplicate += 1
        else:
            seen.add(key)
            kept.append(r)
    return kept, {"dropped_invalid": invalid, "dropped_duplicate": duplicate}


# ---------------------------------------------------------------- writing

# Every row of a subset carries the same columns (the card header declares them); a column a source does not have is null.
OPTIONAL = {"sessions": {"continuation": None, "probes": [], "session_breaks": None}, "tasks": {"task_role": None, "environment": None}}


def free_form_as_text(r: dict, subset: str) -> dict:
    """Fields whose shape each source decides (grader.detail, probes[].evidence, session_breaks) are stored as JSON text, so every file
    of a subset has one schema and `datasets` can load them together; readers json.loads them."""
    for key, default in OPTIONAL[subset].items():
        r.setdefault(key, default)
    if "grader" in r:
        r["grader"] = {**r["grader"], "detail": json.dumps(r["grader"].get("detail"), ensure_ascii=False, sort_keys=True)}
    if r.get("session_breaks") is not None:
        r["session_breaks"] = json.dumps(r["session_breaks"], ensure_ascii=False, sort_keys=True)
    if r.get("probes"):
        r["probes"] = [{**q, "evidence": json.dumps(q.get("evidence"), ensure_ascii=False, sort_keys=True)} for q in r["probes"]]
    return r


def write_gz(path: Path, rows: list[dict], subset: str, write: bool = True) -> dict:
    buffer = io.BytesIO()
    with gzip.GzipFile(fileobj=buffer, mode="wb", mtime=0) as gz:
        for r in rows:
            gz.write((json.dumps(free_form_as_text(dict(r), subset), ensure_ascii=False, sort_keys=True) + "\n").encode())
    if write:
        path.parent.mkdir(parents=True, exist_ok=True)
        path.write_bytes(buffer.getvalue())
    return {"sha256": hashlib.sha256(buffer.getvalue()).hexdigest(), "bytes": len(buffer.getvalue()), "lines": len(rows)}


def main() -> int:
    parser = argparse.ArgumentParser()
    parser.add_argument("--cache", type=Path, required=True)
    parser.add_argument("--data", type=Path, required=True)
    parser.add_argument("--only", default="")
    parser.add_argument("--verify", action="store_true", help="rebuild and compare with the hashes in sources.json; change nothing, exit 1 on any difference")
    args = parser.parse_args()
    global LABELS, WILDCHAT_IDS
    LABELS, WILDCHAT_IDS = args.data / "labels", args.data / "wildchat-ids.json"
    only = {s for s in args.only.split(",") if s}

    previous = json.loads((args.data / "sources.json").read_text()) if (args.data / "sources.json").exists() else {"sources": {}}
    record = {name: r for name, r in previous["sources"].items() if name in {src.name for src in SOURCES}}
    failed: list[str] = []
    for src in SOURCES:
        if only and src.name not in only:
            continue
        fetch = Fetch(args.cache)
        try:
            rows = list(src.rows(fetch))
        except Exception as error:  # one broken source is reported and left out; the others still run
            failed.append(src.name)
            print(f"{src.name}: FAILED {type(error).__name__}: {error}", file=sys.stderr)
            continue
        rows, cleaning = clean(src, rows)
        short = 0
        if src.subset == "sessions":
            short = sum(1 for r in rows if r["approx_tokens"] < MIN_PREFIX_TOKENS)
            rows = [r for r in rows if r["approx_tokens"] >= MIN_PREFIX_TOKENS]
        unlabelled = [r["id"] for r in rows if r.get("subscenario") == LABEL_MISSING]
        if unlabelled:
            raise SystemExit(f"{src.name}: {len(unlabelled)} rows have no label, run bench/label.py: {unlabelled[:3]}")
        ids = [r["id"] for r in rows]
        if len(ids) != len(set(ids)):
            raise SystemExit(f"{src.name}: duplicate ids")
        root = args.data
        files = {}
        for split in ("tuning", "holdout"):
            chosen = [r for r in rows if split_of(r["family"]) == split]
            for r in chosen:
                r["source"] = {"name": src.name, "dataset": src.dataset, "license": src.license, "terms": src.terms, "real_people": src.real_people}
            if chosen:
                rel = f"{src.subset}/{src.name}.{split}.jsonl.gz"
                files[rel] = write_gz(root / rel, chosen, src.subset, write=not args.verify)
        if args.verify:
            want = (previous["sources"].get(src.name) or {}).get("files", {})
            for rel in sorted(set(want) | set(files)):
                if want.get(rel, {}).get("sha256") != files.get(rel, {}).get("sha256"):
                    failed.append(f"{src.name}:{rel}")
                    print(f"{src.name}: {rel} differs from sources.json", file=sys.stderr)
            print(f"{src.name}: verified {len(files)} files")
            continue
        record[src.name] = {
            "subset": src.subset, "terms": src.terms, "real_people": src.real_people, "dataset": src.dataset, "revision": src.revision,
            "license": src.license, "terms_note": src.terms_note, "notes": src.notes, "rows": len(rows), "dropped_short_prefix": short, "cleaning": cleaning,
            "by_scenario": dict(sorted({s: sum(1 for r in rows if r["scenario"] == s) for s in {r["scenario"] for r in rows}}.items())),
            "by_language": dict(sorted({l: sum(1 for r in rows if r["language"] == l) for l in {r["language"] for r in rows}}.items())),
            "files": files, "fetched": fetch.files,
        }
        print(f"{src.name}: {len(rows)} rows ({src.terms})")
    if args.verify:
        return 1 if failed else 0
    out = {"seed": SEED, "holdout_share": HOLDOUT_SHARE, "min_prefix_tokens": MIN_PREFIX_TOKENS, "generated_by": "bench/collect.py", "sources": dict(sorted(record.items())), "pointers": POINTERS}
    (args.data / "sources.json").write_text(json.dumps(out, ensure_ascii=False, indent=1) + "\n")
    return 1 if failed else 0


if __name__ == "__main__":
    sys.exit(main())
