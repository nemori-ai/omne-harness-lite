# 重开第六轮（`v5_mainline` → `v6`，全推理档位单调不退化与生产代码缺陷根治）预先登记

写定日期：2026-12-14。本页在 `v5_mainline`（`37551d5971`）与 `v6` 任何全推理档位（`low / medium / high / xhigh` + 原生 `max`，输出上限统一放宽至 `16,384` tokens）评测运行之前写定。

## 1. 背景与要解决的核心产品问题

在最新联调轨道头 `117f4d4714` 上，官方工具由 27 个收敛为 **26 个**（`Video` 整包合入 `Files.open`，`Ask` 扩展为 `ask` + `form` 并引入 `secret-ref:` 秘密引用协议）。此前留出集四档（`medium → high → xhigh → max`）横切实验揭示：当工具契约存在参数黑盒或未在 L0 公开命令自足性/缺省行为，或 `packages/model` 档案映射错位时，高推理档位会系统性触发防御性只读探路（`help / show / list / screens / info`），导致用户付费开启高档位后表现反而退化。

本轮（Round 6，`v5_mainline` → `v6`）围绕**「随推理档位提升，护栏题不退化、爬升题有收益」**联合实施 4 个完全场景无关、模型无关、系统提示词无关的纯架构模块（全部根因来自 `tmp/official-tools-use/reopen-r06/production_code_issues_audit.md`）：

## 2. `v6` 联合执行的四大系统模块

| 模块 | 覆盖范围 | 具体第一性原理改动（零反应式禁令） |
| --- | --- | --- |
| **R6-M1 `packages/model` Kimi K3 / K3.1 Pro 四档推理映射修复** | `packages/model/pi-ai-kimi/src/profiles.ts`、`packages/model/SPEC.md`、`pi-ai-kimi/tests/public-entry.spec.ts`、`model-host-local/tests/fixtures/official-profiles.json` | 依据仓库既有固定上游探针（`kimi-k3.json:426`、`kimi-k3.1-pro.json:458` 的 `effort-xhigh: 200 OK`）与 135 次 `16k` 思考 token 实测标定，将 `moonshotai/kimi-k3` 与 `moonshotai/kimi-k3.1-pro` 的 `reasoningEfforts` 从错位三档 `{ low: 'low', medium: 'high', high: 'max' }` 修正为单调四档 **`{ low: 'low', medium: 'medium', high: 'high', xhigh: 'xhigh' }`**，消除用户选 `high` 时直接落入高退化 `max` 的错配。 |
| **R6-M2 `command-call.ts` 线级 Schema 同构保真与有界小结构体可见性** | `packages/tool/tool-contract/src/command-call.ts`、`packages/tool/tool-definitions/src/ask-protocol.ts` | ① `SCHEMA_KEYS` 纳入 `'minLength'` 与 `'maxLength'`（受 `boundedNumber` 保护），消除线级可选字符串丢失 `minLength: 1` 后被 `/v1/responses` 填 `""` 拒收的契约分裂（根治 `Ask` `options[].diagram` 空串报错）；<br>② 带 `help` 工具的 `compactSchema` 对有界小对象/数组元素（属性数 `<= 6`、深度 `<= 2`，如内容引用 `ref` 的 5 个固定键、`Files.patch` 的 `edits[]`、`Files.open` 的 `frames`、`Notifications.send` 的 `locator`）保留键名与基础类型，仍跳过 `help` 分支展开，彻底消除高思考模型因看到空壳 `{"type":"object"}` 而被迫先调 `help`。 |
| **R6-M3 最新轨道头 `Files.open`、`Files.save`、`Ask.form` 与 `secret-ref:` 自解释对齐** | `packages/tool/tool-definitions/src/{commands,files,ask,ask-form}.ts` | ① `Files.open` L0 摘要写明两态输出契约（图片/录音直接打开感知；视频省略 `start_seconds`/`end_seconds` 返回时长、大小与是否有音轨，给定区间返回该段画面帧与声音）；<br>② `Files.save` / `Files.write` L0 摘要写明 `parents=true` 创建缺失父目录；<br>③ `Ask.form` L0 摘要写明 `secret=true` 字段需配浏览器同源 `destination`（如 `"https://example.com"`）并在回执中给出本轮有效的 `secret-ref:` 记号。 |
| **R6-M4 原子命令前置条件与缺省行为 L0 公开（消除高思考盲目探路）** | `packages/tool/tool-definitions/src/{commands,tools-protocol}.ts`、`packages/schedule/schedule-tools/src/jobs-protocol.ts`、`packages/tool/tool-definitions/src/code.ts` | ① `Screen.capture` L0 摘要公开缺省行为（省略 `screen` 拍主屏，省略 `region` 拍全屏）；<br>② `Jobs.cancel` L0 摘要公开状态自足性（按 `job` ID 取消并返回当前状态：未启动的不启动，运行中的请求停止，已结束的保持原终态）；<br>③ `Tools.read_result` L0 摘要写明按回执给出的 `kind` 与 `reference` 直接续读；<br>④ `Code` 说明明确常驻可编程工具（如 `Web.fetch`、`Files.*`）与已获悉签名的工具可直接在 `Code` 内调用，未知签名时再用 `Tools` 查看。 |

## 3. 评测协议与可证伪预测（`max_tokens = 16,384` 全档位）

- **数据集**：私仓第 7 版（`008ba4530c`，调优期只跑 `tuning` 85 题，留出集 29 题严格封存至 `v7` 盲审通过后一次性终验）。
- **模型与全档位矩阵**：7 大官方模型家族 × **用户四档（`low`、`medium`、`high`、`xhigh`）+ 原生线级 `max` 极值档 = 5 个推理档位**，每档 `7 × 85 = 595` 次调用（每版共 `2,975` 次调用），输出上限统一设为 **`16,384` tokens**。
- **预测 P1（全局通过率与高档位增益）**：`v6` 在全部 5 个推理档位上的 7 家族等权通过率均高于 `v5_mainline`（尤其 `high`、`xhigh`、`max` 净提升 `≥ +3.0pp`）。
- **预测 P2（单调不退化与探路率收敛）**：`v6` 的护栏子集全档位最大回撤 $D_{\max}^{\text{guard}}$ 较 `v5_mainline` 降低 **50% 以上**，防御性冗余探路率 $R_{\text{hedge}}$ 在 `xhigh` / `max` 档显著下降，`Ask` `diagram` 空串错误归零。
- **预测 P3（爬升题正向收益）**：在 `reasoning_climb` 爬升子集上，`v6` 的 `high` / `xhigh` 通过率不低于 `low`（$G_{\text{climb}} \ge 0$）。
