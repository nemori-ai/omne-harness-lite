# #2678 的旅程证据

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
