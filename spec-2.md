# 目标收成一份官方 Plugin 实施规格（revision 2）

- 卡：见卡正文（交付修订 1）
- 起点：开工时取 #2644 与 #2677 都合入之后的 `integration/mainline`。本文的盘点钉在 `4f017fd4f481b7e3153eff2ab3f1d9568f5db1ed`
- PR：未开
- 定义期产出（本分支）：需求与不变式单 `requirements.md`；领域影响分级表 `impact.md`；复用论证单、形式化触发建议单、细化设计清单 `design.md`「七、第二程」；落盘决定表 `landing.md`
- 工作类型：refactor

#2644 把目标改成按工作线记，会改 `packages/goal`、`packages/schedule` 与目标的几行；#2677 会搬走 `examiner`、改名命令条件的文件、建起官方 Plugin 的装载。所以第 0 片先在新起点上把下面的对应表重盘一遍，差异写进本文并升修订，再往下做。

## Problem Statement

规格一直写着「去掉目标，核心原有的流程不变」，代码做不到。目标的七个装配行之外，应用里还有三十来个源文件点名它：授权、存储目录、用量、命令条件、运行上下文、发行工具清单、桌面装配。日程直接导入目标的契约包，去掉目标，日程编不过。

## Solution

目标是主仓里的一份官方 Plugin，对外一个入口，里面自己带齐。部署者从一处清单去掉它，别的照常；装回来，数据还在，接着用。

## 依据与已定事项

| 依据 | 精确修订与链接 | 本程采用的范围 |
| --- | --- | --- |
| 规格：官方 Plugin | `packages/plugin/docs/specs/official-plugins.md` | 全部，含静态声明 |
| 规格：目标 | `packages/goal/SPEC.md`「总体架构」「领域边界」 | 目标是一份官方 Plugin；examiner 归它；别的领域各自声明端口 |
| 规格：日程 | `packages/schedule/SPEC.md` 交给 agent 的 Job 几条 | 自己声明端口；没有谁提供时受阻 |
| 规格：工具 | `packages/tool/SPEC.md` 调用条件与常驻几条 | 条件由外面交来；同形替换件 |

已定事项：

- 七个行合成一行，声明 `swap: 'rerun'`。它们今天经同一个 `goalHolder` 连着，本来就是一件；代价是换其中一处要重跑整份。
- 启动前就要读到的几样（存储材料、系统主体、发行工具、运行上下文的块、用量的消费者）写成静态声明，应用把各份并起来算自己的表。
- **去掉目标之后，旧库今天打不开。** 存储打开一个库时核迁移标记，标记对应的迁移不在材料目录里就把整个库隔离（`packages/storage/sqlite-provider/src/worker/migrate.ts` 的 `markerFault`，规则在 `packages/storage/SPEC.md`「迁移标记」那一条：「目录不能删除已发布的迁移」）。目标的材料一从目录里拿掉，每个有过目标迁移的租户库都会被隔离。这是读源码得出的，没有跑过。
- 改法：把规则从「标记不在目录里就隔离」收成按拥有者判。目录里还有这个拥有者的任何材料时，标记缺失或校验和不同照旧隔离，那说明库是更新的构建写的。整个拥有者都不在目录里时，它是没装上的一份，库照常打开，它的表谁也不碰，标记原样留着；装回来时按标记接着用。先改存储的规格，再改代码。
- 考虑过、没用的：应用一直带着目标的材料。那样去掉目标之后应用仍要导入目标的包，违反 C3。
- 新开三个点：`tool.command-conditions`（一个条件名、怎样判、缺了怎样说）、`session.drivers`（此刻有没有谁在替人推动这个会话）、`schedule.aims`（设、读、停一份工作的目的）。每个点答完十一问再开。
- `session.drivers` 任一项答不出，整个答依据不可用。
- 去掉目标时表与数据留在库里，不删。
- 评测与实验装配用的「允许 agent 自己设目标」成为这份 Plugin 的一个配置项。

## 验收标准

- C1 从 `official-plugins.ts` 去掉目标：构建、启动、新建 general-purpose 会话、跑完一轮都照常；没有 `Goal` 工具、`/goal`、目标面板与 examiner。检查：发行树用例，加桌面装配用例。基线：编译不过。经过：`packages/goal`、`apps/harness-server`、`apps/desktop`、`packages/plugin`
- C2 装回来之后，去掉之前设下的目标还在并能继续判到达成。检查：发行树用例，同一个库上带、不带、再带各起一次；存储一侧的用例：拥有者整个不在目录里时库照常打开，拥有者还在而缺一条迁移时照旧隔离。基线：不带目标时库被隔离（读源码得出，第 0 片跑一次确认）。经过：`packages/storage`、`packages/goal`、`apps/harness-server`
- C3 应用与桌面的源码里，除各自列出官方 Plugin 的那一处与实验用的脚本化模型网关（`src/lab/model-gateway/`）之外，没有一处点名目标，别的包组没有一处导入目标的包。检查：依赖规则与一条静态检查，各带负对照。基线：见「实施决定」的对应表；`packages/schedule/schedule-session` 四个源文件。经过：`apps/harness-server`、`apps/desktop`、`packages/schedule`、`tools`
- C4 目标不在时，带目的的定时工作到点记受阻并写明原因，不当成功也不当失败；目标在时行为与起点相同。检查：日程的执行方用例与发行树用例。基线：编译不过。经过：`packages/schedule`、`packages/goal`、`apps/harness-server`
- C5 目标登记进来的每一项与它的清单逐项相等。检查：官方 Plugin 已有的那条发行树用例覆盖到目标。基线：没有清单。经过：`packages/goal`、`packages/plugin`、`apps/harness-server`
- C6 老会话里常驻过 `Goal`，去掉目标后会话不冻结：给同形替换件，调到它时说明这项能力此刻不在。检查：发行树用例。基线：待量。经过：`packages/tool`、`packages/session`、`apps/harness-server`
- C7 起点上目标的全部用例（含 #2644 带来的）照样过，只改装配与导入，不改断言。检查：目标包组与 `apps/harness-server/tests/rows/goal*` 的快慢两层，对着基线判。基线：第 0 片量。经过：`packages/goal`、`apps/harness-server`
- C8 真实模型旅程：设目标、干活、判定、达成；带目标的定时工作到点跑完；去掉目标重启，同一个会话能继续聊；装回来目标还在。检查：输出与截图贴卡。基线：前两条能走。经过：`packages/goal`、`packages/schedule`、`apps/harness-server`、`apps/desktop`
- C9 一程最终的头上：影响面内相对起点没有新增的红；结构读数与差分变异各全量一次；契约变化申报。检查：准入证据照 `omne-card`「进轨道」拼。基线：第 0 片登记。经过：`packages/goal`、`packages/schedule`、`packages/plugin`、`apps/harness-server`、`tools`

## 风险级别

- 级别：L3。理由：系统主体与授权用途改由声明推出；存储目录的参加者从写死改成算出。
- 热点：存储的隔离规则（放宽过头会让旧构建打开新构建写的库）；授权（声明多给一个用途就是越权）；同一提交的状态（目标与会话日志的提交边界不变）；契约破坏性改动。

## 不变式对照

| 不变式 | 最便宜能守住的层 | 守法 | 验证 |
| --- | --- | --- | --- |
| I-6 清单就是全部 | 发行树用例 | 登记表对清单 | C5 |
| I-7 拿得掉 | 静态依赖规则加发行树用例 | 禁止点名；去掉走主路径 | C1、C3 |
| 存储：更新的构建写的库不被旧构建打开 | 存储提供者的用例 | 拥有者还在而缺迁移时照旧隔离，作负对照 | C2 |
| I-9 已有会话的常驻不变 | 端到端；跨装配的存储，便宜的层看不到 | 同形替换件 | C6 |

- 旧字面：`goalHolder` `goalActive` `goalStandingOf` `GOAL_DECISIONS_CONSUMER` `migration_marker_not_in_catalog`

## 原则与约束

| ub-mode 条目 | 本程的取舍或偏离、理由 |
| --- | --- |
| 其余 | 按 ub-mode 全文。这是搬接线，不改目标的判定规则 |

### 跨域概念的五问

1. 需要它的职责：会话要知道有没有谁在替人推动，日程要给一份工作设目的，工具要知道一个条件此刻成不成立。缺了各自的端口，它们只能认识目标。
2. 含义与权威：问题归提出它的一方，答案归目标。
3. 放在哪：端口在会话、日程、工具各自的契约里，适配在目标包组。
4. 正常与失败的交接：没有人放，答没有；放着的答不出，答依据不可用。
5. 不变的规则：换一个能设目的的能力接上去，日程与会话不改。反例：会话里出现目标的状态名。

### 失败语义

| 情形 | 行为 | 由谁负责 | 怎样验证 |
| --- | --- | --- | --- |
| 正常 | 与起点相同 | 目标 | C7 |
| 失败 | 静态声明不合法时启动失败并写明是哪一份 | 应用装配 | C1 的负例 |
| 未知 | 有没有谁在推动读不出时答依据不可用，不当成没有 | 会话 | C7、C8 |
| 取消与清理 | 撤下时先取走成员，在途的查验照目标已有的放手规矩 | 目标、Plugin | C1、C2 |
| 外部效果 | 没有新的外部效果 | 无 | 无 |

可配置的策略：允许不允许 agent 自己设目标，缺省不允许。

## User Stories

1. 作为部署者，我要从一处去掉目标，以便裁剪出更小的部署。
2. 作为用户，我要在去掉又装回目标之后接着原来的目标，以便不丢委托。
3. 作为安排定时工作的人，我要在目标能力不在时看到受阻的原因，以便知道要补什么。
4. 作为维护者，我要在一个目录里看到目标带来的全部东西，以便改它时不用搜全仓。

## Implementation Decisions

- 今天点名目标的地方与以后的去处。`design.md`「七、第二程」的表是初稿，以这里为准：

| 今天点名目标的地方（`apps/harness-server/src` 下，另注的除外） | 以后 |
| --- | --- |
| `rows/goal*` 七行、`goalHolder`、`release-plugins.ts`、`cordis.ts`、`s0/aa-rows.json`、`s0/stubs.ts`、`contract-members.json`、两份发行配置里的七行 | 官方 Plugin `goal` 一行；七份各成里面的一个子插件，全局手柄换成它们之间的服务。清单类文件由这一行带出 |
| `rows/storage/production-catalog.ts` | 静态声明：存储材料 |
| `rows/authorization/grants.ts`、`entry/principals.ts`、`entry/goal-principal.ts`、`entry/index.ts` | 静态声明：系统主体与它的授权用途 |
| `entry/tool-release-manifest.ts`、`rows/tool-bindings/goal.ts`、`rows/tool-bindings/index.ts`、`rows/tool-host/index.ts` 里 `Goal` 的结果上限、`local/operator-defaults.ts` 里同一项 | 静态声明：发行工具，带它的绑定与缺省上限 |
| `model/evidence.ts`、`rows/usage/index.ts`、`local/operator-defaults.ts` 里决策调用的消费者记录 | 静态声明：Model 的消费者，一项写消费者的名字、证明的名字、交接的证明怎样核、计不计用量 |
| `assembly/context-definitions.ts`、`assembly/session-context-initialization.ts`、`entry/session-modes-authority.ts`、`rows/session-ad03/index.ts` | 静态声明：运行上下文的块，带描述、绑定与生产者 |
| `entry/meta-capabilities.ts`（#2677 之后叫 `command-conditions.ts`）、`rows/session-ad03/closed-commands.ts` | 点 `tool.command-conditions` |
| `rows/session-ad14/index.ts`、`rows/agent-access/index.ts`、`entry/session-interaction.ts` 里的 `goalStandingOf` | 点 `session.drivers` |
| `rows/schedule-session/`、`packages/schedule/schedule-session` | 日程自己的端口，经点 `schedule.aims` 由目标包组的适配成员交来 |
| 发行配置里斜杠来源 `goal-command`、系统拓展件 `goal-check` 的点名 | 成员；「声明过的」由各份清单算出 |
| 通知来源、设置、协议 `goal/v1`、`examiner` | 成员：各自已有的点 |
| `eval/goal.ts`、`eval/cli.ts`、`eval/rows.ts`、`lab/examiner.ts`、`lab/cli.ts` | 这份 Plugin 的一个配置项；评测与实验装配照旧传它 |
| `rows/drb-session/archive.ts` | 只有一句注释提到，改注释 |
| `apps/desktop/src/page/assembly.tsx`、`apps/desktop/src/shared/protocols.ts` | `goal-ui` 给一个客户端入口，桌面只有一处列出官方 Plugin 的客户端一侧 |

- 规格里静态声明只列了五样，Model 的消费者这一样要补进 `packages/plugin/docs/specs/official-plugins.md`「静态声明」一条：把「用量的消费者」改成「Model 的消费者」。
- 日程一侧的端口用日程自己的词，目标包组加一个适配成员把它接到目标上。
- `goalHolder` 这个全局手柄换成 Plugin 里面几个子插件之间的服务。
- 桌面一侧目标只给一个界面入口，应用的界面清单与 `official-plugins.ts` 对应。

## Testing Decisions

- 第 0 片先跑一次确认：起一个带目标数据的库，换成没有目标的存储目录再打开。预测是被隔离，诊断是 `migration_marker_not_in_catalog`。预测不成立就先查清为什么，再定存储那条规则改不改。
- 测试接缝：发行树；三个新端口各自的契约测试。
- 被测成员与先例：`apps/harness-server/tests/rows/goal*`；去掉一份官方 Plugin 的用例照官方 Agent 那一份的写法。

| 检查 | 命令 | 何时跑 |
| --- | --- | --- |
| 类型与 lint | `pnpm run typecheck`、`pnpm run lint:rules`、`pnpm run lint:oxlint`、`pnpm run lint:deps` | 每个切片收口 |
| 结构读数 | `pnpm run closeout:metrics -- --base <起点>` | 每片只看关键位置；最终的头上加 `--full` 一次 |
| 差分变异 | `pnpm run closeout:mutation -- --base <起点> --scope <关键位置>` | 每片只打关键位置；最终的头上一次 |
| 文档检查 | `pnpm run check:docs`、`pnpm run check:design`、`pnpm run check:agents` | 改到时 |

- 不能声称的事：官方 Plugin 的装卸没有做模型检查；目标判得准不准不在本程。

## 待决事项

| 缺口 | 影响的切片 | 处置 |
| --- | --- | --- |
| 无 | 无 | 无 |

## 责任分级

| 级别 | 成员与路径（反引号括起，可多个） | 本程对它做什么 |
| --- | --- | --- |
| 重点 | `packages/goal`、`packages/plugin`、`packages/schedule` | 收成一份官方 Plugin；静态声明；日程自己的端口 |
| 重点 | `apps/harness-server`、`packages/storage` | 各张写死的表改由声明算出；没装上的拥有者不隔离整个库 |
| 次要 | `packages/session`、`packages/tool`、`apps/desktop` | 新端口；界面入口 |
| 次要 | `tools`、`docs` | 新检查；架构文档 |
| 连带 | `packages/model`、`packages/agent`、`packages/dispatch`、`packages/identity`、`packages/usage`、`packages/context`、`packages/slash-command`、`packages/notification`、`packages/loop-extension`、`packages/drb`、`apps/cli` | 名单来源改变后的回归 |

## Out of Scope

- 改目标的判定、查验与续轮的规则。
- 把日程、浏览器、画布等别的能力做成官方 Plugin。
- 删除或迁移目标的数据。
- 提升到 `main` 与 `stable`。

## Further Notes

- 需要真实模型的只有 C8，走 OpenRouter。没有密钥就写「未执行」。
