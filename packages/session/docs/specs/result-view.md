# 结果界面

本页是 [Session 规格](../../SPEC.md) 的一部分，拥有[结果界面](../../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-result-view--结果界面--result-view)在对话里怎样来、怎样画、怎样落回。

工具查回一批数据时，对话里原来只有文字。工具作者可以说「这份结果适合配成界面」，由装了能配界面的 Plugin 的人得到一张表、一份清单或一幅图。工具作者不认识是谁来配，会话也不认识配出来的是什么。

## 三方各说一件事

| 谁 | 说什么 | 写在哪 |
| --- | --- | --- |
| 工具作者 | 这份结果适合配成界面 | 工具的声明 `resultView: 'auto'`，照[短结果](../../../tool/SPEC.md#执行事实收场与结果)的路随结果保存，成为 `tool_result` 块的 `resultView` |
| 配界面的一方 | 用哪种样子，哪个字段放哪里 | 拓展位置「动作之后（单个结果）」的一件拓展件，往这条工具消息里加一个块 `omne.result-view` |
| 会话的界面 | 画在哪、什么时候落回 | 按块的标识 `omne.result-view` 在点 `session.block-render` 上取画法 |

- 这个块只给人看，不给模型。它的文字写「怎样显示」，格式归画它的一方；值不抄进去，画的时候从同一条消息的结果里取。会话只存它，不解释它。
- 调用没有完成（失败、被停、被拒、转了后台）时，`tool_result` 不带 `resultView`。
- 工具说了「适合」，不保证有界面：没人配、没有许可、拿不准，结果都照旧是文字。

## 画的次序

| 这次调用 | 画成 |
| --- | --- |
| 工具自带画法（`session.tool-call` 上有它的键） | 只用它自己的画法 |
| 没有自带画法，消息里有 `omne.result-view` | 调用自己的那一行，下面是界面 |
| 有这个块，没有人会画它，或画法抛出 | 只有调用自己的那一行；块的文字不露出来 |
| 没有这个块 | 只有调用自己的那一行 |

画法收到 `{ view, result, call }`：块的文字、结果给模型的文字、这次调用的标识。重开会话时从日志重画，不再问任何模型。

## 结果里给画法读的文字

- 一个只给人看的文字块，标识以 `omne.` 开头，就是写给画法读的数据，例如程序调用的[子调用明细](../../../tool/docs/specs/kept-children.md)。会话只存它，不解释它。
- 会话不把它当成话：结果的文字里没有它，没有画法读它时也不露出来。别的只给人看的文字照旧显示。
- 点 `session.tool-call` 的主题把它交给画法，字段是 `forDrawing`（第 6 修订起）：每项是块的标识与文字。这次调用还可能有结果时是空值；定下之后是一列，没有就是空的一列。随一轮一起取消而结果里没有这种文字的调用，以及一轮已经结束而历史里还没有结果的调用，仍是空值：历史里什么都没留下，问工具自己还读不读得到。转了后台的调用，结局另成一行，文字随那一行交出去；原来那一行从那时起是空的一列。
- `omne.result-view` 不在这一列里，它照上面的次序画。

## 读会话内容的口

会话借给 Plugin 一个口 `session-content`，一个方法 `read { call }`：读调用者所在的会话里的一次调用，答 `{ said, tool, arguments, texts }`。

- `said` 是这次调用之前人最近说的那句话；往回读几页还没读到时是空的。`tool` 是真正到达的工具，经 `Tools` 转发的认回目标，`arguments` 与直接调用它时同形。`said` 不含应用附给模型、人看不到的话。`texts` 是这次调用给模型的文字，还没有结果时是 `null`。
- 会话由调用者的主体认出，Plugin 给不了会话标识，所以读不到别的会话；不在会话里调用时答 `not-in-a-session`。
- 这个口[要人许可](../../../plugin/docs/specs/consented-ports.md)，标识 `session-content`。同一项许可也管 Plugin 的代码在 Agent 的七个点上能不能收到输入：那几处递过去的也是会话内容。规则归[拓展件的规格](../../../loop-extension/SPEC.md#实现的取得与调用)。环自己声明的点不在这项许可里，递什么由那个环定。

## 读自己工具的调用

会话另借一个口 `own-calls`，一个方法 `recent { most? }`：从新到旧列出调用者所在的会话里，这份 Plugin 自己的工具被调用的那几次，每次答 `{ call, tool, arguments, outcome, texts }`。用途是接着自己做过的往下做，例如改刚画好的那一幅。

- 自己的工具，指名字以这份 Plugin 此刻放在点 `tool.entry-sources` 上的前缀开头的工具；同一个前缀两份 Plugin 放了不同的，两边都不算。这与 `session.tool-call` 上的画法是同一条界线：谁此刻持有工具的名字，谁就能画这个名字从前的调用。
- 它不要人许可：里面只有交给过这个工具的参数与它给过的答复。别的工具的调用、人说的话都不在里面。
- `outcome` 与 `texts` 在还没有结果时是 `null`，发问的这一次就是这样。只往回读几页，更早的不列。会话由调用者的主体认出，规则与 `session-content` 相同。

## 不变式

| 编号 | 永远成立的性质 | 违反的后果 | 由什么守 |
| --- | --- | --- | --- |
| SE-77 | `resultView` 与 `omne.result-view` 都不进给模型的文字，准入、扩展的裁定与重试都不读它们 | 为了好看改变了 agent 的推进 | `agent` 的 `tool-messages-facts.spec.ts`；`tool` 的 `result-brief.spec.ts` |
| SE-78 | 没有许可时，Plugin 的代码除了自己工具的调用，拿不到会话内容，既不经口，也不经 Agent 七个点上拓展件的输入；这次调用的结果与没装它时相同，这份 Plugin 的其余成员照常 | 人没答应，对话里的私事已经给了出去；或不答应就整份用不了 | `apps/harness-server/tests/rows/plugin-server/consent-release.spec.ts` |
| SE-79 | 界面画不出来时只少一张界面，不少一行调用，也不露出块里的文字 | 装了又卸掉 Plugin 之后，旧对话里露出一段看不懂的数据 | `session-ui` 的 `tool-call-point.spec.tsx`；命令行的 `read-history.spec.ts` |
| SE-80 | 口 `own-calls` 只列前缀归调用者的工具的调用，不列别的工具的调用与人说的话 | 不必许可的口成了读别人内容的后门 | `apps/harness-server` 的 `tests/rows/session-input-sources/own-calls-port.spec.ts`；`tests/rows/plugin-server/own-calls-release.spec.ts` |
