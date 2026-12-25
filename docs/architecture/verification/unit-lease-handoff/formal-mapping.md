# 单元租约客户端交接：性质、模型与实现的对应

本页说明 [UnitLeaseHandoff.tla](UnitLeaseHandoff.tla) 守住哪些性质，以及与 `packages/storage/sqlite-provider/src/{holds.ts, unit-storage.ts, leases.ts}` 的对应。

模型检查只说明有限范围内的设计性质，不证明源码精化。

## 为什么是这一处

一个工作进程持有一个单元时，客户端 `Holds`、本地独占锁 `unitStorage` 与服务端 `Leases` 之间存在六条异步交错边界：
1. `open()` RPC 在途时并发 `release()`；
2. `letGo` 正在退还单元时并发 `commit()`；
3. `letGo` 已解本地锁但尚未释放服务端租约时并发 `read()`；
4. `open()` RPC 在途时，同一条连接上别的域被放手或核对；
5. `letGo` 先问各方这个单元能不能走，被问的一方要读这个单元才答得出；
6. 有人看着的单元闲下来时只歇写者，仍归本进程；这时被请放手，被问的一方读它要先重开它，不能等这次放手自己结束。

## 性质表

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `ClientServerEpochAgree` | 无在途 RPC 与放手流程时，客户端缓存的 epoch 与服务端持有状态一致 | 客户端保留已释放租约的幽灵 epoch，后续提交持续遭 `epoch_not_current` |
| `NoCommitWithoutLease` | 本地 `commit()` 绝不在服务端租约已释放之后执行 | 失去租约的进程仍写本地 SQLite 文件，与新持有者冲突 |
| `AskingIsServed` | 询问能不能走的那一段，单元照旧被持有，读得到 | 被问的一方读不到，只好答不能走，单元从此放不掉，工作进程越占越多 |
| `ReadNeverClaims` | 只读路径 `read()` 在单元放手期间绝不反手 `claim()` 抢回单元 | 违反「只读不认领」语义，阻断单元正常回收 |

## 配置与预期

上界：`MaxOps = 4`，单连接单单元，覆盖 `open`/`release`/`letGo`/`commit`/`read` 交错；别的域只建成一个动作：它推不推进这个域的版本。

| 配置 | 负控开关 | 预期 |
| --- | --- | --- |
| `handoff` | 全部 `FALSE` | 四条性质全部通过（exit 0） |
| `bad-open-release-race` | `NoOpenVersionFence = TRUE` | 违反 `ClientServerEpochAgree`（exit 12） |
| `bad-letgo-commit-race` | `FastPathSkipsLetGo = TRUE` | 违反 `NoCommitWithoutLease`（exit 12） |
| `bad-read-reclaims` | `ReadEntersLetGo = TRUE` | 违反 `ReadNeverClaims`（exit 12） |
| `bad-shared-version` | `SharedVersion = TRUE` | 违反 `ClientServerEpochAgree`（exit 12） |
| `bad-asking-refuses-read` | `AskingRefusesRead = TRUE` | 违反 `AskingIsServed`（exit 12） |
| `bad-asking-waits` | `AskingWaitsForGo = TRUE` | 违反 `AskingIsServed`（exit 12） |

运行：`./run-tlc.sh [日志目录]`。

## 模型与实现

| 模型动作 | 实现位置 | 用例 |
| --- | --- | --- |
| `StartOpen`、`StartRelease`、`ClientReceiveOpen` | `holds.ts` 的 `open`、`stand`、`released`、`lost`；`leases.ts` 的 `open` 认回同一持有者 | `tests/holds.spec.ts`、`tests/holds-agree.spec.ts` |
| `OtherDomainMoves` | `holds.ts` 在途的问按域作废 | `tests/holds-agree.spec.ts` |
| `WriterRests`、`Reopen`、`AskReads`、`AskDone` | `unit-claims.ts` 的 `depart`、`readsHere`、`leaveNow` | `tests/unit-storage-decisions.spec.ts`、`tests/unit-asked-to-leave.spec.ts` |
| `StartLetGo`、`CommitHoldDomain`、`ReadDuringLetGo` | `unit-claims.ts` 的 `hold`、`readsHere`、`depart`，`unit-storage.ts` 的 `read` | `tests/unit-holder.spec.ts` |
