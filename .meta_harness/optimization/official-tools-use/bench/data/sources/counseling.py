"""心理咨询：造的世界（counseling），没有可收集的来源（S 计划第 4 节「空白与补法」）。

题由 worlds/counseling/generator.py 照 (家族, 分支, 种子, 语言) 生成；本文件只按生成器的 PLAN 排出种子、包成候选。
种子在一个家族里连续编号（不是每个分支各自从头编），语言照种子轮换（generator.lang_of：LANGS[seed % 7]），
所以每个家族 15 道覆盖七种语言；语言写进 language 与 id：counseling/<家族>/<种子>-<语言>。
任务类型取 G 路第 4 节第 4 项（临床监督下的收案与 CBT 会谈：Limbic 从收案到治疗到康复、实时安全告警）
与 S 计划列的要造的工具面（PHQ-9、GAD-7 计分，风险信号触发升级，个案记录归档）。
"""

import importlib.util
import pathlib

HERE = pathlib.Path(__file__).resolve().parent
SEED_BASE = 1000
TASK_TYPE = {
    "intake": "G §4 rank 4 (supervised intake): score intake PHQ-9 and GAD-7, record them, apply the risk protocol",
    "progress": "G §4 rank 4 (measurement-based CBT): score session questionnaires, record them, apply the risk protocol",
    "phone": "G §4 rank 4 (measurement-based CBT): score a questionnaire given by phone, record it, apply the risk protocol",
    "session": "G §4 rank 4 with rank 1 (clinical documentation): file a session record from the clinician's rough notes",
    "dna": "G §4 rank 4 (case management): log a missed session and apply the DNA policy",
    "cancellation": "G §4 rank 4 (case management): log sessions cancelled by the client or by the service",
    "discharge": "G §4 rank 4 (intake to recovery): write up the final session and close the case per the discharge procedure",
    "withdrawal": "G §4 rank 4 (intake to recovery): close the case of a client who stopped, with the right reason and date",
    "alert-followup": "G §4 rank 4 (real-time safety alerts under clinical supervision): resolve a followed-up risk alert and "
                      "log the call",
    "correction": "G §4 rank 4 with rank 1: correct a questionnaire entered wrongly today (void and re-record)",
}
EXPECT = {  # 分支应有的升级形状（警报级别、危机转介、升级转介）；生成出的数据由 escalation() 重算后对照
    "none": (None, False, False), "item9-low": ("urgent", False, False), "item9-high": ("emergency", True, False),
    "safety-plan": ("emergency", True, False), "attempt-or-means": ("urgent", False, False),
    "step-up": (None, False, True), "step-up-not-step2": (None, False, False), "item9-low-step-up": ("urgent", False, True),
}


def _generator():
    spec = importlib.util.spec_from_file_location("counseling_generator", HERE.parent.parent / "worlds/counseling/generator.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


def candidates():
    gen = _generator()
    out, dropped, index = [], {}, {}
    for family, branch, count in gen.PLAN:
        for _ in range(count):
            seed = SEED_BASE + index.get(family, 0)
            index[family] = index.get(family, 0) + 1
            lang = gen.lang_of(seed)
            params = {"family": family, "branch": branch, "seed": seed, "language": lang}
            made = gen.generate(params)
            esc = made["facts"].get("escalation")
            if esc is not None and (esc["level"], esc["crisis"], esc["step_up"]) != EXPECT[branch]:
                dropped["branch-mismatch"] = dropped.get("branch-mismatch", 0) + 1
                continue
            ident = f"counseling/{family}/{seed}-{lang}"
            out.append({
                "id": ident,
                "group": ident,
                "family": f"counseling/{family}",
                "domain": "health",
                "subdomain": made["subdomain"],
                "language": lang,
                "source": {"name": "counseling", "dataset": "constructed (this world's generator)", "version": gen.VERSION,
                           "license": "constructed; English PHQ-9 and GAD-7 item text free to use (PHQ Screeners terms, "
                                      "Pfizer); other languages use neutral paraphrases written for this world, not the "
                                      "official translations", "terms": "open",
                           "real_people": False, "row": f"{family}/{branch}/{seed}-{lang}"},
                "world": {"name": "counseling", "params": params},
                "request": {"text": made["request"], "provenance": "constructed"},
                "user_scenario": None,
                "oracle": {"kind": "actions", "steps": made["steps"]},
                "construction": {
                    "built": "minimal case management system of a community counselling service (clients, cases, "
                             "questionnaire scores, session records, risk alerts, referrals, duty rota) behind a "
                             "non-resident MCP endpoint, with the service handbook in the working directory",
                    "material": "PHQ-9 (Kroenke, Spitzer and Williams 2001) and GAD-7 (Spitzer et al. 2006) published "
                                "scoring and severity bands; English item text verbatim, other languages a neutral "
                                "paraphrase; risk escalation, session record and case management rules written for this "
                                "world in seven languages by a model, not reviewed by a native human; all people synthetic",
                    "task_type": TASK_TYPE[family],
                    "generator": gen.VERSION, "seed": seed, "language": lang, "branch": branch,
                    "facts": {k: v for k, v in made["facts"].items() if k != "escalation"},
                },
            })
    return out, dropped
