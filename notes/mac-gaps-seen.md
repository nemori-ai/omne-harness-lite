# 在真 Mac 上跑出来的缺口

量于 `panqiwei/workspace-edit` 的 `0eafda255b`，2026-12-25。Mac 后端的设计与验收都要对着这几条。

- 工作区的文件在界面上只读：设施答不支持按内容核对的写。`apps/desktop/e2e/workspace-edit.spec.ts` 两条因此红。
- agent 用文件工具写过的文件，记成「读过」而不是「改过」：没有写前的内容摘要，也没有改了哪几行。`packages/tool/tool-host-local/tests/environment-adapter/file-touches.spec.ts` 三条因此红，Linux 上全绿。改动记录、「刚改」与提醒都靠它。
- `apps/harness-server` 的 `writes-release` 三条、`changes-release` 一条在 Mac 上红；`changes-release` 在 Linux 上过。
- `contents.spec.ts` 的硬链接一条在 Mac 上红，原因没查。
- 按内容搜索慢：每读一个文件就另起一个助手进程（`paged-tree.ts` 的 `read` 逐个调 `native.content`，`transport.ts` 每次 `spawn`）。一万个小文件要 27 到 41 秒（机器负载约 30），`apps/desktop/e2e/workspace-files.spec.ts` 等 30 秒，忙时就红。同一台机器直接开、读、关一个文件是 0.17 到 0.21 毫秒，所以慢在起进程。成批读内容可以沿用 `batch-transport.ts`；归 Mac 后端一并收，不算「换」这一段的退步。量于 2026-12-25，`8a6f1c88bc`。
