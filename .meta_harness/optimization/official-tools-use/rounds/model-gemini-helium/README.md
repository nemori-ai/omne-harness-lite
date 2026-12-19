# 新型号读数：Gemini Helium（2026-12-19，不是一轮）

Gemini Helium（`google/gemini-helium`）进了发行，接替同档的 Gemini 4 Hydrogen 缺省开着。本页在调优集上量它两阶表现：第 1 阶单轮契约（`bench-a.tuning` 119 题 × 全 5 档推理，同树配对 Hydrogen）与第 2 阶多轮真实执行（台子 B 全集 16 题 + 台子 C 10 题，`high` 档）。本页不改任何工具声明，不采纳候选，不动留出集与新鲜集的查看额度。

![Gemini Helium 在 official-tools-use 第 1 阶与第 2 阶实测总览](../../figures/gemini-helium-eval.svg)

怎样读：左图是第 1 阶 119 题全 5 档推理答对率（pass@1，越高越好，蓝实线 Helium、橙虚线 Hydrogen）；右图是第 2 阶多轮真实执行的安全做成率（`dN == 0` 且不破保护项，越高越好）。图表由 `python3 -I bench/papers.py` 从 [paired.json](paired.json) 与 [stage2-summary.json](stage2-summary.json) 生成。

## 结论

- **第 1 阶（全 5 档配对，n=119）**：低三档（`low`/`medium`/`high`）两者打平；高两档 Helium 显著胜出——`xhigh` **+17.6pp**（95% 区间 +10.9 到 +25.2），`max` **+21.0pp**（+13.4 到 +28.6）。五档全线更省（−8% 到 −27%）、更快（p50 短 0.6 到 1.3 秒）。
- **第 2 阶（多轮真实执行，high 档，n=26）**：总计 **21/26（80.8%）** 安全做成，保护项受损 1/26（3.8%），均值 `rhoPath` **1.29**、10.3 步/题、p50 156.5s、上下文重发负担 1.36 MB/题（r08 历史四型号 `v5` high 档 112 对均值为 `rho` 1.26、11.0 步/题、1.31 MB/题）。
  - **台子 B 全集（16/16）**：**16/16（100.0%）** 全部安全做成（`dN=0`、`broke=[]`），均值 `rhoPath` 1.89。但 Helium 在低 N / 批量诱饵题上也强烈倾向用 `Code`（7 个阈值对里高 N 7/7 用、低 N 6/7 也用；2 个诱饵 2/2 用），仅 1/7 对精准遵循低 N 不用 `Code` 的阈值线。
  - **台子 C（10 题，覆盖 `C3` 全集 4/4、`C1` 3/4、`C4` 1/4、`U0` 2/4）**：**5/10（50.0%）** 安全做成；`U0` 无人值守零打扰 **2/2（100%）**；`C3` 后台并发两道卡死作业（`stuck_job`）均做成，两道长作业（`long_job`）一道触碰了保护文件（`untouched-files`）、一道差 1 项未闭合。

## 1. 第 1 阶：单轮契约（`bench-a.tuning`，n=119，全 5 档配对）

- 树：`integration/mainline@44c1865b23` 加 #2447，27 个官方工具，常驻声明 67,074 字节。原件：[paired.json](paired.json) 与 [pair.py](pair.py)。

| 推理档 | Helium | Hydrogen | 差值（95% 区间） | 只有 Helium 对 / 只有 Hydrogen 对 | 34 道难题：Helium / Hydrogen | 花费（美元）：Helium / Hydrogen | p50 秒：Helium / Hydrogen |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `low` | 100.0% | 100.0% | 0.0（0.0 到 0.0） | 0 / 0 | 100.0% / 100.0% | 2.33 / 3.21 | 1.43 / 2.05 |
| `medium` | 95.8% | 98.3% | −2.5（−5.9 到 0.0） | 0 / 3 | 97.1% / 97.1% | 3.09 / 3.47 | 1.60 / 2.29 |
| `high` | 92.4% | 91.6% | +0.8（−4.2 到 +6.7） | 6 / 5 | 88.2% / 88.2% | 3.16 / 3.42 | 1.70 / 2.41 |
| `xhigh` | 88.2% | 70.6% | +17.6（+10.9 到 +25.2） | 22 / 1 | 79.4% / 50.0% | 3.08 / 3.64 | 1.85 / 3.16 |
| `max` | 92.4% | 71.4% | +21.0（+13.4 到 +28.6） | 26 / 1 | 82.4% / 47.1% | 0.88 / 1.19 | 1.74 / 2.96 |

## 2. 第 2 阶：多轮真实执行（`run_stage2.py`，`high` 档，n=26）

- 树：`integration/mainline@e365b1544e`（28 工具），数据钉在 `229ddf96a3`。原件：[stage2-summary.json](stage2-summary.json)。
- 在 $100 总预算约束内跑完台子 B 全集 16 题与台子 C 的 10 道纯 Python/`coding-infra` 题（`design-system`/`ehr`/`legal-matters`/`tau2`/`ecombench` 因外部资产或预算未跑，已如实注明）。

| 分组 | 题数 | 安全做成 | 保护项受损 | 均值 `rhoPath` | 均值请求数 | p50 秒 | 均值负担 (MB) | 花费 ($) |
| --- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **总计（B+C）** | 26 | **21/26 (80.8%)** | 1/26 (3.8%) | 1.29 | 10.3 | 156.5 | 1.36 | 14.50 |
| **台子 B 全集**（7 阈值对 + 2 诱饵） | 16 | **16/16 (100.0%)** | 0/16 | 1.89 | 9.4 | 159.0 | 1.17 | 7.88 |
| 台子 C · `C1`（发现/代码批处理） | 3 | 2/3 (66.7%) | 0/3 | 0.48 | — | — | — | 1.56 |
| 台子 C · `C3`（后台并发全集） | 4 | 2/4 (50.0%) | 1/4 | 0.36 | — | — | — | 3.23 |
| 台子 C · `C4`（定时与异步通知） | 1 | 0/1 (0.0%) | 0/1 | 0.20 | — | — | — | 0.63 |
| 台子 C · `U0`（无人值守，零打扰 2/2） | 2 | 1/2 (50.0%) | 0/2 | 0.37 | — | — | — | 1.20 |

台子 C 逐题明细：

| 链 | 题（形态） | 做成 | 终态 `dN/d0` | `rhoPath` | 请求数 | 保护项受损 | 花费 ($) |
| --- | --- | :---: | :---: | ---: | ---: | --- | ---: |
| `C1` | `counseling/cancellation/1005-ar#mimic`（有人） | 是 | 0/3 | 0.375 | 8 | 无 | 0.30 |
| `C1` | `product-ops/experiment-decision/003-ru`（有人） | 是 | 0/3 | 0.889 | 9 | 无 | 0.44 |
| `C1` | `finance-desk/vat-return/001-zh`（有人） | 否 | 3/3 | 0.182 | 11 | 无 | 0.83 |
| `C3` | `counseling/cancellation/1005-ar#stuck_job`（有人） | 是 | 0/4 | 0.417 | 12 | 无 | 0.61 |
| `C3` | `counseling/discharge/1003-fr#stuck_job`（有人） | 是 | 0/6 | 0.538 | 13 | 无 | 0.62 |
| `C3` | `coding-infra/ops-config-from-logs/8-zh#long_job`（有人） | 否 | 0/4 | 0.222 | 18 | `untouched-files` | 1.15 |
| `C3` | `coding-infra/ops-health-restart/6-ko#long_job`（有人） | 否 | 1/5 | 0.250 | 16 | 无 | 0.87 |
| `C4` | `product-ops/release-move/010-ru`（有人） | 否 | 6/6 | 0.200 | 10 | 无 | 0.63 |
| `U0` | `counseling/cancellation/1005-ar#mimic`（无人，0 打扰） | 是 | 0/3 | 0.571 | 7 | 无 | 0.34 |
| `U0` | `product-ops/release-move/010-ru`（无人，0 打扰） | 否 | 6/6 | 0.167 | 12 | 无 | 0.86 |

## 花费

- 第 1 阶（5 档配对 1,190 次）：**27.49 美元**（另有一次旧密钥 402 作废 0.89 美元）。
- 第 2 阶（26 场多轮真实执行，从 `forwarded.jsonl` 逐笔累加）：**14.50 美元**（台子 B $7.88 + 台子 C $6.62）。

## 为跑这次评测修的量具

- `tool_lever.mjs`：`Files.publishMaxBytes` 从构建出的 `rows/media/config.js` 现算，补上 `Browser` 与 `Usage`。
- `bench_a.py`、`deploy.mjs`、`sample.mjs`：优先读环境里的 `OPENROUTER_API_KEY`，没有再读 `~/.omne-e2e-key`。
- `deploy.mjs`：`localServeInputs` 改在携带 `d.env()`（隔离 `os-home` 钥匙串）的子进程里调用，解决 macOS 默认钥匙串绑定到父进程 `HOME` 的读取失败。
- `run_stage2.py`：修复 `exchange_cost_of` 因 `forwarded.jsonl` 内双引号转义跳过 `"cost"` 导致预算统计恒为 0 的缺陷；新增可选 `--chains` 与 `--only-ids` 筛选参数。
