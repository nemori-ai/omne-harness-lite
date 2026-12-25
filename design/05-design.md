# 细化设计

类型写成 TypeScript 的样子，只为说清边界；落到源码时以源码为准。

## 领域挑战

### 第 1 轮

| 旅程与步骤 | 问 | 现有模型怎样答 | 差 | 处置 |
| --- | --- | --- | --- | --- |
| J1-3 | 并发 | 文件画法拿到一份字节就画 | 画着的时候内容变了 | 来源带版本，变化只说「可能变了」；没草稿就换新的，有草稿就撞上 |
| J1-4 | 重复 | 无保存 | 连按、丢回执 | 草稿的状态表；一次一个 |
| J1-5 | 节奏 | 页签关了什么都不留 | 草稿丢了 | 草稿存在这台设备，键是租户、实例、路径 |
| J2-2 | 碰到什么 | 「预览」是媒体的事 | 工作区文件没有媒体对象 | 「来源」成为概念，媒体是其中一种 |
| J2-4 | 节奏 | 整份读 | 大文件 | 画法声明「整份」或「分段」 |
| J3-1 | 谁在做 | 无 | 是人决定还是应用决定 | 应用只提议，人或 agent 写声明 |
| J3-5 | 谁在做 | 工作区的共享文件 | 同事没装 | 声明的是约定的名字，解读按各自租户 |
| J3-4 | 碰到什么 | Plugin 工具不知道自己在哪个会话 | 要让模型每次填工作区标识吗 | 口从主体推出此刻的工作区；人从界面发起时写明 |
| J4-3 | 用户的词 | 冲突 | 人说的是「用哪个打开」 | 几个画法并存不是冲突 |
| J4-4 | 出错 | 同页同上下文 | 异步错误归不到人 | 画法一处一个边界；归不准的照记不归，写进不能声称 |
| J5-1 | 碰到什么 | 实例只来自登记 | 主目录有没提交的改动 | 基点是检查点，不是提交 |
| J5-2 | 碰到什么 | — | 依赖不在 | 告诉 agent 忽略的文件不在，先按项目说明装；`.env` 这类由 `copies.bring` 点名带入 |
| J5-5 | 用户的词 | — | 「撞上了」谁解 | 在副本里解，主目录永远没有解到一半的文件 |
| J5-6 | 反悔 | — | 丢错了 | 检查点留一段时间，能重新铺出 |
| J5-8 | 节奏 | 进程活得过调用 | 目录被抽走 | 关了是事实；删目录等没有进程用它 |

### 第 2 轮（按改后的理解再走 J3、J4、J5）

| 旅程与步骤 | 问 | 答 | 差 | 处置 |
| --- | --- | --- | --- | --- |
| J5-4 | 并发 | 看清单时 agent 还在写 | 人收下的不是他看到的 | 收下带看到的那一版；对不上答已变，给新清单 |
| J5-3 | 没被碰到的 | 逐块挑着收 | 旅程没有这一步 | 不做；不要的文件在副本里退回基点再收 |
| J3-2 | 出错 | 仓库只读 | 写不下声明 | 答原因，提示写进本地那一份；都写不了就只是这次按它显示，不记 |
| J4-2 | 节奏 | 页签开着时装上 | 要不要立刻换 | 兜底显示中的立刻换；人正在用的画法不换 |

没有改概念或边界的发现，结束。

## 领域模型

### 工作区

| 概念 | 定义 |
| --- | --- |
| 内容约定 | 一个目录里的内容按什么章法组织，有一个公开的名字 |
| 约定的声明 | 工作区配置里「哪个子目录是哪种约定」的一句 |
| 约定的解读 | 拓展点上的一项：说出这个名字叫什么、怎样认、读哪份 Skill、有哪些操作 |
| 隔离副本 | 从一个实例的某个检查点铺出来、给一条工作线单独改的实例 |
| 副本检查点 | 一条线上某一刻整棵目录的不可变样子 |
| 收下 | 把一份副本里没收过的改动合进它的源 |

- 聚合「工作区」：身份、关系、实例。不变。
- 聚合「副本」：副本记录与它的收下记录。原子范围是一份副本；同一个源同一刻至多一次收下在写。
- 约定没有聚合：声明是内容，解读是登记，归属是函数。

### 文件画法（新）

| 概念 | 定义 |
| --- | --- |
| 文件来源 | 交给画法的一份内容：身份、名字、大小、版本、怎样读，和能不能存 |
| 文件画法 | 把一个来源画给人看的一种做法 |
| 用哪个打开 | 人对一类文件记住的画法 |
| 草稿 | 人改了还没存上的内容 |

它不拥有字节，不认识来源是谁，不判许不许。

### 次要领域

- 执行环境：文件设施加「按内容核对的写」；列目录与搜索的修订；副本目录的建与删是应用一侧的适配，用命令。
- 媒体：预览移出；交两种来源（交付的、给的）。
- 会话：页签收任何来源；步与检查点的对应。
- 共用界面：每键几项、由宿主挑的点。
- Plugin：口 `workspace-files`；Tool：客人工具可以声明能被程序调用，由那份资产的一项设置许可，缺省不许。

## 关系模型

### 成员

| 成员 | 回答的问题 | 阶段 |
| --- | --- | --- |
| `common/file-type` | 一个名字大概是什么类型、叫什么、是不是文字。纯数据，两端共用 | 甲 |
| `file-view/file-view-contract` | 来源、键、候选与选择、草稿的归约。纯函数 | 甲 |
| `file-view/file-view-ui` | 外壳、官方画法、点、「用别的打开」、草稿的存放 | 甲 |
| `workspace/workspace-contract` | 加：约定、内容操作、副本的值与纯决定 | 甲、乙 |
| `workspace/workspace` | 加：约定的读取与归属、内容操作、副本的事务脚本与收下 | 甲、乙 |
| `workspace/workspace-copies-git` | 检查点的存放与铺出，用 `git` 命令实现端口 | 乙 |
| `workspace-protocol`、`-access`、`-ui`、`-tools`、`-drb`、`-local` | 加各自的一半 | 甲、乙 |

### 公开类型

```ts
// file-view-contract
type SourceRead = { kind: 'read'; bytes: Uint8Array; version: string } | { kind: 'changed' } | { kind: 'gone' } | { kind: 'unavailable'; reason: string }
interface FileSource {
  readonly identity: string; readonly name: string; readonly mediaType: string | null
  readonly bytes: number; readonly version: string
  readonly opens: 'running' | 'reading'          // 会跑脚本的文档一上来跑不跑
  read(range?: { offset: number; length: number }): Promise<SourceRead>
  readonly save: ((next: { bytes: Uint8Array; basis: Digest }) => Promise<SaveAnswer>) | null
  watch(maybeChanged: () => void): () => void
}
type SaveAnswer = { kind: 'saved'; version: string } | { kind: 'conflict' } | { kind: 'kept'; version: string; theirs: Digest }
  | { kind: 'refused'; reason: string } | { kind: 'unavailable'; reason: string } | { kind: 'unknown' }
fileKeys(name, mediaType): readonly FileKey[]          // 从最具体到最不具体
chooseView(found, remembered): Open | Ask | None
draft(state, event): DraftState                        // 04 的那张表

// 一个画法在点 file-view.views 上的声明：键写认得什么，内容写要什么
{ point: 'file-view.views', key: '.excalidraw', id: 'excalidraw', title: 'Excalidraw 画布', module, export }
carries: { reads?: 'whole' | 'ranges'; edits?: true; compares?: true }

// workspace-contract（甲）
type RelativePath                                       // 解析过：没有 ..、不是绝对、没有空段
type ConventionAt = { path: RelativePath; name: ConventionName; from: 'shared' | 'local' }
type ConventionState = { kind: 'read'; item: ConventionItem } | { kind: 'absent' } | { kind: 'conflict'; by: readonly string[] } | { kind: 'unreadable'; reason: string }
conventionOf(declared, path): { name: ConventionName; at: RelativePath | null }
interface WorkspaceConventions<P> { read(access, at: InstanceAt): Promise<ConventionsAnswer>; declare(access, { at, path, name, into }): Promise<Answer<null>>; suggest(access, at): Promise<Read<readonly ConventionName[]>> }
interface WorkspaceFiles<P> { list; stat; read; find; put; makeDirectory; move; remove }   // 每个都带 InstanceAt 与 RelativePath
interface WorkspaceContents { … }                       // 端口：根目录、根身份、相对路径；应用用文件设施实现
type PutAnswer = { kind: 'put'; digest } | { kind: 'kept'; digest; theirs } | { kind: 'conflict'; now: Digest | 'absent' } | …

// workspace-contract（乙）
type Point; type CopyState = 'making' | 'open' | 'settling' | 'landing' | 'closed'
interface WorkspaceCopies<P> { create; describe; checkpoint; changes; content; land; takeIn; settled; rewind; discard; restore }
interface CopyStore { snapshot(directory, line, also?): Promise<Point>; lay(point, directory, carrier); changes(from, to); merge(ours, theirs): Merged | Conflicts; content(point, path); release(line) }
decideCopy(state, operation, seen): CopyDecision        // 04 的那张表
```

- 非法状态不可表示：交付的来源 `save` 是 `null`；`land` 与 `discard` 的入参必有看到的那一版；没建成的副本没有目录字段。
- 边界解析：相对路径、约定名、配置文件、画法的键各在一处解析成窄类型。
- 依赖方向：`file-view-*` 不依赖工作区、媒体、会话；三者的界面模块依赖 `file-view-contract`，由桌面装配把外壳交过去。`workspace` 不依赖 `git` 命令与执行环境，只声明端口。

### 共用界面的新点

`defineChoicePoint`：每键几项，一项是一个画法加几个声明；宿主给一列键，得到候选（键、标识、标题、谁放的、声明），再点名画其中一个。和现有两种点的分别：按键选画法的点每键一项、由登记表定胜负；附着位置每键几项、全画。这一种每键几项、由宿主挑一个。同一个（键，标识）来了两份仍是冲突。官方的项带锁：租户盖不掉它，可以另放一项。

### 约定的提醒

块 `session.workspace-conventions`，照执行环境的浏览器那一块的做法：由工作区的一行供值，每步之前按此刻的选择算，没变不发。值只列有声明的：路径、名字、状态，读得到解读时带一句话与 Skill 名。没有任何声明时没有这一块。`required: false`，读不出不挡这一步。至多列 50 条，多的说明去看配置文件。它与目录指导同样按步算，不进来源采用：它不给能力，只告诉 agent 一件事。

### 借给 Plugin 的口

`workspace-files` 的 `list`、`read`、`find`：

1. 推出此刻的工作区：主体是会话工作主体时取那个会话的选择；是登录主体时要写明实例。
2. 核验附着，核不过答拒绝。
3. 算出此刻由这份 Plugin 解读的子目录：声明的归属里，解读恰好是它放的那一项的。路径不在里面答拒绝。
4. 经同一个内容端口读。结果分页，字节用 base64。

## 仓储与 I/O

| 问 | 答 |
| --- | --- |
| 写入 | 约定不进库。副本：建、收下、关各一次提交；检查点只写私有仓库，库里只记线的头。收下在写第一个文件之前提交一条记录：两边的检查点与合并结果 |
| 查询 | 副本按源实例、按租户列；收下按副本取没做完的那一条 |
| I/O | 列目录一页一次，条目逐个取信息只取本页；读文件分段；检查点扫一遍目录的元数据；收下只写变了的文件 |
| 容量 | 一个工作区一个私有仓库，首次约等于跟踪文件压缩后的大小；先坏的是磁盘，所以建副本之前核剩余空间 |

表：`ws_copies`（实例、源、线的头、状态、关闭时刻、保留到）、`ws_landings`（副本、操作、两边与结果的检查点、阶段）。

持有型上限：一个租户同时开着的副本数，缺省 12，关了就还；满了答拒绝并列出可以收下或丢掉的。登记进上限表。

## 代价模型

N 是目录里没被忽略的文件数，K 是变了的文件数。

| 操作 | 代价 | 随什么涨 | 探针 |
| --- | --- | --- | --- |
| 列一页 | 1 次列目录，加本页条目数次取信息 | 单层条目数 | 1 千与 10 万条目的目录，取信息的次数相同 |
| 判一个路径的约定 | 声明只读一次，按元数据认没变 | 声明条数 | 连问两次只读一次文件 |
| 每步的约定块 | 2 次取信息 | 常数 | 同上 |
| 检查点 | N 次取信息，K 次读与散列 | N | 1 千与 2 万文件，读的次数只随 K |
| 建副本 | 一个检查点，写 N 个文件 | N | 量时间，不设门 |
| 收下 | 两个检查点、一次合并、K 次条件写 | N、K | 写的次数等于 K |

## 旧行为对应表

[01 预览行为](research/01-preview-behaviour.md)第 1 节的 60 余行就是这张表的行：每行的出处与钉住它的用例都在那里。新的落点按组：

| 行 | 落点 |
| --- | --- |
| 1.1 进入预览与页签 | `session-ui` 的页签收 `FileSource`；交付清单、回执、链接解析留在会话 |
| 1.2 外壳 | `file-view-ui` 的外壳；取回由来源的界面模块交进来 |
| 1.3 各预览器 | `file-view-ui` 的官方画法，一种一项，放上同一个点 |
| 1.4 图片、音频、视频、行、取回 | 留在 `media-ui` |
| 1.5 桌面装配 | 不变，口改交给 `file-view-ui` |

有意的差异：

| 现在 | 以后 | 理由 |
| --- | --- | --- |
| 交付的 wav、mp3 打不开 | 有音频画法 | 旧缺口 |
| 只核类型与字节数 | 核摘要 | 「所选的那个版本」要真的核 |
| 整份读，64 MiB | 声明「分段」的画法不受这个上限 | 目标第 7 条 |
| 切走的页签一直占着字节 | 至多留最近几个活着，别的切回来重读 | 页签没有上限 |
| 没有画法时一句话 | 同一句话，加「用别的打开」与缺什么 | 目标 |
| DOCX、版本不符、超限等没有用例 | 搬之前先补用例 | 搬家要有判据 |

## 性质测试设计

见[04](04-formal.md)「落成便宜的检查」。映射函数各写在归约函数旁。

## 代码清洁

只清这次要动的地方，次序在最前，行为不变：

1. 补齐没有用例的预览行为（上表最后一行）。
2. 六份扩展名表收成 `common/file-type`；大小格式化、链接判断、Office 包路径检查各收成一份。
3. 预览的外壳与画法分开：先在 `media-ui` 里把来源抽成接口，再搬家。
4. 工作区：`OutsideFiles` 移到契约；路径包含判断收成一份；`WorkspaceChoice` 两份合一；`ManagementTypes.contribute` 的两种返回对齐；`workspace.types` 的形状说明改对并收紧；删掉 `tool-bindings/extensions.ts` 里两行没有效果的探针。
5. 目录指导与来源读取改用内容端口。
6. 命令型拓展件的工作目录不跟会话走：圈外，记一张卡。
7. 围栏内搜索撞到硬链接整个失败：改成跳过并说明。
8. 孤立的依赖目录项删掉。

## 三个 Plugin

| Plugin | 验证哪条路 | 带什么 |
| --- | --- | --- |
| `obsidian-vault` | 约定的全部：声明、Skill、工具、口、存储、界面、DRB 操作 | 笔记界面、反链、按标签找、改名的计划（列出要改的文件，由 agent 用文件工具改） |
| `file-drive` | 最轻的约定：没有服务端代码 | 网格与列表、按类型与时间排、新建目录、改名、移动、删除、预览 |
| `excalidraw-view` | 文件类型 | `.excalidraw` 与 `.excalidraw.md` 的画法，只看；对比时并排 |

另有两份只给用例用的：一份故意抛错的画法，一份与 `obsidian-vault` 撞名的约定。新承载用一份测试用的外部行验证，不做成产品。

知识库的对照：同一批任务（改名并改全反链、找没有人链到的笔记、按标签整理），装与不装各跑几遍，比改错的链接数、来回次数与词元数。结果如实报告，不设必须变好的门。

## 方案论证

- 应然：文件怎样被看见只有一个入口，类型靠登记；目录的章法是内容里的一句话；每条工作线有自己的一份，合回来不丢字。
- 实然：见 02 的粗挑战。
- 差异：新领域一个、点两个、口一个、协议操作一组、块一个、副本一组；删掉重复的表与判断。
- 走一遍：

| 旅程 | 路径 | 走得通吗 |
| --- | --- | --- |
| J1 | 工作区页 → `list` → `FileSource`（工作区的）→ `chooseView` → 官方代码画法 → `draft` → `put` → 答撞上 → 两份并排 → 用我的 → `put` | 通 |
| J1，服务端重启 | `put` 没回音 → `unsure` → `read` 比摘要 → 判定 | 通 |
| J2 | 会话页签 → 媒体的来源 → 同一个外壳；大文件由「分段」画法读 | 通 |
| J3 | `suggest` → `declare` → 块变 → 下一步的提醒 → Skill → 工具 → 口 → `read` | 通；工具只在会话里推得出工作区 |
| J3，DRB 选着几个工作区 | 口取哪一个 | 差：主体推不出唯一一个。处置：要求写明实例，答拒绝时列出有哪几个 |
| J4 | 无候选 → 兜底 → 装上 → 点的变化 → 重算候选 → 画 | 通 |
| J5 | `create` → 选到新实例 → 每步检查点 → `changes` → `land` → 逐文件 → 记成有两个父的检查点 | 通，原型走过 |
| J5，断电 | 记录在 → 按记录重做 | 通，原型与模型 |
| J5，子模块 | 副本里子模块是空的 | 差：建的时候列出来；嵌套的别的仓库在目录型里答不支持 |
| J6 | 先记一个检查点 → 把目录改成那一版 | 通 |

- 对一遍：I-1 到 I-17 都有落点，见 02 的表与 04 的检查。
- 比一次：预览并进工作区，或独立成领域。并进去少一个包组，但附件与交付要依赖工作区，两条依赖方向都反了。选独立。副本做成新的聚合根，或做成实例的一种：做成实例，附着核验、文件范围、会话选择、来源读取全部原样可用，只多一条「从哪来」。选实例。
- 验一下：P1、P1b、P2 与 Excalidraw 探针，结论在 04。没验的：macOS 与 Windows；子模块；真实桌面里的观感。
