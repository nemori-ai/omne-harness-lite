# 认回、准入等待与过闸：性质、模型与实现的对应

四个模型各检查[包组规格](../../SPEC.md)的一条规则：[RecallAtCommit.tla](models/recall-at-commit/RecallAtCommit.tla) 检查「认回在提交时做」（规格「身份与认回」），[RecallOwnRecord.tla](models/recall-own-record/RecallOwnRecord.tla) 检查 `recall: 'never'` 的身份由调用方自己的记录认回（同一节），[AdmissionWait.tla](models/admission-wait/AdmissionWait.tla) 检查准入点的有界等待（规格「准入等待」），[SettleGate.tla](models/settle-gate/SettleGate.tla) 检查「提交不逐次同步、对外之前过闸」（规格「落盘与过闸」）。每个目录的 `check.py` 要求正控以 0 退出并完成搜索，每份负控以 12 退出并且只违反点名的那一条。模型只证明列出的有限状态，不证明实现。

## RecallAtCommit

一个操作有若干次调用（含另一个进程的重试）与若干代次。调用方只在代次 g 是早先调用的回滚回执时才换到 g + 1。存储执行之前先认同一身份的回执，认到就原样答它并标明认回；答复丢失的调用方再次发送之前先问存储。

| 性质         | 含义                                       | 规格不变式 |
| ------------ | ------------------------------------------ | ---------- |
| `AtMostOnce` | 所有代次、所有调用加起来，写至多生效一次   | ST-3       |
| `OwnIsOwn`   | 把已提交回执当成自己的那个调用确实执行了它 | ST-3       |
| `OneWriter`  | 至多一个调用执行了写                       | ST-3       |

| 配置                         | 去掉的规则                                 | 预期              |
| ---------------------------- | ------------------------------------------ | ----------------- |
| `RecallAtCommit-positive`    | 无                                         | 三条不变式都成立  |
| `RecallAtCommit-no-mark`     | 答复不标认回，调用方把每份回执都当成自己的 | 违反 `OwnIsOwn`   |
| `RecallAtCommit-blind-retry` | 答复丢失后不问存储，直接发下一代次         | 违反 `AtMostOnce` |

| 模型              | 代码                                                                                                                             |
| ----------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| `Commit` 认到回执 | `sqlite-provider/src/worker/group.ts` 的 `admit` 答 `recalled: true`；同组同身份的等待者在 `settleReceipt` 里答 `recalled: true` |
| `Commit` 执行     | 同文件的 `settleReceipt`：本条目自己的调用答 `recalled: false`                                                                   |
| `Take`、`Query`   | 消费者的提交适配：Session 的 Journal 提交、`session-storage-sql`、`model-storage-sql` 的提交                                     |

不覆盖：同身份异输入（`identity_conflict`，它不执行，与认回同一条路）；`recall: 'never'` 的身份（见 RecallOwnRecord）；`releases` 放回执。模型里的回执不删除，三条性质只对还留着回执的身份成立；调用方只在身份不会再来之后放它的回执（规格「身份与认回」）。

## RecallOwnRecord

一个操作的身份声明 `recall: 'never'`，存储不留回执。参加者有自己的操作记录，与写在同一个事务里写下，靠它认出同一操作：记录在，就不再写。发出的提交可能在调用方的答复丢了之后才执行。答复丢了的调用方先问存储：存储只知道这个身份还有没有提交在途；不在途了，调用方再读自己的记录。

| 性质           | 含义                                   | 规格不变式 |
| -------------- | -------------------------------------- | ---------- |
| `AtMostOnce`   | 所有调用与重送加起来，写至多生效一次   | ST-3       |
| `OwnIsOwn`     | 把写当成自己做的那个调用确实做了它     | ST-3       |
| `AbsentIsTrue` | 调用方得出「没提交」时，写确实没有生效 | ST-6       |

| 配置                        | 去掉的规则                                         | 预期                |
| --------------------------- | -------------------------------------------------- | ------------------- |
| `RecallOwnRecord-positive`  | 无                                                 | 三条不变式都成立    |
| `RecallOwnRecord-own-first` | 调用方先读自己的记录，再等存储答不在途             | 违反 `AbsentIsTrue` |
| `RecallOwnRecord-no-dedupe` | 参加者不按自己的记录认出同一操作，再执行一次就再写 | 违反 `AtMostOnce`   |

正控对「全部调用都有了结局」写成显式的终止步，其余卡住的状态仍按死锁报告。

| 模型                     | 代码                                                                                                                                                                                                                                                                                                                                                                                                                     |
| ------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `Run` 认出自己的记录     | Agent 日志：`session-storage-sql/src/worker/execution-record.ts` 的 `publish` 先查 `er_operation`，有就答操作冲突并回滚；预准入：同文件的 `saveIntent`、`fixOutcome` 查 `er_preadmission`；会话：`worker/entries.ts` 按 `input_digest` 判认回或冲突，`worker/participant.ts` 的 `recallOriginal`；Model：`model-storage-sql/src/commit.ts` 的 `write` 以 `md_operation` 的 `ON CONFLICT DO NOTHING` 答 `operation-bound` |
| `Query` 的「不在途」     | `sqlite-provider/src/query.ts`：调用时已在待决索引答 `unknown`；Worker 往返之后再查待决，五项证明齐全答 `settled`；`worker/execute.ts` 对 `never` 不读回执                                                                                                                                                                                                                                                               |
| `Query` 之后读自己的记录 | Agent 日志：`session-adapters/src/cordis/journal-read.ts` 的 `recordedStanding`，`standingOf` 答 `settled` 之后才读 `er_operation`，调用处是 `agent-journal.ts` 的 `settleHeld`；会话：`session-storage-sql/src/commit.ts` 的 `resolve`、`settledThrough`、`generationFrom`；Model：`model-storage-sql/src/commit.ts` 的 `attempt` 先 `settleUnresolved` 问存储，再 `readCall` 读绑定                                    |

不覆盖：回滚之后换下一次尝试的代次（同 RecallAtCommit 的代次规则）；多个身份；存储之外的读者。

## AdmissionWait

四个准入点用同一个结构，所以只建一个。一个请求要占它的份额一个位置、本域一个位置、一个全局位置和若干字节；份额是这次请求替谁做的，域加份额是一条流。请求空闲、等待、持有预留或已离开。一条流里的等待者按到达顺序，流之间轮转；列表满时请最长的那条流最新的等待者离开，给短的流让位。每一步改变持有者或等待者之后扫一遍。

| 性质                      | 含义                                                                                                             | 规格不变式 |
| ------------------------- | ---------------------------------------------------------------------------------------------------------------- | ---------- |
| `Bounded`                 | 等待者数不超过上限                                                                                               | ST-10      |
| `DeadlineKept`            | 没有等待者等过期限                                                                                               | ST-10      |
| `WithinCapacity`          | 持有的预留不超过个数、字节、每域与每个份额的上限                                                                 | ST-10      |
| `NoOvertake`              | 同一条流里后到的不先于先到的拿到；新来的不越过在等的                                                             | ST-10      |
| `NoIdleFit`               | 每一步之后，轮到的等待者里没有现在就放得下的                                                                     | ST-10      |
| `NothingSentWhileWaiting` | 等待者不持有预留，因此什么都没有发出                                                                             | ST-10      |
| `FairTurn`                | 一条在等的流，它的域满着时同域别的流至多各得一次发放就轮到它；只被全局资源挡着时，别的流至多各得一次             | ST-25      |
| `LightKept`               | 一个请求被满的列表拒绝或请走，只在它所在的流的等待者数不少于判满范围里最长的流减一的时候                         | ST-25      |

两组取值。前四份配置：4 个请求、3 个域、各自只有域自己的份额、每域 1 个位置、全局 2 个位置与 2 个字节、期限 2 拍；请求 `c` 占 2 个字节，会被全局字节挡住。后三份配置：一个域两个份额，甲 5 个请求、份额上限等于每域的 3，乙 2 个请求、份额上限 1，全局 4 个位置，期限 1 拍。

| 配置                        | 去掉的规则                               | 预期                  |
| --------------------------- | ---------------------------------------- | --------------------- |
| `AdmissionWait-positive`    | 无                                       | 全部不变式成立        |
| `AdmissionWait-shares`      | 无（两个份额的那一组取值）               | 全部不变式成立        |
| `AdmissionWait-jump`        | 新来的请求放得下就直接拿，不先排队       | 违反 `NoOvertake`     |
| `AdmissionWait-no-rescan`   | 到期与中止之后不重扫                     | 违反 `NoIdleFit`      |
| `AdmissionWait-wake-all`    | 扫描时放行全部等待者                     | 违反 `WithinCapacity` |
| `AdmissionWait-fifo`        | 流之间不轮转，全体按到达顺序             | 违反 `FairTurn`       |
| `AdmissionWait-no-push-out` | 列表满了一律拒绝新来的，不问是谁占满的   | 违反 `LightKept`      |

| 模型                         | 代码（`sqlite-provider/src/waiting.ts`）                                                       |
| ---------------------------- | ---------------------------------------------------------------------------------------------- |
| `Arrive` 入队再 `Settle`     | `acquire`：先入队，再 `scan`                                                                   |
| `ArriveFull` 的让位          | `acquire`：列表满时 `hasRoom` 请最长的流最新的等待者离开，它得到 `full`                       |
| `ArriveFull` 的拒绝          | `acquire`：新来的所在的流不比最长的少两个，答 `full`。永远放不下的请求由配置关系排除（`ASSUME`） |
| `Release`                    | 预留的 `release` 之后 `scan`                                                                   |
| `Leave`                      | 期限到或 `signal` 中止：移出等待列表，再 `scan`                                                |
| `Pick`、`Grants`、`Turned`   | `scan`：按轮转的次序看每条流最老的等待者，放得下给预留并把这条流排到最后；被份额或本域挡住的跳过；被全局挡住停止 |

`shares` 一份要跑约五分钟（十四万个状态），`check.py` 每份配置的时限缺省 600 秒。

不覆盖：关闭时全部等待者答 `closing`；读的期限计入 `readQueueTimeoutMs` 的全程，模型只当成一个期限；份额的上限在模型里按份额给，代码里没给份额的请求用每域的上限、给了的用配置里的一个数；更大的规模与真实时长。

## SettleGate

两个租户域加一个系统域。租户域的提交生效时不落盘；一次同步盖住开始时已生效的提交。系统域每次提交都落盘。一个效果先进闸、再离开：进闸时定下它带的内容，离开要等一次同步盖住进闸那一刻已生效的全部提交。系统域的提交先被受理、再执行：执行要等每个租户域都同步到受理那一刻。盘上每个域留着一个前缀：至少是同步答过的，至多是已生效的，因为内核会自己写回。断电之后什么都不再动。

| 性质 | 含义 | 规格不变式 |
| --- | --- | --- |
| `EffectAfterSync` | 每个已离开进程的效果，它可能依据的提交都在盘上 | ST-26 |
| `DurablePrefix` | 盘上留下的提交对「可能依据」封闭：一条提交在盘上，它可能依据的提交也在 | ST-27 |
| `NoFalseSync` | 同步答过「已落盘」的提交，盘上确实有 | ST-26 |

「可能依据」的定义是前提，不是结论：一条提交可能依据本域与系统域更早的提交；系统域的提交还可能依据它被受理时已生效的任何提交；一个租户的效果可能依据这个租户的域与系统域，不依据别的租户（规格「资格与作用域」：另一作用域看到的和什么都没有完全一样）。

| 配置 | 去掉的规则 | 预期 |
| --- | --- | --- |
| `SettleGate-positive` | 无 | 三条不变式都成立 |
| `SettleGate-no-gate` | 效果不等同步就离开 | 违反 `EffectAfterSync` |
| `SettleGate-late-content` | 效果带上进闸之后才看到的内容 | 违反 `EffectAfterSync` |
| `SettleGate-no-pre-sync` | 系统域的提交不等租户域同步 | 违反 `DurablePrefix` |
| `SettleGate-retry-after-failure` | 同步失败之后重试并答成功 | 违反 `NoFalseSync` |

取值：两个租户域、至多四次提交、一个效果。

| 模型 | 代码 |
| --- | --- |
| `CommitTenant` | `sqlite-provider/src/worker/open.ts` 的 `applySyncMode`：租户域用 `synchronous=NORMAL`；`writer-client.ts` 把每个可能写的请求报给 `durability.ts` 的 `sent` |
| `SyncStart`、`SyncDone` | `durability.ts` 的 `#cover` 与 `#fly`：先等此前发出的写请求有答复，再同步 WAL；一次同步盖住「最小的没答序号减一」 |
| `SyncFail` | `#fly` 的失败分支：账本标坏，域隔离，此后 `sync` 答 `unknown` |
| `AskSystem`、`CommitSystem` | `commit.ts` 与 `register.ts`：系统域的请求发往写 Worker 之前先 `durability.sync()` |
| `EnterGate`、`Leave` | 各出口：`server-entry` 的 `writeAnswer` 与 `SseStream`（内容入队之后才等闸）；Model 发送边界的 `beforeStart`；应用装配的各行（`apps/harness-server/SPEC.md`「对外之前过闸」） |
| `KernelWritesBack`、`PowerLoss` | 环境，不是代码 |

不覆盖：模型里一次同步盖住开始时的全部提交，实现里盖住的是已有答复的那一段（更少，所以更保守）；同步的等待上限；检查点与 WAL 重写（依据 SQLite 的语义）；出口有没有列全（靠仓库规则 `outbound-effects-registered` 的登记）；存储之外自己落盘的文件（各行在写之前过闸，同 `EnterGate`）。
