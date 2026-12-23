# 一份草稿：性质、模型与设计的对应

本页说明 [FileDraft.tla](FileDraft.tla) 守住什么，动作对应[文件画法规格](../../../../packages/file-view/SPEC.md#草稿与保存)里的哪些格，每份配置预期得到什么。运行：`./run-tlc.sh [日志目录]`。

模型只说明有限范围内的设计性质，不证明源码精化。

## 性质

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `DraftStays` | 草稿只在存上了或人说不要时消失 | 丢了人写的字 | FV-4 |
| `NoBlindWrite` | 没有给人看过的内容，不会被他的保存盖掉；「用我的」依据的是给人看过的那一版 | 盖掉 agent 刚写的 | INV-WS30 |
| `CleanIsHonest` | 说「没有改动」时确实没有草稿 | 人以为存上了 | FV-4 |
| `NoLateSave` | 界面不再等的保存，不会在背后落下去 | 旧的内容晚到，盖住新的 | FV-6 |

## 模型与设计

| 模型 | 规则 |
| --- | --- |
| `Agent` | 别人写了这个文件 |
| `Refresh` | 来源说可能变了：没有草稿就换新的，有草稿就到撞上，撞着时又变了就换上新的给人看 |
| `Type`、`Press` | 打字；保存，一次一个 |
| `Serve`、`Hear` | 来源的拥有者按内容核对着写，或拒绝；答复回来 |
| `Lose`、`Ask` | 没有回音：请求丢了、答复丢了，或请求还在路上；问那次保存的结局，没到的从此作废 |
| `KeepMine`、`TakeTheirs` | 撞上之后人选 |
| `Close`、`Open` | 关掉时草稿留在这台设备；再打开时来源变了就从撞上开始 |

## 配置

| 配置 | 预期 | 打开的缺陷 |
| --- | --- | --- |
| `holds` | 通过 | 无 |
| `bad-two-saves` | 违反 `NoLateSave` | 在存的时候再按又发一个 |
| `bad-no-condition` | 违反 `NoBlindWrite` | 写的时候不核对 |
| `bad-drop-on-close` | 违反 `DraftStays` | 关掉就丢 |
| `bad-follow-over-draft` | 违反 `DraftStays` | 来源变了就换，不看有没有草稿 |
| `bad-no-ask` | 违反 `NoLateSave` | 没有回音就当没发生 |
| `bad-keep-unseen` | 违反 `NoBlindWrite` | 「用我的」以此刻的内容为依据，而不是给人看过的 |

范围：别人写 2 次，打字 2 次，保存 3 次。

## 没有说明的

「没到的从此作废」由来源的拥有者守，规则在[内容操作](../../../../packages/workspace/docs/specs/contents-and-conventions.md#内容操作)；模型把问与作废当成一步。「存上，但对方的另存了」对草稿等于存上，内容的去处归[写一个文件](../content-swap/formal-mapping.md)，这里没有。来源不在了也没有。同一个人在两个窗口里开着同一个文件，等于「别人写了」。只检查安全性质。
