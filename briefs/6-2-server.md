# 6.2 让它整理：agent 会给笔记改名，改完没有断链（卡 #2605）

先读同目录 `common-mac.md`，再读本页。目标一句话：**对 agent 说「给这篇改名」，它知道这里是 Obsidian 库，先查谁链过来，再改名、改全部链接，全程不弹卡；另有一份网盘视图，装一份就有，官方代码一行不改。**

## 在哪做
- 树：`/Users/shandatn/PQW/omne-harness-lite/.worktrees/ws-view-land`，分支 `panqiwei/workspace-vault-work`，起点是主线 `860409dbf5`（依赖已装、已编好）。自己的东西放 `tmp/ws/vault/`。
- Plugin 的源：`tmp/ws/views/omne-obsidian-vault-plugin/`（已有的私有仓库，现在是 v0.1.1；只在本地提交，不推送，发版由我做）。网盘那份新建在 `tmp/ws/views/omne-file-drive-plugin/`，骨架、脚本、许可证照前一份。
- 承诺：`packages/workspace/docs/specs/contents-and-conventions.md`；`packages/plugin/SPEC.md` 与它的 `docs/specs/`；INV-WS33、TL-95；验收 `plan/acceptance.md` 的 `vault` 第 4 到 6 步与「没画」那一段。件号见 `plan/items.json`。
- 6.1 已进主线：点 `workspace.conventions`、`workspace.convention-view`、声明的读写都在。

## 次序（每片一件完整的行为，各自提交）
1. **先验两件，再定做法。** 一、手写一份 Skill 加一个真库，离屏用真模型改名 10 次（密钥只经 `node --env-file=/Users/shandatn/PQW/omne-harness-lite/.env` 传，不打印、不落盘；离屏怎样起服务看 `apps/harness-server/tests/journeys/lib.mjs`），数它用没用文件工具的移动、漏没漏链接。二、两千篇的库查一次反链要多久，目标 30 秒之内。
2. **告诉 agent**（D6）：块 `session.workspace-conventions`，有声明才有；值不变不发；读不出不挡这一步。
3. **只读口 `workspace-files`**（D7、D8、D9）：list、read、find，只到声明的那个子目录；调用时带上这次调用的引用，据此找到受理时钉住的实例；口声明自己是读还是别的，全是读的 Plugin 工具缺省不问人。每个借出的口至少有一份范例。
4. **`vault__backlinks` 与 Skill**（D17）：没读完就照实答没查全；命名、断链判法与界面共用同一个核心。Skill 用英文，写给模型看：先查、用 Files 的移动改名、改链接、再查一遍；子目录之外指过来的照实列给人。Plugin 版本升到 0.2.0。
5. **`omne-file-drive-plugin`**（D18）：网格与列表、按类型与时间排、新建目录、改名、移动、删除、打开预览；没有服务端代码。做它时 omne 仓库的官方代码一行不改；要改才做得成的，停下写进交回，那是点没设计好。
6. **agent 声明约定**（D12）；**随发行备着**（D19）留最后：摘要要等我发版，先用本地文件把整条路走通。
7. D13、D14（DRB 多出查反链）做不完就如实留下。
8. **连跑**（D21）：真模型改名 10 次，每次自动扫断链，装与不装各一组，数字照实报。10 次里有一次留下断链就不算过，去改 Skill、工具说明或答复，再连跑 10 次。

不在这一程：真窗口走查归我。界面要改的只限 Plugin 自己的。

## 已定的
装进来的 Plugin 可以以人的身份改日程、开会话，负责人定了现在不堵，别当缺陷修。约定不放宽权限：声明了什么都不多给一个能读能写的路径（D20 的性质测试要有）。

## 交回
按共同约定写，另附：两次验证与连跑的原始数字、真模型花了多少钱、Plugin 两个仓库各自的提交号与产物摘要。没做到的如实写。

真模型的花费合计不超过 10 美元，快到了就停下写明。
