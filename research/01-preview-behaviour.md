# 文件预览现状的对外行为清单（从代码机械盘点，HEAD 5a5b672ec2，只读，未跑任何测试）

路径缩写：`MU`=packages/media/media-ui/src，`SU`=packages/session/session-ui/src，`DT`=apps/desktop/src。
测试缩写：`fp`=media-ui/tests/file-preview.spec.tsx，`pv`=previewers.spec.ts，`mu`=media-ui.spec.tsx，`cv`=canvas.spec.tsx，`ret`=retrieve.spec.ts，`op`=office-preview.spec.ts，`ov`=office-view.spec.tsx，`sr`=slide-reader.spec.tsx，`sw`=slide-wheel.spec.ts，`wr`=worksheet-reader.spec.tsx，`wp`=worksheet-properties.spec.ts，`pdf`=pdf-pages.spec.tsx，`sfp`/`flow`/`tabs`/`dlv`=session-ui/tests/{file-preview.spec.ts, file-preview-flow.spec.tsx, preview-tabs.spec.tsx, delivered-files.spec.tsx}，`el`=apps/desktop/tests/preview-electron.spec.ts（断言在 support/preview-probe.ts；无 xvfb 时跳过，el:18-19），`pol`=preview-policy.spec.ts，`web`=web-preview.spec.tsx。“无”=在这些 spec 与 e2e 里按关键字没找到钉它的用例（没找到，不等于证伪）。

## 0. 调用方与到达路径
- D 交付文件：右栏页签 → `renderFile`（SU/view/conversation-page.tsx:325-337，`preview:true, delivered, openWeb`）→ 块画法点 → MU/cordis.tsx:143-164 → `FileBlock`/`FileLine` → `FilePreview`（MU/view/media-block.tsx:396-412）。`delivered`=该块在已交付清单里（SU/view/preview.tsx:285）。
- A 人发的附件（user 消息里的 file 块）：对话里同样给 `openPreview`（conversation-page.tsx:466-475,524）→ `openFile` 查不到交付清单时用 `visibleFile`（含 user，SU/model/file-preview.ts:80-87；preview.tsx:248-251）→ 同一个 `FilePreview`，但 `delivered` 为假。人发的图片/语音是 image/voice 块（MU/model/attachment-tray.ts:77-78），不进页签。
- C 画布：`CanvasObject` → `MEDIA_BLOCKS`，只传 client/tenant/content（MU/view/canvas.tsx:91-95）。查找行一律按 file 画（:93）。**永远到不了 FilePreview**。
- P 图片/音频/视频（块内画法）：`ImageBlock`/`VoiceBlock`/`Video`。
- T 工具调用里的媒体（callMedia）：与 C 同样只传三项（MU/cordis.tsx:165-170）。
- 装配 MU/cordis.tsx:171-182 不给画布 `saveFile/previewMaxBytes/printDocument/pdfData`，所以画布上的「取回」走整读+`<a download>`、上限 64 MiB，即使桌面能边读边写盘（推断自代码；无测试）。

## 1. 行为表

### 1.1 进入预览与页签（session-ui）
| 行为 | file:line | 调用方 | 测试 |
|---|---|---|---|
| file 块一行带「预览文件」钮（仅当给了 openPreview） | MU/view/media-block.tsx:420-424 | D A（C/T 无） | flow:31 |
| 点它开页签，侧栏让给预览；关掉最后一个页签时还原侧栏 | SU/view/preview.tsx:152-165,222-230 | D A | flow:31,257 |
| `Files preview` 回执（`presentation:'preview'` 且匹配本页的 tool_call，revision 在 (openedThrough, readThrough]）自动开页签；一批只开最后一个；历史不重放 | SU/model/file-preview.ts:137-168；preview.tsx:231-240；写端 tool-definitions/src/files-publish.ts:125；content-block/src/index.ts:41,232 | D | sfp:69；flow:144；写端 tool-definitions/tests/files-publish.spec.ts:123 |
| 「打开文件或网页」选择器：网址框（非 http/https 报错）+ 已交付版本列表（大小、同名多版编号）；打开时向服务端重读 | SU/view/open-preview.tsx:25-105；file-preview.ts:63-78 | D | tabs:159,196；dlv:138,223 |
| 文件清单=服务端 `list-delivered-files` 并页面已到的消息；并发只问一次；unavailable/refused 分开答 | preview.tsx:117-149；file-preview.ts:170-193 | D | dlv:126,152,175,201,215 |
| 只认 assistant/tool 消息里 toHuman 的有名 file 块 | file-preview.ts:15-60 | D | sfp:28,38 |
| 链接解析：`#omne-file/<digest>/<name>`、相对路径、`file:`、http(s)（带账号的拒）；缺/多版/读不到三句话 | file-preview.ts:104-135,201-215；preview.tsx:46-50,256-271 | D A（文内链接）；对话正文链接 SU/view/parts.tsx:365-366 | sfp:54；dlv:83,95,192,238 |
| 页签去重（storage+key+digest；网页按 url）、关闭后选邻、网页页签可导航换 url | SU/model/preview-tabs.ts:9-77 | D A | tabs:24,68,182 |
| 文件页签切走仍挂载（hidden），网页页签切走卸载 | preview.tsx:96-108 | D A | tabs:135 |
| 换会话清空全部页签 | conversation-page.tsx:319 起（key 含 scope/session） | D A | tabs:135；flow:31 |
| 键盘：←→/Home/End 换页签，Delete 关并交还焦点 | SU/view/preview-tab-strip.tsx:30-75 | D A | tabs:212 |
| 网页页签「回到 <文件>」 | preview.tsx:287-301 | D A | tabs:159,226 |
| 页签标题：file 块画法点的名字（附件块没名字时经 describe-media 取） | preview.tsx:273-276；media-block.tsx:430-436 | D A | tabs:235；mu:993 |
| 右栏宽度：预览 42%，其余 28% | SU/view/side-divider.tsx:37；side-panel.tsx:138 | D A | 无 |

### 1.2 FilePreview 外壳
| 行为 | file:line | 调用方 | 测试 |
|---|---|---|---|
| 按 mediaType+名字+字节数选预览器；无预览器显示「这种格式不能预览…」且不读 | MU/view/preview/file-preview.tsx:79-81,93-94；previewers.ts:93-104 | D A | fp:90；pv:19,37,59 |
| 超过 `previewMaxBytes`（缺省 64 MiB，MU/model/retrieve.ts:17）不读，写大小与上限 | file-preview.tsx:25-27,48 | D A | fp:80 |
| 整读一次（256 KiB 分页拼接），只核 **mediaType 与字节数**，不核 digest | file-preview.tsx:29-39；MU/model/upload.ts（readWhole） | D A | 读到内容：fp:317；失效引用：fp:401；“版本不符”分支：无 |
| 卸载只丢结果，不中止分页读取 | file-preview.tsx:28-46（live 标志） | D A | 无 |
| 一条工具行：预览器动作 portal 进来，最右是「取回」 | file-preview.tsx:87-92；preview-tools.tsx:12-16 | D A | fp:146 |
| mermaid 画成后自带保存顶掉「取回」 | diagram-preview.tsx:7-25；file-preview.tsx:89 | D A | fp:207 |

### 1.3 各预览器
| 行为 | file:line | 调用方 | 测试 |
|---|---|---|---|
| Markdown：用 ui-kit `Prose` 画，网络图与 data: 图都画 | markdown-preview.tsx:55-57 | D A | fp:352 |
| Markdown 链接：无账号的 http(s) 与相对文件链接交给会话，其余点了不动 | markdown-preview.tsx:11-40 | D A | fp:131,352,317 |
| Markdown 导出 PDF：惰性阅读副本，不带按钮、不读网络 | markdown-preview.tsx:22-27,44-53 | D A | fp:317,352 |
| HTML 两档：agent 交付的缺省运行，人给的缺省阅读；「阅读模式」「刷新」 | html-preview.tsx:13-45 | D=运行，A=阅读 | fp:146 |
| HTML >8 MiB、非 UTF-8、宿主无 runDocument → 只有阅读副本 | html-preview.tsx:9,15,18 | D A | fp:146（仅无 runDocument）；超 8 MiB：无 |
| HTML 阅读副本：净化后挂进应用 DOM；脚本/样式/iframe/表单/外链图去掉（图退成 alt），链接只留 http(s)/锚点/相对 | MU/model/preview-document.ts:13-131；reading-document.tsx | D A | fp:13,26,51 |
| 阅读副本里点链接与脚注锚点 | reading-copy.ts:3-35 | D A | fp:26（链接）；锚点滚动：无 |
| HTML 阅读档导出 PDF（打当前 innerHTML） | reading-document.tsx:26-39 | D A | fp:146 未点导出；经它的打印：无专测 |
| 纯文本：UTF-8 且无 NUL → 代码阅读器，语言按名字；纯文字不着色、无导出 PDF | text-preview.tsx:7-11；decoded.ts:2-27 | D A | fp:183；pv:110 |
| 代码阅读器：行号、查找(⌘F)、折叠、换行开关(缺省开)、复制全文、⌘A 全选；CodeMirror 懒加载前画原文 | code-view.tsx:18-60；code-editor.ts:82-146 | D A | fp:221,234（查找/折叠：无） |
| JSON：两格缩进，只动空白；非法照原样 | json-preview.tsx；MU/model/json-layout.ts | D A | fp:245；pv:89 |
| CSV：首行表头，至多 1000 行并说总行数，空表一句话，可导出 PDF | csv-preview.tsx:9-70；MU/model/csv.ts | D A | fp:255,280；pv:68,80 |
| 图片（png/jpeg/webp/gif/svg）：blob URL 进 `<img>`，可点开看大图 | image-preview.tsx；previewers.ts:57-61 | D A(文件块形式) | fp:290,309 |
| mermaid（按名字 .mmd/.mermaid）画成图，保存/复制/全屏在头上；画不成留源码与取回 | previewers.ts:44,83-84；diagram-preview.tsx | D A | fp:183,207 |
| 兜底：≤1 MiB 读出来是文字就当代码，否则同一句「不能预览」；>1 MiB 不读 | previewers.ts:42,103；fallback-preview.tsx | D A | fp:90,113,124；pv:59 |
| 存成无行的类型时按名字认（gif/svg/png/jpg/jpeg/webp/md/markdown/mermaid/mmd）；存成 text/plain 只改认 markdown、mermaid | previewers.ts:74-101 | D A | pv:37；fp:290 |
| PDF：pdf.js 单页画布(最长边 ≤2048、≤2×)，翻页钮与 ←→/PgUp/PgDn/Home/End；无导出、无选字、无缩放控件；坏文件一句话 | pdf-pages.tsx:11-113 | D A | pdf:18（错误分支：无） |
| PDF 未嵌字体：用宿主 cMap/标准字体 | pdf-pages.tsx:30；DT/shared/pdf-data.ts；DT/page/assembly.tsx:384 | D A | pdf:37 |
| Office 懒加载，三种读法；错误文字原样显示 | previewers.ts:46-48；office-preview.tsx:27-53 | D A | 读取：op:12,28,37 |
| Office 包安全检查：条目数 1 万、单件 16 MiB、总 64 MiB、压缩比 200；拒宏/嵌入/SVG/DTD/非超链接外部关系 | MU/model/office-archive.ts:4-77 | D A | op:53,112 |
| DOCX：docx-preview → 净化 → sandbox iframe；缩放 适合页宽/100/125（隐藏时不重算）；链接仅 http(s) 与锚点（**相对文件链接不跟**）；导出 PDF | word-reader.tsx:9-112 | D A | 只有解析 op:12；**视图、缩放、sandbox、链接、导出全无** |
| XLSX：≤10000 行/256 列/100 万格；网格 50×20 窗口、行列范围选择、公式栏、工作表页签、方向键 | office-preview.ts:98-139；worksheet-reader.tsx；worksheet-navigation.ts | D A | wr:39,58；wp:20,59；ov:14；op:28 |
| XLSX 导出当前范围/整本（≤2 万格且 ≤100 页） | office-preview.tsx:72-95；office-preview.ts:166-220 | D A | ov:14；op:83 |
| PPTX：≤500 页，每页惰性 SVG data URL；缩略图列、翻页钮、键盘、滚轮手势翻页、等比适配 | office-preview.ts:25-52,140-152；slide-reader.tsx；slide-wheel.ts | D A | op:37；sr:20,35,55,92；sw:18-102 |
| PPTX 导出当前页/全部（全部 ≤100 页） | office-preview.ts:181-187 | D A | op:83 |

### 1.4 图片、音频、视频、行、取回（媒体块）
| 行为 | file:line | 调用方 | 测试 |
|---|---|---|---|
| 图片：读缩略图目标（≤256 KiB，480×360，仅 png/jpeg/webp/gif）；点开才读原件；失败可再点重读；旁有取回 | media-block.tsx:57-62,155-188 | P C T A(图片附件) | mu:490,550,575,592,605；cv:86,125 |
| 原件超预览上限时大图层写原因 | media-block.tsx:168-171 | P C T | 无 |
| 语音：时长·大小，按「播放」整读后 `<audio autoPlay>`；转写内联或一句 | media-block.tsx:477-545 | P C T | mu:820,846,874,885,915；cv:138 |
| 视频：file 块且 video/* 或 octet-stream+mp4/m4v/webm/mov：行下挂 `<video controls>`，**挂上即整读**；此时不走 FilePreview | media-block.tsx:439-465,486-493；MU/model/document-types.ts:48-60 | D A C T | mu:735,761,781,804 |
| 交付的音频 file 块（Files publish 的 wav/mp3 是 kind 'file'，files-publish.ts:117-127）**没有播放器**：预览页签落到兜底/无预览 | previewers.ts:51-70,93-104 | D A | 无 |
| 文件行：名·种类·大小，原始类型在 title；种类中文名表 | media-block.tsx:414-427；document-types.ts:24-46 | D A C T | mu:967,1017,1037,1107 |
| 「模型读的是…」 | media-block.tsx:191-260 | A P（对话） | mu:614,666,688 |
| 取回：有 saveFile 时分页写盘、进度、核长度与 digest、失败删草稿可重试、可取消 | MU/model/retrieve.ts:50-106 | D A P（仅对话装配） | ret:67,87,99,127 |
| 取回无 saveFile：≤上限整读成 blob 下载，超过报“取不回” | retrieve.ts:108-117 | C T；无桥宿主 | ret:135；mu:575,967,1068,1090 |
| 画布对象三种态：读/不在了/读不到可重试 | canvas.tsx:25-81 | C | cv:157,187,196 |
| 附件区 chip：仅 IMAGE_TYPES 有本地缩略图，可点开；其它类型发送前不可预览 | MU/model/attachment-tray.ts:107；view/attachment-tray.tsx:302-304 | 附件区 | mu:156,192 |

### 1.5 桌面装配（apps/desktop）
| 行为 | file:line | 调用方 | 测试 |
|---|---|---|---|
| 仅有 `omneDesktop.webPreview` 时给 runDocument；仅有 printPreview/save 时给打印/写盘 | DT/page/assembly.tsx:149-155,382-398 | 块画法（D A P） | 装配条件本身：无 |
| `DesktopDocumentRun`：把 html+scope 交给隔离视图；无桥一句话 | DT/page/document-run.tsx | D(及 A 切到运行) | web:159 |
| 主进程 run：每 scope 独立临时 partition（至多 8，LRU 清）、WebContentsView sandbox+contextIsolation、无 preload；`omne-document://document/` 仅本 scope 答 | DT/main/preview-browser.ts:98-187；preview-bridge.ts:28-31 | 同上 | el；pol:19 |
| 运行的文档可联网(http/https/ws/wss/data/blob)、弹窗≤4、下载走保存框；权限全拒；**响应无 CSP** | DT/main/preview-policy.ts:14-78；preview-browser.ts:30 | 同上 | pol:72,135；el |
| HTML 上限 8 MiB（按 UTF-8 字节） | preview-bridge.ts:31,77-83 | 同上 | el；pol:19 起 |
| 打印：≤8 MiB、名≤200；一次一个；另开 javascript:false、断网 partition 窗口，套 CSP 与样式，A4，30s 超时 | preview-bridge.ts:87-102；DT/main/preview-print.ts；preview-host.ts:27-36 | D A | pol:58；el（取消、写出、不联网） |
| 超限时界面显示英文原因 | preview-host.ts:31-34 → pdf-export.tsx:29 | D A | 无 |
| openWeb：页签内 `DesktopWebPreview`（地址栏、前后退、刷新、系统浏览器打开）；scope=租户+会话 | assembly.tsx:300；DT/page/web-preview.tsx；preview.tsx:74-86 | D(及 A) 内链接、选择器 | web:22,91,119；el；flow:31 |

## 2. 预览器的输入：绑媒体域的与只要字节的
- 所有预览器只收 `PreviewerProps`（previewers.ts:21-31）：`bytes, mediaType, name` + 宿主口 `openWeb, print, pdfData, runDocument` + 两个来源事实 `identity, delivered`。**没有一个预览器 import 媒体协议或 Reference**（逐文件读过 view/preview/*）。
- `identity`=JSON[tenant,storage,key,digest]（file-preview.tsx:108），只有 HtmlPreview 用作运行 scope（html-preview.tsx:42）；`delivered` 只决定 HTML 缺省档（:16）。这两项是仅有的“来源”输入。
- 绑媒体域的只有外壳：`FilePreview` 要 `MediaClient, TenantId, Reference`（file-preview.tsx:51-67），读靠 `readWhole`；大小判定读 `medium.bytes` 字符串（:25,79）。「取回」由调用方经 `actions` 传入（media-block.tsx:411）。
- ui-kit 依赖：Prose、Diagram、Picture、CopyButton 等；PDF=unpdf，Office=docx-preview/xlsx/@office-kit，均动态 import。
- session-ui 不依赖 media-ui（只有 apps/desktop 的 package.json 依赖它）；它只经块画法点给 `preview/delivered/openWeb`（SU/points.ts:169-171）。页签模型里“文件”=消息块引用 `{name,digest,source:{message,block,content}}`（file-preview.ts:5），**与会话历史绑定**：没有非会话来源的文件表达。

## 3. 文件类型在哪里判定（每处一套）
| 处 | 依据 | file:line |
|---|---|---|
| 预览器表 PREVIEWERS | mediaType | MU/view/preview/previewers.ts:51-70 |
| 预览按名改认 NAMED / WORDS | 扩展名 | previewers.ts:74-101 |
| 代码语言 BY_NAME/BY_EXTENSION/PROSE | 文件名 | decoded.ts:11-27 |
| CodeMirror 语言匹配 | 文件名优先 | code-editor.ts:128-132 |
| 是否文字 | UTF-8+无 NUL 嗅探 | decoded.ts:2-9（另 preview-document.ts:73、skill-contract/src/media.ts:76） |
| 浏览器空/octet 类型时的 DOCUMENTS | 扩展名 | MU/model/document-types.ts:7-22；view/attachment-tray.tsx:107-110 |
| 附件白名单 ACCEPTED_TYPES / IMAGE_TYPES | mediaType | MU/model/attachment-tray.ts:61-74 |
| KIND_NAMES/FAMILY_NAMES | mediaType | document-types.ts:24-46 |
| VIDEO_NAMES | 扩展名(仅 octet) | document-types.ts:48-60 |
| 图片收件口嗅探 SIGNATURES | 魔数 | MU/model/picture-intake.ts:23-43 |
| OFFICE_TYPES / mainPart | mediaType | MU/model/office-preview.ts:4-8,55-60 |
| DOCX 内嵌图嗅探 | 魔数 | office-preview.ts:75-88 |
| 阅读副本分支 | mediaType(html/markdown/其它) | preview-document.ts:72-82（“其它”分支在产品里无人走到：ReadingDocument 只被 HtmlPreview 用；推断） |
| 取回缺省文件名 | mediaType→扩展名 | MU/model/save-name.ts |
| 服务端收件白名单、核对、模态 | mediaType+魔数 | media-contract/src/sniff.ts:6-52；text-check.ts:8-14；office.ts:1-7 |
| 服务端探测 | `file-type` 库 | media/src/detect.ts；objects.ts:131；products.ts:278 |
| Files publish TYPES（未知→octet-stream；**无 svg/代码类**） | 扩展名 | tool-definitions/src/files-publish.ts:7-28,102-104 |
| Files open PICTURES/TYPED/HELD | 扩展名/类型 | tool-definitions/src/files-open.ts:54-92 |
| CLI 上传 TYPES | 扩展名 | apps/cli/src/media-command.ts:40-49 |
| Skill 包 BY_EXTENSION+SIGNATURES | 扩展名+魔数 | skill-contract/src/media.ts:3-72 |
(apps/desktop 的 page-files/plugin-files 是静态资源的类型表，与预览无关。)

## 4. 必须整份在内存里的
- 全部预览器：外壳先 `readWhole` 整读（file-preview.tsx:29），无流式/范围读的输入形状。页缓冲+拼接，峰值约 2×（upload.ts readWhole）。
- PDF 再 `bytes.slice()` 一份（pdf-pages.tsx:26）；图片再拷成 Blob（image-preview.tsx:8）；Office 解压后重打 ZIP（office-archive.ts:137）。
- 图片原件、语音、视频同样整读成 blob URL（media-block.tsx:123-130）。
- 只有带 saveFile 的取回是分页的（retrieve.ts:50-93）。
- 文件页签切走不卸载，每个页签各持一份字节；页签数无上限（preview.tsx:96-108；preview-tabs.ts:40）。内存上限只按单文件算（推断）。

## 5. HTML / DOCX 隔离
- HTML 运行：见 1.5。隔离靠独立 session/进程视图，不靠内容过滤；脚本与网络放开，故能访问 localhost/内网（推断自 preview-policy.ts:36-40，只按协议过滤）。交付的 HTML **打开即运行**（html-preview.tsx:16）。原生视图盖在 DOM 之上，窗口同一时刻只有一个（preview-browser.ts:178-181；apps/desktop/SPEC.md:304），与网页预览共用。
- HTML 阅读 / Markdown 打印：hast 白名单净化后直接进应用 DOM（preview-document.ts:92-131；reading-copy.ts:8），靠净化+应用页 CSP（DT/shared/page-policy.ts:4-11）。
- DOCX：`<iframe sandbox="allow-same-origin" referrerpolicy=no-referrer srcdoc>`，CSP `default-src 'none'; img-src data:; style-src 'unsafe-inline'`（word-reader.tsx:35-38,103-110）；无 allow-scripts；父页直接操作 contentDocument。页面内容经 `wordPageMarkup` 净化（保留 style/class），样式串只转义 `<`（word-reader.tsx:16）。docx-preview 先在应用文档的游离 div 里渲染（office-preview.ts:63-74），之后才净化。没有用例钉 sandbox/CSP。
- PPTX：SVG 去脚本/外链后只当 `<img>`（office-preview.ts:25-52）。XLSX：React 文本节点。SVG 文件：`<img>`。

## 6. 重复逻辑
- 扩展名→类型表 ≥6 份（previewers NAMED、document-types DOCUMENTS 与 VIDEO_NAMES、files-publish、files-open、cli、skill-contract），覆盖面互不相同。
- 取扩展名：decoded.ts:29、document-types.ts:20 与 :59、files-publish.ts:102、files-open.ts:85-86、skill media.ts:52。
- Office 三类型清单：office-preview.ts:4、document-types.ts:2、media-contract/office.ts:1、files-publish.ts:15-17。
- ZIP 路径不安全判定两份同形（office-archive.ts:80-92 与 media-contract/src/office.ts:71-81）。
- 大小格式化三份：media-block.tsx:89、retrieve.ts:42、SU/model/file-preview.ts:64-72。
- “安全的 http(s)/相对链接”判断 ≥5 处：preview-document.ts:68,117-128；markdown-preview.tsx:12-20；reading-copy.ts:18；word-reader.tsx:63；SU/model/file-preview.ts:105-126；另 preview-bridge.ts:35。
- 8 MiB 两端各写：html-preview.tsx:9、preview-bridge.ts:31,87。
- 翻页：page-step.ts 已共用（PDF、PPTX）；PDF 与 PPTX 的翻页栏仍各画一套。
- 图片魔数三份：picture-intake、office-preview docx 图、skill-contract。

## 7. Issue #2129
- 状态 OPEN，无评论；建于 2026-12-08，引用旧路径 `view/file-preview.tsx:46` 的 `supported` 布尔。
- 代码已修：`6f980f6877`（2026-12-10，在 HEAD 祖先里）加了图片预览器；现在 previewers.ts:57-61 有 image 行，image-preview.tsx 画图，fp:309 与 fp:290、pv:19/37 钉住。agent 交出的 PNG（files-publish.ts:19 标 image/png）会进它。结论：现象里“右栏打不开图片”已修，issue 没关；对话里的文件块仍只有一行（名/类型/大小+预览钮，media-block.tsx:414-427），这是现行设计（media/SPEC.md:204），不在右栏修复内。真实部署上没复验（本次未运行任何东西）。

## 8. 没查到 / 没做
- 没跑测试与应用；“测试钉住”按用例标题与局部阅读判定，未逐条读断言。
- e2e 里没找到任何右栏文件预览旅程（apps/desktop/e2e/app.spec.ts:68 只看附件缩略图）。
- 没找到插件或其它包往 PREVIEWERS 加行的口：它是 media-ui 内的常量数组（previewers.ts:51），`MediaUiOptions`（cordis.tsx:68-87）无此项。
- 没找到工作区文件（非会话交付）进入预览的路径。
