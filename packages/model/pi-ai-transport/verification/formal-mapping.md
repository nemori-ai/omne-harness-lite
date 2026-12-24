# 计量快照模型与源码映射

本模型对应包组规格「[不变式](../../SPEC.md#不变式)」MD-23 的完整计量输入一致性。[证明](proofs/measurement-snapshot.md)给出逐动作人工归纳；[模型](models/measurement/MeasurementSnapshot.tla)定义行为。它不证明供应商算法或tokenizer实现。

| 模型状态或动作             | [measurement.ts](../src/chat-completions/measurement.ts) 的实际对应                | 责任                                                                 |
| -------------------------- | ---------------------------------------------------------------------------------- | -------------------------------------------------------------------- |
| external                   | 调用方交入的measure与calibration，包含全部嵌套数据                                 | 调用方可在首await后修改自己的对象                                    |
| Begin、owned               | measureCalibrated在await前对消费facts与calibration执行structuredClone              | transport拥有本次调用的自有值；未消费的assembled不进入快照           |
| countSource、CountFinished | calibratedAmount消费owned.tokenInput、units、calibration与media，再await tokenizer | family/transport拥有计量语义，tokenizer只计给定序列                  |
| Digest                     | calibratedDigest读取同一measure与calibration快照                                   | 摘要来源与计数来源一致                                               |
| Checks                     | inputCheck和exactChecks读取同一measure快照                                         | context、limits、supplier、media、requestBytes不会因外部mutation改变 |
| Mutate                     | 任意调用方异步修改，模型可在每两步之间发生                                         | 无需假定调用方对象在等待期间被冻结                                   |

规则配置与函数是提供者能力，不是本次输入数据。它们必须保持本次调用的规则含义。主体身份不在本模型中，也不克隆或序列化principal。Model.acquire对完整profile的自有快照属于 [Model preparation](../../model/src/preparation/resources.ts)，必须在第一个供应商异步取得之前完成。RQ还有自己在复用key之前取得快照的义务，不能以transport已经快照取代它。

## 配置预期

[expect.txt](models/measurement/expect.txt)逐项列出结果。

| 配置              | 预期                                                |
| ----------------- | --------------------------------------------------- |
| `positive`        | 无反例。四个输入分量各取0/1，并允许任意外部mutation |
| `bad-live-digest` | 在await后从external生成摘要，命中 `DigestSnapshot`  |
| `bad-live-checks` | 从external生成预算检查，命中 `CheckSnapshot`        |

[chat-completions-measurement.spec.ts](../tests/chat-completions-measurement.spec.ts) 的异步mutation场景承担实现符合性。模型变异不是源码变异。模型不做TypeScript精化、结构克隆运行时、哈希抗碰撞、序列化键序、校准算术、BPE或完整应用性能证明。

# 缓存标记模型与源码映射

本模型对应包组规格「[不变式](../../SPEC.md#不变式)」MD-73：Messages 引擎一次请求的缓存标记放在哪。[模型](models/cache-marks/CacheMarks.tla)把一条链上的请求排成块，上游按显式标记保存条目，穷举内容增长、历史被改写与时间流逝的全部次序。

| 模型状态或动作 | 引擎里的对应 | 责任 |
| --- | --- | --- |
| `blocks` | 一次请求的线上前缀：第 1 块是工具声明，第 2 块是系统提示词，其余是历史 | 引擎把请求排成块 |
| `Marks` | Messages 引擎的 `cacheMarks`：末尾、上一次的末尾、系统提示词、落脚点、工具声明，按这个次序取到槽位用完 | 引擎 |
| `ledger` | 上一次发出的前缀指纹里的标记位置与有效期 | 发出记录 |
| `entries`、`Found` | 上游的条目与回看：标记读它之前 `Reach` 个位置以内、与请求相等、有效期类别可读的最长条目 | 上游，实测 |
| `Send` | 引擎编码一次请求并拿到这次的缓存用量 | 引擎 |
| `Grow` | 两次请求之间历史只追加 | 调用方 |
| `Rewrite(p)` | 请求从第 `p` 块起被改写：压缩是历史的第一块，略去图片与略去推理状态在历史中间，系统提示词变了是第 2 块 | 调用方或 Model 自己 |
| `InnerRenew` | 上游把被读过的较短条目一并续期。实测为真 | 上游，实测 |

回看范围、槽位数、有效期与请求长度都按比例缩小：回看 2 个位置，槽位 4 个或 3 个，长有效期 3 拍，请求至多 7 块。模型不做 TypeScript 精化；实现符合性由以本模型为判据的性质测试承担。模型只排一条链上的请求：声明只有开头会再来的几次请求各是一条链，不在模型里，由 `messages-marks.spec.ts` 经同一份上游仿真核：头一次写开头，其余只读，会变的部分从不写。

## 配置预期

[expect.txt](models/cache-marks/expect.txt)逐项列出结果，`run-tlc.sh` 逐份运行并核对。

| 配置 | 预期 |
| --- | --- |
| `positive`、`positive-short`、`positive-three-slots` | 无反例。长有效期、短有效期、只有三个槽位 |
| `bad-no-guard` | 新增超过回看范围而不补上一次末尾的标记，命中 `ReadsTheBest` |
| `bad-guard-too-wide` | 补标的门槛放到回看范围之外，命中 `ReadsTheBest` |
| `bad-no-anchor` | 历史中间被改写而没有落脚点，命中 `ReadsTheBest` |
| `bad-no-system-mark` | 没有系统提示词的标记，命中 `StaticSurvives` |
| `bad-no-tools-mark` | 没有工具声明的标记，命中 `ToolsSurvive` |
| `bad-no-priority` | 三个槽位而不按次序取舍，命中 `MarksLegal` |
| `bad-env-no-inner-renew` | 上游不把较短条目续期，命中 `ToolsSurvive`。它记下设计依赖的那条上游语义 |
