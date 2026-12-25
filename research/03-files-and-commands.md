# agent 现在怎样碰文件（integration/mainline@5a5b672ec2，只读码，未运行任何构建或用例）

缩写：TD=`packages/tool/tool-definitions/src`；HL=`packages/execution/execution-environment-host-local/src`；EC=`packages/execution/execution-environment-contract/src`；HS=`apps/harness-server/src`。
标「推」的是推断；其余是源码或正文直读。

## 0. 会直接约束设计的几条

1. 一次调用钉住 `{path, workspace 实例, generation, files 范围}`；取落点前再核验，核验回来的目录不等于钉住的目录时，围栏里什么都没有（HS/rows/tool-runtime/environment.ts:237-275，256）。「在别的目录干活」必须让那个目录成为一个实例（或 DRB 根）并换选择，不能只改 cwd。
2. 同一目录上的两个会话之间没有任何互斥。派发的子会话与接手会话沿用同一个实例（packages/dispatch/dispatch-session/src/creating.ts:73-113）。
3. 版本是 `mtime毫秒:字节数`（HL/host-paths.ts:98-100；bigint stat 的 `mtimeMs` 是整数毫秒）。单文件替换是「比版本→原地 truncate→写」，不原子、不是 CAS（HL/host-files.ts:577-615）。
4. Shell 不受任何文件隔离：只核 cwd 与字面路径。宿主提供者 `isolation: []`、绑定层只有 `host_machine`（HL/host-provider.ts:299,419）。仓里搜 `unshare|bwrap|chroot|CLONE_NEW|pivot_root` 于 HL 无命中。
5. 会话日志推不出「这一步/这一轮改了哪些文件」：只有直接 Files 调用的参数与回执；Shell 与 Code 子调用没有文件级记录。
6. 默认「工作区之外的文件 = none」（packages/workspace/workspace-local/src/outside-files.ts:60），所以附着了工作区的会话默认走有根围栏；有根时内容搜索撞到任何 `nlink>1` 的文件，整次搜索答 `notAuthorized`（HL/host-file-tree.ts:342；该返回值经 `walked` 使整个 search 失败）。pnpm 的 node_modules 是硬链接（推：在这类仓库根上递归内容搜索会整个失败）。

## 1. Files 工具

装配：TD/files.ts:40-95。门分 `读`(auto)/`写`(ask)（TD/files.ts:96-116）；`publish`/`preview`/`open` 归读。

| 命令 | 读 | 写 | 版本与冲突 | 回执里关于改动的内容 |
| --- | --- | --- | --- | --- |
| read | 一页 UTF-8，默认取结果上限，硬顶 1 MiB（TD/files.ts:39） | 无 | 返回 version/object/handle | 正文、next_offset_bytes、eof |
| list | 一页条目 | 无 | 每条带 version | name/type/size |
| find | 名字或内容的字节子串 | 无 | 无 | 路径、首个匹配字节偏移、truncated |
| info | stat + 前 4096 字节抽样 | 无 | version | type/size/mtime/二进制抽样 |
| open | 图/音/PDF/视频，经 media 存 | 存媒体 | 无 | 内容引用 |
| publish/preview | 整文件按 4 MiB 页（TD/files-publish.ts `PUBLISH_PAGE_BYTES`） | 媒体里一个不可变版本 | 发布期间版本变了即拒 | 带内容引用的文件块；进「交付文件」列表（packages/session/SPEC.md:416） |
| write create/replace | 无 | 整文件 | create 要求不存在（`O_EXCL`）；replace 的 `expected_version` **可选**，不给就盲覆盖 | version、write_effect |
| write append | 读全文件（分页，页版本须一致） | 整份替换 | 以读到的版本或给定版本为前提（TD/files-append.ts:53-78） | version、字节数 |
| save | 媒体原件 | 整文件 | 无 expected_version | version、effect、bytes |
| edit | 读全文件（TD/files-edits.ts:33-56） | replace 带读到的版本 | 冲突回执；unknown 时 stat 探一次 | **整份旧内容全 `-`、整份新内容全 `+`** 的「diff」（TD/text.ts `diff`），再受 resultMaxBytes 截断 |
| patch | 同上，多文件 | `commitBatch`：暂存+逐个 rename（HL/host-file-batch.ts:239-260） | 每项带版本；部分发布答 unknown，列 published，不许重交 | batch 标识、published、计划 diff（同样是整份） |
| move/copy | — | 目标（move 还有源） | `expected_version` 可选，比源 | source 是对象 token（不是路径）、target 身份 |
| delete | — | 可递归 | `expected_version` 可选 | 只有 removed 对象 token，递归删不列清单 |
| mkdir | — | 目录 | 无 | 身份 |

- 编辑不是设施操作；`conflict` 由模型重读（packages/execution/SPEC.md:124-125）。
- 原地替换保留 inode；批次经 rename 换 inode（推：硬链接关系、xattr 丢，mode 保留，见 `Staged.mode`）。
- `edit`/`append`/`patch` 对文件大小没有上限（整读进内存）；找过 TD/files-edits.ts、files-append.ts，无上限常量。

### 能否从会话日志重建「改了哪些文件」

- 直接的 Files 调用：参数在模型消息、回执在历史条目 `message.tool`（packages/session/session-contract/src/entries.ts:603-606）。能按命令与参数抽出路径；相对路径要对着当时的 working-directory 块解析（推：需要自己做投影）。找过 `changedFiles|fileChange|filesChanged|改了哪些`（packages、apps 的 src 与 session/tool/workspace 三份 SPEC），**没有任何现成投影**。
- Shell：只有脚本文本与输出，没有任何文件级事实。
- Code / 程序子调用：子调用结果的消费者是父调用里的程序位置，不复制正文（packages/tool/SPEC.md:285）；调用记录在交付确认后过期限即删（:238）。所以子调用里的 Files 写不在会话日志里（推；`message.tool_internal` 类型存在于 entries.ts:606，未查到它的生产方，也未查到它承载子调用）。
- 会话确实另记一种东西：`workspaceVisit`——本实例内被访问过的**目录**（不分读写，不到文件）（session-contract/src/values.ts:105-111,565；tool-host-local/src/directory-visits.ts），由设施回执的 `verifiedDirectories` 来（HL/open-file-directory.ts:13-55；packages/execution/SPEC.md:231），只用来加载嵌套 AGENTS.md（HS/rows/session-ad03/workspace-guidance.ts:13-30）。只对附着实例、宿主落点开（tool-host-local/src/author-environment.ts:109）。

## 2. Shell 工具与进程

- 起始目录：`cwd` 参数，否则调用钉住的目录；都没有则零启动（TD/shell.ts:181）。`cwd`/`env` 只管这一次；终端执行的 cd 留在终端里。
- 环境：构造里显式给，「宿主环境从不继承」（TD/shell.ts:40-55）；本机装配 `shellEnvironment`（HS/local/operator-defaults.ts:416-441）= `PAGER/GIT_*` + `PATH=/usr/bin:/bin` + 保存的设置（按名滤掉秘密）+ `TMPDIR=hostFilesDir`（在工作区之外）。
- 预检（TD/shell-precheck.ts:187-224）：cwd 须在**写**范围内；只判 POSIX 脚本里字面路径与重定向；命令位置、含 `$`/glob 的词、拆不出的脚本、非 POSIX 壳一律不判。终端创建只核 cwd（TD/shell.ts `createTerminal`）。守卫层对 command 同样只核 `cwd`（HS/rows/tool-runtime/environment.ts:166-184）。正文自述「不是隔离」（packages/tool/SPEC.md:432）。
- 进程寿命：主进程退出后留下的进程默认移交给保留范围（`residuePolicy:'retain'`，每范围 8 个，尾部每流 64 KiB，只在内存；HL/host-command.ts:74-78）。保留范围 = 请求方作用域 = 会话上下文作用域（HS/entry/tool-requests.ts:386-413,577），活到进程自退、被停、或归档后 `releaseScope`（session-adapters/src/cordis/scope-release.ts）。提供者重启后仍列得出、停得掉，输出尾丢（packages/execution/SPEC.md:194,202）。
- 前台超过 60 s（`backgroundAfterMs`，TD/shell.ts:61-95）自动转后台；超过 5 s 的输出边跑边写，上限 8 MiB（TD/shell-staging.ts:14-16）。
- 收纳：Linux 用 `systemd-run --scope` 的 cgroup（HL/host-scope.ts:146-150），`setsid`/双 fork 逃不掉（SPEC:198）。终端里的进程随终端，跨重启不恢复 shell。

### 能不能让提供者在挂载命名空间/容器/别的根里跑命令

- 契约上有位置：`command.start` 只收 `executable,args,cwd,env,stdin`（EC/facilities/command.ts），提供者内部怎么包不受限；绑定层有 `session_sandbox|tenant_sandbox|stateless_sandbox`，隔离断言有 `filesystem-root|process|network-none`（EC/binding.ts:6-11、requirement.ts:4-10）；落点带 `filesScope`（HL/host-provider.ts:451 按范围起引擎）。
- 现状挡住的：
  - 装配只交 `host_machine` 与 `stateless_sandbox` 两层，后者只给 program 提供者；别的层在 facts 处直接不可用（HS/rows/tool-runtime/environment.ts:302-333；execution-environment-program/src/provider.ts:209）。
  - 同一层两个提供者同时合格答 `ambiguousEnvironment`（packages/execution/SPEC.md 「落点与获取」），不能在 host_machine 上并排放一个「换根版」files 提供者靠次序选。
  - 守卫、宿主对象命名（`dev:ino`）、目录访问取证都在服务进程里按宿主路径算（environment.ts:120-150,186-235,375-395）。换根后两边路径不一致就对不上（推）。
  - 声称 `filesystem-root` 的落点上绝对路径是 `invalidInput`（packages/execution/SPEC.md:126）；而 Files 工具把相对路径先拼成绝对路径（TD/files-paths.ts `placePath`），现工具在这种落点上用不了（推）。
- 请求与 `EnvironmentRequirement` 里没有任何挂载/映射字段。

## 3. 让会话在登记目录之外的另一个目录上工作要什么

现链路：会话选择（workspace+instance）→ 每步前 `verifiedDirectory` 核验并发布 working-directory 块（session-adapters/src/cordis/working-directory-step.ts:138-189）→ 受理时钉进固定请求（HS/entry/tool-requests.ts:438-458,468-482；SPEC TL-59）→ 取落点前再 `verify`（environment.ts:237-275）→ `files` 范围交执行环境。

- 目录来自实例记录：`DirectoryType.inspect` 只答登记时的根，且根的 `dev:ino` 变了答 `replaced`（packages/workspace/workspace-filesystem/src/directory-type.ts:75-87）。
- 一个工作区第二个实例要管理类型 `admits`：directory 型一律不收（:70-74）；**git 型收同一仓库的另一个工作副本，含 linked worktree**（workspace-git/src/git-type.ts:42-47、git-facts.ts `gitDirectoryOf`）。且须有人显式关联（INV-WS22），占用按节点唯一（INV-WS21）。
- 本组只读不建：类型不写、不跑程序（management-type.ts:20；INV-WS19/23）。建副本目录必须由别处做。
- 所以按现契约的最短路：别处建 git worktree → associate 为新实例 → 改会话选择（SwitchWorkspace 已做「认实例+换」两步，HS 侧 SPEC apps/harness-server/SPEC.md:272）→ 下一步生效，在途调用留旧目录（INV-WS12）。非 git 目录没有这条路。
- rootIdentity 只用于核验实例与读目录指导（workspace-guidance.ts:26-41）；`ToolCallDirectory` 钉的是路径，不钉 rootIdentity（推：依据 pinnedDirectory 构造的字段）。
- 另两条旁路：DRB 选择（多根、`workspace:null`，受理时不 verify；environment.ts:244，working-directory-step.ts:119-135）；`Shell cwd` 参数（只能在写范围内）。
- 推：worktree 若建在登记根之内（如 `.worktrees/x`），父实例的围栏整个盖住它，父会话照样写得进副本。
- 推：副本的 `.git` 指向主仓 `.git`，在范围之外；默认设置下 Files 读不到，Shell 里的 git 不受限。
- 换实例后，工作区来源（`.omne`、AGENTS.md）按新实例读（generation 递增，workspace-selection.ts `workspaceGeneration`）。

## 4. 子 agent 与并发

- `dispatch`/`handoff` 建会话时抄发起方的 `workspaceSelection`，同一实例同一目录（creating.ts:73-113）。找过派发参数里指定别的目录/实例的字段：没有。DRB 选择不在 `workspaceSelection` 里（只认 `kind==='workspace'`，workspace-selection.ts:35-41），推：发起方选的是 DRB 时子会话不带任何工作区。
- 并发范围每个 Run 一个，两个 Run 互不排队（apps/harness-server/SPEC.md:276；预算缺省 8，:277）。同一批内先后由 Agent 按命令 `readOnly` 排。
- 跨会话的全部保护：`edit`/`patch`/`append` 带版本，`write`/`delete`/`move` 可选带。比版本与写之间有窗口；同毫秒同长度的改写、或保 mtime 的写（`cp -p`、`touch -r`）看不出来（推）。Shell 无任何保护。没有锁、租约或占用标记（找过 workspace SPEC 的并发/独占/锁条目，只有治理与来源采用的）。

## 5. 上限与代价

| 项 | 值 | 出处 |
| --- | --- | --- |
| read 页 | ≤1 MiB | TD/files.ts:39 |
| Files 结果文本 | 1 MiB | HS/local/operator-defaults.ts `LOCAL_TOOL_RESULT_BYTES` |
| open / 视频 | 20 MiB / 256 MiB | operator-defaults.ts `LOCAL_OPEN_LIMITS` |
| list/search 页 | ≤1000（超了 invalidInput） | HL/host-file-tree.ts:56-61,97-109 |
| search 扫描 | 10000 条目、64 MiB、单文件 8 MiB | 同上 |
| Code | 30 s 计算、64 MiB、200 次调用（并行 8）、程序 64 KiB | operator-defaults.ts:458-465 |

- list：每一页都 `readdir` 全目录并按字节排序，再对本页逐条 `lstat`（HL/host-file-tree.ts:114-126,255-275）。10 万条目的单层目录翻完是 100 次全读全排（推：内存与耗时随页数平方级累计，不会出错）。
- search：纯自实现深度优先、字节子串，无索引、无 ripgrep、无 `.gitignore` 或忽略清单（找过 `gitignore|node_modules` 于 HL，无命中）。分页是 offset，每页从头重走；超出 10000 条目预算的部分**没有任何续读办法**，只能缩小路径（回执 `facility_truncated`）。10 万文件的仓库根上递归搜索只覆盖前约一成（推）。不跨设备（:390-391）。内容搜索每文件只报第一处。
- 目录里出现非 UTF-8 文件名：列表整体失败或删除树答 unsupported（TD/files.ts `isEntryName`；host-file-tree.ts:537）。
- 递归删除前先整树核对（`verifyTree`，:530 起）。

## 6. 平台差异（files）

- 三套后端：Linux 经 `/proc/self/fd` 的描述符相对操作（HL/host-paths.ts）；macOS 现场用 `/usr/bin/cc` 编原生 helper（macos-files/、macos-execution/compile.ts:15-20）；Windows 要 .NET Framework 的 `csc.exe`（windows-files/facility.ts:59-69）。缺前提时设施答不可用，不降级。
- 版本格式三平台一致：毫秒:大小（native-core.ts:15-23；windows-files/native-source.ts:64）。
- 路径判定：Windows 不分大小写、拒 `..`/保留名/尾点（EC/files-scope.ts:49-97）；macOS 按段区分大小写比较（`segmentsBelow` 非 win32 分支）（推：大小写不敏感的 APFS 上换个大小写会被判在范围外）。
- 有根时：`..`、中间段符号链接、跨设备、内容操作打开多硬链接文件一律 `notAuthorized`（packages/execution/SPEC.md:229）。
- Shell 保留进程、终端三平台各有实现（HL/host-platform.ts:88-200）。

## 没查的

- 客户端/协议侧读工作区文件的现状（本题范围外）。
- macOS、Windows 的 batch 与 search 实现细节只看了版本与上限入口。
- 全部结论未跑用例验证。
