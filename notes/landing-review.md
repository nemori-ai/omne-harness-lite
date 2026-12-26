# 合入引擎的独立复核（对 616c01332e）

W=packages/workspace/workspace/src，G=packages/workspace/workspace-copies-git/src。「跑」= 用假的检查点、盘、git 装载真引擎跑出来的；「读」= 只读出来的，动手前先用真 Git 坐实。
分工：A = 接线那位（ws-attach-roots），B = 改引擎那位（ws-switch）。

## 严重
1.【跑，A】W/landing/writing.ts:55-65、74-82、91-115：写源答 written + overwritten 之后，先读另存、再起一串 git，才提交标识。中间读另存失败一次或进程死掉，标识就没进记录；下一步见文件已是 into，记成写好、没有另存，答「合进去了」。人写的字只在 14 天的另存库里，没人知道。改：先提交原始标识，再读内容；断在答复与提交之间的，按路径加起始时刻向另存库问。
2.【读，B】G/recording.ts:199-212、95-117：没跟踪也没忽略的 notes.txt 进了基点；副本里 agent 把它加进 .gitignore；私有索引某次重建（`attempt(null)`：add 出错、超时、索引坏），它就不再在检查点里，三方合并判成「副本删了」，从源里删掉。索引坏不罕见：core.fsync 不含 index，rename 前也没落盘。改：重建先 read-tree 上一个检查点（副本用基点）再 add；「变成被忽略」不算删除。
3.【跑，B】W/landing/engine.ts:56-60、121-124、146-151：一节写完、有另存、已记下，这时租户的关系解除：`placeOf(source)` 抛 Stop → stopBlind → end → 为 keepAside 又 placeOf(copy)，再抛，逃出 instead，外层只答 hindered。位置永远占着，全部租户都合不了这个源，治理者也丢弃不了。改：end 里取副本失败照样结束，另存的标识写进记录与告知。
4.【跑，B】W/landing/looking.ts:155-161、taking-in.ts:55、66-74，只有 engine.ts:75 计次：副本里某个文件写不进（只读、盘满、同名被忽略、硬链接）而源又改了它，或源里有程序一直在写，都无限重来并占着位置。改：带进来也计次，到上限停；写不进的带着原因停并写明。
5.【跑，B】G/merging.ts:111-125：没有 same-lines 的撞上时 paths=[]，`ls-tree -r` 列出整棵树，逐个 cat-file 加 hash-object 全部并发：5000 个文件 1 处撞上就是一万个 git 同时起。改：paths 空就直接返回 tree；其余限并发。
6.【读，B】merging.ts:165-170 对每处撞上并发约 9 个 git；:112、:205 与 laying.ts:168 把全部路径放进命令行。改：限并发；路径走 stdin 或分批。

## 中
7.【跑，A】W/landing/taking-in.ts:53-66 只看 came.kind，丢了 overwritten 与 leftover：带进副本那一瞬 agent 或人写的字没人知道。layFiles 走 checkout-index --force，不带条件，同名目录会连同里面被忽略的一起删。改：有另存时以 file.from 为基点并回副本，或当撞上告诉 agent。
8.【跑，A】W/landing/file-writing.ts:54-56 把 conflict 一律变成 elsewhere，丢了 overwritten；writing.ts:70、:86 也丢 leftover；重启后谁先读过那个文件，遗留就先被收拾，leftBeside 便问不到。改：FileCame 各支都带两个标识，交同一处处理。
9.【跑，B】W/copies/closing.ts:74-82：治理者丢弃已离开的租户的副本，places.find 按副本的租户问，答 not-permitted，last=null，照样关并清掉，没合的改动全丢。改：记最后一版只按目录身份；记不成就不清目录。
10.【跑，B】closing.ts:84-90：关了之后、目录删掉之前写的字丢了。改：删之前再记一次，不同就更新 last。
11.【读，B】G/recording.ts:119-143：先被记过、后来才忽略的文件（.env）一直留在检查点里。personal-ignores.ts:10、26-29：个人忽略表一次读失败就当没有；person 可选，漏传没有提示。改：add 之后拿掉「在私有索引里、被忽略、用户又没跟踪」的，与第 2 条一起改；「读不到」与「没有」分开。
12.【读，B】W/landing/rework.ts:46-57 不分租户地取 record.name 与合入标识。改：租户不同就只说「另一位参与者」。
13.【读，B】looking.ts:142 的 checkout 是这一步开头取的，写之前可能已换分支；expecting.ts:36 游离 HEAD 两边都是 null。改：写第一个文件前与写完后各重读一次；游离时比提交。
14.【读，B】G/trees.ts:55-59 一次读 32 对、每份上限 512MB；expecting.ts:26 不核 too-large。改：按累计字节分批；写前核大小。
15.【读】只进不出：lineOf.copy 只在建失败时放开；lineOf.landed 从不放开；reclaim() 没有调用者；ws_landings 没有删除（以上归 A 的清理作业）。lineOf.landing 在答 nothing-to-land 时、end 提交之后 release 之前断掉时不放开；engine.ts 的 counts、begun 在丢弃或叫走时不清（归 B）。

## 低（都是读的，B）
- 「没写完」再合一次又被退回时 work 为空，副本成了 rework、isPartly:false（transactions/landing.ts:397-416）：丢弃时不列已在源里的，也允许退回检查点。
- 写着的时候持续答 unavailable（私有仓库里少了对象，reading.ts:70、:86）→ 永远重试，也丢弃不了。
- 留在文件里的单独一行 `=======` 查不出来。
