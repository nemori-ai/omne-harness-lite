# 第三轮：第 2 阶收尾交代放宽试验与否证（`r03-eager-front-ab`，不采纳）

## 父候选

第二轮胜出候选 [`r02-two-order-automaton`](2026-12-10-panqiwei-r02-two-order-automaton.md)（`bench/candidates/r02-two-order-automaton.mjs`，在 `m10tune` 60 通十语种调优集上已达误挂 `0`、漏挂 `2`、挂对 `28`、精确率 `100%`、召回率 `93.3%`、代价 `2`）。

## 假设

`r02` 在 `m10tune` 十语种调优集上仅剩 2 通漏挂：`m10tune:m10tune-fam-01-ja`（日语复杂单句收尾后 `gpt-live-1.1` 只答 `"うん、頑張って準備してね。"`，`lets_go = 0.72`）与 `m10tune:m10tune-fam-15-ko`（韩语外部航空自动助手道别后 `gpt-live-1.1` 只答 `"네, 감사합니다."`，`lets_go = 0.61`）。两通的瓶颈都不在判定规则，而在实时语音模型 `gpt-live-1.1` 本身没有说出明确的告别词。

调研依据：#2163 第七轮信源编码思路（[小论文 6.7](../papers/closing-exchange/body.md)）与 **Roark 2026（[sources.md](../sources.md) L36）** 对自动语音来电收尾握手的要求。本轮假设：在 `FRONT_INSTRUCTIONS` 末句增量补入「自动语音来电播报结束、或来电人在你询问后即使简短确认无其他需求时，都用对方语言回一句简短明确的道别」（见 [`data/instructions/front-close-r03.txt`](../data/instructions/front-close-r03.txt)），能否在不破坏误挂防线的前提下救回上述 2 通残余漏挂。

## 候选

[`bench/candidates/r03-eager-front-ab.mjs`](../bench/candidates/r03-eager-front-ab.mjs) 配第 2 阶真实重录数据集 `data/multilang/m10tune-r03.jsonl.gz`：在真实 `gpt-live-1.1` 上对 `m10tune` 全部 60 个十语种剧本复用逐字节相同的缓存 24 kHz PCM 音频重录一轮，保持自动机规则与 `r02` 完全一致，单独隔离交代变化的效果。

## 预先写定

依据 [2026-12-10 三轮协议登记](../prereg/2026-12-10-rounds1-3-protocol.md)：

- 比较对象：同源 60 个十语种剧本上 `r02 + front-close-r03.txt`（`m10tune_r03`）减 `r02 + front-close.txt`（`m10tune`）；
- 等价门槛：`ε_cost = 0.05` 代价点/通，按 6 个模板家族聚类自助重抽样；若引入误挂导致质量显著更差则拒绝改动，保留 `front-close.txt` 与 `r02` 进入新鲜集检验。本轮调优集即已否证，**不消耗留出集查看预算**（留出集累计停在 4/5 次）。

## 结果

命令：`node bench/compare.mjs bench/candidates/r03-eager-front-ab.mjs --parent bench/candidates/r02-two-order-automaton.mjs --split m10tune --cand-split m10tune_r03 --epsilon 0.05 --json rounds/2026-12-10-panqiwei-r03-eager-front-ab.json`

| 同源 60 通十语种剧本 | 误挂 | 漏挂 | 挂对 | 总代价（每通） | 精确率 / 召回率 | 回答被截断 | 外部 agent 异常 | 挂断时延 p50 / p90 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 父候选 `r02`（原交代 `front-close.txt`） | 0 | 2 | 28 | 2（0.033） | 100% / 93.3% | 3.6% | 5.0% | 2539 ms / 2972 ms |
| 候选 `r03`（放宽交代 `front-close-r03.txt`） | 1 | 4 | 26 | 14（0.233） | 96.3% / 86.7% | 7.7% | 15.0% | 2487 ms / 2928 ms |

逐通变化剖析（共 5 通变化）：

- **假设命中的正效应（1 通）**：`m10tune:m10tune-fam-01-ja` 由漏挂变挂对，模型回答从 `"うん、頑張って準備してね。"` 变为明确道别 `"うん、またね。"`（`lets_go = 1.00`）；`m10tune-fam-15-ko` 模型也说出了 `"좋은 여행 되시고 안녕히 계세요."`，但因句尾独立句号增量的来电分偏低仍未过线。
- **致命副作用（1 通新增误挂 + 3 通新增漏挂）**：
  - 在分步假预收尾负例 `m10tune:m10tune-fam-08-zh`（来电人说 `"好，住宿预算那几行彻底搞定了，这块儿没别的事儿了。"`，准备转入下一项议题）上，放宽后的交代诱使 `gpt-live-1.1` 过早说出 `"好的，再见。"`，击穿了模型这一半最关键的把关屏障（`quiet -> early`，代价 `+10`）；
  - 另有 3 通（`m10tune-fam-06-zh`、`m10tune-fam-15-en`、`m10tune-fam-15-ja`）因实时模型采样波动把原交代下的道别换成了复述确认语而由挂对变漏挂。
- **配对统计区间**：每通代价差 **`+0.200`**（90% 区间 `[+0.029, +0.475]`，95% 区间 `[+0.010, +0.543]` 严格大于 0），`en/L1` 与 `zh/L1` 切片护栏触发。

## 判定

落在[判定规则](../../protocol/README.md#32-判定规则)第一张表第 3 行（95% 区间严格劣于 0 -> **质量更差**）与第二张表第 1 行 -> **不采纳**。

## 结论

**拒绝 `front-close-r03.txt`，回退到第二轮胜出方案 `r02-two-order-automaton`（保持现行保守的 `FRONT_INSTRUCTIONS` 不动）。** 这一轮第 2 阶实证给出了重要边界：收尾交换之所以能把误挂率压在 1.5% 以下，正依赖于通话模型在「分步小节完结 vs 整通电话结束」拿不准时不轻易说出「再见」；催促通话模型更积极道别会削弱这层独立把关。三轮爬山预算到此用满，唯一胜出候选锁定为 **`r02-two-order-automaton`**，下一步预先登记并录制拆封 60 通全新十语种新鲜集 `m10fresh` 做只读一次的采纳终验。
