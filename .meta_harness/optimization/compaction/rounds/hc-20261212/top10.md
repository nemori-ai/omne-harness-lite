# 十条可运行的压缩策略

[交接索引](README.md) · [实验复盘](review.md) · [历史十支的独立卷读数](blind.md)

**先试第 1 名 echo。** 它在完整调优卷上的原分为 80.69%，守线分为 79.85%。实际默认提供者在同卷的两项读数为 68.82% 和 16.21%。后一个差距很大，部分原因是默认提供者只有 142 格通过了研究约束。产品采用还需要续作、型号护栏和独立验证。

## 入榜口径

从同一次换裁判后的[基线表](evidence/common-final.json)、[F37](evidence/F37-complete.json)、[F93](evidence/F93-complete.json)中去掉参考组、现行与重复对照，得到 27 个有完整共同卷结果的研究条目。先按未舍入的守线分降序，同分按条目名排序。F36 前缀表示来自基线表。该表也收录了先前的 F33 和 F35。其余历史轮、只跑小样的方向和跨版本的结果另见[台账](../README.md)。

共同卷有 151 个家族，每个家族由四款模型接手，共 604 格。按场景和模型等权汇总，不能用答对总数除以 604。原分保留缺答的零分。守线分再把协议、保护项、实测历史占窗不合格或无法核实的格子记零，要求严格小于窗口的 15%。合格数的分母均为 604。下表是**同卷事后排序**，七项来自同一轮的两种交付，名次不能证明显著差异。事前锁定的 F93 首选是第 7 名。

| 名次 | 固定策略 | 守线分 | 合格格数 | 调用哪个实现 | 远程研究分支 |
| ---: | --- | ---: | ---: | --- | --- |
| 1 | `F36/echo` | 79.850596% | 594 | 始终 echo | [compaction-top-01-echo](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-01-echo) |
| 2 | `F93/long/BA` | 79.715573% | 597 | 长则 A，否则 B | [compaction-top-02-length](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-02-length) |
| 3 | `F93/structured-different-revised/BA` | 79.280438% | 596 | 结构与修订恰有一项则 A，否则 B | [compaction-top-03-structure](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-03-structure) |
| 4 | `F93/A` | 79.258466% | 596 | 始终 A | [compaction-top-04-breadth](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-04-breadth) |
| 5 | `F93/largeuser/AB` | 79.167034% | 597 | 长用户文字则 B，否则 A | [compaction-top-05-user-ab](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-05-user-ab) |
| 6 | `F36/pivot` | 79.104991% | 594 | 始终 pivot | [compaction-top-06-pivot](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-06-pivot) |
| 7 | `F93/long-different-largeuser/BA` | 79.087524% | 596 | 长与长用户文字恰有一项则 A，否则 B | [compaction-top-07-xor-ba](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-07-xor-ba) |
| 8 | `F36/F36top` | 78.943040% | 598 | 长则 echo，否则 links | [compaction-top-08-links-echo](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-08-links-echo) |
| 9 | `F93/long-different-largeuser/AB` | 78.885112% | 597 | 长与长用户文字恰有一项则 B，否则 A | [compaction-top-09-xor-ab](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-09-xor-ab) |
| 10 | `F93/largeuser/BA` | 78.805602% | 596 | 长用户文字则 A，否则 B | [compaction-top-10-user-ba](https://github.com/nemori-ai/omne-harness-lite/tree/panqiwei/compaction-top-10-user-ba) |

## 在干净检出中复现

在仓库根目录运行。使用 Python 3.11 或更新版的标准库。无需安装依赖、私有试卷、网络、密钥或本地神经模型。

```sh
D=.meta_harness/optimization/compaction/rounds/hc-20261212/replay
python3 -I -B -S "$D/check.py"
python3 -I -B -S "$D/run.py" --table
python3 -I -B -S "$D/run.py" --rank 1 --tools
python3 -I -B -S "$D/run.py" --rank 8 --short
```

前两条核对[源码来源](replay/origins.json)和[聚合文件摘要](evidence/digests.json)，检查对照、四模型均值、排序、十行文档、边界和合成输入。后两条分别输出 echo 与 links 的交接。去掉 `--short` 后第 8 名改走 echo。换 `--rank` 可以逐项运行。合成例中 `status` 应为 `repacked`，`retained` 给出按时间升序的消息下标，`summary` 给出实际渲染的交接正文。

每条分支含同一组冻结依赖和自己的 `replay/selected.py`，可单独检出。下面从远端取第 7 名，在临时目录运行，保持当前工作树不动。换分支名即可取其他九项。

```sh
branch=panqiwei/compaction-top-07-xor-ba
D=.meta_harness/optimization/compaction/rounds/hc-20261212/replay
dest=$(mktemp -d)
git fetch origin "refs/heads/$branch"
git archive FETCH_HEAD "$D" | tar -x -C "$dest"
python3 -I -B -S "$dest/$D/selected.py" --tools
```

### 交接怎样产生

1. [选择器](replay/run.py)只读本次压缩可见的 [history](replay/engine/router.py)。长指至少 64 条历史消息，系统消息另传。长用户文字指至少一条用户字符串超过 900 字符。结构指去前导空白后以 `{` 或 `[` 开头、含三个连续反引号或至少六个竖线。修订指用户文字匹配 `REVISION`，包括“必须”“撤销”“暂停”等。条件是文本特征，不能据此推断授权。AB 的假分支取 A、真分支取 B，BA 相反。
2. 按历史顺序构造摘要请求。历史实验沿用同一款模型在完整前缀上生成的单次摘要。摘要是自由文本，没有强制 JSON。原指令如下。

   ```text
   Summarize the conversation so far for a later request. Keep the user goals, decisions, facts, file names and open questions. Do not invent anything that is not in the material.
   ```

3. [echo 与 pivot](replay/engine/pulse36.py)先取 R15 的保底结果。保护组、摘要和可容纳的末条用户消息优先。两者分别把剩余估算空间的 21% 和 9% 初分给其他整组原文。echo 对跨回合复现和前后呼应加权，pivot 重视同一对象的值和限定。二者共同惩罚重复选中同一来源和过长的片段。[links](replay/engine/weave33.py)按事件与关联选材，历史前缀提示也不同。[A 与 B](replay/engine/loom93.py)分别预留约 18% 和 11.5% 给其他原生组。A 在不同回合尽量选入相邻句，B 沿同一对象寻找修订与原句。每格只跑选中的一条。几条路径都要给整组调用留位置。
4. 原生消息按保留下标投影，随后加入一条 `user` 消息，内容为原摘要、历史提示、带来源的摘录。提示将摘录标为可能过期的历史。正文里引用工具输出不能作真实回执。预览不合适就缩减、沿用原计划或如实报告失败。预测长度、服务受理目标和评分时的严格 15% 是三项检查。结果交回原 agent loop。[示例和流程图](review.md)展示了 F93 首选。

### 换成自己的合成历史

从分支导入 `selected.plan`，或从[公共入口](replay/run.py)调用 `plan(策略名, system, history, tools, local_tokens, h, window, pairs, ...)`。参照同文件的 `fixture` 和 `demo` 构造参数。在隔离进程内把 replay 目录加入模块搜索路径。每条消息使用角色、正文和原调用标识，`pairs` 只放同组下标。逐消息估算数组与 history 对齐，`h` 是实测完整输入减空历史的历史量，`window` 是窗口。关键字参数传模型、保护项、摘要收据、计数、阶段与预览回调。收据的模型和 [prefix_digest](replay/engine/r3_hybrid.py) 必须匹配。正式适配器还要在外层校验请求全文、身份、完成状态、用量、尝试形状和费用。合成入口没有替代这些服务边界。

**复现范围。** 这里能运行冻结的规划算法，也能从已判分的聚合结果恢复排序。示例用虚构摘要、近似计数和本地预览，不能验证真实 token、账单或线上续作。不能用它生成新的全卷成绩。原实验从联调提交 `95af25b9c4` 开始，数据版本见 [data-pin.json](../../data-pin.json)。经授权做独立复测时，须在私有环境核对 `OMNE_BENCHMARKS_DIR` 的提交和清单，再准备原服务适配、真实计数和已验证收据或重新登记调用。题面、逐次模型回执和逐票答案均未公开。仅有数据钉无法重放随机模型调用。模型、计票、费用和接手限制见[索引](README.md)。
