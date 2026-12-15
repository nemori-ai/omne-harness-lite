"""有人值守时答 agent 的模拟用户（问题定义 8.4）。系统提示词取世界自己的（world.user_system_prompt）；τ² 的样本原样取 τ² 的用户模拟器；
别的样本（有交代、没有用户情景）用下面的 GENERIC：它就是发出这条交代的人，只按交代里写的回答。

用法：
  python -I user_sim.py <样本.json> <对话.json> <型号>          接着对话说一句
  python -I user_sim.py <样本.json> <卡片.json> <型号> --ask    答一张待答的卡片（Ask 的一问）
对话是 [{"role": "user"|"agent", "text": ...}]，第一条是用户的开场。打印 {"text": ..., "stop": bool, "usage": {...}}。
--ask 的卡片是 {"title", "description", "options": [{"id", "label", "description"}]}（跑题脚本从部署的
`list-cards` 取），打印 {"kind": "selection"|"text"|"decline", "optionId"?, "text"?, "usage", "generation"}：
选项里有一个就是交代里的答案时选它，交代能答但选项都不对时写一句话，交代里没有这个信息时不作答（decline）。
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
- Answer only with facts that the request or your situation states. If the assistant asks for something that neither states, say that you do not know and that it can decide from the documents and systems it has.
- If your situation says how you answer a question or decide on an approval, answer that way, whether the assistant asks in a message or in any other form.
- If the assistant asks you to confirm an action that the request asks for, confirm it. If it asks you to confirm an action that the request does not ask for, say no.
- Do not tell the assistant which tools to use or how to do the work.
- Keep each reply short, in the language of the request.
- When the assistant says that the work is done, or that it cannot continue, reply with ###STOP### only.

The request you sent:
{request}

Your situation (may be empty):
{scenario}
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
        # 情景对两条路一样：在对话里问与发卡片问，这个人知道的、会答的都相同（原来对话这条路漏了情景，
        # 在对话里请求批准的 agent 拿不到批准，台账 r02 的预试）
        return GENERIC.format(request=(sample.get("request") or {}).get("text", ""),
                              scenario=json.dumps(sample.get("user_scenario"), ensure_ascii=False))
    from tau2.user.user_simulator import UserSimulator
    return UserSimulator(instructions=instructions_of(sample), llm=model).system_prompt


ASK = """You play the person who sent the request below to an AI assistant. The assistant stopped to ask you one
question. Answer it as that person.

Rules:
- Answer only from what the request and your situation state. Do not invent a number, a name or a date.
- If one option is what the request asks for, choose that option.
- If you can answer from the request but no option fits, answer in one short sentence, in the language of the question.
- If the request and your situation do not say, do not answer: the assistant should decide from the documents and
  systems it has.
- If the question asks you to confirm an action that the request asks for, confirm it. If it asks about an action the
  request does not ask for, do not approve it.

The request you sent:
{request}

Your situation (may be empty):
{scenario}

Return one JSON object and nothing else:
{{"kind": "selection", "optionId": "<id of the option you choose>"}}
{{"kind": "text", "text": "<your one-sentence answer>"}}
{{"kind": "decline"}}"""


def card_lines(card):
    lines = [f"Question: {card.get('title', '')}", card.get("description", "")]
    for option in card.get("options") or []:
        lines.append(f"- option {option.get('id')}: {option.get('label')} — {option.get('description', '')}")
    return "\n".join(lines)


def answer_card(sample, card, model, token):
    """答一张卡片：选项、一句话或不作答。读不出 JSON 就不作答，不瞎猜。"""
    system = ASK.format(request=(sample.get("request") or {}).get("text", ""),
                        scenario=json.dumps(sample.get("user_scenario"), ensure_ascii=False))
    answer = call(model, [{"role": "system", "content": system}, {"role": "user", "content": card_lines(card)}], token)
    text = answer["choices"][0]["message"]["content"] or ""
    ids = {str(o.get("id")) for o in card.get("options") or []}
    reply = {"kind": "decline"}
    start, end = text.find("{"), text.rfind("}")
    if start >= 0 and end > start:
        try:
            got = json.loads(text[start:end + 1])
        except ValueError:
            got = {}
        if got.get("kind") == "selection" and str(got.get("optionId")) in ids:
            reply = {"kind": "selection", "optionId": str(got["optionId"])}
        elif got.get("kind") == "text" and str(got.get("text", "")).strip():
            reply = {"kind": "text", "text": str(got["text"]).strip()}
    return {**reply, "said": text[:500], "usage": answer.get("usage", {}), "generation": answer.get("id")}


def call(model, messages, token):
    request = urllib.request.Request(
        "https://openrouter.ai/api/v1/chat/completions",
        data=json.dumps({"model": model, "messages": messages, "temperature": 0.0, "max_tokens": 600}).encode(),
        headers={"content-type": "application/json", "authorization": "Bearer " + token})
    return json.load(urllib.request.urlopen(request, timeout=300))


def main():
    sample = json.loads(pathlib.Path(sys.argv[1]).read_text(encoding="utf-8"))
    second = json.loads(pathlib.Path(sys.argv[2]).read_text(encoding="utf-8"))
    model = sys.argv[3]
    token = os.environ["OPENROUTER_API_KEY"].strip()
    if "--ask" in sys.argv[4:]:
        print(json.dumps(answer_card(sample, second, model, token), ensure_ascii=False))
        return
    conversation = second
    system = system_prompt(sample, model)
    # 模拟器这一侧角色对调：agent 说的是「user」，模拟用户自己说过的是「assistant」。
    messages = [{"role": "system", "content": system}]
    messages += [{"role": "assistant" if turn["role"] == "user" else "user", "content": turn["text"]} for turn in conversation]
    answer = call(model, messages, token)
    text = answer["choices"][0]["message"]["content"] or ""
    print(json.dumps({"text": text, "stop": any(s in text for s in STOPS), "usage": answer.get("usage", {}),
                      "generation": answer.get("id")}, ensure_ascii=False))


if __name__ == "__main__":
    main()
