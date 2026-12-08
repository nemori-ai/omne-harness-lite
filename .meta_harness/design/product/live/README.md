---
id: PD-live
title: 通话
status: draft
revision: 2
relations:
  supersedes: []
  depends-on: []
  extends: []
---

# 通话

本 topic 定义人怎样和一个会话的 agent 用声音实时说话，以及通话怎样和这个会话里的文字对话接起来。需求与规则已由产品负责人确认；实现到哪一步看源码、包组规格与卡。

## 阅读入口

- [产品正文](design.md)维护需求、能力定义及未决事项。
- 通话本身是一次 `live` 类型的模型调用，它的受理、收场与账目归[模型调用](../model-invocation/design.md)。
- 一轮用哪个环归 [Agent 定义与工作推进](../agent-progression/design.md#agent-定义与环)，输入怎样交给一轮归[会话与工作](../sessions-and-work/design.md)。
- 接通时给模型的那份历史、通话留在历史里的样子归[运行感知与一次模型请求](../runtime-context/design.md#62-通话的开场视图与通话留下的历史)。
- 应用里看到什么归[桌面应用](../desktop-application/design.md#通话)。
- [领域责任](../../../../docs/domains/live/README.md)维护事实归属。
- [包组规格](../../../../packages/live/SPEC.md)维护人的设备怎样接进一通通话的精确规则。

## 维护

产品规则由产品负责人确认，技术拥有者承接所定义的能力。修改含义须核对真实消费者、统一语言和对象依据；形成过程保存在任务 tmp。
