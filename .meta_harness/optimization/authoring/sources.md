# authoring：来源登记

本课题借鉴的外部资料。只记带版本的链接、读的日期、用我们的话写的要点、我们取了什么、用在哪；不放全文、PDF 与大段摘抄。本机制本身借鉴的资料在[本机制的来源登记](../protocol/sources.md)，不在这里重复登记。

怎样读：「版本与链接」尽量指到固定的版本（论文的版本号、仓库的提交）；网页没有版本时写「网页」，内容以读的那一天为准。

这一批来自课题开工时的调研（2026-12-14）：15 个系统，每个系统问五问（① 目录由什么产生；② 一个新的开放点怎样进目录；③ 作者写错时在哪一步、以什么形式知道；④ 给作者的东西是什么形态；⑤ 已知短处）。编号按调研的系统分段，A01 起连续排，系统名写在「资料」一栏。从这些资料归出的六条结论与各自落成了什么，在 [problem.md 的「借了什么」](problem.md#借了什么)。

## A：15 个系统的外部来源

| 编号 | 资料 | 版本与链接 | 读的日期 | 我们取了什么 | 用在哪 |
| --- | --- | --- | --- | --- | --- |
| A01 | VS Code：贡献点参考页 | 网页 <https://code.visualstudio.com/api/references/contribution-points> | 2026-12-14 | 贡献点目录是文档页手写的清单，共 42 个。页面只说这是「全部可用贡献点」的清单，没有说它是否自动生成 | problem.md「借了什么」 |
| A02 | VS Code：API 参考页 | 网页 <https://code.visualstudio.com/api/references/vscode-api> | 2026-12-14 | API 目录从 `vscode.d.ts` 编译而来，页面自己说明了这一点 | problem.md「借了什么」 |
| A03 | VS Code 仓库：`src/vscode-dts/` 目录 | 网页 <https://github.com/microsoft/vscode/tree/main/src/vscode-dts> | 2026-12-14 | `vscode.d.ts` 是提交入库的文件，位置在仓库 `src/vscode-dts/` 下 | problem.md「借了什么」 |
| A04 | VS Code 仓库：`vscode-dts/README.md` | 网页 <https://raw.githubusercontent.com/microsoft/vscode/main/src/vscode-dts/README.md> | 2026-12-14 | 提案 API 的进目录路径：手工新建 `vscode.proposed.[a-zA-Z]+.d.ts`，提案登记表自动更新，改动登记须随改动一起提交。另有一道 CI 门，登记过期或缺失时失败而不自动修，排在 `core-ci` 第一步、类型检查与打包之前 | problem.md「借了什么」 |
| A05 | VS Code：用提案 API | 网页 <https://code.visualstudio.com/api/advanced-topics/using-proposed-api> | 2026-12-14 | `@vscode/dts` 按 `package.json` 里列的提案下载定义文件。提案 API 会变、只在 Insiders 里有、不该用在已发布的扩展里，要显式开 `enabledApiProposals`；提案文件与 `@types/vscode` 的版本可能对不上 | problem.md「借了什么」 |
| A06 | Eclipse：扩展点教程（vogella） | 网页 <https://www.vogella.com/tutorials/EclipseExtensionPoint/article.html> | 2026-12-14 | 宿主在 `plugin.xml` 里声明扩展点，`.exsd` 模式文件定义契约的细则。没有集中式登记表，目录是全部 `plugin.xml` 声明的并集，运行时由 `IExtensionRegistry` 汇总 | problem.md「借了什么」 |
| A07 | Eclipse 平台：扩展点模式的 FAQ | 网页 <https://raw.githubusercontent.com/eclipse-platform/eclipse.platform/master/docs/FAQ/FAQ_What_is_an_extension_point_schema.md> | 2026-12-14 | 模式文件同时是文档源，其 Documentation 段用来组合出参考文档。开发期由 PDE 用它查出 `plugin.xml` 里无效的扩展，运行期不做校验，部署后的插件里它甚至不必存在 | problem.md「借了什么」 |
| A08 | Eclipse PDE：模式编辑器与模式页说明 | 网页 <https://help.eclipse.org/latest/topic/org.eclipse.pde.doc.user/guide/tools/editors/schema_editor/page_schema_overview.htm> | 2026-12-14 | 模式编辑器的页构成，以及 Documentation 段怎样参与生成扩展点的参考文档 | problem.md「借了什么」 |
| A09 | Eclipse PDE：新建模式文件向导 | 网页 <https://help.eclipse.org/latest/topic/org.eclipse.pde.doc.user/guide/tools/file_wizards/new_schema.htm> | 2026-12-14 | 向导只要 ID 与名字就自动填出模式文件名，然后自动打开模式编辑器 | problem.md「借了什么」 |
| A10 | Eclipse：插件架构一文 | 网页 <https://www.eclipse.org/articles/Article-Plug-in-architecture/plugin_architecture.html> | 2026-12-14 | 扩展 XML 本体对清单规范是 XML `ANY`，也就是任意内容。惰性创建回调时类型不符会拖到交互期，官方承认这使它更难优雅处理配置错误 | 没有采用：这条讲的是 Eclipse 自己的回调时机，本课题的点是函数形状，不借延迟报错的做法 |
| A11 | Kubernetes：Kubernetes API 一览 | 网页 <https://kubernetes.io/docs/concepts/overview/kubernetes-api/> | 2026-12-14 | 目录由运行中的集群自己发布：Discovery API 给简要的一级摘要，OpenAPI 文档给完整 schema，两套并存。客户端取到后缓存起来做补全等用途 | problem.md「借了什么」 |
| A12 | Kubernetes：自定义资源定义 | 网页 <https://kubernetes.io/docs/tasks/extend-kubernetes/custom-resources/custom-resource-definitions/> | 2026-12-14 | 作者写一个 CRD，API Server 为它开资源路径，schema 随 CRD 一起进目录，所以 `kubectl explain` 对自定义资源也有效。就绪判据是看发现信息里出现该资源。写错时在 apply/create 按 schema 校验并回字段级原因；未声明的字段默认被剪掉而不是报错，容易让作者以为写成功了 | problem.md「借了什么」 |
| A13 | Kubernetes：`kubectl explain` 命令参考 | 网页 <https://kubernetes.io/docs/reference/kubectl/generated/kubectl_explain/> | 2026-12-14 | 每个字段的说明从服务端按 OpenAPI 格式取，支持 `--recursive` 与 `--api-version` | problem.md「借了什么」 |
| A14 | LSP 3.17 规范：能力 | 网页 <https://microsoft.github.io/language-server-protocol/specifications/lsp/3.17/specification/#capabilities> | 2026-12-14 | 能力在 `initialize` 里交换，新特性用 `@since` 标注且新标志位可选并带兼容缺省。动态注册要客户端逐项 opt-in，同一能力不得静态与动态两头都占。两端各自忽略未知属性，缺一个属性就当成没有该能力，所以拼错通常不报错。`Registration` 带 id，可再用于撤销 | problem.md「借了什么」 |
| A15 | GraphQL：自省 | 网页 <https://graphql.org/learn/introspection/> | 2026-12-14 | 服务端运行时自省，`__schema` 在查询根上总在，schema 变了就自动可见，不需要单独登记。类型里的 `description` 可以直接拿来生成文档。自省在生产上常被关掉，而且它只有 schema，没有「谁允许调、要什么权限」这类运行时事实 | problem.md「借了什么」 |
| A16 | Emacs：按名字求助 | 网页 <https://www.gnu.org/software/emacs/manual/html_node/emacs/Name-Help.html> | 2026-12-14 | 没有集中清单，靠运行时对象自带的文档字符串与反向索引：`C-h f` 看函数、`C-h v` 看变量、`C-h o` 一并看符号，`C-h a` 按名字找，`C-h d` 按文档字符串正文找 | 没有采用：Emacs 的入口是键位与帮助缓冲，本课题的入口是登记表与工具，取值方式不同 |
| A17 | Emacs：帮助命令一章 | 网页 <https://www.gnu.org/software/emacs/manual/html_node/emacs/Help.html> | 2026-12-14 | 文档正文搜索是模糊匹配，找不准。文档字符串写错不会被任何东西拦，官方也没有校验工具 | 没有采用：这是 Emacs 文档字符串的短处，本课题要的是登记表这一层的校验 |
| A18 | Emacs Lisp 手册：文档基础 | 网页 <http://www.gnu.org/software/emacs/manual/html_node/elisp/Documentation-Basics.html> | 2026-12-14 | 文档字符串紧接在参数表之后，程序上用 `(documentation function &optional verbatim)` 取。调研时注明这是二手引述 | 没有采用：取文档字符串的做法不落在本课题的面上 |
| A19 | Chrome 拓展：清单键参考 | 网页 <https://developer.chrome.com/docs/extensions/reference/manifest> | 2026-12-14 | 键目录是手写文档页，按必需、商店必需、可选、ChromeOS 可选四组列，每键一句简介并链到单键页。官方没有说明这页由 schema 生成。约束写在文档里，例如名称最长 75 字符、描述 132、`manifest_version` 只支持 3。装载错误的原文官方页没写，只见于二手 | 没有采用：手写键清单正是本课题要避免的形状 |
| A20 | Chrome 拓展文档：清单索引 | 网页 <https://developer.chrome.com/docs/extensions/reference/manifest/llms.txt> | 2026-12-14 | 可查到的机器可读入口只有文档站自己导出的 `llms.txt` 索引 | 调研时读过，没有单独采用 |
| A21 | Chrome 清单的第三方 JSON Schema | 网页 <https://github.com/cezaraugusto/chrome-extension-manifest-json-schema/blob/main/manifest/manifest.schema.v3.json> | 2026-12-14 | 第三方另有一份 JSON Schema，`$id` 指向 json.schemastore.org，允许未知顶层属性。调研时注明它是**非官方**的 | 没有采用：非官方，而且放开未知顶层键，与登记表要拒未知相反 |
| A22 | Figma 插件：类型声明 | 网页 <https://developers.figma.com/docs/plugins/api/typings> | 2026-12-14 | 类型声明即目录。装上 `@figma/plugin-typings` 后编辑器在输入时给建议、漏掉边角时会提醒。`figma` 是宿主环境的全局对象，不经 import 引入 | problem.md「借了什么」 |
| A23 | Figma 插件：清单参考 | 网页 <https://developers.figma.com/docs/plugins/manifest/> | 2026-12-14 | 清单字段列着 `api`、`documentAccess`、`networkAccess`、`permissions`、`enableProposedApi` 等，提案与私有 API 各有一个开关。类型包与宿主版本的对应关系没在文档里说明 | problem.md「借了什么」 |
| A24 | Obsidian：TypeScript API 的 Plugin 页 | 网页 <https://docs.obsidian.md/Reference/TypeScript+API/Plugin> | 2026-12-14 | 类型声明加自动生成的 API 参考站，页头注明由 API Documenter 生成，所以文档从类型与注释来，不是手写清单。插件自己的可挂点是一个个 `register*` 方法，各带一行说明 | problem.md「借了什么」 |
| A25 | Obsidian：做一个插件 | 网页 <https://docs.obsidian.md/Plugins/Getting+started/Build+a+plugin> | 2026-12-14 | 开发期靠 TypeScript 编译，出错就停。清单 `manifest.json` 的改动要重启 Obsidian 才生效，也就是清单错误只在装载时暴露，没有预校验工具。生命周期清理靠作者自己调 `Component.register*`，漏调就泄漏，没有强制 | problem.md「借了什么」 |
| A26 | Raycast：清单 | 网页 <https://developers.raycast.com/information/manifest> | 2026-12-14 | 清单里 `commands` 数组一项一条命令，必填项写死；编辑器补全靠一个 `$schema` URL。`ray build` 从清单生成 `raycast-env.d.ts`。校验与 schema 的细节调研时标注为**二手**，官方 manifest 页本身没提校验 | 没有采用：`ray lint` 与商店评审两道校验都不是本课题的登记表机制 |
| A27 | Raycast：第一个扩展 | 网页 <https://developers.raycast.com/basics/create-your-first-extension.md> | 2026-12-14 | 脚手架命令与 `npm run dev` 的热重载报错，是给作者的形态的一部分 | 调研时读过，没有单独采用 |
| A28 | Raycast：文档站导出 | 网页 <https://developers.raycast.com/sitemap.md> | 2026-12-14 | 文档站提供 `llms.txt` / `llms-full.txt` 这类导出，供 agent 读 | problem.md「借了什么」 |
| A29 | Raycast：扩展的清单 schema | 网页 <https://www.raycast.com/schemas/extension.json> | 2026-12-14 | 编辑器补全用的 schema 地址。调研时说明该 schema 与 `ray lint` 的细节来自评审记录与第三方说明，**二手** | 调研时读过，没有单独采用 |
| A30 | Backstage：前端扩展 | 网页 <https://backstage.io/docs/frontend-system/architecture/extensions/> | 2026-12-14 | 前端扩展用 `createExtension` 创建，每个扩展有 ID、输出、输入、挂载点、禁用态、条件、配置与工厂。类型不匹配在编译期挡住，重复输出冲突报错，挂载成环被排除 | problem.md「借了什么」 |
| A31 | Backstage：前端扩展蓝图 | 网页 <https://backstage.io/docs/frontend-system/architecture/extension-blueprints/> | 2026-12-14 | 新的点用 `createExtensionBlueprint({ kind, ... })` 造，`kind` 必填并成为用它造出的全部扩展的 kind。文档要求 blueprint 从 `*-react` 包导出，让模块不必依赖插件本体 | problem.md「借了什么」 |
| A32 | Backstage：后端扩展点 | 网页 <https://backstage.io/docs/backend-system/architecture/extension-points/> | 2026-12-14 | 后端扩展点用 `createExtensionPoint` 创建，由插件自己注册和提供。运行期有 `reportModuleStartupFailure` 把失败归到具体模块。后端扩展点只对拓展同一个插件的模块可见，跨插件拓展要另找办法 | problem.md「借了什么」 |
| A33 | MCP：服务端工具 | 网页 <https://modelcontextprotocol.io/specification/2025-06-18/server/tools> | 2026-12-14 | 目录是运行时列举，`tools/list` 每条带名字、说明与 JSON Schema。注册新工具下次列举就出现，声明了 `listChanged` 就发通知让客户端重拉。协议错误是 JSON-RPC error，工具执行错误放在结果里带 `isError`。客户端被要求校验结构化结果，且必须认为工具注解不可信 | problem.md「借了什么」 |
| A34 | MCP：服务端概念 | 网页 <https://modelcontextprotocol.io/docs/learn/server-concepts> | 2026-12-14 | 写作者一侧拿到的是 SDK 的类型与注册函数。调研时只把这一页作为「给作者的形态」的出处 | 调研时读过，没有单独采用 |
| A35 | Anthropic Agent Skills：总览 | 网页 <https://platform.claude.com/docs/en/agents-and-tools/agent-skills/overview> | 2026-12-14 | 目录是一个个含 `SKILL.md` 的文件夹，frontmatter 只有 `name` 与 `description` 两个必填项。启动时只把元数据放进系统提示词，约 100 token，触发后才加载正文。三层是元数据常驻、正文、资源用到才读。没有校验器，写不好的表现是不触发或误触发。三个表面各自不同步，脚本在 API 上不能联网 | problem.md「借了什么」 |
| A36 | llms.txt 规范 | 网页 <https://llmstxt.org/> | 2026-12-14 | 站点根上手写的一个 markdown 文件，结构是 H1 加摘要加若干 H2 段，每项是一条链接加可选说明。没有自动采集，「curated」是前提。位置规则是文件覆盖其路径下的 URL，多个适用时取最具体的那个 | problem.md「借了什么」 |
| A37 | Cloudflare：Code Mode 的 MCP 服务端 | 网页 <https://developers.cloudflare.com/agents/model-context-protocol/guides/build-codemode-mcp-server/> | 2026-12-14 | 从工具 schema 自动生成 TypeScript 声明，塞进单个 `code` 工具的描述里，模型加载这个工具就拿到全部签名。上游错误变成模型自己能接住的异常。沙箱默认挡住外呼。声明必须放得下，放不下就换成 `search` 加 `execute`。权限仍要在上游处理器里做 | problem.md「借了什么」 |

## 没查到的

调研时没查到、或只查到二手说法的，逐条列在这里。

- VS Code 自己怎样新增一个贡献点，以及贡献点页的清单是否自动生成：没查到。只查到提案 API 的登记流程。
- VS Code 的 `contributes` 整体校验器叫什么、拒载原文是什么：没查到。
- Eclipse `.exsd` 内部 `meta.schema` 的结构与 PDE 校验器的实现细节：没查到。只查到向导与文档段的说明。
- LSP 的元模型 `metaModel.json` 与类型包是否由它生成：没查到规范页的正式说明。
- GraphQL 对「作者写错」的专门报错面：没查到。只查到自省是读操作。
- Chrome 官方的 manifest 校验流程、装载错误原文、文档是否由 schema 生成：没查到。错误原文只见于二手。
- Chrome 官方类型声明包与官方生成关系：没查到。
- Obsidian 有没有官方脚手架、清单 schema 或提交校验：没查到。
- Raycast 的 `ray lint` 与 manifest schema 的官方说明：只查到二手。官方 manifest 页未提校验。
- Backstage 有没有运行时查询「已装扩展」的接口：没查到。文档只讲装配与 app-config。
- Figma 类型包与宿主版本的对应与兼容策略：没查到。
- Code Mode 沙箱内未捕获的异常怎样回给 MCP 客户端：没查到。
- 各系统有没有提供「新增开放点后作者侧零改动」的明确保证：没有任何系统文档这样表述过。可查到的最接近的事实是「借了什么」第 3 条的两种进目录路径，这不等于保证。
- VS Code 脚手架 `yo code`：没查到官方页面的直接引文。
- Chrome 的装载错误原文与运行期错误位置：只见于第三方说法。
- Obsidian 与 Figma 的清单写错时的表现：没查到官方说明。
- Chrome 与 Raycast 的校验失败原文：官方页面没写，Chrome 只见于二手，Raycast 只查到二手。

返回 [课题入口](README.md)。
