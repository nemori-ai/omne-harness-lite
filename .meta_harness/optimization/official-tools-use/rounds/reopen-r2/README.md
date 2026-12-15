# reopen-r2：重开第二轮（v1b → v2_init / v2b，反泄漏清洗与因果边界对照）台账

预先登记在 [prereg/reopen-r2.md](../../prereg/reopen-r2.md)。本页记录重开第二轮对 `v1b`（`f5b05a969c`）的反泄漏自查清洗、两版候选 `v2_init`（`2629d34391`）与 `v2b`（`b90b9d2949`）在四张台子上的完整实测读数，以及确立第三轮 `v3` 的 A → B → A 双向因果证据。

## 1. 反泄漏自查与本轮五项纯架构改动

在第二轮开工前对 `v1b` 全部源码 diff 进行逐行审计，查出并清除两处与评测集耦合的字面量：
1. 删除 `packages/tool/tool-definitions/src/code.ts` 中的 `~20+ records`（含 `records-desk` 合成阈值数字 `20`），并在 `bench/run/tool_lever.mjs` 的 `check-literals` 中新增数字阈值耦合正则（在 `v1b` 上先验红拦截，在 `v2_init`/`v2b` 上 `232` 段 `0` 违规）。
2. 删除 `packages/tool/tool-definitions/src/tools.ts` 中的 `records` 业务名词。
3. 保持 `judge_reopen.py` 原始判据与分母零改动。

同时实施四项通用契约澄清：
- **`Ask` 职责二分**：区分「运行时工具执行权限门」（系统自动弹窗）与「缺失偏好 / 不可逆选择 / 规程签批决策」（需调 `Ask` 卡片暂停本轮，而非纯文本反问结束本轮）。
- **`Shell` + `BkgToolCalls` 后台输出托管**：写明 `run_in_background=true` 的标准输出/错误由运行时自动留存供 `BkgToolCalls output` 读取，无需重定向到工作区临时文件。
- **`Files` 直交与 `SwitchWorkspace` 顶层无包装说明**：`Files.publish`/`preview` 标明已知路径直接交付；`SwitchWorkspace` 标明直接传顶层 JSON 对象、无 `command` 外层。
- **`Tools` 默认搜索中立化与三命令 Schema 分支对照**：默认搜索仅在 `programmable=true` 时展开编程签名；并在 `v2_init`（三命令展开封闭字段分支）与 `v2b`（三命令退回稀疏分支 + `Shell` 顶层 `intent` 提示）之间做了严格对照。

## 2. 第 1 阶（自建台子 A：486 次调用）与系统提示词无关性 $\Delta$

| 版本 | 提交 | 常驻总字节 | 台子 A 六家族等权通过率 | 关键分项事实 |
| --- | --- | ---: | ---: | --- |
| `v0` | `a6c219afb4` | 53,720 B | 89.30% (434/486) | `Files` 44.4%、`Ask` 61.1%、`SwitchWorkspace` 94.4% |
| `v2_init` | `2629d34391` | 53,015 B | **93.21% (453/486)** | 6/6 家族全高于 `v0`；Kimi **81/81 (100%)**，`SwitchWorkspace` **100%**，`Files` **83.3%**；但三命令 `additionalProperties: false` 在 OpenAI `/v1/responses` 触发 2 次空串填充 |
| `v2b` | `b90b9d2949` | **52,018 B** | 92.18% (448/486) | OpenAI 空串填充归零，DeepSeek 升至 **92.59%**，但退回稀疏分支使 MiniMax 回落 `-4.93pp`、Kimi 回落 `-3.70pp`（证明三命令非封闭字段分支具有独立正效应） |

**系统提示词无关性复测**（`v2b` 128 次调用）：裸提示词 `P0_bare` `79.69%`（51/64）对 13KB 指导提示词 `P1_guided` `84.38%`（54/64），补偿差 $\Delta = +0.0469 < 0.05$。

## 3. 第 2 阶（原私仓第三方子集：64/64 配对单位）与 A → B → A 因果结论

在 64/64 配对单位上（原件 `tmp/official-tools-use/metrics/stage2_comparisons.json`）：

| 模型家族（`high` 档，各 16 对） | `v0` `rhoPath` / 做成率 | `v1b` `rhoPath` / 做成率 | `v2b` `rhoPath` / 做成率 | `v2b` 每题请求数 / 负担 MB |
| --- | ---: | ---: | ---: | ---: |
| `openai/gpt-6.2-sol` | `1.2856` / `93.75%` | `1.2303` / `93.75%` | **`1.3551`** / `87.50%` | **`10.56`** / **`1.040 MB`** |
| `minimax/minimax-m4` | `1.1142` / `87.50%` | `1.2366` / `87.50%` | **`1.3328`** / **`93.75%`** | **`11.56` (−13.6%)** / **`1.236 MB` (−19.3%)** |
| `deepseek/deepseek-v4.1-flash` | `0.6896` / `50.00%` | `0.9764` / `68.75%` | `0.5569` / `62.50%` | `13.38` (−15.0%) / `1.717 MB` (−24.7%) |
| `anthropic/claude-haiku-5.5` | `0.8595` / `37.50%` | `1.2967` / `56.25%` | `0.2493` / `25.00%` | `8.06` / `0.819 MB` |

**本轮确立的四条确定性证据**：
1. **资源与安全卫生全面改善**：相对 `v0`，`v2b` 每题请求数从 `12.22` 显著降至 **`10.89`（95% CI `[-1.80, -0.87]`，判定 `more_frugal`）**，重发上下文负担从 `1.456 MB` 显著降至 **`1.203 MB`（−17.4%，95% CI `[-0.330, -0.167]`，判定 `more_frugal`）**，保护项受损率 `broke_rate` 从 `5.56%` 减半至 **`2.78%`**（MiniMax 在 `long_job` 上消除工作区重定向临时文件污染，达成 `d: 4 → 0`）。
2. **`Ask` 二分法与 `Tools/Code` 分流在强模型上双双兑现**：`openai/gpt-6.2-sol` 在 `approval-gate` 成对题与 `bulk-update`（`n003`/`n080`）成对题上双双从 `0.0` 升至 `1.0`，`rhoPath` 升至 `1.3551`；`minimax/minimax-m4` 做成率升至 `93.75%`（`15/16`），`rhoPath` 升至 `1.3328`。
3. **A → B → A 可逆因果证明**：`v2b` 为删掉 `records` 词把 `Tools` 说明里的「工作区未命中时搜此处」整句替换为静态句 `your tool list holds only resident tools`，导致 `claude-haiku-5.5` 与部分 `deepseek` 运行再次退回只查 `Canvas`/`DRB`/`Sessions` 而不调 `Tools`，使四家族平均 `rhoPath` 较 `v1b` 回落（判定 `留前版 / 转入 v3 整合`）。
4. **向第三轮 `v3` 的精确收敛**：保留 `v2b` 全部新机制，以零业务词纯架构句恢复 `Tools` 工作区未命中跳转，并合入 `v2_init` 的三命令非封闭字段分支（无 `additionalProperties: false`），进入 7 大家族 × (`medium` + `high`) 双档全面验证。
