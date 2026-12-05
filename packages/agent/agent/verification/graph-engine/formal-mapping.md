# 环图引擎：状态是执行记录的折叠

AG-48 到 AG-51：环图引擎是纯函数，状态只取决于执行记录里「喂」的次序；从缓存接着折等于从头折；没到终态就有在等的调用；调用数有上界；「第一个成的」至多一个赢家，出去时没有还在跑的一份。规则在 [Agent 的规格](../../../SPEC.md#可替换的环)的「环图」「决定者」两段。

模型取一张有代表性的环图，查引擎的转移规则，不查某一个具体的环：一次调用 `P`，一个多实例节点（对 `1..N` 的每一项各开一份子区域，同时至多 `L` 份，汇合取 `Join`），一次调用 `S`，收尾 `F`。子区域是 `A` 接 `B`；`B` 答「不行」走一条带上限的出口回到 `A`，至多走 `M` 次，用尽这一份失败。已发出的调用以任意次序得到答复。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 状态与对应

| 模型 | 实现 |
| --- | --- |
| `StepOp(s, k, a)` | 环图引擎的转移：给它状态与第 k 个调用的答复，得到新状态与新发出的调用 |
| `st` | 引擎增量算出的状态：顶层区域站着的节点（`top`）、每一份子区域站着的节点（`inst`）、每一份里带上限的出口走过的次数（`round`）、赢家（`won`）、下一份要开的条目（`next`） |
| `st.asked` | 按发起次序编号的调用：这次 execution 的第 k 个调用 |
| `fed`、`ans` | 执行记录里「喂」的次序与每个调用的答复。只有它们是耐久的 |
| `Fold` | 从开始起按 `fed` 的次序逐个走一步 |
| `Lose` | 活体丢了：状态从记录重算 |
| `snap`、`Snap` | 缓存的状态与它对应的记录位置 |
| `inst[i] = "X"` | 被「第一个成的」撤掉、还在等它那个调用的答复的一份 |
| `<<"C", j>>` | 对输家在途的调用发的一次撤回 |
| `Budget` | 由环图算出的调用数上界 |

## 性质

- `Refold`：增量算出的状态等于沿记录从头折叠。活体丢了重算一遍接得上；状态只取决于喂的次序。
- `SnapOK`：从任一缓存接着折，等于现在的状态。
- `NoStuck`：没到终态就一定有在等的调用。
- `LimitHeld`：同时开着的份数不超过上限。
- `RoundsBounded`、`CallsBounded`：带上限的出口走过的次数不超过上限；调用数不超过由环图算出的上界。
- `OneWinner`、`NoLaunchAfterWin`、`NoneLeftRunning`：「第一个成的」至多一个赢家；赢家定了之后不再开新的一份；这个节点出去时没有还在跑的一份。
- `Ends`：不靠人叫停也收得了场（进展性质，在公平地喂答复的前提下）。

## 负控与见证

| 配置 | 改坏了什么 | 违反 |
| --- | --- | --- |
| `bad-feed-by-callno.cfg` | 重算时按调用号喂，不按记录里喂的次序 | `Refold` |
| `bad-snap-drops-rounds.cfg` | 缓存漏掉出口走过的次数 | `SnapOK` |
| `bad-no-bound.cfg` | 闭合回路的出口不设上限 | `CallsBounded` |
| `bad-no-limit.cfg` | 多实例不限同时开着的份数 | `LimitHeld` |
| `bad-keep-losers.cfg` | 赢家定了之后不撤其余 | `OneWinner` |

`witness-*.cfg` 各打破一条「永远不会」：走到完成、有赢家、上限用尽、有一份被撤掉。它们证明上面的性质不是空成立。

四份正向配置的范围：`positive-settle`（N=2、L=2、M=1）、`positive-settle-wide`（N=3、L=2、M=0）、`positive-first`（N=2、L=2、M=1）、`positive-first-limited`（N=3、L=2、M=0）。更大的范围没有查。

模型只有一次 execution 的一张图，一层多实例。它不含取消与收口（在 `loop-tree` 与 [workflow-interrupt](../../../../../docs/architecture/verification/workflow-interrupt/formal-mapping.md)），不含准入与点的经过（在 `loop-exec`），不含表达式的求值。

从仓库根运行，输出目录须不存在：

```sh
node scripts/with-test-slot.mjs --want 1 --min 1 python3 packages/model/tokenizer-tiktoken/verification/run_tlc.py packages/agent/agent/verification/graph-engine tmp/formal-agent-graph-engine --jar "$TLA2TOOLS_JAR"
```

## 证明到契约测试

实现在 `packages/agent/agent/src/graph-engine/`（`start`、`step`、`standing`），用例在 `packages/agent/agent/tests/graph-engine/`。`reference-model.ts` 把 `StepOp` 逐行抄成测试里的一份参照，带 `Bad` 的三个开关 `noBound`、`noLimit`、`keepLosers`（对应模型的 `BadNoBound`、`BadNoLimit`、`BadKeepLosers`）；`conformance.spec.ts` 在上面那张有代表性的环图上，对随机的 `N`、`L`、`M`、`Join` 与随机的喂的次序，每喂一次把实现的站位映射成模型的状态，与参照比一次，三个开关各开一次必须变红，四个见证必须出现过。`properties.spec.ts` 在任意过了核对的环图上查下表的前四行。

| 性质 | 测试断言 | 去掉什么会变红 |
| --- | --- | --- |
| `Refold` | 对任意生成的环图与合法的答复序列，折两次相等；同一组答复按随机次序到达，各自记下喂的次序，丢活体前后状态与要发的调用相同 | 往转移里注入一个外部计数；重算时把喂的次序排序 |
| `SnapOK` | 任意前缀处取缓存，接着折等于从头折。缓存就是状态这一个类型，没有第二份形状 | 缓存去掉一个字段 |
| `NoStuck` | 过了核对的环图，对任意合法答复序列不落入没有出口的节点 | 删一条出口而核对不拒绝 |
| `CallsBounded`、`RoundsBounded` | 过了核对的环图，调用数不超过由图算出的上界或预算；核对拒绝没有带上限出口的回路 | 去掉一条闭合回路的出口的上限 |
| `LimitHeld` | 多实例同时在途的份数不超过声明的上限 | 开新的一份时不看在途的份数 |
| `OneWinner`、`NoneLeftRunning` | 「第一个成的」：赢家定了之后其余各份的在途调用各撤一次；它们都有结局之后节点才出去 | 赢家定了之后不撤其余；不等输家收场就出去 |
