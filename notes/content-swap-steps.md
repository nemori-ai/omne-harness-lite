# ContentSwap 的每个动作对到代码里的哪一步

模型：docs/architecture/verification/content-swap/ContentSwap.tla，协议取 `link-check-rename`，`Serial = TRUE`，`ByVersion = FALSE`。
代码：packages/execution/execution-environment-host-local/src/content-swap/。「停在这之后」的名字是 `SwapStep`，stopped.spec.ts 逐个杀进程。

| 模型 | 代码里不可分的那一步 | 前后不是一步的地方，为什么不破坏性质 | 停在这之后 |
| --- | --- | --- | --- |
| `Turn(w)`（Serial） | name-lock.ts `listen({ path: '\0omne-file-<父目录 dev:ino 与名字的摘要>', exclusive: true })`：内核里占一个抽象套接字名，整机（同一网络命名空间）只有一个 | 释放是 `close` 或进程死掉，都由系统做；占着的从 `Start` 到留住的名字取走为止。提供者的每一种写（替换、新建、删除、移动、复制、批次的每一项）都先占 | — |
| `Start` | file-swap.ts `stage`（staged-file.ts）：`open(O_CREAT\|O_EXCL)`、写、定权限位、`fsync` | 不是一步，但名字只有自己认，目标没动；停在里面留下的是临时名，下一位照「收拾」处理 | created、staged |
| `Link` | `link(目标, 留住的名)` | 之后打开留住的名，核它的身份与受理时点名的对象相同；不同就是撞上 | linked |
| `Check` | `contentOf(留住的那份)` 的最后一次 `fstat`（内容前后两次 `fstat` 相同，读到的就是那一刻的内容） | 读很多次、不是一步：读的当中有人写，`fstat` 不同就重读；读过之后才写的由 `Recheck` 看见。另多一步 `lstat(目标)` 核它仍是留住的那个，只让更多情形答撞上，收窄 `bad-link-replacing` 的窗口，不消掉它 | checked |
| `Rename`（删除时是取走名字） | `rename(临时, 目标)`；删除是 `unlink(目标)` | 系统调用自己是一步；`AlwaysThere` 由它守 | swapped |
| `Recheck` | 再一次 `contentOf(留住的那份)` 的最后一次 `fstat` | 同 `Check`。在这之后才写进旧文件的，只有早就打开着它的程序，规格写明不能声称 | rechecked |
| `kept' = …` | kept-files.ts `rename(.part-<标识>, <标识>)`，内容与说明都已 `fsync` | 复制之前等它静一小会儿，免得只存到别人写了一半的样子；复制时变了就重抄 | kept |
| `Finish` | `unlink(留住的名)`，然后答复 | 取不走就留着，下一位收拾 | released |
| `Crash(w)` 与立即找回 | 进程死掉，系统放开互斥；name-guard.ts `clear`：读、写、列之前，在同一把互斥里看留下的两个名字，和目标同一个对象或同样内容就取走，不一样就先存再取走 | 模型把找回当成立即发生；代码推迟到下一次碰这个目录，这之前那份仍在留住的名字下，没有丢。临时名里的也照存，模型不要求 | 全部 |
| `Swap`、`Judge` | 不做：Node 没有 `renameat2` 的入口。`stat` 的 `contentChecked` 答 `by: 'link'` | — | — |
| `Away` | 不许 | — | — |
| `Replace`、`WriteInto` | 别的程序 | heedless-child.ts 做的是 `WriteInto`；`Replace` 在核与换之间那一刻是规格写明的边界 | — |

新建（`这里应当没有文件`）不在模型里：`stage` 之后 `link(临时, 目标)`，名字被占就 `EEXIST`，这一步自己不可分。
不带条件的替换：`stage`、`lstat` 核身份与版本、`rename`；没有 `Link`、`Recheck`，所以不承诺 EX-21，只守 EX-23。

批次（A18）：全部名字一起占住（`Turn` 对每个名字各一次，一次全拿到或一个不拿），先逐个 `Check` 一遍，再把每一份 `stage` 在它自己的临时名下，然后一项一项走 `Link`、`Check`、`Rename`、`Recheck`、`Finish`。带摘要的走这一套；带版本的只有 `lstat` 与 `rename`；新建是 `link`。停在半路的临时名就是平常的临时名，照「收拾」处理。
