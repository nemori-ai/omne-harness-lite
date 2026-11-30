# 新机制上的一批动作、卡片、压缩与插队：丢活体与取消之下

新机制的决定者每次叫醒从头算、只读执行记录。这份模型检查引擎补上的几样在这个前提下仍守得住：一批动作的屏障与先后，卡片轮次只呈现一次、人的答复优先，压缩一次准备至多一个任务，插队的控制只施一次，收尾与取消照旧要义务交清。规则在 [Agent 的规格](../../../SPEC.md#可替换的环)；一批、卡片的规则级模型另有 `CardRounds.tla`、`BatchOrder.tla`，本模型不重复它们的状态空间，只检查它们在「记录是唯一事实、活体随时可丢」之下的组合。

## 状态与对应

| 模型                                                          | 实现                                                                                                                                                                                  |
| ------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Want(Known)`、`Impatient`                                    | 决定者：固定为 `model()`；答「要压缩」时 `compact()`、再 `model()`；有提议时 `act({ ids: [a, b] })`；之后 `finish()`。脚本也可以不等这一批的答复就 `finish()`，引擎把收尾挡到义务交清 |
| `rec`                                                         | 执行记录：只增的序列                                                                                                                                                                  |
| `mem`                                                         | 活体内存里还没落盘的；只有坏的实现会把「已呈现」「已施控制」留在这里                                                                                                                  |
| `before`、`judged`                                            | 一个动作的「调用之前」的结论、准入的结论（`agent-passed`、`judged`）                                                                                                                  |
| `card-open`、`card-presented`、`card-answered`、`card-closed` | 卡片轮次的条目                                                                                                                                                                        |
| `reasked`                                                     | 同批另一个动作有了结论之后的重问                                                                                                                                                      |
| `sent`、`slot`、`custody`                                     | 一个获准动作发出、结果槽位、交保管                                                                                                                                                    |
| `act-fed`                                                     | 一批的答复喂回决定者                                                                                                                                                                  |
| `compact-asked`、`compact-fed`                                | 压缩任务的受理与结局                                                                                                                                                                  |
| `released`                                                    | 插队对在等的前台工具施的控制                                                                                                                                                          |
| `cancelled`、`terminal`                                       | 取消、收尾                                                                                                                                                                            |
| `effects`、`presents`、`releases`、`tasks`                    | 外界看到的次数：工具执行、卡片呈现、控制、压缩任务                                                                                                                                    |

`a` 排在前、有效果；`b` 排在后、与 `a` 不能同时进行。

## 性质

- `BarrierBeforeDispatch`：一批里任何动作发出之前，每个动作都有结论、没有开着的卡、至少一个获准。
- `RefusedSendsNothing`：一批里有动作判不了，这一批一个动作也不发，之前得到的允许也不算。为此放行只在本批再没有待判动作的那一遍落盘（`AllowNow`、`JudgeAll`）：实现里 `BatchJudging.judge` 一遍判完还有动作在等人时，这一遍的放行不写。
- `OrderRule`：`b` 发出之前，`a` 被拒或已有槽位。
- `NoDup`：工具执行、卡片呈现、插队的控制，每个动作至多一次，丢活体也一样。
- `CompactOnce`：压缩任务至多一个；压缩之后的准备不再要压缩。
- `AnswerWins`：人答过的卡，按人的答复判，重问的结论不覆盖它。
- `ObligationsClosed`：收尾（含取消的收尾）只在没有开着的卡、没有在等的动作、没有在途的压缩与模型调用时。
- `CancelQuiet`：取消之后不发动作、不呈现卡、不受理压缩、不发模型调用、不开新的一批。
- `NotStuck`：没收尾时总有一条不靠丢活体、插队与取消的进展路。

## 配置与开关

五个开关按特性收窄状态空间，每份配置只开它要检查的几样，才在仓库跑法的上限（单工位、768 MiB、120 秒）之内：`WithCompaction`（`model()` 能答要压缩）、`WithUrgent`（紧急输入能到）、`WithCancel`（会话能取消）、`WithCards`（准入能要人定）、`FullJudging`（「调用之前」能否决、准入能判不了）。

| 正控                        | 打开的                 | 丢活体                                                                                         |
| --------------------------- | ---------------------- | ---------------------------------------------------------------------------------------------- |
| `positive-batch.cfg`        | 卡片、完整的判断、取消 | 至多一次                                                                                       |
| `positive-urgent-calls.cfg` | 插队                   | 至多一次                                                                                       |
| `positive-urgent-cards.cfg` | 插队、卡片             | 不丢（卡片按主动控制关闭直接进记录，不经内存；卡在丢活体下只呈现一次由 `positive-batch` 覆盖） |
| `positive-compact.cfg`      | 压缩、取消             | 至多一次                                                                                       |

## 负控与见证

| 配置                      | 改坏了什么               | 违反                    |
| ------------------------- | ------------------------ | ----------------------- |
| `bad-no-barrier.cfg`      | 有一个获准就发（与 `BadEarlyAllow` 合开：放行只在判完时落盘就已蕴含屏障，单开抓不到） | `BarrierBeforeDispatch` |
| `bad-eager.cfg`           | 不看先后                 | `OrderRule`             |
| `bad-present-in-mem.cfg`  | 「已呈现」只在内存       | `NoDup`                 |
| `bad-reask-overrides.cfg` | 重问覆盖人的答复         | `AnswerWins`            |
| `bad-compact-again.cfg`   | 压缩之后的准备还能要压缩 | `CompactOnce`           |
| `bad-release-in-mem.cfg`  | 插队的控制只在内存       | `NoDup`                 |
| `bad-finish-open.cfg`     | 收尾不看义务             | `ObligationsClosed`     |
| `bad-early-allow.cfg`     | 一个动作获准就存         | `RefusedSendsNothing`   |

`witness-*.cfg` 各打破一条「永远不会」：人答了卡、压缩之后跑完一批、占位填了槽位、两个动作都发出、重问后关卡、带着一批的结果收尾。

每个负控与见证只打开它需要的开关。规模上限：一批两个动作，每个至多一张卡，丢活体至多一次，一次插队，一次取消，各特性按上表分在不同的配置里，没有一份配置同时检查全部特性的交错。模型通过只说明这个抽象与上限之内成立，不表示实现符合模型。

从仓库根运行，输出目录须不存在：

```sh
node scripts/with-test-slot.mjs --want 1 --min 1 python3 packages/model/tokenizer-tiktoken/verification/run_tlc.py packages/agent/agent/verification/loop-batch tmp/formal-agent-loop-batch --jar "$TLA2TOOLS_JAR"
```

## 证明到契约测试

| 性质                    | 测试断言                                                                                                                         | 用例                                                                                                                                                                                                                                                                                                                                                                                                                           | 去掉什么会变红                                       |
| ----------------------- | -------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------- |
| `BarrierBeforeDispatch` | 两个动作，一个要人定：另一个获准的在人答之前没被发出；写入者拒绝违反屏障的 `sent`                                                | `agent-contract/tests/loop-record.spec.ts`「sends nothing before every action of the batch is judged」                                                                                                                                                                                                                                                                                                                         | 折叠不判屏障                                         |
| `OrderRule`             | 有效果的动作在前：后一个在前一个有槽位之前不发；写入者拒绝越过的 `sent`                                                          | `agent-contract/tests/loop-record.spec.ts`「sends the allowed actions in the order they were named」                                                                                                                                                                                                                                                                                                                           | 折叠不判先后                                         |
| `NoDup`（呈现）         | 卡呈现之后丢活体：新活体只重读，卡片端口只被呈现一次；记录不收第二次呈现                                                         | `agent-contract/tests/loop-record.spec.ts`「are presented, then answered or closed, each at most once」；`agent-host-local/tests/line-through/loop-crash-matrix.spec.ts`「presents each card once in all and goes on from its record the same」；`loop-cards.spec.ts`「presents the card once, lists it in the session while it waits」                                                                                        | 不记「已呈现」；折叠不拒已结束的轮次                 |
| `NoDup`（插队）         | 紧急输入受理之后丢活体：重放不再施控制，控制的操作身份认回                                                                       | `agent-host-local/tests/line-through/loop-urgent.spec.ts`「is not applied again by the next drive: Tool is told once in all, and the urgent input is taken」「moves the foreground tool call to the background, and the next take() takes the urgent input」；写入者拒绝不对应紧急输入的 `card-closed released`：`session-adapters/tests/journal-loop.spec.ts`「refuses a card released for a submit that is no urgent input」 | 控制不派生身份；不跳过已写下的控制                   |
| `CompactOnce`           | 采用之后仍装不下：execution 以装不下失败收尾，压缩服务只被受理一次；记录不收没有「要压缩」在前的压缩，也不收压缩之后的「要压缩」 | `agent-contract/tests/loop-record.spec.ts`「compacts only after the model call that needed it」「does not compact twice for one preparation」                                                                                                                                                                                                                                                                                  | 压缩后用 `prepare` 不用 `resume`；折叠不判压缩的前提 |
| `AnswerWins`            | 人答了 a 的卡，同时 b 得出结论触发重问：a 按人的答复判                                                                           | 单动作：`agent-host-local/tests/line-through/loop-cards.spec.ts`「hands the answer back to admission」「refuses the action when admission asks the card a person just answered again」；重问：`agent-host-local/tests/line-through/loop-batch.spec.ts`「keeps the person's answer when the person answered the card before it was withdrawn」「asks the waiting one again」                                                    | 重问覆盖答复                                         |
| `ObligationsClosed`     | 开着卡时收尾被写入者拒绝；取消后卡被作废、动作交保管才收尾                                                                       | `agent-contract/tests/loop-record.spec.ts`「owes each sent action without a slot and each open card」                                                                                                                                                                                                                                                                                                                          | 义务不含卡或已发出的动作                             |
| `CancelQuiet`           | 取消后人答卡：不发动作；记录不收取消之后的判断、发出、呈现与答复                                                                 | `agent-contract/tests/loop-record.spec.ts`「present and answer nothing once cancelled」「judges an action once」                                                                                                                                                                                                                                                                                                               | 取消后仍判批                                         |
