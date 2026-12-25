# 落盘决定表

| 产出 | 去处 | 位置 |
| --- | --- | --- |
| 三层模型、约定、内容操作、副本的边界与规则 | 规格 | `packages/workspace/SPEC.md` 与 `docs/specs/` 两页 |
| 文件画法的边界、选择、草稿、点 | 规格，新包组 | `packages/file-view/SPEC.md` |
| 官方画法认什么、什么样 | 规格，从媒体搬来 | `packages/file-view/docs/specs/official-views.md` |
| 按内容核对的写、搜索的答复 | 规格 | `packages/execution/SPEC.md` |
| 每键几项、宿主挑一项的点 | 规格 | `packages/frontend/docs/specs/host-chosen-points.md` |
| 步与检查点的对应 | 规格 | `packages/session/SPEC.md` |
| 派出去带一份副本；客人工具的程序调用许可；读工作区的口 | 规格 | `packages/dispatch`、`tool`、`plugin` 的 `SPEC.md` |
| 新领域与工作区的领域图 | 顶层架构 | `docs/domains/` |
| 新拓展点 | 顶层架构 | `docs/architecture/cross-cutting-concepts.md` |
| 每个领域怎样看 | 上下文图 | 技能 `domain-mental-models`；根 `AGENTS.md` 两张图化简后不变，不改 |
| 新词六个 | 统一语言 | `scope-and-resolution.md`、`interaction-and-dispatch.md` |
| 用户旅程与能力 | 产品正文 | `product/workspaces`、`product/file-views` |
| 三个并发与崩溃的性质 | 形式化语言 | `docs/architecture/verification/{content-swap,copy-landing,file-save}` |
| 类型签名、表结构、成员清单的细节 | 不写进正式文档，源码是源头 | `05-design.md` |
| 选型比较、实验读数、原型、领域挑战、界面稿 | 过程材料 | 本目录 |
| 圈外发现 | 过程材料，交回时一次交给人 | 本文件末尾 |

## 文档评审

第一轮 `review-1.json`：四路 59 条，9 条挡路，全部处置。第二轮 `review-2.json`：复核 59 条里 57 条改对、2 条改了一半，另有 14 条新问题与新读者的 19 处卡点，全部处置。两轮里判据之外没有未处理项。

## 圈外发现

| 位置 | 现象 | 机理与证据 | 处置 |
| --- | --- | --- | --- |
| 命令型拓展件 | 工作目录不跟会话选的工作区走 | `research/03-files-and-commands.md` | 建议另记一张卡 |
| #2129 | 代码已修，工单还开着 | `research/01-preview-behaviour.md` 第 7 节 | 建议关掉 |
