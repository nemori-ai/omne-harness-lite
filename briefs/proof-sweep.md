# 全线形式化扫尾：每个状态机、每条断电路径都有模型守着（卡 #2662）

负责人 2026-12-27 定：最后用 `tla-ts` 把这条线的所有代码扫一遍。

先读同目录 `common-mac.md`，再读 `docs/architecture/assurance.md`「证据与有效范围」、`docs/architecture/verification/` 里本线几页映射（copy-landing、landing-turns、content-swap、file-save、change-told、attached-workspaces、readonly-marks），和技能 `formal-guard`（加载）。

## 道理
- 源码级模型只算数在一种情形：它直接导入产品真在跑的那个函数。导入一份产品没人调用的函数，等于自己查自己（`copy-landing` 的 `undoingOf` 就是这样栽的）。所以每份模型都要写明：它导入的函数，产品里谁在调。
- 有丢字、越权、停住没人接这三种后果的地方，都要有模型；只影响样子的不用。
- 跨 `await` 的真实读写放不进常驻模型：在任务目录里写临时的探索模型，把每个 `await` 当一次可能的断电或插队，跑出反例就转成确定性用例，模型不提交。
- 每份模型附一份坏变体，证明它查得出；另附走得到的见证，防止什么都没发生所以都成立。
- 结论只写「在这个范围内没有反例」，写清范围和没建进去的。不写「证明正确」。

## 第一步：盘点（先交这一张表）
范围：本线碰过的成员里，凡是有状态、有并发、有断电恢复、有上限与归还、有权限判断的代码。至少看：
`packages/workspace/*`、`packages/dispatch/*`、`packages/file-view/{file-view-contract,file-view-ui}`、`packages/execution/execution-environment-host-local` 的按内容核对的写、`packages/drb` 与 `workspace-drb` 里挂与换的部分、`packages/session` 里资源选择与「别人改了」的告知、点名、`packages/identity/authorization` 的沿用许可、`packages/plugin` 里备着的与借出的口、`packages/agent` 的收尾扩展、`apps/harness-server/src/rows/workspace*`、界面侧的观察与重读（`copies-book`、`file-watch`、`commits`）。

一行一件：哪一处、它的状态与操作、坏了的后果、现在由什么守（设计级模型、源码级模型、性质测试、用例、没有）、导入的函数产品里谁在调、缺什么、按后果排的先后。写进 `tmp/ws/proof/inventory.md`。

## 第二步：补
按后果从重到轻补。已知必补：
1. 映射页要求过、而源码级还没有的：change-told 的只说一遍不漏、attached-workspaces 的每个停机点与过闸、content-swap 的名字被占。原来用性质测试守住了的，核它是不是真的守住，守住了就不重复建。
2. 副本从开着到关着、从关着到开着，和退回之后告诉谁：这两块归 5.2 服务端写者建，你只核。
3. 合入排队 landing-turns 与 `CopyLanding` 的几份：核它们导入的函数是不是产品在跑的。
4. 界面侧：慢答复盖新答复、一个动作只做一次、结果不知道时认回。
5. 盘点里新找到的。

跑出反例就是产品有毛病：在本线没合入的代码里，写清复现交给我派；在主线上的，先在你的分支上修，一处一个提交，附先红的用例。

## 第三步：在定稿的头上整扫一遍
等我给最后的提交号。`pnpm run check:model` 全跑、本线设计级 TLC 全跑、随机实验各跑一批新种子，出一张总表：每件由什么守、范围多大、跑了多少状态、没覆盖什么。

## 在哪做
树 `/Users/shandatn/PQW/omne-harness-lite/.worktrees/ws-attach`，分支从 `b16d41caa3` 新开 `panqiwei/workspace-proof`；依赖已装、已编。自己的东西放 `tmp/ws/proof/`。单份常驻模型要在数秒内跑完。互不相干的几份同时跑，别把机器打满。不改 `packages/workspace/workspace/src/{copies,landing,transactions}` 与 `rows/workspace-copies`（另有人在写），那里有毛病只报告。

同时起几个 TLC 时，各给一个自己的临时目录（`JAVA_TOOL_OPTIONS=-Djava.io.tmpdir=<目录>`）：它们把标准库解到同一处会互相踩，报解析失败，返回码 150。看结果要核返回码与预期，不只看有没有红。

这台 Mac 上（tla2tools 2.19，Java 25）TLC 另有一处自己的毛病：搜完、没有违反、报告成功时，估「撞指纹概率」的那行会除以零，返回码 255（栈在 `AbstractChecker.reportSuccess`；`copy-landing` 的 `two-clash` 几乎每次，`file-save` 的 `apart` 偶发）。加 `-Dtlc2.tool.fp.FPSet.impl=tlc2.tool.fp.OffHeapDiskFPSet` 就稳，7 次全通、状态数相同。各 `run-tlc.sh` 能认 `JAVA_TOOL_OPTIONS`，两样写在一起即可，不改脚本。遇到 255 要换法重跑到 0 才算过，不许当成没事。
