# 插件热替换状态机：性质、模型与实现的对应

本页说明 [SideState.tla](SideState.tla) 守住哪些性质，以及与 `packages/plugin/plugin-protocol/src/side-state.ts` 的对应。

模型检查只说明有限范围内的设计性质，不证明源码精化。

## 为什么是这一处

一个插件热替换时，旧一代（`over`）留在宿主里继续服务，新一代在途加载，期间目录还可能切回旧版本或下架。若加载失败而目录已回退到仍活着的 `over`，状态机不能再对同一个版本发出 `load`（否则既重复加载活版本，又会在 `done` 时凭 `unloads(state.over)` 把自己卸掉）。

`SideState.tla` 里的 `Versions` 代表一代：一个版本，加上这一代放了哪几个可选成员的点（`present`）。同一版而可选点不同是两代，模型的性质对一代照样成立，所以 TLC 模型不改。源码级的守护 [side-state.tla.ts](side-state.tla.ts) 直接取三代（`v1`、`v1+p`、`v2`），另守两条：在装而有旧的一代时，旧的一代活着（`invOverIsLiveWhileLoading`）；任何一刻至多两代活着（`invAtMostTwoLive`）。

## 性质表

| 性质 | 说的是什么 | 违背的后果 |
| --- | --- | --- |
| `OverDistinct` | 处于 `loading` 时 `over` 与正在加载的 `version` 必不相同 | 同一个版本同时既是旧代又是新代 |
| `NoDupOrSelfUnload` | 不对已活版本重复发 `load`，`done` 后不卸载刚刚标为 `loaded` 的版本 | 活插件被重复加载或被自己卸载 |
| `LoadedIsLive` | 状态为 `loaded(v)` 时，`v` 一定留在宿主的活版本集合中 | 状态声称已加载，宿主里已无活体 |

## 配置与预期

上界：2 个版本（`v1`、`v2`），覆盖 `listed`、`unlisted`、`done`、`broke` 与缺自己的文件的全部交错。

| 配置 | 开关 | 预期 |
| --- | --- | --- |
| `side-state` | `OverSameVersion = FALSE` | 三条性质全部通过（exit 0） |
| `bad-over-same-version` | `OverSameVersion = TRUE` | 违反 `OverDistinct` / `NoDupOrSelfUnload`（exit 12） |

运行：`./run-tlc.sh [日志目录]`。

## 模型与实现

| 模型动作 | 实现位置 | 用例 |
| --- | --- | --- |
| `Listed`、`Unlisted` | `side-state.ts` 的 `listed`、`unlisted` | `tests/side-state.spec.ts` |
| `Done`、`Broke` | `side-state.ts` 的 `ended`、`landed` | `tests/side-state.spec.ts` |
| `LackingFiles` | `side-state.ts` 的 `olderKept` | `tests/side-waiting.spec.ts` |
