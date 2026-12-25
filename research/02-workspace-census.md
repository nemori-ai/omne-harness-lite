# Workspace 域普查（integration/mainline@5a5b672ec2，只读静态阅读，未运行任何检查）

缩写：`W/`=packages/workspace/，`R/`=apps/harness-server/src/rows/，`S/`=packages/session/，`SPEC`=packages/workspace/SPEC.md。标「推」的是我从代码推出、没有运行验证。

## 0 成员与规模
12 个成员（src+tests 行数见 wc）：workspace-contract、workspace（领域 + 事务脚本 + 内存仓储/符合性套件）、workspace-cordis-contract、workspace-local（SQL）、workspace-filesystem、workspace-git、workspace-asset-source、workspace-protocol、workspace-access、workspace-ui、workspace-tools、workspace-drb。
装配点唯一：R/workspace/index.ts（types 插件 `scopeOf: tenantScope`，local 提供者，`DirectoryType`/`GitType` 经服务贡献，独立设置 workspace-outside-files）。

## 1 公开操作与值的消费者

| 操作（W/workspace-contract/src/services.ts） | 生产消费者 |
| --- | --- |
| Governance.register :20 / operation :32 | W/workspace-access/src/contribution.ts:154,177,190 → CLI apps/cli/src/workspace-command.ts、W/workspace-ui |
| grantParticipation/grantAdmin/revokeAdmin/remove/leave/destroy :25-30 | contribution.ts:242,246（动态 `governance[method]`）；CLI 有全部动作；UI 只有授予参与与移除（SPEC 页样子） |
| Instances.associate :43 | contribution.ts:249；R/tool-bindings/switch-workspace.ts:102 |
| Instances.dissociate :49 | contribution.ts:255（仅协议/CLI） |
| Instances.verify :55 | R/session-access/workspace-targets.ts:35（建会话、选资源、步前刷新、历史资格）；R/tool-runtime/environment.ts:250（每次调用放置与围栏，`admittedDirectory` :237）；R/tool-bindings/extensions.ts:178；R/drb-resources/workspace.ts:31；switch-workspace.ts:128；W/workspace/src/sources.ts（adopt/open 内部） |
| Instances.locate :61 | switch-workspace.ts:114（唯一） |
| Catalog.list :65 | contribution.ts:208（→UI choices.ts 逐个 describe） |
| Catalog.describe :66 | contribution.ts:222；switch-workspace.ts:85 起 `byWorkspace` |
| Sources.adopt（sources.ts:56） | R/adoption-sources/run-sources.ts:74（startRun、命名定义读取 sources.ts:464）；R/tenant-assets/selected-turns.ts:85 起（DRB 成员） |
| Sources.adopted :65 | workspace-asset-source/src/index.ts（层来源）；R/tenant-assets/{asker-layers.ts:54, selected-layer.ts:69, layers.ts:201}；R/adoption-sources（经 mappings） |
| Sources.open :69 | workspace-asset-source `readerOf`（→ skills、tool-host/script-host.ts:96 起落盘到 `$TMPDIR/omne-workspace-tools`） |

值/类型：
- `Verification`（values.ts:97）：workspace-targets.ts:12 `targetOf`；workspace-drb/kind.ts；environment.ts:254 起。
- `Attachment`(:54) → Session 的 `WorkspaceAttachment {instance:string; basis:string}`（S/session-contract/src/values.ts:348；存于 creation/changes）。注意：session-access 的 `basis` 是 DurableEvidence（ports.ts:278 起），workspace 的 `attachment.basis` 是 LoadBasis，两个同名。
- `InstanceAvailability`(:77)、`WorkspaceView`(:88)：protocol（W/workspace-protocol/src/workspace-protocol.ts:36-46）与 UI。协议的 `unknown` 丢掉 diagnostic。
- `ManagementType`（management-type.ts:21-31）：workspace-filesystem、workspace-git、workspace/types.ts、cordis-contract。`ManagementTypes.contribute` 返回 `{release()}`(:35)，只有 `createManagementTypes`（W/workspace/src/types.ts）实现它；生产用的 `WorkspaceTypesService.contribute` 返回 void（cordis.ts:192）。
- `SourceFiles/SourceDigests`：filesystem `localSourceFiles` 实现，asset-source `assetDigests` 提供。
- `decide`/`govern`（policy.ts:22,94）：仅 W/workspace 内。
- 服务键：workspaceInstancesKey 消费者 R/{session-access, tool-runtime/bundle.ts:150, tool-bindings/{extensions,availability.ts:153,switch-workspace}, drb-resources/index.ts:48}；workspaceSourcesKey：R/{skills/index.ts:82, adoption-sources/sources.ts:341, tenant-assets/asker-layers.ts:28}；Governance/Catalog 键：R/workspace-access、switch-workspace（catalog）。`workspaceTypes` 之外无人读类型清单。
- 客户端：apps/desktop/src/page/assembly.tsx:302（`workspaceChoices` 只交给 session-ui）、:369 装 UI 模块；apps/desktop/src/shared/protocols.ts:41。

## 2 选中的工作区怎样变成工作目录与一次调用的文件范围

1. 默认目录 = 运维设置 `settings.workspace`（apps/harness-server/src/local/operator-defaults.ts:880 → R/session-ad03/index.ts:47,103 `defaultDirectory`）。没选工作区：`state:'default'`，`files:{}` 即不限（S/session-adapters/src/cordis/working-directory-step.ts:144，`UNLIMITED`）。
2. 建会话/换资源：S/session-access/src/create-session.ts:123、select-resource.ts:96 → `checkedWorkspace` → R/session-access/workspace-targets.ts:35 `verify`。日志只提交 `workspace` + `workspaceAttachment{instance,basis}`（不提交目录）。agent 路径：switch-workspace.ts:85-144（按 id 要求恰好一个实例 :94；按目录先 `locate`，找不到就 `associate` 到**当前**工作区 :102）。
3. 步前动作：model-telling-steps.ts:133-150 → `verifiedDirectory`（working-directory-step.ts:138 起）读 `selectedResource(snapshot)`，再 verify；R/session-ad03/working-directory.ts:60-95 `reachingTargets` 读租户设置「工作区之外的文件」，`filesScopeOf(outside, directory)`（R/workspace-outside-files/reach.ts：none→读写限根；read→只限写；read-write→`{}`）。
4. 得到的 `{state:'attached',workspace,instance,generation,directory,files}`（working-directory-schema.ts:26-33）作为 `context-step-commit` 写进会话日志（working-directory-commit.ts）。即**绝对宿主路径入日志**。
5. 同一步读 AGENTS.md：R/session-ad03/workspace-guidance.ts:18-40,133：`createHostFiles`/`createHostFileLookup`，绑定写死 `host_machine`；`rootIdentity` 必须匹配 `^\d+:[1-9]\d*$`（:31），否则整块 unavailable。
6. DRB 分支：working-directory-step.ts:120-130：roots 来自 DRB；`directory = roots[0] ?? default`。workspace 成员：kind.ts:71,99（根 = 实例根 + 子目录，纯字符串拼接），:171-172 给 roots 与来源层；符号链接越界由应用端 drb-resources/workspace.ts:38 `placeAgainstRoot` 拦。
7. 调用固定目录：`ToolCallDirectory{path, workspace:{id,instance}|null, generation?, files?}`（packages/tool/tool-contract/src/definitions.ts:187-192，请求字段 :202）。person 调用 DRB：R/drb-session/person-calls.ts:268（`workspace:null`，跳过 verify）。
8. 执行：tool-host-local/src/execution-environment.ts:95,137（`filesScope = files ?? {read:path,write:path}`，call-directory.ts:5）→ author-environment.ts:128 `environment.directory = pinned.path`；相对路径 `resolve(directory.path, p)`（tool-definitions/src/files-paths.ts:31）；Shell `cwd ?? environment.directory`（shell.ts:182）。
9. 放置前再核：environment.ts:237-263 `admittedDirectory`：`verified.directory === pinned.path` 才放行（字符串相等 :256）；not-permitted → null（围栏为空）。

**旁路**：Loop extension 命令的 cwd 不跟会话选择，恒为运维的 `settings.workspace`（apps/harness-server/src/entry/loop-extensions.ts:104-118；R/loop-extension/index.ts:38,86）。

## 3 把实例当作「普通宿主目录字符串」的地方
- 契约本身：`Verification.directory: string`、`Inspection.directory`（management-type.ts:8）、`InstanceView.availability.directory`、`address: string`、协议 `directory`(workspace-protocol.ts:38)。
- Git/目录类型：`lstat/realpath` 要求真实路径（W/workspace-filesystem/src/directory-type.ts `look`）；占用键 = 地址路径（同文件 recognise）。GitType `extends DirectoryType`（git-type.ts），没有非目录类型的基类。
- 来源读取：`SourceFiles.directories(root, path)` 第一参是目录串（sources.ts:81）；localSourceFiles 用 node:fs（source-files.ts）；`.omne`/`.omne.local` 固定拼在根下（workspace/src/source-reading.ts:11-12）。
- 会话：working-directory-schema.ts:22-39；guidance 见 §2.5；`WorkspaceDirectoryVisit.directories: string[]`（session-contract/values.ts:105-111）是绝对路径，由 tool-host-local/src/directory-visits.ts 用 `path.relative(pinned.path, …)` 采集。
- 工具侧：files-paths.ts:31、shell.ts:182/212、script.ts:220（`cwd: environment.directory`）、files.ts:156。
- 应用侧：tool-bindings/workspace-directory.ts:23-100（直接 node:fs 打包/落盘资产目录，不经执行环境设施）；environment.ts:95 `placeAgainstRoot`；drb-resources/workspace.ts:38；switch-workspace.ts（目标是绝对路径，tool 说明 workspace-tools/src/protocol.ts:43 直接教 `git worktree add`）。
- UI：目录名取末段（workspace-ui/src/model/choices.ts `directoryName`）；CLI 在本机 `realpathSync` 后发给服务端（apps/cli/src/workspace-command.ts `addressOf`）。
- `locate` 只做登记地址的字符串相等（instances.ts `instanceAt`），不做 realpath；且只扫本节点。

对「隔离副本」的相关事实（推）：`associate` 仅接纳同仓库另一工作副本（git-type.ts `admits`），副本需先由 agent 自己建好；目录型永远拒绝第二实例（directory-type.ts `admits`）。没有任何创建/删除副本、检查点、差异、接受/丢弃的代码或类型（搜 worktree/checkpoint 只命中 protocol.ts:43 的说明文字）。`commonDirectory` 进身份（git-type.ts `same`），独立 clone 不算同一资源。实例选择是会话级的，多个会话可指同一实例，没有独占/写协调。

## 4 卫生

### 4.1 `workspace.types` 声明形状与接口不符（W/workspace-cordis-contract/src/cordis.ts）
| 声明 | 接口（management-type.ts） |
| --- | --- |
| `recognise(place: json)` :130-136「是不是此类型」 | `recognise(address: string): TypeAnswer<Recognised>` :25 |
| `admits(place, asker)` :138-147「发问者可否、凭什么」 | `admits(existing: Material[], candidate)` :27 同一资源判定 |
| `inspect(place, asker)` :149-158「以发问者身份看内容」 | `inspect(material)` :30，只回 directory/basis/rootIdentity |
| `gives` 文字与 `example`（:92-95）是对的 | 与 shape 自相矛盾 |
`tests/types-point.spec.ts` 的 7 条用例只测放置/作用域/冲突，不核形状。该点开放给租户；点上对象跨 guest 后能否返回真实宿主目录未验证。

### 4.2 SPEC 写了、代码没有
| 承诺 | SPEC 行 | 结果 |
| --- | --- | --- |
| 两根各有 `workspace.json`（扩展路径、配值、禁用、兼容）；解析失败明确失败 | :103-104 | 全仓 .ts 搜 `workspace.json` 零命中；来源读取只按类别 namespace（source-reading.ts） |
| 兼容来源（Codex/Claude Code 分别配置） | :111 及端口表「兼容格式的转换」 | 无代码、无端口声明（ports.ts 只有 authority/Minting） |
| local 设置逐项覆盖共享 | :110 | 本组无设置读取（推：无 workspace.json 即无处可读） |
| 组织参与政策端口 | :37,:88 | ports.ts 无；`WorkspaceAuthority` 只有 standing/admit/isTenant |
| 类别（身份/类别/管理类型/地址提供者分别表达） | :28,:68 | 无 category 字段；代码里的 category 是资产类别 |
| 托管工作区 / 登记外部仓库地址（参与者、无所有者） | :84 | 只有登记本机目录；register 恒写 `role:'owner'`（transactions/register.ts:27）；无地址提供者 |
| 托管资源销毁、清理恢复 | :156 起 | destroy 仅结束关系与关联；`managed` 无任何类型 |
| 来源修订计数用于新一轮比对 | :118 | 计数在写（source_revisions），只用来给 reading 编号；`WorkspaceStore.sourceRevision`（store.ts:46）仅测试读。SPEC:125 自记为偏离 |
| 显式重新加载读来源 | :125、INV「显式重新加载才读取」 | 偏离如实：`reload-session` 存在（session-access/src/reload-session.ts:18），但 adoption-sources/sources.ts:379 仅 startRun 做采用，reload 的 key=null，不重读工作区来源（推） |
| 「实例的范围留成一组根」、「工作区地址提供者」 | :129 | 只有单一 `directory`；无 address provider 接口 |
| 「目录访问事实」端口给 Runtime Context | :52 | 无本组端口；应用端直接读（session-ad03/workspace-guidance.ts） |
| 不持续观察目录 | — | 属实（drb kind `changes: query-only`） |
| `.omne` 在共享同步范围、`.omne.local` 不上传（INV-WS10，「只有文字」） | :136 | 无同步代码，也无写 .gitignore 之类 |
不变式表里 WS01/02/05/09/10/13/15/16/18 自标「只有文字」（SPEC 不变式表）。

### 4.3 重复、死代码、错位、误述
- **R/tool-bindings/extensions.ts:282,289** 两行 `;(globalThis as any).process.getBuiltinModule('node:fs')`，无任何效果（引入于 7e167d5129）。用途未知，像遗留探针（推）。
- 「路径是否在根内」至少四处各写一遍：environment.ts:95、directory-visits.ts、session-ad03/workspace-guidance.ts（`dir==='..'` 判断）、tool-bindings/workspace-directory.ts `allowed`。
- `WorkspaceChoice`/`WorkspaceChoiceListing` 定义两份：W/workspace-ui/src/model/choices.ts:13,21 与 S/session-ui/src/model/workspace-selection.ts:17,19（结构对接，刻意解耦，但不同的 reason 文案表也两份）。
- `OutsideFiles` 类型与设置声明放在提供者 workspace-local（outside-files.ts），应用端 reach.ts/block.ts/service.ts 因此依赖 SQL 提供者包。
- `createManagementTypes`（types.ts）生产零用（只测试/符合性）；`ManagementTypes` 接口与生产服务不一致（§1）。
- `SOURCE_ROOTS`（source-reading.ts:10-13）与 asset-source 的 `ROOTS` 两份；`tenantText`/`textOfTenant`（gate.ts）纯转发。
- 命名撞车：`session-ui/src/model/workspace.ts` 的 `Workspace`=会话页状态（与工作区无关），同目录 `session-workspaces.ts`=driver 缓存；`shell.workspace.page` 指界面主区（drb-ui/parts.ts:17、browser-ui/parts.ts:25）；`WorkspaceSources` 同名两义（contract 的来源服务 vs drb-resources/workspace.ts 的端口袋）。
- 性能形状（推）：`locate` 逐 membership 读 state（instances.ts `locatedAmong`）；UI choices `list`+逐个 `describe`，describe 对每实例 inspect；单语句上限 ROW_LIMIT=20000 超了判失败（workspace-local/storage/schema.ts）。
- 文件预览不在本域：`PREVIEWERS` 是写死的数组（packages/media/media-ui/src/view/preview/previewers.ts:51，唯一消费 file-preview.tsx:79），输入是「某版本的已核字节 + mediaType」（PreviewerProps），不认路径。

### 4.4 统一语言里有、代码里没有对应物
（.meta_harness/design/ubiquitous_language/terms/scope-and-resolution.md）
- UL-workspace-category（工作区类别）:169——无。
- UL-workspace-address-provider :208——无；UL-workspace-address :158 仅是实例上的字符串字段，无「一个工作区多地址」模型。
- UL-workspace-participation-restriction :238——无。
- UL-workspace-shared/local-directory :218,:228——只体现为两个固定目录名。
- UL-workspace :95 正文含「托管工作区」「登记外部仓库」「聚合数据/知识」——仅本机目录。
- UL-workspace-super-administrator、租户—工作区关系（subjects-and-ownership.md:254,268）有实现。
- 词条出处多指向 product.0.0.1.legacy 的 PF-020。
- 「内容约定/convention」「文件视图」「隔离副本」「检查点」：代码与上列词条里均无（只搜了 workspace 相关词条与源码）。

## 5 存储表（事务域 `system.workspace`，scope=system；W/workspace-local/src/storage）
| 表 | 主键/索引 | 迁移 |
| --- | --- | --- |
| ws_workspaces(workspace,type,revision) | PK workspace | migration.ts |
| ws_relations(workspace,tenant,role,super_admin) | PK(workspace,tenant)；idx(tenant,workspace) | 同上 |
| ws_instances(instance,workspace,node,occupancy,address,material JSON,active) | PK instance；idx(workspace,active)；UNIQUE(node,occupancy) WHERE active=1 | 同上 |
| ws_operations(tenant,operation,kind,digest,value) | PK(tenant,operation) | 同上 |
| ws_source_revisions(workspace,tenant,count) | PK(workspace,tenant) | migration-sources.ts |
| ws_source_readings(workspace,tenant,revision,instance,packages JSON) | PK(workspace,tenant,revision) | migration-adoptions.ts |
| ws_source_adoptions(workspace,tenant,key,instance,revision,fresh,reason) | PK(tenant,key) | 同上 |
DELETE 只作用于 ws_relations；销毁后 workspace 行、readings、adoptions、operations 永留（推：无释放点）。readings 只存清单与摘要，不存字节：`open` 回到实例目录现读，改了答 `changed`（sources.ts `bytesOf`）——历史版本不可复原。另有会话日志（selection、working-directory、guidance 全文、visits）。

## 6 测试按行为（用例数为 grep `it(` 静态计数）
- 治理/关系/策略表：workspace/tests/{governance 17, relations 13, instances 10, gates 12, locate 7, transactions 11}，contract/policy。
- 来源读取与采用：workspace/tests/sources 32；filesystem/source-files 9；asset-source/layer-source 22。
- 类型：filesystem/directory-type 15、git/{git-facts 10, git-type 10, real-git 4, no-process}、各类型跑 type-conformance；reads-start-nothing 两处。
- 仓储：内存与 SQL 符合性（local/tests/storage/*）。
- types 点：cordis-contract/types-point 7。协议与接入：protocol/operations 11 + 快照、access/contribution 23。
- UI：page 15、choices 5、commits 3。工具：tools/author 11。DRB：kind 14、keep.property 12、through-drb、bind-property。
- 端到端（apps/harness-server/tests/rows）：workspace/{row,release}、working-directory{,-tools}-release、switch-workspace-release、workspace-skills-release、workspace-guidance-*（约 10 个）、session-ad03/{reaching-targets,guidance-source}。
- 未找到：`workspace.types` 经租户 Plugin 真实登记一种类型的端到端；Loop extension cwd 与会话工作区关系的用例（未细查）。

## 7 没查到/没查的
- guest Plugin 能借到哪些口未逐一核。
- 会话交付文件与附件的预览链路只看到 previewers.ts 一层。
- 未跑任何构建、测试或依赖检查。
