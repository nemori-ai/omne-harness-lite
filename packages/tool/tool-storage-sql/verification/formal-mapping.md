# tool-storage-sql 形式模型对照

正控要求 TLC 完成检查且没有错误；负控只开一处违约，要求 TLC 以点名性质的反例结束。模型只证明列出的有限状态和前提，不证明实现。

## SnapshotCache

模型 [SnapshotCache.tla](models/snapshot-cache/SnapshotCache.tla) 描述一个账本域：
- 存储只接受带期望修订号的提交。保管者是一个进程里全部提交的入口。
- 一次提交分两步：存储先应用它，答复后到保管者。中间这段时间，读 Worker 已经看得到这次写。
- 答 `unknown` 的提交可能还排在存储里，之后任何时候都可能落下（`LateLand`）。
- 前提是本进程是这个库文件唯一的写者。别的写入者（`OtherWriter`，绕过保管者）在支持的部署之外。打开它的正控证明：写入、快照与收不回的事都不依赖这个前提；只有「没有」依赖它。

以下部分不建模，由 `tests/ledger-keeper.spec.ts` 守：
- 快照被当作整个域的内容。只知道部分记录的快照，一律问存储。
- 快照怎样由写集合算出。
- 修订号 0 的按键读记成整份的空快照。规格写明生效的提交总推进修订号，整域删除回到 0，所以修订号 0 的域没有记录。
- 同一进程里同一个域并发的两次提交。
- 存疑的域超过上界时整个保管者都问存储。
- 租户的到期索引（`src/due-index.ts`）。它用同一个判据 `settled`，在途与存疑都按「改到期项的提交」算。改它的提交不以索引为条件，但每次提交的到期写只碰自己域的项：不同域的项互不相交，同一个域的两次提交由域的修订号排成至多一次生效。所以按答复的先后折进去，与存储按应用的先后得到的是同一份。真实提供者上的性质用例逐步比对它与冷读，比对包括 `ORDER BY due_at, key, kind, name` 的平手次序。

真实提供者上的性质用例（`over the real provider` 一组）逐步比对保管者的答复与一份冷读。

| 性质                           | 守的规则                                                                 | 代码位置                                                                                                                                                                  |
| ------------------------------ | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `SnapshotIsStoreAtItsRevision` | 快照的修订号等于存储的修订号时，快照就是存储的内容                       | [ledger-keeper.ts](../src/ledger-keeper.ts) 的 `afterCommit`（提交答已提交时快照随同一次写前进）                                                                          |
| `SnapshotIsAPastContent`       | 快照总是存储曾经有过的内容，按它决定的写要么在同一修订号被接受，要么被拒 | `afterCommit` 的冲突与未知分支丢掉快照；`refuted` 判断被断言域的快照                                                                                                      |
| `ReadIsAPastContent`           | 读取答出的内容总是存储曾经有过的内容                                     | `planRecord` 答快照里有的记录；`Crossings`：读取途中有同域提交经过时，答复不成为快照                                                                                      |
| `DeedOnCurrentContent`         | 收不回的事所依据的内容，就是它的提交生效时存储的内容                     | 收不回的事只在提交答已提交之后做                                                                                                                                          |
| `AbsenceIsCurrent`             | 答「没有」所依据的内容，就是当时存储的内容                               | `planRead` 与 `planRecord` 只在 `settled` 时由整份快照答「没有」；`settled` 要求没有提交在途（`Crossings.idle`）、没有存疑（`doubt`）；提交的答复在在途计数归零之前折进快照 |

| 配置                                 | 种类 | 预期                                                                       |
| ------------------------------------ | ---- | -------------------------------------------------------------------------- |
| `SnapshotCache-positive.cfg`         | 正控 | 五条不变式都成立                                                           |
| `SnapshotCache-without-premise.cfg`  | 正控 | 开着别的写入者，除 `AbsenceIsCurrent` 以外的四条都成立                     |
| `SnapshotCache-assume-applied.cfg`   | 负控 | 违反 `SnapshotIsAPastContent`（答复未知时把快照当作已写入而前进）          |
| `SnapshotCache-deed-on-read.cfg`     | 负控 | 违反 `DeedOnCurrentContent`（按读取答出的内容直接做收不回的事）            |
| `SnapshotCache-other-writer.cfg`     | 负控 | 违反 `AbsenceIsCurrent`（别的写入者绕过保管者）                            |
| `SnapshotCache-absent-in-flight.cfg` | 负控 | 违反 `AbsenceIsCurrent`（提交在途时用快照答「没有」）                      |
| `SnapshotCache-forget-doubt.cfg`     | 负控 | 违反 `AbsenceIsCurrent`（答过 `unknown` 之后仍用快照答「没有」，晚到的写落下） |
