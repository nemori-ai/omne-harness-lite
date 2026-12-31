# GenerationCall：一次生成调用的生命周期

本目录的模型检查包组规格的六条承诺：「[不变式](../../../../SPEC.md#不变式)」的 MD-62 到 MD-66 与 MD-76。规则在规格的「[生成调用](../../../../docs/specs/generation-call.md#生成调用)」。模型只证明列出的有限状态，不证明实现。

## 1. 建模的对象

一次生成调用，从受理到收场。模型里有三方：
- Model：耐久事实，加一个会丢的活体。
- 上游。
- 媒体：存下并持有，不丢。

接口的两种成帧都在模型里，初始状态二选一：
- `job`：提交一次，拿到作业句柄，之后凭句柄续收。
- `sync`：同一个应答里交出产出。

上游能不能取消也是初始状态二选一。

请求可以带输入媒体（常量 `Inputs`）。输入媒体只以引用记在请求里，物化时才读字节；媒体此刻读不读得到是初始状态的任一子集，之后还可能变得读不到。其中要先上传到上游存放的是常量 `Uploads`，其余写进请求。

| 变量 | 归谁 | 含义 |
| --- | --- | --- |
| `send` | Model，耐久 | 发送状态：未发出、可能已发出 |
| `job` | Model，耐久 | 发出记录里有没有作业句柄 |
| `sealed` | Model，耐久 | 已写成结果块的产出 |
| `cancel` | Model，耐久 | 控制意图：取消；`Models` 的等待失效时也取消 |
| `outcome` | Model，耐久 | 结局：完成、被中断、失败；失败带成因 `upstream`、`output`、`deadline`、`runtime`、`material`、`unsent` |
| `late` | Model，耐久 | 上游作业的期限已过；它从发送点起走，发出之前不会过 |
| `stale` | Model，耐久 | 请求里最晚发出的时刻已过；它从准备起走，随时会过 |
| `body`、`own`、`collecting`、`reply` | 活体 | 活体在不在；是不是它记下了发送；是不是正在收产出；提交应答在不在线上 |
| `framing`、`cancellable`、`up`、`upDone`、`subs` | 上游 | 成帧；能不能取消；作业的状态；有没有完成过；收到过几次提交 |
| `atUp` | 上游 | 已经到了上游存放的输入媒体；活体丢了它还在 |
| `held` | 媒体 | 已存下并被持有的产出 |
| `readable` | 媒体 | 此刻读得到的输入图 |
| `read` | 活体 | 这次物化读到的输入图；活体丢了就清空 |
| `sentWith` | 只为检查 | 上游收到的那次提交里的输入图 |
| `crashes`、`dropped`、`sentStale`、`unkept` | 只为检查 | 活体丢过几次；没问上游就以期限收场、而上游其实已经完成；记下发出时已过最晚发出的时刻；有过一次媒体暂时存不下 |

## 2. 规则

1. 物化时按引用读每张输入图（`ReadInput`），只在没发出时读。有一张读不到就以 `material` 失败收场，没有发出（`InputUnavailable`）。
2. 全部输入图读到之后，在发送点读时钟：还没过最晚发出的时刻，先耐久地记「可能已发出」（`RecordSend`）；已经过了，就不记发出、不启动，以 `unsent` 失败收场（`StaleBeforeSend`）。要上传的逐份传到上游存放（`Upload`），可以重传；传不成以 `upstream` 失败、不提交（`UploadFail`）；读到期限以 `deadline` 失败、不提交（`DeadlineDuringUpload`）。全部传完，再由记下发送的这个活体启动一次（`Start`）。围栏里（上传之前或两次上传之间）读到控制就不启动、不再上传，确认未提交，以被中断收场；已传的不收回（`CancelAtFence`）。
3. 作业型接口的提交应答带句柄到达，与这一批的其余事实同一次提交写下（`RecvSubmitted`）。
4. 续收只读，凭句柄问上游（`Follow`）：
   - 完成了就开始收产出。
   - 失败了就以 `upstream` 失败。
   - 被取消了就以被中断收场。
   - 已过期就以 `output` 失败。
   - 期限只在续收时判。过了也照问上游这一次，已有终局的照上面处理；上游还在跑，才请它取消，以 `deadline` 失败（`Deadline`）。
5. 同步接口在应答里交出产出（`RecvSync`）。它也有期限（`SyncDeadline`），取消让传输停流（`SyncStop`）。
6. 每份产出先存进媒体、被持有（`Store`），之后才写成块（`Seal`）。全部写成块才以完成收场（`SettleCompleted`）。地址过期就以 `output` 失败，已存的仍被持有（`OutputLost`）。媒体暂时存不下（`Unkept`）：
   - 作业型接口先把这一次的产出全部存完再写块；有一份存不下，期限没过就退回续收，下次重下重存。
   - 期限过了还存不下，以 `deadline` 失败收场，不请上游取消，句柄留给迟到结算。
   - 同步接口以 `output` 失败。
7. 新的活体只按耐久事实接手（`Takeover`）：
   - 没发出的照常推进，输入图重读。
   - 有句柄的接着续收。
   - 可能已发出而没有句柄的是发送未知，以 `runtime` 失败收场，不再提交。
8. 取消随时可以到（`RequestCancel`）。上游能取消、而且有句柄时，上游可能停下（`UpCancelled`）；不能取消的照样跑完。
9. 时间有两条线。最晚发出的时刻从准备起走，随时会过（`WaitPasses`）。上游作业的期限从发送点起走，记下发出之后才会过（`TimePasses`）：宿主里的排队不吃上游的期限。

公平性逐个动作给，只给这几样：
- Model 自己的步骤；
- 宿主的接手；
- 媒体收下：前提是媒体终究可用。暂时存不下没有次数上限，可以一直到期限；
- 时间过去。

上游完成不完成、失败、过期，取消来不来，活体丢不丢，输入图读不读得到，都没有公平性。

## 3. 性质

| 性质 | 说的是什么 | 规格 |
| --- | --- | --- |
| `OneSubmission` | 上游收到的提交至多一次 | MD-62 |
| `RuntimeLostOnlyWithoutJob` | 有句柄的调用不以 `runtime` 失败收场 | MD-63 |
| `SealedAreHeld`、`CompletedHasStoredProducts`、`SealedStable` | 写成块的产出都已存下并被持有；完成的调用每份产出都已写成块；块与持有不会被抹掉 | MD-64 |
| `CompletedOnlyIfUpstreamDone`、`InterruptedHonest` | 上游没说完成就不以完成收场；被中断只在没发出或上游确认停下时成立 | MD-65 |
| `Settles` | 每次调用终究收场；上游永不答复、活体丢有限次时也成立 | MD-66 |
| `DeadlineKeepsFinished`、`JobOutputLostOnlyExpired` | 上游已完成的作业不被期限丢掉；作业型接口的产出只因地址过期而取不回，暂时存不下不算 | 规格「生成调用」产出一条 |
| `MaterialFailedUnsent`、`SentWithAllInputs` | 输入图读不到的调用没有发出过；上游收到的提交带着全部输入图 | MD-76 |
| `UploadedBeforeSubmit` | 要上传的媒体都在上游存放里之后才提交 | 规格「生成调用」上传一条 |
| `DeadlineFromSend` | 调用还没收场、也没发出时，上游作业的期限没有过 | 规格「生成调用」期限从发送点起算一条 |
| `SentFresh`、`UnsentHonest` | 过了最晚发出的时刻就不再记发出；以没有发出收场的调用确实没有发出，上游没有收到提交 | 规格「生成调用」发送点读时钟一条 |
| `TypeOK`、`JobOnlyForJobs`、`OutcomeStable` | 取值合法；句柄只在作业型接口上有；结局成立后不变 | — |

## 4. 配置

`check.py` 逐个跑并判结果，日志与摘要写到 `--out`，不写进本目录。正面的配置活体至多丢两次，其余至多一次；都是两份产出。`positive-inputs` 带两张输入图，新加的四份带一张，其余不带。

| 配置 | 改坏了什么 | 应当的结果 |
| --- | --- | --- |
| `positive` | 没有 | 全过 |
| `positive-inputs` | 没有 | 全过 |
| `send-unread` | 输入图没读完就记发出 | `SentWithAllInputs` 红 |
| `read-after-send` | 已提交还去读输入图，读不到就当没发出 | `MaterialFailedUnsent` 红 |
| `resubmit-on-takeover` | 接手时没有句柄就当它没发出，重新提交 | `OneSubmission` 红 |
| `lost-with-job` | 有句柄也记 `runtime` | `RuntimeLostOnlyWithoutJob` 红 |
| `seal-before-store` | 没存进媒体也写成块 | `SealedAreHeld` 红 |
| `settle-early` | 有一份写成块就以完成收场 | `CompletedHasStoredProducts` 红 |
| `interrupt-on-request` | 作业已提交，取消一请求就以被中断收场，不等上游 | `InterruptedHonest` 红 |
| `no-deadline` | 没有期限 | `Settles` 红 |
| `deadline-discards` | 期限过了不看上游就以失败收场 | `DeadlineKeepsFinished` 红 |
| `positive-uploads` | 没有；两份输入都要上传 | 全过 |
| `submit-before-upload` | 没传完就提交 | `UploadedBeforeSubmit` 红 |
| `resubmit-after-upload` | 上传、提交之后丢了活体，接手时没有句柄就重新提交 | `OneSubmission` 红 |
| `deadline-from-prepare` | 上游作业的期限从准备起走，排队也吃掉它 | `DeadlineFromSend` 红 |
| `send-stale` | 过了最晚发出的时刻照样发出 | `SentFresh` 红 |
| `unsent-after-send` | 已经发出了，还以没有发出收场 | `UnsentHonest` 红 |
| `unkept-fails` | 作业型接口暂时存不下就以 `output` 失败收场 | `JobOutputLostOnlyExpired` 红 |
| `unkept-outlives-deadline` | 期限过了还存不下，仍退回续收 | `Settles` 红 |
| `*-reachable` | 没有。各带一条「永远不会」 | 那一条红，说明对应的状态到得了 |

`*-reachable` 盖住的状态：
- 完成：作业型与同步接口各一次；活体丢过之后凭句柄完成；取消了而上游照样完成。
- 作业提交之后被中断。
- 四种失败：`output`、`deadline`、`runtime`，以及过了最晚发出的时刻而没有发出的 `unsent`。
- 部分产出已存下之后失败。
- 有过暂时存不下，之后完成；以及期限收场之后由迟到结算存下。
- 输入图读不到而失败；带输入图、活体丢过之后完成。
- 上传了而没有提交就收场；带上传、活体丢过之后完成。

不带输入图时，`positive` 的状态与加输入图之前的模型相同。


## 5. 模型到代码

| 模型里的 | 代码里的 |
| --- | --- |
| 耐久的七个变量 | 调用聚合与它的发出记录，写入者是 `ModelCommands`；`job` 是 `DispatchRecord.job`，`sealed` 是结果块；`late` 是发出记录里的发送时刻加固定请求里上游作业的期限（`deadlineMs`），与时钟的比较；`stale` 是固定请求里最晚发出的时刻（`sendBy`）与时钟的比较 |
| `ReadInput`、`InputUnavailable` | 发送尝试的物化：传输的 `materialize` 经读媒体端口（`PiMediaReader`）读每张输入图；读不到答 `material-unavailable`，作拒收，不写物化回执 |
| `RecordSend`、`CancelAtFence`、`Start` | 发送边界与围栏；物化回执写下之后才记发送 |
| `StaleBeforeSend` | 发送边界在取资源之前、启动之前各读一次时钟，过了 `sendBy` 就不启动，发出记成 `not-sent`，以 `upstream-unavailable` 失败收场，诊断 `send-deadline` |
| `RecvSubmitted` | 传输事实 `submitted` 经 `preserve` 写下 |
| `Follow`、`Deadline` | 驱动的续收阶段与发送边界的 `follow` |
| `Store`、`Seal` | 传输交来 `product`，先调 `ModelProductStore.store`，再交出 `block-seal`；作业型接口的 `follow` 把这一次的产出全部存完才答完成 |
| `Unkept` | `follow` 答 `unkept`：驱动按间隔表隔更久再问，期限过了以 `job-deadline` 收场；迟到结算照等 |
| `SettleCompleted`、`OutputLost` | 收场；成因 `output-unavailable` |
| `Takeover` | 驱动接手的规则 |
| `UpCancelled`、`SyncStop` | 发送边界的 `cancelJob`；同步接口的停流 |
| `Upload`、`UploadFail`、`DeadlineDuringUpload` | 发送边界里提交之前的上传：传输的 `upload.ts` 先向供应商正文写的地址要上传地址，核主机，再把字节传过去 |
| 上游的动作 | 五份生成引擎的事实流与假上游件 |

映射函数：发出记录的 `send ∈ {started, unknown}` 映成 `maybe-sent`，`prepared` 映成 `not-sent`；固定请求里媒体参数的引用集映成 `Inputs`，其中记录写明上传的映成 `Uploads`；假上游存放里收到的文件映成 `atUp`；物化读到的引用映成 `read`；`job ≠ 空` 映成 `TRUE`；结果块的引用集映成 `sealed`；媒体假件里持有方是这次调用的消费者引用的对象映成 `held`。

## 6. 模型不覆盖的

- 有上界：一次调用，两份产出，活体至多丢两次。
- 存储提交结果不知道。沿用 [CallEnds](../call-ends/formal-mapping.md) 的认回。
- 媒体拒收（超过上限、类型不收、额度满）。它和地址过期同一个去处（`output-unavailable`），由用例守。
- 输入图的合规版本做不出（超限）、编完的请求超过上限、端口不在。它们和读不到同在发出之前收场，由用例守。
- 计划停止：续收中的活体放下等待就退，不写终局。这与「活体丢了」在模型里是同一个动作。
- 结果交给消费者之后的事。交给谁、交几处，归 `model-tools` 的接收方，对照见 [`model-tools` 的规格](../../../../SPEC.md#models-工具)。
- 费用与补查。沿用现有的账目规则。
