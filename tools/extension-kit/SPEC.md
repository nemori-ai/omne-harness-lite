# 开发包

开发包是给 omne 之外的作者用的一份文件：人，或 Claude Code、Codex 这样的 agent。没有 omne 在跑时，它答「有哪些地方能拓展、每处收什么、我写得对不对」。它由一条命令从本仓库生成，放在公开仓库 [omne-extension-kit](https://github.com/nemori-ai/omne-extension-kit)。

## 术语

- **目录快照**：某个提交的 omne 的两棵拓展树对一个什么都没持有的租户说的自己，写成数据。
- **启动件**：装进 Claude Code 或 Codex 的一个小插件，教它怎样问 omne。

## 有什么

| 位置 | 是什么 | 从哪来 |
| --- | --- | --- |
| `kit/snapshot.json` | 目录快照：服务端与桌面端两棵树对一个什么都没持有的租户说的自己，带提交号 | 两条用例各写一半：发行树的 `registry-dump.spec.ts` 与桌面应用的 `every-point.spec.tsx` |
| `kit/kit.mjs` | 离线的命令：`find`、`tree`、`show`、`categories`、`help`、`new`、`check`、`stamp`、`about` | 本成员的 `src/`，打成一个文件 |
| `kit/omne.d.ts` | 每个开着的点收什么的类型，与界面模块收到什么 | 点与类别登记的形状 |
| `guides/` | omne 里的 agent 照着做的那几份技能 | 各领域的官方技能原文，只把工具名换成命令行的写法 |
| `plugins/`、`.claude-plugin/` | 启动件 | `resources/`，人写 |
| `README.md`、`LICENSE`、CI | 说明、MIT 许可、自检 | `resources/`，人写 |

## 契约

- 离线的答复与核包由在线用的同一批函数算出：查点调 `askExtensionPoints`，查类别与影响调 `askExtensions`，核包先调 `judgePackageContent`。本成员只把目录快照接成它们要的读口，不另写判法。
- `check` 有三个答复。0 是收，1 是拒并写明哪一处，3 是没有 omne 说不准。说不准的有两种：包落在快照里没有的点上；类别的规则不在开发包里，现在只有 `web-search`。开发包不运行拓展的代码，答复里写明。
- `new` 从一份范例起一个项目，`stamp` 把用到的点的版本写进清单的 `writtenFor`。
- `kit.mjs` 只依赖 Node.js 24。快照里没有任何租户的东西，只有部署这一层的登记。
- 启动件不写任何一个点、类别或字段的名字。它只教怎样问。

## 不变式

| 编号 | 一句话 | 由什么守 |
| --- | --- | --- |
| EK-1 | 对每个服务端的点，离线 `show` 的字与同一个 omne 在线答的逐字相同，只差修订号 | `tests/kit.spec.ts` 逐个比对 |
| EK-2 | omne 拒的，开发包不答收；omne 收的，开发包不答拒 | 同一批包（全部范例与每一种写错）两边各判一遍 |
| EK-3 | 开发包写着它取自哪次提交，那次提交含着它的全部来源 | `assemble` 在有未提交改动时不做 |
| EK-4 | 核不过的不写出来 | `assemble` 先跑 `tests/kit.spec.ts`，有红就停 |

## 怎样出一份

先构建发行服务端、命令行与本成员，再在干净的检出上：

```sh
pnpm --filter @omne-harness/extension-kit run assemble --out <公开仓库的检出>
```

它导出两棵树，跑本成员的用例，再写 `kit/`、`guides/` 与 `resources/` 里的文件。公开仓库里别的文件不动。核对差异之后，在那边提交。

`tests/kit.spec.ts` 要用导出的登记表，所以只在给了 `OMNE_KIT_DUMPS`（一个放着两份导出的目录）时跑，平时跳过。
