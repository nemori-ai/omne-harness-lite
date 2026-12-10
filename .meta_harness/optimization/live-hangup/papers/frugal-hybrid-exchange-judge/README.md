# 节俭混合收尾交换判定机

本课题现行做法（`shipped-r08-ablated`）的方法论文。它在[双序收尾交换加句法自适应静默钟](../two-order-closing-automaton/README.md)与锚点[收尾交换加人的静默钟](../closing-exchange/README.md)基础上，经第 4 至第 8 轮爬山、留出集第 5/5 次消融护栏核验与 60 通十语种非平行分布外新鲜集 `m10fresh2` 只读一次终验后写成。

## 摘要

无状态流式触发器（每次转写增量仅看单句）在多轮与十语种语音通话中同时撞上两道硬边界：一是看不见前序对话与当轮完整交换对，既拦不住条件挂断前缀、首轮睡前点播与分步假预收尾误挂，也放不走外部自动语音系统或三轮预收尾下助手仅回简短礼貌封口词的真收尾（第 4、5 轮实测证明仅在静态 30 节点上放宽 `lets_go` 或改写提示词均会触发语种难度切片退化）；二是来电侧 7 道题在每个流式增量上重复计费，耗散了超过 96% 的判定预算。

本文复用环图第一公民决策节点 `decide`（在传输层静默计时窗运行期间并发发起正式 `Model` `decisions` 调用并以无等待 `take` 排空期间事件），提出三层协同的**节俭混合收尾交换判定机**：

1. **传输层句法自适应静默钟**：保留 `1600` ms（句末终结标点且不少于两字）与 `1850` ms（其余）两档来电静默窗（留出集第 5/5 次核验抓获 `1440/1690` ms 缩短静默推高模型回答截断率后按协议消融恢复，优先保障模型播报零腰斩退化）；
2. **正交 `5 + 1` 流式原子触发器**：将依赖跨轮语境的 `quote` 与 `keep` 从高频流式增量移交二级判定，来电侧仅保留 `[asks, other_end, later, closes, done]` 五道原版原子题，模型侧保留单题 `[lets_go]`，每次来电增量恒定立省 `418` token 且保留题返回概率零漂移；
3. **来电静默窗内并发推测 `decide` 联合收尾交换判定机**：在来电 `1.6 / 1.85` 秒静默等待期内并发发起单次结构化 `decide`（`/v1/decisions`）请求，联合评估三态互斥题 `exchange` 与二元题 `hang_now`，执行假预收尾双向否决与三支联合收尾核准，将 `160` ms 热判定 RTT 在 `53.6%..80.8%` 的共同挂对通话上完全隐藏于来电静默窗内。

正文、全部 10 张表格与 3 幅交互式 SVG 图表中的每一个实测数字、置信区间、逐例概率与坐标均由 [`build.mjs`](build.mjs) 从 `../../rounds/*.json`、`../../data/*.json` 与蒸馏录音时间线直接读取、逐项交叉断言并自动插入，且由生成器机械审计 `body.md` 散文零手打结果数字、零未解析占位符、零长破折号。

## 怎样生成与核对

```sh
node build.mjs /tmp/frugal-hybrid-exchange-judge-paper.html
```

- 生成器交叉核对 `shipped-v3-readings.json`、`ablation-v3.json`、`2026-12-10-panqiwei-r01..r08-*.json`、`2026-12-10-panqiwei-shipped-r08-ablated-tuning.json`、`2026-12-10-panqiwei-m10fresh2-confirmation.json`、`anchor-readings.json`、`shipped-readings.json`、`data/manifest.json`、`data/difficulty.json`、`data/difficulty-adopted.json`、`data/difficulty-adopted-v3.json` 及 715 通主集实时重放结局；任何一处不一致、未解析 `{v:...}` 占位符或散文裸数字即以非零退出码报错。
- 生成的 HTML 页面写到仓库之外（或本工作树 `tmp/`），不提交进 Git。

返回 [课题入口](../../README.md)。
