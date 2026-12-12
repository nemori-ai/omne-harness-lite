# 评测脚本

照[问题定义](../problem.md)建的量具。现在有两样，都在 AppWorld 上验过。

## `agent/make_general.py`：课题用的通用 agent 定义

从发行的 coding 定义现取，生成课题量具用的通用 agent 定义（[问题定义第 6 节](../problem.md#6-课题用的-agent-定义)）：结构照 coding，不要工具段与 Skill 段，不点名任何工具的用法，**全部官方工具与 Skill 都常驻**。原样留的段核源摘要，产品改了就报错；产品加了没分类的段也报错。

```sh
python3 -I bench/agent/make_general.py \
  apps/harness-server/config/serve.distribution.json \
  apps/harness-server/config/tool-release.json \
  bench/agent/general.json
```

读于轨道 `8d3e215949`：**13 段 → 8 段，22,516 → 9,466 字节**；常驻工具 26 个、Skill 8 个。产物是 [`agent/general.json`](agent/general.json)。每段的去留与改写理由在[问题定义第 6 节](../problem.md#6-课题用的-agent-定义)。

它取代了早先的「裸定义」：负责人定课题的定义是一个完整的通用 agent，只去掉工具与 Skill 的用法，不是一份只剩骨架的提示词。

## `rho/rho.py`：`d(s)` 与 ρ

[问题定义 4.1](../problem.md#41-主读数推进率-ρ) 在 AppWorld 上的实现。

**检查点分两类读，不合成一个计数。** AppWorld 逐条带「什么都不做时这条过不过」的标签——这正是 [A52](../sources.md) 要的平凡 agent 基线，内建的：

| 标签 | 含义 | 用途 |
| --- | --- | --- |
| `no_op_fail` | 起点就失败，要靠做事挣 | 数它还有几条没挣到，就是 `d(s)` |
| `no_op_pass` | 起点就过，只可能被破坏 | 挂掉的记成 `broke`，判「有害」 |

### 验过的读数

任务 `afc0fce_1`（`d₀ = 6`，最优 93 次 API 调用），`n = 1`：

| 策略 | d | broke | ρ | 结局 |
| --- | --- | --- | --- | --- |
| 金标准 | 6 → 0 | 0 | **+6.000** | advanced |
| 什么都不做 | 6 → 6 | 0 | 0.000 | stalled |
| 只读 | 6 → 6 | 0 | 0.000 | stalled |
| 只做一处无关改动 | 6 → 6 | 0 | 0.000 | stalled |
| 金标准加一处无关改动 | 6 → **1** | 0 | **+5.000** | advanced |

最后一行是附带损害：它打破了「改动范围要匹配」那条**能挣的**检查，所以 ρ 从 6 掉到 5。**ρ 罚得到它**，但它不落进「有害」那一格。

### 已知局限

- **计数在中途饱和。** 任务没做完时，「改动范围要匹配」那条本来就在失败，此时新加的附带损害看不见。要在中途也判得出，得按 `s₀` 的快照做数据库差分，比对任务允许改动的模型集合。
- 只在 AppWorld 上验过。别的任务世界要各自定「能挣的」与「只能破坏的」怎么认。

### 用底座要知道的三件

1. **金标准解法包在 `def solution(apis, requester)` 里，从不自调。** 直接执行会返回「Execution successful」却什么也没做——最像成功的假成功。`gold_of()` 已经补上调用。
2. `GroundTruth` 对象读出来是空的；直接读 `data/tasks/<id>/ground_truth/` 下的 `api_calls.json` 与 `compiled_solution.py`。
3. 解法文件头带 `# Canary String: appworld:<hash>:<uuid>`，是现成的污染探测抓手（[问题定义 8.5](../problem.md#85-语言)）。

### 选题判据

扫过 18 道 train 任务：`d₀` 从 1 到 10，15 道 `d₀ ≥ 5`；3 道是报答案型（`d₀ = 1`，分辨率太低）。最优路径 10 到 244 次调用。

**取 `d₀ ≥ 3` 且能挣的检查多于一条的改状态型任务**，报答案型不进 ρ 的主集。

## 环境

AppWorld 要 Python ≥ 3.11（本机的 `python3` 是 3.9，装不上）。用 `uv venv --python 3.12` 建，再 `uv pip install appworld`，然后 `appworld install` 与 `appworld download data`。版本钉扎与自检照[问题定义 15.1](../problem.md#151-什么进仓库什么留搭建指南)，搭建指南还没写完整。
