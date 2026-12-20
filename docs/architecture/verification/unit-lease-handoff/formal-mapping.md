# 单元租约客户端交接：性质、模型与实现的对应

本页说明 [UnitLeaseHandoff.tla](UnitLeaseHandoff.tla) 守住哪些性质，以及与 `packages/storage/sqlite-provider/src/{holds.ts, unit-storage.ts, leases.ts}` 的对应。

模型检查只说明有限范围内的设计性质，不证明源码精化。

## 为什么是这一处

一个工作进程持有一个单元时，客户端 `Holds`、本地独占锁 `unitStorage` 与服务端 `Leases` 之间存在三条异步交错边界：
1. `open()` RPC 在途时并发 `release()`；
2. `letGo` 正在退还单元时并发 `commit()`；
3. `letGo` 已解本地锁但尚未释放服务端租约时并发 `read()`。

## 性质表

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `ClientServerEpochAgree` | 无在途 RPC 与放手流程时，客户端缓存的 epoch 与服务端持有状态一致 | 客户端保留已释放租约的幽灵 epoch，后续提交持续遭 `epoch_not_current` |
| `NoCommitWithoutLease` | 本地 `commit()` 绝不在服务端租约已释放之后执行 | 失去租约的进程仍写本地 SQLite 文件，与新持有者冲突 |
| `ReadNeverClaims` | 只读路径 `read()` 在单元放手期间绝不反手 `claim()` 抢回单元 | 违反「只读不认领」语义，阻断单元正常回收 |

## 配置与预期

上界：`MaxOps = 4`，单连接单单元，覆盖 `open`/`release`/`letGo`/`commit`/`read` 交错。

| 配置 | 负控开关 | 预期 |
| --- | --- | --- |
| `handoff` | 全部 `FALSE` | 三条性质全部通过（exit 0） |
| `bad-open-release-race` | `NoOpenVersionFence = TRUE` | 违反 `ClientServerEpochAgree`（exit 12） |
| `bad-letgo-commit-race` | `FastPathSkipsLetGo = TRUE` | 违反 `NoCommitWithoutLease`（exit 12） |
| `bad-read-reclaims` | `ReadEntersLetGo = TRUE` | 违反 `ReadNeverClaims`（exit 12） |

运行：`./run-tlc.sh [日志目录]`。

## 模型与实现

| 模型动作 | 实现位置 | 用例 |
| --- | --- | --- |
| `StartOpen`、`StartRelease`、`ClientReceiveOpen` | `holds.ts` 的 `open`、`released`、`lost` | `tests/holds.spec.ts` |
| `StartLetGo`、`CommitHoldDomain`、`ReadDuringLetGo` | `unit-storage.ts` 的 `lettingGo`、`holdDomain`、`read` | `tests/unit-holder.spec.ts` |
