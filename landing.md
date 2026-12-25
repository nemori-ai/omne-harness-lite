# 落盘决定表

规则与约束已落到各自的拥有者，随设计 PR 进 `integration/mainline`。源码能表达的不写进文档；本程自己用的材料留在这条材料分支。

| 设计产出 | 去处 | 落在哪 |
| --- | --- | --- |
| 类型不分谁提供；新建只收 master；缺省模型；继承官方层；官方的两份与提示词的两类内容 | 产品、规格、词条 | `agent-progression`、`sessions-and-work` 两篇产品正文；`packages/agent/SPEC.md`；`packages/session/SPEC.md` 与 `protocol-and-ui.md`；词条「agent 类型」「能力自动继承」 |
| 官方层的锁，重名提醒 | 产品、规格、词条、心智模型 | `assets-and-rules` 产品正文；`packages/assets/SPEC.md`；词条「官方件」「自定义件」；`domain-mental-models` 的 `assets.md` |
| 官方工具的叫法；常驻只来自定义；说明不提别的官方工具 | 产品、规格、词条、根 `AGENTS.md` | `official-tools` 产品正文；`packages/tool/SPEC.md`；词条「官方工具」；心智模型要点两条 |
| 转换件的名字与媒体种类分开 | 产品、规格、词条 | `media` 产品正文；`packages/media/SPEC.md`；词条「转换件定义」 |
| Plugin 的两面；官方 Plugin 的定义、装卸、不变式 | 规格、领域正文、心智模型 | `packages/plugin/docs/specs/official-plugins.md`；`docs/domains/plugins/README.md`；`plugin.md`、`assembly.md` |
| 目标是一份官方 Plugin；日程自己声明端口 | 规格、领域正文 | `packages/goal/SPEC.md`、`packages/schedule/SPEC.md`、`docs/domains/goals/README.md` |
| 必需身份集合去掉 | 规格、架构、词条 | `packages/session/SPEC.md`、`docs/architecture/runtime/`、词条「会话执行类型」 |
| 写官方 master 提示词的规则 | 产品已写；包组规格随代码写 | `packages/official-agents/SPEC.md`，第一程新建包组时写 |
| 说明文本不提别的官方工具；谁都不许导入官方 Plugin 的包 | 静态检查 | 第一程写进检查器 |
| 类型形状、目录结构、签名、改名清单 | 源码 | 不写进文档；开工参考看 `design.md` |
| 旧接线的映射表（`application-assembly.md`、`adoption-coordination.md` 里说现有字段的几行）与契约快照 | 随代码改 | 第一程 |
| 旅程、分级、方案论证、代价、验收 | 过程材料 | 本材料分支 |

文档评审：派一位没有写过这些文档的只读代理按五类判据核过，26 组发现逐条看过原句，属实的已改；留下不改的是随代码改的那几行。
