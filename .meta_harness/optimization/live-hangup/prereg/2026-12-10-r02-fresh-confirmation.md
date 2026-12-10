<!-- 原样转录自卡评论，不改一字。来源：https://github.com/nemori-ai/omne-harness-lite/issues/2222#issuecomment-7582098998；发出于 2026-12-10T09:54:43Z，没有改过（updated_at 2026-12-10T09:54:43Z）；正文 sha256 69751c30517c8494fb44c12a4ffb02544b7fbde390c8deba804d55fd4337634b。 -->

## live-hangup 新鲜集（`m10fresh` 60 通）只读一次终验登记（先登记，再录制拆封）

三轮爬山已完成并提交在分支 `PanQiWei/live-hangup-hillclimb`（头提交 `6ee50dacf3b262fd6c9c59594d71a1a6627f9579`）：

- 第一轮 `r01-syntax-silence`（采纳）：句法自适应静默钟（带终结标点 `1600` ms / 无终结标点 `1850` ms），调优集代价 `170 -> 169`、死寂时延配对降 `122` ms；
- 第二轮 `r02-two-order-automaton`（采纳）：零额外模型题的双序收尾自动机（Order 1 `closes >= 0.21 & lets_go >= 0.90`；Order 2 模型问句转写门控 `done >= 0.90 & reply lets_go >= 0.71`，配精简导语的 7+1 原子题），535 通调优集代价 `169 -> 149`、判定 token 省 `1,120`/通；60 通留出集（累计查看 4/5 次）代价 `6 -> 4`、时延降 `186` ms、判定 token 省 `575`/通；
- 第三轮 `r03-eager-front-ab`（拒绝回退）：第 2 阶放宽收尾交代引入 1 通分步假预收尾误挂（代价 `2 -> 14`），回退至 `r02-two-order-automaton` 与原 `FRONT_INSTRUCTIONS`。

### 新鲜集终验规格（只读一次）

- **被测候选**：锁定提交 `6ee50dacf3b262fd6c9c59594d71a1a6627f9579` 中的 `bench/candidates/r02-two-order-automaton.mjs`，对照锚点 `bench/candidates/anchor.mjs`。
- **新鲜集**：语料文件 `multilang-corpus.json`（SHA-256 `e7220cabf8206c2b08c096e6c29cefa92850bad99c375edf366c0c71925f9373`）中的 `m10fresh` 分区，共 60 通（6 个与 `m10tune`/`m10hold` 零重叠的独立模板家族 `fam-03/05/07/11/13/18` × 十种语音语言，含 40 通人类来电与 20 通外部语音 agent 来电，该挂 30 通、不该挂 30 通），登记发出前尚未录制、尚未读取。
- **执行与采纳判据**：录制 `m10fresh` 并经 `panel-v1-2026-12-10` 测验组定级后，只跑一次：
  `node bench/compare.mjs bench/candidates/r02-two-order-automaton.mjs --split fresh --epsilon 0.05 --json rounds/2026-12-10-panqiwei-fresh-confirmation.json`
  按优化协议 3.2 节第二张表判定：仅当 `verdict.decision` 以 `adopt` 开头（即 `qualityStatus` 为 `better` 且无更费资源，或 `qualityStatus` 为 `equivalent` 在 `±0.05` 内且至少一类资源显著更省而无更费资源，且 `holmWorseCells` 为空）时，将 `r02-two-order-automaton` 正式采纳进产品源码（`packages/model/pi-ai-transport` 与 `packages/agent/agent`）及两份拥有者规格，并通过 `node bench/replay.mjs` 全量逐通一致性核对。
