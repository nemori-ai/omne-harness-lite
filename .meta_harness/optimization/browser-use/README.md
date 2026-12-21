---
topic: browser-use
piece: 工具（Browser）、观察与驱动策略（含执行环境原生零拷贝 Rust 算子 Port 与 Decisions API 窄端口）、配套官方 Skill
status: Wave 1–8（r01–r15）全部完成并完成生产集成前诚实审计（Wave 8 实付 $11.58，八程累计实付 $549.63，归档 1,735 条外轨轨迹 @996c0ad）：生产层落地可选鉴权住宅/上游代理（IPC-only 零命令行泄漏 + 407/401 静默封口）、无损链接 href（structureOf 240B）、去过拟合/防挂起硬化与对齐 Files.open 的 SKILL v6；裸机 Odysseys2 PDF/视觉题暴涨（cmub-008 20%→70%、cmub-011 0%→66.7%、cmub-012 30%→50%），GPT-5.6 Luna max 升至 30.5%、DeepSeek 升至 25.0%、WebVoyager Luna 冲上 86.7%（13/15）
anchor: integration/mainline c0463a1f1d（M1.5）→ r07 → r09 → r10b → r11 → r12 → r13 → r14d → 现行版本 Wave 8 r15
---

# 课题：browser-use

在冻结模型权重与官方环拓扑（`default`、`live`）的前提下，通过**五层反向传播归因体系**，系统性优化 OMNE `Browser` 在**效果（CuP 合规完成率）、效率（批量连续动作、因果与副作用预知、轮次/Token/美元成本）、性能（CDP 单 IPC 提速与执行环境原生零拷贝 Rust 算子 Port）、安全鲁棒性（7 语种登录、隐蔽提示注入与高危守卫）及跨工具协同（`Web`/`Code`/`Shell`/配套官方 `browser-use` Skill/`Decisions API` 窄端口）**上的综合能力，面向 **8 大主流模型厂商（4 非中国 + 4 中国，不含 Qwen/GLM）第二档主力模型 × `medium`/`high` 双推理档位**。

---

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 看实时爬山与公开 Harness（REAL / WebVoyager / Odysseys2）对标看板 | [omne-browser-live-board.html](report/assets/omne-browser-live-board.html) |
| 看顶会标准总论文（ICML 2027 / NeurIPS / COLM 格式，含统计效力审计） | [Contract-Isomorphic Browser Execution](papers/contract-isomorphic-browser-execution-conference-paper/README.md) |
| 看系统当前生效做法（`r10 / r10b`）与大技术报告 | 本页「全切面实测图表」，以及 [技术报告](report/README.md)（M2 报告见 [browser-use-m2-report.html](report/assets/browser-use-m2-report.html)） |
| 看 Wave 2 与 Wave 1 分阶段方法论文 | [Wave 2 论文](papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md) · [Wave 1 论文](papers/contract-isomorphism-and-causal-batching/README.md) |
| 看五层反向传播心智与持续迭代策略 | [strategy.md](strategy.md) 与 [problem.md](problem.md) |
| 看逐轮台账、留出预算消耗与被解决性体检 | [rounds/README.md](rounds/README.md)（Dataset v2.0 `holdout` Stage 2 已用 `2/5`，`fresh` 已用 `1/1`） |
| 查社区与学术调研出处 | [sources.md](sources.md)（B01–B20） |
| 改产品契约或规格 | 规则权威归 [Tool 规格](../../../packages/tool/SPEC.md)、[Execution 规格](../../../packages/execution/SPEC.md)、[Agent Browser 规格](../../../apps/agent-browser/SPEC.md) |

---

## 现行做法（采纳锁定版本 Wave 7 `r14`）

1. **L0 契约同构 + 原生 `scroll`/`hover` 交互原语（`tool-contract`、`tool-definitions`、`execution-environment-contract`）**：
   - `Browser.act` 原生支持 7 种动作：`click`、`hover`、`fill`、`select`、`press`、`wait`、`scroll`（`direction: "up"|"down"|"top"|"bottom"` 与可选容器 `on`），`read` 明示 `cursor:"str"`，`WHY.obscured` 明示直接处理遮挡引用。
   - `command-call.ts` 通过 `shouldExpandArray <= 6` + `inArrayItem` 保持 `steps.items` 含深度-2 `on` 完整展开，在守住全部 1,460 条 `tool-contract` 单测与 `Browser ≤ 2900B` 硬线（实测 `2,824 B`）下根治步形拒绝与防御性 `help`。
   - `Browser` 的 `open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`，沿用逐调用放行门）。
2. **主区域排序、视口/文本增量回执、模糊 `find` 与 7 语种登录（`execution/browser`）**：
   - `outlineOf` 后置导航地标链接与空名噪声，`DEFAULT_BROWSER_POLICY` 为 `outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`；`structureOf` 折叠无名空壳并给所有可点控件标 `ref=`；`OUTLINE_ROLES` 含 `alert`/`status`。
   - `PageBrief`/`ActReport` 输出长页 `viewport=y-y2/totalHeight px` 与非秘密 `text changed:` 增量摘要；`matchesFor` 支持三档渐进匹配（整串 → 全词 AND → 60% 模糊回退）；7 语种登录识别 `100%`。
3. **单 IPC `probeElement()` 驱动提速 + 零拷贝 Rust 算子 Port + Decisions API 窄端口**：
   - `browser-host-local/src/page.ts` 将 `KIND_OF` + `getBoundingClientRect` + `elementFromPoint` + 遮挡自动居中合并为**单次 CDP 调用（`-60%` IPC）**，根治 `scrollY > 0` 与粘性顶栏假 `obscured`，把 **10 步 `act` 压至 `643ms`（`-45.2%` vs M1）**、**5 步 `act` 压至 `300ms`（`-49.7%`）**。
   - `@omne-harness/browser` 导出可选窄端口 `BrowserDecisionOracle`（零 Model 反向依赖，支持 `typesafe/jev-1.14` 85ms 语义 `find` 重排与 78ms 隐蔽注入 F1=`1.00` 哨兵）及 `OutlineOperator` Port（零拷贝 Rust WASM `op_outline_cdp_json` 10k 节点实测 **`3.95×`** 端到端提速，100% 等价）。
4. **配套官方 `browser-use` Skill v3（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 按需发现（`irreplaceable: false`，零常驻税），覆盖 `scroll`/`hover`/`viewport`/`text changed:`、因果断批、`Code` 联动与防注入策略。

---

## 全切面实测图表（13 幅机读自动生成 SVG，`--check` 逐字节校验）

### Wave 8 切面十三：可选鉴权浏览器代理、PDF/视觉单题暴涨与生产集成前诚实审计（`$11.58`）

![Wave 8 r15 可选鉴权浏览器代理、PDF/视觉跃升与生产集成前诚实审计](./figures/fig13-wave8-pi-parity-and-audit.svg)

- **核心结论**：生产侧完整落地可选鉴权上游/住宅代理（`BrowserProxyConfig` / `browser.proxy` / `settings.browserProxy`，凭据走私有 IPC 零命令行泄漏、Electron 全分区生效 + `407/401` 静默封口）、`structureOf` 无损安全链接 `href`（`240B`，零膨胀主 `outline`），并完成全仓诚实清理（删跨租户 `queryDom`、清 `[data-testid*="date"]` 过拟合选择器、修 `SETTLE_PROBE` XHR 异常计数泄漏与长轮询卡死、`SKILL.md` v6 对齐 `Files.open` 不单开 `Media` 顶级工具）。实测裸机无代理下，PDF/视觉题大幅跃升（`cmub-008` `20%→70%`、`cmub-011` `0%→66.7%`、`cmub-012` `30%→50%`），`GPT-5.6 Luna max` 升至 **`30.5%`**、`DeepSeek` 升至 **`25.0%`**、`MiniMax raw` 升至 **`38.9%`**、`WebVoyager Luna` 创新高 **`86.7% (13/15, $0.06)`**，并如实揭露终轮耗尽轮次虚报文件名触发 `zeroed` 归零的根因。全八程累计实付 **`$549.63`**，归档 **`1,735`** 条外轨轨迹（`996c0ad`）。

### Wave 7 切面十二：花小钱办大事（`$36.61 / $50`）破除四大天花板——Sonnet 首破 `93.3%`、8 厂商均分 `78.3%`（非验证 `81.5%`）

![Wave 7 r14 破除四大天花板实测跃升](./figures/fig12-wave7-ceiling-breakers.svg)

- **核心结论**：`$0` 模型花费落地可编程 `Code.Browser`、DOM `div/gridcell` 合成入树+日历月份上下文+Text 节点委托命中、`<img alt>` 算式内联（Stage 0 `readText 0.47ms`）与在途 `fetch/XHR` Settle 后，**WebVoyager 15 `Claude Sonnet 5.5` 从 `66.7%` 暴涨 `+26.7pp` 至 `93.3% (14/15)`**，裸机无代理单次 `pass@1` 超越 `Browser Use (89.1%)` 与 `OpenAI Operator (87.0%)`；**8 大厂商终测均分从 `73.3%` 升至 `78.3%`（非验证 `81.5%`，`Gemini 4 Neon 86.7%`、`Claude Opus 5.5` 非验证 `91.7%`，8/8 零退化、6 家 `>=80%`）**；此前 `0%` 全败盲区 Wolfram `3/3 (100%)`、REAL `udriver` `5/6 (83.3%)`、WV19 硬骨头并集攻克 `10/19 (52.6%)`；专项实付仅 **`$36.61 / $50.00`**，累计归档 **`1,545`** 条外轨轨迹（`598b1ad`）。

### Wave 6 切面十一：榜前三同模型直测、Dataset v3.0 跨帧难题（97.2%）与长程压缩反证消融

![Wave 6 r13 榜前三原装模型直测、Dataset v3.0 难题与长程压缩反证消融](./figures/fig11-wave6-top3-and-v3-ablation.svg)

- **核心结论**：完成同进程子 `iframe` 坐标投影、跨 Realm `tagName` 识别、跨帧 `text()`/`appears()` 合并与 `RawCdp` 多帧对齐四项根治（永久真宿主单测全绿，`readText 0.61ms` 零回退）；Dataset v3.0 三条难题路由 6 调优组达 **`97.2%`（`35/36`，仅 `$0.49`）**；公榜前三原装模型裸机直测 WebVoyager `Fable 5 80.0% (4/5)`、`GPT-6 Astra 73.3% (11/15, nc 83.3%)`，Odysseys2 `Grok 4.7 25.7% (单题 80%)`、`GPT-5.6 Luna 21.2%`；配对消融反证朴素截断同时破坏 KV 缓存与多页证据（`-17.1pp ~ -17.9pp` 且更贵 `1.4–1.5×`）；六程实付 **`$492.64 / $500.00`**，累计归档 **`1,284`** 条外轨轨迹（`077e8a5`）。

### Wave 5 切面十：吸收开源 SOTA（Pi `settle` + 多帧 `iframe` + `<select>` 选项预览）与 8 厂商终测爆发

![Wave 5 r12 吸收开源 SOTA 机制在 6 调优组与 8 厂商终测组上的实测跃升](./figures/fig10-wave5-pi-convergence.svg)

- **核心结论**：WebVoyager 60 题飙升 **`+20.0pp`（`40.0% → 60.0%`，非验证 `63.5%`）**；15 活站 6 模型调优组平均暴涨 **`+37.8pp`**（`MiMo +60pp`、`Luna +53pp`、`DeepSeek +47pp`、`MiniMax +40pp`）；8 大厂商第二档终测均分 **`73.3%`（非验证 `77.1%`，`Sol`/`Grok`/`MiniMax` 均达 `80%`）**；Odysseys2 `Luna` 跃升至 **`30.4%`（`2.9×`）**；10 步 `act` 再破纪录压至 **`580ms`（`-50.6%` 减半）**。

### Wave 4 切面九：全量 120 题官方 REAL v2 × 4 模型（467 条轨迹）压制公开榜第 1 名

![Wave 4 全量 120 题 REAL v2 与公开 REAL 榜单实测对比](./figures/fig9-wave4-real120-fullscale.svg)

- **核心结论**：在全部 120 道官方 Python 确定性判分 REAL v2 任务上（含 10 题上游 Vercel 404 的 Zilloft 均计失败），`OMNE r11 + Sonnet 5.5` 达 **`54.2%`（`65/120`，10 活站 `59.1%`，10/10 活站全破零）**、`Opus 5.5` 达 **`54.1%`（`60/111`，10 活站 `59.4%`）**，同规模超越公开榜第 1 名 `Amazon Nova Act (52.7%)` 与 `Claude Opus 4 (41.1%)`；低成本 `GPT-6 Luna`（全集仅 `$0.80`）达 `37.6%` 活站、`DeepSeek V4.1-F`（`$1.14`）达 `33.6%` 活站。

### Wave 3 切面八：三大行业公榜（REAL v2 / WebVoyager / Odysseys2）× 6 模型全景实测（306 条归档轨迹）

![OMNE Browser r10 x 6 模型在三套主流行业基准上的实测对比](./figures/fig8-external-3benchmarks-6models.svg)

- **核心结论**：`OMNE (r10) + Sonnet 5.5` 在 REAL v2 9 现代 React 站上达 **`55.6%`（`10/18`，攻克 `7/9` 站，Opus 5.5 参照 `58.3%`）**，超越 REAL 官方公开榜第 1 名 `Amazon Nova Act (52.7%)`；WebVoyager 15 活站达 **`66.7%`（非 CAPTCHA `69.2%`，0 Schema 拒绝）**；Odysseys2 14 轮压力测交出 **0/96 造假归零** 并精准定位 Wave 4 反超所需的 `60min` 全栈长程 + `Files` 落盘能力。

### Wave 2 切面六：反过拟合 Dataset v2.0 封存留出（View `1/5`）与全新 OOD 新鲜集（View `1/1`）

![Wave 2 r09 vs Wave 1 r07 在反过拟合 Dataset v2.0 封存留出与 OOD 新鲜集上的 8 厂商配对对比](./figures/fig6-wave2-ood-holdout-fresh.svg)

- **核心结论**：在严格淘汰 Wave 1 掌握题并补齐全新 OOD 新鲜集的 Dataset v2.0（`d7928d5`）上，8 大厂商第二档汇总 OOD（63 题、32 独立家族、1,008 配对单位）从 `81.8% → 94.3%`（**`+12.5pp`**，95% CI `[+2.3pp, +25.0pp]` `better`，**32/32 格全正、0 违规**），OOD 新鲜集 `L3` 难题 `4 → 0` 清零。

### Wave 2 切面七：真宿主留出/OOD 新鲜集横扫、外轨 REAL v2 冲至 `60%` 与零拷贝 Rust `3.95×`

![Wave 2 真宿主留出与 OOD 新鲜集、外轨 REAL v2 与 Mind2Web Fresh 及零拷贝 Rust 3.95x 实测总览](./figures/fig7-wave2-stage2-outer-decisions-rust.svg)

- **核心结论**：Stage 2 封存留出（108 场）`CuP 77.8% → 92.6% (+14.8pp)`、轮次 `-32.3%`、花费 `-33.3%`；**OOD 新鲜集（72 场）`CuP 80.6% → 100.0% (36/36 全满，+19.4pp)`、轮次 `-29.7%`、花费 `-39.4%`**；外轨 REAL v2 现代 SPA 调优双双 **`60.0%`**（攻克 `dashdish`）、留出 Neon 攻克 `opendining`（`50.0%`）；Mind2Web 全三切片 `find` **`100.0%` (48/48)**；10 步 `act` 降至 **`643ms (-45.2%)`**；零拷贝 Rust CDP 达 **`3.95×`**。

### Wave 1 历史里程碑切面（切面一至五：`M1.5 → r07`）

- ![切面一：Wave 1 8 大主流厂商封存留出跃迁](./figures/fig1-holdout-8vendors.svg)
- ![切面二：Wave 1 七轮爬山与深度-2 消融反证](./figures/fig2-hillclimb-trajectory.svg)
- ![切面三：Wave 1 真宿主 360 场全配对效率与浪费税收缩](./figures/fig3-stage2-pareto-efficiency.svg)
- ![切面四：Wave 1 子系统加速与外轨基线](./figures/fig4-subsystem-latency-and-outer-track.svg)
- ![切面五：Wave 1 成本台账与数据集饱和度审计](./figures/fig5-budget-and-wave2-gradient.svg)

---

## 一键核验与运行命令

```sh
# 1. 核验全部 7 幅 SVG 图表与机读数据快照逐字节一致
python3 -I .meta_harness/optimization/browser-use/bench/figures/generate_figures.py --check

# 2. 离线核验私有数据仓 Dataset v2.0（d7928d5，17 切片）
uv run --no-project --with datasets==5.2.0 python -I .meta_harness/optimization/protocol/tools/load_check.py ../omne-harness-benchmarks/browser-use

# 3. 运行第 0 阶真宿主微基准与零拷贝 Rust CDP 算子基准
node .meta_harness/optimization/browser-use/bench/stage0/run_stage0.mjs --out /data/browser-use-w2/check-s0.json --repeat 5
OMNE_BROWSER_OPS_WASM=/data/browser-use-w2/rust-target/wasm32-unknown-unknown/release/omne_browser_ops.wasm \
  node .meta_harness/optimization/browser-use/bench/rust-operator/bench_parity.mjs

# 4. 运行第 1 / 2 阶（支持 --split diagnostic|tuning|holdout|fresh 与 --use-decisions）
python3 -I .meta_harness/optimization/browser-use/bench/stage1/run_stage1.py --split tuning --panel roll --efforts medium,high --out /data/browser-use-w2/check-s1 --max-usd 8.0
node .meta_harness/optimization/browser-use/bench/stage2/run_stage2.mjs --split tuning --use-decisions --model deepseek/deepseek-v4.1-flash --effort medium --wire-effort high --out /data/browser-use-w2/check-s2
```

返回 [优化区](../README.md)。
