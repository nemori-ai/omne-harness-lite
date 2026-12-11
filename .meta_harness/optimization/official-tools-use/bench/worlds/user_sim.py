"""有人值守时答 agent 的模拟用户（问题定义 8.4）。系统提示词取世界自己的（world.user_system_prompt）；τ² 的样本原样取 τ² 的用户模拟器；
别的样本（有交代、没有用户情景）用下面的 GENERIC：它就是发出这条交代的人，只按交代里写的回答。

用法：python -I user_sim.py <样本.json> <对话.json> <型号>
对话是 [{"role": "user"|"agent", "text": ...}]，第一条是用户的开场。打印 {"text": ..., "stop": bool, "usage": {...}}。
密钥从环境变量 OPENROUTER_API_KEY 读，不落盘。
"""

import json
import os
import pathlib
import sys
import urllib.request

STOPS = ("###STOP###", "###TRANSFER###", "###OUT-OF-SCOPE###")

GENERIC = """You play the person who sent the request below to an AI assistant. Stay in that role.

Rules:
- Answer only with facts that the request states. If the assistant asks for something that the request does not state, say that you do not know and that it can decide from the documents and systems it has.
- If the assistant asks you to confirm an action that the request asks for, confirm it. If it asks you to confirm an action that the request does not ask for, say no.
- Do not tell the assistant which tools to use or how to do the work.
- Keep each reply short, in the language of the request.
- When the assistant says that the work is done, or that it cannot continue, reply with ###STOP### only.

The request you sent:
{request}
"""


def instructions_of(sample):
    params = sample["world"]["params"]
    if sample["world"]["name"] == "tau2":
        if params["domain"] == "retail":
            from tau2.domains.retail.environment import get_tasks
        else:
            from tau2.domains.airline.environment import get_tasks
        task = next(t for t in get_tasks(None) if t.id == params["task_id"])
        return str(task.user_scenario)
    return json.dumps(sample.get("user_scenario"), ensure_ascii=False)


def system_prompt(sample, model):
    """世界自带用户模拟器提示词的（如 ECom-Bench）用它自己的；别的用 τ² 的。"""
    import importlib.util
    path = pathlib.Path(__file__).resolve().parent / sample["world"]["name"] / "world.py"
    spec = importlib.util.spec_from_file_location("world", path)
    world = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(world)
    if hasattr(world, "user_system_prompt"):
        return world.user_system_prompt(sample)
    if sample["world"]["name"] != "tau2":
        return GENERIC.format(request=(sample.get("request") or {}).get("text", ""))
    from tau2.user.user_simulator import UserSimulator
    return UserSimulator(instructions=instructions_of(sample), llm=model).system_prompt


def main():
    sample = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    conversation = json.loads(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))
    model = sys.argv[3]
    system = system_prompt(sample, model)
    # 模拟器这一侧角色对调：agent 说的是「user」，模拟用户自己说过的是「assistant」。
    messages = [{"role": "system", "content": system}]
    messages += [{"role": "assistant" if turn["role"] == "user" else "user", "content": turn["text"]} for turn in conversation]
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps({"model": model, "messages": messages, "temperature": 0.0}).encode(),
        headers={"content-type": "application/json", "authorization": "Bearer " + os.environ["OPENROUTER_API_KEY"].strip()})
    answer = json.load(urllib.request.urlopen(request, timeout=300))
    text = answer["choices"][0]["message"]["content"] or ""
    print(json.dumps({"text": text, "stop": any(s in text for s in STOPS), "usage": answer.get("usage", {}),
                      "generation": answer.get("id")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
