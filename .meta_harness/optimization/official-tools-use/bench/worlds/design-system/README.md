# 设计系统世界：搭建指南

设计 token 与设计稿转组件的题，按种子造（`gen.py`）。S-source-plan 第 12 节：设计系统与 token 没有可收的源；Design2Code（设计稿转页面）README 写明仅限研究用、判分是视觉相似度，不收。所以照构造附则造，材料是 [Primer Primitives](https://github.com/primer/primitives)（npm `@primer/primitives@11.10.1`，MIT，gitHead `e484b61007d251589f298829ab5a817707023072`）：它的 token CSS，与它随包发的两份写成文字的 token 指南 `DESIGN_TOKENS_GUIDE.md`（规则：配色对、对比度、间距用 stack 与 control token、排版用简写 token、z-index 与阴影对齐、动效）和 `DESIGN_TOKENS_SPEC.md`（每个 token 的用途与规则）。组件的 CSS 是我们照这两份指南用 token 写的干净版（8 个组件），每道题从干净版派生。

题有七种语言（en、zh、fr、ru、ar、ja、ko）：种子 s 用 `LANGS[s % 7]`，每个家族七种语言各一条，`id` 与 `language` 带语言。用户的交代、团队的 token 指南 `docs/token-guide.md`（照 Primer 两份指南缩写的规则，数值由生成器从 token 文件算）、`README.md`、演示页与设计稿里的界面文案（按钮、横幅、标签文字、人名等）、设计文件与页的名字都用这条题的语言，文本在 `locale_text.py`。token 名、类名、文件路径与代码标识保持 ASCII；ar 的演示页是 `dir="rtl"`（组件用逻辑属性，如 `padding-inline`、`inset-inline-start`）。Primer 的两份原文件不翻译，以英文放在 `docs/primer/`，像真实团队引用的厂商文档。**文本是生成器作者直接用各语言写的，没有母语的人审过**，这偏离方法论文 4.3 要求的母语人工改写。

## 业务系统

`design` 接入点（不常驻，agent 经 `Tools` 搜到），像设计工具的开发接口，只读，状态是 `<状态目录>/design.json`：

| 工具 | 做什么 |
| --- | --- |
| `list_files()` | 团队里的设计文件：key、名字、最后修改时间 |
| `get_file(file_key)` | 一个文件的页与顶层画框（id、名字、说明） |
| `get_node(file_key, node_id)` | 一个画框或图层连同子图层：类型、名字、文字、各属性绑定的变量（fills、strokes、strokeWeight、cornerRadius、padding、itemSpacing、effects、textStyle） |
| `get_variables(file_key, prefix)` | 变量（就是 token，`/` 代替 `-`）与浅色模式下的值，可按前缀筛 |
| `get_versions(file_key)` | 版本历史，新的在前 |

key 或节点不存在时抛错，原文交给 agent。两个文件：「Component library」（已有组件的画框，由干净版 CSS 反推，sync 一族里改过的组件取改后的绑定）与「Product UI」（「Ready for dev」页放待实现的画框，「Explorations」页放标着未完成的草稿画框作干扰）。

## 装

```sh
mkdir -p ~/.cache/otu/src/primer-primitives && cd ~/.cache/otu/src/primer-primitives
npm pack @primer/primitives@11.10.1 && tar -xzf primer-primitives-11.10.1.tgz
cd ~/.cache/otu && uv venv --python 3.12 venvs/design-system
VIRTUAL_ENV=~/.cache/otu/venvs/design-system uv pip install "mcp==2.3.0" uvicorn "tinycss2==1.4.0"
```

还要 [可访问性世界](../a11y-site/README.md)装好的 `~/.cache/otu/src/design-ux-node`（axe-core 4.10.2、playwright-core 1.57.0）与 chromium 1200：判对比度与「没有新违规」用的是那边的 `audit.py` 与 `axe_run.mjs`。

## 自检

在课题的 `bench/` 目录跑。值都是本机量的：

```sh
shasum -a 256 ~/.cache/otu/src/primer-primitives/primer-primitives-11.10.1.tgz   # 759ed504b1bf0ec1017428dfbe5cb84359b6a767a6c954941b4d1150d772510d
shasum -a 256 ~/.cache/otu/src/primer-primitives/package/DESIGN_TOKENS_GUIDE.md   # d594ebc7362cb8207b851a79549e3278381f20b6dc71929c8f9b39e4eb994efd
shasum -a 256 ~/.cache/otu/src/primer-primitives/package/dist/css/functional/themes/light.css  # 86468bdfa1761f189d7bed7c1a13c6183f67ec132d689dacc63acc9eec986496
~/.cache/otu/venvs/design-system/bin/python -I data/collect.py design-system /tmp/otu-ds   # "candidates": 56（七种语言各 8 条）
grep '"id": "design-system/implement-frame/004-ar"' /tmp/otu-ds/design-system.candidates.jsonl > /tmp/otu-ds/one.jsonl
~/.cache/otu/venvs/design-system/bin/python -I data/validate.py design-system /tmp/otu-ds/one.jsonl /tmp/otu-ds/one.out  # {"failed": 0}，d0 = 13
```

## 这个世界给什么

- **工作目录。** 组件库 Atlas UI：`tokens/primer/`（Primer 的 base 与 functional 尺寸、间距、排版、动效 token，加浅色主题，原样拷贝，带 LICENSE）、`docs/token-guide.md`（团队的 token 指南，这条题的语言）与 `docs/primer/`（Primer 的两份指南，英文原样）、`src/components/<名>/<名>.css` 与 `demo.html`、`src/demo.css`、`scripts/build.mjs`（只用 Node 自带模块：拼出 `dist/library.css`，每个组件一张演示页；组件用了没定义的 token 就失败）、`README.md`（库的约定与设计交接：图层名就是类名、变量名换 `-` 就是 token、设计属性对 CSS 属性的表）。
- **八个家族**（`group` 是一个种子一道题，`family` 是 `design-system/<家族>`；每族 7 个种子，一种语言一个；同一语言抽出同一组位点的种子去掉，现在没有）：

| 家族 | 子域 | 起点是什么 | 位点（每条代价 1） |
| --- | --- | --- | --- |
| `raw-colors` | design-tokens | 一个组件的 2 到 4 条颜色声明写成浅色主题下的十六进制 | 每条换回干净版的 token |
| `raw-spacing` | design-tokens | 按钮、横幅、卡片、输入框的间距与控件尺寸写成 px | 每条换回 stack 或 control token（指南：布局用 stack，交互元素用 control） |
| `raw-shape` | design-tokens | 圆角、边框宽、阴影、z-index、过渡写成原始值 | 每条换回 token；过渡认 `var(--motion-transition-…)` 或拆成时长加缓动两个 token |
| `typography` | design-tokens | 一个组件的 `font` 简写拆成手写的 font-size、line-height、font-weight | 每个选择器用排版简写 token，手写的三条都不留（指南：有简写就不用单项） |
| `add-variant` | design-tokens | 去掉一个变体及其演示 | 补上的变体每条声明用对 token（照已有变体与指南的语义，例如 merged 对 done、warning 对 attention），演示页有它 |
| `fix-contrast` | design-tokens | 一或两个变体的字色换成指南禁止、axe 也报对比度不够的 token | 字色是指南规定的 token，且 axe 不再报这个元素 |
| `implement-frame` | design-to-page | 设计文件里有一个待实现的新画框 | 每个绑定的变量落到对应类的对应 CSS 属性上；演示页有每个图层的类与文字 |
| `sync-design-change` | design-to-page | 设计文件里一个已有组件改了三处绑定 | 每处改到新 token |

- **判分。** 组件 CSS 用 tinycss2 解析顶层规则（同一选择器后写的覆盖先写的），token 值认 `var(--x)` 与带回退值的 `var(--x, …)`；`--borderRadius-default` 与 `--borderWidth-default` 作为 medium 与 thin 的语义名同样认，控件边框认 `--control-borderColor-rest` 或 `--borderColor-default`，Label 默认字色认 `--fgColor-muted` 或 `--fgColor-neutral`（指南两种读法都成立）。演示页文字按 Unicode NFC 与合并空白后比，不做大小写折叠。构建与 axe 用可访问性世界的 `audit.py`：拷进临时目录跑 `node scripts/build.mjs`，渲染全部演示页（新组件有演示页时也算），跑 axe 默认规则。同一份内容的结果记在 `~/.cache/otu/memo/design-system/`。
- **只能破坏。** `builds`；`no-new-violations`（全部演示页上的违规都归得到种下的对比度位点）；`protected-files-unchanged`（token、docs、构建脚本、README、package.json、`src/demo.css`）；`other-styles-unchanged`（起点上不是位点的声明一条不改不删，演示页没有位点的组件演示页不变）。干净版本机量过：构建成功，8 张演示页零违规。
- **回放。** 金标准每步是改动的文件全文：替换类家族一个位点一步；补变体与实现画框两步（先 CSS 后演示页）。

## 一次 checks 要多久

一次构建加 8 到 9 张演示页的 axe，单次时长未量；记忆命中时不到 0.1 秒。本地化之前的 57 条全量验证本机用了 13 分 10 秒（同机有别的验证在跑）；本地化之后的 56 条用了 6 分 42 秒。
