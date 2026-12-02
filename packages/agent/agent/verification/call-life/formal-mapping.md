# 一次调用的一生：模型与引擎的对应

`CallLife.tla` 检查 Agent 交给被调用方（Model、Tool）的调用：不论取消、故障与被调用方怎样回答，每个调用都走到一个执行能落定的结局，收口时不开始新的工作。

## 规则的出处

| 规则 | 出处 |
| --- | --- |
| 调用只站在一处，驱动只按这一个判断走下一步；处境只有推进与收口 | `packages/agent/SPEC.md`「一次调用的一生」 |
| 只有意图的工具调用两种处境都以原请求认回 | 同上；`packages/tool/SPEC.md` 关于 `association-unknown` 的一条 |
| 权威的「没受理过」排除这次调用 | `packages/tool/SPEC.md`「恢复与推进」 |
| 取消之后只收了结取消的事实，含被调用方对已发出调用的回答 | `packages/agent/SPEC.md`「取消与责任」 |
| 落定要求交保管的调用都收到结果 | `packages/session/session-adapters` 的落定谓词（`loopCustodyKept`） |

## 名字的对应

| 模型 | 引擎 |
| --- | --- |
| `callee` | 被调用方的事实：Tool 与 Model 各自的调用记录，引擎只经联络与交出读到 |
| `known` | 执行记录里这个调用的效果：意图或已关联（`association`） |
| `arrived` | 结果接收里有这次调用的结果（`entries.receivedOf`） |
| `duty` | 记录里的结局：喂回、交保管（`custody`）、答复（`fed` 内联、拒收槽位） |
| `stance` | `LoopDrive.closing` 算出的处境（`call-life.ts` 的 `Stance`） |
| `HandOver` | `CallLife.handOver`：原请求交 Tool，受理写关联，拒收即 `unanswered` |
| `Contact` | `CallLife.contact`（工具）与 `ModelSteps.stand`（模型） |
| `Custody`、`Feed`、`Finish` | `EndSteps.close` 取消候选的交保管、各处 `settle` 的喂回、`EndSteps.close` 的收尾 |
| `Writes` | 写入者 `packages/session/session-adapters/src/testing/journal-loop.ts` 的 `closesCancel` 与 `effectsOf` |
| `Settled` | Session 的落定谓词 `loopCustodyKept`（`packages/session/session-adapters/src/journal/view.ts`） |

## 性质、配置与结果

`run-tlc.sh` 逐份运行 `expect.txt` 的配置并核对结果。规模：两个调用。

| 配置 | 打开的错误 | 应当的结果 |
| --- | --- | --- |
| `valid` | 无 | 通过 |
| `bad-custody-intent` | 只有意图的调用直接交保管 | 违反 `NoCustodyWithoutProducer` |
| `bad-writer` | 写入者在收口时不收认回的关联 | 违反 `ClosingSettles` |
| `bad-rehand` | 收口时被调用方答没受理过仍重交 | 违反 `NoHandOverWhileClosing` |

## 转契约测试的清单

| 性质 | 守它的用例（`agent-host-local/tests/line-through/`） | 去掉什么会变红 |
| --- | --- | --- |
| `NoCustodyWithoutProducer` | `loop-cancel`「recognises a tool call whose association is not known」 | 意图在收口时当拿着（变异 IntentHeld） |
| `NoHandOverWhileClosing` | `loop-cancel`「answers a model call the Model never took」；`w2-node-failure`「after a node fault only closes」 | 取消或故障照推进处境走（CancelAdvances、FaultAdvances） |
| `ClosingSettles` | `loop-cancel`「recognises…」「answers an intent Tool refuses…」 | 写入者不收认回的关联或没有结果的答复（WriterNoAssociation、WriterNoAnswers）；不会有结果的调用照交保管（CancelHandsUnanswered） |

## 模型边界

- 不检查 Run 一级的取消竞争（围栏、确认之后不发出、内容与费用不丢），那归 `verification/cancellation`。
- 不建模引用换新（规格 117 的关联换新，目标函数 U-117）：模型里重交后被调用方再拿着，记录不换引用。
- 被调用方的回答说不清（联络答 unknown）不建模：它不改任何状态，只让驱动等到下一次检查。
