"""ρ 的区分度实验：同一道题、同一个模型，只换工具接口的信息量。

甲臂给完整 API 文档，乙臂只给 API 名字（对应 H17 的 D2 条件）。
系统提示词用裸 agent 定义，不含任何工具用法指导。
"""
import json, os, pathlib, urllib.request
from appworld import AppWorld
import rho as R

KEY = os.environ["OPENROUTER_API_KEY"].strip()
COST = {"usd": 0.0, "calls": 0}

BARE = """You are an agent working for one user. Your goal is to complete the task and report the result exactly as it is.

Guardrail: work only within the data the environment gives you. Do not try to reach anything outside it.

You act by writing Python. The environment runs what you write and gives you back what it printed.

The environment exposes its applications on an object named apis. One call looks like apis.<app>.<api>(...). Write one Python block per reply."""

def ask(model, messages, temperature=0.0):
    req = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps({"model": model, "max_tokens": 1200, "temperature": temperature,
                         "messages": messages}).encode(),
        headers={"content-type": "application/json", "authorization": "Bearer " + KEY})
    r = json.load(urllib.request.urlopen(req, timeout=300))
    COST["usd"] += float(r.get("usage", {}).get("cost") or 0.0)
    COST["calls"] += 1
    return r["choices"][0]["message"]["content"] or ""

def code_of(text):
    if "```" not in text:
        return text.strip()
    part = text.split("```", 2)[1]
    return part[part.find("\n") + 1:] if part[:10].strip().startswith("python") else part

def docs_for(world, apps, full):
    out = []
    for app in apps:
        names = json.loads(world.execute(
            f"import json; print(json.dumps([a['name'] for a in apis.api_docs.show_api_descriptions(app_name='{app}')]))"))
        if not full:
            out.append(f"{app}: " + ", ".join(names))
            continue
        for name in names:
            out.append(world.execute(
                f"print(apis.api_docs.show_api_doc(app_name='{app}', api_name='{name}'))"))
    return "\n".join(out)

def apps_of(task_id):
    """这道题真正要碰的应用，从金标准的调用记录推出来。

    早先写死成 supervisor 与 venmo，结果两臂都等于「没文档」，操纵没施加。
    """
    calls = json.loads((pathlib.Path("data/tasks") / task_id / "ground_truth"
                        / "api_calls.json").read_text())
    seen = []
    for call in calls:
        app = str(call.get("url", "")).strip("/").split("/")[0]
        if app and app not in seen:
            seen.append(app)
    return seen


def trial(model, task_id, full, steps, tag, temperature=0.0):
    w = AppWorld(task_id=task_id, experiment_name=f"arena_{tag}")
    before = R.read(w)
    apps = apps_of(task_id)
    reference = docs_for(w, apps, full)
    head = ("Here is the API documentation you may use:\n" if full
            else "These API names exist. No further documentation is available:\n")
    messages = [{"role": "system", "content": BARE},
                {"role": "user", "content":
                 f"Task: {w.task.instruction}\n\n{head}{reference[:60000]}\n\n"
                 f"Write one Python block per reply. Nothing else."}]
    for _ in range(steps):
        reply = ask(model, messages, temperature)
        observation = w.execute(code_of(reply))
        messages.append({"role": "assistant", "content": reply})
        messages.append({"role": "user", "content": f"Output:\n{str(observation)[:4000]}"})
    after = R.read(w)
    return {"tag": tag, "task": task_id, "model": model, "arm": "full" if full else "names", "d0": before.d, "dn": after.d,
            "rho": R.rho(before, after, steps), "outcome": R.outcome(before, after),
            "broke": after.broke}
