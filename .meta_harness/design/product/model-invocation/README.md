---
id: PD-model-invocation
title: 模型调用
status: accepted
revision: 13
relations:
  supersedes: []
  depends-on: []
  extends: []
---

# 模型调用

本 topic 的产品设计已正式接受。会话内工具名称与参数形状一致的约束依据 [#618 的决定](https://github.com/nemori-ai/omne-harness-lite/issues/618#issuecomment-6314971717)写回，产品负责人已于 2026-10-22 接受该写回，见[#618 的接受决定](https://github.com/nemori-ai/omne-harness-lite/issues/618#issuecomment-6335123860)。凭据挂在模型供应商资产的秘密设置项上、按整层选定的写法（rev 4）由产品负责人于 2026-11-10 接受。多模态的转换与转换件移交[媒体](../media/README.md)、档案写明原生读得了的文件类型的写法（rev 6）由产品负责人于 2026-11-20 确认。官方档案挂在模型供应商的目录下、租户逐个型号启用、型号的缺省推理强度（rev 7）按产品负责人 2026-11-24 的要求写入。模型按模型类型分三类、档案身份带模型类型、目录与模型启用按模型类型加型号、按需求问可用性（rev 8）按产品负责人 2026-11-26 的要求写入。第四种模型类型 `generation`、产出存进媒体、agent 经普通工具 `Models` 调用别的模型（rev 9）按产品负责人 2026-12-02 在 [#1928](https://github.com/nemori-ai/omne-harness-lite/issues/1928) 的授权写入。发行的编码 agent 常驻 `Models`（rev 10）按同一授权写入。视频成为原生支持目标、模型经工具读取视频的段落（rev 12）按产品负责人 2026-12-12 支持 GPT-6.3 原生音视频输入的要求写入。收图片的模型都经同一个读取工具看视频、原生视频读取只是接口写法、读出的帧与声音是媒体切片的段落（rev 13）按产品负责人同日「通盘从整个 harness 的角度考虑设计，而不是为一个单一模型去过拟合实现」的要求写入。本域现有非 pi-ai 技术设计也已接受；pi-ai 相关细化仍为候选。精确技术范围由各技术拥有者正文维护。

## 阅读入口

- [派生验收场景](acceptance.md)登记现行产品的三条持续验证路径。
- [产品正文](design.md)包含需求、能力定义及未决事项。
- [领域责任](../../../../docs/domains/model-invocation/README.md)解释已接受分工与采用范围。
- [能力组规格](../../../../packages/model/SPEC.md)写工程关系与应然设计。

## 维护

产品规则由产品负责人确认。技术及来源问题由正文的未决块指向唯一技术拥有者。形成过程、逐轮评审与原问答继续留任务tmp。
