# 一个会话在文字与通话之间来回换：性质、模型与设计的对应

本页说明 [LiveSwitch.tla](LiveSwitch.tla) 守住哪几条性质，模型的变量和动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

人眼里只有一个会话，下面叫它 anchor。打字与通话是它的两种说话方式，换的是它选的环：

1. 人按通话：anchor 的环改选成 `live`，同一次提交受理一条接听。
2. `live` 环的那一轮是前台，只转手：开通话；从 anchor 此刻分叉派出一个后台会话；把委托、人打的字、通话输入来源的原件交给它；把它的来话交回通话。
3. 通话收场时前台把环改选回去。后台会话留着，是 anchor 的子会话，它之后的来话照常是 anchor 的输入。

四个领域各做一段。Session 管环的选择、带改选的受理与失败时输入的归还，规则在 [Session 的规格](../../../../packages/session/SPEC.md#受理与输入)。Agent 的官方环 `live` 管前台怎样走，规则在 [Agent 的规格](../../../../packages/agent/SPEC.md#可替换的环)的「官方的 live 环」。派发管后台会话怎样分叉出去，规则在 [Dispatch 的规格](../../../../packages/dispatch/SPEC.md#三种方式)。Live 管接听与通话的输入来源，规则在 [Live 的规格](../../../../packages/live/SPEC.md)。

一通调用自身的事件交付、命令去重与收场由 Model 的 `live-call` 模型守，这里当成已知：事件不丢、不重，结局是这通调用的最后一条。

## 性质

| 性质 | 说的是什么 | 违背的后果 | 规格 |
| --- | --- | --- | --- |
| `CallOnlyUnderLive` | 通话只开在 `live` 环的那一轮里 | 通话留在没有前台的会话里 | Agent 的节点表：通话是这次 execution 的义务 |
| `LegImpliesLive` | 有接听待取，会话选的就是 `live` | 接听没有人取，或落到别的环手里 | SE-49 |
| `LegNeverInTextRun` | 别的环的那一轮不取接听 | 文字的环拿到一条它接不了的接听 | SE-49 |
| `SelectionSettles` | 没有轮在跑、没有接听待取时，会话选的不是 `live`，除非上一轮是被取消的 | 挂断之后会话还停在通话的环上 | AG-64 |
| `OneBack` | 整通通话至多派出一个后台会话 | 改口交给了另一个不知前情的会话 | AG-64 |
| `BackConfig` | 后台会话的环是换成通话之前选的那个，不是 `live` | 后台会话又开一通通话；或换了一套配置办事 | AG-64、AG-66 |
| `BackForked` | 接通之前 anchor 日志里的每一条都在后台会话的前情里 | 办事的会话不知道之前聊过什么 | AG-64 |
| `BackKept` | 挂断不撤回后台会话 | 挂断让办到一半的事消失 | AG-64 |
| `HandedOnce` | 一件委托至多交给后台会话一次 | 一件事办两遍 | AG-64 |
| `TypedNeverDropped` | 人打的字交给后台会话，或留给原来的环，不被前台吞掉 | 通话前刚打的那句话没有人答 | AG-64 |
| `SaidOnlyWhileOpen` | 话只说进开着的那通通话 | 上一通的答复被说进下一通 | Agent 的「官方的 live 环」 |
| `IntakeOnlyInCall` | 通话输入来源的条目只在通话开着时受理 | 挂断之后屏幕还在被送进会话 | LV-9 |
| `IntakeKeptForBack` | 条目的文字给了通话的，整条由前台留着，或已随交出给了后台会话，或在那通通话收场、那一轮被取消时清掉 | 前台说得出屏幕上有什么，后台却拿不到原图 | AG-67 |
| `IntakeOnlyWithHand` | 后台会话不因一条普通条目单独收到东西 | 后台的花费跟着来源的节奏涨 | AG-67 |
| `HeldHandedOnce` | 交出之后前台不再留着交过的条目 | 同一份原件随两次交出各到一遍 | AG-67 |
| `UrgeAtOnce` | 写了 `wake` 的条目当场给了后台会话 | 盯着的那件事发生了，后台却要等人下一次开口才知道 | AG-67 |
| `HeldEndsWithCall` | 前台留着的只有开着的那一通的条目；通话收场就清掉 | 上一通的画面随挂断之后打的字到了后台 | AG-67 |

## 模型与设计

| 模型 | 设计里的含义 |
| --- | --- |
| `sel`、`prev` | 会话选的环；最近一次改选之前选的环（块 `session.loop-selection`） |
| `pend`、`log` | 已受理而没有被取走的输入；anchor 的会话日志 |
| `run` | 有没有未终结的一轮，它的环在开始时定下 |
| `call`、`opened`、`hung` | 这次 execution 开着的通话；这一轮开过通话没有；有一通刚收场还没改选回去 |
| `mem` | 前台活体的内存。派没派过后台会话不看它 |
| `backs`、`backLoop`、`backPrefix`、`backGot` | 后台会话：有没有、它的环、分叉点、交给它的东西 |
| `PressCall` | Live 交接听：带改选的一次受理 |
| `StartRun` | 开一轮，环取会话此刻选的 |
| `TextStep`、`TextFinish` | 别的环的那一轮：取输入、问模型；接听不交给它 |
| `LiveOpen`、`LiveOpenFail` | 一批里有接听时先开通话；没接通或被否决 |
| `Spawn` | `agent` 节点：方式 `spawn`，不等 |
| `LiveDeleg`、`LiveTyped` | 用 `Agents message` 交给后台会话，带上前台留着的条目并清空；后一样另用 `live_say` 让通话知道 |
| `LiveIntake` | 用 `live_say` 让通话知道；普通条目留进 `held`，写了 `wake` 的（模型里的 `urge`）连同留着的一起用 `Agents message` 当场交给后台会话 |
| `held`、`dropped` | 前台留着、等下一次交出的条目（环图的变量）；通话收场或这一轮被取消时清掉的那些，只为检查用 |
| `LiveBack` | 后台会话的来话：进日志，通话开着就 `live_say` |
| `LiveEnded`、`Restore` | 通话的结局，前台清掉留着的条目；`select_loop` 改选回去，一通只改一次 |
| `Fallback`、`FailEnd` | 没有接听可开：改选回去；这一轮还有人打的字就以失败收尾，这些字归还 |
| `Cancel` | 取消这一轮：通话中断，图不再走，环不会由它改回；留着的条目随这次执行的变量一起没了 |
| `BackAnswer` | 后台会话把结果交回 anchor，通话在不在都一样 |
| `IntakeEmit` | 通话输入来源交一条（普通的，或写了 `wake` 的），Live 只在通话开着时受理 |
| `FrontCrash` | 前台的活体丢了，只丢内存 |

`FailEnd` 之后模型里人打的字留在待取的输入里，下一轮照常开。真实系统里失败的一轮让会话等人，人按重试或再发一条才开下一轮。两者对这里的性质没有差别。

模型里交出总是成的。真实系统里交出可能失败或被挡，那时留着的条目同样清掉；这一条由环图的用例守（`packages/agent/agent/tests/live-intake.spec.ts`），不在模型里。实现里 `held` 是一列「份」：一条条目一份头带它的文字，每份原件各一份；模型里一条条目是一个元素。

## 配置

| 配置 | 改坏了什么 | 预期 |
| --- | --- | --- |
| `positive.cfg` | 无 | 通过 |
| `bad-split-press.cfg` | 改选与接听的受理分成两次提交 | 违反 `LegImpliesLive` |
| `bad-leg-into-text.cfg` | 别的环的那一轮也取接听 | 违反 `LegNeverInTextRun` |
| `bad-no-restore.cfg` | 通话收场不改选回去 | 违反 `SelectionSettles` |
| `bad-typed-before-open.cfg` | 前台照到达次序处理，不先开通话 | 违反 `TypedNeverDropped` |
| `bad-volatile-back.cfg` | 派没派过后台会话只看活体的内存 | 违反 `OneBack` |
| `bad-back-per-deleg.cfg` | 每件委托派一个后台会话 | 违反 `OneBack` |
| `bad-back-runs-live.cfg` | 后台会话用会话此刻选的环 | 违反 `BackConfig` |
| `bad-delegate-not-fork.cfg` | 后台会话只带交代，不分叉 | 违反 `BackForked` |
| `bad-withdraw-on-hangup.cfg` | 挂断时撤回后台会话 | 违反 `BackKept` |
| `bad-say-after-close.cfg` | 通话不在了还往里说 | 违反 `SaidOnlyWhileOpen` |
| `bad-intake-after-call.cfg` | 通话收场之后仍受理输入来源的条目 | 违反 `IntakeOnlyInCall` |
| `bad-intake-front-only.cfg` | 条目只给通话，前台不留 | 违反 `IntakeKeptForBack` |
| `bad-intake-at-once.cfg` | 普通条目当场交给后台会话 | 违反 `IntakeOnlyWithHand` |
| `bad-held-kept.cfg` | 交出之后不清空留着的 | 违反 `HeldHandedOnce` |
| `bad-urge-held.cfg` | 写了 `wake` 的条目照普通的留着 | 违反 `UrgeAtOnce` |
| `bad-held-over-hangup.cfg` | 通话收场不清留着的条目 | 违反 `HeldEndsWithCall` |
| `witness-*.cfg` 十二份 | 无；各断言一种情形到不了 | 各被打破：这种情形到得了 |

十二种到得了的情形：通话之后文字的那一轮读得到通话的记录；后台会话在挂断之后交回的结果被文字的那一轮读到；别的环的轮在跑时有接听在等；第二通的后台会话的前情里有第一通；被取消之后的下一轮把环改选回去；没接通之后环改选回去；归还的那句话后来被原来的环答了；后台会话的来话被说进通话；输入来源的条目随交出到了后台会话；写了 `wake` 的条目当场到了后台会话；人打的字到了后台会话；同一轮里接着开了第二通。

上界：至多两句打的字、按两次通话、一件委托、一条输入来源的条目（普通的或写了 `wake` 的）、前台活体丢一次、取消一次；会话起初选的环取两种。模型只查安全性质，不查进展。`HandedOnce` 没有配负控。

运行：`TLA2TOOLS_JAR=<tla2tools.jar> ./run-tlc.sh [<日志目录>]`。预期退出码：`positive` 为 0，`bad-*` 与 `witness-*` 为 12，并且只违反点名的那一条。
