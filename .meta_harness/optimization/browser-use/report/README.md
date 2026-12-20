# browser-use：技术报告（当前生效版本 Wave 4 `r11`）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本（`r11`）**。
- **第一版正式顶会论文（v1.0，ICML 2027 / NeurIPS / COLM 标准）**：[Contract-Isomorphic Browser Execution](../papers/contract-isomorphic-browser-execution-conference-paper/README.md)
- **实时对标看板（Wave 4 全量 120 题 REAL v2 + 公开 Harness 榜单）**：[omne-browser-live-board.html](assets/omne-browser-live-board.html)
- **Wave 2 / Wave 1 分阶段方法论文**：[Wave 2 论文](../papers/scroll-hover-decisions-and-zero-copy-acceleration/README.md) · [Wave 1 论文](../papers/contract-isomorphism-and-causal-batching/README.md) · [策略页](../strategy.md)

---

## 1. 四项核心结论（覆盖全四程 `$360.89 / $400.00` 实付与 `879` 条外部轨迹存证）

- **Wave 4 全量 120 题官方 REAL v2 同规模压制公开榜第 1 名**：在全部 120 道官方 Python 确定性判分 REAL v2 任务上（4 模型 `467` 条轨迹，含 10 题上游 Vercel 404 的 `Zilloft` 均严格计失败），`OMNE r11 + Claude Sonnet 5.5` 达 **`54.2%`（`65/120`，CI `[45.3%, 62.8%]`）**、**10 个活站 `59.1%`（`65/110`，10/10 活站全部破零）**；`Claude Opus 5.5` 达 **`54.1%`（`60/111`） / 10 活站 `59.4%`（`60/101`）**——双双超越 REAL 官方公开榜第 1 名 `Amazon Nova Act (52.7%)` 与 `Claude Opus 4 (41.1%)`。超低成本 `GPT-6 Luna`（全集仅 `$0.80`）达 `37.6%` 活站、`DeepSeek V4.1-F`（`$1.14`）达 `33.6%` 活站，直追 `OpenAI o3 (34.8%)` 并远超 `DeepSeek V3 (19.6%)`。
- **WebVoyager 60 题零挑题实测 & Odysseys2 28 轮+`Files` 跃升 `2.1×–5.6×`**：WebVoyager 60 题分层全测（15 活站 × 4 题，`Sonnet 5.5`，无代理裸机）达 `40.0%`（`24/60`，`Cambridge Dictionary` 与 `Coursera` 双双 `4/4` 满分）；Odysseys2 将轮次由 `14 → 28` 并补齐 `Files.write` 与 `Code.Web`、修复 8192-tok Judge 截断后，`GPT-6 Luna` 从 `10.6% → 22.0%`（**`2.1×`**，单题最高 `70%`），`Sonnet 5.5` 从 `2.9% → 16.3%`（**`5.6×`**，100% 判分完整、0 造假归零）。
- **内轨双版本反过拟合与原生零拷贝加速全面领先**：Dataset v1.1 留出 `+35.5pp`（`56.9% → 92.3%`）；反过拟合 Dataset v2.0 8 厂商汇总 OOD（1,008 对）再升 `+12.5pp`（`81.8% → 94.3%`，32/32 格全正、0 违规），Stage 2 OOD 新鲜集 `36/36 (100%)`；单 IPC `probeElement()` 压降 10 步 `act` `-45.2%`（`1,173ms → 643ms`），活体 87KB Rust WASM CDP 旁路 100% 等价（10k 离线 `3.95×`），Wave 4 新增自定义 ARIA `combobox`/`listbox` `select` 泛化直接解开 `staynb`/`opendining` 下拉框难题。
- **全部 879 条外部轨迹可核验归档**：Wave 3 `306` 条（`bb13c8f`）+ Wave 4 `573` 条（`sha256:78bb8835f698d387`）均完整归档至私有数据仓 `nemori-ai/omne-harness-benchmarks/browser-use/external-trajectories/`。

![Wave 4 全量 120 题 REAL v2 与公开 REAL 榜单实测对比](../figures/fig9-wave4-real120-fullscale.svg)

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
