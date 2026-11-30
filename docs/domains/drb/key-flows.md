# DRB 的关键流程

完整必要行为见[DRB 包组规格](../../../packages/drb/SPEC.md#应然设计)，产品范围见[产品正文](../../../.meta_harness/design/product/drb/design.md)。

## F-DRB01 建一份并让会话用它

覆盖 J-DRB01，保护 I-1、I-9、I-16。

```mermaid
sequenceDiagram
  participant A as Agent（经 DRB 工具）
  participant D as DRB
  participant K as 各资源种类
  participant S as 会话
  A->>D: 建（说明、成员、请求键）
  D->>K: 每样成员认不认得出（带发问的主体）
  K-->>D: 认得出、找不到或依据不可用
  D->>D: 一次提交：DRB、成员、一条经手；同一个请求键认回
  D-->>A: 新身份，每样成员的可用
  A->>S: 选它
  S->>S: 选择写进会话日志
  Note over S,D: 下一个采用时刻
  S->>D: 这一刻够得着的成员给什么
  D->>K: 每样的工作目录的根与层的候选
  D-->>S: 有次序的根与候选
```

看不见的成员与不存在的答同一句。某一样答依据不可用，只那一样标出，整份照答。

## F-DRB02 经它做一个操作

覆盖 J-DRB02、J-DRB04，保护 I-7、I-8、I-10。

```mermaid
sequenceDiagram
  participant A as Agent（经 DRB 工具）
  participant D as DRB
  participant K as 那一种资源
  participant T as 工具执行
  A->>D: 做（成员路径.操作、输入、请求键）
  D->>K: 取这样成员的操作，绑定输入
  K-->>D: 原工具的参数，或越出范围被拒
  D->>D: 一次提交：核在用，记一条经手（请求键唯一）
  D->>T: 以发起者的名义发程序调用
  Note over T: 准入照原工具的关口判
  T-->>D: 调用的引用
  D->>D: 把引用补进经手
  T-->>A: 原工具的结果，原样
```

先记经手、再发调用：与释放的提交按 DRB 这一行串行，记在释放之前的算在途，记在释放之后的被拒。同一个请求键、同一个意图，答原来那次调用此刻的结局，不再发。

## F-DRB03 变化送到订了的会话

覆盖 J-DRB03、J-DRB07，保护 I-2、I-12。

- 经 DRB 做的操作：DRB 作为[通知来源](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-notification-source--通知来源--notification-source)交出一条事件：谁、哪样成员、哪个操作、哪次调用。
- 里层 DRB 被释放或删除：对把它当直接成员的每一份在用的 DRB 各交一条事件，订了外层的会话照常收到。
- 成员自己的变化：由那一种资源报出它能观察到的；只能查的照实说。

订阅之前，通知问 DRB 这份在不在用，在用才写。会话的所选资源够不着这份 DRB 时，它的订阅结束；会话归档后不再算在用它。

## F-DRB04 释放跨两个拥有者

覆盖 J-DRB06，保护 I-3、I-5、I-13。这一步的生命周期在 DRB 的存储里，订阅在通知的存储里。

```mermaid
sequenceDiagram
  participant A as Agent
  participant G as 放行判断与人
  participant D as DRB
  participant N as 通知
  A->>D: 影响（谁在用、谁订了、没收场的操作）
  D-->>A: 影响与依据
  A->>G: 释放（依据）
  G-->>A: 人确认
  A->>D: 释放（依据）
  D->>D: 依据还等于现在的？一次提交：已释放、经手、冻结没收场的操作、一条「来源已关」待办
  D-->>A: 已释放，或影响已变
  D->>N: 「来源已关」待办
  N->>N: 一个事务：记下来源已关；给此刻每个订阅者丢掉没送出的普通变化、排一条释放通知；清空订阅
```

组合保证：生效那一刻的订阅者各恰好一次释放通知，释放通知是它从这份 DRB 收到的最后一条；之后不再有订阅。订阅准入读 DRB 是否在用；写入时只查通知自己记的「来源已关」，已关就当场结束并欠一条通知。DRB 在释放之后不再交出新的变化。待办在 DRB 的发件箱里，进程崩了重启后照常处理。

这几步的交错由两个有限模型守着：把这一步当作一次提交的 [DRB 的释放](../../../packages/drb/drb/verification/formal-mapping.md)，和把它拆到两个存储的[释放的接缝](../../architecture/verification/drb-release/formal-mapping.md)。

## F-DRB05 套娃与所选资源层

覆盖 J-DRB07，保护 I-6、I-7、I-20。

会话选外层 DRB。DRB 从外层起按成员次序先序遍历：不在用的 DRB 不展开；每份 DRB 在一次推导里至多展开一次，从几条路都够得着时，只在第一次到达的位置贡献；同一个来源只出现一次。资产成员只有当能力用时才进层。资产求值拿到这一层有序的候选，同一能力标识取靠前的一份；权限、使用资格与上层约束照常。成员图不成环由调整守：凡加了 DRB 这一种成员，无环判断与写入在租户的成员图版本上一步完成。
