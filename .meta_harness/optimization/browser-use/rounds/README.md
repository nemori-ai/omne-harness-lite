# browser-use：台账

一轮一行，一轮一个目录。**一轮的产出是一个版本**：跨多个维度协调改动的一整套策略，不是单旋钮盲改。**判定写在前、结果在后**：每轮开工前在 `prereg/` 写定预先登记，再跑。

## 轮次

| 轮 | 日期 | 这一版动了哪几维 | 预测 | 判定 | 收口消融留下了哪几维 | 记录 |
| --- | --- | --- | --- | --- | --- | --- |
| m0-baseline | 2026-12-19 | **M1.5 双轨立项与锚点体检**：轨道头 `801c1f6768`/`c0463a1f1d`，建立 0/1/2 阶量具、Web Zoo、外轨 Mind2Web+REAL v2 与双层模型矩阵 | — | **锚点立定**：8 家总测第 1 阶 `51.9%/51.5%`（留出 `56.9%/56.9%`），Mind2Web 首屏 `3.57%`（留出 `0%`），7 语种登录 `28.6%`，10 步 `act` `1,173ms` | — | [m0-baseline](m0-baseline/README.md) |
| r01 | 2026-12-19 | L0 `act` 步形摘要 + `steps.items` `do` 枚举 + `outlineOf` 主区域优先 & `3200B/1200B` + `find` 多词分词 + 7 语种登录 | 见 [prereg/r01](../prereg/r01.md) | **推进**：6 家 Roll 组 `51.0%/52.3% → 88.1%/85.2%`；重导航提纲 `0% → 100%`；7 语种登录 `28.6% → 100%`；Mind2Web `find` `53.6% → 92.9%` | 全保留，转 r02 消除 `missing_on_object` 与 CDP 等待 | [r01–r06 快照](r01-r06/) |
| r02 | 2026-12-19 | `command-call.ts` 展平 `on` 属性 + 因果断批措辞 + `OutlineOperator` Port + `reach()` 零盲等 & `go()` 异步放行 + `CANVAS_SHARE=0.35` | 见 [prereg/r02](../prereg/r02.md) | **推进**：6 家 Roll 组 `90.5%/89.9%`；10 步 `act` `1,173ms → 612ms (-48%)`；异步慢脚本 `open` `1,513ms → 363ms (-76%)`；画布检出修复 | 全保留 | [r01–r06 快照](r01-r06/) |
| r03 | 2026-12-19 | `Browser` 开放 `Code` 可编程面 + 过滤空名噪声 + Rust WASM 算子 + **Decisions API** 重排/风险评估 + Skill v1 | 见 [prereg/r03](../prereg/r03.md) | **推进**：Mind2Web 首屏 `21.4%`；Rust 10k 节点 100% 等价 `1.70×`；`jev-1.14` 89ms 重排 **Top-1 `92.9%` / Top-3 `100%`、注入 F1 `1.00`**；REAL v2 暴露 `structureOf` 空壳洪水 | 保留可编程面与空名过滤；Rust 留 Port + 基准；Decisions API 记为跨域设计发现 | [r01–r06 快照](r01-r06/) |
| r04–r05 | 2026-12-19 | `structureOf` 折叠空壳并给所有可点控件标 `ref=` + `readChars=12000` + React `fill` 事件与 30ms 微稳态 + `t2-19` 标注修复（v1.1 `c76149e`） | 见 [prereg/r04](../prereg/r04.md)、[prereg/r05](../prereg/r05.md)、[prereg/r05-holdout-final](../prereg/r05-holdout-final.md) | **留出 View 1/5 大捷**：8 家封存留出 `56.9% → 90.9% (+34.1pp)`；Mind2Web 留出首屏 `0% → 41.7%`、`find` `91.7% → 100%`；Stage 2 留出 42 场墙钟 `-30.4%`、花费 `-37.7%`、拒绝 `-76%`；REAL v2 破零 `2/6 (33.3%)` | 全保留；发现 Skill v1 点号写法在 GPT-6.2 Sol 引发语法漂移，升级 Skill v2 | [r01–r06 快照](r01-r06/) |
| r06 | 2026-12-19 | `OUTLINE_ROLES` 增 `alert`/`status` + `act` `"str"` 锚点 + 官方 `browser-use` Skill v2 入 `skill-host-local` + 6 模型 30 题全量 Stage 2 配对 | 见 [prereg/r06](../prereg/r06.md) | **消融反证关键杠杆**：撤回深度 2 `on` 展开导致留出 View 2/5 微降至 `89.7%`（小米跌至 `74.2%`）；30 题 Stage 2 配对证实全模型轮次降 24%–38%、MiMo CuP `+16.7pp`、MiniMax+Skill `+20.0pp` | 留 `alert`/`status`、`"str"` 锚点与按需官方 Skill v2；立即在 r07 精准恢复 `inArrayItem` 深度 2 展开 | [r01–r06 快照](r01-r06/) |
| **r07（定稿）** | 2026-12-19 | `command-call.ts` 精准引入 `inArrayItem` 深度 2 叶子展开（零影响既有 1,460 条 `tool-contract` 单测与 `Browser ≤ 2900B` 硬线） | 恢复小米等模型 `on` 对象稳定性且零回归 | **正式采纳 `r07`**：封存留出 View 3/5 达 **`92.7%` (`med`) / `91.9%` (`high`)**（`+35.5pp`，95% CI `[+12.7pp, +59.2pp]` `better`），**8/8 厂商全员 ≥ 87.1%、零退化、0 违规**，`help` 探路 `83 → 4 (-95.2%)`，`L3` 难题 `13 → 1` | 全部 7 项协调机制经消融均证实正贡献，全部保留 | [方法论文](../papers/contract-isomorphism-and-causal-batching/README.md) · [r07-final](r07-final/) |

## 问题定义的改动

| 日期 | 改了什么 | 为什么 |
| --- | --- | --- |
| 2026-12-19 | 立课题并加固至 M1.5 双轨（排除 Qwen/GLM；校准第二档为 `claude-opus-5.5` 与 `gemini-4-neon`；增设 6 模型省钱 Roll 组；接入 Mind2Web 40 页 + REAL v2 27 题外轨照妖镜；授权 exec env 后端开 port 写 Rust 算子加速） | 负责人拍板 |
| 2026-12-19 | 修正 `t2-19` 标注真值（`6/6042 → 5/1499`），评分器升至 `browser-use-v1.1`（数据仓 `c76149e`）；补充 Decisions API 探索结果 | 遵循协议 4.2 全错复核 + 负责人建议探索 Decisions API |

## 留出预算

每个留出集最多看 5 次，每看一次记一行；新鲜集终验只看 1 次。

| 留出集 / 新鲜集 | 看过几次 | 哪一轮看的 | 看的是哪个候选 |
| --- | :---: | --- | --- |
| `tier0-outline.holdout`（`c76149e`，16 条） | **0 / 5** | 未解封 | — |
| `tier1-decision.holdout`（`c76149e`，31 条） | **3 / 5** | `r05`（1/5）、`r06`（2/5）、`r07`（3/5） | Anchor vs `r05` (`90.9%`) vs `r06` (`89.7%`) vs **`r07` (`92.3%`, 8/8 零退化)** |
| `tier2-sandbox.holdout`（`c76149e`，14 条） | **1 / 5** | `r05`（1/5，3 厂商 42 对 = 84 场） | Anchor (`78.6%`, `401s`, `$1.24`) vs `r05` (`81.0%`, `279s`, `$0.77`) |
| `ext-mind2web-dom.holdout`（`c76149e`，12 页） | **1 / 5** | `r05`（1/5，7 真实网站） | Anchor（首屏 `0%` / `find` `91.7%`）vs `r05/r07`（首屏 **`41.7%`** / `find` **`100%`**） |
| `ext-real-v2.holdout`（`c76149e`，9 题） | **1 / 5** | `r05`（1/5，StayNb/TopWork/UDriver） | Anchor (`0/3`, 9 拒) vs `r05` (`0/3`, **0 拒**，暴露缺 `scroll`/`hover` 原语) |
| `fresh`（OOD 新鲜集） | **未造（留待下程收口）** | — | — |

## 被解决性

| 轮 | 格子 | 余量 | 区分度 | 覆盖 |
| --- | --- | --- | --- | --- |
| `r07` | `tier1-decision.holdout`（31 题 × 8 家 × 2 档） | 余量 `7.7%`（`92.3%`），`L3` 难题 `13 → 1` | `Anchor 56.9%` vs `r07 92.3%`（`+35.5pp`），高区分度 | 7 语种 × 8 正交类全覆盖，下一程可向多步/动态干扰升级难题 |
| `r07` | `tier2-sandbox`（30 调优 + 14 留出） | 强模型 `CuP` 近饱和（Sonnet/DeepSeek `100%`），国产中小模型仍有 `7%–17%` 余量；**效率与成本空间仍可继续压** | 清晰拉开轮次、时延与花费差异 | 内轨覆盖完备 |
| `r07` | 外轨 `ext-mind2web-dom` & `ext-real-v2` | Mind2Web 首屏余量 `58%`（Decisions 重排可达 `92.9%`）；REAL v2 现代 SPA 余量 **`66.7%`（2/6）** | 极高区分度，直指 `scroll`/`hover` 原语与 Decisions 重排下一代架构升级 | 外部真实世界照妖镜未饱和，可持续指导后续版本 |

返回 [课题入口](../README.md)。
