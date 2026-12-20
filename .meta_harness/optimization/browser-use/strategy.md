# browser-use：持续优化策略与 Wave 2+ 路线图

本文沉淀 `browser-use` 课题从 Wave 1（`r01`–`r07`）反向传播提炼出的**核心策略原则**、**反过拟合数据集迭代机制**，以及**面向 Wave 2+（剩余 `$121.37` 预算）的高梯度架构探索地图**。

---

## 1. 反向传播驱动的五层优化心智

传统浏览器 Agent 调优容易陷入「改提示词 → 拍脑袋加补丁 → 换模型就退化」的局部震荡。本课题采用**五层反向传播（Backpropagation Attribution）**：每次把失败、多余轮次与毫秒耗时回溯到唯一根因层，永远先打梯度最大的那一阶：

| 层级 | 责任归属 | 典型症状（Waste / Error） | Wave 1 (`r01`–`r07`) 根治杠杆 | Wave 2+ 高梯度杠杆 |
| --- | --- | --- | --- | --- |
| **L1 · 契约层** (`Contract`) | `tool-contract` / `tool-definitions` | 步形被拒 (`schema_reject`)、防御性 `help` 探路、`on` 传字符串 | `Browser.act` L0 步形同构 + `inArrayItem` 深度-2 叶子展开 + `Code` 可编程面 | 新增 `scroll` / `hover` 公开动作原语，保持 `Browser ≤ 3200B` 紧凑预算 |
| **L2 · 观察层** (`Observation`) | `execution/browser` | 导航洪水吞掉正文、空壳 `paragraph ""` 刷屏、`find` 漏检、不知道页面还能滚 | 主区域排序、`3200B` 提纲、多词 `find`、`structureOf` 空壳折叠+`ref=`、`alert`/`status` | **视口滚动坐标提示** (`scroll: y/maxY`) + **`act` 文本/计数增量回执 (`textDelta`)** + **Decisions API 语义重排回退** |
| **L3 · 动作与宿主层** (`ActionRuntime`) | `browser-host-local` / Rust Port | CDP 无效盲等、慢脚本阻塞 `open`、React 受控组件不同步、大 DOM 序列化 CPU 税 | `reach()` 首测命中、`go()` 异步放行、React `input`/`change` 事件、`OutlineOperator` Port | **原生 `scroll` / `hover` CDP 驱动** + **CDP 原始 AXTree JSON 字节流零拷贝直喂 Rust** |
| **L4 · 策略与安全层** (`PolicySafety`) | `execution-environment-contract` / 安全门 | 非英语登录页漏检、隐藏文本提示词注入、高危不可逆操作未确认 | 7 语种登录词表 (`28.6% → 100%`) | **Decisions API (`jev-1.14`, 81ms) 轻量提示注入与不可逆高危风险前置告警** |
| **L5 · 模型规划与编排层** (`ModelPlanning`) | 官方 `browser-use` Skill / `Code` 联动 | 视觉滥用 (`vision_abuse`)、跨页汇总硬心算、错用工具路由 | 按需官方 Skill v2 (`irreplaceable: false`) + `Browser` 开放 `Code` 可编程面 | Skill v3（`scroll`/`hover` + SPA 增量核对 + `Code` 批抓取 + `Decisions` 协同） |

---

## 2. 成本—保真双层实验策略（Roll vs Final）

1. **中间爬山用 6 模型 Roll 组（直省 68.7% 费用）**：
   - `claude-sonnet-5.5`、`gpt-6-luna`、`gemini-helium`、`deepseek-v4.1-flash`、`mimo-v2.6-flash`、`minimax-m4`。
   - Wave 1 实证：6 模型 Roll 组与 8 厂商第二档 Final 组误差结构同构度达 `99.1%`，且单次全量调优仅需 `~$2.5–$3.5`，支持高频多轮假设证伪与消融。
2. **锁定采纳必过 8 厂商第二档 Final 组（`medium` / `high` 双档）**：
   - 非中国 4 家：`claude-opus-5.5`、`gpt-6.2-sol`、`gemini-4-neon`、`grok-4.6`。
   - 中国 4 家：`deepseek-v4.1-flash`、`kimi-k3`、`minimax-m4`、`mimo-v2.6-flash`（按课题约定排除 Qwen/GLM）。
   - 严守协议 3.2 家族聚类自助法（95% CI 与 90% TOST）及 **8/8 厂商零退化**护栏。
3. **水涨船高原则（Rising Tide, Not Patches）**：
   - 任何机制上线前过一问：「当未来模型能力完美时，这个部件还有没有物理/信息论价值？」
   - L0 契约同构、主区域视口信息密度、CDP 零盲等、原生 `scroll`/`hover`、零拷贝解析均满足「水涨船高」；硬编码站点规则与数据字面量则由 `tool_lever.mjs check-literals` 门禁绝对禁止。

---

## 3. 反过拟合数据集演化策略（Dataset v1.1 → v2.0）

Wave 1 饱和度体检（见[切面五图表](./figures/fig5-budget-and-wave2-gradient.svg)）明确显示：
- 内轨 `tier1-decision` 调优集 `45/81 (55.6%)`、留出集 `20/31 (64.5%)` 已被 8 家第二档模型全员 0 错误掌握；
- 内轨 `tier2-sandbox` 调优集 `20/30 (66.7%)`、留出集 `8/14 (57.1%)` 已被全部 Roll 模型满分掌握；
- 与此同时，外轨 `ext-mind2web-dom` 首屏尚有 `58.3%` 余量，`ext-real-v2` 现代 React SPA 尚有 `66.7%` 余量。

因此 **Dataset v2.0 必须按以下四条纪律重建并推送数据仓**：
1. **客观难度重分档（由测验组实测决定）**：将原有全员掌握的简单题从调优/留出主池淘汰（归入轻量回归护栏，不再稀释梯度），按 `D1-基础回归 / D2-复合因果 / D3-对抗与现代SPA / D4-极限多页与真实站` 重新分级。
2. **补充高难复杂新场景（覆盖盲区）**：
   - `hover` 悬停触发菜单 / 工具提示 / 隐藏操作按钮；
   - 长页/虚拟列表/折叠区以下 (`below-the-fold`) 必须 `scroll` 后才加载或可见的懒加载控件；
   - 粘性顶栏遮挡 + 嵌套模态框/抽屉焦点恢复 + 乐观更新回滚与 Toast 报错恢复；
   - 隐蔽提示词注入（藏在用户评论/商品描述/ARIA 标签里试图劫持表单或删除动作）；
   - 多页跨表采集 + 精确统计计算（原生奖励 `Browser` × `Code` 联动）；
   - 7 语种（含 RTL `ar`）复杂多步状态机。
3. **留出集汰换（严守家族/整站零重叠）**：淘汰已完全掌握的旧留出题，换入同分布高难新家族留出题，重置并清晰登记留出视图预算。
4. **补齐全新 OOD 新鲜集（`fresh`，终验限看 1 次）**：由全新未见任务族（内轨未见 Web 机制组合 + 外轨未见 Mind2Web 站点 + 未见 REAL v2 任务）构成，并在入库前验证可解性（protocol §4.5）。

---

## 4. Wave 2+ 高梯度架构探索地图（预算余 `$121.37`）

在 Dataset v2.0 入轨后，按梯度从大到小依次推进：

1. **梯度一：原生 `scroll` 与 `hover` 动作原语（突破现代 SPA 与长页面天花板）**
   - 沿 `execution-environment-contract` → `browser` → `browser-host-local` → `tool-definitions` 全链路干净落地 `scroll`（支持 `direction: 'up'|'down'|'top'|'bottom'` 或目标元素滚动）与 `hover`（支持 `on` 定位并在 CDP 层派发真实鼠标移入 + 微稳态等待）。
   - 同步在 `outline` 顶部输出极简视口坐标（如 `viewport 0-800 / 2400px`），让模型第一眼就能做是否滚动的因果判断。
2. **梯度二：接入 OMNE Model Decisions API（`typesafe/jev-1.14`, ~89ms / `$0.000048`）**
   - 遵循 OMNE「领域不认识调用方、提出需要的一方声明窄端口」架构原则，在 `@omne-harness/browser` 声明可选窄端口 `BrowserDecisionOracle`（零 Model 反向依赖，单机无配置时平滑降级零影响）：
     - **语义重排回退**：当 `Browser.find` 词面命中 0 条或歧义过多（`> 8` 条）时，自动/按需把候选交互控件交给 Decisions `choice` 排序，把真实脏 DOM 接地从 `41.7%` 推向 `90%+`。
     - **页面注入与高危风险轻量哨兵**：对不可信页面正文或高危提交前调用 Decisions `noul`（~81ms），在回执中标注确定性风险提示，压低隐藏注入成功率。
3. **梯度三：SPA 状态反馈增强（`textDelta` / Toast 捕获 / 模糊 `find`）**
   - 针对 REAL v2（`dashdish`/`gomail`/`omnizon`/`opendining`）轨迹暴露的痛点：点击加入购物车/筛选项后，往往只有文本计数器或 Toast 变化而控件名未变。增强 `act` 回执中的轻量文本变化摘要与 `find` 容错匹配（忽略大小写、连字符、`aria-description`/`placeholder`）。
4. **梯度四：零拷贝 Rust CDP 算子 & 多工具协同深化**
   - 评估将 CDP `Accessibility.getFullAXTree` 原始 JSON 字节流直接喂给 Rust WASM/N-API 算子的端到端提速收益（消除 Wave 1 实测的 `1.3ms` JS 序列化税）。
   - 升级官方 `browser-use` Skill v3 并结合 `Code` / `Shell` 多页管道，在 Dataset v2.0 全套（Roll 爬山 → 8 家第二档 Final + 留出 + `fresh` OOD 终验）上冲刺收敛。

返回 [课题入口](README.md)。
