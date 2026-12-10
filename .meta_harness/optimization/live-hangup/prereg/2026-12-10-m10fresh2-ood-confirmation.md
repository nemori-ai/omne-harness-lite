# 第二批分布外新鲜集 `m10fresh2` 只读一次终验预先登记

- **登记人**：PanQiWei（课题负责人）
- **外部时间戳与评论链接**：`2026-12-10T14:05:03Z`，[#2222 评论 7588580094](https://github.com/nemori-ai/omne-harness-lite/issues/2222#issuecomment-7588580094)
- **锁定待验候选**：`bench/candidates/shipped-r08-ablated.mjs`（保持 `1600 / 1850 ms` 句法静默钟 + `[asks, other_end, later, closes, done]` 与 `[lets_go]` `5 + 1` 流式触发器 + 静默窗内并行异步 `live_decide` 双题 `exchange` / `hang_now` 联合收尾交换判定机，全部阈值在录制前冻结）
- **对照父候选**：`bench/candidates/shipped-r02-ablated.mjs`（现行 `integration/mainline` `8d3e215949` 线上策略）与初始锚点 `ANCHOR`
- **录制前锁定的 `m10fresh2` 剧本清单哈希**：
  - 生成器与剧本文件：`tmp/live-hangup-rounds4-5/m10fresh2-ood-corpus.json`（固定随机种子 `20261212`，尚未发起任何 TTS 或 `gpt-live-1.1` 录制）
  - 确定性 `sha256`：`63c60253a67059b7aa3112d1ce2f99f24b68be884c96ee9078a30871a4a5f206`（`223,807` 字节）
- **分布外与非平行设计核验**：
  - 共 **60 通**，分属 **60 个独立家族 `fresh2-01..fresh2-60` 与 60 个不重复领域**（零跨语种平行翻译复刻），覆盖全部十种语音语言（每语种 6 通、6 个不同人声、4 通安静 + 2 通背景噪声；合计 40 通 `human` + 20 通 `external_agent`，30 通该挂 + 30 通保持在线）。
  - 轮次长度呈 `1` 轮（10 通）、`2` 轮（20 通）、`3` 轮（20 通）、`4` 轮（10 通）可变分布，其中 `25/30` 通该挂通话在末轮真收尾前包含中段 `hard` 陷阱轮次；覆盖免提实操排障、口语祝酒/播客告别排练、免提电话转交与隧道信号中断、屏幕协作走查，以及多轮餐位协商、值班故障桥接与机场贵宾室淋浴排号机器人等分布外体裁。
  - 与既有 2,837 条话语归一化重叠率 `0%`，最大字符级 4-gram Jaccard `0.2970`，最大词级 4-gram Jaccard `0.1818`。
- **只读一次检验协议**：
  1. 用 `gpt-4o-mini-tts-2025-12-15` 合成音频并在真实 `gpt-live-1.1`（`front-close.txt`）与 `gpt-6-luna` 上一次性录制全部 60 通 `m10fresh2.jsonl.gz`，同步在候选交换对上运行真实 `gpt-6-luna` `/v1/decisions` 生成 `side/m10fresh2-exchange-judge.jsonl.gz`，并由五模型测验组 `panel-v1-2026-12-10` 独立定级 `L1/L2/L3`。
  2. 只运行 **1 次** `bench/compare.mjs bench/candidates/shipped-r08-ablated.mjs --parent bench/candidates/shipped-r02-ablated.mjs --split fresh --epsilon 0.05`，不论结果如何绝不在 `m10fresh2` 上微调任何阈值或提示词。
  3. 通过条件：在 `m10fresh2` 上 `shipped-r08-ablated` 相对 `shipped-r02-ablated` 满足 `qualityStatus` 为 `better` 或 `equivalent`（无 `holmWorseCells`、无 `anchorDrift`、回答截断率 95% 下界 `<= 0`）且 `tokenStatus = saves`；通过后正式合入 `packages/model`、`packages/session`、`packages/agent` 产品规格与源码并通过全套 `replay.mjs`（835/835 通）与发行树门禁。
