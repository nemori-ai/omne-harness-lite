# Files 的 list、find 没做成时说什么（合入 2ffe47ea30）

全部由 `callFailureText` 写成话；`files-failures.ts` 的 `fileFailure` 交事实，`files-look.ts` 只补 find 与 list 自己的参数。
用例：`tool-definitions/tests/files-failures.spec.ts`，括号里是用例所在的一组。

| 原因 | 从哪知道 | 种类 | 说成什么（要点） | 用例 |
| --- | --- | --- | --- | --- |
| 路径上没有对象 | 设施 `notFound` | closed | 那里什么也没有；先列它所在的目录，或按名字找 | 逐条表 list、find |
| 路径穿过不是目录的 | 设施 `notDirectory` | closed | 穿过了不是目录的东西；逐段用 info 看 | 逐条表 list、find |
| 路径以斜杠收尾而那里不是目录 | 设施 `notDirectory` + 路径 | closed | 去掉斜杠（这台 Linux 上 list 与 find 的起点此时答 `unsupported`，说成「是文件不是目录」） | 逐条表 list、find |
| 那里是文件 | 设施 `unsupported` + 再看一眼 | closed | 是文件不是目录；用 read 看 | 逐条表 list、find |
| 那里是链接或特殊文件 | 设施 `unsupported` + 再看一眼 | closed | 用链接指到的路径 | 逐条表 find |
| 打开时被换掉 | 设施 `conflict` | busy now | 原样再发 | 逐条表 list、find |
| 会话的文件范围之外 | 设施 `notAuthorized` + 范围 | denied | 只许读哪些根；用那里的路径或请人改设置 | 范围表 list、find |
| 机器不让读 | 设施 `notAuthorized` | denied | 权限、链接出去、别的硬链接、工作区不再开放 | 逐条表 list、find |
| 相对路径而没有工作目录 | 设施 `invalidInput` + 再看一眼也不收 | invalid path | 要绝对路径 | 参数表 |
| 带了 limit，路径本身收 | 设施 `invalidInput` + 再看一眼收 | invalid limit | 大过一页最多给的；不给就是最多，用 after 接着 | 参数表 list、find |
| after 不是上一页给的 | 工具自己核 | invalid after | 原样抄上一页的 next；不给就从头 | 参数表 list、find |
| 名字的模式写得不完整 | 设施说是 pattern | invalid pattern | 把 [ 与 { 收上，或前面加反斜杠 | 参数表 find |
| 原样的文字跨了行 | 设施说是 pattern | invalid pattern | 只找一行里的，给其中一行 | 参数表 find |
| 正则写错或用了 RE2 没有的 | 设施说是 pattern | invalid pattern | RE2 没有环视与反向引用；原样的文字用 content | 参数表 find |
| 正则展开后太大 | 设施说是 tooLarge | invalid pattern | 少数几次，或只找其中一部分 | 参数表 find |
| 条目没有名字 | 结果里缺名 | fault none | 工具自己坏了，什么也没做 | files-behavior「缺名」 |
| 够不着机器的文件 | 设施 `unavailable`、`closed` | fault none | 换路或告诉人 | 逐条表 find |
| 文件系统没给清楚的答复 | 设施 `unknown` | fault none | 同上 | 读没有答复的一组 |

设施的 `busy`、`capacity`、`effectUnknown` 与 read、write 走同一张表，不另列。
