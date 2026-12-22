# 参与 omne-harness-lite 的研发

本指南面向开发者与 coding agents，说明怎样把问题、设计或实现整理成可审阅的变更。
项目处于设计与实验阶段；项目方向见 [README](README.md)，工作约定见
[AGENTS.md](AGENTS.md)，环境和操作入口见[开始工作](#开始工作)。

## 目录

- [确定变更范围](#确定变更范围)
- [开始工作](#开始工作)
- [形成可审阅的交付](#形成可审阅的交付)
- [提交与 PR 表达](#提交与-pr-表达)
- [评审与接受](#评审与接受)
- [维护这份入口](#维护这份入口)

## 确定变更范围

先说清要解决的问题、预期结果和受影响范围。问题报告提供可复现步骤、实际与预期
行为、相关版本和必要证据；设计任务说明目标、约束、已知事实与尚待确定的部分。
产品需求的接收、澄清与设计工作进入私有工作区 [.meta_harness](.meta_harness/AGENTS.md)，
加载什么技能见[根 AGENTS.md](AGENTS.md#按任务展开)。
本项目已有[项目要求](docs/requirements.md)、[技术架构](docs/architecture/README.md)、[领域设计](docs/domains/README.md)与一批
[产品设计正文](.meta_harness/design/product/README.md)作为明确输入，保留确认范围与精确修订；
有 Issue、提案或任务记录时直接引用，**避免另写一份同义需求**。
`.meta_harness/` 与仓库其余部分的职责边界见[根 AGENTS.md](AGENTS.md#知识放哪)。

| 变更类型                                                     | 从哪里推进                                                                                                                                                      |
| ------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 已有规则内的文字、链接、工具修复或实现修正                   | 定位内容所有者或精确契约，在任务范围内修改并做相称验证；不要求另造提案或决定                                                                                    |
| 新需求、新能力，或职责、身份、授权、生命周期、失败等语义变化 | 定位要求、架构、领域或产品拥有者；必要政策未明确时，只暂停依赖它的实施                                                                                          |
| 新观察挑战已有决定                                           | 定位现行承诺与范围，在任务 tmp 提供反例和比较；当前正文经明确接受后修订，观察不自动改变承诺                                                                     |
| 发布或修订正式规格                                           | 按根入口的[信息权威与演进边界](AGENTS.md#信息权威与演进边界)维护唯一承诺源、接受依据和消费者；同步公开类型、必要行为契约、模型及真实消费者，不保留被取代源      |
| 衔接能力规格、提供者设计与实施交接                           | 按根入口的[知识放哪](AGENTS.md#知识放哪)定位当前承诺，按[就绪范围](docs/architecture/assurance.md#区分四层就绪状态)明确就绪范围，并同步受影响消费者与未完成义务 |
| 创建或维护 skills 及宿主适配                                 | 在 [.meta_harness/agents](.meta_harness/agents/README.md) 修改源；加载什么写作技能见[根 AGENTS.md](AGENTS.md#按任务展开)                                        |

用户已明确的要求和任务授权是开展工作的依据。关键歧义或缺少必需输入时，提出
最小澄清，继续不依赖该缺口的工作；不要把假设写成已确认需求。知识该落在哪一区、
谁拥有哪份含义，归 [design/AGENTS.md](.meta_harness/design/AGENTS.md) 的准入；本页提供贡献入口。

## 开始工作

读根 [AGENTS.md](AGENTS.md) 和要改的目录里的局部约定，再沿它们给的入口展开。Codex、Claude Code 与 Cursor
共用这套项目指导，`CLAUDE.md` 引用同级的 `AGENTS.md`。进入 `.meta_harness/` 之后按它的局部地图展开；
它保存可迁出的设计方法与 agent 能力，根下的宿主目录只是指向生成物的软链接，不直接改。

研发品味按 AGENTS.md 及其引用判断，不把上游项目的贡献门槛或生产兼容政策自动搬到本项目。
新增依赖要说明它解决什么问题、为什么合适。

### 准备检出

先核对实际的检出、分支和已有改动。检查与依赖在实际使用的那棵树里准备，不拿别的树的结果当这棵树的验证。
工作树统一放在主检出根的 `.worktrees/` 下。一个会话一棵工作树，一棵树同一时间只有一个写者。

```sh
git rev-parse --show-toplevel
git branch --show-current
git status --short
git submodule update --init
uv sync --locked
pnpm install --frozen-lockfile --ignore-scripts
pnpm run prepare:native
uv run --locked python .meta_harness/tooling/src/initialize_agents.py --project-root .
```

- 外部技能集 pqw-skills 是子模块。新检出与新工作树都先初始化它，否则最后一条生成 agent 投影的命令会失败。
- 需要 Git、Bash、0.13.x 的 [uv](https://docs.astral.sh/uv/getting-started/installation/)、任意 12.x 的 pnpm 与 24 及以上的 Node。开发用的 pnpm 与 Node 由根 `package.json` 的 `packageManager` 和 `devEngines` 指定：在检出里运行的 pnpm 自己切到 `devEngines.packageManager` 的精确版本，经 pnpm 起的根脚本、成员脚本与 `pnpm exec` 运行在 `devEngines.runtime` 的 Node 上（缺失时下载）；`engines` 只表示产品支持的 Node 下限。`check` 的启动段核对这些版本，不符时第一步失败并给出修法。uv 的版本范围是 `pyproject.toml` 的 `required-version`，Python 版本是根 `.python-version`，由 uv 管理，不依赖系统里恰好有 `python`。
- 安装照锁文件进行，禁用依赖脚本；随后 `pnpm run prepare:native`（[prepare-native.mjs](scripts/prepare-native.mjs)）显式构建 `allowBuilds` 放行的 node-pty（在 macOS 上给 `spawn-helper` 补执行位），并核对或构建 `rust/prebuilds/` 下的纯计算原生算子（`darwin-arm64` 与 `linux-x64`，Rust 版本由根 `rust-toolchain.toml` 钉住；改了 `rust/` 源码后运行 `CARGO_TARGET_DIR=/data/omne-target pnpm run prepare:native -- --build-rust` 重编，跨编译 `linux-x64` 用 `cargo zigbuild --release --manifest-path rust/Cargo.toml --target x86_64-unknown-linux-gnu`；缺少产物或无 Rust 工具链的环境自动回退到 TypeScript 基准实现）。凡是重建 `node_modules` 的安装之后都要运行 `prepare:native`。node-pty 由 node-gyp 构建，需要 Make；Node 24 及以上还需要支持 C++20 的编译器。系统编译器太旧时用 `CC`、`CXX` 指定合适的，不改依赖源码，不跳过原生检查。
- 支持在 macOS、Linux 与 Windows 上开发。根与成员的 `package.json` 脚本经 pnpm 内置的 shell 模拟器运行（`pnpm-workspace.yaml` 的 `shellEmulator`），Windows 上不需要设置 `script-shell`：安装、`build`、`typecheck`、`check:plan` 与成员的 `build`、`typecheck`、`test*` 在 PowerShell 里也能运行。调用 `./scripts/*.sh` 的根脚本（`check`、`admission`、`preflight`、`format:*`、`test:format`、`check:design`、`metrics`）与 pre-commit 钩子仍在 Git Bash 里运行。Windows 上只支持 PATH 上有 `pnpm.exe` 的装法（独立安装、mise 等）；经 `npm install -g` 装的 pnpm 12 没有验证。也可以在 WSL2 里检出，但经 `/mnt/` 访问 NTFS 很慢。
- macOS 上的原生助手与试验窗口（`packages/computer/computer-helper`、`packages/computer/computer-testbed`）用命令行工具里的 `swiftc` 构建，要 Swift 6 与 macOS 14 以上；别的系统跳过。会占用屏幕的用例只在设了 `OMNE_TESTBED_SCREEN=1` 时跑。
- 环境报了看不懂的错时，读 `omne-card` 技能的参考页「检出、投影与宿主的坑」。

### coding agent 的插件与技能

参与研发维护之前，在自己实际使用的宿主里装好项目指定的插件与技能。来源、固定的版本与安装步骤归[生成工具说明](.meta_harness/tooling/README.md#在宿主里安装)。普通的应用操作与独立消费成员不需要它们。

### 形式工具链

只有任务要跑形式模型时才准备。`pnpm run check:formal-tools` 检查环境，并报告它读了哪些变量。它只接受钉住的 tla2tools 发布文件，摘要不同时报 `MISMATCH` 并退出 1。
本机装了，不代表新工作树、云端镜像或 CI 也有；非登录 shell 要显式传入所需的变量。缺工具时报告没有执行，不写成通过。

### 云端环境

两处云端环境的源与说明各在自己的目录：Cursor Cloud Agent 在 [`.meta_harness/agents/cloud/cursor/`](.meta_harness/agents/cloud/cursor/README.md)，Claude Code on the web 在 [`.meta_harness/agents/cloud/claude-code/`](.meta_harness/agents/cloud/claude-code/README.md)。改环境时改那里的源，再重新生成投影。密钥与令牌只放在各自平台的密钥设置里，不写进仓库。

### 过程材料

单次的计划、评审与执行的输入输出写在本工作树的 `tmp/<任务>/` 下，不提交。接受者要据以判断的证据贴到卡评论里；只放在任务 tmp 的证据，换了会话或机器就读不到。

## 形成可审阅的交付

一次交付围绕一个可解释的目标组织；为实现该目标必须一起变化的代码、规格、文档
和验证可以跨目录、跨包提交。无关改动应拆开，避免增加评审负担。

提交给审阅者的说明应足以脱离当前对话理解：

- 具体问题、预期行为和实际改变，以及采用的需求、设计或规格版本。
- 影响的边界、取舍、未决项及需要重点审阅的地方；只有实际相关时才展开。
- 实际执行的验证及结果，必要的复现方式；未执行、失败和未覆盖项分别说明。
- 改了产品源码的交付，附收口的结构读数与差分变异摘要，命令见[根 AGENTS.md](AGENTS.md#pqw-skills-接入)：
  它对应哪个提交、工作树是否干净；基线以来改动的函数里超阈值的，逐条写已处理或保留理由。
  度量是抽查线索，不代替上面的验证。

按[质量论证](docs/architecture/assurance.md#按成果和风险验证)选择检查。新增测试应保护改变的可观察
行为；局部文字修复无需为凑数量编写测试。修改行为时同步其所属说明、示例或契约，
修改目录和入口时同步导航。不能靠重写预期或放宽检查隐藏尚未解决的冲突。
skills 变更一并交付 canonical 源、宿主适配与生成产物，运行 `pnpm run check:agents`
和相关检查；生成、宿主加载及模型行为的证据分别陈述。

本地 diff、设计稿和远程 PR 使用同样的交付信息要求；已有 Issue/PR 时关联其记录。
标题与正文按[提交与 PR 表达](#提交与-pr-表达)组织；已有 Issue/PR 可关联，不要求先建 Issue。

使用 AI 辅助不改变权责归属。指导和调用工具的人对最终内容、事实来源和验证声明负责，生成成功不等于验证。

工作和临时分支名以负责人的 git username 开头，例如 `panqiwei/meta-harness`。共享的 `main`、`integration/<track>` 和 `stable` 使用[进轨道](.meta_harness/agents/skills/omne-card/canonical/SKILL.md#进轨道)规定的名称。不用 `harness/`、`codex/`、`claude/`、`kimi/`、`cursor/` 或 `deepseek/` 这类工具或 agent 前缀。

commit 的 author 与 committer 只有实际负责的人。commit、PR 标题和描述不写 `Co-Authored-By: Claude`、`Generated with <agent>` 等作者式工具署名；宿主自动附加的同类提示也不采用。agent 参与产出的提交在信息末尾带两条来源 trailer：

- `Harness: <宿主名>`，例如 `codex` 或 `claude-code`。
- `Agent-Role: <角色名>`，主会话写 `main`。

署名回答谁负责，来源回答怎样产生；来源不表示作者身份，也不转移责任。可以用 `git log --format='%h %(trailers:key=Agent-Role,valueonly)'` 按来源复核。[提交署名检查](tools/repo-toolchain/SPEC.md#提交署名)拦作者式工具署名，但不能判断哪些提交实际有 agent 参与或来源是否如实填写。

## 提交与 PR 表达

本节拥有 commit/PR 的书面约定；模板是填写提示，开 PR 与 gate 的步骤归 [`omne-card`](.meta_harness/agents/skills/omne-card/canonical/SKILL.md#进轨道)。
这不增加 CI 类型门、合并硬线或自动发版；机器执行范围仍归现有检查器。

### 标题与提交正文

commit 和 PR 标题用 `type(scope): 具体改变`，scope 可省略。类型和 scope 用英文，
scope 取稳定的包、领域或工具名；描述默认中文，也可用英文，标识符保持原文。
标题说明结果，例如 `refactor(manifest): 分离纯入口与 Cordis 绑定`，不写任务阶段号或泛称“优化”。

| 场景       | 类型       | 主要结果                                     |
| ---------- | ---------- | -------------------------------------------- |
| 产品能力   | `feat`     | 新增可观察能力                               |
| 文档与指导 | `docs`     | 改变说明或规则；仍沿其拥有者取得必要接受     |
| 问题修复   | `fix`      | 修正违反现行承诺的行为                       |
| 重构       | `refactor` | 保持业务语义，调整职责、结构或维护成本       |
| 性能优化   | `perf`     | 有实际测量支持的性能改善，复用 refactor 模板 |

`test/build/ci/chore/revert` 用于对应工作，使用简短默认入口。混合变更按主要结果选 PR 类型，
单个 commit 按自身内容选类型；修复中的必要重构仍可用 fix，无关目的拆分。
标题分类不降低契约修订、模型或产品政策的接受要求。

正文需要时在标题后空一行，写当前问题、必要理由和最终改变，不记尝试过程。
破坏性公开契约变更用 `!`，正文加 `BREAKING CHANGE:` 说明变化、消费者迁移和旧入口删除。
内部文件移动不自动算 breaking；前发布阶段的消费者同步迁移政策保持。
commit的人类署名及`Harness`、`Agent-Role`来源trailer按[交付规则](#形成可审阅的交付)维护。任务决定保留在真实Issue，并绑定精确交付修订与范围。

```text
docs(pr): 提供分类模板与交付写作 skill

统一标题和报告说明，按变更类型组织审阅重点。

Harness: codex
Agent-Role: main
```

squash 标题按最终 diff 整理，正文只保留必要理由和结果，并保留适用 trailer。
不拼接中间commit、PR长表或临时证据。新Issue交付协议使用普通引用，禁止以`Closes`等自动关闭关键字代替具名接受。只有明确采用自动关闭的其他范围才使用关闭关键字。

### PR 正文与报告

开头说明具体问题和最终效果，再给必要边界、验证和具体审阅问题。按最终 diff 更新正文，
删除占位、失效结论和不适用块；实质缺口不能随裁剪消失。短改动可用几句话。
比较数据用窄表格，调用关系或时序用必要小图，长明细可折叠；重大红项和未知须在摘要中可见。
不写文件流水、讨论史、派发和进度；具体版式沿所选写作方法，项目报告义务由本节维护。

| 信息               | 提供条件                                                             | 最低内容                                                                                                                                  |
| ------------------ | -------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------- |
| 任务与依据         | 各类型按实际任务及影响填写                                           | 适用任务卡的真实身份、交付修订、精确范围、长期依据及验证；六类工作共用同一报告协议                                                        |
| 架构与复杂度       | 修改产品源码                                                         | BASE/HEAD 或实际未提交候选字节、dirty 状态、实际比较坐标、范围/约束版本、摘要原文与入口、引入/解决/保留及逐条红项处置；unknown 与偏离分开 |
| 差分变异           | 修改产品源码，沿现行入口执行                                         | 实际范围、被杀/存活/无覆盖/超时/错误；存活与无覆盖原样列出，复跑确认和处置分开                                                            |
| 测试覆盖率         | 修改产品源码                                                         | 受影响成员的实际维度、分母、未覆盖位置及风险；没有可比基线不宣称提升                                                                      |
| Profiling          | 较大/复杂 feature、改变用户交互主路径的 feature，或性能/资源相关变更 | 有界代表性负载、阶段/热点、相关指标、环境/方法和局限；明确问题的处置与同口径修复前后结果；全新路径无旧基线时报告当前画像                  |
| 行为/模型/独立验收 | 本次变化触发既有承诺或风险要求                                       | 实际结果、前提和范围；普通测试不冒充形式证明或独立验收                                                                                    |
| Demo               | feature 明确写有无；其他类型有可体验效果时写                         | 对应版本、准备、访问/命令、操作→预期、有效期及真实/mock 区别；无 demo 说明原因及替代入口                                                  |
| 审阅重点           | 所有类型，短改动可一句                                               | 具体路径/符号/条款、为什么重要及要核对的问题，不只写“请看核心代码”                                                                        |

报告先写结论、范围、结果与限制，再给可访问入口和必要方法；长报告可折叠，但链接不替代摘要。
状态区分已执行、未执行、不适用、执行失败；缺数据不写成零。命令归
[根 AGENTS.md](AGENTS.md#pqw-skills-接入)，读数的节奏归 pqw `slice-closeout`。
现有覆盖率以成员自己的语句行覆盖和 CRAP 为主，不虚构分支或改动行覆盖；变异只跑快层和本成员，
跨成员、子进程、慢层等未量到部分写清。超时/工具错误不冒充断言杀死，高覆盖率不代表断言充分。
工具可提供分母时同时给覆盖/总数，新增代码改变分母也须说明。不为报告增加数值硬线。

Profiling 的触发依据包括新的跨包链路、多阶段并发/恢复或资源生命周期、大规模数据/持续负载，
以及用户等待、输入、反馈、退出主路径的变化。按实际路径选择有界测量，不自动跑完整基准或付费调用。
没有环境时说明未执行及留下的未知；没有同口径旧路径就不造收益比例。

Profiling 发现可复现、已有原因证据的明显性能问题时，不能只记录报告。
对本 PR 引入、或实际触及且可以局部修复的问题，交付前必须顺手修复，并验证行为保持。
报告应写明触发负载、原因、具体改动和同口径复测结果，保留原数据与测量限制。
只有耗时观察、尚无原因证据时，先做有界定位，不把推测写成瓶颈或修复成果。
处理范围限于本 PR 和实际触及路径，不扩展成全仓性能整改。
确需跨出该边界、改变现行承诺或增加新机制的问题，记录理由和剩余影响，返回其拥有者处理；
这类未修问题保持可见，不能以报告齐全冒称已经解决。

### 在开工时准备可比较数据

先固定任务 BASE、影响范围、需要的报告和采集时点。修改产品源码时，采集点按 pqw `slice-closeout`：
切片只打开工包写的关键位置，整程改动的全量读数一次；不要求每个 commit 跑全量扫描。
过程数据归本工作树 `tmp/<task>/`，本地路径只供有权限的接受者使用；GitHub 读者需要独立可读的摘要，
不能假定他们能打开本地路径。可复跑资源和终态规则仍归其拥有者，不新建永久 evidence 台账。

最终 BASE→HEAD 差分与“在已记录快照中观察到”的整改汇总分开：

- 基线旧问题的解决与保留分别报告，不混入本 PR 引入后解决的计数。
- 对可比复查快照中相对 BASE 的新项去重，分别统计最终已消除和仍保留的项；偏离与超阈值函数独立计数。
- 缺中间快照时，中途引入后解决的数量写未知；部分快照不能代表全过程。
- 明确每个工具实际 BASE/merge-base；规则、阈值、提取器或范围变化不直接算整改收益。
  函数移动须按同一身份/迁移映射匹配，匹配不明标未知。

指标下降或静态符合不代替行为保持；重构说明相关不变式、消费者迁移和成本是否转移。

## 评审与接受

架构设计形成可识别的待审稿后，派只读子代理按 `harness-design-handbook` 的评审判据进行独立评审，
提供目标、版本或快照、范围及相关需求依据与覆盖缺口；接受设计时固定所消费的
需求修订与确认范围，使后来者能恢复同一基线。普通局部修改按相关检查和任务要求审阅。
发现问题后回到拥有该含义的材料修正；涉及实现的检查应覆盖实际交付状态。

评审及交付结论区分语义接受、提供者可实施、应用装配和实际验证的范围；设计
中的关键跨能力交接加载 `harness-design-handbook`，按[消费者视角的完整动作链](.meta_harness/agents/skills/harness-design-handbook/canonical/references/review/expression.md#消费者视角走查)核对，再沿[可观察结果反查](.meta_harness/agents/skills/harness-design-handbook/canonical/references/cordis.md#反向核对与停止)检查性质与证据范围。

评审意见、设计接受、实现完成和验证通过分别记录。政策与正式规格的接受、部分
当前采用范围归唯一承诺拥有者；正式RFC与Issue决定按[知识放哪](AGENTS.md#知识放哪)维护，其余接受或取代过程放工作树tmp。
合并、推送、发布或部署依任务授权执行，评审结论和本指南本身不授予这些动作的权限。

## 维护这份入口

本页拥有贡献者交付信息与协作入口；环境操作归[开始工作](#开始工作)，
设计知识的准入与归属归 [.meta_harness](.meta_harness/AGENTS.md)，命令实现归工具与脚本。
调整其中一项时先修改其所有者，再同步必要入口；
不要在多份贡献指南、PR 模板和 AGENTS.md 中复制一套会独立演化的规则。

共享分支交付经 PR 进入，步骤归 [`omne-card`](.meta_harness/agents/skills/omne-card/canonical/SKILL.md)，准入的时机归[准入证据怎样取得](.meta_harness/agents/skills/omne-card/canonical/references/admission-evidence.md)；结果接受与关闭归[决定记录](.meta_harness/agents/skills/omne-card/canonical/references/decisions.md)。技术运输不自动生成 Closes。
