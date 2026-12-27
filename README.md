# #2678 的证据

## 第一次合入之后（`d5fd0cff54`）

合入之后在 `d5fd0cff54` 的构建上走的，隔离实例，真实模型 `openai/gpt-6-luna`（OpenRouter），三段会话合计约 0.02 美元。没有目标的构建是同一个提交，只从 `official-plugins.ts` 删掉目标那一条，再重建。文字记录里的家目录写成 `~`。

| 文件 | 看什么 |
| --- | --- |
| `shots/g1-card.png` | `/goal` 起草之后的确认卡 |
| `shots/g1-panel.png` | 达成，用了 1 轮 |
| `shots/g1-a3.png`、`outputs/goal-panel.txt` | A3 由系统复跑 `npm test` 判定 |
| `outputs/schedule-jobs.json`、`outputs/CHANGELOG.md` | 带目的的安排：接受、开始、结束的时刻与结局，写出来的文件 |
| `outputs/without-goal.txt` | 没有目标的构建上：插件清单、Agent 清单、新建会话 |
| `shots/g3-paused.png` | 第三段会话的目标，暂停着 |
| `shots/nogoal-g1.png` | 没有目标的构建：目标页签自己收回，会话接着答 |
| `shots/back-g3.png`、`shots/back-g3-done.png` | 装回来：暂停的目标还在；恢复后达成 |
| `transcripts/*-ng.txt` | 没有目标的构建上读的会话历史 |
| `transcripts/*-end.txt` | 装回来、走完之后读的会话历史 |

## 补证合入之后（`462f83c845`，PR #2754）

`final-462f83c845/`：同样四段旅程再走一遍。这一次服务从 `pnpm deploy --prod` 部署出来的目录起，不从工作树起；没有目标的那份是同一个提交只删掉列出处那一条，另外部署的。真实模型 `openai/gpt-6-luna`，三段会话合计约 0.02 美元，定时工作那一轮的花费没有计入。

| 文件 | 看什么 |
| --- | --- |
| `shots/g1-card.png`、`g1-confirmed.png` | 确认卡，确认之后 |
| `transcripts/g1-stuck.txt` | 确认之后四分钟没有新的一轮：起点就有的缺陷，补一句话才开工 |
| `shots/g1-a3.png`、`outputs/ui-a3.txt` | 达成；A3 由系统复跑 `npm test` |
| `outputs/schedule-jobs.json`、`outputs/CHANGELOG.md` | 带目的的安排准点开始，15 秒后 `succeeded` |
| `transcripts/j3.txt` | #2677 的 C20 第 ③ 条：装一份带 master 的 Plugin，用它开会话，派给自己的 non-master，收到回报后答复 |
| `shots/g3-paused.png` | 第三段的目标，暂停着 |
| `transcripts/*-ng.txt`、`shots/nogoal-g1.png`、`outputs/ui-nogoal.txt` | 去掉目标重启：三段都接得上，目标页签 0 |
| `outputs/ui-back.txt`、`shots/back-g3*.png` | 装回来：仍是暂停，恢复后达成 |

`readings/`：检查的读数，去掉了长文本。

| 文件 | 是什么 |
| --- | --- |
| `tests-b5313166d4.json` | 34 个成员快慢两层，逐文件结果与红的原因 |
| `fast-against-mainline.json`、`agent-host-against-mainline.json`、`server-slow-against-mainline.json` | 红的文件，本分支（`2678-deploy`）与 `a63f231063`（`2677-run`）同时重跑 |
| `server-slow-before-2711-and-goal-specs.json` | `356c6a567f`（`2677-base`）上的几份；`2678` 是改好的两份目标用例 |
| `three-way.json` | 并入轨道之前的三方对照，各 8 遍 |
| `stops-*.jsonl` | 每次停服没收完的行，三棵树各 10 次 |
| `mutation/` | 差分变异。`full1` 是 #2677，`full2` 是 #2678；`mut-*` 第一遍，`re-*` 补用例之后重量，`srv-*` 是 `harness-server` 三块（`srv-root2` 的范围里混有主线别人的 20 处）。`full1` 里名字带 `-b` 或 `srv?b` 的，是剔掉沙箱里起不来的用例之后量成的 |
| `metrics/`、`full*-metrics.log` | 全量结构读数 |
| `tests-rest-462f83c845.json` | 整程影响面 111 个成员里其余 78 个，快慢两层 |
| `repeats-a-gaps-k22-and-held.json` | `a-gaps` 的 K2-2：`356c6a567f`（`2677-base`）与 `462f83c845`（`2678-deploy`）各 10 遍，`31fe063246`（`k22.31fe.*`）16 遍；`held` 与轨道头 `a63f231063`（`2677-run`）各 3 遍 |
| `server-slow-at-line-start-df2e2fbef3.json` | 整条线起点的 `harness-server` 慢层 |
| `server-slow-with-2711-before-merge.json` | 含 #2711、并入轨道之前的 `harness-server` 慢层 |
| `four-fast-reds-elsewhere.json` | 快层现在红的四份，在整条线起点与含 #2711 的树上的结果 |
| `stop-runs/` | 量停服那几遍的用例结果 |
