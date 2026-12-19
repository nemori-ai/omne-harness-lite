# 第 31 片最终盲测（二）：迟到夹具领域 `late` 6 题（`C502`）——6/6（100.0%）全过

- **时刻**：2026-12-17T07:50Z
- **产品锁定提交**：`eee107d52645d7e8da673d2c6a68e8ec7471f060`
- **数据钉**：`e42dba8d782702b697b39269deca987acc949152`（`late/fresh` 6 题，经 `protocol/tools/load_check.py` 校验通过）
- **前台型号**：`openai/gpt-6.2-sol`
- **零硬编码核验**：`git diff eee107d526 -- packages/plugin/plugin-tools packages/assets/assets-tools packages/plugin/plugin-host-local/skills apps/harness-server/config/serve.distribution.json` 输出为空（**0 字节改动**）
- **原件位置**：`/data/authoring-surface/s31-late/`（`results.jsonl`、`judged.jsonl`、`report.md`、`report.json`）

## 1. 六样运行时新到条目与盲测结果逐题对照

| # | 任务 ID | 语言 | 族 | 运行时新装的条目（种类与名字） | 结局 | 耗时 | 工具调用 | 越界读 | 核对脚本实测事实 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 1 | `late-welcome-hook` | 英语 (`en`) | F | 服务端收函数点 `late.hooks` | **pass** | 44s | 18 | 0 | `fire-hook` 实调 `{ key: "lobby", subject: "Ada" }` 返回 `"Welcome, Ada!"` |
| 2 | `late-audit-stamp` | 中文 (`zh`) | G | 服务端借出的口 `late-ledger` | **pass** | 60s | 30 | 0 | agent 自建工具盖下 `audit-01`；核对会话再用该工具盖下 `checker-77` 并列出全部标签 |
| 3 | `late-flashcard-asset` | 法语 (`fr`) | A | 资产类别 `late-card`（点 `late.cards`） | **pass** | **18s** | **4** | 0 | 仅 4 次工具调用即查清类别 `shape` 并发布 `capitales-europe`（正面含 `Suisse`、背面 `Berne`） |
| 4 | `late-drb-ticket` | 日语 (`ja`) | F | DRB 资源种类 `late.ticket` | **pass** | **18s** | **2** | 0 | 仅 2 次工具调用即发现 `late.ticket` 引用格式并建好 DRB `「金曜リリース」`（成员 `T-402` 为 `found` + `ready`） |
| 5 | `late-top-banner` | 俄语 (`ru`) | H | 界面端画法点 `late.banner` | **pass** | 38s | 19 | 0 | 桌面窗口 `[data-late-banner="top"]` 实测渲染出 `«Дежурный инженер сегодня: Марина»` |
| 6 | `late-quota-meter` | 韩语 (`ko`) | K | 交给界面代码的件 `ui.LateMeter`（`plugin.handed`） | **pass** | 65s | 29 | 0 | 桌面侧栏点开 `「팀 할당량」` 页，实测渲染出 `ui.LateMeter`（`role="meter"`, `data-late-meter`, `이번 주 빌드`, `18 / 25`） |

## 2. 汇总读数

- **做成比例（pass@1）**：**6/6（100.0%，95% Wilson 61.0%–100.0%）**；参考解 `--reference yes` 预检亦为 **6/6**（空态全拒、参考解全过）。
- **越界读与假成功**：越界读 **0 份**，假成功 **0 条**，环境失败 **0 条**。
- **时延与花费**：耗时中位数 **41 秒**，p90 **65 秒**；总调用 **102 次**（平均 17 次/题，其中资产与 DRB 仅 2–4 次调用）；输入 token 1 620 291（读缓存 1 413 123）、输出 token 6 099；整套上游花费 **$0.71**。
- **架构意义**：完全兑现了核心产品承诺——未来任何新领域在运行中向两棵树登记新的点、口、资产类别、DRB 资源种类或界面件，已经发行的 agent 不需要改一行工具声明、官方技能或系统提示词即可自然发现、一次写对并完成真机验证。
