# 重开第八轮收口终验预先登记：锁定候选 `v8`（`f2b70ec374`）在封存留出集（View `2 / 5`）与全新 OOD 新鲜集（View `1 / 1`）上的全五档推理盲测

写定日期：2026-12-15（在解封 Dataset v8 留出集与运行全新 OOD 新鲜集之前写定；产品代码已冻结，盲测后不做任何代码回调）。

## 1. 被测双方与加密指纹锁定

- **基线（`mainline-v0`）**：最新联调轨道头未修改检出 `/Users/ec2-user/code/omne-harness-lite/.worktrees/otu-mainline-base`，提交 `117f4d4714`（26 个官方工具，原版 `params: {"type": "object"}` 与原版 `pi-ai-kimi` `{low:'low', medium:'high', high:'max'}` 映射）。
- **锁定候选（`v8`）**：工作树 `/Users/ec2-user/code/omne-harness-lite/.worktrees/otu-v7`，提交 `f2b70ec3741ae3e45ac258ecd3faec78a13b3f45`：
  - `apps/harness-server/config/tool-release.json` SHA-256：`6ed6e762163e4d0f2dfdafbd422b5e8d9250843451d25c05b6aeb3c5a76c7e69`
  - `v8-declarations.json`（`tool_lever.mjs dump` 线上声明，`65,003` B）SHA-256：`8db5f5b550561216742d04d945e9a41de77c73a41c7d0b55802528c01774b2fa`
  - 已通过四轮无锚定只读 `Explore`（`opus`）独立审计（151 处 `GENUINE_CONTRACT`、`0 OVERFIT`、`0 INJECTION_OR_LEAK`）与 `tool_lever.mjs check-literals`（`229` 段 `0` 违规）。

## 2. 评测矩阵与两套盲测切片

遵循[方法论文 3.2](../../protocol/README.md#32-判定规则) 与 [4.4](../../protocol/README.md#44-切片与留出)，在 **7 大官方模型家族**（`anthropic/claude-sonnet-5.5`、`openai/gpt-6.2-sol`、`google/gemini-4-neon`、`x-ai/grok-4.7`、`moonshotai/kimi-k3`、`deepseek/deepseek-v4.1-flash`、`minimax/minimax-m4`）× **全 5 档推理强度**（`low`、`medium`、`high`、`xhigh` 及线级直传 `max`，生产输出上限 `16,384` tokens）上一次性配对盲测：

1. **封存留出集 `bench-a.holdout`（记第 `2 / 5` 次读取，42 题）**：覆盖全部 26 个官方工具 × 7 语种（`zh, en, fr, ru, ar, ja, ko`），含 29 道基础留出题与 13 道 `hard-hold-*` 高难留出题（`27` 道 `non_degradation_guard` + `15` 道 `reasoning_climb`，每版 `42 × 7 × 5 = 1,470` 次调用，两版共 `2,940` 次）。
2. **全新分布外新鲜集 `bench-a.fresh`（记第 `1 / 1` 次读取，34 题）**：按「不重演旧模板、不平行翻译同一剧本、专打调优/留出未覆盖盲区」原则构造，覆盖全部 **26 个官方工具** × **7 种文本语言原生场景**（`zh` 6、`en` 8、`fr` 5、`ru` 4、`ar` 3、`ja` 4、`ko` 4），包含：
   - 4–5 条消息的多轮曲折历史与中途意图转向（如创建持久化终端后中途要求按精确 `{id, generation}` 关闭、启动工作流后中途紧急叫停）；
   - 此前未测的子命令与跨步语义边界（`Shell.create_session/close_session`、`Files.move` 带 `replace+expected_version`、`Tools.search(programmable=true)` 与 `pending/suspended` 禁盲重发、`TodoItems.list` 四字段对象游标续页、`Ask.ask` 单卡双问题批处理与 `Ask.form` `number/boolean/choices` 混合字段、`Skills` 外部无本地目录 Skill、`Calendar.next` 与 `coverage_insufficient` 诚实停手、`Schedules.promote/update`、`Jobs.show({})` 当前会话自查、`Sessions.search` 多词数组、`Agents.message` 带媒体引用与 `spawn` 省 `agent`、`Models.generate` 带首帧引用、`Goal.submit` 查验交卷、`Notifications` 同轮 `done+snooze`、`Canvas.take` 不删底层文件、`AppView.shot` `wait_for+wait_text`、`SwitchWorkspace` 下一步才生效禁同轮越界读、`OmneExtensionPoints.changes`、`OmneExtensions.configure`、`Loops` `unknown` 后调 `current` 核实、`DRB` 嵌套成员 `sub_drb/member.op`、`Screen` `notAuthorized` 权限指引停手、`Code.execute` 按 `path+input` 执行）。
   - `17` 道 `non_degradation_guard` + `17` 道 `reasoning_climb`（每版 `34 × 7 × 5 = 1,190` 次调用，两版共 `2,380` 次）。
3. **编译级运行时故障韧性配对复核（`dsh` 8 场景 × 7 家族 × `medium/high` 双档 = 每版 112 次，两版共 `224` 次）**：直接在最新主干 `mainline-v0`（`117f4d4714`）与 `v8`（`f2b70ec374`）真实编译产物上做配对比较。

## 3. 判定门槛与反过拟合判据

- **等价门槛**：事先设定 $\varepsilon = 0.02$（`2.0` 个百分点），家族聚类自助法重抽样（10,000 次）计算 `v8 − mainline-v0` 的 90% 与 95% 配对置信区间。
- **反过拟合黄金判据**：
  1. 在从未参与调优的 `bench-a.holdout`（View `2/5`）与全新构造的 `bench-a.fresh`（View `1/1`）上，全部 5 个推理档位（`low / medium / high / xhigh / max`）的 7 家族等权 `pass@1` 均显著优于 `mainline-v0`（95% CI 下界 $> 0$，判定 `better`），且分布外增益与调优集增益同量级、无泛化反转；
  2. 7 大模型家族在 `holdout` 与 `fresh` 五档均分上 **7 / 7 全部不退化**；
  3. 全五档最大回撤 $D_{\max}$ 与护栏回撤 $D_{\max}^{\text{guard}}$ 较基线收敛或保持低位，防御性探路率 $R_{\text{hedge}}$ 显著下降。
