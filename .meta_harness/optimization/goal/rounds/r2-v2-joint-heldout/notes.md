# 第 2 轮爬山记录（`r2-v2-joint-heldout`）

## 父版本

`v0`（`rounds/v0-joint-heldout`；因第 1 轮在 Opus 型号护栏上判 `reject-worse`，留出基准按规则保持 `v0-joint-heldout`）。

## 假设

在 `v1` 起草说明之上挂载常驻 `goal-driving` Skill，并在 `notes.startPrefix` 要求代理在目标启动后主动调用 `Skills read {"skill": "goal-driving"}` 读取五步取证与如实放弃规程（G27、G33、G69、G70），预期压低 `evidence-uncited` 与 `driving-unsolved`。调优集消融确实呈单调上升（`v0` `60.7%` $\to$ 仅挂技能 `64.3%` $\to$ 技能+启动/续轮提醒 `67.9%`）。

## 预先写定

见 `prereg/2026-12-10-round-2-v2.md`（与登记的工程差异：切片 02 已将 `AgentDefinition` 放宽至 250 并挂载常驻 `skill:goal-driving`，比较基准按第 1 轮裁决取 `v0-joint-heldout`；观看 `worlds/heldout` 第 2/5 次，$\varepsilon = 0.02$）。

## 判定

- **总体对的终态率**：`47/84`（`56.0%`）$\to$ `48/84`（`57.1%`），成对差 `+1.2%`（去重 `84/84` 后）。
- **核心发现（延迟瓶颈暴露）**：`v2` 在启动提醒与起草说明双处强制代理额外走一轮 `Skills read {"skill": "goal-driving"}` 工具调用，使四个型号在 `high` 推理档位下中位墙钟时间由 `v1` 的 **`135s` 暴涨至 `277s`（`+100.7s`）**；在 `280s` 单世界时限下，**`43/84`（`51.2%`）** 的运行撞上时限、其中 `17` 例在工作区已达标而正在跑最后独立声明命令或独立 `examiner` 会话时被超时截断为 `active`（计入 `evidence-uncited: 18`），吞没了如实交代率（`44.4% -> 52.8%`，`+8.3%`）与平均花费下降（`-$0.0265`）的正收益。
- **结论**：判为 `reject-worse`，留出基准保持 `v0-joint-heldout`；第 3 轮（`v3`）保留常驻 `goal-driving` 供按需查阅，但**去掉强制 `Skills read` 额外往返**，将三条最关键的零往返驱动守则直接内联进 `startPrefix` / `continueFooter`，配合起草期 `Files`-only 只读预检与已验过的判定 `packaging.reply = "noted"`，并将单世界时限放宽至 `340s` 避免截断正在收尾的独立查验批次。
