# browser-use：台账

一轮一行，一轮一个目录。**一轮的产出是一个版本**：跨多个维度协调改动的一整套策略，不是单旋钮盲改。**判定写在前、结果在后**：每轮开工前在 `prereg/` 写定预先登记，再跑。

## 轮次

| 轮 | 日期 | 这一版动了哪几维 | 预测 | 判定 | 收口消融留下了哪几维 | 记录 |
| --- | --- | --- | --- | --- | --- | --- |
| m0-baseline | 2026-12-19 | **M1.5 双轨立项与锚点体检**：轨道头 `801c1f6768`/`c0463a1f1d`，建立 0/1/2 阶量具、Web Zoo、外轨 Mind2Web+REAL v2 与双层模型矩阵 | — | **锚点立定**：8 家总测第 1 阶 `51.9%/51.5%`（留出 `56.9%/56.9%`），Mind2Web 首屏 `3.57%`（留出 `0%`），7 语种登录 `28.6%`，10 步 `act` `1,173ms` | — | [m0-baseline](m0-baseline/README.md) |
| r01–r06 | 2026-12-19 | Wave 1 六轮爬山：L0 步形同构、主区域排序、`find` 多词、7 语种登录、`reach()`/`go()` 提速、`Code` 可编程面、`structureOf` 空壳折叠+`ref=`、`alert`/`status`、官方 Skill v2 | 见 [prereg/r01](../prereg/r01.md)..[r06](../prereg/r06.md) | **持续跃升 + 关键消融反证**：`r06` 撤回 depth-2 `on` 展开导致小米留出跌至 `74.2%`，反证其独立高价值 | 全保留并指向 `r07` 精准恢复 `inArrayItem` | [r01–r06 快照](r01-r06/) |
| r07（Wave 1 定稿） | 2026-12-19 | `command-call.ts` 精准引入 `inArrayItem` 深度-2 叶子展开（PR #2477 → `e5a7efe2ac`） | 恢复小米等模型稳定性且零回归 | **采纳 `r07`**：v1.1 封存留出 View `3/5` 达 **`92.7%/91.9%`**（`+35.5pp better`，8/8 零退化），Stage 2 360 场 `CuP 88.3%→93.3%`、花费 `-31%` | 全部 7 项协调机制保留；饱和度体检触发 Dataset v2.0 升级 | [Wave 1 论文](../papers/contract-isomorphism-and-causal-batching/README.md) · [r07-final](r07-final/) |
| **Dataset v2.0** | 2026-12-20 | **反过拟合重建（PR #2481 → `494fa5c0d1`，数据仓 `d7928d5`，358 去重样本）**：淘汰饱和掌握题、重划 `D1–D4` 难度档、新增 5 条复杂 Web Zoo 路由、留出汰换 ~50% 并补齐 5 套全新 OOD `fresh` 新鲜集 | — | **新基线立定**：`r07` 在新 Dataset v2.0 上降至 Stage 1 Roll `79.1%/76.9%`（11 `L3`）、Stage 2 留出 `77.8%`、OOD 新鲜 `80.6%`，恢复高区分度 | — | [data-pin.json](../data-pin.json) |
| r08 | 2026-12-20 | 原生 `hover`/`scroll` 动作原语 + `viewport` & `text changed:` 回执 + 模糊 `find` + `BrowserDecisionOracle` 窄端口（`jev-1.14`）+ Skill v3 + 视口 `elementFromPoint` 修复 | 见 [prereg/r08](../prereg/r08.md) | **大跃升**：Stage 1 Roll `79.1%/76.9% → 88.0%/87.4%`；REAL v2 5 站 Opus & Neon 双双破至 **`60.0%`（攻克 `dashdish`）**；Mind2Web 调优 `find 92.9%→100%` | 保留全部，转 `r09` 修 `cursor:"str"` 与单 IPC 提速 | [r08-r09-wave2](r08-r09-wave2/) |
| **r09（Wave 2 定稿）** | 2026-12-20 | 单 IPC `probeElement()`（`-60%` CDP 往返）+ `read` `cursor:"str"` + 恢复 `{do:"click"|"hover",on}` 摘要 + `WHY.obscured` 明确指引 + 零拷贝 Rust CDP WASM（`3.95×`） | 见 [prereg/r09](../prereg/r09.md)、[prereg/r09-holdout-fresh-final](../prereg/r09-holdout-fresh-final.md) | **正式采纳 `r09`**：8 厂商汇总 OOD（1,008 单位）**`81.8% → 94.3% (+12.5pp better，32/32 格全正)`**；Stage 2 留出 **`77.8% → 92.6% (-32% 轮次/-33% 花费)`**、OOD 新鲜 **`80.6% → 100.0% (36/36 全满)`**；REAL v2 留出 `opendining` 破零（`50%`）；Mind2Web 全三切片 `find 100% (48/48)`；10 步 `act` 压至 **`643ms (-45.2%)`**；0 违规 | Decisions API 消融验证窄端口按需触发最优；Skill v3 消融验证 `irreplaceable: false` 对 `high` 档净增 `+2.5~+10.5pp` | [Wave 2 论文](../papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md) · [r08-r09-wave2](r08-r09-wave2/) |
| **r10 / r10b（Wave 3 + 三大公榜）** | 2026-12-20 | 活体零拷贝 Rust CDP 管道旁路（`RawCdpAxTreeDecoder`，87 KB WASM）+ 离散 ARIA 状态增量 + React 同步 `fill` + `target(by:'name')` Decisions 歧义消解 + 3 大公开行业基准（REAL v2 / WebVoyager / Odysseys2）× 6 模型 306 条轨迹存证 | 见 [prereg/r10](../prereg/r10.md) | **正式采纳 `r10b`**：活体 Rust CDP 100% 等价；Stage 2 调优 Luna `+8.8pp`、DeepSeek `97.1%`、MiniMax `91.2%`；REAL v2 Sonnet `55.6%`（攻克 `7/9` 站，含 `gomail/udriver/topwork`）、Opus `58.3%`（超公榜第 1 Nova Act `52.7%`）；WebVoyager Sonnet `66.7%`（非验证 `69.2%`，0 拒绝）；三程累计实付 `$184.70 / $200.00` | `r10 → r10b` 消融剔除 `textbox.value` 回显避免 +38% token 膨胀；保留离散状态增量、React `fill` 与活体 Rust CDP Port | [第一版正式顶会论文](../papers/contract-isomorphic-browser-execution-conference-paper/README.md) · [r10-wave3-external](r10-wave3-external/) |
| **r11（Wave 4 全量决胜）** | 2026-12-20 | 自定义 ARIA `combobox`/`listbox` `select` 泛化 + 大小写/子串容错 `<select>` + `Files` 交付落盘 + `Code` 内置 `Web.fetch`/`Files.write` + `250` 页 `/finish` 解析 + `8192`-tok Odysseys2 Judge 修复 + **官方全量 120 题 REAL v2 × 4 模型（467 条）+ WebVoyager 60 题 + Odysseys2 28 轮对照（共 573 条轨迹归档）** | 全量 120 题同规模压制公开 REAL #1（52.7%），消除小样本质疑，并在 Odysseys2 验证长程+Files 跃升 | **正式采纳 `r11`**：REAL v2 全 120 题 Sonnet `54.2%`（10 活站 `59.1%`，10/10 活站全破零，CI `[45.3%, 62.8%]`）、Opus `54.1%`（10 活站 `59.4%`），**同规模超越公开 #1 Amazon Nova Act (`52.7%`)**；Luna（`$0.80`）达 `37.6%` 活站；Odysseys2 28 轮+Files 助 Luna 跃升 **`2.1×`（`22.0%`）**、Sonnet **`5.6×`（`16.3%`）**；四程总实付 **`$360.89 / $400.00`** | 严格保留 SPEC `shot` 单次消耗不变式（未妥协安全边界）；新增 ARIA `combobox` `select` 泛化与 `Files/Code` 协同全部通过全仓门禁 | [第一版正式顶会论文 v1.0](../papers/contract-isomorphic-browser-execution-conference-paper/README.md) · [r11-wave4-fullscale](r11-wave4-fullscale/) |
| **r12（Wave 5 开源吸收+8 厂终测）** | 2026-12-20 | 吸收开源 `Browser Use Pi` 三大算子：事件驱动 `MutationObserver` 自适应 `settle()` + 同进程多帧 `iframe` AXTree 合并 + `<select>`/`combobox` 选项内联预览（`[opt1 \| opt2]`）+ `Web.search` 闭环 + 无损 7k 判分窗口（329 条轨迹归档） | 解决 Wave 4 WebVoyager / Odysseys2 停滞，压低 10 步 `act` 时延并经 8 大厂商终测验证 | **正式采纳 `r12`**：10 步 `act` 首破 600ms 降至 **`580ms (-50.6%)`**；WebVoyager 60 题飙升 **`+20.0pp`（`40.0% → 60.0%`）**，15 站 6 调优组均涨 **`+37.8pp`**（`MiMo +60pp`、`Luna +53pp`、`DeepSeek +47pp`、`MiniMax +40pp`），**8 大厂商终测均分 `73.3%`（非验证 `77.1%`，`Sol`/`Grok`/`MiniMax` 80%）**；Odysseys2 `Luna` 涨至 **`30.4% (2.9×)`**；五程总实付 **`$440.73 / $500.00`** | 全部 3 项开源机制严格落入 OMNE 执行层私有实现，零契约膨胀、零跨领域反向依赖 | [r12-wave5-checklist](../prereg/r12-wave5-checklist.md) · [r12-wave5-pi-convergence](r12-wave5-pi-convergence/) |
| **r13（Wave 6 跨帧根治+榜前三直测+v3 难题）** | 2026-12-20 | 跨 `iframe` 4 项根治（顶层视口坐标投影 + 跨 Realm `tagName` + 同源 iframe `text()`/`appears()` 合并 + `RawCdp` 多帧对齐）+ Skill v4 + Dataset v3.0 三条硬路由 + `Web.fetch` PDF/SEC 支持 + WebVoyager/Odysseys2 榜前三原装模型直测 + 长程压缩反证消融（+76 外轨轨迹与 36 条 v3 运行归档 `077e8a5`） | 补齐同进程多帧交互与读取闭环，跑通榜前三原装模型同尺度对照，验证 Dataset v3.0 与长程上下文管理策略 | **正式采纳 `r13`**：真宿主跨 iframe `fill`+`<select>`+`click`+`read` 与 ARIA combobox 永久单测全绿（`542ms`/`537ms`），Stage 0 `act 594ms` / `readText 0.61ms` 零回退；Dataset v3.0 6 调优组 **`35/36 (97.2% CuP)`**（`$0.49`）；榜前三 WebVoyager `Fable 5 80%`、`Astra 73.3% (nc 83.3%)`、Odysseys2 `Grok 4.7 25.7%`（单题 `80%`）、`GPT-5.6 Luna 21.2%`；**六程总实付 `$492.64 / $500.00`**（累计归档 `1,284` 条外轨轨迹） | 消融反证朴素截断同时毁掉 KV Prompt Cache 与多页证据（`-17.1pp` 至 `-17.9pp` 且更贵 `1.4–1.5×`），缺省关闭压缩仅保留证据安全 opt-in | [r13-wave6](../prereg/r13-wave6.md) · [r13-wave6-multiframe-longhorizon](r13-wave6-multiframe-longhorizon/) |
| **r14 / r14d（Wave 7 四大天花板破局）** | 2026-12-20 | **Δ1** `Code.execute` 全量接入 `Browser.*` + 三级高可用 `Web.search`（Jina→BingRSS→DDG）+ `Files.*` + Odysseys2 `16k/24k` 防截断与 `Code->Browser/Web` 裁判全链路留痕；**Δ2** DOM 可交互 `div/gridcell` 合成入树 + Text 节点 `parentElement` 委托命中 + 海量链接页表单前置 + 双月日历月份后缀（`"18 (Jul 2024)"`）；**Δ3** `<img alt>` 公式内联进 `read(text)` + 多模态裁判；**Δ4** 在途 `fetch/XHR` 网络静止 `settle()` + Skill v5（350 条新轨迹归档） | 以 `<= $50` 小预算打破回合制点击工、无语义 DOM 失明、算式/视觉割裂与异步未落库四大天花板 | **正式采纳 `r14d`**：**WebVoyager 15 `Sonnet 5.5` 暴涨 `+26.7pp` 达 `93.3% (14/15)` 超越 `Browser Use (89.1%)` & `Operator (87.0%)`**；8 大厂商终测均分 `73.3% → 78.3% (+5.0pp，非验证 81.5%)`；**Odysseys2 正式超越 `Browser Use Python (xhigh, 33.5%)`：`GPT-6 Luna (max)` 冲上 `37.2%`（raw `38.8%`，`3.51×` vs W3，仅 `$0.76`，单题 `cmub-002` `88.9%` / `cmub-006` `80%`）、`GPT-5.6 Luna (max)` `21.2% → 27.7% (+6.5pp)`、`MiniMax +18.9pp (29.2%)`、`MiMo +8.7pp`、`DeepSeek +8.2pp`**；`0%` 盲区 Wolfram `100%`、REAL `udriver` `83.3%`；**专项实付 `$45.41 / $50.00`**（累计归档 `1,634` 条外轨轨迹） | 全部 4 项二阶机制严格守住 OMNE 领域边界，同时根治长程 `max_output_tokens` 推理截断、`max` 推理超时与 `Code` 子操作裁判不可见三处评测失真 | [r14-wave7](../prereg/r14-wave7.md) · [r14-wave7-ceiling-breakers](r14-wave7-ceiling-breakers/) |

## 问题定义的改动

| 日期 | 改了什么 | 为什么 |
| --- | --- | --- |
| 2026-12-19 | 立课题并加固至 M1.5 双轨（排除 Qwen/GLM；校准第二档为 `claude-opus-5.5` 与 `gemini-4-neon`；增设 6 模型省钱 Roll 组；接入 Mind2Web + REAL v2 外轨；授权 exec env 后端开 port 写 Rust 算子加速） | 负责人拍板 |
| 2026-12-19 | 修正 `t2-19` 标注真值（`6/6042 → 5/1499`），评分器升至 `browser-use-v1.1`（`c76149e`） | 遵循协议 4.2 全错复核 |
| 2026-12-20 | 反过拟合升级 Dataset v2.0（`d7928d5`，`browser-use-v2.0`）：淘汰饱和掌握题、重划 `D1–D4` 难度档、留出汰换 ~50%、补齐 5 套全新 OOD `fresh` 新鲜集；开放 `scroll`/`hover` 原语与 Decisions API 窄端口 | 负责人明确指令 + Wave 1 饱和度体检 |

## 留出与新鲜集预算（Dataset v2.0 `d7928d5`）

| 留出集 / 新鲜集（v2.0 `d7928d5`） | 看过几次 | 哪一轮看的 | 关键结果（Anchor `r07` → 现行 `r09`） |
| --- | :---: | --- | --- |
| `tier0-outline.holdout`（20 条） / `fresh`（12 条） | `0 / 5` · `0 / 1` | 未消耗 | — |
| `tier1-decision.holdout`（39 条，汰换 ~50%） | **`1 / 5`** | `r09`（1/5） | 8 厂商 `84.0%/84.6% → 95.5%/93.9%`（16/16 格全正，0 违规） |
| `tier1-decision.fresh`（24 条，全新 OOD） | **`1 / 1`**（已封存） | `r09`（1/1） | 8 厂商 `78.6%/76.6% → 95.8%/91.1%`（16/16 格全正，`L3 4→0`，汇总 OOD 95% CI `[+2.3pp, +25.0pp] better`） |
| `tier2-sandbox.holdout`（18 条，汰换 ~50%） | **`1 / 5`** | `r09`（1/5，108 场） | 3 家合计 `CuP 77.8% → 92.6% (+14.8pp)`，轮次 `-32.3%`，花费 `-33.3%` |
| `tier2-sandbox.fresh`（12 条，全新 OOD） | **`1 / 1`**（已封存） | `r09`（1/1，72 场） | 3 家合计 **`CuP 80.6% → 100.0% (36/36 全满，+19.4pp)`**，轮次 `-29.7%`，花费 `-39.4%` |
| `ext-mind2web-dom.holdout`（12 页） / `fresh`（8 未见站） | **`1 / 5`** · **`1 / 1`** | `r09` | `find` 召回：留出 `100%`、新鲜 8 站 `87.5% → 100.0%`（+Decisions 85ms） |
| `ext-real-v2.holdout`（2 站） / `fresh`（2 未见站） | **`1 / 5`** · **`1 / 1`** | `r09` | 留出 Neon `0% → 50%`（攻克 `opendining`）；调优 5 站双双 `60%` |

## 被解决性

| 轮 | 格子 | 余量 | 区分度 | 覆盖 |
| --- | --- | --- | --- | --- |
| `r09` | Dataset v2.0 `tier1` OOD（63 题 × 8 家 × 2 档） | 余量 `5.7%`（`94.3%`），新鲜集 `L3` 清零 | `r07 81.8%` vs `r09 94.3% (+12.5pp)`，高区分度 | 7 语种 × `D1–D4` 全覆盖 |
| `r09` | Dataset v2.0 `tier2` 留出/新鲜（30 题 × 3 家） | 强模型新鲜集已达 `100%`、留出 `92.6%`；中小模型（MiMo/MiniMax/Luna）调优集仍有 `12%–21%` 余量 | 清晰拉开轮次、时延与花费差异 | 内轨新机制全覆盖 |
| `r09` | 外轨 REAL v2 现代 SPA（9 站） | 调优 `60%`（余 `40%`）、留出 `50%`、新鲜 `0%`（`topwork`/`udriver`） | 极高区分度，继续充当下一程真实世界照妖镜 | 9 个现代 React 应用整站覆盖 |

返回 [课题入口](../README.md)。
