# AttachedWorkspaces 的动作对到代码里不可分的一步

模型在 docs/architecture/verification/attached-workspaces/。「一步」指一次存储提交、一次过闸，或进程里不隔着提交的一段。
「落点」写这一步在哪个函数里提交；「现状」写到 2.2 底座（B9 夹具、B2、B5）为止有没有。

| 动作 | 不可分的一步 | 落点 | 同一次提交里写什么 | 现状 |
| --- | --- | --- | --- | --- |
| Attach | DRB 的一次提交，租户域（FULL，答了就在盘上） | `packages/drb/drb/src/transactions/` 新脚本（与 `createDrb` 同一处建），`drb-local/src/storage/participant.ts` 登记一个脚本名 | 新的一份（`onlyFor` 写这个会话）、经手、请求键（作用域 `tenant`）、待办「让这个会话选上它」 | 有 `createDrb`（一份、经手、请求键，能带 `onlyFor`）；没有待办，归 B7 |
| Ask 的提交 | 会话的一次 `change` 提交，会话域（NORMAL，答了未必在盘上） | `apps/harness-server/src/rows/drb-session/consumers.ts` `selectFor` → `management.change`；操作身份由请求键定（`deriveSessionOperation`） | 选择换成那一份；预期的选择由 `declaration.seen` 带（2.1 已有这个字段） | 有按键认回；`selectFor` 没带 `seen`，归 B7 |
| Ask 的过闸 | `storageSync.sync({tenant})` 一次 | 同上，`change` 答成之后、答 DRB 之前；用 `apps/harness-server/src/outbound-gate.ts` | 不写 | 没有，归 B7。夹具里「session, power cut」与「the answer of use, power cut」两行就是它 |
| Hear（换上了） | DRB 的一次提交 | 交待办的那一遍（与 `drb-notification/outbox.ts` 的 `drainOutbox` 同一个工人） | 去掉待办 | 没有，归 B7 |
| Hear（没换上） | DRB 的一次提交 | 同上 | 去掉待办，那一份释放（系统释放，写经手），两样同一次提交，分开就又多一个停机点 | 没有，归 B7；`closeDrb` 现在要人确认的依据，系统释放要另一条脚本 |
| Hear（没收到） | 什么都不提交 | 待办留着，下一遍用原来的键再问 | | 没有，归 B7 |
| Release | DRB 的一次提交；之前先读「谁在用」，那次读在答之前过闸 | `services/close.ts` 的闲置检查与 `Use.moved`；读 `Consumers.using` / `selected` | 释放、经手、发件箱 | 没有，归 B8；`using` 与 `selected` 没过闸，归 B7 |
| Switch | 会话的一次 `change` 提交 | `packages/session/session-access/src/select-resource.ts` | 换选条目 | 有（2.1） |
| Place | 会话的一次提交（步前） | `packages/session/session-adapters/src/cordis/working-directory-step.ts`、`working-directory-commit.ts` | 工作目录块 | 有；几个工作区的块形状归 B3 |
| Tell | 会话的一次提交加一次过闸 | `session-adapters/src/cordis/model-telling-steps.ts`，请求出门之前的闸 | 变化提醒 | 有；重启之后重写完整的现状，归会话工作目录那个模型 |
| Call / GoOn / Return | 会话的一次提交；目录钉在受理的那条里 | 受理调用的提交；接着做时读钉住的 | 钉住的目录 | 有（2.1 核过换过之后重启不变） |
| Gate | `storageSync.sync` | `apps/harness-server/src/outbound-gate.ts` 的每个调用方 | 不写 | 有 |
| Stop / Start | 不是代码的一步。夹具里是一份磁盘的拷贝：被杀照原样，断电把会话的 WAL 截到上次同步的长度 | `apps/harness-server/tests/rows/drb-session/two-stores.ts` | | 有 |

## 夹具今天量到的（现有的 create 再 use，2026-12-24）

| 停在 | 被杀 | 断电 |
| --- | --- | --- |
| DRB 建好之后，会话还没换选 | 没选上，留下一份没人用的 | 同左 |
| 答了 create 之后 | 同上 | 同上 |
| 会话换选提交之后 | 选着它 | 没选上，留下一份没人用的 |
| 记完「开始用」之后 | 选着它 | 同上 |
| 答了 use 之后 | 选着它 | 没选上，留下一份没人用的：已经答了「用上了」又没了 |

重开之后跑一遍闲置检查，留下的那一份不会被收掉。同一个键再建再用，每个停机点都选上原来那一份，不多建。

## 接着要当心的三处

- 模型里 `Release` 只在没有待办时做，所以系统释放的脚本要在同一次提交里核「没有欠着它的待办」，不能先读再写。
- 模型里 `Hear` 收到「没有」就删那一份；这一步之前别的会话可能已经选了它（派发跟着用同一份）。规格写的是「DRB 删掉这一份」，模型只有一个会话，没有查这一格。
- `Ask` 的答复要在过闸之后；过闸失败答「不知道」，会话那次提交其实已经在，下一遍按键认回。

## B3、B4、B6、B10 之后的落点（2026-12-24）

| 动作 | 现在在哪 | B7 要接的地方 |
| --- | --- | --- |
| Attach 的提交 | `drb/src/transactions/attach.ts` 的 `attach`：新的一份（或调整）、只读留下的记号、请求键与结局，一次提交。请求键的作用域是 `attached/<会话>`，`use` 与 `leave` 走同一条，作用域 `use/`、`leave/` | 待办写进这一次提交；`record.made` 就是待办要让会话选上的那一份 |
| Ask | `drb/src/services/attached.ts` 的 `select`：带请求键与 `record.expected` | 会话一侧还没过闸 |
| Hear | 同一处的 `ended` → `transactions/attach.ts` 的 `endAttach`：只记结局一次 | 没换上时把 `record.made` 释放，和 `endAttach` 同一次提交；了结待办也在这里 |
| 同一个键再来 | `recalled` 先读记录；结局是「拒绝」就照答；「做完了」仍会再问会话一次，因为没过闸的换选断电会丢 | 过闸做完之后，「做完了」可以直接答，不用再问 |

会话那一侧认同一个操作号时比内容，内容变了（DRB 的修订号前进了）答 conflict，适配把它答成「拒绝」。第一次答「不知道」之后 DRB 又被人调整，再问就会落进这一格：B7 要先按操作号查会话有没有做过，再去核目标。

## 写的范围放没放宽（B10）怎样判

`apps/harness-server/src/rows/drb-session/widening.ts` 的 `opens`，经使用者端口给 DRB 用。DRB 不看范围，只交前、后、点名的与记号四组成员。判的是「都答得出之后」的样子，所以有一个答不出时宁可拒绝。任意操作串的性质测试在 `tests/rows/drb-session/widening.spec.ts`，跑过 6 万串。

## B7、B8、B9 之后的落点（2026-12-25，取代上面两张表里「归 B7」「归 B8」的格）

| 动作 | 不可分的一步 | 落点 |
| --- | --- | --- |
| Attach | 租户域一次提交：新的一份、经手、请求键、只读记号、待办 `select` | `drb/src/transactions/attach.ts` 的 `attach` |
| Ask | 会话的一次 `change` 提交，操作号由请求键定；内容对不上（DRB 的修订号变了）或 DRB 已不在用时，先按操作号查做过没有 | `rows/drb-session/session-side.ts` 的 `sessionOps.select`，在持有这个会话的进程里做 |
| Ask 的过闸 | `storageSync.sync({tenant})`，之后才答「换上了」；不成就答不知道 | 同上，`onDisk` |
| Hear（换上了） | 租户域一次提交：结局、去掉待办 | `drb/src/services/finish.ts` → `endAttach` |
| Hear（没换上） | 租户域一次提交：结局、去掉待办、那一份释放；别的会话已经用着或读不出谁在用时只了结，留给收场表 | 同上，`release` 一栏 |
| Hear（没收到） | 不提交；待办由发件箱的那一遍、闲置检查之前的那一遍再问 | `drb-notification/outbox.ts`、`rows/drb/maintenance.ts` 的 `selectOwed` |
| Release | 租户域一次提交，提交时核：还只为一个会话、没有欠着的待办、读影响之后没有新的操作 | `drb/src/services/tend.ts`，表是 `drb-contract/src/only-for.ts`；叫起处是 `Use.moved` 与 `Close.idle` |
| 谁在用、选着什么 | 读完之后过闸才答 | `sessionOps.stands` |

一个会话的挂与拿、与补办待办，在持有租户的那个进程里排队（`finish.ts` 的 `inTurn`，`rows/drb/held.ts` 的 `attach`）：不排队时，一处答了「没换上」并释放，另一处可能在会话换回来之后又让它选上已经释放的那一份。

## formal-mapping「落成哪些检查」四条的用例与负对照

| 检查 | 用例 | 改坏了会红的负对照 |
| --- | --- | --- |
| 每个停机点 | `tests/rows/drb-session/stops.spec.ts` 第一组（六种情形，每次提交、每次落盘、每个答复之后，被杀与断电各一次）与「ends attached wherever it stopped…」 | 同文件 `goes wrong without the todo` |
| 过闸在答复之前 | `consumers.spec.ts`：「answers done only once it is on disk…」「says nothing it could lose…」 | 同文件核先后次序；`stops.spec.ts` 的 `goes wrong without the gate` |
| 任意次序 | `packages/drb/drb/tests/stops.property.spec.ts`（内存两处存储，1500 串）；`stops.spec.ts` 最后一条（真 SQLite，8 串） | 性质测试的 `goes wrong without the key` |
| 丢掉没过闸的一段 | 上两处的「power cut」 | 性质测试的 `goes wrong without the gate` |
