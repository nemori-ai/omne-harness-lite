# 故障来源隔离验证

一个端口调用对失败的分类不得改变其他端口或执行对同一个外部 Failure 对象的解释。Agent 自身访问被拒绝时，没有原终态或有效取消就不能据此建立 node-failed。承诺归 Agent SPEC。

## 归纳与边界

设 H 是对象身份到本地来源的映射。模型里对端口返回值 e 分类时构造新对象 n，只增加 H[n]，不写 H[e]。对每个此前存在的对象 x，分类前后 H[x] 相同。多个分类调用各自创建新身份，其映射更新可交换。

引擎不给端口的 Failure 打来源标记：`packages/agent/agent/src/engine/drive.ts` 的 `LoopDrive.unless` 只按 `failure.kind` 处置，不读也不写对象的身份，不分是哪个端口答的。所以引擎里 H 恒为空，`SharedSourceUnchanged` 平凡成立，两个执行共用同一个 frozen Failure 对象也互不影响。

引擎自己的节点故障由 `LoopDrive.halt` → `stop` → `stamped` 新建 `node-failed`：诊断取 `end-steps.ts` 的 `diagnosticOf`（按 Agent SPEC「终结」只读答复自己点出的几栏，拼成一行文字），成因取 `causeRecord`，种类只存 `failure.kind`。引擎不复制端口的 Failure 对象，所以对 Failure 内容的复制与保持论证（V(n)=V(e)）在引擎里没有对应。

## 模型及源码映射

模型交错两个执行的 capability 分类与 Journal denied 读取。共享端口对象用 shared 表示。每个执行的局部副本用 A 或 B 表示。

| 模型 | 引擎 |
| --- | --- |
| `TagCapability` | 引擎没有对应：引擎不给端口的 Failure 打标。能力类端口答 `denied` 时，准入端口与可信请求来源经 `admission-steps.ts` 的 `sourceHalt` 记成「被拦下」或整批判不了，其余端口经 `LoopDrive.unless` 停下，都不成为节点故障 |
| `ReadJournalDenial` | `LoopDrive.unless` 的 `denied`、`reclaimed` 分支答 `lost`：`LoopDrive.run` 结束这个驱动，宿主经 `LoopRuntimeReports.stopped` 记一次停下并写警告；不 `halt`，不写 `finished`，execution 留给之后的挂接 |
| `FreshTag = FALSE`（负控） | 引擎没有对应：引擎没有共享的标记可改回 |

`JournalDenialNeverEnds` 禁止因共享来源污染而结束任一执行。`SharedSourceUnchanged` 要求共享对象仍未分类。负控 `FreshTag=FALSE` 改回标记 shared，必须违反 `JournalDenialNeverEnds`。它不是一般的 Run 收场模型，没有替代 Journal 责任闭包、资格或取消协议。

同一步停下的次数达到 `haltLimit` 之后，宿主对接续答 `invalid`，Session 照「接续被确定拒绝」把 Run 记成失败。反复被拒最终让 Run 失败，但写下这个失败的不是 Agent，也不是 node-failed。

## 转契约测试的清单

「去掉什么会变红」是读码推出的，没有逐条跑过变异。测试路径相对 `packages/`。

| 性质 | 用例 | 断言 | 去掉什么会变红 |
| --- | --- | --- | --- |
| `JournalDenialNeverEnds` | `agent/agent-host-local/tests/line-through/w2-answers.spec.ts`「a commit the record denies stops the drive without ending the execution: the denial is the Agent own」；`agent/agent-host-local/tests/loop-routing.spec.ts`「warns once per stop and counts the stops at one step against haltLimit; a failed end forgets them」 | 日志对提交答 `denied`：停下警告写 `failure=denied`，没有 Run 结束，没有失败收尾的警告；宿主每次停下警告一次、按步计数 | `LoopDrive.unless` 把 `denied` 并进 `halt` 那一支（节点故障收尾） |
| `SharedSourceUnchanged` | 不写用例：引擎不给端口的 Failure 打标、也不复制它，H 恒为空，这条按构造成立（推） | — | — |
| 能力端口答 `denied` 不成为节点故障 | `agent/agent-host-local/tests/line-through/w2-tool-refused.spec.ts`「blocks the program call the request source refuses to describe, and goes on」「blocks the program call the admission port refuses to judge, and goes on」 | 可信请求来源或准入端口答 `denied`：程序的调用记成被拦下，执行接着走 | `admission-steps.ts` 的 `sourceHalt` 不认 `denied`，交给 `LoopDrive.unless` |
