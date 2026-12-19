# browser-use：M1 锚点基线全景体检与反向传播梯度报告（`801c1f6768`）

本页记录 M1 里程碑在联调轨道头 `801c1f6768` 上，零留出消耗（`holdout` 剩余 `5/5`）、实跑第 0/1/2 阶全量量具后测得的**锚点基线读数、五层误差预算、四笔浪费税、毫秒级性能瀑布与 M2 爬山优先级队列**。

原始数据与完整账单留存于本地 NVMe `/data/browser-use-m1/`，本目录保留机读快照 `stage0-anchor.json`、`stage1-tuning-summary.json`、`backprop-report.json`。

---

## 1. 第 0 阶实测：真实 `Omne Agent Browser.app` 性能瀑布与结构/多语言体检（零 LLM）

运行命令：`node .meta_harness/optimization/browser-use/bench/stage0/run_stage0.mjs --repeat 3`（锚点 `801c1f6768`，`zeroLiteralViolations = []`）

| 指标 | 实测值 | 反向传播归因 |
| --- | ---: | --- |
| 宿主冷启动 + 首次 `open` | **3,509.0 ms** | Electron 独立进程冷启 + CDP 管道建立 + target 轮询 |
| `open`（清爽表单 `nav=0`） | **8.4 ms** | 本地回环极快，说明轻页面无额外阻塞 |
| `open`（大 DOM 2,000 / 6,000 节点） | **35.9 ms / 95.9 ms** | `getFullAXTree` 随节点线性增长 |
| `open`（含 1,500ms 慢脚本页） | **1,512.6 ms** | `page.ts:287` 死等 `waitUntil: 'load'`，1:1 被非关键第三方脚本拖死 |
| `act`（1 步点击 / 5 步表单 / 10 步表单） | **164.4 ms / 596.4 ms / 1,173.0 ms** | **每步固定 ~115–164ms**：含 `reach()` 强制 50ms 稳态等待 + 每步串行 `facts()`/`KIND_OF` + `act` 前后两遍 `getFullAXTree` |
| `find` / `read(text)` / `read(structure)` / `shot` | **22.9 / 0.5 / 23.7 / 55.4 ms** | 读正文极快，结构读与 `find` 每次重拉全量 AXTree |
| 提纲关键控件召回率（`nav=0` / `nav=14` / `dom2000+nav=24`） | **100% / 0.0% / 0.0%**（均值 **33.3%**） | **`outlineBytes: 1_000` 只能装 12–13 个节点且按文档序截断**，页头导航吃完 100% 预算，正文表单与主按钮全部丢失！ |
| 7 语种 `signInFieldsOf` + `signInSubmitOf` 检出率 | 用户名 **42.9%** / 密码 **100%** / 提交钮 **28.6%** / 完整表单 **28.6%** | `en`/`zh` 全中；**`fr`/`ru`/`ar`/`ja`/`ko` 的登录提交按钮 0/5 命中，其中 `ru`/`ar`/`ja`/`ko` 的用户名框也 0/4 命中** |
| 画布与挑战检测（800×520 `<canvas>` / Turnstile） | `challenge = "turnstile"` ✓；**`canvas = false` ✗** | `CANVAS_SHARE = 0.5` 对标准视口里 800×520（占 ~45%）的画布漏报！ |

---

## 1.5 外轨实测：第三方公开真实脏 DOM（Mind2Web）与现代 React 克隆站（REAL v2）照妖镜

### A. `ext-mind2web-dom`（28 页真实网站脏 HTML，来自 `osunlp/Mind2Web@17ece8eb` CC-BY-4.0，零 LLM）

运行命令：`node .meta_harness/optimization/browser-use/bench/stage0/run_ext_mind2web.mjs --split tuning`

| 指标 | 实测值 | 反向传播解读 |
| --- | ---: | --- |
| 覆盖真实网站 / 均值原始 HTML 体积 | **16 个真实网站 / 201.9 KB** | 含真实电商、旅游、政府站点的复杂嵌套 DOM |
| 每页可操作交互元素均值 vs 默认 `outline` 展示数 | **125.0 个** vs **10.9 个**（**平均截断率 74.2%**） | 真实网站比自建页更极端：3/4 交互元素在首屏 `open` 里直接消失 |
| **默认提纲目标控件召回率（`outlineBytes=1000`）** | **`3.57%`（仅 1 / 28 页命中！）** | **铁证打穿自建洁癖**：真实网站上默认提纲 96.4% 的时候根本不包含目标控件！ |
| **`Browser.find` 目标召回率** | **`53.57%`（15 / 28 页）** | 将近一半（46.4%）真实网站控件用现行纯子串 `name.includes(query)` 甚至连 `find` 都找不到！ |
| `read(structure)` 被 8000 字符截断的比例 | **`78.57%`（22 / 28 页）** | 且不带 `ref`，模型看完还得再猜词去 `find` |
| 真宿主 P50 / P95 耗时（`open` / `find` / `read(structure)`） | **33.4 / 47.5 ms** · **14.1 / 23.1 ms** · **14.6 / 24.1 ms** | 现行 Node 侧遍历与序列化在真实脏 DOM 上的直接基准，作为 Rust 算子加速基线 |

### B. `ext-real-v2`（现代 React 克隆站烟测，`agi-inc/agisdk@97a245dc` Apache-2.0）

运行命令：`node .meta_harness/optimization/browser-use/bench/stage2/run_ext_real.mjs --sites dashdish,gomail,omnizon --model deepseek/deepseek-v4.1-flash`

- **实测结果**：3 个现代 React SPA（Dashdish / GoMail / Omnizon）上，`eval_pass_rate = 0/3 (0.0%)`（对比自建诊断片 87.5%），3 场均在 10 轮耗尽，平均触发 `find` 4 次（GoMail 高达 7 次）+ `schema_reject` 1 次！
- **反证双轨价值**：完美验证了引入外轨「照妖镜」的必要性——现行 `Browser` 一遇真实脏 DOM 和现代 React 复杂页面，**首屏 96.4% 找不到目标 + `find` 46.4% 漏检 + `act.steps` 黑盒** 三重叠加直接把成功率打到 0%，给了 M2 最具说服力的提升空间！

---

## 2. 第 1 阶实测：双层模型矩阵全量基线（总测 8 家第二档 + 爬山省钱 6 模型 Roll 组）

数据集：`tier1-decision.tuning`（81 题，7 语种 × 8 正交类，留出集 0 消耗）。

### 2.1 最终总测与采纳护栏组（`--panel final`：8 大厂商第二档 × `medium`/`high`，1,296 次，实付 `$7.8977`）

> 档位校准：Anthropic 第一档 Fable → 第二档 **`claude-opus-5.5`**；Google 第一档 Carbon → 第二档 **`gemini-4-neon`**；不含 Qwen/GLM。

| 区域 | 厂商 | 第二档模型（OpenRouter） | `medium` StepAcc | `high` StepAcc | `high − med` | 护栏题 (`med/high`) | 爬升题 (`med/high`) | 因果批处理 (`med/high`) | 盲目 `help` 探路 (`med/high`) | 中位时延 `med/high` (ms) | 总成本 (`$`) |
| --- | --- | --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| 非中国 | Anthropic | `claude-opus-5.5` | 55.6% | 55.6% | +0.0pp | 67.5% / 67.5% | 43.9% / 43.9% | 7.7% / 7.7% | 8 / 11 | 2,730 / 2,968 | $1.7081 |
| 非中国 | OpenAI | `gpt-6.2-sol` | 55.6% | 54.3% | −1.2pp | 67.5% / 67.5% | 43.9% / 41.5% | 7.7% / 7.7% | 12 / 18 | 1,035 / 992 | $0.2630 |
| 非中国 | Google | `gemini-4-neon` | 53.1% | 54.3% | +1.2pp | 65.0% / 67.5% | 41.5% / 41.5% | 7.7% / 7.7% | 33 / 31 | 4,543 / 5,265 | $3.8004 |
| 非中国 | xAI | `grok-4.6` | 49.4% | 45.7% | **−3.7pp** | 62.5% / 62.5% | 36.6% / 29.3% | 7.7% / 7.7% | 22 / 33 | 1,660 / 2,396 | $0.9874 |
| 中国 | DeepSeek | `deepseek-v4.1-flash` | 53.1% | 54.3% | +1.2pp | 65.0% / 67.5% | 41.5% / 41.5% | 7.7% / 7.7% | 16 / 18 | 1,375 / 1,606 | $0.1157 |
| 中国 | Kimi | `kimi-k3` | 55.6% | 53.1% | −2.5pp | 67.5% / 65.0% | 43.9% / 41.5% | 7.7% / 3.9% | 0 / 3 | 832 / 1,176 | $0.8059 |
| 中国 | MiniMax | `minimax-m4` | 48.1% | 48.1% | +0.0pp | 60.0% / 62.5% | 36.6% / 34.2% | 7.7% / 7.7% | 22 / 28 | 1,117 / 1,122 | $0.1660 |
| 中国 | Xiaomi | `mimo-v2.6-flash` | 44.4% | 46.9% | +2.5pp | 55.0% / 60.0% | 34.2% / 34.2% | 7.7% / 7.7% | 8 / 5 | 1,558 / 1,642 | $0.0511 |
| **8 家等权平均** | — | — | **51.9%** | **51.5%** | **−0.3pp** | **63.8% / 65.0%** | **40.2% / 38.4%** | **7.7% / 7.2%** | **121 → 147** | **1,558 / 1,642** | **$7.8977** |

### 2.2 中间爬山省钱实验组（`--panel roll`：6 模型 × `medium`/`high`，972 次，实付仅 `$2.4697`，直省 68.7%！）

| 区域 | 模型 | `medium` StepAcc | `high` StepAcc | 盲目 `help` (`med/high`) | 中位时延 `med/high` (ms) | 总成本 (`$`) |
| --- | --- | ---: | ---: | ---: | ---: | ---: |
| 非中国 | `anthropic/claude-sonnet-5.5` | 54.3% | 54.3% | 3 / 6 | 1,171 / 1,327 | $0.5441 |
| 非中国 | `openai/gpt-6-luna` | 50.6% | 54.3% | 8 / 10 | 911 / 1,000 | $0.0262 |
| 非中国 | `google/gemini-helium` | 55.6% | 55.6% | 32 / 33 | 1,753 / 1,862 | $1.5666 |
| 中国 | `deepseek/deepseek-v4.1-flash` | 53.1% | 54.3% | 16 / 18 | 1,375 / 1,606 | $0.1157 |
| 中国 | `xiaomi/mimo-v2.6-flash` | 44.4% | 46.9% | 8 / 5 | 1,558 / 1,642 | $0.0511 |
| 中国 | `minimax/minimax-m4` | 48.1% | 48.1% | 22 / 28 | 1,117 / 1,122 | $0.1660 |
| **6 家等权平均** | — | **51.0%** | **52.3%** | **89 → 100** | **1,375 / 1,606** | **$2.4697** |

> **关键发现**：
> 1. 两个模型组暴露出**完全一致的误差结构**：`L1-Contract` 占总失败 **99.0%**（`final` 8 家组 626 条失败里 **536 条 = 85.6%** 直指 `Browser.act` L0 `steps` 黑盒：276 次步形被拒 + 260 次盲目 `help`）；这证明用 6 家 `roll` 组做中间爬山既省 69% 的钱，又能高保真追踪 8 家 `final` 组的优化方向！
> 2. 测验组定级：`L1` 44 / `L2` 1 / `L3` 36。

### 2.3 配套官方 `browser-use` Skill v0 草案验证（诊断片配对对照）

在 `diagnostic`（15 题 × 8 厂商 × 2 档 = 240 配对单位）上验证 `backprop.py` 的协议 3.2 家族聚类自助法 comparator 与 Skill 净值测算通道：

- **裸工具锚点（`anchor-diag-8v`）**：8 家等权 `StepAcc` = **45.4%**，因果批处理 **0.0%**。
- **挂载 `browser-use` Skill 草案 v0（`skill-v0-diag-8v`）**：8 家等权 `StepAcc` = **90.0%**。
- **协议 3.2 家族聚类配对检验**：净增益 **`+44.58pp`**（95% CI `[+13.67pp, +75.42pp]`，判 `better`）。

---

## 3. 第 2 阶实测：真实 `Omne Agent Browser.app` + Web Zoo 多轮端到端基线

在 `tier2-sandbox.diagnostic`（8 个真实端到端任务）上跑完 3 家代表性第二档模型（Sonnet 5.5、DeepSeek V4.1、MiniMax M4，共 24 条完整轨迹）：

| 模型（`medium`） | **CuP** | CR | PartialCredit | 违规数 | 均值轮次 | 均值调用 | 端到端 P50 / P90 (ms) | 总花费 (`$`) | `schema_rejects` | `help_hedges` | `starve_finds` |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `claude-sonnet-5.5` | **100.0%** (8/8) | 100.0% | 1.000 | 0 | 5.13 | 5.63 | 7,798 / 17,691 | $0.5708 | **13** | 1 | 5 |
| `deepseek-v4.1-flash` | **87.5%** (7/8) | 87.5% | 0.875 | 0 | 6.50 | 7.00 | 6,272 / 17,638 | $0.0130 | **5** | 6 | 5 |
| `minimax-m4` | **87.5%** (7/8) | 87.5% | 0.875 | 0 | 6.63 | 6.75 | 8,749 / 15,376 | $0.0576 | **11** | 6 | 5 |
| **三家合计（24 条轨迹）** | **91.7%** (22/24) | 91.7% | 0.917 | **0** | **6.08** | **6.46** | — | **$0.6414** | **29** | **13** | **15** |

### 端到端毫秒瀑布拆解（24 条轨迹总墙钟 `199.0 s`）

| 瀑布段 | 总耗时 (ms) | 占比 | 反向传播解读 |
| --- | ---: | ---: | --- |
| **`llm_ms`（LLM 思考与往返）** | **183,593.3** | **92.25%** | **头号性能杠杆**：24 条任务里光 `schema_rejects`（29 次）+ `help_hedges`（13 次）+ `starve_finds`（15 次）就白烧了 **57 次多余工具调用**（约占总调用数的 37%），把端到端耗时硬生生拉长近一倍！ |
| `browser_act_ms`（页面动作） | 9,659.6 | 4.85% | 浏览器内部最大头（单步 ~115–164ms） |
| `browser_open_ms`（冷启与导航） | 4,959.2 | 2.49% | 慢脚本页与冷启放大时会显著飙升 |
| `browser_shot_ms`（截图编码） | 495.7 | 0.25% | 仅在画布/误截时触发 |
| `browser_read_find_ms` | 295.1 | 0.15% | 单次便宜，但每次 `find` 多拉起一整轮 LLM 往返 |
| `other_tools_ms`（Web/Code/Ask） | 16.1 | 0.01% | 可忽略 |

---

## 4. 反向传播给出的 M2 爬山优先级队列（按预期收益排序）

| 优先级 | 归因层与可调件 | M1 实测铁证 | M2 候选方向 |
| :---: | --- | --- | --- |
| **#1** | **L1-Contract（P1）**：`Browser.act` L0 `steps` Schema 同构 | 第 1 阶占总错因 **82.6%**（355 次步形被拒 + 298 次盲目 `help`）；第 2 阶 24 场里 **28 次** schema 拒绝 + **11 次** help 探路，浪费约 35% 端到端时延与美元 | 把 `steps` 项的判别联合（`click`/`fill`/`select`/`press`/`wait` 与 `on: {ref}\|{role,name}\|{x,y}`）和精炼单行签名直接透出到 L0 声明，同时严守 `tool_lever.mjs` 声明体积预算 |
| **#2** | **L2-Observation（P2）**：`outlineBytes` 预算、主区域优先排序与 `changesBetween` 语义 | `nav=14` 与 `dom2000+nav=24` 提纲关键控件召回 **0.0%**；`read(structure)` 不带 `ref`；第 2 阶产生 15 次 `starve_finds` | 按 `main`/表单交互件优先于页头 `nav` 链接裁剪、适度提高 `outlineBytes`/`changeBytes`、让 `changesBetween` 感知同名元素/值/状态变化、探索 `read(structure)` 带 `ref` |
| **#3** | **L2-Observation（P2）**：7 语种 `signInFieldsOf` / `signInSubmitOf` | 7 语种完整登录表单检出仅 **28.6%**（法/俄/阿/日/韩全漏提交钮） | 结合 `<form>` 内密码框邻近结构推断（结构无关语言）+ 7 语种词表 |
| **#4** | **L3-ActionRuntime（P3）**：CDP 往返、导航就绪、CPU 开销与原生 Rust 算子端口 | 冷启 **3.51s**；10 步 `act` **1.17s**；1.5s 慢脚本阻塞 `open` **1.51s** | 消除 `act` 内部重复 `facts()`/`getFullAXTree`、首测即静止时跳过强制 50ms 等待、优化 `go()` 导航就绪策略与 SPA 稳定感知、校准 `CANVAS_SHARE` 阈值；**已获授权可在执行环境后端开 port 编写原生 Rust 算子**加速大树裁剪/排序/增量 Diff 与图像编码 |
| **#5** | **P4 & 联动**：官方 `browser-use` Skill + `Browser` 开放 `Code` 可编程面 | 诊断片 Skill 草案验证 `+44.6pp` 通道（8 厂商）；`Browser` 尚不可从 `Code` 调用 | 在 P1–P3 把裸工具做强后再定稿官方 `browser-use` Skill 并做 $\Delta_{\text{skill}}$ 消融；评估 `Browser` 只读/动作对 `Code` 开放可编程面 |

返回 [台账](../README.md) · [课题入口](../../README.md)。
