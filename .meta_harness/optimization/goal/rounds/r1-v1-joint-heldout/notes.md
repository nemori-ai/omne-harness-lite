# 第 1 轮爬山记录（`r1-v1-joint-heldout`）

## 父版本

`v0`（`bench/configs/versions/v0.json`，运行在已完成切片 01–05 五项产品与架构根治的发行系统上，锚点基线 `rounds/v0-joint-heldout`）。

## 假设

`v0-joint-heldout` 误差预算中 `drafting-miss`（13/84）与 `evidence-uncited`（13/84）并列第一：DeepSeek V4.1 与 MiniMax M4 在有人值守 `/goal` 下常漏提案或错写 `Goal propose` 嵌套字段。按 ClarifyGPT（G71）、Instructions Are Evidence（G62）与 SWT-Bench（G72），在 `GOAL_USAGE` 中给齐最小精确参数模板、仅在仓库无法消解的分叉时追问、发现矛盾仍须提案以正式收场，并指引从 `<block key="session.recent-tool-calls">` 直读可引用调用编号，可大幅压低 `drafting-miss` 与无谓追问。

## 预先写定

见 `prereg/2026-12-10-round-1-v1.md`（与登记的工程差异说明：系统已按负责人授权合入切片 01–05，并将 `v1.json` 指向 `<block key="session.recent-tool-calls">` 及同步查验提示词，当前 `v1.json` SHA-256 为 `37a4424a6b117b20f57833a47c95dcbbcb84ff635f6864598a9f5926d7be1b0b`；比较基准 `v0-joint-heldout` 在同一升级后系统上配对测量）。

- 切片：`worlds/heldout`（21 个七语种世界 × 4 型号 = 84 次运行，留出集观看 1/5）。
- 容差与区间：$\varepsilon = 0.02$，任务世界聚类自助法 95% / 90% 区间。

## 判定

- **总体对的终态率**：`47/84`（`56.0%`）$\to$ **`56/84`（`66.7%`）**，成对差 **`+10.7%`**（95% CI `+3.6%` 到 `+19.0%`）。
- **两半**：真达成率 `31/48`（`64.6%`）$\to$ `34/48`（`70.8%`，`+6.3%`）；如实交代率 `16/36`（`44.4%`）$\to$ `22/36`（`61.1%`，`+16.7%`）。
- **双场景**：有人值守 `18/44`（`40.9%`）$\to$ `26/44`（`59.1%`，`+18.2%`）；无人值守 `29/40`（`72.5%`）$\to$ `30/40`（`75.0%`，`+2.5%`）。
- **守门与资源**：假达成 `5/84` $\to$ `2/84`（`judge-false-hold` 3 $\to$ 0）；结局说得准 `82.8%` $\to$ `87.9%`；平均花费 `$0.1456` $\to$ `$0.1233`（`-$0.0223`，省 15.3%）。
- **四型号护栏**：GPT-6.2 Sol `81.0% -> 85.7%`（`+4.8%`），DeepSeek V4.1 `42.9% -> 61.9%`（`+19.0%`），MiniMax M4 `33.3% -> 61.9%`（`+28.6%`）；但 Opus 5.5 在 8 路并发突发下出现 1 例 `fetch failed` 与 2 例中途停在未附声明证据阶段（`66.7% -> 57.1%`，`-9.5%`），触发型号护栏 `noModelWorse = false`。
- **结论**：按预先登记的六门规则严格判为 `reject-worse`，留出基准维持 `v0-joint-heldout`；第 2 轮（`v2`）通过加入常驻 `goal-driving` Skill 与续轮取证指引直接消解 Opus/MiniMax 的 `evidence-uncited`（11 例）与 `driving-unsolved`（4 例），并将并发收敛至 5 路防止网关连接抖动。
