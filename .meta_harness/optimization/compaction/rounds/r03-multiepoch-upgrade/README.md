# r03-multiepoch-upgrade：`K ≥ 10` 次连续压缩无损定义、三墙率失真 $K_{\max}$ 模型、自适应 Session Handoff 与本机脱敏多轮集 v3（2026-12-16）

本页记录应负责人要求对 `compaction` 课题实施的系统性升级：告别「单次压缩假设」，建立「单会话连续压缩至少 10 次无损 + 退化越界后经 `Session` 领域业务服务自适应交接形成无限流」的完整问题定义、闭式信息论上界、评测指标体系与第三版超长多轮真实数据集（Dataset v3）。预先登记见 [prereg/r03-multiepoch.md](../../prereg/r03-multiepoch.md)，理论模型与第 0 阶多轮回放数据原件在 [stage0-kmax-summary.json](stage0-kmax-summary.json)。

## 1. 四项系统性升级要点

1. **问题定义与「`K ≥ 10` 无损」操作化判据（[problem.md](../../problem.md)）**：
   - 将课题目标从单次压缩升级为单会话经历 $K \ge 10$ 次链式压缩（累计跨度 800 万至千万级 token）后的**业务行为无损**：（a）10 轮退化斜率 $\beta_{10} = (Q(10) - Q(1))/9 \ge -\varepsilon_{10}/9$（累计退化 $\le \varepsilon_{10} = 5\%$）；（b）早期（Epoch 1–2）立下且未废止的全局红线留存率不衰减、用户重述率 `= 0%`、多轮改口准确认准最新态；（c）已完成动作零重做、已排除死路零重踩；（d）全部 $1..K$ 轮压后活跃历史恒 `< 15% W` 且查回成本不发散。
2. **闭式三墙率失真 / 条件熵增模型与安全压缩次数上限 $K_{\max}(\pi, W, \varepsilon)$（[bench/eval/entropy_theory.py](../../bench/eval/entropy_theory.py)）**：
   - 联立 **链式重摘要信道衰减墙 $K_{\text{DPI}}$**（主导每次调 LLM 重写散文摘要的 `anchor`、`tool-evict`）、**热区容量饱和墙 $K_{\text{cap}}$**（主导状态折叠率 $\mu_\pi$ 较低的原样累加方案）与 **冷库同名多版本检索冲突墙 $K_{\text{retr}}$**，给出任意策略 $\pi$ 在窗口 $W$ 下的闭式安全上限 $K_{\max} = \min(K_{\text{DPI}}, K_{\text{cap}}, K_{\text{retr}})$：
     - 百万窗口下（$\varepsilon = 5\%$）：`anchor` $K_{\max} = 0$，`tool-evict`（LLM 重摘要）$K_{\max} = 1$，`obs-mask` $K_{\max} = 2$，未折叠的 `r5a` 理论 $K_{\text{cap}} = 4$（实测结构无损包络均值 $\hat{K} \approx 6.8\text{–}7.6$ 轮，仍不足以保证所有千万级轨迹撑满 10 轮不裁减高优状态），而将已覆盖旧状态折叠下沉（$\mu \ge 0.82$）的目标形态可将 $K_{\max}$ 推至 **$14$ 次**（跨过 `K ≥ 10` 门槛）。
3. **内核级 `Session` 领域业务服务自适应交接（`Session Handoff`）无限流机制**：
   - 严格守住单向源码依赖（`Session → Agent → Context/Compaction`），**绝不调用外围 `Agents.dispatch` 工具**；
   - 内层 `Compaction` 服务运行无裁判在线传感器 `evaluate_online_handoff_sensor`（监测热区不可压核饱和比、高优状态被迫驱逐率、冷库文件/符号多版本冲突熵与近期查回空转率）；当估计失真 $\hat{D}(k+1) > \varepsilon$ 时返回封闭结局 `handoff-advised + CompactionBaton`，由最外层的 **`Session` 领域业务服务**以原生 `relation: { kind: 'handoff', origin }` 原子创建后继主会话（继承 `AgentDefinition`、环、模型、工作区/DRB 与三轴模式，重置窗口为干净前缀，同时保留同租户 `origin_chain` 跨代冷日志只读穿透）。
4. **本机真实 Claude Code 多次压缩与多会话接续集扩充（Dataset v3，钉扎 `omne-harness-benchmarks@f2fbdd3899`）**：
   - 由 [bench/local_cc_sessions.py](../../bench/local_cc_sessions.py) 从本机 511 个真实长程研发与研究会话中提取并重组 **24 条百万至千万级连续轨迹 `claude-code-multiepoch`**（单条 `1.01M`–`12.65M` `o200k_base` token，含 **17 条单会话超长轨迹**与 **7 条跨 2 至 5 个会话的真实接续 Handoff 链**），彻底剥离顶层以及 `tool` 输出载荷内嵌的原宿主历史压缩摘要与私有 `thinking` 块；
   - 执行密钥、令牌、JWT、代理端口凭据、内部空间域名与 UID、个人邮箱、本地用户主目录、临时路径及全部裸用户名与分支前缀标识的带盐确定性脱敏（共执行 261,698 处规范化替换），通过独立正则审计 **0 泄漏命中**，并配齐 **152 道**跨阶段逐字引文校验的里程碑探针；
   - 同一任务工作线归并入同一 `family`，零跨片工作线串线；原 1,326 条切片归属 100% 单调保持，新 24 条按家族分层切入 `tuning`（17 条）与 `holdout`（7 条），全集扩至 **1,350 条**，`load_check.py` 三切片离线核验全过。

## 2. 第 0 阶多轮链式压缩（最高 39 轮，仅限 `tuning` 切片零触碰 `holdout`）回放与传感器标定（200 单元，$0.00）

严格只加载 `tuning` 切片全部 **20 条 `≥1.0M` token 超长轨迹** × 2 种代表窗口（100 万窗口 `deepseek-v4.1-flash` 与 50 万窗口 `grok-4.7`）× 5 支策略臂（共 **200 单元**）运行产品真实 `judgeCompaction` 链式回放（顺手抓出并修复了异步并行工具调用配对合并后 `retained` 未按 `active_pos` 重排导致多轮下 `retained-order` 被拒的隐患，修复后 **200/200 单元 0 规划拒绝**）：

| 策略臂 × 型号窗口 | `tuning` 轨迹数 | `≥10` 轮轨迹数 | 单题最高压缩轮数 | `judgeCompaction` 失败数 | 全轮次 `<15% W` 合格率 | `≥10` 轮子集内生无损安全轮数均值 $\hat{K}$ | 自适应 `Session Handoff` 触发总次数 |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `anchor` × DeepSeek (1.0M) | 20 | 4 | 18 轮 | **0** | 10.0%（`≥10` 轮 **0.0%**） | **0.0 轮** | 0 |
| `anchor` × Grok 4.7 (500K) | 20 | 11 | **39 轮** | **0** | 10.0%（`≥10` 轮 **0.0%**） | **0.0 轮** | 0 |
| `obs-mask-pointer` × DeepSeek (1.0M) | 20 | 4 | 17 轮 | **0** | **100.0%** | **5.0 轮** | 0 |
| `obs-mask-pointer` × Grok 4.7 (500K) | 20 | 10 | 38 轮 | **0** | 95.0%（`≥10` 轮 90.0%） | **5.1 轮** | 0 |
| `tool-evict-pointer` × DeepSeek (1.0M) | 20 | 4 | 17 轮 | **0** | **100.0%** | **5.3 轮**（另受 LLM 重摘要 $K_{\text{DPI}}=1$ 限制） | 0 |
| `tool-evict-pointer` × Grok 4.7 (500K) | 20 | 10 | 36 轮 | **0** | **100.0%** | **5.7 轮** | 0 |
| `r5a-epistemic-wz-0llm` × DeepSeek (1.0M) | 20 | 4 | 17 轮 | **0** | **100.0%** | **6.8 轮**（尚未跨过 10 轮无裁减线） | 0 |
| `r5a-epistemic-wz-0llm` × Grok 4.7 (500K) | 20 | 11 | 37 轮 | **0** | **100.0%** | **7.6 轮** | 0 |
| **`r5a + Session Handoff` × DeepSeek (1.0M)** | 20 | 4 | 17 轮 | **0** | **100.0%** | 每 ~6.8 轮越界前由 `Session` 服务平滑接续 | **9 次** |
| **`r5a + Session Handoff` × Grok 4.7 (500K)** | 20 | 11 | 37 轮 | **0** | **100.0%** | 每 ~7.6 轮越界前由 `Session` 服务平滑接续 | **29 次** |

实测与理论预测高度吻合：未做状态折叠的 `r5a` 在单会话第 ~6.8 至 7.6 轮前后开始遭遇高优历史状态饱和裁减，这也为下一轮实现高折叠率 `state-folded-wz-0llm`（目标单会话 $\hat{K}_{\max} \ge 12$）并与 `Session` 领域服务自适应 `Handoff` 联调定下了精确靶标。

## 3. 本目录清单

| 文件 | 说明 |
| --- | --- |
| [exam-multiepoch-tuning.txt](exam-multiepoch-tuning.txt) | 多轮链式压缩与自适应交接调优卷（20 条 `≥1.0M`–`12.65M` token 轨迹，属 `tuning`） |
| [exam-multiepoch-holdout.txt](exam-multiepoch-holdout.txt) | 多轮链式压缩与自适应交接封存判定卷（9 条 `≥1.0M` token 轨迹，属 `holdout`，全程零接触） |
| [stage0-kmax-summary.json](stage0-kmax-summary.json) | 由 `entropy_theory.py` 与 `multiepoch_eval.py`（仅 `tuning`）生成的理论 $K_{\max}$ 表与 200 单元多轮（最高 39 轮）回放原件 |
