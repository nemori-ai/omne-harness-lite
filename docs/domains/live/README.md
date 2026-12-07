# Live

## 范围与边界

Live 管一件事：一个人的一台设备怎样接进一通开着的[通话](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-live-call--通话--live-call)。它拥有[接听](../../../.meta_harness/design/ubiquitous_language/terms/interaction-and-dispatch.md#ul-call-leg--接听--call-leg)：一台设备对一通通话的一次接入，只在运行期存在。

Live 是接在核心外面的一块。去掉它，文字的会话照旧，Model 的 `live` 调用也照旧可以由环发起，只是没有人的设备接着它。

| 事实 | 归谁 |
| --- | --- |
| 一份接听的状态、握手的两半、它属于哪个会话与哪次登录 | Live，不落存储 |
| 一通通话的受理、事件、命令、收场、用量与密钥 | [模型调用](../model-invocation/README.md) |
| 通话的那一轮用哪个环、怎样往前推、许不许开通话 | [Agent 推进](../agent-progression/README.md) |
| 接听这条输入引起哪一轮；通话说的话怎样进会话日志 | [会话与工作](../sessions-and-work/README.md) |
| 接通时给模型的那份历史 | [Runtime Context 与 Request Context](../runtime-context/README.md) |
| 主体能不能为一个租户行事 | [身份与授权](../identity-and-authorization/README.md) |

## 协作与依赖

```mermaid
flowchart LR
  device["人的设备<br/>麦克风与扬声器"]
  live["Live<br/>接听"]
  session["Session"]
  agent["Agent<br/>通话的那一轮"]
  model["Model<br/>live 调用"]
  up["上游"]

  device -->|"交 offer，看接听的变化"| live
  live -->|"交一条输入：接听引用，指名的环"| session
  session -->|"开一轮"| agent
  agent -->|"发起通话"| model
  model -->|"握手端口：取 offer，交 answer，报收场"| live
  model -->|"建会话；事件与命令"| up
  device ==>|"声音，不经过服务端"| up
```

实线是调用。粗线是声音。Model 声明握手端口，Live 来适配；Model 不认识 Live。

成员与精确规则见[包组规格](../../../packages/live/SPEC.md)。
