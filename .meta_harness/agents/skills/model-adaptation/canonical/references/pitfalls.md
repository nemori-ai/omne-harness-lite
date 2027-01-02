# 测到过的坑

每条都是经 OpenRouter 的真实请求量到的。测量日期写在条目里；上游会变，用之前按 [facts.md](facts.md) 重测。

## 推理块

- **较新的 Claude 型号把推理块绑在前缀上（2026-11-18）。** Fable 5.1、Fable 5.2、Opus 5.5、Sonnet 5.5、Haiku 5.5：前面的任何内容变了（删一条提醒、改一条消息、改系统提示词、工具表多一个工具），带回的推理块被丢掉，Messages 接口在 `input_transformations` 里报告 `thinking_dropped`、原因 `prefix_binding_mismatch`。Opus 5 与 Sonnet 5 没有报告。所以请求要只追加。
- **文档说会答 400，实测是悄悄丢掉（2026-11-18）。** 前缀对不上时四家上游都答 200 并报告丢弃，没有一次 400。
- **Opus 5.6 与 Sonnet 5.6 同样绑前缀，同样不答 400（2026-12-22）。** 改首条消息里的一个词、加系统提示词、加一个工具，都答 200 并报告 `prefix_binding_mismatch`，请求带不带 `block_binding` 都一样；迁移指南说缺省答 400。只在消息末尾加一个空格不算改动，推理块照样计入：测绑定要改字词，不要只加空格。
- **推理块还绑型号，方向不对称（2026-12-22）。** Opus 5.6 收 Sonnet 5.6 的推理块；Sonnet 5.6 不收 Opus 5.6 的，答 200 并报告 `model_binding_mismatch`。
- **经 chat-completions 看不见丢弃（2026-11-18）。** 同样的改动经 chat-completions 发，响应里没有任何地方说推理块被丢了；签名改坏的推理块也答 200，输入 token 不变。要知道推理状态的去留，走 Messages。
- **OpenAI 的密文改坏是悄悄丢掉（2026-11-18）。** Responses 上 `encrypted_content` 被改坏答 200，输入 token 等于不带推理项时。
- **上游不同，格式名不同（2026-11-18）。** GPT-6.2 经 chat-completions 时多数请求没有 `reasoning_details`，有的一次格式名是 `azure-openai-responses-v1`。固定上游。

## 缓存

- **每轮挪动的显式断点从不命中（2026-11-18）。** Responses 上把 `prompt_cache_breakpoint` 打在最新一条消息、每轮挪位置，等于每轮改了前面的内容：三轮会话每次都全部写入、读到 0。改成自动缓存加会话级的 `prompt_cache_key`，第二轮起读到 99.6%。「同一个请求发两次，第二次命中」只说明缓存能用，不说明一个会话里能命中；要按会话那样只追加着测。
- **GPT-6.2 的系统提示词放哪决定命中率（2026-11-18）。** 放在 `instructions` 字段命中两成多；作为 `input` 里第一条 `developer` 消息命中九成五。

## 流式

- **5.6 的推理摘要整块到达（2026-12-22）。** 每个推理块只有一个带文字的 `thinking_delta`，在推理结束时到；较早的型号边想边发。界面在这之前只知道「在推理」。

## 用量

- **Responses 的 `input_tokens` 含缓存读与写（2026-11-18）。** 例：`input_tokens` 3663、`cached_tokens` 3465、`cache_write_tokens` 195。账目里的输入是没经过缓存的那部分，要扣掉两项；Messages 的 `input_tokens` 原本就不含。只看字段名会算两遍。
- **有的记录有意把输入记成未知。** 用 `unknown-scope/1` 用量规则的记录，上游照常报告缓存读与写，但账目的输入是未知，真实模型矩阵量不到它的命中率。这是记录的选择，不是上游没报。

## 消息形状

- **新的 Claude 型号不接受预填（2026-11-18）。** Haiku 5.5 对末条是助手消息的请求答 400：`This model does not support assistant message prefill.`
- **Gemini 把排在最后的 `system` 消息移出回合（2027-01-01）。** 历史是用户、助手、再一条 `system` 提醒时答 400：`Requests ending with a model turn are not supported.`同样的话放进带 `system-reminder` 标签的用户消息就收。提醒后面还有用户消息时看不出来，所以要单独测「提醒是最后一条」。Grok 与 Qwen 两种写法都收。
- **Messages 上的推理档位只接受 `low` 到 `max`（2026-11-18）。** Haiku 5.5 对 `none` 与 `minimal` 答 400。

- **带着工具又约束输出形状，多数上游就不再调工具（2027-01-01）。** 题目明明要先读文件，DeepSeek、GLM、Kimi、MiMo 仍直接编出一份合形状的答案，答 200，不报错；JSON 模式也一样，还常把工具的参数当答案写出来。Gemini 把工具与形状一起编成约束，工具多了答 400。Claude、OpenAI、Qwen4 Max 两样都做得到。传输层因此在带工具时只用话说明形状，不约束；新接一家照旧按这条规矩走，不用测它撑不撑得住。
- **有上限而不写 `items` 的数组，会让整个请求被拒（2027-01-01）。** 工具参数里有 `{"type":"array","minItems":1}` 时，Qwen4 35B（`alibaba`）答 400 `Invalid request parameters`，DeepSeek V4 Flash（`deepinfra`）答 400 `Invalid grammar specification: 'triggers'`；补上 `"items":{}` 就收。探针只带一两件简单的工具看不出来，要带上产品真实的全套工具再测一次。

## 上游还在不在

- **端点清单里有，不等于调得通（2027-01-01）。** Kimi K2.7 Code 的端点还列着 `moonshotai`，真发请求答 404 `Not found the model`；Gemini 4 Argon 的清单里已经没有 `google-ai-studio`。核一批记录还能不能用，逐条发一次短请求，不要只读清单。先查厂商的停用公告，再定换上游还是撤。

## 请求多大

- **同一个型号，上游不同，上限差几倍（2026-12-26）。** Gemini 经 `google-ai-studio` 超过 20,000,000 字节答 413 并说出上限；经 `google-vertex/global` 是图片内容不超过 30 MB；OpenAI、Claude、GLM、MiMo 60 MB 都收。没测更大的。
- **「Downloaded image content cannot exceed 30MB」是网关下载图片的上限，不是型号的（2026-12-26）。** Kimi、Qwen（`alibaba`）与 Vertex 上的 Gemini 都见过这一句。
- **上限不用一个个写进记录也走得下去。** 上游答 413 时，那次调用自己缩到三分之二再发。写进记录省的是撞的那一次上传：30 MB 在 35 Mbps 的上行要十秒。

## 失败

- **同一个状态码可以是两件事（2026-12-26 核对文档）。** 403 可以是钥匙没权限，也可以是内容被审核拦下；429 可以是一会儿就过去的限流，也可以是账户没钱；400 可以是写错了，也可以是太长。先看错误里的名字，没有名字才看状态码。
- **200 也可以是失败。** 流开始之后头改不了，错误在流里；不流式的也可能答 200 而正文只有一个 `error`。

## 做法上的坑

- **题太容易，模型就不推理，带回一项测不了（2026-12-22）。** 自适应推理的型号对一句话能答的题直接作答，响应里没有推理块。探针用一道要数数的题；仍没有推理块时换更难的题，不要把「没有推理块」记成事实。
- **给缺省会话换一家的型号，夹具里写死的应答方会一起错（2026-12-22）。** Messages 接口的流报告应答的上游，引擎拿它对固定的上游。脚本化网关在帧没写应答方时报请求固定的那个上游，所以夹具不写 `provider`，只在测「应答方不对」时写。

- **缺省关着的型号在会话里选不了。** 一个型号不在发行缺省开着的集合里，新租户的列表里它带 `enabled: false`、不可选，会话选它答 `excluded`。发行树上的用例要用它，先替租户打开（`tests/support/model-switches.ts` 的 `setModelSwitches`）；真实模型矩阵开跑前已替它的租户打开全部要量的型号。
- **记录的依据文字也进指纹。** 只改了一句依据，修订号也要升，录制件与采用指纹跟着换。
