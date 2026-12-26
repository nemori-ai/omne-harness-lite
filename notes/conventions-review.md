# 「约定」与 obsidian-vault 的独立复核（对 fea04db8c7 与 e2e7598）

W = packages/workspace（树 ws-view-land），P = omne-obsidian-vault-plugin。

## 归写 Plugin 的那位
1.【高，跑】P/src/ui/lent-prose.tsx 的 Formula + P/src/core/grammar.ts 行内 `$$…$$`：`看 $$a ![i](https://evil.example/i.png) \$$` 读出的式子以 `\` 结尾，交给应用 Prose 的是 `$a ![i](…) \$`，式子不成立，里面按 Markdown 画，出了指向外网的 <img>，桌面 CSP 也放行。tests/stand/kit.tsx 的 Prose 是仿的，所以没抓到。改：式子与任何借给 Prose 的内容，交出去之前先断定它只会被画成那一样；断定不了就照原样显示。用真的 ui-kit Prose 做服务端渲染的用例守住：随机拼的笔记，画出来没有一个指向外面的 src/href 会自动取。mermaid 代码块也交给 Prose，它的图片节点会不会取远程图，一并核。
2.【中，跑】grammar.ts 的 commentBlock、mathBlock、footnote：普通段落解析时间随大小平方涨（1.1 MB 2.8 秒，3.8 MB 35.6 秒；不带扩展 37 毫秒）。改：start 只看到下一个空行；`hold` 的结果给界面复用，不各读一遍。大笔记解析要能让路，不占住界面。
3.【中，跑】P/src/ui/embed.tsx 只限深度不限总数：三篇各嵌 50 次出 50 万个元素。改：一页嵌入总数有上限，超了只画链接并写明。
4.【中，跑】P/src/core/reader.ts `#take` 用 name.includes('.') 判文件：名叫 `归档 v1.2` 的目录链接没读过却答「没有」。改：认得的扩展名才当文件，别的一律记进没读到的地方。
5.【中】P/src/ui/vault-view.tsx standingOf：笔记都在没权限的子目录里时写「还没有笔记」。改：reach().kind === 'whole' 才说空。
9.【低】属性里字与链接混写算成链接。Obsidian 不支持混写（forum 72602）。照 Obsidian：整个值恰好一条才算。
12.【低，跑】P/src/core/vault.ts `#wanting` 与查找用的键不同：`[[dir/]]` 之后新建 dir.md 不更新。改：同一个键。
10. `%%[[a]]%%` 不改，文档继续标「推断」，写明桌面版没坐实。

## 归写「约定」的那位
6.【中】W/workspace/src/conventions/declaration-writing.ts triedOf：written 带的 overwritten、leftover 丢了，别人刚写进来的一版被挪走而人不知道。改：声明的答复与「问那一次怎样了」都带上，行上写明，能看被盖掉的那一份（照普通存文件那条路）。
7.【中】W/workspace-ui/src/view/convention-tab.tsx useSubject：`was` 只取一次，卸掉再装回来回到打开标签时的那一篇。改：place.was 改成取值器，每次现读（口变了，告诉写 Plugin 的那位）。
8.【低】settings-files.ts 把 refused 都折成 unreadable，话不真。改：链接、硬链接、没权限、读不懂各有各的说法。
11.【低，跑】W/workspace-contract/src/declaring.ts `appended` 只认 \n：只用 CR 的文件，声明写进了注释里却答写成了。改：写之前用 conventionsIn(next) 核一遍，不成立就答写不了，兜住以后同类的错。
13.【低】read-conventions 没有条数上限，10 万条声明一次发 10 万个 stat；lookedAt 超过 200 静静截掉。改：声明设上限，超了照实说；stat 分批。
14.【低，跑】嵌得很深的 JSON 抛 RangeError，写答「不知道」，界面反复「还在确认」。改：当成读不懂。
15.【低】convention-watch.ts 的 seen 只进不出。改：有上限。
另加：规格 fe0e02f243 新写的「能反悔」（不再按 X 看；只在这台机器上不按；上一级写的说明是哪一级）。
