# browser-use：技术报告（当前生效版本：正式生产集成版）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的正式生产版本，且只报最终完整方案在完整榜单上的严格全分母公平数据**。历史迭代波次、小切片诊断与消融复盘归档在 [rounds/README.md](../rounds/README.md)。

---

## 1. 系统现行的样子

承诺归各自的规格，这里只说课题改动落在哪几处。2026-12-24 按源码逐条核过。

| 层 | 现行做法 | 源头 |
| --- | --- | --- |
| 工具 | `Browser` 一个工具，九个命令：`help`、`open`、`find`、`read`、`act`、`shot`、`tabs`、`handoff`、`signin`。`act` 一次交 1 到 20 步，步的种类是点、悬停、填、选、按键、等、滚 | [`commands.ts`](../../../../packages/execution/browser-tools/src/commands.ts) |
| 给 `Code` 的面 | 只开放 `act`：一段程序可以在几个标签上同时做同样的几步。别的命令只能由模型直接调 | [服务端规格](../../../../apps/harness-server/SPEC.md) |
| 上下文 | 对同一页较早的观察带分组键，压缩上下文时折叠 | 同上 `commands.ts` |
| PDF | 归 `Files.open`，不另设工具 | [`files-open.ts`](../../../../packages/tool/tool-definitions/src/files-open.ts) |
| 找元素 | 先按字面找；没有结果或分不清时，可以交给一个小模型重排候选。重排经 Model 组件发出，取不到就用字面结果 | [`decision-oracle.ts`](../../../../packages/execution/browser/src/decision-oracle.ts) |
| 动作何时算完 | 看这个文档还在不在读入、等网络，静了多久；画面还没画出来不算静 | [`page.ts`](../../../../packages/execution/browser-host-local/src/page.ts) |
| 宿主程序 | 独立的 macOS 应用，用系统自带的 WebKit，网页开在从不上屏的窗口里，不开网络端口 | [Agent Browser 规格](../../../../apps/agent-browser/SPEC.md) |
| 上游代理 | 可选。口令经私有通道下发，不出现在进程参数里 | [`proxy.ts`](../../../../packages/execution/browser-host-local/src/proxy.ts) |
| Skill | `browser-use`，不常驻，用到时才读 | [`SKILL.md`](../../../../packages/execution/browser-tools/skills/browser-use/SKILL.md) |

---

## 2. 完整榜单上的成绩

还没有。量具与对照的审计见 [r16](../rounds/r16-instrument-audit/README.md)，可以比的公开参照见[课题首页](../README.md#完整榜单上的成绩)。

---

## 3. 工程验证

以合入时的检查为准，见各轮记录与 PR。本页不写用例个数：它们每次合入都变。

返回 [课题入口](../README.md)。
