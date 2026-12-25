# 桌面操作：真机上证过的、走不通的、还没证的

写给接手的会话。凡写「证过」，后面都有怎样证的；写「没证」就是没有证据，不要当成已经成立。日期都是 2026 年 12 月，系统是 macOS 26 系（Darwin 25.5），Apple 芯片，外接两块屏。换机器、换系统版本之后，用到系统内部接口的几条要重新证一遍：一条命令，见「怎样复跑」。

## 一、不变式，和它在系统里怎样兑现

人有人的键盘、鼠标、剪贴板和眼前的屏；agent 用 agent 的；几个 agent 各用各的。没有例外，占了再还也算占。开发和测试同样受它约束。

| 分开的是 | 靠什么 | 证据 |
| --- | --- | --- |
| 键盘与鼠标 | 每个会话一个私有事件源，事件按进程与窗口号定向送出；人的指针、按着的键从不参与 | 几个会话同时按着不同修饰键打字，逐字相符 |
| 眼前的屏 | 一块虚拟屏，全部 agent 合用；人的几块真屏上都看不见 | 旁观程序独立计数，露脸 0 毫秒 |
| 写字 | 原生框、WebKit、Chromium 的普通框：焦点放进框、写值、离开，一个键不发。Chromium 的富文本框发键 | 七种控件；`real-keyless` |
| 剪贴板 | 不读不写。复制、剪切一类命令不做 | 用例 |

共用的是同一个系统用户的文件、账号、应用、钥匙串。单开系统账户的路否了：文件权限、账号、应用数据全都分家。

## 二、一个应用从起到走

一条与应用无关的规则，代码里没有任何应用的名字：

1. 应用有窗口露在人的任何一块屏上：就地做，只用证实过不占座的做法；不藏它，不挪它。被别的窗口盖着也算露着；菜单栏图标不算。
2. 没有：藏着起，划进 agent 屏的桌面，再现身。放手后先藏，划回人的桌面，窗口摆回原位。

几处关键的系统行为，都是试出来的：

- **划桌面。** `SLSProcessAssignToSpace(连接, 进程, 桌面号)`：别的进程也能调，不要特权。已有的窗当场换过去，之后新开的窗、询问框、打开面板直接生在那边，坐标自动换算。它要在应用连上窗口服务之后才生效，所以进程一露头就每 2 毫秒指定一次，直到应用起好。撤销只能指定回人的桌面号；传 0、传最大数、先指定「全部」再传 0，都无效。
- **虚拟屏。** `CGVirtualDisplay`，身份固定，系统因此记得它摆在哪。一个身份第一次出现时会挤动人的显示布局一下，当场摆回；第二次起不动。没有应用在上面 20 秒后撤掉。
- **盖住也照画。** `SLSPackagesEnableWindowOcclusionNotifications(连接, 窗口, 开关, 原先的值)`：不让应用知道自己被盖住，网页引擎就不会停画。放回时照原样恢复。
- **当前窗口。** 一个应用里只有当前窗口接得到字。两个 agent 同用一个应用时，写之前先把自己那扇设成当前。同一个应用里，每一批动作都一批接一批轮流来，敲不敲键都一样。
- **截藏着的、被盖住的窗口。** `SLSHWCaptureWindowList` 截得到，而且是新画面。
- **归还前台。** `_SLPSSetFrontProcessWithOptions(进程, 0, 0x600)` 只换前台、不动窗口叠放，每次都走它；0.3 秒内又被抢，另外再走 `NSRunningApplication.activate`。后一条系统会拒，单靠它，前台就留在应用那里了。
- **放手的次序。** 应用说自己藏好了的那一刻，窗口还没从屏上消失。等窗口真的没了再划回人的桌面，否则人的屏上会闪 4 到 14 毫秒。
- **摆在哪儿。** 只看此刻屏上有哪些窗，挑挡得最少的一处。试过按「第几次挪」往下错开，用久了全挤到右下角。
- **网页内核自己也算遮挡。** 同一个应用的窗口整扇压着另一扇，它自己就停画下面那扇，与系统发不发通知无关。所以被同伴压住的要挪开。
- **不抬窗。** `AXRaise` 会换掉应用的当前窗口，别人正写着的字会落进被抬的那扇。
- **打开文件何时算完。** 新文稿的窗口晚一会儿才出来，一出来就是当前窗口。所以窗口出来之前，应用的队伍不让给别人。
- **藏着起时不建窗口的应用**（例如 Grapher）：上屏后等 0.4 秒还没有窗，就请系统再打开它一次，不带到前台。

## 三、应用自己抢前台

系统拦不住一个应用调 `activate(ignoringOtherApps:)`。旁观程序量到前台被占 6 到 11 毫秒，随即还回。这几毫秒里人的键怎么办：

- 在 agent 用着的应用的**进程**上挂按进程的键盘监听（`CGEvent.tapCreateForPid`）。来源是键盘本身的键截下，转给人正在用的应用；助手自己发的键来源不同，照常通过。人自己的键路上什么也不装。
- 隐形窗口上证过：没有岗时，人的键混进 agent 的字里；有岗时两边逐字分清（`real-key-guard`）。
- 有岗、五十毫秒之内还成的，不算碰到，这种做法接着用。没有岗的、赖着不走的、一秒之内一再来抢的，照旧停用。

- 上屏也证过（`real-fronted`）：代人的程序打 52 个字母，中间夹着按 Shift、点自己的窗口，另一个应用反复抢前台。没有岗，丢 27 个；有岗，被抢 9 次，一个不丢。
- 拼音打到一半、还没上屏时被抢：没上屏的那一段原样留着，接着选字，选得出来。
- **怎样分清是人自己切过去的，还是应用自己抢的。** 人干活时一直在点、在按 Shift，拿「刚点过、刚按过修饰键」当依据，会把抢来的当成人切的。人到得了 agent 屏上应用的路只有几条：点程序坞里它的图标，Command 加 Tab，聚焦搜索里按回车。只认这几条。起动应用因此也不必等人停手。

## 四、试过，走不通，别再试

| 想法 | 结果 |
| --- | --- |
| 打开事件里带屏幕号（`disp`） | 应用收到了，不理 |
| `-NSFirstActivationPreventionDuration` | 不起作用 |
| 启动参数 `-NSUseActiveDisplayForMainScreen NO` | 只对原生应用有效；划桌面之后不需要，已撤掉 |
| 从外面挪别人的窗口、改透明度、移出排列（`SLSMoveWindow` 一类） | 不生效 |
| 从外面改应用类型 | 不生效 |
| 起成「不进前台」的类型（`_kLSOpenOptionUIElementLaunchKey`） | 能起，但从此没有程序坞图标与菜单栏，人没法接着用 |
| 冻住应用再藏它的窗 | 藏窗是应用自己动手，冻住就不走 |
| 自建桌面空间放别人的窗口 | 普通接口不生效 |
| 只说「你是当前窗口」、不说「你是活跃应用」 | 键行，点按、双击、选行、下拉都不行：不活跃的应用把第一下当唤醒 |
| 整个应用藏着干活 | 写、按、选、滚动条、普通菜单命令行；点按、滚轮、要当前窗口的命令不行 |
| 窗口挪到所有屏幕之外 | 系统总留约 40 点宽在屏上 |
| 把移动事件直接塞给应用来「悬停」 | 应用收得到，跟踪区不理：它等的是窗口服务发的进入事件，带应用内存里的编号 |
| 往 Chromium 富文本写值 | 读回一致，网页其实没收到，格式还被抹掉 |
| 带文件起动时要求隐藏 | 打开文档那一刻系统会让它现身，与怎样递文件无关。所以先空着起、先上屏，再交文件 |

## 五、真实应用上的结果

- 起到收露脸 0 毫秒：系统信息、计算器、词典、国际象棋、时钟、字体册、Grapher、股市、数码测色计、ColorSync、地图、Numbers、活动监视器、控制台、文本编辑（空着起、带文件起）；自造的两个难缠应用：独立询问框、打开面板、屏幕正中的新窗、网页内核壳。人的窗口零变动。
- 三个应用同时、两个 agent 同用文本编辑、人在侧栏画面里接管改字存盘：全对。
- 八个 agent 同时，四个同用文本编辑各存五遍：20 次全对；算数、查词全对。

2026-12-25 晚的最后一趟 `own-screen`：五支全过。八个 agent 二十次存盘全对；抢过前台的应用接着能用；人点开屏上的应用，窗口归人、agent 停手；助手被杀，约 0.9 秒内窗口收走。`real-own-work` 单独连跑六趟全过。侧栏走查 `tools/look.sh walk` 十六样都过过；其中「人的前台没换」那一样，走查时有人在用机器、自己切了窗口，会误报红。

## 六、还没证的

1. 真有人坐着照常用时，连续干一小时。眼下的「人」都是程序代的，或者人不在场。
2. 开着三块以上的真屏、人中途插拔显示器、人全屏着一个应用。
3. 活画面连看一小时，内存涨多少。
4. 系统的整屏截图快捷键会不会多出一张 agent 屏的图。omne 自己的整屏截图已经不列这块屏。
5. 活画面只取那一扇窗，弹出的菜单、下拉、补全列表是另外的窗，画面里看不见。没试过的方向：应用在 agent 屏上时，改用「按显示器、只含点名的几扇窗」的过滤器，把同一个进程新冒出来的浮层并进那一扇的画面；别的 agent 的窗不在点名里，叠着也不会入画。
6. 右键菜单、展开的菜单、悬停才出现的按钮、带格式的粘贴、跨窗口拖放：现在一律答做不到。

第 6 条有一个没试过的方向：菜单一展开就把键盘拿走，这是当初不做的原因。agent 屏上的应用现在有岗护着人的键，拿走键盘的害处多半已经没有，所以先试「在 agent 屏上展开菜单，人同时打字，一个字不丢」。悬停可以先看控件有没有 `AXShowAlternateUI`，多数悬停才出现的按钮一直在控件树里，能直接按。

## 七、别家怎么做，查到的

- [cua #5005](https://github.com/trycua/cua/pull/5005)：原生的悬停事件从外面拼不出来，与我们查到的一致。
- [cua #4943](https://github.com/trycua/cua/pull/4943)：展开菜单时按进程监听，收到「失去键盘」就用 `SLPSReleaseKeyFocusWithID` 放回，菜单照样开着；它量的丢键从 3 至 65 降到 0。
- [cua #8998](https://github.com/trycua/cua/issues/8998)：每个会话自己的一份剪贴板，只管纯字；富文本没人解。
- [open-codex-computer-use #65](https://github.com/iFurySt/open-codex-computer-use/pull/65)：盖住照画与截图用的是同样的系统接口。只取了接口事实，没有抄代码。
- [agent-workspace-macos](https://github.com/agent-sh/agent-workspace-macos)：虚拟屏，新窗先露 75 到 400 毫秒再挪走。
- [swarm-cursors](https://github.com/DhvanilPatel/swarm-cursors)：没有写许可，只借想法。

## 八、怎样复跑

在 `packages/computer/computer-testbed`：

1. 先编助手，再编测试台：`packages/computer/computer-helper` 下 `node scripts/build.ts --trial`（新机器头一次加 `--first-here`，只这一次）；`packages/computer/computer-testbed` 下 `node scripts/build.ts`，只要上屏那几支就加 `--own-screen`。
2. 系统许可：「辅助功能」与「录屏与系统录音」，给 OMNE Trial Helper，也给起测试的终端。只能由人点，点一次就够。
3. 不占屏的：`packages/computer/computer-host-local` 下 `OMNE_TESTBED_SCREEN=1 pnpm exec vitest run --mode slow --typecheck.enabled=false tests/real-steps.spec.ts tests/real-keyless.spec.ts tests/real-picture.spec.ts tests/real-key-guard.spec.ts -t "brings what|nobody|takes the presses|writing in"`。
4. 上屏的：`computer-testbed` 下 `pnpm run own-screen`。它等键鼠停满三分钟才起，约三分钟跑完，有人一动手当场收。没人在场的机器上写 `pnpm run own-screen --calm 5`。

隐形窗口证不了的：真实应用、菜单、前台真的被抢、露不露脸。这几样只有上屏那几支能证。

5. 整个 omne 起起来、不花模型的钱：材料分支 `tools/look.sh walk`（从侧栏走一遍并录下来）、`live`（量帧率与切换）、`hour`（连看一小时量内存）。升级演练：`tools/rehearse.sh <旧检出> <新检出>`。

## 九、起点上本来就红的，对照时减掉

不是这条线带来的，都在动工之前的提交上复现过或早有登记：

- `apps/harness-server/tests/rows/` 慢层：`agent-host/index`、`agent-host/swap-release`、`asset-categories/every-category-release`、`assets-access/asset-portraits`、`assets-access/assets`（两条）、`calendar-access/release`、`drb-resources/keep-release`、`dispatch/release-workflow`、`dispatch/release-workflow-definition`、`dispatch/release-workflow-interrupt`。
- 只在 Linux 容器里红、与环境有关：`tools/test-runner` 的 `python-legacy-check` 三条；`rows/model/profiles`；`rows/telemetry/row` 的 M4；`rows/tool-runtime/composition` 三条。容器里 `uv` 的版本高于仓库要求时，`check:docs` 也会红。

## 十、圈外发现，没有动

- `packages/media/media-ui/tests/attachment-tray.spec.ts`「文字多到另存时只说转出来了」靠固定等几拍，机器忙时偶尔红；单独跑过。
- 建一个会话的那次提交，体积已占上限约 87%，再加会话块之前先量。
- `docs/architecture` 里讲单机的那一页，第 74 行与会话规格里「系统告知」的说法不一致。
- 机器很忙时，发行树起一轮要等一两分钟。
- 评测数据仓库里，这个课题的 `items.ts` 第 51 行选路里还留着「借」，借的路已经取消，用之前改掉。
- 几次升级演练会在系统钥匙串里各留一条没人用的条目，名字是「omne-harness secret vault」；正在用的那条同名，别误删。
