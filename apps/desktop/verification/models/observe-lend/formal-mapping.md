# ObserveLend：没有画着标记的出借，就没有一帧交给页面

本目录的模型检查应用规格的两条承诺（「[不变式](../../../SPEC.md#不变式)」的 DT-75、DT-76）：帧只在标记画着、而且从发出到交出一直在看着的时候交给页面；人暂停的只有人能继续。规则的全文在[借给 Plugin 的设备口](../../../docs/specs/device-ports.md)。模型只证明列出的有限状态，不证明实现。

## 1. 建模的对象

主进程里观测口的出借登记表。页面、人、系统与截图的后端是环境：它们的动作以任意次序到达，截图发出与回来之间可以插进任何别的动作。主进程一次处理一个动作。

| 变量 | 含义 |
| --- | --- |
| `st` | 每份出借的状态：没有、等人选、看着、暂停、结束 |
| `by` | 暂停着的那一份是谁暂停的 |
| `gen` | 每份出借的世代 |
| `marked` | 这一份的标记是不是画着 |
| `inflight` | 在途的截图：哪一份、发出时的世代、发出之后这一份有没有离开过「看着」（`clean`，只为检查用） |
| `delivered` | 交给页面的帧：交出时标记是不是画着、`clean` |
| `overruled` | 页面有没有继续过人暂停的一份（只为检查用） |

## 2. 动作

| 动作 | 规则里的一步 |
| --- | --- |
| `Ask`、`Pick` | 页面请求；人选定目标，画上标记 |
| `Dispatch`、`Return` | 发出一次截图；截图回来，核状态与世代之后交给页面或丢掉 |
| `Pause`、`PersonTakesPause`、`Resume` | 人或页面暂停；人把页面的暂停接过去；继续 |
| `End` | 一份出借结束：人收回、页面放掉、目标没了、许可没了、人没选 |
| `PageGone` | 页面没了：它拿着的每一份都结束 |
| `Mark` | 只在负控里用：先交帧，后画标记 |

## 3. 性质

- `MarkedWhenDelivered`：每一帧交出时标记画着。
- `OnlyWatchedTime`：每一帧从发出到交出，这一份一直在「看着」。暂停之前发出的截图，继续之后不交。
- `MarkOnlyWhileLent`：标记只在看着或暂停时画着。
- `PersonPauseHolds`：页面没有继续过人暂停的一份。
- `NeverDelivered`：见证，只在可达性配置里检查，被违反说明帧交得出去。

## 4. 配置与反例

| 配置 | 改了什么 | 期望 |
| --- | --- | --- |
| `positive` | 两份出借，世代至多到 3，每份至多两次在途的截图 | 跑完无违例 |
| `skip-generation` | 截图回来时不核世代 | 违反 `OnlyWatchedTime` |
| `frame-before-mark` | 选定之后先能交帧，标记另一步才画 | 违反 `MarkedWhenDelivered` |
| `page-resumes-any` | 页面能继续人暂停的一份 | 违反 `PersonPauseHolds` |
| `frame-reachable` | 只查见证 | 违反 `NeverDelivered` |

## 5. 跑法

```sh
pnpm run check:formal-tools
python3 apps/desktop/verification/models/observe-lend/check.py --out <工作树外的目录>
```

`check.py` 只接受钉住的 TLC 1.7.4；日志、状态目录与带摘要的结果写到 `--out`。

## 6. 前提与没有覆盖的

- 主进程逐个处理动作；截图回来时，核状态、核世代与交给页面在同一个同步步里，中间没有 `await`。改成核完再 `await` 会让模型失真。
- 模型不区分结束的原因，也不区分目标的种类。
- 「页面没了主进程当场得知」「窗口关了后端当场答不在」是对平台的假设，模型不检查，由真机上的用例核。
- 模型只查安全性质，不查进展。
- 实现（`apps/desktop/src/main/observe-lend.ts` 的 `stepped`）比模型多一步：模型的 `Pick` 在同一步里画上标记，实现先到「看着」但 `marked` 还是假，由主进程画完标记再交一条 `mark-drawn`。这一步里它不发截图，所以它交出的帧是模型里那些的子集：模型守住的，实现也守得住。映射函数与这一条由 `apps/desktop/tests/observe-lend.spec.ts` 的「登记表对得上模型」一节核。
