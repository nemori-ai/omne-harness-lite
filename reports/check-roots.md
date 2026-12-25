核对范围是 87df4215ca..1b5b87add9。

**方法**
- 没跑任何用例，除下一条外都是照代码推的。收到你的消息之后，全部改用 `git show` 和 `git grep` 读固定提交。
- 之前有一部分是直接读工作树的。其中 17 个关键文件用 `git diff` 比过：15 个源码文件与 1b5b87add9 相同，两份 SPEC 不同，已按提交重读。
- 实测只有一处：用 node 一行试了旧形状请求在三种表达式上的报错（第一条）。

**结论**
- 改动记录的主路（一次收场 → 同笔待办 → 按标识认回）没找到「漏一条又没占空位」的平常次序，也没找到记到别的实例或租户名下的次序。
- 要处理的有四条：甲、乙、丙是走得通的反例，丁是措辞与实现不一致。

路径缩写：THL = packages/tool/tool-host-local/src，TL = packages/tool/tool/src，HS = apps/harness-server/src，WS = packages/workspace/workspace/src。

## 要处理的

**甲（重，跨版本升级）旧形状的在途调用，升级后永远收不了场**
- 状态：账本里有升级前受理、已启动而没收场的调用，请求是 `directory: { path, workspace, files }`，没有 `roots`。main（6b87449898）和 origin/integration/mainline（72160e6c71）写的都是这个形状；默认目录的会话 `workspace` 为 null，也中。
- 次序：
  1. 旧版带着正在跑的工具退出，换新版启动，扫描捡到它，走 `settleLost`。
  2. TL/ledger-file-changes.ts:38 的 `request.directory?.roots.some` 抛错。实测报 `Cannot read properties of undefined (reading 'some')`。
  3. 抛错被 THL/lost-execution.ts 里 `settle` 的 catch 吞成 false，`progress` 写成 `failed/unavailable/lost-execution`，然后 `later(step)` 一直重来。
- 错的结果：调用永远不落「丢了」，会话一直等它。旧代码能收场。
- 同一原因的另外几处：
  - 终局已存、还没结算的调用，`decidePreserveResult`（TL/ledger-settlement.ts:302 起）同样抛。
  - 等人答复的调用恢复时，HS/rows/tool-runtime/environment.ts:283 的 `for…of` 抛「not iterable」（实测了这个表达式）。
  - HS/rows/tool-bindings/extensions.ts:167 和 `mainRootOf` 同理。
- 没找到转换旧请求的代码：tool-storage-sql 的 ledger-wire.ts 原样拼回，不重判。
- 设计写「形状要赶在进主线之前定」，但 `directory.workspace` 早就在主线了；没进 main 的只有 `fileTouches` 和 `files-touched`。
- 如果项目约定升级不保留在途调用，这条可以放行。我没找到这句约定。

**乙（中）待办还不掉时，调用占满执行器，别的工具也跑不了**
- 状态：改动记录写不进去（工作区存储写失败），或某个会话的归属一直读不出。
- 次序：
  1. 每个改过文件的调用都有一条 pending 的 `file-changes`。THL/runtime-executor.ts:378 见到 pending 就不退役，条目留在 `calls` 里。
  2. 攒到容量后 `remember` 答 false（208 行）。本机容量是 STORAGE_WORKERS 32 × TOOL_CONCURRENCY 8 = 256（operator-defaults.ts:519）。
  3. 新调用在 runtime-composition.ts:229 被拒：`its known-call capacity is full`。这不分租户。
- 重启不解：启动扫描把欠账装满 256 个就停在游标（recovery-scans.ts 的 blocked），排在后面要接回的调用进不来。
- 同时空转：这些条目的 `progress` 是 idle，不在 `notPolled` 里（59 行）。所以 445 行的轮询按 `driverRetryDelayMs` 反复叫它们，本机是 50 ms（operator-defaults.ts:489）；每次读账本几遍，还跑一遍交付。待办自己的 1 到 60 秒退避挡不住这条轮询。
- 违反第 4 条「谁都不为它等」。模型的 `NobodyWaits` 没有容量这一维，所以没红。
- 方向：只剩 `file-changes` 的已收场调用应当可以退役。`change-telling` 自己记着要还的，周期重扫也按租户捡。改的时候要留意，`scans.ended` 会把它从 `owed` 里去掉。

**丙（中，相对旧代码是退步）租户停用时正在写的那一笔，旧代码记得上，现在记不上**
- 次序：Files write 已在磁盘上写完；租户在执行收场落账之前停用；作者返回。
- 旧代码：executor-binding.ts 的 `observedOf` 在落账前就叫 `filesTouched` → `record`，不问资格，所以当时就记上。
- 新代码：instance-host.ts 的 `currentAccess` 不过，驱动不跑，`preserveResult` 不发生，也就没有待办。共用工作区的别人看不到记录，也看不到空位，直到租户恢复。
- 设计「还守不住的一格」说「今天就这样」。这只对「断电在写到一半」成立，对「正在写」不成立。
- 不违反 TL-97 原文，它从「落了账」算起；但正文的取舍理由要改。

**丁（低）「只占一个空位」在两个进程下不成立**
- 次序：进程 A 收场后正在还，或在退避；进程 B 启动扫描捡到同一条待办（recovery-scans → `found` → `owe`）。
- `told` 是各进程内存里的（change-telling.ts:51），`missed` 没有标识，所以两边各占一个。带改动的记录不会重复，标识（租户、调用、实例）认回。
- 同一进程也会多占：`noteUnrecorded` 其实提交了而答复是未知时，owed-notes.ts:43 答 false，下次再占一个。
- 后果只是读的人多比一次。但 formal-mapping.md 写的是「空位只在进程断过时才会多占一个」，与实现不符。

## 一、五条逐条

**第 1、2 条（碰得到哪里、只读）**
- 没找到反例。至多一个根，`admittedDirectory` 逐个根核，有一个没过就围到空（environment.ts:276-289）。
- 收窄的纯函数还没实现，formal-mapping 里也写明了。

**第 3 条（记对、只记一条、不全占空位）**

| 查的次序 | 结果 |
| --- | --- |
| 落账与告诉之间断电 | 挡在同一笔提交（ledger-settlement.ts:302、ledger-lost.ts 两条路）和启动扫描 |
| 还到一半断电 | 记录按标识认回；空位至多多一个 |
| 一次改动分几条记，中途失败 | 重来时用同一串 `#2`、`#3` 标识，认回 |
| 停下之后又丢 | `lostAfterWithdraw` 也写待办 |
| 结果被存储拒收 | `rejectedFinal` 带 `isWhole: false`，占空位 |
| 实例换代 | transactions/changes.ts:37 `noteBeside`，与记录同一笔事务 |
| 作者伪造 `fileTouches` | 挡在 tool-contract/src/result-rendering.ts:125 |
| 记到别的租户 | `tenant` 取自账本域；会话归属另核 `tenantEquals`，不符就写调用本身 |
| 收场时写还在做 | 只有名为 Files 的工具被观察（execution-environment.ts 的 `authorOf`），它逐个等操作完，够不着 |

- 一处会记错文件，很窄，旧代码同样有。`realOf`（THL/file-touches.ts:140）在设施只给一个目录时，就当是这个路径的目录。
  - 条件：写那一侧不限的会话，成批改 `/w/a/x` 和 `/w/b/y`，其中 `/w/b` 当时核不出确切位置（host-file-batch.ts 里 `isExact` 为假就丢掉）。
  - 结果：只剩 `/w/a`，`/w/b/y` 被记成 `a/y`，而且 `isWhole` 为真。
  - 建议：多路径的操作只给一个目录、又对不上时，答「定不下来」。
- 一处理论上会再记一次：已记上、待办没删掉就断电，过了保留期（默认 14 天）才开机，而那条已被别的记录顺手清掉，会再插一条。

**第 4 条（落账后有着落、最终还清）**
- 除乙之外另有一格：还清还要求会话归属读得出。HS/rows/workspace/tool-changes.ts:64 对 `unavailable` 答「再来」。
- session-storage-sql/src/bindings.ts 有几种答复不会自己变好，例如 `the session has no creating batch`。遇上时工作区服务在也永远还不清，而且没占空位。
- 建议：拖过若干次就写调用本身，或先占空位。

**第 5 条**：见第二节。

**资格**
- 没找到越权。宿主只有两个口：读这条待办，按操作号删这条待办。
- `noteUnrecorded` 和 `recordChange` 核实例属于那个工作区，不核租户与工作区的关系，旧代码也不核。

## 二、单个工作区变了什么

甲1 单看，没发现平常读写的行为变化（不算上面的升级问题）。三笔合起来，变了这些：

1. 占空位的情形变多。
   - 设计内：结果不知道；定不下来在哪；目录移进来；连实例根一起删或移走；非只读而要环境的命令丢了，含 Shell。
   - 附带：写到工作区外、又定不下来在哪时，也会占一个。
2. 记录从「执行一结束」推到「落账之后」。
3. 记录写不进时，旧代码立刻让读的人看到 `isWhole: false`（`notes.owe`）。现在还清之前答 `isWhole: true` 而没有这条改动。changes-owed-release.spec.ts 把这点写成了断言：`{ paths: [], isWhole: true }`。补记的位置更靠后，接着读的人最终会读到。设计正文没写这段空窗。
4. 结果被存储拒收时，旧代码从内存记下了确切文件，现在只剩空位。设计表里写明了。
5. 租户停用时正在写的那一笔，见丙。
6. 记录的 `atMs` 是改动时刻；清旧记录也改按这个时刻算，清得更保守。
7. 标识从 `call:<调用>` 变成摘要。
8. 归属读不出时等着，不再写调用本身。
9. 人的写被拒记（`refused`）时，现在也占空位。
10. 欠着时调用不退役，账本里的调用也不会被清（ledger-sweep.ts 的 `quiet`）。

## 三、待办

- **会不会永远重试**：会。没有次数上限，退避到 60 秒。持续存储故障和归属永久读不出都属于这种。`refused` 和对不上实例的会了结。
- **调用算不算结束**：对会话和调用方算。`phase` 已是 settled，交付不看这条待办，`readToolCallGoing` 只看 `awaitsFinal`。对执行器不算，见乙。
- **删待办与并发提交**：`transact` 冲突时重读重做，没有问题。
- **没叫醒的情形**：待办被别的进程删掉，或删成了而答复未知时，本进程不发 `paid`。条目靠轮询退下来，不会漏；改乙时别把这条路堵死。

**与规格**
- packages/tool/SPEC.md:57：「Tool 提供一个租户在一个请求者作用域下**仍有责任的**后台调用列表」。字面有冲突：只欠 `file-changes` 时 Tool 仍有责任，而 background-calls-projection.ts:41 不列它。TL-97 只说「结果的交付不等它」，没说不算在这个列表里。建议在 57 行补一句。
- packages/session/SPEC.md:370：「一项后台调用是日志里记了已转后台而没有记已结算的一次工具调用。」344 行：「本会话没有还没结算的后台调用……」。两处都只看会话日志，没有冲突。
- 在 packages 与 apps 里没找到 `projectToolBackgroundCalls` 的生产调用方，只有用例和导出，所以眼下没有可见影响。

## 四、用例

没找到为了变绿而放松的断言：
- hygiene 基线是收紧（ledger.ts 2008 → 2000）。
- file-changes.spec 里改掉的两条（没记成就不全、停机时补空位）是行为按设计搬家，另有新用例接住。
- 夹具把重扫从 600 ms 调到 60 秒，是更严。

「没有先红」那几份的名单，我在提交说明、issue 评论和 workspace-materials 里都没找到，对不上写者指的是哪几份。下面按新文件逐份看：

| 用例 | 抓不抓得住 |
| --- | --- |
| call-directory.spec | 抓得住：最深、两种次序、`pkg2` 前缀、只挂子目录 |
| change-telling.spec | 抓得住：只重说没说到的、退避、查看途中新写下的待办。没有两个进程同时还 |
| ledger-file-changes.spec | 基本抓得住。「whatever else was committed meanwhile」只是让一次提交答冲突，没有真的并发提交 |
| runtime-composition/file-changes.spec | 抓得住。「租户什么都不能做」那条没断言 `known` 归零，别的几条有 |
| changes-owed-release.spec | 证到了重启后和停用后都告诉到。「进程在两者之间结束」是用写不进去模拟的；停用只换了工具运行时的 `standing` |

**缺的用例，建议补，由你跑**
1. 旧形状请求（只有 `workspace`）的 `decideSettleLost`、`decidePreserveResult` 和 `admittedDirectory`。预期现在红。
2. 容量设 2，`keeper` 一直答 down，跑两个改文件的调用，再来第三个。预期现在被拒。可照 executor-retirement.spec 与 file-changes.spec 的夹具写。
3. 同一份账本两个执行器同时还一条不全的，数空位。
4. `admittedDirectory` 给两个根、其中一个没过，以及 `path` 与 `root` 不同。environment.ts 声称逐个核，现有用例里最多一个根。

## 不确定
- 甲的轻重取决于是否承诺升级保留在途调用。
- 执行器容量满过之后，乙的恢复快慢没有量过。
- 会话归属「永久读不出」在真实数据里多不多见，没查。
- TLC 没重跑。Telling.tla 和 Scope.tla 与 workspace-materials 里的逐字相同，那边的 summary.txt 写着全部符合预期。
