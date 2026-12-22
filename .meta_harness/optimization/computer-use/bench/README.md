# 桌面操作：量具

工作区成员 `@omne-harness/computer-bench`，不进发行。现在有的都是纯计算：不碰屏幕，不起实例，不花模型钱。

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
| `scripts/ingest-public.ts`                    | 从固定版本的公开集生成条目                                             |

## 怎样跑

```sh
pnpm run test:fast
pnpm run bench verify --checkout <数据仓库的检出>   # 按 data-pin.json 核
pnpm run bench verify --data <目录>                                       # 核一份还没提交的数据
pnpm run bench pack --authored <目录>/authored --out <目录> --version <版本>
```

`verify` 从 `--checkout <目录>` 或环境变量 `OMNE_BENCHMARKS_DIR` 找数据仓库的检出；都没给时找主检出旁边的 `omne-harness-benchmarks`，所以在工作树里必须给。读到别的提交、没提交的改动、改过的文件或 Git LFS 指针，都非零退出。

## 局限

- 归因器只认证据，不产生证据。每一环的证据要由产品与测试应用交出来，交之前它只会答「没有证据」。
- 判「碰坏」靠测试应用自己记的变化。真实的第三方应用没有这份记录，要另写判定。

返回 [课题入口](../README.md)。
