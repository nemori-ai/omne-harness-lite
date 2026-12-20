# browser-use：技术报告（当前生效版本 Wave 3 `r10 / r10b`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r10 / r10b`）**。
- **顶会标准总论文（ICML / NeurIPS / COLM 格式）**：[Contract-Isomorphic Browser Execution](../papers/contract-isomorphic-browser-execution-conference-paper/README.md)
- **实时对标看板（含公开 Harness 榜单与 6 模型明细）**：[omne-browser-live-board.html](assets/omne-browser-live-board.html)
- **Wave 2 / Wave 1 分阶段方法论文**：[Wave 2 论文](../papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md) · [Wave 1 论文](../papers/contract-isomorphism-and-causal-batching/README.md) · [策略页](../strategy.md)

---

## 1. 四项核心结论（覆盖全三程 `$184.70 / $200.00` 实付）

- **内轨双版本反过拟合持续领跑（零退化、0 安全违规）**：Wave 1 (`r07`) 在 Dataset v1.1 留出上实现 `+35.5pp`（`56.9% → 92.3%`）；在主动淘汰饱和题并补齐 5 套 OOD 新鲜集的 Dataset v2.0（`d7928d5`，358 去重样本）上，Wave 2 (`r09`) 在 8 厂商第二档汇总 OOD（1,008 配对单位）上再跃升 **`81.8% → 94.3% (+12.5pp better`，32/32 格全正)**，真宿主留出 `77.8% → 92.6%`、OOD 新鲜集 `80.6% → 100.0% (36/36 全满)`；Wave 3 (`r10 / r10b`) 修复 OpenAI Responses 视觉格式并引入离散状态增量与 React 同步 `fill`，使 Stage 2 调优中小模型再升（`GPT-6 Luna +8.8pp`、`DeepSeek V4.1-F → 97.1%`、`MiniMax M4 → 91.2%`），Holdout View `2/5` 保持 0 违规与低花费。
- **三大主流行业公榜 × 6 模型实测与 306 条完整轨迹存证**：经遴选当下最具说服力的三套行业基准（`REAL v2`、`WebVoyager`、`Odysseys2`）并全部归档完整轨迹至私有数据仓（`omne-r10-3benchmarks-6models-trajectories.tar.gz`，`sha256:9cc3af715ef855c3`）：
  - **REAL v2（9 现代 React 站 × 2 题 = 18 题，确定性 Python 判定）**：**OMNE + Sonnet 5.5 达 `55.6%`（`10/18`，攻克 `7/9` 站含 `gomail/udriver/topwork`），Opus 5.5 参照达 `58.3%`（`7/12`）**，已超过 REAL 官方公开榜第 1 名 `Amazon Nova Act (52.7%)` 与 `Claude Opus 4 (41.1%)`；`Kimi K3` 达 `33.3%`（5/9 站）。
  - **WebVoyager（15 真实活站，全证据 WebJudge）**：**OMNE + Sonnet 5.5 达 `66.7%`（`10/15`，非 CAPTCHA 站 `69.2%`），`MiniMax M4` `40.0%`，`Kimi K3` `33.3%`**，且 **90 条实测轨迹 0 次 Schema 拒绝**；同时如实诊断出距 SOTA（`90%–99%`）的差距来自无住宅代理与 14 轮 pass@1 上限。
  - **Odysseys2（14 题 × 7 类，CMU 官方 Judge）**：在仅给 14 轮且无 `Files.write` 与代理的压力口径下，OMNE 均分 `2.9%–10.6%`（对比官方 60min `BrowserCode` 49%–85%），但实现 **0/96 造假归零**（官方 `BrowserCode/Pi` 为 6–32 次），清晰暴露出 Wave 4 反超所需的三大硬基建（`60min` 长程压缩 + `Files/Shell` 落盘 + 住宅代理）。
- **性能与原生零拷贝 Rust CDP 活体贯通**：单 IPC `probeElement()` 把 10 步 `act` 压至 `643–662ms`（较 M1 `-44%~-45%`）；Wave 3 将 87 KB Rust WASM 算子（`op_outline_items_cdp_json`）通过 `RawCdpAxTreeDecoder` 直接挂入 `HostProcess` 原始 CDP 管道旁路（`stdio[3]/stdio[4]`），活体 `/stress/dom` **100% 逐项等价**（`42.24ms → 41.55ms`），10,052 节点离线零拷贝实测 **`3.95×` 提速（`8.01ms → 2.03ms`）**。
- **样本量与统计效力坦诚审计**：公开指出 Dataset v2.0 足以支撑 `>10pp` 大跃升显著性（汇总 OOD MDE `~12.4pp`），但对 `<5pp` 微调与对外公开发布仍偏小且 Stage 2 新鲜集已触顶，给出 **Dataset v3.0 扩容规格**（留出 ≥120 / 新鲜 ≥80、Stage 2 留出 ≥60 / 新鲜 ≥40、REAL v2 全量 112–121 题与 Odysseys2 全量 100 题）。

---

## 2. 系统现行做法（采纳版本 `r10 / r10b`）

1. **L0 契约同构 + 原生 `scroll`/`hover` 原语（`execution-environment-contract`、`tool-contract`、`tool-definitions`）**：
   - `BrowserStep` 涵盖 `click`、`hover`、`fill`、`select`、`press`、`wait`、`scroll`（支持 `direction: 'up'|'down'|'top'|'bottom'` 及目标容器 `on`）；`command-call.ts` 通过 `shouldExpandArray <= 6` + `inArrayItem` 维持深度-2 完整同构并严守 `Browser ≤ 2900B` 硬线（`2,824 B`）。
   - `read` 明示 `cursor:"str"`，`WHY.obscured` 明示直接处理遮挡元素；`open`/`find`/`read`/`act`/`tabs` 开放 `Code` 可编程面（`external: true`）。
2. **观察反馈升维与离散状态增量（`execution/browser`）**：
   - 主区域优先排序（`outlineBytes=3_200 / changeBytes=1_200 / readChars=12_000`）、`structureOf` 空壳折叠 + `ref=`、`OUTLINE_ROLES` 纳入 `alert`/`status`、7 语种登录识别 `100%`、`CANVAS_SHARE=0.35`。
   - 长页面自动附带 `viewport=y-y2/totalHeight px`，`act` 回执附带非秘密 `text changed:` 增量摘要；`changesBetween` 额外捕获取消/勾选等离散 ARIA 状态跃迁（`checked`/`expanded`/`selected`/`disabled`/`readonly`，经 `r10 → r10b` 消融剔除噪声 `textbox.value` 回显避免 +38% token 膨胀）；`matchesFor` 支持三档渐进模糊匹配。
3. **单 IPC 驱动加速 + React 同步输入 + 双窄端口（`browser-host-local`、`execution/browser`）**：
   - `probeElement()` 单次 `Runtime.callFunctionOn` 完成元素类型、视口 `elementFromPoint` 命中测试与遮挡自动居中（`-60%` CDP IPC，根治 `scrollY > 0` 假 `obscured`），`fill` 派发 `InputEvent('input', {inputType:'insertText'})` + `change` + `keyup` 兼容现代 React 受控输入框。
   - `@omne-harness/browser` 导出可选窄端口 `BrowserDecisionOracle`（零 Model 反向依赖，用于 `find` 零命中/歧义重排、`target(by:'name')` 歧义消解及页面注入筛选）；`@omne-harness/browser-host-local` 导出 `RawCdpAxTreeDecoder`（`createWasmCdpAxTreeDecoder` / `setRawCdpAxTreeDecoder`）直连 Chromium 原始 CDP 管道旁路。
4. **配套官方 `browser-use` Skill v3（`packages/skills/skill-host-local/skills/browser-use/SKILL.md`）**：
   - 非强制常驻（`irreplaceable: false`，零常驻税），消融证实对 `high` 推理档提供 `+2.5pp ~ +10.5pp` 战术增益。

---

## 3. 全景实测图表与三大行业基准对标

![OMNE Browser r10 x 6 模型在三套主流行业基准上的实测对比](../figures/fig8-external-3benchmarks-6models.svg)

![Wave 2 r09 vs Wave 1 r07 在反过拟合 Dataset v2.0 封存留出与 OOD 新鲜集上的 8 厂商配对对比](../figures/fig6-wave2-ood-holdout-fresh.svg)

![Wave 2 真宿主留出与 OOD 新鲜集、外轨 REAL v2 与 Mind2Web Fresh 及零拷贝 Rust 3.95x 实测总览](../figures/fig7-wave2-stage2-outer-decisions-rust.svg)

| 基准 / 轨道 | 公开头部 Harness 参照 | **OMNE (`r10`) 实测结果** | 胜负与下程主攻 |
| --- | --- | --- | --- |
| **REAL v2**（18 题·9 React 站） | Amazon Nova Act `52.7%` · Claude Opus 4 `41.1%`（v1 112 题） | **Opus 5.5 `58.3%` (7/12) · Sonnet 5.5 `55.6%` (10/18, 7/9 站) · Kimi K3 `33.3%`** | **领先公开榜第 1**；下程跑满全量 112–121 题钉死同分母榜首 |
| **WebVoyager**（15 真实活站） | `browser-control` (Fable 5) `99.2%` · `Browser Use` `89.1%` · `Agent-E` `73.2%` | **Sonnet 5.5 `66.7%` (非验证 `69.2%`, 5.2 轮, 0 拒绝) · MiniMax `40.0%` · Kimi `33.3%`** | 超越原版 WebVoyager (59.1%)；补代理 + 30 轮冲刺 `90%+` |
| **Odysseys2**（14 题·7 类） | `BrowserCode` (Astra `84.6%` / Opus 5.5 `71.2%`) · `Pi` (Luna max `71.9%`, 60min) | **Luna `10.6%` · MiniMax `9.6%` · DeepSeek `9.4%` · Opus `8.7%`**（14 轮无 Files，**0 造假归零**） | 暴露 14 轮 vs 60min 与 Files 缺口；Wave 4 补全栈长程对等直面 PK |
| **内轨 Dataset v2.0**（8 家 OOD） | Wave 1 `r07` 锚点 `81.8%` / 留出 `77.8%` / 新鲜 `80.6%` | **汇总 OOD `94.3% (+12.5pp better)` · Stage 2 留出 `92.6%` · 新鲜 `100.0% (36/36)` · 0 违规** | 按统计效力审计启动 Dataset v3.0 扩容（MDE `≤ 4.5pp`） |

返回 [课题入口](../README.md)。
