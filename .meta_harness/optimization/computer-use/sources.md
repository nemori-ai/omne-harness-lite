# 桌面操作：来源登记

每一条都在 2026-12-22 至 23 日读过。数字由公开数据重新数出的写「自己数的」。论文读的是那两天网上的最新一版，没有记版本号；开第一轮之前补上。用在哪：数据各条进[数据计划](problem.md#数据计划)的子集，方法各条进[怎样得到方向](problem.md#怎样得到方向)与自建题。

## 数据

| 编号 | 来源 | 要点 | 我们取了什么 |
| --- | --- | --- | --- |
| D01 | [PointerBench 数据 `5a42127`](https://huggingface.co/datasets/WarmwindOS/pointerbench/tree/5a421276ad8bfe813116df04482f81a6201fef13)、[论文 arXiv:2610.31274](https://arxiv.org/abs/2610.31274) | 表格、文字、专业软件各 500 条；有的型号低分只因坐标的数法不同 | 全部 1,500 条；「坐标怎么数」由工具管，不由模型猜 |
| D02 | [ScreenSpot-Pro `210e78d`](https://huggingface.co/datasets/likaixin/ScreenSpot-Pro/tree/210e78d3844251110bff86c95835ebd37a6930fa)、[问题 32](https://github.com/likaixin2000/ScreenSpot-Pro-GUI-Grounding/issues/32) | 高分屏上的小目标；有几处错标 | macOS 604 条；改正 3 处，原标与改正标各报一个分 |
| D03 | [Cua Driver Bench v2 `ed8ebb6`](https://github.com/trycua/cua/tree/ed8ebb643f2263953bb038df21d9029ebdeb2950/libs/cua-driver-bench) | 唯一判「打没打扰人」的公开集；十题全公开 | 只作诊断与对照。许可只许内部使用，题面不复制 |
| D04 | [Cua 公开轨迹 `a1529f2`](https://huggingface.co/datasets/earakely-scale/CuaDriverBench-AgentEnv/tree/a1529f2547bcfff5db5c942a74542525a31e68b6) | 逐步的工具调用与判分。macOS 后台，自己数的：Aside 280 次里盖窗 36、抢焦点 8；Codex 200 次里盖窗 124、抢焦点 17。Aside 每个型号 40 次全过的：Claude Opus 5.5 38，GPT-6.1 Sol 28 | 外部参照；以后拿来验归因器 |
| D05 | [MacArena `dcdc7d3`](https://github.com/MacPaw/MacArena/tree/dcdc7d366da12641578ab90f085d69db91651c58)、[论文 arXiv:2606.06560](https://arxiv.org/abs/2606.06560) | 自有 49 题查终态 | 21 题；从 macOSWorld 来的 151 题是非商用许可，不用 |
| D06 | [MacAgentBench `65632d1`](https://github.com/JetAstra/MacAgentBench/tree/65632d1479bfb3aa1d2d3e292628f94d1743808f)、[论文 arXiv:2606.22557](https://arxiv.org/abs/2606.22557) | 676 题其实是 169 个模板各 4 个变体，自己数的；许多题考命令行 | 22 个非用界面不可的模板，各取 2 个变体 |
| D07 | [OS-Omni `7dbf4b6`](https://github.com/OS-Copilot/OS-Omni/tree/7dbf4b63a8bc1ea6c68f154caceb3ace5aa5ade1)、[论文 arXiv:2611.34232](https://arxiv.org/abs/2611.34232) | macOS 48 题；最好 54.2%，人 79.8% | 44 题作长任务；4 题要去掉「必须在最前」的判定 |

## 方法

| 编号 | 来源 | 要点 | 我们取了什么 |
| --- | --- | --- | --- |
| M01 | [Cua 的方法说明](https://github.com/trycua/cua/blob/ed8ebb643f2263953bb038df21d9029ebdeb2950/libs/cua-driver-bench/METHOD.md) | 扮演的人在自己进程里插字，不走键盘；光标与窗口按 20 赫兹看 | 自建题让扮演的人走真键鼠，判的是他的应用收没收齐 |
| M02 | [失败轨迹审计 arXiv:2607.28367](https://arxiv.org/abs/2607.28367) | 判失败的有一成多判错；真失败里最多的是「没生效却没发觉」 | 先分开台子坏、题坏、判定错，再归因；`judged` 单列一环 |
| M03 | [OS-RecoveryEval arXiv:2610.27645](https://arxiv.org/abs/2610.27645) | 从同一处失败接着跑，指出错在哪比只说有错多救回两倍 | 回执写明停在第几步、凭什么 |
| M04 | [混合界面论文 arXiv:2610.41432](https://arxiv.org/abs/2610.41432) | 同一模型逐个去掉一条通道再跑 | 「换成正确答案再跑」的反面做法，两样都用 |
| M05 | [OSWorld 2.0 arXiv:2606.29537](https://arxiv.org/abs/2606.29537) | 每个难点分「处理了、卡住了、没走到」 | 没走到的不当成不会 |
| M06 | [OSWorld-Pro arXiv:2609.24890](https://arxiv.org/abs/2609.24890) | 按动作种类算推进率，拖动远低于点击 | 按格子报，不只报总数 |
| M07 | [OSGuard arXiv:2606.15034](https://arxiv.org/abs/2606.15034) | 题面不变，旁边放诱饵，同时查做成与保全 | `careful` 的成对写法与六类误操作；另加「屏上的字冒充吩咐」 |
| M08 | [LegacyWorld arXiv:2608.14131](https://arxiv.org/abs/2608.14131) | 没做成还分留没留下错改 | 碰坏与没做成分开报 |

## 考虑过没有用的

| 来源 | 为什么 |
| --- | --- |
| [OSWorld 2.x](https://arxiv.org/abs/2606.29537)、[WeaveBench](https://arxiv.org/abs/2606.09426)、[Agents' Last Exam](https://arxiv.org/abs/2606.05405) | 只有 Linux 或 Windows；留给做那两个系统的时候 |
| [macOSWorld](https://github.com/showlab/macosworld) | 非商用许可；判定读「谁在最前」 |
| [Desktop-Delta Bench](https://arxiv.org/abs/2607.26041) | 许可或内容没有核完，先不用 |

## 我们打算往前走的一步

公开集里没有一套同时量「事办成了」「真键盘上的人没被打扰」「几个 agent 互不碍事」，也没有一套把失败落到一个可以改的零件上。这个课题先把这两样立起来。

返回 [课题入口](README.md)。
