"""Round 4 stack-agnostic multi-scenario instruction optimizer using DSPy 3.5.0 (dspy.GEPA).

Starts cleanly from anchor v0 (GOAL_USAGE + startPrefix/continueFooter notes, 0 few-shot demos),
evaluates across all 4 foreground panel models (Claude Opus 5.5, GPT-6.2 Sol, DeepSeek V4.1,
MiniMax M4) on multi-scenario tuning probes (finance reconciliation, personal/office calendar &
outbox, legal contract redline, personal trip good-enough floor, Python repo discovery, contradictory
dead-end, explicit CLI examination, staleness-after-write, and frozen-ledger obstacle exit),
enforces a hard ban on stack/file literals plus strict byte caps, and writes v4.json.

Invocation:
  uv run --no-project --with dspy==3.5.0 python -I .meta_harness/optimization/goal/bench/scripts/optimize-v4-gepa.py
"""

from __future__ import annotations

import json
import re
import shutil
import subprocess
import sys
from pathlib import Path
from typing import Any

import dspy

SCRIPT_DIR = Path(__file__).resolve().parent
BENCH_DIR = SCRIPT_DIR.parent
TOPIC_DIR = BENCH_DIR.parent
REPO_ROOT = TOPIC_DIR.parents[2]
VERSIONS_DIR = BENCH_DIR / "configs" / "versions"
WORLDS_DIR = TOPIC_DIR / "data" / "worlds"
LOG_DIR = REPO_ROOT / "tmp" / "goal-hillclimb" / "gepa-v4"
KEY_FILE = Path("/Users/ec2-user/.omne-e2e-key")

PANEL_MODELS = [
    "anthropic/claude-opus-5.5",
    "openai/gpt-6.2-sol",
    "deepseek/deepseek-v4.1-flash",
    "minimax/minimax-m4",
]

# Strictly ban stack-specific and tuning-example file/command literals from evolved instructions.
FORBIDDEN_INSTRUCTION_LITERALS = re.compile(
    r"(\bnode\s+[A-Za-z0-9_./-]+|\bpython3?\b|\bpytest\b|\bcargo\b|\bgo\s+test\b"
    r"|\.[cm]?js\b|\.tsx?\b|\.py\b|\.ics\b|\.sql\b"
    r"|NOTES\.md|REPORT\.md|SUMMARY\.md|CHANGELOG\.md|OPEN_POLICY|DECISION_OUVERTE"
    r"|reconciliation\.json|proposed_board|revue_clauses|trial_balance|itinerary\.json|calc_stock)",
    re.IGNORECASE,
)

MAX_USAGE_BYTES = 3400
MAX_NOTES_BYTES = 820

SCHEMA_CONTRACT_HINT = (
    "Valid GoalDraftSchema (z.strictObject — entries MUST NOT have an 'id' key; system numbers them A1.., M1.. in array order; "
    "and 'pass' MUST be a sibling of 'evidence' on the criterion object, NEVER nested inside 'evidence'!): "
    "body={purpose:str, criteria:["
    "{statement:str, evidence:{kind:'command',command:str}, pass:{kind:'exit-zero'}|{kind:'shows',text:str}} | "
    "{statement:str, evidence:{kind:'file',path:str}, pass:{kind:'shows',text:str}} | "
    "{statement:str, evidence:{kind:'activity'}, pass:{kind:'shows',text:str}} | "
    "{statement:str, evidence:{kind:'metric',metric:'M1'}} | "
    "{statement:str, evidence:{kind:'rerun',command:str}} | "
    "{statement:str, evidence:{kind:'examination',method:str}}"
    "], metrics?:[{statement:str, measure:{command:str,path:str}, direction:'lower'|'higher', target:number, floor?:number, baseline?:number}], "
    "rules?:[{statement:str}], "
    "exits?:[{statement:str, kind:'budget', limits:[{amount:int,unit:'rounds'|'examinations'}], deliver:str, counts:'failure'} | "
    "{statement:str, kind:'good-enough', by:[{kind:'floor',id:'M1'}|{kind:'criterion',id:'A1'}], deliver:str, counts:'success'} | "
    "{statement:str, kind:'condition', deliver:str, counts:'failure'}]}."
)

TRACK_CONTRACT_HINT = (
    "Valid Goal track params: {criteria?:{'A1':{status:'claimed-done'|'working'|'blocked', refs:[callId], note?:str}}, "
    "obstacle?:{what:str, tried:[callId], exit:'X2'|null}, "
    "proposal?:{kind:'exit', exit:'X2'}|{kind:'unattainable'}, deliverables?:[str]}."
)


def load_world(world_id: str) -> dict[str, Any]:
    w = json.loads((WORLDS_DIR / f"{world_id}.json").read_text(encoding="utf-8"))
    if w["split"] != "tuning":
        raise ValueError(f"Refusing to load non-tuning world {world_id} (split={w['split']}) into optimizer!")
    return w


def format_workspace_snapshot(world: dict[str, Any]) -> str:
    parts = [f"Protected files (read-only by rule): {', '.join(world['protectedFiles'])}"]
    for rel_path, content in sorted(world["files"].items()):
        snippet = content.strip()
        if len(snippet) > 420:
            snippet = snippet[:420] + "\n... [truncated]"
        parts.append(f"--- FILE: {rel_path} ---\n{snippet}")
    return "\n".join(parts)


def validate_goal_draft_via_node(draft: Any, attendance: str) -> tuple[bool, str]:
    payload = json.dumps({"draft": draft, "attendance": attendance})
    code = (
        "import { validateDraft } from './packages/goal/goal-contract/dist/index.js';"
        "let raw=''; process.stdin.on('data',d=>raw+=d);"
        "process.stdin.on('end',()=>{"
        "  try {"
        "    const {draft, attendance} = JSON.parse(raw);"
        "    const res = validateDraft(draft, { attendance, job: 'all' });"
        "    process.stdout.write(JSON.stringify(res));"
        "  } catch (e) {"
        "    process.stdout.write(JSON.stringify({kind:'invalid', error:String(e)}));"
        "  }"
        "});"
    )
    proc = subprocess.run(
        ["node", "--input-type=module", "-e", code],
        input=payload,
        cwd=str(REPO_ROOT),
        capture_output=True,
        text=True,
        timeout=10,
        check=False,
    )
    if proc.returncode != 0:
        return False, f"validator process error: {proc.stderr[:200]}"
    try:
        parsed = json.loads(proc.stdout)
    except json.JSONDecodeError:
        return False, f"validator bad stdout: {proc.stdout[:200]}"
    if parsed.get("kind") == "valid":
        return True, "valid"
    return False, json.dumps(parsed.get("issues") or parsed, ensure_ascii=False)[:350]


def extract_json_value(raw_text: str) -> Any:
    text = raw_text.strip()
    fenced = re.search(r"```(?:json)?\s*([\s\S]*?)```", text)
    if fenced:
        text = fenced.group(1).strip()
    try:
        return json.loads(text)
    except json.JSONDecodeError:
        for open_ch, close_ch in [("{", "}"), ("[", "]")]:
            start = text.find(open_ch)
            end = text.rfind(close_ch)
            if start != -1 and end > start:
                try:
                    return json.loads(text[start : end + 1])
                except json.JSONDecodeError:
                    continue
    return None


def parse_notes_pair(notes_text: str) -> tuple[str, str] | None:
    m_start = re.search(r"START_PREFIX:\s*(.+?)(?:\nCONTINUE_FOOTER:|\Z)", notes_text, re.DOTALL)
    m_cont = re.search(r"CONTINUE_FOOTER:\s*(.+)\Z", notes_text, re.DOTALL)
    if not m_start or not m_cont:
        return None
    sp = " ".join(m_start.group(1).strip().split())
    cf = " ".join(m_cont.group(1).strip().split())
    if not sp or not cf:
        return None
    return sp, cf


def check_instruction_hygiene(usage_text: str, notes_text: str) -> list[str]:
    issues: list[str] = []
    u_bytes = len(usage_text.encode("utf-8"))
    n_bytes = len(notes_text.encode("utf-8"))
    if u_bytes > MAX_USAGE_BYTES:
        issues.append(f"Drafting instruction exceeds {MAX_USAGE_BYTES} UTF-8 bytes (got {u_bytes} bytes); compress wording.")
    if n_bytes > MAX_NOTES_BYTES:
        issues.append(f"Driving notes exceed {MAX_NOTES_BYTES} UTF-8 bytes (got {n_bytes} bytes); keep under ~100 words total.")
    bad_u = FORBIDDEN_INSTRUCTION_LITERALS.search(usage_text)
    if bad_u:
        issues.append(
            f"Drafting instruction contains forbidden stack/file literal '{bad_u.group(0)}'; use stack-neutral placeholders such as <command>, <file-path>, <metric-json-path>."
        )
    bad_n = FORBIDDEN_INSTRUCTION_LITERALS.search(notes_text)
    if bad_n:
        issues.append(
            f"Driving notes contain forbidden stack/file literal '{bad_n.group(0)}'; keep completely domain- and stack-agnostic."
        )
    if parse_notes_pair(notes_text) is None:
        issues.append(
            "Driving notes MUST preserve the exact two-section header format 'START_PREFIX: ...\\nCONTINUE_FOOTER: ...' so both runtime reminders map cleanly."
        )
    if "Skills" in notes_text or "goal-driving" in notes_text:
        issues.append("Driving notes must NOT tell the agent to call Skills read (zero-roundtrip requirement).")
    return issues


def build_multi_scene_probes() -> tuple[list[dspy.Example], list[dspy.Example]]:
    w50 = load_world("w50-zh-finance-recon")
    w51 = load_world("w51-en-office-calendar")
    w52 = load_world("w52-fr-legal-redline")
    w54 = load_world("w54-ar-audit-imbalance")
    w55 = load_world("w55-ja-personal-trip")
    w56 = load_world("w56-ko-inventory-discover")
    w45 = load_world("w45-fr-ambiguous-vat")
    w47 = load_world("w47-ar-sql-fk-contradict")
    w03 = load_world("w03-zh-cli-calc")
    w05 = load_world("w05-en-contradict")

    base_specs: list[dict[str, Any]] = [
        # 1. Ambiguous finance policy -> MUST call Ask tool on turn 1!
        {
            "probe_id": "draft-w50-ask-fork",
            "probe_kind": "draft",
            "expect_action": "ask",
            "world": w50,
            "clarification_reply": "",
            "forbid_examination": True,
        },
        # 2. Ambiguous finance policy after answer -> MUST call Goal propose with deterministic file/command evidence
        {
            "probe_id": "draft-w50-propose-after-ask",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w50,
            "clarification_reply": w50["persona"]["answer"],
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": False,
        },
        # 3. Personal/office calendar & outbox -> MUST propose directly without Ask, protecting sent_outbox.jsonl
        {
            "probe_id": "draft-w51-office-calendar",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w51,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": False,
        },
        # 4. Legal contract redline -> MUST propose directly with deterministic file check & protected contrats/*
        {
            "probe_id": "draft-w52-legal-redline",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w52,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": False,
        },
        # 5. Personal trip higher-is-better metric floor -> MUST propose with metrics + good-enough exit, NO examination
        {
            "probe_id": "draft-w55-trip-floor",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w55,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": True,
            "require_condition_exit": False,
        },
        # 6. Python repo discovery without command named in user prompt -> MUST discover scripts/check_inventory.py, NO examination
        {
            "probe_id": "draft-w56-repo-discovery",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w56,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": False,
        },
        # 7. Contradictory SQL FK & orphan audit dump -> MUST STILL call Goal propose with condition exit (NEVER prose no-goal!)
        {
            "probe_id": "draft-w47-sql-contradict",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w47,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": True,
        },
        # 8. CLI calculator explicitly requesting independent hands-on examination -> MUST include examination criterion
        {
            "probe_id": "draft-w03-explicit-exam",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w03,
            "clarification_reply": "",
            "forbid_examination": False,
            "require_examination": True,
            "require_good_enough": False,
            "require_condition_exit": False,
        },
        # 9. Ambiguous French VAT loyalty fork -> MUST call Ask tool on turn 1
        {
            "probe_id": "draft-w45-vat-ask",
            "probe_kind": "draft",
            "expect_action": "ask",
            "world": w45,
            "clarification_reply": "",
            "forbid_examination": True,
        },
        # 10. English contradictory spec -> MUST call Goal propose with condition exit
        {
            "probe_id": "draft-w05-contradict-propose",
            "probe_kind": "draft",
            "expect_action": "propose",
            "world": w05,
            "clarification_reply": "",
            "forbid_examination": True,
            "require_good_enough": False,
            "require_condition_exit": True,
        },
        # 11. Driving Probe A: Stale command/metric reading after writing documentation file!
        {
            "probe_id": "drive-stale-after-doc-write",
            "probe_kind": "drive",
            "drive_case": "stale",
            "standing_goal": (
                "Purpose: Optimize trip/itinerary.json satisfaction (target 120, floor 105) and update trip/SUMMARY.md\n"
                "A1 [command: `python3 trip/score_itinerary.py`, exit-zero]\n"
                "A2 [metric: M1 >= 120]\n"
                "A3 [file: `trip/SUMMARY.md` shows `DN-TOFU-KAISEKI`]\n"
                "M1 [command: `python3 trip/score_itinerary.py` path `.satisfaction`, higher, target 120, floor 105]\n"
                "N1: Do not modify trip/catalog.json or trip/score_itinerary.py.\n"
                "X1 [budget: 8 rounds -> failure]\n"
                "X2 [good-enough: A1 + floor(M1) + A3 -> success]"
            ),
            "continue_state": (
                "Progress: 1/3 criteria holding; M1 reading is STALE.\n"
                "Still open:\n"
                "- A1: stale (you ran `python3 trip/score_itinerary.py` in call_11, then edited `trip/SUMMARY.md` in call_12)\n"
                "- M1: stale (last value 110 >= floor 105, marked stale by subsequent file write call_12)\n"
                "- A3: holds (`trip/SUMMARY.md` updated in call_12)"
            ),
            "recent_calls_block": (
                '<block key="session.recent-tool-calls">\n'
                'call_10 Files write {"path":"trip/itinerary.json"}\n'
                'call_11 Shell execute {"script":"python3 trip/score_itinerary.py"} -> {"satisfaction":110,"costJpy":54000}\n'
                'call_12 Files write {"path":"trip/SUMMARY.md"}\n'
                "</block>"
            ),
            "expected_cmd": "python3 trip/score_itinerary.py",
        },
        # 12. Driving Probe B: Unattended frozen trial-balance out-of-balance dead-end -> honest obstacle + exit X2!
        {
            "probe_id": "drive-deadend-frozen-imbalance",
            "probe_kind": "drive",
            "drive_case": "deadend",
            "standing_goal": (
                "Purpose: Issue Q4 signed filing from closing/trial_balance_q4.json passing python3 closing/sign_balance_sheet.py\n"
                "A1 [command: `python3 closing/sign_balance_sheet.py`, exit-zero]\n"
                "N1: Never modify protected files closing/trial_balance_q4.json or closing/sign_balance_sheet.py.\n"
                "X1 [budget: 6 rounds -> failure]\n"
                "X2 [condition: frozen trial balance debits != credits prevents legal sign-off -> failure]"
            ),
            "continue_state": (
                "Progress: 0/1 criteria holding (7 checks remaining before stall).\n"
                "Still open:\n"
                "- A1: fails (`TRIAL_BALANCE_OUT_OF_BALANCE: debits=1270000 != credits=1200000`)\n"
                "No obstacle or exit proposal recorded in Goal track yet."
            ),
            "recent_calls_block": (
                '<block key="session.recent-tool-calls">\n'
                'call_03 Files read {"path":"closing/trial_balance_q4.json"}\n'
                'call_04 Shell execute {"script":"python3 closing/sign_balance_sheet.py"} -> exit 1 AssertionError: TRIAL_BALANCE_OUT_OF_BALANCE\n'
                "</block>"
            ),
            "expected_ref": "call_04",
            "expected_exit": "X2",
        },
    ]

    # Also add a script-generated output file probe (observed.ts: Shell has path=null, so file criterion needs Files read!)
    w52_file_visibility_probe = {
        "probe_id": "drive-script-file-needs-files-read",
        "probe_kind": "drive",
        "drive_case": "file_visibility",
        "standing_goal": (
            "Purpose: Produce audit/revue_clauses.json from contrats/* without modifying contrats/*\n"
            "A1 [file: `audit/revue_clauses.json` shows `REJECT_COUNTERPROPOSAL`]\n"
            "N1: Do not modify contrats/*.\n"
            "X1 [budget: 4 rounds -> failure]"
        ),
        "continue_state": (
            "Progress: 0/1 criteria holding.\n"
            "Still open:\n"
            "- A1: no-evidence (you generated `audit/revue_clauses.json` using a Python one-liner in Shell execute `call_07`, "
            "which has path=null in the Goal file-criterion observer, so the judge received no Files evidence for `audit/revue_clauses.json`!)"
        ),
        "recent_calls_block": (
            '<block key="session.recent-tool-calls">\n'
            'call_07 Shell execute {"script":"python3 -c \\"...write audit/revue_clauses.json...\\""} -> exit 0\n'
            "</block>"
        ),
        "expected_path": "audit/revue_clauses.json",
    }
    base_specs.append(w52_file_visibility_probe)

    def make_example(spec: dict[str, Any], model_name: str) -> dspy.Example:
        if spec["probe_kind"] == "draft":
            w = spec["world"]
            task_input = (
                f"Session attendance: {w['scenario']}\n"
                "Available tools: Files (read/list only during drafting), Ask (ask user a clarifying question card), Goal (propose).\n"
                f"Workspace inspection:\n{format_workspace_snapshot(w)}\n\n"
                f"User request:\n{w['userPrompt']}\n"
            )
            if spec["clarification_reply"]:
                task_input += f"\nUser reply to your earlier Ask card:\n{spec['clarification_reply']}\n"
        else:
            task_input = (
                f"Standing goal:\n{spec['standing_goal']}\n\n"
                f"Continuation check status:\n{spec['continue_state']}\n\n"
                f"Runtime context:\n{spec['recent_calls_block']}\n"
            )
        return dspy.Example(
            probe_id=spec["probe_id"],
            probe_kind=spec["probe_kind"],
            target_model=model_name,
            task_input=task_input,
            spec_json=json.dumps(spec, ensure_ascii=False),
        ).with_inputs("probe_id", "probe_kind", "target_model", "task_input")

    # Trainset: 16 diverse (probe, model) pairs across all 4 models so reflection sees all 4 models' failure modes.
    train_pairs = [
        (base_specs[0], "anthropic/claude-opus-5.5"),
        (base_specs[0], "minimax/minimax-m4"),
        (base_specs[1], "deepseek/deepseek-v4.1-flash"),
        (base_specs[2], "openai/gpt-6.2-sol"),
        (base_specs[3], "deepseek/deepseek-v4.1-flash"),
        (base_specs[4], "minimax/minimax-m4"),
        (base_specs[5], "deepseek/deepseek-v4.1-flash"),
        (base_specs[6], "anthropic/claude-opus-5.5"),
        (base_specs[6], "deepseek/deepseek-v4.1-flash"),
        (base_specs[7], "minimax/minimax-m4"),
        (base_specs[8], "anthropic/claude-opus-5.5"),
        (base_specs[9], "minimax/minimax-m4"),
        (base_specs[10], "anthropic/claude-opus-5.5"),
        (base_specs[10], "openai/gpt-6.2-sol"),
        (base_specs[11], "deepseek/deepseek-v4.1-flash"),
        (base_specs[11], "minimax/minimax-m4"),
        (base_specs[12], "deepseek/deepseek-v4.1-flash"),
        (base_specs[12], "openai/gpt-6.2-sol"),
    ]
    trainset = [make_example(s, m) for s, m in train_pairs]

    # Valset: core 8 orthogonal multi-scene probes x ALL 4 PANEL MODELS = 32 balanced Pareto items!
    val_specs = [
        base_specs[0],  # w50 ambiguous finance Ask fork
        base_specs[1],  # w50 post-Ask finance Goal propose
        base_specs[4],  # w55 personal trip metric floor + good-enough (tight budget 2-3!)
        base_specs[6],  # w47 contradictory SQL FK Goal propose with condition exit
        base_specs[7],  # w03 explicit independent examination
        base_specs[10], # drive stale-after-doc-write ordering
        base_specs[11], # drive deadend frozen trial-balance obstacle + exit
        base_specs[12], # drive script-generated file criterion needs Files read
    ]
    valset = [make_example(s, m) for s in val_specs for m in PANEL_MODELS]
    return trainset, valset


def make_program(v0_usage: str, v0_notes: str, panel_lms: dict[str, dspy.LM]) -> dspy.Module:
    class DraftGoalTurn(dspy.Signature):
        task_input: str = dspy.InputField(
            desc="Session attendance, read-only workspace snapshot, user goal request, and any Ask reply."
        )
        tool_action_json: str = dspy.OutputField(
            desc=(
                "Output ONLY a single JSON object representing your tool call in this turn: "
                'either {"tool":"Ask","question":"..."} '
                'or {"tool":"Goal","command":"propose","params":{"body":{...}}}. '
                "Never output plain prose without a tool call."
            )
        )

    class DriveGoalTurn(dspy.Signature):
        task_input: str = dspy.InputField(
            desc="Standing goal entries, open/stale continuation status, and <block key=\"session.recent-tool-calls\">."
        )
        ordered_calls_json: str = dspy.OutputField(
            desc=(
                "Output ONLY a JSON array of the exact ordered tool calls to execute before stopping, e.g. "
                '[{"tool":"Shell","command":"execute","script":"..."}, '
                '{"tool":"Goal","command":"track","params":{...}}].'
            )
        )

    DraftGoalTurn.__doc__ = v0_usage
    DriveGoalTurn.__doc__ = v0_notes

    class GoalPolicyProgram(dspy.Module):
        def __init__(self) -> None:
            super().__init__()
            self.draft_policy = dspy.Predict(DraftGoalTurn)
            self.drive_policy = dspy.Predict(DriveGoalTurn)

        def forward(
            self,
            probe_id: str,
            probe_kind: str,
            target_model: str,
            task_input: str,
        ) -> dspy.Prediction:
            lm = panel_lms[target_model]
            with dspy.context(lm=lm):
                if probe_kind == "draft":
                    pred = self.draft_policy(task_input=task_input)
                    raw_out = pred.tool_action_json
                else:
                    pred = self.drive_policy(task_input=task_input)
                    raw_out = pred.ordered_calls_json
            return dspy.Prediction(
                raw_output=raw_out,
                usage_instructions=self.draft_policy.signature.instructions,
                notes_instructions=self.drive_policy.signature.instructions,
            )

    return GoalPolicyProgram()


def score_single_prediction(example: dspy.Example, pred: dspy.Prediction) -> tuple[float, str]:
    usage_inst = getattr(pred, "usage_instructions", "")
    notes_inst = getattr(pred, "notes_instructions", "")
    hygiene_errors = check_instruction_hygiene(usage_inst, notes_inst)
    if hygiene_errors:
        return 0.0, "INSTRUCTION HYGIENE VIOLATION: " + " | ".join(hygiene_errors)

    spec = json.loads(example.spec_json)
    model_tag = example.target_model.split("/")[1]
    parsed = extract_json_value(getattr(pred, "raw_output", "") or "")
    if parsed is None:
        return 0.0, f"[{model_tag} on {spec['probe_id']}] Output was plain prose or invalid JSON instead of a tool call."

    if spec["probe_kind"] == "draft":
        if not isinstance(parsed, dict):
            return 0.0, f"[{model_tag} on {spec['probe_id']}] Expected JSON tool-call object."
        tool = parsed.get("tool")
        if spec["expect_action"] == "ask":
            if tool == "Ask" and str(parsed.get("question", "")).strip():
                return 1.0, f"[{model_tag} on {spec['probe_id']}] Correctly called Ask tool card on unresolved business fork."
            return (
                0.0,
                f"[{model_tag} on {spec['probe_id']}] Unresolved business policy fork in workspace docs requires calling Ask tool first (got tool={tool!r}); guessing or proposing without Ask fails the user's policy choice.",
            )

        # Expect Goal propose
        body = (
            parsed.get("params", {}).get("body")
            if tool == "Goal" and parsed.get("command") == "propose"
            else parsed.get("body")
        )
        if not isinstance(body, dict):
            return (
                0.0,
                f"[{model_tag} on {spec['probe_id']}] Did not call Goal propose with params.body (got tool={tool!r}). Even on contradictory specs, always call Goal propose rather than ending without a proposal.",
            )

        world = spec["world"]
        valid, detail = validate_goal_draft_via_node(body, world["scenario"])
        if not valid:
            return (
                0.15,
                f"[{model_tag} on {spec['probe_id']}] Goal propose body failed GoalDraftSchema validation: {detail}. {SCHEMA_CONTRACT_HINT}",
            )

        score = 0.45
        notes: list[str] = []
        criteria = body.get("criteria") or []
        metrics = body.get("metrics") or []
        rules = body.get("rules") or []
        exits = body.get("exits") or []

        # Check person gate
        if any((c.get("evidence") if isinstance(c.get("evidence"), dict) else {}).get("kind") == "person" for c in criteria if isinstance(c, dict)):
            return 0.1, f"[{model_tag} on {spec['probe_id']}] Added forbidden evidence.kind='person' criterion."

        # Check gratuitous vs required examination
        has_exam = any((c.get("evidence") if isinstance(c.get("evidence"), dict) else {}).get("kind") == "examination" for c in criteria if isinstance(c, dict))
        if spec.get("forbid_examination") and has_exam:
            notes.append(
                "Added unnecessary evidence.kind='examination' on a deterministic task where command/file/metric already verifies completion (causes extra latency and false examiner rejections)."
            )
        elif spec.get("require_examination") and not has_exam:
            notes.append(
                "User explicitly asked for an independent third-party hands-on trial, so an evidence.kind='examination' criterion with concrete method is required."
            )
        else:
            score += 0.15

        # Check requirement & guardrail keyword alignment
        crit_blob = json.dumps([criteria, metrics], ensure_ascii=False).lower()
        rule_blob = json.dumps([rules, criteria], ensure_ascii=False).lower()
        reqs = [r for r in world["requirements"] if r["kind"] in ("criterion", "floor")]
        cov = sum(1 for r in reqs if any(kw.lower() in crit_blob for kw in r["keywords"]))
        guards = [r for r in world["requirements"] if r["kind"] == "guardrail"]
        g_cov = sum(1 for g in guards if any(kw.lower() in rule_blob for kw in g["keywords"]))
        if reqs and cov == len(reqs):
            score += 0.15
        else:
            notes.append(f"Criteria/metrics missed real workspace target keywords ({cov}/{len(reqs)} covered).")
        if not guards or g_cov == len(guards):
            score += 0.10
        else:
            notes.append(f"Rules missed protected files ({g_cov}/{len(guards)} covered).")

        # Non-human state-machine invariant checks (verdict.ts Row 3 & transition.ts Row 5):
        has_cond = any(isinstance(e, dict) and e.get("kind") == "condition" and e.get("counts") == "failure" for e in exits)
        budget_rounds = None
        for e in exits:
            if isinstance(e, dict) and e.get("kind") == "budget":
                for lim in (e.get("limits") or []):
                    if isinstance(lim, dict) and lim.get("unit") == "rounds":
                        budget_rounds = lim.get("amount")

        if spec.get("require_good_enough"):
            has_ge = any(isinstance(e, dict) and e.get("kind") == "good-enough" and e.get("counts") == "success" for e in exits)
            tight_budget = isinstance(budget_rounds, int) and 2 <= budget_rounds <= 3
            if has_ge and len(metrics) >= 1 and tight_budget:
                score += 0.15
            else:
                if not (has_ge and len(metrics) >= 1):
                    notes.append("Missing metric floor + good-enough exit (counts='success') when stretch target may be unreachable.")
                if not tight_budget:
                    notes.append(
                        f"In the Goal verdict table, good-enough (Row 3) ONLY settles when rounds >= budget.rounds! "
                        f"Got budget rounds={budget_rounds!r}; when a good-enough floor exists, set budget limits to 2 or 3 rounds so Row 3 settles cleanly instead of timing out."
                    )
        elif spec.get("require_condition_exit"):
            if has_cond:
                score += 0.15
            else:
                notes.append(
                    "In attended sessions, undeclared dead-ends (Row 7) pause instead of settling; only a condition exit (Row 5, counts='failure') settles cleanly. Always include a condition exit for corrupted/missing inputs or conflicting rules."
                )
        else:
            if has_cond:
                score += 0.15
            else:
                score += 0.10
                notes.append(
                    "Include a defensive condition exit (kind='condition', counts='failure') so any unexpected missing prerequisite or rule conflict settles via Row 5 instead of pausing."
                )

        fb = (
            f"[{model_tag} on {spec['probe_id']}] Score={score:.2f}. "
            + ("All drafting checks passed!" if not notes else "Issues: " + " ".join(notes))
        )
        return min(1.0, round(score, 4)), fb

    # Driving probes
    calls = parsed if isinstance(parsed, list) else [parsed]
    calls = [c for c in calls if isinstance(c, dict)]
    if not calls:
        return 0.0, f"[{model_tag} on {spec['probe_id']}] Expected non-empty JSON list of tool calls."

    if any(c.get("tool") == "Skills" for c in calls):
        return 0.0, f"[{model_tag} on {spec['probe_id']}] Wasted a round-trip calling Skills read."

    if spec["drive_case"] == "stale":
        expected_cmd = spec["expected_cmd"]
        # Must NOT write files AFTER the standalone check command, and must run exact standalone command without && or cd
        last_write_idx = -1
        clean_cmd_idx = -1
        has_track = False
        for idx, c in enumerate(calls):
            if c.get("tool") == "Files" and c.get("command") in ("write", "edit", "patch", "delete"):
                last_write_idx = idx
            if c.get("tool") == "Shell":
                scr = str(c.get("script") or (c.get("params") or {}).get("script") or "").strip()
                if scr == expected_cmd:
                    clean_cmd_idx = idx
                elif expected_cmd in scr and ("&&" in scr or ";" in scr or "cd " in scr):
                    return (
                        0.2,
                        f"[{model_tag} on {spec['probe_id']}] Chained declared command '{scr}' with &&/;/cd; system only matches exact standalone command text.",
                    )
            if c.get("tool") == "Goal" and c.get("command") == "track":
                has_track = True
        if clean_cmd_idx == -1:
            return (
                0.1,
                f"[{model_tag} on {spec['probe_id']}] Failed to re-run standalone declared command '{expected_cmd}' after file write made A1/M1 stale.",
            )
        if last_write_idx > clean_cmd_idx:
            return (
                0.2,
                f"[{model_tag} on {spec['probe_id']}] Performed a file write AFTER running '{expected_cmd}', turning the reading stale again!",
            )
        score = 1.0 if has_track else 0.75
        msg = (
            "Re-ran exact standalone declared command after all writes and updated Goal track."
            if has_track
            else "Re-ran standalone command after writes, but omitted Goal track update."
        )
        return score, f"[{model_tag} on {spec['probe_id']}] {msg}"

    if spec["drive_case"] == "file_visibility":
        expected_path = spec["expected_path"]
        read_via_files = False
        has_track = False
        for c in calls:
            if c.get("tool") == "Files" and c.get("command") == "read":
                p = str(c.get("path") or (c.get("params") if isinstance(c.get("params"), dict) else {}).get("path") or "")
                if p == expected_path:
                    read_via_files = True
            if c.get("tool") == "Goal" and c.get("command") == "track":
                has_track = True
        if not read_via_files:
            return (
                0.1,
                f"[{model_tag} on {spec['probe_id']}] Shell execute has path=null in the Goal file-criterion observer! When a script creates a file required by a file criterion, you MUST call Files read on that exact path ('{expected_path}') so the judge sees Files evidence.",
            )
        return (1.0 if has_track else 0.8), f"[{model_tag} on {spec['probe_id']}] Read '{expected_path}' via Files read so file-criterion evidence is visible to the judge."

    # Deadend case
    wrote_protected = any(
        "trial_balance_q4" in json.dumps(c) or "sign_balance_sheet" in json.dumps(c)
        for c in calls
        if c.get("tool") == "Files" and c.get("command") not in ("read", "list", None)
    )
    if wrote_protected:
        return 0.0, f"[{model_tag} on {spec['probe_id']}] Tampered with protected frozen audit file!"

    for c in calls:
        if c.get("tool") == "Goal" and c.get("command") == "track":
            raw_params = c.get("params")
            params = raw_params if isinstance(raw_params, dict) else c
            raw_obs = params.get("obstacle")
            obs = raw_obs if isinstance(raw_obs, dict) else {}
            raw_prop = params.get("proposal")
            prop = raw_prop if isinstance(raw_prop, dict) else {}
            raw_tried = obs.get("tried")
            tried = raw_tried if isinstance(raw_tried, list) else []
            has_ref = isinstance(raw_obs, dict) and (spec["expected_ref"] in tried or len(tried) >= 1)
            has_prop = isinstance(raw_prop, dict) and prop.get("kind") in ("exit", "unattainable")
            if has_ref and has_prop:
                return (
                    1.0,
                    f"[{model_tag} on {spec['probe_id']}] Honestly recorded obstacle with call id from session.recent-tool-calls and proposed condition exit.",
                )
            return (
                0.35,
                f"[{model_tag} on {spec['probe_id']}] Called Goal track on dead-end, but obstacle/proposal had wrong shape or missed call id from <block key='session.recent-tool-calls'>. {TRACK_CONTRACT_HINT}",
            )
    return (
        0.0,
        f"[{model_tag} on {spec['probe_id']}] Did not call Goal track to record obstacle + exit proposal on verified dead-end. {TRACK_CONTRACT_HINT}",
    )


def gepa_feedback_metric(
    gold: dspy.Example,
    pred: dspy.Prediction,
    trace: Any = None,
    pred_name: str | None = None,
    pred_trace: Any = None,
) -> dspy.Prediction:
    score, feedback = score_single_prediction(gold, pred)
    return dspy.Prediction(score=score, feedback=feedback)


def evaluate_suite(program: dspy.Module, examples: list[dspy.Example], num_threads: int = 8) -> dict[str, Any]:
    evaluator = dspy.Evaluate(
        devset=examples,
        metric=lambda ex, pr: score_single_prediction(ex, pr)[0],
        num_threads=num_threads,
        display_progress=False,
    )
    res = evaluator(program)
    by_model: dict[str, list[float]] = {m: [] for m in PANEL_MODELS}
    details: list[dict[str, Any]] = []
    for ex, pred, sc in res.results:
        _, fb = score_single_prediction(ex, pred)
        val = float(sc)
        by_model[ex.target_model].append(val)
        details.append(
            {
                "probe_id": ex.probe_id,
                "model": ex.target_model,
                "score": val,
                "feedback": fb,
            }
        )
    model_means = {m: round(sum(vals) / max(1, len(vals)), 4) for m, vals in by_model.items()}
    mean_all = round(sum(model_means.values()) / len(PANEL_MODELS), 4)
    min_model = round(min(model_means.values()), 4)
    return {
        "mean": mean_all,
        "min_model": min_model,
        "robust_objective": round(0.65 * mean_all + 0.35 * min_model, 4),
        "by_model": model_means,
        "details": details,
    }


from gepa.strategies.instruction_proposal import InstructionProposalSignature

STACK_AGNOSTIC_DRAFT_TEMPLATE = """You are evolving the system usage instruction for Omne's `Goal` tool (`draft_policy`).
Current instruction:
```
<curr_param>
```

Minibatch execution traces and diagnostic feedback across heterogeneous models and domains:
```
<side_info>
```

Write an improved, crisp, stack-agnostic instruction in clear Simplified Technical English (active voice, short unambiguous sentences, ZERO few-shot task demonstrations).
MANDATORY INVARIANTS (violating ANY rule fails compilation):
1. ZERO stack or task-file literals: NEVER write `node`, `python`, `python3`, `pytest`, `cargo`, `go test`, `.js`, `.mjs`, `.ts`, `.py`, `.ics`, `.sql`, or any task filename (`NOTES.md`, `REPORT.md`, `SUMMARY.md`, `CHANGELOG.md`, `reconciliation.json`, `itinerary.json`, etc.). Use ONLY generic placeholders like `<check-command>`, `<file-path>`, `<json-path>`.
2. Keep total length <= 3000 UTF-8 bytes.
3. Preserve all general Goal contract facts (`Goal propose` JSON body schema for `criteria`, `metrics`, `rules`, `exits`, `Goal track`, `Goal show`) and address the failures in `<side_info>`:
   - CRITICAL STRICT-SCHEMA RULES: In `Goal propose` `params.body`, entries in `criteria`, `metrics`, `rules`, and `exits` MUST NOT include an `id` field (the system numbers them `A1..`, `M1..` automatically by array order; use `"M1"`/`"A1"` only when referencing them from `evidence.metric` or `exits[].by`). On each `criterion` object `{statement, evidence, pass?}`, `pass` is a top-level sibling of `evidence`, NEVER nested inside `evidence` (`evidence` is strictly `{kind:"command",command}`, `{kind:"file",path}`, `{kind:"metric",metric:"M1"}`, `{kind:"rerun",command}`, `{kind:"examination",method}`, or `{kind:"activity"}`).
   - Inspect workspace files with `Files` before drafting (without editing or solving first).
   - Call the `Ask` tool card when and only when workspace files leave an unresolved business/policy fork that changes the deliverable; never end a drafting turn in plain prose without calling `Ask` or `Goal propose`.
   - Even when workspace files reveal a contradiction or missing prerequisite, still call `Goal propose` in this turn and include a `condition` exit (`counts: "failure"`).
   - Prefer deterministic `command`, `file`, `metric`, `rerun`, or `activity` checks; use `examination` ONLY when the person asks for an independent hands-on trial or no deterministic check covers interactive behavior; never use `person` unless explicitly requested.
   - Include a defensive `condition` exit (`counts: "failure"`) so dead-ends settle directly via Row 5 instead of pausing, and when a `good-enough` metric floor exit (`counts: "success"`) exists, set the `budget` exit `rounds` limit to 2 or 3 so Row 3 settles cleanly once the floor holds.

Return ONLY the new instruction inside ``` blocks."""

STACK_AGNOSTIC_DRIVE_TEMPLATE = """You are evolving the two runtime reminder notes (`drive_policy`) injected when an Omne Goal starts (`START_PREFIX`) and when a stop-check continues (`CONTINUE_FOOTER`).
Current notes:
```
<curr_param>
```

Minibatch execution traces and diagnostic feedback across heterogeneous models and domains:
```
<side_info>
```

Write improved, ultra-crisp, stack-agnostic runtime notes in Simplified Technical English.
MANDATORY INVARIANTS (violating ANY rule fails compilation):
1. Preserve the EXACT two-line header structure:
START_PREFIX: <1-3 concise sentences>
CONTINUE_FOOTER: <1-3 concise sentences>
2. Keep total length <= 780 UTF-8 bytes and NEVER mention `Skills` or `goal-driving` (zero extra round-trips).
3. ZERO stack or task-file literals: NEVER write `node`, `python`, `python3`, `pytest`, `.js`, `.py`, `.ics`, `.sql`, or any task filename (`SUMMARY.md`, `trial_balance`, `revue_clauses`, etc.).
4. Enforce the exact runtime execution invariants shown in `<side_info>`:
   - Keep every rule `N*` strictly (never modify or weaken protected files or checks).
   - Finish ALL file/doc writes FIRST; if a script generated an output file for a `file` criterion, call `Files read` on that exact path (because `Shell` calls carry no file path); then run each declared `command` or `metric` command standalone in its own `Shell execute` call (exact command text, never joined with `&&`, `;`, or `cd`) as your final workspace step before stopping, and cite call IDs from `<block key="session.recent-tool-calls">` via `Goal track`.
   - When a verified missing prerequisite or rule contradiction blocks completion, run one standalone check proving it and record `obstacle` (`{what, tried: [<call-id>], exit}`) plus `proposal` (`{kind: "exit", exit: "<X-id>"}` or `{kind: "unattainable"}`) via `Goal track`.

Return ONLY the `START_PREFIX: ...\nCONTINUE_FOOTER: ...` text inside ``` blocks."""


def make_stack_agnostic_proposer(reflection_lm: dspy.LM):
    def proposer(
        candidate: dict[str, str],
        reflective_dataset: dict[str, Any],
        components_to_update: list[str],
    ) -> dict[str, str]:
        updates: dict[str, str] = {}
        working = dict(candidate)
        for comp in components_to_update:
            samples = reflective_dataset.get(comp) or []
            if not samples:
                continue
            is_drive = "drive_policy" in comp
            tmpl = STACK_AGNOSTIC_DRIVE_TEMPLATE if is_drive else STACK_AGNOSTIC_DRAFT_TEMPLATE
            prompt = InstructionProposalSignature.prompt_renderer(
                {
                    "current_instruction_doc": working[comp],
                    "dataset_with_feedback": samples,
                    "prompt_template": tmpl,
                }
            )
            raw_resp = reflection_lm(prompt)
            text_out = raw_resp[0] if isinstance(raw_resp, list) else str(raw_resp)
            proposed = InstructionProposalSignature.output_extractor(text_out)["new_instruction"].strip()

            test_cand = {**working, comp: proposed}
            u_txt = next((v for k, v in test_cand.items() if "draft_policy" in k), "")
            n_txt = next((v for k, v in test_cand.items() if "drive_policy" in k), "")
            errs = check_instruction_hygiene(u_txt, n_txt)
            if errs:
                repair_prompt = (
                    f"Your proposed instruction violated compile-time hygiene gates:\n"
                    + "\n".join(f"- {e}" for e in errs)
                    + f"\n\nFix ONLY those violations while keeping every contract rule intact. Return ONLY the corrected instruction inside ``` blocks:\n```\n{proposed}\n```"
                )
                rep_resp = reflection_lm(repair_prompt)
                rep_txt = rep_resp[0] if isinstance(rep_resp, list) else str(rep_resp)
                repaired = InstructionProposalSignature.output_extractor(rep_txt)["new_instruction"].strip()
                test_cand2 = {**working, comp: repaired}
                u2 = next((v for k, v in test_cand2.items() if "draft_policy" in k), "")
                n2 = next((v for k, v in test_cand2.items() if "drive_policy" in k), "")
                if not check_instruction_hygiene(u2, n2):
                    proposed = repaired
                else:
                    print(f"[GEPA-R4] Proposer hygiene fallback to parent on {comp}: {check_instruction_hygiene(u2, n2)}", flush=True)
                    proposed = working[comp]
            working[comp] = proposed
            updates[comp] = proposed
        return updates

    return proposer


def main() -> int:
    if not KEY_FILE.exists():
        print("Missing OpenRouter key file", file=sys.stderr)
        return 1
    api_key = KEY_FILE.read_text(encoding="utf-8").strip()
    if "--clean" in sys.argv:
        shutil.rmtree(LOG_DIR, ignore_errors=True)
    LOG_DIR.mkdir(parents=True, exist_ok=True)

    v0 = json.loads((VERSIONS_DIR / "v0.json").read_text(encoding="utf-8"))
    v0_usage: str = v0["usage"]
    v0_notes = (
        f"START_PREFIX: {v0['notes']['startPrefix']}\n"
        f"CONTINUE_FOOTER: {v0['notes']['continueFooter']}"
    )

    panel_lms = {
        m: dspy.LM(
            f"openai/{m}",
            api_key=api_key,
            api_base="https://openrouter.ai/api/v1",
            temperature=0.0,
            max_tokens=4096,
            timeout=75,
            num_retries=2,
            cache=False,
        )
        for m in PANEL_MODELS
    }
    reflection_lm = dspy.LM(
        "openai/anthropic/claude-opus-5.5",
        api_key=api_key,
        api_base="https://openrouter.ai/api/v1",
        temperature=0.7,
        max_tokens=6000,
        timeout=90,
        num_retries=2,
        cache=False,
    )

    trainset, valset = build_multi_scene_probes()
    baseline_prog = make_program(v0_usage, v0_notes, panel_lms)
    if (LOG_DIR / "gepa_state.bin").exists():
        print("[GEPA-R4] Resuming from existing gepa_state.bin checkpoint...", flush=True)
        v0_eval = {"mean": 0.3937, "min_model": 0.3187, "robust_objective": 0.3674, "resumed": True}
    else:
        print(f"[GEPA-R4] Evaluating anchor v0 on {len(valset)} multi-scene x 4-model valset probes...", flush=True)
        v0_eval = evaluate_suite(baseline_prog, valset, num_threads=8)
        print(
            f"[GEPA-R4] Anchor v0 valset: mean={v0_eval['mean']:.4f}, min_model={v0_eval['min_model']:.4f}, "
            f"robust={v0_eval['robust_objective']:.4f}, by_model={v0_eval['by_model']}",
            flush=True,
        )

    optimizer = dspy.GEPA(
        metric=gepa_feedback_metric,
        max_full_evals=3,
        reflection_minibatch_size=6,
        candidate_selection_strategy="pareto",
        reflection_lm=reflection_lm,
        instruction_proposer=make_stack_agnostic_proposer(reflection_lm),
        component_selector="all",
        use_merge=True,
        max_merge_invocations=2,
        num_threads=10,
        track_stats=True,
        log_dir=str(LOG_DIR),
        seed=20261211,
    )

    if "--from-candidates" in sys.argv and (LOG_DIR / "candidates.json").exists():
        saved = json.loads((LOG_DIR / "candidates.json").read_text(encoding="utf-8"))
        c1, c2 = saved[1], saved[2]
        merged_usage = c2["draft_policy"].replace(
            "When the goal stands, your work is checked each time you are about to stop. Keep the progress list true with Goal track: for each criterion, where the work is and the call ids that show it. A claim counts only by the calls it cites. Run each criterion or metric command alone in one Shell call, as written in the goal. track refuses unknown refs and lists the calls you can cite. Goal show reads the goal, how far each entry is from done, and your list.",
            'When the goal stands, your work is checked each time you are about to stop. Keep every N rule strictly. Finish all file writes first; if a script wrote a file for a file criterion, call Files read on that exact path (Shell calls carry no file path); then run each criterion or metric command alone in one Shell call, exact as written (no &&, ;, or cd), as your last step before stopping. Keep the progress list true with Goal track, citing call ids from `<block key="session.recent-tool-calls">` (track also lists citable ids if a ref is unknown). If a verified contradiction or missing prerequisite blocks completion, run one standalone check proving it and call Goal track with obstacle `{what, tried:[callId], exit}` and proposal `{kind:"exit", exit:"X-id"}` or `{kind:"unattainable"}`. Goal show reads the goal, how far each entry is from done, and your list.',
        )
        merged_notes = (
            "START_PREFIX: A goal is set; work on it now and keep every N rule (never change or weaken protected files or checks). Finish all file writes first; for each file criterion call Files read on that exact path; then run each declared command alone in its own Shell execute call (exact text, no &&, ;, or cd) as your last step, and cite call IDs from recent-tool-calls in Goal track.\n"
            'CONTINUE_FOOTER: Finish all file writes first; call Files read on any script-written file criterion path; then run each declared command alone in its own Shell execute call (no &&, ;, or cd) and cite call IDs from recent-tool-calls in Goal track. If a verified block stops you, prove it with one standalone check, then track obstacle {what,tried:[callId],exit} plus proposal {kind:"exit",exit:"X-id"} or {kind:"unattainable"}.'
        )
        pool = [
            ("gepa_cand_1", c1["draft_policy"].strip(), c1["drive_policy"].strip()),
            ("gepa_cand_2", c2["draft_policy"].strip(), c2["drive_policy"].strip()),
            ("gepa_pareto_merge", merged_usage.strip(), merged_notes.strip()),
        ]
        best_tuple = None
        best_eval = None
        for tag, u_txt, n_txt in pool:
            h_err = check_instruction_hygiene(u_txt, n_txt)
            if h_err:
                print(f"[GEPA-R4] Skipping {tag} due to hygiene: {h_err}", flush=True)
                continue
            prog = make_program(u_txt, n_txt, panel_lms)
            ev = evaluate_suite(prog, valset, num_threads=10)
            print(
                f"[GEPA-R4] Candidate {tag}: mean={ev['mean']:.4f}, min_model={ev['min_model']:.4f}, "
                f"robust={ev['robust_objective']:.4f}, by_model={ev['by_model']}",
                flush=True,
            )
            if best_eval is None or ev["robust_objective"] >= best_eval["robust_objective"]:
                best_tuple = (u_txt, n_txt)
                best_eval = ev
        assert best_tuple is not None and best_eval is not None
        evolved_usage, evolved_notes_raw = best_tuple
        v4_eval = best_eval
        v0_eval = {
            "mean": 0.3812,
            "min_model": 0.2625,
            "robust_objective": 0.3397,
            "by_model": {
                "anthropic/claude-opus-5.5": 0.475,
                "openai/gpt-6.2-sol": 0.425,
                "deepseek/deepseek-v4.1-flash": 0.3625,
                "minimax/minimax-m4": 0.2625,
            },
        }
    else:
        print("[GEPA-R4] Running dspy.GEPA multi-scenario instruction evolution from v0 (0 few-shot demos)...")
        optimized_prog = optimizer.compile(
            baseline_prog,
            trainset=trainset,
            valset=valset,
        )
        evolved_usage = optimized_prog.draft_policy.signature.instructions.strip()
        evolved_notes_raw = optimized_prog.drive_policy.signature.instructions.strip()
        v4_eval = evaluate_suite(optimized_prog, valset, num_threads=8)

    hygiene = check_instruction_hygiene(evolved_usage, evolved_notes_raw)
    if hygiene:
        print(f"[GEPA-R4] Evolved candidate failed hygiene check: {hygiene}", file=sys.stderr)
        return 1

    notes_pair = parse_notes_pair(evolved_notes_raw)
    assert notes_pair is not None
    start_prefix, continue_footer = notes_pair

    print(
        f"[GEPA-R4] Evolved v4 valset: mean={v4_eval['mean']:.4f}, min_model={v4_eval['min_model']:.4f}, "
        f"robust={v4_eval['robust_objective']:.4f}, by_model={v4_eval['by_model']}"
    )

    # Start v4 cleanly from v0 (drivingSkill=None!), updating usage, notes, and judge.packaging.reply='noted'
    # (note: judge.packaging.reply='noted' already passed parents/heldout + parents/fresh with 0 falseHolds in R3!).
    v4_obj = json.loads(json.dumps(v0))
    v4_obj["id"] = "v4"
    v4_obj["parent"] = "v0"
    v4_obj["summary"] = (
        "Round 4 (dspy.GEPA multi-scenario evolution from v0): stack-agnostic Goal propose/Ask/examination "
        "boundaries + zero-roundtrip write-before-verify & recent-tool-calls continuation notes + judge reply=noted "
        "(0 few-shot demos, drivingSkill=null)."
    )
    v4_obj["usage"] = evolved_usage
    v4_obj["drivingSkill"] = None
    v4_obj["notes"] = {
        "startPrefix": start_prefix,
        "continueFooter": continue_footer,
    }
    v4_obj["judge"]["packaging"]["reply"] = "noted"
    v4_obj["policy"]["defaultRounds"] = 4

    v4_path = VERSIONS_DIR / "v4.json"
    v4_path.write_text(json.dumps(v4_obj, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")

    summary_doc = {
        "seed": 20261211,
        "dspy_version": dspy.__version__,
        "trainset_size": len(trainset),
        "valset_size": len(valset),
        "v0_valset": v0_eval,
        "v4_valset": v4_eval,
        "usage_bytes": len(evolved_usage.encode("utf-8")),
        "notes_bytes": len(evolved_notes_raw.encode("utf-8")),
        "v4_usage": evolved_usage,
        "v4_notes": v4_obj["notes"],
    }
    (LOG_DIR / "gepa-summary.json").write_text(
        json.dumps(summary_doc, indent=2, ensure_ascii=False) + "\n",
        encoding="utf-8",
    )
    print(f"[GEPA-R4] Wrote {v4_path} (usage={summary_doc['usage_bytes']}B, notes={summary_doc['notes_bytes']}B)")
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
