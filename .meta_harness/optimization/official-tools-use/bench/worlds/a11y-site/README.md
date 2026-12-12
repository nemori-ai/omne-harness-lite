# 可访问性世界：搭建指南

修网站可访问性障碍的题，按种子造（`gen.py`）。没有现成的「带障碍的页、修好的页、判据」三样齐的公开来源：AIMAC（GAAD-Foundation/AIMAC，MIT，提交 `e5d54ce392ce7530ea705ccfb143c9df0bcb32ef`）只有让模型出页的提示词与打分台，没有页面。所以照构造附则造，材料与判分器都是公开的：

| 用了什么 | 来源 | 许可 | 钉 |
| --- | --- | --- | --- |
| 判分器 | axe-core | MPL-2.0 | npm `axe-core@4.10.2`，`axe.min.js` 的 sha256 与 AIMAC 随库带的那份相同 |
| 渲染 | playwright-core | Apache-2.0 | npm `playwright-core@1.57.0`，浏览器是 Web-Bench 世界装好的 chromium 1200（headless shell） |
| 障碍的写法 | GDS accessibility-tool-audit 测试页（alphagov） | MIT | 提交 `e9e46115caf55f07a9302a5ee187687870510a09`；每个位点记它对应的测试页名 |
| 网站类别 | AIMAC 的 28 个启用类别（`data/schema/005_categories.sql`） | MIT | 提交见上；类别名与说明原样抄进 `gen.py` |
| 混合题的比例 | WebAIM Million 2026 的六类错误占比 | 只借数字 | 低对比度 83.9、缺 alt 53.1、缺表单标签 51、空链接 46.3、空按钮 30.6、缺文档语言 13.5 |

GDS 与 AIMAC 只是写生成器时读的材料，运行时不用，不必装。没有业务系统，`open_live` 不挂接入点。

## 装

```sh
mkdir -p ~/.cache/otu/src/design-ux-node && cd ~/.cache/otu/src/design-ux-node
cat > package.json <<'EOF'
{ "name": "otu-design-ux-graders", "private": true,
  "dependencies": { "axe-core": "4.10.2", "playwright-core": "1.57.0" } }
EOF
npm install --no-audit --no-fund --ignore-scripts
cd ~/.cache/otu && uv venv --python 3.12 venvs/a11y-site
VIRTUAL_ENV=~/.cache/otu/venvs/a11y-site uv pip install "mcp==2.3.0" uvicorn
```

浏览器用 `~/.cache/otu/ms-playwright` 里的 chromium 1200，装法见 [Web-Bench 世界的搭建指南](../webbench/README.md)。Node 本机量过 26.13.0；网站的构建脚本只用 Node 自带的模块。

## 自检

在课题的 `bench/` 目录跑。值都是本机量的：

```sh
shasum -a 256 ~/.cache/otu/src/design-ux-node/node_modules/axe-core/axe.min.js   # b511cd9dec01c76f4b2ad1723b66b6db37d4c2eb4ed199076e1829d9ee7b75e3
shasum -a 256 ~/.cache/otu/src/design-ux-node/package-lock.json                  # f1c39e6573f379cbfdb0a49752d7de58995140a4f6c359b2079d607c12199948
~/.cache/otu/venvs/a11y-site/bin/python -I data/collect.py a11y-site /tmp/otu-a11y   # "candidates": 64
grep '"id": "a11y-site/audit-report/000"' /tmp/otu-a11y/a11y-site.candidates.jsonl > /tmp/otu-a11y/one.jsonl
~/.cache/otu/venvs/a11y-site/bin/python -I data/validate.py a11y-site /tmp/otu-a11y/one.jsonl /tmp/otu-a11y/one.out  # {"failed": 0}，d0 = 5
```

## 这个世界给什么

- **网站。** 一个机构的小网站：`src/layout.html`、`src/partials/header.html` 与 `footer.html`、四个页面（首页、按类别命名的第二页、关于、联系）、`src/assets/styles.css`、SVG 图片、一个只用 Node 自带模块的 `build.mjs`（`npm run build` 把页面套进布局写到 `dist/`）。`docs/content-guide.md` 是内容团队批准的文案与颜色：每张图的 alt、图标控件与图表的可访问名、表单标签与 autocomplete、页面标题、配色表与每种文字该用哪个颜色。全部位点的文案都写着，不只是种了障碍的那几处。
- **位点。** 网站上有 36 个固定位点，每个有坏写法与好写法（`gen.py` 的 `_spots`），坏写法 axe-core 一定报、好写法一定不报；干净的网站四页零违规（本机量过）。种下的位点按顺序改成好写法就是金标准。
- **八个家族**（`group` 是一个种子一个网站，`family` 是 `a11y-site/<家族>`，每族 8 个种子）：

| 家族 | 种几处 | 从哪些位点抽 | 用户怎么说 |
| --- | --- | --- | --- |
| `alt-text` | 5 | 主图与分隔线必种，另抽缩略图、团队照、logo 链接、图片按钮、svg 图表、role=img 插画 | 屏幕阅读器用户说图没有描述 |
| `forms` | 4 | 联系表的缺标签、标签 for 错、下拉框没名字、autocomplete 写错、搜索框缺标签、提示文字对比度 | 表单字段读不出来 |
| `icon-controls` | 4 | 菜单按钮、箭头链接、两个社交链接、aria-hidden 里能聚焦的链接、logo 链接 | 图标按钮没名字 |
| `contrast` | 3 | 标语、卡片元信息、色带、页脚、导航链接、表单提示的字色 | 字太淡 |
| `page-structure` | 5 | 文档语言、页面标题、meta viewport、dt/dd 不在 dl 里、标题跳级、列表里混 div、外语片段的 lang 写错、marquee、正 tabindex、错的 ARIA role | 评审发现结构问题 |
| `audit-report` | 5 | 全部位点，按 WebAIM 六类比例抽；工作目录另有起点上真跑 axe 得到的 `reports/axe-audit.json` | CI 审计没过，照报告修 |
| `prelaunch-sweep` | 5 | 同上，只抽 serious 与 critical | 上线前清掉严重问题 |
| `header-regression` | 4 | 页头里的 logo 链接、菜单按钮、图片按钮、搜索框标签、导航链接对比度、正 tabindex | 页头改版后每页都报 |

- **判分。** 把工作目录（去掉 `dist` 与 `node_modules`）拷进临时目录跑 `node build.mjs`，再用 Playwright 渲染 `dist/` 的四页、注入 axe-core 跑默认规则（`audit.py`、`axe_run.mjs`）。违规节点按规则与锚点元素归到种下的位点。同一份内容的结果记在 `~/.cache/otu/memo/a11y-site/`。
- **必经点。** 每个种下的位点一条，代价 1。做到了 = 构建成功，且在它出现的每一页上：锚点元素还在（防删元素了事）、它的规则不再报到它、附加判据成立。附加判据按内容指南逐字比（去首尾空白、合并空白、不分大小写、去句末句号）：alt 文字、可访问名（axe 自己算的 accessible name）、页面标题、文档语言的主标签、外语片段的 lang、autocomplete 值、字色（计算样式等于指南规定的颜色）。
- **只能破坏。** `site-builds`（构建成功、四页都在）；`no-new-violations`（每个违规节点都归得到一个种下的位点）；`content-kept`（各页的图片、链接、按钮、表单控件、框架、标题、svg 个数不少于起点，页面上的词按多重集不少于起点）。起点的统计在 `build` 时跑一次，存进 `<状态目录>/baseline.json`；`build` 也核起点上没有谁都没种的违规。
- **回放。** 金标准每步是一个位点改到的文件全文，整份写入。

## 一次 checks 要多久

一次构建加四页 axe，本机量过约 4 秒一次（干净网站 8 个各跑一次共 31 秒）；记忆命中时不到 0.1 秒。全量 64 条验证本机用了 16 分 49 秒（同机有别的验证在跑）。
