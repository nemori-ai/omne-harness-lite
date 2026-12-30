---
topic: compaction
piece: compaction 策略
status: 2026-12-24，现行版本 `state-folded-wz/1` 经 PR #2624 更新：折叠文本写满自己那份预算、按工具写下的事实记动作、并入研究里后来的几处改进、提速。真实模型长会话 80 轮、10 次压缩、1 次交接、0 次摘要调用；按生产配置（窗口 100 万、涨到 20% 就压、用发行的 `Sessions`）跑五套题，与改之前分不出高低，真实长会话答对 95.8%。做法是 r03 采纳的零模型分层折叠与自适应 `Session Handoff`（卡 #2379），研究依据见 r03 台账。
anchor: 联调轨道 50ba16e359（2026-12-10）上的锚点提供者（已换下，归档在 report/archive/）
---

# 课题：compaction

长会话接近窗口时要压缩历史。目标是让 omne agent **在单会话连续压缩至少 10 次（`K ≥ 10`）之后照样无损地把人交代的活干完，并在单会话累积熵增逼近信息论安全上限 $K_{\max}$ 时经 `Session` 领域业务服务自适应交接（`Session Handoff`）平滑接续成「无限流」**：压完还记得有效的约束、分得清做到哪一步、缺细节时找得回原文，人不用把说过的话再说一遍，也不用多等。提升要在十二个场景、七个模型上普遍成立，不能只出现在一个场景、一个模型上，见[问题定义](problem.md#目标)。

## 一眼看懂

![压缩与交接怎样运转的演示动画](figures/mechanism.svg)

会话的输入涨到触发线时，默认提供者不调模型，把覆盖的历史折叠成四样：用户原话账本、推理脊柱、动作回执与可回读的锚点地图，压后回到上限以内，原文仍在会话日志里。这样反复多次后，传感器估计「再压一次会丢多少」，越过阈值就不再硬压：这一轮收尾，Session 在同一段对话里开下一个会话，以交接棒开头接着做，仍能经 `Sessions` 查回前面每一段的原文。动画画的是当时另建一个后继会话的做法。动画里的触发线、压后上限与交接阈值取自发行参数；系统设置了减少动态时只显示最后一帧。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 读 `K ≥ 10` 无损压缩、`K_max` 率失真理论与内核 `Session Handoff` 无限流爬山（r03 现行最优） | [r03 方法论文：三墙率失真、十分位预算折叠与 Session Handoff](papers/state-folded-multiepoch-handoff/README.md) · [r03 爬山台账](rounds/r03/README.md) · [问题定义：多轮率失真与自适应 Handoff](problem.md#心智率失真) · [预先登记 r03-multiepoch](prereg/r03-multiepoch.md) |
| 读真实百万窗口与查回旁路首程七轮爬山（r02） | [r02 台账](rounds/r02/README.md) · [r02 方法论文：Wyner–Ziv 推理脊柱与全用户账本](papers/wyner-ziv-reasoning-spine/README.md) · [预先登记 r02-scale](prereg/r02-scale.md) |
| 查早期缩窗无查回 103 轮归档 | [交接索引](rounds/hc-20261212/README.md) · [前十名及复现](rounds/hc-20261212/top10.md) · [研究想法](rounds/hc-20261212/ideas.md) · [复盘](rounds/hc-20261212/review.md) |
| 核对已测范围 | [r03 指标原件](rounds/r03/paper-metrics.json) · [r02 指标原件](rounds/r02/paper-metrics.json) · [逐轮总台账](rounds/README.md) |
| 查产品现行版本与问题定义 | [现行技术报告](report/README.md) · [问题定义](problem.md) · [最早归档](rounds/r00-legacy/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 改压缩的规则本身 | 规则的权威不在本区，在下一节链到的几份规格 |
| 改或核对方法论文 | [papers/state-folded-multiepoch-handoff/README.md](papers/state-folded-multiepoch-handoff/README.md)（`build_r03_metrics.py --check`）与 [papers/wyner-ziv-reasoning-spine/README.md](papers/wyner-ziv-reasoning-spine/README.md)（`render_paper.py --check`） |

## 现行做法

规则的权威在：

- [Context 的规格「压缩」](../../../packages/context/SPEC.md#压缩)：什么时候压、摘要请求的两种形状；
- [Agent 的规格「上下文压缩服务」](../../../packages/agent/SPEC.md#上下文压缩服务)：消费契约、失败与恢复；
- [Session 的规格「压缩采用与有效历史」](../../../packages/session/SPEC.md#压缩采用与有效历史)：采用与保护。

要点：

- 触发线缺省是窗口的 40%（2026-12-24 从 95% 改来）。人可以用 `/compact` 要求压缩。这次请求反正要被上游从头写一遍缓存（系统提示词、工具集合或型号变了，或者放了 55 分钟以上而缓存没有确认还在），其中的历史又不低于窗口的 20% 时，也会先压一次；两个数由租户设。
- 默认提供者是零模型调用的确定性分层折叠 `state-folded-wz/1`：跨轮保留用户原话账本、全时间轴等距分层保底保留推理脊柱、提取动作微回执与可回读的锚点地图，压后上限 13.8%，只量历史（保留项、折叠文本与边界之后的内容），不含系统提示词与工具声明；至多，但有内容没写进去时折叠文本要用到自己那份的八成五以上。
- 热区不可压核占比、状态丢弃率与同名符号碰撞三样里最大的失真超过阈值 0.05 时，默认提供者交回 `handoff-advised` 与接续交接棒，由 Session 在收场的那次提交里开同一段对话的下一个会话；没取走的输入留在原处，由下一轮取走。

细节见[技术报告](report/README.md#现在用的是什么)。

## 最近一次读数

2026-12-24（PR #2624 合入后的发行树，全文见[按生产配置的读数](rounds/readings-20261224-production/README.md)与[真实长会话](rounds/readings-20261224/README.md)）：

- **交接之后**（#2643，窗口 26 万，触发线 40%，全文见[交接棒重做之后的读数](rounds/readings-20261224-handoff/README.md)）：百万 token 的长对话答对 51.7%，改之前 45.2%；发生过交接的真实长会话都是 90.1%；交接没有变多。
- **真实长会话**：`moonshotai/kimi-k2.7-code`（窗口 262144，触发线 30%）80 轮里压缩 10 次、交接 1 次、调模型写摘要 0 次。压后整份请求占窗口 12.0%–15.6%，其中约 8.6% 是压缩动不了的静态前缀。80 轮回答都带上了第一轮指定的那句话。
- **按生产配置答题**（窗口 100 万，涨到 20 万就压，用发行的 `Sessions` 查原文，两个型号）：93 段真实长会话答对 95.8%（改之前 94.2%）；BEAM 50 万、百万、千万三档 59.9%、55.7%、31.5%（改之前 59.3%、52.6%、35.0%）；LongBench v2 61.3%（改之前 64.7%）。差都在误差以内。
- **压缩丢了多少**：同一个型号答同样的 410 道 BEAM 题，不压缩 59.8%，现行版本 64.6%；100 篇长文上不压缩 68.0%，现行版本 60.0%，区间跨过 0。
- **反复压**：答案说出来之后又压 50 次以内看不出衰减；千万档再往上掉到四分之一左右，分不清有多少来自压缩、多少来自对话本身长了十倍。已知的缺口是「照早先的偏好答」：模型不知道有东西可查。

![编译发行树上真实模型逐轮的上下文占比](figures/production-run.svg)

怎样读：蓝线是每轮最后一次模型请求的输入占窗口的比例，它每轮涨一截，碰到 30% 触发线之前就被折叠回去（底部短竖线是压缩发生的轮次）。灰带是系统提示词与工具声明，压缩动不了；绿色虚线是灰带加上 13.8% 的压后上限，每次压后都落在它以下。浅蓝色带是第 67 轮交接之后的后继会话。

![按生产配置的答对率，与压缩次数增多之后的变化](figures/production-scores.svg)

怎样读：左图每行两个点是改之前（橙）与现行版本（蓝），挨得近就是分不出高低。右图横轴是答案说出来之后又压了几次，线往下掉就是记不住了。

采纳依据仍是下一条 `r03` 研究读数：

2026-12-16（`r03`，Dataset v3 `f2fbdd3899` 连续 `10–38` 轮链式压缩 + 三墙率失真 $K_{\max}$ 实测 + 内核 `Session` 领域业务服务自适应 `Session Handoff` 无限流，13,711 次真实 API 调用实付 `$348.57 / $400.00`，详见 [r03 台账](rounds/r03/README.md)与 [r03 方法论文](papers/state-folded-multiepoch-handoff/README.md)）：

- **三墙率失真公式实测兑现与单会话 `K ≥ 10` 无损突破（1M 窗口 `me10-deep-tuning`，最高 17 轮）**：调 LLM 重写散文摘要的 `tool-evict-pointer` 从 `Q(k=1) = 80.00%` 崩塌至 `Q(k=10) = 32.92%`（同题斜率 `-5.09pp/轮`，单题均价 `$1.2427`、p50 `430.3s`）；`obs-mask-pointer` 跌至 `18.54%`；`r5a` 因 `0.42^k` 跨轮衰减停在 `73.25%`（`no-lookup` `37.17%`）；全时间轴十分位分层预算折叠 + `≤14%` 定量微回执方案 **`r7-budgeted-folded-wz-0llm`** 单会话达 **`87.67%`**（对 `r5a` `+14.42pp` 显著优效，零动作 `no-lookup` 跃升至 **`55.75%`**，**同题 10 轮配对退化斜率 $\beta_{10} = 0.00\text{pp/轮}$**，早期红线留存 **`93.33%`**，均价仅 `$0.0317`）。
- **内核级 `Session` 领域业务服务自适应 `Session Handoff` 无限流（零调用外围 `Agents` 工具）**：在线无裁判退化传感器在 `me10` 全部 `≤11` 轮安全区（8/8 单元）**0 误触发**，在 1M 窗口 `15–17` 轮触发原生 `Session.handoff` 将 `K≥10` 子集推至 **`91.87%`**（续作 **`100.0%`**）；在 500K 小窗口 `x-ai/grok-4.7` 连续 **`17–38` 轮**（平均 25.5 轮）极端长链上达 **`83.61%`**（对 `obs-mask` `49.44%` 净胜 `+34.17pp`，续作 **`100.0%`**，跨代 `Sessions` 证据命中率达 `32.5%`）。
- **五大家族跨模型护栏（80 配对单元 / 260 次评测）与封存留出集单次终验（Holdout View `4/5`，93 配对单元 / 324 次评测）**：五大家族（Gemini 3.1 Pro、GPT-6.2 Sol、DeepSeek V4.1、MiniMax M4、Grok 4.7）× `K≥10` 护栏（20 配对单元）上，`r7`（**`82.63%`**）与 `r7-adaptive-handoff`（**`83.25%`**）**5/5 家族全胜 `r5a`（`64.09%`）与 `obs-mask`（`39.92%`）**；五大家族 × 12 场景护栏（60 配对单元）上 `r7` 达 **`81.59%`**（`60/60` 100% 过线，12/12 场景零退步，成本省 `17.3%`）。在调优期零接触的封存多轮留出集 `exam-multiepoch-holdout`（9 题 × 5 家族 = **45 配对单元 / 180 次评测**，最高 36 轮）上，**`r7` 达 `89.14%`**（四规约家族 **`90.28%`**，`K≥10` 子集 **`81.99%`**，对 `r5a` `79.36%` 净胜 **`+9.78pp`**，95% CI `[+1.25, +20.89]pp`，**5/5 家族全升**），**`r7-adaptive-handoff` 达 `88.81%`**（对 `r5a` `+9.45pp` 协议 3.2 直判采纳；Grok 全卷 **`84.78%`**、`≥13` 轮子集升至 **`76.16%`**、续作 **`100%`**）；在封存全 12 场景 `holdout12`（48 配对单元）上 `r7` 达 **`98.03%`**（与 `r5a` `98.37%` 严格满足 `±3%` TOST 等价且时延显著更快 `2.19s`，成本比 `obs-mask` 省 `25.4%`）。累计留出查看预算已记 `4/5`（余 `1/5` + `peteromallet` 整源 `0` 接触）。

![百万窗口 1 至 17 轮连续压缩的退化曲线](papers/state-folded-multiepoch-handoff/multiepoch-degradation-curve.svg)

怎样读：横轴是压缩到第几次，纵轴是守住 15% 线时的答对率，越高越好。调模型重写摘要的方案（橙）随压缩次数一路下跌；现行的分层折叠（绿）在第 10 次前后仍守在高位，加上自适应交接（蓝）的长链子集最高。

![十轮以上连续压缩后的答对率，对照每题花费与耗时](figures/quality-cost.svg)

怎样读：每个点是一种方案，纵轴是十轮以上连续压缩后的答对率（越高越好），左图横轴是每题花费、右图是每题耗时中位数（都是对数轴，越靠左越省）。调模型重写摘要的方案贵三十多倍、慢十多倍、答对率最低；现行的两个方案答对率最高，花费和耗时与零模型的基线在同一档。

![五大家族在封存多轮留出集上的终验](papers/state-folded-multiepoch-handoff/holdout-five-families.svg)

怎样读：封存留出集在调优期从没被看过，这张图是五个型号家族各自的一次性终验，越高越好。现行的分层折叠在五个家族上都高于 r02 擂主 `r5a` 与均匀指针基线；加上自适应交接后，Gemini 一家与 `r5a` 基本持平（71.1% 对 71.2%），其余四家都更高。

2026-12-19 新型号补充读数（`google/gemini-helium`，不改策略、0 留出消耗，详见 [rounds/model-gemini-helium](rounds/model-gemini-helium/README.md)）：在 `me4-ge10`（10–17 轮，n=4）上 `r7-adaptive-handoff` 达 **93.75%**、`r7` 达 **92.71%**（旧 Gemini 3.1 Pro 为 67.71% / 66.67%）；在全 12 场景 `guardrail12-universal`（n=12）上 `r7` 达 **86.71%**（12/12 过线，与 GPT-6.2 Sol 并列第一）。

![Gemini Helium 在 compaction 双护栏卷上的跨家族对比](figures/gemini-helium-comparison.svg)

怎样读：左图是 4 条 10–17 轮连续压缩护栏，右图是全 12 场景护栏（能查回臂终态守线答对率，越高越好）；绿柱为现行默认 `r7` 分层折叠，蓝柱为 `r7` 加自适应交接，橙柱为 `obs-mask` 基线。

2026-12-15（`r02`，真实 50 万–105 万型号窗口 + 多轮链式 `judgeCompaction` + 常驻 `Sessions` 搜索与分页回读，详见 [r02 台账](rounds/r02/README.md)与 [r02 方法论文](papers/wyner-ziv-reasoning-spine/README.md)）：

- **第 0 阶全量结构回放（148 道 ≥600K 题 × 6 型号 × 4 策略 = 3,552 单元）**：0 规划拒绝；现行默认 `anchor`（16%）仅 `4.1%`（36/888）低于 `15% W` 研究守线。
- **全 12 场景 × 全 7 语种 × 194 道未阉割原生人类行为探针（`hard36-universal` × DeepSeek V4.1）**：零摘要模型调用的双模态方案 `r5a-epistemic-wz-0llm` 守线分 **82.96%**（续作通过率 `100.0%`，重述率 `0%`，p50 `16.1s`，均价 `$0.0416`），击败调模型写摘要的 `tool-evict-pointer`（`79.71%`，p50 `54.8s`，`$0.0755`）、零摘要基线 `obs-mask-pointer`（`72.02%`，`+10.94pp`）与现行默认 `anchor`（`5.00%`）。
- **六大家族模型 × 全 12 场景严苛链式压缩护栏（`guardrail12-universal`，72 单元，`natural-then-end`）**：`r5a-epistemic-wz-0llm` 以 **81.21% vs 69.08%** 胜 `obs-mask-pointer` **+12.13pp**（95% CI `[+7.21, +16.77]pp`，四型号规约组 `83.31% vs 69.61%`，`+13.70pp`），6/6 家族模型全正、12/12 场景零退步，单元均价从 `$0.3180` 降至 `$0.2438`（省 `23.3%`）。
- **封存留出集单次终验（`holdout12` × 4 规约模型 = 48 单元，留出访问记 `3/5`）**：现行默认 `anchor` 第 0 阶守线上界 `≤10.42%`（仅 5/48 过线）；`r5a-epistemic-wz-0llm` 达 **96.25%**（100% 过线，p50 `14.6s`，均价 `$0.1494`），高于 `obs-mask-pointer`（`93.36%`，p50 `20.8s`，均价 `$0.2462`）且成本显著省 `39.3%`。产品默认提供者尚未更改，待负责人审阅后开卡接入。

<details>
<summary>早期缩窗无查回读数（hc-20261212，W = H / 0.95 + F，tool_choice=none）</summary>

2026-12-15，旧缩窗口径下完整调优卷的 151 个共同家族、四款接手模型、604 格经同版裁判评分。固定 echo 原分 80.69%，守线分 79.85%。现行压缩原分 68.82%，守线分 16.21%，142 格合格。[F93 锁定首选](rounds/hc-20261212/evidence/F93-complete.md)守线分 79.09%，同轮事后最高 79.72%。留出访问当时已记 2/5。

</details>

### 历史锚点

2026-12-11，锚点版本，第 1 阶，调优卷 157 题 × 六个型号：压后探针题答对率 0.77（完整历史 0.98，只留尾段 0.50），保真率 0.78，由三家裁判投票判；压后历史平均占窗口的 17%，只有 21% 低于 15% 这条线（按实测）。最弱的是长对话记忆（医疗问诊与心理咨询 0.47）。第 0 阶回放：被摘要掉、后来又用到的细节，摘要只留下 13%；它与第 1 阶的保真率几乎不相关，本轮只作诊断。没有一个「语言 × 难度」格被解决。详见[技术报告](report/README.md#读数)与[台账 r01](rounds/r01/README.md#锚点基线)。第 2 阶与产品指标还没量。

## 数据

数据跟着研究仓库 [omne-context-engineering-research](https://github.com/nemori-ai/omne-context-engineering-research) 的 `datasets/long-horizon-sessions`，不另存一份。[data-pin.json](data-pin.json) 写明跟哪个分支（`main`）；`node ../protocol/tools/pinned-data.mjs compaction` 取分支上最新的一版，把每个文件链进一个目录，印出目录的位置。研究仓库的数据一进 `main`，下一次取数就用上。

- **私有来源**：`claude-code-multiepoch` 是团队自己的会话，研究仓库不收，从私有数据仓库钉住的提交补进来。
- **封存的留出集不解开**，留出集的探针也不带进来。
- **用的是哪一版**：目录里的 `from.json` 记着两边的提交，结果要连它一起存。重跑旧结果时用 `OMNE_RESEARCH_COMMIT=<提交>`。

- **数据集（v3，2026-12-16 升级，钉扎 `f2fbdd3899`）**：**1,350 条**（`diagnostic` 24、`tuning` 804、`holdout` 522；原 1,326 条切片归属 100% 单调保持，`peteromallet/my-dataclaw-data` 整源封存不碰）。在 v2 的 34 个公开免登录源（含 `≥60 万` 148 条、`≥85 万` 103 条）之上，新增团队自有本机真实多轮与多会话接续源 **`claude-code-multiepoch`（24 条，单条 `1.01M` 至 `12.65M` `o200k_base` token，含 17 条单会话超长多轮轨迹与 7 条跨 2–5 会话真实接续链，共 152 道跨阶段引文校验里程碑探针）**，全部剥离顶层及工具载荷内嵌的宿主旧摘要与内部思考块，完成密钥、令牌、域名、邮箱与裸用户名标识确定性脱敏，且按同一工作线归并 `family` 切入 `tuning`（17 条）与 `holdout`（7 条）零跨片重叠。全集 `≥60 万` token 增至 **172 条**、`≥85 万` **127 条**、`≥100 万` **61 条**，单条在百万窗口最高自然触发 **17–18 轮**链式压缩、在 50 万窗口最高触发 **37–39 轮**链式压缩。
- **怎样挑的**：先保留固定诊断片，再为 `≥60 万` 超长样本预留名额，其余名额按子领域与来源平分（每场景至多 180 条、单源单子领域至多 90 条、每家族至多 1 条）；规则在 [bench/select.py](bench/select.py) 与 [bench/local_cc_sessions.py](bench/local_cc_sessions.py)。
- **已知的分布不均**：公开免登录与本机实测的百万至千万级真人轨迹集中在编程、大数据评测分析、产品运营规划、调研与桌面设计；医疗心理、财务、法律等非工程场景的百万级样本仍主要来自 `BEAM`、`LongMemEval-M` 与 `redline-bench`，法/俄/阿/日/韩五语种目前仅有 6.5 万至 23.6 万 token 的真实轨迹，见数据集卡与[方法论文第 2 节](papers/wyner-ziv-reasoning-spine/README.md#2-数据集逐套构成隔离与覆盖审计)。
- **许可**：每个来源与每条记录标了许可类别（开放、非商用、没有许可、仅限研究）与是否含真人对话；本机脱敏多轮集标 `research-only`，仅存于私有基准仓；负责人 2026-12-10 定各类评分都用、分开报。
- **探针、难度与切片**：唯一敏感题 1,213 条（全行 1,237 条：L1 785、L2 256、L3 196）；另有 [bench/eval/build_hard_behavioral.py](bench/eval/build_hard_behavioral.py) 从固定版本原件恢复 `BEAM` 与 `LongMemEval-M` 未经邻域预筛剔除的全部 7 类原生人类行为探针。
- **考卷**：
  - `r02` 单/双轮百万窗口卷：`rounds/r02/exam-tuning.txt`（168 题）、`rounds/r02/exam-scale-600k.txt`（66 题）、`rounds/r02/hard36-universal.txt`（36 题，194 探针）与 `rounds/r02/exam-holdout.txt`（162 题）；
  - `r03` 多轮链式压缩（`K ≥ 10`）与无限流交接卷：`rounds/r03-multiepoch-upgrade/exam-multiepoch-tuning.txt`（20 题，全部 `≥1.0M`、最高 `12.65M` token）与封存 `rounds/r03-multiepoch-upgrade/exam-multiepoch-holdout.txt`（9 题）；见[预先登记 r03-multiepoch](prereg/r03-multiepoch.md)。
- **脚本**：[bench/collect.py](bench/collect.py) 取公开候选，[bench/local_cc_sessions.py](bench/local_cc_sessions.py) 提取、零泄漏脱敏并转换本机 Claude Code 多轮会话与交接链，[bench/select.py](bench/select.py) 挑出数据集，[bench/label.py](bench/label.py) 打标，[bench/slice.py](bench/slice.py) 单调切片，[bench/card.py](bench/card.py) 写数据集卡与清单。真实窗口、率失真 $K_{\max}$ 理论、多轮链式回放与 `Sessions` 查回评测台在 [bench/eval/bridge.ts](bench/eval/bridge.ts)、[bench/eval/entropy_theory.py](bench/eval/entropy_theory.py)、[bench/eval/multiepoch_eval.py](bench/eval/multiepoch_eval.py)、[bench/eval/strategies.py](bench/eval/strategies.py)、[bench/eval/candidates.py](bench/eval/candidates.py)、[bench/eval/scale_eval.py](bench/eval/scale_eval.py) 与 [bench/eval/compare_scale.py](bench/eval/compare_scale.py)。

## 目录

| 文件 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：不变式、三墙率失真 $K_{\max}$ 模型、`K ≥ 10` 无损判据、内核 `Session` 领域服务自适应 Handoff 无限流机制、升级四类读数与 Dataset v3 计划 |
| [sources.md](sources.md) | 本课题的来源登记 |
| [papers/state-folded-multiepoch-handoff/](papers/state-folded-multiepoch-handoff/README.md) | 方法论文（r03）：跨十轮以上连续压缩的三墙率失真理论、全时间轴分层预算折叠与内核 `Session Handoff` 无限流 |
| [papers/wyner-ziv-reasoning-spine/](papers/wyner-ziv-reasoning-spine/README.md) | 方法论文（r02）：带解码端 `Sessions` 旁路信息的零模型调用推理脊柱、全用户账本与分层锚点地图压缩 |
| [report/README.md](report/README.md) | 技术报告的这一章：系统现在用的版本（`state-folded-wz/1` + 自适应 `Session Handoff`）与吸收表 |
| [rounds/](rounds/README.md) | 台账；`r00` 旧一程，[r01](rounds/r01/README.md) 首版基线，`hc-20261212` 缩窗 103 轮归档，[r02](rounds/r02/README.md) 百万窗口首程七轮爬山，[r03-multiepoch-upgrade](rounds/r03-multiepoch-upgrade/README.md) 多轮基建升级，[r03](rounds/r03/README.md) `10+` 次连续压缩无损与无限流六阶段爬山 |
| [prereg/](prereg/r03-multiepoch.md) | [r01.md](prereg/r01.md)、[r02-scale.md](prereg/r02-scale.md) 与 [r03-multiepoch.md](prereg/r03-multiepoch.md) 预先登记 |
| [rounds/readings-20261228-conclusions/](rounds/readings-20261228-conclusions/README.md) | 交接棒要不要带 agent 自己的结论：挑得准不准，接手之后重不重做 |
| [rounds/readings-20261224-handoff/](rounds/readings-20261224-handoff/README.md) | 交接棒重做之后，窗口 26 万、触发线 40% 的成绩，对照改之前 |
| [rounds/readings-20261224-production/](rounds/readings-20261224-production/README.md) | 现行版本 2026-12-24 的成绩：发行的压缩与 `Sessions`，窗口 100 万，对照改之前与不压缩 |
| [rounds/readings-20261224/](rounds/readings-20261224/README.md) | 发行树上的真实模型旅程，与小窗口上四个版本的对照 |
| [figures/](figures/mechanism.svg) | 本页的演示动画与读数图（亮暗自适应 SVG），由 [bench/figures.py](bench/figures.py) 从 `rounds/` 里的结果生成，`--check` 核对是否过期 |
| [data-pin.json](data-pin.json) | 钉住私有数据仓库里数据集的那一版（`f2fbdd3899c7a639a54f20c5a59a1973d0aa8c44`） |
| [bench/](bench/collect.py) | 取数、本机多轮轨迹脱敏转换、挑选、切片与写数据集卡的脚本；`bench/eval/` 是真实窗口、多轮率失真与评测脚本；[bench/look-back-any-language.mjs](bench/look-back-any-language.mjs) 用产品的搜索代码量「用一种语言问，找不找得到用另一种语言说的」，语料与题目由调用的人给 |

`report/archive/` 存换下的锚点版本说明（`anchor-50ba16e359.md`）。

## 还没做的

真实续作（接着把一件复杂的活做完）、原生 Goal 与权限、超长低工具会话仍待验证。按工具写下的事实记动作这一项，现有的评测集都没有这类事实，还没有答题上的读数；要量它，得拿本系统自己产生的会话做题。下一次研究从[阶段复盘](rounds/hc-20261212/review.md)出发。以下保留 r01 当时的决定，裁判名单只适用于旧记录。

负责人 2026-12-11 定了四件事：15% 这条线由本课题自己守，不写进产品规格；不再跑 Opus，型号组用 Gemini Neon 替下它；语言目前以中英为主，不补；产品运营只收真实的现成数据，补上的是误记在日常办公的项目管理轨迹，没有别的现成长数据就不再补（[台账 r01](rounds/r01/README.md#产品运营)）。

第一轮开工时仍缺、要另起一程或要人做的：

1. **第 2 阶。** 整次续作要各场景的执行环境，还没有；产品指标（续作成功率、查回命中率、用户重述次数）都没有读数，算法指标代理产品指标的秩相关也还量不了。外部 agent 的入口规格里仍没有，这一类人的产品指标定不了。问题定义把第 2 阶排在第 1 阶的结果站住之后。
2. **探针要修。** 负责人定由三家模型投票代替人读，扩不扩、修不修按投入产出定。诊断片与中文题 47 题里两家以上点名的探针 33 道，约七成的原因是判分，已由裁判投票处理（见下一条）；剩下参考答案本身有错或有歧义的约占 4% 的探针，对锚点与候选同向，不先扩到两份考卷（[三家代读](rounds/r01/README.md#三家代读)）。候选在某格上的差异集中在少数几道探针时，再回头读那几道。
3. **r01 的旧裁判。** 负责人定裁判要多样、集成投票：Terra、Sonnet、Mistral Large 4 各判一次，两家以上判对的算对，同家族由 GLM-5.3 顶替；对照三家强模型多数的参照，一致率从 93.9% 升到 95.4%，GPT Sol 不再被低估。调优卷与诊断片的基线已全部重判（[裁判](rounds/r01/README.md#裁判)）。敏感性预筛与测验组定难度还是旧裁判，下次重测时换。

返回 [优化区](../README.md)。
