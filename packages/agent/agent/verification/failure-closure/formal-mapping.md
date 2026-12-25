# 节点失败收尾的有限模型

本模型检查已受理执行的原写认回、故障保持、取消、责任收场及原结果归属。承诺归 Agent SPEC「收尾」「一次调用的一生」「取消与责任」；引擎里一次执行怎样收尾只在 `packages/agent/agent/src/engine/end-steps.ts` 的 `EndSteps.close` 一处，环问的收尾、节点故障与取消是它的三种候选。模型是有限抽象，不是源码精化证明。

## 状态与拥有者

phase 区分 business、original、F1、F2、F3、wait 和 ended。pending、original、request 表达同一原 Journal 写。fault、candidate 和 beforeTerminal 表达本地故障意图及完成判断。inputHeld、receivedA、toolHeld 表达原拥有者确认的责任事实。current 只区分原执行 A 与后继 B。

Agent 可以提出候选和等待。只有 Finish 在 Journal 的完整条件成立时写 ended。Session 的输入资格不在本模型中，也不由 Agent 改写。ReceiveOriginal 始终保存 A 的结果，后继 B 不改变原消费身份。

## 不变量及实现对应

| 不变量 | 初态与转移的归纳依据 | 实现接缝 |
| --- | --- | --- |
| UnknownOriginal | 初态没有 pending。ThrowAfterWrite 同时固定原身份，Recognize 只清 pending，不重编号 | `engine/writes.ts` 的 `Writes`：`write` 在结果不知道时记下原写（`pending`），下一步 `recognise` 先以原样认回，不换操作 |
| NoPrematureEnd | 初态未结束。唯一 Finish 要求原写已确定、输入有处置、调用 received 或真实 held、完成判断有效 | `EndSteps.close`：义务没结清就等，控制欠着就等，`before_terminal` 通过才写，接续交接的收尾不经过它；环以完成收尾时 Session 拿着没取的输入就否决；写入者的折叠对义务未清的收尾答 `obligations-open` |
| NoBusinessAfterFault | NodeFailure 进入 F1，故障后的 F1/F2/F3/wait/Wake 没有 business 后继 | `LoopDrive.closing` 一处算出收口处境；`CallLife` 收口时不重交；嵌套请求答正在收口；`EndSteps.close` 的故障候选 |
| OldExecutionIsolation | ReceiveOriginal 只写 receivedA，StartNext 只改 current | 结果接收按原消费者与生产方引用认，不随执行换代 |
| EffectiveCancelFirst | Cancel 不在 ended 后发生，Finish 要求有效取消对应 cancelled 候选 | `LoopDrive.step` 里取消先于故障收尾与环问的收尾；`EndSteps.close` 的取消候选 |

输入耐久保管只采用现行 node-failed 规则，精确输入处置证明归 agent-contract。此模型把输入处置抽象为一个布尔值，不能替代 taken、watermark、共同提交和参加者检查。故障对象的来源隔离及相同 complete 拒绝后的等待分别由 来源模型 和 等待模型 检查。

## 有限范围与活性前提

模型包含两个 execution 身份、一个原写、一个未取入输入、一个 Model 或 Tool 调用、一次取消，以及 F1/F3 各至多一次不可用。Model 模式必须收到原结果。Tool 模式的初态已经有真实受信保管，普通 associated 引用不能据此提前结束。

LiveSpec 对实际存在的认回、取得依据、固定候选、完成判断、输入处置、原结果接收、取消路由、唤醒及终结动作施加弱公平。FiniteHealthyEnds 只在这些前提和有限责任内成立。原接收动作还要求有效 receive-result 资格、生产者最终交付及可用持久提供者。

模型不展开全部 Journal 方法、SQL 事务、任意责任数量、失权、多进程、crash takeover、所有候选替换或完整回执。永久 unknown、无限 changed、未应用 Passage/card 和缺少真实执行器的路径没有活性保证。旧模型与新模型分别验证，不声称已经完成模型组合证明。

## 转契约测试的清单

用例都在 `packages/agent/agent-host-local/tests/line-through/`，跑真实的引擎、Session 与存储。

| 不变量 | 用例 | 去掉什么会变红 |
| --- | --- | --- |
| UnknownOriginal | `w2-answers`「a commit whose outcome is unknown is submitted again as it was and recognised」 | 结果不知道的提交换操作重写 |
| NoPrematureEnd | `loop-cancel`「does not end while a model call it waits for was taken or not is unknown, though the Run is cancelled」；`w2-finish-refusal`「waits on Session pending input without replacing the completion candidate」 | 说不清的调用照写收尾；Session 拿着没取的输入时照写完成 |
| NoBusinessAfterFault | `w2-node-failure`「after a node fault only closes」；`loop-nested`「is refused with no record once a node fault ended the business」 | 故障之后照推进处境重交；嵌套请求不认故障 |
| OldExecutionIsolation | `w2-node-failure`「keeps a cancelled producer callback away from the next Run」与「answers saved to a duplicate Model result of settled Run A and keeps it out of Run B」 | 结果按新执行认 |
| EffectiveCancelFirst | `loop-cancel`「leaves one end when a cancel stands while the end is being written」 | 取消不先于其余收尾 |
