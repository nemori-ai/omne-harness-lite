> 并发怎样想：第 6 程的底料。写于 2026-12-22，早于「各用各的键鼠」那条不变式；文中向人借座位、排队等座位的部分已作废，以 packages/computer/SPEC.md 为准。

# 多个 agent 与人在同一台 Mac、同一个登录会话里同时操作应用

核查基准：本仓库 `42ee7aae9a`（工作树头，2026-12-22）；cua-driver `trycua/cua@36ca2582`（2026-12-22）；DeepSeek Harness `9e7a0955`（2026-12-17）；macOS SDK 头文件取自本机命令行工具。
没有做任何实机动作：没有截屏、发事件、启动应用、读剪贴板。两个小模型用 TLC 1.7.4 跑过，状态数都在一千以内。

每条结论后面写它的来历：「读到」是读源码或文档，「算出」是跑模型或脚本，「推断」是从前两样推出来的，「未核」是凭记忆。

## 先说结论

1. **能并行，但并行的单位是「应用进程」，不是窗口，也不是整台机器。** 键盘事件落到哪个窗口，由目标应用自己的关键窗口（key window）决定，每个进程一个。两个 agent 在同一应用的两个窗口里各锁各的窗口，仍会写错窗口。按应用进程占，写错窗口的反例消失。（读到 + 算出）
2. **现在公开源码的两家都没有真正并行。** cua-driver 在 macOS 上的所有原生动作共用一条整进程的通道；DeepSeek Harness 的共享助手连读结构和截图都排同一个队。它们的「多个指针」是交替执行。Claude Code 干脆同一时刻只许一个会话用。所以「不同应用真并行、读不排队」就是可以超过它们的地方，前提是实机证实。（读到）
3. **占用要分成两种，不能合成一把锁。** 一种是「这个窗口归哪个会话」，寿命是一段工作，冲突时当场拒绝。另一种是「现在轮到谁往这个应用里发输入」，寿命是一批动作，冲突时排队。等待只发生在第二种上，拿着它的一方从不等第一种，所以不会死锁。（推断，论证见第 2 节）
4. **后台键盘输入挡不住一种情形：事件已发、应用还没取走，人正好切进这个应用。** 发送前核对再严也有这个缝。模型给出一条 6 个状态的反例。按界面元素直接设值没有这个缝，但它不进应用的编辑记录，TextEdit 会因此不保存。所以两条路都要有，并且要知道各自的代价。（算出 + 读到）
5. **前台模式要做成「人把座位借出来」，不是一个开关。** 整机只有一个座位，借出期间多个 agent 按批轮流；人一动键鼠就让，一键全部收回；「已还给你」只在按键全部松开、剪贴板放回之后才说。（推断，模型守住了这几条）
6. **持有者应当是系统单元，不是租户单元。** 桌面归登录会话，不归租户。现有的系统单元、跨进程问答、三种「没拿到」的答复可以直接用。缺的是：整机锁（系统单元只管一份状态目录）、排队与撤回、排空的证据、以及持有者倒下之后窗口归属怎样认回。（读到 + 推断）
7. **现有浏览器的绊线会被误触，而且后果是整机停用。** agent 浏览器执行动作期间，剪贴板的变更计数只要变了，不管是谁改的，就停掉浏览器并写整机标记，直到服务端重启。人在这几秒里按一次 Cmd+C 就会触发；Computer 工具借一次剪贴板也会触发。上 Computer 之前必须先解决归因。（读到）

## 1　资源拆解：哪些只有一份

### 1.1 每样状态有几份

| 范围 | 状态 | 依据 |
| --- | --- | --- |
| 登录会话一份 | 前台应用、键盘去向（key focus）、窗口叠放次序、当前桌面空间 | cua 用 `SLPSStealKeyFocusReturningID` 等接口读写它们，偷焦点的编号来自「一个整会话的计数器」（`platform-macos/src/key_focus_guard.rs:4-42`）。读到 |
| 登录会话一份 | 系统指针的位置 | `CGWarpMouseCursorPosition` 只有一个。读到 |
| 登录会话一份 | 鼠标键与修饰键此刻是否按着 | `NSEvent.pressedMouseButtons` 与 `modifierFlags` 的头文件写明「返回设备状态与合成事件合并后的此刻状态」（`NSEvent.h:525-529`）。往进程里定向投递的按下不改变它（`input/electron_drag.rs:6-20`）。读到 |
| 登录会话一份 | 系统剪贴板、系统拖放会话 | `NSPasteboard.generalPasteboard` 是类属性，有单调的 `changeCount`，没有写入者身份（`NSPasteboard.h:159-178`）。读到 |
| 登录会话一份 | 安全输入模式（某应用的密码框得到焦点时打开） | `EnableSecureEventInput` 的头文件：键盘输入只去有焦点的应用，计数归零才关。读到 |
| 登录会话一份，可设成随文档切换 | 当前输入法 | `TISSelectInputSource` 是全局选择。系统设置里「自动切换到文稿的输入法」会让它随文档变。后半句未核 |
| 每个应用进程一份 | 应用自己认为自己是否在前台（`NSApp.active`）、关键窗口与主窗口、第一响应者 | `NSApplication.h:201-203`。cua 证明这个「自以为」可以单独改，不动系统前台（`input/appkit_activation.rs:1-22`）。读到 |
| 每个应用进程一份 | 菜单栏的开合、应用级模态框、查找面板、偏好设置窗口、「最近打开」、上次保存的目录 | 模态与面板由应用决定。推断 |
| 每个应用进程一份 | 主线程。辅助功能的读写都要它应答，它卡住时读也卡住 | `AXUIElementSetMessagingTimeout` 存在就是为此；cua 把检查的超时压到 0.25 秒以免被默认 6 秒拖住（`fast_path_guard.rs:44-46`）。读到 + 推断 |
| 每个窗口一份 | 位置、叠放、表单式对话框（sheet）、滚动位置、文档与它的撤销栈 | 推断（AppKit 文档模型） |
| 每个控件一份 | 值、选区、输入法正在组字的那一段 | 推断 |
| 桌面之外 | 文件、网站上的记录、账号里的对象 | 桌面这一层看不到它们的身份与版本。推断 |

研究包把「修饰键」归成一条全局通道，不够细。实际有三层：硬件层的按键状态、每条事件自带的标志、应用按 `NSEvent` 记的最近标志。cua 踩过一个坑：事件从硬件状态源造出来会带上人正按着的键，人按着 Control 时，后台单击变成右键菜单（`input/mouse.rs:117-124`）。所以**定向投递的每条事件都要写死自己的修饰标志**，写了之后不同应用之间才互不影响。

### 1.2 每种投递手段读写哪几份

「读」是动作做完之前必须保持不变的，「写」是可能被它改变的。

| 手段 | 读 | 写 | 说明与依据 |
| --- | --- | --- | --- |
| 读界面结构 | 窗口、控件 | 无 | 占目标应用的主线程 |
| 截一个窗口 | 窗口 | 无 | 被遮挡也能取；与主线程无关 |
| 按元素设值、插入文字 | 控件 | 控件、窗口 | 不看关键窗口。**不登记撤销、文档不标记为已改**，TextEdit 随后不自动保存，关闭时盘上仍是旧内容（cua `document_edit.rs:4-19`，读到）。cua 的补救是再发一个空格加退格，那就又成了按键 |
| 按元素按下（AXPress） | 窗口、控件 | 控件、窗口，可能弹应用级模态框 | 点「删除」可能弹出确认框，影响同应用别的窗口 |
| 往进程里投递点击 | 窗口、应用的关键窗口 | 同左 | 带窗口号，不动真指针。发之前要把目标窗口设成应用内的关键窗口（`mouse.rs:657-679`） |
| 往进程里投递按键 | 应用的关键窗口、第一响应者 | 同左 | 事件不带「给哪个窗口」的有效约束。cua 的规矩是先证明目标是关键窗口，证明不了就拒绝，因为「落进兄弟窗口不安全」（`skylight.rs:97-134`） |
| 按元素选菜单项 | 应用的关键窗口 | 应用菜单、窗口 | 菜单命令作用在关键窗口上 |
| 后台拖动 | 窗口、关键窗口、**整机的按键状态** | 窗口，可能开整机的拖放会话 | Chromium 用整机按键状态判断是否还按着（`electron_drag.rs:3-20`） |
| 后台弹出菜单（弹出按钮、右键） | 窗口 | **整机的键盘去向与叠放** | 不激活也会偷走键盘，并把窗口抬到人的窗口上面一两帧（`key_focus_guard.rs:4-29`、`menu_raise.rs:4-24`）。这是后台模式里最容易打扰人的一类 |
| 借剪贴板再粘贴 | 剪贴板、关键窗口 | 同左 | 「只在还是我写的时候才放回」是先比再写，系统没有原子的比较并写入（DSH `ClipboardPaste.swift:46-105`，读到；没有原子操作是推断） |
| 不激活地起应用 | 叠放 | 应用进程表；应用可能自己激活自己 | Chrome、Electron、Safari、计算器都会自己激活（`focus_steal.rs:9-16`，读到） |
| 前台真键鼠 | 整机全部输入状态 | 整机全部输入状态 | 前台模式 |

### 1.3 两个动作能不能同时做

规则：一方的「写」与另一方的「读」或「写」有交集，就不能同时做。用脚本按上表逐对算出，结果归成三张小表。人也当作一个参与者：人在操作时，读写整机全部输入状态加上他所在的应用。

**目标在不同应用里：**

| | 读结构、截窗口 | 按元素设值或按下、定向点击、定向按键、菜单项 | 后台拖动 | 后台弹出菜单 | 借剪贴板 | 起应用 | 前台真键鼠 | 人在别的应用里操作 |
| --- | --- | --- | --- | --- | --- | --- | --- | --- |
| 读结构、截窗口 | 可 | 可 | 可 | 可 | 可 | 可 | 可 | 可 |
| 按元素、定向点击与按键、菜单项 | 可 | **可** | 可 | 可 | 可 | 可 | 可 | **可** |
| 后台拖动 | 可 | 可 | 否 | 可 | 可 | 可 | 否 | 否 |
| 后台弹出菜单 | 可 | 可 | 可 | 否 | 可 | 否 | 否 | 否 |
| 借剪贴板 | 可 | 可 | 可 | 可 | 否 | 可 | 可，除非前台那边也复制 | 否 |
| 起应用 | 可 | 可 | 可 | 否 | 可 | 否 | 否 | 否 |
| 前台真键鼠 | 可 | 可 | 否 | 否 | 同上 | 否 | 否 | 否 |

**目标在同一应用的不同窗口：** 读和截图与一切都可以同时。按元素设值与一切都可以同时。其余任意两样都不可以，只有「按元素按下」与「弹出菜单」「起应用」在表面上不冲突，但它可能弹模态框，按不可以办。

**目标是同一窗口：** 写与写一律不可以。读与写同时做不会出错，但读到的可能是做到一半的样子，所以要在读到的结果上标明「这期间别人动过」。

三点要注意：

- 「人在别的应用里」与后台拖动冲突，是因为人按下或松开鼠标会改变整机按键状态。cua 对 Electron 改走应用自己的调试口来绕开它；没有这条路时只能等人停手，或拒绝。
- 「不同应用」按进程算，不按图标算。同一个应用开两个进程时，窗口互不影响，但偏好设置、最近打开、账号仍是一份。
- 这张表假定每种手段的写集就是上面列的。应用自己可以做任何事，例如点一个按钮之后激活自己。所以动作之后还要看一次前台与叠放有没有变，变了就记下来，这个应用的这种手段不再在后台用。

## 2　占用：按什么占，占多久

### 2.1 现成的做法各是什么

| 产品 | 并发怎样做 | 依据 |
| --- | --- | --- |
| cua-driver | 一条整进程的桌面通道。「哪个工具能不走这条通道」要由实现自己声明，全仓只有 Linux 的拖动声明了，**macOS 没有一个**，所以所有后台动作都排队。同进程的第二个 `type_text` 当场拒绝 `input_busy`。上一个调用结束而它的工作线程还没停时，后来的至多等 12 秒。先拿进程通道、最后拿桌面通道，且从不等进程通道，以此避免死锁。读不排队 | `cua-driver-core/src/tool.rs:78-219, 1228-1237, 3767-3790`；`platform-linux/src/tools/drag.rs:195-206`。读到 |
| cua-driver 的说法 | HTTP 入口的注释说不同连接「真正并行」 | `cua-driver/src/mcp_http.rs:8-16`。与上一行的通道对照，成立的只有读和浏览器工具。读到 + 推断 |
| DeepSeek Harness | 同机共用一个助手进程，一个整进程的槽，先来先得。**读结构和截图也要这个槽**。等不到答 `DESKTOP_QUEUE_TIMEOUT`，写明没有做。另有每个应用一把跨进程文件锁。按着的键记在一本账里，连接断了按相反次序松开。一个 agent 动过的窗口，另一个 agent 下次请求前会收到提醒。拿着应用对象不等于占住它 | `RequestScheduler.swift:1-100`、`RequestCoordinator.swift:155-182`、`HeldInputs.swift`、`cua/src/permission-store.ts:90-99`、`cua-macos/README.md:90,156,316`。读到 |
| Claude Code | 「同一时刻只有一个会话能用你的电脑。」第一个动作时拿锁，会话退出才放，不是任务做完就放。持锁进程死了自动释放 | [官方文档](https://code.claude.com/docs/en/computer-use)，2026-12-22 取。读到 |
| Aside | 「每个任务用自己的光标和动作队列。」「在 Aside 正用着的应用里打字会让 agent 暂停，先读你的改动再继续。」没有写两个任务用同一个应用会怎样 | [帮助页](https://docs.aside.com/help/computer-use)，2026-12-22 取。读到 |
| Codex | 官方文档只说 macOS 上可以在后台做、你同时做别的。没有写多个任务同时做，也没有写同应用冲突。「多个 agent 并行」只见于发布时的媒体报道 | [官方文档](https://learn.chatgpt.com/docs/computer-use)，2026-12-22 取。读到 |

研究包 07 第 2 节只提到 cua 的焦点仲裁与样例，没有指出整进程通道这件事。它把 cua 的样例当「多应用对照」，读者会以为四路真并行。

### 2.2 建议的两种占用

**窗口归属。** 一个窗口归一个会话的作用域，和浏览器标签同一个结构。agent 自己开的窗口自动归它；人已经开着的窗口，在会话第一次要写时登记归属。

- 寿命：一段工作。会话放手、作用域释放、工作被撤回、窗口关掉，或闲置超时且没有在做的动作时结束。
- 别人的写：当场拒绝，不等。同一租户的写明是哪个会话拿着，别的租户只答「有人在用」。
- 别人的读：照常。读权限另判。结果上带一个应用的动作序号；这期间别的会话动过就写明。
- 只有一个窗口的应用（系统设置、多数聊天软件），窗口归属事实上就是应用归属，不用另立规则。
- 应用级的动作（退出应用、关掉全部窗口、改偏好设置）要求这个应用里没有别的会话的窗口。

**应用的输入轮次。** 一个应用进程同一时刻只有一批动作在往里发输入。

- 粒度：应用进程，身份是进程号加启动时刻。进程号会被复用，单用它会打到别人。
- 寿命：一次调用里的一批步骤。从「设关键窗口」到「最后一个键松开」必须连着。**模型在想的时候不占。** 下一批开始时重新核对窗口、关键窗口、模态框和界面引用。
- 例外：这一批做完，应用停在一个由它引起的应用级模态框上。这时轮次留给它，同应用别的会话得到「应用停在另一个会话的对话框上」。要有上限，到点把对话框是什么告诉两边，由窗口的主人处理。不替它取消，因为取消也是写。
- 不需要轮次的手段：读结构、截窗口、按元素设值。它们不看关键窗口。

**整机座位。** 只有这几样要它：前台真键鼠、后台弹菜单且窗口被盖着、借剪贴板、起应用、没有别的路的拖动。后四样在后台模式里只占到那一下做完，并且要先等人停手；等不到就答「人在忙，没有做」。cua 的阈值是键鼠安静 3 秒、指针安静 0.5 秒、至多等 8 秒，并且自己写明 3 秒是惯例不是量出来的（`user_activity.rs:32-70`）。

**先后次序**：先应用轮次，后整机座位。跨两个应用的拖动只占座位，不占两个应用轮次。

**为什么不会死锁**：等待只有两种，等应用轮次、等整机座位。等座位的可能拿着一个应用轮次；拿着座位的不再等任何东西。归属冲突从不等待。所以等待关系里没有环。模型在想、等人回答、等子 agent 时都不拿轮次，所以也没有「拿着桌面等报告」。

**并行的收益**（算式，数字是举例）：一轮里模型想 T、写 L、读 R。全部排一条队时，约 `(T+L+R)/(L+R)` 个 agent 就占满。取 T=10、L=2、R=1 秒，是 4.3 个。读不排队、写按应用分开之后，同一应用里约 `(T+L+R)/L` = 6.5 个，不同应用之间不再互相限制。真实的 L 与 R 要实测。

### 2.3 等待、超时与答复

| 情形 | 答复 | 模型该怎么做 |
| --- | --- | --- |
| 窗口归另一个会话 | 已被占，写明是谁（同租户） | 另开一个窗口，或给那个会话发消息 |
| 等应用轮次到点 | 忙，**没有做**，前面还有几批 | 做别的，或再来 |
| 等人停手到点 | 人在忙，没有做 | 换一种不碰座位的手段，或再来 |
| 人进了这个应用 | 人在用，写明做到第几步 | 等，之后先重读 |
| 做到一半目标变了 | 停在第几步，后面没做 | 重读 |
| 发出去了但不知道效果 | 未知，不重发 | 先看，再决定 |
| 问不到持有者 | 不可用，没有做 | 稍后再来 |
| 问了没有回音 | 未知 | 先看 |

「忙」「不可用」「未知」不能合成一个。前两个可以放心重试，第三个不行。浏览器已有同一套词（`packages/execution/SPEC.md:134,235`）。

等待时限要小于这次调用的时限，队列长度有上限。浏览器每个标签排 4 个，满了答忙（`packages/execution/browser/src/backend.ts:137`）。同一个会话对同一个应用只许排一批，否则一个 agent 可以把队占满。

### 2.4 持有者倒下、事件排空

倒下分三层：

1. **会话或工具调用没了**：没发的步骤丢掉，按着的键松开，轮次让出，窗口归属留到作用域释放或闲置回收。
2. **持有系统单元的工作进程没了**：原生助手发现通道断开，自己松开按键、放回剪贴板、退出。收尾由助手做，不靠下一个持有者。浏览器宿主已是这个做法，通道断开 2 秒内退出（`packages/execution/SPEC.md:237`）。
3. **原生助手自己没了**：没有人松键。往进程里投递的按下只影响那个应用；硬件层的按下影响整机。所以按下或借剪贴板**之前**要先在盘上记一笔，下一个助手起来先照着松开、放回，再接活。模型里去掉这一笔，结果是通道永远不可用（`bad-no-heal`、`bad-no-note`）。

排空：换人之前，上一位发出的事件必须已被应用取走。不等的话，后一位把关键窗口换成自己的，前一位迟到的键就落进后一位的窗口（`bad-no-drain`）。**怎样证明已取走，现在没有可靠答案。** DSH 明写「回执确认的是派发，不是应用处理」（`cua-macos/README.md:320`）。候选办法按可信程度排：看到目标控件的值真的变了；看到关键窗口或界面变化的通知；给每条事件打自家的标记，用只听这个进程的事件监听确认它到了进程门口。第三种只证明到了门口。做不到就把这个应用标成「暂不接手」，等一段时间再重读。

### 2.5 对照本仓库现有的机制

| 需要 | 现有的 | 能不能直接用 |
| --- | --- | --- |
| 整机一个持有者 | 系统单元：一把锁，谁先问到谁持有；`locality.body(topic, () => ({ kind: 'system' }), …)`（`apps/harness-server/src/rows/browser/browser-processes.ts:62`） | 能。每次提问先试着自己认领，所以上一个持有者死了之后，下一个来问的自然接手 |
| 别的工作进程来问 | 四种答复：答了、确定没有、依据不可用、不知道（`apps/harness-server/src/locality/body.ts`） | 能 |
| 归人还是归 agent | `packages/execution/browser/src/hold.ts` 的纯函数状态机，已有模型检查 | 结构能照搬。桌面多一个「因为人在用而归人」的原因 |
| 一个对象上按次序做、轮到时再判归属 | `instance.ts` 的 `turn` 与 `onTab` | 能照搬。把标签换成应用进程 |
| 闲置回收不碰人手里的、不碰在做的 | `browser/src/capacity.ts` | 能照搬 |
| 整机停用标记 | `browser-seat.json`，按「这一次运行」有效，500 毫秒看一次 | 机制能用，触发条件不能（见第 4 节） |
| 发问者走了要撤回排队 | 问答本身没有取消。媒体转换的做法是「另送一条撤回」（`apps/harness-server/docs/specs/assembly.md:102`） | 照这个做 |
| 上限登记 | `held-limits.json` 要写在哪占、在哪还、满了怎样答 | 每条轮次与座位都要登记 |
| 整机唯一 | 系统单元的锁在**状态目录**里。同一台机器上另起的服务端（开发实例、测试实例）各有一把 | **不能**。要另加登录会话级的锁 |
| 名额之类的计数在换持有者后还对 | 浏览器名额的表只在内存里，新持有者从空表开始，别的进程上还在跑的浏览器不在表里 | **不能照搬**。桌面的状态要能从助手和盘上的记录重建（读到 + 推断） |
| 持有者没了，它管的东西也没了 | 浏览器标签随进程消失，旧标签答 `closed` | **不成立**。应用窗口还在，里面可能有做到一半、没保存的东西 |
| 窗口归属跨持有者留得住 | 没有 | 要新做。量很小，可以落在系统域里：登录会话标识、进程号加启动时刻、窗口号、归哪个会话、是谁开的 |

最后四行是和浏览器最不一样的地方。照抄浏览器的「活体丢了就丢了」，会让第二个 agent 在第一个 agent 没保存的窗口上接着改，也会在收尾时分不清哪些窗口是人开的。

## 3　人也是一个参与者

### 3.1 人在哪里，agent 就让到哪里

| 人在做什么 | 后台 agent |
| --- | --- |
| 在别的应用里 | 照常。只有要座位的几样先等人停手 |
| 在同一应用的另一个窗口 | **只留读、截图、按元素设值。** 其余全停，因为它们都会换掉这个应用的关键窗口，也就是人正在打字的地方。需要按键时答「人在用这个应用」 |
| 在 agent 的那个窗口 | 窗口立刻归人，agent 对它的写全部拒绝，读照常 |
| 刚离开 | 安静一段时间之后，窗口还给 agent。下一份回执写明「人用过这个窗口」，旧的界面引用全部作废 |
| 把窗口最小化了 | 当成人的意思，不恢复它。DSH 的规矩也是这样 |
| 锁屏、切到另一个用户、合盖、拔显示器 | 全部停下，写明原因；恢复之后重新观察 |

与别家对照：Aside 按应用让，人在同应用打字就暂停。DSH 按窗口让，把人在用的窗口当只读。上面按应用让，但留下不看关键窗口的手段，比 Aside 少停一些，比 DSH 少一类误伤。

浏览器标签从人手里回来，要人明确点「交回」。桌面不能照搬：人切过去看一眼，不会想到要还。所以分两个原因：**因为人在用而归人的，人离开后自动还；agent 出卡交出去的、人自己点了接管的，要明确还。**

### 3.2 怎样知道人在用

要三个量，都不需要读人打了什么字：前台应用是谁；那个应用的关键窗口是哪个；硬件输入安静了多久。第三个取 `CGEventSourceSecondsSinceLastEventType` 的硬件状态，后台定向投递不会更新它（cua `focus_arbiter.rs:187-233`，读到）。

有个坑：前台模式下我们自己发的真键鼠会更新它，看起来像人在动。DSH 的办法是记住自己每次发送的时刻，把它盖掉的那次人的输入时刻找回来（`DesktopInputActivity.swift:20-62`）。要照做，否则前台借用期间系统分不出是人还是自己，也就做不到「人一动就让」。

要知道人的键打进了哪个窗口，DSH 用整会话的只听监听。它需要输入监控或辅助功能许可，并且不保证听全（README:312）。首版不需要：前台应用加关键窗口就够判上表。

### 3.3 前台模式

需求第 1 条要前台模式。现行的[项目要求](../../../../docs/requirements.md)「与人共用一台机器」写着「前台应用……都不因 agent 的动作而改变」「系统不降级到会干扰人的方式，也不要求人为此让出机器」。两者直接冲突，动工前要先改这一段。建议改法：默认仍是硬约束；人明确借出座位期间，约束换成下面几条。

- **借出**：人答应一次，写明借给哪件工作、要做什么。系统上看得见「现在由 agent 操作」。没有人在场时不能借。无人值守的子会话不能自己来借；派发者借到的范围里写明包含子会话时，子会话才能用。
- **轮流**：借出期间，座位按批轮。每一批自己激活目标、核对、做、看结果。先来先做，同一会话只排一批。不设「最短占用」：每一批本来就要重新激活，留着座位不省什么。`slot-seats` 模型里的最短驻留是为了防止重开昂贵的线程，这里没有这个代价。
- **不参加轮流的继续后台做**：别的应用里的后台动作不受前台影响，只有要座位的几样要排队。
- **人一动就让**：人按任何键或动鼠标，正在做的一批在当前手势结束后停下，松开按键，座位空着；人安静之后问一句还要不要继续，或按借出时说好的自动继续。Esc 与界面上的「收回」是撤销整次借出。Claude 在完全控制时用 Esc；DSH 写明人拿回键鼠就算结束。
- **还的次序**：先停止接新的，再松开所有按键、把剪贴板放回、把原来的前台应用放回来，最后才说「已还给你」。中途人已经自己切走的，不再把前台抢回去。cua 的模型记着它自己现在的代码违反这一条（`foreground_restore.cfg` 预期报 `FR1`）。
- **收回是一个动作管全部**：不管有几个 agent 在排队，一次收回全停，后台的可以选择一起停。

## 4　整机的事实怎样在多个进程、多个租户之间协调

本项目要求整机的事实答得出三问。

| 整机的事实 | 别的工作进程怎样知道 | 之后才起的怎样知道 | 保管它的倒下之后 |
| --- | --- | --- | --- |
| 谁在操作桌面 | 问系统单元的持有者 | 同左 | 锁由内核释放，下一个来问的认领，起新的助手 |
| 本登录会话里只有一个助手在发事件 | 助手持有一把按登录用户定位的文件锁，**放在状态目录之外** | 起助手时拿不到锁就答不可用，写明被另一个实例占着 | 内核释放 |
| 应用轮次与座位的排队 | 都在持有者那里排 | 同左 | 队列没了。每个等的人得到「不可用」，重新来。没有人被悄悄丢下 |
| 谁拿着哪个窗口、谁开的 | 持有者答 | 从盘上读 | 盘上还在；新持有者逐条核进程启动时刻与窗口还在不在 |
| 有键按着、借了剪贴板 | 不需要知道 | 新助手先读盘上的记录并收拾 | 见 2.4 |
| 座位借出了没有 | 持有者答 | 从盘上读。登录会话变了、服务端重启过，都当成没借 | 收拾好之后，借出仍有效还是要人再答应？建议再答应。倒下过一次，人应当知道 |
| 哪些应用的哪些手段不能在后台用 | 盘上的标记，按应用与系统版本记 | 同左 | 不受影响 |
| 人此刻在哪 | 助手现读 | 同左 | 现读，不存 |

**为什么不放在租户单元。** 浏览器每个租户有自己的一份，所以放租户单元。桌面只有一张，两个租户的请求会打到同一个键盘上。放租户单元，等于两个工作进程各有一个持有者。

**租户之间。** 桌面上的内容属于登录这台 Mac 的那个人，不属于某个租户。两个租户的 agent 都能看见同一批窗口，窗口归属挡不住看。所以「这台机器的桌面给哪个租户用」要由人定，缺省只给一个。本项目里一个人在两个组织下就是两个租户，这时让不让两边都用，是偏好，现在按只给一个做。

**和 agent 浏览器之间。** 有三处要接：

1. **剪贴板绊线会误触。** `packages/execution/browser-host-local/src/macos-backend.ts:142-151` 在每次页面动作前后各读一次剪贴板的变更计数，不同就停掉浏览器，并写 `browser-seat.json`。标记对同一次服务端运行的所有工作进程有效，之后谁都起不了浏览器。计数不带写入者，所以人在 agent 动作期间复制一下，和 Computer 借一次剪贴板，都会让浏览器停到服务端重启。一次页面动作可以含等待，窗口不是毫秒级。修法的方向是改成有归因的证据：宿主本来就挡住了页面的复制，让宿主自己报「页面真的写了剪贴板」，计数变化只记日志。这是已有的缺陷，应当交给浏览器那条线；Computer 上线前必须解决。
2. **互相看不见。** Computer 列应用与窗口时要排除 agent 浏览器的宿主，也要排除本系统自己的桌面客户端。后者更要紧：能点自己的客户端，就能替人点「批准」。
3. **人的浏览器。** 产品现在规定网页归 Browser。人在 Computer 里点名操作自己的 Safari 时，窗口归属、人在用就让，都照普通应用办。

**别的软件也在操作。** 同一台机器上可能同时开着 Codex、Claude、Aside。没有共同的协议，它们的动作和人的动作分不开。照「人或别的软件动过」处理：变化让旧引用作废，不去猜是谁。

## 5　具体情形应该怎样

| 情形 | 应当发生什么 |
| --- | --- |
| 同一应用，两份文档，两个 agent | 各拿各的窗口。读和截图随时，按元素设值可同时。点击、按键、菜单按批轮流。任何一方要退出应用时拒绝，写明里面还有别人的窗口 |
| 甲弹出了应用级的保存框 | 乙的下一批得到「应用停在甲的对话框上」，不去点它。甲处理完，乙重读之后继续 |
| 两个 agent 打开同一份文件，同一个应用 | 文档类应用通常只会给出同一个窗口（未核，按 AppKit 的惯例）。第二个 agent 得到「已被占」，写明是谁。它可以读，或另存一份副本去改 |
| 两个 agent 用不同应用改同一份文件 | 登记窗口归属时顺带读窗口的文档路径（`AXDocument`，cua 在用）。路径已有别人的窗口时提醒，不拦。桌面这层做不到原子地防覆盖，不要声称防得住 |
| 一个用 Files 改盘上的文件，一个开着编辑器改 | Files 的「期望版本」是观察条件，不是原子的比较并写入（`packages/execution/SPEC.md:124`）。编辑器自动保存会把 Files 的修改盖掉。应然是在 Files 的写入回执里提一句「这份文件正开在某会话的窗口里」；写不写由 agent 定 |
| 父派子，父的窗口还占着 | 派发立刻返回，父不拿轮次等子，所以不会卡死。窗口仍归父，子不继承。子要写那个窗口，当场得到「归派发你的会话」。要交过去就由父先放手，或明确交给那个会话 |
| 分叉出来的子会话，历史里有父的截图和界面引用 | 引用不算数。引用绑着会话的作用域，子要自己观察一次 |
| 派发者撤回子的工作 | 没发的步骤丢掉，按着的键松开，轮次让出，子的窗口归属释放。已发出的不收回，写明做到哪。没保存的文档不替它保存也不丢弃，在给派发者的结果里写明 |
| 子交了报告但窗口还开着 | 报告写明哪些窗口开着、哪些没保存。归属按闲置回收 |
| 交接出去的新主会话 | 不继承窗口。要用就自己登记 |
| 一个 agent 只看，一个 agent 写 | 看的不占任何东西，看到的结果上带「另一个会话正在这个窗口里操作」 |
| 人中途关掉了那个窗口 | 答「已关闭」，不替它重开。同名的新窗口不是原来那个 |
| 同一个网站账号，两个应用同时提交 | 桌面层看不出它们是同一个对象。只能在派活时分清楚。工具说明里写一句，不假装能拦 |
| 需要管理员密码、系统许可框 | 交给人。这类框也占整个应用甚至整机，轮次要让出，不能拿着等 |

## 6　哪些要用模型守

我写了两个最小模型跑了一遍，结论可以直接用；正文在文末，实施时应当重写进 `docs/architecture/verification/`。它们只说明设计，不说明 macOS 真的这样。

### 6.1 一个应用里的输入轮次

范围：一个应用进程，两个 agent 各有一个窗口，人随时进出，助手倒下一次，轮次至多四次。677 个状态。

操作：拿轮次、设关键窗口、按下、松开、应用取走一个事件、人进来、人离开、助手倒下、助手重起。

| 配置 | 去掉哪条规则 | 结果 |
| --- | --- | --- |
| 按进程占，发前核对，换人前排空 | 无 | 通过：不写错窗口，人在里面时不发新的，不在没排空时换人，按下的最终松开 |
| 同上，改成按元素投递 | 无 | 通过，另外「人的窗口收不到 agent 的字」也成立 |
| 按键投递，要求人的窗口收不到 agent 的字 | 无 | **违反**：发出按下 → 人切进这个应用 → 应用才取走。这是手段本身的缝，不是规则漏了 |
| 按窗口占 | 占用范围 | 违反：写错窗口，即使有排空和发前核对 |
| 不排空就换人 | 排空 | 违反：写错窗口 |
| 发前不核对 | 核对 | 违反：人已经在里面了还在发 |
| 助手重起后不松键 | 收拾 | 安全但再也没有人拿得到轮次 |

第三行决定了设计：人正在同一应用里时，不能靠「快一点」用按键。

### 6.2 整机座位、借用与剪贴板

范围：两个 agent 分属两个服务实例，人至多复制一次，倒下一次，至多三轮。328 个状态。

| 配置 | 去掉哪条规则 | 结果 |
| --- | --- | --- |
| 全部规则 | 无 | 通过：同时只有一轮；说「还给你」时真的都放好了；之后没有动作；人后来复制的内容不丢；收回最终有答复 |
| 不核对借用是否还有效就动 | 核对 | 违反 |
| 没放好就说「还给你」 | 次序 | 违反 |
| 剪贴板不看是谁的就放回 | 归属核对 | 违反：人刚复制的被旧内容盖掉 |
| 动之前不记一笔 | 记录 | 倒下后收回永远答不出来 |
| 锁只管一个服务实例 | 整机锁 | 违反：两边同时动 |

### 6.3 其余

- 窗口归属归人还是归 agent：照 `browser-handoff` 与 `hold.tla.ts` 改，加「因为人在用」与「自动还」。要守：人在用时不写；自动还不会发生在出过卡的窗口上；作废的引用不生效。
- 焦点放回：先读 cua 的 `desktop_state.tla`（223 行，33 份预期报错的配置，MIT 许可）与 `desktop_handback.tla`。它们的单个应用、单条通道部分可以直接借来当反例清单。它们只有一条通道、一个目标，没有多应用、多实例和窗口归属，这些要自己补。
- 不需要模型的：判定表。写成一个纯函数加一份读写集数据，用性质测试查「有交集就不放行」。每种手段的读写集只写一处。

## 7　必须实机验证的，按次序

前三条决定架构，结果不同设计就不同。每条都在自己写的测试应用上做；预测先写下来，一次分开全部候选。

| 次序 | 验什么 | 预测 | 不成立时改什么 |
| ---: | --- | --- | --- |
| 1 | 两个**不同应用**里同时定向点击和打字，人（模拟）在第三个应用连续打字。每个应用自己记收到了什么 | 三边各收各的，一个不串 | 退回一条整机通道，超过别家的地方只剩读不排队 |
| 2 | 同一应用两个窗口按批交替打字。核对「读到的关键窗口」与「字真正落到的窗口」是否总一致，换人后有没有迟到的字 | 按批占用加核对后为零；去掉排空时偶尔有 | 同应用改成整段独占，或只许按元素 |
| 3 | 人在 agent 打字途中切进同一应用。量从发出到取走的时间，和漏进人窗口的字数 | 逐字核对时至多漏一两个 | 若更多，打字改成先按元素插入，按键只用于特殊键 |
| 4 | 按元素设值之后，各类应用是否真的存盘、撤销是否正常。TextEdit、Pages、Electron 编辑器、网页输入框 | 文档类不标记已改 | 决定「按元素」能不能当首选，以及要不要补一次按键 |
| 5 | 哪种证据能证明「已取走」：控件值、通知、进程级监听三选 | 前两种可用但不覆盖所有控件 | 没有可用的，就固定等待加重读，并把不确定写进回执 |
| 6 | 后台弹菜单、按下 SwiftUI 菜单、起应用时，人的键盘与叠放受影响多久。本机是 macOS 26.5 | 一两帧；键盘会短暂丢 | 决定这几样能否留在后台模式 |
| 7 | 杀掉助手：分别在按着修饰键、按着鼠标、借着剪贴板时 | 硬件层的按键会留住；定向投递的只影响目标应用 | 决定要不要另一个看护进程 |
| 8 | 前台借用一轮：借、两个 agent 轮流、人动鼠标、还。核前台应用、关键窗口、人没打完的输入法组字 | 前台能还原；组字多半会被打断 | 借出前先等组字结束，或告诉人会断 |
| 9 | 应用级模态框（打开文件、打印）出现时，同应用另一窗口的读、设值、点击各怎样 | 读可以，写被忽略或排到关框之后 | 模态期间整个应用只读 |
| 10 | 锁屏、快速切换用户、合盖、拔显示器时窗口号与截图是否还有效 | 窗口号还在，截图停更 | 哪些事件要作废全部观察 |
| 11 | 1、2、4、8 个 agent 的吞吐，应用相同与不同两组，同时看主线程有没有被读拖慢 | 不同应用接近线性，同应用在 6 个左右见顶 | 调整排队上限与每批长度 |

不用实机就能定的：整机锁（两个进程抢同一把文件锁，普通用例即可）；浏览器剪贴板绊线的误触（代码与现有用例已经说明，`real-host.spec.ts:584` 的假读数就是「计数变了就停」）。

## 8　研究包里要改掉的

- 07 的主张是「给每个 agent 分一份独立图形会话」。需求第 6 条不要虚拟机、要操作人真实的应用，这个主张不再适用。`swarm-cases.csv` 里以独立桌面为前提的 S02、S09、S11、S17、S18、S22 要改写或去掉；其余大多仍有用。
- 07 说「同一 PID 多窗先串行」。方向对，但太粗：读、截图、按元素设值不用串行。
- 07 说「无法区分用户按键时绝不向用户桌面补发松键」。DSH 的做法更好：发之前登记，按键按记录的那个进程松；目标进程没了就只销账。
- 07 没有提后台弹菜单会偷键盘并抬窗，也没有提按元素写入不进编辑记录。这两条直接影响后台模式能做什么。
- 06 说「窗口叠放是干扰的主要来源」，与 cua 源码里弹菜单抬窗的说明对得上，可以保留。

## 9　给设计的几条具体建议

1. 设施挂在系统单元上，请求带租户与会话作用域。原生助手由持有者起，一台机器一个，通道断了就收拾并退出。
2. 把「读写集」做成数据，每种手段一行，判定、排队、测试、给模型的说明都从它算出。
3. 首版放行：读、截图、按元素设值与按下、定向点击、定向按键、菜单项。弹菜单、起应用要先等人停手。剪贴板不在后台用。拖动只开 Electron 与应用内自绘能证实的。
4. 归属、忙、人在用、未知四种答复分开写，都写明做了几步。
5. 先修浏览器的剪贴板绊线，再接 Computer。
6. 先改「与人共用一台机器」和「人的座位」两处正文。后者把「人自己打开的应用实例」也算作座位，而需求第 6 条正是要操作它们；建议改成「不因 agent 的动作而被抢走、关掉或挡住」，把「任务点名要改的窗口」放进例外。

## 来源

- cua-driver：`https://github.com/trycua/cua/tree/36ca2582d702eb48b59dd81f8f65c82f8f9ddabe/libs/cua-driver`
- DeepSeek Harness：`https://github.com/deepseek-ai/deepseek-harness/tree/9e7a0955611d0ce6ad198b8b750cbb90ee1d120b/packages/computer-use`
- [Claude Code 的 computer use](https://code.claude.com/docs/en/computer-use)、[Cowork 的说明](https://support.claude.com/en/articles/14128542-let-claude-use-your-computer-in-cowork)、[ChatGPT/Codex 的说明](https://learn.chatgpt.com/docs/computer-use)、[Aside 帮助页](https://docs.aside.com/help/computer-use)、[Aside 的评测文章](https://aside.com/blog/aside-computer-use-ranks-number-one-in-cua-driver-bench)、[DeepSeek 的说明](https://api-docs.deepseek.com/guides/computer_use.md)，都在 2026-12-22 取。Cowork、ChatGPT、Aside、DeepSeek 四页是经网页摘取工具读的，不是逐字核的原页。

## 附：两个模型的正文

运行：`java -cp tla2tools.jar tlc2.TLC -deadlock -config <配置>.cfg <模型>.tla`。配置就是各常量取真或取假，见第 6 节的表。

```tla
---------------------------- MODULE AppLane ----------------------------
(* Two agents, each with its own window in ONE application process, and the person who may walk into that
   application at any moment. What an event reads when the application consumes it is the key window of that
   moment, unless the delivery is addressed to an element. *)
EXTENDS Naturals, Sequences, FiniteSets
CONSTANTS LaneBy,      (* "app" or "window": what an agent occupies *)
          Verify,      (* re-read key window and the person just before each press *)
          Drain,       (* grant only when nothing is in flight and nothing is pressed *)
          Addressed,   (* events carry their element; the key window is not read *)
          Heal,        (* after a fall the successor lifts what was left pressed *)
          MaxTurns, MaxFalls
Agents == {"a","b"}
VARIABLES lane, pc, key, person, wire, pressed, helper, turns, falls, wrong, hitPerson, dirty, rude
vars == <<lane, pc, key, person, wire, pressed, helper, turns, falls, wrong, hitPerson, dirty, rude>>
Init == /\ lane = {} /\ pc = [g \in Agents |-> "idle"] /\ key = "none" /\ person = FALSE
        /\ wire = <<>> /\ pressed = {} /\ helper = TRUE /\ turns = 0 /\ falls = 0
        /\ wrong = FALSE /\ hitPerson = FALSE /\ dirty = FALSE /\ rude = FALSE
Acquire(g) == /\ helper /\ pc[g] = "idle" /\ turns < MaxTurns
              /\ ~person
              /\ LaneBy = "app" => lane = {}
              /\ Drain => (wire = <<>> /\ pressed = {})
              /\ dirty' = (dirty \/ (LaneBy = "app" /\ (wire # <<>> \/ pressed # {})))
              /\ lane' = lane \cup {g} /\ pc' = [pc EXCEPT ![g] = "held"] /\ turns' = turns + 1
              /\ UNCHANGED <<key, person, wire, pressed, helper, falls, wrong, hitPerson, rude>>
Focus(g) == /\ helper /\ pc[g] = "held"
            /\ IF person THEN /\ pc' = [pc EXCEPT ![g] = "idle"] /\ lane' = lane \ {g} /\ UNCHANGED key
                         ELSE /\ pc' = [pc EXCEPT ![g] = "focused"] /\ UNCHANGED lane
                              /\ key' = IF Addressed THEN key ELSE g
            /\ UNCHANGED <<person, wire, pressed, helper, turns, falls, wrong, hitPerson, dirty, rude>>
Press(g) == /\ helper /\ pc[g] = "focused"
            /\ IF Verify /\ (person \/ (~Addressed /\ key # g))
                 THEN /\ pc' = [pc EXCEPT ![g] = "idle"] /\ lane' = lane \ {g} /\ UNCHANGED <<wire, pressed>>
                 ELSE /\ pc' = [pc EXCEPT ![g] = "down"] /\ wire' = Append(wire, g)
                      /\ pressed' = pressed \cup {g} /\ UNCHANGED lane
            /\ rude' = (rude \/ (person /\ pc'[g] = "down"))
            /\ UNCHANGED <<key, person, helper, turns, falls, wrong, hitPerson, dirty>>
(* the release of a press is always sent *)
Lift(g) == /\ helper /\ pc[g] = "down" /\ pc' = [pc EXCEPT ![g] = "idle"]
           /\ pressed' = pressed \ {g} /\ lane' = lane \ {g}
           /\ UNCHANGED <<key, person, wire, helper, turns, falls, wrong, hitPerson, dirty, rude>>
Consume == /\ wire # <<>> /\ wire' = Tail(wire)
           /\ LET g == Head(wire) IN
                IF Addressed THEN UNCHANGED <<wrong, hitPerson>>
                ELSE /\ wrong' = (wrong \/ key \in (Agents \ {g}))
                     /\ hitPerson' = (hitPerson \/ key = "person")
           /\ UNCHANGED <<lane, pc, key, person, pressed, helper, turns, falls, dirty, rude>>
PersonIn  == /\ ~person /\ person' = TRUE /\ key' = "person"
             /\ UNCHANGED <<lane, pc, wire, pressed, helper, turns, falls, wrong, hitPerson, dirty, rude>>
PersonOut == /\ person /\ person' = FALSE
             /\ UNCHANGED <<lane, pc, key, wire, pressed, helper, turns, falls, wrong, hitPerson, dirty, rude>>
Fall == /\ helper /\ falls < MaxFalls /\ falls' = falls + 1 /\ helper' = FALSE
        /\ lane' = {} /\ pc' = [g \in Agents |-> "idle"]
        /\ UNCHANGED <<key, person, wire, pressed, turns, wrong, hitPerson, dirty, rude>>
Restart == /\ ~helper /\ helper' = TRUE
           /\ pressed' = IF Heal THEN {} ELSE pressed
           /\ UNCHANGED <<lane, pc, key, person, wire, turns, falls, wrong, hitPerson, dirty, rude>>
Next == \/ \E g \in Agents : Acquire(g) \/ Focus(g) \/ Press(g) \/ Lift(g)
        \/ Consume \/ PersonIn \/ PersonOut \/ Fall \/ Restart
Spec == Init /\ [][Next]_vars /\ WF_vars(Consume) /\ WF_vars(Restart)
        /\ \A g \in Agents : WF_vars(Focus(g)) /\ WF_vars(Press(g)) /\ WF_vars(Lift(g))
RightWindow == ~wrong
PersonSpared == ~hitPerson
CleanGrant == ~dirty
NotWhilePerson == ~rude
Lifts == []<>(pressed = {})
=============================================================================
```

```tla
---------------------------- MODULE SeatTurn ----------------------------
(* The one seat of a login session: front application, real pointer and real keys, general pasteboard.
   The person lends it, agents take turns in it, the person takes it back at any moment. The process that
   holds the turns can fall; the native helper that posts the events can fall. *)
EXTENDS Naturals
CONSTANTS AskFirst,    (* a turn needs a loan still in force, re-read at the moment of the turn *)
          SettleFirst, (* "it is yours again" is said only after the turn has ended and everything is put back *)
          OwnedOnly,   (* put the old clipboard back only while ours is still the last write *)
          Note,        (* what is about to be pressed or borrowed is noted where a successor can read it *)
          OneLock,     (* the right to post is an operating-system lock of the login session *)
          MaxCopies, MaxFalls, MaxTurns
Agents == {"a","b"}
Servers == {"s1","s2"}      (* two service instances on the same machine; a runs under s1, b under s2 *)
Of(g) == IF g = "a" THEN "s1" ELSE "s2"
VARIABLES loan, said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two
vars == <<loan, said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
(* clip: 0.. = the person's n-th copy, 99 = an agent's borrowed content *)
Init == /\ loan = FALSE /\ said = TRUE /\ turn = {} /\ pressed = FALSE /\ clip = 0 /\ saved = 0
        /\ copies = 0 /\ noted = FALSE /\ falls = 0 /\ turns = 0 /\ posted = FALSE /\ two = FALSE
Lend == /\ ~loan /\ said /\ loan' = TRUE /\ said' = FALSE
        /\ UNCHANGED <<turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Take(g) == /\ turns < MaxTurns /\ turns' = turns + 1 /\ g \notin turn
           /\ AskFirst => loan
           /\ IF OneLock THEN turn = {} ELSE \A h \in turn : Of(h) # Of(g)
           /\ ~pressed /\ clip # 99 /\ ~noted
           /\ turn' = turn \cup {g} /\ two' = (two \/ turn # {})
           /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, noted, falls, posted>>
Press(g) == /\ g \in turn /\ ~pressed /\ (AskFirst => loan)
            /\ pressed' = TRUE /\ noted' = Note
            /\ posted' = (posted \/ said)
            /\ UNCHANGED <<loan, said, turn, clip, saved, copies, falls, turns, two>>
Lift(g) == /\ g \in turn /\ pressed /\ pressed' = FALSE /\ noted' = (clip = 99 /\ Note)
           /\ UNCHANGED <<loan, said, turn, clip, saved, copies, falls, turns, posted, two>>
Borrow(g) == /\ g \in turn /\ clip # 99 /\ (AskFirst => loan)
             /\ saved' = clip /\ clip' = 99 /\ noted' = Note
             /\ UNCHANGED <<loan, said, turn, pressed, copies, falls, turns, posted, two>>
Return(g) == /\ g \in turn /\ saved # clip /\ (OwnedOnly => clip = 99)
             /\ clip' = saved /\ noted' = (pressed /\ Note)
             /\ UNCHANGED <<loan, said, turn, pressed, saved, copies, falls, turns, posted, two>>
Leave(g) == /\ g \in turn /\ ~pressed /\ clip # 99 /\ turn' = turn \ {g} /\ noted' = FALSE
            /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, falls, turns, posted, two>>
PersonCopies == /\ copies < MaxCopies /\ copies' = copies + 1 /\ clip' = copies + 1
                /\ UNCHANGED <<loan, said, turn, pressed, saved, noted, falls, turns, posted, two>>
TakeBack == /\ loan /\ loan' = FALSE
            /\ UNCHANGED <<said, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Say == /\ ~loan /\ ~said
       /\ SettleFirst => (turn = {} /\ ~pressed /\ clip # 99 /\ ~noted)
       /\ said' = TRUE
       /\ UNCHANGED <<loan, turn, pressed, clip, saved, copies, noted, falls, turns, posted, two>>
Fall == /\ falls < MaxFalls /\ turn # {} /\ falls' = falls + 1 /\ turn' = {}
        /\ UNCHANGED <<loan, said, pressed, clip, saved, copies, noted, turns, posted, two>>
(* the successor reads the note, lifts, and puts the clipboard back if it is still ours *)
Heal == /\ turn = {} /\ noted
        /\ pressed' = FALSE /\ clip' = (IF clip = 99 THEN saved ELSE clip) /\ noted' = FALSE
        /\ UNCHANGED <<loan, said, turn, saved, copies, falls, turns, posted, two>>
Next == \/ Lend \/ TakeBack \/ Say \/ PersonCopies \/ Fall \/ Heal
        \/ \E g \in Agents : Take(g) \/ Press(g) \/ Lift(g) \/ Borrow(g) \/ Return(g) \/ Leave(g)
Spec == Init /\ [][Next]_vars /\ WF_vars(Say) /\ WF_vars(Heal)
        /\ \A g \in Agents : SF_vars(Lift(g)) /\ SF_vars(Return(g)) /\ SF_vars(Leave(g))
OneTurn == ~two
YoursMeansYours == said => (~pressed /\ clip # 99 /\ turn = {})
NothingAfter == ~posted
CopyKept == (turn = {} /\ clip # 99) => clip = copies
GivenBack == (~loan /\ ~said) ~> (said \/ loan)
=============================================================================
```

`AppLane` 的两份通过配置：`LaneBy="app"`，`Verify`、`Drain`、`Heal` 为真，`Addressed` 取假与取真，`MaxTurns=4`，`MaxFalls=1`。`SeatTurn` 的通过配置：五条规则全真，`MaxCopies=1`，`MaxFalls=1`，`MaxTurns=3`。
