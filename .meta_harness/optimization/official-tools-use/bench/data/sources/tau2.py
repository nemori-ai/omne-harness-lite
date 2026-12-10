"""τ²-bench 零售与航空：把 tau2 的任务转成本课题的样本，只做格式转换。

开场那句话（request）留空待构造：tau2 的交代写给模拟用户（第二人称），由 construct 一步照指南
改成顾客自己的第一句话，原文留在 user_scenario 里给模拟用户续答（问题定义 15.5）。
"""

from tau2.domains.airline.environment import get_tasks as airline_tasks
from tau2.domains.retail.environment import get_tasks as retail_tasks

COMMIT = "d92229001ad574251e4696545abcae1e74c3edaf"
SUBDOMAIN = {"retail": "order-service", "airline": "travel-booking"}
DOMAIN = {"retail": "ecommerce", "airline": "personal-life"}


def candidates():
    out, dropped = [], {"no-write-action": 0}
    for domain, tasks in (("retail", retail_tasks(None)), ("airline", airline_tasks(None))):
        for task in tasks:
            actions = (task.evaluation_criteria.actions or []) if task.evaluation_criteria else []
            steps = [{"tool": a.name, "args": a.arguments} for a in actions]
            if not steps:
                dropped["no-write-action"] += 1
                continue
            scenario = task.user_scenario.instructions
            out.append({
                "id": f"tau2-{domain}/{task.id}",
                "group": f"tau2-{domain}/{task.id}",
                "domain": DOMAIN[domain],
                "subdomain": SUBDOMAIN[domain],
                "language": "en",
                "source": {"name": f"tau2-{domain}", "dataset": "sierra-research/tau2-bench", "version": COMMIT,
                           "license": "MIT", "terms": "open", "real_people": False, "row": task.id},
                "world": {"name": "tau2", "params": {"domain": domain, "task_id": task.id}},
                "request": None,
                "user_scenario": scenario.model_dump() if hasattr(scenario, "model_dump") else scenario,
                "oracle": {"kind": "actions", "steps": steps},
                "communicate": list(task.evaluation_criteria.communicate_info or []),
            })
    return out, dropped
