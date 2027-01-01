# 多进程下一个租户的写与读：性质、模型与设计的对应

本页说明 [TenantWrites.tla](TenantWrites.tla) 守住哪五条性质，模型里的常量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

几个工作进程服务同一个租户。单元账本里租户单元的持有者以提供者打开这个租户的 governance：它是写者，别的进程的写也栅栏在它的纪元上。持有者会换：它的租约可能被放掉，进程可能倒下，别的进程再占。

每个进程各自留着这个租户共用状态的视图：本进程登记表上的在持资产、跟着的 Plugin、读到的 governance。视图怎样变新只有两条路：

- 提交的进程当场在自己的视图里看到自己的写。
- 别的进程的提交，要等一次重读。重读由提交通告引起，或由答一次调用之前的检查引起。

存储服务给这个租户的提交编号，并记下每一次是哪个进程提交的。进程记下自己的视图追到了哪个位置。

客户端经前门调用。只带租户、不带会话、也不开新会话的调用由持有者答：前门按提示送，猜错了由工作进程的单元闸答改投。一次读分两步：过闸，再答。答的过程自己也可能提交（读路径会记自己的账）。会话里的一轮在它所在的工作进程上读本进程的视图，也经本进程写；客户端经会话流看得到这一轮写了什么。

规则写在[装配](../../../../apps/harness-server/docs/specs/assembly.md)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NoLostWrite` | 每一次写都有写者接住，不因为没有写者被拒 | 刚注册的租户写设置答「暂时读不到需要的信息，没有存上」 |
| `ReadYourWrites` | 一次读看到的不比读的一方在发问之前写过、看过的少，持有者换了也是 | 刚改的设置、刚装的东西又不见了；Agent 说装好了，插件页上没有 |
| `SingleAnswerer` | 只带租户的调用只由过闸那一刻账本里的持有者答 | 两个进程各说各的；失去租约的进程答旧的 |
| `Recorded` | 进程记下的位置之前的每一次提交，它的视图都看得到 | 记录跑到视图前面，该重读时不重读 |
| `QuietOwn` | 记录之后只有本进程自己提交过时，答之前不重读 | 读路径每记一笔账，下一次调用就整份重读一遍 |

## 模型与设计

| 模型 | 设计里的含义 | 代码 |
| --- | --- | --- |
| `holder`、`Claim`、`Release`、`Fall` | 单元账本里租户单元的持有者；占下、租约放掉、进程倒下。模型里空着的单元任一进程都能占下，持有者仍在跑时也可能失去租约；实现比模型窄：倒下的持有者留下的单元只由 daemon 点头的那个进程接过去，活着的持有者不被换掉 | 存储服务的单元账本；`unit-gate.ts` |
| `believes`、`Forget` | 进程以为自己持有；它察觉自己已经不持有。只在 `Serve = "belief"` 的负对照里用 | |
| `ClaimIsWriter`、`Beat` | 占下的进程当场成为写者，不等下一次心跳；它以只读的身份开着的治理在下一次用到时作废，重开成提供者 | `rows/work-unit/beats.ts` 的 `claiming`、`beatsOf`；`rows/governance/tenant-host.ts` 的 `claimed`、`runtimeOfHeld`（目录还没列出的租户先登记再打开） |
| `Fenced` | 不持有单元的进程照样提交写：带持有者纪元的存储提交，存储服务串行 | `rows/governance/tenant-settings-write.ts` |
| `Resync` | 提交的进程在本进程的视图里当场看到自己的写 | 各行在本进程提交后的同步 |
| `store`、`by` | 这个租户共用域的提交位置；每一次提交来自哪条连接 | 存储服务按租户范围的计数与提交方 |
| `Notice`、`RereadEnds` | 提交通告按次序到达。自己的提交不引起重读，也不动记的位置（`OwnAdvance = FALSE`）；别的进程的提交引起一次重读，重读结束时记下引起它的那条通告的位置 | `src/locality/index.ts` 的 `createLocality`（`view`）；`rows/work-unit/held-outbox.ts` 的 `noticedTenants` |
| `Resubscribed` | 通告断过一段：全部重读，不记新的位置 | `noticedTenants` 的 `lost` |
| `Adopt` | 一轮开始与重新加载时，这个进程先把这个租户的全部视图追平，再采用 | `src/locality/index.ts` 的 `caughtUp`；`rows/adoption-sources/sources.ts` 的 `definitionEvidence` |
| `Routing`、`Targets`、`Rehash` | 前门把只带租户的调用先送到哪里：`holder` 是一个可以是任何值的提示；`hash` 是按活着的进程散列固定一个，进程进出时换，只在旁证与负对照里用 | `src/daemon-front.ts` |
| `Serve`、`Answerer` | 谁答：`ledger` 是每次过闸都问账本，不归本进程就答改投 | 单元闸的站位：`unit-gate.ts`、`rows/server-entry/unit-requests.ts` |
| `ReadCheck` 的 `index`、`others` | 过闸时从存储服务读到两个位置：这个租户现在的提交位置；别的连接最近一次提交的位置 | 站位的答复 |
| `ReadAnswer`、`ReadIndex = "foreign"` | 记下的位置落后于「别的连接最近一次提交的位置」时，先重读，再记下过闸时读到的提交位置，然后答 | `src/locality/index.ts` 的 `standFor` |
| `Record = "before"` | 一次重读结束时记下的位置，是它开始之前已经知道的那一个 | 同上 |
| `ReadPathCommits` | 答的过程自己提交：设置的视图、治理的预留各记一笔账 | 读路径上的各行 |
| `Tokens` | 客户端带它看过的版本，答之前追到它 | 不采用；`hash-tokens` 是旁证 |
| `ObserveRun` | 客户端经会话流看到这一轮的写 | 会话的观察流 |

## 配置

`run-tlc.sh` 逐份运行本目录的全部配置并核对结果：`bad-*` 必须报违反（TLC 退出 12），其余必须通过（退出 0）。规模：三个工作进程，提交到 3 次，持有者换两次；`design-wide` 换三次；两份散列的旁证换一次；`bad-round-robin` 与 `bad-hash-observed` 不换。会话所在进程之外的两个进程对称，用对称约简。

| 配置 | 改了什么 | 预期 |
| --- | --- | --- |
| `design` | 上表的全部规则 | 五条性质都成立 |
| `design-wide` | 同上，持有者多换一次 | 五条性质都成立 |
| `hash-read-index` | 前门按租户散列，谁接到谁答，答之前照同一条规则重读 | `NoLostWrite`、`ReadYourWrites`、`Recorded`、`QuietOwn` 成立：新旧由这条规则守，与前门怎样送无关 |
| `hash-tokens` | 前门按租户散列，客户端带版本令牌 | `NoLostWrite`、`ReadYourWrites` 成立：令牌也守得住新旧，代价是每个协议与客户端都要带；不采用 |
| `bad-claim-not-writer` | 占下之后要等下一次心跳才当写者 | 违反 `NoLostWrite` |
| `bad-unfenced` | 不持有单元的进程拒绝写 | 违反 `NoLostWrite` |
| `bad-no-resync` | 提交的进程不在本进程的视图里当场看到自己的写 | 违反 `ReadYourWrites` |
| `bad-no-adopt` | 一轮开始时不先追平 | 违反 `ReadYourWrites` |
| `bad-serve-any` | 调用到了哪个进程就由哪个答 | 违反 `SingleAnswerer` |
| `bad-belief` | 闸认本进程以为自己持有，不问账本 | 违反 `SingleAnswerer` |
| `bad-no-read-index` | 答之前不重读 | 违反 `ReadYourWrites`：客户端经会话看到别的进程的写，再到持有者读 |
| `bad-no-read-index-window` | 同上，客户端只看自己读写过的 | 违反 `ReadYourWrites`：客户端经原持有者写，持有者换了，新持有者还没有这笔写 |
| `bad-record-late` | 重读结束时记下存储那一刻的位置 | 违反 `ReadYourWrites`：重读期间别的进程又提交了，记录盖过了它 |
| `bad-own-advance` | 自己提交的通告到了就把记录推到它的位置 | 违反 `ReadYourWrites`：它前面那条别的进程的通告引起的重读还没结束 |
| `bad-position-rereads` | 记下的位置落后于租户现在的提交位置就重读，不分是谁提交的 | 违反 `QuietOwn` |
| `bad-hash-moves` | 前门按活着的进程散列固定一个，进程进出时换；答之前不重读 | 违反 `ReadYourWrites` |
| `bad-hash-observed` | 同上，不换，客户端看得到会话的写 | 违反 `ReadYourWrites` |
| `bad-round-robin` | 前门对只带租户的调用轮转；答之前不重读 | 违反 `ReadYourWrites` |

运行：`./run-tlc.sh [日志目录]`。

## 负对照说明的事

- 只认持有者守不住新旧：`bad-no-read-index-window` 里没有谁答错了，新持有者只是还没看到。答之前的重读是必需的。
- 重读的规则只问「别的连接提交过没有」。自己的提交靠 `Resync` 已经看到；把它也算进去（`bad-position-rereads`），读路径每记一笔账就多一次整份重读。
- 记录只能来自重读开始之前已经知道的位置。结束时再取（`bad-record-late`）或靠自己的通告推进（`bad-own-advance`），记录都会跑到视图前面。
- 客户端不必带版本令牌：`design` 与 `hash-read-index` 都不带。

## 没有说明的事

- 源码是否精化这个模型。实现的每一样各有成员用例；`Recorded` 与答之前的重读由以本模型为判据的性质测试守；多进程下整条路径由桌面端到端在两个工作进程下守。
- 提交通告最终会到：模型里 `Notice` 可以一直不发生，性质照样成立，因为五条性质都不靠通告及时。
- 一个进程对同一个租户的重读一个接一个做，重读不丢掉视图已经显示的本进程的写：模型把它们当前提。前一条由 `TenantViews`（经 `LocalityService`）守，后一条归各视图。
- 存储服务换代：模型不放。规则是换代之后的位置与之前的不可比，一律先重读。
- 模型按进程记谁提交的，规则按连接记。一个进程对存储服务用几条连接时，另一条连接的提交算别人的，只多一次重读。
- 前门的提示表丢了、过期了：模型里提示可以是任何进程，已经盖住。
- 前门怎样在持有者倒下后改选、倒下记账不怪租户单元：归[工作单元的持有](../unit-ownership/formal-mapping.md)的 `DoorUnits`。
- 几个租户之间：一个租户的状态只在这个租户的域里，模型只放一个租户。
- 多机的时钟与租约过期：模型里持有者可以在任何时刻失去租约，已经盖住过期的效果；租约本身的正确归存储服务的账本。
