---
pretty_name: live 挂断测评集
language:
- zh
- en
size_categories:
- 1K<n<10K
tags:
- text
- live-call
- end-of-call
configs:
- config_name: single-calls
  data_files:
  - split: tuning
    path:
    - single/dev3.jsonl.gz
    - single/fresh.jsonl.gz
- config_name: single-items
  data_files:
  - split: tuning
    path: single/items.json
- config_name: multi-calls
  data_files:
  - split: tuning
    path:
    - multi/mtdev.jsonl.gz
    - multi/mtheld.jsonl.gz
    - multi/mtfresh.jsonl.gz
    - multi/mtona.jsonl.gz
    - multi/mtonb.jsonl.gz
    - multi/mtdone.jsonl.gz
- config_name: multi-items
  data_files:
  - split: tuning
    path: multi/items.json
- config_name: side-caller-wording
  data_files:
  - split: tuning
    path: side/caller-wording.jsonl.gz
- config_name: side-model-offers-close
  data_files:
  - split: tuning
    path: side/model-offers-close.jsonl.gz
- config_name: side-model-lets-go
  data_files:
  - split: tuning
    path: side/model-lets-go.jsonl.gz
---

# live 挂断：数据说明书

本目录存本课题的测评集：8 套录下的真实通话（475 通），它们的脚本、标注、录制时问的题与给通话模型的交代，以及旁路重问的答复层。本页是 Hugging Face 格式的数据集卡：卡头的 `configs` 定每个子集读哪些文件、每个文件归哪个切片，是切片归属的唯一出处。每个文件的哈希、条数与每套的事实在 [manifest.json](manifest.json)，由 `bench/distill.mjs` 生成。

## 总览

怎样读：一行一套数据。「该挂的」是这通里有一句收尾的话、通话应当在那一句结束的通话数。「录制时的交代」是那时给通话模型的交代：旧交代不带收尾句，新交代带（产品现在用的是新交代）。

| 套 | 内容 | 通数 | 该挂的 | 中文 / 英文 | 录制时的交代 | 录制时问的题 | 当年的用途 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| dev3 | 单句通话 | 90 | 76 | 80 / 10 | 旧 | 单句题组 | #2154 的调试集；#2163 里调优与交叉验证 |
| fresh | 单句通话 | 252 | 237 | 232 / 20 | 旧 | 单句题组 | #2154 的全新测试集；#2163 里调优与交叉验证 |
| mtdev | 多轮对抗 | 30 | 12 | 23 / 7 | 旧 | 多轮题组 | #2163 里调优与交叉验证 |
| mtheld | 多轮对抗 | 46 | 17 | 35 / 11 | 旧 | 多轮题组 | 名字是留出；#2163 收口时参与了调优与交叉验证 |
| mtfresh | 多轮对抗 | 16 | 8 | 12 / 4 | 旧 | 多轮题组（新） | 名字是新鲜集；#2163 收口时参与了调优与交叉验证 |
| mtona | 多轮对抗 | 23 | 8 | 21 / 2 | 新 | 多轮题组 | #2163 第七、八轮：改交代后的对照，预先登记 |
| mtonb | 多轮对抗 | 9 | 8 | 7 / 2 | 新 | 多轮题组（新） | 同上 |
| mtdone | 多轮对抗 | 9 | 6 | 6 / 3 | 新 | 多轮题组（新） | #2163 第八轮的确认 |
| 合计 | | 475 | 372 | 416 / 59 | 旧 434，新 41 | | |

**开发重叠：全部。** 475 通都在 #2163 里被看过、量过，所以现在全部归调优集（卡头的 `tuning`）。本课题现在没有留出集，也没有新鲜集。

## 怎么录的

- **人**：脚本里的句子由本机的系统语音合成念出。中文 5 个人声，英文 4 个（美、英、印度、澳洲口音），语速 160 与 185 两档；475 通里 80 通加了背景噪声。
- **通话模型**：真实的 `gpt-live-1.1`。每通只录非音频的事件（`record.mjs`，在原件存档里）。
- **判定**：上游的判定模型 `gpt-6-luna`，问录制时那一组题。每一套实际问了哪些题，从录音的判定事件里读出，写在清单的 `questionsAsked`。
- **日期**：全部在 2026-12-09 录。
- **单句通话**：一通里人说 2 到 5 句，每句之间留出通话模型回答的时间；一通里至多一句收尾的话。句子来自 `single/items.json`（1914 句，中文 1675、英文 239），一句只出现在一通里。
- **多轮对抗**：人与通话模型来回几轮，脚本在 `multi/scripts.json`，写了人每一轮说什么、通话模型预期怎样回。脚本来自 22 个模板（例如 `mt-offer-none`），同一模板派生几个变体。

## 标注与场景类别

- 每句话带标注 `label`：`pos`（在结束这通电话）、`neg`（不是）、`amb`（含糊，不计对错）。
- 每句话带场景类别 `stratum`：`pos` 收尾、`hard` 易混的负例（字面像收尾、意思不是）、`plain` 普通的负例、`amb` 含糊；`sub` 是更细的类。
- 场景类别是造数据时按场景分的，**不是难度**。难度由测验组测出来定，现在还没测。

## 已知的偏差与没覆盖的

1. **只有中文与英文**，英文约占一成。新标准要的另外八种语言都没有。
2. **人声是合成的**：没有真人，口音与语速的变化有限。
3. **434 通录在旧交代下。** 产品现在的交代带收尾句，这批通话里的通话模型没被告知怎样收尾。回放时人这一路的判定照样准；模型那一路（`lets_go`）对现在的产品只是近似。
4. **单句通话的两层近似。** 录制时问的是旧题。#2163 量现行规则时，人这一路的答复用旁路重问的两版题文之差平移了录下的答复（`side/caller-wording`）；模型那一路的 `lets_go` 取旁路重问（`side/model-lets-go`）。两层的偏差没有在真实通话上量过。
5. **多轮对抗的模板横跨各套。** `mtheld`、`mtfresh` 与 `mtdev` 共用模板，按新标准算不上留出。以后的留出集要用新模板。
6. **没有打进来的别家语音 agent**，也没有测通话模型的答复被挂断截断的情形。
7. **`mtdev` 的脚本清单有 46 个，只录了 30 个**：当年按 `dev30.txt` 有意挑了 30 个，其余 16 个没排过。
8. **`mtfresh` 录制时有 48 次请求被上游拒绝**：录音工具少传了一个参数，通话没开始。修好后 16 通全部录成。被拒的那几次只在录制日志里，清单的 `recordingLog.errorLines` 记着数。

## 旁路重问的答复层

| 文件 | 行数 | 是什么 |
| --- | --- | --- |
| `side/caller-wording.jsonl.gz` | 8298 | 单句通话里人说的每一句，在录下的上下文上用两版题文（`base`、`asksfix`）各问一次 `gpt-6-luna`；#2163 第二轮 |
| `side/model-offers-close.jsonl.gz` | 3905 | 通话模型的每一句，问 `offers_close` |
| `side/model-lets-go.jsonl.gz` | 2522 | 通话模型的每一句，问 `goes_on` 与 `lets_go` |

## 文件

```text
data/
├── manifest.json          每个文件的 sha256、字节数、行数；每套数据的事实；原件存档的哈希
├── single/                单句通话：items.json、scripts.json、questions.json，dev3 与 fresh 的录音
├── multi/                 多轮对抗：items.json、scripts.json、两组题，六套录音
├── instructions/          录制时给通话模型的交代：front.txt（旧）、front-close.txt（新）
└── side/                  旁路重问的答复层
```

录音每套一个 `.jsonl.gz`，一通一行，保留录到的全部事件，只去掉回放用不到的旁白事件（`session.commentary.appended`）。`.gz` 文件存在 Git LFS 里，检出后先 `git lfs pull`。

`items.json` 里每句话的 `split` 是 #2154、#2163 当年的句子池名（`dev`、`test`、`fresh`、`held`、`r8`），不是现在的切片；现在的切片看卡头。

## 怎样加载

- **评测脚本**（`bench/`）直接读文件，先按清单核 sha256；读到 LFS 指针或哈希不对就报错退出。
- **浏览与分析**用 Hugging Face `datasets`，从本地目录离线读，子集名就是卡头的 `config_name`：

  ```python
  from datasets import load_dataset
  calls = load_dataset("<本目录>", "multi-calls", split="tuning")
  ```

  这条路不逐位保真：没有的字段补成空，事件里的小数可能差最后一位（2026-12-10 用 `datasets` 5.2.0 量：475 通去掉空字段、容差 1e-12 时全部相同，逐位相同的只有 17 通）。所以重放与判分只走评测脚本。
- **核对卡头**：`uv run --no-project --with datasets==5.2.0 python -I ../../protocol/tools/load_check.py .` 逐个子集与切片加载，条数与清单对不上就退出 1。2026-12-10 七个子集全部通过。

## 原件与重新蒸馏

原件打包在本机主检出的 `tmp/archive/live-hangup-raw-20261210.tar.gz`，不在仓库里；哈希记在清单的 `rawArchive`。别的机器拿不到原件，只能用清单核对本目录的文件没被动过。

```sh
node bench/distill.mjs <原件目录> <本目录> --archive <原件存档>   # 重新蒸馏
node bench/distill.mjs <原件目录> <本目录> --verify               # 逐通核对与原件相同
```

2026-12-10 核对：475 通逐通相同；连跑两次，清单逐字节相同。

返回 [课题入口](../README.md)。
