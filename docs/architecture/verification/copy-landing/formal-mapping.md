# 几份隔离副本合进源：性质、模型与设计的对应

本页说明 [CopyLanding.tla](CopyLanding.tla) 守住什么，每个变量与动作对应[隔离副本的规格](../../../../packages/workspace/docs/specs/isolated-copies.md)里的哪一句，每份配置预期得到什么。运行：`./run-tlc.sh [日志目录]`，读数由它给出。

模型只说明有限范围内的设计性质，不证明源码精化。谁先合、轮不轮得到，是另一个模型[谁先合进源](../landing-turns/formal-mapping.md)。

## 为什么是这一处

合入跨两个拥有者：工作区拥有「从哪一版算起、写什么」，执行环境一次只写一个文件。中间人在改源，agent 在改副本，服务端可能停下，合入、返工与退回还会交替。基点错一次，下一次合入就会从源里拿走别人的改动，用例很难枚举到那一串次序。

## 怎样抽象

一个文件的内容是它里面有哪些改动。合并是三方的：一边相对基点加的就加，拿掉的就拿掉。两个改动碰同一处就撞上（`Clashes`）。碰不同处的两个改动，也可能合起来不能工作（`Broken`）；检查能看出来的就是这一种。agent 返工，是把自己的那一处换成一处合得上的（`Again`）。

## 变量

| 变量 | 是什么 | 规格里的哪一句 |
| --- | --- | --- |
| `src` | 源目录，每个文件里有哪些改动 | [它是什么](../../../../packages/workspace/docs/specs/isolated-copies.md#它是什么)：源 |
| `dir` | 每份副本的目录 | 同上 |
| `base` | 每份副本的基点：源最近一次带进来时的样子 | 同上：基点 |
| `phase` | 每条线：在做、说了做完、返工 | [状态与操作](../../../../packages/workspace/docs/specs/isolated-copies.md#状态与操作) |
| `op` | 正在做的那一次合入或退回；一个源同时至多一次。里面记着看到的源、要写的样子、还没写的文件、另存的内容、写之前记下了没有、已有几节 | [合入](../../../../packages/workspace/docs/specs/isolated-copies.md#合入)第 1 到第 6 步 |
| `log` | 合入与退回的记录，每条一节或几节，每节是写之前与写之后 | [合入记录](../../../../packages/workspace/docs/specs/isolated-copies.md#合入记录) |
| `mark` | 一份副本的一个检查点，带着那时的基点 | [检查点](../../../../packages/workspace/docs/specs/isolated-copies.md#检查点) |
| `made`、`dropped`、`safe`、`kept`、`undone`、`answers`、`races`、`crash` | 记账用：做过的改动、agent 自己换掉的、留在检查点或交给 agent 的、写的一瞬间被另存的、被退回的、答复过什么、插进来与停下的次数 | 只供性质引用，设计里没有这几样 |

## 动作

| 动作 | 规则 | 规格里的哪一句 |
| --- | --- | --- |
| `Edit` | 人随时改源，agent 或它留下的命令随时改副本 | 两步之间人、别的会话与后台的命令都可能改过文件 |
| `Early` | 两步之间把源带进来。没撞上的文件合进副本，基点跟着走；撞上的文件不动，它的基点也不动 | [每一步之前](../../../../packages/workspace/docs/specs/isolated-copies.md#每一步之前) |
| `SaysDone`、`Begin` | 有改动的一轮要收口，开始一次合入 | 什么时候合；第 1 步 |
| `Look` | 逐个文件看源此刻的样子，期间人可以写 | 第 2 步，给源记检查点 |
| `Settle` | 按基点把源合进副本，再验。撞上或没过就退给 agent：源里还什么都没有时让出位置，已经有一部分时占着等它。过了就记下要写什么 | 第 2、3、4 步，与[撞上与返工](../../../../packages/workspace/docs/specs/isolated-copies.md#撞上与返工) |
| `Rework` | agent 在副本里解完，再说做完 | 解完再说一次做完就重新合入 |
| `StopHalf` | 占着位置返工时到时、停下或那一轮没了：已经写进源的几个文件留成一条记录，让出位置 | 转到「没写完」，已经写进去的几个文件单独成一条记录 |
| `Write` | 一个文件还是第 2 步看到的内容才写，否则跳过 | 第 5 步 |
| `WriteOver` | 核对与换上之间人写了：omne 的写上了，人的另存 | [按内容核对的写](../../../../packages/execution/SPEC.md#按内容核对的写)的「写上了，但对方的另存了」 |
| `Close` | 都到了就完成，留一条记录，基点是写进去的那个样子；没到的带着另存的内容回到第 2 步，另记一节 | 第 6 步；重合过几次就有几节；期间人写的算在「之前」里 |
| `Undo`、`SettleUndo` | 退回任何一次还没退过的合入：从后往前把它的每一节从源此刻的样子里减掉。合不开就连同另存的内容交给 agent | [退回](../../../../packages/workspace/docs/specs/isolated-copies.md#退回) |
| `Crash` | 停下。写之前记下了的照记录接着写，没记下的重新来过 | 说了做完之后重启：排着队的、正在验的重新来过；已经记下的接着写完 |
| `Checkpoint`、`Return` | 记检查点；退回到它，基点跟着走 | 副本退回到一个检查点 |

## 性质

| 性质 | 说的是什么 | 违背的后果 | 对应的不变式 |
| --- | --- | --- | --- |
| `SourceKeeps` | 到了源里的改动不会被拿走；只有退回会拿，而且只拿那一次合入带来的 | 丢了人或另一个 agent 的工作 | INV-WS30 |
| `UndoKeepsOthers` | 退回一次合入，人写的一处不少 | 退 agent 的，把人写的一起退掉 | INV-WS36 |
| `KeptIsNotForgotten` | 写的一瞬间被换下来的内容，要么又回到源里，要么记着在哪 | 人刚写的字不见了，没人知道 | INV-WS30 |
| `SourceWorks` | 检查看得出合不来的两处改动，不会同时在源里 | 源里出现过合起来不过的样子 | INV-WS31 |
| `WrittenWasSeen` | 正要写进源的样子是过了检查的那一个 | 没验过的样子进了源 | INV-WS31 |
| `HalfIsOnRecord` | 源里出现了一次合入的一部分时，一定有记录写着是哪几个文件：正在做的那一次，或停下时留的那一条 | 断电之后没人知道合了一半 | INV-WS31 |
| `NothingVanishes` | 副本里做的改动，在副本、源、检查点或合入的记录里，或者由做它的 agent 换掉了 | 一次返工或退回丢掉没合入的工作 | INV-WS32 |
| `BaseIsTrue` | 基点里 agent 的改动，都在源里、正在写进源，或被退回过 | 有的改动再也不会被提起 | INV-WS32 |
| `UndoneIsGone` | 一次写完的退回之后，那次合入带来的一处不剩 | 以为退干净了，其实源里还有一半 | INV-WS36 |

## 配置

改动都很少：每份副本一两处，人一处；文件两个；合入与退回合起来至多 2 或 3 次。「插进来」是核对与换上之间人写了一次。

通过的五份，各自核全部性质：

| 配置 | 范围 | 证什么 |
| --- | --- | --- |
| `one-copy` | 1 份副本，人与 agent 碰同一处；插进来 1 次，停 1 次，退 1 次 | 一份副本与人之间，撞上、另存、断电与退回怎样交错都守得住 |
| `two-clash` | 2 份副本，互相碰同一处；停 1 次，退 1 次；不插进来 | 后合的那一份返工再合，两边的改动都在 |
| `two-break` | 2 份副本，不碰同一处而合起来不能工作；插进来 1 次，退 1 次；不停 | 没过检查的样子一次都没有进过源 |
| `going-back` | 1 份副本，加检查点与退回到检查点；退 1 次；不插进来，不停 | 基点跟着检查点走，之后再合不拿走别人的 |
| `going-back-crash` | 同上，改动更少，停 1 次 | 中途停下也一样 |

`bad-` 开头的九份各打开一个缺陷，预期违反写明的那一条：

| 配置 | 少了哪一条 | 违反 | 会怎样 |
| --- | --- | --- | --- |
| `bad-merge-in-source` | 不先带进副本，直接在源上合，也不验 | `SourceWorks` | 两份各自都对，合起来不过的样子进了源 |
| `bad-no-check` | 先带进副本，但不验 | `SourceWorks` | 同上 |
| `bad-no-compare` | 写的时候不核对 | `SourceKeeps` | 盖掉人刚写的 |
| `bad-no-intent` | 写之前不记下 | `HalfIsOnRecord` | 断电之后源里有一半，没有记录 |
| `bad-one-round` | 重合过几次只记成一节 | `UndoKeepsOthers` | 退回时把两次之间人写的一起拿走 |
| `bad-person-in-round` | 人插进来写的不算在「之前」里 | `UndoKeepsOthers` | 退回时拿走人写的 |
| `bad-forget-kept` | 另存的内容不再合进来 | `KeptIsNotForgotten` | 人的那几个字没人再提 |
| `bad-forget-clash` | 撞上而没带进来的文件，基点照样推进 | `SourceKeeps` | 下一次合入从源里拿走人的改动 |
| `bad-base-stays` | 退回到检查点时基点不动 | `SourceKeeps` | 同上 |

`witness-` 开头的七份各说一种结局走得到，它的否定被违反才算对：两份都合进去了（`both-landed`），撞上返工之后合进去了（`reworked`），没过检查返工之后合进去了（`checked`），退回的不是最近一次（`undone-middle`），退回合不开交给了 agent（`given`），写了一部分之后停下、位置让出来（`stopped-half`），源里已有一部分时又撞上（`half`）。它们防的是性质因为什么都没发生而成立。

## 源码级的几份

放在 [`verification/`](../../../../packages/workspace/workspace-contract/verification/)，用 `node scripts/check-tla-ts.mjs` 跑，直接调产品在用的函数，不另写一份规则。`CopyLanding.tla` 本身没有变；它没有的几样在这里。

### 退回写到一半与再要回来

退回与再要回来的次序由 `undoingOf` 定；产品与模型调的是同一个函数。

| 文件 | 范围 | 证什么 |
| --- | --- | --- |
| `copy-landing-half-undone.tla.ts` | 退回写到一半合不开，或在一半停下 | 已经退掉的几个文件在记录里，之后的退回、合入都算上它们 |
| `copy-landing-redone.tla.ts` | 退回之后再要回来，期间人与别的副本照样改 | 再要回来只带回那次合入的，不盖掉期间写的 |

| 缺陷 | 少了哪一条 | 会怎样 |
| --- | --- | --- |
| `bad-landing-half-forgotten` | 退到一半的几个文件不记 | 源里少了一部分，没有记录说是哪几个 |
| `bad-landing-redone-over` | 再要回来时照当初的样子写，不和源此刻的合 | 盖掉退回之后别人写的 |

### 副本的目录：收走与铺回

模型 [`copy-lodging.tla.ts`](../../../../packages/workspace/workspace-contract/verification/copy-lodging.tla.ts)，表在 [`copy-lodging.ts`](../../../../packages/workspace/workspace-contract/src/copy-lodging.ts)。

为什么建：收走与铺回要好几步，每两步之间都可能停下；两个进程可能同时做同一件，也可能一个收、一个铺。

| 模型里 | 设计里 |
| --- | --- |
| `copy` | 副本的状态，直接用 `onCopy` |
| `lodging` | 目录在哪一步：在（`whole`）、正在收（`going`，带记号）、收走了（`gone`）、正在铺（`coming`，带记号与从何时起） |
| `place`、`beside` | 副本的位置上那份目录；旁边铺着、还没搬进来的 |
| `last` | 最后一版 |
| `workers` | 至多两个进程，各在收、铺或自动关的哪一步 |
| `made`、`source`、`rounds`、`isInUse` | agent 做的改动；源；开始过几轮；此刻有没有一轮在里面 |

动作：改副本、合入、关闭、一轮开始、自动关、某个进程开始做、走一步、停下、时间过去、保留期满。

守的性质：开着的副本目录在、没有少文件；有一轮在里面时不会被关；没合入的改动在目录、最后一版或源里；最后一版不会是收了一半的样子；不会把没人动过的文件当成删除合进源；两个进程不会往同一处铺；不论停在哪一步，下一个来的都能做完；没过期的都找得回来，找回来的内容齐全。

| 缺陷 | 少了哪一条 | 会怎样 |
| --- | --- | --- |
| `bad-lodging-records-after-a-stop` | 停下过之后照样记最后一版 | 收了一半的样子成了最后一版 |
| `bad-lodging-stands-half` | 位置上有目录就当它是齐的 | 收了一半的副本又开着 |
| `bad-lodging-lays-in-place` | 直接铺在原位，不先铺在旁边 | 两个进程铺到同一处 |
| `bad-lodging-takes-what-is-there` | 收走时不核对是不是当初看到的那份 | 收走别人刚铺好的 |
| `bad-lodging-slow-one-ends` | 说收完了时不核对记号 | 慢的那个把后来的结论改掉 |
| `bad-lodging-never-minds` | 提交前不看记录是否变过 | 按过时的样子收 |
| `bad-lodging-begins-unseen` | 一轮开始时不留下记号 | 自动关把正在用的副本关掉 |

范围：常驻的一份关 1 次、停 1 次、开始 2 次。另外用同一个模型直接穷举过一次更大的（关 2、停 1、开始 3、两轮），333019 个状态，没有违反。

没有说明的：git 里的登记不在模型里。两个进程同时找回时，同一处会留下两条登记，这是随机实验照出来的，由 `laying.spec.ts` 守。磁盘、git 与内容寻址的检查点只取它们答应过的行为。

### 退回撤不掉时交给谁

模型 [`landed-handing.tla.ts`](../../../../packages/workspace/workspace-contract/verification/landed-handing.tla.ts)，表在 [`handing.ts`](../../../../packages/workspace/workspace-contract/src/handing.ts)。

为什么建：人点一条线、系统自己挑一条线、那条线收场、源又变了，这几件事可以按任何次序来。

模型里有：源里这次合入还剩哪几处，后来有没有人动过；交给了谁（`sorting`）；等着叫醒谁（`word`）；人点过哪一条。

守的性质：人点的那一条不会被系统挑的盖掉，也不会点了一条、叫醒的是另一条；说退掉了的，源里真没有；说已手工拿掉的，源里真没有；停在半路看不见时，不说一个字没动；不会等一句没有人会说的话；总有一条路能接着做。

| 缺陷 | 少了哪一条 | 会怎样 |
| --- | --- | --- |
| `bad-handing-any-word-settles` | 哪一次叫醒的结果都算数 | 先前那一条的收场，盖掉人后点的 |
| `bad-handing-says-first` | 先叫醒，再记下交给了谁 | 叫醒了一条，记着的是另一条 |
| `bad-handing-counts-any-change` | 那几个文件变过就当成拿掉了 | 说已拿掉，其实还在 |
| `bad-handing-unseen-is-nothing` | 读不到源时当成什么都没退 | 源里少了一部分，说没有动过 |
| `bad-handing-sorted-is-the-end` | 手工拿掉之后不再受理退回 | 源里又有了，没有路可走 |

范围：常驻的一份点 1 次、退 1 次、不停。另外直接穷举过点 2、退 2、停 1，40043 个状态，没有违反。

## 没有说明的

- 写进源的逐字等于副本里验过的样子，在模型里是 `Settle` 的写法，不是检查出来的结论。
- 检查在模型里总能看出合不来的两处。真的检查没覆盖到的行为会直接进源；验不成、照样合入与没写检查都不在模型里。
- 退回之后再要回来，与退回写到一半才碰到合不开的，不在 `CopyLanding.tla` 里，由源码级那两份守；`UndoneIsGone` 不管后一种。
- 写不进源，合进几个源，都由用例守。副本收走与铺回在源码级那一份里，它里面没有 Git 的登记。
- 改动只有加，没有文件的删除、新建与改名；合并按行怎样做，由 `CopyStore` 的契约测试守。
- `Write` 是一步，它自己怎样不丢由[写一个文件](../content-swap/formal-mapping.md)守。
- 只检查安全性质。做不做得完归[谁先合进源](../landing-turns/formal-mapping.md)。
