# 5.1「合得进来」第二轮：两位写者怎样分

起点：`panqiwei/workspace-landing` 与 `panqiwei/workspace-dispatch-copies` 同一个头。底座已有：纯决定（workspace-contract）、副本检查点的仓库（workspace-copies-git）、仓储与事务脚本（workspace、workspace-local）、`workspace.json` 的 `copies` 一栏的读取。全化表在 `ws-attach-roots/tmp/ws/landing/tables.md`。

| 写者 | 树 | 做什么 |
| --- | --- | --- |
| 副本线 | ws-attach-roots | 全局忽略；C4 建一份与收掉；C7 合入引擎；C14 里的关掉、丢弃、名额满先关合完的、销毁前拒绝；C15 设置项 |
| 派发线 | ws-switch | #1982、#2225；C6 写范围除外源；C19 派发契约与推进；C20 派出时建副本 |

两边碰头只在派发 SPEC「端口」表的「隔离副本」与「许可预核」两行。派发线自己声明端口、用假的实现测；接到工作区的那一行（harness-server）等两边都交回再接，由下一轮做。

这一段（5.1）只到「合得进来」：
- 撞上了：副本里留着撞着的样子，这一轮如实停下，写明卡在哪，副本留着；不自动返工。
- 退回合入、退回到检查点、丢弃后找回、每一步之前提前带进来：不做（5.2）。仓储与决定里已有的格子留着，不接。
- 项目写了 `copies.check` 的：这一段不给分副本，答拒绝并写明原因。没写的按「项目没写检查」走。
- 没有 Git 的普通目录：先做；时间不够才挪。
