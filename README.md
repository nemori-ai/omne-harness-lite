# 工作区系统性升级的材料

给接手的人与 agent 查细节用。先读交接卡 #2662；卡写不下的才来这里。这条分支只放材料，不进任何主干。

| 位置 | 是什么 |
| --- | --- |
| `workspace-journeys-demo.html` | 六段演示，就是验收线。仿真的：界面与内容都是编的。下载后用浏览器打开，不联网也能放 |
| `demo-src/` | 演示的源码；`build.mjs` 构建，`single.mjs` 打成一个文件 |
| `site/` | 负责人看的整套页面，原样：`roadmap.html`（最上面是进度面板，下面是路线图与分程）、`design.html`（设计概览）、`sense.html`（Runtime Context 与感知回路）、`workspace.html`（最早的顶层架构）、`demo/`（可播放的演示）、`walk/`（1.1 真应用走查的录屏） |
| `plan/` | 135 件活（`items.json`，键是件号，带现状与文件行号，量于 `1f4340f8be`）、验收清单、分段数据与路线图页面。`plan_build.py` 核对有没有漏，`plan_page.py` 生成 `site/roadmap.html`，`progress_data.py` 是进度唯一的手写来源，`progress.py` 把它写成 `site/progress.json`，`panel.py` 一条命令全起来 |
| `design/` | 需求与不变式、领域影响、选型、形式化、细化设计、决定单 |
| `shapes/` | 两处结构性问题的定形：只读（`readonly*`）与一次调用带几个工作区（`roots*`）。各有说明、全化表、模型与负对照；`handover-shape.json` 的 `final.codePlan` 是逐步的施工清单，写到文件 |
| `reports/` | 每位写者的交回（做了什么、门禁、我定的、没做的、下一位要知道的）与每次独立核对的原文；`check-arch.json` 是架构核对 47 条 |
| `notes/` | 写代码时列的全化表与落点表；`digest.py` 重算 Session 契约摘要，`check2.sh` 是工作区协议第 3 版重新追加的办法 |
| `briefs/` | 给写者的共同约定与四份派工脚本。`lane-a-1-2-n.js`、`lane-b-2-2-ro.js` 是两份写好还没派的 |
| `prototypes/` | 试验：`input-box` 是输入框底座（4.1 用），`media-range` 是音视频按范围读（3.1 用），`p1*`、`p2*` 是合并与铺副本（5.1 用） |
| `research/` | 调研原文 |
| `walk/` | 真应用走查的脚本：起隔离实例、驱动打好的包、录屏 |

写着 `$MATERIALS`、`$TREES`、`$REPO`、`$TMPDIR`、`$HOME`、「构建机」的地方，原来是上一台机器的路径与名字，用时换成自己的。报告里的行号与读数属于它写明的那个提交。

## 还原进度面板与路线图

在主检出里（这样能读到各分支的提交；远端分支先取回）：

```sh
git fetch origin
git worktree add .worktrees/workspace-materials panqiwei/workspace-upgrade-materials
cd .worktrees/workspace-materials
python3 plan/panel.py          # 打开 http://127.0.0.1:47831/roadmap.html
```

只要 Python 3，不装依赖。它重建路线图页，每分钟写一次进度，只在本机回环上提供页面。机器在远处时，用 `ssh -L 47831:127.0.0.1:47831 <那台机器>` 转过来看；端口占了就在命令后面写另一个。

**每次交回、核对、补测、走查、合入之后，只改 `plan/progress_data.py` 一个文件**，页面最迟一分钟后跟上：

| 栏 | 写什么 |
| --- | --- |
| `SEG` | 每段的五个关口（写代码、只读核对、补跑慢测试、真应用里走一遍、合进主线）与每件活：0 没开始，1 正在做，2 完成 |
| `LANES_NOW`、`NAMES`、`NOW_SEG`、`TREES`、`BRANCH` | 此刻有哪几条道，叫什么，在做哪一段，工作树目录名与分支 |
| `HAND` | 每条道此刻在做什么、什么时候有过动静。`state` 取 `working`、`quiet`、`handed`、`idle` |
| `RUNS_NOW` | 宿主是 Claude Code 而且用 Workflow 派活时，写运行号，再设 `OMNE_RUNS` 指到放 `wf_…` 目录的地方，这一栏就自动取，不用手写 `HAND` |
| `LOG` | 最近发生的，新的在上。时刻用 `date -u`，不估 |
| `OWED`、`ASK_OPEN`、`ASK_DONE` | 还欠着的；想听负责人一句的（不挡进度才放这里）；已定的 |
| `WORKED`、`WORKED_ITEMS` | 每条道实干的起止时刻与已交回的件，用来算比估的快还是慢 |

分段、估时、次序变了，改 `plan/plan_data.py`，先跑 `python3 plan/plan_build.py`（漏一条、重一条或先后倒了就报错），再重起 `panel.py`。`OMNE_TREES` 指到放各工作树的目录时，提交数取自工作树的头，否则取自远端分支。

改过的进度与路线图提交回这条分支，换机器也不丢。**这条分支里的东西不进项目正文，也不进代码分支。**

### 在 Mac 上走查

`walk/mac-*` 是 macOS 用的那几份：录屏走 Playwright 自带的，先 `PLAYWRIGHT_BROWSERS_PATH=<本树 tmp 下> pnpm exec playwright install ffmpeg`。其余 `s-*.mjs` 照用。自造的 `shop` 项目要自己先放好。
