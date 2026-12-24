# 技术报告：compaction

这是技术报告这一章的上层，只写系统现在用的版本。整份技术报告是各课题这一章拼起来的视图。

## 现在用的是什么

2026-12-18 起，系统采用本课题 `r03` 的零模型调用确定性分层折叠提供者 `state-folded-wz/1`，并在热区状态饱和到率失真阈值以上时由内核 `Session` 领域业务服务自适应交接（`Session Handoff`），换下锚点版本 `50ba16e359` 上的「保留尾段 16% + 模型写摘要」（归档在 `archive/anchor-50ba16e359.md`）。规则的权威在成员的规格，这里只写要点：

- **什么时候压。** 「要压缩」有三种来源，按下面的次序判，前一种成立就不看后面的。判法归 [Context 的规格「压缩」](../../../../packages/context/SPEC.md#压缩)。
  1. 预算：输入超过触发线，或超过硬限额。发行的触发线缺省是窗口的 95%（`apps/harness-server/src/local/operator-defaults.ts` 的 `compactionTriggerPercent`）。压后上限是窗口的 13.8%，只量历史，不含系统提示词与工具声明：压缩动不了它们。它是「至多」的上界；有内容没写进去而折叠文本没用到自己那份的八成五时，按真实计量再写一次。冻结输入的目标就是触发线：触发线低于这个上限加静态前缀的占比时，历史再缩到装得进触发线，不留到下一次请求才越线。
  2. 人要求：会话里有一条还没消费的压缩要求，来自 `/compact` 或协议的 `compact-session`。
  3. 整段重写之前：这次请求反正要被上游从头写一遍缓存，并且其中的历史占窗口的比例不低于租户设的「重写前比例」，缺省 20%，与压后上限量的是同一样东西。两种情形：开头整段变了；或者距上一次调用满 55 分钟（租户可调），而缓存条目没有确认还活着。
- **保留什么。** 默认提供者不调用模型。它在冻结窗口内跨轮单调保留一份用户原话账本（区分用户确立的事实与助手举例，并同时呈现前后矛盾值），把覆盖区间沿日志原序等分为有界时间分层，在各层内保底保留助手推理脊柱，并在脊柱预算受控份额内为每个动作写一行回执：做的是什么、对哪个对象、结局怎样，都取工具写下来的事实，只读的几次合成一行；对被驱逐区间提取带归档标识与前驱位置坐标的多语种稀有字面锚点地图，供模型经 `Sessions` 只读回读原文。保留集合在硬预算内选取：先包含未结工作的下界并保持调用配对，再按轨迹与对话两类角色预算补足。参数在 `packages/context/context-compaction/src/default-configuration.ts`：轨迹保留 8.5%、对话保留 3.0%、压后上限 13.8%、地图 2.0%、回执份额 0.14、交接失真阈值 0.05。
- **采用与续接。** 结果是一条完整的折叠压缩消息（`[OMNE_WZ_SPINE_V3]` 标记、`[OMNE_FOLD_META epoch=… inv=… mut=… dup=…]` 进度行、账本、脊柱、地图）。Session 在一次提交里原样采用它，再补入完整的 Runtime Context，同一个 Run 接着走。失败、未知与恢复归 [Agent 的规格「上下文压缩服务」](../../../../packages/agent/SPEC.md#上下文压缩服务)与 [Session 的规格「压缩采用与有效历史」](../../../../packages/session/SPEC.md#压缩采用与有效历史)。
- **什么时候交接。** 当本次准备允许接续交接、不存在未结保护项或工作屏障且已有前序压缩记录时，默认提供者按热区不可压核占比、高优状态丢弃率与同名符号多版本碰撞度各算一个再压一轮的失真，取最大的；超过配置阈值（0.05）就交回建议接续交接的结论与同构计量通过的接续交接棒（`[OMNE_CONTINUITY_BATON_V1]`），不再覆写有损压缩记录。Session 原子创建标着「交接而来」的后继会话，未取走的输入转交过去，原会话保留只读跳转；后继会话经 `Sessions` 跨代搜索与回读祖先原文，跨代搜索不命中交接棒本身。实现见 `packages/context/context-compaction/src/{folded-plan,folded-encoder,folded-progress,handoff-sensor,default-executor}.ts` 与 `packages/session/session-contract/src/compaction-request.ts`。

## 读数

2026-12-24，PR #2624 合入后的发行树，真实模型 `moonshotai/kimi-k2.7-code`（窗口 262144，触发线 30%）走一条 80 轮的长会话（`apps/harness-server/tests/live-matrix/compaction-run.ts`）：

| 读数 | 值 |
| --- | --- |
| 压缩次数 / 交接次数 / 摘要模型调用 | 10 / 1 / 0 |
| 压后整份请求占窗口 | 12.0%–15.6%，其中静态前缀约 8.6% |
| 回答带上第一轮指定的那句话 | 80/80 轮；折叠里 10/10 次留着原话 |
| 花费 | 2.33 美元 |

同一天按生产配置（窗口 100 万，涨到 20 万就压，发行的 `Sessions`）答了五套题：真实长会话 95.8%，BEAM 50 万、百万、千万三档 59.9%、55.7%、31.5%，LongBench v2 61.3%，与改之前的差都在误差以内。逐套的表、不压缩的对照、压得越多丢不丢得越多，见[按生产配置的读数](../rounds/readings-20261224-production/README.md)。四个版本在小窗口上的做法对照见[另一页](../rounds/readings-20261224/README.md)。

首次采纳时（2026-12-18，触发线 20%）的同一种旅程是 12 次压缩、1 次交接，逐轮的数在 [production-run.json](../rounds/r03/production-run.json)。

`r03` 研究读数（2026-12-16，Dataset v3 `f2fbdd3899`，13,711 次真实 API 调用实付 `$348.57 / $400.00`）是采纳依据：

- **`r7-budgeted-folded-wz-0llm`**（即 `state-folded-wz/1` 的研究原型）在 1M 窗口 `me10-deep-tuning`（最高 17 轮）达 **87.67%**，同题 10 轮退化斜率 $\beta_{10} = 0.00\text{pp/轮}$，早期红线留存 93.33%，均价 $0.0317；调模型摘要的 `tool-evict-pointer` 从 `Q(k=1) = 80.00%` 跌至 `Q(k=10) = 32.92%`。
- **`r7-adaptive-handoff`**（即内核自适应 `Session Handoff`）在 1M 窗口 `K≥10` 子集达 **91.87%**（续作 100%），500K Grok 4.7 连续 17–38 轮达 **83.61%**（续作 100%，跨代 `Sessions` 证据命中率 32.5%）。
- 五大家族护栏 80 配对单元 5/5 全胜；封存留出集 View `4/5`：多轮留出 45 配对单元 89.14%（5/5 家族全升），12 场景留出 48 配对单元 98.03%（零回归）。累计留出查看预算记 `4/5`。

2026-12-11 锚点版本的旧读数（调优卷 157 题、六个型号，压后探针答对率 0.77、压后历史平均占窗口 17%、仅 21% 低于 15%）见 [r01 台账](../rounds/r01/README.md#锚点基线)。

### 新型号补充读数：Gemini Helium（2026-12-19，零留出消耗）

`google/gemini-helium` 进发行并缺省开启后，在 r03 的两套跨家族护栏卷（[model-gemini-helium](../rounds/model-gemini-helium/README.md)）上补测了它的跨家族水位（Google 一家从此停用 Gemini 3.1 Pro）：

- **多轮长链护栏（`me4-ge10-guardrail`，4 题 × 10–17 轮，能查回臂）**：`r7-adaptive-handoff` **93.75%**、`r7-budgeted-folded-wz-0llm` **92.71%**、`r5a` 64.58%、`obs-mask` 60.42%（大幅高于 r03 旧 Gemini 3.1 Pro 的 67.71% / 66.67% / 22.71% / 11.25%）。
- **全 12 场景护栏（`guardrail12-universal`，12 题，能查回臂）**：`r7` **86.71%**（12/12 守线，与 GPT-6.2 Sol 86.71% 并列第一，高于 DeepSeek V4.1 83.13%、旧 Gemini 3.1 Pro 83.09%、MiniMax M4 79.32%、Grok 4.7 75.69%）、`r5a` 86.71%、`obs-mask` 84.13%。

![Gemini Helium 在 compaction 双护栏卷上的跨家族对比](../figures/gemini-helium-comparison.svg)

## 吸收表

锚点版本是三张卡按设计做出来的，不是这个课题调出来的：[#1310](https://github.com/nemori-ai/omne-harness-lite/issues/1310) 立了可替换的压缩服务与自动压缩，[#2094](https://github.com/nemori-ai/omne-harness-lite/issues/2094) 定了压缩的三种来源与两层不动，[#2096](https://github.com/nemori-ai/omne-harness-lite/issues/2096) 让摘要请求沿用主回路的前缀。下面是 2026-12-18 首次采纳换上的做法吸收了哪些外部思想。

| 来源 | 类别（思想、思路或方法论） | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| C07 Aider 聊天历史、C08 DeepSeek Harness 基础压缩 | 思想 | 只总结已完成段、留近期尾段，切点不切开调用与结果 | 换成零模型分层折叠，切点仍按调用配对与工作屏障收拢；保留集合先含未结工作下界再按角色预算补足 | `folded-plan.ts`、`default-executor.ts` |
| C03 Cursor 动态上下文发现、C50 Claude Code 压缩后留下什么、C56 CliffCompaction | 思路 | 旧原文留在可查日志、压后放指针与路标，需要时回读 | 多语种稀有字面锚点地图带归档标识与前驱坐标，经只读 `Sessions` 搜索/分页回读；原始日志不改 | `folded-encoder.ts` `syntaxCard`、`folded-map.ts` |
| Wyner 与 Ziv 1976 带解码端旁路信息的率失真 | 理论 | 把只读日志检索视为解码端按需旁路信息，解释清旧原文加路标为何能超过纯摘要上限 | 落成锚点地图与回读协议，作为 `state-folded-wz/1` 的率失真对照 | `folded-map.ts`、`syntaxCard` |
| Cover 与 Thomas 数据处理不等式与率失真、三墙 $K_{\max} = \min(K_{\text{DPI}}, K_{\text{cap}}, K_{\text{retr}})$ | 方法论 | 有界容量信道下截断失真的下界，推出单窗口无损轮数有上限 | 落成在线退化传感器 `evaluateOnlineHandoffSensor`：热区不可压核占比、状态丢弃率、同名符号碰撞与查回翻车率合成失真估计，超过阈值 0.05 交回 `handoff-advised` | `handoff-sensor.ts`、`folded-progress.ts` |
| Cochran 分层抽样、Vitter 蓄水池抽样 | 方法论 | 流式固定比例重采样会造成指数级近因偏置，须等距分层加保底预算 | 全时间轴十分位分层，各层保底保留助手推理脊柱，移除跨轮比例抽稀 | `folded-spine.ts`、`folded-progress.ts` |
| O'Neil 等 LSM-Tree | 方法论 | 追加日志经多轮合并折叠被覆盖的中间态，块索引与未删改键跨层保留 | 用户原话账本跨轮单调保留、同时呈现前后矛盾值；动作微回执与地图坐标跨纪元保留，长过程叙述折叠 | `folded-ledger.ts`、`folded-receipts.ts`、`folded-spine.ts` |
| C55 Cline Auto Compact / Amp 交接 | 旁证（弱） | 「按下一个目标交接到新线程」的产品先例 | 不做人工目标交接，改由内核传感器自动判定并原子创建后继主会话，未取走输入一并转交 | `session-contract/src/compaction-request.ts`、`default-executor.ts` |

## 已知的局限

- 保留算法是确定性的固定参数，按窗口比例分配，不随场景内容自适应调参；参数改动属于课题下一轮研究。
- 交接判定只由在线传感器估计的失真上界触发，没有用上查回失败率：查回的观测还没有接进来。
- 压缩后的可见历史在所有模型家族上不超过窗口的 15% 是本课题自己守的线，不写进产品规格；发行缺省触发线 95% 下，压前输入可到 95%，压后历史才落到 13.8% 以内，整份请求另加静态前缀（约 2.3 万 token，在 262144 窗口上约占 9%）。
- 早先提过的偏好，压过很多次之后模型不知道有东西可查，就不会去查：BEAM 千万档的这类题只有 5% 查过原文，也只答对 5%。
- 同一件事前后说过几个相近的数时，查到原文也可能取错那一个。
- 压后空间只按窗口比例算，没有保底。窗口小到 3.2 万时，压后的全部历史只有约 4400 token；发行的型号窗口最小 12.8 万，现在用不到，接更小的型号之前要补。
- 锚点地图换过一种选词办法（不重复写、按「多半还会用到」排序），在公开评测集上没有收益，没有换上，见[读数](../rounds/readings-20261224/README.md)。
- 如果装配替换为调用模型的自定义提供者，内部次数、费用与恢复仍由该提供者负责。

---

归档：`archive/` 存换下的方法说明（`archive/anchor-50ba16e359.md`）。
