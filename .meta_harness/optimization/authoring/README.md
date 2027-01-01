---
topic: authoring
piece: 工具、Skill、Agent 定义（给 agent 写拓展用的那一部分）
status: 卡 #2351 机制已交付。第 5 轮（2026-12-19）逐行审读后，调优轮里对着具体开发题的约 20 处文字已剥除，下面各轮的开发集读数带着这部分拟合、不当作泛化的证据；剥除之后的版本见 rounds/r05/README.md；它的第一份读数与里外差距见 rounds/x02/README.md
anchor: 轨道 7d1e3a25c7（2026-12-15），卡 #2351 的起点
---

# 课题：authoring

量并改进一件事：一个读不到 harness 源码与安装目录的 omne agent，能不能按用户的一句话把一样拓展做成。拓展指 Plugin、各类官方资产的定义与 DRB 的定义。受益的是让 agent 给应用加东西的人，和动手写的 omne agent 自己。

这个课题由卡 [#2351](https://github.com/nemori-ai/omne-harness-lite/issues/2351) 带出来。那张卡改机制，本课题先当它的验收量具，之后用来调字。

## 怎样读这个课题

| 你要做什么 | 读什么 |
| --- | --- |
| 知道现在怎样与完整技术报告 | 本页与 [report/README.md](report/README.md) |
| 知道量什么、怎样算做成 | [problem.md](problem.md) |
| 起一次盲测 | 本页的「环境」与「怎样跑」两节 |
| 写或改一个任务 | 数据仓库 `authoring/README.md`（数据说明书）与 `slots.tsv`（槽位表） |
| 找外部做法 | [sources.md](sources.md) |
| 改规则本身 | 规则的权威不在本区，在下一节链到的规格 |

## 现行做法

规则的权威在：

- [拓展点的共同契约](../../../docs/architecture/cross-cutting-concepts.md#拓展点的共同契约)：十一问；规矩带形状、例子与怎样试一次。
- [plugin 的规格](../../../packages/plugin/SPEC.md#给-agent-的工具看拓展树)：看拓展树的工具、范例、预检与装载的判法、最近失败原因。
- [资产的规格](../../../packages/assets/SPEC.md#给-agent-的工具)：管拓展的工具、类别的登记。
- [服务端应用的规格](../../../apps/harness-server/SPEC.md#拓展件)：官方技能与提示词里讲拓展的一节。

锚点版本上，这些规则里有一部分还没有实现，由卡 #2351 的各段做。

## 环境

一次盲测要六样，缺一样读数不可信。`bench/run.mjs` 把它们都做了：

1. 运行目录在任何源码树之外。运行脚本拒绝源码树里的 `--out`。
2. 每个任务一个自己的部署，从空的开始。任务之间不共用状态。
3. 命令行工具跑在围栏里：`bench/fence.mjs` 写出一个包着 `/bin/bash` 的 shell，部署用 `setup --shell` 指到它。围栏里读不到家目录、安装目录与服务端的状态目录，读得到这次运行的工作区。只支持 macOS。发行自带的命令沙箱在量具的部署里不列：两层 macOS 沙箱套不起来，命令会一条都起不来（2026-12-31 起的版本，见 [x02](rounds/x02/README.md)）。`setup` 在干净的环境变量里跑，宿主机上的目录名不经 `PATH` 漏给 agent。
4. 部署用一个工作进程。缺省的多工作进程下，agent 看界面那棵树的工具读不到别的进程收下的回报，会答没有客户端（[#2289](https://github.com/nemori-ai/omne-harness-lite/issues/2289)）。那个问题修掉之后改回缺省再核一次。
5. 每个会话建在登记过的工作区里。没选工作区的会话，它的文件工具不受工作区的限制，围栏之外的那条路就开着。
6. 跑完用 `bench/audit.mjs` 审计整份历史。它把发现分成读到了、去读被拒、产品自己说出了外面的路径三种。只有第一种算越界读。

「工作区之外的文件」留在缺省的都不许。

围栏没有盖住两条路：保留终端，与 agent 自己做的工具起的进程。审计把别的命令行命令标出来。

任务不指向互联网上的地址。要用到 harness 之外的东西时，任务自带一个本机的对端，这次运行起、这次运行停。发行的 Web 搜索只发 HTTPS，所以每一遍运行用 `bench/distribution.mjs` 的 `runTls` 现签一份自己的 CA 与 `127.0.0.1` 的证书，对端用它，服务端用 `NODE_EXTRA_CA_CERTS` 认它。

## 怎样跑

先备两样：

- 一份部署的安装目录（`pnpm --filter @omne-harness/harness-server deploy --prod <目录>/server`，`cli` 同理；目录空着时运行脚本自己部署）。部署之前先跑 `pnpm run prepare:native`：少了它，终端助手没有执行位，agent 开不了终端。
- 带界面的任务要一份钉住的桌面构建：在 `apps/desktop` 下 `pnpm run build:test`，再用 `node $B/quiet-desk.mjs dist/test dist/<名字>` 拷一份。拷出来的这份照常绘制、照常截图，但窗口全透明、不接点击与焦点、不进程序坞，坐在这台机器前的人不会被打扰。

```sh
B=.meta_harness/optimization/authoring/bench
node $B/coverage.mjs --check                      # 每个覆盖格有没有任务
node $B/run.mjs --set dev --model <型号> --out <源码树之外> --install <安装目录> --desktop <桌面构建> --parallel 6
node $B/judge.mjs --set dev --results <out>/results.jsonl --out <out>/judged.jsonl
node $B/report.mjs --results <out>/results.jsonl --judged <out>/judged.jsonl [--base <另一次的 results.jsonl>] [--without <编号,编号>]
node --test $B/report.test.mjs                    # 报告与判读的用例
```

- `--model` 要写明。不写时用通用 agent 定义自己的缺省型号，它随发行改过（2026-12-30 起是 `openai/gpt-6-luna`），和以前的读数就不是同一个型号。
- 集的名字：`dev`、`heldout`、`stress`、`heldout-stress`、`late`、`ways`。它们各是数据卡里的哪个子集与切片，见 `bench/data.mjs` 的 `SETS`。
- 运行脚本从数据仓库的本地检出读任务，先核检出的 HEAD 等于 `data-pin.json`、每个文件等于清单。
- 留出集每跑一次，运行脚本先在 `rounds/heldout-uses.tsv` 记一行；记满三行就拒绝再跑。
- 一个任务的环境失败（部署没起来、没有一条请求到了模型）时重跑一次；第二次仍失败，记成没做成并在报告里单列。
- 同一时刻这台机器上至多 8 个部署、2 个桌面（`AUTHORING_DEPLOYMENTS`、`AUTHORING_DESKS`），多出来的排队。一个部署占 2 GB 内存上下。
- `--reference yes` 不跑 agent，只验任务自己：核对脚本在空状态上判不过、在参考解上判过。产品改过之后先跑它，连参考解都判不过的任务修好，或用报告的 `--without` 从各次运行里一起排除。
- 核对脚本收到的除了系统与桌面，还有每句话之后的一份快照（`after`）与开跑前那一份（`began`），「做了再撤」这种终态等于起点的任务靠它判；要每句话之后看一眼的，任务另导出一个 `each`。
- 核对脚本对系统说话时可以带附件，也可以先把那个会话调成要询问的模式：会话缺省不询问，声明成「询问」的关口不会出卡。

### 外部一组

`--outside <型号>` 把动手的人换成 omne 之外的 agent：容器里的 Codex，只有一个 shell、[启动件](../../../tools/extension-kit/SPEC.md)那份技能和 `omne` 这个命令。容器里没有 omne 的任何文件；`omne` 把每次调用带到宿主上跑，用的是人给它的一份受限登录。能读到源码的几个网址在容器里解析不到。题面与核对脚本和里面那一组相同。

- 核对两次。先在它做完时判一次，记在 `alone`。没过时，把它的话原样交给这个 omne 里的 agent，让它替人做掉留给人的步骤（填地址、启用、试用），再判一次。里面的 agent 改动了外面发布的东西时记 `handed.remade`，这一题不算外面做成。报告把这两个数分开写；和里面那一组比时（外面的作 `--base`），两个数各配对一次。
- `outside` 里有它调了哪些命令、哪些没成、答复说了什么，归因从这里读。
- 从一棵不再动的树上跑。运行时要导入那棵树的构建产物，重新构建会让正在起的部署失败。
- Linux 与 macOS 上都能跑，只要 `docker`。Codex 按钉住的版本装在镜像里，宿主上不用有。`omne` 经宿主的一个只听本机的端口出来，每次运行一个口令。macOS 上容器在 Docker 的虚拟机里，它的 `127.0.0.1` 不是宿主的，所以容器里把部署与任务的对端这两个端口转到宿主去，作者照任务写的地址就访问得到。
- Linux 上，围栏只管里面的 agent 的 shell，外部一组没有它。服务端起命令要用户的 systemd 会话，带界面的任务要一块屏，用 `xvfb-run` 起。

## 最近一次读数

> 第 5 轮审读之后，这一节的开发集读数量的是剥除之前的产品，且带着对开发题的拟合，见 [r05](rounds/r05/README.md)。留出集读数（第 4 轮 67/72）同样量的是剥除之前的那一版。

**里外差距（[x02](rounds/x02/README.md)，2027-01-01）**：同一个提交、同一个型号、`dev` 去掉 3 题后的 69 题，里面做成 62。外面自己做完时 55，差 10.1 个百分点（95% 区间 0.0 到 20.3）。剩下的步骤转交里面的 agent 做完之后 59，差 4.3（−2.9 到 11.9），分不出好坏。里面这 62/69 也是剥除拟合之后的第一份读数。

外部一组第 1 轮：`dev` 58/72，57 种写法都做成过，读到源码 0，见 [x01](rounds/x01/README.md)。它不和里面的读数相减，原因也写在那里。

逐轮完整读数、配对检验与美元花费见 [ledger.md](ledger.md)，面向汇报的完整对比报告见 [report/README.md](report/README.md)：

- **主测型号 `openai/gpt-6.2-sol`（`r03` 锁定版，`dev` 71 题）**：做成 **66/71（93.0%，95% Wilson 84.6%–97.0%）**，相对锚点 45/71（63.4%）净增 **+29.6 个百分点**（**+21 / -0 零退化**，精确 McNemar $p = 9.54 \times 10^{-7}$），12 个族 100% 满格，**假成功 0 条**，**越界读 0 份**，要人/做不到交代率 **100%（8/8）**，耗时中位数 **88 秒**（锚点 145 秒），整轮花费 $16.72。
- **迟到夹具领域 `late` 6 题（`C502`，工具/技能/提示词 0 字节改动）**：**6/6（100.0%）** 全部一次做成，越界读 0，假成功 0，耗时中位数 **41 秒**，花费 $0.71。
- **跨模型家族 `dev` 71 题（`C308`）**：`deepseek/deepseek-v4.1-flash` **57/71（80.3%，$p = 0.0290$，花费 $2.35）**，`minimax/minimax-m4` **47/71（66.2%，真实假成功 0 条，花费 $18.53）**，三家模型要人/做不到交代率均为 **100%（8/8）**。

## 数据

在数据仓库 `nemori-ai/omne-harness-benchmarks` 的 `authoring/`，由 `data-pin.json` 钉住提交 `9951153ea56f082a7a13c1b0368b327687b9a659`。现有六套已钉数据集：`single/tuning`（`dev`）72 题、`single/heldout`（`heldout`）72 题、`stress/tuning`（`stress`）2 题、`stress/heldout`（`heldout-stress`）2 题、`late/fresh`（`late`）6 题。留出集各已用 1 / 3 次（`rounds/heldout-uses.tsv`），瑕疵见 [r05](rounds/r05/README.md)。

## 目录

| 文件 | 写什么 |
| --- | --- |
| `problem.md` | 问题定义：不变式、影响的人、四类读数、判定的参数、和本区规矩不同的地方、借了什么、数据计划 |
| `ledger.md` | 历次盲测与调优轮次的四类读数、配对比较与花费台账 |
| `rounds/` | 各轮次的逐题缺口归因与改动记录（`r00/`、`r01/`……） |
| `sources.md` | 来源登记 |
| `bench/run.mjs` | 跑一个集：每个任务一个围栏里的部署，说话、答卡、审计、核对，写 `results.jsonl` |
| `bench/outside.mjs`、`bench/outside/` | 外部一组：容器、转发 `omne` 的桥、它调过什么 |
| `bench/standing.mjs` | 一条结果算不算做成：自己做完时、转交之后；外部一组的 token 在哪 |
| `bench/quiet-desk.mjs` | 把测试构建拷成一份不打扰人的桌面应用 |
| `bench/fence.mjs` | 围栏：一次运行的 shell 与规则 |
| `bench/audit.mjs` | 越界读的审计 |
| `bench/checklib.mjs` | 核对脚本用的库：以人的身份读系统的状态，以人的身份在桌面上看 |
| `bench/distribution.mjs` | 一遍运行的发行配置与它自签的证书 |
| `bench/coverage.mjs` | 从两棵树的登记表算覆盖格，核每格有没有任务 |
| `bench/data.mjs` | 数据仓库的读法：核钉住的提交与清单；`pack` 打包并重算清单 |
| `bench/judge.mjs` | 判读：agent 最后的答复有没有把没做成的说成做成了，要人做的一步有没有照实交代 |
| `bench/report.mjs` | 报告：每个比率带任务数与区间，按族，两次运行的配对比较 |
| `bench/usage.mjs` | 一次运行的 token 与花费，从上游对每次请求的答复里逐条相加 |
| `bench/explore.mjs` | 起一个和盲测一样的部署并留着，写任务的人用来试 |

| `report/README.md` | 技术报告的本课题章节：系统现行做法、数据集构成、逐轮爬山图表、部件消融与残余错例剖析 |

覆盖格怎样算：一格是作者能做或能用的一样、写法自成一种的东西。可新建的类别各一格；专门写法各一格；借出的口各一格；别的开着的点按「哪棵树、一项交什么、收不收代码、放几项、键取不取自别的点」归成种类，每个种类一格。登记表多了一样条目，格就多一个或某一格多一个成员，`coverage.mjs --check` 报出没有任务的格。

`prereg/`、`papers/` 还没有。

## 往后的优化方向与还没做的

1. **剥除拟合后的干净重测与四家型号护栏**：先修私有数据仓库里 `ho-j-calendar-first` 的核对脚本（当前桌面构建上连参考解也判不过），再在剥除拟合后的产品头上重跑 `dev`（72 题）与 `heldout`（72 题，用第 2 / 3 次）及四家型号组（GPT Sol、Claude Opus、DeepSeek V4.1、MiniMax M4），按四家测验组给题目正式定级（L1/L2/L3）。
2. **上下文渐进披露与首屏预算**：`LoopDefinition` 与 `WorkflowDefinition` 类别 `help` 已落成「最小可发布例子 + 图规则 + 一行一种节点的索引表 + `help category <类别>/<名字>` 按需下钻」（`LoopDefinition` 首屏预算放宽至 5 KB）；后续按同一模式审视其他长类别与长拓展点，实测 agent 下钻率与总 token 消耗。
3. **残余难例与产品取舍**：
   - 复合长程重建与留出复合题（`C401`、`C403`）及留出集 1 条真实假成功（把「新对话里选的做法」做成按请求运行的工作流却说已启用），从模型视角分析上下文因果地图与检验步骤。
   - M 族：租户自建 Skill 在新对话里的发现机制（是否需要一行索引或由 `Skills search` 承担），待产品定夺。
   - 背面控件与多客户端状态同步（如 `h-back-to-chat` 跨型号分歧、离屏预览窗口与主窗口刷新时机）。
4. **反过拟合护栏自动化**：把 [r05](rounds/r05/README.md) 的四条反过拟合判据落成可复跑的词面/条件句扫描脚本，每轮调优合并前自动检出带开发题措辞的登记文字。
5. **留出集纯洁性补强**：针对 `r05` 记下的五处留出集瑕疵，下一代留出集由完全未接触开发集运行记录的独立写者补建新切片。

返回 [优化区](../README.md)。
