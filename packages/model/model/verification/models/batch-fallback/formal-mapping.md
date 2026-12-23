# BatchFallback：先走批量，不成再走正常请求

本目录的模型检查一次带 `batchFirst` 的对话调用从受理到收场的次序、崩溃与账。规则在规格的[先走批量的调用](../../../../docs/specs/batch-first-call.md)。模型只证明列出的有限状态，不证明实现，也不看内容。

一次调用，至多两次崩溃，上游能不能取消各一份正控。耐久的是批量那次发出、它的句柄、放弃没有、正常那次发出、停下的意图、结局与费用；活体只有做到一半的一步，崩溃即丢。上游批量的真实状态只经查询看到。

| 性质 | 守的规则 | 代码位置 |
| --- | --- | --- |
| `OneBatch` | 上游至多收到一次批量提交；结果不明的不重交 | [judge.ts](../../../src/commands/judge.ts) 的 `prepareSupplierFailure`：批量只能是第一次发出；[driver.ts](../../../src/driver.ts) 的 `resumedStage` |
| `DirectOnlyAfterGiveUp` | 放弃批量之后才发正常请求 | [judge.ts](../../../src/commands/judge.ts) 的 `batchFailure`；[batch-fallback.ts](../../../src/batch-fallback.ts) |
| `NoSendAfterStop` | 停下之后不再发 | [judge.ts](../../../src/commands/judge.ts) 的 `ready`；[batch-fallback.ts](../../../src/batch-fallback.ts) 读控制 |
| `TookFinished` | 到点那一次也先看结果，已完成的取回 | [driver.ts](../../../src/driver.ts) 的 `followJob` |
| `WinnerStable` | 结局给出后不改；放弃的那份后来完成，只补账 | [state.ts](../../../src/commands/state.ts) 的 `closeForSettlement` 与迟到的账目 |
| `CostHonest` | 可能收过费的，费用不写成没有 | [state.ts](../../../src/commands/state.ts) 的 `loseBatch`：只写终局，不写账目 |
| `Settles` | 总会收场 | [job-deadline.ts](../../../src/job-deadline.ts) 的 `jobOverdue` |

| 配置 | 种类 | 预期 |
| --- | --- | --- |
| `BatchFallback-positive.cfg`、`-positive-cancellable.cfg` | 正控 | 全部性质成立 |
| `-resubmit`、`-normal-before-give-up`、`-send-after-stop`、`-deadline-discards`、`-late-wins`、`-zero-cost` | 负控 | 依次只违反上表的 `OneBatch`、`DirectOnlyAfterGiveUp`、`NoSendAfterStop`、`TookFinished`、`WinnerStable`、`CostHonest` |
| `-no-deadline` | 负控 | 违反 `Settles` |
| `-batch-reachable`、`-normal-reachable`、`-both-billed-reachable`、`-normal-after-crash-reachable` | 可达 | 四种结局都到得了，正控不是空真 |

跑法：`python3 packages/model/model/verification/models/batch-fallback/check.py --jar <tla2tools.jar> --out <目录>`。
