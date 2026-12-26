# SharedContent：共用内容在有界命令上的分次写入

本目录的模型检查 Session 共用内容的分次写入。规则归包组规格「[与 Agent 的同日志参加与解释](../../../../SPEC.md#与-agent-的同日志参加与解释)」里有读者的材料一段，与「[日志与提交](../../../../SPEC.md#日志与提交)」里条目内容不可删的规定。内容没有大小上界，存储的一条命令有上界，所以大内容切成分片，分几次提交，记录在全部分片都在的那次提交里才点名它。蓝本是 Model 请求正文的 [RequestBody](../../../../../model/model-storage-sql/verification/models/request-body/formal-mapping.md)。模型只证明列出的有限状态，不证明实现。

## 1. 建模的对象

一个租户域，两份内容 `c1`、`c2`，三个分片 `p1`、`p2`、`p3`。`c1` 由 `p1`、`p2` 拼成，`c2` 由 `p3`、`p2` 拼成，所以 `p2` 被两份内容共用。分片按自己的摘要存。

同一个写入者代次里有几个写入者同时写（不同的会话、同一会话的不同提交），清扫也可以和它们交错。进程可以倒下，倒下结束这一代与全部在途的尝试，存储留着。记录的提交可以因为会话自己的原因被拒绝。

与 RequestBody 不同的地方有三点：

- 内容被不止一条记录共用。
- 同一个域里有不止一个写入者。
- 清扫按写入者代次，不要求在写入之前做完。

| 变量 | 含义 |
| --- | --- |
| `blobs` | 存储里的分片。每片是（归属，摘要，写入者代次，待认领）。正常配置的归属都是域 |
| `named` | 已提交的记录点名的内容 |
| `writer` | 每个写入者在途的尝试：阶段（空闲、写入、丢弃）与内容 |
| `generation` | 当前的写入者代次 |
| `swept` | 当前代次是否做过清扫 |
| `refusals` | 记录的提交被拒绝的次数，有上界 |

## 2. 规则

1. 分片按摘要取键，一个域里一个摘要只存一份。存一个已经在的分片什么都不改。
2. 新存的分片带待认领标记与写下它的写入者代次。
3. 记录的提交是一个事务：内容的每个分片都在，才写入点名它的记录，并在同一个事务里清掉这些分片的待认领标记。缺分片时提交以具名的答复停下，什么都不写，写入者补传后重交。
4. 记录的提交被拒绝时，这次尝试删掉它的内容里仍待认领的分片。
5. 新的写入者代次打开租户域时清扫：删掉更早代次写下、仍待认领的分片。同一代次里清扫可以做不止一次。

## 3. 性质

| 名称 | 种类 | 含义 |
| --- | --- | --- |
| `NamedComplete` | 安全 | 点名即完整：记录点名的内容，每个分片都在 |
| `NoOrphanAtRest` | 安全 | 当前代次清扫过、没有尝试在途时，没有待认领的分片 |
| `OneCopy` | 安全 | 同一个摘要的分片只有一份，不论谁写、写几次 |
| `NamedKept` | 动作性质 | 任何一步都不删掉记录点名的内容的分片，清扫也一样 |
| `Decided` | 活性 | 每次尝试最终有结局：记录提交成立，或尝试丢弃，或进程倒下 |

活性依赖公平假设：写入者在写入阶段补传缺的分片、提交记录、丢弃被拒的尝试，都最终发生。倒下与拒绝的次数有上界。

`NamedComplete` 只靠规则 3 成立，与清扫怎样做无关。规则 5 的「更早代次」守的是活性：清扫要是也删当前代次待认领的分片，同一代次里反复的清扫会让一个写入者一直补传，`Decided` 不成立。

## 4. 配置

上界：三个写入者，倒下至多两次（三个代次），拒绝至多两次。

| 配置 | 去掉的规则 | 必须得到 |
| --- | --- | --- |
| `positive` | 无 | 三条安全性质、`NamedKept` 与活性都成立 |
| `bad-name-early` | 规则 3 的核对：最后一个分片落下之前就点名 | `NamedComplete` 的反例，退出码 12 |
| `bad-sweep-ignores-claim` | 规则 5 的标记：清扫不看待认领标记 | `NamedKept` 的反例，退出码 13 |
| `bad-copy-per-writer` | 规则 1：每个写入者各存一份 | `OneCopy` 的反例，退出码 12 |
| `bad-sweep-ignores-generation` | 规则 5 的代次：清扫也删当前代次待认领的分片 | `Decided` 的反例，退出码 13 |

负对照是检查器的对照，不是应当成立的配置，不登记成正常的形式化任务。

运行：`TLA2TOOLS_JAR=<钉住的 tla2tools> python3 check.py --out <本目录之外的目录>`。它逐个配置运行 TLC，按上表判定，并把日志、状态目录与带模型和配置摘要的汇总写到 `--out`。

## 5. 模型到代码

| 模型 | 代码 |
| --- | --- |
| 分片的键（规则 1） | `src/worker/execution-record-schema.ts` 的 `sl_blob`，主键（tenant，digest）。`src/worker/shared-blobs.ts` 的 `storeSharedRow`：已在的行不改 |
| 待认领标记与写入者代次（规则 2） | `sl_blob` 的 `pending` 与 `generation` 两列，迁移 `012-shared-content-awaiting-a-record` |
| 存一片（`StoreBlob`） | `src/worker/execution-blobs.ts` 的 `storeBlobsAhead`：`blobs` 提交带写入者代次时，写下的行待认领。适配层是 `session-adapters` 的 `storeBlobsFirst`，每条命令不超过分片预算 |
| 内容怎样拼成 | `src/shared-content.ts` 的 `splitContent` 与 `expandContent`：一行是整份内容，或一串段，每段是一小段原文或一个子内容的摘要与长度；读回时按序拼接并核摘要与长度 |
| 记录的提交（`Publish`） | `src/worker/execution-record.ts` 的发布：`claims` 交给 `claimSharedContents`，点名的内容连同它点名的子内容都要在，缺了以 `content-missing` 停下，都在就清掉标记。信封行由 `storeSharedEnvelope` 写，子内容都在、拼起来与摘要相符才写 |
| 提交被拒绝（`Refused`） | 联合提交的结局 `refused`，模型里是环境 |
| 丢弃（`Discard`） | `src/worker/execution-blobs.ts` 的 `discardBlobs`：只删仍待认领的行。适配层是 `storeBlobsFirst` 与发布之后的 `discardAhead` |
| 清扫（`Sweep`） | `src/worker/execution-record.ts` 的 `sweep` 调 `sweepPendingContents`：只删别的代次留下、仍待认领的行 |
| 换代（`Crash`、`generation`） | 写入者代次。存储拒绝旧代次的提交，所以一个时刻只有一代在写 |

以模型为判据的用例在 `tests/shared-content-writes.spec.ts`：三个写入者、清扫与倒下任意交错，每一步核点名的内容读得回、静止时没有待认领也没有无人点名的行。

## 6. 模型不覆盖的

- 旧代次在换代之后还在提交。模型假定存储拒绝旧代次的写入，所以倒下与换代合成一步。
- 提交的答复丢失。记录的提交结果未知时按原操作认回，由 [LogCommit](../../log-commit/LogCommit.tla) 的 `RecoveryStable` 守。
- 信封本身。信封在记录的提交里随记录一起写，不先落。
- 分片的内容与切法：按序拼回等于原文、每片编码后不超过分片预算，由用例守。
- 读取：读回时核摘要与长度，缺片答不可用，由用例守。
- 分叉出的子会话在自己的域里读不到来源的正文。
- 记录删除之后的回收。会话日志点名的内容不删，所以认领之后的分片永远留着。
