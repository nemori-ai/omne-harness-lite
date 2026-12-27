# 6.3 让 agent 知道目录是什么：做成实验项（最后的追加程，卡 #2605）

**等什么：** 卡 #2766 的「实验面」合入 `integration/mainline`（C3、C4 与 C6 里设置页那一组）；6.2 已合入。两样都到了才开工。

**目标一句话：** 人在设置页「实验功能」里打开「让 agent 知道目录是什么」，agent 下一步起就知道哪个目录是哪种约定、该读哪份 Skill；不打开时，和没有这套一样。

## 已定的（负责人 2026-12-27）
- 做成实验项，缺省不开。只有人能打开；工作区里的文件、Plugin 与 agent 都不能。
- 给模型的字留哪句、删哪句，用多模型熵探测加考题定，见同目录 `entropy-probe.md`。

## 从哪开始
- 现成代码在分支 `panqiwei/workspace-aware`：块 `session.workspace-conventions` 的供值、步前那次读取、关着时零代价的用例。它用的是普通设置，换成实验项；先把主线并进来再改。
- 规格：`packages/workspace/docs/specs/contents-and-conventions.md`「告诉 agent」；`packages/assets/docs/specs/experimental-settings.md`。
- 块里的话用 6.2 熵探测的定稿，没有定稿的句子不写。

- 登记法（做 #2766 的会话 2026-12-27 两次答复，第二次更正了第一次）：照 `independentSettingsPlugin(...)` 登记，实验面是声明 `presentation` 之下可选的一栏，三栏是后果、负责人、复核版本；agent 写答被拒、设置页「实验功能」一组都按这一栏认。
- **用全新的一份声明**（自己的 `definitionId`），不往 `workspace-before-step` 那几份已有的里加项或改字：`rows/governance/independent-settings.ts` 的 `provisionOne` 拿整份声明的摘要比，展示文字也算；租户存过旧声明的，改一个字那一组就答 `unavailable`。#2766 在处理这一处，没有定论之前照此做。
- 也因为这样，这一项的文字要一次写定再合入：合进主线之后再改字，同样会踩上。`panqiwei/workspace-aware` 上那份普通设置若是并在别的声明里，拆成单独一份。

## 做完的样子
1. 设置页「实验功能」里有这一项，写着后果（每一步多占多少字、可能更慢更贵、量到过什么好处）、谁负责、哪个版本复核。
2. 缺省关：没有这一块，也不读声明；用例核「没有去读」。
3. 打开：下一步起有这一块；关掉：下一步起没有。读不出当没打开。
4. 仓库文件写了想开、Plugin 想开、agent 想开，三样都不行，各一条用例。
5. 发行树走一遍；真窗口里打开、改一次名、关掉，录屏。

## 复核时怎样定去留
到了复核版本，看 6.2 那轮对照与之后真实用到的约定：开着没比关着做得更对，就撤掉。
