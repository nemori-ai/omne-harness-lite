"""编程的四个没有公开来源的子领域（运维、分布式、数据库、CI），照构造附录自造的任务世界。

没有业务系统：工作目录就是一个仓库（服务栈的配置、分布式系统的代码、带库的应用、带流水线的库），
agent 用文件与 shell 做。题由各子领域模块照 (家族, 种子) 生成，纯函数，同样的参数永远得到同样的字节。

一个子领域一个模块，接口相同：
- FAMILIES = {家族: {"count": 实例数, "task_type": G 路的任务类型, "material": 依据的公开材料}}
- VERSION：生成器版本，改了生成或判分就升
- generate(family, seed) -> task：语言是 common.lang_of(seed)，task["language"] 写明它
    files: {相对路径: str 或 bytes}，modes: {相对路径: 权限}，symlinks: {相对路径: 目标}
    request: 用户的话；oracle: [{"ops": [common.apply_op 认识的操作], "note": 说明}]；variant: 分支名
    meta: 判分要的事实（不进工作目录）
- grade(task, workspace, initial) -> {"earnable": [{id, ok, cost}], "breakable": [{id, ok}]}
  initial 是 build 时记下的起点快照 {相对路径: 摘要}。

金标准由代码算：参考解是生成器写出的操作序列，判据照它作用到起点之后的终态机械推出
（服务答不答、用例过不过、库的结构与行、流水线的作业与政策要求的结构）。
"""

import functools
import importlib.util
import json
import pathlib
import shutil
import tarfile

HERE = pathlib.Path(__file__).resolve().parent
AGENT_BIN = ["python3", "ruff", "ci-local"]
AREAS = {"ops": "ops", "distributed": "dist", "database": "db", "ci": "ci"}


def _load(name):
    spec = importlib.util.spec_from_file_location(f"coding_infra_{name}", HERE / f"{name}.py")
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


common = _load("common")


@functools.lru_cache(maxsize=None)
def area(name):
    return _load(AREAS[name])


@functools.lru_cache(maxsize=8)
def _task(area_name, family, seed):
    return area(area_name).generate(family, seed)


def task_of(sample):
    p = sample["world"]["params"]
    return _task(p["area"], p["family"], p["seed"])


def build(sample, state, workspace):
    state.mkdir(parents=True, exist_ok=True)
    task = task_of(sample)
    common.write_files(workspace, task)
    module = area(sample["world"]["params"]["area"])
    if hasattr(module, "prepare"):
        module.prepare(task, state, workspace)
    (state / "initial.json").write_text(json.dumps(common.snapshot(workspace), sort_keys=True), encoding="utf-8")
    # 起点的工作目录打成 tar 留在状态里：replay 每次从它重来，参考解的操作不必能重复执行。
    # 用 tar 而不是目录，是因为 validate.py 拷状态目录时不保留符号链接（部署家族的 current）。
    with tarfile.open(state / "workspace0.tar", "w") as tar:
        tar.add(workspace, arcname=".", filter=lambda m: None if "__pycache__" in m.name else m)


class _Live:
    def save(self):
        pass

    def endpoints(self):
        return {}


def open_live(sample, state):
    return _Live()


def checks(sample, state, workspace, initial_state):
    initial = json.loads((pathlib.Path(initial_state) / "initial.json").read_text(encoding="utf-8"))
    return area(sample["world"]["params"]["area"]).grade(task_of(sample), pathlib.Path(workspace), initial)


def resnapshot(sample, state, workspace):
    """变体的旋钮在 build 之后改了工作目录（撑大文档、把文档挪到本机站点）时重照一次起点的文件指纹与起点 tar。
    不重照，`untouched-files` 会把旋钮自己的改动算成 agent 破坏了文件（台账 r01 第 5 节）。"""
    state, workspace = pathlib.Path(state), pathlib.Path(workspace)
    (state / "initial.json").write_text(json.dumps(common.snapshot(workspace), sort_keys=True), encoding="utf-8")
    (state / "workspace0.tar").unlink(missing_ok=True)
    with tarfile.open(state / "workspace0.tar", "w") as tar:
        tar.add(workspace, arcname=".", filter=lambda m: None if "__pycache__" in m.name else m)


def cleanup(sample, workspace):
    """停掉在这个工作目录里起过的服务（运维家族的 stackctl）。离线算金标准的 data/mech_gold.py 跑完调它。"""
    module = area(sample["world"]["params"]["area"])
    if hasattr(module, "reset"):
        module.reset(pathlib.Path(workspace))


def replay(sample, state, workspace, k):
    """工作目录先回到起点（build 时打进状态的 tar），再把参考解的前 k 步直接作用上去，不经模型。"""
    workspace = pathlib.Path(workspace)
    origin = pathlib.Path(state) / "workspace0.tar"
    module = area(sample["world"]["params"]["area"])
    if hasattr(module, "reset"):  # 先停掉上一次回放在这个工作目录里起的进程（运维家族的服务）
        module.reset(workspace)
    if origin.is_file():
        for child in list(workspace.iterdir()):
            if child.is_dir() and not child.is_symlink():
                shutil.rmtree(child)
            else:
                child.unlink()
        with tarfile.open(origin) as tar:
            tar.extractall(workspace, filter="fully_trusted")
    common.apply_steps(workspace, sample["oracle"]["steps"][:k])
