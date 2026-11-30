# guest-modules 的执行域模型

规则归包组规格的[长驻的客人模块](../../SPEC.md#长驻的客人模块)与不变式 INV-EE20。模型是 [GuestModules.tla](models/GuestModules.tla)，状态、结局与事件的名字取自 `src/guest-state.ts` 的两张表（`CallState`、`CallEnd`、`ThreadState` 与它们的事件）。每份配置的预期登记在 [models.json](models.json)，由 [check.py](check.py) 跑：`TLA2TOOLS_JAR=<tla2tools.jar> pnpm run verify:formal`。

有限检查是模型检查，不是归纳证明，也不是源码符合性。小世界写在 [MCGuestModules.tla](models/MCGuestModules.tla)：两个租户，t1 有两次调用（同一条线程），t2 有一次；每个租户至多起不来一次、崩溃一次；进程至多停一次；每次调用至多借出一次口的调用。活性带公平：截止、中断不响应时的终止、线程真的退出、出借领域的收口都会来；客人答不答、何时受理、空闲收回、崩溃与进程停不保证发生。

配置的名字里带 `bad-` 的是负控：故意破坏一条规则，预期命中写明的那条性质。其余是正控，预期跑完没有错误。

| 性质 | 规格规则 |
| --- | --- |
| `SettleOnce` | INV-EE20：每次受理的调用至多落定一次；落定之后到的答复丢弃（调用表「落定」一行） |
| `Settles`（活性） | INV-EE20：每次受理的调用终会落定（截止设中断，中断不响应就终止线程） |
| `PortClosed` | INV-EE20：落定之后这一次的宿主口答 `closed` |
| `Isolation` | INV-EE20：一个租户的线程终止不改别的租户的调用 |
| `OneThread` | INV-EE20：终止只在线程真的退出之后报；所以一个租户至多一条活着的线程 |
| `NoLateDelivery` | 一次调用：已经交给宿主的口的调用由出借它的领域收口，结果不再交回已终止的域 |

| 配置 | 规则 | 预期 |
| --- | --- | --- |
| `guest-holds` | 线程退出只落定这个租户的调用；真的退出才回到「无」；落定时关口；晚到的答复丢弃；借出的结果只交回还在跑的调用；中断不响应就终止 | 通过 |
| `guest-bad-late-overwrites` | 落定之后到的答复改写结局 | `SettleOnce` 违反 |
| `guest-bad-port-open` | 落定时不关口 | `PortClosed` 违反 |
| `guest-bad-kill-all` | 一条线程退出落定所有在跑的调用 | `Isolation` 违反 |
| `guest-bad-report-early` | 一决定终止就回到「无」，不等线程真的退出 | `OneThread` 违反 |
| `guest-bad-deliver-late` | 借出的结果总交回，不看调用落没落定 | `NoLateDelivery` 违反 |
| `guest-bad-never-kill` | 中断不响应时一直等 | `Settles` 违反 |

模型没有覆盖的：一份被卸下时的排空与「这份在排空 → 拒 `closed`」；过桥的预算与限额；进程停之后排着的调用照线程表再起一条线程（与 `stepThread` 一致，进程停的收场归装配）。
