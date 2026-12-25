# 可复用部件调研（一手来源）

调研日 2026-12-23，工作树 `5a5b672ec2`。版本、发布日、许可、体积取自 `https://registry.npmjs.org/<name>` 的 latest 与其 tarball（只解包阅读，未安装、未运行任何包）。体积是 unpacked。「推」= 推断，未实测。仓库路径相对工作树根。

## 0. 仓库现状

直接依赖（相关的）：
- `packages/media/media-ui/package.json:46-64`：CodeMirror 6（view/state/language/language-data/search）、`docx-preview`(:54)、`xlsx`（SheetJS CDN tarball，`pnpm-workspace.yaml:51`）、`@office-kit/pptx(-preview)`、`marked`(:60)、`unpdf`、`fflate`、`hast-util-*`。
- `packages/frontend/ui-kit/package.json:43-52`：`@ai-markdown/react`（remark/rehype 链由它带入）、`mermaid` 11.17.2、`shiki` 3.23.0。
- `packages/media/media/src/detect.ts:1`：`file-type` 22.3.0（`pnpm-workspace.yaml:46`）。
- `apps/desktop`：`pdfjs-dist`、React 19.3.0（`pnpm-workspace.yaml:99`）。`sharp`：media-image。`@xyflow/react`：仅 `tools/repo-toolchain`。
- 预览是写死的一张表：`packages/media/media-ui/src/view/preview/previewers.ts:51-70`，按 mediaType 精确匹配，扩展名兜底只有 9 个（`NAMED`，:78-90）。

仓库**没有**（grep 全部 package.json 与 lock）：excalidraw、任何文件树/虚拟列表、`@codemirror/merge`、任何直接的 diff/diff3 库、图布局直接依赖、glob 库直接依赖、ripgrep 打包、wikilink/frontmatter 库（YAML 用 `yaml` 2.9.1）。
- `pnpm-workspace.yaml:59` 有 `diff: 9.0.0` 目录项，但没有任何 package.json 引用它，lock 里也没有 `diff@`（只有 `diff-match-patch@1.0.5`）——孤儿条目。
- 仅传递依赖：`d3-force` 3.0.1、`cytoscape` 3.35.0（lock:15736,15664，推：经 mermaid），`picomatch` 4.0.7、`minimatch` 3/5/9/10（lock:17139-17150,17582）。

## 0.1 会约束选型的平台事实

| 事实 | 出处 |
|---|---|
| 应用页 CSP：`script-src 'self' 'wasm-unsafe-eval'`（无 `unsafe-eval`、无 `blob:`）；`connect-src 'self' https: wss:`（**无 `data:`**）；`font-src 'self' https: data:`；未写 `worker-src`（回落到 script-src） | `apps/desktop/src/shared/page-policy.ts:3-16` |
| 隔离页内层：`sandbox allow-scripts`，允许 `'unsafe-inline' 'unsafe-eval' blob: https:`，即能跑 eval 的只有隔离框 | `apps/desktop/src/shared/isolated-page.ts:168-179` |
| Plugin 包里（目录型成员自己的目录之外）只许 `.js .css .json .wasm` + png/jpg/webp/avif/svg；**没有字体后缀** | `packages/plugin/plugin-protocol/src/package.ts:4,6`；`packages/plugin/SPEC.md:61` |
| 整包、单文件**不设上限**；客户端按 720 000 字节一段读；超 2 MiB 只对图给建议 | `packages/plugin/SPEC.md:68,92,235` |
| Plugin 文件路只按 `.js .css .json .wasm` 等给 content-type | `apps/desktop/src/forwarding/plugin-files.ts:23-26` |
| 客户端代码成员经同源 `import()` 动态装入，与应用同一上下文；宿主只交 `React`、共用界面件 `ui`、第一方登记件与 `needs` 的口。CodeMirror/marked 等不交，Plugin 要自己打包一份（推） | `apps/desktop/src/page/assembly.tsx:273`；`apps/desktop/src/page/handed.ts:5-15`；`packages/plugin/SPEC.md:302-313` |
| 执行环境 `search`：**字节字面子串**（名字或内容），无正则、无 glob、无 ignore；每文件只报第一处偏移；预算 10 000 项 / 64 MiB / 单文件 8 MiB，超出置 `truncated`；翻页是 offset 重走 | `packages/execution/execution-environment-contract/src/facilities/files.ts:93-112`；`packages/execution/execution-environment-host-local/src/host-file-tree.ts:58-60,345,361` |
| Node `>=24` | `package.json:18` |

## (a) Excalidraw

| 包 | 版本/发布 | 许可 | 体积 | 要点 |
|---|---|---|---|---|
| `@excalidraw/excalidraw` | 0.18.1 / 2026-04-20 | MIT | 46.8 MB（dist/prod 字体里 CJK 字体 Xiaolai 13 MB，其余各 20-84 KB；index.js 502 KB + 主 chunk 1.82 MB(gz 743 KB) + 439 KB chunk；CSS gz 23 KB） | peer `react ^17.0.2 \|\| ^18.2.0 \|\| ^19.0.0`，与仓库 19.3.0 相容；31 个运行依赖，需打包器 |
| `@excalidraw/utils` | 0.1.10 / 2026-12-08 | MIT | 96 MB；`dist/prod/index.js` **19.66 MB（gz 14.06 MB）**，单文件内嵌 231 处 `data:font` 与 1 个 data wasm | 无 peer；导出 `exportScene`、`exportToClipboard`、`registerFontResolvers`（`dist/types/utils/src/index.d.ts`）；devDeps 指向 excalidraw 0.18.0 |

- 出 SVG：`exportToSvg`（`dist/types/excalidraw/scene/export.d.ts:12-26`），有 `skipInliningFonts?: true`（:26）。用 `ownerDocument.createElementNS`，需要 DOM；Node 里要自备 DOM 实现（推，未试）。
- 离线：字体地址按 `window.EXCALIDRAW_ASSET_PATH` 解析，**末尾总追加 `https://esm.sh/@excalidraw/excalidraw@<v>/dist/prod/` 兜底**（`FontFace.ASSETS_FALLBACK_URL`，chunk-K2UTITRG.js）。不设本地路径就会联网；CSP 放行 `https:`，所以会静默访问 esm.sh。
- 字体内联走 `fetch(url)`（`fetchFont`）。若字体以 `data:` URL 提供，应用页 `connect-src` 无 `data:`，fetch 会被拦（推，按 CSP 规范）。
- eval：prod 包里各 2 处 `new Function`，在 Emscripten embind 胶水里（字体子集化 woff2/harfbuzz wasm）。应用页无 `unsafe-eval`，走到这条路会抛（推，未试）。`skipInliningFonts` 可绕开字体内联，代价是 SVG 离开本页后字体回落（推）。另有 `new Worker(url,{type:'module'})`，须同源 URL。
- 与 Plugin 包规则冲突：包里不能带 `.woff2/.ttf`。字体只能内嵌进 `.js`（撞上一条 fetch data:）、走 https CDN（非离线）、或不内联。
- 适配判断：**看图**可行（只读出 SVG，`skipInliningFonts` 或放隔离页）；**编辑器**可行但须打包整套并解决字体路径。替换仓库中的：无（新增能力）。
- `@excalidraw/mermaid-to-excalidraw` 3.6.0 MIT，用不到。

## (b) Elyx

许可原文（`@elyx-design/cli@1.0.3` 与 `@elyx-design/codex-plugin@1.0.3` 的 `LICENSE`，两份逐字相同，155 字节）：

```

Copyright © 2026 Elyx. All rights reserved.

This software is proprietary. You may use it only under terms provided by
Elyx. No other rights are granted.
```

- `package.json` 均 `"license": "SEE LICENSE IN LICENSE"`；平台二进制包 `@elyx-design/cli-linux-x64`（122 MB）同样。发布 2026-12-22。
- 条款 https://www.elyx.design/terms （Last updated 17 December 2026；经抓取工具转述，非逐字全文）：§2 覆盖范围含 CLI、agent skills、plugins；公开 skills 为 MIT，该部分以 MIT 代替 §9。§9：授予「personal, non-exclusive, non-transferable, revocable license to install and use Elyx for your work」；不得 「copy, sell, rent, sublicense or redistribute Elyx」、不得「reverse engineer or decompile it, except where the law expressly permits」、不得「use Elyx to build a competing product by copying its features or design」；`.elyx` 格式公开成文，条款不阻止用任何工具处理自己的文件。
- MIT 的范围：GitHub `elyx-design/agents`（LICENSE = MIT, Copyright (c) 2026 Elyx）只含两份 SKILL.md 与清单文件，**不含** CLI、wasm、canvas。npm 里 `codex-plugin` 虽带同名 skills，整包 LICENSE 是专有。另 `@elyx-design/vite-plugin-tokens` 1.0.3 是 MIT。`elyx-design/elyx`（package.json 的 repository）公开 API 答 404。
- wasm 渲染器：在 codex-plugin 里，`server/mosaic.wasm` 24.2 MB、`mosaic-code-renderer.wasm` 5.5 MB，另有字体（CJK 30.7 MB、emoji 5 MB、ttc 13 MB；CJK/emoji 附 OFL 1.1）、`app.html`、`server.mjs`（含 2 处 `new Function`）。
- 结论：**不可把 wasm 渲染器或 CLI 打进 omne Plugin 分发，也不可让第三方脱离 Elyx 条款使用**。用户自装 CLI、Plugin 去调用它，看起来落在用户自己的使用许可内（推，非法律意见）。`cli` 需 Node>=24，依赖 `typescript 7.1.0-beta`；`auth login`/评论/发布需账号，评论需 Pro（cli README:236,270）。渲染是否完全离线：未查到声明。
- 本机只装了 skills：`~/.claude/plugins/cache/elyx/elyx/1.0.3/skills/{elyx,elyx-code}`。
- 适配判断：可当开发期工具与 MIT skill 来源，**不能当产品部件**。

## (c) Obsidian 库格式

来源 `github.com/obsidianmd/obsidian-help`（`en/` 下同名页）。
- 库 = 一个本地文件夹含子目录；根下 `.obsidian/` 配置目录（**名字可由用户改**成别的点目录，Configuration folder 页——所以只认 `.obsidian` 会漏）；不建议库套库；外部改动会被刷新（How Obsidian stores data）。
- 链接：`[[Note]]`、`[[Note.md]]`、`[[dir/Note]]`（从库根起）、非 md 须带扩展名；`[[#H]]`、`[[Note#H1#H2]]`、`[[## h]]`；`[[Note#^id]]`（id 限字母数字短横；段落尾 ` ^id`，列表/引用/表格则独占一行）；`[[Note|文字]]`；也可用 Markdown 链接（空格 `%20`），默认 wikilink 可改。含 `# | ^ : %% [[ ]]` 的名字可能链不上。链到不存在的笔记时按链接里的路径新建。
- 同名多文件时短名解析到哪个：帮助页**没写**。
- 嵌入：`!` 前缀；笔记/标题/块/图（`|640x480`、`|100`）/音频/PDF（`#page=3&height=400`）/`.canvas`。
- 别名：frontmatter `aliases`（应为 YAML 列表）；经别名插入的链接写成 `[[Real Name|alias]]`，即磁盘上链接目标仍是真名。
- 属性：文件头 `---` YAML；类型 Text/List/Number/Checkbox/Date/Date&time/Tags；默认属性 `tags`、`cssclasses`、`aliases`；类型按属性名全库统一（类型配置存在配置目录，推）。
- JSON Canvas 1.0（2024-03-11，https://jsoncanvas.org/spec/1.0/ ）：`{nodes?, edges?}`；节点 `id,type(text|file|link|group),x,y,width,height,color?`；text:`text`；file:`file`,`subpath?`(# 开头)；link:`url`；group:`label?,background?,backgroundStyle?`；边 `id,fromNode,toNode,fromSide?,toSide?,fromEnd?(缺省 none),toEnd?(缺省 arrow),color?,label?`；颜色 hex 或 "1"–"6"（色值不定义）；节点数组序 = z 序。仓库 `obsidianmd/jsoncanvas` MIT。文件节点路径相对库根（推；规范未写明基准）。

解析库：

| 库 | 版本/发布 | 许可 | 判断 |
|---|---|---|---|
| `remark-wiki-link` | 2.0.1 / 2023-10 | MIT | 陈旧；其 micromark 扩展 0.0.4（2021）；只认基本形 |
| `@flowershow/remark-wiki-link` | 4.2.0 / 2026-12-01 | MIT，41 KB，5 依赖 | 在维护，候选；对 `#^block`、嵌入尺寸的覆盖未核 |
| `@portaljs/remark-wiki-link` | 1.2.0 / 2024-04 | MIT | 半陈旧 |
| `remark-obsidian` | 1.15.0 / 2026-10 | **GPL-3.0** | 许可排除 |
| `zoni/obsidian-export`（Rust crate 25.3.0, 2025-03） | BSD-2-Clause-Patent | 批量导出器，非解析库，需二进制 |
| `gray-matter` 4.0.3（2021） | MIT | 不需要，仓库已有 `yaml` |
| `@trbn/jsoncanvas` 1.0.6（2024-03） | MIT，13 KB | 仅类型+增删，不如仓库用 zod 自写（推） |
| `obsidian`（npm 1.16.0 MIT） | 仅插件 API 类型，不含解析器（推） |

`@flowershow/remark-obsidian` 在 registry 为 404。现有 Markdown 渲染走 `@ai-markdown/react` 与 `marked` 两条；`ui` 是否接受 Plugin 注入 remark 插件：未核。反链索引需要自己做（未找到可直接用的库；`obsidian-vault-parser` 0.4.1 2021 年弃置）。

## (d) 文件树与虚拟列表

| 库 | 版本/发布 | 许可/体积 | peer 与 ARIA |
|---|---|---|---|
| `react-arborist` | 5.3.1 / 2026-12-22 | MIT，875 KB；依赖 redux、react-window | peer React>=18、**`@dnd-kit/core ^6.3.1`**，node>=22.12。自带虚拟化、键盘、拖放、改名。dist 里有 `role="tree"/"treeitem"`、aria-level/expanded/selected，**没有 aria-setsize/posinset**（虚拟化下读屏得不到总数，推）；拖放只支持指针传感器（README:502-503） |
| `@headless-tree/core`+`react` | 1.8.1 / 2026-11-24 | MIT，544+39 KB，**零依赖** | 无样式 hooks；core 出 `role=tree/treeitem`、aria-level/posinset/setsize/expanded/selected；含异步取数、改名、拖放、typeahead、搜索特性。自身不带虚拟化，配 `@tanstack/react-virtual`（推：扁平 `getItems()`；文档虚拟化页抓取 404） |
| `@tanstack/react-virtual` | 3.15.4 / 2026-12-18 | MIT，67 KB | React 16.8–19；只做虚拟化，ARIA/键盘自己写 |
| `react-aria-components` | 1.23.0 / 2026-12-02 | Apache-2.0，7.4 MB（react-aria 15.8 MB） | Tree 支持异步子项、拖放、键盘；`Virtualizer` 2025-03 GA，**Tree+Virtualizer 的组合未找到官方示例** |

判断：headless-tree + tanstack-virtual 最贴（零依赖、ARIA 最全、样式归自家 token）；arborist 功能全但拖入 redux/dnd-kit。替换：无现成树（新增）。经 Plugin 用时自带一份（见 0.1）。

## (e) 文本差异与合并

| 库 | 版本/发布 | 许可 | 限制与判断 |
|---|---|---|---|
| `@codemirror/merge` | 6.13.0 / 2026-11-25 | MIT，188 KB | `MergeView`（并排）、`unifiedMergeView`、`acceptChunk/rejectChunk`、`collapseUnchanged`；`DiffConfig{scanLimit,timeout}`（`dist/index.d.ts:50-65`），超限给粗结果（推）。**只有两方，无三方**。peer 与现有 CM6 同族，首选的人看改动界面 |
| `diff`(jsdiff) | 9.0.0 / 2026-04-13 | BSD-3，零依赖 | 出 unified patch；`timeout`/`maxEditLength` 超限返回 `undefined`（README:221-223）。目录项已钉 9.0.0 但无人用 |
| `node-diff3` | 4.0.0 / 2026-11-13 | MIT，零依赖 | 三方合并纯 JS；`engines: bun>=1.3.10`（只声明 bun，Node 下可用性推） |
| `diff3` | 0.0.4 / 2022 | MIT | 弃 |

隔离副本的合并：若承载是 git，三方合并与 diff 由 git 做即可（推），JS 库只为非 git 承载与界面呈现。仓库源码里**未找到**任何现有的 diff 呈现或生成（grep `packages/*/src` 无）。

## (f) 二进制与结构化差异

- 图片：`pixelmatch` 8.0.0（ISC，37 KB，依赖 pngjs；浏览器里可喂 canvas 像素）适合；`odiff-bin` 4.5.1（MIT，原生二进制）不适合前端与 Plugin 包。尺寸不同的图两者都需先对齐（推）。
- JSON / `.canvas` / `.excalidraw`：`jsondiffpatch` 0.7.7（MIT，163 KB，node^18||>=20）可做结构差与 patch；数组按 `objectHash` 认元素（推，对带 id 的节点有用）。
- Office：**未找到**成熟的 docx/xlsx/pptx 语义 diff 库。npm 搜到的 `docx-diff-editor`（Apache-2.0，2026-01）是编辑器组件；`@berryn/xlsx-diff` 0.2.1、`@deepwhale-cn/dsh-xlsx-diff` 0.1.0 周下载两位数。可行路：用仓库已有读者（xlsx、docx-preview、office-kit）抽文本/单元格再做文本差（推）；否则只给元数据与两版并看。

## (g) 链接图布局

| 库 | 版本/发布 | 许可/体积 | 判断 |
|---|---|---|---|
| `d3-force` | 3.0.1（registry 时间 2026-11-03） | ISC，55 KB | 只算坐标，自己画；几百节点最省（推）。lock 已有 |
| `cytoscape` | 3.35.1 / 2026-12-09 | MIT，5.8 MB，零依赖 | 布局+画+交互一体；lock 已有 3.35.0 |
| `sigma`+`graphology` | 4.1.4 / 2026-12-22；0.26.0 / 2025-01 | MIT，3.5+2.7 MB | WebGL，上万节点才值（推） |

替换：无。

## (h) glob 与类型识别

- `picomatch` 4.0.7（MIT，94 KB，零依赖）：编译成 RegExp，lib 里无 eval/new Function；`maxLength` 65536、`maxExtglobRecursion` 缺省 0 防灾难回溯（README:341-342），沙箱与浏览器可用。首选。
- `minimatch` 11.0.22（2026-12-22）BlueOak-1.0.0（非常见许可，须过许可清单），743 KB，2 依赖。`micromatch` 4.0.8 多余。Node 24 另有 `path.matchesGlob`（仅服务端；稳定性级别未核）。仓库源码未用任何一种。
- `file-type`：仓库 22.3.0，latest 22.4.0（MIT，node>=22）。**只认二进制魔数，不认文本类**（md、json、canvas、excalidraw、elyx 都返回无）；所以按类型派发预览器必须另有文件名/内容嗅探层，现状即 `previewers.ts:78-104` 的扩展名表。已在用，无需替换。

## (i) 代码文本搜索

- `@vscode/ripgrep` 1.18.0（2026-05-07，MIT）：主包 4 KB，二进制在 12 个平台可选依赖里，无 install 脚本。ripgrep 16.0.0（2026-11-22），Unlicense 或 MIT 双许可。
- 仓库不打包任何 rg；本机 `/usr/bin/rg` 是环境自带，不可假定。
- 判断：人面向的代码搜索（正则、ignore、多处命中、行号）现有 `search` 设施（见 0.1）给不出；要么扩设施契约并在 host 实现里调随包 rg（macOS/Windows 各有独立实现路径，`host-files.ts:874,902`），要么经命令设施跑。经 rg 起进程与「读取时不启动程序」的约束相冲（见 architecture-v1 的「看 Git 差异」一节）。

## 没找到 / 没做
- 没运行任何库：Excalidraw 在本 CSP 下出图、CSP 拦截、Node 无头渲染都未实证，建议原型先验这三条。
- Elyx 条款全文未逐字取回；渲染器是否联网未查。
- `@flowershow/remark-wiki-link` 语法覆盖、react-aria Tree 虚拟化、headless-tree 虚拟化文档未核实。
