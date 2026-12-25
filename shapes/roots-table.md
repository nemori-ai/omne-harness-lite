# 一次工具调用带几个工作区：表

正文在 [roots.md](roots.md)。

## 一、一个路径能不能碰

「所在的」是挂着的目录里最深的那个；「站得住」是取落点那一刻核过了。几样并列在同一个目录时，有一样站得住就算，有一样只读就只读。前提都是钉住的上限许它。

| 所在的 \ 谁许它 | 有一个站得住的根许它 | 只有没站住的根许它 |
| --- | --- | --- |
| 站得住，能写 | 读写都行 | 不会有：它自己就许 |
| 站得住，只读 | 读行，写不行 | 读不会有；写不行 |
| 没站住（没资格、核实不了、实例不在） | 都不行，答不可用并写哪一样、为什么 | 同左 |
| 不在任何一个里 | 照那个根的设置 | 都不行：放宽它的那一样没了 |

| 另外几种 | 答复 |
| --- | --- |
| 整棵的操作，底下有一个目录这一侧不许 | 整个不做：执行环境拿的就是收窄的那一份 |
| 围栏判完，路上的目录换成了指向没资格那处的链接 | 不做：执行环境打开时按同一份范围再判 |
| 没站住的根里面放着站得住的 | 读：都还回来；写：只还能写的 |
| 同一次准备再来一遍，这中间资格变了 | 用存下的那一份，不重问；下一次取用才重问 |
| 有名字的硬链接，这一侧有除外的根 | 照现有规则不许碰内容 |

## 二、核资格

| 根的情形 | 一个都没过 | 有的过了 |
| --- | --- | --- |
| 都答「没资格」 | 两侧都是空的 | 没过的收走 |
| 其中有核实不了的 | 环境答不可用，和今天单个时一样 | 当没过，照上一行 |
| 答得出，但实例的根变了 | 当没过 | 当没过 |
| 没有根（没挂工作区） | 不问，照钉住的范围 | 不适用 |
| 不是工作区的种类（只有乙道） | 按 `source` 问那一种，答复同上三行 | 同上 |

## 三、做了之后，结果里写什么

「不全」是把 `isWhole` 写成假。路径定归属有三个答复：在哪个实例里、不在哪个里、定不下来。定不下来是设施没给核过的目录，或给了几个而对不上是哪一个（经过链接、又跨两个目录时会有）。

| 操作 | 成了，在实例里 | 成了，不在哪个里 | 成了，定不下来 | 不知道成没成（`unknown`、`effectUnknown`、抛出） | 被拒 |
| --- | --- | --- | --- | --- | --- |
| 读 | 记读 | 不记 | 不记 | 不记 | 不记 |
| 写、复制到 | 记写入 | 不记 | 不全 | 不全 | 不记 |
| 删 | 记没了 | 不记 | 不全 | 不全 | 不记 |
| 移，同一个实例里 | 记移动 | 不适用 | 不全 | 不全 | 不记 |
| 移文件，两头两个实例 | 来的记没了，去的记写入 | 只记在里面的那一头 | 不全 | 不全 | 不记 |
| 移目录，两头两个实例 | 来的记没了，去的说不出有哪些文件：不全 | 移出去记没了；移进来：不全 | 不全 | 不全 | 不记 |
| 成批写 | 写上的各记写入；没写上的，原因是撞上就不记，别的原因：不全 | 不记 | 不全 | 不全 | 不记 |
| 新建空目录 | 不记，只说「可能变了」 | 不记 | 不记 | 不记 | 不记 |
| 一次超过 1000 个 | 留最后 1000 个，不全 | 不适用 | 不适用 | 不适用 | 不适用 |

没有东西可写时，结果里没有这一项。复制读了源，照今天不记读。单根时从外面移进来一个目录、一次超过 1000 个，今天什么都不说，甲道第二笔起占空位。

## 四、待办：执行的哪一步写下、怎样还

| 账本里的一步 | 待办 |
| --- | --- |
| 受理、起动、转后台 | 不写 |
| 停下或到前台时限，执行还在跑，先出一版结果 | 不写：还没收场，那时占的空位在改动之前，读的人已经读过去了 |
| 执行收场（原来的一版或晚到的一版），有改动或不全 | 写下，指着这一版结果 |
| 执行收场，只有读或什么都没有 | 不写 |
| 结果太大被存储拒收，换成最小的那一版 | 那一版带「不全」，照上面写下 |
| 执行丢了，不论之前停没停过；命令没声明只读、要环境、钉着实例 | 写下，不指结果 |
| 执行丢了，命令声明了只读 | 不写 |
| 从没起动就收场 | 不写 |
| 请求里没有钉着实例 | 都不写 |

| 欠着的 | 告诉什么 |
| --- | --- |
| 指着结果，全 | 有改动的实例各记一条 |
| 指着结果，不全 | 有改动的实例各记一条，钉住的实例各占一个空位 |
| 不指结果 | 钉住的实例各占一个空位 |

| 告诉的答复 | 怎样 |
| --- | --- |
| 都成 | 删掉待办，叫这次调用再走一遍，让它从宿主里退下来 |
| 服务不在、存储用不了、「保留多久」此刻读不到 | 不占空位，留着待办，1 秒到 60 秒退避；重启与周期重扫也捡 |
| 实例已不在用 | 照记；同一位置此刻在用的那个占一个空位 |
| 请求不合格 | 占一个空位，记诊断，算告诉过：再送也不会变好 |
| 告诉到一半进程退出 | 重来；记过的按标识认回，空位每断一次至多多占一个 |
| 这个租户没有资格了 | 照样告诉：记录口不问许可，会话由请求里的作用域查出，不要主体 |
| 作用域已不属于哪个会话 | 「谁」写这次调用 |

标识是 `call:` 加（调用，实例）的摘要。不用带结果版本：两版里只有执行真正收场的那一版带碰过的文件。

告诉会话的那一路不变：`files-touched` 仍是一个事实、一个标识，里面从一份变成一列，归约时逐份归。

## 五、不变式与守法

| 不变式 | 模型 | 负对照 |
| --- | --- | --- |
| 1 只碰站得住的，整棵也是 | `Scope`：`SaysTheRule`、`TurnedInBetween`、`WholeTrees` | `asks-one-only`（今天的 DRB）、`reached-from-outside`、`keeps-its-setting`、`placed-by-ceiling`（两条各红一次） |
| 2 只读写不进，不比钉住的宽，也不多挡 | `ReadOnlyKept`、`Wider`、`SaysTheRule` | `forget-readonly`、`read-not-given-back` |
| 3 记对、记全、只记一条 | `Telling`：`RightOwner`、`Exactly`、`Once`、`FewGaps`、`NoGapForNothing` | `outermost`、`one-id`、`no-id`、`record-leaves-a-gap` |
| 4 落了账就有着落 | `Remembered` | `owner-by-attached`、`drop-unsure`、`cannot-place-means-none`、`gap-at-first`、`no-word-after-a-stop`、`forget-lost`、`tell-from-memory`（今天）、`old-name-only` |
| 4 最终还清，不看资格 | `PaidAtLast` | `asks-the-standing-of-the-caller` |
| 4 谁都不等 | `NobodyWaits` | `told-before-pushed`（上一稿） |
| 会话收到的是整列 | `SessionKnows` | `session-by-share` |
| 5 单根照旧 | `OneRoot` | 由用例比 |

落到代码里：范围那个纯函数用性质测试，拿 `Scope` 里的规则当对照；待办那几格照上一节的表逐格写用例；`Telling` 随 `tool-host-local/verification/` 留下。

## 六、改哪些文件

以下省去 `packages/` 与 `apps/harness-server/src/`。

| 笔 | 文件 | 改什么 |
| --- | --- | --- |
| 甲 1 | `tool/tool-contract/src/`：`definitions.ts`、`judge-request.ts`、`call-directory.ts`、`file-touches.ts`、`index.ts` 与 api 报告 | `roots`；分组与 `isWhole`；「归谁」的纯函数 |
| 甲 1 | `tool/tool-host-local/src/`：`file-touches.ts`、`directory-visits.ts` | 按根归属，出分组 |
| 甲 1 | `session/session-contract/src/`：`faces.ts`、`reduce-results.ts`；`session/session-adapters/src/`：`files-touched.ts`、`cordis/tool-log-consumption.ts` | 事实带一列，归约逐份归 |
| 甲 1 | `entry/tool-requests.ts`；`rows/tool-runtime/environment.ts`；`rows/tool-bindings/extensions.ts`、`switch-workspace.ts`；`rows/drb-session/person-calls.ts`；`rows/workspace/tool-changes.ts` | 填一个根；逐个核；逐份记；标识带实例 |
| 甲 2 | `tool/tool-host-local/src/`：`touching-files.ts`、`file-touches.ts`；`tool/tool/src/ledger-kept-facts.ts` | 三个答复的归属；不全；拒收的那一版也带 |
| 甲 2 | `workspace/workspace-contract/src/file-changes.ts`；`workspace/workspace/src/`：`file-changes.ts`、`write-telling.ts`、`transactions/changes.ts` | `record` 不占空位；`missed` 答占上了没有；只要租户、不要主体；带时刻；不在用的实例 |
| 甲 2 | `rows/workspace/tool-changes.ts` | 不全就 `missed` |
| 甲 3 | `tool/tool-contract/src/`：`records.ts`、`background-calls.ts` 与 api 报告 | 待办多一种 |
| 甲 3 | `tool/tool/src/`：`ledger-settlement.ts`、`ledger-lost.ts`、`ledger.ts`、`construction.ts`，新 `ledger-file-changes.ts` | 收场时写下（一个纯函数，两条丢失路径与收场共用）；宿主自己的读与删，和恢复扫描一样不带主体 |
| 甲 3 | `tool/tool-host-local/src/`：新 `change-telling.ts`；`runtime-executor.ts`、`runtime-composition.ts`、`runtime-cordis.ts`；`executor-binding.ts` | 收场之后与扫描时叫它；去掉从内存说的那一次 |
| 甲 3 | `rows/tool-runtime/bundle.ts`；`rows/tool-bindings/index.ts`；`rows/workspace/tool-changes.ts` | 应用给出告诉的口；会话按作用域查 |
| 乙 1 | `drb/drb-contract/src/resource.ts`；`workspace/workspace-drb/src/kind.ts` | 根多一栏：它在哪个目录之内（实例的根） |
| 乙 1 | `session/session-adapters/src/working-directory-schema.ts`；`rows/drb-session/places.ts` | 可用的位置带工作区、实例、实例的根 |
| 乙 1 | `entry/tool-requests.ts` 的 `directoryInDrb`；`tool-contract` 的 `definitions.ts`、`judge-request.ts` | 填几个根；根加 `files`、`source` |
| 乙 2 | `rows/drb-session/places.ts` | 一个纯函数算上限与收窄；读写两侧都还 |
| 乙 2 | `rows/tool-runtime/environment.ts`；`tool/tool-host-local/src/`：`execution-environment.ts`、`author-environment.ts` | `binding` 交出范围；落点、围栏、作者用同一份；准备再来时用存下的 |
| 乙 2 | `execution/execution-environment-contract/src/files-scope.ts`；`tool/tool-definitions/src/scope-refusal.ts` | 普通除外的根也能带原因；没资格的写明，不说成「只作参考」 |

不动：`result-delivery.ts`、`instance-host.ts`、`told-touches.ts`、两个承接方。

## 七、打出来的十三条

| 条 | 判 | 怎样改 |
| --- | --- | --- |
| 1 整棵的操作吃掉没资格的里层 | 成立，读码核过 | 落点也用收窄的，一次取用一份，随取用存下。模型加整棵与换链接 |
| 2 会话逐份告诉丢第二份 | 成立，标识确实不含实例与摘要 | 一个事实带一列 |
| 3 先停下后断电没有记号 | 成立 | 空位只在执行收场或丢了之后占，停下时那一版不占。没照建议补一个晚到的版本：待办可以不指结果 |
| 4 工作区服务不在，停也停不下来 | 成立 | 告诉不再挡在推之前。上一稿留给负责人的那个取舍没有了 |
| 5 租户停用，别人永远不知道 | 成立 | 告诉由宿主自己做，不过资格。落账之前就停用的那一格见正文末尾 |
| 6 写成了而定不下来的不留痕 | 成立 | 归属分三个答复，定不下来就不全。没改设施成对返回目录：要动三个平台的引擎，少占的只是罕见的几个空位 |
| 7 里层只读的读不了 | 成立 | 读写两侧各还各的，模型按真实的表示比 |
| 8 重试多占空位 | 成立 | `record` 不占空位，只有 `missed` 占，由不再送的一方调 |
| 9 先后颠倒 | 成立，收下 | 记录带发生的时刻 |
| 10 实例换了记到旧名下 | 成立，今天就有 | 同一笔事务里给此刻在用的那个占空位。只看同一个位置 |
| 11 命令改的不在表里 | 成立 | 不变式写明只管文件工具。命令平常收场不带这一项；丢了的写命令照样占空位，那句话是真的，也就不必按名字或设施区分 |
| 12 推不破的 | 照收 | 新的 `Scope` 把前几条在执行环境那一层也守住了 |
| 13 更简单的形状 | 三处都收 | 一份范围、一个事实、一个占空位的口。模型补了两个结果版本、资格、整棵与还回 |

顺带的一件：`extensions.ts` 里两句取 `node:fs` 却不用结果的调用，是主线提交 `7e167d5129`（#1788）带进来的，不是这一程加的。甲 1 改这个文件时可以删，删前跑一遍它的用例。
