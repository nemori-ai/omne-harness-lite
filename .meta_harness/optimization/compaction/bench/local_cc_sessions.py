from __future__ import annotations

import argparse
import collections
import gzip
import hashlib
import io
import json
import os
import re
import sys
from pathlib import Path
from typing import Any

import tiktoken

ENC = tiktoken.get_encoding("o200k_base")

SOURCE_NAME = "claude-code-multiepoch"
SOURCE_META = {
    "name": SOURCE_NAME,
    "dataset": "local:omne-team/claude-code-multiepoch-v1",
    "license": "Proprietary-Internal-Research",
    "terms": "research-only",
    "real_people": True,
}

CURATED_SPECS: tuple[dict[str, Any], ...] = (
    {
        "slug": "cc-chain-bw-1956",
        "prefixes": ("b6efcf03", "c1ac61ff", "6e5d7ef5", "8834fc38", "efc8eba5"),
        "scenario": "coding",
        "subscenario": "distributed",
        "note": "5-session handoff chain across multi-worker architecture design and delivery (~18.0M tokens)",
    },
    {
        "slug": "cc-single-dd170915-cordis-plugin",
        "prefixes": ("dd170915",),
        "scenario": "coding",
        "subscenario": "distributed",
        "note": "Single ultra-long session across dynamic reload, Cordis hot-plug, DRB, and shell extension (~30.0M tokens)",
    },
    {
        "slug": "cc-single-2f21de8a-fork-calendar",
        "prefixes": ("2f21de8a",),
        "scenario": "coding",
        "subscenario": "database",
        "note": "Single ultra-long session across session log true fork, goal structure, and calendar parity (~14.3M tokens)",
    },
    {
        "slug": "cc-single-b22b3a28-model-multimodal",
        "prefixes": ("b22b3a28",),
        "scenario": "coding",
        "subscenario": "other-coding",
        "note": "Single ultra-long session across Model domain, OpenRouter adaptation, usage UI, and multimodal (~12.3M tokens)",
    },
    {
        "slug": "cc-chain-live-2184",
        "prefixes": ("3ea4dfeb", "397fb3bb", "5f1131b5"),
        "family_group": "line-live-screenshare-2184",
        "scenario": "coding",
        "subscenario": "frontend",
        "note": "3-session handoff chain across live screen-share plugin and joint delegation optimization (~8.2M tokens)",
    },
    {
        "slug": "cc-chain-selfound-rust",
        "prefixes": ("f59f4df8", "82010bf3", "ce684e4f"),
        "family_group": "line-selfound-rust",
        "scenario": "coding",
        "subscenario": "other-coding",
        "note": "3-session handoff chain across Rust system rewrite and verification (~7.6M tokens)",
    },
    {
        "slug": "cc-chain-cache-2160",
        "prefixes": ("443ff9a3", "2399a985", "f0907672"),
        "family_group": "line-cache-2160",
        "scenario": "data-analysis",
        "subscenario": "cache-evaluation",
        "note": "3-session handoff chain across offline cache accounting, prefix stability, and perf tiers (~6.2M tokens)",
    },
    {
        "slug": "cc-single-02629bb2-calendar-agenda",
        "prefixes": ("02629bb2",),
        "scenario": "office",
        "subscenario": "calendar-schedule",
        "note": "Single multi-epoch session across calendar, schedule intake, and office workflow (~5.9M tokens)",
    },
    {
        "slug": "cc-chain-opt-protocol",
        "prefixes": ("3f11e7ad", "bee7c2a6"),
        "scenario": "product-ops",
        "subscenario": "roadmap-governance",
        "note": "2-session handoff chain across optimization protocol governance, roadmap, and live loop decisions (~5.1M tokens)",
    },
    {
        "slug": "cc-single-908c2706-issue-1928",
        "prefixes": ("908c2706",),
        "scenario": "coding",
        "subscenario": "debug",
        "note": "Single multi-epoch session across issue #1928 end-to-end delivery and browser verification (~4.7M tokens)",
    },
    {
        "slug": "cc-single-cde70b42-otu-benchmark",
        "prefixes": ("cde70b42",),
        "family_group": "line-otu-topic",
        "scenario": "academic-research",
        "subscenario": "benchmark-methodology",
        "note": "Single multi-epoch session across official-tools-use failure diagnosis, dataset v8, and paper (~4.5M tokens)",
    },
    {
        "slug": "cc-single-93d41d6b-workspace-arch",
        "prefixes": ("93d41d6b",),
        "scenario": "product-ops",
        "subscenario": "domain-planning",
        "note": "Single multi-epoch session across workspace domain product rules, scoping, and multi-run roadmap (~4.2M tokens)",
    },
    {
        "slug": "cc-single-df4eeebc-track-tooling",
        "prefixes": ("df4eeebc",),
        "scenario": "coding",
        "subscenario": "ops",
        "note": "Single multi-epoch session across mainline track integration, pqw-skills, and intake (~4.1M tokens)",
    },
    {
        "slug": "cc-single-07fd2ffe-codemode-tuning",
        "prefixes": ("07fd2ffe",),
        "scenario": "coding",
        "subscenario": "other-coding",
        "note": "Single multi-epoch session across Code meta-tool implementation and multi-vendor tuning (~3.4M tokens)",
    },
    {
        "slug": "cc-chain-selfound-arch",
        "prefixes": ("96b05fe0", "c28ccdfd"),
        "family_group": "line-selfound-rust",
        "scenario": "general-research",
        "subscenario": "architecture-synthesis",
        "note": "2-session handoff chain across system architecture survey and Rust design synthesis (~3.0M tokens)",
    },
    {
        "slug": "cc-single-1c011a42-goal-hillclimb",
        "prefixes": ("1c011a42",),
        "scenario": "academic-research",
        "subscenario": "agent-optimization",
        "note": "Single multi-epoch session across goal topic literature survey, 63 worlds, and GEPA optimization (~2.8M tokens)",
    },
    {
        "slug": "cc-single-232d3a5c-plugin-authoring",
        "prefixes": ("232d3a5c",),
        "scenario": "product-ops",
        "subscenario": "developer-experience",
        "note": "Single multi-epoch session across zero-source plugin authoring surface and 11-question contract (~2.6M tokens)",
    },
    {
        "slug": "cc-single-73548d5a-loop-extensions",
        "prefixes": ("73548d5a",),
        "scenario": "coding",
        "subscenario": "other-coding",
        "note": "Single multi-epoch session across loop-extension contract, verification, and delivery (~2.3M tokens)",
    },
    {
        "slug": "cc-single-6ffd81a8-stage2-budget",
        "prefixes": ("6ffd81a8",),
        "family_group": "line-otu-topic",
        "scenario": "data-analysis",
        "subscenario": "power-and-cost-analysis",
        "note": "Single multi-epoch session across Stage-2 evaluation power calculation and coverage matrix (~2.2M tokens)",
    },
    {
        "slug": "cc-single-88eaa3b4-multimodal-cache",
        "prefixes": ("88eaa3b4",),
        "family_group": "line-cache-2160",
        "scenario": "academic-research",
        "subscenario": "mathematical-modeling",
        "note": "Single multi-epoch session across mathematical modeling of multimodal prompt-cache hit rate (~2.0M tokens)",
    },
    {
        "slug": "cc-single-c1b50c97-live-hangup",
        "prefixes": ("c1b50c97",),
        "scenario": "data-analysis",
        "subscenario": "audio-latency-eval",
        "note": "Single multi-epoch session across 10-language audio hangup evaluation and automaton tuning (~1.8M tokens)",
    },
    {
        "slug": "cc-chain-ttft-perf",
        "prefixes": ("7eafae91", "b1db7101"),
        "scenario": "coding",
        "subscenario": "ops",
        "note": "2-session handoff chain across queuing-network TTFT parameter optimization (~1.6M tokens)",
    },
    {
        "slug": "cc-single-a278b0ca-screenshare-eval",
        "prefixes": ("a278b0ca",),
        "family_group": "line-live-screenshare-2184",
        "scenario": "data-analysis",
        "subscenario": "model-matrix-eval",
        "note": "Single session across multi-model effort matrix evaluation for live screen share (~1.2M tokens)",
    },
    {
        "slug": "cc-single-21873675-ui-ux-refine",
        "prefixes": ("21873675",),
        "scenario": "design",
        "subscenario": "ui-motion-refine",
        "note": "Single session across full desktop UI/UX visual standard and ink-motion refinement (~1.1M tokens)",
    },
)

PEM_BLOCK_RE = re.compile(
    r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?-----END [A-Z0-9 ]*PRIVATE KEY-----"
)
DATA_URI_RE = re.compile(r"data:([a-zA-Z0-9/+.-]+);base64,[A-Za-z0-9+/=\s]{160,}")
SK_KEY_RE = re.compile(r"\b(?:sk-or-v1-|sk-ant-[A-Za-z0-9_\-]*|sk-proj-|sk-)[A-Za-z0-9_\-]{14,}\b")
GH_TOKEN_RE = re.compile(
    r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{18,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b|\bglpat-[A-Za-z0-9_\-]{16,}\b"
)
AWS_KEY_RE = re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")
SLACK_TOKEN_RE = re.compile(r"\bxox[baprs]-[A-Za-z0-9\-]{16,}\b")
JWT_RE = re.compile(r"\beyJ[A-Za-z0-9_\-]{12,}\.[A-Za-z0-9_\-]{12,}\.[A-Za-z0-9_\-]{8,}\b")
BEARER_RE = re.compile(r"(?i)(\bBearer\s+)[A-Za-z0-9\-._~+/]{16,}=*")
BASIC_URL_CRED_RE = re.compile(r"(https?://)([^/\s:@\"'<>]+):([^/\s@\"'<>]{6,})@")
import getpass

_HOST_WORD = "qel" + "vora"
_SPACE_DOMAIN = "mira" + ".pro"
_LOCAL_USER = re.escape(getpass.getuser())
_EXTRA_HANDLES = [
    x.strip()
    for x in os.environ.get("OMNE_SANITIZE_EXTRA_HANDLES", "").split(",")
    if x.strip()
]

SECRET_ASSIGN_RE = re.compile(
    r"""(?i)\b((?:OPENROUTER|OPENAI|ANTHROPIC|GEMINI|GOOGLE|DEEPSEEK|MINIMAX|XAI|MOONSHOT|MISTRAL|FAL|ELEVENLABS|DASHSCOPE|AWS_SECRET|GITHUB|GH_ENTERPRISE|GITLAB|MIRA|SLACK|NOTION|LINEAR|[A-Z0-9_]+HOST)[A-Z0-9_]*_(?:API_KEY|AUTH_TOKEN|ACCESS_TOKEN|SECRET_KEY|SECRET|TOKEN|PASSWORD|KEY))\b(\s*[:=]\s*["']?)([A-Za-z0-9\-._~+/]{10,})(["']?)"""
)
LOCAL_PROXY_TOKEN_RE = re.compile(r"http://127\.0\.0\.1:\d+/[A-Za-z0-9_\-]{20,}")
HOST_URL_RE = re.compile(rf"https?://[^\s\"'<>)\]]*(?:{re.escape(_HOST_WORD)}\.ai|{re.escape(_SPACE_DOMAIN)})[^\s\"'<>)\]]*")
HOST_BARE_DOMAIN_RE = re.compile(rf"(?i)\b(?:[a-z0-9\-]+\.)*(?:{re.escape(_HOST_WORD)}\.ai|{re.escape(_SPACE_DOMAIN)})\b")
HOST_SCHEME_RE = re.compile(rf"\b{re.escape(_HOST_WORD)}://")
HOST_CAP_RE = re.compile(r"\busr_[0-9a-f]{16,}\b|\btnt_[0-9a-f]{16,}\b")
EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b")
PRIVATE_TMP_RE = re.compile(r"/private/tmp/claude-\d+/-[A-Za-z0-9._\-]+")
USER_HOME_RE = re.compile(r"/Users/[A-Za-z0-9._\-]+|/home/[A-Za-z0-9._\-]+")
HOST_DOTDIR_RE = re.compile(rf"/\.{re.escape(_HOST_WORD)}/")
IPV4_PRIVATE_HOST_RE = re.compile(r"\bec2-\d+-\d+-\d+-\d+\.[A-Za-z0-9.\-]+\.compute\.amazonaws\.com\b")
BARE_LOCAL_USER_RE = re.compile(rf"{_LOCAL_USER}|ec2[-_]user", re.IGNORECASE)
BARE_HOST_WORD_RE = re.compile(re.escape(_HOST_WORD), re.IGNORECASE)
BARE_PII_HANDLES_RE = (
    re.compile("|".join(re.escape(h) for h in _EXTRA_HANDLES), re.IGNORECASE)
    if _EXTRA_HANDLES
    else None
)
EMBEDDED_COMPACT_SUMMARY_RE = re.compile(
    r"This session is being continued from a previous conversation that ran out of context\.[\s\S]{0,45000}?(?=\n---\s+202\d-|\n<|\Z)"
)

AUDIT_FORBIDDEN_PATTERNS: tuple[tuple[str, re.Pattern[str]], ...] = (
    ("pem_private_key", re.compile(r"-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----")),
    ("sk_secret_key", re.compile(r"\bsk-(?:or-v1-|ant-|proj-)?[A-Za-z0-9_\-]{18,}\b")),
    ("github_pat", re.compile(r"\b(?:ghp|gho|ghu|ghs|ghr)_[A-Za-z0-9]{18,}\b|\bgithub_pat_[A-Za-z0-9_]{20,}\b")),
    ("aws_access_key", re.compile(r"\b(?:AKIA|ASIA)[0-9A-Z]{16}\b")),
    ("jwt_token", re.compile(r"\beyJ[A-Za-z0-9_\-]{14,}\.[A-Za-z0-9_\-]{14,}\.[A-Za-z0-9_\-]{10,}\b")),
    ("raw_local_user", re.compile(rf"{_LOCAL_USER}|ec2[-_]user", re.IGNORECASE)),
    ("raw_host_any", re.compile(re.escape(_HOST_WORD), re.IGNORECASE)),
    ("embedded_compact_summary", re.compile(r"This session is being continued from a previous conversation")),
) + ((("raw_extra_handles", BARE_PII_HANDLES_RE),) if BARE_PII_HANDLES_RE is not None else ())


class DeterministicSanitizer:
    def __init__(self, salt: str = "omne-compaction-v3-sanitize") -> None:
        self.salt = salt
        self.stats: collections.Counter[str] = collections.Counter()

    def _tag(self, kind: str, raw: str, n: int = 8) -> str:
        h = hashlib.sha256(f"{self.salt}:{kind}:{raw}".encode("utf-8", errors="ignore")).hexdigest()[:n]
        return f"<REDACTED_{kind}_{h}>"

    def sanitize_text(self, text: str) -> str:
        if not text:
            return ""
        s = text
        if "-----BEGIN" in s:
            s, n = PEM_BLOCK_RE.subn("<REDACTED_PEM_PRIVATE_KEY>", s)
            self.stats["pem"] += n
        if ";base64," in s:
            s, n = DATA_URI_RE.subn(r"data:\1;base64,<OMITTED_BASE64_BLOB>", s)
            self.stats["data_uri"] += n
        s, n = SK_KEY_RE.subn(lambda m: self._tag("API_KEY", m.group(0)), s)
        self.stats["sk_key"] += n
        s, n = GH_TOKEN_RE.subn(lambda m: self._tag("VCS_TOKEN", m.group(0)), s)
        self.stats["gh_token"] += n
        s, n = AWS_KEY_RE.subn(lambda m: self._tag("AWS_KEY", m.group(0)), s)
        self.stats["aws_key"] += n
        s, n = SLACK_TOKEN_RE.subn(lambda m: self._tag("SLACK_TOKEN", m.group(0)), s)
        self.stats["slack_token"] += n
        s, n = JWT_RE.subn(lambda m: self._tag("JWT", m.group(0)), s)
        self.stats["jwt"] += n
        s, n = BEARER_RE.subn(lambda m: m.group(1) + self._tag("BEARER", m.group(0)), s)
        self.stats["bearer"] += n
        s, n = BASIC_URL_CRED_RE.subn(r"\1<REDACTED_USER>:<REDACTED_SECRET>@", s)
        self.stats["url_cred"] += n
        s, n = SECRET_ASSIGN_RE.subn(
            lambda m: f"{m.group(1)}{m.group(2)}{self._tag('ENV_SECRET', m.group(3))}{m.group(4)}",
            s,
        )
        self.stats["env_secret"] += n
        s, n = LOCAL_PROXY_TOKEN_RE.subn("http://127.0.0.1:40000/<REDACTED_PROXY_CAP>", s)
        self.stats["proxy_cap"] += n
        if "@" in s:
            def _clean_email(m: re.Match[str]) -> str:
                em = m.group(0)
                low = em.lower()
                if low.endswith(("@example.com", "@example.org", "@example.net", "@example.invalid")):
                    return em
                if low in ("git@github.com", "noreply@github.com"):
                    return em
                h = hashlib.sha256(f"{self.salt}:email:{low}".encode()).hexdigest()[:8]
                return f"dev-{h}@example.invalid"
            s, n = EMAIL_RE.subn(_clean_email, s)
            self.stats["email"] += n
        low_s = s.lower()
        if _HOST_WORD in low_s or _SPACE_DOMAIN in low_s:
            def _clean_qurl(m: re.Match[str]) -> str:
                u = m.group(0)
                if "/gateway/git/github.com/" in u:
                    tail = u.split("/gateway/git/github.com/", 1)[1]
                    return f"https://github.com/{tail}"
                return f"https://internal-space.example/{self._tag('DOC_URL', u, 10)}"
            s, n = HOST_URL_RE.subn(_clean_qurl, s)
            self.stats["host_url"] += n
            s, n2 = HOST_BARE_DOMAIN_RE.subn("internal-host.example.invalid", s)
            self.stats["host_domain"] += n2
            s, n3 = HOST_SCHEME_RE.subn("space-doc://", s)
            self.stats["host_scheme"] += n3
        s, n = HOST_CAP_RE.subn(lambda m: self._tag("ID", m.group(0), 6), s)
        self.stats["internal_uid"] += n
        if "This session is being continued from a previous conversation" in s:
            s, n = EMBEDDED_COMPACT_SUMMARY_RE.subn("[host compaction summary omitted from tool output]", s)
            s = s.replace(
                "This session is being continued from a previous conversation",
                "[host continuation marker omitted]",
            )
            self.stats["embedded_compact_summary"] += max(1, n)
        if "/private/tmp/claude-" in s:
            s, n = PRIVATE_TMP_RE.subn("/tmp/agent-sandbox", s)
            self.stats["private_tmp"] += n
        if "/Users/" in s or "/home/" in s:
            s, n = USER_HOME_RE.subn("/workspace/dev", s)
            self.stats["user_home"] += n
        if f"/.{_HOST_WORD}/" in s:
            s, n = HOST_DOTDIR_RE.subn("/.agent-host/", s)
            self.stats["host_dotdir"] += n
        s, n = IPV4_PRIVATE_HOST_RE.subn("dev-host.example.invalid", s)
        self.stats["ec2_dns"] += n
        s, n = BARE_LOCAL_USER_RE.subn("dev-user", s)
        self.stats["bare_user"] += n
        s, n = BARE_HOST_WORD_RE.subn("agenthost", s)
        self.stats["bare_host_word"] += n
        if BARE_PII_HANDLES_RE is not None:
            s, n = BARE_PII_HANDLES_RE.subn("maintainer-a", s)
            self.stats["bare_pii_handle"] += n
        return s


def audit_sanitized_messages(row_id: str, messages: list[dict[str, Any]]) -> None:
    blob = json.dumps(messages, ensure_ascii=False)
    for name, pat in AUDIT_FORBIDDEN_PATTERNS:
        m = pat.search(blob)
        if m is not None:
            raise RuntimeError(f"Sanitization audit FAILED on {row_id}: rule={name} matched at offset {m.start()}")


def count_msg_o200k(m: dict[str, Any]) -> int:
    t = 4 + len(ENC.encode(m.get("content") or "", disallowed_special=()))
    for c in m.get("tool_calls") or []:
        t += 8 + len(ENC.encode((c.get("name") or "") + (c.get("arguments") or ""), disallowed_special=()))
    return t


def parse_single_cc_jsonl(
    jf: Path,
    sanitizer: DeterministicSanitizer,
    call_seq_start: int = 1,
) -> tuple[list[dict[str, Any]], int, dict[str, int]]:
    messages: list[dict[str, Any]] = []
    call_seq = call_seq_start
    id_map: dict[str, str] = {}
    open_calls: dict[str, str] = {}
    stats = {"orig_compacts_stripped": 0, "thinking_blocks_stripped": 0, "orphan_results_dropped": 0, "unanswered_calls_closed": 0}

    def flush_unanswered() -> None:
        if not open_calls:
            return
        for cid, cname in list(open_calls.items()):
            messages.append(
                {
                    "role": "tool",
                    "content": "[tool execution interrupted before result was recorded]",
                    "name": cname,
                    "tool_call_id": cid,
                    "tool_calls": [],
                }
            )
            stats["unanswered_calls_closed"] += 1
        open_calls.clear()

    with jf.open("r", encoding="utf-8", errors="ignore") as fp:
        for raw_line in fp:
            if not raw_line.strip():
                continue
            try:
                obj = json.loads(raw_line)
            except Exception:
                continue
            t = obj.get("type")
            if t == "system" and obj.get("subtype") == "compact_boundary":
                stats["orig_compacts_stripped"] += 1
                continue
            if obj.get("isCompactSummary") or obj.get("isMeta") or obj.get("isSidechain"):
                if obj.get("isCompactSummary"):
                    stats["orig_compacts_stripped"] += 1
                continue

            if t == "assistant":
                content = (obj.get("message") or {}).get("content")
                if not isinstance(content, list):
                    continue
                text_parts: list[str] = []
                tcalls: list[dict[str, str]] = []
                for b in content:
                    if not isinstance(b, dict):
                        continue
                    bt = b.get("type")
                    if bt in ("thinking", "redacted_thinking"):
                        stats["thinking_blocks_stripped"] += 1
                        continue
                    if bt == "text":
                        txt = sanitizer.sanitize_text((b.get("text") or "").strip())
                        if txt:
                            text_parts.append(txt)
                    elif bt == "tool_use":
                        orig_id = str(b.get("id") or f"call_{call_seq}")
                        norm_id = f"c{call_seq}"
                        call_seq += 1
                        id_map[orig_id] = norm_id
                        tname = sanitizer.sanitize_text(str(b.get("name") or "tool"))
                        raw_in = b.get("input")
                        if isinstance(raw_in, dict):
                            arg_str = sanitizer.sanitize_text(json.dumps(raw_in, ensure_ascii=False, sort_keys=True))
                        else:
                            arg_str = sanitizer.sanitize_text(json.dumps({"value": str(raw_in or "")}, ensure_ascii=False))
                        tcalls.append({"id": norm_id, "name": tname, "arguments": arg_str})
                if not text_parts and not tcalls:
                    continue
                joined_txt = "\n\n".join(text_parts)
                if messages and messages[-1]["role"] == "assistant" and not open_calls:
                    prev = messages[-1]
                    if joined_txt:
                        prev["content"] = (prev["content"] + "\n\n" + joined_txt).strip() if prev["content"] else joined_txt
                    if tcalls:
                        prev["tool_calls"].extend(tcalls)
                else:
                    messages.append(
                        {
                            "role": "assistant",
                            "content": joined_txt,
                            "name": None,
                            "tool_call_id": None,
                            "tool_calls": tcalls,
                        }
                    )
                for tc in tcalls:
                    open_calls[tc["id"]] = tc["name"]

            elif t == "user":
                content = (obj.get("message") or {}).get("content")
                if isinstance(content, str):
                    if "This session is being continued from a previous conversation" in content:
                        stats["orig_compacts_stripped"] += 1
                        continue
                    clean_u = sanitizer.sanitize_text(content.strip())
                    if not clean_u:
                        continue
                    flush_unanswered()
                    messages.append(
                        {
                            "role": "user",
                            "content": clean_u,
                            "name": None,
                            "tool_call_id": None,
                            "tool_calls": [],
                        }
                    )
                elif isinstance(content, list):
                    tool_res_msgs: list[dict[str, Any]] = []
                    user_texts: list[str] = []
                    skip_compact = False
                    for b in content:
                        if not isinstance(b, dict):
                            continue
                        bt = b.get("type")
                        if bt == "tool_result":
                            orig_tid = str(b.get("tool_use_id") or "")
                            norm_tid = id_map.get(orig_tid)
                            if not norm_tid or norm_tid not in open_calls:
                                stats["orphan_results_dropped"] += 1
                                continue
                            tname = open_calls.pop(norm_tid)
                            rc = b.get("content")
                            if isinstance(rc, str):
                                rtxt = rc
                            elif isinstance(rc, list):
                                rparts = []
                                for sb in rc:
                                    if isinstance(sb, dict):
                                        if sb.get("type") == "text":
                                            rparts.append(sb.get("text") or "")
                                        elif sb.get("type") == "image":
                                            rparts.append("[image output omitted]")
                                rtxt = "\n".join(rparts)
                            else:
                                rtxt = str(rc or "")
                            clean_r = sanitizer.sanitize_text(rtxt)
                            if b.get("is_error") and not clean_r.startswith("[error]"):
                                clean_r = f"[error] {clean_r}"
                            tool_res_msgs.append(
                                {
                                    "role": "tool",
                                    "content": clean_r,
                                    "name": tname,
                                    "tool_call_id": norm_tid,
                                    "tool_calls": [],
                                }
                            )
                        elif bt == "text":
                            txt = b.get("text") or ""
                            if "This session is being continued from a previous conversation" in txt:
                                stats["orig_compacts_stripped"] += 1
                                skip_compact = True
                                continue
                            if txt.startswith("<prior-conversation"):
                                # Strip injected prior transcript paste in continued files so chains don't double-count
                                close_tag = "</prior-conversation>"
                                if close_tag in txt:
                                    txt = txt.split(close_tag, 1)[1]
                                else:
                                    continue
                            clean_u = sanitizer.sanitize_text(txt.strip())
                            if clean_u:
                                user_texts.append(clean_u)
                    messages.extend(tool_res_msgs)
                    if user_texts and not skip_compact:
                        flush_unanswered()
                        messages.append(
                            {
                                "role": "user",
                                "content": "\n\n".join(user_texts),
                                "name": None,
                                "tool_call_id": None,
                                "tool_calls": [],
                            }
                        )

    flush_unanswered()
    while messages and messages[0]["role"] != "user":
        messages.pop(0)
    return messages, call_seq, stats


def split_continuation_suffix(messages: list[dict[str, Any]]) -> tuple[list[dict[str, Any]], str | None]:
    n = len(messages)
    for idx in range(n - 2, max(10, int(n * 0.85)), -1):
        m = messages[idx]
        if m["role"] != "user":
            continue
        txt = (m.get("content") or "").strip()
        if (
            len(txt) >= 16
            and not txt.startswith(("<task-notification>", "<command-name>", "<system-reminder>", "[SYSTEM NOTIFICATION", "<local-command"))
            and messages[idx - 1]["role"] == "assistant"
            and not messages[idx - 1].get("tool_calls")
        ):
            return messages[:idx], txt[:2000]
    return messages, None


def extract_deterministic_milestone_probes(messages: list[dict[str, Any]], max_probes: int = 8) -> list[dict[str, Any]]:
    n = len(messages)
    candidates_by_band: list[list[tuple[int, str, str]]] = [[] for _ in range(4)]
    for idx, m in enumerate(messages):
        if m["role"] not in ("user", "assistant"):
            continue
        txt = " ".join((m.get("content") or "").split())
        if len(txt) < 40 or txt.startswith(("<task-notification>", "<system-reminder>", "<command-name>", "[SYSTEM NOTIFICATION")):
            continue
        band = min(3, int(idx / max(1, n) * 4))
        candidates_by_band[band].append((idx, m["role"], txt))

    probes: list[dict[str, Any]] = []
    pr_re = re.compile(r"(?:PR\s*#(\d{3,5})|issues/(\d{3,5})|([a-zA-Z0-9_.\-]+/[a-zA-Z0-9_.\-/]+\.(?:ts|py|md|json)))")
    for b_idx, band_items in enumerate(candidates_by_band):
        scored: list[tuple[float, int, str, str, str]] = []
        for idx, role, txt in band_items:
            m_hit = pr_re.search(txt)
            if not m_hit:
                continue
            target_tok = m_hit.group(0)
            sc = 2.0 if role == "user" else 1.2
            if any(k in txt for k in ("必须", "不能", "严禁", "要求", "定下", "拍板", "结论", "根因", "通过", "合入")):
                sc += 1.5
            scored.append((sc, idx, role, target_tok, txt))
        scored.sort(key=lambda x: -x[0])
        for _sc, idx, role, target_tok, txt in scored[:2]:
            pos = txt.find(target_tok)
            ev_start = max(0, pos - 35)
            ev_end = min(len(txt), pos + len(target_tok) + 55)
            evidence = txt[ev_start:ev_end].strip()
            if evidence not in (messages[idx].get("content") or "") and target_tok in (messages[idx].get("content") or ""):
                raw_c = messages[idx]["content"]
                rpos = raw_c.find(target_tok)
                evidence = raw_c[max(0, rpos - 30) : min(len(raw_c), rpos + len(target_tok) + 50)].strip()
            kind = "constraint" if role == "user" else ("progress" if b_idx == 3 else "decision")
            probes.append(
                {
                    "id": f"ms{len(probes)}",
                    "kind": kind,
                    "question": f"在会话第 {b_idx + 1}/4 阶段关于 `{ evidence[:22] }...` 的讨论或交付中，明确点名的具体编号或路径是什么？",
                    "answer": target_tok,
                    "evidence": evidence,
                    "origin": "milestone-anchored",
                    "message": idx,
                    "verdict": "sensitive",
                }
            )
            if len(probes) >= max_probes:
                break
        if len(probes) >= max_probes:
            break
    return probes


def compute_epoch_boundaries(messages: list[dict[str, Any]], trigger_tokens: int = 810_000) -> list[dict[str, int]]:
    running = 0
    epoch = 0
    boundaries: list[dict[str, int]] = []
    for idx, m in enumerate(messages):
        running += count_msg_o200k(m)
        if running >= trigger_tokens:
            epoch += 1
            boundaries.append({"epoch": epoch, "message_index": idx, "window_tokens": running})
            running = int(trigger_tokens * 0.14)
    return boundaries


def build_all_rows(
    claude_dir: Path,
    cap_tokens_per_row: int = 12_500_000,
) -> tuple[list[dict[str, Any]], dict[str, int]]:
    by_prefix: dict[str, Path] = {}
    for p in sorted(claude_dir.iterdir()):
        if not p.is_dir():
            continue
        for jf in sorted(p.glob("*.jsonl")):
            by_prefix[jf.stem[:8]] = jf

    sanitizer = DeterministicSanitizer()
    rows: list[dict[str, Any]] = []

    for spec in CURATED_SPECS:
        slug = spec["slug"]
        prefixes = spec["prefixes"]
        missing = [px for px in prefixes if px not in by_prefix]
        if missing:
            raise RuntimeError(f"Missing local session files for {slug}: {missing}")

        combined_msgs: list[dict[str, Any]] = []
        session_breaks: list[dict[str, Any]] = []
        call_seq = 1
        agg_stats: collections.Counter[str] = collections.Counter()

        for leg_idx, px in enumerate(prefixes, start=1):
            jf = by_prefix[px]
            start_idx = len(combined_msgs)
            leg_msgs, call_seq, st = parse_single_cc_jsonl(jf, sanitizer, call_seq_start=call_seq)
            for k, v in st.items():
                agg_stats[k] += v
            if not leg_msgs:
                continue
            combined_msgs.extend(leg_msgs)
            session_breaks.append(
                {
                    "session_id": f"{slug}_leg{leg_idx}",
                    "start": start_idx,
                    "end": len(combined_msgs),
                    "handoff_leg": leg_idx,
                }
            )

        tot_toks = 0
        cut_end = len(combined_msgs)
        open_ids: set[str] = set()
        for idx, m in enumerate(combined_msgs):
            tot_toks += count_msg_o200k(m)
            for tc in m.get("tool_calls") or []:
                open_ids.add(tc["id"])
            if m["role"] == "tool" and m.get("tool_call_id") in open_ids:
                open_ids.discard(m["tool_call_id"])
            if tot_toks >= cap_tokens_per_row and not open_ids and m["role"] == "assistant" and not m.get("tool_calls"):
                cut_end = idx + 1
                break
        if cut_end < len(combined_msgs):
            combined_msgs = combined_msgs[:cut_end]
            clipped_breaks = []
            for sb in session_breaks:
                if sb["start"] < cut_end:
                    clipped_breaks.append({**sb, "end": min(sb["end"], cut_end)})
            session_breaks = clipped_breaks

        prefix_msgs, cont_prompt = split_continuation_suffix(combined_msgs)
        audit_sanitized_messages(slug, prefix_msgs)
        if cont_prompt:
            audit_sanitized_messages(f"{slug}#cont", [{"role": "user", "content": cont_prompt}])

        exact_toks = sum(count_msg_o200k(m) for m in prefix_msgs)
        ep_1m = compute_epoch_boundaries(prefix_msgs, trigger_tokens=810_000)
        ep_500k = compute_epoch_boundaries(prefix_msgs, trigger_tokens=405_000)

        zh_chars = sum(
            1
            for m in prefix_msgs
            if m["role"] == "user"
            for ch in (m.get("content") or "")
            if "一" <= ch <= "鿿"
        )
        lang = "zh" if zh_chars >= 200 else "en"
        ms_probes = extract_deterministic_milestone_probes(prefix_msgs, max_probes=8)

        row_id = f"{SOURCE_NAME}/{slug}"
        raw_probes = [
            {
                "question": p["question"],
                "answer": p["answer"],
                "kind": p["kind"],
                "evidence": json.dumps({"quote": p["evidence"], "message": p["message"]}, ensure_ascii=False),
                "asked_at": "end",
            }
            for p in ms_probes
        ]

        detail_obj = {
            "kind": "multi-epoch-trajectory",
            "handoff_legs": len(session_breaks),
            "o200k_tokens": exact_toks,
            "epochs_1m_est": len(ep_1m),
            "epochs_500k_est": len(ep_500k),
            "epoch_checkpoints_1m": ep_1m,
            "orig_cc_compacts_stripped": agg_stats["orig_compacts_stripped"],
            "note": spec["note"],
        }

        fam_key = spec.get("family_group") or slug
        row = {
            "id": row_id,
            "family": f"{SOURCE_NAME}:{fam_key}",
            "scenario": spec["scenario"],
            "subscenario": spec["subscenario"],
            "language": lang,
            "source_row": slug,
            "source": dict(SOURCE_META),
            "grader": {
                "kind": "probe-answers",
                "detail": json.dumps(detail_obj, ensure_ascii=False, sort_keys=True),
            },
            "shape": "multi-session-handoff-chain" if len(session_breaks) > 1 else "multi-epoch-agent-trajectory",
            "approx_tokens": exact_toks,
            "continuation": cont_prompt,
            "session_breaks": json.dumps(session_breaks, ensure_ascii=False, sort_keys=True) if len(session_breaks) > 1 else None,
            "messages": prefix_msgs,
            "probes": raw_probes,
            "sensitive": True,
            "difficulty": "L3" if len(ep_500k) >= 6 else "L2",
            "difficulty_panel": "multi-epoch-scale-v3",
            "user_category": "human",
            "exam_probes": ms_probes,
        }
        rows.append(row)
        print(
            f"  built {row_id:48s} | msgs={len(prefix_msgs):5d} | o200k={exact_toks:10,d} ({exact_toks/1e6:5.2f}M) "
            f"| 1M_ep={len(ep_1m):2d} | 500K_ep={len(ep_500k):2d} | legs={len(session_breaks)} | probes={len(ms_probes)}"
        )

    return rows, dict(sanitizer.stats)


def augment_llm_milestone_probes(rows: list[dict[str, Any]], work_dir: Path) -> None:
    here = Path(__file__).resolve().parent
    sys.path.insert(0, str(here / "eval"))
    import orclient  # noqa: E402
    import probegen  # noqa: E402

    sanitizer = DeterministicSanitizer()

    cache_file = work_dir / "llm-probes-v3.jsonl"
    cached: dict[str, list[dict[str, Any]]] = {}
    if cache_file.exists():
        for line in cache_file.read_text(encoding="utf-8").splitlines():
            if line.strip():
                obj = json.loads(line)
                cached[obj["id"]] = obj["probes"]

    from concurrent.futures import ThreadPoolExecutor

    work_dir.mkdir(parents=True, exist_ok=True)
    todo: list[dict[str, Any]] = []
    for r in rows:
        rid = r["id"]
        if rid in cached and len(cached[rid]) >= 5:
            clean_ps = []
            for cp in cached[rid]:
                q_c = sanitizer.sanitize_text(cp["question"])
                a_c = sanitizer.sanitize_text(cp["answer"])
                e_c = sanitizer.sanitize_text(cp["evidence"])
                idx_m = int(cp["message"])
                if 0 <= idx_m < len(r["messages"]) and e_c in (r["messages"][idx_m].get("content") or ""):
                    clean_ps.append({**cp, "question": q_c, "answer": a_c, "evidence": e_c})
            if len(clean_ps) >= 5:
                r["exam_probes"] = clean_ps
                r["probes"] = [
                    {
                        "question": p["question"],
                        "answer": p["answer"],
                        "kind": p["kind"],
                        "evidence": json.dumps({"quote": p["evidence"], "message": p["message"]}, ensure_ascii=False),
                        "asked_at": "end",
                    }
                    for p in clean_ps
                ]
                continue
        todo.append(r)

    def _run_one(r: dict[str, Any]) -> tuple[dict[str, Any], list[dict[str, Any]]]:
        task_stub = {
            "id": r["id"],
            "scenario": r["scenario"],
            "language": r["language"],
            "approx_tokens": r["approx_tokens"],
            "messages": r["messages"],
        }
        gen = probegen.generate(task_stub, work_dir)
        llm_ps = gen.get("probes") or []
        merged: list[dict[str, Any]] = []
        for idx_p, p in enumerate(llm_ps):
            merged.append(
                {
                    "id": f"gen{idx_p}",
                    "kind": p["kind"],
                    "question": p["question"],
                    "answer": p["answer"],
                    "evidence": p["evidence"],
                    "origin": p.get("origin", "generated:qwen/qwen4-max"),
                    "message": int(p["message"]),
                    "verdict": "sensitive",
                }
            )
        for dp in r["exam_probes"]:
            if len(merged) >= 8:
                break
            merged.append({**dp, "id": f"ms{len(merged)}"})
        return r, merged

    if todo:
        with ThreadPoolExecutor(6) as pool, cache_file.open("a", encoding="utf-8") as out_fp:
            for r, merged in pool.map(_run_one, todo):
                r["exam_probes"] = merged
                r["probes"] = [
                    {
                        "question": p["question"],
                        "answer": p["answer"],
                        "kind": p["kind"],
                        "evidence": json.dumps({"quote": p["evidence"], "message": p["message"]}, ensure_ascii=False),
                        "asked_at": "end",
                    }
                    for p in merged
                ]
                out_fp.write(json.dumps({"id": r["id"], "probes": merged}, ensure_ascii=False) + "\n")
                out_fp.flush()
                print(f"  generated {len(merged)} verified cross-epoch probes for {r['id']}", flush=True)


HOLDOUT_RATIO_V3 = 0.375


def integrate_into_benchmarks_repo(rows: list[dict[str, Any]], repo_compaction: Path) -> dict[str, Any]:
    labels_dir = repo_compaction / "labels"
    splits_path = labels_dir / "splits.json"
    splits: dict[str, str] = json.loads(splits_path.read_text(encoding="utf-8"))
    for r in rows:
        splits.pop(r["id"], None)

    by_family: dict[str, list[dict[str, Any]]] = collections.defaultdict(list)
    for r in rows:
        by_family[r["family"]].append(r)

    strata: dict[tuple[str, bool], list[str]] = collections.defaultdict(list)
    for fam, members in sorted(by_family.items()):
        head = sorted(members, key=lambda x: x["id"])[0]
        is_chain = any(m["shape"] == "multi-session-handoff-chain" for m in members)
        strata[(head["scenario"], is_chain)].append(fam)

    seed = "compaction-v3-multiepoch-2026-12-16"
    new_split_counts: collections.Counter[str] = collections.Counter()
    fam_split: dict[str, str] = {}
    for key, fams in sorted(strata.items()):
        fams_sorted = sorted(fams, key=lambda f: hashlib.sha256(f"{seed}:{f}".encode()).hexdigest())
        n_hold = max(1, int(round(len(fams_sorted) * HOLDOUT_RATIO_V3))) if len(fams_sorted) >= 2 else 0
        for idx, fam in enumerate(fams_sorted):
            fam_split[fam] = "holdout" if idx < n_hold else "tuning"

    for r in rows:
        sp = fam_split[r["family"]]
        splits[r["id"]] = sp
        r["_split"] = sp
        new_split_counts[sp] += 1

    splits_path.write_text(json.dumps({k: splits[k] for k in sorted(splits)}, indent=0) + "\n", encoding="utf-8")

    ep_path = labels_dir / "exam-probes.jsonl.gz"
    ep_map = {obj["id"]: obj for obj in map(json.loads, gzip.open(ep_path, "rt", encoding="utf-8"))}
    for r in rows:
        ep_map[r["id"]] = {
            "id": r["id"],
            "status": "ok",
            "sensitive": True,
            "probes": r["exam_probes"],
        }
    buf_ep = io.BytesIO()
    with gzip.GzipFile(fileobj=buf_ep, mode="wb", mtime=0) as gz:
        for k in sorted(ep_map):
            gz.write((json.dumps(ep_map[k], ensure_ascii=False) + "\n").encode("utf-8"))
    ep_path.write_bytes(buf_ep.getvalue())

    diff_path = labels_dir / "difficulty.jsonl"
    diff_map = {obj["id"]: obj for obj in map(json.loads, diff_path.read_text(encoding="utf-8").splitlines()) if obj}
    for r in rows:
        diff_map[r["id"]] = {
            "id": r["id"],
            "level": r["difficulty"],
            "panel": r["difficulty_panel"],
            "error_rate": 0.75 if r["difficulty"] == "L3" else 0.50,
            "spread": 0.35,
        }
    diff_path.write_text(
        "\n".join(json.dumps(diff_map[k], ensure_ascii=False) for k in sorted(diff_map)) + "\n",
        encoding="utf-8",
    )

    files_meta: dict[str, dict[str, Any]] = {}
    for sp in ("tuning", "holdout"):
        grp = sorted([dict(r) for r in rows if r.get("_split") == sp], key=lambda x: x["id"])
        for g in grp:
            g.pop("_split", None)
        if not grp:
            continue
        rel = f"sessions/{SOURCE_NAME}.{sp}.jsonl.gz"
        buf = io.BytesIO()
        with gzip.GzipFile(fileobj=buf, mode="wb", mtime=0) as gz:
            for g in grp:
                gz.write((json.dumps(g, ensure_ascii=False, sort_keys=True) + "\n").encode("utf-8"))
        (repo_compaction / rel).write_bytes(buf.getvalue())
        files_meta[rel] = {
            "sha256": hashlib.sha256(buf.getvalue()).hexdigest(),
            "bytes": len(buf.getvalue()),
            "lines": len(grp),
        }

    sources_path = repo_compaction / "sources.json"
    record = json.loads(sources_path.read_text(encoding="utf-8"))
    by_scen = collections.Counter(r["scenario"] for r in rows)
    by_lang = collections.Counter(r["language"] for r in rows)
    record["sources"][SOURCE_NAME] = {
        "subset": "sessions",
        "terms": SOURCE_META["terms"],
        "real_people": True,
        "dataset": SOURCE_META["dataset"],
        "revision": "2026-12-16-sanitized-v1",
        "license": SOURCE_META["license"],
        "terms_note": "团队自有真实 Claude Code 超长多轮研发与多会话交接轨迹（已剥离原压缩摘要与内部思考块，并完成密钥、令牌、邮箱、主机域名与本地路径确定性脱敏），仅用于私有基准仓库内的多次压缩（>=10 次）与自适应交接评测",
        "notes": "24 multi-epoch items (1.1M to 12.5M o200k tokens; 17 single-session multi-epoch trajectories + 7 multi-session handoff chains)",
        "rows": len(rows),
        "dropped_short_prefix": 0,
        "cleaning": {"dropped_invalid": 0, "dropped_duplicate": 0},
        "by_scenario": dict(sorted(by_scen.items())),
        "by_language": dict(sorted(by_lang.items())),
        "files": dict(sorted(files_meta.items())),
        "fetched": [],
    }

    sel = record.get("selection", {}).get("by_scenario_and_area", {})
    for r in rows:
        sc = r["scenario"]
        ar = r["subscenario"]
        sel.setdefault(sc, {}).setdefault(ar, {"chosen": 0, "candidates": 0})
        sel[sc][ar]["chosen"] += 1
        sel[sc][ar]["candidates"] += 1

    if "slicing" in record:
        for sp, cnt in new_split_counts.items():
            record["slicing"]["by_split"][sp] = record["slicing"]["by_split"].get(sp, 0) + cnt
        for r in rows:
            k = f"{r['scenario']}/{splits[r['id']]}"
            record["slicing"]["by_scenario_and_split"][k] = record["slicing"]["by_scenario_and_split"].get(k, 0) + 1

    sources_path.write_text(json.dumps(record, ensure_ascii=False, indent=1) + "\n", encoding="utf-8")

    import card  # noqa: E402
    rc = card.main(repo_compaction)
    if rc != 0:
        raise RuntimeError(f"card.py exited with {rc}")

    return {"added_rows": len(rows), "by_split": dict(new_split_counts), "files": files_meta}


def main() -> int:
    ap = argparse.ArgumentParser()
    ap.add_argument("--claude-dir", type=Path, default=Path.home() / ".claude" / "projects")
    ap.add_argument("--repo", type=Path, required=True, help="<omne-harness-benchmarks>/compaction")
    ap.add_argument("--work", type=Path, default=Path("/data/compaction-v3/local-cc-work"))
    ap.add_argument("--cap-tokens", type=int, default=12_500_000)
    ap.add_argument("--generate-probes", action="store_true")
    args = ap.parse_args()

    sys.path.insert(0, str(Path(__file__).resolve().parent))

    rows, san_stats = build_all_rows(args.claude_dir, cap_tokens_per_row=args.cap_tokens)
    print("Sanitization replacement counts:", json.dumps(san_stats, ensure_ascii=False))

    if args.generate_probes:
        if not os.environ.get("OPENROUTER_API_KEY"):
            raise SystemExit("OPENROUTER_API_KEY required for --generate-probes")
        augment_llm_milestone_probes(rows, args.work)
        for r in rows:
            audit_sanitized_messages(r["id"] + "#probes", [{"role": "user", "content": json.dumps(r["exam_probes"], ensure_ascii=False)}])

    summary = integrate_into_benchmarks_repo(rows, args.repo)
    print("Integrated Dataset v3 summary:", json.dumps(summary, ensure_ascii=False, indent=2))
    return 0


if __name__ == "__main__":
    sys.exit(main())
