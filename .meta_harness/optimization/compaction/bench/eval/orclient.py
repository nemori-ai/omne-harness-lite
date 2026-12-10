"""One OpenRouter chat call with retries, a disk cache keyed by the request, and a cost ledger.

The cache makes every run resumable: the same request (model, messages, tools, parameters, and the
`replica` tag that separates deliberate repeats) is sent at most once. Every paid call appends its
usage and cost to `<runs>/cost.jsonl`. The key comes from OPENROUTER_API_KEY and is never written.
"""

from __future__ import annotations

import hashlib
import http.client
import json
import os
import threading
import time
import urllib.error
import urllib.request
from pathlib import Path

URL = "https://openrouter.ai/api/v1/chat/completions"
_lock = threading.Lock()


class CallFailed(Exception):
    pass


def request_key(body: dict, replica: str) -> str:
    return hashlib.sha256((replica + "\n" + json.dumps(body, sort_keys=True, ensure_ascii=False)).encode()).hexdigest()


def anthropic_cache(messages: list[dict], at: int) -> list[dict]:
    """Mark message `at` as a cache breakpoint (OpenRouter passes it to Anthropic); others cache by themselves."""
    out = [dict(m) for m in messages]
    while at > 0 and not (isinstance(out[at].get("content"), str) and out[at]["content"]):
        at -= 1
    m = out[at]
    content = m.get("content")
    if isinstance(content, str) and content:
        m["content"] = [{"type": "text", "text": content, "cache_control": {"type": "ephemeral"}}]
    return out


class Blocked(CallFailed):
    """The provider suspended this model for the account; no further request may go to it."""


def blocked(runs: Path) -> set[str]:
    path = runs / "blocked.json"
    return set(json.loads(path.read_text())) if path.exists() else set()


def block(runs: Path, model: str) -> None:
    with _lock:
        models = blocked(runs) | {model}
        (runs / "blocked.json").write_text(json.dumps(sorted(models)))


def call(runs: Path, purpose: str, body: dict, replica: str = "r0", timeout: int = 900) -> dict:
    """Return {"text", "tool_calls", "usage", "cost", "finish", "error"}; cached by request.

    A suspension notice from a provider (HTTP 403 naming a suspended model) blocks that model in
    runs/blocked.json; every later call to it fails at once without sending, in this and other processes.
    """
    key = request_key(body, replica)
    cache = runs / "cache" / key[:2] / f"{key}.json"
    if cache.exists():
        return json.loads(cache.read_text())
    if body.get("model") in blocked(runs):
        raise Blocked(f"{purpose}: {body.get('model')} is blocked (provider suspension)")
    payload = dict(body, usage={"include": True})
    data = json.dumps(payload, ensure_ascii=False).encode()
    headers = {"Authorization": f"Bearer {os.environ['OPENROUTER_API_KEY']}", "Content-Type": "application/json",
               "X-Title": "omne-eval"}
    last = None
    for attempt in range(6):
        try:
            started = time.time()
            req = urllib.request.Request(URL, data=data, headers=headers)
            with urllib.request.urlopen(req, timeout=timeout) as response:
                reply = json.loads(response.read())
            if "error" in reply:
                code = (reply["error"] or {}).get("code")
                last = json.dumps(reply["error"], ensure_ascii=False)[:500]
                if code in (400, 403, 404, 413):  # a refusal or an invalid request: answered, not transient
                    result = {"text": "", "tool_calls": [], "finish": None, "usage": {}, "cost": 0, "error": f"HTTP {code}: {last}"}
                    break
                raise CallFailed(last)
            choice = reply["choices"][0]
            message = choice.get("message") or {}
            usage = reply.get("usage") or {}
            result = {"text": message.get("content") or "", "tool_calls": message.get("tool_calls") or [],
                      "finish": choice.get("finish_reason"), "usage": usage, "cost": usage.get("cost"),
                      "model": reply.get("model"), "provider": reply.get("provider"), "error": None,
                      "elapsed": round(time.time() - started, 2)}
            break
        except urllib.error.HTTPError as error:
            text = error.read().decode(errors="replace")[:500]
            last = f"HTTP {error.code}: {text}"
            if error.code == 403 and "suspend" in text.lower():
                block(runs, body.get("model"))
                raise Blocked(f"{purpose}: {last}")
            if error.code in (401, 402):
                raise CallFailed(f"{purpose}: {last}")
            if error.code in (400, 403, 404, 413):  # 403 here is a content refusal, not an account problem
                result = {"text": "", "tool_calls": [], "finish": None, "usage": {}, "cost": 0, "error": last}
                break
        except (urllib.error.URLError, TimeoutError, ConnectionError, CallFailed, KeyError, json.JSONDecodeError,
                http.client.HTTPException) as error:
            last = f"{type(error).__name__}: {error}"[:500]
        time.sleep(min(120, 5 * 2 ** attempt))
    else:
        raise CallFailed(f"{purpose}: {last}")
    cache.parent.mkdir(parents=True, exist_ok=True)
    cache.write_text(json.dumps(result, ensure_ascii=False))
    with _lock, (runs / "cost.jsonl").open("a") as ledger:
        ledger.write(json.dumps({"t": time.time(), "purpose": purpose, "model": body.get("model"), "key": key,
                                 "cost": result.get("cost") or 0, "prompt": result["usage"].get("prompt_tokens"),
                                 "cached": (result["usage"].get("prompt_tokens_details") or {}).get("cached_tokens"),
                                 "completion": result["usage"].get("completion_tokens"), "error": result["error"]}) + "\n")
    return result


def spent(runs: Path) -> float:
    path = runs / "cost.jsonl"
    if not path.exists():
        return 0.0
    return sum(json.loads(line).get("cost") or 0 for line in path.read_text().splitlines() if line.strip())
