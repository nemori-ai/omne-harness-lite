# 技术报告：live 委托与挂断双课题联合策略（现行定稿 `jr05-per-turn-independence-and-reversal-routing`）

**三句话结论。**
1. 现行主干采用经 **10 轮累计爬山（单课题五轮 `r01..r05` + 双课题联合五轮 `jr01..jr05`）** 与三套未拆封集一次性终验采纳的四部件协同架构：**话轮临界区写门 `createTurnWriteGate`**、**开场后台教案通用去噪 `openingDefinitionSections`（`-66.9%`）+ 动态工具与子命令投影 `describeBoundTools`（零硬编码）**、**逐轮独立 Responder–Thinker 与半途反悔续话/单句收尾契约 `FRONT_INSTRUCTIONS`**、以及 **按标点分档静默钟配并发 `judge_exchange`（首轮小节否决门 `VETO_OPENING_TASK_PROB_FROM = 0.70`）**。
2. 在 `live-delegation` 调优集（3,237 轮）上，委托准确率升至 **`93.95%`**（较初始锚点 `+17.76 pp`，较上一版 `r03` `+2.38 pp`，`d' = 3.00`，27 格 Holm 切片护栏全过，中位委托时延 `1375 → 1219 ms`）；在 `live-hangup` 120 通完整开场配对集（`m10tune + j10tune`）上，总代价由 `115` 降至 **`100`**（50 通正例 **0 漏挂**、外部语音 **0% 错误**、欲挂又止委托召回 **`100.0%`**）。
3. 在预先登记后一次性拆封的三套独立集上：`live-delegation` `holdout`（2/5，1,176 轮）准确率 `88.18% → 93.79%`（中位委托时延 `1920 → 1132 ms`，`adopt-better`），`live-hangup` `j10hold`（1/5）代价 `92 → 90`（`adopt-better`），未拆封 120 通合计原始错数 `27 → 21`、尾音截断 `22.6% → 5.3%`、反悔委托召回 **`100.0%`**，因 `j10fresh` 1 通静默窗 ASR 延迟抽样使 10:1 加权代价 `189 → 192` 落在等价带外（`keep-current-inconclusive`），按协议交负责人拍板采纳。

![双课题五轮联合爬山与未拆封终验趋势图](../rounds/joint-trend.svg)

## 现在用的是什么

权威规则写在 Model 的 [live 调用](../../../../packages/model/docs/specs/live-call.md)、[Context 的规格「通话的开场视图」](../../../../packages/context/SPEC.md#通话的开场视图)与 [Agent 的规格「官方的 live 环」](../../../../packages/agent/SPEC.md#可替换的环)：

1. **传输层话轮转换临界区写门（`packages/model/pi-ai-transport/src/live/turn-gate.ts`）**：来电转写增量到达至模型表态（发出 `delegation` 或首段模型转写）前暂存并合并 `context` 命令（5 秒安全上限），`speak` 与 `directive` 直通，消除临界区旁路写入对原生委托的抢断。
2. **开场系统提示词角色去噪与动态常驻工具投影（`packages/context/agent-context/src/opening.ts`）**：`prepareOpening` 经 `openingDefinitionSections` 保留会话定义的角色、信任、安全边界与租户自定义段，剥离纯面向后台多轮循环的执行教案段（`coding` 开场缩减约 `67%`，派出的后台 worker 会话仍持完整定义），并动态追加 `describeBoundTools` 从当前会话常驻 `ToolAdoption[]` 派生的能力摘要与多命令子命令菜单（零硬编码工具名）。
3. **逐轮独立 Responder–Thinker 与反悔续话/单句收尾协同契约（`packages/agent/agent/src/official-loop/prompts.ts`）**：`FRONT_INSTRUCTIONS`（`3,996` 字符）对称规定何时立即委托、何时逐轮独立直答或对未指名占位符（即使背景通知提及多文件编辑但未指明目标函数/文件）先追问一句；明确来电人在道别半途追加问题或请求时按通话继续处理且不说道别词；对已宣告办结并道别的外部自动语音系统简短道别收线，且收尾严守单句不拆两句。
4. **按标点分档静默钟与静默窗并发 `judge_exchange` 双级收尾判定（`segments.ts` + `live-graph.ts`）**：`1,600 / 1,850 ms` 来电静默钟配 `5 + 1` 流式触发题与环图并发 `decide` 节点联合放行/否决（首轮小节收尾否决门 `VETO_OPENING_TASK_PROB_FROM = 0.70`，全库确定性回放 100% 对账）。

## 读数

怎样读：委托准确率、召回率、特异度、`d'`、`pass^3` 与反悔委托召回越高越好；每百轮被晾着、被拒、挂断总代价、`replyCut`、时延与美元花费越低越好。

- **`live-delegation` 调优集（3,237 轮）**：准确率 **`93.95%`**（较初始锚点 `76.18%` `+17.76 pp`，较上一版 `r03` `91.57%` `+2.38 pp`，95% 区间 `[+1.23 pp, +3.69 pp]`），灵敏度 `d' = 3.00`，`pass^3 = 79.8%`，每百轮被晾着 `1.11`，错误拒答 `0.00`，委托时延 p50 **`1219 ms`** / p90 **`1859 ms`**（配对均值 95% 区间 `[-320.9, -99.9] ms`），27 格 Holm 护栏 0 退化。
- **`live-hangup` 120 通完整开场配对集（`m10tune + j10tune`）**：总代价由 `r03` 的 `115` 降至 **`100`**（配对 Δ代价/通 95% 区间 `[-0.357, -0.029]`，`m10tune` `0` 代价，50 通正例 **`0` 漏挂**，40 通外部自动语音 **`0%` 错误**，`deadAir` 配对均值 95% 区间 `[-500.8, -199.5] ms`，同句欲挂又止 `0` 误挂，欲挂又止委托召回 **`100.0%`**）。
- **未拆封三套独立集一次性终验**：
  - `live-delegation` `holdout`（第 2/5 次查看，1,176 轮）：初始锚点 `70.83%` → 上一版 `r03` `88.18%` → **现行定稿 `93.79%`**（相对 `r03` 95% 区间 `[+2.80 pp, +9.18 pp]`，中位委托时延 `1920 → 1132 ms`，Holm 退化格 `0`）；
  - `live-hangup` 新留出集 `j10hold`（1/5，60 通）：总代价 `92 → 90`（误挂 `9`，漏挂 `0`）；
  - `live-hangup` 新分布外终验集 `j10fresh`（1/1，60 通）：总代价 `97 → 102`（误挂 `10`，漏挂 `2`）；
  - 未拆封 120 通合计与欲挂又止双侧子集：总代价 `189 → 192`（Δ代价/通 95% 区间 `[-0.083, 0.254]`），同句反悔误挂 `0 → 0`，反悔委托召回 **`100.0%`**（中位委托时延 `649 → 732 ms`），联合裁决 **`keep-current-inconclusive`**。

## 吸收表

| 来源 | 核心思想与方法论 | 在本系统中的落点 |
| --- | --- | --- |
| Sacks, Schegloff & Jefferson (1974, [D11](../sources.md)) / McFarlane (2002, [D12](../sources.md)) | 话轮转换相关位置（TRP）与打断居中调度 | `pi-ai-transport` `createTurnWriteGate` 暂存合并临界区 `context` 写入 |
| Christakopoulou et al. (2024, [D35](../sources.md)) / Wu et al. (2026, [D36](../sources.md)) *X-Live* | 前后台双智能体分工与消除同一生成流内的说话-动作干扰 | `openingDefinitionSections` 剥离后台循环教案（-67%）+ `describeBoundTools` 动态能力投影 |
| Button (1987, [D39](../sources.md)) *Moving out of Closings* / Robinson & Heritage (2015, [D40](../sources.md)) | 电话收尾序列中的跳出收尾（doorknob reversal）分类与征询极性消歧 | 180 通十语种 `j10` 对抗集构建与 `FRONT_INSTRUCTIONS` 半途续话契约 |
| Xu et al. (2026, [D37](../sources.md)) *Auditory Agency* / Bhosale et al. (2026, [D38](../sources.md)) *DuplexWorld-Omni* | 流式语音到有状态动作与收尾安全的联合因果评测 | `joint-compare.mjs` 双课题家族聚类自助法 + TOST + Holm 帕累托门禁 |
| Green & Swets (1966, [D13](../sources.md)) / Lakens (2017, [D09](../sources.md)) / EVA-Bench (2026, [D04](../sources.md)) | 信号检测论 `d'/c` 分离、TOST 等价检验与 `pass^k` 一致稳定率 | 四类读数与每轮采纳/淘汰裁决准则 |

## 已知的局限

1. **双侧道别后静默窗抢救受上游流式语音识别首字延迟物理限制**：实测 OpenAI `gpt-live-1.1` 上游首字转写增量平均滞后 `1,622 ms`，且静默期内无独立旁路 `speech_started` 事件，导致双侧道别后 `0.8..1.3 s` 开口的反悔话音到达协议层时 `1.6 s` 静默钟已触发；同句欲挂又止反悔已实现 **0 误挂 + 100% 委托召回**。
2. **单厂商实时语音模型与合成语音边界**：目前仅 `gpt-live-1.1` 支持原生实时委托协议；十语种主集以多音色合成语音配背景噪声为主（已配 120 对 MInDS-14 真人录音诊断），后续待第二家实时语音模型接入后扩展跨厂商型号护栏。

详见方法论文[冻结语音模型下的委托与挂断多目标帕累托联合优化](../papers/joint-pareto-live-optimization/README.md)与首程方法论文[冻结语音决策者的信息设计与临界区写入调度](../papers/deferred-timeline-disclosure/README.md)。

---

归档：`archive/`。
