# r03-multiepoch：10+ 次连续压缩无损评测、三墙率失真 $K_{\max}$ 标定与自适应 Session Handoff 预先登记（2026-12-16）

本文件在 `r03` 多轮链式压缩（`K ≥ 10`）与自适应 `Session Handoff` 正式爬山之前写定问题参数、熵增理论验算规则、数据集切片隔离与判定门槛。

## 1. 评测尺度与多轮触发协议

- **真实型号窗口与链式压缩**：沿用 `official-profiles.json` 中各型号真实标称窗口 $W$（50 万至 105 万 token）与硬输入上限，每轮有效触发线取 $\min(\text{input},\; \lfloor 0.95 W \rfloor - \text{headroom})$，经产品原件 `judgeCompaction` 连续执行 $k = 1, 2, \dots, K$ 轮链式压缩（`CompactionBase = initial` 后全部走 `CompactionBase = previous`）。
- **硬守线**：每一轮压缩（$\forall k \in \{1..K\}$）采用后的活跃历史必须满足 $M_{\text{post}}(k) < 0.15 W$；任一轮越线且未在越线前合法产出 `handoff-advised` 交接裁定的，该轮及后续读数按守线失败记 `0`。
- **双模式对照**：
  1. **纯同会话链式压缩臂（`pure-compaction`）**：禁止交接，强制在单会话内跑完 $1..K$（$K \ge 10$）轮链式压缩，实测各策略的真实退化斜率 $\beta_{10}$ 与实测安全压缩次数上限 $\hat{K}_{\max}(\varepsilon)$，检验与 `bench/eval/entropy_theory.py` 闭式预测 $K_{\max}$ 的一致性。
  2. **内核自适应交接无限流臂（`adaptive-session-handoff`）**：启用内层 `Compaction` 在线退化传感器 `evaluate_online_handoff_sensor`；当且仅当内生估计失真 $\hat{D}(k+1) > \varepsilon$ 时，向最外层 `Session` 领域业务服务返回 `handoff-advised + CompactionBaton`，由 `Session` 业务服务创建 `relation: { kind: 'handoff', origin }` 后继主会话（继承配置，重置窗口，保留同租户 `origin_chain` 冷日志只读回查），绝不调用外围 `Agents.dispatch` 工具。

## 2. 判定参数与「`K ≥ 10` 无损」门槛

| 参数 | 预先登记值 |
| --- | --- |
| 等价与无损容忍度 $\varepsilon$ | 第 1.5 阶探针守线答对率：`ε = 0.03`（单点比较 TOST）、跨 10 轮累计退化容忍上界：`ε_{10} = 0.05`（即 10 轮平均每轮退化不超过 `0.56pp`）；第 2 阶长程续作成功率：`ε = 0.05` |
| 显著性水平与重抽样 | TOST 相当用 90% 区间；优效/劣效用 95% 区间；10,000 次按家族（`family`）聚类配对自助法 |
| 单会话 `K ≥ 10` 无损门槛 | 在百万窗口型号的 `K ≥ 10` 轨迹子集上：（1）10 轮守线合格率 `= 100%`；（2）实测安全上限 $\hat{K}_{\max}(\varepsilon_{10}) \ge 10$；（3）早期（Epoch 1–2）未废止红线在第 $K \ge 10$ 轮后的留存率不低于单轮基线的 `1 - ε_{10}`；（4）用户重述率 `= 0%` |
| 自适应 Handoff 门禁 | 对小窗口（如 50 万窗 Grok）或超 `15+` 轮千万级会话链，开启 `adaptive-session-handoff` 后全链末端守线答对率与续作成功率不低于前 3 轮水平（差值在 `-ε_{10}` 以内），且在 $k \le K_{\max}$ 安全区内误触发交接率 `< 10%` |

## 3. Dataset v3 多轮子集与切片隔离

- **单调保持**：Dataset v2 的 1,326 条记录在 `labels/splits.json` 中的切片归属 100% 保持不变；`peteromallet/my-dataclaw-data` 继续硬门禁整源封存。
- **新增真实多轮与交接源 `claude-code-multiepoch`（24 条，共约 1.21 亿未压缩 `o200k_base` token）**：
  - 含 **17 条单会话超长多轮轨迹**与 **7 条跨 2 至 5 个会话的真实接续 Handoff 链**（单条 `1.01M` 至 `12.65M` token；50 万窗口下 **13 条**自然触发 `≥10` 次链式压缩、最高 **36 次**；100 万窗口下 **6 条**自然触发 `≥10` 次链式压缩、最高 **17 次**）；
  - 全部经 `bench/local_cc_sessions.py` 剥离顶层及工具输出内嵌的原宿主摘要与内部 `thinking` 块，并过 `AUDIT_FORBIDDEN_PATTERNS` 零敏感信息/裸标识泄漏门禁；
  - 同一研发工作线归入同一 `family`，按 `(scenario, is_chain)` 分层确定性切分为 **`tuning` 17 条** 与 **`holdout` 7 条**（零跨片工作线串线；封存留出集当前累计观看次数保持 `3/5`，`multiepoch_eval.py` 缺省只加载 `tuning` 切片做第 0 阶标定与调优，`holdout` 全程零接触）。
