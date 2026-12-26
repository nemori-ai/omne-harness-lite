# 桌面操作（Computer）：接手用的材料

这条分支只放材料，不合入任何主干。总账在 #2558，眼下这一程在 #2652。规则以仓库里的正文为准：`docs/requirements.md`、`packages/computer/SPEC.md`；这里与正文不一致时，信正文。

| 文件 | 是什么 | 哪一程用 |
| --- | --- | --- |
| `findings.md` | 真机上证过的、走不通的、还没证的；怎样复跑；起点上的旧红 | #2652，动手前先读 |
| `versus-aside.md` | 与 Aside 公开的二十二条路逐条对照 | #2652 与第 7 程 |
| `swarm.md` | 几个 agent 同时操作怎样想 | 第 6 程 |
| `benchmarks.md` | 选题、计分、并发场景表 | 第 6、7 程 |
| `tools/` | 不花模型的钱把整个 omne 起起来：走查、量帧率、连看一小时、升级演练、长跑时在旁看着侧栏（`beside.mjs`） | #2652 |

评测题库与量具在私有的评测数据仓库里，`computer-use` 目录：并发题在 `together`，不打扰题在 `undisturbed`，短题与长题在 `public-short`、`public-long`，找目标在 `ground`，选路在 `route`，小心处在 `careful`，自己出的在 `authored`。

真机试验不在这里，在代码里：`packages/computer/computer-testbed` 下 `pnpm run own-screen`，与 `packages/computer/computer-host-local/tests/real-*.spec.ts`。
