# mcp-authorization 的形式映射

[Authorization.tla](models/Authorization.tla) 是一份独立的小模型，守[包组规格](../../SPEC.md#不变式)的 MC-32 与 MC-33。[RefreshAcross.tla](models/RefreshAcross.tla) 是第二份，只管 MC-33 里「几个进程共用一份存储、同时续同一份授权」的那一段：每个进程各有自己的「至多一次在途」，一次续期按它对存储的每一次读写拆成一步。它没有到实现的精化证明：有限实例没有反例，不等于实现符合；实现的符合由本成员的用例核对，每条性质在用例里有对应的一条，实现照模型的缺陷钩子改坏时那一条变红。

模型的前提，都是别人的保证：授权服务器每次成功续期都换掉续期材料；回跳可以来自任何人，带任何曾经发出过的状态值。

模型省掉的：真实的授权服务器、传输与时限；令牌的内容与加密；写入结果不知道时存储一侧的认回（归存储契约）；对端答 401 与缺范围（归本成员的用例）。`RefreshAcross` 另外省掉：访问令牌（两个进程先后存下时留下的可能是早的那一枚，对端拒绝它时走 401 之后的续期）；进程在存下令牌与写上事实之间死掉；续期在途时人又完成了一次新的连接；写事实的重试次数上限（模型里一直写到写上）。它只查安全性：「被错误改回有效的真撤销在下一次续期再转要重新连接」是活性，没有查。

运行：`TLA2TOOLS_JAR=<tla2tools.jar> pnpm run verify:formal`。清单在 [models.json](models.json)。

## 性质

| 规格不变式 | 模型性质 | 实现与用例 |
| --- | --- | --- |
| MC-32 | `I9_ExchangeChecked`、`I9_ExchangeOnce` | 回跳先取走待完成的再核：`tests/connect.spec.ts` 的不换令牌与只换一次 |
| MC-33 | `I10_OneRefresh`、`P_UnknownKeeps`、`P_ReconnectAfterRefusal` | 续期单飞、没有应答不动旧值、被拒才要重新连接：`tests/use.spec.ts` |
| MC-33（几个进程） | `P_NoFalseReconnect`：各进程的续期都结束之后，要重新连接只在续不了的时候（被撤销、要了更多范围、存着的材料不是授权服务器现在认的那一份）；`P_ValidHoldsCurrent`：每次续期都有应答时，有效的授权存着的就是授权服务器现在认的材料；`P_RefusalChecked`；`P_AskKept` | `tests/two-processes.spec.ts`：被拒先看材料换没换、拿到令牌的一方把事实写上并改回、要了更多范围的不改回 |

## 动作

| 模型动作 | 设计里的哪一步 |
| --- | --- |
| `Begin` | 人开始一次连接，新的待完成的 OAuth 授权顶掉旧的 |
| `Callback` | 回跳到了：只为仍然有效的那一条、核过签发方之后换令牌 |
| `Use`、`RefreshAnswered`、`RefreshUnknown` | 用令牌；过期先续；续期被答复或没有应答 |
| `Disconnect` | 断开 |
| `ReadFacts`、`ReadMaterial`（`RefreshAcross`） | `refreshableOf`：先读事实，再读续期材料，两次读之间别的进程可以插进来 |
| `Issue`、`Refuse`、`Lose` | 授权服务器换发、拒绝、没有应答 |
| `Keep`、`WriteFacts`、`Look`、`Settle` | `adoptRefresh` 与 `writeOver`：先存材料，再按读到的那一版写事实；写不上就读现在那一版、写在它之上 |
| `CheckMaterial`、`AskAgain` | `replacedSince` 与 `toReconnect`：被拒先看存着的材料还是不是送出去的那一份，是才按读到的那一版写「要重新连接」 |
| `Revoke`、`AskScopes` | 授权服务器撤销；资源要更多范围（`rejected` 的那一支） |

## 负控的缺陷

| 缺陷钩子 | 模拟的实现缺陷 | 须违反的性质 |
| --- | --- | --- |
| `stale-state` | 接受已经作废的状态值 | `I9_ExchangeChecked` |
| `skip-iss` | 不核签发方就换令牌 | `I9_ExchangeChecked` |
| `exchange-twice` | 换过令牌的待完成的 OAuth 授权还能再换 | `I9_ExchangeOnce` |
| `parallel-refresh` | 每个使用者各发一次续期 | `I10_OneRefresh` |
| `wipe-on-unknown` | 续期没有应答时删掉续期材料 | `P_UnknownKeeps` |
| `reconnect-on-unknown` | 续期没有应答时就要人重新连接 | `P_ReconnectAfterRefusal` |
| `reconnect-unchecked`（`RefreshAcross`） | 被拒不看材料换没换就要人重新连接 | `P_RefusalChecked` |
| `no-take-back` | 拿到令牌的一方事实写不上就算了 | `P_NoFalseReconnect` |
| `take-back-any-ask` | 连要了更多范围的重新连接也改回 | `P_AskKept` |

## 配置的预期

| 配置 | 用途 | 预期 |
| --- | --- | --- |
| `authz-valid` | 正控：两次开始连接、两个同时的使用者、两次续期被答复 | 通过 |
| `authz-bad-*` | 负控，每份开一个缺陷钩子 | 违反上表那一行的性质 |
| `across-valid` | 正控：两个进程、各两次续期、一次撤销、一次要更多范围 | 通过 |
| `across-valid-three` | 正控，加宽：三个进程、各两次续期（约三千万个状态，两个工作线程下两到三分钟） | 通过 |
| `across-bad-*` | 负控，每份开一个缺陷钩子 | 违反上表那一行的性质 |

`RefreshAcross` 的设计是被它自己改过两次的：第一版只在「要重新连接」正好比自己读到的那一版多一版时改回，模型给出反例（读事实在别人续期之前、读材料在之后，别人的第二次续期被拒）；第二版去掉那个条件仍有反例（拿到令牌的一方事实写不上、现在那一版又是有效的，于是什么都没留下，别人按旧一版写的「要重新连接」随后写成）。现在的规则是「拿到令牌的一方一定把事实写上」。
