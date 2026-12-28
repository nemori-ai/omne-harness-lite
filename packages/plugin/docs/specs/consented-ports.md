# 要人许可的口

本页是 [Plugin 规格](../../SPEC.md) 的一部分，拥有借给 Plugin 的口里要人先许可的那几样的规则。

出借方可以在口的条目上写 `consent: { id, title, description }`：把这个口交给一份 Plugin 之前，要人许可。现在写了的是 `session-content`（[会话内容](../../../session/docs/specs/result-view.md#读会话内容的口)）与 `models`（[替 Plugin 的代码问模型](../../../model/docs/specs/asked-by-plugins.md)）。

- **许可是这份 Plugin 的一道关口。** 清单的 `needs` 写了这样的口，这份 Plugin 就多一项权限，标识、标题与说明取自口的条目；同一个标识的几个口是一项。它只有两档：不允许（缺省）与允许。没有「询问」：Plugin 的代码跑到这里时没有人在等着答，问不了。组织的上限照常管它。Plugin 自己声明一道同名的关口不算许可：那样的关口有「询问」一档，随它的工具一起放行，判许可时不认。
- **没许可只少这一样。** 口在装上时照样钉住，这份 Plugin 照样装上，别的成员照常；每次用这个口答 `refused`，原因以 `not-allowed` 开头。读不出许没许时答 `unavailable`，不当成许可。
- **每次用都现读。** 收回之后下一次就用不了；已经交给出借方的那一次照常收场。判的地方只有一处，在把调用交给出借方之前，出借方不再判。
- **只由人给。** 发布与启用的影响写明有哪几样要人在这份 Plugin 的页上许可；会话的权限处理模式是「跳过询问」时也不替人许可。启用面板另起一段列出它们，每样一个勾，缺省不勾；不勾照样启用。

## 不变式

| 编号 | 永远成立的性质 | 违反的后果 | 由什么守 |
| --- | --- | --- | --- |
| PL-I52 | 出借方写了要人许可的口，人没许可或读不出时一次也不进出借方；这份 Plugin 的其余部分照常 | 装上就等于答应它看对话、花钱；或不答应就整份装不上 | `plugin-protocol/tests/ports.spec.ts`；`apps/harness-server/tests/rows/plugin-server/consent-release.spec.ts` |
