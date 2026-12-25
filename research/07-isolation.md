# 07 隔离副本与收回：一手资料

2026-12-23。只读调研，没有跑构建、测试或实验。证据标签：

- 【文】官方文档、手册或源码写明的。
- 【量·组】本程 P1 原型量的（`tmp/workspace-upgrade/proto/p1-predictions.md`，机器负载 24，只看数量级）。
- 【量·三】第三方量的或第三方 issue 报的。
- 【称】作者自报，未复核。
- 【推】本文推出的。
- 【忆】凭记忆，没有核到原文。
- 外部网页经抓取工具转述，引号内是它给出的原句；需要逐字引用的请回原页核。

## 0 仓库里已经定死、约束设计的事实

1. Git 型已经把同一仓库的另一个工作副本认作同一资源：`packages/workspace/workspace-git/src/git-type.ts:41-47`（`admits` 只比 `commonDirectory` 与其 `dev:ino`）。链接工作副本要求仓库侧回指它（`git-facts.ts:88-93`）。reftable 仓库直接拒（`git-facts.ts:109-110`）。
2. `packages/workspace/SPEC.md:69`：worktree 与实例不是环境隔离边界；创建 worktree 不自动登记实例。`SPEC.md:86`：同一物理位置至多一个有效实例，多一个实例只能由人显式关联且管理类型接纳。`SPEC.md:150`：Git 允许 agent 用通用工具做分支、worktree、处理冲突。
3. `SPEC.md:74`：管理类型四问只读，不执行资源里指定的任何程序。
4. `SPEC.md:95`：附着核验的答复带登记时的设备号与 inode，读取时用它核打开的根。实现在 `packages/execution/execution-environment-host-local/src/host-paths.ts:218-235, 286-300`（`realpath` 后记 `dev,ino`，不符答 `notAuthorized`）。
5. 文件设施拒绝跨设备条目：`host-file-tree.ts:546`（`info.dev !== dev → 'notAuthorized'`），`:570` 同。
6. 环境绑定已有 `stateless_sandbox | session_sandbox | tenant_sandbox | host_machine`（`execution-environment-contract/src/binding.ts:7-9`）；在搜过的 `execution-environment*/src` 里没有找到用 bwrap、unshare、overlay 做文件视图的实现。
7. 检查点、回退、隔离副本：在 `packages/workspace/SPEC.md`、`packages/execution/SPEC.md`、`docs/`、`apps/*/SPEC.md` 里按关键词没有找到对应承诺。`architecture-v1.html` 也没有这一块。
8. 本机：Linux 5.15、git 2.50.1、ext4（`findmnt`）、Ubuntu 20.04；`unprivileged_userns_clone=1`，`max_user_namespaces=124885`；有 `fusermount3` 和 `/dev/fuse`，没有 `fuse-overlayfs`、`bwrap`。本仓库有子模块 `.gitmodules`（`.meta_harness/agents/vendor/pqw-skills`）。

## 1 逐项

### 1.1 git worktree

来源：https://git-scm.com/docs/git-worktree ，https://git-scm.com/docs/githooks

- 粒度：整棵工作树，只含跟踪文件。独有的是 `HEAD`、index 和 `refs/bisect|rewritten|worktree/`；其余 `refs/*` 全共享，`config` 缺省共享（要分开得开 `extensions.worktreeConfig`，旧 git 会拒开仓库）【文】。
- 推论【推】：`refs/stash` 在 `refs/` 下所以共享；hooks、对象库在公共目录里所以共享。副本里的 agent 能改分支、stash、config、hooks，影响人的主检出。「隔离」只隔离工作文件和暂存区。
- `git worktree add` 会跑 `post-checkout` 钩子，除非 `--no-checkout`【文】。建副本等于执行仓库指定的程序。smudge/clean 过滤器同理；Claude Code 因此在建 worktree 时跳过仓库级 filter 驱动，LFS 仓库会得到指针文件（见 1.2）。
- 子模块：BUGS 节原文 "support for submodules is incomplete. It is NOT recommended to make multiple checkouts of a superproject"【文】。
- 同一分支不能同时在两个工作树检出（`add` 拒绝，`--force` 可越过）【文】。
- 清理：`remove` 只删干净的（无未跟踪、无改动）；脏的或带子模块的要 `--force`，锁住的要两次。目录被手删后管理记录由 `prune`/gc 回收；`lock` 防回收【文】。
- 另一进程看得见：是，普通目录普通路径。IDE、服务端直接用。
- 读改动集：`git status`/`diff`；含未跟踪文件要用私有索引 `add -A` 加 `write-tree`。
- 合并：三方合并。`git merge-tree --write-tree` 不读写工作树和索引，退出码 0 干净、1 冲突、其他出错；文档警告「冲突文件表为空不代表干净」，看退出码；`--merge-base` 指定单基时，多基历史的结果可能与 `git merge` 不同、可能丢改动【文】https://git-scm.com/docs/git-merge-tree
- 代价：1.99 万跟踪文件、230 MB，18 秒（高负载）【量·组 Q1】。私有索引记检查点 339 ms、第二次 300 ms，人的索引没动；`merge-tree` 试算 8 ms【量·组 Q6】。
- 崩溃：文件在盘上；残留的是管理记录和锁【文】。
- 依赖目录：不带。pnpm 的官方做法是 `virtualStoreType: global`，各 worktree 的 `node_modules` 只是指向共享 store 的软链接；原文警告 "Do not use one writable pnpm store for mutually untrusted agents or users"【文】https://pnpm.io/git-worktrees 。注意 `host-paths` 类围栏对指向根外的软链接会怎样，需另核【推】。
- 平台：全平台。许可 GPL-2.0（按命令行调用）【忆】。

### 1.2 现有 agent 工具

| 工具 | 隔离 | 检查点与回退 | 写明的限制 |
| --- | --- | --- | --- |
| Claude Code | worktree，放 `.claude/worktrees/<name>` | 自有文件快照，每轮一个，留最近 100 个，约 30 天清 | 只记编辑工具改过的文件；只被 shell 改过的不回退；子代理改动一般不回退；回退会盖掉别人在检查点之后对同一文件的改动；软链接与硬链接跳过；"Not a replacement for version control" |
| Codex app | worktree，detached HEAD，放 `$CODEX_HOME/worktrees` | 删 worktree 前存快照，可恢复 | 被忽略文件要列 `.worktreeinclude`；默认留 15 个；同一分支 git 限制，靠 Handoff |
| Codex CLI | 无内置 | 实验性 `/undo`（ghost commit）已移除 | 维护者：旧实现 "was causing many issues even for users who did not use the feature. If we bring it back, it will need to be redesigned"（openai/codex#9203，issue 仍开，用户在报丢工作） |
| Cursor（文档现挂 Grok Build 域名） | worktree | 本地快照，手工编辑不记 | 清理不看 git status，"Uncommitted changes, untracked files, and unpushed commits can be deleted"，默认全机上限 25；不建议软链依赖；`/best-of-n` 只比较不合并；文档没写冲突处理 |
| Gemini CLI | 无 | 影子 git 仓 `~/.gemini/history/<hash>`，改文件工具执行前提交；缺省关 | 恢复是整个项目回到快照 |
| Cline | 无 | 影子 git，每次编辑或命令后，含未跟踪文件 | 大仓库 "may use significant storage"、"slow down Cline" |
| OpenCode | 无 | 每个模型步前后快照，只回退被撤步骤改过的路径 | 忽略文件与大于 2 MiB 的未跟踪文件不记；非 Git 目录不能回退文件；"a convenience, not a transaction or backup" |

来源：
https://code.claude.com/docs/en/checkpointing 、https://code.claude.com/docs/en/worktrees 、
https://learn.chatgpt.com/docs/environments/git-worktrees.md 、https://github.com/openai/codex/issues/9203 、
https://docs.grok.com/build/agents-window/configuration/worktrees.md （cursor.com 的链接 308 跳到这里；Cursor 检查点原页也已跳走，「手工编辑不记」来自搜索摘要，未读原页）、
https://geminicli.com/docs/cli/checkpointing.md 、https://docs.cline.bot/core-workflows/checkpoints.md 、https://opencode.ai/docs/snapshots/

Claude Code worktree 另有几条直接相关【文】：
- 新 worktree 缺省从远端默认分支切，可设 `worktree.baseRef: "head"`。
- 被忽略文件靠 `.worktreeinclude` 复制；退出清理时被忽略文件不算改动，会丢。
- 给 agent 的 worktree 上 `git worktree lock`，进程死了由清扫解锁。
- 隔离靠工具调用层拦截（编辑主检出、cwd、从命令文本看得出的 git 重定向），文档自认 `cp`、重定向、脚本里的 git 仍能写到主检出。
- 非 git 用 `WorktreeCreate`/`WorktreeRemove` 钩子替换。

没找到：任何一家把「回退」做成对 shell 副作用完整的；任何一家文档化「agent 副本的冲突如何给人裁」的界面语义。

### 1.3 jujutsu

来源：https://docs.jj-vcs.dev/latest/working-copy/ 、/technical/concurrency/ 、/git-compatibility/ 、/conflicts/ 。许可 Apache-2.0【文】。

- 工作副本本身是一个提交；改动在**跑 jj 命令时**快照进去并记一条操作【文】。没有命令就没有检查点【推】。忽略文件永不自动跟踪。
- 操作日志：无锁，并发产生分叉操作，下次读时做视图的三方合并【文】。分布式文件系统、rsync/Dropbox、与 git 混用（colocated）下未充分测试【文】。
- 冲突是一等值：存在提交里的是逻辑表示而非标记文本，rebase 有冲突照样成功、以后再解【文】。给 git 看时是 `.jjconflict-base-*/`、`.jjconflict-side-*/` 目录，git 工具读不懂【文】。
- 不支持：hooks、submodules、`.gitattributes`、LFS、**git-worktree**（自有 `jj workspace`）、partial clone【文】。
- 普通路径可见：是。代价约同 worktree【推】。
- 「stale working copy」需 `jj workspace update-stale`【文】。

### 1.4 Sapling / EdenFS

- 虚拟工作副本，按需取内容；Linux FUSE、macOS NFSv3、Windows ProjFS【文】https://raw.githubusercontent.com/facebook/sapling/main/eden/fs/docs/Overview.md
- 开源状态：搜索摘要称 EdenFS 在开源环境不可构建、不支持外部使用（二手，镜像仓的旧文字，未在主仓核到）。许可 GPL-2.0【文】。
- 没找到：overlay/物化文件细节、崩溃语义的原页。对本项目的意义仅限「按需虚拟化要在三个平台各写一条内核通道」【推】。

### 1.5 overlayfs（非特权用户命名空间）

来源：https://docs.kernel.org/filesystems/overlayfs.html ；行号为 v5.15 的 `Documentation/filesystems/overlayfs.rst`。

- 下层在挂载期间被改："are not allowed"，行为 "undefined, though it will not result in a crash or deadlock"（约 470-477 行）【文】。实测合并视图立刻看见新内容，基点不固定【量·组 Q8】。
- 两个挂载共用或重叠 upper/work：EBUSY 或行为未定义（约 380-386 行）【文】。几个 agent 可共一个 lower，各要自己的 upper 与 work。
- 删除记为 whiteout（0/0 字符设备；新内核也允许带 xattr 的空文件），整目录替换记 opaque xattr（145-155 行）【文】。所以读改动集要解释这两种记号，改名在缺省下表现为删加增【推】。
- `redirect_dir` 关时，对下层或合并目录 rename 返回 `EXDEV`（约 190-199 行）【文】。用 `rename` 改目录名的程序要有跨设备退路。
- `-o userxattr` 把元数据放 `user.overlay.`；内核提交说明称此模式下关掉 `redirect_dir`、`metacopy`（否则可经改 xattr 提权）https://lore.kernel.org/r/20201207163255.564116-7-mszeredi@redhat.com （转述自搜索）。非特权挂 overlay 需 5.11+【忆】，本机 5.15 已实测可挂【量·组】。
- copy-up：为写打开时整文件复制到 upper（即使最后没改）；`index` 关时硬链接组在 copy-up 处断开（约 263-285、446-460 行）【文】。pnpm 的硬链接依赖树受影响【推】。
- `st_dev`/`st_ino`：各层不在同一文件系统时，非目录可能报底层 `st_dev`，且 copy-up 前后会变（23-64 行）【文】。叠加第 0 节第 4、5 条：现有根身份与跨设备检查要逐项验【推】。
- 要求 upper 支持 `d_type`，NFS 不行；`volatile` 挂载崩溃后不保证【文】。
- 谁看得见：挂载在私有 mount 命名空间里，不向外传播（非特权侧 shared 降为 slave，https://man7.org/linux/man-pages/man7/mount_namespaces.7.html）【文】。同用户外部进程经 `/proc/<pid>/root/…` 能读写、`fs.watch` 收得到，但 `realpath` 答 ENOENT、路径随持有进程变【量·组 Q3】。IDE 拿不到一个稳定的普通路径【推】。
- 代价：挂一次 726 ms（高负载，只开命名空间 45 ms），不占盘；进入一次 39 ms【量·组 Q2、Q5】。
- 崩溃：持有进程死后 upper 还在【量·组 Q4】；断电耐久取决于 upper 所在文件系统【推】。
- 平台：只 Linux。发行版限制：Ubuntu 23.10 引入 AppArmor 限制非特权 userns，24.04 缺省开（`kernel.apparmor_restrict_unprivileged_userns`）https://canonical.com/blog/ubuntu-23-10-restricted-unprivileged-user-namespaces 、https://bugs.launchpad.net/bugs/2046477 （缺省开这一点来自二手）。本机 20.04 无此限制，实测结果不能外推到 24.04。

### 1.6 fuse-overlayfs

https://github.com/containers/fuse-overlayfs ：用户态 overlay，给 rootless 容器用；libfuse ≥ 3.2.1、userns 内需内核 ≥ 4.18；GPL-2.0【文】。页面没有性能数字。本机没装。

FUSE 通则：缺省只有挂载者可访问，`allow_other` 缺省仅 root，需 `user_allow_other`；非特权挂载经 setuid `fusermount`，强制 `nosuid,nodev`【文】https://docs.kernel.org/filesystems/fuse/fuse.html 。因此 FUSE 挂在宿主命名空间时，同用户的服务端与 IDE 能在普通路径看到；别的用户或别的容器看不到【推】。

### 1.7 reflink（XFS、Btrfs）

https://man7.org/linux/man-pages/man2/ioctl_ficlone.2.html 【文】：源与目的须在同一文件系统（`EXDEV`）；文件系统不支持答 `EOPNOTSUPP`；对并发写原子；只对文件，不对目录。

- 目录树要逐文件克隆，代价随文件数线性，数据不复制（`cp -a --reflink`）【推】。树级没有原子性，边拷边改会得到混合态【推】。Btrfs 子卷快照是树级原子的，但要求目录本身是子卷【忆】。
- 产物是普通目录，带依赖与未跟踪文件；改动集要自己比对（或交给 git）【推】。
- ext4 不支持，本机用不了【忆/推】。

### 1.8 APFS clonefile

https://keith.github.io/xcode-man-pages/clonefile.2.html 【文】：文件与目录都能克隆；"Cloning directories with these functions is strongly discouraged"（改用 `copyfile(3)`）；要求同一文件系统（`EXDEV`）；"expected to be atomic"；缺省跟随源软链接。苹果论坛有人称目录 clonefile 比 copyfile 快约 10 倍（二手）。普通路径可见：是。

### 1.9 Windows ReFS block clone

https://learn.microsoft.com/en-us/windows-server/storage/refs/block-cloning 【文】：按区段克隆；同一 ReFS 卷；簇对齐；单段 < 4 GB；同一区域最多 8175 个引用；源稀疏则目的须稀疏，Integrity Streams 设置须一致；Windows 11 24H2 / Server 2025 起系统复制自动走它。NTFS 没有。没找到：Dev Drive 那页本次未读。

### 1.10 LayerFS 2.0.0

https://github.com/Ephemeral-AI-Lab/layerfs ：MIT；仓库 2026-08-10 建，约 3.4k star，API 答 `open_issues_count` 45（含 PR）。v2.0.0 发于 2026-12-12，只发源码。

- 形态：内容寻址存储（SQLite 单机或 PostgreSQL 共享）+ 每个 Workspace 一个 FUSE（macOS NFS）挂载；Branch、Commit、merge、rewind。Workspace 名 `<sandbox>:<name>` 或 `host:<name>`。
- 可见性：Sandbox 模式在其内部挂载，Linux 的 namespaces 沙箱**要 root**；非 root 只能 `workspace mount --host`（经 setuid `fusermount3`），此时按 FUSE 规则对挂载用户是普通路径【文 limitations.md】。
- 耐久：README "No power-loss durability is claimed yet"；SQLite 恒 `synchronous=NORMAL`，安全门没跑；SQLite 之外写的文件不同步；"Every call is one attempt. There is no retry"【文】。FUSE 的 FLUSH/FSYNC/FSYNCDIR 答 `ENOSYS`，writeback 模式靠内核先写回再返回（`docs/architecture/engine/kernel-routes/fuse.md:134,328-332`）【文】。
- 验收：发布门 "waived by the owner, not run"；limitations 写明 "No Linux host was used" 的若干格【文】。
- 合并：按 inode 身份三方合并；文本走 `merge3`，二进制、超限、modify/delete、类型冲突各报一种，两边都改且不能合时拒绝整个提交；`/.lww` 模式匹配的按 mtime 后写胜（`core/compare-and-merge/merge.md`）【文】。
- 性能全是自报（release build `c85cef5569`）：10 个项目 `node_modules` 166 MB 对整拷 4.98 GB；1000 分支挂载 51.1 ms；fio 1M 写 421 MiB/s【称】。第三方 issue #632：121 MB 检出分叉一次 8–10 ms（E2B 内，2.0 预发布）【量·三】。
- 开放缺陷【量·三】：#1426 pnpm 并发删大硬链接树后挂载**永久 EIO**，而 status/doctor 仍报 ready；#1409 合并改过的文件保留旧 mtime，构建复用过期产物；#514、#487 与 Git 如何对接、合并进既有分支仍是问题。
- 依赖它意味着项目历史进它的 Store，不是进用户的 git【推】。1.x→2.0 不做任何转换【文】。

### 1.11 同类（2026）

- AgentFS（Turso）：只读宿主基层 + SQLite 增量层；Linux FUSE + userns，macOS NFS + Sandbox；`agentfs diff` 看改动，**文档没有合回命令**（手工或脚本应用，或删库丢弃）；基层在用时被改会怎样：文档没写。README 标 BETA，许可 MIT（README 徽章；GitHub API 答 null），最新 release v0.6.4（2026-03-25）。https://docs.turso.tech/agentfs/guides/overlay.md 、https://github.com/tursodatabase/agentfs
- BranchFS（arXiv 2602.08199，Wang、Zheng）：FUSE 分支上下文，免 root，first-commit-wins 且提交后**作废兄弟分支**；分支创建 < 350 µs【称】。仓库 multikernel/branchfs，MIT，117 star，末次推送 2026-05-23。
- TMerge（arXiv 2612.14219，2026-12-09）：不合文件差异，在最新状态上**重放工具调用**、复用模型回复，只在输入变了处重新调模型；称结果等价串行【称，只读摘要】。

## 2 对照表

| 做法 | 粒度 | 他进程看普通路径 | 读改动集 | 合并与冲突 | 建一份 | 崩溃后 | 平台 | 许可 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| git worktree | 跟踪文件整树 | 是 | git diff / 私有索引 | git 三方 | 秒级，复制跟踪文件【量】 | 在盘上 | 全 | GPL-2.0 |
| 影子 git（检查点，非隔离） | 快照 | 不适用 | 快照间 diff | 一般只覆盖还原 | 增量 | 在 | 全 | 随工具 |
| jj workspace | 整树 + 操作日志 | 是 | 提交间 diff | 冲突可存可传 | 同 worktree | op log 可回 | 全 | Apache-2.0 |
| overlayfs userns | 整个目录含依赖，CoW 到文件 | 否（仅 `/proc/pid/root`） | 扫 upper + whiteout | 无，自己做 | 约 0.05–0.7 s，零盘【量】 | upper 在，需重挂 | Linux 5.11+，发行版可禁 | 内核 |
| fuse-overlayfs | 同上 | 同用户可见 | 同上 | 无 | 零盘 | 进程死挂载失效【推】 | Linux | GPL-2.0 |
| reflink 拷树 | 逐文件 CoW | 是 | 自己比 | 无 | 随文件数，零数据 | 在 | XFS/Btrfs | 内核 |
| clonefile | 树/文件 CoW | 是 | 自己比 | 无 | 快（树级不推荐） | 在 | macOS APFS | 系统 |
| ReFS clone | 区段 CoW | 是 | 自己比 | 无 | 随文件数 | 在 | Windows ReFS | 系统 |
| LayerFS | 整树 + 历史 | host 模式是 | 自有 Commit/diff | 自有三方，冲突拒提交 | ms 级【称】 | 不承诺断电 | Linux、macOS、WSL2 | MIT |
| AgentFS | 基层 + SQLite 增量 | 挂载时是 | `agentfs diff` | 无 | 零盘 | SQLite | Linux、macOS | MIT，BETA |

注意：所有 CoW 方案都只给「副本」，不给「基点」；下层或源仍在被人改时，合并的祖先必须另记（git tree 是现成的记法）【推】。

## 3 理论

### 3.1 三方合并

Khanna、Kunal、Pierce，A Formal Investigation of Diff3（FSTTCS 2007，https://www.cis.upenn.edu/~sanjeev/papers/fsttcs07_diff3.pdf ，本次抽取了正文）【文】：
- "a number of seemingly natural intuitions are incorrect in general"。
- 局部性：改动在分开的区域**不保证**无冲突（§4.1 反例）；要在额外的分隔条件下才成立（分隔片在 O、A、B 中各唯一出现）。
- 幂等性（除冲突处外已完全同步）、稳定性（相近输入给相近输出）、两边改得相近时的近乎完全成功：**一般都不成立**。
- 推论【推】：「试算无冲突」不能当正确性证据；同一对改动换个基点或次序可以得到不同结果，所以收回时要对着人看到的那一版判（版本条件），不能在别的基点上重放。

### 3.2 快照隔离与乐观并发

Berenson 等，A Critique of ANSI SQL Isolation Levels（arXiv cs/0701157）【文，抽取正文】：快照隔离用 first-committer-wins 挡脏写与丢失更新；**写偏斜 A5B**（两事务各读重叠数据、各写不相交项，联合破坏约束）挡不住。
- 对应到本题【推】：两个 agent 改不同文件，git 判干净，但 A 改了函数签名、B 新增了对旧签名的调用。文件级或行级 first-committer-wins 在结构上发现不了；要靠把「读集」也纳入校验（乐观并发的后向校验，Kung 与 Robinson 1981【忆，未读原文】），而 agent 的读集经 shell 时拿不全，于是只能靠合并结果上的构建与测试。
- 实证量级没拿到可引的单一百分比。Shen 等（TOSEM 2023，DOI 10.1145/3546944）在 208 个 Java 仓库上区分文本、构建、测试三层冲突，搜索摘要给出 79 个构建冲突、33 个测试冲突场景，缺分母。

### 3.3 补丁理论

- Mimram、Di Giusto，A Categorical Theory of Patches（https://arxiv.org/abs/1311.3903）：文件为对象、补丁为态射；两个补丁不一定有推出（即冲突），把范畴自由完备化后任意两补丁都有合并结果，冲突成为合法状态【文，读摘要级】。这是 jj 的「冲突是值」与 Pijul 的理论近亲【推】。
- darcs 的可交换补丁有多代冲突表示（mergers、conflictors），论文称一致地表示冲突是 VCS 最难处之一【文】。
- 没找到并未核：Pijul 与该论文的实现对应、darcs 指数合并的原始资料。

## 4 意外

1. 现有 Git 型已经接纳链接工作副本为同一工作区的新实例（`git-type.ts:41-47`），副本收回前的登记与核验有现成路；但 `SPEC.md:86` 要求「有人显式关联」，agent 自己建副本不会成为实例。
2. 建 worktree 会执行仓库钩子，和本组「读取不执行资源里的程序」的立场需要分开处理（建副本是写操作，归执行环境与放行）。
3. 市面检查点几乎都漏 shell 改动（Claude Code 明写；Cursor 用户报告）。只有 git 树快照类（Gemini、Cline、本程 Q6）按内容记全，代价是忽略文件不记。
4. 业界两个内置回退/清理在丢数据：Codex `/undo` 撤除，Cursor 清理不看 git status。
5. overlay 在本仓库的围栏模型下不是「换个挂载点」：路径过不了 `realpath`、根身份随挂载变、跨设备检查可能触发。
6. 专用 agent 文件系统成熟度低：LayerFS 不承诺断电耐久、发布门被豁免、有 pnpm 场景的永久 EIO；AgentFS BETA 且没有合回。
7. 3.1、3.2 两条理论合起来：任何文件级合并都给不出语义正确，人的查看与接受之外还需要在合并结果上跑检查。

## 5 待定问题

1. 副本是「实例」还是执行环境里的东西？前者走 `SPEC.md:69,86` 的显式关联与占用规则，后者要给绑定新增一种视图。
2. 非 Git 目录（`directory` 型）要不要隔离副本？ext4 上没有 CoW，只有整拷或 overlay；或明确答不支持（`SPEC.md:68-72` 的「只暴露真实支持的能力」）。
3. 基点记什么：提交，还是含未跟踪文件的树？人主检出里未提交的改动进不进副本？
4. 依赖目录怎么给：重装、pnpm 全局虚拟 store（跨 agent 信任边界警告）、reflink，还是软链（围栏是否放行）？
5. 共享 `.git`（refs、stash、config、hooks）的写入由谁挡？worktree 不挡；要挡只能独立 clone（`--shared`/`--reference` 的对象寿命另有风险【忆】）。
6. 子模块仓库（本仓库就是）用 worktree 时的支持范围。
7. macOS、Windows 是否在乙阶段范围内：决定能否用任何 Linux 专有机制。
8. 检查点要不要覆盖忽略文件（`.env`、构建产物）。
9. reftable 仓库现在被拒（`git-facts.ts:109`），副本能力对它同样不可用。

## 6 没查到或没核的

Cursor 检查点官方原页（已跳转）；Codex ghost commit 当前源码状态；EdenFS overlay 与崩溃语义；Windows Dev Drive 页；`allow_other` 之外的容器场景；Kung–Robinson 原文；非特权 overlay 起始版本原文；jj 在大仓库上的快照耗时；任何第三方对 LayerFS 性能数字的复现。
