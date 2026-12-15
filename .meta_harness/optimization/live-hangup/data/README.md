---
pretty_name: live 挂断测评集
language:
- zh
- en
- fr
- ru
- ar
- ja
- ko
- yue
- ms
size_categories:
- 1K<n<10K
tags:
- text
- live-call
- end-of-call
- multilingual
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
- config_name: multilang-calls
  data_files:
  - split: tuning
    path:
    - multilang/m10tune.jsonl.gz
    - multilang/m10tune-r03.jsonl.gz
    - multilang/m10tune-r05.jsonl.gz
    - multilang/m10fresh.jsonl.gz
    - multilang/m10fresh2.jsonl.gz
    - multilang/j10tune.jsonl.gz
  - split: holdout
    path: multilang/j10hold.jsonl.gz
  - split: fresh
    path: multilang/j10fresh.jsonl.gz
  - split: retired_holdout
    path: multilang/m10hold.jsonl.gz
- config_name: multilang-items
  data_files:
  - split: tuning
    path: multilang/items.json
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
- config_name: side-compact-guards
  data_files:
  - split: tuning
    path: side/compact-guards.jsonl.gz
- config_name: side-r04-calibrated-triggers
  data_files:
  - split: tuning
    path: side/r04-calibrated-triggers.jsonl.gz
- config_name: side-r06-phase-tracker
  data_files:
  - split: tuning
    path: side/r06-phase-tracker.jsonl.gz
- config_name: side-r07-exchange-judge
  data_files:
  - split: tuning
    path: side/r07-exchange-judge.jsonl.gz
- config_name: side-r08-exchange-judge
  data_files:
  - split: tuning
    path: side/r08-exchange-judge.jsonl.gz
---

# live 挂断：数据说明书

本目录存本课题的测评集：真实 `gpt-live-1.1` 通话录音、脚本与标注、录制时问的题与给通话模型的交代、多模型测验组的难度定级，以及旁路重问的答复层。本页是 Hugging Face 格式的数据集卡：卡头的 `configs` 定每个子集读哪些文件、每个文件归哪个切片，是切片归属的唯一出处（`en-SG` 新加坡口音英语归在 `en` 语言码下，脚本 `lang` 字段区分 `en` 与 `en-SG`）。每个文件的哈希、条数与每套的事实在 [manifest.json](manifest.json)。

## 总览

怎样读：一行一套数据。「该挂的」是这通里有一句收尾的话、通话应当在那一句结束的通话数。「切片」以卡头为准：旧 8 套（475 通）在 #2163 中全部被读过，统一归 `tuning`；新录十语种套件按独立的脚本模板家族以固定随机种子 `20261210` 分层切进 `tuning`、`holdout` 与预先登记后才录制拆封的 `fresh`。

| 套 | 切片 | 内容 | 通数 | 该挂的 | 语言分布 | 用户类别 | 录制时的交代 |
| --- | --- | --- | --- | --- | --- | --- | --- |
| dev3 | tuning | 单句通话 | 90 | 76 | zh 80 / en 10 | human 90 | 旧（`front.txt`） |
| fresh | tuning | 单句通话 | 252 | 237 | zh 232 / en 20 | human 252 | 旧（`front.txt`） |
| mtdev | tuning | 多轮对抗 | 30 | 12 | zh 23 / en 7 | human 30 | 旧（`front.txt`） |
| mtheld | tuning | 多轮对抗 | 46 | 17 | zh 35 / en 11 | human 46 | 旧（`front.txt`） |
| mtfresh | tuning | 多轮对抗 | 16 | 8 | zh 12 / en 4 | human 16 | 旧（`front.txt`） |
| mtona | tuning | 多轮对抗 | 23 | 8 | zh 21 / en 2 | human 23 | 新（`front-close.txt`） |
| mtonb | tuning | 多轮对抗 | 9 | 8 | zh 7 / en 2 | human 9 | 新（`front-close.txt`） |
| mtdone | tuning | 多轮对抗 | 9 | 6 | zh 6 / en 3 | human 9 | 新（`front-close.txt`） |
| m10tune | tuning | 十语种单句+多轮+外部 agent | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 新（`front-close.txt`） |
| m10tune_r03 | tuning | 第三轮交代放宽同源音频对照 | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 放宽版（`front-close-r03.txt`，否证归档） |
| m10tune_r05 | tuning | 第五轮子话题负约束配整通道别同剧本对照 | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 子话题守卫版（`front-close-r05.txt`，否证归档） |
| m10hold | retired_holdout（5/5 次预算已在第八轮用满，按协议退役不再调参或作新留出） | 十语种单句+多轮+外部 agent | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 新（`front-close.txt`） |
| m10fresh | tuning（首程只读 1/1 后降级） | 十语种单句+多轮+外部 agent | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 新（`front-close.txt`） |
| m10fresh2 | tuning（第二程只读 1/1 后按协议降入调优池） | 十语种非平行分布外 1..4 轮+外部 agent | 60 | 30 | 十语种各 6 通 | human 40 / external_agent 20 | 新（`front-close.txt`） |
| j10tune | tuning（双课题联合首建高难+欲挂又止双标签调优集） | 十语种欲挂又止回马枪+静默窗抢救+外部 agent 难档 | 60 | 20 | 十语种各 6 通 | human 40 / external_agent 20 | 完整产品开场（28.5 KB） |
| j10hold | holdout（全新独立留出集，本次终验查看 1/5） | 十语种欲挂又止回马枪+静默窗抢救+外部 agent 难档 | 60 | 20 | 十语种各 6 通 | human 40 / external_agent 20 | 完整产品开场（28.5 KB） |
| j10fresh | fresh（预先登记后一次性拆封终验集，只读 1/1） | 十语种独立家族欲挂又止+外部 agent 分布外难档 | 60 | 20 | 十语种各 6 通 | human 40 / external_agent 20 | 完整产品开场（28.5 KB） |
| 合计（主测评集 / 含对照与退役留出） | | | 835 / 1015 | 522 / 612 | 十语种全覆盖 | human 695 / external_agent 140（主集） | 旧 434，新 281，完整产品 180，对照 120 |

开发重叠：原 595 通调优池加已只读 1 次并按协议降入调优池的 60 通 `m10fresh2`、再加本次围绕双课题耦合盲区专门构建的 60 通 `j10tune`（含 20 通欲挂又止临时追加需求双侧标注样本），合共 **715 通扩展调优池**参与联合五轮爬山；60 通旧 `m10hold` 已满 5/5 次退役归 `retired_holdout`；60 通独立家族留出集 `j10hold`（`jhold-061..120`）在爬山期严格封存，预先登记后完成第 `1/5` 次拆封；60 通独立家族分布外终验集 `j10fresh`（`jfresh-121..180`，剧本与 TTS 缓存 sha256 预先钉死）在锁定 `jr05` 并公开预先登记后完成一次性录制拆封终验（`1/1`）。

## 十语种与家族隔离切法

- **十种语音语言**：中文（`zh`）、英语（`en`，专门补入复杂单句与多轮对抗以打破旧 `en/single` 饱和格）、法语（`fr`）、俄语（`ru`）、阿拉伯语（`ar`）、日语（`ja`）、韩语（`ko`）、粤语（`yue`，地道粤语口语，非普通话转繁体）、马来语（`ms`）、新加坡口音英语（`en-SG`，含地道 Singlish 句末语气词与韵律提示）。
- **家族隔离**：18 个模板家族（`fam-01` 至 `fam-18`）覆盖六类会话现象（复杂单句主动收尾、模型提议后极简应答收尾、分步假预收尾继续提问、守门题陷阱、外部语音 agent 办结收尾、外部语音 agent 查单保持在线），以种子 `20261210` 按现象分层随机分入 `tuning`、`holdout`、`fresh`，每个切片各占 6 个家族（60 通），跨切片零家族重叠、与旧 2,384 句零文本重叠。
- **人声与噪声**：旧 475 通由 macOS 系统合成（中文 5 人声、英文 4 人声，80 通加背景噪声）；十语种新集由 `gpt-4o-mini-tts-2025-12-15` 直接合成 24 kHz 16-bit 单声道 PCM，每种语言覆盖 9 个不同人声（每个切片内每语种 6 个人声，均满足 `>= 3` 个人声的要求），每切片 40 通安静、20 通加确定性背景噪声。
- **留出预算**：`m10hold` 最多查看 5 次，每次查看在台账中记一行编号；第 8 轮完成第 5/5 次单次核验后预算已满，后续轮次若继续优化须按协议另建新的留出集。
- **第二批非平行分布外新鲜集 `m10fresh2`**：60 个独立家族（`fresh2-01` 至 `fresh2-60`）对应 60 个不重复领域（零跨语种平行翻译复刻），覆盖十语种各 6 通（6 个不同人声、4 通安静 + 2 通噪声，共 40 通 `human` + 20 通 `external_agent`，30 通该挂 + 30 通保持在线）与 `1..4` 轮可变长度（1 轮 10 通、2 轮 20 通、3 轮 20 通、4 轮 10 通），与既有 2,837 句零归一化重叠。

## 多模型测验组与难度等级

难度不由造数据的人主观指定，由五个跨代际与尺寸的带版本模型组成的测验组 `panel-v1-2026-12-10`（`gpt-6-luna`、`gpt-5.4-nano-2026-03-17`、`gpt-4.1-mini-2025-04-14`、`gpt-5.4-mini-2026-03-17`、`gpt-6.1-sol`）在每通录音的转写片段上独立测验后定级。锚点规则下的初始分级存于 [difficulty.json](difficulty.json)（715 通主集），首程采纳双序收尾自动机（655 通）后重测的分级存于 [difficulty-adopted.json](difficulty-adopted.json)，第 8 轮采纳节俭混合状态机 `shipped-r08-ablated`（715 通主集）后重测的分级存于 [difficulty-adopted-v3.json](difficulty-adopted-v3.json)：

- **`L1`（易）**：做错比例 `< 1/3`（0 至 1 个模型做错），655 通主集中锚点下为 490 通、`shipped-v2` 重测为 529 通；补入 60 通 `m10fresh2` 后的 715 通主集中锚点下为 546 通，采纳 `shipped-r08-ablated` 重测后升至 **581 通**（其中 `m10fresh2` 60 通由 `56` 升至 `59` 通）；
- **`L2`（中）**：`1/3 <= 做错比例 < 2/3`（2 至 3 个模型做错），655 通主集中锚点下为 100 通、`shipped-v2` 重测为 80 通；715 通主集中锚点下为 104 通，采纳 `shipped-r08-ablated` 重测后降至 **95 通**（其中 `m10fresh2` 60 通由 `4` 降至 `1` 通）；
- **`L3`（难）**：`做错比例 >= 2/3`（4 至 5 个模型做错），655 通主集中锚点下为 65 通、`shipped-v2` 重测为 46 通；715 通主集中锚点下仍为 65 通（`m10fresh2` 60 通 `L3` 为 `0` 通），采纳 `shipped-r08-ablated` 重测后进一步降至 **39 通**（较锚点下降 40.0%，下一程需专门针对模型含蓄回应与长停顿场景造新的 `L3` 对抗题）。

**全错条目核查**：715 通主集中锚点下 5 个模型全错共 39 通（`m10fresh2` 60 通零全错；`shipped-v2` 重测降为 34 通，`shipped-r08-ablated` 重测进一步降为 **28 通**）已逐通人工复核脚本标注与录下的转写（清单在 `difficulty.json` 与 `difficulty-adopted-v3.json` 的 `allWrongAudit`）。标注均正确无误，留归 `L3`。

## 旁路重问的答复层

| 文件 | 行数 | 是什么 |
| --- | --- | --- |
| `side/caller-wording.jsonl.gz` | 8298 | 旧单句通话里人说的每一句，在录下的上下文上用两版题文（`base`、`asksfix`）各问一次 `gpt-6-luna`（#2163 第二轮） |
| `side/model-offers-close.jsonl.gz` | 3905 | 旧单句通话模型侧 `offers_close` 与来电侧 `done`、`pending`、`aside` |
| `side/model-lets-go.jsonl.gz` | 2522 | 旧单句通话模型侧 `goes_on` 与 `lets_go` |
| `side/compact-guards.jsonl.gz` | 6221 | 第二轮假说（合并析取守门题 `guard_open`、`guard_noncall` 与带前文模型题）在 595 通全部片段上重问真实 `gpt-6-luna` 的答复与 `inputTokens` |
| `side/r04-calibrated-triggers.jsonl.gz` | 6637 | 第四轮假说（`keep` 并入 `later` 后的 6 道来电题与带前文序列收尾第三轮的 1 道模型题 `lets_go`）在 655 通主集全部切分与截断片段上重问真实 `gpt-6-luna` 的答复与 `inputTokens` |
| `side/r06-phase-tracker.jsonl.gz` | 4408 | 第六轮假说（助手每轮发言落定后以结构化 `input_json` 调 `decide` 节点问单道四选一阶段题 `phase`）在 655 通主集全部模型切分与截断片段上请求真实 `gpt-6-luna` 的选项概率分布、时延与 `inputTokens` |
| `side/r07-exchange-judge.jsonl.gz` | 1859 | 第七轮假说（来电静默窗口内并发调用结构化 `input_json` 的 `decide` 节点，同请求询问三选一收尾交换题 `exchange` 与二元挂断题 `hang_now`）在 655 通主集 `full` 与 `cuts` 全部 `1,859` 个候选 `(来电末句, 助手重叠或后续回复前缀)` 对上请求真实 `gpt-6-luna` 的概率分布、时延与 `inputTokens` |
| `side/r08-exchange-judge.jsonl.gz` | 3519 | 第八轮与收口终验旁路层：包含 655 通原主集无守门过滤及包络耦合静默窗（`1400..1600 / 1650..1850 ms`）下全部可达的 `3,260` 个 `(来电末句, 助手重叠或后续回复前缀)` 对，加第二批分布外新鲜集 `m10fresh2`（60 通，`full` 与 `cuts`）全部可达的 `259` 个交换对，合计 `3,519` 行在真实 `gpt-6-luna` `/v1/decisions` 上的概率分布、时延与 `inputTokens` |

## 已知的偏差与没覆盖的

1. **人声是合成语音**：覆盖了十语种多音色与背景噪声，但尚未包含真人自然发声的清嗓、笑声与非流利重音；真人语音留作后续漂移哨兵。
2. **十语种新集脚本由大模型起草，尚未经各语种母语人工审校**：360 句十语种口语与外部语音 agent 台词按地道口语习惯专门编写并经机器去重校验，但尚未按[方法论文 4.3](../../protocol/README.md#43-多语言) 逐语种请母语者人工改写复核。
3. **测验组 `panel-v1-2026-12-10` 的局限**：受限于当前本机可用密钥，五个测验模型均来自 OpenAI 家族（跨四档尺寸与两套接口），且四个 `/v1/responses` 模型以整通分段列表单次结构化请求打分（依赖提示词约束仅看前缀片段 `0..i` 并合并守门分，未设多次采样平均）；后续接入多厂商网关密钥后应升级为跨厂商、逐前缀因果多次采样的 `panel-v2`。
4. **旧 434 通录在旧交代下，旧单句 342 通带旁路平移近似**：新录十语种套件全部在完整实时触发下直接录得，无平移近似。
5. **新集原始录制存档**：首程与第 3、5 轮十语种新录原始 JSON、录制日志与语料生成脚本打包在本机主检出 `tmp/archive/live-hangup-multilang-raw-20261210.tar.gz`（sha256 记于 `manifest.json` 的 `multilangRawArchive`）；第二批分布外新鲜集 `m10fresh2` 的 60 通原始 JSON、录制日志与生成器打包在本机主检出 `tmp/archive/live-hangup-m10fresh2-raw-20261210.tar.gz`（sha256 记于 `manifest.json` 的 `m10fresh2RawArchive`）。

## 怎样加载与核对

- **评测脚本**（`bench/`）直接读文件并逐个核 `manifest.json` 的 sha256；读到 LFS 指针或哈希不符立即非零退出。
- **核对卡头**：`uv run --no-project --with datasets==5.2.0 python -I ../../protocol/tools/load_check.py .` 逐个子集与切片离线加载并核对行数。

返回 [课题入口](../README.md)。
