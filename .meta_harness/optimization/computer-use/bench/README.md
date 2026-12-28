# 桌面操作：量具

工作区成员 `@omne-harness/computer-bench`，不进发行。两部分：`src/` 是纯计算，不碰屏幕，不起实例，不花模型钱；`rig/` 是评测台，在一次性的 macOS 来宾机里摆题、让 agent 做、判对错，密钥与屏幕都留在宿主机这边。

| 文件                                          | 答什么                                                                 |
| --------------------------------------------- | ---------------------------------------------------------------------- |
| `src/world.ts`                                | 一题成没成、碰坏了什么、读了不该读的没有；一道题的判定靠不靠得住       |
| `src/person.ts`                               | 人做的事，他的应用收齐了没有                                           |
| `src/together.ts`                             | 单独做得成的，一起做时丢了几个；送错窗口几次                           |
| `src/ground.ts`                               | 点中没有；点偏是换算错还是瞄不准                                       |
| `src/chain.ts`                                | 一次运行断在哪一环；一批运行的误差预算                                 |
| `src/direction.ts`                            | 换成正确答案能多成几题；旋钮每动一格读数动多少；一段耗时清零最多快几倍 |
| `src/judge.ts`、`src/statistics.ts`           | 两个方案比，更好、更差、相当，还是量不准；逐个型号、逐个切片再看一遍   |
| `src/items.ts`、`src/audit.ts`、`src/pack.ts` | 数据的形状、核对、打包与按提交读回                                     |
| `src/task.ts`、`src/record.ts`                | 一道能跑的题长什么样、自证成不成立；一次运行的记录怎样变成归因要的证据 |
| `src/standing.ts`                             | 每道取用的公开题现在怎样：自证过、没法跑、不成立、还没做               |
| `src/purse.ts`、`rig/meter.ts`                | 模型网关：记账，到顶即拒                                               |
| `src/versus.ts`、`src/results.ts`、`rig/versus.ts` | 两双手做同一套题：逐对跑，配对判                                  |
| `src/ruling.ts`                               | 判分错了：从存下的始末状态两边一起重判，不重跑                         |
| `rig/guest.ts`、`rig/one.ts`、`rig/run.ts`    | 来宾机的起与收；一道题在里面自证或让 agent 做；命令行                  |
| `rig/in-guest/`                               | 送进来宾机的：摆题与读结果的库、发行的部署与就位、请 omne 做一道题     |
| `scripts/ingest-public.ts`                    | 从固定版本的公开集生成条目                                             |

## 怎样跑

```sh
pnpm run test:fast
pnpm run bench verify --checkout <数据仓库的检出>   # 按 data-pin.json 核
pnpm run bench verify --data <目录>                                       # 核一份还没提交的数据
pnpm run bench tasks --checkout <数据仓库的检出>    # 每道取用的公开题的下落；留出的只报条数
pnpm run bench pack --authored <目录>/authored --out <目录> --version <版本>
```

`verify` 从 `--checkout <目录>` 或环境变量 `OMNE_BENCHMARKS_DIR` 找数据仓库的检出；都没给时找主检出旁边的 `omne-harness-benchmarks`，所以在工作树里必须给。读到别的提交、没提交的改动、改过的文件或 Git LFS 指针，都非零退出。

## 在来宾机里跑一道题

来宾机用 [Tart](https://tart.run) 起。Apple 的虚拟化只许一台机器同时跑两台 macOS 来宾机，所以 `--parallel` 最多给 2。环境变量 `COMPUTER_BENCH_TART`、`COMPUTER_BENCH_MAC27`、`COMPUTER_BENCH_OMNI15` 分别给 `tart` 的路径与两种底版的名字。

```sh
mkdir -p <目录> && tar -xzf <数据仓库的检出>/computer-use/tasks/tuning.tar.gz -C <目录>
node --experimental-strip-types rig/run.ts prove --tasks <目录>/tasks --out <目录>     # 不用模型：判分自证
node --experimental-strip-types rig/run.ts run --tasks <目录>/tasks --out <目录> \
  --model <型号> --limit <美元> --most <每题美元> --ledger <账本>                       # 花钱；--script <文件> 时不花
```

- **一题一台。** 每道题从底版克隆一台，做完就删；起点由 `prepare` 摆，`facts` 前后各说一遍，差别就是 agent 改了什么。
- **底版** 是装好应用、放好一份发行、给过许可的来宾机，关着机存着。`mac27` 从 Cirrus Labs 的 macOS 27 镜像做，用户 `admin`，另装 VS Code、LibreOffice、Obsidian、Chrome、GnuCash 与 Cua 题自带的六个 Electron 应用；`omni15` 从 OS-Omni 公开的 macOS 15 镜像做，用户 `bench`，应用是镜像自带的。
- **换一版发行。** `mac27` 里有源码树：检出新的头，跑 `rig/in-guest/base.sh deploy`。`omni15` 里没有：在 `mac27` 里 `base.sh pack`，拿到 `omni15` 的家目录解开，再 `base.sh settle`。它只肯在虚拟机里跑。
- **写题。** `prepare`、`facts`、`reference`、`harms` 都在 `~/bench/look` 里跑，那里有 `look.py`（读）与 `lay.py`（摆）；题自带的文件由 `files` 送进家目录。`facts` 只读文件与应用自己的数据；做错的样子放进 `reference` 的中间步，碰坏目标之外的才算 `harms`。
- **打扰没打扰人。** 运行期间一个旁观程序记谁上了前台、谁的窗口露面或挪动、键鼠与剪贴板动没动；判分时它也开着。

## 两双手比

```sh
node --experimental-strip-types rig/versus.ts --tasks <目录> --theirs rig/hands/aside.json --out <目录> --model <型号> --limit <美元>
pnpm run bench versus --results <目录> --model <型号> --data <目录> [--rulings <文件>]...
```

判分错了，写一份 JSON：题名对着 `why`、`drops`（不再看的键，正则）、`reads`（某个键存下的值该读成什么）。改前改后两套数都印。留出题只报条数。

## 局限

- 归因器只认证据，不产生证据。每一环的证据要由产品与测试应用交出来，交之前它只会答「没有证据」。
- 判「碰坏」靠测试应用自己记的变化。真实的第三方应用没有这份记录，要另写判定。

返回 [课题入口](../README.md)。
