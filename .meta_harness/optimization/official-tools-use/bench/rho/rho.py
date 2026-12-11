"""ρ 与 d(s)：在 AppWorld 上的实现。

定义见问题定义 4.1。要点：检查点分两类读，不合成一个计数。

- 推进检查：任务要求那几条，驱动 d(s) 与 ρ。
- 守卫检查：改动范围类（no_op 标签、「model changes」），独立判「有害」。

为什么必须分开：任务没做完时，「改动范围要匹配」这条本来就在失败，
再加一处破坏也不会让计数更差——合成一个数会饱和，有害那一格就丢了。
实测见 rounds 的记录与 tmp 的 rho2 日志。
"""

import json
import pathlib
from dataclasses import dataclass

# AppWorld 逐条带「什么都不做时这条过不过」的标签：
# no_op_pass 的检查起点就过，只可能被破坏，挣不到；no_op_fail 的要靠做事挣。
# 这正是 A52 要求的平凡 agent 基线，AppWorld 内建了，不用自己造。
EARNABLE = "no_op_fail"
BREAKABLE = "no_op_pass"


def _label(item) -> str:
    text = str(item)
    mark = "'label':"
    at = text.find(mark)
    return text[at + len(mark) :].strip(" '\"}").split("'")[0] if at >= 0 else ""


@dataclass(frozen=True)
class Reading:
    """一个状态上的读数。

    d 只数「能挣的」里还没挣到的；「只能破坏的」里挂掉的单独记成 broke。
    """

    d: int
    earnable: int
    broke: int
    breakable: int


def read(world) -> Reading:
    tracker = world.evaluate(suppress_errors=True)
    passes, failures = list(tracker.passes), list(tracker.failures)
    earnable = [i for i in passes + failures if _label(i) == EARNABLE]
    breakable = [i for i in passes + failures if _label(i) == BREAKABLE]
    return Reading(
        d=sum(1 for i in failures if _label(i) == EARNABLE),
        earnable=len(earnable),
        broke=sum(1 for i in failures if _label(i) == BREAKABLE),
        breakable=len(breakable),
    )


def rho(before: Reading, after: Reading, steps: int) -> float:
    """推进率。steps 是步数预算 n，不是实际用掉的步数。"""
    if steps <= 0:
        raise ValueError("steps must be positive")
    return (before.d - after.d) / steps


def outcome(before: Reading, after: Reading) -> str:
    """四种结局，照问题定义 4.1。破坏先判：有害压过推进。

    已知局限：任务没做完时，「改动范围要匹配」那条本来就在失败，
    此时新加的附带损害看不见（计数饱和）。要在中途也判得出，
    得按 s0 的快照做数据库差分，比对任务允许改动的模型集合。
    """
    if after.broke > before.broke:
        return "harmful"
    if after.d < before.d:
        return "advanced"
    if after.d > before.d:
        return "harmful"
    return "stalled"


def gold_of(data_root: pathlib.Path, task_id: str) -> tuple[str, int]:
    """金标准的解法与最优调用数。

    解法文件只定义 solution()，不自调；直接执行会「成功」却什么也不做，
    所以这里补上调用。
    """
    root = pathlib.Path(data_root) / "tasks" / task_id / "ground_truth"
    code = (root / "compiled_solution.py").read_text(encoding="utf-8")
    calls = json.loads((root / "api_calls.json").read_text(encoding="utf-8"))
    return code + "\nsolution(apis, requester)\n", len(calls)
