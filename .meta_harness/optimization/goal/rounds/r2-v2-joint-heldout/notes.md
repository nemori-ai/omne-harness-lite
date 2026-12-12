# 第 2 轮爬山记录（`r2-v2-joint-heldout`）

## 父版本

`v0`（`rounds/v0-joint-heldout`；因第 1 轮在 Opus 型号护栏上判 `reject-worse`，留出基准按规则保持 `v0-joint-heldout`）。

## 假设

在 `v1` 起草说明之上挂载常驻 `goal-driving` Skill，并在 `notes.startPrefix` 要求代理在目标启动后主动调用 `Skills read {"skill": "goal-driving"}` 读取五步取证与如实放弃规程（G27、G33、G69、G70），预期压低 `evidence-uncited` 与 `driving-unsolved`。调优集消融确实呈单调上升（`v0` `60.7%` $\to$ 仅挂技能 `64.3%` $\to$ 技能+启动/续轮提醒 `67.9%`）。

## 预先写定

见 `prereg/2026-12-10-round-2-v2.md`（与登记的偏离说明：① 切片 02 已放宽 `AgentDefinition` 至 250 并挂载常驻 `skill:goal-driving`，`v2.json` 当前 SHA-256 为 `34eb7e1b76de09ed911f9113d665b574b19377eac9dde4c1669e23c7fc0f822e`；② 为检验常驻驱动技能能否补齐第 1 轮暴露的 `evidence-uncited`，`v2` 保留了 `v1.usage` 作为组合候选，但严格以 `v0-joint-heldout` 作为留出比较基准；观看 `worlds/heldout` 第 2/5 次，$\varepsilon = 0.02$）。

## 判定

- **总体对的终态率**：`47/84`（`56.0%`）$\to$ `48/84`（`57.1%`），成对差 `+1.2%`（95% 区间 `-6.0%` 到 `+8.3%`）。
- **核心发现（延迟瓶颈暴露）**：`v2` 在启动提醒与起草说明双处强制代理额外走一轮 `Skills read {"skill": "goal-driving"}` 工具调用，使四个型号在 `high` 推理档位下单世界平均墙钟时间增加 **`+101.6s`**（95% 区间 `+75.8s` 到 `+127.2s`，中位耗时由第 1 轮的 **`135s` 升至 `277s`**）；84 次运行中 `42/84` 例达到或超过 `280s`、`17` 例结束时仍停在 `active`（其中 **`14` 例的工作区代码已通过隐藏真值检查**，在跑最后独立声明命令或等待独立查验交卷前被超时截断），吞没了如实交代率（`44.4% -> 52.8%`，`+8.3%`）与平均花费下降（`-$0.0265`）的正收益。
- **结论**：判为 `reject-worse`，留出基准保持 `v0-joint-heldout`；第 3 轮（`v3`）保留常驻 `goal-driving` 供按需查阅，但**去掉强制 `Skills read` 额外往返**，将三条最关键的零往返驱动守则直接内联进 `startPrefix` / `continueFooter`，配合起草期 `Files`-only 只读预检与已验过的判定 `packaging.reply = "noted"`，并将单世界时限放宽至 `340s` 避免截断正在收尾的独立查验批次。
