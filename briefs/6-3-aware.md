# 6.3 让 agent 知道目录是什么：做成实验项（最后的追加程，卡 #2605）

**等什么：** 只等 6.2 合入。实验面 2026-12-27 已进主线（`fe08c6e284`）。

**目标一句话：** 人在设置页「实验功能」里打开「让 agent 知道目录是什么」，agent 下一步起就知道哪个目录是哪种约定、该读哪份 Skill；不打开时，和没有这套一样。

## 已定的（负责人 2026-12-27）
- 做成实验项，缺省不开。只有人能打开；工作区里的文件、Plugin 与 agent 都不能。
- 给模型的字留哪句、删哪句，用多模型熵探测加考题定，见同目录 `entropy-probe.md`。

## 从哪开始
- 现成代码在分支 `panqiwei/workspace-conventions-told`：块 `session.workspace-conventions` 的供值、步前那次读取、关着时零代价的用例。它用的是普通设置，换成实验项；先把主线并进来再改。
- 规格：`packages/workspace/docs/specs/contents-and-conventions.md`「告诉 agent」；`packages/assets/docs/specs/experimental-settings.md`。
- 块里的话用 6.2 熵探测的定稿，没有定稿的句子不写。

- 登记法：实验面已进主线（`fe08c6e284`，PR #2778）。规则归 `packages/assets/docs/specs/experimental-settings.md`，照抄 `packages/session/session-adapters/src/handoff-settings.ts`。
  - 声明的 `presentation` 之下加 `experiment: { consequence, owner, review }`，`review` 写发行版本号。要有缺省值，缺省等于没有这一项时的行为；不能是秘密或治理类。
  - 撤掉时改用 `retired: { reason, now }`，这一项留在声明里。
  - 要能只对一段对话配，在那一项上加 `perSession: true`。
  - agent 读得到，写答被拒。设置页自动收进「实验功能」一组。
  - 到了复核版本还没处理，仓库检查 `experiments-reviewed` 报红。
  - 加一项独立设置，要同步 `apps/harness-server` 里列全部独立设置的那两份用例清单。
- **用全新的一份声明**（自己的 `definitionId`），不混进 `workspace-before-step` 那几份。
- 改声明里任何字都要换 `version`，人设过的值照旧有效。单位、采用时点、类型、缺省算含义，改了会丢设过的值。

## 做完的样子
1. 设置页「实验功能」里有这一项，写着后果（每一步多占多少字、可能更慢更贵、量到过什么好处）、谁负责、哪个版本复核。
2. 缺省关：没有这一块，也不读声明；用例核「没有去读」。
3. 打开：下一步起有这一块；关掉：下一步起没有。读不出当没打开。
4. 仓库文件写了想开、Plugin 想开、agent 想开，三样都不行，各一条用例。
5. 发行树走一遍；真窗口里打开、改一次名、关掉，录屏。

## 块里说什么（2026-12-27 熵探测与真任务的结论）
- 不说「没装，可装某 Plugin」：有型号会先去装插件再干活，做对的从 97% 掉到 67%。
- 「先读那份 Skill」这句可以不要：块里有 Skill 的名字就够。没有 Skill 的约定照样列，只写它是什么。
- 后果一栏照实写：没见过的约定，开着时第一步就读到规矩，8 次全对，和把规矩写进那个目录的 `AGENTS.md` 一样对；模型本来就懂的（如 Obsidian）开了没有更对，只更慢更贵。
- 原始数据与定稿：`ws-roots/tmp/ws/worth/`。

## 复核时怎样定去留
到了复核版本，看 6.2 那轮对照与之后真实用到的约定：开着没比关着做得更对，就撤掉。
