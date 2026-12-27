# 6.2 余下两件：程序也能调 Plugin 的工具，DRB 里直接查反链（卡 #2605）

先读同目录 `common-mac.md`，再读本页。目标一句话：**人在设置里许可之后，程序能调一份 Plugin 的工具；一份 DRB 的工作区成员里有 Obsidian 库时，多出「查反链」这个操作，没许可时说清去哪里开。**

## 在哪做
- 树：`/Users/shandatn/PQW/omne-harness-lite/.worktrees/ws-roots`，分支 `panqiwei/workspace-vault-programs`，起点 `66a47cc9e6`（6.2 前半的头）。自己的东西放 `tmp/ws/programs/`。
- 依赖没装、没编：先跑 `mkdir -p tmp/ws/logs && bash tmp/ws/prep.sh`（套 `hostguard.py`），安装依赖在这棵树上已获准。
- 6.2 前半在 `ws-view-land` 上正由另一位复核，之后可能还要小改；别进那棵树。你要动的 `guest-entry-source.ts`、`plugin-host-local`、`rows/workspace` 可能两边都改，所以改动收窄，别顺手整理不相干的地方。
- 承诺：`packages/tool/SPEC.md` 第 81、82、139 到 146 行与 TL-65、TL-71；`packages/workspace/SPEC.md` 第 222 行；`packages/workspace/docs/specs/contents-and-conventions.md` 拓展点 `workspace.conventions` 的十一问；`packages/plugin/SPEC.md`「作为资产类别」；`packages/drb/SPEC.md` 第 289 到 293 行。件号 D13、D14，见 `plan/items.json`。

## 次序（每件一个提交）
1. **D13**：Plugin 的工具可以写 `programmable: true` 并答出给程序的完整值；类别 `plugin` 多一项设置「许可程序调用它的工具」，缺省不开，工作区带来的值与 Plugin 自己都改不了。没开时照规格答 `unsupported`，不创建已受理执行。样板是 MCP 那一套：`rows/mcp/endpoints.ts` 的 `programCallsOpen`、`mcp-bridge/src/convert.ts`。
2. **D14**：DRB 的工作区成员多出约定带来的操作。参数形状取自约定点名的工具命令；写明是路径的参数限在成员范围内；实例与子目录由绑定填；没许可程序调用时答缺条件，写明去哪里开；约定没了操作就没了，成员照样可用。DRB 的契约不多一栏。样板：`mcp-drb/src/kind.ts`、`rows/mcp/member-look.ts`。

## 要当心的
- 许可只凭人配的那一项设置，不看清单写了什么。撤回立刻算数：每次发起时现读，不缓存。
- 程序发起的照样过放行判断与 Plugin 自己那道关口；经 `Tools` 再转一手，来源不变，不许绕过。
- 路径限制要核 `..`、绝对路径、符号链接、大小写与 Unicode 归一；成员范围比约定的子目录窄时，查出来的结果也不许带出范围外的内容。
- 给程序的值不截断，超过声明的上限答失败。没读完全库时，值里要有「没读完」这一样，不能让程序当成查全了。
- 工具说明用英文，短而准；改了说明跑 `tmp/ws/regen.sh`。
- `obsidian-vault` 的源在 `ws-view-land/tmp/ws/views/omne-obsidian-vault-plugin/`，只读。它的 `vault__backlinks` 与约定要补声明才走得通时，把要改的几行写成补丁放 `tmp/ws/programs/plugin.patch`，用自己复制的一份验，别改原处。

## 用例至少有
没开时拒绝且话说得对；开了能调到、值完整；开了又关立刻不行；工作区里的设置文件想开开不了；别的租户的 Plugin 调不到；DRB 里约定在、不在、没许可、范围外的路径各一条；发行树上端到端走一条：DRB 里做一次「查反链」。不调真模型。

## 交回
按共同约定写。没做到的如实写。
