---
topic: compaction
piece: compaction 策略
status: 2026-12-15，r02 完成真实百万窗口 + Sessions 查回量具换代、超长集 v2（1,326 条，≥600K 148 条、≥850K 103 条）与七轮爬山。0-LLM 双模态方案 r5a-epistemic-wz-0llm 在 12 场景 × 7 语种 × 194 道未阉割行为题上达 82.96%，六大家族 × 12 场景严苛链式护栏 81.21%（6/6 家族全正，+12.13pp，省 23.3%），封存留出集（View 3/5）96.25%（成本省 39.3%）。待负责人拍板开卡接入产品。
anchor: 联调轨道 50ba16e359（2026-12-10）上的默认提供者
---

# 课题：compaction

长会话接近窗口时要压缩历史。目标是让 omne agent 压完还记得有效的约束、分得清做到哪一步、缺细节时找得回原文，从而在同一个 Run 里把人交代的活干完；人不用把说过的话再说一遍，也不用多等。提升要在十二个场景、七个模型上普遍成立，不能只出现在一个场景、一个模型上，见[问题定义](problem.md#目标)。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 读最新真实百万窗口与查回旁路研究（r02） | [r02 台账](rounds/r02/README.md) · [方法论文：Wyner–Ziv 推理脊柱与全用户账本](papers/wyner-ziv-reasoning-spine/README.md) · [预先登记 r02-scale](prereg/r02-scale.md) |
| 查早期缩窗无查回 103 轮归档 | [交接索引](rounds/hc-20261212/README.md) · [前十名及复现](rounds/hc-20261212/top10.md) · [研究想法](rounds/hc-20261212/ideas.md) · [复盘](rounds/hc-20261212/review.md) |
| 核对已测范围 | [r02 指标原件](rounds/r02/paper-metrics.json) · [逐轮总台账](rounds/README.md) · [早期同卷重判](rounds/hc-20261212/evidence/common.md) · [早期留出记录](rounds/hc-20261212/blind.md) |
| 查产品现行版本与问题定义 | [现行技术报告](report/README.md) · [问题定义](problem.md) · [最早归档](rounds/r00-legacy/README.md) |
| 找外部做法 | [sources.md](sources.md) |
| 改压缩的规则本身 | 规则的权威不在本区，在下一节链到的几份规格 |
| 改或核对方法论文 | [papers/wyner-ziv-reasoning-spine/README.md](papers/wyner-ziv-reasoning-spine/README.md)（由 `bench/eval/build_r02_metrics.py` 与 `bench/eval/render_paper.py --check` 核对） |

## 现行做法

规则的权威在：

- [Context 的规格「压缩」](../../../packages/context/SPEC.md#压缩)：什么时候压、摘要请求的两种形状；
- [Agent 的规格「上下文压缩服务」](../../../packages/agent/SPEC.md#上下文压缩服务)：消费契约、失败与恢复；
- [Session 的规格「压缩采用与有效历史」](../../../packages/session/SPEC.md#压缩采用与有效历史)：采用与保护。

要点：

- 触发线缺省是窗口的 95%。人可以用 `/compact` 要求压缩。系统提示词、工具集合或型号要变，而上一次调用的缓存还没过期、它的输入又不低于窗口的 40% 时，也会先压一次。
- 默认提供者从近往远留下完整的调用与结果，留到窗口的 16% 为止，未结工作必留；其余交给模型写一条摘要。
- 摘要请求先沿用主回路的前缀，好让缓存读得到。

细节见[技术报告](report/README.md#现在用的是什么)。

## 最近一次读数

2026-12-15（`r02`，真实 50 万–105 万型号窗口 + 多轮链式 `judgeCompaction` + 常驻 `Sessions` 搜索与分页回读，详见 [r02 台账](rounds/r02/README.md)与[方法论文](papers/wyner-ziv-reasoning-spine/README.md)）：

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

数据集在私有数据仓库 nemori-ai/omne-harness-benchmarks 的 `compaction/`，本目录的 [data-pin.json](data-pin.json) 钉住用的那一版。取数、换机器怎样拉、额度与提交约定，见那个仓库的 README；分布表、许可类别、标注做法与已知偏差，见那边的数据集卡 `compaction/README.md`。

- **数据集（v2，2026-12-15 扩充，钉扎 `fa5ab31348`）**：**1,326 条**（`diagnostic` 24、`tuning` 787、`holdout` 515；原 1,220 条切片归属零串片，`peteromallet/my-dataclaw-data` 整源封存不碰），其中 `≥60 万` `o200k_base` token **148 条**、`≥85 万` **103 条**、`≥100 万` **37 条**。取自 34 个不登录即可下载的公开来源（多轮工具轨迹与多子会话长对话），全部带评分依据。
- **怎样挑的**：先保留固定诊断片，再为 `≥60 万` 超长样本预留名额，其余名额按子领域与来源平分（每场景至多 180 条、单源单子领域至多 90 条、每家族至多 1 条）；规则在 [bench/select.py](bench/select.py)，不跑模型，在哪台机器上都挑出同一份。
- **已知的分布不均**：公开免登录的 `≥60 万` 真人轨迹集中在编程、科研与网页游戏开发；非编程业务场景的超长样本来自 `BEAM` 与 `LongMemEval-M` 的合成英文多会话对话，设计、通用调研与法/俄/阿/日/韩五语种在公开源中目前只有 6.5 万至 23.6 万 token 的真实轨迹，见数据集卡与[方法论文第 2 节](papers/wyner-ziv-reasoning-spine/README.md#2-数据集逐套构成隔离与覆盖审计)。
- **许可**：每个来源与每条记录标了许可类别（开放、非商用、没有许可、仅限研究）与是否含真人对话；负责人 2026-12-10 定各类评分都用、分开报。
- **探针、难度与切片**：唯一敏感题 1,189 条（全行 1,213 条：L1 785、L2 256、L3 172）；另有 [bench/eval/build_hard_behavioral.py](bench/eval/build_hard_behavioral.py) 从固定版本原件恢复 `BEAM` 与 `LongMemEval-M` 未经邻域预筛剔除的全部 7 类原生人类行为探针。
- **考卷**：全尺度调优卷 `rounds/r02/exam-tuning.txt`（168 题）、纯超长调优卷 `rounds/r02/exam-scale-600k.txt`（66 题）、全场景七语种硬核行为总卷 `rounds/r02/hard36-universal.txt`（36 题，194 探针）与判定卷 `rounds/r02/exam-holdout.txt`（162 题）；见[预先登记 r02-scale](prereg/r02-scale.md)。
- **脚本**：[bench/collect.py](bench/collect.py) 取候选，[bench/select.py](bench/select.py) 挑出数据集，[bench/label.py](bench/label.py) 打标，[bench/slice.py](bench/slice.py) 写入探针与难度并单调切片，[bench/card.py](bench/card.py) 写数据集卡与清单。真实窗口与 `Sessions` 查回评测台在 [bench/eval/bridge.ts](bench/eval/bridge.ts)、[bench/eval/strategies.py](bench/eval/strategies.py)、[bench/eval/candidates.py](bench/eval/candidates.py)、[bench/eval/scale_eval.py](bench/eval/scale_eval.py)、[bench/eval/compare_scale.py](bench/eval/compare_scale.py)、[bench/eval/build_r02_metrics.py](bench/eval/build_r02_metrics.py) 与 [bench/eval/render_paper.py](bench/eval/render_paper.py)（旧缩窗脚本 `stage1.py` 保留供历史核对）。

## 目录

| 文件 | 写什么 |
| --- | --- |
| [problem.md](problem.md) | 问题定义：不变式、影响的人、四类读数、真实窗口量具规则、判定的参数、上下界、误差预算、数据计划 |
| [sources.md](sources.md) | 本课题的来源登记 |
| [papers/wyner-ziv-reasoning-spine/](papers/wyner-ziv-reasoning-spine/README.md) | 方法论文：带解码端 `Sessions` 旁路信息的零模型调用推理脊柱、全用户账本与分层锚点地图压缩 |
| [report/README.md](report/README.md) | 技术报告的这一章：产品现行线上版本仍为锚点版本 |
| [rounds/](rounds/README.md) | 台账；`r00` 旧一程，[r01](rounds/r01/README.md) 首版基线，`hc-20261212` 缩窗 103 轮归档，[r02](rounds/r02/README.md) 真实百万窗口与超长集 v2 七轮爬山 |
| [prereg/](prereg/r02-scale.md) | [r01.md](prereg/r01.md) 与 [r02-scale.md](prereg/r02-scale.md) 预先登记 |
| [data-pin.json](data-pin.json) | 钉住私有数据仓库里数据集的那一版（`fa5ab3134809c2f6946c0efcc66fdd52e3b057ae`） |
| [bench/](bench/collect.py) | 取数、挑选、打标、切片与写数据集卡的脚本；`bench/eval/` 是真实窗口与历史评测脚本 |

`report/archive/` 还没有，待首次产品采纳换下锚点版本时再建。

## 还没做的

真实续作、跨多次压缩后的泛化、原生 Goal 与权限、超长低工具会话和生产接入仍待验证。下一次研究从[阶段复盘](rounds/hc-20261212/review.md)出发。以下保留 r01 当时的决定，裁判名单只适用于旧记录。

负责人 2026-12-11 定了四件事：15% 这条线由本课题自己守，不写进产品规格；不再跑 Opus，型号组用 Gemini Neon 替下它；语言目前以中英为主，不补；产品运营只收真实的现成数据，补上的是误记在日常办公的项目管理轨迹，没有别的现成长数据就不再补（[台账 r01](rounds/r01/README.md#产品运营)）。

第一轮开工时仍缺、要另起一程或要人做的：

1. **第 2 阶。** 整次续作要各场景的执行环境，还没有；产品指标（续作成功率、查回命中率、用户重述次数）都没有读数，算法指标代理产品指标的秩相关也还量不了。外部 agent 的入口规格里仍没有，这一类人的产品指标定不了。问题定义把第 2 阶排在第 1 阶的结果站住之后。
2. **探针要修。** 负责人定由三家模型投票代替人读，扩不扩、修不修按投入产出定。诊断片与中文题 47 题里两家以上点名的探针 33 道，约七成的原因是判分，已由裁判投票处理（见下一条）；剩下参考答案本身有错或有歧义的约占 4% 的探针，对锚点与候选同向，不先扩到两份考卷（[三家代读](rounds/r01/README.md#三家代读)）。候选在某格上的差异集中在少数几道探针时，再回头读那几道。
3. **r01 的旧裁判。** 负责人定裁判要多样、集成投票：Terra、Sonnet、Mistral Large 4 各判一次，两家以上判对的算对，同家族由 GLM-5.3 顶替；对照三家强模型多数的参照，一致率从 93.9% 升到 95.4%，GPT Sol 不再被低估。调优卷与诊断片的基线已全部重判（[裁判](rounds/r01/README.md#裁判)）。敏感性预筛与测验组定难度还是旧裁判，下次重测时换。

返回 [优化区](../README.md)。
