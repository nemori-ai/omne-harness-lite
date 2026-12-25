# 在真 Mac 上跑出来的缺口

量于 `panqiwei/workspace-edit` 的 `0eafda255b`，2026-12-25。Mac 后端的设计与验收都要对着这几条。

- 工作区的文件在界面上只读：设施答不支持按内容核对的写。`apps/desktop/e2e/workspace-edit.spec.ts` 两条因此红。
- agent 用文件工具写过的文件，记成「读过」而不是「改过」：没有写前的内容摘要，也没有改了哪几行。`packages/tool/tool-host-local/tests/environment-adapter/file-touches.spec.ts` 三条因此红，Linux 上全绿。改动记录、「刚改」与提醒都靠它。
- `apps/harness-server` 的 `writes-release` 三条、`changes-release` 一条在 Mac 上红；`changes-release` 在 Linux 上过。
- `contents.spec.ts` 的硬链接一条在 Mac 上红，原因没查。
