# 评测装配

本页是[发行应用规格](../../SPEC.md#评测装配)的一节，规格超过行数上限后按范畴拆出。不变式仍在规格的不变式表里（HS-81 到 HS-84）。

- 评测装配是另一个启动入口，不在发行的装配里。发行的入口不导入它，它也不导入实验装配。它用真实时间，调与发行相同的启动函数；它的状态目录与发行的一样，不带标记。
- 入口是制品里的 `dist/eval/bin.js`，不登记成包的命令。两个子命令：`setup` 与发行的相同；`serve` 收发行 `serve` 除 `--install-root` 以外的选项，不另加选项。它没有版本目录与指针，所以不收 `--install-root`，也不写起动结局。
- 它与发行只有五处不同：行表更短，建的会话无人值守，会话里的 agent 能设自己的目标，压缩的触发比例是 80%，`Models chat` 用高档位。别的都与发行相同。
- 行表。发行配置里 id 在下面这张清单里的行，它不装：`calendar`、`schedule`、`notification`、`calendar-notification`、`schedule-notification`、`goal-notification`、`dispatch-notification`、`canvas-notification`、`mcp-notification`、`mcp-storage-sql`、`mcp`、`schedule-session`、`notification-session`、`canvas`、`session-canvas`、`media-canvas`、`drb`、`drb-session`、`drb-resources`、`drb-notification`、`live`、`mcp-access`、`calendar-access`、`schedule-access`、`notification-access`、`drb-access`、`live-access`、`canvas-access`、`browser-access`、`computer-access`、`plugin-access`、`plugin-notification`、`plugin-outbound`、`plugin-storage`、`page-bundle-access`。清单只点发行有的行。`plugin-host` 与 `plugin-server` 不在清单里：租户经资产协议发布一份 plugin，它带的 agent 定义就能用来建会话；它要的口与界面这里不给。
- 运维者层里点到清单里的行的条目一并去掉：换配置与停用这一行的条目，插在这一行之后的条目，以及插入的行 id 在清单里的条目。去掉一条插入，插在它那一行之后的条目也去掉。除压缩的触发比例外，别的行与条目原样，次序不变。
- 压缩的触发比例。评测装配在用到窗口的 80% 时压缩，发行缺省的比例不变。原因：有的上游按「输入加输出」算窗口，请求不带输出上限时自己预留一段输出，输入到不了发行缺省的比例就被拒。`model-profiles` 与 `model-records` 两行都带这个比例，两处一起换。
- `Models chat` 的档位。agent 用 `Models chat` 问一个型号、没有点名档位，而这个型号认 `high` 时，评测装配按 `high` 问。发行不加档位，由型号自己的缺省定。它装的 `model-tools` 行在发行的这一行上带这个档位，别的与发行的这一行相同。
- 值守。经 `session/v1` 建的会话，值守是 `unattended`。它装的 `session-access` 行先照发行准备这次建会话，再写下值守；别的与发行的这一行相同。
- 它与发行一样起 daemon 与子进程。子进程进同一个入口，各自得到同样短的行表；工作进程装上面那样的 `session-access`、`model-tools` 行与下面那样的 `goal`、`goal-command` 行，存储服务进程不装这几行。

## agent 的目标

- 评测装配许会话的工作主体设自己那个会话的目标。它只能设，不能修订、暂停、取消；别的资格与发行相同。规则归 [Goal 规格](../../../../packages/goal/SPEC.md#工具-goal-与命令)：提议的一方自己有设的资格时，不出卡，当场成立。
- 所以会话里的 agent 调 `Goal propose` 交一份合格的正文，目标当场成立，来历的起草者与确认者都是这个 agent。之后终态前的检查照常判它。会话无人值守，目标成立之后谁也不能修订它。
- `/goal` 交出评测装配自己的提示词，不交发行的。它不讲人在卡片上确认；正文格式那一段与发行的用法逐字相同，取自同一份文字。
- 它装的 `goal` 行在发行的这一行上打开 agent 设目标的开关，`goal-command` 行换上上面的提示词；别的与发行的这两行相同。

### 与发行的差别

[产品正文](../../../../.meta_harness/design/product/goals/design.md#谁说了算)写的是：设与改要主人确认，agent 只能起草。那是发行的规则，评测装配不改它。评测装配许 agent 设目标，是这一份装配上的例外，不是产品特性；发行装配不开这个开关（HS-84）。

评测装配里有两处已知的不一致：

- `Goal` 的命令摘要与用法说明仍讲「人确认之前目标不成立」。它们是发行的文字，评测装配不另写一份。评测装配里以 `propose` 的答复为准：答复写明目标成立没有、是哪个修订号。
- `/goal` 在评测装配里交出的是评测装配自己的提示词。发行的那一份经 [goal 课题](../../../../.meta_harness/optimization/goal/README.md)的回归量过，这一份没有。
