---
name: domain-mental-models
description: "本项目各领域的心智模型与跨领域协调的模型：每个领域是什么、不是什么、拿它怎样量一个设计。在 Session、Agent、Model、Tool、Context、执行环境、接入层、资产、设置与权限、Skill、MCP、Plugin、工作区、文件画法、媒体、通话（Live）、自动安全审查（guardian）等任何一个领域里做设计或实现时加载；要让一个领域能被别的领域拓展、开或迁一个拓展点时加载；判断一个能力怎样到 agent 手上、一次变化要不要重新装配时加载；改动会波及别的领域、要判断一件事归谁、两个领域之间该怎样来往、生命周期与卸载怎样处理、要新增一个领域时也加载，任务里没有出现「心智模型」这个词也一样。只查一个已知事实、纯工具链或纯文档排版的改动不加载。"
---

# 各领域的心智模型

根 `AGENTS.md` 的两张图和「心智模型要点」是每个 agent 始终要懂的。这份技能是它们的展开：你在某个领域里干活，或你的改动碰到了别的领域时，读对应的那一份。

每一份回答同样的三个问题：

1. 它是什么。
2. 它不是什么。
3. 拿它怎样量一个设计。

## 读哪一份

先读跨领域那一份里和这次改动有关的一节，再读你所在领域的那一份。改动碰到别的领域时，读那个领域的那一份。读到能回答上面三问就停，不用全读。

| 你在做的事 | 读 |
| --- | --- |
| 两个领域之间该怎样来往；一方要不要等另一方、替另一方取消 | [references/cross-domain.md](references/cross-domain.md)「调用是远程调用」 |
| 一件事该归 Session 还是归 Agent | [references/cross-domain.md](references/cross-domain.md)「Run 是边界」 |
| 一个领域要知道另一个领域的事实，或要问许不许 | [references/cross-domain.md](references/cross-domain.md)「知道与决定」，再读 [references/runtime-context.md](references/runtime-context.md) |
| 谁可以认识谁；端口归谁；要不要一个适配成员 | [references/cross-domain.md](references/cross-domain.md)「谁认识谁」 |
| 谁可以写一类事实；另一个领域要留下事实怎么办；「每次写入之后都要做的事」挂在哪 | [references/cross-domain.md](references/cross-domain.md)「一类事实只有一个写入者」 |
| 新增一个领域，或判断一个领域还缺什么 | [references/cross-domain.md](references/cross-domain.md)「一个完整的领域提供什么」 |
| 一个领域要让别的领域拓展自己；要不要开一个拓展点、怎样声明；同一个键来了两份怎样答；贡献放上去生没生效；给 agent 看的拓展树 | [references/dynamis.md](references/dynamis.md) |
| 进程这一层的装配：官方层与租户层、谁能换官方的行、一行怎样在服务不停时换、坏了怎样自恢复或重启、版本目录与指针 | [references/assembly.md](references/assembly.md) |
| 装上、卸下、替换；在途的工作怎样处置；Cordis 该做什么 | [references/cross-domain.md](references/cross-domain.md)「动态性与 Cordis」 |
| 一样东西归一段对话，还是归其中一个会话；对话交接到下一个会话时什么变、什么不变 | [references/work-thread.md](references/work-thread.md) |
| 在会话这个领域里：输入、Run、生命周期、会话日志 | [references/session.md](references/session.md)，归属先看上一行 |
| 在 Agent 这个领域里：环图与图引擎、官方环、拓展点、无人值守、对 Model 和 Tool 的调用 | [references/agent.md](references/agent.md) |
| 一个 agent 把事交给另一个 agent：派发、报告、撤回；动态工作流、承载会话、中断怎样级联 | [references/dispatch.md](references/dispatch.md) |
| 一件事该让 agent 自己走，还是做成一条动态工作流；一份 Plugin 要不要带工作流；一条工作流该不该留 | [references/dynamic-workflow.md](references/dynamic-workflow.md) |
| 一段对话干几天到几周：人的话怎样各有交代、什么算办到、收工前怎样问；一条规则该由系统保证、递到 agent 眼前，还是靠它判断 | [references/long-run.md](references/long-run.md) |
| 发布或读取运行数据 | [references/runtime-context.md](references/runtime-context.md) |
| 领域怎样对客户端开放；入口、协议、接入插件、界面模块 | [references/access.md](references/access.md) |
| 一个工具、Skill 或 MCP 动作从登记到被 agent 用上，经过哪几个拥有者；哪些互不决定 | [references/cross-domain.md](references/cross-domain.md)「能力怎样到 agent 手上」 |
| 新装、撤销、改动一个能力，已有的会话什么时候看得到；要不要重新装配；常驻意味着什么 | [references/cross-domain.md](references/cross-domain.md)「能发现的和装进上下文的」 |
| 工具的定义、参数与结果；程序调用工具 | [references/cross-domain.md](references/cross-domain.md)「工具是函数」 |
| 谁持有一份能力、选哪一版；类别怎样登记；内容存在哪、怎样读、怎样发布 | [references/assets.md](references/assets.md) |
| 在 Skill 这个领域里：目录、三层披露、`Skills` 入口、脚本由谁运行、提交 | [references/skill.md](references/skill.md) |
| 在 MCP 这个领域里：接入点、连接、动作清单、动作怎样成为工具条目、认证 | [references/mcp.md](references/mcp.md) |
| 人怎样用一个名字点名一件事：斜杠命令、Skill 引用、键盘命令、命令面板；装卸一个 Skill 之后人的菜单怎样变 | [references/command.md](references/command.md)，跨领域的一步一步见 [references/cross-domain.md](references/cross-domain.md)「人点名的能力怎样到这一轮」 |
| 写一份 Plugin、让它装上或卸下；判断一样东西该写成成员还是新开一个点；装载、换代、应用起不来时怎样兜住 | [references/plugin.md](references/plugin.md) |
| 在拓展件这个领域里：包与声明、租户启用了哪些、实现怎样取得与运行、命令型 | [references/loop-extension.md](references/loop-extension.md) |
| 一个动作许不许、在哪判、结论记在哪；资格与许可的分别；撤回影响什么 | [references/authorization.md](references/authorization.md) |
| 该问人的动作先由谁看、看什么、结论管多大用；没审成怎么办 | [references/guardian.md](references/guardian.md)，规则那一半见上一行 |
| 卡片、人的答复交回哪里；谁出卡、卡上的字谁写 | [references/human-intervention.md](references/human-intervention.md) |
| 替人在公司 IM 里和同事来往：一句话属于哪一段、谁来答、发没发出去；人怎样在 IM 里点头 | [references/im.md](references/im.md) |
| 读、改、比、查、画一份 Word、Excel 或 PPT；一处改动牵连哪里；交付时拿什么比；教 agent 做得好的话写在哪 | [references/office-files.md](references/office-files.md) |
| Tool 作为被调用的一方：受理核什么、不判什么、定义与贡献的寿命 | [references/tool.md](references/tool.md) |
| 一份事实该存几份、存多久；一次调用写进存储多少 | [references/cross-domain.md](references/cross-domain.md)「存一次，寿命跟着用途」 |
| 记下的东西挂在会话上，而会话会接续交接；要给一份工作送东西、问它此刻怎样 | [references/cross-domain.md](references/cross-domain.md)「换会话不换工作」 |
| 写一个上限：它约束一件工作的大小还是被持有的东西；占了在哪里还、满了怎样答复；发行缺省里怎样登记 | [references/cross-domain.md](references/cross-domain.md)「上限与占用」 |
| 在工作区这个领域里：登记与实例、关系与授权、管理类型、内容约定、读写里面的文件、隔离副本与合入、一个会话挂几个工作区、知道别人改了什么、附着核验、会话的工作目录、agent 自己更换 | [references/workspace.md](references/workspace.md) |
| 为一件事把几样资源放在一起：DRB 拥有什么、资源种类怎样接上来、会话选 DRB 时得到什么、释放怎样跨通知收场 | [references/drb.md](references/drb.md) |
| 人和 agent 通话：设备怎样接进一通通话、通话怎样和同一个会话里的文字对话接续、麦克风什么时候必须关 | [references/live.md](references/live.md) |
| Model 作为被调用的一方：受理核什么、不判什么；调用的寿命；型号、供应商与引擎 | [references/model.md](references/model.md) |
| 一次模型请求的输入怎样算出来；每一块归谁；采用点上定下的与每次现算的；压缩 | [references/request-context.md](references/request-context.md) |
| 动作在哪里跑：落点、设施、提供者；Tool 向执行环境要什么；本机命令的沙箱与出网；受限执行域 | [references/execution-environment.md](references/execution-environment.md) |
| 在桌面操作这个领域里：读与操作人的应用而不打扰人；人的座位、窗口归谁、助手与持有者各管什么 | `packages/computer/SPEC.md`「心智模型」与「谁做什么」。它自成一块，别的领域不认识它，这里不另写一份 |
| 设置项与权限项由谁声明、值配在哪一层、求值怎样给出胜出的值；它和授权的分别 | [references/settings-and-permissions.md](references/settings-and-permissions.md) |
| 让一种文件能预览或能就地改；一个文件用哪种画法；没存的草稿、撞上与说不准 | [references/file-view.md](references/file-view.md) |
| 在媒体这个领域里：非文字内容的保管与上传、表示与转换件、受理时的处理件、存放与元数据的端口；或别的领域要存、取、引用图片、语音、文件 | [references/media.md](references/media.md) |

还没有写的领域：通知；日历与日程；画布；用量；身份；目标。碰到它们时读根 `AGENTS.md` 的两张图和跨领域那一份，再读那个领域的正文（`docs/domains/` 下它的目录）。

## 这些文字的地位

它们是解释，不是任何事实的唯一源。精确的规则归各自的拥有者正文，每一份的末尾写了出处。出处写的是执行仓库根下的路径。

心智模型和拥有者正文不一致时，以正文为准，并报告这处不一致。不要拿心智模型去改写一条已经接受的规则。

## 维护

- 新增一个领域的心智模型：在 `references/` 加一份，三问都答，末尾写出处；在上表加一行；从「还没有写的领域」里去掉它。
- 一个领域的边界变了：先改拥有者正文，再改它的这一份。
- 根 `AGENTS.md`「心智模型要点」是这里最影响行为的几条的精简版。这里的一条变了，核对那一节要不要跟着改。
- 根 `AGENTS.md` 的两张图是全系统最简的模型。改任何一张架构图时，核对它化简之后仍然是那两张图。化简的意思是：去掉细节、合并同一组责任的框之后，框之间的关系和方向不变。对不上时先定哪一边对：拥有者正文变了，就改那两张图和这里对应的那一份；正文没变，就改这张架构图。
- 每一份保持短。它要回答的是「怎样看这个领域」，不是这个领域的规格。
