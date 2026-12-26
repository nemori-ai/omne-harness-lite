# DRB

## 范围与边界

[DRB](../../../.meta_harness/design/ubiquitous_language/terms/capabilities-and-composition.md#ul-drb--drb--drb) 是用户为一件事放在一起的几样资源。这个领域拥有一份 DRB 自己的几样事实：说明（标题、用途、范围）、有次序的[成员](../../../.meta_harness/design/ubiquitous_language/terms/capabilities-and-composition.md#ul-drb-member--drb-成员--drb-member)、睡眠策略、生命周期、是不是只为一个会话，与[经手记录](../../../.meta_harness/design/ubiquitous_language/terms/record-and-context.md#ul-drb-record--drb-经手记录--drb-record)。成员指向的东西归它们原来的拥有者；DRB 不保存内容，不判许不许，不发模型请求，也不运行工具。

DRB 是接在核心外面的整合者。核心域的成员不依赖它；去掉它，会话照旧能选工作区，其余流程不变。

DRB 不认识任何一种具体的资源。它声明拓展点 `drb.resources`；拥有一类资源的领域往上放一项，就是一种[资源种类](../../../.meta_harness/design/ubiquitous_language/terms/capabilities-and-composition.md#ul-drb-resource-kind--drb-资源种类--drb-resource-kind)。DRB 自己这一种也放在这个点上，所以 DRB 能套 DRB。

| 事实 | 归谁 |
| --- | --- |
| 一份 DRB 的说明、成员、睡眠策略、生命周期、只为哪个会话、经手记录 | DRB，唯一的写入者 |
| 一个会话挂着哪几个工作区 | 不另存：从会话的选择与那份 DRB 的定义现算，规则归 DRB |
| 成员指向的东西在不在、是什么、谁能看、能做什么、能不能观察 | 那一种资源的拥有者，例如[工作区](../workspaces/README.md)、[资产与规则](../assets-and-rules/README.md)、[画布](../canvas/README.md)、[MCP](../mcp/README.md)、[派发](../agent-dispatch/README.md)、[媒体](../media/README.md) |
| 一条[工作线](../../../packages/session/docs/specs/work-thread.md#归属)的[所选资源](../../../.meta_harness/design/ubiquitous_language/terms/scope-and-resolution.md#ul-selected-resource--所选资源--selected-resource) | [会话与工作](../sessions-and-work/README.md)，记在工作线日志里；没有所选资源时，是没选还是挂过的都拿掉了，也记在那里 |
| [所选资源层](../../../.meta_harness/design/ubiquitous_language/terms/scope-and-resolution.md#ul-selected-resource-layer--所选资源层--selected-resource-layer)里谁胜出 | [资产与规则](../assets-and-rules/README.md)的求值；DRB 只给出有次序的候选来源 |
| 订阅、送达与「这个来源已关」 | [通知](../notifications/README.md)；DRB 是它的一个来源 |
| 经 DRB 的一次操作的执行、结果与「不知道」 | [工具执行](../tool-execution/README.md)；DRB 的经手记录只指向那次调用 |
| agent 的调用许不许，释放与删除问不问人 | 放行判断，见[Agent推进](../agent-progression/README.md)；人答复归[HITL](../human-intervention/README.md) |
| 主体能不能为一个租户行事 | [身份与授权](../identity-and-authorization/README.md) |

## 模块角色与事实归属

| 模块角色 | 责任 |
| --- | --- |
| 管理 | 建、调整、参考新建、照一份为新会话另建、查看与读经手记录。建与参考新建按请求键认回；调整按修订号比较后写，加了 DRB 这一种成员时，无环判断与写入在租户的成员图上一步完成 |
| 使用 | 选用、不再用、订阅、退订与接手；[会话挂着的工作区](../../../packages/drb/SPEC.md#会话挂着的工作区)怎样挂上、拿掉与换。DRB 自己不写选择与订阅：选择交给会话，订阅交给通知，接手交给会话的输入来源；它只记一条经手 |
| 经它的操作 | 把点名的成员路径解析到叶子那一样，由那一种资源绑定参数，先记一条经手，再经程序调用以发起者的名义交给原来的工具 |
| 收场 | 算影响、释放、删除、睡与醒。释放与删除在一次提交里改生命周期、记经手、冻结没收场的操作，并写一条交给通知的待办。只为一个会话的那一份没有谁用时，它让这一份睡下 |
| 资源协议 | 拓展点 `drb.resources` 与它的契约；按这个契约汇总成员的答复，每样分别标出 |
| 开放 | 协议、接入插件、给 agent 的 DRB 工具与官方指导、桌面的管理面板。工具、协议与面板落到同一组应用服务上 |

这是逻辑分工，不裁定成员的划分。成员见[包组规格](../../../packages/drb/SPEC.md#领域边界)。

## 协作与依赖

```mermaid
flowchart LR
  subgraph drbd["DRB"]
    core["DRB<br/>说明、成员、生命周期、经手的唯一写入者"]
    point[("drb.resources")]
  end
  ws["工作区的一种"] -.->|放一项| point
  as["资产的一种"] -.->|放一项| point
  cv["画布一叠的一种"] -.->|放一项| point
  self["DRB 这一种"] -.->|放一项| point
  core -->|每次现取| point
  sad["会话的适配"] -->|此刻谁够得着它；要工作目录的根与层的候选| core
  core -->|请一个会话换选| sad
  nad["通知的适配"] -->|订阅之前问在不在用| core
  core -->|释放的待办；DRB 作为来源的事件| nad
  core -->|以发起者的名义发程序调用| tool["工具执行"]
  dtool["DRB 工具、协议、面板"] -->|同一组应用服务| core
```

实线是调用，虚线是往拓展点上放一项。DRB 的核心不依赖任何一种资源的成员，也不认识会话与通知：它声明「此刻谁在用它」「订阅与送达」「接手」「程序调用」几个端口，由会话、通知与工具的适配来接。资源种类的适配只依赖 DRB 的契约与它自己那个领域的契约。拓展点照[拓展点的共同契约](../../architecture/cross-cutting-concepts.md#拓展点的共同契约)开，前十问的答案在包组规格里。

## 主路径与交接

1. agent 调 DRB 工具建一份 DRB，人在面板上建也是同一个应用服务。DRB 问每样成员的那一种资源认不认得出它，看不见的拒绝并写明是哪一样；一次提交写下 DRB 与一条经手。
2. 会话选它。选择写进工作线日志。下一步开始之前，会话的适配向 DRB 要每样目录类成员此刻的根，连同少了哪几样与原因；下一轮开始时要所选资源层的候选，发布出去。
3. agent 做一样成员的语义操作。DRB 先记经手，再以这个会话的名义调原来的工具；许不许照那个工具的关口判。结果原样交回。
4. 会话再挂一个工作区时不用先建：DRB 建一份只为这个会话的，请会话选上它。会话不再用它，它自己收掉；人起了名，它就留下来。
5. 人或 agent 释放它。agent 发起时由放行判断问人；DRB 提交时用确认时的影响再核一次。提交之后，通知给那一刻的订阅者各送一次释放通知，并结束这些订阅。

跨两个拥有者的几步见[关键流程](key-flows.md)。精确规则见[包组规格](../../../packages/drb/SPEC.md)。
