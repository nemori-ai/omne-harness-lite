# Live

## 范围与边界

Live 管一件事：一个人的一台设备怎样接进一通开着的[通话](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-live-call--通话--live-call)。它拥有[接听](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-call-leg--接听--call-leg)：一台设备对一通通话的一次接入，只在运行期存在。它也为每一通建一条[通话前台](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-live-front--通话前台--live-front)，并管前台与所接的会话之间怎样转话。

Live 是接在核心外面的一块。去掉它，文字的会话照旧，Model 的 `live` 调用也照旧可以由环发起，只是没有人的设备接着它。

| 事实 | 归谁 |
| --- | --- |
| 一份接听的状态、握手的两半、它属于哪个会话与哪次登录 | Live，不落存储 |
| 一通通话的受理、事件、命令、收场、用量与密钥 | [模型调用](../model-invocation/README.md) |
| 前台的图怎样走、许不许开通话 | [Agent 推进](../agent-progression/README.md)：官方环 `live` |
| 办通话里交出来的事 | 所接的会话自己的 agent，照平常的规则 |
| 通话说的话怎样进这段对话的日志；不叫醒的输入怎样不拖住一轮 | [会话与工作](../sessions-and-work/README.md) |
| 通话的输入来源交来的原件 | [媒体](../media/README.md) |
| 接通时给模型的那份历史 | [Runtime Context 与 Request Context](../runtime-context/README.md) |
| 主体能不能为一个租户行事 | [身份与授权](../identity-and-authorization/README.md) |

## 协作与依赖

```mermaid
flowchart LR
  device["人的设备<br/>麦克风与扬声器"]
  live["Live<br/>接听；前台与会话的对应"]
  line["人正在用的会话<br/>照常干活"]
  front["通话前台<br/>它的子会话：听、说、转交"]
  model["Model<br/>live 调用"]
  up["上游"]

  device -->|"交 offer，看接听的变化"| live
  live -->|"建前台；送输入来源的条目"| front
  front -->|"发起通话；说话"| model
  front ==>|"听到的话，不叫醒；委托，叫醒"| line
  line ==>|"agent 说的话；人打的字"| front
  model -.->|"转写、委托、结局，作为输入"| front
  model -->|"握手端口：取 offer，交 answer，报收场"| live
  model -->|"建会话；事件与命令"| up
  device ===|"声音，不经过服务端"| up
```

实线是调用，虚线是结果作为输入回来，粗线是话。Model 声明握手端口，Agent 声明「所接的一方」，都由 Live 来适配；Model 与 Agent 都不认识 Live。会话、前台与上游各跑各的，谁也不等谁。挂断只收前台，会话从头到尾没有变过。

成员与精确规则见[包组规格](../../../packages/live/SPEC.md)。
