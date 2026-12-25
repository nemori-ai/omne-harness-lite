# 04 Plugin 今天能怎样拓展客户端与服务端（事实）

起点 5a5b672ec2。只读源码与规格；未构建、未运行。标「推」的是推断。路径缩写：PU=packages/plugin/plugin-ui/src，PP=packages/plugin/plugin-protocol/src，SC=packages/frontend/shell-contract/src，DT=apps/desktop/src，HR=apps/harness-server/src/rows。

## 0. 先说对设计最要紧的几件

1. **没有任何客户端协议能读工作区文件内容。** `workspace/v1` 只有登记与成员操作（packages/workspace/workspace-protocol/src/workspace-protocol.ts:77）；会话只有 `list-delivered-files`（packages/session/session-protocol/src/session-protocol.ts:572）。在各 `*-protocol` 里查 `read-file` 只有 plugin 与 page-bundle 两处，都是读自己的包。
2. **服务端没有借给 Plugin 的文件口。** 现有口：`sessions`、`intake`、`settings`、`storage`、`points`、`outbound`、`web`、`notifications`（注册处见 §5.2）。受限执行域里没有文件系统（packages/plugin/SPEC.md:364）。所以今天 Plugin 的服务端代码读不到一个工作区文件。
3. **Plugin 工具拿不到调用者的会话、工作区、目录。** `run(input, { ports })`，input 只有模型给的参数（packages/tool/tool-host-local/src/guest-entry-source.ts:84、:402）。口只知道 `{ principal, tenant, plugin }`（packages/plugin/plugin-host-local/src/server-points.ts:9）。
4. **画法点都是每键一项**（SC/placement.ts:565 的 `drawingContract`，`arity: 'keyed-one'`）。同一层两个 Plugin 放同一个键 → 冲突，两份都不画，画通用的（packages/dynamis/SPEC.md:80）。没有「人选用哪个画法」的机制。
5. **隔离页只有「外→里」的 HTML 只追加与「里→外」的 `omne.send`**，没有向里发数据的通道（DT/shared/isolated-page.ts:5、:13）。

## 1. 客户端代码成员拿到什么、能带什么

### 1.1 拿到什么
`export` 被调一次，实参是一个对象（PU/install.ts:269 `handedTo`）：
- `React`、`ui`（`@omne-harness/ui-kit` 整个导出）（DT/page/assembly.tsx:269 `guestCode`）。**没有 react-dom、没有 jsx-runtime。**
- 第一方往 `plugin.handed` 放的件；`ui.` 开头的并进 `ui`。今天看到的是 `ui.IsolatedPage`（DT/page/assembly.tsx:197）。
- `shell`：只有 `navigate(page, subject?)`、`toast`、`standing(协议)`、`scope.get/subscribe`；没有「放」（PU/install.ts:88）。
- `ports`：按 `needs`（PU/install.ts:301）；`files.url(包内路径)`。
- 交给它什么的清单随运行环境自述给 agent（DT/page/handed.ts:12）。

代码与应用同页面同权限，不隔离（PU/install.ts:337 `runtimeText`；packages/plugin/SPEC.md:313）。客户端一侧不收 `directory` 成员（PU/install.ts:141）。

### 1.2 能 import 什么
- 模块经 `import('/bridge/plugins/<名>/<版本>/<路径>')` 载入（DT/page/assembly.tsx:269）。
- 推：裸说明符（`react`、`@omne-harness/*`）解析不了——页面 `index.html` 没有 import map（只有 theme-boot.js 与 main.tsx 两个 script）；包内相对导入可用（同一前缀）。第三方库要自己打进包里，并把它对 `react` 的依赖指到交进来的 `React`。需要 react-dom 的库（推：Excalidraw）要么自带一套 React+ReactDOM 挂到自己的 div 里，要么让自带的 react-dom 用宿主的 React（版本要对）。

### 1.3 能带什么、有多大
- 许带后缀：`.js .css .json .wasm` 与 `.png .jpg .webp .avif .svg`（PP/package.ts:4、:6、:108）。**不许 `.woff/.woff2/.ttf`，不许 `.html/.txt/.mjs`**（目录成员内除外，而客户端没有目录成员）。字体只能内联成 `data:`（`font-src 'self' https: data:`，DT/shared/page-policy.ts）或取外网 https。
- 大小：包不设上限（文件数、单文件、整包，packages/plugin/plugin-host-local/src/category.ts:66-68 为 `MAX_SAFE_INTEGER`）；`plugin.json` ≤1 MiB（packages/plugin/SPEC.md「作为资产类别」）。图 >2 MiB 只给建议。取文件按 720000 字节分段（DT/forwarding/plugin-files.ts:36），答复长期缓存 `immutable`（DT/forwarding/app.ts:353）。大 vendored bundle 没有门槛。
- WebAssembly：可以。CSP `script-src 'self' 'wasm-unsafe-eval'`（DT/shared/page-policy.ts:5）；发布时核 wasm 魔数。
- Worker：可以从包内文件起同源 worker（用例 apps/desktop/e2e/plugin-wasm.spec.ts:12，夹具 `fixtures/tenant-plugins/wasm-chip`）。推：`blob:` worker 起不来（没有 `worker-src`，回落到 `script-src`，里面没有 `blob:`）；页面里不许 `eval` 与内联脚本。
- CSS：可内联 `<style>`（`style-src 'unsafe-inline'`，推），或经 `files.url`。
- 外网：页面 CSP `connect-src https: wss:`，Plugin 界面代码可直接访问外部（apps/desktop/SPEC.md「窗口」，记为接受的风险）。

### 1.4 隔离页（#2546）
组件 `ui.IsolatedPage`，属性 `{ html, whole?, css?, modules?, label, most?, onMessage?, onFault? }`（DT/page/isolated/isolated-page.tsx:5）。
- 每页一个主机名（`omne-isolated://d-<id>/` 或 `d-<id>.localhost`），外层页 + `sandbox allow-scripts` 里层页；该主机只答三样与应用字体（DT/shared/isolated-page.ts）。
- 里层 CSP（:168）：`script-src 'unsafe-inline' 'unsafe-eval' blob: https:`，`connect-src https: wss:`，无自己的源，无 cookie/存储。推：它取不到 `/bridge/plugins/`，库要由外面 `fetch(files.url(..))` 读成文本经 `modules` 传进去，或走 https CDN。
- 父→里消息只有 `look/module/begin/write/run`；里→父只有 `ready/size/fault/open/send`。`modules` 数组一变整页重载；`html` 只许往后追加，脚本跑过后 html 一变从头画（DT/page/isolated/frame.ts:63 `settle`）。**没有给里面的活脚本推新数据的办法。** 高度随内容、有最大高度（缺省 2400），不是「填满容器」。
- 桌面小组件窗口没有这一项（apps/desktop/SPEC.md「隔离页」末条）。

## 2. 服务端公开键的画法点：端到端；每键多项

### 2.1 现成的对子 `canvas.kinds` + `canvas.element`
1. 服务端点 `canvas.kinds`：`keyed-one`、`keys: 'public'`、`caller {argument:0, field:'subject'}`，一项带 `name/label/summary/reference/admit?`（packages/canvas/canvas-cordis-contract/src/cordis.ts:30）。租户 Plugin 放得上；整个部署放的带锁。
2. 键到客户端：整个部署的键在可用性快照 `points` 里；租户的键在 `access/v1` 读操作 `scoped` 的 `points` 里，变化靠可用性帧里的 `scoped` 计数（packages/access/SPEC.md:248）。客户端装配放成 `connection.server-points`（packages/access/client-assembly/src/protocols-point.ts:55）。
3. 客户端点 `canvas.element`：`defineRenderPoint({ keysFrom: 'canvas.kinds' })`（packages/canvas/canvas-ui/src/points.ts:41）。`canvas-ui` 订阅键变化后重读种类（packages/canvas/canvas-ui/src/module.tsx:20）。
4. 画：`point.draw(shell, key, subject, generic)`（SC/point.ts:191），胜者由 `standingDrawing` 取（:215）。放画法不核键是否存在，先后到达都行。
- 读不到键 ≠ 空：`PointKeys` 是 `any | told | unavailable`（SC/point.ts）。

### 2.2 keyed-list
- 登记表支持四种 `one|list|keyed-one|keyed-list`；`list`/`keyed-list` 按 (键, id) 分组，组内最深作用域胜，同层两份 → 这个 id 冲突（packages/dynamis/SPEC.md:80）。作用域前缀决定可见；`rank` 只有装载方看；带锁的浅层条目挡掉更深的（:76）。
- 客户端的 keyed-list 是 `defineKeyedPoint`（SC/point.ts:89）：附着位置名 `点:键`，宿主 `slot()` **全画**，按 `order,id`（SC/placement.ts:664）。没有现成的「读出几项让人挑一个」的帮手；推：宿主可读 `shell.items('attached')` 按 anchor 滤出，用 `label` 做选择器。
- 现有服务端 keyed-list：`runtime-context.tenant-blocks`、request-context 的一个点。

## 3. 画法抛出时

- 按键画法：落回通用的那份，别的键不受影响（SC/placement.ts `onError`；DT/page/shell/drawn.tsx:17 边界，换画法时重置）。
- 放一列/附着项：只这一项显示「读不出」；浮层项直接不画（DT/page/shell/item.tsx:97 `ItemBoundary`，按 scope+subject 变化重置）。
- 事件处理器抛错：`TenantSpotFrame` 听 window 的 error/unhandledrejection，只在该项交互后 50 ms 内归到它（item.tsx:33）。**异步迟到的错误归不到 Plugin**（推，由 50 ms 窗口）。React 边界接不住异步错。
- 记账：客户端把 trouble 归到 Plugin，经 `report-loaded` 回报（PU/refusals.ts:109）；服务端每租户每份至多 20 条，每条 ≤240 字，进程内（PP/failure.ts:14；packages/plugin/plugin-host-local/src/failure-book.ts:13）。客户端画错不停用 Plugin；服务端代码调用连续失败到限（`guestFailureLimit` 缺省 10）才停（HR/plugin-server/index.ts:73）。

## 4. 客户端读数据

- `client.needs` 写 `协议名/v主版本`，拿到一直在的协议客户端；协议不在时调用当场答不可用（PU/install.ts:301）。
- 能写哪些协议：树上任何挂着的，**没有按 Plugin 的授权或白名单**；代码以当前登录的人行事。桌面第一方协议清单见 DT/shared/protocols.ts:26（23 份，含 workspace、session、media、canvas、drb、tool…）。
- 服务端 Plugin 可用 `access.protocols` 放自己租户的协议（数据写的契约 + handlers，handlers 拿 `(input, {ports})`，只有操作；HR/plugin-access/protocol-form.ts），客户端经 `scoped` 长出客户端（packages/access/SPEC.md:246 起）。
- 租户：代码只能读到文本 `shell.scope.get()`，放进正文 `tenant`；第一次因 `tenant` 是文字发不出时装载器换成 TenantId 重发一次（PU/refusals.ts:50）。观察（`observe`）不经这层改写（refusals.ts 里 `name === 'observe'` 直接返回），推：Plugin 调带 tenant 的观察会发不出去。
- 客户端非协议口：`observe`（DT/page/assembly.tsx:181）、`call`（packages/live/live-ui/src/module.tsx:129），点名 `plugin.ports`（SC/plugin-points.ts:19），Plugin 自己放不上。

## 5. 服务端：`tool.entry-sources` 与各口

### 5.1 工具怎样被调
- 成员：`{point:'tool.entry-sources', key:'<前缀>__', module, export}`；导出返回 `{ tools: { 名: { summary, params(object JSON Schema), effect:'read'|'write', run, resume?, gate?, modalities? } } }`（HR/tool-entry-sources/index.ts:88）。前缀 `^[a-z][a-z0-9]*__$`，**不许连字符与下划线**（packages/tool/tool-contract/src/entry-source.ts:81）。
- `run(input, { ports })`：没有 principal、tenant、session、call id、AbortSignal（宿主一侧 `ToolSourceCall` 有 invocation 与 signal，:31，但不传给客人）。
- 返回 JSON（模型看到 `done <名>\n<json>`）或 `{ content: [blocks] }`；`backgroundAllowed: false`，不给程序调用（guest-entry-source.ts:218）。默认放行关口 `ask`。
- 时限 `guestCallMs` 缺省 30 s（HR/plugin-server/index.ts:72）；执行域内存 256 MiB、桥接 1000 次/64 MiB、空闲 5 分钟收（packages/execution/execution-environment-program/src/guest-modules.ts:27）。超时答「结果未知」，不重跑。
- 调用者绑定：每次调用 `bind(principal)` 开口，返回即关（`closed`）（PP/ports.ts:96）。其他点靠规矩里的 `caller`（PP/judge-member.ts:211）；没写 `caller` 的点口是空的。

### 5.2 口怎样知道调用者的会话
**不知道。** `PortCaller = { principal, tenant, plugin }`。
- `sessions.send`（HR/session-input-sources/port.ts:227）：`session` 由调用者在实参里给；source 必须以自己的 Plugin 名开头；Session 判这个主体能不能。
- `intake.give`（HR/live/intake-port.ts:68）：`session` 同样是实参；用 `principal` 换账号，核 source 是这份 Plugin 放的。
- `settings.read`（HR/governance/settings-port.ts:75）：只读自己声明的项，按 `caller.plugin` 认。
- `storage`（HR/plugin-storage/port.ts:134）：按租户+Plugin；KV 与字节（一次读至多 4 MiB，list 至多 1000）。
- `points`（plugin-storage/points.ts:78）、`outbound`（plugin-outbound/port.ts:96）、`web`（tool-bindings/web-port.ts:65）、`notifications`（plugin-notification/port.ts:79）。
- 口只过纯数据（null/bool/有限数/字符串/数组/普通对象），没有字节类型也没有函数（PP/ports.ts）。

## 6. 从 Plugin 放 `runtime-context.tenant-blocks`
- 点：`keyed-list`，键是块名，`caller` 无（口为空），按租户读，部署层带锁（packages/context/runtime-context-cordis-contract/src/cordis.ts:132）。
- 两种写法（HR/plugin-storage/block-form.ts:108）：纯数据 `{summary, from}`，键 `<plugin>.<name>`，值取自己 storage 的 `from`（:40，`required: true`、`volatility: 'per-read'`、consumers coordinator/tool/extension）；或代码交 `{kind:'block', block}` / `{kind:'need', binding}`。代码块的 schema 由宿主替换为任意值。
- `supply` 只拿租户作用域：**没有会话、工作区维度**。
- 未查：这块是否真进模型请求（取决于读者侧的 need/渲染）；点的 `trial` 说「下一次 run 在上下文里」。

## 7. 装上到首次使用，免重启
- 发布为资产即「装着」；`heldPlugins` 现推，没有第二处记录。
- 服务端：`followTenants` 订阅资产变化，变了就重读并收敛（HR/plugin-server/following.ts:22）。工具条目是现算视图，下一次 Tools search 可见；块下一次读可见。
- 客户端：`plugin/v1` 观察 `observe-wanted` 发帧 → `list-wanted` → 取文件装载（packages/plugin/SPEC.md:225 起）。Plugin 的新协议：可用性帧 `scoped` 变 → 读 `scoped`。服务端公开键：快照 `points` / `scoped.points` → `connection.server-points`。需要的协议后到也行（客户端是常在代理）。
- 换版：新一代备好后一步换上；缺点/缺口 → `waiting`，出现即重装。回报经 `report-loaded`，agent 用 `OmneExtensionPoints` 读得到。
- 开发目录（`devDirectory`）只是 `plugin-access` 行的来源（packages/plugin/SPEC.md:246）；推：服务端装载方只跟资产持有的（`plugin-server` 用 `heldPlugins`），所以**开发目录里的服务端成员不会装**。

## 8. 声明形状语言
`Shape`（packages/common/shape/src/shape.ts:4）：叶子 `text|number|integer|boolean|null|json`；`pattern`（正则+说明）；`literal`（值列表）；`object`（字段可 `optional`、`since`）；`record`（任意键，可约束键形状）；`array`（`nonempty`、`max`）；`one-of`（任一匹配即过，不带判别字段）；`function`（入参与返回）；`opaque`（不核）。
- 表达不了：数值范围、字符串长度（只能借 pattern）、元组、递归/引用、交叉、判别联合的精确报错。
- `object` 是严格的：多一个字段即不合（packages/common/shape/src/check.ts:100）。`function` 只核是函数。
- 数据成员只能是 JSON；文件用字符串里的 `file(路径)` 指（PP/package.ts `fileRefs`），只有走专门写法的点会给地址。
- 数据型点的项要是对象且带规矩声明的字段（PP/judge-member.ts `itemFault`）；代码交回的经 `guestItem` 包函数（:258）。
- Plugin 可声明自己的服务端点（`dynamis.points` 数据成员，只收数据，经口 `points` 读）；客户端点不开给 Plugin 声明（packages/plugin/SPEC.md「Plugin 声明的点」）。

## 9. 现有第一方客户端点
- `session.side`：放一列（`definePoint`），subject 只有 `{ session }`（packages/session/session-ui/src/points.ts:32、:15）。每个会话都显示这页签（没有按工作区条件出现的声明，推）；另有 `session.agent-side` 按 agent 定义名分键。
- `session.tool-call`：按键画法，键是工具入口名（points.ts:249）；`session.block-render`：按内容块种类（:205），`file` 块可在此换画法；`session.file-name`：只改预览页签标题。
- `shell.pages`：放一列，一项 `{ id, title, order, icon, group?, badge?, render }`（SC/slots.ts:33）。
- `shell.expand` 不是点：是 `shell.say-phrase` 上自带的一个键（SC/change.ts:332）。
- **没有「按文件类型预览」的点**：查 `defineRenderPoint` 全部声明，media-ui 一个也没有（有的：assets×4、canvas×4、release-detail、session×4、notification×2、tool、usage×2）。预览页签由 media-ui 内建。
- `plugin.ports` 两侧同名不同树，规矩都 `scopes` 关（Plugin 放不上）。

## 10. 装 Plugin 的 e2e 夹具
- 位置：`apps/desktop/e2e/`，夹具 `fixtures/tenant-plugins/<名>/`（desk-clock、desk-extras、desk-notes、reading-shelf、tool-kit、wasm-chip、watch-chip 等），皮肤在 `fixtures/skins/`。
- 走资产发布（两侧都装）：`assetsOf(server, name)` + `publish(assets, tenant, 'plugin', '<名>', dir?)`（apps/desktop/e2e/tenant-publish.ts:35，begin/append/commit 上传）。
- 走开发目录：`test.use({ pluginsFrom })`（apps/desktop/e2e/desktop.ts:532），见 desk-skin.spec.ts。
- 栈：真服务端 + 替身模型网关，按消息里的标记出工具调用（如 `SHOW_EXTENSION_MARKER`，desktop.ts:42）；要让 agent 调新工具得加标记。
- 跑法：`pnpm run build:test` 后 `pnpm run test:e2e`（apps/desktop/SPEC.md「端到端用例」）；不进测试分层；Linux 要 xvfb（推）。
- 另有范例通道：点 `plugin.exemplars`（HR/plugin-storage/exemplar.ts 的 `notes-board` 是一份含页面、点、设置、块、协议的完整样例）。

## 11. 查了没找到
按文件类型的预览拓展点；读工作区文件的客户端协议与服务端口；工具/口的会话上下文；画法冲突时的人工选择；按工作区/目录条件出现的页签；向隔离页里推数据的消息；Plugin 包里带字体文件的途径。
