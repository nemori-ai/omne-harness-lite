# 形式模型的规模上限与映射

本页说明本包的形式模型 [CardRounds.tla](models/CardRounds.tla) 怎样对应 Agent 的应然设计（[包组规格](../../SPEC.md#扩展与卡片)），以及它在什么规模上限内检查。每份配置的预期见末节「[配置的预期](#配置的预期)」。收尾时的责任闭包由 `agent` 成员的 [LoopBatch.tla](../../agent/verification/loop-batch/formal-mapping.md) 检查。

## 模型检查什么

[CardRounds.tla](models/CardRounds.tla) 检查一次经过里的成员要人决定之后的等待：卡片轮次的开、呈现、读、交回，与一批动作的屏障。判断来自谁不在模型内。官方准入的 `need-decision` 与扩展的 `ask` 都抽象为一个返回 ask 的扩展调用（Passage）。交回（HandBack）抽象为带答复的 `replay`：官方准入是带 `decision` 再次 `admit`，作者扩展是带 `replay{binding}` 再次调用。扩展运行时、注入能力的操作认回与输出校验也不在模型内。

本节的结论只在下文的规模上限与抽象内成立。它不是证明，也不表示实现符合模型。本模型没有轨迹回放。

### 现有模型已覆盖的部分

本模型只补现有模型没有的部分。下表记录比较的结果。

| 性质                                                                       | 现有模型                                                                                                                                                                                                                      | 本模型                                                                                                                       |
| -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| 判断与答复都齐备之后才推进一次，崩溃不重跑已记录的判断，推进的活性         | HITL [ContinuationComposition.tla](../../../human-intervention/human-intervention/verification/models/ContinuationComposition.tla) 的 `SafeAdvance`、`OnceAdvance`、`RecordedJudgmentNotRepeated`、`ReadyProgress`            | 引用，不重复。本模型在 Agent 的台账状态上检查同一屏障的 `BarrierBeforeApply` 与 `Progress`，因为 HITL 模型没有卡片轮次的状态 |
| 一张卡片只有一个有效答复，作废后不复活，答复保管，租户隔离                 | HITL [HumanDecision.tla](../../../human-intervention/human-intervention/verification/models/HumanDecision.tla) 的 `UniqueDecision`、`NoRevival`、`Custody`、`TenantIsolation`                                                 | 作为提供者前提：`Answer` 只作用于 pending 的卡片。不重复检查                                                                 |
| 等人的调用不占执行名额，同会话与其他会话照常推进                           | HITL [ExecutionSlots.tla](../../../human-intervention/human-intervention/verification/models/ExecutionSlots.tla) 与 [WaitIsolation.tla](../../../human-intervention/human-intervention/verification/models/WaitIsolation.tla) | 只检查到“没有本 run 的执行占用”这一层：`WaitHoldsNoSlot`                                                                     |
| 收尾时没有开着的卡                                                         | [LoopBatch.tla](../../agent/verification/loop-batch/LoopBatch.tla) 的 `ObligationsClosed`（[映射](../../agent/verification/loop-batch/formal-mapping.md)）                                                                    | 引用。本模型把收尾抽象为一步 `End`，检查收尾之后对每一轮的处置                                                               |
| 先保存后呈现，present 结果未知只用 lookup，同一请求不在第二个 round 下重发 | 无                                                                                                                                                                                                                            | `OncePresent`                                                                                                                |
| 同批全部链到达最终结论或合法等待之后才呈现                                 | 无                                                                                                                                                                                                                            | `BarrierBeforePresent`                                                                                                       |
| 一轮的全部卡片都有人的答复之后才交回                                       | 无                                                                                                                                                                                                                            | `AllAnsweredBeforeHandBack`                                                                                                  |
| 同一份答复至多交回一次，崩溃恢复不重复交回                                 | 无（ContinuationComposition 只在 HITL 的推进上检查）                                                                                                                                                                          | `OnceHandBack`                                                                                                               |
| 取消、全拒与终结之后不呈现、不交回、不采纳                                 | 无                                                                                                                                                                                                                            | `NoAdoptAfterStop`                                                                                                           |
| 作废的卡片不记为答复，不伪造人的答案                                       | 无                                                                                                                                                                                                                            | `NoAnswerAfterInvalidate`、`NoFabricatedAnswer`                                                                              |
| 终结或全拒之后，关闭的卡片责任不留活的卡片                                 | 无                                                                                                                                                                                                                            | `ClosedLeavesNoLiveCard`、`StopSettles`                                                                                      |
| 恢复不回退持久进度                                                         | 无                                                                                                                                                                                                                            | `RecoveryMonotone`                                                                                                           |

### 规模上限

| 配置                                                              | 链（Passage）数 | 每轮卡片数 | 每链轮数 | 崩溃 | 丢回执 | 取消   | 全拒   |
| ----------------------------------------------------------------- | --------------- | ---------- | -------- | ---- | ------ | ------ | ------ |
| `cardrounds-safety`、`cardrounds-settle`、全部 `reach` 与安全负控 | 2               | 2          | 2        | 1    | 1      | 允许   | 允许   |
| `cardrounds-safety-wide`                                          | 2               | 2          | 2        | 2    | 2      | 允许   | 允许   |
| `cardrounds-progress`、`cardrounds-bad-noresume`                  | 2               | 2          | 2        | 1    | 1      | 不允许 | 不允许 |

一个执行只有一个动作批。每条链只有一个出卡的扩展调用：后继扩展的出卡与原扩展回放后的再出卡都表达为同一 Passage 的下一轮。“丢回执”是 present 或 invalidate 的回执丢失，两者共用一个上限。回执丢失时，提供者可能已创建卡片，可能还有一个在途的请求，也可能什么都没有。上限之外的行为没有被检查，例如三条链、三轮、一轮三张卡片。

### 状态对应

| 模型变量                              | 对应的事实                                                                                                                                                                                                                                                |
| ------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ps`                                  | 一次经过的进度，由执行记录里这次经过的条目（`agent-pass`、`agent-member`、`agent-passed`）折出：requested、asked、resolved、applied。idle 表示这次经过还没开始                                                                                            |
| `rs`                                  | 每轮的状态，由卡片条目折出：`card-opened` 为 requested，`card-presented` 为 presented，`card-answered` 为 answered，结论回到经过之后为 processed，没有答复的 `card-closed` 为 present-failed（模型记作 failed）                                           |
| `askOf`                               | 一轮呈现的是哪一个 ask 结论。正确的 Agent 每个 ask 开一轮                                                                                                                                                                                                 |
| `jr`                                  | `card-answered` 记下的人的答复，或 `card-closed` 记下的作废                                                                                                                                                                                               |
| `closed`                              | 取消、收尾或全拒之后，这一轮已有 `card-closed`（作废已记下、没有呈现已排除，或全部卡片已有答复）                                                                                                                                                          |
| `created`、`wire`、`pr`               | 卡片端口一侧：本轮卡片已创建；一个在途的 present 请求仍可能迟到创建卡片；每张卡片的 pending、answered、invalidated                                                                                                                                        |
| `online`、`inflight`、`known`、`slot` | 驱动这次执行的引擎实例的内存状态：实例在运行；进行中的成员调用（fresh，或交回第 r 轮的 replay）；本实例是否知道本轮没有发出过 present（`CardSteps` 的 `unsent`）、结果未知（unknown）或已被 lookup 排除（excluded）；本执行是否占用执行名额。崩溃清除它们 |
| `cancelled`、`denied`、`ended`        | 取消已生效；本批为全拒；执行记录已有 `finished`                                                                                                                                                                                                           |
| `handbacks`、`found`                  | 幽灵变量：消费过第 r 轮答复的已提交结果数；崩溃后 lookup 找到了未记录的卡片。动作只为限定状态空间读 `handbacks`                                                                                                                                           |
| `barrierOk`、`handOk`、`adoptOk`      | 步骤监视器。违反发生的那一步变为 FALSE，之后保持                                                                                                                                                                                                          |

### 动作、规格与引擎里的落点

卡片轮次由引擎的 `CardSteps`（`packages/agent/agent/src/engine/card-steps.ts`）做：开一轮、呈现或查回、读卡、交回之后收尾、取消时作废。准入与经过各自要人时都交给它：准入在 `engine/admission-steps.ts`，Agent 的点上的经过在 `engine/passes.ts`，环声明的点上的经过在 `engine/point-steps.ts`。轮次与屏障的规则写在执行记录的折叠里（`packages/agent/agent-contract/src/loop-record.ts`），写入者不收违反它的追加。卡片端口的提供者在 `apps/harness-server/src/rows/agent-cards/`。下表的「用例」除特别写明的都在 `packages/agent/agent-host-local/tests/line-through/`。

| 模型动作                                    | 规格（Agent 规格）                | 引擎里的落点                                                                                                                                      | 用例                                                                                                                                                                                                                                                           |
| ------------------------------------------- | --------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `StartInvoke`、`FinishInvoke`、`Abort`      | 「扩展与卡片」；「动作与工具」    | 准入要人决定、或成员的结论是 ask 时，`CardSteps.open` 在同一次追加里写成员的结论与 `card-opened`                                                  | `loop-cards.spec.ts`「presents the card once, lists it in the session while it waits, and hands the answer back to admission」与「a member that asks a person」三例                                                                                            |
| `PresentOk`、`PresentLost`、`PresentFailed` | 「扩展与卡片」                    | `CardSteps.next`：本实例开的轮直接呈现；结果未知按轮次与整份请求查回；端口确定拒绝时记没有答复的 `card-closed`，按拒绝                            | `loop-card-port-answers.spec.ts`「a present whose result is not known」三例与「cards the port refuses for certain」                                                                                                                                            |
| `LookupPresented`、`LookupNotPresented`     | 「扩展与卡片」                    | `CardSteps.next`：不是本实例开的轮一律先查回；查回答没有呈现过，才以同一请求再呈现；查不清时等卡片端口                                            | `loop-card-port-answers.spec.ts`「is looked up by its saved round and whole request, not presented again, and the person is waited for」「presents the same request again once the lookup finds the cards were never presented」                               |
| `NewRoundForUnknown`                        | 只在负控 `newround` 中启用        | 无，这是被禁止的做法                                                                                                                              | 无                                                                                                                                                                                                                                                             |
| `Deliver`、`Answer`                         | 卡片端口按原卡请求去重            | 不在 Agent 内。人的答复归 HITL                                                                                                                    | 无                                                                                                                                                                                                                                                             |
| `ReadCard`                                  | 「扩展与卡片」                    | `CardSteps.next` 读卡：答复只记一次 `card-answered`，pending 不记，作废记没有答复的 `card-closed`、不算答复                                       | `loop-cards.spec.ts`「refuses the action when the card is invalidated: the closed card is its denial and the tool does not run」                                                                                                                               |
| `StartHandBack`、`FinishHandBack`           | 「扩展与卡片」；「动作与工具」    | 一轮答齐之后交回：准入带人的决定再判（`admission-steps.ts`），成员带答复重放（`passes.ts`、`point-steps.ts`）；同一张卡再被问时按拒绝，不开第二轮 | `loop-cards-asked-again.spec.ts` 三组；`loop-card-port-answers.spec.ts`「a person who chooses an option the rewrite is not bound to」                                                                                                                          |
| `BarrierOpen`                               | 「可替换的环」里的一批动作；AG-41 | 折叠规则：同批每个动作都有结论、没有开着的卡，才允许发出（`loop-record.ts` 的 `loopSendable`）                                                    | `packages/agent/agent-contract/tests/loop-record.spec.ts`；`loop-card-port-answers.spec.ts`「judges and sends nothing, and presents that round no second time; both go out once it is known」                                                                  |
| `Cancel`、`End`                             | 「控制与取消」；AG-44             | `CardSteps.withdraw` 在取消时先查回、再作废找到的卡；收尾前开着的卡在 `loopObligations` 里，写入者不收开着卡的 `finished`                         | `loop-cards.spec.ts`「invalidates the card at the port once, closes its round and ends the execution cancelled」；`loop-card-port-answers.spec.ts`「a cancel while a present has no certain result」三例与「a cancel whose card the port cannot withdraw now」 |
| `InvalidateRound`、`CloseRound`             | 「扩展与卡片」；「控制与取消」    | `CardSteps.withdraw` 与 `CardSteps.close`：全拒或取消时作废已呈现、还没有答复的卡，记 `card-closed`                                               | 同上                                                                                                                                                                                                                                                           |
| `Crash`、`Recover`                          | 「接手」；AG-42                   | 引擎从第一行重跑决定者，开着的轮照执行记录只查回、不再呈现（`CardSteps.rounds`）                                                                  | `loop-crash-matrix.spec.ts`「presents each card once in all and goes on from its record the same: the batch action and the program call」                                                                                                                      |

每个模型动作是一个原子步骤。实现中一个步骤内部的读取、核验与提交之间的交错没有被建模。

### 被假定的环境行为

- 执行记录的每次追加是一次原子提交。`FinishInvoke` 的 ask 把成员的结论与 `card-opened` 一次追加。`FinishHandBack` 把经过的结论与这一轮的收尾一次追加。
- 提供者按原卡请求去重。同一 round 的重复 present 返回原卡片。present 的确定失败（denied、conflict）也关闭该请求的在途副本，所以失败之后不会迟到创建卡片。这一条由 SPEC“卡片端口按原卡请求去重”推出，模型不检查它。
- lookup 的 not-presented 带排除证据，排除原创建与迟到创建。unknown 与 unavailable 不改变任何事实，模型不把它们表达为步骤。
- 人的答复与作废在提供者一侧同一排序。已成立的答复保留，作废之后不接受答复（HITL 的 `NoRevival`）。
- 扩展的回放是确定的：同一回放绑定得到同一输出。所以一次未知的回放重新调用之后，提交的仍是同一结果。注入能力的认回与 `replayInconsistent` 的锁存不在模型内。
- `End` 要求本进程没有进行中的扩展调用（signal 已中止它们）。`End` 只在取消之后发生。
- 活性配置假定弱公平：持续可用的 Agent 步骤与提供者步骤最终会执行。`Progress` 另外假定每张已呈现的卡片最终得到人的答复（`HumanFair`）。崩溃与丢回执有上限，所以最终不再发生。

### 性质与负控

| 性质                        | 种类             | 检查的内容                                                                              | 负控（故意的错误）                                                                                                     |
| --------------------------- | ---------------- | --------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------- |
| `OncePresent`               | 不变量           | 同一 Passage 的两个 round 不呈现同一个 ask 结论                                         | `bad-newround`：present 结果未知时开新 round 重发                                                                      |
| `BarrierBeforePresent`      | 不变量（监视器） | 每次 present 调用时，同批每条链都有最终 Conclusion，或最后一轮为 requested 或 presented | `bad-nobarrier`：present 不等屏障                                                                                      |
| `AllAnsweredBeforeHandBack` | 不变量（监视器） | 每次交回时，该轮每张卡片都已保存人的答复                                                | `bad-partial`：一张卡片有答复就记为 answered                                                                           |
| `OnceHandBack`              | 不变量           | 一轮的答复至多被一个已提交结果消费                                                      | `bad-rehandback`：崩溃后恢复把已有结果的一轮再交回一次                                                                 |
| `NoAdoptAfterStop`          | 不变量（监视器） | 取消、全拒或终结之后，没有 present、交回或采纳                                          | `bad-late`：交回不看取消与全拒                                                                                         |
| `NoAnswerAfterInvalidate`   | 不变量           | 提供者已作废的卡片不记为人的答复                                                        | `bad-invalidasanswer`：read 把 invalidated 读作答复                                                                    |
| `NoFabricatedAnswer`        | 不变量           | 保存的每个答复都是人给出的                                                              | `bad-timeout`：尚无答复的卡片读作答复（默认批准）                                                                      |
| `ClosedLeavesNoLiveCard`    | 不变量           | 关闭的卡片责任不留 pending 的卡片，也不留在途的 present 请求                            | `bad-noinvalidate`：终结之后已呈现的一轮不作废就关闭。`bad-asnone`：终结之后 requested 的一轮不 lookup，按“无卡片”关闭 |
| `BarrierBeforeApply`        | 不变量           | Loop 采纳本批时，每条链都有最终结论，每轮都是 processed 或 present-failed               | 无单独负控，等同 HITL 的 `SafeAdvance`                                                                                 |
| `WaitHoldsNoSlot`           | 不变量           | 执行名额只由进行中的调用占用                                                            | `bad-holdslot`：ask 之后不释放名额                                                                                     |
| `RecoveryMonotone`          | 动作性质         | 持久进度（Passage、每轮、已保存的答复与关闭）不回退                                     | `bad-rewind`：恢复把 presented 的一轮重建为 requested                                                                  |
| `Progress`                  | 活性             | 没有取消与全拒、人都答复时，每个 Passage 最终 applied                                   | `bad-noresume`：崩溃后恢复把已答复的一轮当作仍在等人                                                                   |
| `StopSettles`               | 活性             | 取消之后执行终结且全部卡片责任关闭；全拒之后全部卡片责任关闭                            | 无单独负控。`ClosedLeavesNoLiveCard` 的两个负控说明“关闭”不能由错误的处置取得                                          |
| `TypeOK`                    | 不变量           | 模型自身的取值范围                                                                      | 无                                                                                                                     |

七个 `reach` 配置是可达性见证，不是性质。每个见证写一条“从不发生”的路径，TLC 必须给出反例：第二轮之后本批被采纳；lookup 排除后同一请求再次呈现；崩溃后 lookup 找到未记录的卡片且本批被采纳；终结后一轮保留答复并作废其余卡片；先答复一轮，后一轮呈现失败；全拒在没有取消时作废卡片；在途请求迟到创建卡片，终结后被作废。它们说明安全正控不是因为这些路径不存在才通过。

### 未覆盖

- 判断的来源：准入的规则、扩展的输出校验、点的输出表、`replayInconsistent` 与 `controlUnavailable` 的锁存、新草稿与上一轮相同时不开新一轮的规则。
- 注入能力的操作认回与计费，扩展运行时与宿主的 `invocationUnresolved`。
- 参数改写与旧批准失效，附言的解释，屏障打开之后的工具发起。
- 一条链上多个扩展调用、多个动作批、多个执行与多租户。
- 部分创建：一轮内只创建了部分卡片时保持 unknown 的规则。模型中一轮的卡片一起创建。
- invalidate 的操作身份。模型只表达“丢回执后以同一操作重试，提供者认回”，不检查身份的派生。
- 执行挂接被取代与实例停用。模型只有崩溃与重启。
- 实现与模型的符合性。没有轨迹回放。

### 模型取的读法

下列各项的 SPEC 文字没有直接写明。模型取了表中的一种读法。

| 编号 | 问题                                                                                              | 模型现状                                                                | 影响                                                                                             |
| ---- | ------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------ |
| CR-1 | 屏障的“合法等待”是否包括“最后一轮已答复、回放尚未返回”的链                                        | 不包括。这样的链要等回放返回，其他链的新一轮才呈现                      | 决定 `BarrierBeforePresent` 的含义。若包括，回放进行中也能呈现别的链的卡片                       |
| CR-2 | 全拒时，requested 且 present 结果未知的一轮怎样处置。规格只写“尚未呈现的不再呈现”与“已呈现的作废” | 借用收尾时的卡片规则：先 lookup，presented 则作废，not-presented 则关闭 | 不 lookup 就当作“尚未呈现”时，迟到创建或回执丢失的卡片一直是活的，见负控 `bad-asnone` 的同类反例 |
| CR-3 | 取消生效之后、执行终结之前，人对仍然有效的卡片给出的答复                                          | 保存为事实，不交回，不采纳                                              | 与规格“已有的答复保留”一致。人在终结之前仍能看到并回答这张卡片，这是产品可见的行为               |

## 配置的预期

正控搜索完成且没有反例。负控与见证只检查它应命中的那一条性质，安全负控与见证的范围是对应正控范围的子集，只多一个故意的错误或一条见证，所以命中的反例归因于它。配置由 `models/run.py` 逐个跑，命令写在它的开头。

| 配置                                 | 种类 | 预期                              |
| ------------------------------------ | ---- | --------------------------------- |
| `cardrounds-safety`                  | 正控 | 无反例                            |
| `cardrounds-safety-wide`             | 正控 | 无反例                            |
| `cardrounds-progress`                | 正控 | 无反例                            |
| `cardrounds-settle`                  | 正控 | 无反例                            |
| `cardrounds-reach-two-rounds`        | 见证 | `NeverTwoRoundsApplied` 违反      |
| `cardrounds-reach-exclusion`         | 见证 | `NeverPresentAfterExclusion` 违反 |
| `cardrounds-reach-lookup`            | 见证 | `NeverLookupAfterCrash` 违反      |
| `cardrounds-reach-mixed`             | 见证 | `NeverMixedSettlement` 违反       |
| `cardrounds-reach-fail-after-answer` | 见证 | `NeverFailAfterAnswer` 违反       |
| `cardrounds-reach-denied`            | 见证 | `NeverDeniedInvalidation` 违反    |
| `cardrounds-reach-late-creation`     | 见证 | `NeverLateCreationSettled` 违反   |
| `cardrounds-bad-nobarrier`           | 负控 | `BarrierBeforePresent` 违反       |
| `cardrounds-bad-newround`            | 负控 | `OncePresent` 违反                |
| `cardrounds-bad-noinvalidate`        | 负控 | `ClosedLeavesNoLiveCard` 违反     |
| `cardrounds-bad-asnone`              | 负控 | `ClosedLeavesNoLiveCard` 违反     |
| `cardrounds-bad-rehandback`          | 负控 | `OnceHandBack` 违反               |
| `cardrounds-bad-partial`             | 负控 | `AllAnsweredBeforeHandBack` 违反  |
| `cardrounds-bad-late`                | 负控 | `NoAdoptAfterStop` 违反           |
| `cardrounds-bad-invalidasanswer`     | 负控 | `NoAnswerAfterInvalidate` 违反    |
| `cardrounds-bad-timeout`             | 负控 | `NoFabricatedAnswer` 违反         |
| `cardrounds-bad-holdslot`            | 负控 | `WaitHoldsNoSlot` 违反            |
| `cardrounds-bad-rewind`              | 负控 | `RecoveryMonotone` 违反           |
| `cardrounds-bad-noresume`            | 负控 | 时序性质 `Progress` 违反          |
