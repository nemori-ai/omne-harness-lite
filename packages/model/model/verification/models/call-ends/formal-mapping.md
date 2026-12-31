# CallEnds：每次调用都有结局

本目录的模型检查包组规格的一条承诺（「[不变式](../../../../SPEC.md#不变式)」的 MD-9 与 MD-11）：逻辑调用有最终完成、失败或被中断的结局。模型只证明列出的有限状态，不证明实现。

## 1. 建模的对象

一次逻辑调用，从受理到结果交给消费者。driver 做这次调用的执行写入：准备发送、开接收窗口、逐批保存输出、收场。存储对每次写入的答复是三种之一：接受、确定拒绝、未确认（答复丢失或存储此刻答不了；写入可能成立，也可能没有）。

| 变量 | 含义 |
| --- | --- |
| `phase` | 调用的阶段：已受理、已准备、接收中、收场中、已收场 |
| `outcome` | 存储里的终局：没有、完成、失败、被中断 |
| `batches` | 存储接受了几批输出 |
| `sent` | 供应商是否收到了请求 |
| `driver` | driver 的状态：空闲、运行、停下。停下的 driver 只有被唤醒才再运行 |
| `woken` | 是否有人要求 driver 运行 |
| `cancelled` | 调用方是否请求停止 |
| `delivered` | 消费者是否拿到了结果 |
| `dispatches` | 已经准备了几次真实发出 |
| `retry` | 调用的重试记录：没有、已取位置、决定停止、决定再发、决定略去推理状态再发 |
| `due` | 决定再发的那个时刻到了没有 |
| `carried` | 这次发出带没带上游不认的那块推理状态 |
| `rejected` | 上游有没有说它因推理状态拒绝了这次发出 |
| `resends` | 略去推理状态再发了几次 |
| `crashes` | 进程崩溃了几次 |
| `live` | 在途那次发出的传输是否还在本进程里 |
| `lostAt` | 传输丢了的那次发出，按 `dispatches` 编号；没有时为 0 |
| `throws` | 这次发出的准备在本进程里抛了几次 |
| `rows` | 这次调用存着的行：读得出、读不出、读不出而且消费者已被告知失联 |

## 2. 规则

1. 执行写入被确定拒绝时，driver 丢掉存储没有接受的部分，以失败收场。
2. 这次收场不会被确定拒绝。
3. 答复未确认时 driver 停下，宿主之后再次运行它。
4. 收场唤醒推送，推送把结果交给消费者。
5. 一次发出在首内容之前失败、成因可以再试时，调用到策略点：driver 取重试位置，问策略。策略答停止、在请求允许的次数内答再发，或答不了。答不了时调用以失败收场。
6. 决定再发的那一次到了时刻才准备。时刻到了，宿主唤醒 driver。
7. 调用方请求停止之后不再准备新的发出。调用以失败的那次发出的终局收场，不论重试记录是什么。
8. 一次发出在首内容之前因它带上的推理状态被拒时，策略在略去再发的名额内决定立即对同一供应商再发，略去全部推理状态；这次再发不占规则 5 的名额。名额用完时调用以失败收场。
9. 没带推理状态的发出被说成因推理状态被拒，调用以失败收场，不再发。略去再发之后，同一调用的发出都不带推理状态。
10. 进程可以在任何两步之间崩溃，次数有限。崩溃停掉 driver，丢掉宿主手里的唤醒与计时，在途那次发出的传输也没了；存储接受过的都还在。
11. 下一次启动扫描存储，把每个没收场的调用叫醒一次。
12. driver 发现这次发出已发出而传输不在：记一条成因为 `runtime-lost` 的失败终止。首内容排除不了，所以调用以这次失败收场，不再发。
13. 存着的行读不出是确定的事实。碰到它的驱动或推送停下，不再唤醒；启动扫描不叫醒这样的调用。没有东西推进它，消费者来问时答失联。
14. 准备一次发出时抛了异常，什么都没有离开进程：driver 停下，宿主再次运行它。同一个进程里抛满上限的那一次，这次发出以未发出的失败终止，调用到策略点。

## 3. 性质

| 名称 | 种类 | 含义 |
| --- | --- | --- |
| `CallEnds` | 活性 | 行读得出的调用最终收场 |
| `ResultDelivered` | 活性 | 消费者最终拿到结果，或者被告知这次调用失联 |
| `TerminalOnlyWhenEnding` | 安全 | 有终局的调用只处在收场中或已收场 |
| `DeliveredOnlySettled` | 安全 | 结果只在收场之后交付 |
| `NothingAfterSettle` | 安全 | 已收场的调用有终局 |
| `CompletedWasSent` | 安全 | 没有发出的调用不以完成收场 |
| `DispatchesBounded` | 安全 | 真实发出的次数不超过请求允许的次数加被拒后再发的名额 |
| `ResendCarriesNoUnaccepted` | 安全 | 被拒后再发起，同一调用的发出都不带上游不认的那块推理状态 |
| `RetryOnlyFromPolicyPoint` | 安全 | 重试记录只在到了策略点之后存在 |
| `NoDispatchAfterLost` | 安全 | 一次发出的传输丢了之后，同一调用不再发出 |
| `ToldOnlyUndelivered` | 安全 | 结果已交付的调用不被答失联 |

活性依赖四条公平假设：存储最终给出结论；被唤醒的 driver 最终运行；决定再发的时刻最终到来；崩溃之后的下一次启动最终扫描。崩溃不是公平的，它有上限 `MaxCrashes`。

## 4. 配置

| 配置 | 去掉的规则 | 必须得到 |
| --- | --- | --- |
| `positive` | 无，崩溃至多两次，准备至多抛两次 | 八条安全性质与两条活性都成立 |
| `drive-ends-on-refusal` | 规则 1：确定拒绝只结束这次 drive | 活性反例 |
| `terminal-refusable` | 规则 2：收场也能被确定拒绝 | 活性反例 |
| `no-rewake` | 规则 3：未确认之后没有人再运行 driver | 活性反例 |
| `policy-fail-stuck` | 规则 5：策略答不了时只结束这次 drive | 活性反例 |
| `control-blocks-settle` | 规则 7：已取位置或决定再发的重试记录在请求停止之后拒绝收场 | 活性反例 |
| `resend-no-wake` | 规则 8：略去再发的决定保存之后没有人再运行 driver | 活性反例 |
| `resend-keeps-state` | 规则 9：被拒后再发的那次发出仍带着上游不认的推理状态 | `ResendCarriesNoUnaccepted` 的安全反例 |
| `resend-reachable` | 无；多检一条 `NeverResends` | `NeverResends` 的安全反例。它证明略去再发的分支可达，正向配置的通过不是空转 |
| `scan-skips-unsettled` | 规则 11：启动扫描不叫醒没收场的调用 | 活性反例 |
| `resend-after-lost` | 规则 12：传输丢了的那次发出当作首内容之前的失败，进策略点 | `NoDispatchAfterLost` 的安全反例 |
| `lost-reachable` | 无；多检一条 `NeverLost` | `NeverLost` 的安全反例。它证明失联收场的分支可达 |
| `unreadable` | 无；行随时可以变得读不出，崩溃至多一次 | 九条安全性质与两条活性都成立 |
| `unreadable-rewakes` | 规则 13：读不出当成存储此刻答不了，停下之后再唤醒 | 活性反例 |
| `unreadable-untold` | 规则 13：消费者来问时得不到答复 | 活性反例 |
| `throws-forever` | 规则 14：准备抛了异常总是再来，没有上限 | 活性反例 |

除了 `positive`、`scan-skips-unsettled`、`resend-after-lost`、`lost-reachable` 与三个 `unreadable` 配置，其余配置的崩溃上限是 0：它们各自守的那条规则与重启无关。

## 5. 模型到代码

答复的分类是一个全函数：`src/commands/execution-write.ts` 的 `verdictOf`，对 `ModelFailure` 的全部种类取值。

| 模型 | 代码 | 用例 |
| --- | --- | --- |
| 确定拒绝之后以失败收场（`Refused`） | `verdictOf` 答 `refused`；`src/driver.ts` 进入收场阶段，`src/receive.ts` 交回执行失败的结束 | `tests/runtime-execution-failure.spec.ts` |
| 收场不会被确定拒绝（`Settle`） | `src/commands/judge.ts` 的 `executionFailed`：成因 `persistence` 的收场在任何未收场状态下合法，终局形状固定 | `tests/execution-failure-settlement.spec.ts` |
| 未确认之后停下并被再次运行（`Lost`、`Start`） | `verdictOf` 答 `unconfirmed` 或 `outdated`；阶段与原写入保留。再次唤醒在 `model-host-local` 的宿主里 | `model-host-local` 的 `tests/plugins-host.spec.ts` |
| 取消唤醒 driver（`Cancel`） | 本模型只把它当作环境 | 取消的成员用例 |
| 因推理状态被拒（`rejected`）与没带时改判（规则 9 前半） | `pi-ai-transport` 的 `src/fact-stream.ts`：引擎把拒绝分类成 `replay-rejected`，先交出上游不认的消息（`replay-not-accepted`）；编码结果的 `carried` 为空时改判为 `input-rejected` | `pi-ai-transport` 的 `tests/messages-decode.spec.ts` |
| 被拒后再发的决定（`Decide` 的再发分支）与名额用完 | `src/retry-policy.ts` 的 `resendOrStop`；`src/commands/judge.ts` 的 `retryChoiceFailure` 只在定位的那次发出以 `replay-rejected` 失败、供应商相同、上游这次不认的比它已略去的多时收这个决定，普通名额只数不是再发的发出 | `tests/retry-policy.spec.ts`、`tests/runtime-retry.spec.ts` |
| 立即再发（`Resend`） | `src/after-dispatch.ts` 对这个决定不等时刻；准备派发时把派发记录标为 `replayResend` | `tests/runtime-retry.spec.ts`；`model-host-local` 的 `tests/replay-resend.spec.ts` 在组装好的本地路径上跑通 |
| 再发不带上游不认的推理状态（`ResendCarriesNoUnaccepted`） | 派发记录的 `unaccepted`（`src/commands/attempts.ts` 的 `unacceptedOf` 从上一次发出或链上依据算出）；发送边界 `src/send/attempt.ts` 把它交给传输略去 | `tests/runtime-retry.spec.ts` 核每次发出给传输的略去名单；`tests/unaccepted.spec.ts` |
| 崩溃与启动扫描（`Crash`、`Scan`） | `model-host-local` 的 `src/plugins/runtime.ts`：启动时按租户扫描，没收场的经宿主的 `schedule` 叫醒驱动，已收场的重新交回；发行应用 `src/rows/model-host/index.ts` 的 `startScan` 给扫描来源，`src/rows/model-records/index.ts` 让本运行凭状态锁接手上一个进程的调用（`createModelInitialRun` 的 `adopt`） | `model-host-local` 的 `tests/runtime-push.spec.ts`（重启后驱动没收场的、只受理就死掉的）；`tests/initial-execution.spec.ts` 的接手；发行应用的 `tests/rows/model-host/restart.spec.ts` |
| 失联收场（`RuntimeLost`） | `src/driver.ts` 的 `resumeStage`：本进程第一次驱动、最后一次发出物化过而没结束的，以 `runtime-lost` 收场，不再发；`src/commands/judge.ts` 的 `runtimeLost` 与 `src/commands/state.ts` 的 `loseLatest`：这一次收场同时给这次发出记终止、开着的窗口按未证明闭合 | `tests/runtime-restart.spec.ts`；发行应用的 `tests/rows/model-host/restart.spec.ts` |
| 行读不出时停下（`Unreadable`） | `model-storage-sql` 的 `src/reads.ts` 答 `invalid`、字段 `STORED_ROW`；`verdictOf` 归为确定拒绝，宿主不再唤醒；`model-host-local` 的 `src/plugins/push-again.ts` 对读不出的调用不再安排唤醒 | `model-storage-sql` 的 `tests/unreadable-row.spec.ts`；`model-host-local` 的 `tests/runtime-contact.spec.ts` |
| 准备抛异常（`Throw`） | `src/send/attempt.ts` 的 `threw`：放掉资源、计一次，答不可用；`stop` 让计数留到这次发出收场或被驱动放下；抛满 `prepareAttempts` 次走确定拒绝那条路，写未发出与失败终止 | `tests/send-prepare-throws.spec.ts`；`model-host-local` 的 `tests/runtime-push-again.spec.ts` |
| 答失联（`Ask`） | `src/contact.ts`：记录读不出、活体里没有、判断来源给出证据时答 `lost` | `tests/runtime-contact.spec.ts` |

## 6. 模型不覆盖的

- 执行被别的实例接管（`verdictOf` 答 `superseded`）。那时这个 driver 不写终局，收场归接手的实例。由用例守。
- 扫描读不到某个租户。模型里扫描总能读到调用；读不到的租户整个留到下一轮，由宿主的间隔保证。
- 一次启动之内的扫描次序与并发。模型里只有一个调用。
- 准备时依赖自己答不可用。它不计数，也不改 `throws`，在模型里是不动的一步；夹在两次抛出之间不清计数由 `tests/send-prepare-throws.spec.ts` 守。
- 策略答「未决」。模型里策略每次都给出停止、再发或答不了。
- 读不出的那次调用占着的租户份额，与它在上游还在跑的那次发出。
- 存储写入的大小。收场写入不被容量或单行大小拒绝，由存储布局保证，不在本模型里。
