from __future__ import annotations

import json
import subprocess
import threading
from dataclasses import dataclass
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO = HERE.parents[4]
BRIDGE_TS = HERE / "bridge.ts"

TESTED_MODELS = (
    "openai/gpt-6.2-sol",
    "moonshotai/kimi-k3",
    "deepseek/deepseek-v4.1-flash",
    "minimax/minimax-m4",
    "x-ai/grok-4.7",
    "google/gemini-4-neon",
)


@dataclass(frozen=True)
class ModelContextProfile:
    model: str
    window_tokens: int
    input_limit_tokens: int | None
    output_limit_tokens: int | None
    trigger_percent: str
    headroom_tokens: int
    soft_trigger_tokens: int
    effective_trigger_tokens: int
    research_guard_tokens: int

    def max_single_call_input(self, reserve_output_tokens: int = 16_000) -> int:
        by_window = max(0, self.window_tokens - reserve_output_tokens)
        if self.input_limit_tokens is None:
            return by_window
        return min(self.input_limit_tokens, by_window)


class ProductBridge:
    def __init__(
        self,
        repo_root: Path = REPO,
        trigger_percent: str = "95",
        headroom_tokens: int = 0,
        result_max_bytes: int = 131_072,
    ) -> None:
        self.repo_root = repo_root
        self.result_max_bytes = result_max_bytes
        self._lock = threading.Lock()
        self._seq = 0
        self._proc = subprocess.Popen(
            ["node", "--experimental-strip-types", "--no-warnings", str(BRIDGE_TS)],
            stdin=subprocess.PIPE,
            stdout=subprocess.PIPE,
            text=True,
            cwd=str(repo_root),
            bufsize=1,
        )
        init = self._rpc(
            {
                "cmd": "init",
                "triggerPercent": trigger_percent,
                "headroomTokens": headroom_tokens,
                "resultMaxBytes": result_max_bytes,
            }
        )
        if not init.get("ok"):
            raise RuntimeError(f"bridge.ts init failed: {init}")
        self.profiles: dict[str, ModelContextProfile] = {
            slug: ModelContextProfile(
                model=p["model"],
                window_tokens=int(p["windowTokens"]),
                input_limit_tokens=int(p["inputLimitTokens"]) if p["inputLimitTokens"] is not None else None,
                output_limit_tokens=int(p["outputLimitTokens"]) if p["outputLimitTokens"] is not None else None,
                trigger_percent=str(p["triggerPercent"]),
                headroom_tokens=int(p["headroomTokens"]),
                soft_trigger_tokens=int(p["softTriggerTokens"]),
                effective_trigger_tokens=int(p["effectiveTriggerTokens"]),
                research_guard_tokens=int(p["researchGuardTokens"]),
            )
            for slug, p in init["profiles"].items()
        }
        self.sessions_declaration: dict = init["sessionsTool"]
        self.default_instruction: str = init["defaultInstructionText"]
        self.default_configuration: dict = init["defaultConfiguration"]

    def __enter__(self) -> "ProductBridge":
        return self

    def __exit__(self, *_exc: object) -> None:
        self.close()

    def close(self) -> None:
        with self._lock:
            if self._proc.poll() is None:
                if self._proc.stdin:
                    self._proc.stdin.close()
                self._proc.terminate()
                self._proc.wait(timeout=5)

    def _rpc(self, payload: dict) -> dict:
        with self._lock:
            if self._proc.stdin is None or self._proc.stdout is None:
                raise RuntimeError("bridge.ts stdio closed")
            self._seq += 1
            req = {"reqId": self._seq, **payload}
            # Escape U+2028/U+2029 (`ensure_ascii=True` or explicit replace) because Node `readline`
            # splits on U+2028/U+2029 inside unescaped UTF-8 strings!
            wire_json = (
                json.dumps(req, ensure_ascii=False)
                .replace(" ", "\\u2028")
                .replace(" ", "\\u2029")
            )
            self._proc.stdin.write(wire_json + "\n")
            self._proc.stdin.flush()
            line = self._proc.stdout.readline()
            if not line:
                raise RuntimeError("bridge.ts exited unexpectedly")
            resp = json.loads(line)
            if resp.get("reqId") not in (None, self._seq):
                raise RuntimeError(f"bridge.ts reqId mismatch: expected {self._seq}, got {resp.get('reqId')}")
            return resp

    def profile_for(self, model: str) -> ModelContextProfile:
        if model not in self.profiles:
            raise KeyError(f"Unknown model profile: {model}")
        return self.profiles[model]

    def sessions_openai_tool(self) -> dict:
        return {
            "type": "function",
            "function": {
                "name": self.sessions_declaration["name"],
                "description": self.sessions_declaration["description"],
                "parameters": self.sessions_declaration["parameters"],
            },
        }

    def open_sandbox(
        self,
        *,
        sandbox_id: str,
        session_id: str,
        title: str | None,
        model: str,
        entries: list[dict],
        pairs: list[tuple[str, str]],
        skip_search_index: bool = True,
    ) -> dict:
        resp = self._rpc(
            {
                "cmd": "open-sandbox",
                "sandboxId": sandbox_id,
                "sessionId": session_id,
                "title": title,
                "model": model,
                "entries": entries,
                "pairs": [[c, r] for c, r in pairs],
                "skipSearchIndex": skip_search_index,
            }
        )
        if not resp.get("ok"):
            raise RuntimeError(f"open-sandbox failed: {resp}")
        return resp

    def check_budget(self, sandbox_id: str, fixed_frame_tokens: int, up_to_index: int | None = None) -> dict:
        payload: dict = {"cmd": "check-budget", "sandboxId": sandbox_id, "fixedFrameTokens": fixed_frame_tokens}
        if up_to_index is not None:
            payload["upToIndex"] = up_to_index
        resp = self._rpc(payload)
        if not resp.get("ok"):
            raise RuntimeError(f"check-budget failed: {resp}")
        return resp

    def plan_epoch(
        self,
        sandbox_id: str,
        *,
        fixed_frame_tokens: int,
        up_to_index: int | None = None,
        instruction_tokens: int = 120,
        retain_percent: int | None = None,
        custom_retained: list[str] | None = None,
        custom_cover_to: str | None = None,
    ) -> dict:
        payload: dict = {
            "cmd": "plan-epoch",
            "sandboxId": sandbox_id,
            "fixedFrameTokens": fixed_frame_tokens,
            "instructionTokens": instruction_tokens,
        }
        if up_to_index is not None:
            payload["upToIndex"] = up_to_index
        if retain_percent is not None:
            payload["retainPercent"] = retain_percent
        if custom_retained is not None:
            payload["customRetained"] = custom_retained
        if custom_cover_to is not None:
            payload["customCoverTo"] = custom_cover_to
        resp = self._rpc(payload)
        if not resp.get("ok"):
            raise RuntimeError(f"plan-epoch failed: {resp}")
        return resp["plan"]

    def commit_compaction(
        self,
        sandbox_id: str,
        *,
        cover_to: str,
        retained: list[str],
        summary_text: str,
        summary_tokens: int,
        up_to_index: int | None = None,
    ) -> dict:
        payload: dict = {
            "cmd": "commit-compaction",
            "sandboxId": sandbox_id,
            "coverTo": cover_to,
            "retained": retained,
            "summaryText": summary_text,
            "summaryTokens": summary_tokens,
        }
        if up_to_index is not None:
            payload["upToIndex"] = up_to_index
        return self._rpc(payload)

    def commit_session_handoff(
        self,
        sandbox_id: str,
        *,
        baton_text: str,
        baton_tokens: int,
        up_to_index: int | None = None,
        new_session_id: str | None = None,
    ) -> dict:
        payload: dict = {
            "cmd": "commit-session-handoff",
            "sandboxId": sandbox_id,
            "batonText": baton_text,
            "batonTokens": baton_tokens,
        }
        if up_to_index is not None:
            payload["upToIndex"] = up_to_index
        if new_session_id is not None:
            payload["newSessionId"] = new_session_id
        return self._rpc(payload)

    def set_visible_max_entry(self, sandbox_id: str, max_entry_num: int | None) -> dict:
        resp = self._rpc(
            {
                "cmd": "set-visible-max-entry",
                "sandboxId": sandbox_id,
                "maxEntryNum": max_entry_num,
            }
        )
        if not resp.get("ok"):
            raise RuntimeError(f"set-visible-max-entry failed: {resp}")
        return resp

    def call_sessions(self, sandbox_id: str, calls: list[dict], result_max_bytes: int | None = None) -> list[dict]:
        resp = self._rpc(
            {
                "cmd": "call-sessions",
                "sandboxId": sandbox_id,
                "calls": calls,
                "resultMaxBytes": result_max_bytes or self.result_max_bytes,
            }
        )
        if not resp.get("ok"):
            raise RuntimeError(f"call-sessions failed: {resp}")
        return resp["results"]

    def close_sandbox(self, sandbox_id: str) -> None:
        self._rpc({"cmd": "close-sandbox", "sandboxId": sandbox_id})
