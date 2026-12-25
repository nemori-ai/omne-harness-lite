> 上一台机器上的约定，只当参考：路径、「构建机」那一节与 `leaf/` 脚本都不适用于别的机器。现行的写在交接卡 #2662 的评论三。

# 写者共同约定

你是这棵工作树此刻唯一的写者。先 `cd` 到简报给的工作树，核 `git branch --show-current` 与 `git status --short`。

## 依据

- 承诺在正式规格里（简报给出处）。规格写的是应然；现有源码是起点。规格与源码不一致，照规格改源码。
- 每件活的现状与文件行号在 `$MATERIALS/items.json`，键是件号。行号可能偏几行，动手前自己核。
- 做到什么样看 `$MATERIALS/acceptance.md` 与演示源 `…/tmp/workspace-upgrade/demo/`。只许比它好。

## 做法

1. 先写出类型与契约（一个状态一个类型，结果用可辨识的变体，穷尽），再先写红的用例，再实现。碰到状态与操作先列全化表，每一格有答复。
2. 做对之后单独留一轮改好实现，不加能力。不过度设计：差异之外不做；不变式排除的状态不写处理。
3. 破坏性变更直接做：改掉全部消费者，删掉旧实现，不留旧导出、转手、兼容代码。
4. 代码里基本不写注释；说不清先改名字与类型。用例文件名与用例名写行为。
5. 依赖方向照 `docs/architecture/layers-and-dependencies.md`；领域不认识调用它的是谁。新成员用 `pnpm run package:template create …` 生成，看它的帮助。
6. 规格里没写到、又非定不可的，选限制更少的一种，写进交回的「我定的」，不停下来问。发现规格自相矛盾，照实写进「规格问题」，先按更安全的一种做。
7. 不改正式规格正文；只有代码随它生成的快照、清单、登记（api.md、contract-members、client-tree、tool-release 等）照各自的命令重新生成。

## 门禁（在改过的成员目录跑，不要用根脚本的全量测试）

- `export TMPDIR=$TMPDIR`。根分区很小，别往 /tmp 写大文件。本机 8 核、多会话共用，重活照下面「重活放 构建机」一节跑。
- 构建也算重活，同上。
- 收口前全过：改过成员的类型检查与 fast、相关 slow 用例；仓库根 `pnpm run lint:oxlint`、`pnpm run format:check`、`pnpm run lint:deps`、`BASELINE=1f4340f8be pnpm run lint:rules`、碰了正文或清单时 `pnpm run check:docs`。Markdown 与 CSS 不跑 oxfmt。
- 不跑 admission、全仓变异、整仓 pnpm test。不改任何 `acceptance/` 目录。不用 git stash。不碰别的工作树与任何在跑的服务，只停自己起的进程（按进程号）。
- 起点就红的用例：在起点提交上核过再说它是旧的，写进交回，不为它停。

## 重活放 构建机，一项不少

- 重活：构建、类型检查、vitest（快层慢层都算）、仓库级 lint 与文档检查。先放 构建机 上跑（负责人已批准，两条道共用一个 4 核 16 GB 的容器，每条道同一时刻一个）。`L=$MATERIALS/leaf`，甲道写 `a`，乙道写 `b`：
  1. `$L/sync.sh a`：把你工作树现在的样子（含没提交的与新文件）做一份快照送过去，不动你的工作树、索引与 stash。要跑某个提交就写 `$L/sync.sh a <提交>`。改了代码就再同步一次。
  2. `$L/run.sh a '<命令>'`：在那边这条道的工作树根跑，退出码原样带回。例：`$L/run.sh a 'cd packages/x/y && pnpm exec vitest run --mode fast tests/z.spec.ts'`。改了锁文件先在那边 `pnpm install --frozen-lockfile --store-dir /work/store`。
- 互不依赖的几项写进同一次 `run.sh`，或在一次工具调用里起；同一条道会自己排队。长的用宿主的后台运行起，等完成通知，不写轮询日志的循环。
- 证据写明在哪跑的：`构建机 @ <sync.sh 打出的提交>`。快照上的结果只用来推进；最后一次提交之后，在那个提交上把门禁全部重跑。
- 只许用这个容器与 `/work`。不在 构建机 上碰别的目录、容器、镜像，不跑 prune，不送凭据，`/work` 合计不超过 10 GB。
- 在 构建机 上因环境红的（沙箱要特权、要显示器、起应用），才回本机跑，在工作树根：`flock $TMPDIR/heavy.lock nice node scripts/with-test-slot.mjs --want 2 --min 1 <命令>`；进成员目录写 `bash -c 'cd <成员> && OMNE_WORKER_BUDGET=2 pnpm exec vitest run …'`。写明它在 构建机 上为什么跑不了。
- 构建机 的容器没有用户级 systemd、可写的 cgroup 与命名空间：凡是要起进程范围、终端、沙箱的用例在那边会被跳过，跳过不算验过。看报告里的 skipped 数，被跳过而你的改动够得着的，在本机补跑。已知：`execution-environment-host-local` 慢层跳过 232 条，快层红 `cordis-entry.spec.ts`「reads the recovery authority service…」与 `host-domain.spec.ts`「lets a rebuilt registry settle…」两条（两条道都没改过它们）。`session-storage-sql`、`session-adapters`、`tool-host-local`、`tool-definitions` 的慢层也各有跳过。
- `ssh` 或上面两个脚本被权限检查拦下时，不换写法重试：改用本机那条命令，并在交回里写明被拦。
- 排队时读代码、写代码、写用例，不干等。
- 只跑改动影响到的用例文件：用 `vitest related --run <改动的文件>` 或点名文件，不跑整个成员。该跑的一项不少，慢层也在内；没跑的写没跑。整个成员的快层与慢层由派发者在段末跑一次。
- 自己写的检查脚本约一分钟内跑完；要更久才可靠的写明为什么。
- 顶到时限的用例，加 `--testTimeout=120000` 单独再跑一次才下结论，两次的结果都写进交回。
- `/data` 剩余低于 5G 就停下写盘的活并交回。`$TMPDIR` 里只删自己这次跑出来的目录。

## 提交

- 一件完整的行为一个提交；第一行 `<类型>(<范围>): <做了什么>（#<卡号>）`，正文末尾空一行写 `Harness: claude-code` 与 `Agent-Role: developer`。不写 Co-Authored-By，不写工具署名。不推送。
- 日志写进工作树的 `tmp/ws/logs/`。

## 交回

按给的结构答：做完的每件与提交号；每条门禁的命令、退出码与关键一行；我定的；规格问题；没做的与原因；下一位要知道的事（不超过十条）。没跑的写没跑，不写通过。
