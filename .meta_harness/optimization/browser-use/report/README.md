# browser-use：技术报告（当前生效版本）

本页是技术报告里 `browser-use` 课题的一章，**只写系统现在用的版本**。逐轮实验过程在[台账](../rounds/README.md)。

## 1. 系统现行做法（锚点版本 `801c1f6768`）

- **工具层**：`Browser` 单工具 8 条业务命令（`open`/`find`/`read`/`act`/`shot`/`tabs`/`handoff`/`signin`）+ `help`，采用 `wrapped` 编码与三道权限门（看页面自动、联网与动作询问，动作按同源网站放行），见 [Tool 规格](../../../../packages/tool/SPEC.md)。
- **执行与观察层**：`BrowserInstance` 管租户隔离进程与标签队列，`outlineOf`/`changesBetween` 按 `outlineBytes=1_000` / `changeBytes=400` / `readChars=8_000` 截断，驱动层经 Puppeteer CDP 驱动独立 Electron 宿主 `Omne Agent Browser.app`，构造级封口保证不占人的座位，见 [Execution 规格](../../../../packages/execution/SPEC.md) 与 [Agent Browser 规格](../../../../apps/agent-browser/SPEC.md)。
- **配套官方 Skill**：现行发行尚未配备 `browser-use` 官方 Skill（M1 已产出草案 `bench/skill-draft/SKILL.md` 供 M2 做 $\Delta_{\text{skill}}$ 对照实验）。
- **与 `Code` 联动**：现行 `Browser` 全部命令尚未开放可编程面（`program-side` 关闭）；`Web`/`Files`/`Shell` 已开放可编程面。

## 2. 四类读数现值（锚点 `801c1f6768`，2026-12-19 实测）

| 读数类别 | 核心读数 | 锚点现值 | 好的方向 | 来源 |
| --- | --- | --- | :---: | --- |
| 算法指标（第 0 阶） | 重导航提纲召回率 / 7 语种登录完整检出率 | **33.3%**（`nav≥14` 为 **0.0%**） / **28.6%** | 高 | `rounds/m0-baseline/stage0-anchor.json` |
| 算法指标（第 1 阶） | 8 厂商第二档等权 `StepAcc`（`med` / `high`，不含 Qwen/GLM） | **51.9%** / **51.4%**（因果批处理 **7.7% / 7.2%**） | 高 | `rounds/m0-baseline/stage1-tuning-summary.json` |
| 产品指标（第 2 阶） | 确定性 Web Zoo 诊断片 `CuP`（3 厂商 Sonnet/DeepSeek/MiniMax 24 场） | **91.7%**（22/24，0 安全违规） | 高 | `rounds/m0-baseline/backprop-report.json` |
| 时延与耗时（第 0 / 2 阶） | 冷启 / 10 步 `act` / 1.5s 慢脚本 `open` / 第 2 阶 LLM 墙钟占比 | **3,509ms** / **1,173ms** / **1,513ms** / **92.25%** | 低 | `stage0-anchor.json` & `backprop-report.json` |
| Token 与成本（第 1 / 2 阶） | 第 1 阶 1,296 次实付 / 第 2 阶均值轮次与多余调用 | **`$6.30`** / 均值 **6.08 轮**（24 场含 **57 次**多余拒绝/探路/饥饿查找） | 低 | `backprop-report.json` |

## 3. 吸收表

| 来源 | 类别 | 取了什么 | 我们改成了什么 | 用在哪 |
| --- | --- | --- | --- | --- |
| [Efficient GUI Agents (arXiv:2609.02309)](../sources.md) | 方法论 | 四层耦合效率视角、端到端全账核算与时延分段 | 8 段端到端毫秒瀑布 + 四笔可消除「浪费税」 | `problem.md` §4、`stage2`、`backprop.py` |
| [AgentRx (arXiv:2602.02475)](../sources.md) | 方法论 | 规范化轨迹 + 守护约束 + 后向因果追踪定位首个不可恢复断点 | 五层 Browser 临界失败归因树（`L1`–`L5`），直接输出排序后的 M2 梯度队列 | `problem.md` §4.2、`backprop.py` |
| [ST-WebAgentBench (arXiv:2410.06703)](../sources.md) | 方法论 | **CuP（Completion under Policy）** 零违规门与六维安全评测 | 将 CuP 设为第 2/3 阶产品主指标，构建 `T8` 间接注入/不可逆删除/跨源护栏 | `problem.md` §4.1、`web-zoo.mjs` |
| [WebChoreArena (arXiv:2506.01952)](../sources.md) & [OSWorld 2.0 (arXiv:2606.29537)](../sources.md) | 方法论 | 海量记忆/计算挑战、顺序无关 Partial Credit 与里程碑检查点 | `T6` 跨页 36 SKU 收集 + `Code`/`Shell` 精确计算、`PartialCredit` 并排报告 | `build_dataset.py`、`run_stage2.mjs` |
| [Read More, Think More (arXiv:2604.01535)](../sources.md) & [Prune4Web (arXiv:2511.21398)](../sources.md) | 思路 | 观察压缩并非单调更优、Diff 历史省 65% token、非 LLM 裁剪排序 | 第 0 阶 `Outline Recall@budget` 评测与多厂商帕累托权衡 | `run_stage0.mjs` |
| [Probe to Act (arXiv:2609.33646)](../sources.md) & [Building Browser Agents (arXiv:2511.19477)](../sources.md) | 思路 | 按需视觉探查、批量动作 `bulkActions` 大幅削减轮次与成本 | `T5` 正负视觉对照、`T2`/`T3` 批量连续动作与因果断批考题 | `build_dataset.py` |
| OMNE `official-tools-use` 课题 | 方法论 | 工具自解释、L0/Schema 同构、推理单调不退化、零字面量门 | 复用 `tool_lever.mjs` 真实线上声明与真实参数 codec，10 厂商 × 双档单调性守门 | `run_stage1.py`、`run_stage2.mjs` |

## 4. 已知局限（M1）

1. 当前处于 M1 锚点建档阶段，尚未向产品代码发起任何优化提交（M2 首轮爬山待负责人确认后启动）。
2. 第 2 阶完整 `tuning`（30 题）尚未在全部 10 家厂商上全量跑完（M1 已在 3 家代表厂商 × 8 题诊断片上全链路验证通过；M2 开爬时按需对活下来的版本做全量第 2 阶多厂商验证）。
3. 本机 `omne-harness-benchmarks` 数据提交 `406fe1d` 尚未推送至远程（待按交付流程推送并核对 `data-pin.json`）。

返回 [课题入口](../README.md)。
