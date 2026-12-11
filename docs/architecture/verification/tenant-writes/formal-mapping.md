# 多进程下一个租户的写与视图：性质、模型与设计的对应

本页说明 [TenantWrites.tla](TenantWrites.tla) 守住哪两条性质，模型里的常量与动作对应设计里的什么，每份配置预期得到什么。

模型检查只说明有限范围内的设计性质。它不证明源码精化。

## 这个结构是什么

`daemon` 形态下几个工作进程服务同一个租户。持有租户单元的那个进程以提供者打开这个租户的 governance：它是写者，别的进程的写也栅栏在它的纪元上。别的进程以只读打开 governance，并各自留着这个租户共用状态的视图：本进程登记表上的在持资产、跟着的 Plugin、读到的 governance。一个进程的提交，别的进程要等提交通告到了才知道。

客户端经前门调用。不带会话、只带租户的调用由前门选一个工作进程。会话里的一轮在它所在的工作进程上读本进程的视图，也经本进程写。

规则写在[装配形态](../../../../apps/harness-server/docs/specs/assembly-profiles.md)。

## 性质

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `NoLostWrite` | 每一次写都有写者接住，不因为没有写者被拒 | 刚注册的租户写设置答「暂时读不到需要的信息，没有存上」 |
| `ReadYourWrites` | 一次读看到的不比读的一方已经写过、看过的旧：客户端读到自己刚写的；客户端改了设置再发话，这一轮看到改后的 | 另一个客户端发布的搜索引擎选不上；改了设置，这一轮还按旧的走 |

## 模型与设计

| 模型 | 设计里的含义 | 代码 |
| --- | --- | --- |
| `writer` | 持有者已经以提供者打开这个租户的范围 | governance 的提供者打开 |
| `ClaimIsWriter` | 拿到租户单元的进程当场成为写者：单元口答「归我」而本进程还没在跑这个租户时，立刻起一次租户作业的心跳，心跳带上刚占下的租户；每占下一次只起这一次，作业没起来的等下一次 `Beat` | `rows/work-unit/beats.ts` 的 `claiming`、`beatsOf`；`rows/work-unit/index.ts` 的 `withClaimed` |
| `Beat` | 周期的租户作业心跳 | `rows/work-unit/index.ts` 的周期心跳 |
| `Fenced` | 不持有单元的进程照样提交写：带持有者纪元的存储提交，存储服务串行 | `rows/governance/tenant-settings-write.ts` |
| `Resync` | 提交的进程在本进程的视图里当场看到自己的写 | 各行在本进程提交后的同步 |
| `Notice` | 租户共用域的提交通告到了一个进程，它的视图追上存储，再告诉在这个进程观察的客户端 | `rows/work-unit/units.ts` 的 `TenantUnitsService.follow` 与 `elsewhere`；登记的视图：`rows/tenant-assets/index.ts`、`rows/plugin-server/index.ts`、`rows/governance/index.ts`；观察的变化流经 `rows/work-unit/elsewhere.ts` 接到各访问行与 `rows/tool-hitl`、`rows/schedule`、`rows/goal` |
| `Adopt` | 一轮开始与重新加载时，这个进程先把这个租户的全部视图同步追平，再采用 | `rows/work-unit/units.ts` 的 `caughtUp`；`rows/adoption-sources/sources.ts` 的 `definitionEvidence` |
| `Routing`、`Targets` | 前门把不带会话的调用送到哪里：`hash` 是按租户散列固定一个工作进程（租户的会合槽）；开新会话的操作照旧轮转 | `src/daemon-front.ts` 的 `#choose`；`src/route-request.ts` 的 `tenantOf`、`meetingOf`、`startsOf` |
| `Hashed`、`SessionProc`、`Holder` | 散列选中的进程、会话所在的进程、持有者，三者可以不同 | |

## 配置

`run-tlc.sh` 逐份运行全部配置并核对结果：`bad-*` 必须报违反（TLC 退出 12），其余必须通过（退出 0）。规模：三个工作进程，版本到 3 或 4。

| 配置 | 改了什么 | 预期 |
| --- | --- | --- |
| `design-hash` | 现在的设计：按租户散列，散列选中的、会话所在的、持有者是三个不同的进程 | 通过 |
| `design-hash-session` | 散列选中的就是会话所在的进程 | 通过 |
| `design-hash-holder` | 散列选中的就是持有者 | 通过 |
| `bad-claim-not-writer` | 拿到单元之后要等下一次心跳才当写者 | 违反 `NoLostWrite` |
| `bad-unfenced` | 不持有单元的进程拒绝写 | 违反 `NoLostWrite` |
| `bad-no-resync` | 提交的进程不在本进程的视图里当场看到自己的写 | 违反 `ReadYourWrites` |
| `bad-no-adopt` | 一轮开始时不先追平 | 违反 `ReadYourWrites` |
| `bad-round-robin` | 前门对不带会话的调用轮转 | 违反 `ReadYourWrites` |

## 没有说明的事

- 源码是否精化这个模型。实现的每一样各有成员用例；多进程下整条路径由桌面端到端在两个工作进程下守。
- 提交通告最终会到：模型里 `Notice` 可以一直不发生，性质照样成立，因为两条性质都不靠通告及时。
- 持有者倒下、单元换主，以及散列选中的进程倒下之后前门改选：这些归[工作单元的持有](../unit-ownership/formal-mapping.md)。
- 几个租户之间：一个租户的状态只在这个租户的域里，模型只放一个租户。
