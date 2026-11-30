# 有上限资源下 Run 的活性

[CapacityLiveness.tla](CapacityLiveness.tla) 检查这一性质：只要外部依赖终究可用，每个被受理的 Run 终究完成。能成的 Run 完成，永远不成的 Run 以失败终结。资源的上限与同时在途的 Run 数只影响完成的早晚。[expect.txt](expect.txt) 列出每个配置与预期结果。

模型检查只说明有限范围内的设计性质。它不证明产品实现符合模型。

## 模型对应的正文规则

性质靠两条规则成立。有上限的资源都守住它们：

- 资源此刻满了，答暂时不可用（`unavailable`）。只有请求本身永远不会成功时，才答确定的拒绝。
- 调用方收到暂时不可用，读与写都按依赖等待，到检查时刻以同一操作再试。

| 模型 | 正文规则 | 引擎 |
| --- | --- | --- |
| `Refuse` 的等待分支，`waiting` | Agent SPEC 的依赖不可用时的等待（「等着的时候」「提交、认回与未知」） | 写提交或读答 `unavailable`、`busy`、`not-ready`、`commit-unknown`：`packages/agent/agent/src/engine/drive.ts` 的 `LoopDrive.unless` 记依赖等待（`dependency`）、答 `idle`；`LoopDrive.run` 进 `ChangeWait.until`，`CallLife.quiet` 见到依赖等待就在检查时刻结束等待；下一次 `LoopDrive.step` 重读记录，以同一操作再写（`Writes`）。Tool 答不可用：`CallLife.invoke` 经 `unless` 等待，之后以同一请求再交。准入或可信请求来源答不可用：`admission-steps.ts` 的 `sourceHalt` 答等待，检查时刻再问 |
| `Refuse` 对 `model` 的等待 | Model 规格的[受理与调用身份](../../../../model/SPEC.md#受理与调用身份)：份额此刻被占满答 unavailable，调用方按依赖等待 | `packages/agent/agent/src/engine/model-steps.ts` 的 `ModelSteps.admit`：受理答 `unavailable` 或 `stale-instance` 时清掉受理记号，经 `LoopDrive.unless` 记依赖等待、答 `idle`；`ChangeWait.until` 在检查时刻结束等待，下一步以同一调用、同一操作再 `admit`。确定拒绝（`denied`、`invalid`、`unsupported`）以「模型拒绝」喂回，执行以失败收尾，所以 `BusyAsCapacity` 那种把暂时不可用当成拒绝的错误在引擎里不会出现 |
| `DefiniteRefuse` | 存储的[拒绝的定性](../../../../storage/SPEC.md#拒绝的定性)。会话日志 Journal 按定性翻译，见 session-adapters 的[生产提供者的实现现状](../../../../session/SPEC.md#领域边界)。Agent SPEC 的确定节点故障的收尾 | 确定拒绝（`invalid`、`conflict`、`unsupported`）：`LoopDrive.unless` → `halt('rejected')`，下一步 `EndSteps.close` 的故障候选以节点故障收尾。收尾本身也被拒时驱动停下，宿主按停下计数，停满之后对接续答 `invalid` |
| `Acquire`、`Release`、`StoreCap`、`ModelCap` | 存储的提交名额与 Model 的租户份额。一次提交或一次调用结束时，名额归还 | 引擎没有对应：名额归存储与 Model 管，引擎不持有也不归还 |

## 状态与动作

每个 Run 依次做三步：保存（占一个存储名额）、调模型（占一个 Model 名额）、再保存，然后完成。`pc` 是 Run 的位置，`held` 是 Run 此刻占着的名额，`waiting` 表示 Run 收到暂时不可用后在等待。`Poison` 中的 Run 最后一次保存永远不会成功，例如命令超过单命令上限。

三个开关各对应一种错误做法。全部为 FALSE 是应然。

| 开关                    | 错误做法                                                                     |
| ----------------------- | ---------------------------------------------------------------------------- |
| `StopOnUnavailable`     | Agent 的写提交答 unavailable 时停止驱动，不等待                              |
| `BusyAsCapacity`        | Model 把份额此刻被占满答成确定的 `capacity`，Agent 以 model-refused 终结 Run |
| `DefiniteAsUnavailable` | 会话日志 Journal 把存储的确定拒绝答成 unavailable，Run 等一个永远不变的拒绝  |

## 配置

| 配置                          | Run 数 | 写不成的 Run | 存储上限 | 模型上限 | 检查                       | 预期                                   |
| ----------------------------- | ------ | ------------ | -------- | -------- | -------------------------- | -------------------------------------- |
| `positive-scarce`             | 3      | 0            | 1        | 1        | 全部不变量与 `AllComplete` | 通过：上限小于 Run 数，每个 Run 都完成 |
| `positive-mixed`              | 4      | 1            | 2        | 1        | 同上                       | 通过：能成的完成，写不成的以失败终结   |
| `positive-ample`              | 3      | 1            | 3        | 3        | 同上                       | 通过：上限不小于 Run 数，结论相同      |
| `bad-stop-on-unavailable`     | 3      | 0            | 1        | 3        | `NeverStopped`             | 违反 `NeverStopped`                    |
| `bad-busy-as-capacity`        | 3      | 0            | 3        | 1        | `NeverRefused`             | 违反 `NeverRefused`                    |
| `bad-definite-as-unavailable` | 2      | 1            | 1        | 1        | `NeverWaitsOnDefinite`     | 违反 `NeverWaitsOnDefinite`            |

三个正控覆盖上限小于 Run 数、两者混合、上限不小于 Run 数三种关系。三个负控各打开一个开关，必须违反 expect.txt 指定的不变量。解析或工具失败不算负控检出。

## 为什么结论与上限无关

`AllComplete` 的论证只用到两件事：

1. 每个占着的名额终究会释放。`Release` 有弱公平，一步做完就归还名额。
2. Run 数有限。其他 Run 都完成或失败之后，资源一直空着，等着的 Run 一定拿得到名额（`Acquire` 有弱公平）。

论证没有用到 `StoreCap` 与 `ModelCap` 的值。三个正控的上限与 Run 数关系各不相同，结论一致。

## 模型边界

- 等待不占存储名额。引擎不写等待提交：等待留在进程里（`ChangeWait`），到检查时刻由 `LoopDrive.step` 重读记录再判断。依据是 Agent SPEC 依赖不可用时的等待，不靠 TLC。
- Run 数有限。新会话永不停止地涌入时，重试不排队，某个 Run 可能一直被后来者抢先。这是开放到达下的公平性，模型不覆盖。
- 外部依赖终究可用。机器本身被压垮或外部额度用完时，Run 一直等待，不被系统停止或拒绝。模型不证明它们终究可用。
- 只有一个租户、两种资源。读、分词器与工具名额按同一形状对待，没有分别建模。

## 转契约测试的清单

用例跑真实的引擎、Session 与存储。「去掉什么会变红」是读码推出的，没有逐条跑过变异。测试路径相对 `packages/`。

| 性质 | 用例 | 断言 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `AllComplete` | `agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a commit answered unavailable once did not land: it waits on the dependency and is written again, with no stop」「a commit answered busy once waits and goes on: busy is not a node fault」「a read that answers unavailable once waits on the dependency and goes on, with no stop」「a definite refusal of a commit ends the execution failed as a node failure, with no stop」；`agent/agent-host-local/tests/line-through/w2-tool-refused.spec.ts`「waits on a Tool that cannot answer now and sends the same request again: the action is not refused」 | 存储、读、Tool 各忙一次之后 Run 照样完成；确定拒绝的 Run 以失败收尾 | `CallLife.invoke` 把 Tool 的不可用当拒收。受理答不可用时也一样：`agent/agent-host-local/tests/line-through/loop-model-call.spec.ts`「waits while the Model cannot take it now, then asks again under the same identity」 |
| `NeverStopped` | 同上前三条；`agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a commit whose outcome is unknown is submitted again as it was and recognised: its entries land once」 | 写提交答不可用、忙或结果不知道时没有停下，以同一操作再写，只落一次 | `LoopDrive.unless` 把 `unavailable`、`busy` 改成 `lost` |
| `NeverRefused` | `agent/agent-host-local/tests/line-through/loop-model-call.spec.ts`「waits while the Model cannot take it now, then asks again under the same identity」 | Model 受理连答不可用：每次再问落在更晚的检查时刻，调用身份不变；恢复之后这一轮完成，不以失败收尾 | `ModelSteps.admit` 把 `unavailable` 答成 `progress`（变异 UnavailableSpins：空转，用例超时变红）；把它并进确定拒绝那一支 |
| `NeverWaitsOnDefinite` | `agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a definite refusal of a commit ends the execution failed as a node failure, with no stop」；`session/session-adapters/tests/session-log-journal.spec.ts`「a storage that refuses for the definite reason %s answers a definite failure and writes nothing」「a storage that refuses for the temporary reason %s is unavailable and names the reason」 | 确定拒绝直接以失败收尾；存储的确定拒绝翻译成确定失败，暂时的翻译成不可用 | `LoopDrive.unless` 把 `invalid` 归进等待；Session 一侧翻译错 |
