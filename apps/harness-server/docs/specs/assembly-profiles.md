# 两种装配形态

本页是[服务端应用规格](../../SPEC.md#两种装配形态)的一节。不变式 HS-64 到 HS-68 在那一份的表里。

- 发行的配置带 `profile`：`single` 或 `daemon`，不写就是 `single`。切换只改这一项并重启。同一个状态目录可以在两种形态之间来回起，会话接着走。
- `single`：一个进程装全部的行。
- `daemon`：`serve` 起来的那个进程是 daemon，它不装行。它拿状态目录的独占锁、核戳、迁移、准备租户目录，然后起两个子进程：存储服务（`serve --role storage`）与工作进程（`serve --role worker --slot 1`）。
- 行带 `roles`（`daemon`、`storage`、`worker`），不写就是 `worker`。子进程只装自己角色的行。存储服务装 `storage` 行。工作进程装其余的行，它的 `storage` 行换成存储服务的客户端（见[存储的规格](../../../../packages/storage/SPEC.md#存储服务)）。
- 子进程装的是 daemon 拿到的那一份发行与运维层。daemon 把两者写成状态目录下的两个文件（`daemon-distribution.json`、`daemon-operator.json`，只有本用户可读写），子进程从文件读。关闭时 daemon 删掉这两个文件。
- 起的次序：存储服务答接受之后才起工作进程。两者都答接受之后 daemon 才在端口上听，并写 `startup-result`（`profile` 为 `daemon`，列出子进程）。有一个在就绪期限内没有起来，daemon 以 3 退出。
- 前门在 daemon：它把客户端的请求原样转给工作进程的本机套接字，把答复原样转回，观察的事件流也是这样。客户端断开时，daemon 同时断开到工作进程的那一条连接。
- 状态目录的控制口由 daemon 持有，子进程不开。停机请求让 daemon 走正常关闭。别的请求经父子进程之间的通道交给工作进程，答复逐行转回。
- 关的次序：先停前门，再关工作进程，最后关存储服务。各进程的关闭报告并成一份 `shutdown-result`，每条带角色与槽号。有一个不是 `settled`，整体就是 `incomplete`。停止来自请求并且整体 `settled` 时退出 0，否则退出 3。
- 一个子进程自己退出时，daemon 关掉其余的子进程并以 3 退出。
- 进程因没有接住的异常倒下时留下的记录按角色与槽号命名（`process-fall-<角色>.json`、`process-fall-worker-<槽号>.json`）。每个进程只读在自己位置上跑过的那个进程留下的。状态目录的戳只由 daemon 写。
- 每个角色的套接字、锁与日志的路径由一处算出。套接字路径超过平台上限时拒绝启动：退出 2，写明超了多少字节。`single` 形态下这条同样适用于控制口。
