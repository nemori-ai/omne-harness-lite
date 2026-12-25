# 06 查看器与编辑器的注册表、工作区的「种类」判定：一手资料调研

2026-12-23。外部源码取各仓库的 main 或 master 头（未钉版本，行号不引，引符号名）。「推」= 读码或读文档推出，没跑过；「未查到」= 找过没找到。没有运行任何系统。

缩写：
- VSR = https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/editor/browser/editorResolverService.ts
- VSRc = https://github.com/microsoft/vscode/blob/main/src/vs/workbench/services/editor/common/editorResolverService.ts
- VSDTS = https://github.com/microsoft/vscode/blob/main/src/vscode-dts/vscode.d.ts
- VSCE = https://code.visualstudio.com/api/extension-guides/custom-editors
- JLR = https://github.com/jupyterlab/jupyterlab/blob/main/packages/docregistry/src/registry.ts
- JLC = https://github.com/jupyterlab/jupyterlab/blob/main/packages/docregistry/src/context.ts
- SMI = https://specifications.freedesktop.org/shared-mime-info/latest-single/
- MA = https://specifications.freedesktop.org/mime-apps/latest-single/
- OBS = https://github.com/obsidianmd/obsidian-api/blob/master/obsidian.d.ts

## 1. VS Code

匹配
- 贡献项是 `selector: [{filenamePattern}]`，只按文件名 glob；可带 `priority`。列举候选时不激活扩展（VSCE）。
- `globMatchesResource`：模式含 `/` 才匹配 `scheme:path`，否则只配 basename；忽略大小写（VSRc）。
- 另有按资源的谓词 `canSupportResource` 过滤（VSR `findMatchingEditors`）。不看媒体类型，不嗅内容（推，解析器里没有）。

排序与用户选择
- 档位 exclusive 5 > default 4 > builtin 3 > option 1 > explicit 0；同档比 glob 长度（源码注释「Very crude」）（VSR；VSRc `priorityToRank`）。长度也相同则落到注册次序（推）。
- 用户设置 `workbench.editorAssociations`（glob → 编辑器 id）压过一切，exclusive 除外；多条匹配取 glob 最长；差异视图另有 `workbench.diffEditorAssociations`（VSRc、VSR）。用户可以把编辑器指给它 selector 没声明的文件。
- 多个 default 档并存且用户没设：照样挑一个打开，再弹一次提示；「已经问过」按 `*.ext` 记下当时的编辑器 id 列表，存本机 profile（VSR `doHandleConflictingDefaults`）。
- 「Reopen With」列出全部匹配项（VSCE）。

选中的消失
- 指向未注册编辑器的关联被过滤掉、设置本身保留（VSR `getMatchingAssociationsForResource`）。
- 关联的编辑器已注册但 `when` 不成立：回文本编辑器，不换另一个 default（VSR `getDefaultEditorSelection` 注释）。
- 按显式 id 打开而解析不到：返回 `NONE`，不代换（VSR）。
- 扩展卸载后已开标签页怎样恢复：未查。

失败隔离
- 自定义编辑器的界面是 webview，独立上下文，不能直接访问本地资源；`localResourceRoots` 加 CSP；文档明说 `localResourceRoots` 不是完整保护，webview 很耗资源（https://code.visualstudio.com/api/extension-guides/webview）。
- 打开失败显示错误占位页，带「重试」「看日志」（https://github.com/microsoft/vscode/blob/main/src/vs/workbench/browser/parts/editor/editorPlaceholder.ts `ErrorPlaceholderEditor`）。

只读与可编辑，文档模型
- 三种提供者：`CustomTextEditorProvider`（复用 TextDocument，保存与备份由宿主做）、`CustomReadonlyEditorProvider`、`CustomEditorProvider`（扩展自带 `CustomDocument`，自己实现 save / saveAs / revert / backup）（VSDTS，VSCE）。
- 一个资源一份文档模型、可多个视图；`supportsMultipleEditorsPerDocument` 缺省关（VSCE）。
- 脏状态靠扩展发事件：`EditEvent` 支持撤销重做，`ContentChangeEvent` 只能靠保存或还原清脏（VSDTS 注释）。
- 文档建议保存不要依赖面板，因为不可见时也会保存（VSCE）。

大文件
- 公开 `FileSystemProvider.readFile` 返回整个 `Uint8Array`（VSDTS）。分段读写仍是 proposed `fsChunks`（https://github.com/microsoft/vscode/blob/main/src/vscode-dts/vscode.proposed.fsChunks.d.ts ，议题 https://github.com/microsoft/vscode/issues/84515 ）。
- 内部提供者接口有 `FileReadStream` 能力（https://github.com/microsoft/vscode/blob/main/src/vs/platform/files/common/files.ts ）；webview 资源通道支持 206 Range（https://github.com/microsoft/vscode/blob/main/src/vs/workbench/contrib/webview/browser/pre/service-worker.js ）。即：看的通道能分段，扩展的文档 API 不能（后半推）。
- 打开前有大小上限检查（VSR `isLargerThan`）。

脏改与外部改动
- 文件服务保存时比对 mtime/etag，不符抛 `FILE_MODIFIED_SINCE`（files.ts）。
- `CustomEditorProvider` 接口里没有「磁盘上变了」的回调，二进制文档要扩展自己盯文件、自己判冲突（推，读 VSDTS 接口全部方法）。

差异用的版本
- 长期没有自定义差异：diff 和 merge 继承普通编辑器的 priority。现在有 proposed `customEditorDiffs`：`resolveCustomEditorInlineDiff` / `SideBySideDiff` 收 `{original, modified}` 两份 `CustomDocument`（https://github.com/microsoft/vscode/blob/main/src/vscode-dts/vscode.proposed.customEditorDiffs.d.ts ）。
- 解析器按能否造 diff 输入过滤候选；文本差异画不出二进制时回退到第一个能画差异的自定义编辑器（VSR `getBinaryDiffFallbackEditor`）。

虚拟文件系统与信任
- 虚拟工作区下依赖本地磁盘的扩展被停用或受限，扩展须声明 `virtualWorkspaces`（https://code.visualstudio.com/api/extension-guides/virtual-workspaces ）。只读虚拟文档走 `TextDocumentContentProvider`；要写或二进制须实现 FileSystemProvider（https://code.visualstudio.com/api/extension-guides/virtual-documents ）。
- Workspace Trust：没声明 `untrustedWorkspaces` 的扩展在受限模式下停用；工作区设置里列进 `restrictedConfigurations` 的项不生效（https://code.visualstudio.com/api/extension-guides/workspace-trust ）；受限模式停用 agent、终端、任务、调试（https://code.visualstudio.com/docs/editing/workspaces/workspace-trust ）。

## 2. JupyterLab

匹配
- 两级：文件类型（`pattern` 正则或 `extensions`）→ WidgetFactory。先取第一个 pattern 命中，再按扩展名从最长到最短累加（`.a.b` → `.b`）（JLR `_getFileTypesForPath`）。
- 单元输出另一套：按 MIME bundle 选 renderer（https://github.com/jupyterlab/jupyterlab/blob/main/packages/rendermime/src/registry.ts ）。

排序与用户选择
- 次序：用户覆盖（设置 `defaultViewers`）→ 类型的 `defaultFor` → `defaultRendered` → 全局默认 → 按注册次序的其余 → `*`（JLR `preferredWidgetFactories`；https://github.com/jupyterlab/jupyterlab/blob/main/packages/docmanager-extension/schema/plugin.json ）。
- 同名工厂重复注册：只告警、空操作，先到先得。默认位重复认领：后到覆盖（JLR `addWidgetFactory` 注释与实现）。两条都依赖装载次序。
- 覆盖指向不存在的工厂会抛错（JLR `setDefaultWidgetFactory`）。
- renderer 按 `rank`（小者优先，缺省 100），并有 `safe` 档：`ensure` / `prefer` / `any`（rendermime registry）。

选中的消失
- disposer 删掉默认位映射，不恢复被它覆盖的上一个默认（JLR，推）；列表构造时跳过找不到的工厂。
- `defaultRenderedWidgetFactory` 对用户覆盖直接查表返回，覆盖的工厂已卸时得 `undefined`（JLR，推）。

失败隔离
- renderer 抛错被捕获，错误文本追加在输出处（https://github.com/jupyterlab/jupyterlab/blob/main/packages/outputarea/src/widget.ts `renderModel(...).catch`）。扩展与应用同页，无进程隔离（推）。
- 服务端直出的文件带 CSP `sandbox allow-scripts`（https://github.com/jupyter-server/jupyter_server/blob/main/jupyter_server/files/handlers.py ）。

大文件
- contents API 整份返回内容（https://github.com/jupyter-server/jupyter_server/blob/main/jupyter_server/services/contents/filemanager.py `_file_model`）；`/files/` 走 Tornado `StaticFileHandler`，可 Range（推）。文档模型层分段读：未查到。

脏改与外部改动
- 保存前重取元数据：有 hash 比 hash，否则比 `last_modified` 加容差；不符弹冲突框。目标 404 时直接写回（JLC `_maybeSave` 一段）。
- 缺省自动保存，间隔 120 秒（plugin.json）。
- 差异版本：本体注册表不提供（未查 jupyterlab-git）。

## 3. Theia

- 每个 `OpenHandler.canHandle(uri)` 返回一个数，0 = 不能；抛错按 0 算（https://github.com/eclipse-theia/theia/blob/master/packages/core/src/browser/opener-service.ts ）。匹配逻辑完全在处理器代码里，宿主无法在不运行它的前提下列候选（推）。
- 用户选择沿用 `workbench.editorAssociations`，但取对象里第一个匹配 basename 的项，不按 glob 长度（同文件 `getDefaultHandler`）；与 VS Code 语义不同。Open With 写用户级偏好，只对有扩展名的文件提供（open-with-service.ts，同目录）。
- 兼容 VS Code 自定义编辑器：default=500、builtin=400、option=1、其余 200，用户关联 = 100000（https://github.com/eclipse-theia/theia/blob/master/packages/plugin-ext/src/main/browser/custom-editors/custom-editor-opener.tsx ）。
- 处理器有 `addHandler` / `removeHandler` 和变更事件（opener-service.ts）。

## 4. Eclipse

- 内容类型注册表：按 `file-names`、`file-extensions`，加 `IContentDescriber` 读内容确认并提属性；类型有 `base-type` 继承、`alias-for`；同名/同扩展冲突用 `priority`（https://help.eclipse.org/latest/topic/org.eclipse.platform.doc.isv/guide/runtime_content_contributing.htm ；https://github.com/eclipse-platform/eclipse.platform/blob/master/runtime/bundles/org.eclipse.core.contenttype/schema/contentTypes.exsd ）。describer 是插件代码，检测时运行，文档要求尽量快。
- 编辑器解析：文件自身的持久属性 `IDE.EDITOR_KEY`（按单个文件记住）→ 注册表按名/内容类型的默认 → 系统原地编辑器 → 外部程序 → 文本编辑器；另有 `editorAssociationOverride` 扩展点可改结果（https://github.com/eclipse-platform/eclipse.platform.ui/blob/master/bundles/org.eclipse.ui.ide/src/org/eclipse/ui/ide/IDE.java ）。
- 大文件、脏改、差异：本次未查。

## 5. macOS UTI 与 Quick Look

- UTI 是带继承（conformance）的类型标识，扩展名与 MIME 只是它的标签；应用声明 exported（我是定义者）或 imported（别人定义、我也认）类型（https://developer.apple.com/documentation/uniformtypeidentifiers/defining-file-and-data-types-for-your-app ）。系统不认识的扩展名得到 `dyn.` 动态类型（https://developer.apple.com/documentation/uniformtypeidentifiers/uttype-swift.struct ，经搜索摘要，未核原文该句）。
- Quick Look 预览扩展在 `QLSupportedContentTypes` 列类型，可交自绘视图，或返回系统支持的格式（PDF、HTML 等）让系统画（https://developer.apple.com/documentation/quicklook ）。后一种是「插件只做转换、不带界面」的形。
- 旧的 `.qlgenerator` 在 macOS 15 失效，第三方须迁到 app extension（https://mjtsai.com/blog/2024/11/05/sequoia-no-longer-supports-quicklook-generator-plug-ins ，二手）。
- 匹配是否按 conformance、两个扩展认领同一类型谁赢、用户能否指定：Apple 文档未查到；论坛反映列系统类型会被拒（https://developer.apple.com/forums/thread/745820 ，论坛，非官方）。

## 6. freedesktop（shared-mime-info + mime-apps）

- 类型判定（SMI「Recommended checking order」）：显式给出的 MIME 优先 → 文件名 glob（weight 缺省 50，最大 100；同重取最长；literal 先于模式；缺省忽略大小写）→ 仍空或多解才读内容 magic → `application/octet-stream` 或 `text/plain`。理由写明：嗅探贵。
- 类型有子类关系：`text/*` 都是 `text/plain` 的子类，可流式类型都是 octet-stream 的子类；`image/svg+xml` 同时是 xml 与纯文本。
- 默认应用是一个有序列表：`mimeapps.list` 按 用户 → 管理员 → 发行版 分层；列表里的应用没装就试下一个；另有 Added / Removed Associations；从最具体类型到最不具体依次查（MA §3、§4）。「能打开」与「默认」两套算法刻意分开。

## 7. Obsidian

- `registerView(type, creator)` 与 `registerExtensions(extensions, viewType)` 分开两步；只按扩展名（OBS）。声明里没有优先级，也没有用户按扩展名选视图的设置（推，API 面里没有；社区另有插件做这件事，如 https://community.obsidian.md/plugins/dot-any ）。
- 同一扩展名第二次认领失败并弹提示：证据只有论坛截图描述（https://forum.obsidian.md/t/html-htm-file-extension-had-been-registered-with-another-plugin-in-obsidian/67895 ）；官方文档未写冲突语义。
- `TextFileView`：内容整份在内存 `data`；缺省只在关闭时保存，改动后须调 `requestSave`（2 秒去抖）；卸载文件时先存（OBS）。另有原子读改写 `Vault.process`（OBS）。
- 插件指南：`onunload` 里不要摘掉自己的叶子，升级后会原位重建（https://docs.obsidian.md/Plugins/Releasing/Plugin+guidelines ）。插件停用后已开视图长什么样：未查到。
- 外部改动与未存编辑怎样合：公开 API 未说明。
- 隔离只有开关：Restricted mode 整体禁第三方代码（https://obsidian.md/help/plugin-security ）。

## 8. Zed、Sublime

- Zed 语言判定：`path_suffixes`、首行正则 `first_line_pattern`，用户 `file_types`（支持 glob，扩展不支持）（https://zed.dev/docs/extensions/languages ）。这是语法高亮的注册表，不是查看器。扩展注册自定义文件查看器的 API：未查到。
- Sublime 同类：`file_extensions`、`first_line_match`（https://www.sublimetext.com/docs/syntax.html ）。

## 9. 工作区「种类」怎样判定

- Backstage：靠显式标记文件 `catalog-info.yaml`（发现器的 `catalogPath` 可配），`spec.type` 是自由字符串、语义不定义（https://backstage.io/docs/features/software-catalog/descriptor-format ，https://backstage.io/docs/integrations/github/discovery ）。
- Nx：插件交 `[projectFilePattern, createNodes]`，按配置文件推断项目（https://github.com/nrwl/nx/blob/master/packages/nx/src/project-graph/plugins/public-api.ts ）；多插件并行跑、按固定次序合并：指定插件 → 合成缺省 → 缺省插件（project.json、package.json），后者压前者（https://github.com/nrwl/nx/blob/master/packages/nx/src/project-graph/utils/project-configuration-utils.ts ）。即多种判定叠加合并，次序进了语义。
- VS Code 激活事件 `workspaceContains:<glob>`：只用来唤醒扩展，不给工作区定种类（https://code.visualstudio.com/api/references/activation-events ）。
- 没有哪个系统有「工作区恰好一种种类」的单值判定（在查过的几个里）。

## 10. 跨系统一致处

1. 匹配与默认选择分两件事：声明「我能打开什么」和决定「默认用谁」分开（VS Code priority + 关联；Jupyter fileTypes + defaultFor；MA 两套算法；Eclipse 类型 + 默认编辑器）。
2. 用户覆盖压过插件自报的优先级（VS Code、Theia、Jupyter、Eclipse、freedesktop）。例外：Obsidian 没有这一层。
3. 总有兜底（文本编辑器、octet-stream/text、Quick Look 通用图标页）。
4. 主键是文件名/扩展名；读内容是第二步且可省（SMI 明说成本；Eclipse describer；Zed/Sublime 只看首行）。
5. 只读是单独的、便宜得多的一档；可编辑要接管保存、撤销、备份、冲突（VS Code 文档原话劝退）。
6. 外部改动靠「保存时比版本」兜底，监视只是刷新手段（VS Code etag/mtime；Jupyter hash/mtime）。
7. 声明是静态数据的系统（VS Code、SMI、UTI），能在不运行插件代码时列候选；Theia 的 `canHandle` 做不到。

## 11. 分歧处

| 点 | 做法 |
| --- | --- |
| 优先级表示 | 命名档位（VS Code）；任意整数（Theia、renderer rank、SMI weight）；布尔默认位后到覆盖（Jupyter） |
| 并列时 | glob 长度加问一次（VS Code）；装载次序（Jupyter）；先到独占（Obsidian，弱证据）；用户有序列表（MA） |
| 用户选择的粒度 | glob（VS Code）；文件类型名（Jupyter）；MIME 有序列表（MA）；单个文件（Eclipse） |
| 类型层级 | 有继承：UTI、SMI、Eclipse。无：VS Code、Obsidian、Jupyter（只有多扩展名回退） |
| 隔离 | 独立上下文（VS Code webview、app extension）；同页同进程（Jupyter、Obsidian、Theia 原生处理器） |
| 文档模型 | 宿主持有（TextDocument、JL context、TextFileView）；插件持有（CustomDocument） |

## 12. 由设计取舍引出的问题（有据）

- 一个 priority 同时管打开、diff、merge：装了 default 档编辑器就劫持了差异和合并视图。补救是分场景优先级加 `never`（https://github.com/microsoft/vscode/issues/324791 ，https://github.com/microsoft/vscode/issues/292379 ）。更早：图片在源码管理里不再以预览打开（https://github.com/microsoft/vscode/issues/87212 ，只据标题与首段）。
- 文档模型交给插件，每个插件各自实现保存次序与脏写保护：团队自己开单要抽公共设施以防丢数据（https://github.com/microsoft/vscode/issues/117873 ），自定义文本编辑器的脏写提示曾不正常（https://github.com/microsoft/vscode/issues/118949 ）。
- 视图只靠监视事件刷新，漏事件就一直显示旧内容（https://github.com/microsoft/vscode/issues/346824 ，open）。
- 保存时才发现外部改动：分支切换后存盘报错（https://github.com/microsoft/vscode/issues/23107 ，open）。
- 「默认查看器」有两条解析路径，用户覆盖只接进一条：覆盖不生效（https://github.com/jupyterlab/jupyterlab/issues/7776 已关；同类 open：https://github.com/jupyterlab/jupyterlab/issues/10875 ，https://github.com/jupyterlab/jupyterlab/issues/9523 ，根因未核）。
- 差异视图两侧各建一个自定义编辑器，聚焦即重载（https://github.com/microsoft/vscode/issues/143423 ，open）。
- 进程内生成器（qlgenerator）最终整体废弃、第三方插件一次性失效（上文 §5；Apple 废弃理由的原文未查）。
- Excalidraw 插件的内容丢失类议题存在（https://github.com/zsviczian/obsidian-excalidraw-plugin/issues/533 ，https://github.com/zsviczian/obsidian-excalidraw-plugin/issues/2505 ），只读了标题，不能归因于某个注册表设计。
- 没查到：VS Code 自定义编辑器大文件内存的专题议题；editorAssociations 指向已卸扩展的专题议题；JupyterLab 大文件议题（标题检索为空，不代表没有）。

## 13. 与本仓库现状直接相关的事实

- `packages/media/media-ui/src/view/preview/previewers.ts:51` `PREVIEWERS` 是静态数组，匹配键是媒体类型，扩展名只作回退（:93 `previewerOf`；存下的非 text 类型压过文件名）。
- 同文件 :22 预览器收整份 `bytes: Uint8Array`，:42 兜底上限 1 MiB；props 里没有分段读、版本对、写回。
- `tmp/workspace-upgrade/architecture-v1.html:282` 只写「按文件类型取画法」，:384 写要改成拓展点；全文检索「文件画法」的几处（:195、:337、:384、:395）都没有写匹配键、多候选排序、用户覆盖、同键两份时的答复。
