# 写者共同约定（这台 Mac）

你是给你的那棵工作树此刻唯一的写者。先 `cd` 进去，核 `git branch --show-current`、`git log -1`、`git status --short`，读根 `AGENTS.md`。

## 依据

- 承诺在正式规格里，简报给出处。规格写应然，源码是起点；两者不一致，照规格改源码。规格自相矛盾，照实写进交回的「规格问题」，先按更安全的一种做。
- 每件活的说明在 `/Users/shandatn/PQW/omne-harness-lite/.worktrees/workspace-materials/plan/items.json`，键是件号。里面的「现状」与行号是几天前的，动手前自己核。
- 做到什么样，看同目录的 `acceptance.md` 与演示 `workspace-materials/workspace-journeys-demo.html`、`demo-src/`。只许比它好。

## 做法

1. 先写类型与契约（可辨识的变体，穷尽），再写先红的用例，再实现。碰到状态与操作先列全化表，每格有答复。
2. 做对之后单独留一轮改好实现，不加能力。差异之外不做；已有的东西先找来用，不另写一份。
3. 破坏性变更直接做：改掉全部消费者，删旧实现，不留兼容。
4. 代码里基本不写注释，每个文件的注释行数有上限，超了 `lint:rules` 就红。说不清先改名字与类型。用例名写行为，断言写看得到的结果。
5. 依赖方向照 `docs/architecture/layers-and-dependencies.md`。等完就摘监听；放进活得比工作久的地方的东西，同时写下谁在什么时候拿出来。
6. 规格没写到又非定不可的，选限制更少的一种，写进「我定的」，不停下来问。
7. 不改正式规格正文；随代码生成的快照与清单用 `tmp/ws/regen.sh` 重算（在工作树根跑）。不改任何 `acceptance/` 目录。

## 机器

- 这台机器别的会话也在用。文件句柄、文件表、内存都不许打满。重活（构建、整组测试）一律套：`python3 ~/.claude/projects/-Users-shandatn-PQW-omne-harness-lite/memory/hostguard.py <记录文件> 150000 <命令…>`。同一时刻只跑一组重活，vitest 带 `--maxWorkers=4`。
- 不扫整盘，不绑定挂载整个仓库进容器。做耗尽类实验先 `ulimit -n`。
- **不起窗口，不起 Electron，不跑 `apps/desktop` 的慢层与 playwright 的 electron 用例**：屏幕与键鼠是别人的。要真浏览器时用无头的 Chromium（`PLAYWRIGHT_BROWSERS_PATH=/Users/shandatn/PQW/omne-harness-lite/.worktrees/ws-attach/tmp/ws/tools/pw`）。
- 从根目录列清单用 bash 脚本：zsh 里通配符没匹配会让整条命令中止或清单变空，误跑整层测试。
- 只停自己起的进程，按进程号停。不碰 8787、47831、47832、47833 这几个端口与别的工作树。不用 `git stash`。`tmp/ws/` 里已有的东西不删，自己的放简报给的目录。
- 不用会匹配到自己命令行的 `pgrep -f` 当等待条件。

## 门禁

- 每个提交前：改过的成员的快层，相关的慢层用例文件，`pnpm run typecheck`。
- 交回前在最后的头上：`bash tmp/ws/static.sh`（汇总 `tmp/ws/logs/static.sum`）十一项全过；改过的每个成员的快层；改动够得着的发行树用例（`apps/harness-server/tests/rows/`，`--mode slow`）。用例多经 `dist` 导入被测成员：改了源码先构建再跑；改坏核对也一样，不重编就全绿，等于没核。静态检查里 `lint:rules` 只许剩 `packages/assets/SPEC.md` 601 行这一条，别的都是新带的。
- 起点就红的，在起点提交上核过再说它是旧的。已知旧的：`session-adapters`「gives way to the other work…」、`plugin-host-local` PL-I26、`shapes-hold-release`、`slash-command-access/catalog`、`goal/release-active-unattended`、`agent-host-local`「advises a handoff」、`asset-categories/every-category-release`、`telemetry/row.spec` M4、忙时偶发的 `governance/category-gates`。

## 提交与交回

- 一件完整的行为一个提交；第一行 `<类型>(<范围>): <做了什么>（#卡号）`，卡号见你那份简报，正文末尾空一行写 `Harness: claude-code` 与 `Agent-Role: developer`。不写 Co-Authored-By 与工具署名。不推送，不开 PR。
- 交回写：做完的每件与提交号；每条门禁的命令、退出码与关键一行；量到的数；我定的；规格问题；没做的与原因；下一位要知道的（不超过十条）。没跑的写没跑。
