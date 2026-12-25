# 工作区系统性升级的材料

给接手的人与 agent 查细节用。先读交接卡；卡写不下的才来这里。这条分支只放材料，不进任何主干。

| 位置 | 是什么 |
| --- | --- |
| `workspace-journeys-demo.html` | 六段演示，就是验收线。仿真的：界面与内容都是编的。下载后用浏览器打开，不联网也能放 |
| `demo-src/` | 演示的源码；`build.mjs` 构建，`single.mjs` 打成一个文件 |
| `plan/` | 135 件活（`items.json`，键是件号，带现状与文件行号，量于 `1f4340f8be`）、验收清单、分段数据与路线图页面。`plan_build.py` 核对有没有漏，`plan_page.py` 生成 `roadmap.html`，`progress_data.py` 是进度的手写来源，`progress.py` 把它写成 `progress.json` |
| `design/` | 需求与不变式、领域影响、选型、形式化、细化设计、决定单 |
| `shapes/` | 两处结构性问题的定形：只读（`readonly*`）与一次调用带几个工作区（`roots*`）。各有说明、全化表、模型与负对照；`handover-shape.json` 的 `final.codePlan` 是逐步的施工清单，写到文件 |
| `reports/` | 每位写者的交回（做了什么、门禁、我定的、没做的、下一位要知道的）与每次独立核对的原文；`check-arch.json` 是架构核对 47 条 |
| `notes/` | 写代码时列的全化表与落点表；`digest.py` 重算 Session 契约摘要，`check2.sh` 是工作区协议第 3 版重新追加的办法 |
| `briefs/` | 给写者的共同约定与四份派工脚本。`lane-a-1-2-n.js`、`lane-b-2-2-ro.js` 是两份写好还没派的 |
| `prototypes/` | 试验：`input-box` 是输入框底座（4.1 用），`media-range` 是音视频按范围读（3.1 用），`p1*`、`p2*` 是合并与铺副本（5.1 用） |
| `research/` | 调研原文 |
| `walk/` | 真应用走查的脚本：起隔离实例、驱动打好的包、录屏 |

写着 `$MATERIALS`、`$TREES`、`$REPO`、`$TMPDIR`、`$HOME`、「构建机」的地方，原来是上一台机器的路径与名字，用时换成自己的。报告里的行号与读数属于它写明的那个提交。
