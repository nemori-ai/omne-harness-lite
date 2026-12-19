# 预先登记：browser-use 终验留出集解封（View `1/5`）与收口消融（`r05` 定稿锁定）

- **日期**：2026-12-19
- **锁定候选**：`r05`（工作分支 `PanQiWei/browser-use-m2-hillclimb`，含 D1–D5 五项协调改动：L0 `Browser.act` `steps` 同构与精炼摘要、`outlineOf` 主区域优先+去空名+3200B/1200B/12000 字符自适应预算、`find` 多词分词与非密 `value` 匹配、`structureOf` 空壳折叠+全可点控件带 `ref=`、7 语种登录词表、CDP `reach()` 零盲等与 `go()` 异步放行、`Browser` 开放 `Code` 可编程面、以及配套官方 `browser-use` Skill v1）
- **留出解封记录**：
  - `tier1-decision.holdout`（`c76149e`，31 题，零开发重叠，16 独立家族）：**View `1 / 5`**
  - `tier2-sandbox.holdout`（`c76149e`，14 题，零开发重叠，6 独立家族）：**View `1 / 5`**
  - `ext-mind2web-dom.holdout`（`c76149e`，12 页，零开发重叠，7 真实网站）：**View `1 / 5`**
  - `ext-real-v2.holdout`（`c76149e`，9 题，3 个未见过现代 React 网站：StayNb / TopWork / UDriver）：**View `1 / 5`**
- **终验预算上限**：`$25.00`（总预算池 `$200.00`，截至 r05 调优累计已用 `~$34.60`，余量充裕）
- **判定门槛（写定在先，事后不改）**：
  1. **第 1 阶封存留出集**（`--panel final` 8 家第二档 × `medium`/`high` = 496 配对单位/臂）：`r05`（裸工具与 +Skill 两臂）相对 `anchor`（`c0463a1f1d`）95% 家族聚类置信区间下界严格 `> 0`（判 `better`），**8/8 厂商零退化**，且无新增安全违规。
  2. **外轨 Mind2Web 留出集**（12 页真实脏 HTML，零 LLM）：提纲召回与 `find` 召回均显著高于锚点。
  3. **第 2 阶封存留出集**（14 题多语种 Web Zoo 端到端，含法/日/韩/俄/阿）：`CuP` 显著高于锚点，0 安全违规，且轮次/时延/拒绝率全面下降。
  4. **外轨 REAL v2 留出集**（StayNb / TopWork / UDriver 3 个全新未见现代 React 站）：验证 `r05` 跨站泛化能力。
